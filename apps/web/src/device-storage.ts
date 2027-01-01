// A `?device=<id>` on the URL gives that page its own localStorage and sessionStorage, so several
// iframes of one origin behave as separate devices: each keeps its own identity, reconnect tokens
// and role override. Only the multi-device page (multi.html) sets the parameter; without it the
// real storage is untouched.

export const DEVICE_PARAM = "device";

const DEVICE_ID = /^[a-z0-9]{1,8}$/;

/** The device id in a query string, or null when absent or not a plain short token. */
export function deviceFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get(DEVICE_PARAM);
  return id !== null && DEVICE_ID.test(id) ? id : null;
}

const prefixOf = (device: string) => `hubbub-device:${device}:`;

/** The key `device` stores `key` under in the real storage. The parent page uses this to seed a
 * phone's identity before the phone's iframe loads. */
export const deviceKey = (device: string, key: string) => prefixOf(device) + key;

/** A Storage view onto `real` that only sees, and only writes, keys under this device's prefix. */
export function scopedStorage(real: Storage, device: string): Storage {
  const prefix = prefixOf(device);
  const own = () => {
    const keys: string[] = [];
    for (let i = 0; i < real.length; i++) {
      const k = real.key(i);
      if (k !== null && k.startsWith(prefix)) keys.push(k.slice(prefix.length));
    }
    return keys;
  };
  const view = {
    getItem: (key: string) => real.getItem(prefix + key),
    setItem: (key: string, value: string) => real.setItem(prefix + key, value),
    removeItem: (key: string) => real.removeItem(prefix + key),
    clear: () => own().forEach((k) => real.removeItem(prefix + k)),
    key: (index: number) => own()[index] ?? null,
    get length() {
      return own().length;
    },
  };
  return view as Storage;
}

/** Replaces `win.localStorage` and `win.sessionStorage` with this device's scoped views. Returns
 * the device id it installed, or null when the URL names none or storage is unreachable (then the
 * page keeps whatever storage it had, which is the normal no-device behaviour). */
export function installDeviceStorage(win: Window, search: string): string | null {
  const device = deviceFromSearch(search);
  if (!device) return null;
  try {
    for (const name of ["localStorage", "sessionStorage"] as const) {
      const scoped = scopedStorage(win[name], device);
      Object.defineProperty(win, name, { configurable: true, get: () => scoped });
    }
  } catch {
    return null;
  }
  return device;
}
