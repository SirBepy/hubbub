// Drives a phone's lobby from the parent page. Every phone iframe is same-origin, so its document
// is reachable; the steps are the ones a person taps (and the capture skill's startGame presses).

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls `read` until it returns something truthy; rejects after `timeoutMs`. */
export async function waitFor<T>(read: () => T | null | undefined | false, what: string, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const hit = read();
    if (hit) return hit;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(100);
  }
}

const norm = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

function buttons(doc: Document): HTMLButtonElement[] {
  return [...doc.querySelectorAll<HTMLButtonElement>("button")];
}

/** The button whose label is exactly `label`. */
export const buttonNamed = (doc: Document, label: string) => buttons(doc).find((b) => norm(b.textContent) === label) ?? null;

/** A game's row: the button that starts with the game's name, so "Tic-Tac-Toe" never matches the
 * row of "Ultimate Tic-Tac-Toe". */
export function gameRow(doc: Document, gameName: string): HTMLButtonElement | null {
  return buttons(doc).find((b) => norm(b.textContent).startsWith(gameName)) ?? null;
}

const hasText = (doc: Document, text: string) => norm(doc.body?.textContent ?? "").includes(text);

/** Lobby search, vote, start: tapping a game's row once votes it, tapping its row again in the
 * voted list starts it. A game with settings then waits on the host's config screen for "Start".
 * Returns the host phone's document and whether it is now waiting on that Start press. */
export async function startGameOnHost(phoneDocs: () => Document[], gameName: string): Promise<{ waitingOnStart: boolean }> {
  const host = await waitFor(
    () => phoneDocs().find((d) => buttonNamed(d, "Search games")),
    "a phone with the lobby's Search games button (the host)",
  );
  buttonNamed(host, "Search games")!.click();
  await waitFor(() => hasText(host, "All games"), "the game search");
  (await waitFor(() => gameRow(host, gameName), `the ${gameName} row`)).click();
  // The search lingers a beat after a vote; tapping the row before it leaves would vote twice.
  await waitFor(() => !hasText(host, "All games"), "the search to close");
  (await waitFor(() => gameRow(host, gameName), `the voted ${gameName} row`)).click();
  // The game either parks the host on its config screen ("Start") or starts at once (the lobby's
  // search button is gone). The lobby unmounts a beat before the next screen mounts, so wait for one.
  const waitingOnStart = await waitFor(
    () => (buttonNamed(host, "Start") ? "config" : !buttonNamed(host, "Search games") ? "started" : null),
    `${gameName} to start or show its config screen`,
    8_000,
  );
  return { waitingOnStart: waitingOnStart === "config" };
}
