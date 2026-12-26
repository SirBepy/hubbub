// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("screen socket reconnect", () => {
  it("reattaches to the same room with its screen token once a dropped socket reopens", async () => {
    const { App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(harness.last?.sent).toContainEqual({ t: "attachScreen", showDebugGames: false }), { timeout: 10000 });
    const t = harness.last!;
    t.emit({ t: "roomCreated", code: "ABCD", screenToken: "dummy-screen" });

    t.reconnect();
    expect(t.sent.at(-1)).toEqual({ t: "attachScreen", token: "dummy-screen" });
  }, 20000);

  it("a reattaching TV that drops before its roomCreated reply still presents its saved token", async () => {
    const session = await import("./screen-session");
    vi.mocked(session.loadScreenSession).mockReturnValueOnce({ code: "WXYZ", token: "dummy-saved" });
    const { App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(harness.last?.sent).toContainEqual({ t: "attachScreen", token: "dummy-saved" }), { timeout: 10000 });

    harness.last!.reconnect();
    expect(harness.last!.sent.at(-1)).toEqual({ t: "attachScreen", token: "dummy-saved" });
  }, 20000);

  it("a saved room whose relay never answers the reattach falls back to a fresh room", async () => {
    const session = await import("./screen-session");
    const protocol = await import("@hubbub/protocol");
    const { App, REATTACH_TIMEOUT_MS } = await import("./App");
    vi.mocked(session.loadScreenSession).mockReturnValueOnce({ code: "WXYZ", token: "dummy-saved" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      render(<App />);
      // Let the socket open and the attach go out; the fake relay never replies to it.
      await vi.advanceTimersByTimeAsync(0);
      const silent = harness.last!;
      expect(silent.sent).toContainEqual({ t: "attachScreen", token: "dummy-saved" });
      expect(protocol.createRoomHttp).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(REATTACH_TIMEOUT_MS);
      expect(session.clearScreenSession).toHaveBeenCalled();
      expect(protocol.createRoomHttp).toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.last).not.toBe(silent);
      expect(harness.last!.sent).toContainEqual({ t: "attachScreen", showDebugGames: false });
    } finally {
      vi.useRealTimers();
    }
  }, 20000);

  it("closes a fresh room's socket that failed to open", async () => {
    const webrtc = await import("@hubbub/protocol/webrtc");
    const { FakeTransport } = await import("./app-test-harness");
    const failing = new FakeTransport();
    failing.connect = () => Promise.reject(new Error("refused"));
    const close = vi.spyOn(failing, "close");
    vi.mocked(webrtc.WebRtcClientTransport).mockImplementationOnce(function () {
      return failing as any;
    });
    const { App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(close).toHaveBeenCalled(), { timeout: 10000 });
  }, 20000);
});
