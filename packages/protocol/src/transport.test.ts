import { describe, it, expect, afterEach } from "vitest";
import { WebSocket as WsWebSocket, WebSocketServer } from "ws";
import { WebSocketClientTransport } from "./transport.js";

// transport.ts is browser code, where WebSocket is always global. Node only gained it globally
// in 22, so without this the suite would silently raise the repo's real Node floor to 22.
globalThis.WebSocket ??= WsWebSocket as unknown as typeof globalThis.WebSocket;

let wss: WebSocketServer | undefined;
afterEach(() => wss?.close());

describe("WebSocketClientTransport", () => {
  it("connects, sends a typed message, and receives a typed reply", async () => {
    wss = new WebSocketServer({ port: 0 });
    await new Promise((r) => wss!.on("listening", r));
    const { port } = wss.address() as { port: number };

    wss.on("connection", (ws) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.t === "attachScreen") {
          ws.send(JSON.stringify({ t: "roomCreated", code: "ABCD" }));
        }
      });
    });

    const t = new WebSocketClientTransport(`ws://localhost:${port}`);
    await t.connect();
    const got = await new Promise((resolve) => {
      t.onMessage(resolve);
      t.send({ t: "attachScreen" });
    });
    expect(got).toEqual({ t: "roomCreated", code: "ABCD" });
    t.close();
  });

  async function listening() {
    wss = new WebSocketServer({ port: 0 });
    await new Promise((r) => wss!.on("listening", r));
    return (wss.address() as { port: number }).port;
  }
  const nextConnection = () => new Promise<WsWebSocket>((r) => wss!.once("connection", r));
  const fast = { baseDelayMs: 5, maxDelayMs: 20 };

  it("reopens after the server drops the socket, fires onReconnect, and sends on the new socket", async () => {
    const port = await listening();
    const first = nextConnection();
    const t = new WebSocketClientTransport(`ws://localhost:${port}`, { reconnect: fast });
    await t.connect();
    const reconnected = new Promise<void>((r) => t.onReconnect(r));
    const second = nextConnection();
    (await first).terminate();

    await reconnected;
    const server2 = await second;
    const got = new Promise<string>((r) => server2.once("message", (raw) => r(raw.toString())));
    t.send({ t: "attachScreen", token: "abc" });
    expect(JSON.parse(await got)).toEqual({ t: "attachScreen", token: "abc" });
    t.close();
  });

  it("keeps retrying while the server is unreachable, then reconnects once it is back", async () => {
    const port = await listening();
    const first = nextConnection();
    // Windows takes ~2s to refuse a dead port, so the attempt timeout is what keeps retries moving.
    const t = new WebSocketClientTransport(`ws://127.0.0.1:${port}`, { reconnect: { ...fast, attemptTimeoutMs: 30 } });
    await t.connect();
    // Stop listening BEFORE dropping the socket, or the first retry lands on the old server.
    const stopped = new Promise<void>((r) => wss!.close(() => r()));
    (await first).terminate();
    await stopped;
    await new Promise((r) => setTimeout(r, 60)); // several failed attempts against a dead port

    wss = new WebSocketServer({ port });
    const reconnected = new Promise<void>((r) => t.onReconnect(r));
    await reconnected;
    t.close();
  }, 10_000);

  it("keeps backing off against a server that accepts and then drops every socket", async () => {
    const port = await listening();
    const t = new WebSocketClientTransport(`ws://127.0.0.1:${port}`, { reconnect: { baseDelayMs: 20, maxDelayMs: 2_000 } });
    const first = nextConnection();
    await t.connect();
    let connections = 0;
    wss!.on("connection", (ws) => {
      connections++;
      ws.terminate();
    });
    (await first).terminate();
    await new Promise((r) => setTimeout(r, 400));
    t.close();
    // Growing delays (10-20, 20-40, 40-80, 80-160ms...) fit about 5 redials in 400ms; a backoff
    // that reset on every open would redial every 10-20ms.
    expect(connections).toBeLessThan(8);
  });

  it("stops retrying and fires onGiveUp once after the outage outlasts giveUpAfterMs", async () => {
    const port = await listening();
    const first = nextConnection();
    let gaveUp = 0;
    const t = new WebSocketClientTransport(`ws://127.0.0.1:${port}`, {
      reconnect: { ...fast, attemptTimeoutMs: 30, giveUpAfterMs: 120, onGiveUp: () => gaveUp++ },
    });
    await t.connect();
    const stopped = new Promise<void>((r) => wss!.close(() => r()));
    (await first).terminate();
    await stopped;
    await new Promise((r) => setTimeout(r, 60));
    expect(gaveUp).toBe(0); // still inside the window: keeps dialling

    await new Promise((r) => setTimeout(r, 120));
    expect(gaveUp).toBe(1);

    // The server coming back must not revive a transport that has given up.
    wss = new WebSocketServer({ port });
    let connections = 0;
    wss.on("connection", () => connections++);
    await new Promise((r) => setTimeout(r, 100));
    expect(connections).toBe(0);
    expect(gaveUp).toBe(1);
    t.close();
  }, 10_000);

  it("does not give up once the relay answers: the outage clock restarts from the next drop", async () => {
    const port = await listening();
    let gaveUp = 0;
    const t = new WebSocketClientTransport(`ws://127.0.0.1:${port}`, {
      reconnect: { ...fast, giveUpAfterMs: 150, onGiveUp: () => gaveUp++ },
    });
    const first = nextConnection();
    await t.connect();
    const second = nextConnection();
    (await first).terminate();
    const server2 = await second;
    server2.send(JSON.stringify({ t: "roomCreated", code: "ABCD" }));
    await new Promise((r) => setTimeout(r, 250));
    expect(gaveUp).toBe(0);
    t.close();
  }, 10_000);

  it("does not reconnect after a deliberate close()", async () => {
    const port = await listening();
    const t = new WebSocketClientTransport(`ws://localhost:${port}`, { reconnect: fast });
    await t.connect();
    let connections = 1;
    wss!.on("connection", () => connections++);
    t.close();
    await new Promise((r) => setTimeout(r, 60));
    expect(connections).toBe(1);
  });

  it("a send while the socket is reconnecting is dropped instead of throwing", async () => {
    const port = await listening();
    const first = nextConnection();
    const t = new WebSocketClientTransport(`ws://localhost:${port}`, { reconnect: { baseDelayMs: 1, maxDelayMs: 1 } });
    await t.connect();
    const closed = new Promise<void>((r) => t.onClose(r));
    (await first).terminate();
    await closed;
    await new Promise((r) => setTimeout(r, 2)); // the retry socket now exists, still CONNECTING
    expect(() => t.send({ t: "attachScreen" })).not.toThrow();
    t.close();
  });
});
