// Every Hubbub game plays one full round with a TV and its phones in real browsers.
//
// For each game in EXPECTED_GAMES (e2e/harness.ts) the test creates a room, joins the game's
// players, starts the game from the host's lobby, changes a setting on the host's config screen (for
// a game with settings), presses Start, checks the game launched with the values the host picked,
// and plays one round through e2e/drivers/<game>.ts. Each driver also holds the screens that wait
// for a press past their old timers and asserts nothing moved.
//
// A game that is missing from the registry FAILS its test (it is never skipped) unless
// HUBBUB_ALLOW_MISSING_GAMES=1, and a game in the registry with no driver fails the guard below.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { getSettingsSchema } from "@hubbub/games-manifest/settings";
import {
  EXPECTED_GAMES,
  STARTUP_TIMEOUT_MS,
  TEARDOWN_TIMEOUT_MS,
  mayBeMissing,
  startFromLobby,
  startStack,
  withSetupRetries,
  type Room,
  type Stack,
} from "./harness.js";
import { defaults, expectInSync, setOnPhone } from "./settings-ui.js";
import { DRIVERS } from "./drivers/index.js";

let stack: Stack;
const installed = EXPECTED_GAMES.filter((id) => id in GAME_LOGICS);

beforeAll(async () => {
  if (installed.length > 0) stack = await startStack();
}, STARTUP_TIMEOUT_MS);
afterEach(async () => {
  await stack?.closeRooms();
});
afterAll(async () => {
  await stack?.close();
}, TEARDOWN_TIMEOUT_MS);

describe("every game has a round test", () => {
  it("each expected game has a driver, and each driver belongs to a game Hubbub ships", () => {
    expect(EXPECTED_GAMES.filter((id) => !DRIVERS[id])).toEqual([]);
    expect(Object.keys(DRIVERS).filter((id) => !(EXPECTED_GAMES as readonly string[]).includes(id))).toEqual([]);
  });

  // A game added to the registry without being added to EXPECTED_GAMES (and given a driver) would
  // otherwise ship with no multi-client test at all.
  it("the registry lists no game the roster does not know", () => {
    const debugGames = Object.keys(GAME_LOGICS).filter((id) => GAME_LOGICS[id].meta.debug);
    expect(Object.keys(GAME_LOGICS).filter((id) => !(EXPECTED_GAMES as readonly string[]).includes(id) && !debugGames.includes(id))).toEqual([]);
  });
});

for (const gameId of EXPECTED_GAMES) {
  describe(gameId, () => {
    if (!(gameId in GAME_LOGICS)) {
      // Loud, on purpose: a game whose repo is not checked out is a game nobody tested.
      it.skipIf(mayBeMissing(gameId))("is installed", () => {
        expect(Object.keys(GAME_LOGICS), `${gameId} is not in the game registry: its sibling repo is missing (HUBBUB_ALLOW_MISSING_GAMES=1 says that is expected)`).toContain(gameId);
      });
      return;
    }
    const driver = DRIVERS[gameId];
    it("plays one full round with every phone", { timeout: driver?.timeoutMs ?? 300_000 }, async () => {
      expect(driver, `no driver for ${gameId} in e2e/drivers/index.ts`).toBeDefined();
      const meta = GAME_LOGICS[gameId].meta;
      expect(driver.players.length, "players the driver joins vs the game's minPlayers").toBeGreaterThanOrEqual(meta.minPlayers);
      // maxPlayers is optional: the framework then supplies its own default cap.
      if (meta.maxPlayers !== undefined) {
        expect(driver.players.length, "players the driver joins vs the game's maxPlayers").toBeLessThanOrEqual(meta.maxPlayers);
      }

      const undo = driver.fakeWorld?.();
      try {
        const schema = getSettingsSchema(gameId);
        // Only the flaky setup is retried; the phase assertion runs once.
        const { room, phase } = await withSetupRetries(stack, async () => {
          const r = await stack.openRoom(driver.players);
          return { room: r as Room, phase: await startFromLobby(r, meta.name, { pressStart: false }) };
        });
        expect(phase, "a game with settings parks on its config screen, one without starts").toBe(schema ? "configuring" : "in-game");

        if (schema) {
          const picks = driver.picks ?? {};
          expect(Object.keys(picks), `${gameId} has settings: its driver must change one`).not.toHaveLength(0);
          const values = defaults(schema);
          await expectInSync(room, schema, values);
          for (const [key, option] of Object.entries(picks)) {
            const field = schema.find((f) => f.key === key);
            expect(field, `${gameId} has no setting "${key}"`).toBeDefined();
            await setOnPhone(room.host, field!, option);
            values[key] = option;
            await expectInSync(room, schema, values);
          }
          await room.host.getByRole("button", { name: "Start", exact: true }).click();
        }

        await expect.poll(() => room.launches.length, { timeout: 60_000, message: "the TV never got a gameLaunch" }).toBe(1);
        await room.tv.waitForTimeout(1_500);
        expect(room.launches.length, "the game launched more than once").toBe(1);
        expect(room.launches[0].gameId).toBe(gameId);
        if (driver.setupData) expect(room.launches[0].setupData).toMatchObject(driver.setupData);

        await driver.play(room);
        expect(room.pageErrors, "uncaught errors on the TV or a phone").toEqual([]);
      } finally {
        undo?.();
      }
    });
  });
}
