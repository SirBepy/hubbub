import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { colorHex, GameEndControls, hexToRgba, MiniIdentity, useInjectedStyles, vibrate } from "@hubbub/ui";
import type { DisplayPlayer as Player } from "@hubbub/sdk";
import { usePlatform } from "@hubbub/sdk/react";
import type { Cell, Mark, TTTAction, TTTState } from "./logic.js";
import { tttLogic } from "./logic.js";

export type TTTControllerProps = {
  state: TTTState;
  playerId: string;
  players: Player[];
  send: (action: TTTAction) => void;
};

const [X_COLOR_ID, O_COLOR_ID] = tttLogic.meta.identityColors ?? [1, 0];

const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
const POP_MS = 140;
const SHAKE_MS = 160;

const MOTION_STYLE_ID = "ttt-controller-motion";
// Reduced motion keeps the feedback but swaps movement for a short opacity fade (or nothing, for
// the shake, which has no opacity equivalent).
const MOTION_CSS = `
@keyframes ttt-ctl-pop {
  from { transform: scale(0.85); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
@keyframes ttt-ctl-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ttt-ctl-shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-6px); }
  75% { transform: translateX(6px); }
}
@media (prefers-reduced-motion: reduce) {
  .ttt-ctl-pop { animation: ttt-ctl-fade 120ms ease-out both !important; }
  .ttt-ctl-shake { animation: none !important; }
}
`;

export function TTTController({ state, playerId, players, send }: TTTControllerProps) {
  useInjectedStyles(MOTION_STYLE_ID, MOTION_CSS);
  const platform = usePlatform();
  const mark = state.assignments[playerId];
  const opponentMark: Mark = mark === "O" ? "X" : "O";
  const yourColor = colorHex(mark === "O" ? O_COLOR_ID : X_COLOR_ID);
  const opponentColor = colorHex(opponentMark === "O" ? O_COLOR_ID : X_COLOR_ID);
  const yourTurn = !state.winner && !!mark && mark === state.turn;

  const statusLabel = !mark ? "SPECTATING" : state.winner ? "GAME OVER" : yourTurn ? "YOUR MOVE" : "THEIR TURN";

  const you = players.find((p) => p.id === playerId) ?? null;
  const opponentId = Object.keys(state.assignments).find(
    (id) => id !== playerId && state.assignments[id] === opponentMark,
  );
  const opponent = players.find((p) => p.id === opponentId) ?? null;

  // Which cell is under a live pointer press, for the scale-down tap feedback.
  const [pressedCell, setPressedCell] = useState<number | null>(null);

  // Diffed against the previous board so only the newly placed mark pops; a plain re-render (or a
  // late join onto a part-filled board) never replays it. A layout effect keeps the class on the
  // mark's first paint.
  const prevBoardRef = useRef<Cell[]>(state.board);
  const [lastPlaced, setLastPlaced] = useState<number | null>(null);
  useLayoutEffect(() => {
    const prev = prevBoardRef.current;
    const placedAt = state.board.findIndex((cell, i) => cell !== null && prev[i] === null);
    if (placedAt !== -1) setLastPlaced(placedAt);
    prevBoardRef.current = state.board;
  }, [state.board]);

  // The turn handover is felt even when the phone is face-down on a table.
  const prevYourTurnRef = useRef(yourTurn);
  useEffect(() => {
    if (yourTurn && !prevYourTurnRef.current) vibrate(15);
    prevYourTurnRef.current = yourTurn;
  }, [yourTurn]);

  // A tap that cannot play shakes the grid so it never reads as a dead screen.
  const [shaking, setShaking] = useState(false);
  useEffect(() => {
    if (!shaking) return;
    const id = setTimeout(() => setShaking(false), SHAKE_MS + 40);
    return () => clearTimeout(id);
  }, [shaking]);

  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
      <div
        style={{
          font: "600 11px var(--font-ui)",
          letterSpacing: "0.14em",
          color: yourTurn ? yourColor : "var(--text-muted)",
          transition: "color 150ms ease-out",
        }}
      >
        {statusLabel}
      </div>

      <div
        className={shaking ? "ttt-ctl-shake" : undefined}
        data-testid="ttt-grid"
        style={{
          position: "relative",
          display: "grid",
          gridTemplateColumns: "repeat(3, 1fr)",
          gap: 8,
          borderRadius: "var(--radius-md)",
          // Constant border and padding so the cells never shift when the turn highlight comes
          // and goes; the highlight lives on its own layer below.
          border: "2px solid transparent",
          padding: 7,
          animation: shaking ? `ttt-ctl-shake ${SHAKE_MS}ms ${EASE_OUT}` : undefined,
        }}
      >
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: -2,
            borderRadius: "var(--radius-md)",
            border: `2px solid ${yourColor}`,
            boxShadow: `0 0 18px ${hexToRgba(yourColor, 0.28)}`,
            pointerEvents: "none",
            opacity: yourTurn ? 1 : 0,
            transition: "opacity 150ms ease-out",
          }}
        />
        {state.board.map((cell, i) => {
          const tappable = yourTurn && cell === null;
          const pressed = pressedCell === i;
          return (
            <button
              key={i}
              type="button"
              // aria-disabled instead of disabled: a disabled button swallows the tap, and the
              // invalid-tap shake needs to hear it.
              aria-disabled={!tappable}
              onPointerDown={() => tappable && setPressedCell(i)}
              onPointerUp={() => setPressedCell(null)}
              onPointerLeave={() => setPressedCell(null)}
              onPointerCancel={() => setPressedCell(null)}
              onClick={() => {
                if (!tappable) {
                  if (!state.winner) {
                    setShaking(true);
                    vibrate(8);
                  }
                  return;
                }
                send({ cell: i });
                vibrate(15);
              }}
              style={{
                aspectRatio: "1",
                minWidth: 88,
                minHeight: 88,
                background: "var(--surface-1)",
                borderRadius: "var(--radius-md)",
                border: tappable ? `1px solid ${hexToRgba(yourColor, 0.4)}` : "1px solid var(--divider)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: tappable ? "pointer" : "default",
                transform: pressed ? "scale(0.94)" : "scale(1)",
                transition: "border-color 150ms ease-out, transform 100ms ease-out",
              }}
            >
              {cell ? (
                <span
                  className={i === lastPlaced ? "ttt-ctl-pop" : undefined}
                  style={{
                    font: "700 56px/1 var(--font-display)",
                    color: cell === "X" ? colorHex(X_COLOR_ID) : colorHex(O_COLOR_ID),
                    animation: i === lastPlaced ? `ttt-ctl-pop ${POP_MS}ms ease-out` : undefined,
                  }}
                >
                  {cell}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <MiniIdentity player={you} mark={mark ?? "X"} roleColor={yourColor} emphasized={yourTurn} />
        <span style={{ font: "600 12px var(--font-ui)", color: "var(--text-faint)" }}>VS</span>
        <MiniIdentity
          player={opponent}
          mark={opponentMark}
          roleColor={opponentColor}
          emphasized={!yourTurn && !state.winner && !!opponent}
        />
      </div>

      {state.winner ? (
        <GameEndControls
          isHost={platform.isHost}
          rematchPending={platform.rematchPending}
          onRematch={platform.rematch}
          onReturnToLobby={platform.returnToLobby}
        />
      ) : null}
    </div>
  );
}
