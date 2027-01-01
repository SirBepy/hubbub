import { useCallback, useEffect, useState } from "react";

/** A press that is waiting on an answer. `begin()` flips it on in the tap's own render, so a button
 * reads as pressed before any round trip. It settles when `settleKey` changes (the answer arrived:
 * a new phase, an error) or after `maxMs`, which only frees the button if the answer was lost with
 * the socket. Pass a constant key for a press only the timer settles. */
export function usePendingPress(settleKey: string, maxMs: number): [pending: boolean, begin: () => void] {
  const [pending, setPending] = useState(false);
  useEffect(() => setPending(false), [settleKey]);
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setPending(false), maxMs);
    return () => clearTimeout(t);
  }, [pending, maxMs]);
  const begin = useCallback(() => setPending(true), []);
  return [pending, begin];
}
