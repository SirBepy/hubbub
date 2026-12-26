import type { ReactNode } from "react";
import { Avatar, NEUTRAL_RING } from "./Avatar";
import { hostLabelFontScale } from "./host-label-scale";

export type GameTopBarPlayer = {
  /** Keys the chip, so a leave never hands a later player's avatar to a different element. */
  id: string;
  name: string;
  avatarId: string;
  host?: boolean;
  connected?: boolean;
};

export type GameTopBarProps = {
  /** Game wordmark, e.g. "Music Guesser". */
  title: string;
  roomCode: string;
  /** Where to join, already formatted for display (see apps/screen's formatHostLabel). */
  hostLabel: string;
  /** Fallback center content when `players` isn't supplied. */
  children?: ReactNode;
  /** Renders the avatar-with-name-under fixed-width columns from a6-game-tv.html. */
  players?: GameTopBarPlayer[];
};

/** Platform chrome for in-game TV screens (a6-game-tv.html). Fluid, sized off --u. */
export function GameTopBar({ title, roomCode, hostLabel, children, players }: GameTopBarProps) {
  return (
    <div
      style={{
        flex: "none",
        display: "grid",
        gridTemplateColumns: "auto minmax(0,1fr) auto",
        alignItems: "center",
        gap: "calc(var(--u)*1.2)",
        padding: "calc(var(--u)*.38) calc(var(--u)*1.4)",
        background: "linear-gradient(180deg,#241d15,#161109)",
        borderBottom: "calc(var(--u)*.12) solid var(--accent)",
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "calc(var(--u)*.8)", minWidth: 0 }}>
        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: "calc(var(--u)*1.3)",
            lineHeight: 0.9,
            letterSpacing: "-0.02em",
            color: "#f7f1e2",
            flex: "none",
          }}
        >
          HUB<span style={{ color: "var(--accent)" }}>BUB</span>
        </div>
        <div style={{ width: 1, height: "calc(var(--u)*1.5)", background: "var(--divider-heavy)", flex: "none" }} />
        <div
          style={{
            fontFamily: "var(--font-display)",
            fontSize: "calc(var(--u)*1.05)",
            lineHeight: 1,
            color: "rgba(242,234,217,.78)",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {title}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          // Player chips right-align through the first chip's auto margin (below); anything else
          // passed as children keeps the plain right alignment.
          justifyContent: players ? undefined : "flex-end",
          gap: "calc(var(--u)*.6)",
          minWidth: 0,
          overflow: "hidden",
        }}
      >
        {players
          ? players.map((p, i) => (
              // Keyed by player id, so the deal-in plays only for a chip that newly joins. The deal
              // holds its end opacity, so the connected dimming lives on an inner element.
              // Chips shrink from 3.5u so a 20-player room still fits its bar; names ellipsize.
              // The first chip's auto margin right-aligns the row while it fits and drops to 0 once
              // it overflows, so the end is clipped, never the start where the host sits (works
              // where `justify-content: safe flex-end` is unsupported, e.g. older TV browsers).
              <div
                key={p.id}
                className="hb-anim-deal"
                style={{
                  flexGrow: 0,
                  flexShrink: 1,
                  flexBasis: "calc(var(--u)*3.5)",
                  minWidth: "calc(var(--u)*1.6)",
                  marginLeft: i === 0 ? "auto" : undefined,
                }}
              >
              <div
                style={{
                  textAlign: "center",
                  opacity: p.connected === false ? 0.3 : 1,
                  transition: "opacity 200ms ease-out",
                }}
              >
                <div style={{ width: "calc(var(--u)*1.5)", margin: "0 auto" }}>
                  {/* 1.5u is the old 28px at 1080p and fills its slot at 4K too. */}
                  <Avatar size="calc(var(--u)*1.5)" colorHex={NEUTRAL_RING} avatarId={p.avatarId} surface={2} />
                </div>
                <span
                  style={{
                    display: "block",
                    marginTop: "calc(var(--u)*.12)",
                    fontSize: "calc(var(--u)*.72)",
                    fontWeight: 600,
                    color: "rgba(242,234,217,.78)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {p.name}
                </span>
                {p.host ? (
                  <b
                    style={{
                      display: "block",
                      fontSize: "calc(var(--u)*.54)",
                      fontWeight: 700,
                      letterSpacing: "0.12em",
                      color: "var(--accent)",
                      lineHeight: 1.3,
                    }}
                  >
                    HOST
                  </b>
                ) : null}
              </div>
              </div>
            ))
          : children}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          flex: "none",
          paddingLeft: "calc(var(--u)*1)",
          borderLeft: "1px solid var(--divider-heavy)",
        }}
      >
        <div
          style={{
            textAlign: "center",
            padding: "calc(var(--u)*.2) calc(var(--u)*.7) calc(var(--u)*.32)",
            borderRadius: "calc(var(--u)*.28)",
            background: "linear-gradient(180deg,var(--kraft-light),var(--kraft-dark))",
            boxShadow: "0 2px 0 #7d6242, inset 0 1px 0 rgba(255,255,255,.4)",
          }}
        >
          <div
            style={{
              fontFamily: "var(--font-display)",
              fontSize: "calc(var(--u)*1.3)",
              lineHeight: 1,
              letterSpacing: "0.08em",
              color: "var(--kraft-ink)",
            }}
          >
            {roomCode}
          </div>
          <div
            style={{
              fontSize: `calc(var(--u)*.56*${hostLabelFontScale(hostLabel)})`,
              fontWeight: 700,
              letterSpacing: "0.1em",
              color: "var(--kraft-ink-mid)",
              maxWidth: "calc(var(--u)*7.4)",
              whiteSpace: "nowrap",
              overflow: "hidden",
            }}
          >
            {hostLabel}
          </div>
        </div>
      </div>
    </div>
  );
}
