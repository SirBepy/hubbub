import type { DisplayPlayer, GameResult } from "@hubbub/sdk";

/** What the screen needs from a reducer driver, either side of the sandbox. `gameId` is a
 * parameter rather than a `GameLogic` because the logic never crosses the boundary. */
export interface ScreenAuthority {
  launch(gameId: string, players: DisplayPlayer[], setupData: unknown, now: number): void;
  action(playerId: string, payload: unknown, now: number): void;
  playersChanged(players: DisplayPlayer[]): void;
  reset(): void;
}

export interface AuthorityCallbacks {
  /** The state to push to the relay: the game's publicState projection, never the full state.
   * `priv` is the playerId -> privateState map, routed by the relay to each player alone. */
  onState(gameId: string, state: unknown, priv?: Record<string, unknown>): void;
  /** The full state, for a driver whose TV view renders in this page (the dev loader only; the
   * sandbox frame renders from its own copy). */
  onLocalState?(gameId: string, state: unknown): void;
  /** Null while still playing. Derived from the logic directly, or reported by the frame. */
  onResult(result: GameResult | null): void;
  onFailure(reason: string): void;
  /** A question from the game's TV view for its server hook (`callServer`), answered by the relay.
   * Rejects when there is no answer. */
  onCall(gameId: string, request: unknown): Promise<unknown>;
}
