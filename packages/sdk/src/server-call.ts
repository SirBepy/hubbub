// A game's TV view cannot reach the network from inside the sandbox frame (its CSP is
// `default-src 'none'`), so anything it needs from a third party goes through the game's own
// `serve` hook, which runs in the relay. The view calls `callServer`; whoever hosts the view
// (the sandbox frame's bundle runtime, or the dev loader's in-page shell) installs the transport.

export type ServerCaller = (request: unknown) => Promise<unknown>;

let caller: ServerCaller | null = null;

/** Installed by whatever hosts a TV view. Passing null removes it. Never called from game code. */
export function setServerCaller(next: ServerCaller | null): void {
  caller = next;
}

/** Asks the running game's `serve` hook a question. Rejects when there is no answer to be had: no
 * transport (a view rendered bare in a test, or a shell too old to relay calls), a game without
 * a hook, a hook that threw or hung, or a dead connection. The caller decides what that means. */
export function callServer(request: unknown): Promise<unknown> {
  return caller ? caller(request) : Promise.reject(new Error("Server calls are not available here"));
}

/** Longer than the relay's own timeout, so a slow hook is answered "no" by the relay, not by this. */
export const SERVER_CALL_TIMEOUT_MS = 15_000;

export interface PortServerCaller {
  call: ServerCaller;
  /** The shell said it relays calls. Until then every call rejects, so a frame served by a shell
   * that predates calls never sends it a message it would treat as a broken frame. */
  enable(): void;
  /** The shell's answer to one call. An unknown id (a call that already timed out) is ignored. */
  settle(id: string, ok: boolean, result: unknown): void;
}

/** The frame-side half: numbers each call, sends it, and waits for its answer. */
export function createPortServerCaller(send: (id: string, request: unknown) => void, timeoutMs = SERVER_CALL_TIMEOUT_MS): PortServerCaller {
  let enabled = false;
  let seq = 0;
  const pending = new Map<string, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  return {
    call(request) {
      if (!enabled) return Promise.reject(new Error("Server calls are not available here"));
      return new Promise((resolve, reject) => {
        const id = String(seq++);
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("The server did not answer"));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        send(id, request);
      });
    },
    enable() {
      enabled = true;
    },
    settle(id, ok, result) {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      clearTimeout(entry.timer);
      if (ok) entry.resolve(result);
      else entry.reject(new Error("The server had no answer"));
    },
  };
}
