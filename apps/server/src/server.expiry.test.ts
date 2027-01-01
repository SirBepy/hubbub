import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { WebSocket } from "ws";
import { createRoomHttp, roomSocketUrl } from "@hubbub/protocol";
import { ROOM_IDLE_MS, noopLogger } from "@hubbub/relay";
import { createServer } from "./server.js";

// pc-0111: an empty room is dropped after ROOM_IDLE_MS, so its code stops resolving. Fake time
// follows real time (shouldAdvanceTime) so sockets still work, as in server.presence.test.ts.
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
function nextOf(ws: WebSocket, t: string) {
  return new Promise<any>((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`no ${t}`)), 4000);
    const h = (m: any) => { const msg = JSON.parse(m.toString()); if (msg.t === t) { clearTimeout(timer); ws.off("message", h); res(msg); } };
    ws.on("message", h);
  });
}
/** The status a fresh /room/:code upgrade gets, or 101 when it opens. */
const upgradeStatus = (base: string, code: string) =>
  new Promise<number>((resolve) => {
    const ws = new WebSocket(roomSocketUrl(base, code));
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode!));
    ws.on("error", () => {});
    ws.on("open", () => { ws.close(); resolve(101); });
  });

/** Lets the server see a client's close before the fake clock jumps, else the idle clock would start after the jump. */
async function serverSawClose() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

async function start() {
  handle = createServer(0, {}, {}, noopLogger);
  const port = (handle.server.address() as { port: number }).port;
  const base = `ws://127.0.0.1:${port}`;
  return { base, code: await createRoomHttp(base) };
}

describe("idle room expiry", () => {
  it("404s a room nobody ever attached to once the idle window is past", async () => {
    const { base, code } = await start();
    await vi.advanceTimersByTimeAsync(ROOM_IDLE_MS - 1_000);
    expect(await upgradeStatus(base, code)).toBe(101);
    await vi.advanceTimersByTimeAsync(ROOM_IDLE_MS + 1_000);
    expect(await upgradeStatus(base, code)).toBe(404);
  });

  it("404s a room once its last connection has been gone past the window", async () => {
    const { base, code } = await start();
    const screen = await openWs(roomSocketUrl(base, code));
    screen.send(JSON.stringify({ t: "attachScreen" }));
    await nextOf(screen, "roomCreated");
    // A long session is not idleness: only time since the last connection left counts.
    await vi.advanceTimersByTimeAsync(ROOM_IDLE_MS * 3);
    expect(await upgradeStatus(base, code)).toBe(101);
    const closed = new Promise<void>((r) => screen.on("close", () => r()));
    screen.close();
    await closed;
    await serverSawClose();
    await vi.advanceTimersByTimeAsync(ROOM_IDLE_MS + 1_000);
    expect(await upgradeStatus(base, code)).toBe(404);
  });

  it("closes a socket that connected but never attached when its room expires", async () => {
    const { base, code } = await start();
    const lurker = await openWs(roomSocketUrl(base, code));
    const closed = new Promise<number>((r) => lurker.on("close", (c) => r(c)));
    await vi.advanceTimersByTimeAsync(ROOM_IDLE_MS + 1_000);
    expect(await closed).toBe(1001);
  });

  it("keeps the room for a phone that comes back inside the window", async () => {
    const { base, code } = await start();
    const screen = await openWs(roomSocketUrl(base, code));
    screen.send(JSON.stringify({ t: "attachScreen" }));
    const { screenToken } = await nextOf(screen, "roomCreated");
    const closed = new Promise<void>((r) => screen.on("close", () => r()));
    screen.close();
    await closed;
    await serverSawClose();
    await vi.advanceTimersByTimeAsync(ROOM_IDLE_MS - 5_000);
    const back = await openWs(roomSocketUrl(base, code));
    back.send(JSON.stringify({ t: "attachScreen", token: screenToken }));
    await nextOf(back, "roomCreated");
    await vi.advanceTimersByTimeAsync(ROOM_IDLE_MS);
    expect(await upgradeStatus(base, code)).toBe(101);
    back.close();
  });
});
