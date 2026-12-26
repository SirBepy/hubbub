// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const qr = vi.hoisted(() => ({ toDataURL: vi.fn() }));
vi.mock("qrcode", () => ({ default: qr }));

import { ShareScreen } from "./share";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (document as { execCommand?: unknown }).execCommand;
});

// Plain-HTTP LAN is not a secure context: no navigator.clipboard and no navigator.share, which is
// also jsdom's default, so these tests run exactly the LAN case.
describe("ShareScreen outside a secure context", () => {
  it("copies through the textarea fallback when the clipboard API is missing", async () => {
    qr.toDataURL.mockResolvedValue("data:image/png;base64,QR");
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    render(<ShareScreen code="ABCD" onBack={() => {}} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Copy link"));
    });
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(screen.getByText("Copied!")).toBeTruthy();
  });

  it("selects the link for a manual copy when no copy route works", async () => {
    qr.toDataURL.mockResolvedValue("data:image/png;base64,QR");
    render(<ShareScreen code="ABCD" onBack={() => {}} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Send to a friend"));
    });
    expect(screen.getByText("Link selected")).toBeTruthy();
    expect(window.getSelection()?.toString()).toContain("?room=ABCD");
  });

  it("a QR that fails to render leaves the code visible and rejects nothing", async () => {
    qr.toDataURL.mockRejectedValue(new Error("too long"));
    render(<ShareScreen code="ABCD" onBack={() => {}} />);
    await act(async () => {});
    expect(screen.getByText("ABCD")).toBeTruthy();
    expect(screen.queryByAltText("Join QR code")).toBeNull();
  });
});
