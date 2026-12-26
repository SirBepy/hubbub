import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { playerCountLabel, playerRange, votedGames as rankVotedGames, type GameSummary, type Player, type Suggestion } from "@hubbub/protocol";
import { Avatar, KeyArt, colorHex, gameKeyArtHexes } from "@hubbub/ui";
import { sfx } from "@hubbub/sdk/sfx";
import { User } from "@phosphor-icons/react/dist/csr/User";

/** Sounds for a whole first-mount roster are capped, so a room that reconnects with twelve
 * people already seated doesn't fire twelve overlapping join chimes at once. */
const FIRST_MOUNT_JOIN_SOUND_CAP = 8;
const FIRST_MOUNT_JOIN_STEP_MS = 70;

/** First-paint stagger stops here so a full room doesn't take a second to deal in. */
const STAGGER_CAP = 5;
const EASE_OUT = "cubic-bezier(0.16,1,0.3,1)";

type VoteRow = { game: GameSummary; voters: Player[] };

/** A count that pulses when it changes. Keying the element on the count remounts it, which replays
 * the pulse; the first mount stays still, and an unrelated re-render with the same count never
 * restarts it. */
function Tally({ count, as: Tag = "span", style, children }: { count: number; as?: "span" | "b" | "div"; style?: CSSProperties; children: ReactNode }) {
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
function useLeavingRows(rows: VoteRow[]) {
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

function tileMeta(g: GameSummary): string {
  const range = playerRange(g);
  return g.category ? `${g.category} · ${range}` : range;
}

function gamePairHexes(g: GameSummary): [string, string] {
  return gameKeyArtHexes(g.identityColors);
}

export function Lobby({
  code, qr, controllerLabel, players, hostId, games, cursorIndex, suggestions,
}: {
  code: string;
  qr: string;
  controllerLabel: string;
  players: Player[];
  hostId: string | null;
  games: GameSummary[];
  cursorIndex: number;
  suggestions: Suggestion[];
}) {
  const connectedCount = players.filter((p) => p.connected).length;
  const focused = games[cursorIndex] ?? null;
  const voteCountOf = (gameId: string) => suggestions.filter((s) => s.gameId === gameId).length;
  const { merged: voteRows, release: releaseVoteRow } = useLeavingRows(rankVotedGames(games, suggestions, players));

  // null until the first roster-diff effect runs, which is exactly "have we painted once yet" -
  // read here (render) rather than only in the effect below so this same render can decide each
  // pill's stagger index; the effect then commits the new snapshot for the NEXT render to diff
  // against, so a pill already on screen never gets re-classified as a newcomer.
  const seenIdsRef = useRef<Set<string> | null>(null);
  const isFirstPaint = seenIdsRef.current === null;
  const prevIds = seenIdsRef.current;
  // id -> its stagger index this render, present only for a pill that should play the deal-in:
  // every pill on first paint (staggered), or a lone arrival since (no stagger, --i defaults 0).
  const dealIndexById = new Map<string, number>();
  if (isFirstPaint) {
    players.forEach((p, i) => dealIndexById.set(p.id, Math.min(i, STAGGER_CAP)));
  } else {
    for (const p of players) if (!prevIds!.has(p.id)) dealIndexById.set(p.id, 0);
  }

  useEffect(() => {
    // The Hero -> Lobby moment itself: once, regardless of how the roster changes afterward.
    sfx.play("whoosh", { gain: 0.4 });
  }, []);

  useEffect(() => {
    const currentIds = new Set(players.map((p) => p.id));
    if (seenIdsRef.current === null) {
      const capped = Math.min(players.length, FIRST_MOUNT_JOIN_SOUND_CAP);
      for (let i = 0; i < capped; i++) sfx.play("join", { index: i, delayMs: i * FIRST_MOUNT_JOIN_STEP_MS });
    } else {
      const prev = seenIdsRef.current;
      for (const p of players) {
        if (!prev.has(p.id)) sfx.play("join", { index: Math.min(players.length - 1, 11) });
      }
      for (const id of prev) {
        if (!currentIds.has(id)) sfx.play("leave");
      }
    }
    seenIdsRef.current = currentIds;
  }, [players]);

  return (
    <div
      className="hb-anim-deal"
      style={{
        flex: 1,
        minHeight: 0,
        display: "grid",
        gridTemplateColumns: "minmax(0,1fr) clamp(230px, 19vw, 380px)",
        gridTemplateRows: "auto minmax(0,1fr) auto auto",
        gridTemplateAreas: '"top top" "hero votes" "row row" "rail rail"',
        gap: "calc(var(--u)*1.1) calc(var(--u)*1.4)",
        padding: "calc(var(--u)*1.5) calc(var(--u)*2) calc(var(--u)*1)",
        minWidth: 0,
        color: "var(--text-primary)",
      }}
    >
      {/* Top: wordmark + join card */}
      <div style={{ gridArea: "top", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--u)", minWidth: 0, minHeight: 0 }}>
        <div
          style={{
            fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*2.6)", lineHeight: 0.88,
            letterSpacing: "-0.02em", color: "#f7f1e2",
            textShadow: "0 2px 0 #6b5a37, 0 3px 0 rgba(0,0,0,.55), 0 10px 26px rgba(0,0,0,.5)",
          }}
        >
          HUB<span style={{ color: "var(--accent)" }}>BUB</span>
        </div>

        <div
          style={{
            flex: "none", display: "flex", alignItems: "stretch", gap: "calc(var(--u)*.7)",
            padding: "calc(var(--u)*.5)", borderRadius: "calc(var(--u)*.5)",
            background: "linear-gradient(180deg,var(--kraft-light),var(--kraft-mid) 55%,var(--kraft-dark))",
            boxShadow: "0 3px 0 #7d6242, 0 calc(var(--u)*.7) calc(var(--u)*1.4) rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.45)",
          }}
        >
          <div
            style={{
              width: "calc(var(--u)*4.4)", height: "calc(var(--u)*4.4)", flex: "none",
              background: "#f4efe2", borderRadius: "calc(var(--u)*.25)", padding: "calc(var(--u)*.25)",
            }}
          >
            {qr ? <img src={qr} alt="Join QR" style={{ display: "block", width: "100%", height: "100%" }} /> : null}
          </div>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", textAlign: "center", padding: "0 calc(var(--u)*.7)" }}>
            <div style={{ fontSize: "calc(var(--u)*.7)", letterSpacing: "0.24em", fontWeight: 700, color: "var(--kraft-ink-mid)", textTransform: "uppercase" }}>
              Join anytime
            </div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*2.8)", lineHeight: 0.98, letterSpacing: "0.1em", color: "var(--kraft-ink)" }}>
              {code || "…"}
            </div>
            <div style={{ fontSize: "calc(var(--u)*.76)", fontWeight: 600, color: "var(--kraft-ink-mid)" }}>{controllerLabel}</div>
          </div>
        </div>
      </div>

      {/* Hero: focused game. Keyed by game id so a cursor move cross-fades the whole panel; opacity
          only, since the cursor moves often. */}
      <div
        style={{
          gridArea: "hero", display: "grid", gridTemplateColumns: "minmax(0,1fr)", gridTemplateRows: "minmax(0,1fr)",
          overflow: "hidden", borderRadius: "calc(var(--u)*.7)", border: "1px solid rgba(0,0,0,.6)",
          background: "linear-gradient(180deg,#2a2118,#1b1610)",
          boxShadow: "0 calc(var(--u)*1) calc(var(--u)*2.4) rgba(0,0,0,.6), inset 0 2px 0 rgba(255,255,255,.07)",
          minWidth: 0, minHeight: 0,
        }}
      >
        {focused ? (
          <div
            key={focused.id}
            data-testid="featured"
            style={{
              display: "grid", gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr)", minWidth: 0, minHeight: 0,
              animation: `hb-fade-in 180ms ${EASE_OUT} 1 both`,
            }}
          >
            <div style={{ minWidth: 0, minHeight: 0, overflow: "hidden", padding: "calc(var(--u)*1.5)", display: "flex", flexDirection: "column", justifyContent: "center", gap: "calc(var(--u)*.6)" }}>
              <div style={{ fontSize: "calc(var(--u)*.8)", letterSpacing: "0.3em", fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>
                {focused.category ? `${focused.category} · ${playerCountLabel(focused)}` : playerCountLabel(focused)}
              </div>
              <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*3.5)", lineHeight: 0.92, letterSpacing: "-0.025em", color: "#f7f1e2" }}>
                {focused.name}
              </h1>
              {focused.description ? (
                <p
                  style={{
                    margin: 0, fontFamily: "var(--font-ui)", fontSize: "calc(var(--u)*1)", fontWeight: 500,
                    lineHeight: 1.35, color: "var(--text-secondary)",
                    display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
                  }}
                >
                  {focused.description}
                </p>
              ) : null}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "calc(var(--u)*.45)" }}>
                <span
                  style={{
                    padding: "calc(var(--u)*.3) calc(var(--u)*.8)", borderRadius: "999px",
                    border: "2px solid var(--text-faint)", fontSize: "calc(var(--u)*.86)", fontWeight: 600,
                    color: "var(--text-secondary)",
                  }}
                >
                  {playerCountLabel(focused)}
                </span>
              </div>
            </div>
            <KeyArt pairHexes={gamePairHexes(focused)} title={focused.name} style={{ minWidth: 0, minHeight: 0 }} />
          </div>
        ) : null}
      </div>

      {/* Vote rack: color swatch, name, voter names, tally - no "votes" label */}
      <div style={{ gridArea: "votes", display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0, minHeight: 0 }}>
        <div style={{ marginTop: "calc(var(--u)*.7)", display: "flex", flexDirection: "column", gap: "calc(var(--u)*.55)", overflow: "hidden", minHeight: 0 }}>
          {voteRows.length === 0 ? (
            <div
              style={{
                flex: "none", padding: "calc(var(--u)*.5) calc(var(--u)*.7)", borderRadius: "calc(var(--u)*.35)",
                border: "1px dashed var(--divider-heavy)", color: "var(--text-muted)",
                fontSize: "calc(var(--u)*.82)", fontWeight: 600, lineHeight: 1.3,
              }}
            >
              No suggestions yet. Players vote from their phones.
            </div>
          ) : null}
          {voteRows.map(({ game, voters, leaving }, i) => {
            const [hexA, hexB] = gamePairHexes(game);
            return (
              <div
                key={game.id}
                data-testid={`vote-${game.id}`}
                className={leaving ? "hb-anim-leave" : "hb-anim-deal"}
                onAnimationEnd={leaving ? (e) => { if (e.target === e.currentTarget) releaseVoteRow(game.id); } : undefined}
                style={{
                  "--i": isFirstPaint ? Math.min(i, STAGGER_CAP) : 0,
                  // Exits faster than the 300ms enter; the node stays mounted until animationend.
                  ...(leaving ? { animation: `hb-drop-out 160ms ${EASE_OUT} 1 both`, pointerEvents: "none" } : null),
                  display: "flex", alignItems: "center", gap: "calc(var(--u)*.65)", flex: "none",
                  padding: "calc(var(--u)*.5) calc(var(--u)*.7)", borderRadius: "calc(var(--u)*.35)",
                  background: "linear-gradient(180deg,var(--kraft-light),var(--kraft-vote-dark))", color: "var(--kraft-ink)",
                  boxShadow: "0 calc(var(--u)*.35) calc(var(--u)*.8) rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.4)",
                } as CSSProperties}
              >
                <span style={{ flex: "none", width: "calc(var(--u)*1.3)", height: "calc(var(--u)*1.7)", borderRadius: "calc(var(--u)*.15)", background: `linear-gradient(180deg,${hexA},${hexB})` }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*.98)", lineHeight: 1.05, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {game.name}
                  </span>
                  <span
                    style={{
                      display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
                      fontFamily: "var(--font-ui)", fontWeight: 600, fontSize: "calc(var(--u)*.72)", color: "rgba(59,42,20,.62)",
                      marginTop: 1, lineHeight: 1.25,
                    }}
                  >
                    {voters.map((v) => v.name).join(", ")}
                  </span>
                </span>
                <Tally
                  count={voters.length}
                  style={{
                    flex: "none", display: "flex", alignItems: "center", gap: "calc(var(--u)*.22)",
                    padding: "calc(var(--u)*.22) calc(var(--u)*.55)", borderRadius: "999px", background: "var(--kraft-ink)",
                    color: "var(--ink-amber-highlight)", fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*.95)", lineHeight: 1.2,
                  }}
                >
                  <User weight="fill" size="1em" style={{ fontSize: "calc(var(--u)*.9)" }} />
                  {voters.length}
                </Tally>
              </div>
            );
          })}
        </div>
      </div>

      {/* All games, horizontal - never rotated/vertical text */}
      <div style={{ gridArea: "row", overflow: "hidden", minWidth: 0, minHeight: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: "calc(var(--u)*.5)" }}>
          <h2 style={{ margin: 0, fontSize: "calc(var(--u)*.8)", letterSpacing: "0.26em", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
            All games · {games.length}
          </h2>
        </div>
        <div style={{ display: "flex", gap: "calc(var(--u)*.8)", overflow: "hidden", padding: "calc(var(--u)*.5) 0 calc(var(--u)*.6)" }}>
          {games.map((g, i) => {
            const isFocused = i === cursorIndex;
            const votes = voteCountOf(g.id);
            const [hexA, hexB] = gamePairHexes(g);
            return (
              <div
                key={g.id}
                data-testid={`tile-${g.id}`}
                style={{
                  position: "relative", flex: "none", width: "calc(var(--u)*10.5)", borderRadius: "calc(var(--u)*.4)",
                  overflow: "hidden",
                  backgroundColor: isFocused ? "color-mix(in srgb, var(--ink-amber-highlight) 10%, transparent)" : "rgba(242,234,217,.05)",
                  border: "1px solid",
                  // The amber border is the one focus signal on the shelf; colours only, never box-shadow.
                  borderColor: isFocused ? "var(--ink-amber-highlight)" : "var(--divider)",
                  transition: `border-color 150ms ease-out, background-color 150ms ease-out`,
                }}
              >
                <div style={{ height: "calc(var(--u)*3.2)", background: `linear-gradient(160deg,${hexA},${hexB})` }} />
                {votes > 0 ? (
                  <Tally
                    count={votes}
                    as="div"
                    style={{
                      position: "absolute", top: "calc(var(--u)*.4)", right: "calc(var(--u)*.4)", display: "flex",
                      alignItems: "center", gap: "calc(var(--u)*.2)", padding: "calc(var(--u)*.16) calc(var(--u)*.45)",
                      borderRadius: "999px", background: "rgba(20,14,6,.82)", color: "var(--ink-amber-highlight)",
                      fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*.8)", lineHeight: 1.2,
                    }}
                  >
                    <User weight="fill" size="1em" style={{ fontSize: "calc(var(--u)*.78)" }} />
                    {votes}
                  </Tally>
                ) : null}
                <div style={{ padding: "calc(var(--u)*.45) calc(var(--u)*.6) calc(var(--u)*.6)" }}>
                  <b style={{ display: "block", fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*.92)", lineHeight: 1.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {g.name}
                  </b>
                  <span style={{ display: "block", marginTop: 2, fontSize: "calc(var(--u)*.74)", fontWeight: 600, color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {tileMeta(g)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Player rail */}
      <div
        style={{
          gridArea: "rail", display: "flex", alignItems: "center", gap: "calc(var(--u)*1.4)", overflow: "hidden",
          padding: "calc(var(--u)*.7) 0 calc(var(--u)*.9)", borderTop: "1px solid rgba(242,234,217,.1)", minWidth: 0, minHeight: 0,
        }}
      >
        <div style={{ flex: "none" }}>
          <Tally as="b" count={connectedCount} style={{ display: "block", fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*1.9)", lineHeight: 1, color: "#f7f1e2" }}>{connectedCount}</Tally>
          <span style={{ display: "block", fontSize: "calc(var(--u)*.72)", letterSpacing: "0.2em", fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase" }}>
            at the table
          </span>
        </div>
        <div style={{ display: "flex", gap: "calc(var(--u)*.85)", overflow: "hidden", flex: 1, minWidth: 0 }}>
          {players.map((p) => {
            const dealIndex = dealIndexById.get(p.id);
            return (
            <div
              key={p.id}
              className={dealIndex !== undefined ? "hb-anim-deal" : undefined}
              style={
                {
                  flex: "none", width: "calc(var(--u)*3)", textAlign: "center", opacity: p.connected ? 1 : 0.32,
                  transition: `opacity 160ms ease-out`,
                  "--i": dealIndex ?? 0,
                } as CSSProperties
              }
            >
              <div style={{ width: "calc(var(--u)*1.9)", margin: "0 auto" }}>
                {/* 1.7u is the old 32px at 1080p, so 4K scales it with the rest of the lobby. */}
                <Avatar size="calc(var(--u)*1.7)" colorHex={colorHex(p.colorId)} avatarId={p.avatarId} surface={2} />
              </div>
              <span
                style={{
                  display: "block", marginTop: "calc(var(--u)*.2)", fontSize: "calc(var(--u)*.76)", fontWeight: 600,
                  color: "rgba(242,234,217,.75)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                }}
              >
                {p.name}
              </span>
              {p.id === hostId ? (
                <span style={{ display: "block", fontSize: "calc(var(--u)*.6)", fontWeight: 700, letterSpacing: "0.1em", color: "var(--accent)" }}>
                  HOST
                </span>
              ) : null}
            </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
