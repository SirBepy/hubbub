// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { SettingsField } from "@hubbub/sdk";
import { HostLobby } from "./lobby";
import { ConfigRemote } from "./config-remote";
import { START_PENDING_MAX_MS, useStartPending } from "./start-pending";

const me = { id: "p1", name: "Mira", colorId: 0, avatarId: "bear", connected: true };
const games = [
  { id: "a", name: "Alpha", minPlayers: 3, category: "Party" },
  { id: "b", name: "Beta", minPlayers: 2, category: "Trivia" },
];

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The App's wiring in miniature: the same hook, fed by a settle key the test moves by hand. */
function LobbyHarness({ onStart, settleKey, error }: { onStart: () => void; settleKey: string; error?: string }) {
  const [starting, begin] = useStartPending(settleKey);
  return (
    <HostLobby
      me={me}
      players={[me]}
      games={games}
      cursorIndex={0}
      suggestions={[]}
      starting={starting}
      error={error}
      onFocus={() => {}}
      onStart={() => {
        begin();
        onStart();
      }}
      onOpenMenu={() => {}}
      onOpenSearch={() => {}}
    />
  );
}

describe("useStartPending", () => {
  it("is pending in the same render as the press, and settles when the key moves", () => {
    const { result, rerender } = renderHook(({ k }) => useStartPending(k), { initialProps: { k: "lobby|" } });
    expect(result.current[0]).toBe(false);
    act(() => result.current[1]());
    expect(result.current[0]).toBe(true);
    rerender({ k: "lobby|Alpha needs at least 3 players; 1 is here." });
    expect(result.current[0]).toBe(false);
  });

  it("frees the button if the relay's answer never arrives", () => {
    const { result } = renderHook(() => useStartPending("lobby|"));
    act(() => result.current[1]());
    act(() => void vi.advanceTimersByTime(START_PENDING_MAX_MS - 1));
    expect(result.current[0]).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current[0]).toBe(false);
  });
});

describe("host lobby PLAY", () => {
  it("shows a busy Starting state in the tap's own render and ignores a second tap", () => {
    const onStart = vi.fn();
    render(<LobbyHarness onStart={onStart} settleKey="lobby|" />);
    fireEvent.click(screen.getByText("PLAY"));
    const btn = screen.getByText("STARTING…").closest("button") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(btn.querySelector(".hb-anim-spin")).not.toBeNull();
    fireEvent.click(btn);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("returns to PLAY and shows the reason when the relay refuses", () => {
    const { rerender } = render(<LobbyHarness onStart={() => {}} settleKey="lobby|" />);
    fireEvent.click(screen.getByText("PLAY"));
    const why = "Alpha needs at least 3 players; 1 is here.";
    rerender(<LobbyHarness onStart={() => {}} settleKey={`lobby|${why}`} error={why} />);
    expect(screen.getByText("PLAY")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(why);
  });

  it("tapping a voted row while a start is pending does not start again", () => {
    const onStart = vi.fn();
    render(
      <HostLobby
        me={me}
        players={[me]}
        games={games}
        cursorIndex={0}
        suggestions={[{ playerId: "p1", gameId: "b" }]}
        starting
        onFocus={() => {}}
        onStart={onStart}
        onOpenMenu={() => {}}
        onOpenSearch={() => {}}
      />,
    );
    fireEvent.click(screen.getByText("Beta"));
    expect(onStart).not.toHaveBeenCalled();
  });
});

describe("config remote Start", () => {
  const FIELDS: SettingsField[] = [
    { key: "rounds", label: "Rounds", type: "choice", default: "5", options: ["5", "10"].map((v) => ({ value: v, label: v })) },
  ];

  function Remote() {
    const [starting, setStarting] = useState(false);
    return (
      <ConfigRemote gameName="Besties" fields={FIELDS} values={{ rounds: "5" }} isHost starting={starting} onSet={() => {}} onConfirm={() => setStarting(true)} onCancel={() => {}} />
    );
  }

  it("turns the Start button into a busy Starting state in the tap's own render", () => {
    render(<Remote />);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const btn = screen.getByRole("button", { name: "Starting…" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(btn.querySelector(".hb-anim-spin")).not.toBeNull();
  });
});
