import { describe, it, expect, afterEach } from "vitest";
import { connect, type Socket } from "node:net";
import { WebSocket } from "ws";
import { MAX_MESSAGE_BYTES, createRoomHttp, roomSocketUrl } from "@hubbub/protocol";
import { noopLogger } from "@hubbub/relay";
import { createServer } from "./server.js";

// Every test here is one hostile LAN client against a relay that also runs inside the desktop
// host's Electron main process: an exception escaping a listener ends the whole app.

let handle: ReturnType<typeof createServer> | undefined;
afterEach(async () => await handle?.close());

function start() {
  handle = createServer(0, {}, {}, noopLogger);
  const port = (handle.server.address() as { port: number }).port;
  return { port, base: `ws://127.0.0.1:${port}` };
}

const open = (url: string) =>
  new Promise<WebSocket>((res, rej) => { const ws = new WebSocket(url); ws.on("open", () => res(ws)); ws.on("error", rej); });
const nextOf = (ws: WebSocket, t: string) =>
  new Promise<any>((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`timeout waiting for "${t}"`)), 4000);
    const h = (m: any) => { const msg = JSON.parse(m.toString()); if (msg.t === t) { clearTimeout(timer); ws.off("message", h); res(msg); } };
    ws.on("message", h);
  });
const closed = (ws: WebSocket) => new Promise<number>((res) => ws.on("close", (code) => res(code)));

/** Raw TCP so the request line is sent byte for byte: a WebSocket client would normalise it. */
function rawRequest(port: number, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () => sock.write(request));
    let data = "";
    sock.on("data", (d) => { data += d.toString(); });
    sock.on("close", () => resolve(data));
    sock.on("error", reject);
  });
}

const upgradeRequest = (path: string) =>
  `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
  `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`;

/** Completes a real handshake by hand and resolves once the 101 arrives, so the test can then
 * write frames ws's own client would refuse to produce. */
function rawHandshake(port: number, path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1", () => sock.write(upgradeRequest(path)));
    sock.once("data", (d) => (d.toString().startsWith("HTTP/1.1 101") ? resolve(sock) : reject(new Error(d.toString()))));
    sock.on("error", () => {});
  });
}

/** A masked client text frame (clients must mask) carrying exactly these payload bytes. */
function textFrame(payload: Buffer): Buffer {
  const mask = Buffer.from([1, 2, 3, 4]);
  const body = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
  return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, body]);
}

async function joinWorks(base: string): Promise<boolean> {
  const code = await createRoomHttp(base.replace("ws://", "http://"));
  const screen = await open(roomSocketUrl(base, code));
  screen.send(JSON.stringify({ t: "attachScreen" }));
  await nextOf(screen, "roomCreated");
  const p = await open(roomSocketUrl(base, code));
  p.send(JSON.stringify({ t: "joinRoom", name: "Ann", colorId: 0, avatarId: "🐱" }));
  await nextOf(p, "joined");
  screen.close();
  p.close();
  return true;
}

describe("relay robustness against one hostile client", () => {
  it("answers a malformed percent-escape in the upgrade path with 404 and keeps serving", async () => {
    const { port, base } = start();
    const reply = await rawRequest(port, upgradeRequest("/room/%E0%A4%A"));
    expect(reply.startsWith("HTTP/1.1 404")).toBe(true);
    expect(await joinWorks(base)).toBe(true);
  });

  it("closes a socket that sends a frame with invalid UTF-8 and keeps serving", async () => {
    const { port, base } = start();
    const code = await createRoomHttp(base.replace("ws://", "http://"));
    const sock = await rawHandshake(port, `/room/${code}`);
    const ended = new Promise<void>((res) => sock.on("close", () => res()));
    sock.write(textFrame(Buffer.from([0xff, 0xfe])));
    await ended;
    expect(await joinWorks(base)).toBe(true);
  });

  it("closes only the socket whose message is over the size cap", async () => {
    const { base } = start();
    const code = await createRoomHttp(base.replace("ws://", "http://"));
    const screen = await open(roomSocketUrl(base, code));
    screen.send(JSON.stringify({ t: "attachScreen" }));
    await nextOf(screen, "roomCreated");

    const big = await open(roomSocketUrl(base, code));
    const bigClosed = closed(big);
    big.send(JSON.stringify({ t: "action", payload: "x".repeat(MAX_MESSAGE_BYTES) }));
    expect(await bigClosed).toBe(1009);

    expect(screen.readyState).toBe(WebSocket.OPEN);
    expect(await joinWorks(base)).toBe(true);
    screen.close();
  });

  it("answers a stream of invalid JSON once, then closes that socket", async () => {
    const { base } = start();
    const code = await createRoomHttp(base.replace("ws://", "http://"));
    const ws = await open(roomSocketUrl(base, code));
    const replies: any[] = [];
    ws.on("message", (m) => replies.push(JSON.parse(m.toString())));
    const wsClosed = closed(ws);
    for (let i = 0; i < 50; i++) ws.send("{not json");
    expect(await wsClosed).toBe(1008);
    expect(replies.filter((r) => r.code === "bad_message")).toHaveLength(1);
    expect(await joinWorks(base)).toBe(true);
  });
});
