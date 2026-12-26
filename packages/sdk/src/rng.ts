// Pure, deterministic PRNG for game logic. Logic threads the seed through its state instead of
// calling Math.random(), so onAction/onTimeout stay pure and unit tests stay reproducible.
//
// mulberry32, not an LCG: a power-of-two LCG's low bits cycle with a tiny period (bit 0 simply
// alternates), and `seed % n` reads exactly those bits, so small draws like "which of 4 slots
// holds the answer" came out visibly patterned. mulberry32 hashes the whole state into every
// output bit. The seed stays a non-negative 32-bit integer so it survives JSON state untouched.

/** The state after `seed`. Advancing by the odd Weyl constant visits all 2^32 states. */
export function nextSeed(seed: number): number {
  return (seed + 0x6d2b79f5) >>> 0;
}

/** Uniform in [0, 1) from a state (the mulberry32 output mix). */
function unit(state: number): number {
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** An integer in [0, exclusiveMax) and the seed to use next. */
export function nextInt(seed: number, exclusiveMax: number): { value: number; seed: number } {
  const s = nextSeed(seed);
  return { value: exclusiveMax <= 0 ? 0 : Math.floor(unit(s) * exclusiveMax), seed: s };
}

/** Fisher-Yates over a copy of `arr` using the threaded seed. */
export function shuffle<T>(arr: readonly T[], seed: number): { arr: T[]; seed: number } {
  const out = [...arr];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    const { value: j, seed: next } = nextInt(s, i + 1);
    s = next;
    [out[i], out[j]] = [out[j], out[i]];
  }
  return { arr: out, seed: s };
}
