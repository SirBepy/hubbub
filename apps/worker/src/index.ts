import { newRoomCode } from "@hubbub/protocol/tokens";
import { CORS_HEADERS, RATE_LIMIT_MESSAGE, limiterIpKey, roomCodeFromPath } from "@hubbub/relay";
import { ASSET_LINKS_PATH, assetLinksResponse } from "./asset-links.js";
import type { WorkerEnv } from "./env.js";

export { RoomDO } from "./room-do.js";
export { RateLimiterDO } from "./rate-limiter-do.js";

// Behind Cloudflare every connection shares the proxy's own address; CF-Connecting-IP carries
// the real client IP (req.socket.remoteAddress is meaningless here, unlike the Node server).
// Cloudflare sets it itself, so unlike on the Node relay a client cannot choose it.
function clientIp(request: Request): string {
  return limiterIpKey(request.headers.get("CF-Connecting-IP") ?? "unknown");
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
    if (url.pathname.startsWith("/room/") && request.headers.get("Upgrade") === "websocket") {
      const code = roomCodeFromPath(url.pathname);
      if (!code) return new Response(null, { status: 404 });
      return handleRoomUpgrade(request, env, code);
    }
    if (url.pathname === ASSET_LINKS_PATH) {
      return assetLinksResponse(env.ANDROID_CERT_SHA256);
    }
    // Single origin: everything else is apps/web's built static app (Workers Assets binding).
    return env.ASSETS.fetch(request);
  },
};
