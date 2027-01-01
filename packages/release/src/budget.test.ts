import { describe, expect, it } from "vitest";
import { checkBundleBudget, MAX_BUNDLE_BYTES } from "./budget.js";

describe("bundle budget", () => {
  it("is 768 KiB of raw bytes", () => {
    expect(MAX_BUNDLE_BYTES).toBe(786_432);
  });

  it("passes a bundle exactly at the limit", () => {
    expect(checkBundleBudget(MAX_BUNDLE_BYTES)).toEqual({ ok: true, bytes: MAX_BUNDLE_BYTES, limit: MAX_BUNDLE_BYTES });
  });

  it("hard-fails one byte over, saying by how much", () => {
    const r = checkBundleBudget(MAX_BUNDLE_BYTES + 1);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.overBy).toBe(1);
      expect(r.reason).toContain("768 KiB");
    }
  });

  it("fails the measured music-guesser bundle shape only when it really exceeds", () => {
    // 683.27 kB (Vite) measured 2026-09-04 is under budget; a 900 kB bundle is not.
    expect(checkBundleBudget(683_270).ok).toBe(true);
    expect(checkBundleBudget(900_000).ok).toBe(false);
  });

  it("rejects sizes that are not byte counts", () => {
    expect(checkBundleBudget(-1).ok).toBe(false);
    expect(checkBundleBudget(1.5).ok).toBe(false);
    expect(checkBundleBudget(Number.NaN).ok).toBe(false);
  });
});
