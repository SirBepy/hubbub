// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QrScanButton } from "./qr-scan";
import { JoinScreen } from "../../web/src/join";
import { JoinScreen as ControllerJoinScreen } from "./join";

const identity = { name: "Mira", avatarId: "bear", colorId: 0 } as never;

function stubCamera(opts: { secure?: boolean; getUserMedia?: unknown }) {
  vi.stubGlobal("isSecureContext", opts.secure ?? true);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: opts.getUserMedia === undefined ? undefined : { getUserMedia: opts.getUserMedia },
  });
}

function fakeStream() {
  const track = { stop: vi.fn() };
  return { track, stream: { getTracks: () => [track] } as unknown as MediaStream };
}

function stubDetector(rawValues: string[]) {
  const queue = [...rawValues];
  class FakeDetector {
    async detect() {
      const rawValue = queue.shift();
      return rawValue ? [{ rawValue }] : [];
    }
  }
  vi.stubGlobal("BarcodeDetector", FakeDetector);
}

beforeEach(() => {
  // jsdom has no media playback: give the video element the minimum the scanner touches.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  Object.defineProperty(HTMLMediaElement.prototype, "readyState", { configurable: true, get: () => 4 });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("QrScanButton availability", () => {
  it("renders nothing outside a secure context (plain-HTTP LAN)", () => {
    stubCamera({ secure: false, getUserMedia: vi.fn() });
    render(<QrScanButton onCode={() => undefined} />);
    expect(screen.queryByLabelText("Scan QR code")).toBeNull();
  });

  it("renders nothing when the browser has no getUserMedia", () => {
    stubCamera({ secure: true, getUserMedia: undefined });
    render(<QrScanButton onCode={() => undefined} />);
    expect(screen.queryByLabelText("Scan QR code")).toBeNull();
  });
});

describe("QrScanButton scanning", () => {
  it("fills the code from a scanned join URL, closes the overlay and stops the camera", async () => {
    const { track, stream } = fakeStream();
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    stubDetector(["https://hubbub.sirbepy.dev/?room=k7qx"]);
    const onCode = vi.fn();
    render(
      <div style={{ position: "relative" }}>
        <QrScanButton onCode={onCode} />
      </div>,
    );

    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await waitFor(() => expect(onCode).toHaveBeenCalledWith("K7QX"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(track.stop).toHaveBeenCalled();
  });

  it("asks for the rear camera", async () => {
    const getUserMedia = vi.fn().mockResolvedValue(fakeStream().stream);
    stubCamera({ getUserMedia });
    stubDetector([]);
    render(<QrScanButton onCode={() => undefined} />);
    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    expect(getUserMedia.mock.calls[0][0].video).toEqual({ facingMode: "environment" });
  });

  it("keeps scanning and hints when the QR is not a Hubbub code, then accepts a real one", async () => {
    const { stream } = fakeStream();
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    stubDetector(["https://example.com/menu", "K7QX"]);
    const onCode = vi.fn();
    render(<QrScanButton onCode={onCode} />);

    fireEvent.click(screen.getByLabelText("Scan QR code"));
    fireEvent.playing(document.querySelector("video")!);
    await screen.findByText("That is not a Hubbub code");
    expect(onCode).not.toHaveBeenCalled();
    await waitFor(() => expect(onCode).toHaveBeenCalledWith("K7QX"));
  });

  it("shows a message with a working close button when camera permission is denied", async () => {
    stubCamera({ getUserMedia: vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError")) });
    render(<QrScanButton onCode={() => undefined} />);

    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await screen.findByText(/Camera access is blocked/);
    fireEvent.click(screen.getByLabelText("Close scanner"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("hides the raw video behind a loading state until frames are playing", async () => {
    const { stream } = fakeStream();
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    stubDetector([]);
    render(<QrScanButton onCode={() => undefined} />);
    fireEvent.click(screen.getByLabelText("Scan QR code"));

    const video = document.querySelector("video")!;
    expect(video.style.opacity).toBe("0");
    expect(screen.getByRole("status").textContent).toContain("Starting camera");
    // A forwards fill would pin the panel's opacity at 1 and defeat its fade-out.
    expect(screen.getByRole("status").style.animation).toContain("backwards");
    expect(screen.queryByText("Point at the QR code on the big screen")).toBeNull();

    await waitFor(() => expect(video.srcObject).toBe(stream));
    // Camera granted but no frame yet: still loading.
    expect(video.style.opacity).toBe("0");

    fireEvent.playing(video);
    expect(video.style.opacity).toBe("1");
    expect(screen.getByRole("status", { hidden: true }).getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByText("Point at the QR code on the big screen")).toBeTruthy();
  });

  it("reveals the preview when the browser refuses autoplay, instead of spinning forever", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new DOMException("blocked", "NotAllowedError"));
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(fakeStream().stream) });
    stubDetector([]);
    render(<QrScanButton onCode={() => undefined} />);
    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await waitFor(() => expect(document.querySelector("video")!.style.opacity).toBe("1"));
  });

  it("replaces the loading state with a titled failure panel when permission is denied", async () => {
    stubCamera({ getUserMedia: vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError")) });
    render(<QrScanButton onCode={() => undefined} />);
    fireEvent.click(screen.getByLabelText("Scan QR code"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Camera blocked");
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.querySelector("video")!.style.opacity).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when the device has no camera", async () => {
    stubCamera({ getUserMedia: vi.fn().mockRejectedValue(new DOMException("none", "NotFoundError")) });
    render(<QrScanButton onCode={() => undefined} />);
    fireEvent.click(screen.getByLabelText("Scan QR code"));
    expect((await screen.findByRole("alert")).textContent).toContain("No camera found");
  });

  it("stops the camera when closed before any code is read", async () => {
    const { track, stream } = fakeStream();
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    stubDetector([]);
    render(<QrScanButton onCode={() => undefined} />);

    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await waitFor(() => expect(document.querySelector("video")!.srcObject).toBe(stream));
    expect(track.stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Close scanner"));
    expect(track.stop).toHaveBeenCalled();
  });
});

describe("QrScanner zoom", () => {
  function streamWithTrack(track: object) {
    return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
  }
  async function openScanner(stream: MediaStream) {
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    stubDetector([]);
    render(<QrScanButton onCode={() => undefined} />);
    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await waitFor(() => expect(document.querySelector("video")!.srcObject).toBe(stream));
    // The zoom controls only appear once frames are playing.
    fireEvent.playing(document.querySelector("video")!);
    return (await screen.findByRole("slider", { name: "Zoom" })) as HTMLInputElement;
  }

  it("drives the camera's own zoom when the track supports it", async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const track = { stop: vi.fn(), getCapabilities: () => ({ zoom: { min: 1, max: 5, step: 0.5 } }), applyConstraints };
    const slider = await openScanner(streamWithTrack(track));
    expect(slider.max).toBe("5");

    fireEvent.change(slider, { target: { value: "3" } });
    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ zoom: 3 }] });
    // Native zoom happens in the camera, so the preview itself is not scaled.
    expect(document.querySelector("video")!.style.transform).toBe("");
  });

  it("zooms digitally by scaling the preview when the camera cannot zoom", async () => {
    const slider = await openScanner(streamWithTrack({ stop: vi.fn() }));
    expect(slider.max).toBe("4");

    fireEvent.change(slider, { target: { value: "2" } });
    expect(document.querySelector("video")!.style.transform).toBe("scale(2)");
    fireEvent.click(screen.getByLabelText("Zoom out"));
    expect(Number(slider.value)).toBeCloseTo(1.7);
  });

  it("zooms with a two-finger pinch on the preview", async () => {
    await openScanner(streamWithTrack({ stop: vi.fn() }));
    const video = document.querySelector("video")!;
    fireEvent.pointerDown(video, { pointerId: 1, clientX: 100, clientY: 300 });
    fireEvent.pointerDown(video, { pointerId: 2, clientX: 200, clientY: 300 });
    fireEvent.pointerMove(video, { pointerId: 2, clientX: 300, clientY: 300 });
    expect(video.style.transform).toBe("scale(2)");
    fireEvent.pointerUp(video, { pointerId: 2 });
    fireEvent.pointerMove(video, { pointerId: 1, clientX: 0, clientY: 300 });
    expect(video.style.transform).toBe("scale(2)");
  });
});

describe("web JoinScreen wiring", () => {
  it("puts a scanned code in the input without joining", async () => {
    const { stream } = fakeStream();
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    stubDetector(["https://hubbub.sirbepy.dev/?room=K7QX"]);
    const onJoin = vi.fn();
    render(<JoinScreen identity={identity} onEditIdentity={() => undefined} onJoin={onJoin} onHostInstead={() => undefined} />);

    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await waitFor(() => expect((screen.getByPlaceholderText("CODE") as HTMLInputElement).value).toBe("K7QX"));
    expect(onJoin).not.toHaveBeenCalled();
  });

  it("shows no scan button on the join screen when the camera is unavailable", () => {
    stubCamera({ secure: false, getUserMedia: vi.fn() });
    render(<JoinScreen identity={identity} onEditIdentity={() => undefined} onJoin={() => undefined} onHostInstead={() => undefined} />);
    expect(screen.queryByLabelText("Scan QR code")).toBeNull();
    expect(screen.getByPlaceholderText("CODE")).toBeTruthy();
  });
});

describe("controller JoinScreen wiring", () => {
  it("hands a scanned code to onCodeChange without joining", async () => {
    const { stream } = fakeStream();
    stubCamera({ getUserMedia: vi.fn().mockResolvedValue(stream) });
    stubDetector(["https://hubbub.sirbepy.dev/?room=K7QX"]);
    const onJoin = vi.fn();
    const onCodeChange = vi.fn();
    render(
      <ControllerJoinScreen
        identity={identity}
        code=""
        onCodeChange={onCodeChange}
        status="idle"
        error=""
        onJoin={onJoin}
        settingsOpen={false}
        onOpenSettings={() => undefined}
        onSaveIdentity={() => undefined}
        onCancelSettings={() => undefined}
      />,
    );

    fireEvent.click(screen.getByLabelText("Scan QR code"));
    await waitFor(() => expect(onCodeChange).toHaveBeenCalledWith("K7QX"));
    expect(onJoin).not.toHaveBeenCalled();
  });
});
