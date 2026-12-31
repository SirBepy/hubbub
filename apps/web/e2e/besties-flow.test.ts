// Besties plays a full prompt word by word, and nothing moves on until someone presses a button.
//
// Real browsers against a local build, set up like settings-sync.test.ts (one in-process relay with
// the real game registry, the real apps/web served by Vite, a TV page and three phone pages). The
// room plays one prompt through the flow a party actually has:
//   - the TV shows one word; every other player taps a close word of their own on their phone, or
//     "I have nothing";
//   - a claim goes to a vote of everyone but the word's writer and the claimer;
//   - a settled word stays up until the host (or the word's writer) presses Next;
//   - after the last word the TV shows the scores and waits for the host's Continue.
// The point of the test is the waiting: at every stage it sits past the old auto-advance timers
// (a 9 s claim window, a 15 s vote, a 9 s scores pause) and asserts the TV did not move.
//
// Needs Playwright and Chrome, resolved exactly as in settings-sync.test.ts; a missing one FAILS the
// test. A git worktree whose node_modules are junctions into another checkout points
// HUBBUB_E2E_VITE_CONFIG at a Vite config that aliases the game and @hubbub/* back to the worktree.
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer as createVite, type ViteDevServer } from "vite";
import { noopLogger } from "@hubbub/relay";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { createServer as createRelay } from "../../server/src/server.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const require = createRequire(import.meta.url);
const capture = require(join(repoRoot, ".claude/skills/capture/scripts/capture-actions.cjs")) as {
  resolvePlaywright: () => { chromium: { launch(o: object): Promise<Browser> } };
  getRoomCode(page: Page): Promise<string>;
  doIdentity(page: Page, name: string): Promise<void>;
  joinRoom(page: Page, code: string): Promise<void>;
  startGame(page: Page, gameName: string, opts?: { pressStart?: boolean }): Promise<string>;
};

// Just the slice of Playwright this file touches, so the file typechecks without the package.
interface Locator {
  count(): Promise<number>;
  click(o?: { timeout?: number }): Promise<void>;
  fill(v: string): Promise<void>;
  nth(i: number): Locator;
  first(): Locator;
  waitFor(o?: { timeout?: number }): Promise<void>;
}
interface Page {
  goto(url: string): Promise<unknown>;
  locator(sel: string): Locator;
  getByRole(role: string, o?: { name?: string | RegExp; exact?: boolean }): Locator;
  evaluate<T>(fn: (...a: never[]) => T): Promise<T>;
  waitForTimeout(ms: number): Promise<void>;
}
interface Context { newPage(): Promise<Page>; close(): Promise<void> }
interface Browser { newContext(o: object): Promise<Context>; close(): Promise<void> }

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const srv = createNetServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => ok(port));
    });
  });

/** `<game repo>/src/**` of every external game, so Vite pre-bundles their dependencies before any
 * page opens (a dependency first met mid-test re-optimizes and reloads every open page). */
function gameSourceGlobs(): string[] {
  const globs: string[] = [];
  for (const pkg of ["music-guesser", "split-opinions", "whose-word", "besties"]) {
    try {
      globs.push(join(dirname(require.resolve(`@hubbub/game-${pkg}/package.json`)), "src/**/*.{ts,tsx}").replace(/\\/g, "/"));
    } catch {
      /* sibling repo not checked out: generate.mjs left it out of the registry too */
    }
  }
  return globs;
}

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

const hasBesties = "besties" in GAME_LOGICS;

let relay: ReturnType<typeof createRelay>;
let vite: ViteDevServer;
let browser: Browser;
let baseUrl = "";
const contexts: Context[] = [];

async function closeAll() {
  for (const c of contexts.splice(0)) await c.close().catch(() => {});
  await browser?.close().catch(() => {});
  await vite?.close().catch(() => {});
  await relay?.close().catch(() => {});
}

beforeAll(async () => {
  if (!hasBesties) return;
  const { chromium } = loadPlaywright();
  try {
    // Every page connects from 127.0.0.1, so the per-IP limits the cloud relies on would count the
    // whole suite as one flood.
    relay = createRelay(0, GAME_LOGICS, { perIp: 10_000, perCode: 10_000 }, noopLogger);
    await relay.listening;
    const relayPort = (relay.server.address() as { port: number }).port;
    const webPort = await freePort();
    process.env.VITE_SERVER_URL = `ws://127.0.0.1:${relayPort}`;
    vite = await createVite({
      root: join(repoRoot, "apps/web"),
      configFile: process.env.HUBBUB_E2E_VITE_CONFIG ?? join(repoRoot, "apps/web/vite.config.ts"),
      server: { port: webPort, host: "127.0.0.1", strictPort: true },
      optimizeDeps: { entries: ["index.html", ...gameSourceGlobs()] },
      logLevel: "error",
    });
    await vite.listen();
    baseUrl = `http://127.0.0.1:${webPort}`;
    browser = await chromium.launch({ channel: "chrome", headless: true }).catch(() => chromium.launch({ headless: true }));
  } catch (e) {
    // vitest skips afterAll when beforeAll throws, so the servers would outlive the run.
    await closeAll();
    throw e;
  }
}, 120_000);

afterAll(closeAll);

// ---- driving the pages --------------------------------------------------------------------

const bodyText = (page: Page) => page.evaluate(() => document.body.innerText);

/** Waits until the page's visible text matches. */
const waitForText = (page: Page, re: RegExp, message: string, timeout = 20_000) =>
  expect.poll(async () => re.test(await bodyText(page)), { timeout, message }).toBe(true);

/** What the TV says about where the reveal is, e.g. { at: 3, of: 9 }; null off the reveal. */
async function wordOnTv(tv: Page): Promise<{ at: number; of: number } | null> {
  const m = /word\s+(\d+)\s+of\s+(\d+)/i.exec(await bodyText(tv));
  return m ? { at: Number(m[1]), of: Number(m[2]) } : null;
}

const NEXT = /^(Next word|Next player|Show the scores)/;
const hostNext = (host: Page) => host.getByRole("button", { name: NEXT });

/** A TV, then the given players' phones in the room; the first phone is the host. */
async function openRoom(names: string[]): Promise<{ tv: Page; phones: Page[] }> {
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  contexts.push(tvCtx);
  const tv = await tvCtx.newPage();
  await tv.goto(baseUrl);
  const code = await capture.getRoomCode(tv);
  const phones: Page[] = [];
  for (const name of names) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    contexts.push(ctx);
    const page = await ctx.newPage();
    await page.goto(baseUrl);
    await capture.doIdentity(page, name);
    await capture.joinRoom(page, code);
    phones.push(page);
  }
  return { tv, phones };
}

/** Types the three words and sends them. */
async function writeWords(phone: Page, words: string[]) {
  const fields = phone.locator("input.ph-field");
  await fields.first().waitFor({ timeout: 30_000 });
  for (let i = 0; i < words.length; i++) await fields.nth(i).fill(words[i]);
  await phone.getByRole("button", { name: "Send", exact: true }).click();
}

// The old reveal moved on by itself after a 9 s claim window, a 15 s vote and a 9 s scores pause.
const PAST_OLD_CLAIM_WINDOW = 11_000;
const PAST_OLD_VOTE = 16_000;

describe.skipIf(!hasBesties)("Besties reveal goes one word at a time and waits for a press", () => {
  it(
    "claims, votes and moves on only when someone presses a button",
    { timeout: 240_000 },
    async () => {
      const { tv, phones } = await openRoom(["Ana", "Bo", "Cy"]);
      const [ana, bo, cy] = phones;

      // Default settings: three prompts, no board, no write timer. The phones show the write form
      // once the game has launched (writeWords waits for it).
      await capture.startGame(ana, "Besties");

      // Ana and Bo both write "tacos": the one pair that should become besties.
      await Promise.all([
        writeWords(ana, ["tacos", "pizza", "soup"]),
        writeWords(bo, ["tacos", "sushi", "rice"]),
        writeWords(cy, ["salad", "curry", "ramen"]),
      ]);

      // Nobody is matched for the room: the TV starts on Ana's first word and waits for answers.
      await waitForText(tv, /word\s+1\s+of\s+9/i, "the TV never reached the first word of nine");
      await waitForText(tv, /Close word\?/i, "the TV does not ask for close words");
      expect(await wordOnTv(tv)).toEqual({ at: 1, of: 9 });

      // Bo claims "tacos". Cy has not answered, so the word waits well past the old claim window.
      await bo.getByRole("button", { name: /^tacos/i }).click();
      await bo.waitForTimeout(PAST_OLD_CLAIM_WINDOW);
      expect(await wordOnTv(tv)).toEqual({ at: 1, of: 9 });
      expect(await bodyText(tv)).toMatch(/Close word\?/i);

      // Cy answers: now the room votes. The vote waits for Cy past the old vote timer.
      await cy.getByRole("button", { name: /I have nothing/i }).click();
      await waitForText(tv, /Vote on your phone/i, "a claim did not open a vote");
      await cy.waitForTimeout(PAST_OLD_VOTE);
      expect(await bodyText(tv)).toMatch(/Vote on your phone/i);
      expect(await wordOnTv(tv)).toEqual({ at: 1, of: 9 });

      // The vote closes on the last ballot, and the settled word stays on the TV.
      await cy.getByRole("button", { name: /same vibe/i }).click();
      await waitForText(tv, /Besties with/i, "the approved claim did not make a bestie pair");
      await waitForText(tv, /presses Next/i, "the TV does not say who moves on");
      await tv.waitForTimeout(PAST_OLD_VOTE);
      expect(await wordOnTv(tv)).toEqual({ at: 1, of: 9 });
      expect(await bodyText(tv)).toMatch(/Besties with/i);
      await hostNext(ana).waitFor({ timeout: 5_000 });

      // The host presses Next: only now is it the second word.
      await hostNext(ana).click();
      await waitForText(tv, /word\s+2\s+of\s+9/i, "Next did not move to the second word");

      // The other eight words: everyone has nothing, then waits for the host. Each settled word
      // sits for a moment (a timer is the thing under test) before the host presses Next.
      let presses = 1;
      for (let guard = 0; guard < 20; guard++) {
        const word = await wordOnTv(tv);
        if (!word) break;
        // A phone can lag the TV by a beat: act on it only once it shows this word, or a stale
        // Next from the word before would be pressed.
        for (const phone of phones) await waitForText(phone, new RegExp(`Word\\s+${word.at}\\s+of`, "i"), `a phone never showed word ${word.at}`);
        // A word after the first sits unanswered past the old claim window too: the open stage of
        // every word waits, not just the first.
        if (word.at === 2) {
          await ana.waitForTimeout(PAST_OLD_CLAIM_WINDOW);
          expect(await wordOnTv(tv)).toEqual(word);
          expect(await bodyText(tv)).toMatch(/Close word\?/i);
        }
        await expect
          .poll(
            async () => {
              for (const phone of phones) {
                const none = phone.locator('button.ph-group.none[aria-pressed="false"]');
                if ((await none.count()) > 0) await none.first().click();
              }
              // The TV only says who presses Next once the word is settled; the host's button
              // reads "Next word" while claims are still open too, so it cannot tell.
              return /presses Next/i.test(await bodyText(tv));
            },
            { timeout: 20_000, message: `word ${word.at} never settled once everyone answered` },
          )
          .toBe(true);
        await ana.waitForTimeout(1_500);
        expect(await wordOnTv(tv)).toEqual(word);
        await hostNext(ana).click();
        presses++;
        if (word.at === word.of) break;
        await waitForText(tv, new RegExp(`word\\s+${word.at + 1}\\s+of\\s+${word.of}`, "i"), `Next did not move past word ${word.at}`);
      }
      expect(presses).toBe(9);

      // After the last word: the scores, which also wait past the old pause for the host.
      await waitForText(tv, /host presses Continue/i, "the scores never showed after the last word");
      await tv.waitForTimeout(PAST_OLD_CLAIM_WINDOW);
      expect(await bodyText(tv)).toMatch(/host presses Continue/i);
      expect(await wordOnTv(tv)).toBeNull();
      await ana.getByRole("button", { name: "Continue", exact: true }).waitFor({ timeout: 5_000 });
    },
  );
});
