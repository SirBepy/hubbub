import { useInjectedStyles } from "@hubbub/ui";

// Inline styles cannot express :active/:hover, so presses live in one scoped sheet shared by the
// lobby, search, menu, header and welcome screens. Inline backgrounds and shadows win over class
// rules, hence the !important on the pressed values. Ease-out only; hover is pointer-devices only.
const PRESS_CSS = `
.hb-tap { transition: background-color 150ms ease-out, border-color 150ms ease-out; }
.hb-tap:active { background: rgba(242,234,217,.1) !important; }
.hb-press { transition: transform 100ms ease-out, background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out; }
.hb-press:active:not(:disabled) { transform: scale(.97); }
.hb-key { transition: transform 100ms ease-out; }
.hb-key:active:not(:disabled) { transform: translateY(3px); box-shadow: 0 1px 0 #8f6b1c !important; }
.hb-field { transition: border-color 150ms ease-out, background-color 150ms ease-out; }
.hb-field:focus-within { border-color: var(--ink-amber-highlight) !important; }
@media (hover: hover) {
  .hb-tap:hover { background: rgba(242,234,217,.08) !important; }
  .hb-press:hover:not(:disabled) { filter: brightness(1.12); }
}
`;

export const PRESS_STYLE_ID = "hb-press-styles";

export function usePressStyles(): void {
  useInjectedStyles(PRESS_STYLE_ID, PRESS_CSS);
}
