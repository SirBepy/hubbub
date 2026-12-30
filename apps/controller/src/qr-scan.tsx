import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { QrCode } from "@phosphor-icons/react/dist/csr/QrCode";
import { X } from "@phosphor-icons/react/dist/csr/X";
import { Camera } from "@phosphor-icons/react/dist/csr/Camera";
import { CameraSlash } from "@phosphor-icons/react/dist/csr/CameraSlash";
import { MagnifyingGlassMinus } from "@phosphor-icons/react/dist/csr/MagnifyingGlassMinus";
import { MagnifyingGlassPlus } from "@phosphor-icons/react/dist/csr/MagnifyingGlassPlus";
import { parseJoinCode } from "./qr-code";
import { openJoinTarget, scanNeedsServerSwitch } from "./native";
import { centerCrop, clampZoom, pinchZoom, zoomRangeFor, type ZoomRange } from "./camera-zoom";

// Frames are decoded at this cadence and downscaled to this width: a QR on a TV fills most of
// the frame, so full-resolution jsQR passes would only burn battery.
const SCAN_INTERVAL_MS = 120;
const FALLBACK_MAX_WIDTH = 480;

interface NativeDetector {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<Array<{ rawValue: string }>>;
}

/** getUserMedia only exists in a secure context, so on plain-HTTP LAN the button must not
 * render at all rather than open a scanner that can never start. */
export function canScanQr(): boolean {
  return typeof window !== "undefined" && window.isSecureContext === true && !!navigator.mediaDevices?.getUserMedia;
}

/** Native BarcodeDetector where it exists (Chrome/Android), else a lazily loaded jsQR on a
 * canvas copy of the frame (iOS Safari has no BarcodeDetector).
 *
 * `digitalZoom` above 1 decodes only the centred crop the preview shows: a digital zoom that only
 * scaled the preview would look closer while the decoder still saw the QR at its original size. */
function createFrameDecoder(): (video: HTMLVideoElement, digitalZoom: number) => Promise<string | null> {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const drawCrop = (video: HTMLVideoElement, zoom: number, maxWidth: number) => {
    if (!ctx || !video.videoWidth) return false;
    const { sx, sy, sw, sh } = centerCrop(video.videoWidth, video.videoHeight, zoom);
    const scale = Math.min(1, maxWidth / sw);
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return true;
  };

  const Native = (globalThis as { BarcodeDetector?: new (opts: { formats: string[] }) => NativeDetector }).BarcodeDetector;
  if (Native) {
    const detector = new Native({ formats: ["qr_code"] });
    return async (video, zoom) => {
      if (zoom <= 1) return (await detector.detect(video))[0]?.rawValue ?? null;
      return drawCrop(video, zoom, Infinity) ? (await detector.detect(canvas))[0]?.rawValue ?? null : null;
    };
  }
  return async (video, zoom) => {
    if (!ctx || !drawCrop(video, zoom, FALLBACK_MAX_WIDTH)) return null;
    const { default: jsQR } = await import("jsqr");
    const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(frame.data, frame.width, frame.height)?.data || null;
  };
}

interface CameraFailure {
  title: string;
  detail: string;
  /** Permission problems get the slashed camera; everything else the plain one. */
  blocked: boolean;
}

function cameraFailure(err: unknown): CameraFailure {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return { title: "Camera blocked", detail: "Camera access is blocked. Allow it in your browser settings to scan.", blocked: true };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return { title: "No camera found", detail: "This device has no camera to scan with. You can type the room code instead.", blocked: false };
  }
  return { title: "Camera unavailable", detail: "Could not start the camera. Close other apps that may be using it and try again.", blocked: false };
}

/** Full-screen camera overlay. Calls `onCode` once with a valid room code and the raw text it came
 * from (which may name a server); the caller closes it. */
export function QrScanner({ onCode, onClose }: { onCode: (code: string, raw: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [fatal, setFatal] = useState<CameraFailure | null>(null);
  const [invalid, setInvalid] = useState(false);
  // False until the video element is actually painting frames: before that it is a black or
  // empty box, which reads as a broken player, so it stays invisible behind the loading state.
  const [live, setLive] = useState(false);
  // Null until the camera is running: there is nothing to zoom before that.
  const [zoomRange, setZoomRange] = useState<ZoomRange | null>(null);
  const [zoom, setZoom] = useState(1);
  const trackRef = useRef<MediaStreamTrack>();
  // The decode loop reads the zoom from a ref: it runs outside React's render cycle.
  const zoomRef = useRef({ value: 1, native: false });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchStart = useRef<{ distance: number; zoom: number } | null>(null);
  // Latest callbacks without restarting the camera when the parent re-renders.
  const cbRef = useRef({ onCode, onClose });
  cbRef.current = { onCode, onClose };

  const applyZoom = (value: number) => {
    if (!zoomRange) return;
    const next = clampZoom(value, zoomRange);
    setZoom(next);
    zoomRef.current = { value: next, native: zoomRange.native };
    if (zoomRange.native) {
      // A camera that advertised zoom but refuses a value just stays where it was.
      trackRef.current?.applyConstraints({ advanced: [{ zoom: next } as MediaTrackConstraintSet] }).catch(() => undefined);
    }
  };

  const fingerDistance = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) pinchStart.current = { distance: fingerDistance(), zoom };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const start = pinchStart.current;
    if (start && zoomRange && pointers.current.size === 2) applyZoom(pinchZoom(start.zoom, start.distance, fingerDistance(), zoomRange));
  };
  const onPointerEnd = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinchStart.current = null;
  };

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Tracks must be stopped on every exit path, or the phone's camera light stays on.
    const stopCamera = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };

    (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = media;
        const played = await video.play().then(() => true, () => false);
        if (stopped) return;
        // A refused autoplay never fires `playing`: reveal the preview anyway so the user is not
        // left on a spinner for a camera that is running.
        if (!played) setLive(true);
        const track = media.getVideoTracks?.()[0];
        trackRef.current = track;
        const range = zoomRangeFor(track);
        zoomRef.current = { value: range.min, native: range.native };
        setZoom(range.min);
        setZoomRange(range);
        const decode = createFrameDecoder();

        const tick = async () => {
          if (stopped) return;
          try {
            const digitalZoom = zoomRef.current.native ? 1 : zoomRef.current.value;
            const raw = video.readyState >= 2 ? await decode(video, digitalZoom) : null;
            if (stopped) return;
            if (raw) {
              const code = parseJoinCode(raw);
              if (code) {
                stopCamera();
                cbRef.current.onCode(code, raw);
                return;
              }
              setInvalid(true);
            }
          } catch {
            // A failed frame (detector hiccup) is not fatal; the next tick retries.
          }
          timer = setTimeout(tick, SCAN_INTERVAL_MS);
        };
        tick();
      } catch (err) {
        if (!stopped) setFatal(cameraFailure(err));
      }
    })();

    return stopCamera;
  }, []);

  return (
    <div role="dialog" aria-modal="true" aria-label="Scan QR code" style={overlay}>
      <video
        ref={videoRef}
        muted
        playsInline
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPlaying={() => setLive(true)}
        style={{
          ...videoStyle,
          opacity: live ? 1 : 0,
          transform: zoomRange && !zoomRange.native && zoom > 1 ? `scale(${zoom})` : undefined,
        }}
      />
      {fatal ? (
        <div role="alert" style={statePanel}>
          <div style={stateIcon}>
            {fatal.blocked ? <CameraSlash size={32} weight="bold" /> : <Camera size={32} weight="bold" />}
          </div>
          <div style={stateTitle}>{fatal.title}</div>
          <p style={stateDetail}>{fatal.detail}</p>
          <button type="button" onClick={() => cbRef.current.onClose()} style={stateButton}>
            Close
          </button>
        </div>
      ) : (
        // Stays mounted and fades out once frames arrive, so the hand-off to the preview
        // cross-fades instead of popping.
        <div role="status" aria-hidden={live} style={{ ...statePanel, opacity: live ? 0 : 1, visibility: live ? "hidden" : "visible", transition: live ? "opacity 200ms ease, visibility 0s 200ms" : undefined, pointerEvents: "none" }}>
          <span className="hb-anim-spin" style={spinner} />
          <div style={stateTitle}>Starting camera</div>
        </div>
      )}
      <button type="button" onClick={() => cbRef.current.onClose()} aria-label="Close scanner" style={closeButton}>
        <X size={20} weight="bold" />
      </button>
      {fatal || !live ? null : <div aria-hidden style={reticle} />}
      {!fatal && live && zoomRange ? (
        <div style={zoomBar}>
          <button type="button" aria-label="Zoom out" onClick={() => applyZoom(zoom - zoomStep(zoomRange))} style={zoomButton}>
            <MagnifyingGlassMinus size={20} weight="bold" />
          </button>
          <input
            type="range"
            aria-label="Zoom"
            min={zoomRange.min}
            max={zoomRange.max}
            step={zoomRange.step}
            value={zoom}
            aria-valuetext={`${zoom.toFixed(1)}x`}
            onChange={(e) => applyZoom(Number(e.currentTarget.value))}
            style={zoomSlider}
          />
          <button type="button" aria-label="Zoom in" onClick={() => applyZoom(zoom + zoomStep(zoomRange))} style={zoomButton}>
            <MagnifyingGlassPlus size={20} weight="bold" />
          </button>
        </div>
      ) : null}
      {fatal || !live ? null : (
        <div style={caption}>{invalid ? "That is not a Hubbub code" : "Point at the QR code on the big screen"}</div>
      )}
    </div>
  );
}

/** Quiet inline icon button that opens the scanner. Renders nothing where the camera is
 * unavailable. Position it inside a `position: relative` row; it pins to the right edge. */
export function QrScanButton({ onCode }: { onCode: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!canScanQr()) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Scan QR code" style={scanButton}>
        <QrCode size={22} weight="bold" />
      </button>
      {open ? (
        <QrScanner
          onCode={(code, raw) => {
            setOpen(false);
            // In the Android app a LAN host's QR names that host: switching server is a reload
            // straight into the room, since the relay address is fixed at startup.
            if (scanNeedsServerSwitch(raw)) openJoinTarget(raw);
            else onCode(code);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

const scanButton: CSSProperties = {
  position: "absolute",
  right: 6,
  top: "50%",
  transform: "translateY(-50%)",
  width: 48,
  height: 48,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "none",
  border: "none",
  borderRadius: "var(--radius-md)",
  color: "var(--text-muted)",
  cursor: "pointer",
};
const overlay: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 1000,
  background: "var(--surface-0)",
  color: "var(--text-primary)",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "flex-end",
  // A digitally zoomed preview is scaled past the viewport; it must not spill out.
  overflow: "hidden",
};
// touch-action none: a two-finger pinch on the preview zooms the camera, not the page.
const videoStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "cover",
  touchAction: "none",
  transition: "transform 120ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease",
};
// Loading and failure share one centred layout so the two states feel like the same screen.
const statePanel: CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 12,
  padding: "0 32px",
  boxSizing: "border-box",
  textAlign: "center",
  // "backwards", not "both": a forwards fill would pin opacity at 1 and override the fade-out below.
  animation: "hb-fade-in 200ms ease-out 1 backwards",
};
const spinner: CSSProperties = {
  width: 28,
  height: 28,
  borderRadius: "50%",
  border: "3px solid var(--divider-heavy)",
  borderTopColor: "var(--accent)",
  animation: "hb-spin 760ms linear infinite",
};
const stateIcon: CSSProperties = {
  width: 64,
  height: 64,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  color: "var(--text-secondary)",
};
const stateTitle: CSSProperties = { font: "600 16px var(--font-ui)", color: "var(--text-primary)" };
const stateDetail: CSSProperties = { margin: 0, maxWidth: 280, font: "400 14px/1.4 var(--font-ui)", color: "var(--text-secondary)" };
const stateButton: CSSProperties = {
  marginTop: 4,
  minWidth: 120,
  height: 48,
  padding: "0 20px",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  color: "var(--text-primary)",
  font: "600 14px var(--font-ui)",
  cursor: "pointer",
};
// Buttons move a tenth of the range per tap: the slider's own step is far too fine to tap through.
const zoomStep = (range: ZoomRange) => (range.max - range.min) / 10;
const closeButton: CSSProperties = {
  position: "absolute",
  top: "max(14px, env(safe-area-inset-top))",
  right: 14,
  width: 48,
  height: 48,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  color: "var(--text-primary)",
  cursor: "pointer",
};
const reticle: CSSProperties = {
  position: "absolute",
  top: "50%",
  left: "50%",
  width: "62vmin",
  height: "62vmin",
  transform: "translate(-50%, -50%)",
  border: "2px solid var(--text-primary)",
  borderRadius: "var(--radius-md)",
  opacity: 0.5,
  pointerEvents: "none",
};
const zoomBar: CSSProperties = {
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: 4,
  width: "min(340px, calc(100% - 40px))",
  boxSizing: "border-box",
  margin: "0 20px 12px",
  padding: "0 4px",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  animation: "hb-fade-in 200ms ease-out 1 both",
};
const zoomButton: CSSProperties = {
  flex: "none",
  width: 44,
  height: 44,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "none",
  border: "none",
  color: "var(--text-secondary)",
  cursor: "pointer",
};
const zoomSlider: CSSProperties = { flex: 1, minWidth: 0, height: 28, margin: 0, accentColor: "var(--accent)", cursor: "pointer" };
const caption: CSSProperties = {
  position: "relative",
  margin: "0 20px max(36px, env(safe-area-inset-bottom))",
  padding: "10px 14px",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  font: "500 14px var(--font-ui)",
  textAlign: "center",
};
