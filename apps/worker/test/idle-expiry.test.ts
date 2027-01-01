import { describe, it, expect, afterEach } from "vitest";
import { env, reset, runInDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { ROOM_IDLE_MS } from "@hubbub/relay";
import { createRoom, attach, nextOfType } from "./helpers.js";

// pc-0111: an empty room's storage is deleted once its idle alarm fires past ROOM_IDLE_MS, and a
// reconnect inside that window keeps it. The clock is seeded into the stored snapshot rather than
// waited for: runDurableObjectAlarm fires the alarm now whatever its time.

afterEach(async () => { await reset(); });

async function seedEmptySince(code: string, emptySince: number): Promise<ReturnType<typeof env.ROOM.get>> {
  const stub = env.ROOM.get(env.ROOM.idFromName(code));
  await runInDurableObject(stub, async (instance, state) => {
    const snap = (await state.storage.get("room")) as Record<string, unknown>;
    await state.storage.put("room", { ...snap, emptySince });
    (instance as unknown as { room: undefined }).room = undefined; // the next wake reloads the seeded snapshot
  });
  return stub;
}

describe("RoomDO idle expiry", () => {
  it("arms an alarm for the idle deadline when the room is created", async () => {
    const code = await createRoom();
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    const alarmAt = await runInDurableObject(stub, async (_instance, state) => state.storage.getAlarm());
    expect(alarmAt).not.toBeNull();
    expect(Math.abs(alarmAt! - (Date.now() + ROOM_IDLE_MS))).toBeLessThan(60_000);
  });

  it("deletes every stored key and the alarm once an empty room's alarm fires past the window", async () => {
    const code = await createRoom();
    const stub = await seedEmptySince(code, Date.now() - ROOM_IDLE_MS - 1);

    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const { keys, alarm } = await runInDurableObject(stub, async (_instance, state) => ({
      keys: [...(await state.storage.list()).keys()],
      alarm: await state.storage.getAlarm(),
    }));
    expect(keys).toEqual([]);
    expect(alarm).toBeNull();
    expect((await attach(code)).status).toBe(404);
  });

  it("keeps an empty room that is still inside the window, and a reconnect then works", async () => {
    const code = await createRoom();
    const stub = await seedEmptySince(code, Date.now() - 60_000);

    await runDurableObjectAlarm(stub);

    const stored = await runInDurableObject(stub, async (_instance, state) => state.storage.get("room"));
    expect(stored).toBeTruthy();
    const screen = await attach(code);
    expect(screen.status).toBe(101);
    screen.ws.send(JSON.stringify({ t: "attachScreen" }));
    expect((await nextOfType(screen, "roomCreated")).code).toBe(code);
  });

  it("does not expire a room that has a screen attached, however old its stored clock", async () => {
    const code = await createRoom();
    const screen = await attach(code);
    screen.ws.send(JSON.stringify({ t: "attachScreen" }));
    await nextOfType(screen, "roomState");
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    const emptySince = await runInDurableObject(stub, async (_instance, state) => (await state.storage.get<{ emptySince: number | null }>("room"))!.emptySince);
    expect(emptySince).toBeNull();

    await runDurableObjectAlarm(stub);
    expect(await runInDurableObject(stub, async (_instance, state) => state.storage.get("room"))).toBeTruthy();
  });
});
