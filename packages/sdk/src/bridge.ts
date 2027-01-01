import { z } from "zod";
import { MAX_BLOB_BYTES, MAX_STATE_BYTES, jsonByteLength } from "@hubbub/protocol";
import type { DisplayPlayer, GameLogic } from "./types.js";

/** Bootstrap tag. The shell's one and only `postMessage(..., "*")` carries this plus the port,
 * so its payload is restricted to `PlayerInfo` - no token, no colorId, no avatarId (S12). */
export const BOOTSTRAP_TYPE = "hubbub-init";

/** What a game's bundle default-exports. Declared here rather than beside defineGameBundle so
 * the sandbox frame document can name the type without pulling ReactDOM onto the sandbox origin. */
export interface GameBundle {
  logic: GameLogic<any, any>;
  /** Called by the sandbox frame document once it holds the port. Never called by game code. */
  attach(opts: { root: HTMLElement; port: MessagePort; role: SandboxRole }): void;
}

export const SandboxRoleSchema = z.enum(["screen", "controller"]);
export type SandboxRole = z.infer<typeof SandboxRoleSchema>;

/** The narrow shape the bootstrap may carry. Mirrors the SDK's `PlayerInfo`. */
export const PlayerInfoSchema = z.object({ id: z.string(), name: z.string() }).strict();

/** Richer roster for rendering, sent only over the MessagePort capability. Identical to
 * protocol's wire `Player`, which holds no token - the port is not reachable by another window,
 * unlike the `"*"` bootstrap above. */
export const DisplayPlayerSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    colorId: z.number().int(),
    avatarId: z.string(),
    connected: z.boolean(),
  })
  .strict();

// Ties the schema to `DisplayPlayer` in both directions so an added/removed field fails `tsc`
// instead of only surfacing as `.strict()` silently dropping roster data at the frame boundary.
// One direction alone is not enough: a field added to the interface but not the schema is only
// caught by assigning the schema's inferred type TO the interface (below), while a field added
// to the schema but not the interface is only caught by the reverse assignment.
const _displayPlayerFromSchema: DisplayPlayer = {} as z.infer<typeof DisplayPlayerSchema>;
const _displayPlayerToSchema: z.infer<typeof DisplayPlayerSchema> = {} as DisplayPlayer;
void _displayPlayerFromSchema;
void _displayPlayerToSchema;

export const BootstrapSchema = z
  .object({
    t: z.literal(BOOTSTRAP_TYPE),
    role: SandboxRoleSchema,
    players: z.array(PlayerInfoSchema),
  })
  .strict();
export type Bootstrap = z.infer<typeof BootstrapSchema>;

const GameResultSchema = z
  .object({
    winnerId: z.string().nullable(),
    isDraw: z.boolean(),
    standings: z
      .array(z.object({ playerId: z.string(), position: z.number().int(), score: z.number().optional() }).strict())
      .optional(),
  })
  .strict();

/** Shell -> frame. `launch`/`action`/`playersChanged`/`timeout` drive the screen-role reducer;
 * `state` feeds a controller-role frame, which never runs one. */
export const ShellToFrameSchema = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("launch"),
    players: z.array(DisplayPlayerSchema),
    setupData: z.unknown(),
    now: z.number(),
  }),
  z.object({ t: z.literal("action"), playerId: z.string(), action: z.unknown(), now: z.number() }),
  z.object({ t: z.literal("playersChanged"), players: z.array(DisplayPlayerSchema) }),
  z.object({ t: z.literal("timeout"), now: z.number() }),
  // private: this phone's own privateState entry; optional so a frame never given one still parses.
  z.object({ t: z.literal("state"), state: z.unknown(), playerId: z.string(), private: z.unknown().optional() }),
  // Controller-role only: whether this phone is the host, which gates usePlatform()'s actions.
  z.object({ t: z.literal("platform"), isHost: z.boolean() }),
  // TV-only mute and volume state, forwarded to both roles: a controller-role frame never plays a
  // sound but still needs to track it so a later screen-role remount (or a shared bundle) reads it
  // correctly. `volume` and `unlocked` are optional so a bundle built against an older SDK, whose
  // copy of this schema strips unknown keys, keeps working. `unlocked` is the shell telling the
  // frame its own AudioContext is running, so the frame can resume without a click inside it.
  z.object({
    t: z.literal("audio"),
    muted: z.boolean(),
    volume: z.number().min(0).max(1).optional(),
    unlocked: z.boolean().optional(),
  }),
  // Controller-role only: "this shell understands `touched`, start reporting taps". A frame never
  // sends `touched` unprompted, because a shell built before that message existed (the Android
  // app's bundle is frozen at install time) fails closed on a message it cannot parse and would
  // tear the game down. An older frame bundle drops this unknown message and reports nothing.
  z.object({ t: z.literal("watchTouch") }),
  // Screen-role only: "this shell relays `call`s to the game's server hook". A frame sends none
  // until it has heard this, for the same fail-closed reason as `watchTouch`: an older shell
  // cannot parse a `call`, and it tears the game down on a message it cannot read.
  z.object({ t: z.literal("callable") }),
  // The answer to one `call`. `ok` false is "no answer"; `result` is then absent.
  z.object({ t: z.literal("callResult"), id: z.string(), ok: z.boolean(), result: z.unknown().optional() }),
]);
export type ShellToFrame = z.infer<typeof ShellToFrameSchema>;

/** Frame -> shell. Everything here is untrusted input authored by the game. */
export const FrameToShellSchema = z.discriminatedUnion("t", [
  z.object({ t: z.literal("ready") }),
  // private: playerId -> that player's privateState entry. The shell pushes it to the relay,
  // which hands each phone its own entry only.
  z.object({ t: z.literal("state"), state: z.unknown(), private: z.record(z.unknown()).optional() }),
  // Nullable, never optional: a game clearing its deadline must be distinguishable from a
  // malformed message that dropped the field.
  z.object({ t: z.literal("deadline"), at: z.number().nullable() }),
  z.object({ t: z.literal("result"), result: GameResultSchema.nullable() }),
  z.object({ t: z.literal("action"), action: z.unknown() }),
  // A game asking the platform to do something only the platform can (usePlatform()). Closed
  // enum: the shell acts on these, so a frame cannot invent new ones.
  z.object({ t: z.literal("platform"), action: z.enum(["rematch", "returnToLobby"]) }),
  z.object({ t: z.literal("error"), message: z.string().max(500) }),
  // Someone touched or pressed a key inside the frame. Carries nothing: the shell only learns that
  // this phone is in use, and resets this phone's own idle clock. Sent at most once per
  // ACTIVITY_HEARTBEAT_MS, and only after the shell's `watchTouch`.
  z.object({ t: z.literal("touched") }),
  // Screen-role only, and only after the shell's `callable`: a question for the game's `serve` hook
  // in the relay (see server-call.ts). The frame has no network of its own. The shell caps the
  // request's size and the relay's rate and in-flight limits bound how often it is asked.
  z.object({ t: z.literal("call"), id: z.string().max(64), request: z.unknown() }),
]);
export type FrameToShell = z.infer<typeof FrameToShellSchema>;

export { MAX_STATE_BYTES };

/** Applied to the serialized bytes before the declared `stateSchema` runs, so a bundle declaring
 * `z.unknown()` cannot widen the cap (S6). The relay enforces the same constant on its side. */
export function stateWithinCap(state: unknown): boolean {
  // undefined is not broadcastable state; a cycle or a BigInt is not serializable at all.
  if (state === undefined) return false;
  const bytes = jsonByteLength(state);
  return bytes !== null && bytes <= MAX_STATE_BYTES;
}

/** The same cap the relay puts on any client blob, applied before a frame's `call` goes anywhere. */
export function callRequestWithinCap(request: unknown): boolean {
  const bytes = jsonByteLength(request);
  return bytes !== null && bytes <= MAX_BLOB_BYTES;
}

/** Frame-document half of the bootstrap. Accepts the first message that came from the parent
 * carrying exactly one port, then stops listening - an opaque origin makes `event.origin` the
 * shared string "null", so the port itself is the only usable identity (2026-08-08 record, 2.4). */
export function awaitBootstrap(win: Window = window): Promise<{ port: MessagePort; role: SandboxRole }> {
  return new Promise((resolve) => {
    function onMessage(event: MessageEvent) {
      if (event.source !== win.parent || event.ports.length !== 1) return;
      const parsed = BootstrapSchema.safeParse(event.data);
      if (!parsed.success || parsed.data.t !== BOOTSTRAP_TYPE) return;
      win.removeEventListener("message", onMessage);
      resolve({ port: event.ports[0]!, role: parsed.data.role });
    }
    win.addEventListener("message", onMessage);
  });
}
