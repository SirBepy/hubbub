import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_BLOB_BYTES } from "@hubbub/protocol";
import { GAME_CALL_TIMEOUT_MS, Room } from "./room.js";
import type { GameCatalog, Outbound, TokenSource } from "./types.js";

// A sandboxed game frame has no network, so its TV asks the relay to run the game's `serve` hook.

afterEach(() => vi.useRealTimers());

function tokens(): TokenSource {
  let n = 0;
  return { next: () => `tok${n++}` };
}

async function inGame(serve?: GameCatalog["serve"]) {
  const catalog: GameCatalog = {
    summaries: [{ id: "plain", name: "Plain", minPlayers: 1 }],
    settingsSchema: () => null,
    setup: async () => undefined,
    serve,
  };
  const room = Room.create("ABCD", catalog, tokens());
  await room.handleMessage("s", { t: "attachScreen" }, 0);
  await room.handleMessage("bepy", { t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "x" }, 0);
  await room.handleMessage("bepy", { t: "lobbyConfirm" }, 0);
  return room;
}

const call = (callId = "c1", gameId = "plain", request: unknown = { trackId: 1 }) =>
  ({ t: "gameCall" as const, callId, gameId, request });
const results = (out: Outbound[]) => out.filter((o) => o.to === "conn" && o.msg.t === "gameCallResult");

describe("gameCall", () => {
  it("runs the game's serve hook and answers the asking screen alone, under the same call id", async () => {
    const serve = vi.fn(async () => ({ preview: "https://cdnt-preview.dzcdn.net/fresh.mp3" }));
    const room = await inGame(serve);
    const out = await room.handleMessage("s", call("c9"), 10);
    expect(serve).toHaveBeenCalledWith("plain", { trackId: 1 });
    expect(out).toEqual([
      { to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "c9", ok: true, result: { preview: "https://cdnt-preview.dzcdn.net/fresh.mp3" } } },
    ]);
  });

  it("drops a call from anyone but the room's screen", async () => {
    const serve = vi.fn(async () => "x");
    const room = await inGame(serve);
    for (const sender of ["bepy", "ghost"]) expect(await room.handleMessage(sender, call(), 10)).toEqual([]);
    expect(serve).not.toHaveBeenCalled();
  });

  it("answers 'no' without running the hook for a game that is not the one in play", async () => {
    const serve = vi.fn(async () => "x");
    const room = await inGame(serve);
    expect(await room.handleMessage("s", call("c1", "other"), 10)).toEqual([
      { to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "c1", ok: false } },
    ]);
    expect(serve).not.toHaveBeenCalled();
  });

  it("drops a call while the room is not in a game", async () => {
    const catalog: GameCatalog = { summaries: [], settingsSchema: () => null, setup: async () => undefined, serve: async () => "x" };
    const room = Room.create("ABCD", catalog, tokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    expect(await room.handleMessage("s", call(), 10)).toEqual([]);
  });

  it("answers 'no answer' for a game with no serve hook", async () => {
    const room = await inGame(undefined);
    expect(results(await room.handleMessage("s", call("c2"), 10))).toEqual([
      { to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "c2", ok: false } },
    ]);
  });

  it("answers 'no answer' when the hook throws, with no detail of why", async () => {
    const room = await inGame(async () => {
      throw new Error("secret upstream detail");
    });
    const out = await room.handleMessage("s", call("c3"), 10);
    expect(out).toEqual([{ to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "c3", ok: false } }]);
  });

  it("answers 'no answer' for an answer over the blob cap", async () => {
    const room = await inGame(async () => "x".repeat(MAX_BLOB_BYTES + 1));
    const out = await room.handleMessage("s", call("c4"), 10);
    expect(out).toEqual([{ to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "c4", ok: false } }]);
  });

  it("gives up on a hook that never answers", async () => {
    vi.useFakeTimers();
    const room = await inGame(() => new Promise(() => {}));
    const pending = room.handleMessage("s", call("c5"), 10);
    await vi.advanceTimersByTimeAsync(GAME_CALL_TIMEOUT_MS);
    expect(await pending).toEqual([{ to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "c5", ok: false } }]);
  });

  it("keeps a timed-out hook's slot until the hook itself settles, so giving up on it frees no upstream capacity", async () => {
    vi.useFakeTimers();
    const releases: (() => void)[] = [];
    let hang = true;
    const serve = vi.fn(() => (hang ? new Promise<unknown>((r) => releases.push(() => r("late"))) : Promise.resolve("fresh")));
    const room = await inGame(serve);
    const timedOut = [1, 2, 3, 4].map((i) => room.handleMessage("s", call(`t${i}`), 10 + i * 1_000));
    await vi.advanceTimersByTimeAsync(GAME_CALL_TIMEOUT_MS);
    await Promise.all(timedOut);
    expect(serve).toHaveBeenCalledTimes(4);
    // All four were answered "no" by the timeout, yet their hooks still run: a fifth is refused.
    const fifth = await room.handleMessage("s", call("t5"), 40_000);
    expect(serve).toHaveBeenCalledTimes(4);
    expect(fifth).toEqual([{ to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "t5", ok: false } }]);
    hang = false;
    releases.forEach((r) => r());
    await vi.advanceTimersByTimeAsync(0);
    expect(results(await room.handleMessage("s", call("t6"), 80_000))).toHaveLength(1);
    expect(serve).toHaveBeenCalledTimes(5);
  });

  it("does not let a screen run more hooks at once than the room allows", async () => {
    const releases: (() => void)[] = [];
    const serve = vi.fn(() => new Promise<unknown>((r) => releases.push(() => r("ok"))));
    const room = await inGame(serve);
    const held = [1, 2, 3, 4].map((i) => room.handleMessage("s", call(`h${i}`), 10));
    await vi.waitFor(() => expect(serve).toHaveBeenCalledTimes(4));
    const fifth = await room.handleMessage("s", call("h5"), 10);
    expect(serve).toHaveBeenCalledTimes(4);
    expect(fifth).toEqual([{ to: "conn", connId: "s", msg: { t: "gameCallResult", callId: "h5", ok: false } }]);
    releases.forEach((r) => r());
    await Promise.all(held);
  });

  it("answers 'no' to calls past the rate limit without running them", async () => {
    const serve = vi.fn(async () => "x");
    const room = await inGame(serve);
    const replies: boolean[] = [];
    for (let i = 0; i < 25; i++) {
      const out = await room.handleMessage("s", call(`r${i}`), 10);
      const msg = out[0] && out[0].to === "conn" ? out[0].msg : undefined;
      if (msg?.t === "gameCallResult") replies.push(msg.ok);
    }
    expect(serve).toHaveBeenCalledTimes(10);
    expect(replies.filter((ok) => ok)).toHaveLength(10);
    expect(replies.filter((ok) => !ok)).toHaveLength(15);
  });

  it("frees a slot after every finished hook, answered or thrown", async () => {
    let n = 0;
    const serve = vi.fn(async () => {
      if (n++ % 2) throw new Error("upstream down");
      return "x";
    });
    const room = await inGame(serve);
    // 8 sequential calls stay under the rate limit; each must get to run, so no slot leaked.
    for (let i = 0; i < 8; i++) await room.handleMessage("s", call(`s${i}`), 10 + i);
    expect(serve).toHaveBeenCalledTimes(8);
  });

  it("counts a wrong-game call against the rate limit too", async () => {
    const serve = vi.fn(async () => "x");
    const room = await inGame(serve);
    for (let i = 0; i < 10; i++) await room.handleMessage("s", call(`w${i}`, "other"), 10);
    expect(results(await room.handleMessage("s", call("w10", "plain"), 10))[0]).toMatchObject({ msg: { ok: false } });
    expect(serve).not.toHaveBeenCalled();
  });
});
