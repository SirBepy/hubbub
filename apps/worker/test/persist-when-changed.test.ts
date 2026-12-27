import { describe, it, expect, afterEach, vi } from "vitest";
import { env, reset, runInDurableObject } from "cloudflare:test";
import { createRoom, attach } from "./helpers.js";
import { ACTIVITY_COALESCE_MS } from "../src/room-do.js";

afterEach(async () => { await reset(); });

describe("storage writes", () => {
  // Every ignored message used to cost a full room write, so one phone could burn the free
  // plan's daily write quota without changing anything.
  it("skips the write for messages the room ignores", async () => {
    const code = await createRoom();
    const screen = await attach(code);
    screen.ws.send(JSON.stringify({ t: "attachScreen" }));
    await screen.next(); // roomCreated
    await screen.next(); // roomState

    const host = await attach(code);
    host.ws.send(JSON.stringify({ t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "🐱" }));
    await host.next(); // joined
    await host.next(); // roomState
    const guest = await attach(code);
    guest.ws.send(JSON.stringify({ t: "joinRoom", name: "Mira", colorId: 1, avatarId: "🐶" }));
    await guest.next(); // joined
    await guest.next(); // roomState

    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    let putCount = 0;
    await runInDurableObject(stub, async (_instance, state) => {
      const storage = state.storage as unknown as { put: (...args: unknown[]) => Promise<unknown> };
      const real = storage.put.bind(storage);
      vi.spyOn(storage, "put").mockImplementation((...args: unknown[]) => {
        putCount++;
        return real(...args);
      });
    });

    const before = Date.now();
    // Host-only, so the room drops each one without a reply.
    for (let i = 0; i < 50; i++) guest.ws.send(JSON.stringify({ t: "returnToLobby" }));
    // Re-sending the identity the guest already has changes nothing either; its roomState reply
    // proves every message above was handled first.
    guest.ws.send(JSON.stringify({ t: "setIdentity", name: "Mira", colorId: 1, avatarId: "🐶" }));
    await guest.next();

    expect(putCount).toBe(0);
    // The guest did use their phone, so their idle clock moved; that rides the lazy activity
    // window instead of costing a write now.
    const alarmAt = await runInDurableObject(stub, async (_instance, state) => state.storage.getAlarm());
    expect(alarmAt).not.toBeNull();
    expect(alarmAt!).toBeGreaterThanOrEqual(before + ACTIVITY_COALESCE_MS);

    // A real change still writes straight away.
    guest.ws.send(JSON.stringify({ t: "setIdentity", name: "Mira2", colorId: 1, avatarId: "🐶" }));
    await guest.next();
    expect(putCount).toBe(1);
  });
});
