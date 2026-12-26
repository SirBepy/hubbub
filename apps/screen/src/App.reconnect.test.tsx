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
});
