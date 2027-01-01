import { GameInstance } from "./runtime.js";
import type { GameLogic, PlayerInfo } from "./types.js";

export interface GameAuthority {
  /** Constructs a fresh GameInstance (calls the logic's init()) and reports its initial state. */
  launch(logic: GameLogic<any, any>, players: PlayerInfo[], setupData: unknown, now: number): void;
  /** Applies a forwarded action; no-ops (no onState call) if the action fails schema validation. */
  action(playerId: string, payload: unknown, now: number): void;
  /** Forwards a roster change to the live instance's onPlayersChanged and broadcasts the result. */
  playersChanged(players: PlayerInfo[]): void;
  /** Drops the current instance and cancels its pending timeout. */
  reset(): void;
}

/** Screen-authoritative reducer driver (design spec Phase B, "Authority"): owns the
 * GameInstance and its own timeout scheduling via nextDeadline/checkTimeout, reporting every
 * resulting state through onState. Transport-agnostic - callers (apps/screen, server tests
 * standing in for a screen) decide how to relay onState's payload over the wire. */
// Floor for the re-arm delay: a deadline at or before now (stale, or a game that never
// clears it in onTimeout) must not collapse to a 0ms setTimeout, which recurses
// synchronously and pins the host's main thread. One frame at 60fps is the floor.
export const MIN_TIMER_MS = 16;

/** Shared floor arithmetic for both the in-process authority (below) and the sandbox's
 * out-of-process authority (`packages/sandbox/src/shell.ts`), which schedules off an untrusted
 * bundle's deadline instead of a local instance's. `now` is a parameter, not `Date.now()` inside,
 * so the same call is testable without faking the clock. */
export function floorDelay(at: number, now: number): number {
  return Math.max(MIN_TIMER_MS, at - now);
}

// ~30 pushes/s: a quarter of the relay's 120/s gameStatePush budget (packages/relay/src/room.ts),
// which silently drops whatever lands past it - including a round's final state. One window of
// added delay to the phones is invisible next to the network hop it rides on.
export const STATE_PUSH_INTERVAL_MS = 33;

export interface StateCoalescer {
  /** Sends at once when no window is open or the game changed; otherwise holds it, latest wins. */
  push(gameId: string, state: unknown, priv?: Record<string, unknown>): void;
  /** Sends the held state now. For the moments a phone must not wait: a result just landed. */
  flush(): void;
  /** Drops the held state: its game is over or superseded, so nobody should receive it. */
  cancel(): void;
  /** Sends the newest state again, for a socket that reopened: pushes made while it was down
   * went nowhere, and the relay only replays the last one it saw. Never advances the game. */
  resend(): void;
}

/** Leading-and-trailing throttle for the screen's state pushes. A burst (a tap-race mash, a 60fps
 * tick) collapses to one push per window carrying the newest state; a lone move in a turn-based
 * game goes out immediately, so they pay no added latency. */
export function createStateCoalescer(
  send: (gameId: string, state: unknown, priv?: Record<string, unknown>) => void,
  intervalMs = STATE_PUSH_INTERVAL_MS,
): StateCoalescer {
  // The private map travels with the state it was derived from, so a held push never pairs a
  // new state with an old player's private entry.
  let held: { gameId: string; state: unknown; priv?: Record<string, unknown> } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sentGameId: string | null = null;
  // The newest state handed to push(), sent or held, so resend() has something to send.
  let latest: { gameId: string; state: unknown; priv?: Record<string, unknown> } | null = null;

  function sendNow(gameId: string, state: unknown, priv?: Record<string, unknown>) {
    sentGameId = gameId;
    send(gameId, state, priv);
    timer = setTimeout(() => {
      timer = null;
      if (!held) return;
      const next = held;
      held = null;
      sendNow(next.gameId, next.state, next.priv);
    }, intervalMs);
  }

  function cancel() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    held = null;
    sentGameId = null;
    latest = null;
  }

  function flush() {
    if (!held) return;
    const next = held;
    held = null;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    sendNow(next.gameId, next.state, next.priv);
  }

  return {
    push(gameId, state, priv) {
      if (gameId !== sentGameId) {
        cancel();
        latest = { gameId, state, priv };
        sendNow(gameId, state, priv);
      } else if (timer === null) {
        latest = { gameId, state, priv };
        sendNow(gameId, state, priv);
      } else {
        latest = { gameId, state, priv };
        held = { gameId, state, priv };
      }
    },
    resend() {
      if (held) return flush();
      if (!latest) return;
      if (timer !== null) { clearTimeout(timer); timer = null; }
      sendNow(latest.gameId, latest.state, latest.priv);
    },
    flush,
    cancel,
  };
}

export function createGameAuthority(onState: (state: unknown) => void): GameAuthority {
  let inst: GameInstance<any, any> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
  }
  function scheduleTimer() {
    clearTimer();
    const deadline = inst?.nextDeadline();
    if (deadline === null || deadline === undefined) return;
    timer = setTimeout(() => {
      if (inst?.checkTimeout(Date.now())) onState(inst.get());
      scheduleTimer();
    }, floorDelay(deadline, Date.now()));
  }

  return {
    launch(logic, players, setupData, now) {
      clearTimer();
      inst = new GameInstance(logic, players, setupData, now);
      onState(inst.get());
      scheduleTimer();
    },
    action(playerId, payload, now) {
      if (!inst?.applyAction(playerId, payload, now)) return;
      onState(inst.get());
      scheduleTimer();
    },
    playersChanged(players) {
      if (!inst) return;
      inst.playersChanged(players);
      onState(inst.get());
      scheduleTimer();
    },
    reset() {
      clearTimer();
      inst = null;
    },
  };
}
