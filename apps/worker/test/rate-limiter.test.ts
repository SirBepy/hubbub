import { describe, it, expect, afterEach } from "vitest";
import { SELF, env, reset } from "cloudflare:test";
import { JOIN_LIMIT_PER_IP } from "@hubbub/relay";

afterEach(async () => { await reset(); });

describe("RateLimiterDO sharding by IP", () => {
  it("throttles one IP at the create threshold without affecting a different IP's budget", async () => {
    const a = env.RATE_LIMITER.getByName("ip:1.1.1.1");
    for (let i = 0; i < 20; i++) {
      expect(await a.checkCreate()).toBe(false);
    }
    expect(await a.checkCreate()).toBe(true);

    const b = env.RATE_LIMITER.getByName("ip:2.2.2.2");
    expect(await b.checkCreate()).toBe(false);
  });

  it("keeps checkJoin and checkCreate as independent budgets on the same instance", async () => {
    const stub = env.RATE_LIMITER.getByName("ip:3.3.3.3");
    for (let i = 0; i < JOIN_LIMIT_PER_IP.max; i++) expect(await stub.checkJoin()).toBe(false);
    expect(await stub.checkJoin()).toBe(true);
    expect(await stub.checkCreate()).toBe(false);
  });

  it("lets a full room's phones join from one IP: they share their home router's address", async () => {
    const stub = env.RATE_LIMITER.getByName("ip:4.4.4.4");
    // A 20-phone party plus the TV, then every phone rejoining once after a WiFi drop.
    for (let i = 0; i < 41; i++) expect(await stub.checkJoin()).toBe(false);
  });
});

describe("create-room endpoint rate limiting", () => {
  async function createFrom(ip: string) {
    return SELF.fetch("http://worker.local/api/rooms", {
      method: "POST",
      headers: { "CF-Connecting-IP": ip },
    });
  }

  it("throttles repeated create requests from one IP at 20/min, a different IP is unaffected", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await createFrom("9.9.9.1")).status).toBe(201);
    }
    expect((await createFrom("9.9.9.1")).status).toBe(429);
    expect((await createFrom("9.9.9.2")).status).toBe(201);
  });
});

describe("room upgrade gate", () => {
  const upgradeFrom = (path: string, ip: string) =>
    SELF.fetch(`http://worker.local${path}`, { headers: { Upgrade: "websocket", "CF-Connecting-IP": ip } });

  // A different unknown code each time, so RoomDO's own per-code failure limit never fires.
  const L = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const code = (i: number) => `/room/Z${L[Math.floor(i / L.length)]}${L[i % L.length]}Z`;

  it("counts every IPv6 address in one /64 against one join budget", async () => {
    const max = JOIN_LIMIT_PER_IP.max;
    for (let i = 0; i < max; i++) {
      expect((await upgradeFrom(code(i), `2001:db8:1:2::${(i + 1).toString(16)}`)).status).toBe(404);
    }
    expect((await upgradeFrom(code(max), "2001:db8:1:2:ffff:ffff:ffff:ffff")).status).toBe(429);
    expect((await upgradeFrom(code(max + 1), "2001:db8:1:3::1")).status).toBe(404);
    // About 100 cold Durable Objects in a row: 22 took about 5s with two files running at once.
  }, 90_000);

  it("rejects a malformed code with 404 before the per-IP limiter or any room is touched", async () => {
    for (let i = 0; i < 25; i++) {
      expect((await upgradeFrom("/room/abc!", "9.8.7.6")).status).toBe(404);
      expect((await upgradeFrom("/room/ABCDE", "9.8.7.6")).status).toBe(404);
    }
    // 50 junk attempts spent none of this IP's join budget.
    expect((await upgradeFrom("/room/ZZZZ", "9.8.7.6")).status).toBe(404);
  });
});
