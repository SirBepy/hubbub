// Music Guesser: every phone answers every track of a 5-round game (two phones in the round test, 14
// in the crowd test). Round 0 holds the TV on the question after all but one phone locked in (a
// round ends when everyone has answered or the clip runs out), and the last press moves it on at
// once. The reveals auto-advance by design (3 s), so the only press-driven screens are the question
// and the results.
//
// The game's server-side setup() fetches Deezer with the global `fetch` of the relay's process, which
// here is the test's own, so `fakeWorld` answers those URLs with canned JSON.
import { expect } from "vitest";
import { bodyText, holdsNoText, holdsText, snap, waitForText, type Page, type Room } from "../harness.js";
import type { RoundDriver } from "./types.js";

const ROUNDS = 5;
const TRACKS = 16;

// A 1x1 gif: the TV reads the cover for its tape palette, so it must be a real image, not a 404.
const COVER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
// Well-formed but refused at once: the TV's <audio> shows its "would not load" notice, and the
// phase machine (server clock) must not care.
const CLIP = "http://127.0.0.1:9/clip.mp3";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/** One Deezer track, named after its id so every id is a distinct song by a distinct artist. */
const track = (id: number) => ({
  id,
  title: `Test Song ${id}`,
  title_short: `Test Song ${id}`,
  artist: { id: 500 + id, name: `Test Artist ${id}` },
  album: { title: `Test Album ${id}`, cover_medium: COVER, cover_big: COVER },
  preview: CLIP,
});

function fakeDeezer(url: URL): Response | null {
  const { hostname, pathname } = url;
  if (hostname === "itunes.apple.com") return json({ results: [] });
  if (hostname !== "api.deezer.com") return null;
  // The decade pools look each listed song up by its Deezer id (/track/{id}); the other pools go
  // search -> playlist -> stubs. Both shapes are answered, so the game may use either.
  const byId = pathname.match(/^\/track\/(\d+)$/);
  if (byId) return json(track(Number(byId[1])));
  if (pathname === "/search/playlist") return json({ data: [{ id: 4242 }] });
  if (pathname === "/playlist/4242") return json({ tracks: { data: Array.from({ length: TRACKS }, (_, i) => track(9000 + i)) } });
  if (/^\/artist\/\d+\/related$/.test(pathname)) return json({ data: [{ name: "Test Related 1" }, { name: "Test Related 2" }] });
  return new Response("{}", { status: 404 });
}

function fakeWorld(): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let fake: Response | null = null;
    try {
      fake = fakeDeezer(new URL(href));
    } catch {
      /* not an absolute URL: the real fetch decides */
    }
    return fake ? Promise.resolve(fake) : real(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

/** The key a phone can press: the four keys are on screen but refuse taps until the round is live. */
const liveKey = (phone: Page) => phone.locator('button.mg-key[aria-disabled="false"]').first();

const squash = (s: string) => s.replace(/\s+/g, " ").slice(0, 200);

/** A phone that never gets a live key fails with what it shows, so a flake is readable. */
async function answer(phone: Page, tv: Page) {
  try {
    await liveKey(phone).click({ timeout: 20_000 });
  } catch (e) {
    throw new Error(`a phone never got a live answer key. phone: "${squash(await bodyText(phone))}" tv: "${squash(await bodyText(tv))}" (${(e as Error).message.split("\n")[0]})`);
  }
}

// The last answer must still have this long left on the clip (the hold polls every 500 ms, so it
// can overshoot), so a reveal within 2.5 s of the press can only have come from that press and
// never from the clip timer running out.
const CLIP_LEFT_AT_LAST_ANSWER_MS = 4_500;

async function play(room: Room, clipMs: number) {
  const { tv, phones, host } = room;
  const early = phones.slice(0, -1);
  const last = phones[phones.length - 1];
  const n = phones.length;

  // The first track opens with a get-ready count, then the question.
  await waitForText(tv, /FIRST TRACK IN/, "the TV never showed the first track's get-ready count", 30_000);
  await waitForText(tv, /NAME THE SONG/, "the TV never asked the first question", 30_000);
  // The clip runs from about here (the get-ready count is the intro before it), so the hold below
  // is measured against the clip's end, not a fixed beat.
  const questionShownAt = Date.now();

  // Every phone but the last answers: the round waits for that one, well past a beat.
  await Promise.all(early.map((p) => answer(p, tv)));
  // A phone that locked in after another one reads "+1.2s AFTER <NAME>" instead of YOU'RE FIRST.
  await Promise.all(early.map((p) => waitForText(p, /YOU'RE FIRST|LOCKED IN|s AFTER /, "a phone that answered does not show it locked in")));
  expect(await bodyText(tv), `the TV left the question while one of ${n} phones had not answered`).toMatch(/NAME THE SONG/);
  // Before the hold, so the screenshot's time comes out of it and the hold still ends with the
  // clip's last seconds to spare.
  await snap(tv, `music-guesser-${n}-question`);
  // Held to the end of the clip's slack, not a fixed beat: a short hold passes a round that a
  // clip-timer regression ends early. The clip running out is the one legitimate end of a round
  // with an answer missing, so the hold cannot run past it.
  const holdMs = questionShownAt + clipMs - CLIP_LEFT_AT_LAST_ANSWER_MS - Date.now();
  expect(holdMs, `${n} phones answered too slowly to hold the question against a ${clipMs / 1000} s clip`).toBeGreaterThanOrEqual(1_500);
  await holdsNoText(tv, /NEXT TRACK IN/, holdMs, `the round ended with one of ${n} phones still to answer`);

  // The last answer ends the round at once, long before the clip runs out.
  const pressed = Date.now();
  await answer(last, tv);
  await waitForText(tv, /NEXT TRACK IN/, "the last answer did not move the TV to the reveal", 2_500);
  expect(Date.now() - pressed, "the reveal came from the clip timer, not from the last answer").toBeLessThan(2_500);
  await snap(tv, `music-guesser-${n}-reveal`);

  for (let round = 2; round <= ROUNDS; round++) {
    // The reveal hands over by itself; the next question is a new round of the same game.
    await waitForText(tv, /NAME THE SONG/, `round ${round}: the TV never asked the next question`, 15_000);
    await Promise.all(phones.map((p) => answer(p, tv)));
    await waitForText(tv, round === ROUNDS ? /RESULTS IN/ : /NEXT TRACK IN/, `round ${round}: the reveal never came after every phone answered`, 5_000);
  }

  // The platform's results screen takes over after the last reveal and stays until the host acts.
  await waitForText(tv, /Results/, `the TV never showed the results (saw: ${squash(await bodyText(tv))})`, 15_000);
  await holdsText(tv, /Results/, 4_000, "the results screen moved on without a press");
  // After the hold, so the results' entrance has finished.
  await snap(tv, `music-guesser-${n}-results`);
  await host.getByRole("button", { name: "Rematch" }).waitFor({ timeout: 5_000 });
}

/** A Music Guesser round for these players. The first round holds the question with every phone but
 * one answered, so a crowd needs a clip long enough to outlast its answers plus the hold. */
export function musicGuesserRound(players: string[], clipLength: "10" = "10"): RoundDriver {
  return {
    id: "music-guesser",
    players,
    // Title rounds skip the related-artist lookups; 5 short rounds keep the game short.
    picks: { roundCount: "5", clipLength, roundMode: "title" },
    setupData: { options: { roundCount: 5, clipLength: Number(clipLength), roundMode: "title" } },
    fakeWorld,
    play: (room) => play(room, Number(clipLength) * 1000),
    timeoutMs: 300_000,
  };
}

export const musicGuesserDriver = musicGuesserRound(["Ana", "Bo"]);
