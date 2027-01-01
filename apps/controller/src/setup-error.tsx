import { useRef, type CSSProperties } from "react";
import { usePresence } from "@hubbub/ui";

const EXIT_MS = 200;

/** Why the last start or rematch did not happen (too few players, a failed setup). It grows in and
 * out instead of popping, and holds its last text through the exit so the fade never shows blank. */
export function SetupErrorBanner({ message, inset }: { message?: string; /** Space around the banner (CSS padding), kept inside the animated box so it grows and collapses with it. */ inset?: string }) {
  const last = useRef(message);
  if (message) last.current = message;
  const { mounted, shown } = usePresence(!!message, EXIT_MS);
  if (!mounted || !last.current) return null;
  return (
    <div style={{ ...wrap, gridTemplateRows: shown ? "1fr" : "0fr", opacity: shown ? 1 : 0 }}>
      <div style={{ minHeight: 0, overflow: "hidden", padding: inset }}>
        <div role="alert" style={banner}>{last.current}</div>
      </div>
    </div>
  );
}

const wrap: CSSProperties = {
  display: "grid",
  transition: `grid-template-rows ${EXIT_MS}ms cubic-bezier(0.22,1,0.36,1), opacity ${EXIT_MS}ms ease`,
};
const banner: CSSProperties = {
  padding: "10px 12px",
  borderRadius: "var(--radius-md)",
  background: "rgba(255,61,154,.12)",
  border: "1px solid var(--player-magenta)",
  color: "var(--player-magenta)",
  font: "500 13px var(--font-ui)",
};
