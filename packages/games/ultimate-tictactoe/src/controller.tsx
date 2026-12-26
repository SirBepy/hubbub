import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { colorHex, GameEndControls, hexToRgba, MiniIdentity, useInjectedStyles, vibrate } from "@hubbub/ui";
import type { DisplayPlayer as Player } from "@hubbub/sdk";
import { usePlatform } from "@hubbub/sdk/react";
import type { BoardResult, Cell, Mark, UTTTAction, UTTTState } from "./logic.js";
import { utttLogic } from "./logic.js";

export type UTTTControllerProps = {
  state: UTTTState;
  playerId: string;
  players: Player[];
  send: (action: UTTTAction) => void;
};

const [X_COLOR_ID, O_COLOR_ID] = utttLogic.meta.identityColors ?? [3, 5];

// 46px keeps every cell button above the 44px phone-target floor no matter how narrow the
// 3-across sub-board grid gets on a 390px phone; the sub-board's own width still shrinks to
// fit its column, only its height is pinned.
const MINI_CELL_PX = 46;

const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
const POP_MS = 140;
const SHAKE_MS = 160;
const NUDGE_MS = 200;
const GLOW_FADE_MS = 200;
const CLAIM_FADE_MS = 200;

const MOTION_STYLE_ID = "uttt-controller-motion";
// Reduced motion keeps the feedback but swaps movement for a short opacity fade (or nothing, for
// the shake and nudge, which have no opacity equivalent).
const MOTION_CSS = `
@keyframes uttt-ctl-pop {
  from { transform: scale(0.85); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
@keyframes uttt-ctl-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes uttt-ctl-shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-5px); }
  75% { transform: translateX(5px); }
}
@keyframes uttt-ctl-nudge {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.05); }
}
@media (prefers-reduced-motion: reduce) {
  .uttt-ctl-pop { animation: uttt-ctl-fade 120ms ease-out both !important; }
  .uttt-ctl-shake, .uttt-ctl-nudge { animation: none !important; }
}
`;

function MiniSubBoard({
  cells,
  result,
  tappable,
  forced,
  forcedColor,
  xColor,
  oColor,
  pressedCell,
  justPlacedCell,
  justClaimed,
  nudging,
  onPress,
  onRelease,
  onCell,
  onInvalid,
}: {
  cells: Cell[];
  result: BoardResult;
  tappable: boolean;
  forced: boolean;
  forcedColor: string;
  xColor: string;
  oColor: string;
  pressedCell: number | null;
  justPlacedCell: number | null;
  justClaimed: boolean;
  nudging: boolean;
  onPress: (cell: number) => void;
  onRelease: () => void;
  onCell: (cell: number) => void;
  onInvalid: () => void;
}) {
  const dim = !result && !tappable;
  return (
    <div
      className={nudging ? "uttt-ctl-nudge" : undefined}
      style={{
        position: "relative",
        height: MINI_CELL_PX * 3 + 2,
        opacity: dim ? 0.45 : 1,
        transition: "opacity 150ms ease-out",
        animation: nudging ? `uttt-ctl-nudge ${NUDGE_MS}ms ${EASE_OUT}` : undefined,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--divider)",
          background: "var(--surface-1)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gridTemplateRows: `repeat(3, ${MINI_CELL_PX}px)`,
            gap: 1,
            background: "var(--divider)",
            width: "100%",
            height: "100%",
          }}
        >
          {cells.map((cell, c) => {
            const cellTappable = tappable && cell === null;
            const pressed = pressedCell === c;
            return (
              <button
                key={c}
                type="button"
                // aria-disabled instead of disabled: a disabled button swallows the tap, and the
                // invalid-tap feedback needs to hear it.
                aria-disabled={!cellTappable}
                onPointerDown={() => cellTappable && onPress(c)}
                onPointerUp={onRelease}
                onPointerLeave={onRelease}
                onPointerCancel={onRelease}
                onClick={() => {
                  if (!cellTappable) {
                    onInvalid();
                    return;
                  }
                  onCell(c);
                  vibrate(15);
                }}
                style={{
                  background: "var(--surface-1)",
                  border: "none",
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: cellTappable ? "pointer" : "default",
                  transform: pressed ? "scale(0.94)" : "scale(1)",
                  transition: "transform 100ms ease-out",
                }}
              >
                {cell ? (
                  <span
                    className={c === justPlacedCell ? "uttt-ctl-pop" : undefined}
                    style={{
                      font: "700 16px/1 var(--font-display)",
                      color: cell === "X" ? xColor : oColor,
                      animation: c === justPlacedCell ? `uttt-ctl-pop ${POP_MS}ms ease-out` : undefined,
                    }}
                  >
                    {cell}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {result ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: result === "draw" ? "rgba(15,16,26,.6)" : hexToRgba(result === "X" ? xColor : oColor, 0.28),
              // Starts after the claiming mark's pop so the two never overlap.
              animation: justClaimed ? `uttt-ctl-fade ${CLAIM_FADE_MS}ms ease-out ${POP_MS}ms both` : undefined,
            }}
          >
            <span style={{ font: "700 28px/1 var(--font-display)", color: result === "draw" ? "var(--text-faint)" : result === "X" ? xColor : oColor }}>
              {result === "draw" ? "–" : result}
            </span>
          </div>
        ) : null}
      </div>
      {/* Own layer with a static border and glow: the forced-board highlight fades opacity only. */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "var(--radius-sm)",
          border: `2px solid ${forcedColor}`,
          background: hexToRgba(forcedColor, 0.13),
          boxShadow: `0 0 16px ${hexToRgba(forcedColor, 0.28)}`,
          pointerEvents: "none",
          opacity: forced ? 1 : 0,
          transition: `opacity ${GLOW_FADE_MS}ms ease-out`,
        }}
      />
    </div>
  );
}

export function UTTTController({ state, playerId, players, send }: UTTTControllerProps) {
  useInjectedStyles(MOTION_STYLE_ID, MOTION_CSS);
  const platform = usePlatform();
  const mark = state.assignments[playerId];
  const opponentMark: Mark = mark === "O" ? "X" : "O";
  const yourColor = colorHex(mark === "O" ? O_COLOR_ID : X_COLOR_ID);
  const opponentColor = colorHex(opponentMark === "O" ? O_COLOR_ID : X_COLOR_ID);
  const yourTurn = !state.winner && !!mark && mark === state.turn;
  const forcedBoard = yourTurn ? state.activeBoard : null;
  // Any-board-allowed would light every open sub-board at once, over budget, so the glow
  // moves to the status chip instead; a specific forced board keeps it locally.
  const chipGlow = yourTurn && state.activeBoard === null;

  const statusLabel = !mark ? "SPECTATING" : state.winner ? "GAME OVER" : yourTurn ? "YOUR MOVE" : "THEIR TURN";

  const you = players.find((p) => p.id === playerId) ?? null;
  const opponentId = Object.keys(state.assignments).find(
    (id) => id !== playerId && state.assignments[id] === opponentMark,
  );
  const opponent = players.find((p) => p.id === opponentId) ?? null;

  // (board, cell) under a live pointer press, for the scale-down tap feedback.
  const [pressed, setPressed] = useState<{ board: number; cell: number } | null>(null);

  // Diffed against the previous boards so only the newly placed mark pops and only a newly
  // claimed board fades its wash in; a re-render never replays either. Layout effect so the
  // class is on before the first paint.
  const prevBoardsRef = useRef<Cell[][]>(state.boards);
  const prevBigRef = useRef<BoardResult[]>(state.bigBoard);
  const [lastPlaced, setLastPlaced] = useState<{ board: number; cell: number } | null>(null);
  const [justClaimed, setJustClaimed] = useState<number[]>([]);
  useLayoutEffect(() => {
    const prev = prevBoardsRef.current;
    let found: { board: number; cell: number } | null = null;
    for (let b = 0; b < state.boards.length && !found; b++) {
      for (let c = 0; c < state.boards[b].length; c++) {
        if (state.boards[b][c] !== null && prev[b]?.[c] === null) {
          found = { board: b, cell: c };
          break;
        }
      }
    }
    if (found) setLastPlaced(found);
    prevBoardsRef.current = state.boards;
  }, [state.boards]);
  useLayoutEffect(() => {
    const prev = prevBigRef.current;
    const claimed = state.bigBoard.flatMap((r, b) => (r && !prev[b] ? [b] : []));
    if (claimed.length) setJustClaimed(claimed);
    prevBigRef.current = state.bigBoard;
  }, [state.bigBoard]);

  // The turn handover is felt even when the phone is face-down on a table.
  const prevYourTurnRef = useRef(yourTurn);
  useEffect(() => {
    if (yourTurn && !prevYourTurnRef.current) vibrate(15);
    prevYourTurnRef.current = yourTurn;
  }, [yourTurn]);

  // A tap that cannot play shakes the grid; aimed at the wrong board it also pulses the forced one.
  const [shaking, setShaking] = useState(false);
  const [nudgeBoard, setNudgeBoard] = useState<number | null>(null);
  useEffect(() => {
    if (!shaking && nudgeBoard === null) return;
    const id = setTimeout(() => {
      setShaking(false);
      setNudgeBoard(null);
    }, Math.max(SHAKE_MS, NUDGE_MS) + 40);
    return () => clearTimeout(id);
  }, [shaking, nudgeBoard]);
  const onInvalidTap = (board: number) => {
    if (state.winner) return;
    setShaking(true);
    vibrate(8);
    if (yourTurn && state.activeBoard !== null && state.activeBoard !== board) setNudgeBoard(state.activeBoard);
  };

  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
      <div
        style={{
          position: "relative",
          display: "inline-flex",
          alignSelf: "flex-start",
          alignItems: "center",
          // Constant padding (cancelled by the negative margin) so the label never moves when the
          // any-board highlight comes and goes; the highlight is its own layer.
          padding: "8px 14px",
          margin: "-8px -14px",
          font: "600 11px var(--font-ui)",
          letterSpacing: "0.14em",
          color: yourTurn ? yourColor : "var(--text-muted)",
          transition: "color 150ms ease-out",
        }}
      >
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "var(--radius-md)",
            border: `2px solid ${yourColor}`,
            background: hexToRgba(yourColor, 0.13),
            boxShadow: `0 0 16px ${hexToRgba(yourColor, 0.28)}`,
            pointerEvents: "none",
            opacity: chipGlow ? 1 : 0,
            transition: "opacity 150ms ease-out",
          }}
        />
        <span style={{ position: "relative" }}>{statusLabel}</span>
      </div>

      <div
        className={shaking ? "uttt-ctl-shake" : undefined}
        data-testid="uttt-grid"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, 1fr)",
          gap: 4,
          animation: shaking ? `uttt-ctl-shake ${SHAKE_MS}ms ${EASE_OUT}` : undefined,
        }}
      >
        {state.bigBoard.map((result, b) => {
          const tappable = yourTurn && result === null && (state.activeBoard === null || state.activeBoard === b);
          return (
            <MiniSubBoard
              key={b}
              cells={state.boards[b]}
              result={result}
              tappable={tappable}
              forced={forcedBoard === b}
              forcedColor={yourColor}
              xColor={colorHex(X_COLOR_ID)}
              oColor={colorHex(O_COLOR_ID)}
              pressedCell={pressed?.board === b ? pressed.cell : null}
              justPlacedCell={lastPlaced?.board === b ? lastPlaced.cell : null}
              justClaimed={justClaimed.includes(b)}
              nudging={nudgeBoard === b}
              onInvalid={() => onInvalidTap(b)}
              onPress={(cell) => setPressed({ board: b, cell })}
              onRelease={() => setPressed(null)}
              onCell={(cell) => send({ board: b, cell })}
            />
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
