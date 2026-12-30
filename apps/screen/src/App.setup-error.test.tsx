// @vitest-environment jsdom
// A start the relay refuses must say why on the TV outside the settings panel too: the whole room
// is looking at it, and the host's phone alone leaves everyone else on an unchanged screen.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { harness } from "./app-test-harness";
import { SetupToast } from "./setup-toast";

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

vi.mock("@hubbub/sdk/sfx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@hubbub/sdk/sfx")>();
  return { ...actual, sfx: new Proxy(actual.sfx, { get: (t, k) => (k === "play" ? vi.fn() : (t as any)[k]) }) };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const player = (id: string) => ({ id, name: `P${id}`, colorId: 0, avatarId: "bear", connected: true });
const lobby = (ids: string[]) => ({
  t: "roomState",
  players: ids.map(player),
  hostId: "1",
  mode: "lobby",
  currentGameId: null,
  cursorIndex: 0,
  games: [{ id: "a", name: "Alpha", minPlayers: 3 }],
  suggestions: [],
  config: null,
  inputLegend: [],
});

describe("screen: refused start in the lobby", () => {
  it("shows the relay's reason, and drops it when the roster changes", async () => {
    const { App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(harness.last?.sent.some((m) => m.t === "attachScreen")).toBe(true), { timeout: 10000 });
    const t = harness.last!;
    act(() => t.emit({ t: "roomCreated", code: "ABCD", screenToken: "tok" }));
    act(() => t.emit(lobby(["1"])));
    const why = "Alpha needs at least 3 players; 1 is here.";
    act(() => t.emit({ t: "error", code: "setup_failed", message: why }));
    expect(screen.getByRole("alert").textContent).toContain(why);

    act(() => t.emit(lobby(["1", "2"])));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  }, 20000);
});

describe("SetupToast", () => {
  it("keeps the message mounted while it fades out, then removes it", async () => {
    const { rerender } = render(<SetupToast message="Alpha needs at least 3 players; 1 is here." />);
    expect(screen.getByRole("alert")).toBeTruthy();
    rerender(<SetupToast message={null} />);
    // Still there on the first frame after the clear: the exit transition runs on a live node.
    expect(screen.getByRole("alert").textContent).toContain("Alpha needs at least 3 players");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
