import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { webHeadersFile } from "./build-headers";

// The page Play Console links (https://hubbub.sirbepy.dev/privacy). Vite copies apps/web/public
// into dist verbatim, so the source file is the built page.
const html = readFileSync(new URL("../public/privacy/index.html", import.meta.url), "utf8");
const csp = webHeadersFile({ sandboxUrl: "https://games.example.dev/" }).match(/Content-Security-Policy: (.+)/)?.[1] ?? "";

describe("privacy page", () => {
  it("has no placeholder left to fill in", () => {
    expect(html).not.toMatch(/<(CONTACT|DATE|STATE)\b/i);
    expect(html).not.toMatch(/\b(TODO|TBD|FIXME|lorem)\b/i);
    expect(html).toMatch(/Effective \d{1,2} \w+ \d{4}/);
    expect(html).toContain("https://github.com/SirBepy/hubbub/issues");
    // The retention sentence names the real idle window (ROOM_IDLE_MS, packages/relay/src/room.ts).
    expect(html).toContain("10 minutes");
    // The sandbox CSP lets game frames load previews from these hosts (packages/sandbox/src/csp.ts).
    expect(html).toMatch(/Deezer/);
    expect(html).toMatch(/Apple/);
  });

  // The whole shell origin sends the tightened CSP (default-src 'self', scripts 'self'), so a
  // script, an event handler or a remote asset would be blocked or would break offline.
  it("loads under the shell's CSP: no script, no handler, no asset from another origin", () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    const remote = [
      ...html.matchAll(/<(?:link|img|source|video|audio|iframe|embed|object)\b[^>]*\b(?:src|href|data)\s*=\s*["']([^"']+)["']/gi),
      ...html.matchAll(/url\(\s*["']?([^"')]+)/gi),
      ...html.matchAll(/@import\s+["']?([^"';\s]+)/gi),
    ].map((m) => m[1]).filter((u) => /^(https?:)?\/\//i.test(u));
    expect(remote).toEqual([]);
  });

  it("is the only copy of the policy", () => {
    const pointer = readFileSync(new URL("../../../play/privacy-policy.md", import.meta.url), "utf8");
    expect(pointer).toContain("apps/web/public/privacy/index.html");
    expect(pointer).not.toMatch(/<CONTACT|<DATE/);
  });
});
