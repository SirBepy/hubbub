// Relative, not "@hubbub/sandbox/csp": vite.config.ts imports this file, and esbuild bundles the
// config with bare specifiers externalised, which would leave Node loading raw TypeScript.
import { SHELL_SECURITY_HEADERS, shellCsp } from "../../../packages/sandbox/src/csp";

/** Cloudflare Workers static-assets `_headers` for the shell origin. Rules whose paths both match
 * are merged, so `/assets/*` gets the `/*` security headers and its own cache rule. */
export function webHeadersFile(o: { sandboxUrl: string | undefined }): string {
  const frameOrigins = o.sandboxUrl ? [new URL(o.sandboxUrl).origin] : [];
  const rules: [string, Record<string, string>][] = [
    ["/*", { ...SHELL_SECURITY_HEADERS, "Content-Security-Policy": shellCsp({ frameOrigins }) }],
    // Vite content-hashes every file it emits here, so a changed file always gets a new URL. The
    // entry document is not in it: it names each deploy's chunks and must revalidate.
    ["/assets/*", { "Cache-Control": "public, max-age=31536000, immutable" }],
  ];
  return rules.map(([path, h]) => [path, ...Object.entries(h).map(([k, v]) => `  ${k}: ${v}`)].join("\n")).join("\n\n") + "\n";
}
