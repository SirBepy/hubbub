import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { WebSocket } from "ws";
import { IDLE_KICK_MS, createRoomHttp, roomSocketUrl } from "@hubbub/protocol";
import { HOST_GRACE_MS, REMOVED_CLOSE_CODE, noopLogger } from "@hubbub/relay";
import { createServer } from "./server.js";

// The relay's own timers (host grace, idle players) are driven by the server, not the room: these
// check that wiring end to end. Fake time follows real time (shouldAdvanceTime) so sockets still
// work, and a test jumps it forward instead of waiting minutes.
let handle: ReturnType<typeof createServer> | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
});
afterEach(async () => {
  await handle?.close();
  handle = undefined;
  vi.useRealTimers();
});

const openWs = (url: string) =>
  new Promise<WebSocket>((res) => {
    const ws = new WebSocket(url);
    ws.on("open", () => res(ws));
  });
/** Every message from the moment of connecting, so a reply that beats a listener is not lost. */
function inbox(ws: WebSocket) {
  const seen: any[] = [];
  ws.on("message", (m) => seen.push(JSON.parse(m.toString())));
  return {
    seen,
    async waitFor(pred: (msg: any) => boolean): Promise<any> {
      for (let i = 0; i < 200; i++) {
        const hit = seen.find(pred);
        if (hit) return hit;
        await new Promise((r) => setImmediate(r));
      }
      throw new Error("message never arrived");
    },
  };
}

async function roomWithTwo() {
  handle = createServer(0, {}, {}, noopLogger);
  const port = (handle.server.address() as { port: number }).port;
  const base = `ws://127.0.0.1:${port}`;
  const code = await createRoomHttp(base);
  const screen = await openWs(roomSocketUrl(base, code));
  const tv = inbox(screen);
  screen.send(JSON.stringify({ t: "attachScreen" }));
  await tv.waitFor((m) => m.t === "roomCreated");

  const ann = await openWs(roomSocketUrl(base, code));
  const annIn = inbox(ann);
  ann.send(JSON.stringify({ t: "joinRoom", name: "Ann", colorId: 0, avatarId: "🦊" }));
  const a = await annIn.waitFor((m) => m.t === "joined");
  const bo = await openWs(roomSocketUrl(base, code));
  const boIn = inbox(bo);
  bo.send(JSON.stringify({ t: "joinRoom", name: "Bo", colorId: 1, avatarId: "🐙" }));
  const b = await boIn.waitFor((m) => m.t === "joined");
  return { base, code, screen, tv, ann, a, bo, boIn, b };
}

describe("relay timers on the local server", () => {
  it("holds host through a refresh-length drop, then hands it on once the grace runs out", async () => {
    const { tv, ann, a, b } = await roomWithTwo();
    tv.seen.length = 0;
    // The client's close completes the handshake, so the server has seen the drop by then.
    await new Promise((r) => { ann.on("close", r); ann.close(); });
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(HOST_GRACE_MS - 1_000);
    expect(tv.seen.filter((m) => m.t === "roomState")).toEqual([]);

    await vi.advanceTimersByTimeAsync(1_000);
    const state = await tv.waitFor((m) => m.t === "roomState");
    expect(state.hostId).toBe(b.playerId);
    expect(state.players.find((p: any) => p.id === a.playerId).connected).toBe(false);
  });

  it("lets an idle phone go with a reason and a close, and its token still rejoins the same slot", async () => {
    const { base, code, ann, bo, boIn, b } = await roomWithTwo();
    const closed = new Promise<number>((r) => bo.on("close", (c) => r(c)));
    let annClosed = false;
    ann.on("close", () => { annClosed = true; });
    // Ann keeps using her phone; Bo does nothing.
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(IDLE_KICK_MS / 6 - 1_000);
      ann.send(JSON.stringify({ t: "activity" }));
    }
    await vi.advanceTimersByTimeAsync(6_000);
    expect((await boIn.waitFor((m) => m.t === "error")).code).toBe("idle");
    expect(await closed).toBe(REMOVED_CLOSE_CODE);
    // Her heartbeats counted, so only Bo went.
    expect(annClosed).toBe(false);

    const back = await openWs(roomSocketUrl(base, code));
    const backIn = inbox(back);
    back.send(JSON.stringify({ t: "joinRoom", name: "Bo", colorId: 1, avatarId: "🐙", token: b.token }));
    expect((await backIn.waitFor((m) => m.t === "joined")).playerId).toBe(b.playerId);
    back.close();
    ann.close();
  });
});
