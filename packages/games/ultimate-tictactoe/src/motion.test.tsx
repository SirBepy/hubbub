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
vi.mock("@hubbub/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hubbub/ui")>()),
  IdentityCard: () => null,
  MiniIdentity: () => null,
  GameEndControls: () => null,
}));

import { UTTTScreen } from "./screen.js";
import { UTTTController } from "./controller.js";
import type { Cell, UTTTState } from "./logic.js";

const mk = (over: Partial<UTTTState> = {}): UTTTState => ({
  boards: Array.from({ length: 9 }, () => Array<Cell>(9).fill(null)),
  bigBoard: Array(9).fill(null),
  turn: "X",
  activeBoard: null,
  assignments: { p1: "X", p2: "O" },
  winner: null,
  ...over,
});
const withMark = (s: UTTTState, board: number, cell: number, mark: "X" | "O"): UTTTState => ({
  ...s,
  boards: s.boards.map((b, i) => (i === board ? b.map((c, j) => (j === cell ? mark : c)) : b)),
});

// React listens for the prefixed name when jsdom lacks AnimationEvent, so fire both spellings.
const animationEnd = (el: Element) => {
  fireEvent(el, new Event("animationend", { bubbles: true }));
  fireEvent(el, new Event("webkitAnimationEnd", { bubbles: true }));
};

const vibrateSpy = vi.fn();
beforeEach(() => {
  vibrateSpy.mockClear();
  Object.defineProperty(navigator, "vibrate", { value: vibrateSpy, configurable: true, writable: true });
});
afterEach(cleanup);

describe("UTTTScreen", () => {
  it("only the board's own animationend clears the forced-board pulse, not a child's bubbled one", () => {
    const base = withMark(mk(), 4, 0, "O");
    const { container, rerender } = render(<UTTTScreen state={base} players={[]} />);
    rerender(<UTTTScreen state={{ ...base, activeBoard: 4 }} players={[]} />);
    const board = screen.getByTestId("uttt-board-4");
    expect(board.className).toContain("uttt-force-pulse");
    animationEnd(board.querySelector("span")!);
    expect(screen.getByTestId("uttt-board-4").className).toContain("uttt-force-pulse");
    animationEnd(board);
    expect(screen.getByTestId("uttt-board-4").className).not.toContain("uttt-force-pulse");
    expect(container.querySelectorAll(".uttt-force-pulse")).toHaveLength(0);
  });

  it("pops only the newly placed mark across re-renders", () => {
    const first = withMark(mk(), 0, 0, "X");
    const { container, rerender } = render(<UTTTScreen state={first} players={[]} />);
    expect(container.querySelectorAll(".uttt-drop-in")).toHaveLength(0);
    const second = withMark({ ...first, turn: "O" }, 0, 1, "O");
    rerender(<UTTTScreen state={second} players={[]} />);
    expect(container.querySelectorAll(".uttt-drop-in")).toHaveLength(1);
    rerender(<UTTTScreen state={{ ...second, turn: "X" }} players={[]} />);
    expect(container.querySelectorAll(".uttt-drop-in")).toHaveLength(1);
  });

  it("a claimed board stamps only on the update that claimed it, not for a late joiner", () => {
    const first = mk();
    const { container, rerender } = render(<UTTTScreen state={first} players={[]} />);
    const claimed = { ...first, bigBoard: first.bigBoard.map((r, i) => (i === 2 ? "X" : r)) as UTTTState["bigBoard"] };
    rerender(<UTTTScreen state={claimed} players={[]} />);
    expect(container.querySelectorAll(".uttt-stamp-in")).toHaveLength(1);
    const late = render(<UTTTScreen state={claimed} players={[]} />);
    expect(late.container.querySelectorAll(".uttt-stamp-in")).toHaveLength(0);
  });
});

describe("UTTTController", () => {
  const props = { playerId: "p1", players: [], send: vi.fn() };

  it("a tap on a non-forced board vibrates, shakes, pulses the forced board and does not send", () => {
    const send = vi.fn();
    const { container } = render(<UTTTController {...props} send={send} state={mk({ activeBoard: 4 })} />);
    // Board 0's first cell: not the forced board.
    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(send).not.toHaveBeenCalled();
    expect(vibrateSpy).toHaveBeenCalledWith(8);
    expect(screen.getByTestId("uttt-grid").className).toContain("uttt-ctl-shake");
    expect(container.querySelectorAll(".uttt-ctl-nudge")).toHaveLength(1);
  });

  it("a tap inside the forced board sends and does not shake", () => {
    const send = vi.fn();
    render(<UTTTController {...props} send={send} state={mk({ activeBoard: 4 })} />);
    fireEvent.click(screen.getAllByRole("button")[4 * 9 + 2]);
    expect(send).toHaveBeenCalledWith({ board: 4, cell: 2 });
    expect(screen.getByTestId("uttt-grid").className).not.toContain("uttt-ctl-shake");
  });

  it("pops only the newly placed mark and keeps the mark size constant when forced", () => {
    const first = withMark(mk({ activeBoard: 4 }), 4, 0, "O");
    const { container, rerender } = render(<UTTTController {...props} state={first} />);
    expect(container.querySelectorAll(".uttt-ctl-pop")).toHaveLength(0);
    rerender(<UTTTController {...props} state={withMark(first, 4, 1, "X")} />);
    expect(container.querySelectorAll(".uttt-ctl-pop")).toHaveLength(1);
    const sizes = new Set(Array.from(container.querySelectorAll("button span")).map((s) => (s as HTMLElement).style.font));
    expect(sizes.size).toBe(1);
  });
});
