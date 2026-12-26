// Digital Asset Links for the Android controller (apps/controller-android). Android only opens a
// https://hubbub.sirbepy.dev/?room=CODE link straight in the app, instead of the browser, once
// this file lists the SHA-256 of the certificate the installed APK is signed with. The
// fingerprint is a deploy-time var (docs/android.md), so no keystore detail lives in the repo.
export const ANDROID_PACKAGE = "dev.sirbepy.hubbub";
export const ASSET_LINKS_PATH = "/.well-known/assetlinks.json";

const HEX64 = /^[0-9A-F]{64}$/;

/** Comma-separated fingerprints, with or without colons, to Android's AA:BB:... form. */
export function parseFingerprints(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((f) => f.replace(/[:\s]/g, "").toUpperCase())
    .filter((f) => HEX64.test(f))
    .map((f) => f.match(/../g)!.join(":"));
}

/** 404 until a fingerprint is configured, so an unsigned deploy never claims the links. */
export function assetLinksResponse(raw: string | undefined): Response {
  const fingerprints = parseFingerprints(raw);
  if (fingerprints.length === 0) return new Response(null, { status: 404 });
  const body = [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: fingerprints },
    },
  ];
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  });
}
