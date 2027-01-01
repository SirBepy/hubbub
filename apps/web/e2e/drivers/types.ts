// What game-rounds.test.ts needs to know to play one round of a game through real browsers.
import type { Room } from "../harness.js";

export interface RoundDriver {
  /** The game's id in the registry (GAME_LOGICS). */
  id: string;
  /** The players that join, in join order; the first is the host. Between the game's minPlayers and
   * maxPlayers: the runner checks it against the registry. */
  players: string[];
  /** Settings to change on the host's config screen before Start: setting key -> option value.
   * A game with a settings schema must change at least one (the runner checks), so a setting that
   * stops reaching the game fails here. Leave out for a game with no schema. */
  picks?: Record<string, string>;
  /** A fragment the gameLaunch's setupData must contain once the picks are made (`toMatchObject`). */
  setupData?: Record<string, unknown>;
  /** Installs stand-ins for the outside world the relay's game logic reaches (the relay runs in the
   * test's own process, so its `fetch` can be replaced). Returns the undo. */
  fakeWorld?: () => () => void;
  /** Plays one round from the moment every phone is in the game, asserting as it goes. It must
   * end on the round's end screen, and it must hold a press-driven screen long enough that a
   * timer advancing it would be caught: the waiting is the point. */
  play(room: Room): Promise<void>;
  /** Overall budget for this game's test, ms. */
  timeoutMs?: number;
}
