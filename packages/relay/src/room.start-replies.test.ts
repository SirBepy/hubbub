import { describe, it, expect } from "vitest";
import type { GameSummary } from "@hubbub/protocol";
import { Room } from "./room.js";
import type { GameCatalog, Outbound, TokenSource } from "./types.js";

// A phone's Start only ends on an answer or a phase change, so a start the relay drops without a
// word leaves it on "Starting" for START_PENDING_MAX_MS. Each branch here must answer its presser.

const SUMMARIES: GameSummary[] = [{ id: "counter", name: "Counter", minPlayers: 1 }];
const SCHEMA = [{ key: "rounds", label: "Rounds", type: "choice" as const, default: "5", options: [{ value: "5", label: "5" }] }];

function fakeTokens(): TokenSource {
  let n = 0;
  return { next: () => `tok${n++}` };
}
const join = (name: string) => ({ t: "joinRoom" as const, name, colorId: 0, avatarId: "x" });

function errorsTo(out: Outbound[], connId: string) {
  return out.filter((o) => o.to === "conn" && o.connId === connId && o.msg.t === "error").map((o) => (o as { msg: { code: string; message: string } }).msg);
}

describe("a start the relay cannot act on answers the presser", () => {
  it("lobbyConfirm with no game under the cursor", async () => {
    const catalog: GameCatalog = { summaries: [], settingsSchema: () => null, setup: async (_id, o) => o };
    const room = Room.create("ABCD", catalog, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    const out = await room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    expect(errorsTo(out, "c1")).toEqual([{ t: "error", code: "setup_failed", message: "That game is not available." }]);
    expect(errorsTo(out, "s")).toEqual([]);
  });

  it("configConfirm for a game the catalog no longer lists", async () => {
    const summaries = [...SUMMARIES];
    const catalog: GameCatalog = { summaries, settingsSchema: () => SCHEMA, setup: async (_id, o) => o };
    const room = Room.create("ABCD", catalog, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    await room.handleMessage("c1", { t: "configStart" }, 0);
    expect(room.snapshot().mode).toBe("configuring");
    summaries.length = 0;
    const out = await room.handleMessage("c1", { t: "configConfirm" }, 0);
    expect(errorsTo(out, "c1")).toEqual([{ t: "error", code: "setup_failed", message: "That game is not available." }]);
    expect(errorsTo(out, "s")).toEqual([]);
  });

  it("the host handed on while setup ran: only the presser hears the launch was dropped", async () => {
    let release!: () => void;
    const catalog: GameCatalog = {
      summaries: SUMMARIES,
      settingsSchema: () => null,
      setup: () => new Promise((r) => (release = () => r(undefined))),
    };
    const room = Room.create("ABCD", catalog, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    const bo = (await room.handleMessage("c2", join("Bo"), 0)).find((o) => o.to === "conn" && o.msg.t === "joined") as { msg: { playerId: string } };
    const launching = room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    await room.handleMessage("c1", { t: "transferHost", toPlayerId: bo.msg.playerId }, 0);
    release();
    const out = await launching;
    expect(errorsTo(out, "c1")).toEqual([
      { t: "error", code: "setup_failed", message: "The room changed while the game was starting, so it was not started. Try again." },
    ]);
    expect(errorsTo(out, "s")).toEqual([]);
    expect(room.snapshot().mode).toBe("lobby");
  });

  it("the host returning to the lobby during a lobby Start is their own cancel: no banner", async () => {
    let release!: () => void;
    const catalog: GameCatalog = {
      summaries: SUMMARIES,
      settingsSchema: () => null,
      setup: () => new Promise((r) => (release = () => r(undefined))),
    };
    const room = Room.create("ABCD", catalog, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    const launching = room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    await room.handleMessage("c1", { t: "returnToLobby" }, 0);
    release();
    const out = await launching;
    expect(errorsTo(out, "c1")).toEqual([]);
    expect(errorsTo(out, "s")).toEqual([]);
    expect(room.snapshot().mode).toBe("lobby");
  });

  it("a later launch started after the cancel is not silenced by it", async () => {
    const releases: (() => void)[] = [];
    const catalog: GameCatalog = {
      summaries: SUMMARIES,
      settingsSchema: () => null,
      setup: () => new Promise((r) => releases.push(() => r(undefined))),
    };
    const room = Room.create("ABCD", catalog, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    const bo = (await room.handleMessage("c2", join("Bo"), 0)).find((o) => o.to === "conn" && o.msg.t === "joined") as { msg: { playerId: string } };
    const first = room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    await room.handleMessage("c1", { t: "returnToLobby" }, 0);
    const second = room.handleMessage("c1", { t: "lobbyConfirm" }, 0);
    await room.handleMessage("c1", { t: "transferHost", toPlayerId: bo.msg.playerId }, 0);
    releases.forEach((r) => r());
    expect(errorsTo(await first, "c1")).toEqual([]);
    expect(errorsTo(await second, "c1")).toHaveLength(1);
  });

  it("a cancel during setup changes the phase, which already ends the phone's wait: no banner", async () => {
    let release!: () => void;
    const catalog: GameCatalog = {
      summaries: SUMMARIES,
      settingsSchema: () => SCHEMA,
      setup: () => new Promise((r) => (release = () => r(undefined))),
    };
    const room = Room.create("ABCD", catalog, fakeTokens());
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    await room.handleMessage("c1", join("Ann"), 0);
    await room.handleMessage("c1", { t: "configStart" }, 0);
    const launching = room.handleMessage("c1", { t: "configConfirm" }, 0);
    await room.handleMessage("c1", { t: "configCancel" }, 0);
    release();
    expect(errorsTo(await launching, "c1")).toEqual([]);
  });
});
