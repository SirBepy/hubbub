// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { GameTopBar, type GameTopBarPlayer } from "./GameTopBar";

afterEach(cleanup);

const player = (id: string, name: string): GameTopBarPlayer => ({ id, name, avatarId: "bear" });

describe("GameTopBar players", () => {
  it("keeps each remaining player on their own chip when an earlier player leaves", () => {
    const bar = (players: GameTopBarPlayer[]) => <GameTopBar title="Game" roomCode="ABCD" hostLabel="HUBBUB" players={players} />;
    const { rerender } = render(bar([player("a", "Ann"), player("b", "Bo"), player("c", "Cy")]));
    const cyChip = screen.getByText("Cy").parentElement;

    rerender(bar([player("a", "Ann"), player("c", "Cy")]));
    expect(screen.getByText("Cy").parentElement).toBe(cyChip);
  });
});

describe("GameTopBar chip motion", () => {
  it("eases the disconnected dimming and deals new chips in", () => {
    render(
      <GameTopBar
        title="Game"
        roomCode="ABCD"
        hostLabel="HUBBUB"
        players={[{ ...player("a", "Ann"), connected: false }]}
      />,
    );
    const dimmed = screen.getByText("Ann").parentElement as HTMLElement;
    expect(dimmed.style.opacity).toBe("0.3");
    expect(dimmed.style.transition).toContain("opacity 200ms");
    expect((dimmed.parentElement as HTMLElement).className).toContain("hb-anim-deal");
  });
});

describe("GameTopBar with a full room", () => {
  it("narrows the chips rather than pushing the first players (the host) off the left edge", () => {
    const many = Array.from({ length: 20 }, (_, i) => player(`p${i}`, `P${i}`));
    render(<GameTopBar title="Game" roomCode="ABCD" hostLabel="HUBBUB" players={many} />);
    const slot = screen.getByText("P0").parentElement!.parentElement as HTMLElement;
    expect(slot.style.flexShrink).toBe("1");
    expect(slot.style.minWidth).toBe("calc(var(--u)*1.6)");
    // Past the narrowest chip, overflow clips the newest arrivals at the end, never the start:
    // the row starts at the left and only the first chip's auto margin pushes it right.
    expect(slot.style.marginLeft).toBe("auto");
    expect(screen.getByText("P1").parentElement!.parentElement!.style.marginLeft).toBe("");
    expect((slot.parentElement as HTMLElement).style.justifyContent).toBe("");
  });
});

describe("GameTopBar chip size", () => {
  it("sizes each avatar off --u so a 4K TV scales it with the bar", () => {
    render(<GameTopBar title="Game" roomCode="ABCD" hostLabel="HUBBUB" players={[player("a", "Ann")]} />);
    const chip = screen.getByText("Ann").parentElement as HTMLElement;
    const avatar = chip.firstElementChild?.firstElementChild as HTMLElement;
    expect(avatar.style.width).toBe("calc(var(--u)*1.5)");
  });
});
