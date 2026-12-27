// Phone scroll e2e: every phone game screen must be reachable by a finger on a small phone, on
// the path that ships - the game's built bundle inside the cross-origin sandbox frame.
//
// Serves two origins from this checkout with Vite: apps/sandbox (the real frame.html, frame.ts
// and CSP) and apps/controller (e2e/phone-scroll.html, the real in-game page layout around a
// SandboxFrame). No relay: the harness hands the frame a fixed state. A 360x640 touch phone then
// swipes with real touch scroll gestures and checks the controls a room got stuck behind are
// on screen and are what a tap would hit.
//
// Needs the sibling game repos built (`pnpm build` in hubbub-game-split-opinions and
// hubbub-game-music-guesser) and Playwright (resolved like the capture skill does).
// Run: pnpm e2e:phone-scroll
import { createRequire } from "node:module";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const require = createRequire(import.meta.url);
const { resolvePlaywright } = require(join(repoRoot, ".claude/skills/capture/scripts/capture-actions.cjs"));
const { chromium } = resolvePlaywright();

const VIEWPORT = { width: 360, height: 640 };
const GAME_REPOS = { "split-opinions": "hubbub-game-split-opinions", "music-guesser": "hubbub-game-music-guesser" };

/** The game repos sit beside the main checkout, which a Conductor worktree is nested inside, so
 * walk up until a directory holds the sibling. HUBBUB_GAME_REPOS names that directory outright
 * for a checkout that lives somewhere else (a temp worktree). */
function findBundle(repoDir) {
  if (process.env.HUBBUB_GAME_REPOS) {
    const pinned = join(process.env.HUBBUB_GAME_REPOS, repoDir, "dist", "bundle.js");
    if (existsSync(pinned)) return pinned;
    throw new Error(`No built bundle at ${pinned}: run \`pnpm build\` in that repo first.`);
  }
  for (let dir = repoRoot; ; dir = dirname(dir)) {
    const candidate = join(dir, repoDir, "dist", "bundle.js");
    if (existsSync(candidate)) return candidate;
    if (dirname(dir) === dir) throw new Error(`No built bundle for ${repoDir}: run \`pnpm build\` in that repo first.`);
  }
}

function freePort() {
  return new Promise((ok, fail) => {
    const srv = createNetServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => ok(port));
    });
  });
}

const BUNDLE_ROUTE = /^\/games\/([a-zA-Z0-9._-]{1,64})\/[a-zA-Z0-9._-]{1,64}\.js$/;

/** Ahead of apps/sandbox's own dev route, which reads the generated games manifest: a worktree's
 * manifest finds no sibling repos, so it would 404 every game. Same headers as that route. */
function bundleRoute(bundles) {
  return {
    name: "phone-scroll-bundles",
    enforce: "pre",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = req.url ? BUNDLE_ROUTE.exec(req.url.split("?")[0]) : null;
        const file = match && bundles[match[1]];
        if (!file) return next();
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Cache-Control", "no-store");
        res.end(readFileSync(file));
      });
    },
  };
}

/** Each case: the screen, a point to start swiping from, and the controls that must end up on
 * screen. `swipeFrom` is a fraction of the viewport height. */
const CASES = [
  {
    scenario: "split-opinions-answering",
    // Inside the frame: the answer list scrolls inside the game's own document.
    swipeFrom: 0.6,
    targets: [{ role: "button", name: "Taking out the rubbish" }],
  },
  {
    scenario: "music-guesser-final",
    waitFor: (page) => page.getByText("Scoreboard", { exact: true }).waitFor({ timeout: 10_000 }),
    // On the scoreboard: the shell's body scrolls first, down to the game's own end controls.
    swipeFrom: 0.35,
    targets: [
      { role: "button", name: "REMATCH" },
      { role: "button", name: "BACK TO LOBBY" },
    ],
  },
];

/** Raw touch events, finger down, drag, lift: Input.synthesizeScrollGesture scrolled nothing
 * at all here, in either the shell or the frame. */
async function swipeUp(page, cdp, fromY) {
  const x = Math.round(VIEWPORT.width / 2);
  const startY = Math.round(VIEWPORT.height * fromY);
  const STEPS = 12;
  const travel = Math.round(VIEWPORT.height * 0.3);
  for (let i = 0; i < 6; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: startY }] });
    for (let s = 1; s <= STEPS; s++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: startY - Math.round((travel * s) / STEPS) }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(250);
  }
}

/** On screen AND the topmost thing at its own centre, so a sticky dock or an overlay drawn over
 * it counts as unreachable, same as a finger would find it. */
async function reachable(frame, target) {
  const handle = await frame.getByRole(target.role, { name: target.name }).elementHandle({ timeout: 10_000 });
  const box = await handle.boundingBox(); // main-page coordinates, frame offset included
  if (!box) return { ok: false, why: "not rendered" };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  if (cy < 0 || cy > VIEWPORT.height) return { ok: false, why: `centre at y=${Math.round(cy)}, viewport is ${VIEWPORT.height}` };
  const topmost = await handle.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === el || el.contains(hit);
  });
  // A frame squeezed shorter than the control clips it without moving its box out of the page.
  const frameBox = await (await frame.frameElement()).boundingBox();
  const insideFrame = frameBox && cy >= frameBox.y && cy <= frameBox.y + frameBox.height;
  if (!insideFrame) return { ok: false, why: `outside its frame (frame ${Math.round(frameBox?.height ?? 0)}px tall)` };
  return topmost ? { ok: true } : { ok: false, why: "covered by something else" };
}

async function main() {
  const bundles = Object.fromEntries(Object.entries(GAME_REPOS).map(([id, dir]) => [id, findBundle(dir)]));
  const [shellPort, sandboxPort] = [await freePort(), await freePort()];
  const shellOrigin = `http://127.0.0.1:${shellPort}`;
  const sandboxOrigin = `http://127.0.0.1:${sandboxPort}`;

  // A Conductor worktree links node_modules from the main checkout, outside this workspace root,
  // so Vite would 403 every dependency file without this. Merged into each config's own list.
  const fsAllow = { allow: [realpathSync(join(repoRoot, "node_modules"))] };

  // Read when apps/sandbox's config loads: the frame CSP's frame-ancestors must name this shell.
  process.env.HUBBUB_SHELL_ORIGIN = shellOrigin;
  const sandbox = await createServer({
    configFile: join(repoRoot, "apps/sandbox/vite.config.ts"),
    root: join(repoRoot, "apps/sandbox"),
    server: { host: "127.0.0.1", port: sandboxPort, strictPort: true, hmr: false, fs: fsAllow },
    plugins: [bundleRoute(bundles)],
    // The config's build input is cwd-relative, which the dep scan trips on from here.
    optimizeDeps: { entries: ["frame.html"] },
    logLevel: "warn",
  });
  const shell = await createServer({
    configFile: join(repoRoot, "apps/controller/vite.config.ts"),
    root: join(repoRoot, "apps/controller"),
    mode: "development",
    server: { host: "127.0.0.1", port: shellPort, strictPort: true, hmr: false, fs: fsAllow },
    logLevel: "warn",
  });
  await sandbox.listen();
  await shell.listen();

  // Installed Chrome first: Playwright's downloaded browsers have vanished from this machine
  // between runs, and the npx-cached Playwright may not match the one that was downloaded.
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  const failures = [];
  try {
    for (const c of CASES) {
      // Scale 1: at 2, mobile emulation laid the cross-origin frame out at half its width and
      // height (164px inside a 328px iframe), which no real phone does.
      const context = await browser.newContext({ viewport: VIEWPORT, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await page.goto(`${shellOrigin}/e2e/phone-scroll.html?scenario=${c.scenario}&sandbox=${encodeURIComponent(sandboxOrigin)}`);
      const frame = await (await page.waitForSelector('iframe[title="Game"]')).contentFrame();
      await frame.getByRole(c.targets[0].role, { name: c.targets[0].name }).waitFor({ state: "attached", timeout: 20_000 });
      if (c.waitFor) await c.waitFor(page);
      const frameError = await page.evaluate(() => document.body.dataset.frameError);
      if (frameError) throw new Error(`${c.scenario}: the frame reported "${frameError}"`);

      const cdp = await context.newCDPSession(page);
      await swipeUp(page, cdp, c.swipeFrom);
      for (const t of c.targets) {
        const r = await reachable(frame, t);
        console.log(`${r.ok ? "PASS" : "FAIL"} ${c.scenario}: "${t.name}"${r.ok ? "" : ` - ${r.why}`}`);
        if (!r.ok) failures.push(`${c.scenario} "${t.name}": ${r.why}`);
      }
      if (process.env.PHONE_SCROLL_SHOTS) await page.screenshot({ path: join(process.env.PHONE_SCROLL_SHOTS, `${c.scenario}.png`) });
      if (errors.length) failures.push(`${c.scenario} page errors: ${errors.join(" | ")}`);
      await context.close();
    }
  } finally {
    await browser.close();
    await shell.close();
    await sandbox.close();
  }
  if (failures.length) {
    console.error(`\n${failures.length} unreachable:\n- ${failures.join("\n- ")}`);
    process.exit(1);
  }
  console.log("\nAll phone game controls reachable at 360x640.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
