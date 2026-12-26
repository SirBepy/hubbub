import { KeyArt, gameKeyArtHexes } from "./KeyArt";
import { useInjectedStyles } from "./motion";

/** Transform-only, so it costs nothing on a weak TV; the long hold is the only time it runs.
 * Reduced motion keeps the art still. */
const BREATHE_CSS = `
@keyframes hb-loading-breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.02); } }
.hb-loading-breathe { animation: hb-loading-breathe 2.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .hb-loading-breathe { animation: none; } }
`;

export type GameLoadingScreenProps = {
  gameName: string;
  /** The game's identity hue index, same value the lobby card uses, so the art carries over. */
  identityColors?: number[];
  category?: string;
};

/** Shown while a game's chunk downloads. The key art is the only lit element: this is a
 * waiting beat, not a second lobby. */
export function GameLoadingScreen({ gameName, identityColors, category }: GameLoadingScreenProps) {
  useInjectedStyles("hb-loading-breathe", BREATHE_CSS);
  return (
    <div
      className="hb-anim-enter"
      style={{
        flex: 1,
        minHeight: 0,
        width: "100%",
        background: "var(--surface-0)",
        color: "var(--text-primary)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "calc(var(--u)*1.6)",
        animation: "hb-fade-in 220ms ease-out 1 both",
      }}
    >
      <div className="hb-loading-breathe">
      <KeyArt
        pairHexes={gameKeyArtHexes(identityColors)}
        title={gameName}
        style={{
          width: "calc(var(--u)*17)",
          height: "calc(var(--u)*17)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "0 0 calc(var(--u)*4) rgba(0,0,0,.55)",
        }}
      />
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "calc(var(--u)*.5)" }}>
        <div style={{ fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*3)", lineHeight: 1.05 }}>
          {gameName}
        </div>
        {category ? (
          <div
            style={{
              fontSize: "calc(var(--u)*1.15)",
              fontWeight: 600,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              color: "var(--text-faint)",
            }}
          >
            {category}
          </div>
        ) : null}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "calc(var(--u)*.8)" }}>
        <span
          className="hb-anim-spin"
          style={{
            width: "calc(var(--u)*1.5)",
            height: "calc(var(--u)*1.5)",
            borderRadius: "50%",
            border: "calc(var(--u)*.18) solid var(--divider-heavy)",
            borderTopColor: "var(--accent)",
            animation: "hb-spin 760ms linear infinite",
          }}
        />
        <span style={{ fontSize: "calc(var(--u)*1.3)", fontWeight: 500, color: "var(--text-secondary)" }}>
          Loading
        </span>
      </div>
    </div>
  );
}
