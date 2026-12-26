// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useScreenWakeLock } from "./use-screen-wake-lock";

class FakeSentinel {
  released = false;
  async release() {
    this.released = true;
  }
}

function stubWakeLock() {
  const sentinels: FakeSentinel[] = [];
  const request = vi.fn(async () => {
    const s = new FakeSentinel();
    sentinels.push(s);
    return s;
  });
  Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
  return { request, sentinels };
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  cleanup();
  delete (navigator as { wakeLock?: unknown }).wakeLock;
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

describe("useScreenWakeLock", () => {
  it("requests a screen lock on mount", async () => {
    const { request } = stubWakeLock();
    renderHook(() => useScreenWakeLock());
    await act(async () => {});
    expect(request).toHaveBeenCalledWith("screen");
  });

  it("requests it again once the tab is visible after being hidden", async () => {
    const { request } = stubWakeLock();
    renderHook(() => useScreenWakeLock());
    await act(async () => {});
    // The browser drops the lock itself whenever the tab is hidden.
    await act(async () => setVisibility("hidden"));
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => setVisibility("visible"));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("releases the lock on unmount", async () => {
    const { sentinels } = stubWakeLock();
    const { unmount } = renderHook(() => useScreenWakeLock());
    await act(async () => {});
    unmount();
    expect(sentinels[0].released).toBe(true);
  });

  it("releases a lock that resolves only after unmount", async () => {
    let resolve!: (s: FakeSentinel) => void;
    const sentinel = new FakeSentinel();
    const request = vi.fn(() => new Promise<FakeSentinel>((r) => (resolve = r)));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    const { unmount } = renderHook(() => useScreenWakeLock());
    unmount();
    await act(async () => resolve(sentinel));
    expect(sentinel.released).toBe(true);
  });

  it("is a silent no-op where the API is missing (plain-HTTP LAN)", async () => {
    const { unmount } = renderHook(() => useScreenWakeLock());
    await act(async () => setVisibility("visible"));
    expect(() => unmount()).not.toThrow();
  });

  it("swallows a refused request", async () => {
    const request = vi.fn(async () => {
      throw new DOMException("denied", "NotAllowedError");
    });
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    renderHook(() => useScreenWakeLock());
    await act(async () => {});
    expect(request).toHaveBeenCalled();
  });
});
