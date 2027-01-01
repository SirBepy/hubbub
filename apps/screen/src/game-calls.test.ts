import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientMessage } from "@hubbub/protocol";
import { createGameCalls } from "./game-calls.js";

afterEach(() => vi.useRealTimers());

describe("createGameCalls", () => {
  it("sends each call to the relay under its own id and resolves it with that id's answer", async () => {
    const sent: ClientMessage[] = [];
    const calls = createGameCalls((m) => (sent.push(m), true));
    const a = calls.call("music-guesser", { trackId: 1 });
    const b = calls.call("music-guesser", { trackId: 2 });
    expect(sent).toMatchObject([
      { t: "gameCall", gameId: "music-guesser", request: { trackId: 1 } },
      { t: "gameCall", gameId: "music-guesser", request: { trackId: 2 } },
    ]);
    const [first, second] = sent.map((m) => (m as { callId: string }).callId);
    expect(first).not.toBe(second);
    calls.settle(second, true, "B");
    calls.settle(first, true, "A");
    await expect(a).resolves.toBe("A");
    await expect(b).resolves.toBe("B");
  });

  it("rejects a call the relay answered with no answer", async () => {
    const sent: ClientMessage[] = [];
    const calls = createGameCalls((m) => (sent.push(m), true));
    const p = calls.call("g", {});
    calls.settle((sent[0] as { callId: string }).callId, false, undefined);
    await expect(p).rejects.toThrow();
  });

  it("rejects at once when there is no live connection to send on", async () => {
    const calls = createGameCalls(() => false);
    await expect(calls.call("g", {})).rejects.toThrow();
  });

  it("refuses calls past the outstanding cap before they reach the relay", async () => {
    const sent: ClientMessage[] = [];
    const calls = createGameCalls((m) => (sent.push(m), true));
    const asked = Array.from({ length: 6 }, () => calls.call("g", {}));
    const refused = await Promise.allSettled(asked.slice(4));
    expect(sent).toHaveLength(4);
    expect(refused.every((r) => r.status === "rejected")).toBe(true);
    // An answer frees a slot for the next call.
    calls.settle((sent[0] as { callId: string }).callId, true, 1);
    void calls.call("g", {});
    expect(sent).toHaveLength(5);
  });

  it("refuses calls past the per-window rate even when each is answered at once, and recovers when the window passes", async () => {
    let clock = 0;
    const sent: ClientMessage[] = [];
    const calls = createGameCalls((m) => (sent.push(m), true), 15_000, () => clock);
    const answered = async () => {
      const p = calls.call("g", {});
      calls.settle((sent[sent.length - 1] as { callId: string }).callId, true, 1);
      await p;
    };
    for (let i = 0; i < 8; i++) await answered();
    await expect(calls.call("g", {})).rejects.toThrow("Too many");
    expect(sent).toHaveLength(8);
    clock = 10_000;
    await answered();
    expect(sent).toHaveLength(9);
  });

  it("frees the outstanding slot of a call that timed out, so timeouts never lock calls out", async () => {
    vi.useFakeTimers();
    const sent: ClientMessage[] = [];
    const calls = createGameCalls((m) => (sent.push(m), true), 1_000, () => sent.length * 10_000);
    const timedOut = Array.from({ length: 4 }, () => expect(calls.call("g", {})).rejects.toThrow("did not answer"));
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all(timedOut);
    void calls.call("g", {});
    expect(sent).toHaveLength(5);
  });

  it("rejects a call nothing answered, and ignores the answer that lands after", async () => {
    vi.useFakeTimers();
    const sent: ClientMessage[] = [];
    const calls = createGameCalls((m) => (sent.push(m), true), 1_000);
    const p = calls.call("g", {});
    const rejected = expect(p).rejects.toThrow("did not answer");
    await vi.advanceTimersByTimeAsync(1_000);
    await rejected;
    expect(() => calls.settle((sent[0] as { callId: string }).callId, true, "late")).not.toThrow();
  });
});
