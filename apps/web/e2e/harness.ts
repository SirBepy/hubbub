// The one browser harness the e2e tests share: an in-process relay (apps/server's createServer with
// the real game registry), the real apps/web served by Vite, and Playwright pages for a TV and its
// phones. settings-sync, besties-flow and the per-game round tests all build on this.
//
// Needs Playwright (not a repo dependency, resolved like .claude/skills/capture does: `npx playwright
// --version` seeds the npx cache) and a browser (installed Chrome, else Playwright's own Chromium).
// Missing Playwright FAILS, it never skips: a gate that silently stops running is how this class of
// bug ships. A git worktree whose node_modules are
// junctions into another checkout points HUBBUB_E2E_VITE_CONFIG at a Vite config that aliases
// @hubbub/* back to the worktree.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createVite, type ViteDevServer } from "vite";
import { expect } from "vitest";
import { noopLogger } from "@hubbub/relay";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import type { GameRegistry, SettingsSchema } from "@hubbub/sdk";
import { createServer as createRelay } from "../../server/src/server.js";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "../../..");
const require = createRequire(import.meta.url);

// ---- the slice of Playwright the tests touch, so they typecheck without the package -----------

export interface Locator {
  count(): Promise<number>;
  click(o?: { timeout?: number; force?: boolean }): Promise<void>;
  dispatchEvent(ev: string): Promise<void>;
  filter(o: { has?: Locator; hasText?: string | RegExp }): Locator;
  locator(sel: string): Locator;
  getByRole(role: string, o?: { name?: string | RegExp; exact?: boolean }): Locator;
  getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  getByTestId(id: string): Locator;
  nth(i: number): Locator;
  first(): Locator;
  selectOption(o: { label: string }): Promise<unknown>;
  fill(v: string): Promise<void>;
  press(key: string): Promise<void>;
  waitFor(o?: { timeout?: number; state?: "visible" | "attached" | "detached" | "hidden" }): Promise<void>;
  isEnabled(): Promise<boolean>;
  isDisabled(): Promise<boolean>;
  isVisible(): Promise<boolean>;
  getAttribute(name: string): Promise<string | null>;
  textContent(): Promise<string | null>;
  allTextContents(): Promise<string[]>;
}
/** A child frame of a page (the multi-device page embeds the TV and every phone as one). */
export interface Frame extends Pick<Locator, "locator" | "getByRole" | "getByText" | "getByTestId"> {
  url(): string;
  evaluate<T, A = undefined>(fn: (arg: A) => T, arg?: A): Promise<T>;
}
export interface Page extends Pick<Locator, "locator" | "getByRole" | "getByText" | "getByTestId"> {
  frames(): Frame[];
  goto(url: string): Promise<unknown>;
  getByPlaceholder(t: string): Locator;
  evaluate<T>(fn: (...a: never[]) => T): Promise<T>;
  on(ev: "websocket", cb: (ws: { on(ev: "framereceived", cb: (f: { payload: string | Buffer }) => void): void }) => void): void;
  on(ev: "pageerror", cb: (e: Error) => void): void;
  waitForTimeout(ms: number): Promise<void>;
  screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  setViewportSize(s: { width: number; height: number }): Promise<void>;
}
export interface Context {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}
export interface Browser {
  newContext(o: object): Promise<Context>;
  close(): Promise<void>;
}

/** The join/identity/lobby driver this repo has (see .claude/skills/capture/SKILL.md). */
export const capture = require(join(repoRoot, ".claude/skills/capture/scripts/capture-actions.cjs")) as {
  resolvePlaywright: () => { chromium: { launch(o: object): Promise<Browser> } };
  getRoomCode(page: Page): Promise<string>;
  doIdentity(page: Page, name: string): Promise<void>;
  joinRoom(page: Page, code: string): Promise<void>;
  startGame(page: Page, gameName: string, opts?: { pressStart?: boolean; timeout?: number }): Promise<string>;
  pressStart(page: Page, opts?: { timeout?: number }): Promise<void>;
};

// ---- the game roster --------------------------------------------------------------------------

/** Every game Hubbub ships. A test for each one must exist (game-rounds.test.ts), and each one must
 * be installed when the tests run: a missing game FAILS the run rather than quietly shrinking it.
 * `HUBBUB_ALLOW_MISSING_GAMES=1` is the one explicit opt-out, for a clone that has no private
 * sibling game repos (checks.yml). A new game is added here and gets a driver in e2e/drivers. */
export const EXPECTED_GAMES = ["ttt", "uttt", "music-guesser", "split-opinions", "whose-word", "besties"] as const;

/** Games the roster expects that the generated registry does not list. */
export function missingGames(): string[] {
  return EXPECTED_GAMES.filter((id) => !(id in GAME_LOGICS));
}

/** The games that live in their own (private) repos next to this one. */
export const SIBLING_GAMES = ["music-guesser", "split-opinions", "whose-word", "besties"] as const;

export const allowMissingGames = () => process.env.HUBBUB_ALLOW_MISSING_GAMES === "1";

/** Whether a missing `gameId` may be skipped: only a sibling-repo game, and only with the opt-out.
 * ttt and uttt live in packages/games, so the registry losing one is always a real failure. */
export const mayBeMissing = (gameId: string) => allowMissingGames() && (SIBLING_GAMES as readonly string[]).includes(gameId);

/** `<game repo>/src/**` for every external game the registry lists (a linked repo, so not under
 * apps/web), so Vite pre-bundles their dependencies before any page opens: a dependency first met
 * mid-test re-optimizes and reloads every open page. */
function gameSourceGlobs(): string[] {
  const globs: string[] = [];
  for (const pkg of SIBLING_GAMES) {
    try {
      globs.push(join(dirname(require.resolve(`@hubbub/game-${pkg}/package.json`)), "src/**/*.{ts,tsx}").replace(/\\/g, "/"));
    } catch {
      /* sibling repo not checked out: generate.mjs left it out of the registry too */
    }
  }
  return globs;
}

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const srv = createNetServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => ok(port));
    });
  });

/** resolvePlaywright() calls process.exit(1) when Playwright is missing, which would kill the vitest
 * worker with no readable failure; turn that into a thrown error. */
function loadPlaywright() {
  const realExit = process.exit;
  process.exit = ((code?: number) => {
    throw new Error(`Playwright not found (exit ${code}): seed the npx cache with \`npx playwright@latest --version\``);
  }) as never;
  try {
    return capture.resolvePlaywright();
  } finally {
    process.exit = realExit;
  }
}

// ---- the stack --------------------------------------------------------------------------------

export interface StackOptions {
  /** The relay's game registry; defaults to every game the manifest lists. */
  registry?: GameRegistry;
  /** The relay's settings schema for a game; defaults to the one bundled into the pages. */
  schemaFor?: (gameId: string) => SettingsSchema | null;
}

export interface Room {
  tv: Page;
  /** Every phone, in join order; the first is the host. */
  phones: Page[];
  host: Page;
  guests: Page[];
  code: string;
  /** Every gameLaunch the relay sent the TV. */
  launches: { gameId: string; setupData: unknown }[];
  /** Uncaught page errors, labelled by device, so a round test can assert a quiet console. */
  pageErrors: string[];
}

export interface Stack {
  baseUrl: string;
  relay: ReturnType<typeof createRelay>;
  /** A TV, then one phone per name in the room; the first phone is the host. */
  openRoom(names: string[]): Promise<Room>;
  /** One fresh browser context with a single page (closed with the rooms), for a test that opens a
   * page of the app itself rather than a TV and phones. */
  openPage(viewport: { width: number; height: number }): Promise<Page>;
  /** Closes the pages of every room opened so far, before the next scenario. */
  closeRooms(): Promise<void>;
  close(): Promise<void>;
}

/** Long enough for Vite and the relay to wind down with pages just closed; vitest's 10 s default
 * hook timeout is not (`afterAll(stack.close, TEARDOWN_TIMEOUT_MS)`). */
export const TEARDOWN_TIMEOUT_MS = 120_000;
export const STARTUP_TIMEOUT_MS = 120_000;

export async function startStack(opts: StackOptions = {}): Promise<Stack> {
  // First, so a missing Playwright fails before any server is started.
  const { chromium } = loadPlaywright();
  const contexts: Context[] = [];
  let relay: ReturnType<typeof createRelay> | undefined;
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;

  const closeRooms = async () => {
    for (const c of contexts.splice(0)) await c.close().catch(() => {});
  };
  const close = async () => {
    await closeRooms();
    await browser?.close().catch(() => {});
    await vite?.close().catch(() => {});
    await relay?.close().catch(() => {});
  };

  try {
    // Every page connects from 127.0.0.1, so the per-IP join and create limits the cloud relies on
    // would count the whole suite as one flood.
    relay = createRelay(0, opts.registry ?? GAME_LOGICS, { perIp: { max: 10_000, windowMs: 60_000 }, perCode: { max: 10_000, windowMs: 60_000 } }, noopLogger, opts.schemaFor);
    await relay.listening;
    const relayPort = (relay.server.address() as { port: number }).port;

    const webPort = await freePort();
    // apps/web reads its relay address from the env at serve time (config-resolve.ts).
    process.env.VITE_SERVER_URL = `ws://127.0.0.1:${relayPort}`;
    vite = await createVite({
      root: join(repoRoot, "apps/web"),
      configFile: process.env.HUBBUB_E2E_VITE_CONFIG ?? join(repoRoot, "apps/web/vite.config.ts"),
      server: { port: webPort, host: "127.0.0.1", strictPort: true },
      optimizeDeps: { entries: ["index.html", ...gameSourceGlobs()] },
      logLevel: "error",
    });
    await vite.listen();
    const baseUrl = `http://127.0.0.1:${webPort}`;
    // Installed Chrome first (what Joe's machine and GitHub's runners have), Playwright's own build second.
    const launched = await chromium.launch({ channel: "chrome", headless: true }).catch(() => chromium.launch({ headless: true }));
    browser = launched;

    const openRoom = async (names: string[]): Promise<Room> => {
      const tvCtx = await launched.newContext({ viewport: { width: 1920, height: 1080 } });
      contexts.push(tvCtx);
      const tv = await tvCtx.newPage();
      const launches: Room["launches"] = [];
      const pageErrors: string[] = [];
      tv.on("pageerror", (e) => pageErrors.push(`[tv] ${e.message}`));
      tv.on("websocket", (ws) =>
        ws.on("framereceived", (f) => {
          try {
            const m = JSON.parse(String(f.payload));
            if (m.t === "gameLaunch") launches.push({ gameId: m.gameId, setupData: m.setupData });
          } catch {
            /* not JSON */
          }
        }),
      );
      await tv.goto(baseUrl);
      const code = await capture.getRoomCode(tv);
      const phones: Page[] = [];
      for (const name of names) {
        const ctx = await launched.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        contexts.push(ctx);
        const page = await ctx.newPage();
        page.on("pageerror", (e) => pageErrors.push(`[${name}] ${e.message}`));
        // A Vite dev server that meets a dependency for the first time re-optimizes and reloads every
        // open page, and a loaded machine can starve a page past the capture helpers' waits; neither
        // is what is under test, so the phone retries from a clean profile before giving up. (A join the
        // relay accepted just before the page died would be joined again as a second player; the round
        // tests assert their player counts, so that shows up as a failure, not a silent extra.)
        for (let attempt = 1; ; attempt++) {
          try {
            await page.goto(baseUrl);
            await capture.doIdentity(page, name);
            await capture.joinRoom(page, code);
            break;
          } catch (err) {
            if (attempt >= 3) throw err;
            await page.evaluate(() => localStorage.clear()).catch(() => {});
          }
        }
        phones.push(page);
      }
      const [host, ...guests] = phones;
      return { tv, phones, host, guests, code, launches, pageErrors };
    };

    const openPage = async (viewport: { width: number; height: number }): Promise<Page> => {
      const ctx = await launched.newContext({ viewport });
      contexts.push(ctx);
      return ctx.newPage();
    };

    return { baseUrl, relay, openRoom, openPage, closeRooms, close };
  } catch (e) {
    // vitest skips afterAll when beforeAll throws, so the servers would outlive the run.
    await close();
    throw e;
  }
}

/** Runs a scenario's setup (open a room, reach the config screen) up to three times. A Vite dev
 * server can still reload a page mid-join the first time it meets a dependency, which is not what
 * is under test; every assertion after setup runs once. */
export async function withSetupRetries<T>(stack: Stack, setup: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await setup();
    } catch (err) {
      if (attempt >= 3) throw err;
      await stack.closeRooms();
    }
  }
}

// ---- reading and waiting ---------------------------------------------------------------------

export const bodyText = (page: Page) => page.evaluate(() => document.body.innerText);

/** Waits until the page's visible text matches. */
export const waitForText = (page: Page, re: RegExp, message: string, timeout = 20_000) =>
  expect.poll(async () => re.test(await bodyText(page)), { timeout, message }).toBe(true);

/** Asserts the page's visible text matches `re` the whole time: it polls through `forMs` and fails on
 * the first sample that does not. This is how a test proves "nothing advances without a press": hold
 * a screen past the old auto-advance timer and check it never moved. */
export async function holdsText(page: Page, re: RegExp, forMs: number, message: string, everyMs = 500) {
  const until = Date.now() + forMs;
  do {
    expect(re.test(await bodyText(page)), message).toBe(true);
    await page.waitForTimeout(everyMs);
  } while (Date.now() < until);
}

/** The inverse of holdsText: the text must stay absent for the whole window. */
export async function holdsNoText(page: Page, re: RegExp, forMs: number, message: string, everyMs = 500) {
  const until = Date.now() + forMs;
  do {
    expect(re.test(await bodyText(page)), message).toBe(false);
    await page.waitForTimeout(everyMs);
  } while (Date.now() < until);
}

/** Screenshots a page into `$HUBBUB_E2E_SHOTS/<name>.png` when that env var is set, else does
 * nothing: a crowd run's TV layout is judged by eye, and a normal run should not pay for it. */
export async function snap(page: Page, name: string) {
  const dir = process.env.HUBBUB_E2E_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

/** Starts a game from the host phone's lobby. Returns the phase the host's phone reaches:
 * "configuring" (the game has settings, Start not yet pressed) or "in-game". */
export function startFromLobby(room: Room, gameName: string, opts: { pressStart?: boolean } = {}) {
  return capture.startGame(room.host, gameName, opts);
}
