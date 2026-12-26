import { describe, expect, it } from "vitest";
import { webHeadersFile } from "./build-headers";

// Written into dist/_headers at build time, where the Worker's static assets read it
// (apps/worker/wrangler.jsonc).
const text = webHeadersFile({ sandboxUrl: "https://games.example.dev/" });
/** The indented header lines under one path line. */
const rule = (path: string) => {
  const lines = text.split("\n");
  const start = lines.indexOf(path);
  if (start < 0) return "";
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("  ")) break;
    body.push(line.trim());
  }
  return body.join("\n");
};

describe("web _headers", () => {
  it("caches Vite's content-hashed /assets/* chunks for a year", () => {
    expect(rule("/assets/*")).toBe("Cache-Control: public, max-age=31536000, immutable");
  });

  it("never caches the entry document immutably, since it names each deploy's chunks", () => {
    expect(text.match(/immutable/g)).toHaveLength(1);
    expect(rule("/*")).not.toContain("Cache-Control");
  });

  // The shell embeds untrusted game frames and keeps reconnect and screen tokens in storage.
  it("sends the shell's CSP, nosniff and anti-framing headers on every path", () => {
    const all = rule("/*");
    expect(all).toContain("X-Content-Type-Options: nosniff");
    expect(all).toContain("Referrer-Policy: no-referrer");
    expect(all).toContain("X-Frame-Options: DENY");
    const csp = all.match(/Content-Security-Policy: (.+)/)?.[1] ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toMatch(/(^|; )frame-src https:\/\/games\.example\.dev(;|$)/);
  });

  it("frames nothing when the build has no sandbox origin, since the shell then refuses games anyway", () => {
    expect(webHeadersFile({ sandboxUrl: undefined })).toContain("frame-src 'none'");
  });
});
