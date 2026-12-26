// Size bounds on what a client may send. Every byte a client sends a relay is stored, replayed or
// rebroadcast to the whole room, so each one is capped here, in one place both relays share.

/** Hard floor on a game's state payload in serialized bytes. Sized against Durable Object
 * storage, whose per-value ceiling is 128 KiB and which holds this same blob as the replay cache.
 * The sdk bridge applies it to state leaving a sandbox frame, the relay to state a screen pushes. */
export const MAX_STATE_BYTES = 64 * 1024;

/** Largest client frame either relay accepts: one full-size gameStatePush plus its envelope,
 * with headroom. Anything bigger is a hostile client, not a game, and its socket is closed. */
export const MAX_MESSAGE_BYTES = 2 * MAX_STATE_BYTES;

/** Every other opaque payload (start options, an action, a WebRTC offer or candidate). A
 * data-channel SDP offer is a few KB; a start-options record a few hundred bytes. */
export const MAX_BLOB_BYTES = 16 * 1024;

/** Ids, tokens, game ids and settings keys. Real ones are 32-char tokens or short slugs. */
export const MAX_ID_LENGTH = 64;

/** A free-text setting value, e.g. Music Guesser's playlist URL (share links carry tracking
 * query strings, so this is generous). Stored in the room config and sent in every roomState. */
export const MAX_CONFIG_VALUE_LENGTH = 500;

/** Connected players a room admits; a reconnect by token always gets back in, even past it.
 * Well over the largest game's meta.maxPlayers (Split Opinions, 16), so spectators fit too, and
 * small enough that every roomState to every connection stays a few KB. */
export const ROOM_MAX_PLAYERS = 32;

/** Player records a room keeps, connected or not. A phone that reloads without its token leaves
 * a record behind for good, so past this the oldest disconnected non-host is evicted. */
export const ROOM_MAX_PLAYER_RECORDS = 2 * ROOM_MAX_PLAYERS;

/** UTF-8 byte length of a value's JSON, 0 for undefined, null when it cannot be serialized (a
 * cycle, a BigInt) and so cannot be broadcast either. */
export function jsonByteLength(value: unknown): number | null {
  if (value === undefined) return 0;
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    return null;
  }
  if (json === undefined) return null;
  return new TextEncoder().encode(json).length;
}
