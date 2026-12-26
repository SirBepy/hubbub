import { useEffect } from "react";
import { joinTargetFrom, loadServerChoice, sameServer, saveServerChoice } from "./server-address";

/** The Android app's native side (apps/controller-android, HubbubNativePlugin.java), reached
 * through the `window.Capacitor` global its WebView injects before any page script runs. Read off
 * the global rather than importing @capacitor/core, so the browser builds carry no Capacitor code
 * and every call here is a no-op outside the app. */
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options?: object) => Promise<unknown>;
  addListener?: (plugin: string, event: string, cb: (data: unknown) => void) => { remove: () => Promise<void> };
}

const PLUGIN = "HubbubNative";

function capacitor(): CapacitorGlobal | undefined {
  return typeof window === "undefined" ? undefined : (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isNativeApp(): boolean {
  return capacitor()?.isNativePlatform?.() === true;
}

function call(method: string, options?: object): Promise<unknown> {
  const cap = capacitor();
  if (!isNativeApp() || !cap?.nativePromise) return Promise.resolve(undefined);
  // A native failure (an old APK without the method) must never break the web app on top of it.
  return cap.nativePromise(PLUGIN, method, options).catch(() => undefined);
}

export type ControllerOrientation = "portrait" | "landscape";

/** Keeps the phone awake and holds it the way the game wants while the player is in a room, and
 * hands both back (sleep allowed, portrait) on leaving. Inert in a browser. */
export function useNativeRoomMode(inRoom: boolean, orientation: ControllerOrientation = "portrait"): void {
  useEffect(() => {
    if (!inRoom || !isNativeApp()) return;
    void call("setKeepAwake", { on: true });
    return () => void call("setKeepAwake", { on: false });
  }, [inRoom]);
  useEffect(() => {
    if (!inRoom || orientation === "portrait" || !isNativeApp()) return;
    void call("setOrientation", { mode: orientation });
    return () => void call("setOrientation", { mode: "portrait" });
  }, [inRoom, orientation]);
}

/** The join link the app was launched from, once; null after the first read or in a browser. */
export async function takeLaunchUrl(): Promise<string | null> {
  const res = (await call("takeLaunchUrl")) as { url?: unknown } | undefined;
  return typeof res?.url === "string" ? res.url : null;
}

/** Join links that arrive while the app is already open. */
export function onJoinUrl(cb: (url: string) => void): () => void {
  const cap = capacitor();
  if (!isNativeApp() || !cap?.addListener) return () => undefined;
  const handle = cap.addListener(PLUGIN, "joinUrl", (data) => {
    const url = (data as { url?: unknown } | null)?.url;
    if (typeof url === "string") cb(url);
  });
  return () => void handle.remove();
}

/** Sends the app into a room named by a link or a scanned QR, switching server first when the
 * link names a different one. Returns false when the text holds no room code.
 *
 * The switch is a reload into `/?room=CODE`: the relay and sandbox URLs are read once at startup
 * (config.ts), and the URL's room code is the existing auto-join path. */
export function openJoinTarget(raw: string, navigate: (url: string) => void = (url) => location.replace(url)): boolean {
  const target = joinTargetFrom(raw);
  if (!target) return false;
  if (target.server && !sameServer(target.server, loadServerChoice())) saveServerChoice(target.server);
  navigate(`/?room=${encodeURIComponent(target.code)}`);
  return true;
}

/** Paints the app, unless it was launched from a join link: then it reloads into that room first,
 * so the join screen never flashes past. `waitMs` only caps how long a slow native side holds back
 * the first paint. A link that answers after that still navigates, because the native side hands
 * it out once and dropping it would lose the link for good. */
export function bootNativeApp(paint: () => void, waitMs: number, navigate?: (url: string) => void): void {
  let painted = false;
  const paintOnce = () => {
    if (painted) return;
    painted = true;
    paint();
  };
  const timer = setTimeout(paintOnce, waitMs);
  void takeLaunchUrl().then((url) => {
    clearTimeout(timer);
    if (url && openJoinTarget(url, navigate)) return;
    paintOnce();
  });
}

/** Whether a scanned QR names a server other than the current one, so the caller must reload into
 * the room instead of just filling in the code. */
export function scanNeedsServerSwitch(raw: string): boolean {
  const server = joinTargetFrom(raw)?.server;
  return !!server && isNativeApp() && !sameServer(server, loadServerChoice());
}
