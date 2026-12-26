import { describe, it, expect } from "vitest";
import { KeyedLimiter, hit } from "./rate-limit.js";

describe("hit", () => {
  const cfg = { max: 5, windowMs: 1_000 };

  // A flood must not grow the list: each hit filters all of it, so growth is quadratic work.
  it("keeps at most max+1 entries however many attempts arrive in one window", () => {
    let hits: number[] = [];
    for (let i = 0; i < 10_000; i++) hits = hit(hits, i / 100, cfg);
    expect(hits.length).toBe(cfg.max + 1);
    expect(hits.length > cfg.max).toBe(true); // still over budget
  });

  it("frees the budget once the window passes the newest attempts", () => {
    let hits: number[] = [];
    for (let i = 0; i < 100; i++) hits = hit(hits, 0, cfg);
    expect(hit(hits, 999, cfg).length > cfg.max).toBe(true);
    expect(hit(hits, 1_000, cfg).length).toBe(1);
  });
});

describe("KeyedLimiter", () => {
  it("allows max per window per key and refuses the rest", () => {
    const limiter = new KeyedLimiter({ max: 3, windowMs: 1_000 });
    const allowed = Array.from({ length: 10 }, () => limiter.allow("a", 0)).filter(Boolean).length;
    expect(allowed).toBe(3);
    expect(limiter.allow("b", 0)).toBe(true);
  });
});
