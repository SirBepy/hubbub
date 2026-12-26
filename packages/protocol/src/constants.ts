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

/** Hard floor on a game's state payload in serialized bytes. Sized against Durable Object
 * storage, whose per-value ceiling is 128 KiB and which holds this same blob as the replay cache.
 * The sdk bridge applies it to state leaving a sandbox frame, the relay to state a screen pushes. */
export const MAX_STATE_BYTES = 64 * 1024;

/** Largest client frame either relay accepts: one full-size gameStatePush plus its envelope,
 * with headroom. Anything bigger is a hostile client, not a game, and its socket is closed. */
export const MAX_MESSAGE_BYTES = 2 * MAX_STATE_BYTES;

// Cloudflare's public STUN needs no auth and matches where we already host; override per deploy.
// No TURN server - the WebSocket relay is the deliberate fallback (see transport design).
export const DEFAULT_STUN_URL = "stun:stun.cloudflare.com:3478";
