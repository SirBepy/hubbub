export interface RateLimitConfig { max: number; windowMs: number; }

// Sliding window over one timestamp list, pruned on each hit. Shared by apps/server's
// Map-backed limiter and apps/worker's per-IP Durable Object arrays - only storage differs.
export function hit(hits: number[], now: number, cfg: RateLimitConfig): number[] {
  const recent = hits.filter((t) => now - t < cfg.windowMs);
  recent.push(now);
  // Every caller only asks "more than max?", which max+1 entries answer the same way. Without the
  // trim a flood stores every attempt, and each new one filters them all: quadratic work for
  // exactly the sender the limit exists to stop.
  if (recent.length > cfg.max + 1) recent.splice(0, recent.length - (cfg.max + 1));
  return recent;
}

// A tickRateHz real-time game's screen loop runs at 60fps (CLAUDE.md's "60fps loop"), so 60/sec
// is the fastest plausible legitimate per-frame action rate. 120 over 1s doubles that ceiling -
// room for a stray double-send in one frame, nowhere near a flood (thousands/sec). One number for
// the relay's WebSocket path and the screen's DataChannel path, so neither is the easy way in.
export const ACTION_LIMIT: RateLimitConfig = { max: 120, windowMs: 1_000 };
// A phone offers once per join or rejoin; each offer makes the screen build a fresh
// RTCPeerConnection, so a handful per 10s covers a flaky reconnect loop and stops a churn flood.
export const OFFER_LIMIT: RateLimitConfig = { max: 5, windowMs: 10_000 };

/** `hit()` keyed by a string (a playerId, a connId), for callers with no storage of their own. */
export class KeyedLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly cfg: RateLimitConfig) {}

  /** Records the attempt and says whether it is inside the budget. */
  allow(key: string, now: number): boolean {
    const recent = hit(this.hits.get(key) ?? [], now, this.cfg);
    this.hits.set(key, recent);
    return recent.length <= this.cfg.max;
  }

  clear(): void {
    this.hits.clear();
  }
}
