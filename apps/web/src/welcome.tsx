import type { CSSProperties } from "react";
import { GlowButton } from "@hubbub/ui";

/** First-run phone screen, shown before the avatar picker. Guest is the only way in: there is no
 * sign-in, so a second button would only repeat it. A Google button returns with the real
 * sign-in that wires it (pc-0049), not before; welcome.test.tsx fails on a button that lacks one. */
export function WelcomeScreen({ onContinue }: { onContinue: () => void }) {
  return (
    <main style={page}>
      <div className="hb-anim-deal" style={{ ...mark, "--i": 0 } as CSSProperties}>
        <BurstMark />
        <div style={wordmark}>
          HUB<span style={{ color: "var(--accent)" }}>BUB</span>
        </div>
      </div>

      <div className="hb-anim-deal" style={{ ...greeting, "--i": 1 } as CSSProperties}>
        <h1 style={heading}>Let&rsquo;s get you in</h1>
        <p style={subcopy}>Pick a name and an avatar and you&rsquo;re in.</p>
      </div>

      <div className="hb-anim-deal" style={{ ...actions, "--i": 2 } as CSSProperties}>
        <GlowButton height={58} label="Continue as guest" onClick={onContinue} />
      </div>

      <p style={fine}>Guest keeps your name and avatar on this device only.</p>
    </main>
  );
}

// Product wordmark mark, not a generic UI glyph - kept as inline art rather than approximated
// with a generic icon-set glyph.
function BurstMark() {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none" style={{ color: "var(--accent)" }} aria-hidden="true">
      <circle cx="20" cy="20" r="4.5" fill="currentColor" />
      <g stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
        <line x1="20" y1="4" x2="20" y2="11" />
        <line x1="20" y1="29" x2="20" y2="36" />
        <line x1="4" y1="20" x2="11" y2="20" />
        <line x1="29" y1="20" x2="36" y2="20" />
        <line x1="8.5" y1="8.5" x2="13.5" y2="13.5" />
        <line x1="26.5" y1="26.5" x2="31.5" y2="31.5" />
        <line x1="31.5" y1="8.5" x2="26.5" y2="13.5" />
        <line x1="13.5" y1="26.5" x2="8.5" y2="31.5" />
      </g>
    </svg>
  );
}

const page: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  height: "100dvh",
  padding: "0 34px",
  textAlign: "center",
  gap: 44,
  background: "var(--surface-0)",
  color: "var(--text-primary)",
};
const mark: CSSProperties = { display: "flex", flexDirection: "column", alignItems: "center", gap: 14 };
const wordmark: CSSProperties = { font: "700 30px var(--font-display)", letterSpacing: "0.02em" };
const greeting: CSSProperties = { display: "flex", flexDirection: "column", gap: 10 };
const heading: CSSProperties = { margin: 0, font: "700 28px var(--font-display)", lineHeight: 1.2 };
const subcopy: CSSProperties = { margin: 0, font: "500 15px var(--font-ui)", lineHeight: 1.5, color: "var(--text-secondary)" };
const actions: CSSProperties = { width: "100%", display: "flex", flexDirection: "column", gap: 12 };
const fine: CSSProperties = { margin: 0, font: "500 12px var(--font-ui)", lineHeight: 1.5, color: "var(--text-faint)", maxWidth: "30ch" };
