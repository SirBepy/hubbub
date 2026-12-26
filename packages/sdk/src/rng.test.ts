import { describe, expect, it } from "vitest";
import { nextInt, nextSeed, shuffle } from "./rng.js";

describe("rng", () => {
  it("puts the answer in each of 4 slots about a quarter of the time across seeds", () => {
    const counts = [0, 0, 0, 0];
    const perms = new Set<string>();
    const N = 20000;
    for (let seed = 1; seed <= N; seed++) {
      const { arr } = shuffle([0, 1, 2, 3], seed);
      counts[arr.indexOf(0)]++;
      perms.add(arr.join(""));
    }
    for (const c of counts) expect(Math.abs(c / N - 0.25)).toBeLessThan(0.02);
    expect(perms.size).toBe(24);
  });

  it("does not alternate on a coin flip", () => {
    let seed = 7;
    let flips = 0;
    let prev = -1;
    const draws = 1000;
    for (let i = 0; i < draws; i++) {
      const r = nextInt(seed, 2);
      seed = r.seed;
      if (prev !== -1 && r.value !== prev) flips++;
      prev = r.value;
    }
    // A fair coin changes face about half the time; the old LCG's low bit changed every draw.
    expect(flips / (draws - 1)).toBeGreaterThan(0.4);
    expect(flips / (draws - 1)).toBeLessThan(0.6);
  });

  it("is deterministic and keeps the seed a non-negative 32-bit integer", () => {
    expect(shuffle([1, 2, 3, 4, 5], 42)).toEqual(shuffle([1, 2, 3, 4, 5], 42));
    const s = nextSeed(0xffffffff);
    expect(Number.isInteger(s) && s >= 0 && s <= 0xffffffff).toBe(true);
    expect(nextInt(5, 0).value).toBe(0);
  });
});
