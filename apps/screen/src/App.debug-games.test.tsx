// @vitest-environment jsdom
// The "Show debug games" setting lives in the TV's localStorage: the TV hands it to the relay on
// attach, and persists whatever the room says, so the host's phone toggle survives a TV refresh.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { harness } from "./app-test-harness";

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

const KEY = "hubbub:show-debug-games";

const lobbyState = (showDebugGames: boolean) => ({
  t: "roomState",
  players: [],
  hostId: null,
  mode: "lobby",
  currentGameId: null,
  cursorIndex: 0,
  games: [],
  suggestions: [],
  config: null,
  inputLegend: [],
  showDebugGames,
});

async function attached() {
  const { App } = await import("./App");
  render(<App />);
  await waitFor(() => expect(harness.last?.sent.some((m) => m.t === "attachScreen")).toBe(true), { timeout: 10000 });
  return harness.last!;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("screen: show debug games", () => {
  it("attaches with the setting off on a TV that never turned it on", async () => {
    const t = await attached();
    expect(t.sent.find((m) => m.t === "attachScreen")).toEqual({ t: "attachScreen", showDebugGames: false });
  }, 20000);

  it("attaches with the TV's saved setting", async () => {
    localStorage.setItem(KEY, "on");
    const t = await attached();
    expect(t.sent.find((m) => m.t === "attachScreen")).toEqual({ t: "attachScreen", showDebugGames: true });
  }, 20000);

  it("leaves the room's value alone on a reattach, so a toggle the host made while the TV was offline holds", async () => {
    localStorage.setItem(KEY, "on");
    const t = await attached();
    act(() => t.emit({ t: "roomCreated", code: "ABCD", screenToken: "dummy-screen" }));
    t.reconnect();
    expect(t.sent.at(-1)).toEqual({ t: "attachScreen", token: "dummy-screen" });
  }, 20000);

  it("still hands over the TV's setting when the socket drops before the first roomCreated", async () => {
    localStorage.setItem(KEY, "on");
    const t = await attached();
    t.reconnect();
    expect(t.sent.at(-1)).toEqual({ t: "attachScreen", showDebugGames: true });
  }, 20000);

  it("saves the room's value, so a toggle made on the host's phone survives a TV refresh", async () => {
    const t = await attached();
    act(() => t.emit({ t: "roomCreated", code: "ABCD", screenToken: "dummy-screen" }));
    act(() => t.emit(lobbyState(true)));
    expect(localStorage.getItem(KEY)).toBe("on");
    act(() => t.emit(lobbyState(false)));
    expect(localStorage.getItem(KEY)).toBeNull();
  }, 20000);

  it("sends the TV settings switch to the room and saves it", async () => {
    const t = await attached();
    act(() => t.emit({ t: "roomCreated", code: "ABCD", screenToken: "dummy-screen" }));
    act(() => t.emit(lobbyState(false)));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const toggle = screen.getByRole("switch", { name: "Show debug games" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(t.sent.at(-1)).toEqual({ t: "setShowDebugGames", on: true });
    expect(localStorage.getItem(KEY)).toBe("on");
  }, 20000);
});
