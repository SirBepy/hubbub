import { useEffect } from "react";

type Sentinel = { release(): Promise<void> };
type WakeLockApi = { request(type: "screen"): Promise<Sentinel> };

/** Keeps the TV from dimming or sleeping mid-game. The browser drops the lock whenever the tab is
 * hidden, so it is asked for again each time the page is visible. `navigator.wakeLock` exists only
 * in a secure context, so plain-HTTP LAN gets nothing here, and a refusal (battery saver, a
 * permissions policy) is ignored: the game runs exactly as before, the display just may sleep. */
export function useScreenWakeLock(): void {
  useEffect(() => {
    const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    if (!api) return;
    let disposed = false;
    let sentinel: Sentinel | null = null;

    const acquire = () => {
      api.request("screen").then(
        (s) => {
          // A request still in flight at unmount must not leave a lock nobody will release.
          if (disposed) {
            void s.release().catch(() => {});
            return;
          }
          // A visible-again event while still holding one would otherwise strand the older lock.
          const prev = sentinel;
          sentinel = s;
          void prev?.release().catch(() => {});
        },
        () => {},
      );
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") acquire();
    };

    acquire();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release().catch(() => {});
    };
  }, []);
}
