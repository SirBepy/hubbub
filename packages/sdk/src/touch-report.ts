import { ACTIVITY_HEARTBEAT_MS } from "@hubbub/protocol";

/** Calls `report` for a touch or key press on `target`, at most once per ACTIVITY_HEARTBEAT_MS.
 * The throttle lives here, in the frame, so an untrusted game cannot be made to flood the bridge
 * by the platform's own listener; the shell forwards each report as one relay activity beat.
 * Returns the function that stops listening. Input only, never a timer: an untouched phone must
 * still go idle. */
export function reportTouches(target: EventTarget, report: () => void, now: () => number = Date.now): () => void {
  let lastAt = Number.NEGATIVE_INFINITY;
  const onInput = () => {
    const at = now();
    if (at - lastAt < ACTIVITY_HEARTBEAT_MS) return;
    lastAt = at;
    report();
  };
  const opts = { capture: true, passive: true } as const;
  target.addEventListener("pointerdown", onInput, opts);
  target.addEventListener("keydown", onInput, opts);
  return () => {
    target.removeEventListener("pointerdown", onInput, opts);
    target.removeEventListener("keydown", onInput, opts);
  };
}
