import { lazy, Suspense, useState, type CSSProperties } from "react";
import {
  decideInitialRole,
  getRoomCodeFromSearch,
  getStoredRoleOverride,
  setStoredRoleOverride,
  type Role,
} from "./role";
import { loadRole } from "./load-role";
import { isNativeApp } from "@hubbub/controller/native";

// Each device runs one role, so each role's tree is its own chunk: a phone never downloads the
// TV's lobby, QR and sandbox code, and the TV never downloads the controller's.
const ScreenApp = lazy(() => loadRole(() => import("@hubbub/screen")).then((m) => ({ default: m.App })));
const ControllerEntry = lazy(() => loadRole(() => import("./controller-entry")).then((m) => ({ default: m.ControllerEntry })));

const roomCode = getRoomCodeFromSearch(location.search);

export function App() {
  // The Android app is only ever a controller: it has no TV mode to fall into or switch to.
  const [role, setRole] = useState<Role>(() =>
    isNativeApp()
      ? "controller"
      : decideInitialRole({
          roomCode,
          storedOverride: getStoredRoleOverride(),
          coarsePointer: matchMedia("(pointer: coarse)").matches,
          viewportWidth: window.innerWidth,
        }),
  );

  function switchRole() {
    const next: Role = role === "screen" ? "controller" : "screen";
    setStoredRoleOverride(next);
    setRole(next);
  }

  // key remounts the whole role tree, so the old role's effects (websocket, timers)
  // tear down cleanly instead of leaking into the new role. The null fallback shows the body's
  // own dark surface while a chunk loads, so there is no flash of anything else.
  return (
    <Suspense fallback={null}>
      {role === "screen" ? (
        <ScreenApp
          key="screen"
          preplayCorner={
            <button type="button" onClick={switchRole} style={switcherStyle}>
              Join instead
            </button>
          }
        />
      ) : (
        <ControllerEntry key="controller" roomCode={roomCode} onHostInstead={switchRole} />
      )}
    </Suspense>
  );
}

// Mirrors join.tsx's "Host instead": plain muted text, no fill/border/glow.
// Corner-anchored, not centred, since nothing on the hero anchors it like the phone's CTA does.
// Sits one 44px control above the corner: TVStage's settings gear owns the corner itself. Rendered
// inside the TV's hero and lobby only (see ScreenApp's preplayCorner), never over a game.
const switcherStyle: CSSProperties = {
  position: "absolute",
  bottom: "calc(var(--u) * 1.6 + 44px)",
  right: "calc(var(--u) * 1)",
  zIndex: 9999,
  background: "none",
  border: "none",
  padding: "calc(var(--u) * .55) calc(var(--u) * .85)",
  font: "500 calc(var(--u) * .85) var(--font-ui)",
  color: "var(--text-muted)",
  cursor: "pointer",
};
