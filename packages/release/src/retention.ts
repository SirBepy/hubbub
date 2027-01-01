import { entryKey, parseBundleKey, type Catalogue } from "./catalogue.js";

// Spec 2.7: keep every version any catalogue references, plus the last 3 public builds per game.
export const KEEP_PUBLIC_BUILDS = 3;

export interface StoredBundle {
  key: string;
  /** Epoch ms the bundle was written. */
  uploadedAt: number;
}

export interface RetentionInput {
  staging: Catalogue;
  public: Catalogue;
  /**
   * Earlier snapshots of public.json, newest first, current one excluded. A catalogue is a bare
   * pointer per game, so "the last 3 public builds" lives in git history; the GC job reads it and
   * hands it in, which keeps this function free of git.
   */
  publicHistory: Catalogue[];
  /**
   * Catalogues proposed by still-open catalogue PRs. Their bundles are protected for as long as the
   * PR stays open, however long that is, so an old PR can never be merged into an entry that 404s.
   */
  openPrCatalogues?: Catalogue[];
  stored: StoredBundle[];
  now: number;
  /**
   * A bundle is written before the PR that references it is merged (spec 2.4: CI writes, a human
   * merges, minutes to days later), so a bundle younger than this is never collected. Required
   * with no default: the GC schedule is still undecided (spec section 6).
   */
  pendingGraceMs: number;
  keepPublicBuilds?: number;
}

export type KeepReason = "staging" | "public" | "recent-public" | "pending";

export interface RetentionPlan {
  keep: { key: string; reasons: KeepReason[] }[];
  delete: string[];
  /** Stored keys that are not bundle keys at all; GC never touches what it did not write. */
  foreign: string[];
  /** Keys a catalogue points at that storage does not hold: a live entry that would 404. */
  missing: string[];
}

export function planRetention(input: RetentionInput): RetentionPlan {
  const limit = input.keepPublicBuilds ?? KEEP_PUBLIC_BUILDS;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`keepPublicBuilds must be a positive integer, got ${limit}`);
  }
  if (!(input.pendingGraceMs >= 0)) {
    throw new Error(`pendingGraceMs must be >= 0, got ${input.pendingGraceMs}`);
  }

  const reasons = new Map<string, Set<KeepReason>>();
  const mark = (key: string, reason: KeepReason) => {
    const set = reasons.get(key) ?? new Set<KeepReason>();
    set.add(reason);
    reasons.set(key, set);
  };

  for (const entry of Object.values(input.staging.games)) mark(entryKey(entry), "staging");
  for (const entry of Object.values(input.public.games)) mark(entryKey(entry), "public");
  for (const c of input.openPrCatalogues ?? []) {
    for (const entry of Object.values(c.games)) mark(entryKey(entry), "pending");
  }

  // Newest snapshot first; a rebuild of one commit changes the hash, so count distinct keys.
  const seen = new Map<string, string[]>();
  for (const snapshot of [input.public, ...input.publicHistory]) {
    for (const entry of Object.values(snapshot.games)) {
      const key = entryKey(entry);
      const keys = seen.get(entry.id) ?? [];
      if (!keys.includes(key) && keys.length < limit) {
        keys.push(key);
        seen.set(entry.id, keys);
        mark(key, "recent-public");
      }
    }
  }

  const storedKeys = new Set(input.stored.map((s) => s.key));
  const keep: RetentionPlan["keep"] = [];
  const drop: string[] = [];
  const foreign: string[] = [];

  for (const { key, uploadedAt } of input.stored) {
    if (parseBundleKey(key) === null) {
      foreign.push(key);
      continue;
    }
    // Negated so a NaN or missing timestamp counts as pending: never delete what cannot be aged.
    if (!(input.now - uploadedAt >= input.pendingGraceMs)) mark(key, "pending");
    const why = reasons.get(key);
    if (why) keep.push({ key, reasons: [...why] });
    else drop.push(key);
  }

  const referenced = [...reasons.entries()]
    .filter(([, why]) => why.has("staging") || why.has("public"))
    .map(([key]) => key);
  const missing = referenced.filter((key) => !storedKeys.has(key)).sort();

  return { keep, delete: drop.sort(), foreign: foreign.sort(), missing };
}
