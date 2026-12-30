import { useEffect, useState } from "react";
import { colorHex, hexToRgba } from "./palette";
import { useInjectedStyles, vibrate } from "./motion";

export type GlowButtonProps = {
  /** The one glow this screen is allowed to spend. Defaults to cyan. */
  colorHex?: string;
  /** 80px on the TV hero, 60px on phone footers - drives label size and glow blur. */
  height?: number;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  /** A press that is waiting on the relay: a spinner before the label and a dimmed, busy,
   * non-interactive button, so a slow round trip never reads as a dead tap. */
  pending?: boolean;
  /** Fills its container (phone footers) vs sizes to content (side-by-side action rows). Default true. */
  fullWidth?: boolean;
};

/** The ring follows currentColor, so a glow button rings in its own hue and a neutral one in its
 * label tone. Scoped here because inline styles cannot express :focus-visible. */
const BUTTON_CSS = `
.hb-btn:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
`;
const BUTTON_STYLE_ID = "hb-button-focus";

/** The press-scale both buttons share. Every way a press can end clears it: a release on the
 * button, a cancel, the pointer sliding off (a mouse released elsewhere never fires pointerup
 * here), and the button turning disabled mid-press. */
function usePressed(disabled: boolean | undefined) {
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (disabled) setPressed(false);
  }, [disabled]);
  const release = () => setPressed(false);
  return {
    pressed,
    pressHandlers: {
      onPointerDown: () => {
        if (disabled) return;
        setPressed(true);
        vibrate(12);
      },
      onPointerUp: release,
      onPointerCancel: release,
      onPointerLeave: release,
    },
  };
}

/** The single primary-action glow: 2px border, 12% fill, 30% blur - per screen, at most once. */
export function GlowButton({
  colorHex: hex = colorHex(1),
  height = 60,
  label,
  onClick,
  disabled,
  pending = false,
  fullWidth = true,
}: GlowButtonProps) {
  const large = height >= 70;
  useInjectedStyles(BUTTON_STYLE_ID, BUTTON_CSS);
  const inert = disabled || pending;
  const { pressed, pressHandlers } = usePressed(inert);
  return (
    <button
      type="button"
      className="hb-btn"
      onClick={onClick}
      disabled={inert}
      aria-busy={pending || undefined}
      {...pressHandlers}
      style={{
        width: fullWidth ? "100%" : "auto",
        height,
        padding: "0 32px",
        border: `2px solid ${hex}`,
        borderRadius: "var(--radius-md)",
        // Enabled fills brighter and reads near-white so the dull default teal never looks
        // disabled next to a neutral sibling; disabled keeps the tinted label and the thin fill.
        background: hexToRgba(hex, disabled ? 0.12 : 0.18),
        boxShadow: `0 0 ${large ? 32 : 24}px ${hexToRgba(hex, 0.3)}`,
        color: disabled ? hex : "var(--text-primary)",
        font: `600 ${large ? 32 : 17}px var(--font-ui)`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.5em",
        cursor: inert ? "default" : "pointer",
        opacity: pending ? 0.7 : disabled ? 0.45 : 1,
        // Surfaces never animate colour - only transform moves on press, opacity on disable.
        transform: pressed ? "scale(.96)" : "none",
        transition: "opacity 150ms ease-out, transform 100ms ease-out",
      }}
    >
      {pending ? <Spinner /> : null}
      {label}
    </button>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden
      className="hb-anim-spin"
      style={{
        width: "0.9em",
        height: "0.9em",
        flex: "none",
        borderRadius: "50%",
        border: "2px solid currentColor",
        borderTopColor: "transparent",
        animation: "hb-spin 760ms linear infinite",
      }}
    />
  );
}

export type NeutralButtonProps = {
  height?: number;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  /** Same busy state as GlowButton's: a spinner, dimmed and inert until the relay answers. */
  pending?: boolean;
  fullWidth?: boolean;
};

/** Secondary action - 1px neutral border, no glow, no fill. */
export function NeutralButton({ height = 60, label, onClick, disabled, pending = false, fullWidth = true }: NeutralButtonProps) {
  const large = height >= 70;
  useInjectedStyles(BUTTON_STYLE_ID, BUTTON_CSS);
  const inert = disabled || pending;
  const { pressed, pressHandlers } = usePressed(inert);
  return (
    <button
      type="button"
      className="hb-btn"
      onClick={onClick}
      disabled={inert}
      aria-busy={pending || undefined}
      {...pressHandlers}
      style={{
        width: fullWidth ? "100%" : "auto",
        height,
        padding: "0 32px",
        border: "1px solid rgba(242,234,217,.18)",
        borderRadius: "var(--radius-md)",
        background: "transparent",
        color: "rgba(242,234,217,.75)",
        font: `600 ${large ? 32 : 17}px var(--font-ui)`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.5em",
        cursor: inert ? "default" : "pointer",
        opacity: pending ? 0.7 : disabled ? 0.45 : 1,
        transform: pressed ? "scale(.96)" : "none",
        transition: "opacity 150ms ease-out, transform 100ms ease-out",
      }}
    >
      {pending ? <Spinner /> : null}
      {label}
    </button>
  );
}
