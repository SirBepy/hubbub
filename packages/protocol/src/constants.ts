// 4 chars over CODE_ALPHABET is ~1.05M codes; rate limiting, not length, defends the join path.
// Lives here, not in tokens.ts, so messages.ts's validators can import it alone.
export const ROOM_CODE_LENGTH = 4;

// Mirrored in .claude/skills/capture/scripts/capture-actions.cjs (plain CJS, can't import raw TS);
// keep both in sync. Clients upper-case what a player types, so a code is never lower case.
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/** True only for a string newRoomCode() could have produced. Both relays check it before any
 * limiter or room lookup, so a junk path never costs a Durable Object. */
export function isRoomCode(value: string): boolean {
  return ROOM_CODE_RE.test(value);
}

// A player whose phone sends the relay nothing that counts as activity (see countsAsActivity)
// for this long is let go: their slot, name and avatar stay, so rejoining picks up where they were.
export const IDLE_KICK_MS = 3 * 60_000;
// Input that takes the WebRTC DataChannel never reaches the relay, so a phone in use tells it so
// over the WebSocket at most this often. Well under IDLE_KICK_MS so one late beat cannot cost a slot.
export const ACTIVITY_HEARTBEAT_MS = 30_000;

// Cloudflare's public STUN needs no auth and matches where we already host; override per deploy.
// No TURN server - the WebSocket relay is the deliberate fallback (see transport design).
export const DEFAULT_STUN_URL = "stun:stun.cloudflare.com:3478";
