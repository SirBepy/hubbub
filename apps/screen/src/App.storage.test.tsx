// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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

vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn().mockResolvedValue("data:image/png;base64,QR") } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("screen with storage that throws", () => {
  // No screen-session mock here: the real module runs against a storage whose every call throws,
  // the way a storage-blocking browser behaves.
  it("still creates a fresh room and shows its QR", async () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);

    const { App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(harness.last?.sent).toContainEqual({ t: "attachScreen", showDebugGames: false }), { timeout: 10000 });
    harness.last!.emit({ t: "roomCreated", code: "ABCD", screenToken: "dummy-screen" });
    await waitFor(() => expect(screen.getByRole("img", { name: /qr/i }).getAttribute("src")).toBe("data:image/png;base64,QR"));
  }, 20000);
});
