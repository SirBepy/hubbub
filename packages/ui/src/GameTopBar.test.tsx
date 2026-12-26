// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { GameTopBar, type GameTopBarPlayer } from "./GameTopBar";

afterEach(cleanup);

const player = (id: string, name: string): GameTopBarPlayer => ({ id, name, colorHex: "#ffffff", avatarId: "bear" });

describe("GameTopBar players", () => {
  it("keeps each remaining player on their own chip when an earlier player leaves", () => {
    const bar = (players: GameTopBarPlayer[]) => <GameTopBar title="Game" roomCode="ABCD" hostLabel="HUBBUB" players={players} />;
    const { rerender } = render(bar([player("a", "Ann"), player("b", "Bo"), player("c", "Cy")]));
    const cyChip = screen.getByText("Cy").parentElement;

    rerender(bar([player("a", "Ann"), player("c", "Cy")]));
    expect(screen.getByText("Cy").parentElement).toBe(cyChip);
  });
});
