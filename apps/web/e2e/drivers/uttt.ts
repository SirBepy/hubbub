// Ultimate Tic-Tac-Toe: two phones take turns and the opener wins the top row of sub-boards (0, 1, 2).
// Nothing in the game is timed, so the test holds a mid-game screen and the end screen past any
// timer and asserts neither moved.
import { expect } from "vitest";
import { bodyText, holdsText, waitForText, type Page, type Room } from "../harness.js";
import type { RoundDriver } from "./types.js";

// The phone grid holds the nine sub-boards' buttons in document order, so board * 9 + cell is the
// button's index.
const cell = (phone: Page, i: number) => phone.getByTestId("uttt-grid").locator("button").nth(i);

/** The phone that opens the game: the one whose status chip says it is its move. The wait is longer
 * than a move's: the phones load the game's code on first launch, and Vite can still be bundling it. */
async function firstMover(phones: Page[]): Promise<Page> {
  let mover: Page | undefined;
  await expect
    .poll(
      async () => {
        for (const p of phones) if (/YOUR MOVE/.test(await bodyText(p))) mover = p;
        return mover !== undefined;
      },
      { timeout: 60_000, message: "no phone is on the move" },
    )
    .toBe(true);
  return mover!;
}

// A shortest game the opener (X) wins, as board * 9 + cell, found by searching the rules in logic.ts:
// 9 X moves and 8 O moves. Every move sends the next player to the board named by its cell, so the
// list only stays legal if the game sends each phone where this expects: a move that lands on a
// different board makes its cell refuse the tap, which fails the run rather than drifting.
const MOVES = [0, 1, 9, 2, 19, 10, 12, 27, 3, 28, 15, 54, 6, 55, 18, 29, 20];

async function play(room: Room) {
  const { tv, phones } = room;
  const opener = await firstMover(phones);
  const other = phones.find((p) => p !== opener)!;
  for (let n = 0; n < MOVES.length; n++) {
    const mover = n % 2 === 0 ? opener : other;
    // Each phone waits for its own chip: a tap made out of turn only shakes the grid.
    await waitForText(mover, /YOUR MOVE/, `move ${n + 1}: the phone never got the move`);
    const target = cell(mover, MOVES[n]);
    // Tapping a cell the rules refuse would be swallowed and the wait for the next chip would time
    // out far from the cause.
    expect(await target.getAttribute("aria-disabled"), `move ${n + 1}: cell ${MOVES[n]} is not playable`).toBe("false");
    await target.click();
    if (n === 0) {
      // A placed mark does not hand the game to anyone by itself: the other phone is on the move,
      // and the TV keeps saying whose turn it is (sent to board 1, the cell the opener took).
      await waitForText(tv, /PLAYS · BOARD 1\b/, "the TV does not show whose turn it is");
      await holdsText(tv, /PLAYS/, 3_000, "the TV left the game before the second move");
      expect(await bodyText(mover)).toMatch(/THEIR TURN/);
    }
  }
  // The TV's win banner hands over to the platform's results screen; it stays until the host acts.
  await waitForText(tv, /Results/, "the TV never showed the results after the top row of boards won");
  await holdsText(tv, /Results/, 5_000, "the results screen moved on without a press");
  await room.host.getByRole("button", { name: "Rematch" }).waitFor({ timeout: 5_000 });
}

export const utttDriver: RoundDriver = { id: "uttt", players: ["Ana", "Bo"], play, timeoutMs: 400_000 };
