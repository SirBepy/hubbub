import { describe, it, expect, afterEach, vi } from "vitest";
import { SELF, reset } from "cloudflare:test";

// SELF.fetch runs the worker in the same isolate as this test file (per cloudflare:test docs),
// so stubbing the global fetch here would also catch any upstream fetch() the worker made.
afterEach(async () => {
  vi.unstubAllGlobals();
  await reset();
});

// Music Guesser's setup() runs in the RoomDO and calls api.deezer.com itself, so a public,
// CORS-open Deezer relay would only ever serve other websites, billed to this account.
describe("no Deezer proxy route", () => {
  it("never reaches Deezer and grants no cross-origin read for /proxy/deezer/*", async () => {
    const upstream = vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", upstream);

    for (const method of ["GET", "OPTIONS"]) {
      const res = await SELF.fetch("http://worker.local/proxy/deezer/search?q=queen", { method });
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      await res.body?.cancel();
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});
