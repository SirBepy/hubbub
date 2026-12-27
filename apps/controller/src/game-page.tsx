import type { CSSProperties, ReactNode } from "react";

/** The phone's in-game page: identity header, then a scrolling body holding the end-of-game
 * scoreboard (when there is one) above the game itself. Its own module so the phone-scroll e2e
 * harness mounts the exact layout the app ships. */
export function GamePage({ header, scoreboard, children }: { header: ReactNode; scoreboard?: ReactNode; children: ReactNode }) {
  return (
    <main style={gamePage}>
      {header}
      <div style={gameBody}>
        {/* Before the game's own end view, not after: a game's controller fills the body, so a
            scoreboard appended below it lands off-screen on a phone nobody scrolls. */}
        {scoreboard}
        <div style={gameStage}>{children}</div>
      </div>
    </main>
  );
}

const gamePage: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  height: "100dvh",
  background: "var(--surface-0)",
  color: "var(--text-primary)",
};
const gameBody: CSSProperties = { flex: 1, minHeight: 0, overflowY: "auto", padding: "0 16px", display: "flex", flexDirection: "column" };
// The game gets the height the scoreboard leaves, so a view sized to 100% (its own end buttons
// pinned at the bottom) fits instead of overflowing the body.
const gameStage: CSSProperties = { position: "relative", flex: 1, minHeight: 0 };
