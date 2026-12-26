import { describe, it, expect } from "vitest";
import { SELF } from "cloudflare:test";
import { assetLinksResponse, parseFingerprints } from "../src/asset-links.js";

const HEX = "ab".repeat(32);
const COLONS = HEX.toUpperCase().match(/../g)!.join(":");

describe("assetlinks.json", () => {
  it("normalises bare or colon-separated fingerprints and drops malformed ones", () => {
    expect(parseFingerprints(`${HEX}, ${COLONS.toLowerCase()},nope`)).toEqual([COLONS, COLONS]);
    expect(parseFingerprints(undefined)).toEqual([]);
  });

  it("names the app package and the configured certificate", async () => {
    const res = assetLinksResponse(HEX);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: "dev.sirbepy.hubbub", sha256_cert_fingerprints: [COLONS] },
      },
    ]);
  });

  it("is a 404 from the worker while no fingerprint is configured", async () => {
    const res = await SELF.fetch("http://worker.local/.well-known/assetlinks.json");
    expect(res.status).toBe(404);
  });
});
