import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { GameSummary, Player } from "@hubbub/protocol";

type VoteRow = { game: GameSummary; voters: Player[] };

/** A count that pulses when it changes. Keying the element on the count remounts it, which replays
 * the pulse; the first mount stays still, and an unrelated re-render with the same count never
 * restarts it. */
export function Tally({ count, as: Tag = "span", style, children }: { count: number; as?: "span" | "b" | "div"; style?: CSSProperties; children: ReactNode }) {
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
  }, []);
  return (
    <Tag key={count} className={live.current ? "hb-anim-pulse" : undefined} style={style}>
      {children}
    </Tag>
  );
}

/** Rows that just left the vote rack, kept mounted (as `ghosts`) until their exit animation ends,
 * and merged back at the position they held so the rows around them don't jump. */
export function useLeavingRows(rows: VoteRow[]) {
  const [ghosts, setGhosts] = useState<(VoteRow & { at: number })[]>([]);
  const prevRef = useRef<VoteRow[]>([]);
  useLayoutEffect(() => {
    const ids = new Set(rows.map((r) => r.game.id));
    const gone = prevRef.current.map((r, at) => ({ ...r, at })).filter((r) => !ids.has(r.game.id));
    setGhosts((cur) => {
      const kept = cur.filter((g) => !ids.has(g.game.id));
      const fresh = gone.filter((g) => !kept.some((k) => k.game.id === g.game.id));
      return kept.length === cur.length && fresh.length === 0 ? cur : [...kept, ...fresh];
    });
    prevRef.current = rows;
  }, [rows]);
  const merged: (VoteRow & { leaving: boolean })[] = rows.map((r) => ({ ...r, leaving: false }));
  for (const g of ghosts) {
    if (merged.some((r) => r.game.id === g.game.id)) continue;
    merged.splice(Math.min(g.at, merged.length), 0, { game: g.game, voters: g.voters, leaving: true });
  }
  const release = (id: string) =>  setGhosts((cur) => cur.filter((g) => g.game.id !== id));
  return { merged, release };
}
