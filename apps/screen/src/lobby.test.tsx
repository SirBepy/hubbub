// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { GameSummary, Player } from "@hubbub/protocol";
import { Lobby } from "./lobby";

vi.mock("@hubbub/sdk/sfx", () => ({ sfx: { play: vi.fn() } }));

afterEach(cleanup);

// React listens for the prefixed name when jsdom lacks AnimationEvent, so fire both spellings.
const animationEnd = (el: Element) => {
  fireEvent(el, new Event("animationend", { bubbles: true }));
  fireEvent(el, new Event("webkitAnimationEnd", { bubbles: true }));
};

const game = (id: string): GameSummary => ({ id, name: `Game ${id}`, minPlayers: 2 });
const player = (id: string, connected = true): Player => ({ id, name: `P${id}`, colorId: 0, avatarId: "a", connected });
const GAMES = [game("a"), game("b")];

function lobby(over: Partial<Parameters<typeof Lobby>[0]> = {}) {
  return (
    <Lobby
      code="ABCD" qr="" controllerLabel="x" players={[player("1"), player("2")]} hostId="1"
      games={GAMES} cursorIndex={0} suggestions={[]} {...over}
    />
  );
}

describe("Lobby vote rack motion", () => {
  it("deals a new vote row in without re-mounting the rows already there", () => {
    const { rerender } = render(lobby({ suggestions: [{ gameId: "a", playerId: "1" }] }));
    const first = screen.getByTestId("vote-a");
    rerender(lobby({ suggestions: [{ gameId: "a", playerId: "1" }, { gameId: "b", playerId: "2" }] }));
    expect(screen.getByTestId("vote-a")).toBe(first);
    expect(screen.getByTestId("vote-b").className).toContain("hb-anim-deal");
  });

  it("keeps a removed vote row mounted, dropping out, until its animation ends", () => {
    const { rerender } = render(lobby({ suggestions: [{ gameId: "a", playerId: "1" }] }));
    rerender(lobby({ suggestions: [] }));
    const row = screen.getByTestId("vote-a");
    expect(row.style.animation).toContain("hb-drop-out 160ms");
    expect(row.className).not.toContain("hb-anim-deal");
    // The class is the hook reduced motion uses to swap the drop for a fade (styles.css).
    expect(row.className).toContain("hb-anim-leave");
    expect(screen.getByTestId("vote-a")).toBe(row);
    animationEnd(row);
    expect(screen.queryByTestId("vote-a")).toBeNull();
  });

  it("remounts the tally pill only when its count changes", () => {
    const sug = (n: number) => ["1", "2"].slice(0, n).map((playerId) => ({ gameId: "a", playerId }));
    const { rerender } = render(lobby({ suggestions: sug(1) }));
    const pill = () => screen.getByTestId("vote-a").lastElementChild as HTMLElement;
    const before = pill();
    expect(before.className).toBe("");
    rerender(lobby({ suggestions: sug(1), cursorIndex: 1 }));
    expect(pill()).toBe(before);
    rerender(lobby({ suggestions: sug(2) }));
    expect(pill()).not.toBe(before);
    expect(pill().className).toContain("hb-anim-pulse");
  });
});

describe("Lobby focus and presence motion", () => {
  it("fades the featured panel in under a new key when the cursor moves", () => {
    const { rerender } = render(lobby());
    const first = screen.getByTestId("featured");
    expect(first.style.animation).toContain("hb-fade-in 180ms");
    rerender(lobby({ cursorIndex: 1 }));
    expect(screen.getByTestId("featured")).not.toBe(first);
    expect(screen.getByTestId("featured").textContent).toContain("Game b");
  });

  it("transitions the tile border/background colours and never glows", () => {
    const { rerender } = render(lobby());
    const tile = () => screen.getByTestId("tile-a");
    expect(tile().style.transition).toContain("border-color 150ms");
    expect(tile().style.transition).toContain("background-color 150ms");
    expect(tile().style.transition).not.toContain("box-shadow");
    expect(tile().style.boxShadow).toBe("");
    rerender(lobby({ cursorIndex: 1 }));
    expect(screen.getByTestId("tile-a").style.boxShadow).toBe("");
    expect(screen.getByTestId("tile-b").style.boxShadow).toBe("");
  });

  it("fades a disconnected chip instead of snapping its opacity", () => {
    render(lobby({ players: [player("1", false)] }));
    const chip = screen.getByText("P1").parentElement as HTMLElement;
    expect(chip.style.transition).toBe("opacity 160ms ease-out");
    expect(chip.style.opacity).toBe("0.32");
  });

  it("sizes the roster avatar off --u so a 4K TV scales it with the panels", () => {
    render(lobby());
    const chip = screen.getByText("P1").parentElement as HTMLElement;
    const avatar = chip.firstElementChild?.firstElementChild as HTMLElement;
    expect(avatar.style.width).toBe("calc(var(--u)*1.7)");
  });

  it("caps the first-paint chip stagger at 5", () => {
    const players = Array.from({ length: 12 }, (_, i) => player(String(i)));
    render(lobby({ players }));
    const idx = (name: string) => (screen.getByText(name).parentElement as HTMLElement).style.getPropertyValue("--i");
    expect(idx("P3")).toBe("3");
    expect(idx("P11")).toBe("5");
  });

  it("pulses the table count when it changes, not on mount", () => {
    const { rerender } = render(lobby());
    const count = () => screen.getByText("2");
    expect(count().className).toBe("");
    rerender(lobby({ players: [player("1"), player("2"), player("3")] }));
    expect(screen.getByText("3").className).toContain("hb-anim-pulse");
  });
});
