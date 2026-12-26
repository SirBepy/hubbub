import { describe, it, expect, afterEach } from "vitest";
import { env, reset, runInDurableObject } from "cloudflare:test";
import { MAX_MESSAGE_BYTES } from "@hubbub/protocol";
import { createRoom, attach, type Conn } from "./helpers.js";

afterEach(async () => { await reset(); });

async function joinedRoom(): Promise<{ code: string; p1: Conn }> {
  const code = await createRoom();
  const screen = await attach(code);
  screen.ws.send(JSON.stringify({ t: "attachScreen" }));
  await screen.next(); // roomCreated
  await screen.next(); // roomState
  const p1 = await attach(code);
  p1.ws.send(JSON.stringify({ t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "🐱" }));
  await p1.next(); // joined
  await p1.next(); // roomState
  return { code, p1 };
}

describe("RoomDO message bounds", () => {
  it("closes a socket whose frame is over MAX_MESSAGE_BYTES before parsing it", async () => {
    const { p1 } = await joinedRoom();
    const closed = new Promise<number>((res) => p1.ws.addEventListener("close", (e) => res((e as CloseEvent).code)));
    p1.ws.send(JSON.stringify({ t: "action", payload: "x".repeat(MAX_MESSAGE_BYTES) }));
    expect(await closed).toBe(1009);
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
