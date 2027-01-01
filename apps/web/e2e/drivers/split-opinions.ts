// Split Opinions: every phone (three in the round test, 14 in the crowd test) ranks the same
// question, then they take turns guessing the room's top 3, for two rounds, ending on the podium. Questions, stalls and who guesses first are random, so the
// driver reads the DOM rather than expecting a script. What it holds for the press-driven parts:
// the answering phase waits for the LAST phone (it has a 90 s clock, far past the holds here), and
// a guess hands the turn on without anyone else moving it.
import { expect } from "vitest";
import { bodyText, holdsNoText, holdsText, snap, waitForText, type Page, type Room } from "../harness.js";
import type { RoundDriver } from "./types.js";

const FLAP = 'button[style*="perspective"]';

/** The answer flaps a phone can press right now: none at all on a phone that is not the guesser. */
const enabledFlaps = (phone: Page) =>
  phone.evaluate(() => document.querySelectorAll('button[style*="perspective"]:not([disabled])').length);

/** Presses the first open flap by dispatching the click: the guesser's "You're up" cover swallows a
 * real one for 3.6 s, and the cover is not what this test is about. */
const pressOpenFlap = (phone: Page) =>
  phone.evaluate(() => {
    document.querySelector<HTMLButtonElement>('button[style*="perspective"]:not([disabled])')?.click();
  });

/** The one phone whose flaps are open, once the guessing view has settled on a single guesser. */
async function activeGuesser(phones: Page[], not?: Page): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(
      async () => {
        const open: Page[] = [];
        for (const p of phones) if ((await enabledFlaps(p)) > 0) open.push(p);
        found = open.length === 1 && open[0] !== not ? open[0] : undefined;
        return found !== undefined;
      },
      { timeout: 20_000, message: "no single phone has the turn" },
    )
    .toBe(true);
  return found!;
}

/** Every phone ranks the first three flaps; the last phone's press is left to the caller. */
async function rank(phone: Page) {
  await waitForText(phone, /put it in|to go/i, "a phone never got the question", 40_000);
  for (let i = 0; i < 3; i++) await phone.locator(FLAP).nth(i).click({ force: true });
  await phone.getByRole("button", { name: "Put it in" }).click({ force: true });
}

async function answering(room: Room, first: boolean) {
  const { tv, phones } = room;
  await waitForText(tv, /CLOSES IN/i, "the TV never opened answering", 60_000);
  for (let i = 0; i < phones.length; i++) {
    if (first && i === phones.length - 1) {
      // Every slip in but one: the room is still waiting on the last phone, not on a timer.
      const n = phones.length;
      await waitForText(tv, new RegExp(`RANKED\\s*${n - 1}\\s*/\\s*${n}`, "i"), `the TV does not count the ${n - 1} slips that are in`);
      await snap(tv, `split-opinions-${n}-answering`);
      await holdsText(tv, /CLOSES IN/i, 4_000, "the TV left answering with a phone still to hand in");
      await holdsNoText(tv, /ON THE CLOCK/i, 1_000, "guessing opened before the last phone handed in");
    }
    await rank(phones[i]);
  }
}

async function guessing(room: Room, first: boolean) {
  const { tv, phones } = room;
  await waitForText(tv, /ON THE CLOCK/i, "the TV never opened guessing", 30_000);
  if (first) await snap(tv, `split-opinions-${phones.length}-guessing`);
  if (first) {
    const guesser = await activeGuesser(phones);
    await tv.waitForTimeout(300);
    for (const p of phones) if (p !== guesser) expect(await enabledFlaps(p), "a phone that is not on the clock has open flaps").toBe(0);

    await pressOpenFlap(guesser);
    await waitForText(tv, /AND THAT IS/i, "the TV shows no announcement for the guess");
    // The guess hands the turn on once; nobody presses again, so it must stay where it landed.
    const next = await activeGuesser(phones, guesser);
    for (let i = 0; i < 5; i++) {
      await tv.waitForTimeout(500);
      expect(await enabledFlaps(next), "the turn moved on by itself after a guess").toBeGreaterThan(0);
      for (const p of phones) if (p !== next) expect(await enabledFlaps(p), "a second phone got the turn without a guess").toBe(0);
    }
  }

  // Play the turns out: whoever holds open flaps presses one. Wrong guesses just pass the turn.
  const until = Date.now() + 120_000;
  while (!/NEXT ROUND IN|Result of the meeting/i.test(await bodyText(tv))) {
    if (Date.now() > until) throw new Error("the round never settled");
    for (const p of phones) await pressOpenFlap(p);
    await tv.waitForTimeout(600);
  }
}

async function play(room: Room) {
  const { tv, host } = room;
  // The stalls screen sorts itself out after 10 s; nobody has to press anything.
  await waitForText(tv, /OFF IN|CLOSES IN/i, "the TV never showed the stalls", 60_000);

  for (let round = 1; round <= 2; round++) {
    await answering(room, round === 1);
    await guessing(room, round === 1);
    if (round === 1) {
      // The reveal hands over to the next round by itself (8 s plus the announcement).
      await waitForText(tv, /NEXT ROUND IN/i, "the TV never revealed round 1");
    }
  }

  await waitForText(tv, /Result of the meeting/i, "the TV never reached the podium", 60_000);
  await holdsText(tv, /Result of the meeting/i, 5_000, "the podium moved on without a press");
  // After the hold, so the podium's entrance has finished.
  await snap(tv, `split-opinions-${room.phones.length}-podium`);
  await host.getByRole("button", { name: "Rematch" }).waitFor({ timeout: 5_000 });
}

/** A two-round Split Opinions game for these players. */
export function splitOpinionsRound(players: string[]): RoundDriver {
  return {
    id: "split-opinions",
    players,
    picks: { rounds: "2", gamemode: "top_3", points: "never" },
    setupData: { options: { rounds: 2, gamemode: "top_3", points: "never" } },
    play,
    timeoutMs: 300_000,
  };
}

export const splitOpinionsDriver = splitOpinionsRound(["Ana", "Bo", "Cy"]);
