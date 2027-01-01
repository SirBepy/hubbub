// Spec 2026-08-11 section 5a item 1, raised to 768 KiB by Joe on 2026-09-04 (the 512 KiB it
// first carried is superseded). Raw stored bytes, not gzip: KV stores and serves the raw file, and
// gzip is only a transport negotiation, so the check measures what is actually kept.
export const MAX_BUNDLE_BYTES = 768 * 1024;

export type BudgetResult =
  | { ok: true; bytes: number; limit: number }
  | { ok: false; bytes: number; limit: number; overBy: number; reason: string };

/** Hard failure, not a report: a caller that ignores `ok` is a bug, so ingest throws on it. */
export function checkBundleBudget(bytes: number, limit: number = MAX_BUNDLE_BYTES): BudgetResult {
  if (!Number.isInteger(bytes) || bytes < 0) {
    return {
      ok: false,
      bytes,
      limit,
      overBy: 0,
      reason: `bundle size must be a non-negative integer byte count, got ${bytes}`,
    };
  }
  if (bytes > limit) {
    const overBy = bytes - limit;
    return {
      ok: false,
      bytes,
      limit,
      overBy,
      reason: `bundle is ${bytes} bytes, ${overBy} over the ${limit} byte (${limit / 1024} KiB) budget`,
    };
  }
  return { ok: true, bytes, limit };
}
