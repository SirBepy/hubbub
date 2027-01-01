// Besties: three phones write three words each, the TV reveals all nine words one at a time (everyone
// answers "I have nothing"), then shows the scores. The host's 90 s write timer is set so the picks
// reach the game, but the round is played well inside it. Nothing after the write phase is timed, so
// the driver holds the write screen, a settled word and the scores screen and asserts none moved.
import { expect } from "vitest";
import { bodyText, holdsNoText, holdsText, waitForText, type Page, type Room } from "../harness.js";
import type { RoundDriver } from "./types.js";

// Distinct per player so no two words match by accident.
const WORDS: Record<string, string[]> = {
  Ana: ["apple", "bread", "cloud"],
  Bo: ["dance", "eagle", "fence"],
  Cy: ["grape", "honey", "ivory"],
};

const WORD_OF_NINE = /word\s+(\d+)\s+of\s+(\d+)/i;

/** What the TV says about where the reveal is, e.g. { at: 3, of: 9 }; null off the reveal. */
async function wordOnTv(tv: Page): Promise<{ at: number; of: number } | null> {
  const m = WORD_OF_NINE.exec(await bodyText(tv));
  return m ? { at: Number(m[1]), of: Number(m[2]) } : null;
}

// "Next word" reads the same while claims are still open: only press it once the TV says the word settled.
const hostNext = (host: Page) => host.getByRole("button", { name: /^(Next word|Next player|Show the scores)/ });

async function writeWords(phone: Page, words: string[]) {
  const fields = phone.locator("input.ph-field");
  await fields.first().waitFor({ timeout: 30_000 });
  for (let i = 0; i < words.length; i++) await fields.nth(i).fill(words[i]);
  await phone.getByRole("button", { name: "Send", exact: true }).click();
}

async function play(room: Room) {
  const { tv, phones, host } = room;
  const [ana, bo, cy] = phones;

  // ---- write: the reveal starts only once the third phone has sent --------------------------------
  // The whole write phase must fit the 90 s timer, so the words go in back to back.
  await writeWords(ana, WORDS.Ana);
  await writeWords(bo, WORDS.Bo);
  await waitForText(tv, /2\s*of\s*3\s*sent/i, "the TV does not count two of three sent");
  await holdsText(tv, /2\s*of\s*3\s*sent/i, 4_000, "the TV left the write screen with a phone still to send");
  await holdsNoText(tv, WORD_OF_NINE, 1_000, "the reveal started before the third phone sent");
  await writeWords(cy, WORDS.Cy);
  await waitForText(tv, /word\s+1\s+of\s+9/i, "the reveal never started once everyone had sent");

  // ---- reveal: nine words, each settles and then waits for the host --------------------------------
  let presses = 0;
  for (let guard = 0; guard < 20; guard++) {
    const word = await wordOnTv(tv);
    if (!word) break;
    expect(word.of, "three players writing three words each").toBe(9);
    // A phone can lag the TV by a beat: act only once each shows this word, or a stale Next from the
    // word before would be pressed.
    for (const phone of phones) await waitForText(phone, new RegExp(`Word\\s+${word.at}\\s+of`, "i"), `a phone never showed word ${word.at}`);
    await expect
      .poll(
        async () => {
          for (const phone of phones) {
            const none = phone.locator('button.ph-group.none[aria-pressed="false"]');
            if ((await none.count()) > 0) await none.first().click();
          }
          return /presses Next/i.test(await bodyText(tv));
        },
        { timeout: 20_000, message: `word ${word.at} never settled once everyone answered` },
      )
      .toBe(true);
    // A settled word stays up until a press: longer for the first, a beat for the rest.
    await holdsText(tv, new RegExp(`word\\s+${word.at}\\s+of\\s+${word.of}`, "i"), word.at === 1 ? 4_500 : 1_000, `word ${word.at} moved on without a press`);
    await hostNext(host).click();
    presses++;
    if (word.at === word.of) break;
    await waitForText(tv, new RegExp(`word\\s+${word.at + 1}\\s+of\\s+${word.of}`, "i"), `Next did not move past word ${word.at}`);
  }
  expect(presses, "one host press per word").toBe(9);

  // ---- scores: waits for the host's Continue, which this driver never presses ---------------------
  await waitForText(tv, /host presses Continue/i, "the scores never showed after the last word");
  await holdsText(tv, /host presses Continue/i, 4_500, "the scores screen moved on without the host pressing Continue");
  expect(await wordOnTv(tv)).toBeNull();
  await host.getByRole("button", { name: "Continue", exact: true }).waitFor({ timeout: 5_000 });
}

export const bestiesDriver: RoundDriver = {
  id: "besties",
  players: ["Ana", "Bo", "Cy"],
  picks: { writeTimer: "90" },
  setupData: { options: { writeTimer: 90 } },
  play,
  timeoutMs: 240_000,
};
