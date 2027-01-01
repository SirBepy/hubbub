// Whose Word Is It Anyway?: three players write one word each, the TV reads two of them twice, and the
// phone holding the turn guesses who wrote what until one empire is left. The write screen waits for
// every player to lock in, and a turn with the timer off waits for its holder, so the test holds both
// past any timer and asserts neither moved. The reveal is the one timed stretch (it advances itself),
// so it is waited out, not held.
import { expect } from "vitest";
import { bodyText, holdsNoText, holdsText, waitForText, type Page, type Room } from "../harness.js";
import type { RoundDriver } from "./types.js";

const PLAYERS = ["Ana", "Bo", "Cy"];
// One distinct word each, so every guess can name the exact word and its author.
const WORD_OF: Record<string, string> = { Ana: "alpha", Bo: "bravo", Cy: "charlie" };

const lockedIn = (n: number) => new RegExp(`${n}\\s+of\\s+3\\s+locked in`, "i");
const turnOf = (name: string) => new RegExp(`${name}\\W{1,2}s turn`, "i");

/** Types the player's one word (Enter adds it), then presses the buzzer that seals it. */
async function writeAndLock(phone: Page, name: string) {
  const input = phone.locator('input[aria-label="Word 1 of 1"]');
  // The first phone to reach the game waits on Vite serving the game's controller chunk.
  await input.waitFor({ timeout: 60_000 });
  await input.fill(WORD_OF[name]);
  await input.press("Enter");
  await phone.getByRole("button", { name: "Lock them in" }).click();
}

/** The phone whose turn it is: the one showing the guess sheet. */
async function holderPhone(phones: Page[]): Promise<number> {
  let at = -1;
  await expect
    .poll(
      async () => {
        for (let i = 0; i < phones.length; i++) if (/your turn/i.test(await bodyText(phones[i]))) at = i;
        return at >= 0;
      },
      { timeout: 60_000, message: "no phone got the first turn" },
    )
    .toBe(true);
  return at;
}

/** Names the author and the word on the holder's sheet, then presses Guess. */
async function guess(phone: Page, target: string, word: string) {
  await phone.locator('button[role="radio"]').filter({ hasText: target }).click();
  await phone.getByPlaceholder("Type a word from the board").fill(word);
  await phone.getByRole("button", { name: "Guess" }).click();
}

async function play(room: Room) {
  const { tv, phones } = room;

  // write: the TV waits for every player, however long the last one takes.
  for (const i of [0, 1]) {
    await writeAndLock(phones[i], PLAYERS[i]);
    await waitForText(phones[i], /locked in\./i, `${PLAYERS[i]}: the phone never showed the words as locked`);
  }
  await waitForText(tv, lockedIn(2), "the TV does not count two of three locked in");
  await holdsText(tv, lockedIn(2), 4_000, "the write screen moved on before the third player locked in");
  await holdsNoText(tv, /first look/i, 1_000, "the reveal started before everyone locked in");
  await writeAndLock(phones[2], PLAYERS[2]);

  // reveal: two words are read twice, about 4 s each. Once the second look is up, every one of
  // them is face up on the TV's board: those are the only words a guess can land on yet.
  await waitForText(tv, /first look/i, "the third lock did not start the reveal");
  await waitForText(tv, /second look/i, "the reveal never reached its second look", 40_000);
  const open = await tv.evaluate(() => [...document.querySelectorAll(".tile.open")].map((t) => (t.textContent ?? "").trim().toLowerCase()));
  expect(open, "the words the TV read out").toHaveLength(2);
  for (const w of open) expect(Object.values(WORD_OF), "a word nobody wrote was read out").toContain(w);

  // play: no timer, so the holder's turn stays theirs until they press.
  const at = await holderPhone(phones);
  const holder = PLAYERS[at];
  await waitForText(tv, turnOf(holder), `the TV does not say it is ${holder}'s turn`);
  await holdsText(tv, turnOf(holder), 5_000, `the turn left ${holder} without a press`);
  expect(await bodyText(phones[at]), "the holder's phone lost its guess sheet while idle").toMatch(/your turn/i);

  // First capture: an author, other than the holder, whose word is face up.
  const first = PLAYERS.find((name) => name !== holder && open.includes(WORD_OF[name]));
  expect(first, "an open word by someone other than the holder").toBeDefined();
  await guess(phones[at], first!, WORD_OF[first!]);
  await waitForText(phones[at], /got them/i, `${holder}'s right guess on ${first} got no verdict`);
  // A right guess keeps the turn and deals the third word face up, so the last empire is in reach.
  const last = PLAYERS.find((name) => name !== holder && name !== first)!;
  await phones[at].getByPlaceholder("Type a word from the board").waitFor({ timeout: 15_000 });
  await guess(phones[at], last, WORD_OF[last]);

  // results: the game is over once one empire is left, and it stays until the host acts.
  await waitForText(tv, /last man standing/i, "the TV never showed the results after the last capture", 30_000);
  await waitForText(tv, /owns the room/i, "the TV names no winner");
  await holdsText(tv, /last man standing/i, 4_000, "the results screen moved on without a press");
  for (let i = 0; i < phones.length; i++) await waitForText(phones[i], /that.s the show/i, `${PLAYERS[i]}'s phone never reached the results`);
  await room.host.getByRole("button", { name: "Rematch" }).waitFor({ timeout: 5_000 });
}

export const whoseWordDriver: RoundDriver = {
  id: "whose-word",
  players: PLAYERS,
  // The shortest game: one word each, no host voice, no turn timer, two words read out.
  picks: { wordsPerPlayer: "1", host: "off", turnTimer: "0", startingReveals: "2" },
  setupData: { options: { wordsPerPlayer: 1, startingReveals: 2, host: "off", turnTimer: 0 } },
  play,
  timeoutMs: 300_000,
};
