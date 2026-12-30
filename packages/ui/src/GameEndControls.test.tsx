// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GameEndControls } from "./GameEndControls";

afterEach(cleanup);

describe("GameEndControls", () => {
  it("host gets both buttons wired to their callbacks", () => {
    const onRematch = vi.fn();
    const onReturnToLobby = vi.fn();
    render(<GameEndControls isHost onRematch={onRematch} onReturnToLobby={onReturnToLobby} />);
    fireEvent.click(screen.getByText("Rematch"));
    fireEvent.click(screen.getByText("Back to lobby"));
    expect(onRematch).toHaveBeenCalledTimes(1);
    expect(onReturnToLobby).toHaveBeenCalledTimes(1);
  });

  it("disables Rematch and says so while pending", () => {
    render(<GameEndControls isHost rematchPending onRematch={() => {}} onReturnToLobby={() => {}} />);
    expect((screen.getByText("Starting…").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("non-host sees a waiting caption and no buttons", () => {
    render(<GameEndControls isHost={false} onRematch={() => {}} onReturnToLobby={() => {}} />);
    expect(screen.getByText("Waiting for the host…")).toBeTruthy();
    expect(screen.queryByText("Rematch")).toBeNull();
  });
});

describe("GameEndControls pending", () => {
  it("shows the spinner on Rematch and disables Back to lobby while pending", () => {
    render(<GameEndControls isHost rematchPending onRematch={() => {}} onReturnToLobby={() => {}} />);
    const rematch = screen.getByText("Starting…").closest("button") as HTMLButtonElement;
    expect(rematch.getAttribute("aria-busy")).toBe("true");
    expect((screen.getByText("Back to lobby").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("leaves Back to lobby enabled when not pending", () => {
    render(<GameEndControls isHost onRematch={() => {}} onReturnToLobby={() => {}} />);
    expect((screen.getByText("Back to lobby").closest("button") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("GameEndControls Back to lobby", () => {
  it("shows busy in the tap's own render, ignores a second tap, and frees itself if the press was dropped", () => {
    vi.useFakeTimers();
    try {
      const onReturnToLobby = vi.fn();
      render(<GameEndControls isHost onRematch={() => {}} onReturnToLobby={onReturnToLobby} />);
      fireEvent.click(screen.getByText("Back to lobby"));
      const btn = screen.getByText("Back to lobby").closest("button") as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute("aria-busy")).toBe("true");
      expect(btn.querySelector(".hb-anim-spin")).not.toBeNull();
      expect((screen.getByText("Rematch").closest("button") as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(btn);
      expect(onReturnToLobby).toHaveBeenCalledTimes(1);
      act(() => void vi.advanceTimersByTime(2500));
      expect((screen.getByText("Back to lobby").closest("button") as HTMLButtonElement).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
