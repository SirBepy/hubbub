// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { bootNativeApp, isNativeApp, onJoinUrl, openJoinTarget, scanNeedsServerSwitch, takeLaunchUrl, useNativeRoomMode } from "./native";
import { loadServerChoice, saveServerChoice } from "./server-address";

type Listener = (data: unknown) => void;

/** A stand-in for the global Capacitor's Android WebView injects. */
function stubCapacitor(responses: Record<string, unknown> = {}) {
  const calls: Array<[string, unknown]> = [];
  const listeners = new Map<string, Listener>();
  const remove = vi.fn(async () => undefined);
  (window as unknown as { Capacitor: unknown }).Capacitor = {
    isNativePlatform: () => true,
    nativePromise: vi.fn(async (plugin: string, method: string, options?: unknown) => {
      expect(plugin).toBe("HubbubNative");
      calls.push([method, options]);
      return responses[method];
    }),
    addListener: vi.fn((_plugin: string, event: string, cb: Listener) => {
      listeners.set(event, cb);
      return { remove };
    }),
  };
  return { calls, listeners, remove };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe("outside the Android app", () => {
  it("is not native and every call is a quiet no-op", async () => {
    expect(isNativeApp()).toBe(false);
    expect(await takeLaunchUrl()).toBeNull();
    expect(onJoinUrl(() => undefined)).toBeTypeOf("function");
    renderHook(() => useNativeRoomMode(true, "landscape"));
    expect(scanNeedsServerSwitch("http://192.168.1.20:7780/?room=ABCD")).toBe(false);
  });
});

describe("useNativeRoomMode", () => {
  it("keeps the phone awake while in a room and lets it sleep after leaving", async () => {
    const { calls } = stubCapacitor();
    const { rerender, unmount } = renderHook(({ inRoom }) => useNativeRoomMode(inRoom), { initialProps: { inRoom: false } });
    expect(calls).toEqual([]);
    rerender({ inRoom: true });
    expect(calls).toEqual([["setKeepAwake", { on: true }]]);
    rerender({ inRoom: false });
    expect(calls.at(-1)).toEqual(["setKeepAwake", { on: false }]);
    unmount();
  });

  it("turns to landscape for a game that asks and back to portrait when it ends", () => {
    const { calls } = stubCapacitor();
    const { rerender } = renderHook(({ o }) => useNativeRoomMode(true, o), {
      initialProps: { o: undefined as "landscape" | undefined },
    });
    expect(calls.some(([m]) => m === "setOrientation")).toBe(false);
    rerender({ o: "landscape" });
    expect(calls.at(-1)).toEqual(["setOrientation", { mode: "landscape" }]);
    rerender({ o: undefined });
    expect(calls.at(-1)).toEqual(["setOrientation", { mode: "portrait" }]);
  });

  it("survives a native side that rejects", async () => {
    stubCapacitor();
    const cap = (window as unknown as { Capacitor: { nativePromise: ReturnType<typeof vi.fn> } }).Capacitor;
    cap.nativePromise.mockRejectedValue(new Error("not implemented"));
    expect(() => renderHook(() => useNativeRoomMode(true))).not.toThrow();
    expect(await takeLaunchUrl()).toBeNull();
  });
});

describe("join links", () => {
  it("reads the launch link the native side hands over", async () => {
    stubCapacitor({ takeLaunchUrl: { url: "https://hubbub.sirbepy.dev/?room=ABCD" } });
    expect(await takeLaunchUrl()).toBe("https://hubbub.sirbepy.dev/?room=ABCD");
  });

  it("delivers links that arrive while open, and stops on unsubscribe", () => {
    const { listeners, remove } = stubCapacitor();
    const seen: string[] = [];
    const off = onJoinUrl((url) => seen.push(url));
    listeners.get("joinUrl")!({ url: "https://hubbub.sirbepy.dev/?room=WXYZ" });
    listeners.get("joinUrl")!({ nothing: true });
    expect(seen).toEqual(["https://hubbub.sirbepy.dev/?room=WXYZ"]);
    off();
    expect(remove).toHaveBeenCalled();
  });

  it("switches to the link's LAN host and reloads into the room", () => {
    stubCapacitor();
    const navigate = vi.fn();
    expect(openJoinTarget("http://192.168.1.20:7780/?room=abcd", navigate)).toBe(true);
    expect(loadServerChoice()).toEqual({ kind: "lan", host: "192.168.1.20" });
    expect(navigate).toHaveBeenCalledWith("/?room=ABCD");
  });

  it("keeps the current server for a bare code", () => {
    stubCapacitor();
    saveServerChoice({ kind: "lan", host: "10.0.0.7" });
    const navigate = vi.fn();
    openJoinTarget("ABCD", navigate);
    expect(loadServerChoice()).toEqual({ kind: "lan", host: "10.0.0.7" });
    expect(navigate).toHaveBeenCalledWith("/?room=ABCD");
  });

  it("ignores a link with no room code", () => {
    stubCapacitor();
    const navigate = vi.fn();
    expect(openJoinTarget("https://hubbub.sirbepy.dev/about", navigate)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  describe("bootNativeApp", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function deferredLaunchUrl() {
      stubCapacitor();
      let answer: (v: unknown) => void = () => undefined;
      const cap = (window as unknown as { Capacitor: { nativePromise: ReturnType<typeof vi.fn> } }).Capacitor;
      cap.nativePromise.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      return (url: string | null) => answer({ url });
    }

    it("reloads into the launch link's room without painting first", async () => {
      const reply = deferredLaunchUrl();
      const paint = vi.fn();
      const navigate = vi.fn();
      bootNativeApp(paint, 1500, navigate);
      reply("https://hubbub.sirbepy.dev/?room=ABCD");
      await vi.runAllTimersAsync();
      expect(navigate).toHaveBeenCalledWith("/?room=ABCD");
      expect(paint).not.toHaveBeenCalled();
    });

    it("paints at once when there is no launch link", async () => {
      const reply = deferredLaunchUrl();
      const paint = vi.fn();
      bootNativeApp(paint, 1500, vi.fn());
      reply(null);
      await vi.advanceTimersByTimeAsync(0);
      expect(paint).toHaveBeenCalledTimes(1);
      await vi.runAllTimersAsync();
      expect(paint).toHaveBeenCalledTimes(1);
    });

    it("paints after the wait, and still follows a link that answers later", async () => {
      const reply = deferredLaunchUrl();
      const paint = vi.fn();
      const navigate = vi.fn();
      bootNativeApp(paint, 1500, navigate);
      await vi.advanceTimersByTimeAsync(1500);
      expect(paint).toHaveBeenCalledTimes(1);
      reply("https://hubbub.sirbepy.dev/?room=WXYZ");
      await vi.advanceTimersByTimeAsync(0);
      expect(navigate).toHaveBeenCalledWith("/?room=WXYZ");
      expect(paint).toHaveBeenCalledTimes(1);
    });
  });

  it("needs a server switch only when a scanned QR names a different server", () => {
    stubCapacitor();
    expect(scanNeedsServerSwitch("https://hubbub.sirbepy.dev/?room=ABCD")).toBe(false);
    expect(scanNeedsServerSwitch("ABCD")).toBe(false);
    expect(scanNeedsServerSwitch("http://192.168.1.20:7780/?room=ABCD")).toBe(true);
  });
});
