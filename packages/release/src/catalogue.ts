import { z } from "zod";

// Release identity is the game repo's commit SHA, not the content hash (spec 2.3): bundlers are not
// byte-reproducible, so the hash is an integrity attribute of a release, never its name.
const GAME_ID = /^[a-z0-9][a-z0-9-]*$/;
const SHA1_HEX = /^[0-9a-f]{40}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export const gameIdSchema = z.string().regex(GAME_ID, "game id must be lowercase letters, digits and hyphens");

// A catalogue entry stores the storage KEY inputs, never an absolute URL (spec 2.3): the shell joins
// its own configured sandbox origin with the key, so moving origins never rewrites approved entries.
export const catalogueEntrySchema = z
  .object({
    id: gameIdSchema,
    version: z.string().regex(SEMVER, "version must be semver"),
    commit: z.string().regex(SHA1_HEX, "commit must be a 40-char lowercase hex SHA"),
    contentHash: z.string().regex(SHA256_HEX, "contentHash must be 64 lowercase hex chars"),
  })
  .strict();
export type CatalogueEntry = z.infer<typeof catalogueEntrySchema>;

// One entry per game: the channel is a pointer, so rolling back is a git revert of this file
// (spec 2.2), never a rebuild. Past builds are found in git history, not stored here.
export const catalogueSchema = z
  .object({
    schemaVersion: z.literal(1),
    games: z.record(gameIdSchema, catalogueEntrySchema),
  })
  .strict()
  .superRefine((cat, ctx) => {
    for (const [key, entry] of Object.entries(cat.games)) {
      if (entry.id !== key) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["games", key, "id"],
          message: `entry id "${entry.id}" does not match its key "${key}"`,
        });
      }
    }
  });
export type Catalogue = z.infer<typeof catalogueSchema>;

export const CHANNELS = ["staging", "public"] as const;
export type Channel = (typeof CHANNELS)[number];

/** Repo-relative path of a channel's catalogue file. */
export function cataloguePath(channel: Channel): string {
  return `catalogue/${channel}.json`;
}

export function emptyCatalogue(): Catalogue {
  return { schemaVersion: 1, games: {} };
}

/** Throws a ZodError naming every bad field; the PR validation job surfaces it as a failed check. */
export function parseCatalogue(json: unknown): Catalogue {
  return catalogueSchema.parse(json);
}

/** The KV key a bundle is stored under: derived from the bytes, never from author metadata. */
export function bundleKey(id: string, contentHash: string): string {
  gameIdSchema.parse(id);
  if (!SHA256_HEX.test(contentHash)) throw new Error(`not a sha256 hex digest: ${contentHash}`);
  return `games/${id}/${contentHash}.js`;
}

const BUNDLE_KEY = /^games\/([a-z0-9][a-z0-9-]*)\/([0-9a-f]{64})\.js$/;

/** Null for any key that is not a bundle key, so GC can tell foreign keys apart from its own. */
export function parseBundleKey(key: string): { id: string; contentHash: string } | null {
  const m = BUNDLE_KEY.exec(key);
  return m ? { id: m[1]!, contentHash: m[2]! } : null;
}

export function entryKey(entry: CatalogueEntry): string {
  return bundleKey(entry.id, entry.contentHash);
}

/**
 * Point `id` at a new release. Returns a new catalogue; the input is untouched. Games are written
 * in sorted id order so two publishers produce byte-identical files and a PR diff is only the
 * entry that changed.
 */
export function upsertEntry(cat: Catalogue, entry: CatalogueEntry): Catalogue {
  const next = catalogueEntrySchema.parse(entry);
  const games = { ...cat.games, [next.id]: next };
  const sorted: Record<string, CatalogueEntry> = {};
  for (const id of Object.keys(games).sort()) sorted[id] = games[id]!;
  return { schemaVersion: 1, games: sorted };
}

/** Canonical file text: stable formatting so a re-serialised catalogue never shows a noise diff. */
export function serializeCatalogue(cat: Catalogue): string {
  return `${JSON.stringify(parseCatalogue(cat), null, 2)}\n`;
}
