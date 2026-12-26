// The TV's "Show debug games" setting. localStorage, not sessionStorage like screen-session.ts:
// it is a preference of this TV that should outlive the tab, and there are no accounts to hold it.
// The storage is passed as a getter because merely reading `localStorage` can throw (privacy
// modes, an opaque origin); a setting must never break the screen, so every failure reads as off.
const KEY = "hubbub:show-debug-games";

export function loadShowDebugGames(storage: () => Storage): boolean {
  try {
    return storage().getItem(KEY) === "on";
  } catch {
    return false;
  }
}

export function saveShowDebugGames(storage: () => Storage, on: boolean): void {
  try {
    if (on) storage().setItem(KEY, "on");
    else storage().removeItem(KEY);
  } catch {
    // Unwritable storage: the setting still applies to this room, it just will not outlive it.
  }
}
