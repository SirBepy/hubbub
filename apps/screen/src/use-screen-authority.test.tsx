// @vitest-environment jsdom
//
// Runs the shipping driver (sandbox, `__HUBBUB_DEV_LOADER__` false): the relay drops a screen's
// gameStatePush past 120/s, and a dropped LAST push leaves every phone on a stale frame, so the
// hook must coalesce what the frame reports instead of forwarding each state.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { SandboxBridge } from "@hubbub/sandbox";
import type { DisplayPlayer } from "@hubbub/sdk";
import { FakeTransport } from "./app-test-harness";

vi.stubGlobal("__HUBBUB_DEV_LOADER__", false);

const players = [{ id: "p1", name: "Bepy" }] as unknown as DisplayPlayer[];

async function mount(extra: { onStatePushed?: (gameId: string, state: unknown) => void } = {}) {
  const { useScreenAuthority } = await import("./use-screen-authority");
  const transport = new FakeTransport();
  const transportRef = { current: transport as any };
  const { result, unmount } = renderHook(() =>
    useScreenAuthority(transportRef, { onResult: vi.fn(), getFallbackGameId: () => null, setFailedGameId: vi.fn(), ...extra }),
  );
  const bridge: SandboxBridge = { send: vi.fn(), close: vi.fn() };
  result.current.sandboxRef.current!.attach(bridge);
  result.current.authority.launch("ttt", players, null, 0);
  const pushes = () => transport.sent.filter((m) => m.t === "gameStatePush");
  return {
    sandbox: result.current.sandboxRef.current!,
    authority: result.current.authority,
    resendState: result.current.resendState,
    transport,
    pushes,
    unmount,
  };
}

describe("useScreenAuthority state pushes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("coalesces a burst of frame states into a few pushes, the last one always sent", async () => {
    const { sandbox, pushes } = await mount();
    for (let i = 0; i < 200; i++) sandbox.handle({ t: "state", state: { n: i } });

    expect(pushes().length).toBeLessThanOrEqual(2);
    vi.advanceTimersByTime(100);
    expect(pushes().at(-1)).toEqual({ t: "gameStatePush", gameId: "ttt", state: { n: 199 } });
    expect(pushes().length).toBeLessThanOrEqual(3);
  });

  it("sends the first state of a quiet period at once, without waiting a window", async () => {
    const { sandbox, pushes } = await mount();
    sandbox.handle({ t: "state", state: { n: 1 } });
    expect(pushes()).toEqual([{ t: "gameStatePush", gameId: "ttt", state: { n: 1 } }]);
  });

  // The relay no longer echoes a push back to the screen, so this is how the TV learns its game
  // has a state (the loading overlay lifts on it).
  it("tells the TV which game just pushed, once per state sent and never for a held one", async () => {
    const onStatePushed = vi.fn();
    const { sandbox } = await mount({ onStatePushed });
    sandbox.handle({ t: "state", state: { n: 1 } });
    sandbox.handle({ t: "state", state: { n: 2 } });
    expect(onStatePushed.mock.calls).toEqual([["ttt", { n: 1 }]]);
    vi.advanceTimersByTime(100);
    expect(onStatePushed.mock.calls).toEqual([["ttt", { n: 1 }], ["ttt", { n: 2 }]]);
  });

  it("flushes the held state the moment a result arrives", async () => {
    const { sandbox, pushes } = await mount();
    sandbox.handle({ t: "state", state: { n: 1 } });
    sandbox.handle({ t: "state", state: { n: 2, over: true } });
    sandbox.handle({ t: "result", result: { winnerId: "p1", isDraw: false } });
    expect(pushes().at(-1)).toEqual({ t: "gameStatePush", gameId: "ttt", state: { n: 2, over: true } });
  });

  it("pushes a new game's first state at once, never after the old game's held one", async () => {
    const { sandbox, authority, pushes } = await mount();
    sandbox.handle({ t: "state", state: { n: 1 } });
    sandbox.handle({ t: "state", state: { n: 2 } });
    authority.launch("uttt", players, null, 0);
    sandbox.attach({ send: vi.fn(), close: vi.fn() });
    sandbox.handle({ t: "state", state: { fresh: true } });
    expect(pushes().at(-1)).toEqual({ t: "gameStatePush", gameId: "uttt", state: { fresh: true } });
    vi.advanceTimersByTime(100);
    expect(pushes().at(-1)).toEqual({ t: "gameStatePush", gameId: "uttt", state: { fresh: true } });
  });

  it("drops a held state on unmount instead of sending it into a closed room", async () => {
    const { sandbox, pushes, unmount } = await mount();
    sandbox.handle({ t: "state", state: { n: 1 } });
    sandbox.handle({ t: "state", state: { n: 2 } });
    unmount();
    vi.advanceTimersByTime(100);
    expect(pushes().map((p) => p.state)).toEqual([{ n: 1 }]);
  });

  it("resendState repeats the newest state after a socket dropped the push, and never before one exists", async () => {
    const { sandbox, resendState, transport, pushes } = await mount();
    resendState();
    expect(pushes()).toEqual([]);

    sandbox.handle({ t: "state", state: { n: 1 } });
    transport.sent.length = 0; // the socket was down: that push went nowhere
    vi.advanceTimersByTime(100);
    resendState();
    expect(pushes()).toEqual([{ t: "gameStatePush", gameId: "ttt", state: { n: 1 } }]);
  });
});
