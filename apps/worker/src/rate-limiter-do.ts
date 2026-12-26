import { DurableObject } from "cloudflare:workers";
import { hit, type RateLimitConfig } from "@hubbub/protocol/rate-limit";
import { JOIN_LIMIT_PER_IP, ROOM_CREATE_LIMIT_PER_IP } from "@hubbub/relay";

/** One instance per client IP (getByName(`ip:${ip}`)), so it sees that IP across every room code,
 * which a per-room RoomDO cannot. Per-code failures stay in RoomDO, already scoped to that DO.
 * In-memory only: an idle eviction resets budgets, same as a Node process restart. */
export class RateLimiterDO extends DurableObject {
  private createHits: number[] = [];
  private joinHits: number[] = [];

  async checkCreate(config: RateLimitConfig = ROOM_CREATE_LIMIT_PER_IP): Promise<boolean> {
    this.createHits = hit(this.createHits, Date.now(), config);
    return this.createHits.length > config.max;
  }

  async checkJoin(config: RateLimitConfig = JOIN_LIMIT_PER_IP): Promise<boolean> {
    this.joinHits = hit(this.joinHits, Date.now(), config);
    return this.joinHits.length > config.max;
  }
}
