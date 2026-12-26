import { useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { SignOut } from "@phosphor-icons/react/dist/csr/SignOut";
import { GlowButton, NeutralButton, usePrefersReducedMotion, usePresence } from "@hubbub/ui";
import { iconButton } from "./icon-button";

/** The dialog leaves faster than it arrives (160ms vs 220ms) and stays mounted until it has. */
export const EXIT_DIALOG_OUT_MS = 160;
const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";

/** Platform-owned way out of a match, pinned top-right of the in-game header. Leaving ends the
 * match for the whole room, so it asks first. Rematch and every other game action are the game's
 * own buttons (usePlatform), never drawn here. */
export function ExitGameButton({ onExit }: { onExit: () => void }) {
  const [asking, setAsking] = useState(false);
  const { mounted, shown } = usePresence(asking, EXIT_DIALOG_OUT_MS);
  const reduced = usePrefersReducedMotion();
  const ms = shown ? 220 : EXIT_DIALOG_OUT_MS;
  const backdropMotion: CSSProperties = {
    opacity: shown ? 1 : 0,
    transition: `opacity ${shown ? 180 : EXIT_DIALOG_OUT_MS}ms ease-out`,
    pointerEvents: shown ? "auto" : "none",
  };
  // The card rises a little and settles; reduced motion keeps only the backdrop's fade.
  const cardMotion: CSSProperties = reduced
    ? {}
    : { transform: shown ? "none" : "translateY(12px) scale(0.97)", transition: `transform ${ms}ms ${EASE_OUT}` };
  return (
    <>
      <button type="button" aria-label="Exit game" onClick={() => setAsking(true)} style={iconButton}>
        <SignOut size={18} weight="bold" />
      </button>
      {/* Portaled to body: the header it sits in carries an entrance animation, and a transformed
          ancestor becomes the containing block of `position: fixed`, which clipped this dialog to
          the header's 58px strip. */}
      {mounted ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Exit game"
          aria-hidden={asking ? undefined : true}
          style={{ ...backdrop, ...backdropMotion }}
          onClick={() => setAsking(false)}
        >
          <div style={{ ...card, ...cardMotion }} onClick={(e) => e.stopPropagation()}>
            <div style={title}>Exit the game?</div>
            <div style={body}>Are you sure you want to exit the game? It ends for everyone and the room returns to the lobby.</div>
            <div style={row}>
              <NeutralButton height={48} label="Stay" fullWidth onClick={() => setAsking(false)} />
              <GlowButton
                height={48}
                label="Exit"
                fullWidth
                onClick={() => {
                  setAsking(false);
                  onExit();
                }}
              />
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}

const backdrop: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 50,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
  background: "rgba(0,0,0,.6)",
};
const card: CSSProperties = {
  width: "100%",
  maxWidth: 340,
  display: "flex",
  flexDirection: "column",
  gap: 12,
  padding: 20,
  borderRadius: 14,
  background: "var(--surface-1, #1b150e)",
  border: "1px solid var(--divider-heavy)",
};
const title: CSSProperties = { font: "700 18px var(--font-display)", color: "var(--text-primary)" };
const body: CSSProperties = { font: "500 14px var(--font-ui)", color: "var(--text-muted)", lineHeight: 1.4 };
const row: CSSProperties = { display: "flex", gap: 10, marginTop: 4 };
