import { createHash } from "node:crypto";
import { checkBundleBudget } from "./budget.js";
import { bundleKey, catalogueEntrySchema, type CatalogueEntry } from "./catalogue.js";

export type IngestRefusalCode = "bad-metadata" | "empty" | "over-budget" | "sourcemap";

/** Every refusal is a thrown error: a refused bundle must never be half-stored. */
export class IngestRefusal extends Error {
  readonly code: IngestRefusalCode;
  constructor(code: IngestRefusalCode, message: string) {
    super(message);
    this.name = "IngestRefusal";
    this.code = code;
  }
}

export interface IngestInput {
  id: string;
  version: string;
  /** The game repo's commit SHA: the release identity (spec 2.3). */
  commit: string;
  bytes: Uint8Array;
}

export interface IngestPlan {
  /** Where to write the bytes in KV. */
  key: string;
  contentHash: string;
  size: number;
  /** What to put in the channel's catalogue once the bytes are stored. */
  entry: CatalogueEntry;
}

// Bundles are world-readable while game repos are private, so a sourcemap would publish the source
// (spec 2.6). Deliberately not anchored to a line start: a single-line minified bundle carries the
// comment right after code (`a();//# sourceMappingURL=...`) and browsers still honour it. The cost
// is refusing a bundle whose string literal spells out the whole marker, the safe direction.
const SOURCEMAP_COMMENT = /(?:\/\/|\/\*)[#@][ \t]*sourceMappingURL=/;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Validates a fetched bundle and decides where it is stored. The hash is computed here from the
 * bytes and never accepted from the author (2026-08-08 record, section 2.7). Pure: the caller does
 * the KV write, so a refusal can never leave a partial write behind.
 */
export function ingestBundle(input: IngestInput): IngestPlan {
  const meta = catalogueEntrySchema.omit({ contentHash: true }).safeParse({
    id: input.id,
    version: input.version,
    commit: input.commit,
  });
  if (!meta.success) {
    throw new IngestRefusal("bad-metadata", meta.error.issues.map((i) => i.message).join("; "));
  }

  const size = input.bytes.byteLength;
  if (size === 0) throw new IngestRefusal("empty", "bundle is empty");

  const budget = checkBundleBudget(size);
  if (!budget.ok) throw new IngestRefusal("over-budget", budget.reason);

  if (SOURCEMAP_COMMENT.test(new TextDecoder().decode(input.bytes))) {
    throw new IngestRefusal("sourcemap", "bundle references a sourcemap; sourcemaps are never published");
  }

  const contentHash = sha256Hex(input.bytes);
  return {
    key: bundleKey(meta.data.id, contentHash),
    contentHash,
    size,
    entry: { ...meta.data, contentHash },
  };
}
