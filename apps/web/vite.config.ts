import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { gameRepoFsAllow } from "../../vite.game-repos";
import { sandboxDefines } from "../../vite.sandbox-mode";
import { webHeadersFile } from "./src/build-headers";

/** Writes the `_headers` file the Worker's static assets serve (apps/worker/wrangler.jsonc). Built
 * in code, not kept in public/, because the CSP names the sandbox origin this deploy frames. */
function shellHeaders(sandboxUrl: string | undefined): Plugin {
  let outDir = "";
  return {
    name: "hubbub-shell-headers",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      writeFileSync(resolve(outDir, "_headers"), webHeadersFile({ sandboxUrl }));
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), shellHeaders(loadEnv(mode, process.cwd(), "VITE_").VITE_SANDBOX_URL)],
  define: sandboxDefines(mode),
  // Same shadow-build risk as apps/screen/apps/controller's own vite.config.ts, now for the
  // two reused app packages too: exclude so esbuild's crawler never pre-bundles a stale copy.
  // `entries` hands the scanner the two excluded trees' own sources: it never crawls an excluded
  // package's imports, so qrcode and the phosphor deep paths were found mid-load, and the
  // re-optimization 504'd the phone's first controller chunk (cold cache, 2026-12-26).
  optimizeDeps: {
    exclude: ["@hubbub/ui", "@hubbub/screen", "@hubbub/controller"],
    entries: [
      "index.html",
      "multi.html",
      "../screen/src/**/*.{ts,tsx}",
      "../controller/src/**/*.{ts,tsx}",
      "!**/*.test.{ts,tsx}",
    ],
  },
  server: { host: true, port: 5175, fs: { allow: gameRepoFsAllow() } }, // host:true exposes on LAN
}));
