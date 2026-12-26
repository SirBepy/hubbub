import { newRoomCode } from "@hubbub/protocol/tokens";
import { limiterIpKey, roomCodeFromPath } from "@hubbub/relay";
import type { WorkerEnv } from "./env.js";

export { RoomDO } from "./room-do.js";
export { RateLimiterDO } from "./rate-limiter-do.js";

// Mirrors apps/server/src/server.ts's CORS_HEADERS - "*" is fine (unauthenticated, no cookies).
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};
const RATE_LIMIT_MESSAGE = "Too many join attempts. Try again shortly.";

// Behind Cloudflare every connection shares the proxy's own address; CF-Connecting-IP carries
// the real client IP (req.socket.remoteAddress is meaningless here, unlike the Node server).
// Cloudflare sets it itself, so unlike on the Node relay a client cannot choose it.
function clientIp(request: Request): string {
  return limiterIpKey(request.headers.get("CF-Connecting-IP") ?? "unknown");
}

const DEEZER_ORIGIN = "https://api.deezer.com";
// Exhaustive: only what a game's setup() actually calls. Matched with ^...$ against the fully
// decoded remainder, so no extra segment, "..", or non-digit id can ever sneak through.
const DEEZER_ALLOWED_PATHS = [
  /^search$/,
  /^track\/\d+$/,
  /^album\/\d+$/,
  /^artist\/\d+$/,
  /^playlist\/\d+$/,
  /^chart$/,
  /^chart\/\d+$/,
];

// Destination is always the hardcoded DEEZER_ORIGIN; this only ever returns a path already
// proven to match the allowlist above, never anything steerable by the caller.
function deezerPathFromUrl(pathname: string): string | null {
  const match = pathname.match(/^\/proxy\/deezer\/(.+)$/);
  if (!match) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return DEEZER_ALLOWED_PATHS.some((re) => re.test(decoded)) ? decoded : null;
}

async function handleDeezerProxy(request: Request, env: WorkerEnv, path: string): Promise<Response> {
  // Cache API keyed on the incoming (already-allowlisted) URL - Deezer metadata is effectively
  // static, so this avoids re-hitting the third party for repeat lookups (e.g. shared charts).
  // Checked before the limiter: the limit protects Deezer, which a hit never reaches, and the
  // limiter call is itself a billed Durable Object request.
  const cache = caches.default;
  const cached = await cache.match(request);
  if (cached) return cached;

  const limiter = env.RATE_LIMITER.getByName(`ip:${clientIp(request)}`);
  if (await limiter.checkDeezer()) {
    return new Response(JSON.stringify({ message: RATE_LIMIT_MESSAGE }), {
      status: 429,
      headers: { "content-type": "application/json", ...CORS_HEADERS },
    });
  }

  const upstream = new URL(`${DEEZER_ORIGIN}/${path}`);
  upstream.search = new URL(request.url).search;
  const started = Date.now();
  // Target and outcome only - never the response body (could be a full playlist) and never a
  // signed URL, so a track/album fetch's cdnt-preview.dzcdn.net links never reach the log.
  let upstreamRes: Response;
  try {
    // No client headers forwarded upstream, and nothing from the upstream response (cookies,
    // auth) is forwarded back - only the JSON body and a fresh content-type.
    upstreamRes = await fetch(upstream.toString(), { method: "GET" });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "fetch failed";
    console.log(`deezer fetch error path=${path} reason=${reason} ${Date.now() - started}ms`);
    return new Response(JSON.stringify({ message: "Deezer fetch failed" }), {
      status: 502,
      headers: { "content-type": "application/json", ...CORS_HEADERS },
    });
  }
  console.log(`deezer fetch ${upstreamRes.ok ? "ok" : "error"} path=${path} status=${upstreamRes.status} ${Date.now() - started}ms`);
  const body = await upstreamRes.text();
  const res = new Response(body, {
    status: upstreamRes.status,
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600", ...CORS_HEADERS },
  });
  // Awaited (not waitUntil'd): keeps the caching path simple with no request lifetime beyond
  // the response, at the cost of the write briefly delaying a cold-cache reply.
  await cache.put(request, res.clone());
  return res;
}

async function handleCreateRoom(request: Request, env: WorkerEnv): Promise<Response> {
  const limiter = env.RATE_LIMITER.getByName(`ip:${clientIp(request)}`);
  if (await limiter.checkCreate()) {
    return new Response(JSON.stringify({ message: RATE_LIMIT_MESSAGE }), {
      status: 429,
      headers: { "content-type": "application/json", ...CORS_HEADERS },
    });
  }
  // Collision retry, same shape as apps/server's RoomManager.createRoom(): RoomDO.create() is
  // the DO's own atomic check-and-reserve, so no separate exists()-then-create() race is possible.
  let code = newRoomCode();
  let stub = env.ROOM.getByName(code);
  while (!(await stub.create(code))) {
    code = newRoomCode();
    stub = env.ROOM.getByName(code);
  }
  return new Response(JSON.stringify({ code }), {
    status: 201,
    headers: { "content-type": "application/json", ...CORS_HEADERS },
  });
}

async function handleRoomUpgrade(request: Request, env: WorkerEnv, code: string): Promise<Response> {
  const limiter = env.RATE_LIMITER.getByName(`ip:${clientIp(request)}`);
  if (await limiter.checkJoin()) {
    return new Response(null, { status: 429 });
  }
  // Forwarding the live Request (Upgrade header intact) to the room's own DO - its fetch()
  // owns the 404/429-on-unknown-code check and the actual acceptWebSocket call.
  const stub = env.ROOM.getByName(code);
  return stub.fetch(request);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/rooms" && request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      return handleCreateRoom(request, env);
    }
    if (url.pathname.startsWith("/proxy/deezer/")) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
      if (request.method !== "GET") return new Response(null, { status: 405, headers: CORS_HEADERS });
      const path = deezerPathFromUrl(url.pathname);
      if (!path) return new Response(null, { status: 404, headers: CORS_HEADERS });
      return handleDeezerProxy(request, env, path);
    }
    if (url.pathname.startsWith("/room/") && request.headers.get("Upgrade") === "websocket") {
      const code = roomCodeFromPath(url.pathname);
      if (!code) return new Response(null, { status: 404 });
      return handleRoomUpgrade(request, env, code);
    }
    // Single origin: everything else is apps/web's built static app (Workers Assets binding).
    return env.ASSETS.fetch(request);
  },
};
