import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Copied verbatim into dist/, where the Worker's static assets read it (apps/worker/wrangler.jsonc).
const text = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");

describe("web _headers", () => {
  it("caches Vite's content-hashed /assets/* chunks for a year", () => {
    expect(text).toMatch(/^\/assets\/\*\n  Cache-Control: public, max-age=31536000, immutable\n/m);
  });

  it("never caches the entry document immutably, since it names each deploy's chunks", () => {
    const paths = text.split("\n").filter((l) => l && !l.startsWith(" "));
    expect(paths).toEqual(["/assets/*"]);
  });
});
