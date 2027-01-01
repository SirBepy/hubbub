import type { ClientMessage } from "@hubbub/protocol";

/** Longer than the relay's own call timeout, so a hook that hangs is answered by the relay. */
const CALL_TIMEOUT_MS = 15_000;
// Inside the relay's own limits (4 in flight, 10 per 10 s): a game's view is untrusted, and every
// call the relay has to refuse still counts against this TV's connection, which it closes past a
// flood. A real game asks once per round.
const MAX_OUTSTANDING = 4;
const RATE_MAX = 8;
const RATE_WINDOW_MS = 10_000;

export interface GameCalls {
  /** One question for the running game's server hook. Rejects when there is no answer. */
  call(gameId: string, request: unknown): Promise<unknown>;
  /** The relay's `gameCallResult`. One for an id that already timed out is ignored. */
  settle(callId: string, ok: boolean, result: unknown): void;
}

/** The TV's half of a game's server calls: numbers each one, sends it to the relay and matches the
 * answer back. `send` returns false when there is no live socket, so the caller hears "no" at once. */
export function createGameCalls(send: (msg: ClientMessage) => boolean, timeoutMs = CALL_TIMEOUT_MS, now: () => number = Date.now): GameCalls {
  let seq = 0;
  let recent: number[] = [];
  const pending = new Map<string, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  return {
    call(gameId, request) {
      return new Promise((resolve, reject) => {
        const t = now();
        recent = recent.filter((at) => t - at < RATE_WINDOW_MS);
        if (pending.size >= MAX_OUTSTANDING || recent.length >= RATE_MAX) {
          reject(new Error("Too many server calls"));
          return;
        }
        const callId = `c${seq++}`;
        if (!send({ t: "gameCall", callId, gameId, request })) {
          reject(new Error("Not connected to the room"));
          return;
        }
        recent.push(t);
        const timer = setTimeout(() => {
          pending.delete(callId);
          reject(new Error("The server did not answer"));
        }, timeoutMs);
        pending.set(callId, { resolve, reject, timer });
      });
    },
    settle(callId, ok, result) {
      const entry = pending.get(callId);
      if (!entry) return;
      pending.delete(callId);
      clearTimeout(entry.timer);
      if (ok) entry.resolve(result);
      else entry.reject(new Error("The server had no answer"));
    },
  };
}
