import { describe, it, expect } from "vitest";
import type { ClientMessage, GameSummary } from "@hubbub/protocol";
import { Room } from "./room.js";
import type { GameCatalog, TokenSource } from "./types.js";

// One rejection test per auth policy kind of the message table in room.ts. Each case also runs the
// message as a sender the policy allows, in the same state, so a rejection is never just a message
// that would have done nothing anyway. A rejection is silent: no reply, no state change.

const SUMMARIES: GameSummary[] = [
  { id: "plain", name: "Plain", minPlayers: 1 },
  { id: "cfg", name: "Configurable", minPlayers: 1 },
];
const SCHEMA = [{ key: "rounds", label: "Rounds", type: "choice" as const, default: "5", options: ["5", "10"].map((v) => ({ value: v, label: v })) }];

type Stage = "lobby" | "lobby-on-cfg" | "configuring" | "in-game";

function fakeTokens(): TokenSource {
  let n = 0;
  return { next: () => `tok${n++}` };
}
const catalog = (): GameCatalog => ({
  summaries: SUMMARIES,
  settingsSchema: (id) => (id === "cfg" ? SCHEMA : null),
  setup: async (_id, o) => o,
});
const join = (name: string) => ({ t: "joinRoom" as const, name, colorId: 0, avatarId: "x" });

// Conn ids: "bepy" is the host, "mira" a guest, "s" the screen, "ghost" never attached.
async function roomAt(stage: Stage) {
  const room = Room.create("ABCD", catalog(), fakeTokens());
  await room.handleMessage("s", { t: "attachScreen" }, 0);
  await room.handleMessage("bepy", join("Bepy"), 0);
  await room.handleMessage("mira", join("Mira"), 0);
  await room.handleMessage("cy", join("Cy"), 0);
  if (stage === "lobby-on-cfg" || stage === "configuring") await room.handleMessage("bepy", { t: "lobbyFocus", index: 1 }, 0);
  if (stage === "configuring") await room.handleMessage("bepy", { t: "configStart" }, 0);
  if (stage === "in-game") await room.handleMessage("bepy", { t: "lobbyConfirm" }, 0);
  return room;
}
const playerIdOf = (room: Room, connId: string) => room.storageValue().connections[connId]?.playerId as string;

/** The reply and whether the room's stored state moved, for `sender` sending `msg` at `now`. */
async function send(stage: Stage, sender: string, build: (room: Room) => ClientMessage, now = 10_000) {
  const room = await roomAt(stage);
  const before = JSON.stringify(room.snapshot());
  const out = await room.handleMessage(sender, build(room), now);
  // lastActiveAt moves on almost every message, so it is not a state change.
  const strip = (s: string) => JSON.stringify({ ...JSON.parse(s), lastActiveAt: null });
  return { out, changed: strip(before) !== strip(JSON.stringify(room.snapshot())) };
}

const HOST_ONLY: [string, Stage, (room: Room) => ClientMessage][] = [
  ["lobbyNav", "lobby", () => ({ t: "lobbyNav", dir: "right" })],
  ["lobbyFocus", "lobby", () => ({ t: "lobbyFocus", index: 1 })],
  ["lobbyConfirm", "lobby", () => ({ t: "lobbyConfirm" })],
  ["returnToLobby", "in-game", () => ({ t: "returnToLobby" })],
  ["transferHost", "lobby", (room) => ({ t: "transferHost", toPlayerId: playerIdOf(room, "mira") })],
  ["rematch", "in-game", () => ({ t: "rematch" })],
  ["inputLegend", "lobby", () => ({ t: "inputLegend", entries: [{ glyph: "A", label: "Pick" }] })],
  ["configStart", "lobby-on-cfg", () => ({ t: "configStart" })],
  ["configSet", "configuring", () => ({ t: "configSet", field: "rounds", value: "10" })],
  ["configConfirm", "configuring", () => ({ t: "configConfirm" })],
  ["configCancel", "configuring", () => ({ t: "configCancel" })],
];

describe("auth policy: host", () => {
  it.each(HOST_ONLY)("%s from the host acts", async (_t, stage, build) => {
    const { out, changed } = await send(stage, "bepy", build);
    // A rematch relaunches the same game, so its proof is the launch it sends rather than a new state.
    expect(changed || out.length > 0).toBe(true);
  });

  it.each(HOST_ONLY)("%s from a guest, the screen or an unattached socket is dropped silently", async (_t, stage, build) => {
    for (const sender of ["mira", "s", "ghost"]) {
      const { out, changed } = await send(stage, sender, build);
      expect({ sender, out, changed }).toEqual({ sender, out: [], changed: false });
    }
  });

  it("a guest can never become host by sending host messages, reconnecting or joining", async () => {
    const room = await roomAt("lobby");
    const host = playerIdOf(room, "bepy");
    await room.handleMessage("mira", { t: "transferHost", toPlayerId: playerIdOf(room, "mira") }, 0);
    await room.handleMessage("mira2", join("Mira"), 0);
    expect(room.snapshot().hostId).toBe(host);
  });
});

const SCREEN_OR_HOST: [string, Stage, (room: Room) => ClientMessage][] = [
  ["setShowDebugGames", "lobby", () => ({ t: "setShowDebugGames", on: true })],
  // Targets the third phone, so a guest "mira" kicking is not a self-kick the handler would drop anyway.
  ["kickPlayer", "lobby", (room) => ({ t: "kickPlayer", playerId: playerIdOf(room, "cy") })],
];

describe("auth policy: screen-or-host", () => {
  it.each(SCREEN_OR_HOST)("%s from the host or the screen acts", async (_t, stage, build) => {
    for (const sender of ["bepy", "s"]) {
      const { changed } = await send(stage, sender, build);
      expect({ sender, changed }).toEqual({ sender, changed: true });
    }
  });

  it.each(SCREEN_OR_HOST)("%s from a guest or an unattached socket is dropped silently", async (_t, stage, build) => {
    for (const sender of ["mira", "ghost"]) {
      const { out, changed } = await send(stage, sender, build);
      expect({ sender, out, changed }).toEqual({ sender, out: [], changed: false });
    }
  });
});

describe("auth policy: player", () => {
  const PLAYER: [string, Stage, (room: Room) => ClientMessage][] = [
    ["setIdentity", "lobby", () => ({ t: "setIdentity", name: "Renamed", colorId: 1, avatarId: "y" })],
    ["suggestGame", "lobby", () => ({ t: "suggestGame", gameId: "plain" })],
  ];
  it.each(PLAYER)("%s from a joined phone acts", async (_t, stage, build) => {
    expect((await send(stage, "mira", build)).changed).toBe(true);
  });
  it.each(PLAYER)("%s from the screen or an unattached socket is dropped silently", async (_t, stage, build) => {
    for (const sender of ["s", "ghost"]) {
      const { out, changed } = await send(stage, sender, build);
      expect({ sender, out, changed }).toEqual({ sender, out: [], changed: false });
    }
  });

  it("action from a phone reaches the screen; from the screen or an unattached socket it goes nowhere", async () => {
    const action = (): ClientMessage => ({ t: "action", payload: { x: 1 } });
    const ok = await send("in-game", "mira", action);
    expect(ok.out).toMatchObject([{ to: "conn", connId: "s", msg: { t: "gameAction" } }]);
    for (const sender of ["s", "ghost"]) {
      expect((await send("in-game", sender, action)).out).toEqual([]);
    }
  });
});

describe("auth policy: screen", () => {
  const SCREEN: [string, () => ClientMessage][] = [
    ["gameStatePush", () => ({ t: "gameStatePush", gameId: "plain", state: { n: 1 } })],
    ["reportGameFailure", () => ({ t: "reportGameFailure", gameId: "plain" })],
    // This catalog has no serve hook, so the screen's reply is "no answer": still a reply.
    ["gameCall", () => ({ t: "gameCall", callId: "c1", gameId: "plain", request: {} })],
  ];
  it.each(SCREEN)("%s from the room's screen acts", async (_t, build) => {
    expect((await send("in-game", "s", build)).out).not.toEqual([]);
  });
  it.each(SCREEN)("%s from the host's phone, a guest or an unattached socket is dropped silently", async (_t, build) => {
    for (const sender of ["bepy", "mira", "ghost"]) {
      const { out, changed } = await send("in-game", sender, build);
      expect({ sender, out, changed }).toEqual({ sender, out: [], changed: false });
    }
  });

  it("returnFromFailure needs the screen too", async () => {
    const room = await roomAt("in-game");
    await room.handleMessage("s", { t: "reportGameFailure", gameId: "plain" }, 0);
    for (const sender of ["bepy", "mira", "ghost"]) {
      expect(await room.handleMessage(sender, { t: "returnFromFailure", gameId: "plain" }, 1)).toEqual([]);
    }
    expect(room.snapshot().mode).toBe("in-game");
    expect((await room.handleMessage("s", { t: "returnFromFailure", gameId: "plain" }, 1)).length).toBeGreaterThan(0);
  });

  it("a screen connection that was replaced no longer counts as the screen", async () => {
    const room = await roomAt("in-game");
    const token = room.snapshot().screenToken ?? undefined;
    await room.handleMessage("s2", { t: "attachScreen", token }, 0);
    expect(await room.handleMessage("s", { t: "gameStatePush", gameId: "plain", state: {} }, 1)).toEqual([]);
  });
});

describe("auth policy: attached", () => {
  it("rtcSignal from an unattached socket is dropped; from a phone or the screen it is forwarded", async () => {
    const room = await roomAt("lobby");
    expect(await room.handleMessage("ghost", { t: "rtcSignal", data: {} }, 0)).toEqual([]);
    expect(await room.handleMessage("mira", { t: "rtcSignal", data: {} }, 0)).toMatchObject([{ to: "conn", connId: "s", msg: { t: "rtcSignal" } }]);
    const toMira = await room.handleMessage("s", { t: "rtcSignal", toPlayerId: playerIdOf(room, "mira"), data: {} }, 0);
    expect(toMira).toMatchObject([{ to: "conn", connId: "mira", msg: { t: "rtcSignal" } }]);
  });
});

describe("rate limits sit behind the gate", () => {
  it("the host's budget is shared by every host-gated type, including the TV-or-host ones, and nothing else", async () => {
    const room = await roomAt("lobby");
    const cy = playerIdOf(room, "cy");
    for (let i = 0; i < 20; i++) await room.handleMessage("bepy", { t: "lobbyNav", dir: i % 2 ? "left" : "right" }, 0);
    const cursor = room.snapshot().cursorIndex;
    await room.handleMessage("bepy", { t: "lobbyFocus", index: cursor === 0 ? 1 : 0 }, 0);
    expect(room.snapshot().cursorIndex).toBe(cursor);
    await room.handleMessage("bepy", { t: "kickPlayer", playerId: cy }, 0);
    expect(room.snapshot().players[cy]).toBeDefined();
    // Not host-gated: its own bucket is untouched.
    await room.handleMessage("bepy", { t: "setIdentity", name: "Renamed", colorId: 0, avatarId: "x" }, 0);
    expect(room.snapshot().players[playerIdOf(room, "bepy")].name).toBe("Renamed");
    // A window later the host is back in budget.
    await room.handleMessage("bepy", { t: "kickPlayer", playerId: cy }, 1_001);
    expect(room.snapshot().players[cy]).toBeUndefined();
  });

  it("a non-host's host messages still spend the budget, and a flood of them closes the socket", async () => {
    const room = await roomAt("lobby");
    let closed = false;
    for (let i = 0; i < 200 && !closed; i++) {
      const out = await room.handleMessage("mira", { t: "lobbyNav", dir: "right" }, 0);
      closed = out.some((o) => o.to === "close" && o.connId === "mira");
    }
    expect(closed).toBe(true);
  });

  it("a message dropped for its phase spends no hit: wrong-phase suggestions do not lock the phone out later", async () => {
    const room = await roomAt("in-game");
    for (let i = 0; i < 40; i++) await room.handleMessage("mira", { t: "suggestGame", gameId: "plain" }, 0);
    await room.handleMessage("bepy", { t: "returnToLobby" }, 0);
    await room.handleMessage("mira", { t: "suggestGame", gameId: "plain" }, 0);
    expect(room.snapshot().suggestions[playerIdOf(room, "mira")]).toBe("plain");
  });

  it("gameStatePush for a game no longer in play spends no hit", async () => {
    const room = await roomAt("in-game");
    for (let i = 0; i < 200; i++) await room.handleMessage("s", { t: "gameStatePush", gameId: "stale", state: {} }, 0);
    expect(await room.handleMessage("s", { t: "gameStatePush", gameId: "plain", state: {} }, 0)).not.toEqual([]);
  });
});

describe("auth policy: any", () => {
  it("attachScreen and joinRoom keep their own refusals for a connection that already joined", async () => {
    const room = await roomAt("lobby");
    const attach = await room.handleMessage("mira", { t: "attachScreen" }, 0);
    expect(attach).toMatchObject([{ to: "conn", connId: "mira", msg: { t: "error", code: "already_joined", message: "Connection already joined as a player" } }]);
    const again = await room.handleMessage("mira", join("Mira"), 0);
    expect(again).toMatchObject([{ to: "conn", connId: "mira", msg: { t: "error", code: "already_joined", message: "Connection already joined" } }]);
    const wrongToken = await room.handleMessage("s3", { t: "attachScreen", token: "nope" }, 0);
    expect(wrongToken).toMatchObject([{ to: "conn", connId: "s3", msg: { t: "error", code: "invalid_screen_token" } }]);
  });

  it("activity is accepted from anyone and never replies", async () => {
    const room = await roomAt("lobby");
    for (const sender of ["bepy", "s", "ghost"]) expect(await room.handleMessage(sender, { t: "activity" }, 0)).toEqual([]);
  });
});
