// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { callServer, createPortServerCaller, setServerCaller } from "./server-call.js";
import { defineGameBundle } from "./bundle.js";

afterEach(() => {
  setServerCaller(null);
  vi.useRealTimers();
});

describe("callServer", () => {
  it("rejects when nothing hosts the view, so a bare render or an old shell never hangs a game", async () => {
    await expect(callServer({ trackId: 1 })).rejects.toThrow();
  });

  it("goes through whatever caller the host installed", async () => {
    setServerCaller(async (r) => ({ echo: r }));
    await expect(callServer("hi")).resolves.toEqual({ echo: "hi" });
  });
});

describe("createPortServerCaller", () => {
  it("sends nothing until the shell said it relays calls", async () => {
    const send = vi.fn();
    const port = createPortServerCaller(send);
    await expect(port.call({})).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it("numbers calls and matches each answer to its call", async () => {
    const send = vi.fn();
    const port = createPortServerCaller(send);
    port.enable();
    const a = port.call("a");
    const b = port.call("b");
    const [[idA], [idB]] = send.mock.calls;
    expect(idA).not.toBe(idB);
    port.settle(idB, true, "B");
    port.settle(idA, false, undefined);
    await expect(b).resolves.toBe("B");
    await expect(a).rejects.toThrow();
  });

  it("gives up on a call nobody answers", async () => {
    vi.useFakeTimers();
    const port = createPortServerCaller(vi.fn(), 500);
    port.enable();
    const p = port.call({});
    const rejected = expect(p).rejects.toThrow("did not answer");
    await vi.advanceTimersByTimeAsync(500);
    await rejected;
  });
});

describe("defineGameBundle server calls", () => {
  function attach(role: "screen" | "controller") {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const bundle = defineGameBundle({ logic: {} as never, Screen: () => null, Controller: () => null });
    const channel = new MessageChannel();
    const seen: { t: string; id?: string; request?: unknown }[] = [];
    channel.port1.onmessage = (e) => seen.push(e.data);
    bundle.attach({ root, port: channel.port2, role });
    return { channel, seen };
  }
  const settle = () => new Promise((r) => setTimeout(r, 30));

  it("a screen frame sends a call only after `callable`, and resolves it from the shell's callResult", async () => {
    const { channel, seen } = attach("screen");
    await settle();
    await expect(callServer({ trackId: 9 })).rejects.toThrow();
    expect(seen.filter((m) => m.t === "call")).toEqual([]);

    channel.port1.postMessage({ t: "callable" });
    await settle();
    const answer = callServer({ trackId: 9 });
    await vi.waitFor(() => expect(seen.some((m) => m.t === "call")).toBe(true));
    const call = seen.find((m) => m.t === "call")!;
    expect(call.request).toEqual({ trackId: 9 });
    channel.port1.postMessage({ t: "callResult", id: call.id, ok: true, result: { preview: "x" } });
    await expect(answer).resolves.toEqual({ preview: "x" });
    channel.port1.close();
  });

  it("a controller frame never installs a caller", async () => {
    const { channel } = attach("controller");
    channel.port1.postMessage({ t: "callable" });
    await settle();
    await expect(callServer({})).rejects.toThrow();
    channel.port1.close();
  });
});
