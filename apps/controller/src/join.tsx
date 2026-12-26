import { type CSSProperties, type ReactNode } from "react";
import { ROOM_CODE_LENGTH } from "@hubbub/protocol";
import { Avatar, GlowButton, NEUTRAL_RING } from "@hubbub/ui";
import { QrScanButton } from "./qr-scan";
import { Settings } from "./settings";
import type { Identity } from "./identity";

export function JoinScreen({
  identity,
  code,
  onCodeChange,
  status,
  error,
  onJoin,
  settingsOpen,
  onOpenSettings,
  onSaveIdentity,
  onCancelSettings,
  footer,
}: {
  identity: Identity;
  code: string;
  onCodeChange: (code: string) => void;
  status: "idle" | "joining" | "in" | "error";
  error: string;
  onJoin: () => void;
  settingsOpen: boolean;
  onOpenSettings: () => void;
  onSaveIdentity: (id: Identity) => void;
  onCancelSettings: () => void;
  /** Pinned under the form: the Android app's server link, so a join that failed because the
   * phone is pointed at the wrong server can be fixed from right here. */
  footer?: ReactNode;
}) {
  return (
    <main className="hb-anim-deal" style={page}>
      <div style={wordmark}>HUBBUB</div>
      <div style={identityRow}>
        <Avatar size={52} colorHex={NEUTRAL_RING} avatarId={identity.avatarId} surface={1} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={identityName}>{identity.name}</div>
        </div>
        <button type="button" onClick={onOpenSettings} style={editButton}>
          Edit
        </button>
      </div>
      {settingsOpen ? (
        <Settings initial={identity} onSave={onSaveIdentity} onCancel={onCancelSettings} />
      ) : (
        <>
          <div style={codeRow}>
            <input
              value={code}
              onChange={(e) => onCodeChange(e.target.value.toUpperCase())}
              placeholder="CODE"
              maxLength={ROOM_CODE_LENGTH}
              style={codeInput}
            />
            <QrScanButton onCode={onCodeChange} />
          </div>
          <GlowButton
            height={56}
            label={status === "joining" ? "Joining…" : "Join room"}
            disabled={code.length !== ROOM_CODE_LENGTH || status === "joining"}
            onClick={onJoin}
          />
          {status === "error" && <p style={errorText}>{error}</p>}
        </>
      )}
      {footer && !settingsOpen ? <div style={footerRow}>{footer}</div> : null}
    </main>
  );
}

const page: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 16,
  height: "100dvh",
  padding: 16,
  background: "var(--surface-0)",
  color: "var(--text-primary)",
};
const wordmark: CSSProperties = { font: "700 22px var(--font-display)", letterSpacing: "0.03em" };
const identityRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: 12,
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
};
const identityName: CSSProperties = { font: "600 18px var(--font-ui)" };
const editButton: CSSProperties = {
  flex: "none",
  font: "600 13px var(--font-ui)",
  color: "var(--accent)",
  background: "transparent",
  border: "1px solid rgba(145,132,217,.55)",
  borderRadius: "var(--radius-md)",
  padding: "8px 12px",
  cursor: "pointer",
};
const codeRow: CSSProperties = { position: "relative" };
const codeInput: CSSProperties = {
  height: 56,
  width: "100%",
  boxSizing: "border-box",
  // Side padding clears the scan button on the right while keeping the code centred.
  padding: "0 56px",
  textAlign: "center",
  background: "var(--surface-1)",
  border: "1px solid var(--divider)",
  borderRadius: "var(--radius-md)",
  color: "var(--text-primary)",
  font: "700 32px var(--font-display)",
  letterSpacing: "0.12em",
};
const footerRow: CSSProperties = { marginTop: "auto", display: "flex", justifyContent: "center", paddingBottom: "max(14px, env(safe-area-inset-bottom))" };
const errorText: CSSProperties = { color: "var(--player-magenta)", font: "500 13px var(--font-ui)" };
