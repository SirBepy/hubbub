import { useRef } from "react";
import { usePresence } from "@hubbub/ui";

const EXIT_MS = 200;

/** Why a start or rematch was refused, over the lobby or the end-of-round screen: the settings
 * panel carries its own copy of this, but a refusal can land where no panel is open, and the whole
 * room is looking at the TV. The last message stays mounted through the fade-out so it never pops. */
export function SetupToast({ message }: { message: string | null }) {
  const last = useRef(message);
  if (message) last.current = message;
  const { mounted, shown } = usePresence(!!message, EXIT_MS);
  if (!mounted || !last.current) return null;
  return (
    <div
      role="alert"
      style={{
        position: "absolute",
        left: "50%",
        bottom: "calc(var(--u)*2.2)",
        zIndex: 5,
        width: "calc(var(--u)*34)",
        maxWidth: "90%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "calc(var(--u)*.35)",
        textAlign: "center",
        padding: "calc(var(--u)*.9) calc(var(--u)*1.1)",
        borderRadius: "calc(var(--u)*.35)",
        background: "rgba(40,16,14,.94)",
        border: "1px solid rgba(226,110,96,.5)",
        opacity: shown ? 1 : 0,
        transform: `translate(-50%, ${shown ? "0" : "calc(var(--u)*.6)"})`,
        transition: `opacity ${EXIT_MS}ms ease-out, transform ${EXIT_MS}ms cubic-bezier(0.22,1,0.36,1)`,
        pointerEvents: "none",
      }}
    >
      <span style={{ fontSize: "calc(var(--u)*.72)", letterSpacing: "0.3em", fontWeight: 700, color: "#e26e60", textTransform: "uppercase" }}>
        Can't start
      </span>
      {/* The relay and the game author this string; the platform only carries it. */}
      <span style={{ fontSize: "calc(var(--u)*.95)", fontWeight: 600, lineHeight: 1.3 }}>{last.current}</span>
    </div>
  );
}
