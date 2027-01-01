import { useEffect, type MutableRefObject } from "react";
import type { ClientTransport } from "@hubbub/protocol";

/** While in a room, a touch or key on this page tells the relay someone is using the phone, so
 * a player browsing menus without sending anything is not let go as idle. The transport drops
 * all but one beat per ACTIVITY_HEARTBEAT_MS, so this can fire on every press. Taps inside a
 * game's sandbox frame never reach this page: the frame reports them over the bridge (`touched`)
 * and sandbox-controller.tsx forwards each one as the same activity beat. */
export function useActivityHeartbeat(transportRef: MutableRefObject<ClientTransport | undefined>, inRoom: boolean): void {
  useEffect(() => {
    if (!inRoom) return;
    const beat = () => transportRef.current?.send({ t: "activity" });
    window.addEventListener("pointerdown", beat, { capture: true, passive: true });
    window.addEventListener("keydown", beat, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", beat, { capture: true });
      window.removeEventListener("keydown", beat, { capture: true });
    };
  }, [inRoom, transportRef]);
}
