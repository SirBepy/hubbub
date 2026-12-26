// The HTTP edge both relays put in front of a room: apps/server (Node, LAN and the desktop host)
// and apps/worker (Cloudflare). Runtime-agnostic, so neither app keeps its own copy.

/** The room code in a `/room/:code` path (query string already stripped), or null. A malformed
 * percent-escape is "no code", never a thrown URIError: on the Node relay this runs inside an
 * http `upgrade` listener, where a throw is an uncaught exception that ends the process. */
export function roomCodeFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/room\/([^/]+)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}
