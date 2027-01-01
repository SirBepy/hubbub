import type { CSSProperties } from "react";

export type SpinnerProps = {
  /** Diameter. A number is px; a string is any CSS length, so a TV surface passes calc(var(--u)*n). */
  size: number | string;
  /** Ring width, same units as `size`. */
  thickness: number | string;
  /** The ring itself. Defaults to currentColor, so the spinner takes its label's ink. */
  track?: string;
  /** The travelling arc. Defaults to transparent: a gap in the ring, turning. */
  head?: string;
};

/** The one loading ring. `hb-anim-spin` is what reduced motion swaps for a pulse (styles.css), and
 * `hb-spin` is the rotation keyframes declared beside it. */
export function Spinner({ size, thickness, track = "currentColor", head = "transparent" }: SpinnerProps) {
  const style: CSSProperties = {
    width: size,
    height: size,
    flex: "none",
    borderRadius: "50%",
    border: `${typeof thickness === "number" ? `${thickness}px` : thickness} solid ${track}`,
    borderTopColor: head,
    animation: "hb-spin 760ms linear infinite",
  };
  return <span aria-hidden className="hb-anim-spin" style={style} />;
}
