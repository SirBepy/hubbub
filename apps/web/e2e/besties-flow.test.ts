// Besties plays a full prompt word by word, and nothing moves on until someone presses a button.
//
// Real browsers against a local build (e2e/harness.ts). The room plays one prompt through the flow a
// party actually has:
//   - the TV shows one word; every other player taps a close word of their own on their phone, or
//     "I have nothing";
//   - a claim goes to a vote of everyone but the word's writer and the claimer;
//   - a settled word stays up until the host (or the word's writer) presses Next;
//   - after the last word the TV shows the scores and waits for the host's Continue.
// The point of the test is the waiting: at every stage it sits past the old auto-advance timers
// (a 9 s claim window, a 15 s vote, a 9 s scores pause) and asserts the TV did not move.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { STARTUP_TIMEOUT_MS, TEARDOWN_TIMEOUT_MS, allowMissingGames, bodyText, capture, startStack, waitForText, type Page, type Stack } from "./harness.js";

const hasBesties = "besties" in GAME_LOGICS;

let stack: Stack;
beforeAll(async () => {
  if (hasBesties) stack = await startStack();
}, STARTUP_TIMEOUT_MS);
afterAll(async () => {
  await stack?.close();
}, TEARDOWN_TIMEOUT_MS);

// A missing Besties fails the run; only a clone with no game repos says so explicitly.
it.skipIf(allowMissingGames())("Besties is installed", () => {
  expect(hasBesties).toBe(true);
});

// ---- driving the pages --------------------------------------------------------------------

/** What the TV says about where the reveal is, e.g. { at: 3, of: 9 }; null off the reveal. */
async function wordOnTv(tv: Page): Promise<{ at: number; of: number } | null> {
  const m = /word\s+(\d+)\s+of\s+(\d+)/i.exec(await bodyText(tv));
  return m ? { at: Number(m[1]), of: Number(m[2]) } : null;
}

const NEXT = /^(Next word|Next player|Show the scores)/;
const hostNext = (host: Page) => host.getByRole("button", { name: NEXT });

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
      const { tv, phones } = await stack.openRoom(["Ana", "Bo", "Cy"]);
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
