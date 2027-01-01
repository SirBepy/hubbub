import type { CSSProperties } from "react";
import { Camera } from "@phosphor-icons/react/dist/csr/Camera";
import { CameraSlash } from "@phosphor-icons/react/dist/csr/CameraSlash";
import { Spinner } from "@hubbub/ui";

export interface CameraFailure {
  title: string;
  detail: string;
  /** Permission problems get the slashed camera; everything else the plain one. */
  blocked: boolean;
}

export function cameraFailure(err: unknown): CameraFailure {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return { title: "Camera blocked", detail: "Camera access is blocked. Allow it in your browser settings to scan.", blocked: true };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return { title: "No camera found", detail: "This device has no camera to scan with. You can type the room code instead.", blocked: false };
  }
  return { title: "Camera unavailable", detail: "Could not start the camera. Close other apps that may be using it and try again.", blocked: false };
}

export function CameraFailurePanel({ failure, onClose }: { failure: CameraFailure; onClose: () => void }) {
  return (
    <div role="alert" style={statePanel}>
      <div style={stateIcon}>
        {failure.blocked ? <CameraSlash size={32} weight="bold" /> : <Camera size={32} weight="bold" />}
      </div>
      <div style={stateTitle}>{failure.title}</div>
      <p style={stateDetail}>{failure.detail}</p>
      <button type="button" onClick={onClose} style={stateButton}>
        Close
      </button>
    </div>
  );
}

/** Stays mounted and fades out once frames arrive, so the hand-off to the preview cross-fades
 * instead of popping. */
export function StartingCameraPanel({ live }: { live: boolean }) {
  return (
    <div role="status" aria-hidden={live} style={{ ...statePanel, opacity: live ? 0 : 1, visibility: live ? "hidden" : "visible", transition: live ? "opacity 200ms ease, visibility 0s 200ms" : undefined, pointerEvents: "none" }}>
      <Spinner size={28} thickness={3} track="var(--divider-heavy)" head="var(--accent)" />
      <div style={stateTitle}>Starting camera</div>
    </div>
  );
}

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
