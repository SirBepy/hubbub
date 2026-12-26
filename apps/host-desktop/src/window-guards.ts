// The slices of Electron's WebContents and Session this file touches, so the guards can be tested
// in Node without Electron.
export interface GuardedContents {
  setWindowOpenHandler(handler: (details: { url: string }) => { action: "deny" }): void;
  on(event: "will-navigate" | "will-redirect", listener: (event: { preventDefault(): void }, url: string) => void): void;
}
export interface GuardedSession {
  setPermissionRequestHandler(
    handler: (webContents: unknown, permission: string, callback: (granted: boolean) => void) => void,
  ): void;
}

// The TV asks for nothing else (no camera, mic, clipboard or notifications), and Electron grants
// every permission request when no handler is set.
const ALLOWED_PERMISSIONS = new Set(["fullscreen"]);

/** Locks the TV window to the screen app: no new windows, no navigating or redirecting it to
 * another origin, no permission it does not use. The game iframe's own sandbox already blocks
 * most of this; these hold even if a page inside the window misbehaves. */
export function installWindowGuards(contents: GuardedContents, session: GuardedSession, screenOrigin: string): void {
  const home = new URL(screenOrigin).origin;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  const stayHome = (event: { preventDefault(): void }, url: string) => {
    let origin: string | null = null;
    try {
      origin = new URL(url).origin;
    } catch {
      /* unparseable: treated as foreign */
    }
    if (origin !== home) event.preventDefault();
  };
  contents.on("will-navigate", stayHome);
  contents.on("will-redirect", stayHome);
  session.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
}
