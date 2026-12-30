import { useCallback, useEffect, useState } from "react";

/** Just past the relay's SETUP_TIMEOUT_MS (20s): the relay always answers a start, with a launch
 * or an error. This only frees the button if that answer was lost with the socket. */
export const START_PENDING_MAX_MS = 25_000;

/** A Start press that is waiting on the relay. `begin()` flips it on in the tap's own render, so the
 * button reads as pressed before any round trip. It settles when `settleKey` changes (the room
 * changed phase, or the relay answered with an error) or after START_PENDING_MAX_MS. */
export function useStartPending(settleKey: string): [pending: boolean, begin: () => void] {
  const [pending, setPending] = useState(false);
  useEffect(() => setPending(false), [settleKey]);
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setPending(false), START_PENDING_MAX_MS);
    return () => clearTimeout(t);
  }, [pending]);
  const begin = useCallback(() => setPending(true), []);
  return [pending, begin];
}
