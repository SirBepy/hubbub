import { describe, expect, it } from "vitest";
import { frameCspFor, sandboxHeadersFile, selectBundles } from "./build-assets";

describe("sandboxHeadersFile", () => {
  const text = sandboxHeadersFile({ shellOrigin: "https://hubbub.example.dev/" });

  it("pins frame-ancestors to the shell origin and the Android app", () => {
    expect(text).toContain("frame-ancestors https://hubbub.example.dev http://localhost;");
  });

  // Game bundles are untrusted and run on every TV and phone: a relay grant would let one open
  // sockets and create or join rooms from each player's IP. No game needs it, since setup()
  // runs in the relay and the frame talks to the shell only over postMessage.
  it("grants game code no connect origin beyond its own, the relay (the shell origin) included", () => {
    expect(text).toContain("connect-src 'self';");
    expect(text).not.toMatch(/connect-src[^;]*(https|wss):/);
  });

  it("opens CORS on every path, for the opaque-origin frame", () => {
    expect(text).toMatch(/^\/\*\n(  .+\n)*  Access-Control-Allow-Origin: \*\n/m);
  });

  it("revalidates bundles and the frame document instead of caching them immutably", () => {
    expect(text).toMatch(/^\/games\/\*\n(  .+\n)*  Cache-Control: no-cache\n/m);
    expect(text).toMatch(/^\/frame\.html\n  Cache-Control: no-cache\n/m);
    // Only the hashed /assets/* rule may be immutable: a second match means it leaked elsewhere.
    expect(text.match(/immutable/g)).toHaveLength(1);
  });

  it("caches Vite's content-hashed /assets/* chunks for a year", () => {
    expect(text).toMatch(/^\/assets\/\*\n  Cache-Control: public, max-age=31536000, immutable\n/m);
  });

  it("serves bundles as nosniff javascript", () => {
    expect(text).toMatch(/^\/games\/\*\n  Content-Type: text\/javascript; charset=utf-8\n  X-Content-Type-Options: nosniff\n/m);
  });

  it("keeps every line under Cloudflare's 2000 character _headers limit", () => {
    for (const line of text.split("\n")) expect(line.length).toBeLessThan(2000);
  });

  it("rejects an origin that is not a URL rather than emitting a CSP that never matches", () => {
    expect(() => sandboxHeadersFile({ shellOrigin: "hubbub" })).toThrow();
  });
});

describe("frameCspFor", () => {
  it("adds only the dev server's own HMR socket on top of the production CSP", () => {
    const dev = frameCspFor({ shellOrigin: "http://localhost:5175/", extraConnect: ["ws://localhost:5176"] });
    const prod = sandboxHeadersFile({ shellOrigin: "http://localhost:5175/" });
    expect(dev).toContain("connect-src 'self' ws://localhost:5176;");
    expect(prod).toContain("connect-src 'self';");
    expect(dev).toContain("frame-ancestors http://localhost:5175 http://localhost;");
  });
});

describe("selectBundles", () => {
  it("copies bundles that exist to games/<id>/dev.js and reports the rest as missing", () => {
    const on = new Set(["/g/tap/dist/bundle.js"]);
    const { found, missing } = selectBundles(
      { "tap-race": "/g/tap/dist/bundle.js", ttt: "/repo/ttt/dist/bundle.js" },
      (f) => on.has(f),
    );
    expect(found).toEqual([{ id: "tap-race", src: "/g/tap/dist/bundle.js", dest: "games/tap-race/dev.js" }]);
    expect(missing).toEqual(["ttt"]);
  });
});
