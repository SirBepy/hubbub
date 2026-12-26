import type { GameSummary, Suggestion } from "./messages.js";

type PlayerCount = Pick<GameSummary, "minPlayers" | "maxPlayers">;

/** "2", "2-4" or "3+": a fixed-size game never gets a "+", it takes exactly that many. */
export function playerRange(g: PlayerCount): string {
  if (g.maxPlayers === undefined) return `${g.minPlayers}+`;
  if (g.maxPlayers === g.minPlayers) return `${g.minPlayers}`;
  return `${g.minPlayers}-${g.maxPlayers}`;
}

/** playerRange with its noun, for the places that have room for it. */
export function playerCountLabel(g: PlayerCount): string {
  return `${playerRange(g)} players`;
}

/** Games with at least one suggestion, most-voted first, each with the players who voted for it.
 * A suggestion from a player no longer in the room counts for nothing. */
export function votedGames<P extends { id: string }>(
  games: GameSummary[],
  suggestions: Suggestion[],
  players: P[],
): { game: GameSummary; voters: P[] }[] {
  return games
    .map((game) => ({
      game,
      voters: suggestions
        .filter((s) => s.gameId === game.id)
        .map((s) => players.find((p) => p.id === s.playerId))
        .filter((p): p is P => p !== undefined),
    }))
    .filter((row) => row.voters.length > 0)
    .sort((a, b) => b.voters.length - a.voters.length);
}
