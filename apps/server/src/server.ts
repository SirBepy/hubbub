import { createServer as createHttpServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { MAX_MESSAGE_BYTES, parseClientMessage, type ServerMessage } from "@hubbub/protocol";
import { newToken } from "@hubbub/protocol/tokens";
import { hit, type RateLimitConfig } from "@hubbub/protocol/rate-limit";
import { gameSummaries, type GameRegistry } from "@hubbub/sdk";
import { getSettingsSchema } from "@hubbub/games-manifest/settings";
import {
  CORS_HEADERS,
  JOIN_FAILS_PER_CODE,
  JOIN_LIMIT_PER_IP,
  RATE_LIMIT_MESSAGE,
  ROOM_CREATE_LIMIT_PER_IP,
  ROOM_IDLE_MS,
  createLogger,
  limiterIpKey,
  roomCodeFromPath,
  toCatalog,
  type LogLevel, type Outbound, type RelayLogger } from "@hubbub/relay";
import { RoomManager } from "./rooms.js";

// LOG_LEVEL=debug also emits per-gameStatePush lines (noisy for a tickRateHz game); default
// stays "info" so a hosted deploy never pays for that unless explicitly asked.
function defaultLogger(): RelayLogger {
  const level: LogLevel = process.env.LOG_LEVEL === "debug" ? "debug" : "info";
  return createLogger(level, (line) => console.log(line));
}

export interface JoinRateLimitOptions {
  perIp?: RateLimitConfig;
  perCode?: RateLimitConfig;
  /** "cloudflare": behind Cloudflare's proxy, key limits on CF-Connecting-IP. Off by default: on
   * a LAN or the desktop host there is no proxy, so any client could send that header and pick a
   * fresh per-IP budget for every attempt. Defaults to the TRUST_PROXY env var. */
  trustProxy?: "cloudflare";
}

// In-memory per-key timestamp lists, reset on restart is fine: rooms are already ephemeral
// with no persistence layer to match.
function createLimiter(config: RateLimitConfig) {
  const hits = new Map<string, number[]>();
  let sweptAt = 0;
  return (key: string, now: number): boolean => {
    // A key's window is empty once its newest hit is a window old, so an address that came once
    // does not stay in the map for the process lifetime.
    if (now - sweptAt >= config.windowMs) {
      sweptAt = now;
      for (const [k, stamps] of hits) if (now - stamps[stamps.length - 1] >= config.windowMs) hits.delete(k);
    }
    const recent = hit(hits.get(key) ?? [], now, config);
    hits.set(key, recent);
    return recent.length > config.max;
  };
}

// Behind a proxy every connection shares the proxy's own address, so the real client IP has to
// come from a header - but only a proxy that sets it may be believed, never a client.
function clientIp(req: IncomingMessage, trustProxy: JoinRateLimitOptions["trustProxy"]): string {
  if (trustProxy === "cloudflare") {
    const cf = req.headers["cf-connecting-ip"];
    if (typeof cf === "string" && cf) return limiterIpKey(cf);
  }
  return limiterIpKey(req.socket.remoteAddress ?? "unknown");
}

function roomCodeFromUrl(url: string | undefined): string | null {
  return roomCodeFromPath((url ?? "").split("?")[0]);
}

export function createServer(
  port: number,
  games: GameRegistry,
  rateLimit: JoinRateLimitOptions = {},
  logger: RelayLogger = defaultLogger(),
  settingsSchema: (gameId: string) => ReturnType<typeof getSettingsSchema> = getSettingsSchema,
) {
  // ws's own default is 100 MiB, buffered and JSON.parsed per message. Over the cap, ws closes
  // that one socket with 1009 and emits its "error", which the per-socket listener below absorbs.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  // Separate counters for POST /api/rooms vs the /room/:code upgrade: a screen's own room
  // creation must not eat into the budget the join-flood limiter guards.
  const ipLimitedCreate = createLimiter(rateLimit.perIp ?? ROOM_CREATE_LIMIT_PER_IP);
  const ipLimitedJoin = createLimiter(rateLimit.perIp ?? JOIN_LIMIT_PER_IP);
  const codeLimited = createLimiter(rateLimit.perCode ?? JOIN_FAILS_PER_CODE);
  const trustProxy = rateLimit.trustProxy ?? (process.env.TRUST_PROXY === "cloudflare" ? "cloudflare" : undefined);
  const rooms = new RoomManager(toCatalog(games, gameSummaries(games), settingsSchema), { next: newToken }, logger);
  // connId -> live socket. Only @hubbub/relay's Room decides WHO is in a room's broadcast set
  // (room.connIds()); this map exists purely to resolve an opaque connId to something sendable.
  const sockets = new Map<string, WebSocket>();
  // connId -> room code, so an expired room can close the sockets that never attached to it.
  const socketRooms = new Map<string, string>();

  const send = (ws: WebSocket, msg: ServerMessage) => ws.send(JSON.stringify(msg));
  // One timer per room for Room.nextDeadline() (host grace, idle players). Only ever moved
  // earlier: a later deadline is picked up when the early timer fires and finds nothing due.
  const timers = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
  function schedule(code: string) {
    const at = rooms.get(code)?.nextDeadline() ?? null;
    const current = timers.get(code);
    if (at === null || (current && current.at <= at)) return;
    if (current) clearTimeout(current.timer);
    const timer = setTimeout(() => {
      timers.delete(code);
      const room = rooms.get(code);
      if (!room) return;
      const now = Date.now();
      route(code, room.tick(now));
      if (room.isExpired(now)) {
        rooms.delete(code);
        for (const [connId, roomCode] of socketRooms) if (roomCode === code) sockets.get(connId)?.close(1001, "Room expired");
        logger.info(`[${code}] room expired after ${ROOM_IDLE_MS}ms with nobody attached`);
        return;
      }
      schedule(code);
    }, Math.max(0, at - Date.now()));
    // A pending idle check must not keep the process (or a test run) alive on its own.
    timer.unref?.();
    timers.set(code, { at, timer });
  }
  function route(code: string, outbound: Outbound[]) {
    const room = rooms.get(code);
    for (const o of outbound) {
      if (o.to === "all") {
        for (const connId of room?.connIds() ?? []) {
          const ws = sockets.get(connId);
          if (ws) send(ws, o.msg);
        }
      } else if (o.to === "controllers") {
        for (const connId of room?.controllerConnIds() ?? []) {
          const ws = sockets.get(connId);
          if (ws) send(ws, o.msg);
        }
      } else if (o.to === "close") {
        sockets.get(o.connId)?.close(o.code, o.reason);
      } else {
        const ws = sockets.get(o.connId);
        if (ws) send(ws, o.msg);
      }
    }
  }

  // POST /api/rooms (allocate + return the code) and the /room/:code upgrade gate live on one
  // http.Server in front of the noServer WebSocketServer - a Durable Object is addressed by
  // name at connect time, so the code must be resolvable before the WS handshake completes.
  const http = createHttpServer((req, res) => {
    if (req.url === "/api/rooms" && req.method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }
    if (req.method === "POST" && req.url === "/api/rooms") {
      if (ipLimitedCreate(clientIp(req, trustProxy), Date.now())) {
        res.writeHead(429, { "content-type": "application/json", ...CORS_HEADERS });
        res.end(JSON.stringify({ message: RATE_LIMIT_MESSAGE }));
        return;
      }
      const code = rooms.createRoom();
      schedule(code);
      res.writeHead(201, { "content-type": "application/json", ...CORS_HEADERS });
      res.end(JSON.stringify({ code }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  // Connection: close (not just destroy()) so the client's HTTP parser has an explicit end
  // for the bodyless response instead of waiting on the socket teardown to infer it.
  function rejectUpgrade(socket: Duplex, status: number, statusText: string) {
    socket.write(`HTTP/1.1 ${status} ${statusText}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  }

  http.on("upgrade", (req, socket, head) => {
    // A client resetting mid-reject must not surface as an unhandled socket error.
    socket.on("error", () => {});
    const code = roomCodeFromUrl(req.url);
    if (!code) { rejectUpgrade(socket, 404, "Not Found"); return; }
    const now = Date.now();
    if (ipLimitedJoin(clientIp(req, trustProxy), now)) { rejectUpgrade(socket, 429, "Too Many Requests"); return; }
    if (!rooms.has(code)) {
      // Per-code counts only failures, so guessing at one room throttles harder than a real join.
      const status = codeLimited(code, now) ? 429 : 404;
      rejectUpgrade(socket, status, status === 429 ? "Too Many Requests" : "Not Found");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });
  // A taken port arrives as an "error" event after listen() returns; with no listener it is an
  // uncaught exception, which inside the desktop host ends the Electron main process. Callers that
  // must know the port is really theirs await `listening`; the catch below only stops an
  // unawaited rejection from crashing the process the same way.
  const listening = new Promise<void>((resolve, reject) => {
    http.once("listening", () => resolve());
    http.once("error", (err: NodeJS.ErrnoException) =>
      reject(new Error(`Hubbub relay could not listen on port ${port}: ${err.code ?? err.message}`)),
    );
  });
  listening.catch(() => {});
  http.on("error", (err) => logger.info(`http server error: ${err.message}`));
  http.listen(port);

  wss.on("error", (err) => logger.info(`ws server error: ${err.message}`));
  wss.on("connection", (ws, req: IncomingMessage) => {
    const code = roomCodeFromUrl(req.url)!;
    const connId = newToken();
    sockets.set(connId, ws);
    socketRooms.set(connId, code);

    // ws emits "error" on any protocol violation (invalid UTF-8, a bad opcode, a frame over
    // maxPayload) and then closes the socket; with no listener the EventEmitter throws instead,
    // and one malformed frame from any LAN device ends this process and the desktop host with it.
    // Cleanup stays in "close", which always follows.
    ws.on("error", (err) => logger.info(`socket error connId=${connId}: ${err.message}`));

    ws.on("message", async (raw) => {
      // A socket the room closed (a flood, a replaced connection) keeps delivering until its
      // closing handshake ends; the room already forgot it, so its messages are not work to do.
      if (ws.readyState !== ws.OPEN) return;
      const room = rooms.get(code);
      if (!room) return;
      let msg;
      try { msg = parseClientMessage(raw.toString()); }
      catch { route(code, room.handleBadMessage(connId, Date.now())); schedule(code); return; }
      const outbound = await room.handleMessage(connId, msg, Date.now());
      route(code, outbound);
      schedule(code);
    });

    ws.on("close", () => {
      sockets.delete(connId);
      socketRooms.delete(connId);
      const room = rooms.get(code);
      if (!room) return;
      const outbound = room.handleDisconnect(connId, Date.now());
      route(code, outbound);
      schedule(code);
    });
  });

  return {
    server: http,
    listening,
    close: () => new Promise<void>((resolve) => {
      for (const { timer } of timers.values()) clearTimeout(timer);
      timers.clear();
      wss.clients.forEach((c) => c.terminate());
      wss.close();
      http.close(() => resolve());
    }),
  };
}
