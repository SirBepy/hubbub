import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  bundleKey,
  CHANNELS,
  cataloguePath,
  emptyCatalogue,
  parseBundleKey,
  parseCatalogue,
  serializeCatalogue,
  upsertEntry,
  type CatalogueEntry,
} from "./catalogue.js";

const entry = (id: string, n = 1): CatalogueEntry => ({
  id,
  version: `1.0.${n}`,
  commit: String(n).repeat(40).slice(0, 40),
  contentHash: String(n).repeat(64).slice(0, 64),
});

describe("catalogue seeds", () => {
  for (const channel of CHANNELS) {
    it(`catalogue/${channel}.json is a valid empty catalogue in canonical form`, () => {
      const path = fileURLToPath(new URL(`../../../${cataloguePath(channel)}`, import.meta.url));
      const text = readFileSync(path, "utf8");
      expect(parseCatalogue(JSON.parse(text))).toEqual(emptyCatalogue());
      expect(text).toBe(serializeCatalogue(emptyCatalogue()));
    });
  }
});

describe("catalogue schema", () => {
  it("accepts a catalogue with entries", () => {
    const cat = upsertEntry(emptyCatalogue(), entry("tap-race"));
    expect(parseCatalogue(JSON.parse(serializeCatalogue(cat)))).toEqual(cat);
  });

  it("stores no absolute URL: an entry with an entryUrl is refused", () => {
    const bad = { schemaVersion: 1, games: { a: { ...entry("a"), entryUrl: "https://x/a.js" } } };
    expect(() => parseCatalogue(bad)).toThrow();
  });

  it("refuses an unknown top-level field", () => {
    expect(() => parseCatalogue({ schemaVersion: 1, games: {}, extra: true })).toThrow();
  });

  it("refuses a malformed commit, hash, version and id", () => {
    const wrap = (e: object) => ({ schemaVersion: 1, games: { a: e } });
    expect(() => parseCatalogue(wrap({ ...entry("a"), commit: "abc" }))).toThrow();
    expect(() => parseCatalogue(wrap({ ...entry("a"), contentHash: "F".repeat(64) }))).toThrow();
    expect(() => parseCatalogue(wrap({ ...entry("a"), version: "latest" }))).toThrow();
    expect(() => parseCatalogue({ schemaVersion: 1, games: { "../x": entry("../x") } })).toThrow();
  });

  it("refuses an entry filed under another game's key", () => {
    expect(() => parseCatalogue({ schemaVersion: 1, games: { a: entry("b") } })).toThrow(/does not match its key/);
  });

  it("refuses an unknown schema version", () => {
    expect(() => parseCatalogue({ schemaVersion: 2, games: {} })).toThrow();
  });
});

describe("upsertEntry", () => {
  it("repoints an existing game without touching the input", () => {
    const before = upsertEntry(emptyCatalogue(), entry("a", 1));
    const after = upsertEntry(before, entry("a", 2));
    expect(before.games.a).toEqual(entry("a", 1));
    expect(after.games.a).toEqual(entry("a", 2));
  });

  it("writes games in sorted id order so the file diff is only the changed entry", () => {
    const cat = upsertEntry(upsertEntry(emptyCatalogue(), entry("zeta")), entry("alpha"));
    expect(Object.keys(cat.games)).toEqual(["alpha", "zeta"]);
  });

  it("refuses an invalid entry", () => {
    expect(() => upsertEntry(emptyCatalogue(), { ...entry("a"), commit: "nope" })).toThrow();
  });
});

describe("bundle keys", () => {
  it("round-trips games/<id>/<sha256>.js", () => {
    const hash = "a".repeat(64);
    const key = bundleKey("tap-race", hash);
    expect(key).toBe(`games/tap-race/${hash}.js`);
    expect(parseBundleKey(key)).toEqual({ id: "tap-race", contentHash: hash });
  });

  it("returns null for keys that are not bundle keys", () => {
    expect(parseBundleKey("catalogue/public")).toBeNull();
    expect(parseBundleKey(`games/x/${"a".repeat(63)}.js`)).toBeNull();
    expect(parseBundleKey(`games/x/y/${"a".repeat(64)}.js`)).toBeNull();
  });

  it("refuses to build a key from a bad id or hash", () => {
    expect(() => bundleKey("Bad Id", "a".repeat(64))).toThrow();
    expect(() => bundleKey("ok", "short")).toThrow();
  });
});
