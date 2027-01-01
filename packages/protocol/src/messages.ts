import { z } from "zod";
import { ROOM_CODE_LENGTH } from "./constants.js";
import { MAX_BLOB_BYTES, MAX_CONFIG_VALUE_LENGTH, MAX_ID_LENGTH, jsonByteLength } from "./limits.js";

// Client-sent ids and opaque payloads are bounded: the relay stores, replays and rebroadcasts
// them, so an unbounded one bloats every roomState and every persisted snapshot.
const ClientId = z.string().max(MAX_ID_LENGTH);
const ClientBlob = z.unknown().refine((v) => {
  const bytes = jsonByteLength(v);
  return bytes !== null && bytes <= MAX_BLOB_BYTES;
}, { message: `payload over ${MAX_BLOB_BYTES} bytes or not JSON` });

/** Canonical order of the fixed six player colors; protocol stores only the index. */
export const PLAYER_COLOR_NAMES = ["magenta", "cyan", "lime", "amber", "violet", "blue"] as const;

export const IdentitySchema = z.object({
  name: z.string().min(1).max(24),
  colorId: z.number().int().min(0).max(5),
  avatarId: z.string().min(1).max(16),
});
export type Identity = z.infer<typeof IdentitySchema>;

export const PlayerSchema = IdentitySchema.extend({
  id: z.string(),
  connected: z.boolean(),
});
export type Player = z.infer<typeof PlayerSchema>;

export const GameSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  minPlayers: z.number().int(),
  maxPlayers: z.number().int().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  identityColors: z.tuple([z.number().int(), z.number().int()]).optional(),
  // width/height. Bounded to reject garbage (0, negative, NaN, Infinity) at the boundary;
  // 0.2-5 comfortably spans portrait phone-ish to ultra-wide.
  aspectRatio: z.number().positive().finite().min(0.2).max(5).optional(),
  // How the phone is held during this game; absent means portrait. Read by the Android app only.
  controllerOrientation: z.enum(["portrait", "landscape"]).optional(),
  // A test/debug fixture. The relay already leaves these out of `games` unless the room's
  // showDebugGames is on (or one is the game already running), so a client never filters on it.
  debug: z.boolean().optional(),
});
export type GameSummary = z.infer<typeof GameSummarySchema>;

export const SuggestionSchema = z.object({
  gameId: z.string(),
  playerId: z.string(),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

// Wire copy of the sdk's SettingsField. The relay is the only party that validates a configSet,
// so it also announces what it validates against: a client's bundled schema (the Android app's is
// frozen at build time) can be older than the game the room is running.
export const ConfigFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  type: z.enum(["choice", "text"]),
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  default: z.string(),
  placeholder: z.string().optional(),
  showIf: z.object({ field: z.string(), value: z.string() }).optional(),
});
export type ConfigField = z.infer<typeof ConfigFieldSchema>;

// Draft state for the "configuring" room mode - server-owned, initialized from the game's
// SettingsSchema defaults (packages/sdk). Values are always strings; the game's own setup()
// coerces them (see hubbub-game-music-guesser's setup.ts).
export const RoomConfigSchema = z.object({
  gameId: z.string(),
  values: z.record(z.string()),
  // Absent from a relay that predates it (and from stored snapshots, which stay values-only):
  // clients then fall back to their bundled schema.
  fields: z.array(ConfigFieldSchema).optional(),
});
export type RoomConfig = z.infer<typeof RoomConfigSchema>;

// What the host's physical controller can do right now, published BY that phone and displayed by
// the TV. The phone owns the binding, so the TV never needs its own copy of the action list and a
// game's own actions ride the same channel. Six entries covers the face buttons plus shoulders.
export const InputLegendEntrySchema = z.object({
  glyph: z.string().min(1).max(4),
  label: z.string().min(1).max(24),
});
export type InputLegendEntry = z.infer<typeof InputLegendEntrySchema>;
export const InputLegendSchema = z.array(InputLegendEntrySchema).max(6);

// Client -> Server
export const ClientMessageSchema = z.discriminatedUnion("t", [
  // The room code comes from the connection URL (/room/:code), not the message - a Durable
  // Object is addressed by name at connect time, so the code must be known before any message.
  // token: the screenToken from a prior roomCreated, for a reload to reattach as the same
  // screen rather than a stranger with the room code taking it over. Absent on a first attach.
  // showDebugGames: the TV's saved "Show debug games" setting, applied before the attach's own
  // roomState goes out so the lobby never flashes the wrong list.
  z.object({ t: z.literal("attachScreen"), token: ClientId.optional(), showDebugGames: z.boolean().optional() }),
  // Host's phone or the room's screen. The setting lives with the TV, which persists whatever
  // roomState.showDebugGames says, so either device's toggle survives a TV refresh.
  z.object({ t: z.literal("setShowDebugGames"), on: z.boolean() }),
  z.object({ t: z.literal("joinRoom"), ...IdentitySchema.shape, token: ClientId.optional() }),
  z.object({ t: z.literal("setIdentity"), ...IdentitySchema.shape }),
  z.object({ t: z.literal("lobbyNav"), dir: z.enum(["up", "down", "left", "right"]) }),
  z.object({ t: z.literal("lobbyFocus"), index: z.number().int().min(0) }),
  // options: raw per-game start config (e.g. Music Guesser's song pool/round settings), validated
  // by the game's own setup() - the protocol only needs to carry it, never interpret it.
  z.object({ t: z.literal("lobbyConfirm"), options: ClientBlob.optional() }),
  z.object({ t: z.literal("returnToLobby") }),
  z.object({ t: z.literal("transferHost"), toPlayerId: ClientId }),
  // The host's phone or the room's screen. The player's record and token are deleted: they can join
  // again, but as a new player.
  z.object({ t: z.literal("kickPlayer"), playerId: ClientId }),
  // "Someone is using this phone": sent only after real input, at most every ACTIVITY_HEARTBEAT_MS,
  // so the relay's idle clock also sees input that went over the DataChannel instead of to it.
  z.object({ t: z.literal("activity") }),
  z.object({ t: z.literal("suggestGame"), gameId: ClientId }),
  z.object({ t: z.literal("rematch") }),
  z.object({ t: z.literal("inputLegend"), entries: InputLegendSchema }),
  z.object({ t: z.literal("action"), payload: ClientBlob.optional() }),
  // Screen -> Server: the screen-authoritative reducer's resulting state, after gameLaunch or
  // gameAction. Server checks the sender is that room's screen socket before rebroadcasting.
  // state is capped (MAX_STATE_BYTES) by the relay itself, which drops an over-cap push rather
  // than rejecting the message: a bad_message reply would count toward closing the TV's socket.
  // private: what only one phone may see (a player's own secret words), keyed by playerId. The
  // relay hands each controller its own entry and nobody else's, never the whole map.
  z.object({ t: z.literal("gameStatePush"), gameId: ClientId, state: z.unknown(), private: z.record(ClientId, z.unknown()).optional() }),
  // Screen -> Server, two beats. `reportGameFailure` only announces, leaving mode "in-game" so the
  // host cannot relaunch into the room's own error overlay; `returnFromFailure` follows once the
  // overlay has been read and is the beat that actually returns the room to the lobby.
  z.object({ t: z.literal("reportGameFailure"), gameId: ClientId }),
  z.object({ t: z.literal("returnFromFailure"), gameId: ClientId }),
  // Screen -> Server: ask the running game's own server-side code (GameLogic.serve) a question only
  // the server can answer, e.g. a fresh signed media link from an API that sends no CORS header. A
  // sandboxed frame cannot reach the network, so this is its one way out. The relay answers with a
  // gameCallResult carrying the same callId.
  z.object({ t: z.literal("gameCall"), callId: ClientId, gameId: ClientId, request: ClientBlob.optional() }),
  // Pre-game config phase (host-only, server-enforced) - the host's phone lists every field with
  // its own control, the TV shows a read-only summary. Schema-less games never see these; their
  // lobbyConfirm path is untouched above.
  z.object({ t: z.literal("configStart") }),
  // Absolute, never relative: a value names the option itself, so two taps that outrun the
  // roomState round trip both land where the host meant instead of stepping twice from stale state.
  z.object({ t: z.literal("configSet"), field: ClientId, value: z.string().max(MAX_CONFIG_VALUE_LENGTH) }),
  z.object({ t: z.literal("configConfirm") }),
  z.object({ t: z.literal("configCancel") }),
  // WebRTC signalling (Phase E): opaque offer/answer/ICE payload between a controller and the
  // screen. The relay only forwards this by connId - it never parses `data`. A controller omits
  // toPlayerId (there is only one screen); the screen must supply it to reach a specific peer.
  z.object({ t: z.literal("rtcSignal"), toPlayerId: ClientId.optional(), data: ClientBlob }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// Server -> Client
export const ServerMessageSchema = z.discriminatedUnion("t", [
  // screenToken: persist alongside code to reattach on reload; optional only so older mock
  // servers in tests still validate without it.
  z.object({ t: z.literal("roomCreated"), code: z.string().length(ROOM_CODE_LENGTH), screenToken: z.string().optional() }),
  z.object({ t: z.literal("joined"), playerId: z.string(), token: z.string() }),
  z.object({
    t: z.literal("roomState"),
    players: z.array(PlayerSchema),
    hostId: z.string().nullable(),
    mode: z.enum(["lobby", "configuring", "in-game"]),
    currentGameId: z.string().nullable(),
    cursorIndex: z.number().int(),
    games: z.array(GameSummarySchema),
    suggestions: z.array(SuggestionSchema),
    config: RoomConfigSchema.nullable().optional(),
    inputLegend: InputLegendSchema.optional(),
    showDebugGames: z.boolean().optional(),
  }),
  // private: this connection's own entry from the push's private map; absent for the screen.
  z.object({ t: z.literal("gameState"), gameId: z.string(), state: z.unknown(), private: z.unknown().optional() }),
  // `now` on gameLaunch and gameAction is the relay's clock. The screen does not use it: it stamps
  // its own Date.now() on receipt so a game sees one clock (the field stays for older screens).
  // Server -> screen only: setup() already ran server-side; the screen calls init() itself
  // with this setupData (screen-authority, Phase B - see the design spec's "Authority" section).
  z.object({
    t: z.literal("gameLaunch"),
    gameId: z.string(),
    players: z.array(z.object({ id: z.string(), name: z.string() })),
    setupData: z.unknown(),
    now: z.number(),
  }),
  // Server -> screen only: relays a controller's action for the screen's local reducer.
  z.object({ t: z.literal("gameAction"), playerId: z.string(), payload: z.unknown().optional(), now: z.number() }),
  // Relayed rtcSignal: fromPlayerId is set only when delivered to the screen (which peer this
  // came from); a controller only ever hears from the one screen, so it's absent there.
  z.object({ t: z.literal("rtcSignal"), fromPlayerId: z.string().optional(), data: z.unknown() }),
  // Broadcast: this game is over and not coming back. Carries no reason - the room does not need
  // a diagnosis, and a message authored inside an untrusted bundle must never reach every phone.
  z.object({ t: z.literal("gameFailure"), gameId: z.string() }),
  // Server -> screen only: the answer to one gameCall. `ok` false means the game had no answer (no
  // serve hook, it threw, timed out or returned something too big); `result` is then absent.
  z.object({ t: z.literal("gameCallResult"), callId: z.string(), ok: z.boolean(), result: z.unknown().optional() }),
  z.object({ t: z.literal("error"), code: z.string(), message: z.string() }),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

/** Whether a controller message shows a person is using the phone. WebRTC signalling and the
 * gamepad legend are sent by the app on its own, so they never keep an idle player in the room. */
export function countsAsActivity(msg: ClientMessage): boolean {
  return msg.t !== "rtcSignal" && msg.t !== "inputLegend";
}

export function parseClientMessage(raw: string): ClientMessage {
  return ClientMessageSchema.parse(JSON.parse(raw));
}
export function parseServerMessage(raw: string): ServerMessage {
  return ServerMessageSchema.parse(JSON.parse(raw));
}
