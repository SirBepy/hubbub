import { describe, it, expect } from "vitest";
import { limiterIpKey, roomCodeFromPath } from "./http-gate.js";

describe("roomCodeFromPath", () => {
  it("returns a well-formed code", () => {
    expect(roomCodeFromPath("/room/AB2C")).toBe("AB2C");
  });

  it("rejects malformed escapes, foreign characters and wrong lengths before any lookup", () => {
    expect(roomCodeFromPath("/room/%E0%A4%A")).toBeNull();
    expect(roomCodeFromPath("/room/abc!")).toBeNull();
    expect(roomCodeFromPath("/room/abcd")).toBeNull(); // clients upper-case, so lower case is junk
    expect(roomCodeFromPath("/room/ABCDE")).toBeNull();
    expect(roomCodeFromPath("/room/AB0C")).toBeNull(); // 0 is not in the alphabet
    expect(roomCodeFromPath("/room/AB2C/x")).toBeNull();
  });
});

describe("limiterIpKey", () => {
  it("keeps an IPv4 address whole", () => {
    expect(limiterIpKey("203.0.113.7")).toBe("203.0.113.7");
    expect(limiterIpKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("collapses IPv6 addresses in one /64 to one key, whatever their spelling", () => {
    const a = limiterIpKey("2001:db8:85a3:12::1");
    expect(limiterIpKey("2001:0db8:85a3:0012:ffff:1:2:3")).toBe(a);
    expect(limiterIpKey("2001:DB8:85A3:12:abcd::")).toBe(a);
    expect(limiterIpKey("2001:db8:85a3:13::1")).not.toBe(a);
  });

  it("passes anything unparseable through untouched", () => {
    expect(limiterIpKey("unknown")).toBe("unknown");
    expect(limiterIpKey("1::2::3")).toBe("1::2::3");
  });
});
