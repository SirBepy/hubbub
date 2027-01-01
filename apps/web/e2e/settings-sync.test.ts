// Settings stay in sync across a TV and its phones, for every game that has a settings schema.
//
// Real browsers against a local build (e2e/harness.ts): one in-process relay with the real game
// registry and the real apps/web served by Vite. Per game, a TV page and three phone pages (host +
// two guests, the most any game's minPlayers asks) join a room, the host phone opens the game's
// config screen, and the test asserts:
//   (a) the host phone lists exactly the settings the TV lists, which are exactly the settings the
//       relay validates against;
//   (b) changing each setting on the phone shows on the TV and the phone, and the guests' phones
//       stay on their waiting panel;
//   (c) Start launches the game with the values the host picked.
// A second scenario runs the relay on a DIFFERENT schema than the one bundled into the pages, which
// is exactly the Android app's situation: its bundle is frozen at install time, the room's game is
// not. The pages must follow the relay.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { visibleSettingsFields, type SettingsSchema } from "@hubbub/sdk";
import {
  STARTUP_TIMEOUT_MS,
  TEARDOWN_TIMEOUT_MS,
  allowMissingGames,
  missingGames,
  startFromLobby,
  startStack,
  withSetupRetries,
  type Room,
  type Stack,
} from "./harness.js";
import { defaults, expectInSync, otherValue, setOnPhone } from "./settings-ui.js";

// Games whose setup() reaches the internet (Music Guesser asks Deezer for songs) cannot be started
// here; game-rounds.test.ts starts it against a canned Deezer.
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

// The games that carry a settings schema. A sibling game repo that is not checked out is left out of
// the registry by generate.mjs; that fails the run (it does not shrink it) unless
// HUBBUB_ALLOW_MISSING_GAMES=1 says the clone has no game repos.
const ROSTER = ["music-guesser", "split-opinions", "whose-word", "besties"];
const { getSettingsSchema } = await import("@hubbub/games-manifest/settings");
for (const id of ROSTER) {
  const schema = getSettingsSchema(id);
  if (schema) bundledSchemas.set(id, schema);
}
const present = ROSTER.filter((id) => bundledSchemas.has(id));

let stack: Stack;
beforeAll(async () => {
  if (present.length === 0) return;
  stack = await startStack({ schemaFor: relaySchema });
}, STARTUP_TIMEOUT_MS);

// A scenario's pages go with it, so the next room opens beside none of them.
afterEach(async () => {
  await stack?.closeRooms();
});
afterAll(async () => {
  await stack?.close();
}, TEARDOWN_TIMEOUT_MS);

/** TV + host + two guests in one room, the host on the game's config screen. */
function openConfiguring(gameId: string): Promise<Room> {
  return withSetupRetries(stack, async () => {
    const room = await stack.openRoom(["Host", "Mira", "Ivo"]);
    const phase = await startFromLobby(room, GAME_LOGICS[gameId].meta.name, { pressStart: false });
    expect(phase).toBe("configuring");
    return room;
  });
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

describe("settings stay in sync between the TV and the host phone", () => {
  it("every game in the roster is checked out unless the run says it has no game repos", () => {
    if (!allowMissingGames()) expect(ROSTER.filter((id) => missingGames().includes(id))).toEqual([]);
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
