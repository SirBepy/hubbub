// Music Guesser and Split Opinions at party size: a TV at 1920x1080 and 14 phones play the same
// round game-rounds.test.ts plays with two or three, through the same drivers. Both games cap at
// 20, which the runner's maxPlayers check enforces. Set HUBBUB_E2E_SHOTS to a folder to keep the
// TV's screens for a look at the crowded layout.
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { STARTUP_TIMEOUT_MS, TEARDOWN_TIMEOUT_MS, mayBeMissing, startStack, type Stack } from "./harness.js";
import { musicGuesserRound } from "./drivers/music-guesser.js";
import { splitOpinionsRound } from "./drivers/split-opinions.js";
import { playRound } from "./round-runner.js";

const CROWD = ["Ana", "Bo", "Cy", "Dee", "Eli", "Fay", "Gus", "Hal", "Ivy", "Jo", "Kai", "Lu", "Max", "Nia"];

// A 10 s clip: the first round's 13 answers, their lock-in checks and the 1.5 s hold all have to fit
// inside the clip, or the clip timer ends the round before the last phone's press is tested.
const ROUNDS = [musicGuesserRound(CROWD, "10"), splitOpinionsRound(CROWD)];

let stack: Stack;
beforeAll(async () => {
  if (ROUNDS.some((d) => d.id in GAME_LOGICS)) stack = await startStack();
}, STARTUP_TIMEOUT_MS);
afterEach(async () => {
  await stack?.closeRooms();
});
afterAll(async () => {
  await stack?.close();
}, TEARDOWN_TIMEOUT_MS);

for (const driver of ROUNDS) {
  describe(`${driver.id} with ${CROWD.length} phones`, () => {
    // A missing sibling game fails here exactly as in game-rounds.test.ts: only the opt-out skips it.
    // Double the drivers' 300 s budget: 14 phones join one by one and Split Opinions ranks them in turn.
    it.skipIf(driver.id in GAME_LOGICS ? false : mayBeMissing(driver.id))("plays one full round", { timeout: 600_000 }, () =>
      playRound(stack, driver.id, driver),
    );
  });
}
