import { safeGet, safeRemove, safeSet, type StorageGetter } from "@hubbub/ui";

// Pure functions over an injected storage getter (mirrors config-resolve.ts's DI style) so they're
// testable without jsdom. App.tsx wires the real `sessionStorage` in. A storage that throws reads
// as "no session" and writes nothing, so the TV still creates a room, it just cannot reattach.
const KEY = "hubbub:screen";

export interface ScreenSession {
  code: string;
  token: string;
}

export function loadScreenSession(storage: StorageGetter): ScreenSession | null {
  const raw = safeGet(storage, KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.code === "string" && typeof parsed?.token === "string") return parsed;
  } catch {
    // Corrupt value - treat exactly like "no session", never throw into the render path.
  }
  return null;
}

export function saveScreenSession(storage: StorageGetter, session: ScreenSession): void {
  safeSet(storage, KEY, JSON.stringify(session));
}

export function clearScreenSession(storage: StorageGetter): void {
  safeRemove(storage, KEY);
}
