// @vitest-environment jsdom
// The host removes a player from the TV's settings panel: confirming must send kickPlayer for that
// player's id to the relay, and listing an away player must not depend on the phone being connected.
import { afterEach, describe, expect, it, vi } from "vitest";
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

vi.mock("@hubbub/sdk/sfx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@hubbub/sdk/sfx")>();
  return { ...actual, sfx: new Proxy(actual.sfx, { get: (t, k) => (k === "play" ? vi.fn() : (t as any)[k]) }) };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const player = (id: string, connected = true) => ({ id, name: `P${id}`, colorId: 0, avatarId: "bear", connected });

describe("screen: removing a player from TV settings", () => {
  it("sends kickPlayer for the confirmed player, and lists a disconnected one as not here", async () => {
    const { App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(harness.last?.sent.some((m) => m.t === "attachScreen")).toBe(true), { timeout: 10000 });
    const t = harness.last!;
    act(() => t.emit({ t: "roomCreated", code: "ABCD", screenToken: "tok" }));
    act(() =>
      t.emit({
        t: "roomState",
        players: [player("1"), player("2", false)],
        hostId: "1",
        mode: "lobby",
        currentGameId: null,
        cursorIndex: 0,
        games: [{ id: "a", name: "Alpha", minPlayers: 1 }],
        suggestions: [],
        config: null,
        inputLegend: [],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByText("P2 (not here)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove P2" }));
    expect(t.sent.some((m) => m.t === "kickPlayer")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove P2" }));

    expect(t.sent.filter((m) => m.t === "kickPlayer")).toEqual([{ t: "kickPlayer", playerId: "2" }]);
  }, 20000);
});
