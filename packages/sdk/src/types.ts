import type { ZodType } from "zod";

export interface PlayerInfo {
  id: string;
  name: string;
}

/** Protocol's wire Player carries the same shape; kept independent to avoid a protocol->sdk dep. */
export interface DisplayPlayer {
  id: string;
  name: string;
  colorId: number;
  avatarId: string;
  connected: boolean;
}

export interface GameMeta {
  name: string;
  minPlayers: number;
  maxPlayers?: number;
  category?: string;
  /** One-line pitch shown as hero body copy on the lobby. */
  description?: string;
  /** Indexes into protocol's PLAYER_COLOR_NAMES for the game's two roles, e.g. [X, O]. */
  identityColors?: [number, number];
  /** width/height. Omit for fluid layout (default); set only when the game needs a fixed
   * frame (3D, a racer) - the screen app letterboxes to this ratio. Never a pixel size. */
  aspectRatio?: number;
  /** How the phone should be held while this game runs. Omit for portrait (default). Only the
   * Android app can enforce it (it rotates the screen); a browser tab cannot lock orientation. */
  controllerOrientation?: "portrait" | "landscape";
  /** A test/debug fixture, not a real game: hidden from every game list until the room turns on
   * "Show debug games". The manifest generator sets it per game, so a game repo need not. */
  debug?: boolean;
}

/** One player's final placing. Tied players share a `position` and consume the places below it,
 *  so two 2nds means there is no 3rd. */
export interface GameResultStanding {
  playerId: string;
  position: number;
  score?: number;
}

export interface GameResult {
  winnerId: string | null;
  isDraw: boolean;
  /** Ordered best first. Games with no ranking (Tic-Tac-Toe) omit it and show the winner alone. */
  standings?: GameResultStanding[];
}

export interface SettingsFieldOption {
  value: string;
  label: string;
}

/** One row of a pre-game config schema. Values are always strings - numbers are discrete
 * choice options, never free numeric input. The host's phone picks the control from the options:
 * all-numeric labels get a stepper, up to three get a segmented picker, more get a dropdown. */
export interface SettingsField {
  key: string;
  label: string;
  type: "choice" | "text";
  /** Required when type is "choice"; the relay refuses any value not listed here. */
  options?: SettingsFieldOption[];
  default: string;
  placeholder?: string;
  /** Field only shown when values[field] === value. */
  showIf?: { field: string; value: string };
}

/** A game's `settings-schema.ts` module is bundled EAGERLY into every browser app's initial
 * chunk (games-manifest/settings.ts), unlike logic/lazy loaders. Keep it an import leaf: type-only
 * imports from this SDK plus literal data only, never a game's logic/questions/API-client module -
 * games-manifest's `settings-schema-leaf.test.ts` enforces this. */
export type SettingsSchema = SettingsField[];

/** The TV's clock at the moment the screen received the action (or launched the game). Games read
 * `now` from here, never call Date.now() themselves, and it is the same clock `onTimeout` and the
 * deadline scheduler use, so a deadline armed from it fires the intended duration later. The relay's
 * own stamp on a message is ignored: it is another machine's clock. */
export interface ActionContext {
  now: number;
}

/** `Public` is the shape phones receive (see `publicState`); it defaults to the full state.
 * `Private` is what one phone alone receives (see `privateState`). */
export interface GameLogic<State, Action, Public = State, Private = unknown> {
  meta: GameMeta;
  actionSchema: ZodType<Action>;
  /** Awaited by the server before init when present - e.g. a Node-side fetch. Raw, client-supplied options. */
  setup?(options: unknown, players: PlayerInfo[]): Promise<unknown>;
  /** Answers a question the game's TV view asks through `callServer` while the game runs. Runs in
   * the relay, where the network is reachable; the sandboxed frame has none. `request` is whatever
   * the view sent, so validate it. The answer must be JSON and at most 16 KiB, or it is dropped. The relay stops
   * waiting after 10 s but keeps the call's slot until this settles (4 slots per room), so bound any
   * upstream request yourself (e.g. `AbortSignal.timeout`). */
  serve?(request: unknown): Promise<unknown>;
  init(players: PlayerInfo[], setupData?: unknown, ctx?: ActionContext): State;
  onAction(state: State, playerId: string, action: Action, ctx?: ActionContext): State;
  onPlayersChanged(state: State, players: PlayerInfo[]): State;
  /** null while still playing; { winnerId: null, isDraw: true } on a draw. */
  result?(state: State): GameResult | null;
  /** Epoch ms of the next state change the server should force, or null/undefined if none pending. */
  nextDeadline?(state: State): number | null;
  /** Invoked by the server runtime once `now` passes nextDeadline(state); never called from game code itself. */
  onTimeout?(state: State, now: number): State;
  /** What every phone may see. The relay fans each pushed state out to every connection, so
   * anything left in it (the right answer, the other players' picks) is readable in a phone's
   * devtools before the reveal. The screen pushes this projection and keeps rendering the full
   * state itself. Omit it and phones get the whole state. `result()` is also run on this shape
   * inside a phone's frame, so it must keep whatever `result()` reads. */
  publicState?(state: State): Public;
  /** What only `playerId`'s phone may see: their own secret entries, feedback meant for them
   * alone. The relay routes each player's entry to that player's connection and nobody else's,
   * so unlike `publicState` nothing here can be read off another phone. Called for every seated
   * player on every push; return undefined for a player with nothing private. */
  privateState?(state: State, playerId: string): Private | undefined;
}
