import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { playerCountLabel, type GameSummary, type Suggestion } from "@hubbub/protocol";
import { vibrate } from "@hubbub/ui";
import { BackHeader } from "./header";
import { usePressStyles } from "./press";
import { GameRow, VoteBadge } from "./game-row";

/** Long enough for the voted badge to land before the screen leaves. */
const BACK_DELAY_MS = 180;

/** Rows past this index still render, just without their own stagger delay - see lobby.tsx. */
const ROW_STAGGER_CAP = 8;

export function SearchScreen({
  games,
  suggestions,
  playerId,
  onSuggest,
  onBack,
}: {
  games: GameSummary[];
  suggestions: Suggestion[];
  playerId: string;
  onSuggest: (gameId: string) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  // Rows deal in once when the screen opens; re-dealing on every keystroke made the list flicker.
  const [dealRows, setDealRows] = useState(true);
  const backTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A ref, not state: the guard must hold for a second tap that lands before React re-renders.
  const voted = useRef(false);
  usePressStyles();
  useEffect(() => () => { if (backTimer.current) clearTimeout(backTimer.current); }, []);
  const categories = useMemo(() => Array.from(new Set(games.map((g) => g.category).filter(Boolean))) as string[], [games]);

  const q = query.trim().toLowerCase();
  const results = games.filter((g) => (!category || g.category === category) && (!q || g.name.toLowerCase().includes(q)));

  return (
    <main className="hb-anim-deal" style={page}>
      <BackHeader title="All games" onBack={onBack} />
      <div style={sbox}>
        <div className="hb-field" style={{ ...searchField, ...(query ? searchFieldLive : null) }}>
          <MagnifyingGlass size={18} weight="bold" />
          <input value={query} onChange={(e) => {
              setDealRows(false);
              setQuery(e.target.value);
            }} placeholder="Search games" style={input} />
        </div>
        <div style={chips}>
          <button type="button" className="hb-press" onClick={() => { setDealRows(false); setCategory(null); }} style={{ ...chip, ...(category === null ? chipOn : null) }}>
            All
          </button>
          {categories.map((c) => (
            <button key={c} type="button" className="hb-press" onClick={() => { setDealRows(false); setCategory(c); }} style={{ ...chip, ...(category === c ? chipOn : null) }}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <div style={body}>
        {results.map((g, i) => {
          const voters = suggestions.filter((s) => s.gameId === g.id);
          const mine = voters.some((s) => s.playerId === playerId);
          return (
            <div key={g.id} className={dealRows ? "hb-anim-deal" : undefined} style={{ "--i": Math.min(i, ROW_STAGGER_CAP) } as CSSProperties}>
              <GameRow
                game={g}
                meta={`${g.category ?? "Party"} · ${playerCountLabel(g)}`}
                badge={<VoteBadge count={mine ? voters.length : voters.length || "·"} active={mine} label={mine ? "VOTED" : "VOTE"} />}
                highlight={mine ? "mine" : undefined}
                onClick={() => {
                  // One vote per visit: the screen stays up for BACK_DELAY_MS after the first tap.
                  if (voted.current) return;
                  voted.current = true;
                  vibrate(10);
                  onSuggest(g.id);
                  backTimer.current = setTimeout(onBack, BACK_DELAY_MS);
                }}
              />
            </div>
          );
        })}
      </div>
      <div style={footer}>
        <div style={hint}>Voting takes you back to the lobby.</div>
      </div>
    </main>
  );
}

const page: CSSProperties = { display: "flex", flexDirection: "column", height: "100dvh", background: "var(--surface-0)", color: "var(--text-primary)" };
const sbox: CSSProperties = { flex: "none", padding: "10px 14px 0", display: "flex", flexDirection: "column", gap: 8 };
const searchField: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 9,
  padding: "11px 12px",
  borderRadius: "var(--radius-lg)",
  background: "rgba(242,234,217,.06)",
  border: "1px solid var(--divider-heavy)",
  color: "var(--text-faint)",
  transition: "border-color 150ms ease-out, background-color 150ms ease-out",
};
const searchFieldLive: CSSProperties = { borderColor: "var(--ink-amber-highlight)", background: "rgba(247,207,99,.08)", color: "var(--text-primary)" };
const input: CSSProperties = { flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: "inherit", font: "500 16px var(--font-ui)" };
const chips: CSSProperties = { display: "flex", gap: 7, flexWrap: "wrap" };
const chip: CSSProperties = {
  padding: "6px 12px",
  borderRadius: "var(--radius-pill)",
  font: "600 12px var(--font-ui)",
  border: "1px solid var(--divider-heavy)",
  color: "var(--text-secondary)",
  background: "transparent",
  cursor: "pointer",
};
const chipOn: CSSProperties = { background: "var(--accent)", color: "#2A1A08", borderColor: "transparent", fontWeight: 700 };
const body: CSSProperties = { flex: 1, minHeight: 0, overflowY: "auto", padding: "9px 14px 0", display: "flex", flexDirection: "column", gap: 9 };
const footer: CSSProperties = { flex: "none", padding: "10px 14px max(18px, env(safe-area-inset-bottom))" };
const hint: CSSProperties = { textAlign: "center", font: "500 11.5px var(--font-ui)", lineHeight: 1.45, color: "var(--text-muted)" };
