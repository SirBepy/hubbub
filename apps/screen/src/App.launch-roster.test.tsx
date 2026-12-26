// @vitest-environment jsdom
// The TV must seat exactly the players the relay launched (its connected set), not every record
// roomState lists: a phone that left the lobby is a seat nobody fills (pc-0142).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { harness } from "./app-test-harness";

const driver = vi.hoisted(() => ({
  launch: vi.fn(),
  action: vi.fn(),
  playersChanged: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("./use-screen-authority", () => ({
  useScreenAuthority: () => ({ authority: driver, sandboxRef: { current: null }, reportFailure: () => {} }),
}));

vi.mock("@hubbub/protocol/webrtc", async () => {
  const { FakeTransport, harness } = await import("./app-test-harness");
  return {
    WebRtcClientTransport: vi.fn(function WebRtcClientTransport() {
      harness.last = new FakeTransport();
      return harness.last;
    }),
  };
});

vi.mock("@hubbub/protocol", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@hubbub/protocol")>();
  return { ...actual, createRoomHttp: vi.fn().mockResolvedValue("ABCD") };
});

vi.mock("./screen-session", () => ({
  loadScreenSession: vi.fn().mockReturnValue(null),
  saveScreenSession: vi.fn(),
  clearScreenSession: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const A = { id: "a", name: "Ann", colorId: 3, avatarId: "fox", connected: true };
const B = { id: "b", name: "Bo", colorId: 1, avatarId: "owl", connected: false };
const C = { id: "c", name: "Cy", colorId: 2, avatarId: "cat", connected: true };

function roomState(players: unknown[]) {
  return {
    t: "roomState",
    players,
    hostId: "a",
    mode: "in-game",
    currentGameId: "ttt",
    cursorIndex: 0,
    games: [{ id: "ttt", name: "Tic-Tac-Toe", minPlayers: 1 }],
    suggestions: [],
    config: null,
    inputLegend: [],
  };
}

describe("launch roster", () => {
  it("launches with the relay's connected players only, and seats a later joiner but not the lobby leaver", async () => {
    const { App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(harness.last).toBeDefined(), { timeout: 10000 });
    const t = harness.last!;

    t.emit({ t: "roomCreated", code: "ABCD" });
    t.emit(roomState([A, B]));
    t.emit({ t: "gameLaunch", gameId: "ttt", players: [{ id: "a", name: "Ann" }], setupData: null, now: 1 });

    expect(driver.launch).toHaveBeenCalledTimes(1);
    expect(driver.launch.mock.calls[0][1]).toEqual([A]);

    t.emit(roomState([A, B, C]));
    expect(driver.playersChanged).toHaveBeenCalledTimes(1);
    expect(driver.playersChanged.mock.calls[0][0]).toEqual([A, C]);

    // Ann dropping keeps her seat: the id set the game knows did not change.
    t.emit(roomState([{ ...A, connected: false }, B, C]));
    expect(driver.playersChanged).toHaveBeenCalledTimes(1);
  }, 20000);
});
