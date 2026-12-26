import { localStore, safeGet, safeSet } from "@hubbub/ui";
import { parseJoinCode } from "./qr-code";

/** Which Hubbub the Android app talks to. A browser never needs this: it reaches the relay on the
 * origin it was served from. The app is served from its own APK, so the player says where. */
export type ServerChoice = { kind: "cloud" } | { kind: "lan"; host: string };

export const CLOUD: ServerChoice = { kind: "cloud" };
export const CLOUD_HOST = "hubbub.sirbepy.dev";
const CLOUD_SANDBOX_ORIGIN = "https://hubbub-games.sirbepy.dev";

// The LAN host's fixed ports: the desktop host (apps/host-desktop/src/host.ts) and the dev loop
// both put the relay on 7787 and the sandbox on 5176, which is also what a browser phone assumes
// (apps/controller/src/config.ts).
export const LAN_RELAY_PORT = 7787;
export const LAN_SANDBOX_PORT = 5176;

const STORAGE_KEY = "hubbub:server";

export interface ServerConfig {
  serverUrl: string;
  sandboxUrl: string;
}

/** True for an address only reachable on the local network. This is the one gate on plain ws://
 * and http:// in the Android app: its network security config cannot express address ranges, so
 * every cleartext URL the app builds goes through here first (see network_security_config.xml). */
export function isPrivateLanHost(host: string): boolean {
  const h = host.toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    if ([a, b, c, d].some((n) => n > 255)) return false;
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  // mDNS names (a Mac or Linux box announces itself as name.local) and home-router suffixes.
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.(local|lan|home\.arpa)$/.test(h);
}

/** What the player typed (an IP, a hostname, the host's whole http:// address, or "cloud"), as a
 * server choice; null when it is neither the cloud nor a private address. The port is ignored:
 * the relay and sandbox ports are fixed, and the address the host shows is its controller page's. */
export function parseServerInput(input: string): ServerChoice | null {
  const text = input.trim();
  if (!text) return null;
  if (text.toLowerCase() === "cloud") return CLOUD;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`).hostname;
  } catch {
    return null;
  }
  if (host === CLOUD_HOST) return CLOUD;
  return isPrivateLanHost(host) ? { kind: "lan", host } : null;
}

export function serverConfigFor(choice: ServerChoice): ServerConfig {
  if (choice.kind === "cloud") return { serverUrl: `wss://${CLOUD_HOST}`, sandboxUrl: CLOUD_SANDBOX_ORIGIN };
  return { serverUrl: `ws://${choice.host}:${LAN_RELAY_PORT}`, sandboxUrl: `http://${choice.host}:${LAN_SANDBOX_PORT}` };
}

export function sameServer(a: ServerChoice, b: ServerChoice): boolean {
  return a.kind === b.kind && (a.kind === "cloud" || a.host === (b as { host: string }).host);
}

export function describeServer(choice: ServerChoice): string {
  return choice.kind === "cloud" ? "Hubbub cloud" : choice.host;
}

/** A join link or scanned QR as a room code plus, when the link names one, the server it belongs
 * to: the cloud's QR names the cloud, a LAN host's QR names that host. A bare code names none. */
export function joinTargetFrom(raw: string): { code: string; server: ServerChoice | null } | null {
  const code = parseJoinCode(raw);
  if (!code) return null;
  let host: string | null = null;
  try {
    host = new URL(raw.trim()).hostname;
  } catch {
    // A bare code: no server in it.
  }
  if (!host) return { code, server: null };
  if (host === CLOUD_HOST) return { code, server: CLOUD };
  return { code, server: isPrivateLanHost(host) ? { kind: "lan", host } : null };
}

// localStorage, because the point is that the app remembers a LAN host across launches: Joe opens
// it at home and it is already pointed at the desktop host.
export function loadServerChoice(): ServerChoice {
  const raw = safeGet(localStore, STORAGE_KEY);
  if (!raw) return CLOUD;
  try {
    const v = JSON.parse(raw) as Partial<{ kind: string; host: string }>;
    if (v.kind === "lan" && typeof v.host === "string" && isPrivateLanHost(v.host)) return { kind: "lan", host: v.host };
  } catch {
    // Unreadable: fall back to the cloud rather than a blank app.
  }
  return CLOUD;
}

export function saveServerChoice(choice: ServerChoice): void {
  safeSet(localStore, STORAGE_KEY, JSON.stringify(choice));
}
