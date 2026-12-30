import { describe, it, expect, afterEach } from "vitest";
import { env, reset, runInDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { IDLE_KICK_MS } from "@hubbub/protocol";
import { REMOVED_CLOSE_CODE, type RoomSnapshot } from "@hubbub/relay";
import { createRoom, attach, type Conn } from "./helpers.js";

afterEach(async () => { await reset(); });

async function roomWithTwo() {
  const code = await createRoom();
  const screen = await attach(code);
  screen.ws.send(JSON.stringify({ t: "attachScreen" }));
  await screen.next(); // roomCreated
  await screen.next(); // roomState
  const p1 = await attach(code);
  p1.ws.send(JSON.stringify({ t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "🐱" }));
  const j1 = await p1.next();
  await p1.next(); // roomState
  await screen.next();
  const p2 = await attach(code);
  p2.ws.send(JSON.stringify({ t: "joinRoom", name: "Mira", colorId: 1, avatarId: "🐶" }));
  const j2 = await p2.next();
  await p2.next(); // roomState
  await screen.next();
  const stub = env.ROOM.get(env.ROOM.idFromName(code));
  return { stub, screen, p1, p2, id1: j1.playerId as string, id2: j2.playerId as string };
}

type Stub = ReturnType<typeof env.ROOM.get>;
const stored = (stub: Stub) =>
  runInDurableObject(stub, async (_instance, state) => (await state.storage.get("room")) as RoomSnapshot);
/** Workerd's clock cannot be skipped, so a test moves the room's own timestamps into the past
 * instead, then drops the in-memory Room so the alarm reads them back. */
const rewrite = (stub: Stub, edit: (snap: RoomSnapshot) => RoomSnapshot) =>
  runInDurableObject(stub, async (instance, state) => {
    await state.storage.put("room", edit((await state.storage.get("room")) as RoomSnapshot));
    (instance as unknown as { room: undefined }).room = undefined;
  });
async function nextMatching(conn: Conn, pred: (msg: any) => boolean): Promise<any> {
  for (let i = 0; i < 20; i++) {
    const msg = await conn.next();
    if (pred(msg)) return msg;
  }
  throw new Error("no matching message");
}

describe("relay timers on the Durable Object", () => {
  it("points the alarm at a dropped host's grace, and the alarm hands host on", async () => {
    const { stub, screen, p1, id1, id2 } = await roomWithTwo();
    p1.ws.close();
    let snap = await stored(stub);
    for (let i = 0; i < 50 && !snap.hostGrace; i++) {
      await new Promise((r) => setTimeout(r, 20));
      snap = await stored(stub);
    }
    expect(snap.hostGrace?.playerId).toBe(id1);
    expect(await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm())).toBe(snap.hostGrace!.until);

    await rewrite(stub, (s) => ({ ...s, hostGrace: { ...s.hostGrace!, until: Date.now() - 1 } }));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const state = await nextMatching(screen, (m) => m.t === "roomState");
    expect(state.hostId).toBe(id2);
    expect((await stored(stub)).hostReclaim?.playerId).toBe(id1);
  });

  it("an alarm past a player's idle limit lets them go and closes their socket", async () => {
    const { stub, p2, id1, id2 } = await roomWithTwo();
    const closed = new Promise<number>((r) => p2.ws.addEventListener("close", (e) => r(e.code)));
    // The idle limit itself is on the alarm, not only some write coming due.
    const joined = await stored(stub);
    const alarm = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
    expect(alarm).not.toBeNull();
    expect(alarm!).toBeLessThanOrEqual(Math.min(...Object.values(joined.lastActiveAt)) + IDLE_KICK_MS);
    await rewrite(stub, (s) => ({ ...s, lastActiveAt: { [id1]: Date.now(), [id2]: Date.now() - IDLE_KICK_MS - 1 } }));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await nextMatching(p2, (m) => m.t === "error")).code).toBe("idle");
    expect(await closed).toBe(REMOVED_CLOSE_CODE);
    const snap = await stored(stub);
    expect(snap.players[id2].connected).toBe(false);
    expect(snap.players[id1].connected).toBe(true);
  });

  it("the host's kick reaches the kicked phone and is written at once", async () => {
    const { stub, p1, p2, id2 } = await roomWithTwo();
    p1.ws.send(JSON.stringify({ t: "kickPlayer", playerId: id2 }));
    expect((await nextMatching(p2, (m) => m.t === "error")).code).toBe("kicked");
    // Deleted, not just disconnected: the stored seat and its token are gone.
    expect((await stored(stub)).players[id2]).toBeUndefined();
  });
});
