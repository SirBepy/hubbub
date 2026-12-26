// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } // Relative: the game packages do not list testing-library, so the bare name does not resolve here.
from "../../../ui/node_modules/@testing-library/react";

// jsdom renders are slow when several suites share the machine.
vi.setConfig({ testTimeout: 30_000 });
vi.mock("@hubbub/sdk/sfx", () => ({ sfx: { play: vi.fn() } }));
vi.mock("@hubbub/sdk/react", () => ({
  usePlatform: () => ({ isHost: false, rematchPending: false, rematch: () => {}, returnToLobby: () => {} }),
}));
// The identity widgets belong to @hubbub/ui; stubbing them keeps this test about the game views.
vi.mock("@hubbub/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hubbub/ui")>()),
  IdentityCard: () => null,
  MiniIdentity: () => null,
  GameEndControls: () => null,
}));

import { TTTScreen } from "./screen.js";
import { TTTController } from "./controller.js";
import type { Cell, TTTState } from "./logic.js";

const mk = (board: Cell[], over: Partial<TTTState> = {}): TTTState => ({
  board,
  turn: "X",
  assignments: { p1: "X", p2: "O" },
  winner: null,
  ...over,
});
const E: Cell[] = Array(9).fill(null);
const withCells = (cells: Record<number, Cell>) => E.map((c, i) => cells[i] ?? c);

const vibrateSpy = vi.fn();
beforeEach(() => {
  vibrateSpy.mockClear();
  Object.defineProperty(navigator, "vibrate", { value: vibrateSpy, configurable: true, writable: true });
});
afterEach(cleanup);

describe("TTTScreen", () => {
  it("pops only the newly placed mark, and never replays on an unrelated re-render", () => {
    const { container, rerender } = render(<TTTScreen state={mk(withCells({ 4: "X" }), { turn: "O" })} players={[]} />);
    expect(container.querySelectorAll(".ttt-drop-in")).toHaveLength(0);
    rerender(<TTTScreen state={mk(withCells({ 4: "X", 0: "O" }))} players={[]} />);
    const popped = container.querySelectorAll(".ttt-drop-in");
    expect(popped).toHaveLength(1);
    expect(popped[0].textContent).toBe("O");
    // Same board, new state object (a turn-only update): the class stays on the same cell only.
    rerender(<TTTScreen state={mk(withCells({ 4: "X", 0: "O" }), { turn: "O" })} players={[]} />);
    expect(container.querySelectorAll(".ttt-drop-in")).toHaveLength(1);
  });

  it("draws one win bar only when somebody has won", () => {
    const { rerender } = render(<TTTScreen state={mk(withCells({ 0: "X", 1: "X" }))} players={[]} />);
    expect(screen.queryByTestId("ttt-win-bar")).toBeNull();
    rerender(<TTTScreen state={mk(withCells({ 0: "X", 1: "X", 2: "X" }), { winner: "X" })} players={[]} />);
    const bar = screen.getByTestId("ttt-win-bar");
    expect(bar.style.getPropertyValue("--ttt-bar-angle")).toBe("0deg");
    expect(document.querySelectorAll(".ttt-win-mark")).toHaveLength(3);
    // Rests at scale 1 through its delay and peaks mid-pulse, so a winning mark never jumps big on landing.
    expect(document.head.innerHTML).toContain("0%, 100% { transform: scale(1); }\n  40% { transform: scale(1.1); }");
  });

  it("fades the status text in for each turn", () => {
    render(<TTTScreen state={mk(E)} players={[]} />);
    expect(screen.getByText("X PLAYS").style.animation).toContain("ttt-fade-in");
  });
});

describe("TTTController", () => {
  it("a tap on a cell that cannot play vibrates and does not send", () => {
    const send = vi.fn();
    render(<TTTController state={mk(E, { turn: "O" })} playerId="p1" players={[]} send={send} />);
    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(send).not.toHaveBeenCalled();
    expect(vibrateSpy).toHaveBeenCalledWith(8);
    expect(screen.getByTestId("ttt-grid").className).toContain("ttt-ctl-shake");
  });

  it("a tap on a free cell on your turn sends it", () => {
    const send = vi.fn();
    render(<TTTController state={mk(E)} playerId="p1" players={[]} send={send} />);
    fireEvent.click(screen.getAllByRole("button")[3]);
    expect(send).toHaveBeenCalledWith({ cell: 3 });
    expect(vibrateSpy).toHaveBeenCalledWith(15);
  });

  it("cells stay aria-disabled instead of disabled so the tap is still heard", () => {
    render(<TTTController state={mk(E, { turn: "O" })} playerId="p1" players={[]} send={() => {}} />);
    const first = screen.getAllByRole("button")[0];
    expect(first.getAttribute("aria-disabled")).toBe("true");
    expect((first as HTMLButtonElement).disabled).toBe(false);
  });

  it("pops only the newly placed mark", () => {
    const { container, rerender } = render(<TTTController state={mk(withCells({ 4: "X" }), { turn: "O" })} playerId="p1" players={[]} send={() => {}} />);
    expect(container.querySelectorAll(".ttt-ctl-pop")).toHaveLength(0);
    rerender(<TTTController state={mk(withCells({ 4: "X", 0: "O" }))} playerId="p1" players={[]} send={() => {}} />);
    expect(container.querySelectorAll(".ttt-ctl-pop")).toHaveLength(1);
    rerender(<TTTController state={mk(withCells({ 4: "X", 0: "O" }), { turn: "O" })} playerId="p1" players={[]} send={() => {}} />);
    expect(container.querySelectorAll(".ttt-ctl-pop")).toHaveLength(1);
  });

  it("vibrates once when the turn flips to you", () => {
    const { rerender } = render(<TTTController state={mk(E, { turn: "O" })} playerId="p1" players={[]} send={() => {}} />);
    expect(vibrateSpy).not.toHaveBeenCalled();
    rerender(<TTTController state={mk(E)} playerId="p1" players={[]} send={() => {}} />);
    expect(vibrateSpy).toHaveBeenCalledWith(15);
  });
});
