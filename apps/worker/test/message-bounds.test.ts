import { describe, it, expect, afterEach } from "vitest";
import { env, reset, runInDurableObject } from "cloudflare:test";
import { MAX_MESSAGE_BYTES } from "@hubbub/protocol";
import { createRoom, attach, type Conn } from "./helpers.js";

afterEach(async () => { await reset(); });

async function joinedRoom(): Promise<{ code: string; screen: Conn; p1: Conn }> {
  const code = await createRoom();
  const screen = await attach(code);
  screen.ws.send(JSON.stringify({ t: "attachScreen" }));
  await screen.next(); // roomCreated
  await screen.next(); // roomState
  const p1 = await attach(code);
  p1.ws.send(JSON.stringify({ t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "🐱" }));
  await p1.next(); // joined
  await p1.next(); // roomState
  return { code, screen, p1 };
}

describe("RoomDO message bounds", () => {
  it("closes a socket whose frame is over MAX_MESSAGE_BYTES before parsing it", async () => {
    const { p1 } = await joinedRoom();
    const closed = new Promise<number>((res) => p1.ws.addEventListener("close", (e) => res((e as CloseEvent).code)));
    p1.ws.send(JSON.stringify({ t: "action", payload: "x".repeat(MAX_MESSAGE_BYTES) }));
    expect(await closed).toBe(1009);
  });

  // Each "é" is one UTF-16 unit but two UTF-8 bytes, so the string's length alone passes the cap.
  it("measures a frame's cap in bytes, not string length", async () => {
    const { p1 } = await joinedRoom();
    const closed = new Promise<number>((res) => p1.ws.addEventListener("close", (e) => res((e as CloseEvent).code)));
    p1.ws.send(JSON.stringify({ t: "action", payload: "é".repeat(MAX_MESSAGE_BYTES / 2 + 16) }));
    expect(await closed).toBe(1009);
  });

  it("retries a failing write once per coalescing window, not once per game state push", async () => {
    const { code, screen, p1 } = await joinedRoom();
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    await runInDurableObject(stub, async (instance, state) => {
      const snap = (await state.storage.get("room")) as Record<string, unknown>;
      await state.storage.put("room", { ...snap, mode: "in-game", currentGameId: "bounds-fixture" });
      (instance as unknown as { room: undefined }).room = undefined;
    });
    let attempts = 0;
    await runInDurableObject(stub, async (_instance, state) => {
      (state.storage as unknown as { put: () => Promise<void> }).put = async () => {
        attempts++;
        throw new Error("value too large");
      };
    });

    p1.ws.send(JSON.stringify({ t: "setIdentity", name: "Bepy2", colorId: 0, avatarId: "🐱" }));
    await p1.next(); // roomState; its write failed, so the room stays unsaved
    expect(attempts).toBe(1);

    const nextGameState = async () => {
      for (;;) if ((await screen.next()).t === "gameState") return;
    };
    for (let i = 0; i < 20; i++) {
      screen.ws.send(JSON.stringify({ t: "gameStatePush", gameId: "bounds-fixture", state: { i } }));
      await nextGameState(); // the echo proves this push was handled
    }
    expect(attempts).toBe(1); // the retry waits for the alarm
  });

  it("still broadcasts a change when the storage write behind it fails", async () => {
    const { code, p1 } = await joinedRoom();
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    await runInDurableObject(stub, async (_instance, state) => {
      (state.storage as unknown as { put: () => Promise<void> }).put = async () => { throw new Error("value too large"); };
    });

    p1.ws.send(JSON.stringify({ t: "setIdentity", name: "Bepy2", colorId: 0, avatarId: "🐱" }));
    const msg = await p1.next();
    expect(msg.t).toBe("roomState");
    expect(msg.players.map((p: { name: string }) => p.name)).toContain("Bepy2");
  });

  it("answers a stream of invalid JSON once, then closes that socket", async () => {
    const { p1 } = await joinedRoom();
    const closed = new Promise<number>((res) => p1.ws.addEventListener("close", (e) => res((e as CloseEvent).code)));
    for (let i = 0; i < 50; i++) p1.ws.send("{not json");
    expect(await closed).toBe(1008);
    expect((await p1.next()).code).toBe("bad_message");
    await expect(p1.next()).rejects.toThrow("timeout");
  });
});
