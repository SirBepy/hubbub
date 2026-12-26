import { useState, type CSSProperties } from "react";
import { Cloud } from "@phosphor-icons/react/dist/csr/Cloud";
import { WifiHigh } from "@phosphor-icons/react/dist/csr/WifiHigh";
import { GlowButton, useInjectedStyles } from "@hubbub/ui";
import { BackHeader } from "./header";
import { usePressStyles } from "./press";
import { CLOUD, CLOUD_HOST, parseServerInput, type ServerChoice } from "./server-address";

/** Android app only: where the phone connects. The cloud needs nothing typed; a desktop host on
 * the same Wi-Fi is found by the address its screen shows. A LAN host's QR switches here by itself
 * (qr-scan.tsx), so this screen is the fallback for typing the address in. */
export function ServerScreen({
  current,
  onSave,
  onBack,
}: {
  current: ServerChoice;
  onSave: (choice: ServerChoice) => void;
  onBack: () => void;
}) {
  usePressStyles();
  useInjectedStyles("hb-server-styles", SERVER_CSS);
  const [kind, setKind] = useState<ServerChoice["kind"]>(current.kind);
  const [address, setAddress] = useState(current.kind === "lan" ? current.host : "");
  const [error, setError] = useState(false);

  function save() {
    if (kind === "cloud") return onSave(CLOUD);
    const parsed = parseServerInput(address);
    // A public address is refused rather than connected to over plain ws://: local mode is
    // cleartext, and that is only acceptable on the player's own network.
    if (!parsed || parsed.kind !== "lan") return setError(true);
    onSave(parsed);
  }

  return (
    <main style={page}>
      <BackHeader title="Server" onBack={onBack} />
      <div style={body}>
        <p style={sectionLabel}>Play on</p>
        <div role="radiogroup" aria-label="Server" style={options}>
          <button
            type="button"
            role="radio"
            aria-checked={kind === "cloud"}
            className="hb-tap hb-server-option"
            onClick={() => setKind("cloud")}
            style={option}
          >
            <Cloud size={24} weight="bold" style={optionIcon} />
            <span style={optionText}>
              <span style={optionTitle}>Hubbub cloud</span>
              <span style={optionHint}>{CLOUD_HOST}</span>
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={kind === "lan"}
            className="hb-tap hb-server-option"
            onClick={() => setKind("lan")}
            style={option}
          >
            <WifiHigh size={24} weight="bold" style={optionIcon} />
            <span style={optionText}>
              <span style={optionTitle}>A host on this Wi-Fi</span>
              <span style={optionHint}>The Hubbub desktop app, no internet needed</span>
            </span>
          </button>
        </div>

        {/* Height via grid rows 0fr -> 1fr: the field slides open under its option instead of
            popping in. While closed it is hidden from the accessibility tree and the tab order. */}
        <div className="hb-server-reveal" data-open={kind === "lan"} aria-hidden={kind !== "lan"}>
          <div style={{ minHeight: 0, overflow: "hidden" }}>
            <label style={fieldLabel} htmlFor="hb-server-address">
              Host address
            </label>
            <input
              id="hb-server-address"
              className="hb-server-field"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                setError(false);
              }}
              tabIndex={kind === "lan" ? undefined : -1}
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="192.168.1.20"
              style={field}
            />
            <div className="hb-server-error" data-show={error} role="alert">
              <p style={errorText}>
                <span style={{ display: "block", paddingTop: 8 }}>
                  Use the address on the host&rsquo;s screen, like 192.168.1.20. Only addresses on your own network work here.
                </span>
              </p>
            </div>
            <p style={hint}>Scanning the host&rsquo;s QR code fills this in for you.</p>
          </div>
        </div>
      </div>
      <div style={footer}>
        <GlowButton height={56} label="Save" disabled={kind === "lan" && !address.trim()} onClick={save} />
      </div>
    </main>
  );
}

// A scoped sheet for what inline styles cannot say: the selected ring, focus, and the reveal.
const SERVER_CSS = `
.hb-server-option { transition: background-color 150ms ease-out, border-color 150ms ease-out; }
.hb-server-option[aria-checked="true"] { border-color: var(--ink-amber-highlight) !important; background: rgba(242,234,217,.06) !important; }
.hb-server-option:focus-visible, .hb-server-field:focus-visible { outline: 2px solid var(--ink-amber-highlight); outline-offset: 2px; }
.hb-server-field { transition: border-color 150ms ease-out; }
.hb-server-field:focus { border-color: var(--ink-amber-highlight) !important; }
.hb-server-reveal { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease; }
.hb-server-reveal[data-open="true"] { grid-template-rows: 1fr; opacity: 1; }
.hb-server-error { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease; }
.hb-server-error[data-show="true"] { grid-template-rows: 1fr; opacity: 1; }
@media (prefers-reduced-motion: reduce) {
  .hb-server-reveal, .hb-server-error { transition: opacity 200ms ease; }
}
`;

const page: CSSProperties = { display: "flex", flexDirection: "column", height: "100dvh", background: "var(--surface-0)", color: "var(--text-primary)" };
const body: CSSProperties = { flex: 1, minHeight: 0, overflowY: "auto", padding: "24px 20px" };
const sectionLabel: CSSProperties = { margin: 0, font: "700 11px var(--font-ui)", letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--text-muted)" };
const options: CSSProperties = { display: "flex", flexDirection: "column", gap: 10, marginTop: 12 };
const option: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 14,
  width: "100%",
  minHeight: 68,
  padding: "12px 16px",
  textAlign: "left",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-lg)",
  color: "var(--text-primary)",
  cursor: "pointer",
};
const optionIcon: CSSProperties = { flex: "none", color: "var(--accent)" };
const optionText: CSSProperties = { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 };
const optionTitle: CSSProperties = { font: "700 15px var(--font-ui)" };
const optionHint: CSSProperties = { font: "500 12px var(--font-ui)", color: "var(--text-muted)" };
const fieldLabel: CSSProperties = { display: "block", marginTop: 20, font: "700 11px var(--font-ui)", letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--text-muted)" };
// 16px+ text so the WebView never zooms into the field on focus.
const field: CSSProperties = {
  boxSizing: "border-box",
  width: "100%",
  height: 52,
  marginTop: 8,
  padding: "0 14px",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  color: "var(--text-primary)",
  font: "600 18px var(--font-ui)",
  letterSpacing: "0.02em",
  outline: "none",
};
// The grid row it sits in collapses to 0fr, so the paragraph must be allowed to shrink to nothing;
// its spacing lives on the inner span, since the paragraph's own padding could not collapse.
const errorText: CSSProperties = { minHeight: 0, overflow: "hidden", margin: 0, color: "var(--player-magenta)", font: "500 13px var(--font-ui)", lineHeight: 1.45 };
const hint: CSSProperties = { margin: "10px 0 0", font: "500 12px var(--font-ui)", lineHeight: 1.45, color: "var(--text-faint)" };
const footer: CSSProperties = { flex: "none", padding: "12px 20px max(24px, env(safe-area-inset-bottom))" };
