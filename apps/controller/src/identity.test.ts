// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadIdentity, saveIdentity } from "./identity";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("identity storage", () => {
  it("round-trips a saved identity", () => {
    saveIdentity({ name: "Ann", colorId: 1, avatarId: "bear" });
    expect(loadIdentity()).toEqual({ name: "Ann", colorId: 1, avatarId: "bear" });
  });

  it("saving does not throw when storage refuses the write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(() => saveIdentity({ name: "Ann", colorId: 1, avatarId: "bear" })).not.toThrow();
  });
});
