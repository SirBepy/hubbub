import { describe, it, expect, afterEach } from "vitest";
import { env, reset, evictDurableObject, runInDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { createRoom, attach } from "./helpers.js";

afterEach(async () => { await reset(); });

describe("Durable Object hibernation", () => {
  it("keeps room state and already-open sockets working after an eviction", async () => {
    const code = await createRoom();
    const screen = await attach(code);
    screen.ws.send(JSON.stringify({ t: "attachScreen" }));
    await screen.next(); // roomCreated
    await screen.next(); // roomState

    const p1 = await attach(code);
    p1.ws.send(JSON.stringify({ t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "🐱" }));
    await p1.next(); // joined
    await p1.next(); // roomState
    await screen.next(); // roomState reflecting Bepy

    // Tears down the DO's in-memory instance (Room object, codeFails counter) while keeping
    // ctx.storage and hibernating the still-open sockets - this is what a real idle DO does.
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    await evictDurableObject(stub, { webSockets: "hibernate" });

    const p2 = await attach(code);
    p2.ws.send(JSON.stringify({ t: "joinRoom", name: "Mira", colorId: 1, avatarId: "🐶" }));
    await p2.next(); // joined
    const stateAfterP2 = await p2.next(); // roomState

    // Rehydrated from ctx.storage: Bepy (joined pre-eviction) is still known.
    expect(stateAfterP2.players.map((p: any) => p.name).sort()).toEqual(["Bepy", "Mira"]);

    // The pre-eviction screen socket is still live and reachable via state.getWebSockets() on
    // wake, not a since-cleared in-memory connId map.
    const screenSees = await screen.next();
    expect(screenSees.players.map((p: any) => p.name).sort()).toEqual(["Bepy", "Mira"]);
  });

  it("drops connections whose sockets did not survive a restart, so their players stop holding host", async () => {
    const code = await createRoom();
    const stub = env.ROOM.get(env.ROOM.idFromName(code));

    // A deploy restarts the DO and drops every socket without a webSocketClose, so storage keeps
    // the dead connection and its player as "connected" host. Planted directly: the test runtime
    // has no way to drop a socket silently.
    await runInDurableObject(stub, async (_instance, state) => {
      const snap = (await state.storage.get<any>("room"))!;
      snap.players.ghost = { id: "ghost", name: "Ghost", colorId: 2, avatarId: "🐸", connected: true, token: "g".repeat(32) };
      snap.connections["dead-conn"] = { role: "controller", playerId: "ghost" };
      snap.hostId = "ghost";
      await state.storage.put("room", snap);
    });
    await evictDurableObject(stub, { webSockets: "hibernate" });

    const p1 = await attach(code);
    p1.ws.send(JSON.stringify({ t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "🐱" }));
    const joined = await p1.next();
    await p1.next(); // roomState: the ghost is still inside a dropped host's grace

    // Workerd's clock cannot be skipped, so the grace is moved into the past for the alarm to find.
    await runInDurableObject(stub, async (instance, state) => {
      const snap = (await state.storage.get<any>("room"))!;
      await state.storage.put("room", { ...snap, hostGrace: { playerId: "ghost", until: Date.now() - 1 } });
      (instance as unknown as { room: undefined }).room = undefined;
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const state = await p1.next(); // roomState

    expect(state.players.find((p: any) => p.id === "ghost").connected).toBe(false);
    expect(state.hostId).toBe(joined.playerId);
  });
});
