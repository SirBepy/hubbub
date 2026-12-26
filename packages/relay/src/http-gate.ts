// The HTTP edge both relays put in front of a room: apps/server (Node, LAN and the desktop host)
// and apps/worker (Cloudflare). Runtime-agnostic, so neither app keeps its own copy.
import { ROOM_MAX_PLAYERS, isRoomCode } from "@hubbub/protocol";
import type { RateLimitConfig } from "@hubbub/protocol/rate-limit";

// Real thresholds (design spec "Room codes and abuse"): room creations and join attempts per
// client IP, and failed joins per room code.
export const ROOM_CREATE_LIMIT_PER_IP: RateLimitConfig = { max: 20, windowMs: 60_000 };
// A party's phones share their home router's one public IP, so a join budget smaller than a room
// refuses the last arrivals (20 phones + the TV hit 20/min on 2026-12-26). Three rooms' worth
// covers a full room plus every phone rejoining twice after a WiFi drop inside one minute.
export const JOIN_LIMIT_PER_IP: RateLimitConfig = { max: 3 * ROOM_MAX_PLAYERS, windowMs: 60_000 };
export const JOIN_FAILS_PER_CODE: RateLimitConfig = { max: 10, windowMs: 60_000 };
export const RATE_LIMIT_MESSAGE = "Too many join attempts. Try again shortly.";

// Cloud deploys serve the web app and the relay from one origin, so CORS only bites in local
// dev (apps/web on 5175 vs the relay on 7787). "*" is fine: unauthenticated, no cookies.
export const CORS_HEADERS: Readonly<Record<string, string>> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

/** The room code in a `/room/:code` path (query string already stripped), or null for anything
 * newRoomCode() could not have produced. A malformed percent-escape is "no code", never a thrown
 * URIError: on the Node relay this runs inside an http `upgrade` listener, where a throw is an
 * uncaught exception that ends the process. */
export function roomCodeFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/room\/([^/]+)$/);
  if (!match) return null;
  let code: string;
  try {
    code = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return isRoomCode(code) ? code : null;
}

/** Expands an IPv6 address to its 8 hextets, or null when it is not one. */
function ipv6Hextets(ip: string): string[] | null {
  if (!ip.includes(":")) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (!all.every((h) => /^[0-9a-f]{1,4}$/i.test(h))) return null;
  return all.map((h) => h.toLowerCase().replace(/^0+(?=.)/, ""));
}

/** The key a per-IP limiter counts under. IPv4 stays whole; IPv6 collapses to its /64, the
 * smallest block an ISP hands one customer, so rotating through your own addresses (a /64 holds
 * 2^64 of them) cannot mint a fresh budget per attempt. An IPv4-mapped address counts as IPv4. */
export function limiterIpKey(ip: string): string {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  const hextets = ipv6Hextets(ip);
  return hextets ? `${hextets.slice(0, 4).join(":")}::/64` : ip;
}
