import { useEffect, useState, type CSSProperties } from "react";
import { UserMinus } from "@phosphor-icons/react/dist/csr/UserMinus";
import { Avatar, NEUTRAL_RING } from "@hubbub/ui";
import type { Player } from "@hubbub/protocol";
import { BackHeader } from "./header";
import { usePressStyles } from "./press";

// Same danger red as the menu's "Leave the room": not yet a design-system token.
const DANGER = "#E8657F";
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Host only. Tapping a player asks first, in place: a kick is one tap from the wrong row
 * otherwise. Removed players stay listed, faded, so the row eases out of reach instead of
 * vanishing under the host's thumb; they keep their slot and can rejoin with the code. */
export function RemovePlayerScreen({
  players,
  playerId,
  onRemove,
  onBack,
}: {
  players: Player[];
  playerId: string;
  onRemove: (playerId: string) => void;
  onBack: () => void;
}) {
  usePressStyles();
  const [confirming, setConfirming] = useState<string | null>(null);
  const others = players.filter((p) => p.id !== playerId);
  // A confirm left open on someone who then dropped must not pop back open when they return.
  useEffect(() => {
    if (confirming && !others.some((p) => p.id === confirming && p.connected)) setConfirming(null);
  }, [confirming, others]);

  return (
    <main style={page}>
      <BackHeader title="Remove a player" onBack={onBack} />
      <div style={body}>
        {others.length === 0 ? (
          <p style={hint}>No one else is in the room yet.</p>
        ) : (
          others.map((p) => {
            const open = confirming === p.id && p.connected;
            return (
              <div key={p.id} style={{ ...card, opacity: p.connected ? 1 : 0.45 }}>
                <button
                  type="button"
                  className="hb-tap"
                  disabled={!p.connected}
                  aria-expanded={open}
                  onClick={() => setConfirming(open ? null : p.id)}
                  style={row}
                >
                  <Avatar size={40} colorHex={NEUTRAL_RING} avatarId={p.avatarId} surface={1} />
                  <span style={rowName}>{p.name}</span>
                  {p.connected ? (
                    <UserMinus size={20} weight="bold" style={{ color: DANGER }} />
                  ) : (
                    <span style={gone}>Not here</span>
                  )}
                </button>
                <div style={{ ...reveal, gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }} aria-hidden={!open}>
                  <div style={{ minHeight: 0, overflow: "hidden" }}>
                    <div style={confirmBar}>
                      <span style={confirmText}>Remove {p.name}? They can join again with the code.</span>
                      <div style={confirmActions}>
                        <button type="button" className="hb-press" tabIndex={open ? 0 : -1} onClick={() => setConfirming(null)} style={cancelBtn}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="hb-press"
                          tabIndex={open ? 0 : -1}
                          onClick={() => {
                            onRemove(p.id);
                            setConfirming(null);
                          }}
                          aria-label={`Remove ${p.name}`}
                          style={removeBtn}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </main>
  );
}

const page: CSSProperties = { display: "flex", flexDirection: "column", height: "100dvh", background: "var(--surface-0)", color: "var(--text-primary)" };
const body: CSSProperties = { flex: 1, minHeight: 0, overflowY: "auto", padding: "10px 14px", display: "flex", flexDirection: "column", gap: 9 };
const hint: CSSProperties = { marginTop: 24, textAlign: "center", font: "500 13px var(--font-ui)", color: "var(--text-faint)" };
const card: CSSProperties = {
  borderRadius: "var(--radius-lg)",
  background: "rgba(242,234,217,.045)",
  border: "1px solid var(--divider)",
  transition: "opacity 200ms ease",
};
const row: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  width: "100%",
  padding: "12px 14px",
  background: "transparent",
  border: "none",
  color: "var(--text-primary)",
  textAlign: "left",
  cursor: "pointer",
};
const rowName: CSSProperties = { flex: 1, minWidth: 0, font: "600 16px var(--font-ui)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const gone: CSSProperties = { font: "600 11px var(--font-ui)", color: "var(--text-faint)" };
const reveal: CSSProperties = { display: "grid", transition: `grid-template-rows 240ms ${EASE_OUT}, opacity 180ms ease` };
const confirmBar: CSSProperties = { display: "flex", flexDirection: "column", gap: 10, padding: "0 14px 12px" };
const confirmText: CSSProperties = { font: "500 13px var(--font-ui)", color: "var(--text-secondary)" };
const confirmActions: CSSProperties = { display: "flex", gap: 8 };
const actionBase: CSSProperties = {
  flex: 1,
  minHeight: 44,
  borderRadius: "var(--radius-pill)",
  font: "700 14px var(--font-ui)",
  cursor: "pointer",
};
const cancelBtn: CSSProperties = { ...actionBase, background: "transparent", border: "1px solid var(--divider-heavy)", color: "var(--text-secondary)" };
const removeBtn: CSSProperties = { ...actionBase, background: DANGER, border: "none", color: "#1a0d10" };
