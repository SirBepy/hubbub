// One game's round, start to end screen, through real browsers: the body game-rounds.test.ts runs
// for every game and crowd-rounds.test.ts runs at 14 phones.
import { expect } from "vitest";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { getSettingsSchema } from "@hubbub/games-manifest/settings";
import { startFromLobby, withSetupRetries, type Room, type Stack } from "./harness.js";
import { defaults, expectInSync, setOnPhone } from "./settings-ui.js";
import type { RoundDriver } from "./drivers/types.js";

/** Creates a room, joins the driver's players, starts the game from the host's lobby, changes a
 * setting on the host's config screen (for a game with settings), presses Start, checks the game
 * launched with the values the host picked, and plays one round through the driver. */
export async function playRound(stack: Stack, gameId: string, driver: RoundDriver) {
  expect(driver, `no driver for ${gameId} in e2e/drivers/index.ts`).toBeDefined();
  expect(Object.keys(GAME_LOGICS), `${gameId} is not in the game registry`).toContain(gameId);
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
}
