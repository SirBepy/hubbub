// Tic-Tac-Toe: two phones take turns, X wins the top row. Nothing in the game is timed, so the test
// holds a mid-game screen and the end screen past any timer and asserts neither moved.
import { expect } from "vitest";
import { bodyText, holdsText, waitForText, type Page, type Room } from "../harness.js";
import type { RoundDriver } from "./types.js";

const cell = (phone: Page, i: number) => phone.getByTestId("ttt-grid").locator("button").nth(i);

/** The phone that opens the game: the one whose status chip says it is its move. */
async function firstMover(phones: Page[]): Promise<Page> {
  let mover: Page | undefined;
  await expect
    .poll(
      async () => {
        for (const p of phones) if (/YOUR MOVE/.test(await bodyText(p))) mover = p;
        return mover !== undefined;
      },
      { timeout: 20_000, message: "no phone is on the move" },
    )
    .toBe(true);
  return mover!;
}

// The opener takes 0, 1, 2 while the other takes 3, 4: the opener wins the top row.
const MOVES = [0, 3, 1, 4, 2];

async function play(room: Room) {
  const { tv, phones } = room;
  const opener = await firstMover(phones);
  const other = phones.find((p) => p !== opener)!;
  for (let n = 0; n < MOVES.length; n++) {
    const mover = n % 2 === 0 ? opener : other;
    // Each phone waits for its own chip: a click made out of turn only shakes the grid.
    await waitForText(mover, /YOUR MOVE/, `move ${n + 1}: the phone never got the move`);
    await cell(mover, MOVES[n]).click();
    if (n === 0) {
      // A placed mark does not hand the game to anyone by itself: the other phone is on the move,
      // and the TV keeps saying whose turn it is until that phone presses.
      await waitForText(tv, /PLAYS/, "the TV does not show whose turn it is");
      await holdsText(tv, /PLAYS/, 4_000, "the TV left the game before the second move");
      expect(await bodyText(mover)).toMatch(/THEIR TURN/);
    }
  }
  // The TV's win banner hands over to the platform's results screen; it stays until the host acts.
  await waitForText(tv, /Results/, "the TV never showed the results after the top row won");
  await holdsText(tv, /Results/, 5_000, "the results screen moved on without a press");
  await room.host.getByRole("button", { name: "Rematch" }).waitFor({ timeout: 5_000 });
}

export const tttDriver: RoundDriver = { id: "ttt", players: ["Ana", "Bo"], play };
