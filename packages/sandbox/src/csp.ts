// Verified live 2026-09-04 by fetching api.deezer.com and itunes.apple.com and reading the
// returned URLs; the 2026-08-08 record listed the Deezer preview host as UNVERIFIED.
// Previews come from cdnt-preview.dzcdn.net, album art from cdn-images.dzcdn.net.
const MEDIA_HOSTS = ["https://cdnt-preview.dzcdn.net", "https://audio-ssl.itunes.apple.com"];
const IMAGE_HOSTS = ["https://cdn-images.dzcdn.net"];

/** The Android app's shell origin: its WebView serves the bundled controller from
 * http://localhost (apps/controller-android/capacitor.config.json, androidScheme "http"). Every
 * sandbox origin lists it as a frame ancestor, or no game could load inside the app. Allowing it
 * exposes nothing: the frame holds only public game code and talks to whoever framed it. */
export const NATIVE_APP_ORIGIN = "http://localhost";

export interface CspOrigins {
  /** The shell(s) allowed to frame this document. Pins `frame-ancestors`. A list for the desktop
   * host, whose TV and phones load the shell from two different origins. */
  shellOrigin: string | readonly string[];
  /** Dev-only sockets (Vite's HMR). Production grants none: game code never needs the network,
   * because setup() runs in the relay and the frame talks to the shell over postMessage, so a
   * grant (the relay above all) would only serve a malicious bundle opening sockets and creating
   * or joining rooms from every TV and phone it runs on. */
  connectOrigins?: string[];
}

/** The full directive list from the 2026-08-08 record, section 2.3. `img-src`, `media-src` and
 * `form-action` are load-bearing, not belt-and-braces: without them CSP misses the exfiltration
 * and phishing channels that never touch fetch, an `<img src>` beacon and a `<form action>`
 * submit. `sandbox allow-scripts` as a RESPONSE header re-applies it when loaded top-level. */
export function frameCsp(o: CspOrigins): string {
  const connect = ["'self'", ...(o.connectOrigins ?? [])].join(" ");
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${IMAGE_HOSTS.join(" ")}`,
    `media-src 'self' blob: ${MEDIA_HOSTS.join(" ")}`,
    // data: because a game ships its own face base64-inlined in its single bundle (a bundle has
    // no second URL to fetch a font file from); a font parser is not an exfiltration channel.
    "font-src 'self' data:",
    `connect-src ${connect}`,
    "frame-src 'none'",
    "child-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    `frame-ancestors ${typeof o.shellOrigin === "string" ? o.shellOrigin : o.shellOrigin.join(" ")}`,
    "sandbox allow-scripts",
  ].join("; ");
}

/** `nosniff` plus a fixed JS content type is what stops a bundle being reinterpreted. */
export const BUNDLE_HEADERS: Record<string, string> = {
  "Content-Type": "text/javascript; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  // The frame has an opaque origin (no `allow-same-origin`), so its module imports are CORS
  // requests sending `Origin: null` and fail without this. Safe to open: approved bundles are
  // world-readable by design and carry nothing user-specific.
  "Access-Control-Allow-Origin": "*",
  // Content-addressed keys: the bytes at a hash never change, so nothing here goes stale.
  "Cache-Control": "public, max-age=31536000, immutable",
};

// Policy headers only, no Content-Type: the dev server applies this to every response on the
// origin (JS, CSS, assets), not just the frame document, so a fixed Content-Type here would
// mislabel everything else Vite serves.
export const FRAME_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export const FRAME_DOC_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  ...FRAME_SECURITY_HEADERS,
};

/** The shell (the TV and phone app) embeds untrusted game frames and keeps reconnect and screen
 * tokens in storage, so it pins where every kind of resource comes from, what it may frame and who
 * may frame it. `connectOrigins` is for a shell whose relay is not its own origin: the desktop
 * host's TV creates rooms with a cross-origin http fetch to the relay's port, and phones open a
 * ws to it. The cloud shell needs none, the relay being its own origin. */
export function shellCsp(o: { frameOrigins: readonly string[]; connectOrigins?: readonly string[] }): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    // React writes inline style attributes, which only 'unsafe-inline' allows; scripts stay pinned.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    // ws: and wss: spelled out because older Safari does not count 'self' as the same-host socket.
    `connect-src ${["'self'", "ws:", "wss:", ...(o.connectOrigins ?? [])].join(" ")}`,
    "object-src 'none'",
    "base-uri 'none'",
    `frame-src ${o.frameOrigins.length ? o.frameOrigins.join(" ") : "'none'"}`,
    "frame-ancestors 'none'",
  ].join("; ");
}

export const SHELL_SECURITY_HEADERS: Record<string, string> = {
  ...FRAME_SECURITY_HEADERS,
  // frame-ancestors' fallback for browsers that predate it.
  "X-Frame-Options": "DENY",
};
