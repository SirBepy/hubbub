import { describe, expect, it } from "vitest";
import { bundleKey, emptyCatalogue, upsertEntry, type Catalogue } from "./catalogue.js";
import { planRetention, type RetentionInput } from "./retention.js";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const hash = (n: number) => n.toString(16).padStart(64, "0");
const key = (id: string, n: number) => bundleKey(id, hash(n));
const cat = (...pairs: [string, number][]): Catalogue =>
  pairs.reduce(
    (c, [id, n]) =>
      upsertEntry(c, { id, version: "1.0.0", commit: n.toString(16).padStart(40, "0"), contentHash: hash(n) }),
    emptyCatalogue(),
  );
const old = (k: string) => ({ key: k, uploadedAt: NOW - 60 * DAY });

function plan(over: Partial<RetentionInput>) {
  return planRetention({
    staging: emptyCatalogue(),
    public: emptyCatalogue(),
    publicHistory: [],
    stored: [],
    now: NOW,
    pendingGraceMs: 7 * DAY,
    ...over,
  });
}

describe("planRetention", () => {
  it("keeps every build any catalogue references", () => {
    const p = plan({
      staging: cat(["a", 1]),
      public: cat(["b", 2]),
      stored: [old(key("a", 1)), old(key("b", 2)), old(key("c", 3))],
    });
    expect(p.keep.map((k) => k.key).sort()).toEqual([key("a", 1), key("b", 2)]);
    expect(p.delete).toEqual([key("c", 3)]);
  });

  it("keeps the last 3 public builds per game and collects older ones", () => {
    const history = [cat(["a", 3]), cat(["a", 2]), cat(["a", 1])]; // newest first
    const p = plan({
      public: cat(["a", 4]),
      publicHistory: history,
      stored: [1, 2, 3, 4].map((n) => old(key("a", n))),
    });
    expect(p.keep.map((k) => k.key).sort()).toEqual([key("a", 2), key("a", 3), key("a", 4)]);
    expect(p.delete).toEqual([key("a", 1)]);
  });

  it("counts distinct builds, so a snapshot that did not change a game does not use up a slot", () => {
    const p = plan({
      public: cat(["a", 3]),
      publicHistory: [cat(["a", 3]), cat(["a", 3]), cat(["a", 2]), cat(["a", 1])],
      stored: [1, 2, 3].map((n) => old(key("a", n))),
    });
    expect(p.delete).toEqual([]);
  });

  it("applies the 3-build window per game, not across games", () => {
    const p = plan({
      public: cat(["a", 2], ["b", 6]),
      publicHistory: [cat(["a", 1], ["b", 5])],
      stored: [1, 2, 5, 6].map((n) => old(key(n < 4 ? "a" : "b", n))),
    });
    expect(p.delete).toEqual([]);
  });

  it("keeps a staging-only build even though it was never public", () => {
    const p = plan({ staging: cat(["a", 9]), stored: [old(key("a", 9))] });
    expect(p.keep).toEqual([{ key: key("a", 9), reasons: ["staging"] }]);
  });

  it("never collects a bundle still inside the pending grace window", () => {
    const fresh = { key: key("a", 7), uploadedAt: NOW - 1 * DAY };
    const stale = { key: key("a", 8), uploadedAt: NOW - 8 * DAY };
    const p = plan({ stored: [fresh, stale] });
    expect(p.keep).toEqual([{ key: key("a", 7), reasons: ["pending"] }]);
    expect(p.delete).toEqual([key("a", 8)]);
  });

  it("keeps a bundle an open catalogue PR references however old it is", () => {
    const p = plan({ openPrCatalogues: [cat(["a", 5])], stored: [old(key("a", 5)), old(key("a", 6))] });
    expect(p.keep).toEqual([{ key: key("a", 5), reasons: ["pending"] }]);
    expect(p.delete).toEqual([key("a", 6)]);
  });

  it("does not delete a bundle whose upload time is unusable", () => {
    const p = plan({ stored: [{ key: key("a", 8), uploadedAt: Number.NaN }] });
    expect(p.delete).toEqual([]);
  });

  it("leaves keys it did not write alone", () => {
    const p = plan({ stored: [old("catalogue:public"), old("games/a/notes.txt")] });
    expect(p.delete).toEqual([]);
    expect(p.foreign).toEqual(["catalogue:public", "games/a/notes.txt"]);
  });

  it("reports a live catalogue entry whose bundle is not in storage", () => {
    const p = plan({ public: cat(["a", 1]), staging: cat(["b", 2]), stored: [old(key("b", 2))] });
    expect(p.missing).toEqual([key("a", 1)]);
  });

  it("does not report a missing bundle that only an old snapshot referenced", () => {
    const p = plan({ public: cat(["a", 2]), publicHistory: [cat(["a", 1])], stored: [old(key("a", 2))] });
    expect(p.missing).toEqual([]);
  });

  it("honours a custom window and rejects a nonsense one", () => {
    const p = plan({
      public: cat(["a", 2]),
      publicHistory: [cat(["a", 1])],
      stored: [old(key("a", 1)), old(key("a", 2))],
      keepPublicBuilds: 1,
    });
    expect(p.delete).toEqual([key("a", 1)]);
    expect(() => plan({ keepPublicBuilds: 0 })).toThrow();
    expect(() => plan({ pendingGraceMs: -1 })).toThrow();
  });
});
