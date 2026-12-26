import type { CSSProperties } from "react";

/** The phone's small square chrome button (back caret, close, exit), one look everywhere. */
export const iconButton: CSSProperties = {
  flex: "none",
  width: 34,
  height: 34,
  borderRadius: 9,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "rgba(242,234,217,.06)",
  border: "1px solid var(--divider-heavy)",
  color: "rgba(242,234,217,.72)",
  cursor: "pointer",
};
