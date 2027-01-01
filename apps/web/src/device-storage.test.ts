import { describe, expect, it } from "vitest";
import { deviceFromSearch, deviceKey, installDeviceStorage, scopedStorage } from "./device-storage";

/** A Map-backed Storage, enough for the methods the apps call. */
function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  } as Storage;
}

describe("deviceFromSearch", () => {
  it("reads a short alphanumeric device id", () => {
    expect(deviceFromSearch("?room=ABCD&device=p2")).toBe("p2");
  });
  it("ignores a missing, empty or odd id, so an odd URL keeps the real storage", () => {
    expect(deviceFromSearch("")).toBeNull();
    expect(deviceFromSearch("?device=")).toBeNull();
    expect(deviceFromSearch("?device=../x")).toBeNull();
    expect(deviceFromSearch("?device=waytoolongid")).toBeNull();
  });
});

describe("scopedStorage", () => {
  it("keeps two devices' values apart in one real storage", () => {
    const real = fakeStorage();
    const a = scopedStorage(real, "p1");
    const b = scopedStorage(real, "p2");
    a.setItem("hubbub:identity", "Ana");
    b.setItem("hubbub:identity", "Bo");
    expect(a.getItem("hubbub:identity")).toBe("Ana");
    expect(b.getItem("hubbub:identity")).toBe("Bo");
    expect(real.getItem("hubbub:identity")).toBeNull();
  });

  it("lists, counts and clears only its own keys", () => {
    const real = fakeStorage();
    real.setItem("outside", "x");
    const a = scopedStorage(real, "p1");
    const b = scopedStorage(real, "p2");
    a.setItem("one", "1");
    a.setItem("two", "2");
    b.setItem("three", "3");
    expect(a.length).toBe(2);
    expect([a.key(0), a.key(1), a.key(2)]).toEqual(["one", "two", null]);
    a.clear();
    expect(a.length).toBe(0);
    expect(b.getItem("three")).toBe("3");
    expect(real.getItem("outside")).toBe("x");
  });

  it("writes where deviceKey says, so the parent page can seed a phone's identity", () => {
    const real = fakeStorage();
    real.setItem(deviceKey("p3", "hubbub:identity"), "seed");
    expect(scopedStorage(real, "p3").getItem("hubbub:identity")).toBe("seed");
  });
});

describe("installDeviceStorage", () => {
  const fakeWindow = () => ({ localStorage: fakeStorage(), sessionStorage: fakeStorage() }) as unknown as Window;

  it("swaps in scoped local and session storage when the URL names a device", () => {
    const win = fakeWindow();
    const real = win.localStorage;
    expect(installDeviceStorage(win, "?device=p1")).toBe("p1");
    win.localStorage.setItem("k", "v");
    expect(win.localStorage.getItem("k")).toBe("v");
    expect(real.getItem("k")).toBeNull();
    expect(real.getItem(deviceKey("p1", "k"))).toBe("v");
    win.sessionStorage.setItem("role", "screen");
    expect(win.sessionStorage.getItem("role")).toBe("screen");
  });

  it("leaves the window alone without a device id", () => {
    const win = fakeWindow();
    const real = win.localStorage;
    expect(installDeviceStorage(win, "?room=ABCD")).toBeNull();
    expect(win.localStorage).toBe(real);
  });

  it("gives up quietly when storage is unreachable", () => {
    const win = {} as Window;
    Object.defineProperty(win, "localStorage", {
      get() {
        throw new Error("blocked");
      },
    });
    expect(installDeviceStorage(win, "?device=p1")).toBeNull();
  });
});
