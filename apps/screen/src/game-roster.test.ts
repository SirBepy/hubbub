import { describe, expect, it } from "vitest";
import type { Player } from "@hubbub/protocol";
import { gameEligible, launchRoster } from "./game-roster.js";

const A: Player = { id: "a", name: "Ann", colorId: 3, avatarId: "fox", connected: true };
const B: Player = { id: "b", name: "Bo", colorId: 1, avatarId: "owl", connected: false };

describe("launchRoster", () => {
  it("seats only the relay's launched players, dressed from roomState", () => {
    expect(launchRoster([{ id: "a", name: "Ann" }], [A, B])).toEqual([A]);
  });

  it("falls back to a plain record when roomState has not described the player yet", () => {
    expect(launchRoster([{ id: "c", name: "Cy" }], [A])).toEqual([{ id: "c", name: "Cy", colorId: 0, avatarId: "", connected: true }]);
  });
});

describe("gameEligible", () => {
  it("keeps a seated player who dropped, and leaves out a lobby leaver", () => {
    const dropped = { ...A, connected: false };
    expect(gameEligible([dropped, B], new Set(["a"]))).toEqual([dropped]);
  });

  it("lets a lobby leaver in once they are connected again", () => {
    const back = { ...B, connected: true };
    expect(gameEligible([A, back], new Set(["a"]))).toEqual([A, back]);
  });
});
