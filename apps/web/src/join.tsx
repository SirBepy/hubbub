import { useState, type CSSProperties, type ReactNode } from "react";
import { GlowButton, useInjectedStyles, vibrate } from "@hubbub/ui";
import { usePressStyles } from "@hubbub/controller/press";
import { ROOM_CODE_LENGTH } from "@hubbub/protocol";
import { IdentityHeader } from "@hubbub/controller/header";
import type { Identity } from "@hubbub/controller/identity";
import { QrScanButton } from "@hubbub/controller/qr-scan";

/** Returning-visit phone screen: real IdentityHeader, then code entry centered
 * between header and footer, then a muted "Host instead" escape at the bottom.
 *
 * Deliberately separate from @hubbub/controller's JoinScreen. This one is the web shell's
 * pre-entry screen: no room connection exists yet, so it owns its own code state and offers
 * "Host instead". The controller's runs inside the live app (and alone on the LAN host), where it
 * shows join progress and errors and edits identity inline. Merging them would change what one of
 * the two flows looks like. */
export function JoinScreen({
  identity,
  onEditIdentity,
  onJoin,
  onHostInstead,
  footer,
}: {
  identity: Identity;
  onEditIdentity: () => void;
  onJoin: (code: string) => void;
  onHostInstead: () => void;
  /** Replaces "Host instead" (the Android app's server link, which cannot host). */
  footer?: ReactNode;
}) {
  const [code, setCode] = useState("");
  useInjectedStyles("hb-join-code-styles", CODE_CSS);

  return (
    <main style={page}>
      <IdentityHeader name={identity.name} avatarId={identity.avatarId} isHost={false} onOpenMenu={onEditIdentity} />

      <div style={main}>
        <p style={label}>On this phone</p>
        <h1 style={heading}>Ready to play?</h1>
        <div style={codeRow}>
          <input
            value={code}
            onChange={(e) => {
              const next = e.target.value.toUpperCase();
              if (next.length === ROOM_CODE_LENGTH && code.length < ROOM_CODE_LENGTH) vibrate(10);
              setCode(next);
            }}
            className="hb-join-code"
            autoCapitalize="characters"
            autoCorrect="off"
            placeholder="CODE"
            maxLength={ROOM_CODE_LENGTH}
            style={codeInput}
          />
          <QrScanButton onCode={setCode} />
        </div>
        <GlowButton height={60} label="Join room" disabled={code.length !== ROOM_CODE_LENGTH} onClick={() => onJoin(code)} />
      </div>

      <div style={footerRow}>
        {footer ?? (
          <button type="button" onClick={onHostInstead} style={hostLink}>
            Host instead
          </button>
        )}
      </div>
    </main>
  );
}

/** The Android app's "where am I connecting" line: the current server and a way to change it.
 * Same quiet muted-text treatment as "Host instead", which it stands in for. */
export function ServerLink({ label, onChange }: { label: string; onChange: () => void }) {
  usePressStyles();
  return (
    <button type="button" className="hb-press" onClick={onChange} style={hostLink}>
      Playing on <span style={{ color: "var(--text-secondary)" }}>{label}</span> &middot;{" "}
      <span style={{ color: "var(--accent)" }}>Change</span>
    </button>
  );
}

// A scoped sheet because inline styles cannot express :focus; the input is 30px so iOS never zooms it.
const CODE_CSS = `
.hb-join-code { transition: border-color 150ms ease-out; }
.hb-join-code:focus { border-color: var(--ink-amber-highlight); outline: none; box-shadow: 0 0 0 1px var(--ink-amber-highlight); }
`;

const page: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  height: "100dvh",
  background: "var(--surface-0)",
  color: "var(--text-primary)",
};
const main: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 28px",
  gap: 16,
};
const label: CSSProperties = { margin: 0, font: "700 11px var(--font-ui)", letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--text-muted)" };
const heading: CSSProperties = { margin: 0, font: "700 26px var(--font-display)", textAlign: "center" };
const codeRow: CSSProperties = { position: "relative", width: "100%", marginTop: 8 };
// Side padding mirrors the scan button's width so the code stays visually centred.
const codeInput: CSSProperties = {
  boxSizing: "border-box",
  height: 64,
  width: "100%",
  padding: "0 56px",
  textAlign: "center",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  color: "var(--text-primary)",
  font: "700 30px var(--font-display)",
  letterSpacing: "0.22em",
};
const footerRow: CSSProperties = { flex: "none", display: "flex", justifyContent: "center", padding: "14px 0 max(30px, env(safe-area-inset-bottom))" };
const hostLink: CSSProperties = {
  background: "none",
  border: "none",
  padding: "8px 10px",
  font: "500 13px var(--font-ui)",
  color: "var(--text-muted)",
  cursor: "pointer",
};
