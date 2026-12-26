import { describe, it, expect } from "vitest";
import { installWindowGuards, type GuardedContents, type GuardedSession } from "./window-guards.js";

function fakes() {
  const listeners: Record<string, (e: { preventDefault(): void }, url: string) => void> = {};
  let openHandler: ((d: { url: string }) => { action: string }) | undefined;
  let permissionHandler: ((wc: unknown, permission: string, cb: (ok: boolean) => void) => void) | undefined;
  const contents: GuardedContents = {
    setWindowOpenHandler: (h) => { openHandler = h; },
    on: (event, h) => { listeners[event] = h; },
  };
  const session: GuardedSession = { setPermissionRequestHandler: (h) => { permissionHandler = h as typeof permissionHandler; } };
  const navigate = (event: string, url: string) => {
    let prevented = false;
    listeners[event]!({ preventDefault: () => { prevented = true; } }, url);
    return prevented;
  };
  const ask = (permission: string) => {
    let granted: boolean | undefined;
    permissionHandler!({}, permission, (ok) => { granted = ok; });
    return granted;
  };
  return { contents, session, open: (url: string) => openHandler!({ url }).action, navigate, ask };
}

describe("installWindowGuards", () => {
  const screen = "http://127.0.0.1:7781";

  it("denies every window.open, so a page can never spawn a second window", () => {
    const f = fakes();
    installWindowGuards(f.contents, f.session, screen);
    expect(f.open("https://evil.example")).toBe("deny");
    expect(f.open(`${screen}/x`)).toBe("deny");
  });

  it("keeps the TV window on the screen origin", () => {
    const f = fakes();
    installWindowGuards(f.contents, f.session, screen);
    expect(f.navigate("will-navigate", `${screen}/?room=ABCD`)).toBe(false);
    expect(f.navigate("will-navigate", "https://evil.example/")).toBe(true);
    expect(f.navigate("will-navigate", "http://127.0.0.1:5176/frame.html")).toBe(true);
    expect(f.navigate("will-redirect", "file:///C:/Windows/")).toBe(true);
  });

  it("grants no permission the TV does not use", () => {
    const f = fakes();
    installWindowGuards(f.contents, f.session, screen);
    for (const p of ["media", "geolocation", "notifications", "openExternal", "clipboard-read", "display-capture", "unknown"]) {
      expect(f.ask(p)).toBe(false);
    }
    expect(f.ask("fullscreen")).toBe(true);
  });
});
