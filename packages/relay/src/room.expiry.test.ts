import { describe, it, expect } from "vitest";
import { ROOM_IDLE_MS, Room } from "./room.js";
import type { GameCatalog, TokenSource } from "./types.js";

// pc-0111: a room with nobody attached expires after ROOM_IDLE_MS, and any attach inside that
// window keeps it. The room only reports it (isExpired, nextDeadline); its host deletes it.

function fakeTokens(): TokenSource {
  let n = 0;
  return { next: () => `tok${n++}` };
}
const catalog = (): GameCatalog => ({ summaries: [], settingsSchema: () => null, setup: async (_id, o) => o });
const join = (name: string, token?: string) => ({ t: "joinRoom" as const, name, colorId: 0, avatarId: "x", token });
const newRoom = () => Room.create("ABCD", catalog(), fakeTokens());

describe("room idle expiry", () => {
  it("a room nobody ever attached to expires ROOM_IDLE_MS after its clock started", () => {
    const room = newRoom();
    expect(room.isExpired(ROOM_IDLE_MS * 10)).toBe(false); // no clock yet: the host has not started it
    room.syncEmpty(1_000);
    expect(room.nextDeadline()).toBe(1_000 + ROOM_IDLE_MS);
    expect(room.isExpired(1_000 + ROOM_IDLE_MS - 1)).toBe(false);
    expect(room.isExpired(1_000 + ROOM_IDLE_MS)).toBe(true);
  });

  it("the clock starts when the last connection leaves, not when the first of two does", async () => {
    const room = newRoom();
    room.syncEmpty(0);
    await room.handleMessage("s", { t: "attachScreen" }, 100);
    await room.handleMessage("p", join("Ann"), 100);
    expect(room.nextDeadline()).not.toBe(ROOM_IDLE_MS);
    room.handleDisconnect("p", 5_000);
    expect(room.isExpired(5_000 + ROOM_IDLE_MS)).toBe(false);
    room.handleDisconnect("s", 6_000);
    expect(room.isExpired(6_000 + ROOM_IDLE_MS - 1)).toBe(false);
    expect(room.isExpired(6_000 + ROOM_IDLE_MS)).toBe(true);
  });

  it("a phone rejoining inside the window keeps the room and stops the clock", async () => {
    const room = newRoom();
    await room.handleMessage("s", { t: "attachScreen" }, 0);
    const out = await room.handleMessage("p", join("Ann"), 0);
    const token = (out.find((o) => o.to === "conn" && o.msg.t === "joined") as { msg: { token: string } }).msg.token;
    room.handleDisconnect("p", 1_000);
    room.handleDisconnect("s", 1_000);
    await room.handleMessage("p2", join("Ann", token), ROOM_IDLE_MS - 1);
    expect(room.isExpired(1_000 + ROOM_IDLE_MS + 5_000)).toBe(false);
  });

  it("a screen reattaching inside the window keeps the room", async () => {
    const room = newRoom();
    const created = await room.handleMessage("s", { t: "attachScreen" }, 0);
    const screenToken = (created.find((o) => o.to === "conn" && o.msg.t === "roomCreated") as { msg: { screenToken: string } }).msg.screenToken;
    room.handleDisconnect("s", 1_000);
    await room.handleMessage("s2", { t: "attachScreen", token: screenToken }, 1_000 + ROOM_IDLE_MS - 1);
    expect(room.isExpired(1_000 + ROOM_IDLE_MS * 2)).toBe(false);
  });

  it("idle players being let go leaves the room expiring from that moment", async () => {
    const room = newRoom();
    await room.handleMessage("p", join("Ann"), 0);
    room.tick(10 * 60_000);
    expect(room.connIds()).toEqual([]);
    expect(room.isExpired(10 * 60_000 + ROOM_IDLE_MS)).toBe(true);
  });

  it("survives a snapshot round trip, and a snapshot from before the field existed reads as no clock", () => {
    const room = newRoom();
    room.syncEmpty(500);
    const back = Room.fromSnapshot(JSON.parse(JSON.stringify(room.snapshot())), catalog(), fakeTokens());
    expect(back.isExpired(500 + ROOM_IDLE_MS)).toBe(true);

    const legacy = room.snapshot();
    delete (legacy as { emptySince?: number | null }).emptySince;
    const old = Room.fromSnapshot(legacy, catalog(), fakeTokens());
    expect(old.isExpired(Number.MAX_SAFE_INTEGER)).toBe(false);
    old.syncEmpty(2_000);
    expect(old.isExpired(2_000 + ROOM_IDLE_MS)).toBe(true);
  });
});
