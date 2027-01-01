// The multi-device page (apps/web/multi.html): one tab with a TV and several phones, each phone an
// iframe with its own storage, all in one room. Proves the phones really are separate devices (own
// name, own reconnect token), that the page adds and removes phones, and that its game picker starts
// a game on the host phone that every phone then plays.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STARTUP_TIMEOUT_MS, TEARDOWN_TIMEOUT_MS, startStack, type Page, type Stack } from "./harness.js";

let stack: Stack;
beforeAll(async () => {
  stack = await startStack();
}, STARTUP_TIMEOUT_MS);
afterAll(async () => {
  await stack?.close();
}, TEARDOWN_TIMEOUT_MS);

const phoneFrames = (page: Page) => page.frames().filter((f) => /[?&]device=p\d/.test(f.url()));

/** Waits until `n` phone iframes are mounted and every one of them shows the room lobby. */
async function waitForLobbies(page: Page, n: number) {
  await expect
    .poll(
      async () => {
        const frames = phoneFrames(page);
        if (frames.length !== n) return `${frames.length} phone frames`;
        for (const f of frames) {
          if (await f.getByRole("button", { name: "Search games" }).count()) continue;
          const text = await f.evaluate(() => document.body.innerText).catch(() => "(frame reloading)");
          return `${f.url()} is not in the lobby yet, it shows: ${text.replace(/\s+/g, " ").slice(0, 120)}`;
        }
        return "ready";
      },
      { timeout: 60_000, message: `${n} phones never all reached the lobby` },
    )
    .toBe("ready");
}

describe("multi-device page", () => {
  it("joins a TV and four separate phones into one room, adds and removes phones, and starts a game", async () => {
    const page = await stack.openPage({ width: 1920, height: 1080 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${stack.baseUrl}/multi.html`);

    // Two phones to start with; the room code comes from the TV's own screen.
    const code = page.getByTestId("md-code");
    await expect.poll(async () => /^[A-Z0-9]{4}$/.test((await code.textContent()) ?? ""), { timeout: 60_000, message: "the TV never showed a room code" }).toBe(true);
    await waitForLobbies(page, 2);

    await page.getByRole("button", { name: "Add a phone" }).click();
    await page.getByRole("button", { name: "Add a phone" }).click();
    await waitForLobbies(page, 4);
    expect(await page.getByTestId("md-count").textContent()).toBe("4");

    // Separate devices: every phone holds its own identity and its own reconnect token, under the same
    // room, and the relay lists all four as players on the TV.
    const roomCode = ((await code.textContent()) ?? "").trim();
    const saved = await Promise.all(
      phoneFrames(page).map((f) =>
        f.evaluate((room) => ({ identity: JSON.parse(localStorage.getItem("hubbub:identity") ?? "null"), token: localStorage.getItem(`hubbub:token:${room}`) }), roomCode),
      ),
    );
    expect(new Set(saved.map((s) => s.identity?.name)).size).toBe(4);
    expect(new Set(saved.map((s) => s.token)).size).toBe(4);
    for (const s of saved) expect(s.token).toBeTruthy();
    const tv = page.frames().find((f) => /[?&]device=tv/.test(f.url()))!;
    for (const name of saved.map((s) => s.identity.name as string)) {
      await expect
        .poll(async () => (await tv.evaluate(() => document.body.innerText)).toLowerCase().includes(name.toLowerCase()), { timeout: 20_000, message: `${name} never appeared on the TV` })
        .toBe(true);
    }

    if (process.env.HUBBUB_MULTI_SHOT) {
      mkdirSync(process.env.HUBBUB_MULTI_SHOT, { recursive: true });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(process.env.HUBBUB_MULTI_SHOT, "multi-lobby-4-phones.png") });
    }

    // Removing a phone leaves the others joined.
    await page.getByRole("button", { name: "Remove a phone" }).click();
    await expect.poll(async () => phoneFrames(page).length, { timeout: 5_000 }).toBe(3);
    expect(await page.getByTestId("md-count").textContent()).toBe("3");
    await page.getByRole("button", { name: "Remove a phone" }).click();
    await expect.poll(async () => phoneFrames(page).length, { timeout: 5_000 }).toBe(2);
    expect(await page.getByRole("button", { name: "Remove a phone" }).isDisabled()).toBe(true);

    // The game picker starts Tic-Tac-Toe (two players) from the host's lobby; both phones then play it.
    await page.getByRole("combobox", { name: "Game" }).selectOption({ label: "Tic-Tac-Toe" });
    await page.getByRole("button", { name: "Start game" }).click();
    await expect
      .poll(
        async () => {
          const texts = await Promise.all(phoneFrames(page).map((f) => f.evaluate(() => document.body.innerText)));
          return texts.some((t) => /YOUR MOVE/.test(t)) && texts.some((t) => /THEIR TURN/.test(t));
        },
        { timeout: 30_000, message: "the phones never showed a game in play" },
      )
      .toBe(true);
    if (process.env.HUBBUB_MULTI_SHOT) await page.screenshot({ path: join(process.env.HUBBUB_MULTI_SHOT, "multi-ttt-in-play.png") });

    expect(errors).toEqual([]);
  }, 240_000);
});
