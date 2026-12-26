import { describe, expect, it } from "vitest";
import { safeGet, safeRemove, safeSet } from "./safe-storage";

const throwing = (): Storage => {
  throw new DOMException("blocked", "SecurityError");
};

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size;
    },
  };
}

describe("safe storage", () => {
  it("reads, writes and removes through a working storage", () => {
    const store = memoryStorage();
    expect(safeSet(() => store, "k", "v")).toBe(true);
    expect(safeGet(() => store, "k")).toBe("v");
    safeRemove(() => store, "k");
    expect(safeGet(() => store, "k")).toBeNull();
  });

  it("degrades to nothing stored when even resolving the storage throws", () => {
    expect(safeGet(throwing, "k")).toBeNull();
    expect(safeSet(throwing, "k", "v")).toBe(false);
    expect(() => safeRemove(throwing, "k")).not.toThrow();
  });
});
