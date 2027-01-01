import type { ClientMessage, ConfigField, GameSummary, InputLegendEntry, ServerMessage } from "@hubbub/protocol";

export type { ClientMessage, InputLegendEntry, ServerMessage };

export interface RelayPlayerInfo {
  id: string;
  name: string;
}

/** The settings field the relay validates a configSet against IS the wire field, so a property
 * added to the protocol schema cannot be stripped by a second copy here. Aliased from protocol
 * rather than the sdk's SettingsField, so the relay stays independent of @hubbub/sdk (workerd
 * import-graph hygiene); sdk/src/settings-field-wire.test.ts checks the two stay assignable. */
export type RelaySettingsField = ConfigField;
export type RelaySettingsFieldOption = NonNullable<ConfigField["options"]>[number];

/** Game metadata/setup, injected: a Worker's registry and a Node registry differ, and setup()
 * may do network I/O whose implementation the relay core must never know about. */
export interface GameCatalog {
  summaries: GameSummary[];
  settingsSchema(gameId: string): RelaySettingsField[] | null;
  setup(gameId: string, options: unknown, players: RelayPlayerInfo[]): Promise<unknown>;
  /** The game's `serve` hook, for a question its TV cannot answer from inside the sandbox. Absent
   * when the registry has none, which the room answers as "no answer". */
  serve?(gameId: string, request: unknown): Promise<unknown>;
}

/** Id/token generation, injected so the core never touches node:crypto and stays deterministic
 * in tests. */
export interface TokenSource {
  next(): string;
}

/** Symbolic destination - the caller owns the connId -> socket mapping, the relay never sees a
 * socket. The room already knows its own screenConnId, so screen-targeted messages resolve to
 * "conn" directly rather than making the caller re-derive which connId is the screen. */
export type Outbound =
  | { to: "all"; msg: ServerMessage }
  // Every attached phone, never the screen: for a message the screen itself produced, which it
  // would otherwise receive, parse and validate again at the rate it pushes.
  | { to: "controllers"; msg: ServerMessage }
  | { to: "conn"; connId: string; msg: ServerMessage }
  // Close that socket with this WebSocket close code. The room has already forgotten it, so its
  // own close event arriving later is a no-op.
  | { to: "close"; connId: string; code: number; reason: string };
