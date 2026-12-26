import type { CSSProperties } from "react";
import type { DisplayPlayer, GameResultStanding } from "@hubbub/sdk";
import { Avatar, NEUTRAL_RING, useCountUp } from "@hubbub/ui";

/** Matches .hb-anim-deal's own 60ms-per-index step and 300ms duration (styles.css) - kept as a
 * literal here rather than reading the CSS, since the pulse below has to land exactly when the
 * row's own deal-in finishes rather than merely "soon after". */
const DEAL_STEP_MS = 60;
const DEAL_DURATION_MS = 300;

/** Counts up from 0 on mount and from the old total on a change; tabular digits keep the column
 * from jittering while it climbs. */
function RowScore({ score }: { score: number }) {
  const value = useCountUp(score, 600);
  return (
    <span style={{ fontSize: 15, fontWeight: 600, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>{value}</span>
  );
}

/** The full table the TV deliberately drops. Held rather than glanced, so it can be dense and
 * small in a way the three-metre screen never can. Your own row is the one thing emphasised. */
export function Scoreboard({
  standings,
  players,
  meId,
}: {
  standings: GameResultStanding[];
  players: DisplayPlayer[];
  meId: string | null;
}) {
  const rows = standings
    .map((s) => ({ ...s, player: players.find((p) => p.id === s.playerId) ?? null }))
    .filter((r) => r.player !== null);
  if (rows.length === 0) return null;

  return (
    <section style={{ marginTop: 20, marginBottom: 12, display: "flex", flexDirection: "column", gap: 6 }}>
      <h2 style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.18em", color: "var(--text-faint)", textTransform: "uppercase" }}>
        Scoreboard
      </h2>
      {rows.map((row, i) => {
        const mine = row.playerId === meId;
        const rowContent = (
          <>
            <span style={{ width: 20, fontSize: 15, fontWeight: 700, color: mine ? "var(--accent)" : "var(--text-faint)" }}>
              {row.position}
            </span>
            <Avatar size={28} colorHex={NEUTRAL_RING} avatarId={row.player!.avatarId} surface={2} />
            <span style={{ flex: 1, fontSize: 15, fontWeight: mine ? 700 : 500 }}>{row.player!.name}</span>
            {row.score == null ? null : <RowScore score={row.score} />}
          </>
        );
        return (
          // The deal and the pulse both set `animation`, so they live on separate elements: the
          // wrapper deals in, the row (border and fill included) pulses once it has landed.
          <div key={`${row.playerId}-${i}`} className="hb-anim-deal" style={{ "--i": i } as CSSProperties}>
            <div
              className={mine ? "hb-anim-pulse" : undefined}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 10px",
                borderRadius: "var(--radius-md)",
                background: mine ? "rgba(228,179,60,.12)" : "var(--surface-1)",
                border: `1px solid ${mine ? "rgba(228,179,60,.4)" : "var(--divider)"}`,
                animationDelay: mine ? `${i * DEAL_STEP_MS + DEAL_DURATION_MS}ms` : undefined,
              }}
            >
              {rowContent}
            </div>
          </div>
        );
      })}
    </section>
  );
}
