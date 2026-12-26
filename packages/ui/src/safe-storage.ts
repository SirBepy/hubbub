// Web Storage throws in more places than it seems: merely reading `window.localStorage` throws
// where storage is blocked (some privacy modes, an opaque origin), and setItem throws when the
// quota is full. Every caller here treats storage as a nice-to-have (a reclaim token, a saved
// preference), so a failure degrades to in-memory behaviour and never reaches the render path.
// The storage is a getter so that even resolving it happens inside the guard.

export type StorageGetter = () => Storage;

export const localStore: StorageGetter = () => localStorage;
export const sessionStore: StorageGetter = () => sessionStorage;

export function safeGet(storage: StorageGetter, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

/** False when the value could not be stored. */
export function safeSet(storage: StorageGetter, key: string, value: string): boolean {
  try {
    storage().setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeRemove(storage: StorageGetter, key: string): void {
  try {
    storage().removeItem(key);
  } catch {
    // Nothing stored that we can reach, so nothing to remove.
  }
}
