// Settings stay in sync across a TV and its phones, for every game that has a settings schema.
//
// Real browsers against a local build: one in-process relay (apps/server, the same createServer
// `pnpm dev` runs, with the real game registry) and the real apps/web served by Vite. Per game, a TV
// page and three phone pages (host + two guests, the most any game's minPlayers asks) join a room,
// the host phone opens the game's config screen, and the test asserts:
//   (a) the host phone lists exactly the settings the TV lists, which are exactly the settings the
//       relay validates against;
//   (b) changing each setting on the phone shows on the TV and the phone, and the guests' phones
//       stay on their waiting panel;
//   (c) Start launches the game with the values the host picked.
// A second scenario runs the relay on a DIFFERENT schema than the one bundled into the pages, which
// is exactly the Android app's situation: its bundle is frozen at install time, the room's game is
// not. The pages must follow the relay.
//
// Needs Playwright (not a repo dependency, resolved like .claude/skills/capture does: `npx playwright
// --version` seeds the npx cache) and Chrome. A missing one FAILS the test, it never skips: a gate
// that silently stops running is how this class of bug ships. A git worktree whose node_modules are
// junctions into another checkout points HUBBUB_E2E_VITE_CONFIG at a Vite config that aliases
// @hubbub/* back to the worktree.
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createServer as createVite, type ViteDevServer } from "vite";
import { noopLogger } from "@hubbub/relay";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { visibleSettingsFields, type SettingsField, type SettingsSchema } from "@hubbub/sdk";
import { createServer as createRelay } from "../../server/src/server.js";
import { configControlKind, stepperOptions } from "../../controller/src/config-controls.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const require = createRequire(import.meta.url);
// The one join/identity/lobby driver this repo has (see .claude/skills/capture/SKILL.md).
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
  click(): Promise<void>;
  filter(o: { has: Locator }): Locator;
  locator(sel: string): Locator;
  getByRole(role: string, o?: { name?: string; exact?: boolean }): Locator;
  selectOption(o: { label: string }): Promise<unknown>;
  fill(v: string): Promise<void>;
  waitFor(o?: { timeout?: number }): Promise<void>;
  allTextContents(): Promise<string[]>;
}
interface Page extends Pick<Locator, "locator" | "getByRole"> {
  goto(url: string): Promise<unknown>;
  evaluate<T>(fn: (...a: never[]) => T): Promise<T>;
  on(ev: "websocket", cb: (ws: { on(ev: "framereceived", cb: (f: { payload: string | Buffer }) => void): void }) => void): void;
  getByText(t: string, o?: { exact?: boolean }): Locator;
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

/** `<game repo>/src/**` for every external game the registry lists (a linked repo, so not under apps/web). */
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

// Games whose setup() reaches the internet (Music Guesser asks Deezer for songs) cannot be started
// in an offline run, so only their settings are checked.
const NEEDS_NETWORK_TO_START = new Set(["music-guesser"]);
// What a game's setup receives for a given pick, for games where that is checkable offline.
const STARTS_WITH: Record<string, { picks: Record<string, string>; setupData: Record<string, unknown> }> = {
  besties: {
    picks: { board: "on", grid: "4", writeTimer: "30" },
    setupData: { options: { prompts: 3, writeTimer: 30, board: true, grid: 4 } },
  },
};

// The relay's schema for a game. `serverSchemaOverride` lets one scenario make it differ from the
// copy bundled into the pages.
let serverSchemaOverride: ((gameId: string, real: SettingsSchema) => SettingsSchema) | null = null;
const bundledSchemas = new Map<string, SettingsSchema>();
const relaySchema = (gameId: string): SettingsSchema | null => {
  const real = bundledSchemas.get(gameId) ?? null;
  return real && serverSchemaOverride ? serverSchemaOverride(gameId, real) : real;
};

// The games that carry a settings schema. generate.mjs leaves out a sibling repo that is not checked
// out, so a clone without the game repos (checks.yml) has none of them and runs no browser here;
// deploy.yml checks every game out and sets HUBBUB_REQUIRE_GAME_SETTINGS=1, which turns "a game
// is missing" from a quiet skip into a failure.
const ROSTER = ["music-guesser", "split-opinions", "whose-word", "besties"];
const { getSettingsSchema } = await import("@hubbub/games-manifest/settings");
for (const id of ROSTER) {
  const schema = getSettingsSchema(id);
  if (schema) bundledSchemas.set(id, schema);
}
const present = ROSTER.filter((id) => bundledSchemas.has(id));

let relay: ReturnType<typeof createRelay>;
let vite: ViteDevServer;
let browser: Browser;
let baseUrl = "";
const contexts: Context[] = [];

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

async function closeAll() {
  await browser?.close().catch(() => {});
  await vite?.close().catch(() => {});
  await relay?.close().catch(() => {});
}

beforeAll(async () => {
  if (present.length === 0) return;
  // First, so a missing Playwright fails before any server is started.
  const { chromium } = loadPlaywright();
  try {
    await startServers();
    // Installed Chrome first (what Joe's machine and GitHub's runners have), Playwright's own build second.
    browser = await chromium.launch({ channel: "chrome", headless: true }).catch(() => chromium.launch({ headless: true }));
  } catch (e) {
    // vitest skips afterAll when beforeAll throws, so the servers would outlive the run.
    await closeAll();
    throw e;
  }
}, 120_000);

async function startServers() {
  // Every page connects from 127.0.0.1, so the per-IP join and create limits the cloud relies on
  // would count the whole suite as one flood.
  relay = createRelay(0, GAME_LOGICS, { perIp: 10_000, perCode: 10_000 }, noopLogger, relaySchema);
  await relay.listening;
  const relayPort = (relay.server.address() as { port: number }).port;

  const webPort = await freePort();
  // apps/web reads its relay address from the env at serve time (config-resolve.ts).
  process.env.VITE_SERVER_URL = `ws://127.0.0.1:${relayPort}`;
  vite = await createVite({
    root: join(repoRoot, "apps/web"),
    configFile: process.env.HUBBUB_E2E_VITE_CONFIG ?? join(repoRoot, "apps/web/vite.config.ts"),
    server: { port: webPort, host: "127.0.0.1", strictPort: true },
    // The games are linked packages Vite only meets when a game launches; a dependency first seen
    // then makes Vite re-optimize and reload EVERY open page, mid-test. Scanning their sources up
    // front pre-bundles those dependencies before any page opens.
    optimizeDeps: { entries: ["index.html", ...gameSourceGlobs()] },
    logLevel: "error",
  });
  await vite.listen();
  baseUrl = `http://127.0.0.1:${webPort}`;
}

// A scenario's pages go with it, so the next room opens beside none of them.
afterEach(async () => {
  for (const c of contexts.splice(0)) await c.close().catch(() => {});
});

afterAll(closeAll);

interface Room {
  tv: Page;
  host: Page;
  guests: Page[];
  /** Every gameLaunch the relay sent the TV. */
  launches: { gameId: string; setupData: unknown }[];
}

/** TV + host + two guests in one room, the host on the game's config screen. Only this SETUP is
 * retried (a Vite dev server can still reload a page mid-join the first time it meets a dependency,
 * which is not what is under test); every assertion runs once. */
async function openConfiguring(gameId: string): Promise<Room> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await joinAndOpenConfig(gameId);
    } catch (err) {
      if (attempt >= 3) throw err;
      for (const c of contexts.splice(0)) await c.close().catch(() => {});
    }
  }
}

async function joinAndOpenConfig(gameId: string): Promise<Room> {
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  contexts.push(tvCtx);
  const tv = await tvCtx.newPage();
  const launches: Room["launches"] = [];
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
  for (const name of ["Host", "Mira", "Ivo"]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    contexts.push(ctx);
    const page = await ctx.newPage();
    await page.goto(baseUrl);
    await capture.doIdentity(page, name);
    await capture.joinRoom(page, code);
    phones.push(page);
  }
  const [host, ...guests] = phones;
  const phase = await capture.startGame(host, GAME_LOGICS[gameId].meta.name, { pressStart: false });
  expect(phase).toBe("configuring");
  return { tv, host, guests, launches };
}

// ---- what each surface lists --------------------------------------------------------------

interface Row { key: string; label: string; value: string }

const tvRows = (tv: Page): Promise<Row[]> =>
  tv.evaluate(() =>
    [...document.querySelectorAll('dl > div[aria-hidden="false"]')].map((r) => {
      const label = r.querySelector("dt")?.textContent ?? "";
      return { key: label, label, value: r.querySelector("dd")?.textContent ?? "" };
    }),
  );

const phoneRows = (phone: Page): Promise<Row[]> =>
  phone.evaluate(() =>
    [...document.querySelectorAll('section.hb-cfg-row[data-open="true"]')].map((r) => {
      const labelEl = r.querySelector(".hb-cfg-label");
      const select = r.querySelector("select");
      const value =
        r.querySelector("output")?.textContent ??
        r.querySelector('[role="radio"][aria-checked="true"]')?.textContent ??
        (select ? select.options[select.selectedIndex]?.text : null) ??
        r.querySelector("input")?.value ??
        "";
      return { key: (labelEl?.id ?? "").replace(/^cfg-/, ""), label: labelEl?.textContent ?? "", value };
    }),
  );

/** What a surface should show for the room's current values: the relay's visible fields, in order. */
function expectedRows(schema: SettingsSchema, values: Record<string, string>, surface: "tv" | "phone"): Row[] {
  return visibleSettingsFields(schema, values).map((f) => {
    const v = values[f.key] ?? f.default;
    const shown = f.type === "choice" ? (f.options?.find((o) => o.value === v)?.label ?? v) : surface === "tv" ? v || "Not set" : v;
    return { key: surface === "tv" ? f.label : f.key, label: f.label, value: shown };
  });
}

const defaults = (schema: SettingsSchema) => Object.fromEntries(schema.map((f) => [f.key, f.default]));

async function expectInSync(room: Room, schema: SettingsSchema, values: Record<string, string>) {
  await expect.poll(() => phoneRows(room.host), { timeout: 10_000, message: "host phone settings" }).toEqual(expectedRows(schema, values, "phone"));
  await expect.poll(() => tvRows(room.tv), { timeout: 10_000, message: "TV settings" }).toEqual(expectedRows(schema, values, "tv"));
  for (const guest of room.guests) {
    // A guest's phone has no controls: the relay honours only the host's configSet.
    await guest.getByText("Watch the TV - the host is setting things up").waitFor({ timeout: 10_000 });
    expect(await phoneRows(guest)).toEqual([]);
  }
}

// ---- driving the host phone ---------------------------------------------------------------

async function setOnPhone(phone: Page, field: SettingsField, optionValue: string) {
  const row = phone.locator('section.hb-cfg-row[data-open="true"]').filter({ has: phone.locator(`#cfg-${field.key}`) });
  if (field.type === "text") {
    await row.locator("input").fill(optionValue);
    return;
  }
  const target = field.options?.find((o) => o.value === optionValue);
  if (!target) throw new Error(`${field.key} has no option ${optionValue}`);
  const kind = configControlKind(field);
  if (kind === "segmented") {
    await row.getByRole("radio", { name: target.label, exact: true }).click();
  } else if (kind === "select") {
    await row.locator("select").selectOption({ label: target.label });
  } else if (kind === "stepper") {
    // Stepper buttons move one option along the ordered list; keep pressing toward the target.
    const ordered = stepperOptions(field).map((o) => o.value);
    for (let i = 0; i < ordered.length; i++) {
      const current = (await phoneRows(phone)).find((r) => r.key === field.key)?.value;
      if (current === target.label) return;
      const from = ordered.findIndex((v) => field.options!.find((o) => o.value === v)?.label === current);
      await row.getByRole("button", { name: `${from < ordered.indexOf(optionValue) ? "More" : "Less"} ${field.label}`, exact: true }).click();
      await expect.poll(async () => (await phoneRows(phone)).find((r) => r.key === field.key)?.value).not.toBe(current);
    }
  }
}

/** A value for `field` that differs from `current`: the last option, or typed text. */
function otherValue(field: SettingsField, current: string): string {
  if (field.type === "text") return "https://example.test/playlist";
  const options = (field.options ?? []).map((o) => o.value).filter((v) => v !== current);
  return options[options.length - 1];
}

async function changeEverySetting(room: Room, schema: SettingsSchema) {
  const values = defaults(schema);
  await expectInSync(room, schema, values);
  for (const field of schema) {
    // A setting hidden by another's value (showIf) has no control on screen until that one flips.
    if (!visibleSettingsFields(schema, values).some((f) => f.key === field.key)) continue;
    const next = otherValue(field, values[field.key]);
    if (next === undefined) continue;
    await setOnPhone(room.host, field, next);
    values[field.key] = next;
    await expectInSync(room, schema, values);
  }
}

// ---- scenarios ----------------------------------------------------------------------------

describe("settings stay in sync between the TV and the host phone", () => {
  it("every game in the roster is checked out when the run requires it", () => {
    if (process.env.HUBBUB_REQUIRE_GAME_SETTINGS === "1") expect(present).toEqual(ROSTER);
  });

  // A game that gains a settings schema must be added to ROSTER (and, if it needs the network to
  // start, to NEEDS_NETWORK_TO_START): this guard fails while a registered schema has no test.
  it("covers every game the manifest gives a settings schema", () => {
    const registered = Object.keys(GAME_LOGICS).filter((id) => getSettingsSchema(id));
    expect(registered.filter((id) => !ROSTER.includes(id))).toEqual([]);
  });

  for (const gameId of present) {
    describe(gameId, () => {
      it("the phone and the TV list the relay's settings, and every change reaches both", { timeout: 180_000 }, async () => {
        const schema = bundledSchemas.get(gameId)!;
        const room = await openConfiguring(gameId);
        await changeEverySetting(room, schema);
      });

      if (!NEEDS_NETWORK_TO_START.has(gameId)) {
        it("Start launches the game with the values the host picked", { timeout: 180_000 }, async () => {
          const schema = bundledSchemas.get(gameId)!;
          const room = await openConfiguring(gameId);
          const values = defaults(schema);
          const picks = STARTS_WITH[gameId]?.picks ?? {};
          for (const field of schema) {
            const pick = picks[field.key];
            if (pick === undefined) continue;
            await setOnPhone(room.host, field, pick);
            values[field.key] = pick;
            await expectInSync(room, schema, values);
          }
          await room.host.getByRole("button", { name: "Start", exact: true }).click();
          await expect.poll(() => room.launches.length, { timeout: 30_000, message: "the TV never got a gameLaunch" }).toBe(1);
          expect(room.launches[0].gameId).toBe(gameId);
          const expected = STARTS_WITH[gameId]?.setupData;
          if (expected) expect(room.launches[0].setupData).toMatchObject(expected);
        });
      }
    });
  }

  it.skipIf(!bundledSchemas.has("besties"))("follows the relay when the bundled schema is older than the game the room runs", { timeout: 180_000 }, async () => {
    // The Android app's bundle is frozen at install time, so its copy of a game's settings can be
    // anything the game has shipped since: a renamed field, a changed list, a field that is new.
    serverSchemaOverride = (_id, real) =>
      real.map((f) =>
        f.key === "writeTimer"
          ? { ...f, label: "Writing timer", options: [{ value: "0", label: "Off" }, { value: "30", label: "30s" }, { value: "60", label: "60s" }] }
          : f,
      ).concat({ key: "serverOnly", label: "Added after the bundle", type: "choice", default: "a", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] });
    try {
      const schema = relaySchema("besties")!;
      const room = await openConfiguring("besties");
      await expectInSync(room, schema, defaults(schema));
      const timer = schema.find((f) => f.key === "writeTimer")!;
      await setOnPhone(room.host, timer, "30");
      await expectInSync(room, schema, { ...defaults(schema), writeTimer: "30" });
      await room.host.getByRole("button", { name: "Start", exact: true }).click();
      await expect.poll(() => room.launches.length, { timeout: 30_000 }).toBe(1);
      expect(room.launches[0].setupData).toMatchObject({ options: { writeTimer: 30 } });
    } finally {
      serverSchemaOverride = null;
    }
  });
});
