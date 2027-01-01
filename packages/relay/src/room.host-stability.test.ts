import { describe, it, expect } from "vitest";
import { ACTIVITY_HEARTBEAT_MS, IDLE_KICK_MS, type GameSummary } from "@hubbub/protocol";
import { HOST_GRACE_MS, HOST_RECLAIM_MS, Room } from "./room.js";
import type { GameCatalog, Outbound, TokenSource } from "./types.js";

// pc-0178: one sandbox playthrough showed the HOST tag on the last phone to join while the phone that
// pressed Start was still in the room. These pin every way hostId can move in a three-phone game:
// it changes only when a grace or reclaim window runs out, or the host is let go for idling.

const SUMMARIES: GameSummary[] = [{ id: "counter", name: "Counter", minPlayers: 1 }];
function fakeTokens(): TokenSource {
  let n = 0;
  return { next: () => `tok${n++}` };
}
const catalog = (): GameCatalog => ({ summaries: SUMMARIES, settingsSchema: () => null, setup: async (_id, o) => o });
const join = (name: string, token?: string) => ({ t: "joinRoom" as const, name, colorId: 0, avatarId: "x", token });
function joined(out: Outbound[], connId: string) {
  return (out.find((o) => o.to === "conn" && o.connId === connId && o.msg.t === "joined") as { msg: { playerId: string; token: string } }).msg;
}

async function gameOfThree() {
  const room = Room.create("ABCD", catalog(), fakeTokens());
  await room.handleMessage("s", { t: "attachScreen" }, 0);
  const bepy = joined(await room.handleMessage("bepy", join("Bepy"), 0), "bepy");
  const mira = joined(await room.handleMessage("mira", join("Mira"), 0), "mira");
  const tomi = joined(await room.handleMessage("tomi", join("Tomislav"), 0), "tomi");
  await room.handleMessage("bepy", { t: "lobbyConfirm" }, 0);
  expect(room.snapshot().mode).toBe("in-game");
  return { room, bepy, mira, tomi };
}

describe("the host of a running game keeps the room", () => {
  it("a host socket that drops and returns inside the grace stays host, whoever else joins or reconnects meanwhile", async () => {
    const { room, bepy, mira, tomi } = await gameOfThree();
    room.handleDisconnect("bepy", 1_000);
    room.handleDisconnect("tomi", 1_500);
    await room.handleMessage("tomi2", join("Tomislav", tomi.token), 2_000);
    await room.handleMessage("late", join("Late"), 2_500);
    expect(room.snapshot().hostId).toBe(bepy.playerId);
    await room.handleMessage("bepy2", join("Bepy", bepy.token), 3_000);
    expect(room.tick(1_000 + HOST_GRACE_MS)).toEqual([]);
    expect(room.snapshot().hostId).toBe(bepy.playerId);
    expect(room.snapshot().players[mira.playerId].connected).toBe(true);
  });

  it("the old socket's late close, after the host reconnected, moves nothing", async () => {
    const { room, bepy } = await gameOfThree();
    await room.handleMessage("bepy2", join("Bepy", bepy.token), 1_000);
    expect(room.handleDisconnect("bepy", 1_200)).toEqual([]);
    expect(room.snapshot().hostGrace).toBeNull();
    expect(room.tick(1_000 + HOST_GRACE_MS * 2).filter((o) => o.to !== "close")).toEqual([]);
    expect(room.snapshot().hostId).toBe(bepy.playerId);
  });

  it("a host gone past the grace hands on to the oldest connected phone and takes the room back on return", async () => {
    const { room, bepy, mira, tomi } = await gameOfThree();
    room.handleDisconnect("bepy", 0);
    room.handleDisconnect("mira", 0);
    room.tick(HOST_GRACE_MS);
    expect(room.snapshot().hostId).toBe(tomi.playerId);
    await room.handleMessage("mira2", join("Mira", mira.token), HOST_GRACE_MS + 1_000);
    expect(room.snapshot().hostId).toBe(tomi.playerId);
    await room.handleMessage("bepy2", join("Bepy", bepy.token), HOST_RECLAIM_MS - 1); // the window counts from the drop, not from the grace
    expect(room.snapshot().hostId).toBe(bepy.playerId);
  });

  it("a guest reconnecting after the host's reclaim window closed does not become host", async () => {
    const { room, bepy, mira } = await gameOfThree();
    room.handleDisconnect("bepy", 0);
    room.tick(HOST_GRACE_MS);
    expect(room.snapshot().hostId).toBe(mira.playerId);
    room.tick(HOST_RECLAIM_MS);
    await room.handleMessage("bepy2", join("Bepy", bepy.token), HOST_RECLAIM_MS + 1);
    expect(room.snapshot().hostId).toBe(mira.playerId);
  });

  it("pruneConnections after a restart holds the host's seat through the grace like a drop does", async () => {
    const { room, bepy } = await gameOfThree();
    room.pruneConnections(["s"], 10_000);
    expect(room.snapshot().hostId).toBe(bepy.playerId);
    await room.handleMessage("bepy2", join("Bepy", bepy.token), 12_000);
    await room.handleMessage("mira2", join("Mira", "tok3"), 12_100);
    expect(room.snapshot().hostId).toBe(bepy.playerId);
  });

  it("a host whose phone keeps sending activity is never let go for idling, while a silent guest is", async () => {
    const { room, bepy, mira } = await gameOfThree();
    for (let t = ACTIVITY_HEARTBEAT_MS; t <= IDLE_KICK_MS * 2; t += ACTIVITY_HEARTBEAT_MS) {
      await room.handleMessage("bepy", { t: "activity" }, t);
      room.tick(t);
    }
    expect(room.snapshot().hostId).toBe(bepy.playerId);
    expect(room.snapshot().players[bepy.playerId].connected).toBe(true);
    expect(room.snapshot().players[mira.playerId].connected).toBe(false);
  });
});
