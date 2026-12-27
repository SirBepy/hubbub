import type { CSSProperties, ReactNode } from "react";
import { ShareNetwork } from "@phosphor-icons/react/dist/csr/ShareNetwork";
import { HandArrowDown } from "@phosphor-icons/react/dist/csr/HandArrowDown";
import { UserMinus } from "@phosphor-icons/react/dist/csr/UserMinus";
import { UserCircle } from "@phosphor-icons/react/dist/csr/UserCircle";
import { Question } from "@phosphor-icons/react/dist/csr/Question";
import { Info } from "@phosphor-icons/react/dist/csr/Info";
import { Bug } from "@phosphor-icons/react/dist/csr/Bug";
import { SignOut } from "@phosphor-icons/react/dist/csr/SignOut";
import { X } from "@phosphor-icons/react/dist/csr/X";
import { Avatar, NEUTRAL_RING } from "@hubbub/ui";
import type { Player } from "@hubbub/protocol";
import { iconButton } from "./icon-button";
import { usePressStyles } from "./press";

// Mockup's danger red - not yet a design-system token, so it lives here literally.
const DANGER = "#E8657F";

export function MenuScreen({
  me,
  isHost,
  showDebugGames,
  onShowDebugGames,
  onClose,
  onShare,
  onPassRemote,
  onRemovePlayer,
  onChangeAvatar,
  onHowToPlay,
  onAbout,
  onLeave,
}: {
  me: Player;
  isHost: boolean;
  /** The room's current value; the TV is what saves it, so the phone keeps no copy. */
  showDebugGames: boolean;
  onShowDebugGames: (on: boolean) => void;
  onClose: () => void;
  onShare: () => void;
  onPassRemote: () => void;
  onRemovePlayer: () => void;
  onChangeAvatar: () => void;
  onHowToPlay: () => void;
  onAbout: () => void;
  onLeave: () => void;
}) {
  usePressStyles();
  return (
    <main className="hb-anim-deal" style={page}>
      <div style={header}>
        <Avatar size={52} colorHex={NEUTRAL_RING} avatarId={me.avatarId} surface={1} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={name}>{me.name}</div>
          <div style={sub}>{isHost ? "Host of this room" : "In this room"}</div>
        </div>
        <button type="button" className="hb-press" onClick={onClose} aria-label="Close" style={iconButton}>
          <X size={18} weight="bold" />
        </button>
      </div>

      <MenuItem icon={<ShareNetwork size={22} weight="bold" />} label="Share the room" hint="QR, link, or send it" onClick={onShare} />
      {isHost ? <MenuItem icon={<HandArrowDown size={22} weight="bold" />} label="Pass the remote" hint="Host only" onClick={onPassRemote} /> : null}
      {isHost ? <MenuItem icon={<UserMinus size={22} weight="bold" />} label="Remove a player" hint="Host only, they can rejoin" onClick={onRemovePlayer} /> : null}
      <MenuItem icon={<UserCircle size={22} weight="bold" />} label="Change my avatar" onClick={onChangeAvatar} />
      <MenuItem icon={<Question size={22} weight="bold" />} label="How to play" onClick={onHowToPlay} />
      <MenuItem icon={<Info size={22} weight="bold" />} label="About" onClick={onAbout} />
      {isHost ? (
        <label className="hb-tap" style={item}>
          <span style={{ color: "var(--accent)", display: "flex" }}>
            <Bug size={22} weight="bold" />
          </span>
          <span style={{ flex: 1 }}>
            <span style={itemLabel}>Show debug games</span>
            <span style={itemHint}>Host only, saved on the TV</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={showDebugGames}
            onChange={(e) => onShowDebugGames(e.currentTarget.checked)}
            style={switchInput}
          />
        </label>
      ) : null}
      <MenuItem icon={<SignOut size={22} weight="bold" />} label="Leave the room" onClick={onLeave} danger />
    </main>
  );
}

function MenuItem({ icon, label, hint, onClick, danger }: { icon: ReactNode; label: string; hint?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" className="hb-tap" onClick={onClick} style={{ ...item, ...(danger ? itemDanger : null) }}>
      <span style={{ color: danger ? DANGER : "var(--accent)", display: "flex" }}>{icon}</span>
      <span>
        <span style={itemLabel}>{label}</span>
        {hint ? <span style={itemHint}>{hint}</span> : null}
      </span>
    </button>
  );
}

const page: CSSProperties = { display: "flex", flexDirection: "column", height: "100dvh", background: "#141009", color: "var(--text-primary)", padding: "14px 0 20px" };
const header: CSSProperties = { display: "flex", alignItems: "center", gap: 10, padding: "2px 20px 18px", borderBottom: "1px solid var(--divider)" };
const name: CSSProperties = { font: "700 22px var(--font-display)", lineHeight: 1.1 };
const sub: CSSProperties = { marginTop: 2, font: "600 11px var(--font-ui)", color: "var(--text-muted)" };
const item: CSSProperties = { display: "flex", alignItems: "center", gap: 13, padding: "19px 20px", font: "600 18px var(--font-ui)", color: "rgba(242,234,217,.86)", background: "transparent", border: "none", textAlign: "left", cursor: "pointer" };
const itemDanger: CSSProperties = { color: DANGER, marginTop: "auto", borderTop: "1px solid var(--divider)" };
const itemLabel: CSSProperties = { display: "block" };
// Native checkbox in the accent colour, matching the TV panel's switch: the platform owns the
// checked state, focus and keyboard. The whole row is its label, so the full width is tappable.
const switchInput: CSSProperties = { flex: "none", width: 24, height: 24, margin: 0, accentColor: "var(--accent)", cursor: "pointer" };
const itemHint: CSSProperties = { display: "block", marginTop: 2, font: "500 11px var(--font-ui)", color: "var(--text-faint)" };
