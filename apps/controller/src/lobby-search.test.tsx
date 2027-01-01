// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HostLobby } from "./lobby";
import { SearchScreen } from "./search";
import { IdentityHeader } from "./header";

const me = { id: "p1", name: "Mira", colorId: 0, avatarId: "bear", connected: true };
const games = [
  { id: "a", name: "Alpha", minPlayers: 2, category: "Party" },
  { id: "b", name: "Beta", minPlayers: 2, category: "Trivia" },
  { id: "c", name: "Gamma", minPlayers: 2, category: "Party" },
];

const vibrate = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vibrate.mockReset();
});

function lobby(cursorIndex: number) {
  render(
    <HostLobby me={me} players={[me]} games={games} cursorIndex={cursorIndex} suggestions={[]} onFocus={() => {}} onStart={() => {}} onOpenMenu={() => {}} onOpenSearch={() => {}} />,
  );
}

describe("host lobby remote", () => {
  it("dims a disabled arrow and leaves an enabled one at full opacity", () => {
    lobby(0);
    const prev = screen.getByRole("button", { name: "Previous" }) as HTMLButtonElement;
    const next = screen.getByRole("button", { name: "Next" }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(prev.style.opacity).toBe("0.3");
    expect(prev.style.cursor).toBe("default");
    expect(prev.style.transition).toContain("opacity 150ms");
    expect(next.style.opacity).toBe("1");
  });

  it("gives PLAY a key press class backed by a pressed rule", () => {
    lobby(0);
    expect(screen.getByText("PLAY").closest("button")?.className).toBe("hb-key");
    expect(document.getElementById("hb-press-styles")?.textContent).toContain(".hb-key:active");
  });
});

describe("search screen", () => {
  it("deals rows on open but not again after a filter change", () => {
    render(<SearchScreen games={games} suggestions={[]} playerId="p1" onSuggest={() => {}} onBack={() => {}} />);
    expect(document.querySelectorAll("button.hb-tap").length).toBe(3);
    expect(document.querySelectorAll("div.hb-anim-deal").length).toBe(3);
    fireEvent.change(screen.getByPlaceholderText("Search games"), { target: { value: "a" } });
    expect(document.querySelectorAll("button.hb-tap").length).toBeGreaterThan(0);
    expect(document.querySelectorAll("div.hb-anim-deal").length).toBe(0);
  });

  it("vibrates on a vote and leaves the screen only after the voted state can show", () => {
    const onSuggest = vi.fn();
    const onBack = vi.fn();
    const { unmount } = render(<SearchScreen games={games} suggestions={[]} playerId="p1" onSuggest={onSuggest} onBack={onBack} />);
    fireEvent.click(screen.getByText("Beta"));
    expect(onSuggest).toHaveBeenCalledWith("b");
    expect(vibrate).toHaveBeenCalledWith(10);
    expect(onBack).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(200));
    expect(onBack).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("drops the pending close when the screen unmounts first", () => {
    const onBack = vi.fn();
    const { unmount } = render(<SearchScreen games={games} suggestions={[]} playerId="p1" onSuggest={() => {}} onBack={onBack} />);
    fireEvent.click(screen.getByText("Alpha"));
    unmount();
    act(() => void vi.advanceTimersByTime(500));
    expect(onBack).not.toHaveBeenCalled();
  });

  it("sends one vote when a second row is tapped inside the close delay", () => {
    const onSuggest = vi.fn();
    const onBack = vi.fn();
    render(<SearchScreen games={games} suggestions={[]} playerId="p1" onSuggest={onSuggest} onBack={onBack} />);
    fireEvent.click(screen.getByText("Beta"));
    act(() => void vi.advanceTimersByTime(100));
    fireEvent.click(screen.getByText("Alpha"));
    expect(onSuggest).toHaveBeenCalledTimes(1);
    expect(onSuggest).toHaveBeenCalledWith("b");
    act(() => void vi.advanceTimersByTime(500));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("stretches each game row across the list and draws its name in the ink colour, not the UA's black", () => {
    render(<SearchScreen games={games} suggestions={[]} playerId="p1" onSuggest={() => {}} onBack={() => {}} />);
    const row = screen.getByText("Alpha").closest("button")!;
    expect(row.style.width).toBe("100%");
    expect(row.style.color).toBe("var(--text-primary)");
  });

  it("keeps the search input at 16px so iOS does not zoom on focus", () => {
    render(<SearchScreen games={games} suggestions={[]} playerId="p1" onSuggest={() => {}} onBack={() => {}} />);
    expect(screen.getByPlaceholderText("Search games").style.font).toContain("16px");
  });
});

describe("identity header", () => {
  it("does not deal its own bar in on top of the screen's deal", () => {
    render(<IdentityHeader name="Mira" avatarId="bear" isHost onOpenMenu={() => {}} />);
    expect(document.querySelector(".hb-anim-deal")).toBeNull();
  });
});
