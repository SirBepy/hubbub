import type { ReactNode } from "react";
import { usePresence } from "./motion";

export const FADE_OUT_LAYER_MS = 240;

/** A full-bleed layer over its positioned parent that covers from its first frame and, when
 *  `show` turns false, fades away instead of being cut: the loading screen dissolving into the
 *  game that has been mounting underneath it. It stops taking taps the moment it starts to go. */
export function FadeOutLayer({ show, children }: { show: boolean; children: ReactNode }) {
  const { mounted, shown } = usePresence(show, FADE_OUT_LAYER_MS, false);
  if (!mounted) return null;
  return (
    <div
      data-fade-layer={shown ? "shown" : "leaving"}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 1,
        display: "flex",
        opacity: shown ? 1 : 0,
        pointerEvents: shown ? "auto" : "none",
        transition: `opacity ${FADE_OUT_LAYER_MS}ms ease-out`,
      }}
    >
      {children}
    </div>
  );
}
