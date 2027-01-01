import type { RoundDriver } from "./types.js";
import { tttDriver } from "./ttt.js";
import { utttDriver } from "./uttt.js";
import { bestiesDriver } from "./besties.js";
import { splitOpinionsDriver } from "./split-opinions.js";
import { whoseWordDriver } from "./whose-word.js";
import { musicGuesserDriver } from "./music-guesser.js";

/** One driver per game in EXPECTED_GAMES (e2e/harness.ts), keyed by registry id. */
export const DRIVERS: Record<string, RoundDriver> = Object.fromEntries(
  [tttDriver, utttDriver, bestiesDriver, splitOpinionsDriver, whoseWordDriver, musicGuesserDriver].map((d) => [d.id, d]),
);
