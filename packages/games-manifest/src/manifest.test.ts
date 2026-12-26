import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { GAME_LOGICS, SANDBOX_GAME_IDS } from "./logics.js";
import { GAME_CHUNKS } from "./lazy.js";

describe("games manifest", () => {
  it("registers the same game ids eagerly for the server and lazily for the browsers", () => {
    expect(new Set(Object.keys(GAME_CHUNKS))).toEqual(new Set(Object.keys(GAME_LOGICS)));
  });

  it("marks core games without a bundler as not sandbox-capable, and only registered games as capable", () => {
    expect(SANDBOX_GAME_IDS).not.toContain("ttt");
    expect(SANDBOX_GAME_IDS).not.toContain("uttt");
    for (const id of SANDBOX_GAME_IDS) expect(GAME_LOGICS, id).toHaveProperty(id);
  });

  // tap-race is a sibling repo, so this only checks it on a checkout that has it; the core games'
  // half (never debug) holds everywhere.
  it("flags only tap-race as a debug game", () => {
    for (const [id, logic] of Object.entries(GAME_LOGICS)) {
      expect(logic.meta.debug === true, id).toBe(id === "tap-race");
    }
  });

  // The generator omits a sibling repo absent on disk (public CI has none), so this runs only where
  // the game's repo sits next to this checkout, the same folder the generator looks in.
  const whoseWordRepo = fileURLToPath(new URL("../../../../hubbub-game-whose-word", import.meta.url));
  it.skipIf(!existsSync(whoseWordRepo))("registers Whose Word Is It Anyway? with its settings when its repo is present", () => {
    expect(GAME_LOGICS).toHaveProperty("whose-word");
    expect(GAME_CHUNKS).toHaveProperty("whose-word");
    expect(SANDBOX_GAME_IDS).toContain("whose-word");
  });

  it("gives every browser chunk all three loaders", () => {
    for (const [id, chunk] of Object.entries(GAME_CHUNKS)) {
      expect(typeof chunk.screen, id).toBe("function");
      expect(typeof chunk.controller, id).toBe("function");
      expect(typeof chunk.logic, id).toBe("function");
    }
  });
});
