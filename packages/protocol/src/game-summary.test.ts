import { describe, expect, it } from "vitest";
import { playerCountLabel, playerRange, votedGames } from "./game-summary.js";

const game = (id: string, minPlayers: number, maxPlayers?: number) => ({ id, name: id, minPlayers, maxPlayers });

describe("player count labels", () => {
  it("a fixed-size game reads as exactly that many, never with a +", () => {
    expect(playerRange(game("ttt", 2, 2))).toBe("2");
    expect(playerCountLabel(game("ttt", 2, 2))).toBe("2 players");
  });

  it("a range reads min-max", () => {
    expect(playerRange(game("g", 2, 8))).toBe("2-8");
    expect(playerCountLabel(game("g", 2, 8))).toBe("2-8 players");
  });

  it("no maximum reads min+", () => {
    expect(playerRange(game("g", 3))).toBe("3+");
    expect(playerCountLabel(game("g", 3))).toBe("3+ players");
  });
});

describe("votedGames", () => {
  const players = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
  const games = [game("a", 2), game("b", 2), game("c", 2)];

  it("lists voted games most-voted first with their voters, skipping unvoted ones", () => {
    const rows = votedGames(games, [
      { playerId: "p1", gameId: "a" },
      { playerId: "p2", gameId: "b" },
      { playerId: "p3", gameId: "b" },
    ], players);
    expect(rows.map((r) => [r.game.id, r.voters.map((v) => v.id)])).toEqual([
      ["b", ["p2", "p3"]],
      ["a", ["p1"]],
    ]);
  });

  it("ignores a vote from a player who has left", () => {
    expect(votedGames(games, [{ playerId: "gone", gameId: "a" }], players)).toEqual([]);
  });
});
