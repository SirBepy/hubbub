import { useEffect, useRef } from "react";

// Sub-screens reached from the lobby footer or the fullscreen menu. Share/PassRemote/
// HowToPlay/About all drill down from the menu, so their back caret returns to it.
export type PhoneView = "search" | "menu" | "share" | "howToPlay" | "about" | "passRemote" | "removePlayer" | null;

export type BackStep =
  | { kind: "closeSettings" }
  | { kind: "view"; to: PhoneView }
  | { kind: "cancelConfig" };

/** What one press of back undoes, from the topmost screen down; null when the phone is already on
 * its base screen (lobby, running game), where back must do nothing rather than leave. Mirrors the
 * render order in App: settings paints over everything, then the menu tree, then the config page. */
export function backStep(s: { settingsOpen: boolean; phoneView: PhoneView; configuringAsHost: boolean }): BackStep | null {
  if (s.settingsOpen) return { kind: "closeSettings" };
  if (s.phoneView === "menu" || s.phoneView === "search") return { kind: "view", to: null };
  if (s.phoneView) return { kind: "view", to: "menu" };
  if (s.configuringAsHost) return { kind: "cancelConfig" };
  return null;
}

/** Makes the hardware/gesture back button and the browser's back step through the app's own
 * screens instead of leaving it. The Android app's WebView turns a back press into history.back()
 * while it can go back, so a history entry is all both platforms need.
 *
 * `trap` keeps a spare history entry under the page for as long as it is true (in a room), so back
 * can never run out of entries and leave the game; each press runs `close` (undo the top screen,
 * or nothing on the base screen) and re-arms the entry. With `trap` false the entry exists only
 * while `close` does (a settings page on the join screen), and is taken back out when it goes. */
export function useBackNavigation(trap: boolean, close: (() => void) | null): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  const trapRef = useRef(trap);
  trapRef.current = trap;
  const armed = useRef(false);
  // history.back() from the effect below fires a popstate that is ours to swallow, not a user press.
  const swallow = useRef(false);
  // active turned true again while our history.back() was still queued: pushing now would stack a
  // second entry above the one that back() is about to pop, so the push waits for its popstate.
  const rearmAfterSwallow = useRef(false);
  const active = trap || close !== null;

  useEffect(() => {
    if (active && !armed.current) {
      if (swallow.current) {
        rearmAfterSwallow.current = true;
      } else {
        history.pushState({ hubbubBack: true }, "");
        armed.current = true;
      }
    } else if (!active && rearmAfterSwallow.current) {
      rearmAfterSwallow.current = false;
    } else if (!active && armed.current) {
      armed.current = false;
      swallow.current = true;
      history.back();
    }
  }, [active]);

  useEffect(() => {
    const onPop = () => {
      if (swallow.current) {
        swallow.current = false;
        if (rearmAfterSwallow.current) {
          rearmAfterSwallow.current = false;
          history.pushState({ hubbubBack: true }, "");
          armed.current = true;
        }
        return;
      }
      if (!armed.current) return;
      armed.current = false;
      closeRef.current?.();
      if (trapRef.current) {
        history.pushState({ hubbubBack: true }, "");
        armed.current = true;
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
}
