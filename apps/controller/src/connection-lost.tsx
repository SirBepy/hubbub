import type { CSSProperties } from "react";
import { usePressStyles } from "./press";

/** The terminal state of a reconnect that never succeeded (the room ended, or the network stayed
 * down past the transport's patience). It asks for a press instead of retrying on its own: a
 * phone that re-dials by itself would keep spending the relay's per-IP join budget on a room that
 * may be gone. Plain px, not the TV's `--u` scale, which this app never defines. */
export function ConnectionLost({ onRejoin, busy = false }: { onRejoin: () => void; busy?: boolean }) {
  usePressStyles();
  return (
    <main className="hb-anim-enter" style={page} role="alert">
      <div style={title}>Connection lost</div>
      <div style={body}>We couldn't reach the room. Check your connection, then rejoin.</div>
      <button type="button" className="hb-press" onClick={onRejoin} disabled={busy} style={busy ? { ...button, opacity: 0.6 } : button}>
        {busy ? "Rejoining..." : "Rejoin"}
      </button>
    </main>
  );
}

const page: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 10,
  height: "100dvh",
  padding: "0 24px",
  textAlign: "center",
  background: "var(--surface-0)",
  color: "var(--text-primary)",
  animation: "hb-fade-in 220ms ease-out 1 both",
};
const title: CSSProperties = { font: "700 22px/1.2 var(--font-ui)" };
const body: CSSProperties = { font: "500 14px/1.4 var(--font-ui)", color: "var(--text-secondary)", maxWidth: 280 };
const button: CSSProperties = {
  marginTop: 10,
  minHeight: 48,
  minWidth: 160,
  padding: "0 28px",
  borderRadius: "var(--radius-pill)",
  border: "none",
  background: "var(--ink-amber-highlight)",
  color: "#1a0d10",
  font: "700 16px var(--font-ui)",
  cursor: "pointer",
};
