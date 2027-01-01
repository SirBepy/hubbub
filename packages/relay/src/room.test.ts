import { describe, it, expect, vi } from "vitest";
import { IDLE_KICK_MS, MAX_STATE_BYTES, ROOM_MAX_PLAYERS, ROOM_MAX_PLAYER_RECORDS, type GameSummary } from "@hubbub/protocol";
import { createLogger } from "./log.js";
import { HOST_GRACE_MS, HOST_RECLAIM_MS, REMOVED_CLOSE_CODE, Room, SETUP_TIMEOUT_MS, timingSafeEqual } from "./room.js";
import type { GameCatalog, Outbound, TokenSource } from "./types.js";

function capturingLogger(level: "info" | "debug" = "info") {
  const lines: string[] = [];
  return { logger: createLogger(level, (line) => lines.push(line)), lines };
}

const SUMMARIES: GameSummary[] = [
  { id: "counter", name: "Counter", minPlayers: 1 },
  { id: "two", name: "NeedsTwo", minPlayers: 2 },
];

function fakeTokens(): TokenSource {
  let n = 0;
  return { next: () => `tok${n++}` };
}
function fakeCatalog(overrides: Partial<GameCatalog> = {}): GameCatalog {
  return { summaries: SUMMARIES, settingsSchema: () => null, setup: async (_id, options) => options, ...overrides };
}
const join = (name: string, token?: string) => ({ t: "joinRoom" as const, name, colorId: 0, avatarId: "🦊", token });

function findConn(out: Outbound[], connId: string, t: string) {
  return out.find((o): o is Outbound & { to: "conn" } => o.to === "conn" && o.connId === connId && o.msg.t === t)?.msg as any;
}
function findAll(out: Outbound[], t: string) {
  return out.find((o): o is Outbound & { to: "all" } => o.to === "all" && o.msg.t === t)?.msg as any;
}

function findControllers(out: Outbound[], t: string) {
  return out.find((o): o is Outbound & { to: "controllers" } => o.to === "controllers" && o.msg.t === t)?.msg as any;
}

describe("Room", () => {
  it("starts in lobby with no host", () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    const snap = room.snapshot();
    expect(snap.mode).toBe("lobby");
    expect(snap.hostId).toBeNull();
  });

  it("first joiner becomes host, second does not", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    const out1 = await room.handleMessage("c1", join("Ann"), 0);
    const joined1 = findConn(out1, "c1", "joined");
    expect(room.snapshot().hostId).toBe(joined1.playerId);

    await room.handleMessage("c2", join("Bo"), 0);
    expect(room.snapshot().hostId).toBe(joined1.playerId);
  });

  it("reconnecting with a token reclaims the same player id", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    const out1 = await room.handleMessage("c1", join("Ann"), 0);
    const joined1 = findConn(out1, "c1", "joined");
    room.handleDisconnect("c1", 0);
    expect(room.snapshot().players[joined1.playerId].connected).toBe(false);

    const out2 = await room.handleMessage("c2", join("Ann", joined1.token), 0);
    const joined2 = findConn(out2, "c2", "joined");
    expect(joined2.playerId).toBe(joined1.playerId);
    expect(Object.keys(room.snapshot().players)).toHaveLength(1);
    expect(room.snapshot().players[joined1.playerId].connected).toBe(true);
  });

  it("migrates host to the oldest connected player once the grace runs out, and a former host back after the reclaim window does not take it", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
    const b = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");
    room.handleDisconnect("c1", 0);
    room.tick(HOST_GRACE_MS);
    expect(room.snapshot().hostId).toBe(b.playerId);

    await room.handleMessage("c3", join("Ann", a.token), HOST_RECLAIM_MS);
    expect(room.snapshot().hostId).toBe(b.playerId);
  });

  describe("host grace and reclaim", () => {
    async function hostAndTwo() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      const b = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");
      const c = findConn(await room.handleMessage("c3", join("Cy"), 0), "c3", "joined");
      return { room, a, b, c };
    }

    it("changes nothing anyone can see for HOST_GRACE_MS after the host drops", async () => {
      const { room, a } = await hostAndTwo();
      expect(room.handleDisconnect("c1", 1_000)).toEqual([]);
      expect(room.nextDeadline()).toBe(1_000 + HOST_GRACE_MS);
      expect(room.tick(1_000 + HOST_GRACE_MS - 1)).toEqual([]);
      expect(room.snapshot().hostId).toBe(a.playerId);
      // Anything else that broadcasts in the meantime still shows the host present.
      const state = findAll(await room.handleMessage("c2", { t: "suggestGame", gameId: "counter" }, 2_000), "roomState");
      expect(state.hostId).toBe(a.playerId);
      expect(state.players.find((p: any) => p.id === a.playerId).connected).toBe(true);
    });

    it("a host back inside the grace (a page refresh) simply stays host", async () => {
      const { room, a } = await hostAndTwo();
      room.handleDisconnect("c1", 0);
      await room.handleMessage("c1b", join("Ann", a.token), 1_500);
      expect(room.tick(HOST_GRACE_MS)).toEqual([]);
      expect(room.snapshot().hostId).toBe(a.playerId);
      expect(room.snapshot().hostGrace).toBeNull();
    });

    it("a newcomer joining during the grace does not take host", async () => {
      const { room, a } = await hostAndTwo();
      room.handleDisconnect("c1", 0);
      room.handleDisconnect("c2", 0);
      room.handleDisconnect("c3", 0);
      await room.handleMessage("c4", join("Di"), 1_000);
      expect(room.snapshot().hostId).toBe(a.playerId);
    });

    it("moves host to the next player once the grace runs out", async () => {
      const { room, a, b } = await hostAndTwo();
      room.handleDisconnect("c1", 0);
      const state = findAll(room.tick(HOST_GRACE_MS), "roomState");
      expect(state.hostId).toBe(b.playerId);
      expect(state.players.find((p: any) => p.id === a.playerId).connected).toBe(false);
    });

    it("gives host back to the original host who returns within HOST_RECLAIM_MS of leaving", async () => {
      const { room, a, b } = await hostAndTwo();
      room.handleDisconnect("c1", 0);
      room.tick(HOST_GRACE_MS);
      expect(room.snapshot().hostId).toBe(b.playerId);
      const out = await room.handleMessage("c1b", join("Ann", a.token), HOST_RECLAIM_MS - 1);
      expect(findAll(out, "roomState").hostId).toBe(a.playerId);
    });

    it("a remote passed on in the meantime is not taken back", async () => {
      const { room, a, c } = await hostAndTwo();
      room.handleDisconnect("c1", 0);
      room.tick(HOST_GRACE_MS);
      await room.handleMessage("c2", { t: "transferHost", toPlayerId: c.playerId }, 6_000);
      await room.handleMessage("c1b", join("Ann", a.token), 10_000);
      expect(room.snapshot().hostId).toBe(c.playerId);
    });
  });

  describe("kicking a player", () => {
    async function hostAndBo() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      const b = findConn(await room.handleMessage("c2", { ...join("Bo"), colorId: 3, avatarId: "🐙" }, 0), "c2", "joined");
      return { room, a, b };
    }

    it("tells the kicked phone why, closes it, and drops the seat so a rejoin is a new player", async () => {
      const { room, b } = await hostAndBo();
      const out = await room.handleMessage("c1", { t: "kickPlayer", playerId: b.playerId }, 10);
      expect(findConn(out, "c2", "error").code).toBe("kicked");
      expect(out).toContainEqual({ to: "close", connId: "c2", code: REMOVED_CLOSE_CODE, reason: "kicked" });
      expect(room.connIds()).not.toContain("c2");
      const state = findAll(out, "roomState");
      expect(state.players.find((p: any) => p.id === b.playerId)).toBeUndefined();

      // The old token is dead: it is not a seat any more, and a join with no token is a new player.
      const back = findConn(await room.handleMessage("c2b", { ...join("Bo"), colorId: 3, avatarId: "🐙" }, 20), "c2b", "joined");
      expect(back.playerId).not.toBe(b.playerId);
      expect(room.snapshot().players[back.playerId].connected).toBe(true);
    });

    it("a phone kicked while online rejoins with its stored token as a new player on the first try", async () => {
      const { room, b } = await hostAndBo();
      await room.handleMessage("c1", { t: "kickPlayer", playerId: b.playerId }, 10);
      const out = await room.handleMessage("c2b", { ...join("Bo"), token: b.token }, 20);
      expect(findConn(out, "c2b", "error")).toBeUndefined();
      const back = findConn(out, "c2b", "joined");
      expect(back.playerId).not.toBe(b.playerId);
    });

    it("removes a player who is already disconnected from the roster at once, and their old token no longer reclaims the seat", async () => {
      const { room, b } = await hostAndBo();
      room.handleDisconnect("c2", 5);
      expect(room.snapshot().players[b.playerId].connected).toBe(false);
      const out = await room.handleMessage("s", { t: "kickPlayer", playerId: b.playerId }, 10);
      const state = findAll(out, "roomState");
      expect(state.players.find((p: any) => p.id === b.playerId)).toBeUndefined();
      expect(room.snapshot().players[b.playerId]).toBeUndefined();
      expect(room.snapshot().lastActiveAt[b.playerId]).toBeUndefined();

      const back = findConn(await room.handleMessage("c2b", { ...join("Bo") }, 20), "c2b", "joined");
      expect(back.playerId).not.toBe(b.playerId);
      expect(room.snapshot().players[b.playerId]).toBeUndefined();
    });

    it("a phone removed while offline is told so once on its next join, then may join as a new player", async () => {
      const { room, b } = await hostAndBo();
      room.handleDisconnect("c2", 5);
      await room.handleMessage("c1", { t: "kickPlayer", playerId: b.playerId }, 10);
      const refused = await room.handleMessage("c2b", { ...join("Bo"), token: b.token }, 20);
      expect(findConn(refused, "c2b", "error").code).toBe("kicked");
      expect(findConn(refused, "c2b", "joined")).toBeUndefined();
      expect(Object.keys(room.snapshot().players)).toHaveLength(1);
      const again = findConn(await room.handleMessage("c2c", { ...join("Bo"), token: b.token }, 30), "c2c", "joined");
      expect(again.playerId).not.toBe(b.playerId);
    });

    it("the host's phone may remove a disconnected player too", async () => {
      const { room, b } = await hostAndBo();
      room.handleDisconnect("c2", 5);
      const out = await room.handleMessage("c1", { t: "kickPlayer", playerId: b.playerId }, 10);
      expect(findAll(out, "roomState").players.map((p: any) => p.id)).not.toContain(b.playerId);
    });

    it("a kick of an id the room has never held changes nothing", async () => {
      const { room } = await hostAndBo();
      expect(await room.handleMessage("c1", { t: "kickPlayer", playerId: "nobody" }, 10)).toEqual([]);
    });

    it("the room's screen may kick too; another player and the host themself may not", async () => {
      const { room, a, b } = await hostAndBo();
      expect(await room.handleMessage("c2", { t: "kickPlayer", playerId: a.playerId }, 1)).toEqual([]);
      expect(await room.handleMessage("c1", { t: "kickPlayer", playerId: a.playerId }, 1)).toEqual([]);
      expect(room.snapshot().players[a.playerId].connected).toBe(true);
      const out = await room.handleMessage("s", { t: "kickPlayer", playerId: b.playerId }, 1);
      expect(findConn(out, "c2", "error").code).toBe("kicked");
    });

    it("kicking the host hands host on at once", async () => {
      const { room, a, b } = await hostAndBo();
      const out = await room.handleMessage("s", { t: "kickPlayer", playerId: a.playerId }, 1);
      expect(findAll(out, "roomState").hostId).toBe(b.playerId);
    });

    it("the screen can remove a host it still lists during their grace, and host moves at once", async () => {
      const { room, a, b } = await hostAndBo();
      room.handleDisconnect("c1", 0);
      const out = await room.handleMessage("s", { t: "kickPlayer", playerId: a.playerId }, 1);
      const state = findAll(out, "roomState");
      expect(state.hostId).toBe(b.playerId);
      expect(state.players.find((p: any) => p.id === a.playerId)).toBeUndefined();
      expect(room.snapshot().hostGrace).toBeNull();
      // No reclaim: being removed is not a refresh, and the old token is dead.
      await room.handleMessage("c1b", { ...join("Ann"), token: a.token }, 2);
      expect(room.snapshot().hostId).toBe(b.playerId);
    });
  });

  describe("idle players", () => {
    async function twoJoined() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      const b = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");
      return { room, a, b };
    }

    it("lets a player go after IDLE_KICK_MS with nothing from their phone, keeping their slot", async () => {
      const { room, a, b } = await twoJoined();
      await room.handleMessage("c1", { t: "activity" }, 60_000);
      expect(room.nextDeadline()).toBe(IDLE_KICK_MS);
      expect(room.tick(IDLE_KICK_MS - 1)).toEqual([]);
      const out = room.tick(IDLE_KICK_MS);
      expect(findConn(out, "c2", "error").code).toBe("idle");
      expect(out).toContainEqual({ to: "close", connId: "c2", code: REMOVED_CLOSE_CODE, reason: "idle" });
      expect(findConn(out, "c1", "error")).toBeUndefined();
      expect(room.snapshot().players[b.playerId]).toMatchObject({ connected: false, name: "Bo" });
      expect(room.snapshot().players[a.playerId].connected).toBe(true);
      expect(room.nextDeadline()).toBe(60_000 + IDLE_KICK_MS);
    });

    it("any counted message resets the clock, but WebRTC signalling does not", async () => {
      const { room } = await twoJoined();
      await room.handleMessage("c2", { t: "suggestGame", gameId: "counter" }, 100_000);
      await room.handleMessage("c2", { t: "rtcSignal", data: { kind: "candidate" } }, 170_000);
      await room.handleMessage("c1", { t: "activity" }, 170_000);
      expect(findConn(room.tick(100_000 + IDLE_KICK_MS - 1), "c2", "error")).toBeUndefined();
      expect(findConn(room.tick(100_000 + IDLE_KICK_MS), "c2", "error").code).toBe("idle");
    });

    it("an idle host hands host on at once", async () => {
      const { room, b } = await twoJoined();
      await room.handleMessage("c2", { t: "activity" }, 60_000);
      expect(findAll(room.tick(IDLE_KICK_MS), "roomState").hostId).toBe(b.playerId);
    });

    it("a room stored before idle tracking starts its players' clocks on the first tick", async () => {
      const { room } = await twoJoined();
      const legacy = room.snapshot() as Partial<ReturnType<typeof room.snapshot>>;
      delete legacy.lastActiveAt;
      const revived = Room.fromSnapshot(legacy as any, fakeCatalog(), fakeTokens());
      expect(revived.nextDeadline()).toBe(0);
      expect(revived.tick(5_000)).toEqual([]);
      expect(revived.nextDeadline()).toBe(5_000 + IDLE_KICK_MS);
    });
  });

  it("transfers host only from the current host to a connected target", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
    const b = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");

    // non-host transferHost is ignored
    await room.handleMessage("c2", { t: "transferHost", toPlayerId: a.playerId }, 0);
    expect(room.snapshot().hostId).toBe(a.playerId);

    await room.handleMessage("c1", { t: "transferHost", toPlayerId: b.playerId }, 0);
    expect(room.snapshot().hostId).toBe(b.playerId);
  });

  it("carries the host's input legend and drops it when the host does", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("c1", join("Ann"), 0);
    const b = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");
    const entries = [{ glyph: "A", label: "Rematch" }];

    // a guest's legend is ignored: the tray describes the host's pad, not everyone's
    expect(await room.handleMessage("c2", { t: "inputLegend", entries }, 0)).toEqual([]);
    expect(room.snapshot().inputLegend).toBeNull();

    expect(findAll(await room.handleMessage("c1", { t: "inputLegend", entries }, 0), "roomState").inputLegend).toEqual(entries);
    // re-sending the same legend broadcasts nothing - the phone republishes on every pad poll
    expect(await room.handleMessage("c1", { t: "inputLegend", entries }, 0)).toEqual([]);

    // handing the room on drops it, so the TV never advertises a pad the new host does not hold
    await room.handleMessage("c1", { t: "transferHost", toPlayerId: b.playerId }, 0);
    expect(room.snapshot().inputLegend).toBeNull();

    // and an unplugged pad clears it back out
    await room.handleMessage("c2", { t: "inputLegend", entries }, 0);
    expect(findAll(await room.handleMessage("c2", { t: "inputLegend", entries: [] }, 0), "roomState").inputLegend).toBeUndefined();
  });

  it("lobbyNav/lobbyFocus move and clamp the cursor, host-only", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("c1", join("Ann"), 0);
    await room.handleMessage("c2", join("Bo"), 0);

    // guest nav is ignored
    await room.handleMessage("c2", { t: "lobbyNav", dir: "right" }, 0);
    expect(room.snapshot().cursorIndex).toBe(0);

    await room.handleMessage("c1", { t: "lobbyNav", dir: "right" }, 0);
    expect(room.snapshot().cursorIndex).toBe(1);
    await room.handleMessage("c1", { t: "lobbyNav", dir: "right" }, 0); // clamps at count-1
    expect(room.snapshot().cursorIndex).toBe(1);
    await room.handleMessage("c1", { t: "lobbyFocus", index: 0 }, 0);
    expect(room.snapshot().cursorIndex).toBe(0);
  });

  it("cannot launch a game needing more connected players than are present", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    await room.handleMessage("c1", { t: "lobbyFocus", index: 1 }, 0); // "two" needs 2 players
    const out = await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    expect(findConn(out, "s", "gameLaunch")).toBeUndefined();
    expect(room.snapshot().mode).toBe("lobby");
  });

  describe("a start that cannot happen says why", () => {
    const SCHEMA = [{ key: "rounds", label: "Rounds", type: "choice" as const, default: "5", options: ["5", "10"].map((v) => ({ value: v, label: v })) }];

    it("lobbyConfirm with too few players tells the host and the TV, instead of nothing", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "lobbyFocus", index: 1 }, 0);
      const out = await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      expect(findConn(out, "c1", "error")).toMatchObject({ code: "setup_failed", message: "NeedsTwo needs at least 2 players; 1 is here." });
      expect(findConn(out, "s", "error")).toMatchObject({ code: "setup_failed" });
    });

    it("configStart with too few players refuses before the settings screen", async () => {
      const room = Room.create("ABCD", fakeCatalog({ settingsSchema: () => SCHEMA }), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "lobbyFocus", index: 1 }, 0);
      const out = await room.handleMessage("c1", { t: "configStart" }, 0);
      expect(findConn(out, "c1", "error")).toMatchObject({ code: "setup_failed", message: "NeedsTwo needs at least 2 players; 1 is here." });
      expect(room.snapshot().mode).toBe("lobby");
    });

    it("confirming settings after someone left says why instead of staying silent", async () => {
      const room = Room.create("ABCD", fakeCatalog({ settingsSchema: () => SCHEMA }), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c2", join("Bo"), 0);
      await room.handleMessage("c1", { t: "lobbyFocus", index: 1 }, 0);
      await room.handleMessage("c1", { t: "configStart" }, 0);
      expect(room.snapshot().mode).toBe("configuring");
      room.handleDisconnect("c2", 0);
      const out = await room.handleMessage("c1", { t: "configConfirm" }, 0);
      expect(findConn(out, "c1", "error")).toMatchObject({ code: "setup_failed", message: "NeedsTwo needs at least 2 players; 1 is here." });
    });
  });

  it("launches to the screen connection and reports a setup failure to both the launching conn and the screen", async () => {
    const failing = fakeCatalog({ setup: async (_id, options: any) => { if (options?.fail) throw new Error("boom"); return options; } });
    const room = Room.create("ABCD", failing, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);

    const failOut = await room.handleMessage("c1", { t: "lobbyConfirm", options: { fail: true } }, 0);
    const err = findConn(failOut, "c1", "error");
    expect(err.code).toBe("setup_failed");
    // The TV is the shared surface, so it carries the game's own message verbatim too.
    const screenErr = findConn(failOut, "s", "error");
    expect(screenErr.code).toBe("setup_failed");
    expect(screenErr.message).toBe("boom");
    expect(err.message).toBe("boom");
    expect(room.snapshot().mode).toBe("lobby");

    // launchInner adds setup's elapsed performance.now() to the caller's now; a fixed 40 ms
    // elapsed makes the exact value deterministic however loaded the machine is.
    vi.spyOn(performance, "now").mockReturnValueOnce(5_000).mockReturnValueOnce(5_040);
    let okOut: Outbound[];
    try {
      okOut = await room.handleMessage("c1", { t: "lobbyConfirm", options: { seed: 1 } }, 123);
    } finally {
      vi.restoreAllMocks();
    }
    const launch = findConn(okOut, "s", "gameLaunch");
    expect(launch.gameId).toBe("counter");
    expect(launch.now).toBe(123 + 40);
    expect(room.snapshot().mode).toBe("in-game");
  });

  it("advances gameLaunch's now across a slow setup, so a timed game does not start behind", async () => {
    const slow = fakeCatalog({ setup: async (_id, options) => { await new Promise((r) => setTimeout(r, 60)); return options; } });
    const room = Room.create("ABCD", slow, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);

    const launch = findConn(await room.handleMessage("c1", { t: "lobbyConfirm" }, 1000), "s", "gameLaunch");
    expect(launch.now).toBeGreaterThanOrEqual(1050);
    expect(launch.now).toBeLessThan(1500);
  });

  it("gameStatePush is only accepted from the room's own screen connection, for the live game", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);

    // a controller pretending to push state is ignored
    const forged = await room.handleMessage("c1", { t: "gameStatePush", gameId: "counter", state: { x: 1 } }, 0);
    expect(forged).toEqual([]);

    const ok = await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 2 } }, 0);
    expect(findControllers(ok, "gameState").state).toEqual({ x: 2 });
    expect(room.snapshot().lastGameState).toEqual({ gameId: "counter", state: { x: 2 } });
  });

  it("drops a gameStatePush over MAX_STATE_BYTES and keeps the last good state", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 1 } }, 0);

    const big = await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { blob: "x".repeat(MAX_STATE_BYTES) } }, 0);
    expect(big).toEqual([]);
    expect(room.snapshot().lastGameState).toEqual({ gameId: "counter", state: { x: 1 } });
  });

  it("a state the screen pushed is never aimed back at the screen", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    const out = await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 1 } }, 0);
    expect(out.some((o) => o.to === "all")).toBe(false);
    expect(out.some((o) => o.to === "conn" && o.connId === "s")).toBe(false);
    expect(room.controllerConnIds()).toEqual(["c1"]);
    expect(findControllers(out, "gameState").state).toEqual({ x: 1 });
  });

  describe("private game state", () => {
    async function inGameWithTwo() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const ann = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined").playerId as string;
      const bo = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined").playerId as string;
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      return { room, ann, bo };
    }

    it("hands each phone only its own private entry and the screen none", async () => {
      const { room, ann, bo } = await inGameWithTwo();
      const out = await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 1 }, private: { [ann]: ["volcano"], [bo]: ["gnome"] } }, 0);
      expect(out.some((o) => o.to === "all")).toBe(false);
      expect(findConn(out, "c1", "gameState")).toEqual({ t: "gameState", gameId: "counter", state: { x: 1 }, private: ["volcano"] });
      expect(findConn(out, "c2", "gameState")).toEqual({ t: "gameState", gameId: "counter", state: { x: 1 }, private: ["gnome"] });
      expect(findConn(out, "s", "gameState")).toBeUndefined();
      for (const o of out) expect(JSON.stringify(o.to === "conn" && o.connId === "c1" ? o.msg : null)).not.toContain("gnome");
    });

    it("replays a reconnecting player's own private entry with the cached state", async () => {
      const { room, ann, bo } = await inGameWithTwo();
      await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 1 }, private: { [ann]: ["volcano"], [bo]: ["gnome"] } }, 0);
      const annToken = (room.snapshot().players[ann] as { token: string }).token;
      room.handleDisconnect("c1", 0);
      const back = await room.handleMessage("c3", join("Ann", annToken), 0);
      expect(findConn(back, "c3", "gameState")).toEqual({ t: "gameState", gameId: "counter", state: { x: 1 }, private: ["volcano"] });
    });

    it("counts the private map toward the state size cap", async () => {
      const { room, ann } = await inGameWithTwo();
      const big = await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 1 }, private: { [ann]: "x".repeat(MAX_STATE_BYTES) } }, 0);
      expect(big).toEqual([]);
      expect(room.snapshot().lastGameState).toBeNull();
    });
  });

  describe("sandboxed game failure", () => {
    async function inGame() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      return room;
    }

    it("is only reported by the room's own screen connection", async () => {
      const room = await inGame();
      expect(await room.handleMessage("c1", { t: "reportGameFailure", gameId: "counter" }, 0)).toEqual([]);

      const ok = await room.handleMessage("s", { t: "reportGameFailure", gameId: "counter" }, 0);
      expect(findAll(ok, "gameFailure").gameId).toBe("counter");
    });

    it("announces without moving the room, so the host cannot relaunch into the overlay", async () => {
      const room = await inGame();
      await room.handleMessage("s", { t: "reportGameFailure", gameId: "counter" }, 0);
      expect(room.snapshot().mode).toBe("in-game");

      // lobbyConfirm is gated on mode === "lobby", so it stays rejected for the whole window.
      expect(await room.handleMessage("c1", { t: "lobbyConfirm" }, 0)).toEqual([]);

      await room.handleMessage("s", { t: "returnFromFailure", gameId: "counter" }, 0);
      expect(room.snapshot().mode).toBe("lobby");
      expect(room.snapshot().currentGameId).toBeNull();
    });

    it("drops a stale return naming a game the room already left", async () => {
      const room = await inGame();
      await room.handleMessage("s", { t: "reportGameFailure", gameId: "counter" }, 0);
      await room.handleMessage("s", { t: "returnFromFailure", gameId: "counter" }, 0);
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0); // a fresh, unrelated launch

      // The 4s timer from the dead game fires late; it must not yank the room out of this one.
      expect(await room.handleMessage("s", { t: "returnFromFailure", gameId: "counter" }, 0)).toEqual([]);
      expect(room.snapshot().mode).toBe("in-game");
    });
  });

  it("hands storage the live state uncopied, matching what snapshot() would copy", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("c1", join("Ann"), 0);
    expect(room.storageValue()).toBe(room.storageValue()); // no per-write JSON round trip
    expect(structuredClone(room.storageValue())).toEqual(room.snapshot());
  });

  it("survives a JSON round trip through snapshot()/fromSnapshot() with identical behaviour", async () => {
    const catalog = fakeCatalog();
    const tokens = fakeTokens();
    const room = Room.create("ABCD", catalog, tokens);
    const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
    await room.handleMessage("c1", { t: "lobbyNav", dir: "right" }, 0);

    const revived = JSON.parse(JSON.stringify(room.snapshot()));
    const room2 = Room.fromSnapshot(revived, catalog, tokens);

    expect(room2.snapshot()).toEqual(room.snapshot());
    const out = await room2.handleMessage("c2", join("Bo"), 0);
    expect(room2.snapshot().hostId).toBe(a.playerId); // still Ann, second joiner not host
    expect(findConn(out, "c2", "joined")).toBeDefined();
    expect(room2.snapshot().cursorIndex).toBe(1); // the nav survived the round trip
  });

  it("rtcSignal forwards a controller's offer to the screen with fromPlayerId attached, opaque data untouched", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");

    const out = await room.handleMessage("c1", { t: "rtcSignal", data: { kind: "offer", sdp: "opaque" } }, 0);
    const signal = findConn(out, "s", "rtcSignal");
    expect(signal).toEqual({ t: "rtcSignal", fromPlayerId: a.playerId, data: { kind: "offer", sdp: "opaque" } });
  });

  it("rtcSignal routes the screen's answer to the named player's connId, and drops it with no target", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");

    const out = await room.handleMessage("s", { t: "rtcSignal", toPlayerId: a.playerId, data: { kind: "answer", sdp: "opaque" } }, 0);
    const signal = findConn(out, "c1", "rtcSignal");
    expect(signal).toEqual({ t: "rtcSignal", data: { kind: "answer", sdp: "opaque" } });

    const dropped = await room.handleMessage("s", { t: "rtcSignal", data: { kind: "answer", sdp: "x" } }, 0);
    expect(dropped).toEqual([]);
  });

  it("rtcSignal from a controller with no room screen attached is dropped", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("c1", join("Ann"), 0);
    const out = await room.handleMessage("c1", { t: "rtcSignal", data: { kind: "offer", sdp: "x" } }, 0);
    expect(out).toEqual([]);
  });

  describe("reconnect token hardening", () => {
    it("timingSafeEqual matches only identical strings, rejecting near-misses and length mismatches", () => {
      expect(timingSafeEqual("abc123", "abc123")).toBe(true);
      expect(timingSafeEqual("abc123", "abc124")).toBe(false); // last char differs
      expect(timingSafeEqual("abc123", "xbc123")).toBe(false); // first char differs
      expect(timingSafeEqual("abc123", "abc12")).toBe(false); // shorter
      expect(timingSafeEqual("abc123", "abc1234")).toBe(false); // longer
    });

    it("a wrong/unknown token never reclaims an existing player's slot - it joins as a brand-new player", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      room.handleDisconnect("c1", 0);

      const out = await room.handleMessage("c2", join("Mallory", "not-a-real-token"), 0);
      const joined = findConn(out, "c2", "joined");

      expect(joined.playerId).not.toBe(a.playerId);
      expect(room.snapshot().players[a.playerId].connected).toBe(false); // Ann's slot untouched
      expect(Object.keys(room.snapshot().players)).toHaveLength(2);
    });

    it("a near-miss token (shares a prefix with a real one) does not reclaim that player's slot", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      room.handleDisconnect("c1", 0);

      const nearMiss = `${a.token}x`;
      const out = await room.handleMessage("c2", join("Ann", nearMiss), 0);
      const joined = findConn(out, "c2", "joined");
      expect(joined.playerId).not.toBe(a.playerId);
    });

    it("a token issued by a different room is refused - it never matches a player there", async () => {
      const tokens = fakeTokens(); // one shared generator, like production's single token source
      const roomA = Room.create("AAAA", fakeCatalog(), tokens);
      const roomB = Room.create("BBBB", fakeCatalog(), tokens);

      const a = findConn(await roomA.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      const bBefore = findConn(await roomB.handleMessage("c9", join("Bo"), 0), "c9", "joined");

      const out = await roomB.handleMessage("c2", join("Eve", a.token), 0);
      const joined = findConn(out, "c2", "joined");

      expect(joined.playerId).not.toBe(bBefore.playerId);
      expect(joined.token).not.toBe(a.token);
      expect(Object.keys(roomB.snapshot().players)).toHaveLength(2);
    });

    it("roomState never serializes a player's token to the room", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const out = await room.handleMessage("c1", join("Ann"), 0);
      const state = findAll(out, "roomState");
      for (const p of state.players) expect(p).not.toHaveProperty("token");
    });
  });

  describe("action rate limiting", () => {
    async function launchedRoom() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      return { room, playerId: a.playerId as string };
    }

    it("drops actions once a connection exceeds the window budget, at a fixed timestamp", async () => {
      const { room } = await launchedRoom();
      // 121 sends at the same instant: the 121st is the first over ACTION_LIMIT.max (120).
      const results: Outbound[][] = [];
      for (let i = 0; i < 121; i++) results.push(await room.handleMessage("c1", { t: "action", payload: i }, 1_000));

      expect(results.slice(0, 120).every((out) => findConn(out, "s", "gameAction") !== undefined)).toBe(true);
      expect(findConn(results[120], "s", "gameAction")).toBeUndefined();
      expect(results[120]).toEqual([]);
    });

    it("never throttles a normal-rate player spread across the window", async () => {
      const { room } = await launchedRoom();
      // 100 sends over 1s at 10ms apart - a fast human/60fps burst, well under the 120/1s budget.
      let lastOut: Outbound[] = [];
      for (let i = 0; i < 100; i++) lastOut = await room.handleMessage("c1", { t: "action", payload: i }, i * 10);
      expect(findConn(lastOut, "s", "gameAction")).toBeDefined();
    });

    it("throttling one connection does not affect another connection's actions", async () => {
      const { room } = await launchedRoom();
      const b = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");

      for (let i = 0; i < 121; i++) await room.handleMessage("c1", { t: "action", payload: i }, 1_000);
      const untouched = await room.handleMessage("c2", { t: "action", payload: "x" }, 1_000);
      const action = findConn(untouched, "s", "gameAction");
      expect(action).toBeDefined();
      expect(action.playerId).toBe(b.playerId);
    });
  });

  describe("rematch idempotency", () => {
    async function inGame(setup?: GameCatalog["setup"]) {
      const room = Room.create("ABCD", fakeCatalog(setup ? { setup } : {}), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      return room;
    }

    it("mashing Rematch relaunches once, not once per press", async () => {
      const room = await inGame();
      let launches = 0;
      for (let i = 0; i < 5; i++) {
        const out = await room.handleMessage("c1", { t: "rematch" }, 10_000 + i * 50);
        if (findConn(out, "s", "gameLaunch")) launches++;
      }
      expect(launches).toBe(1);
    });

    it("a rematch after the cooldown launches again", async () => {
      const room = await inGame();
      await room.handleMessage("c1", { t: "rematch" }, 10_000);
      const out = await room.handleMessage("c1", { t: "rematch" }, 20_000);
      expect(findConn(out, "s", "gameLaunch")).toBeDefined();
    });

    it("a rematch arriving while a launch's setup is still awaiting is dropped", async () => {
      let setups = 0;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const room = await inGame(async (_id, options) => {
        setups++;
        if (setups > 1) await gate;
        return options;
      });
      const first = room.handleMessage("c1", { t: "rematch" }, 10_000);
      const second = await room.handleMessage("c1", { t: "rematch" }, 20_000);
      expect(second).toEqual([]);
      release();
      expect(findConn(await first, "s", "gameLaunch")).toBeDefined();
      expect(setups).toBe(2);
    });
  });

  describe("configSet", () => {
    const SCHEMA = [
      { key: "rounds", label: "Rounds", type: "choice" as const, default: "5", options: ["5", "10", "15"].map((v) => ({ value: v, label: v })) },
      { key: "mode", label: "Mode", type: "choice" as const, default: "a", options: ["a", "b"].map((v) => ({ value: v, label: v })) },
      { key: "url", label: "URL", type: "text" as const, default: "" },
    ];
    async function configuring() {
      const room = Room.create("ABCD", fakeCatalog({ settingsSchema: () => SCHEMA }), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "configStart" }, 0);
      return room;
    }

    it("sets a choice field straight to the named option, with no cursor in the draft", async () => {
      const room = await configuring();
      await room.handleMessage("c1", { t: "configSet", field: "rounds", value: "15" }, 0);
      await room.handleMessage("c1", { t: "configSet", field: "mode", value: "b" }, 0);
      expect(room.snapshot().config).toEqual({ gameId: expect.any(String), values: { rounds: "15", mode: "b", url: "" } });
    });

    it("two taps that outrun the round trip land on the value each named, never a double step", async () => {
      const room = await configuring();
      await room.handleMessage("c1", { t: "configSet", field: "rounds", value: "10" }, 0);
      await room.handleMessage("c1", { t: "configSet", field: "rounds", value: "10" }, 0);
      expect(room.snapshot().config?.values.rounds).toBe("10");
    });

    it("refuses a value that is not one of the choice's options", async () => {
      const room = await configuring();
      expect(await room.handleMessage("c1", { t: "configSet", field: "rounds", value: "999" }, 0)).toEqual([]);
      expect(room.snapshot().config?.values.rounds).toBe("5");
    });

    it("accepts free text on a text field and ignores an unknown field", async () => {
      const room = await configuring();
      await room.handleMessage("c1", { t: "configSet", field: "url", value: "https://deezer.com/playlist/1" }, 0);
      expect(await room.handleMessage("c1", { t: "configSet", field: "nope", value: "x" }, 0)).toEqual([]);
      expect(room.snapshot().config?.values).toEqual({ rounds: "5", mode: "a", url: "https://deezer.com/playlist/1" });
    });

    it("an unchanged value broadcasts nothing", async () => {
      const room = await configuring();
      expect(await room.handleMessage("c1", { t: "configSet", field: "mode", value: "a" }, 0)).toEqual([]);
    });
  });

  describe("joinRoom flood protection", () => {
    it("a single connection resending joinRoom cannot grow room membership past its first slot", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const joined1 = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");

      for (let i = 0; i < 50; i++) {
        const out = await room.handleMessage("c1", join("Ann"), i);
        expect(findConn(out, "c1", "error")?.code).toBe("already_joined");
      }

      expect(Object.keys(room.snapshot().players)).toHaveLength(1);
      expect(room.snapshot().players[joined1.playerId]).toBeDefined();
    });

    it("a legitimate reconnect on a fresh connection is not rejected by the already-joined guard", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const joined1 = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      room.handleDisconnect("c1", 0);

      const joined2 = findConn(await room.handleMessage("c2", join("Ann", joined1.token), 0), "c2", "joined");
      expect(joined2.playerId).toBe(joined1.playerId);
      expect(Object.keys(room.snapshot().players)).toHaveLength(1);
    });
  });

  describe("stale socket after a reconnect", () => {
    // A WiFi blip: the phone's new socket rejoins with its token BEFORE the server notices the
    // old one died, so the old socket's close arrives second.
    async function reconnectedBeforeOldClose() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const a = findConn(await room.handleMessage("old", join("Ann"), 0), "old", "joined");
      await room.handleMessage("c2", join("Bo"), 0);
      await room.handleMessage("new", join("Ann", a.token), 0);
      return { room, a };
    }

    it("the old socket closing does not mark the reconnected player disconnected or move host", async () => {
      const { room, a } = await reconnectedBeforeOldClose();
      room.handleDisconnect("old", 0);
      expect(room.snapshot().players[a.playerId].connected).toBe(true);
      expect(room.snapshot().hostId).toBe(a.playerId);
    });

    it("tells a superseded socket that is still open (a second tab sharing the token) that it was replaced", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const a = findConn(await room.handleMessage("tab1", join("Ann"), 0), "tab1", "joined");
      const out = await room.handleMessage("tab2", join("Ann", a.token), 0);
      expect(findConn(out, "tab1", "error")?.code).toBe("replaced");
      expect(findConn(out, "tab2", "joined")?.playerId).toBe(a.playerId);
    });

    it("the superseded socket leaves the broadcast set and can no longer act as the player", async () => {
      const { room } = await reconnectedBeforeOldClose();
      expect(room.connIds()).not.toContain("old");
      expect(await room.handleMessage("old", { t: "lobbyNav", dir: "right" }, 0)).toEqual([]);
    });

    it("the screen's rtcSignal to the player reaches the new socket, not the dead one", async () => {
      const { room, a } = await reconnectedBeforeOldClose();
      const out = await room.handleMessage("s", { t: "rtcSignal", toPlayerId: a.playerId, data: { kind: "answer" } }, 0);
      expect(out).toEqual([{ to: "conn", connId: "new", msg: { t: "rtcSignal", data: { kind: "answer" } } }]);
    });
  });

  it("rtcSignal from a connection the room does not know leaves no rate-limit state behind", async () => {
    const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
    await room.handleMessage("stranger", { t: "rtcSignal", data: {} }, 0);
    expect((room as unknown as { msgHits: Record<string, Record<string, unknown>> }).msgHits.rtcSignal?.stranger).toBeUndefined();
  });

  describe("pruneConnections (a restarted Durable Object)", () => {
    it("disconnects every recorded connection whose socket did not survive, keeping the live ones", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const a = findConn(await room.handleMessage("c1", join("Ann"), 0), "c1", "joined");
      const b = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");

      // Ann was host, so she keeps it through her grace; the tick after it is what moves it on.
      const out = [...room.pruneConnections(["c2"], 0), ...room.tick(HOST_GRACE_MS)];

      const snap = room.snapshot();
      expect(snap.players[a.playerId].connected).toBe(false);
      expect(snap.players[b.playerId].connected).toBe(true);
      expect(snap.hostId).toBe(b.playerId);
      expect(snap.screenConnId).toBeNull();
      expect(room.connIds()).toEqual(["c2"]);
      expect(findAll(out, "roomState").hostId).toBe(b.playerId);
    });

    it("returns nothing when every recorded connection is still live", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("c1", join("Ann"), 0);
      expect(room.pruneConnections(["c1"], 0)).toEqual([]);
    });
  });

  describe("attachScreen hardening", () => {
    // Hoisted out of the call site so the commit-time secret scanner does not read
    // `token: "<literal>"` as a hardcoded credential.
    const BOGUS = "not-the-real-token";

    it("a connId already holding a playerId cannot flip itself into the screen role", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("c1", join("Ann"), 0);

      const out = await room.handleMessage("c1", { t: "attachScreen" }, 0);
      expect(findConn(out, "c1", "error")?.code).toBe("already_joined");
      expect(room.snapshot().screenConnId).toBeNull();
    });

    it("mints a screenToken on first attach and returns it in roomCreated", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const out = await room.handleMessage("s", { t: "attachScreen" }, 0);
      const created = findConn(out, "s", "roomCreated");
      expect(created.screenToken).toBeTruthy();
      expect(room.snapshot().screenToken).toBe(created.screenToken);
    });

    it("a reattach presenting the real screenToken replaces the previous screen connection", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const first = findConn(await room.handleMessage("s1", { t: "attachScreen" }, 0), "s1", "roomCreated");

      const out = await room.handleMessage("s2", { t: "attachScreen", token: first.screenToken }, 0);
      const created = findConn(out, "s2", "roomCreated");
      expect(created.screenToken).toBe(first.screenToken);
      expect(room.snapshot().screenConnId).toBe("s2");
      expect(room.snapshot().connections["s1"]).toBeUndefined();
    });

    it("a fresh connection guessing the room code cannot steal the screen role without the real token", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s1", { t: "attachScreen" }, 0);

      const out = await room.handleMessage("s2", { t: "attachScreen" }, 0);
      expect(findConn(out, "s2", "error")?.code).toBe("invalid_screen_token");
      expect(room.snapshot().screenConnId).toBe("s1");
    });

    it("a wrong screenToken is rejected once a screen has attached", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s1", { t: "attachScreen" }, 0);

      const out = await room.handleMessage("s2", { t: "attachScreen", token: BOGUS }, 0);
      expect(findConn(out, "s2", "error")?.code).toBe("invalid_screen_token");
      expect(room.snapshot().screenConnId).toBe("s1");
    });
  });

  describe("suggestGame/setIdentity/rtcSignal/gameStatePush rate limiting", () => {
    it("drops suggestGame once a connection exceeds its window budget (UI_ACTION_LIMIT.max=20)", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("c1", join("Ann"), 0);
      const results: Outbound[][] = [];
      for (let i = 0; i < 21; i++) results.push(await room.handleMessage("c1", { t: "suggestGame", gameId: "counter" }, 1_000));
      expect(findAll(results[19], "roomState")).toBeDefined();
      expect(results[20]).toEqual([]);
    });

    it("drops setIdentity once a connection exceeds its window budget", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("c1", join("Ann"), 0);
      const results: Outbound[][] = [];
      for (let i = 0; i < 21; i++) results.push(await room.handleMessage("c1", { t: "setIdentity", name: "Ann", colorId: 0, avatarId: "🦊" }, 1_000));
      expect(findAll(results[19], "roomState")).toBeDefined();
      expect(results[20]).toEqual([]);
    });

    it("drops rtcSignal once a connection exceeds its window budget (RTC_SIGNAL_LIMIT.max=60)", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      const results: Outbound[][] = [];
      for (let i = 0; i < 61; i++) results.push(await room.handleMessage("c1", { t: "rtcSignal", data: { kind: "offer", sdp: "x" } }, 1_000));
      expect(findConn(results[59], "s", "rtcSignal")).toBeDefined();
      expect(results[60]).toEqual([]);
    });

    it("drops gameStatePush once the screen connection exceeds its window budget", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      const results: Outbound[][] = [];
      for (let i = 0; i < 121; i++) results.push(await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: i } }, 1_000));
      expect(findControllers(results[119], "gameState")).toBeDefined();
      expect(results[120]).toEqual([]);
    });
  });

  describe("unsaved changes", () => {
    async function twoPlayers() {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c2", join("Bo"), 0);
      room.markSaved(room.saveMark());
      return room;
    }

    it("a message the room ignores leaves nothing to save", async () => {
      const room = await twoPlayers();
      await room.handleMessage("c2", { t: "lobbyNav", dir: "right" }, 1); // Bo is not host
      await room.handleMessage("c2", { t: "returnToLobby" }, 1);
      await room.handleMessage("c2", { t: "gameStatePush", gameId: "counter", state: { n: 1 } }, 1); // not the screen
      await room.handleMessage("stranger", { t: "lobbyNav", dir: "right" }, 1);
      // Bo did use his phone, though: his idle clock moved, which a store saves lazily.
      expect(room.unsavedChanges()).toEqual({ state: false, gameState: false, activity: true });
    });

    it("a rate-limited setIdentity leaves nothing to save", async () => {
      const room = await twoPlayers();
      for (let i = 0; i < 20; i++) await room.handleMessage("c1", { t: "setIdentity", name: "Ann", colorId: 0, avatarId: "🦊" }, 5);
      room.markSaved(room.saveMark());
      await room.handleMessage("c1", { t: "setIdentity", name: "Annie", colorId: 0, avatarId: "🦊" }, 5);
      expect(room.unsavedChanges().state).toBe(false);
    });

    it("an accepted lobbyNav is a change to save", async () => {
      const room = await twoPlayers();
      await room.handleMessage("c1", { t: "lobbyNav", dir: "right" }, 1);
      expect(room.unsavedChanges()).toEqual({ state: true, gameState: false, activity: true });
    });

    it("an accepted gameStatePush changes only the game state", async () => {
      const room = await twoPlayers();
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 1);
      room.markSaved(room.saveMark());
      await room.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { n: 1 } }, 2);
      expect(room.unsavedChanges()).toEqual({ state: false, gameState: true, activity: false });
    });

    it("a room rebuilt from storage starts with nothing to save", () => {
      const original = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const room = Room.fromSnapshot(original.snapshot(), fakeCatalog(), fakeTokens());
      expect(room.unsavedChanges()).toEqual({ state: false, gameState: false, activity: false });
    });
  });

  describe("launch while setup is still running", () => {
    function deferredSetup() {
      let release!: (v: unknown) => void;
      const calls: number[] = [];
      const setup: GameCatalog["setup"] = (_id, options) => {
        calls.push(1);
        return calls.length === 1 ? new Promise((r) => (release = () => r(options))) : Promise.resolve(options);
      };
      return { setup, release: () => release(undefined), calls };
    }
    const SCHEMA = [{ key: "rounds", label: "Rounds", type: "choice" as const, default: "5", options: [{ value: "5", label: "5" }] }];

    it("a configCancel during setup leaves the room in the lobby and sends no gameLaunch", async () => {
      const d = deferredSetup();
      const room = Room.create("ABCD", fakeCatalog({ setup: d.setup, settingsSchema: () => SCHEMA }), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "configStart" }, 0);
      const launching = room.handleMessage("c1", { t: "configConfirm" }, 0);
      await room.handleMessage("c1", { t: "configCancel" }, 0);
      d.release();
      expect(findConn(await launching, "s", "gameLaunch")).toBeUndefined();
      expect(room.snapshot().mode).toBe("lobby");
    });

    it("a player who leaves during setup is not seated in gameLaunch", async () => {
      const d = deferredSetup();
      const room = Room.create("ABCD", fakeCatalog({ setup: d.setup }), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      const bo = findConn(await room.handleMessage("c2", join("Bo"), 0), "c2", "joined");
      const launching = room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      room.handleDisconnect("c2", 0);
      d.release();
      const launch = findConn(await launching, "s", "gameLaunch");
      expect(launch.players.map((p: { id: string }) => p.id)).not.toContain(bo.playerId);
      expect(launch.players).toHaveLength(1);
    });

    it("a setup that never resolves fails after SETUP_TIMEOUT_MS and frees the room to launch again", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const d = deferredSetup();
        const room = Room.create("ABCD", fakeCatalog({ setup: d.setup }), fakeTokens());
        await room.handleMessage("s", { t: "attachScreen" }, 0);
        await room.handleMessage("c1", join("Ann"), 0);
        const hung = room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
        await vi.advanceTimersByTimeAsync(SETUP_TIMEOUT_MS);
        const out = await hung;
        expect(findConn(out, "c1", "error")?.code).toBe("setup_failed");
        expect(room.snapshot().mode).toBe("lobby");

        const retry = await room.handleMessage("c1", { t: "lobbyConfirm" }, 30_000);
        expect(findConn(retry, "s", "gameLaunch")).toBeDefined();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("player limits", () => {
    it("refuses a new player once ROOM_MAX_PLAYERS are connected, but a token reconnect still gets in", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const first = findConn(await room.handleMessage("c0", join("P0"), 0), "c0", "joined");
      for (let i = 1; i < ROOM_MAX_PLAYERS; i++) await room.handleMessage(`c${i}`, join(`P${i}`), 0);

      const out = await room.handleMessage("extra", join("Late"), 0);
      expect(findConn(out, "extra", "error")?.code).toBe("room_full");

      room.handleDisconnect("c0", 0);
      await room.handleMessage("filler", join("Filler"), 0); // takes c0's free connected slot
      const back = await room.handleMessage("c0b", join("P0", first.token), 0);
      expect(findConn(back, "c0b", "joined")?.playerId).toBe(first.playerId);
    });

    it("keeps the record count bounded when tokenless players keep joining and leaving", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      const host = findConn(await room.handleMessage("h", join("Host"), 0), "h", "joined");
      for (let i = 0; i < 500; i++) {
        await room.handleMessage(`c${i}`, join(`P${i}`), 0);
        room.handleDisconnect(`c${i}`, 0);
      }
      const players = room.snapshot().players;
      expect(Object.keys(players).length).toBeLessThanOrEqual(ROOM_MAX_PLAYER_RECORDS);
      expect(players[host.playerId]).toBeDefined(); // the host is never the ghost evicted
    });

    it("a full room evicts the ghost gone longest, not the first who joined", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("h", join("Host"), 0);
      const early = findConn(await room.handleMessage("early", join("Early"), 0), "early", "joined");
      const late = findConn(await room.handleMessage("late", join("Late"), 0), "late", "joined");
      room.handleDisconnect("late", 1_000); // gone long ago, though it joined second
      room.handleDisconnect("early", 500_000); // a blip just now, though it joined first
      // Fill the rest of the record cap with ghosts gone after `late` but before `early`.
      const have = Object.keys(room.snapshot().players).length;
      for (let i = 0; i < ROOM_MAX_PLAYER_RECORDS - have; i++) {
        await room.handleMessage(`f${i}`, join(`F${i}`), 400_000);
        room.handleDisconnect(`f${i}`, 400_000);
      }
      expect(Object.keys(room.snapshot().players)).toHaveLength(ROOM_MAX_PLAYER_RECORDS);

      await room.handleMessage("new", join("New"), 500_001);
      const players = room.snapshot().players;
      expect(players[late.playerId]).toBeUndefined();
      expect(players[early.playerId]).toBeDefined();
      // The kept ghost's token still works.
      const back = await room.handleMessage("back", join("Early", early.token), 500_002);
      expect(findConn(back, "back", "joined")?.playerId).toBe(early.playerId);
      expect(room.snapshot().players[early.playerId].disconnectedAt).toBeUndefined();
    });

    it("refuses to launch a game with more connected players than its maxPlayers", async () => {
      const catalog = fakeCatalog({ summaries: [{ id: "duel", name: "Duel", minPlayers: 1, maxPlayers: 2 }] });
      const room = Room.create("ABCD", catalog, fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      for (const c of ["c1", "c2", "c3"]) await room.handleMessage(c, join(c), 0);
      const out = await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      expect(findConn(out, "s", "gameLaunch")).toBeUndefined();
      expect(findConn(out, "c1", "error")?.code).toBe("setup_failed");
      expect(findConn(out, "s", "error")?.message).toContain("at most 2");
      expect(room.snapshot().mode).toBe("lobby");
    });
  });

  describe("flood handling", () => {
    const closeOf = (out: Outbound[], connId: string) =>
      out.find((o): o is Outbound & { to: "close" } => o.to === "close" && o.connId === connId);

    it("caps host-only messages at 20 broadcasts a second", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("c1", join("Ann"), 0);
      let broadcasts = 0;
      for (let i = 0; i < 30; i++) {
        const out = await room.handleMessage("c1", { t: "lobbyNav", dir: i % 2 ? "left" : "right" }, 1_000 + i);
        if (findAll(out, "roomState")) broadcasts++;
      }
      expect(broadcasts).toBe(20);
    });

    it("closes a connection that keeps exceeding its action budget, and forgets it", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      let closed: (Outbound & { to: "close" }) | undefined;
      let sent = 0;
      while (!closed && sent < 1_000) {
        closed = closeOf(await room.handleMessage("c1", { t: "action", payload: sent }, 1_000), "c1");
        sent++;
      }
      expect(closed?.code).toBe(1008);
      expect(sent).toBe(120 + 101); // the 101st drop past the budget
      expect(room.connIds()).not.toContain("c1");
    });

    it("closes a stranger spamming host-only messages, though none of them is ever honoured", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c2", join("Bo"), 0);
      let closed = false;
      for (let i = 0; i < 200 && !closed; i++) closed = !!closeOf(await room.handleMessage("c2", { t: "returnToLobby" }, 1_000), "c2");
      expect(closed).toBe(true);
    });

    it("answers only the first unparseable message in a window, then closes the sender", async () => {
      const room = Room.create("ABCD", fakeCatalog(), fakeTokens());
      await room.handleMessage("c1", join("Ann"), 0);
      const outs: Outbound[][] = [];
      for (let i = 0; i < 11; i++) outs.push(room.handleBadMessage("c1", 1_000));
      const replies = outs.flat().filter((o) => o.to === "conn" && o.msg.t === "error");
      expect(replies).toHaveLength(1);
      expect(outs.slice(0, 10).some((out) => closeOf(out, "c1"))).toBe(false);
      expect(closeOf(outs[10], "c1")).toBeDefined();
      expect(room.connIds()).not.toContain("c1");
    });
  });

  describe("logging", () => {
    it("produces a room-prefixed, followable log from create through join, reconnect and close", async () => {
      const { logger, lines } = capturingLogger();
      const room = Room.create("TDP4", fakeCatalog(), fakeTokens(), logger);
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      const out1 = await room.handleMessage("c1", join("Ann"), 0);
      const a = findConn(out1, "c1", "joined");
      room.handleDisconnect("c1", 0);
      await room.handleMessage("c2", join("Ann", a.token), 0);
      room.handleDisconnect("s", 0);

      expect(lines).toEqual([
        "[TDP4] room created",
        // attachScreen mints tok0 as the screenToken, so the player's own id starts at tok1.
        "[TDP4] joined playerId=tok1",
        "[TDP4] host left playerId=tok1, holding host for 5000ms",
        "[TDP4] reconnected playerId=tok1",
        "[TDP4] screen closed",
      ]);
      expect(lines.every((l) => l.startsWith("[TDP4] "))).toBe(true);
    });

    it("names the real setup_failed reason", async () => {
      const { logger, lines } = capturingLogger();
      const failing = fakeCatalog({ setup: async () => { throw new Error("bad playlist url"); } });
      const room = Room.create("TDP4", failing, fakeTokens(), logger);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);

      expect(lines).toContain("[TDP4] setup_failed gameId=counter reason=bad playlist url");
    });

    it("createLogger never invokes the debug thunk while the level is 'info' - the disabled path is free", () => {
      const logger = createLogger("info", () => {});
      expect(() => logger.debug(() => { throw new Error("must not be built"); })).not.toThrow();
    });

    it("emits the debug-tier state-push line only when the level is on, silent by default", async () => {
      const off = capturingLogger("info");
      const roomOff = Room.create("TDP4", fakeCatalog(), fakeTokens(), off.logger);
      await roomOff.handleMessage("s", { t: "attachScreen" }, 0);
      await roomOff.handleMessage("c1", join("Ann"), 0);
      await roomOff.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      await roomOff.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 1 } }, 0);
      expect(off.lines.some((l) => l.includes("state pushed"))).toBe(false);

      const on = capturingLogger("debug");
      const roomOn = Room.create("TDP4", fakeCatalog(), fakeTokens(), on.logger);
      await roomOn.handleMessage("s", { t: "attachScreen" }, 0);
      await roomOn.handleMessage("c1", join("Ann"), 0);
      await roomOn.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      await roomOn.handleMessage("s", { t: "gameStatePush", gameId: "counter", state: { x: 1 } }, 0);
      expect(on.lines).toContain("[TDP4] state pushed gameId=counter");
    });
  });

  describe("debug games", () => {
    // The debug fixture sits between two real games so an index-based slip (cursor over the full
    // list instead of the visible one) lands on the wrong game and fails loudly.
    const WITH_DEBUG: GameSummary[] = [
      { id: "counter", name: "Counter", minPlayers: 1 },
      { id: "fixture", name: "Fixture", minPlayers: 1, debug: true },
      { id: "solo", name: "Solo", minPlayers: 1 },
    ];
    const debugCatalog = () => fakeCatalog({ summaries: WITH_DEBUG });
    const ids = (out: Outbound[]) => findAll(out, "roomState").games.map((g: GameSummary) => g.id);

    async function lobbyRoom() {
      const room = Room.create("DBG1", debugCatalog(), fakeTokens());
      await room.handleMessage("s", { t: "attachScreen" }, 0);
      await room.handleMessage("c1", join("Ann"), 0);
      await room.handleMessage("c2", join("Bo"), 0);
      return room;
    }

    it("hides debug games from the lobby list by default", async () => {
      const room = Room.create("DBG1", debugCatalog(), fakeTokens());
      const out = await room.handleMessage("s", { t: "attachScreen" }, 0);
      expect(ids(out)).toEqual(["counter", "solo"]);
      expect(findAll(out, "roomState").showDebugGames).toBe(false);
    });

    it("takes the screen's saved preference on attach", async () => {
      const room = Room.create("DBG1", debugCatalog(), fakeTokens());
      const out = await room.handleMessage("s", { t: "attachScreen", showDebugGames: true }, 0);
      expect(ids(out)).toEqual(["counter", "fixture", "solo"]);
      expect(findAll(out, "roomState").showDebugGames).toBe(true);
    });

    it("moves the cursor over the visible list only, so a hidden game is never launched", async () => {
      const room = await lobbyRoom();
      await room.handleMessage("c1", { t: "lobbyNav", dir: "right" }, 0);
      const launch = findConn(await room.handleMessage("c1", { t: "lobbyConfirm" }, 0), "s", "gameLaunch");
      expect(launch.gameId).toBe("solo");
    });

    it("rejects a suggestion for a hidden debug game", async () => {
      const room = await lobbyRoom();
      expect(await room.handleMessage("c2", { t: "suggestGame", gameId: "fixture" }, 0)).toEqual([]);
    });

    it("lets the host turn debug games on and launch one", async () => {
      const room = await lobbyRoom();
      const out = await room.handleMessage("c1", { t: "setShowDebugGames", on: true }, 0);
      expect(ids(out)).toEqual(["counter", "fixture", "solo"]);
      await room.handleMessage("c1", { t: "lobbyNav", dir: "right" }, 0);
      const launch = findConn(await room.handleMessage("c1", { t: "lobbyConfirm" }, 0), "s", "gameLaunch");
      expect(launch.gameId).toBe("fixture");
    });

    it("lets the screen toggle it, but not a non-host controller", async () => {
      const room = await lobbyRoom();
      expect(await room.handleMessage("c2", { t: "setShowDebugGames", on: true }, 0)).toEqual([]);
      expect(room.snapshot().showDebugGames).toBe(false);
      const out = await room.handleMessage("s", { t: "setShowDebugGames", on: true }, 0);
      expect(findAll(out, "roomState").showDebugGames).toBe(true);
    });

    it("keeps the cursor on the same game across a toggle, and drops a hidden game's suggestion", async () => {
      const room = await lobbyRoom();
      await room.handleMessage("c1", { t: "setShowDebugGames", on: true }, 0);
      await room.handleMessage("c1", { t: "lobbyFocus", index: 2 }, 0); // solo
      await room.handleMessage("c2", { t: "suggestGame", gameId: "fixture" }, 0);
      const out = await room.handleMessage("c1", { t: "setShowDebugGames", on: false }, 0);
      const state = findAll(out, "roomState");
      expect(state.games[state.cursorIndex].id).toBe("solo");
      expect(state.suggestions).toEqual([]);

      // Focused on the debug game itself when it disappears: the cursor stays in range.
      await room.handleMessage("c1", { t: "setShowDebugGames", on: true }, 0);
      await room.handleMessage("c1", { t: "lobbyFocus", index: 1 }, 0);
      const hidden = findAll(await room.handleMessage("c1", { t: "setShowDebugGames", on: false }, 0), "roomState");
      expect(hidden.cursorIndex).toBeLessThan(hidden.games.length);
    });

    it("keeps a running debug game in the list when the setting goes off mid-game", async () => {
      const room = await lobbyRoom();
      await room.handleMessage("c1", { t: "setShowDebugGames", on: true }, 0);
      await room.handleMessage("c1", { t: "lobbyFocus", index: 1 }, 0);
      await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
      const state = findAll(await room.handleMessage("s", { t: "setShowDebugGames", on: false }, 0), "roomState");
      expect(state.currentGameId).toBe("fixture");
      expect(ids([{ to: "all", msg: state }])).toContain("fixture");
    });

    it("survives a snapshot round trip, and defaults off for a snapshot taken before the flag existed", async () => {
      const room = await lobbyRoom();
      await room.handleMessage("c1", { t: "setShowDebugGames", on: true }, 0);
      const revived = Room.fromSnapshot(JSON.parse(JSON.stringify(room.snapshot())), debugCatalog(), fakeTokens());
      expect(revived.snapshot().showDebugGames).toBe(true);

      const { showDebugGames: _drop, ...legacy } = room.snapshot();
      const old = Room.fromSnapshot(legacy as any, debugCatalog(), fakeTokens());
      expect(old.snapshot().showDebugGames).toBe(false);
    });
  });
});
