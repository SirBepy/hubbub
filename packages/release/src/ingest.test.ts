import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAX_BUNDLE_BYTES } from "./budget.js";
import { IngestRefusal, ingestBundle, type IngestInput } from "./ingest.js";

const enc = (s: string) => new TextEncoder().encode(s);
const input = (bytes: Uint8Array, over: Partial<IngestInput> = {}): IngestInput => ({
  id: "tap-race",
  version: "1.2.3",
  commit: "a".repeat(40),
  bytes,
  ...over,
});

function refusal(fn: () => unknown): IngestRefusal {
  try {
    fn();
  } catch (e) {
    if (e instanceof IngestRefusal) return e;
    throw e;
  }
  throw new Error("expected an IngestRefusal");
}

describe("ingestBundle", () => {
  it("hashes the bytes itself and keys storage by that hash", () => {
    const bytes = enc("export const x = 1;\n");
    const want = createHash("sha256").update(bytes).digest("hex");
    const plan = ingestBundle(input(bytes));
    expect(plan.contentHash).toBe(want);
    expect(plan.key).toBe(`games/tap-race/${want}.js`);
    expect(plan.size).toBe(bytes.byteLength);
    expect(plan.entry).toEqual({ id: "tap-race", version: "1.2.3", commit: "a".repeat(40), contentHash: want });
  });

  it("gives identical bytes the same key and different bytes a different one", () => {
    const a = ingestBundle(input(enc("a")));
    expect(ingestBundle(input(enc("a"))).key).toBe(a.key);
    expect(ingestBundle(input(enc("b"))).key).not.toBe(a.key);
  });

  it("refuses a bundle over the budget and accepts one exactly at it", () => {
    expect(refusal(() => ingestBundle(input(new Uint8Array(MAX_BUNDLE_BYTES + 1)))).code).toBe("over-budget");
    expect(ingestBundle(input(new Uint8Array(MAX_BUNDLE_BYTES).fill(0x20))).size).toBe(MAX_BUNDLE_BYTES);
  });

  it("refuses an empty bundle", () => {
    expect(refusal(() => ingestBundle(input(new Uint8Array()))).code).toBe("empty");
  });

  it("refuses a bundle that references a sourcemap", () => {
    const js = "export{};\n//# sourceMappingURL=bundle.js.map\n";
    expect(refusal(() => ingestBundle(input(enc(js)))).code).toBe("sourcemap");
    expect(refusal(() => ingestBundle(input(enc("a{}\n/*# sourceMappingURL=a.css.map */")))).code).toBe("sourcemap");
  });

  it("refuses a sourcemap comment that follows code on the same line", () => {
    expect(refusal(() => ingestBundle(input(enc("a();//# sourceMappingURL=a.js.map")))).code).toBe("sourcemap");
    const inline = "a();/*# sourceMappingURL=data:application/json;base64,e30= */";
    expect(refusal(() => ingestBundle(input(enc(inline)))).code).toBe("sourcemap");
  });

  it("lets code that only names sourceMappingURL through", () => {
    expect(ingestBundle(input(enc("const key = 'sourceMappingURL';\n"))).size).toBeGreaterThan(0);
  });

  it("refuses bad metadata before looking at the bytes", () => {
    const bytes = enc("x");
    expect(refusal(() => ingestBundle(input(bytes, { id: "../evil" }))).code).toBe("bad-metadata");
    expect(refusal(() => ingestBundle(input(bytes, { commit: "HEAD" }))).code).toBe("bad-metadata");
    expect(refusal(() => ingestBundle(input(bytes, { version: "v1" }))).code).toBe("bad-metadata");
  });
});
