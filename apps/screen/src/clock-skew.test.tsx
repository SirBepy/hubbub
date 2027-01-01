// @vitest-environment jsdom
// One clock for a game: a deadline armed inside onAction is later compared against the TV's own
// Date.now() (onTimeout, the scheduler), so the `now` that onAction sees has to be the TV's too. The
// relay's stamp on a message is a different machine's clock, and a TV that is 10 s off it would
// shorten or stretch every deadline by that much.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { harness } from "./app-test-harness";

const seen = vi.hoisted(() => ({ launchNow: undefined as number | undefined, actionNow: undefined as number | undefined, timeoutNow: [] as number[] }));

vi.mock("./game", () => {
  const logic = {
    meta: { id: "skew", name: "Skew", minPlayers: 1, maxPlayers: 4 },
    // Accepts anything: this screen app does not depend on zod, and the schema is not under test.
    actionSchema: { safeParse: (data: unknown) => ({ success: true as const, data }) },
    init: (_players: unknown, _setup: unknown, ctx?: { now: number }) => {
      seen.launchNow = ctx?.now;
      return { deadline: null as number | null };
    },
    // Arms a 1 s deadline relative to the clock onAction was given.
    onAction: (_s: unknown, _p: string, _a: unknown, ctx?: { now: number }) => {
      seen.actionNow = ctx?.now;
      return { deadline: (ctx?.now ?? 0) + 1000 };
    },
    onPlayersChanged: (s: unknown) => s,
    nextDeadline: (s: { deadline: number | null }) => s.deadline,
    onTimeout: (_s: unknown, now: number) => {
      seen.timeoutNow.push(now);
      return { deadline: null as number | null };
    },
  };
  return {
    loadGameScreen: () => Promise.resolve({ logic, Screen: () => null }),
    getSettingsSchema: () => undefined,
  };
});

vi.mock("@hubbub/protocol/webrtc", async () => {
  const { FakeTransport, harness } = await import("./app-test-harness");
  return {
    WebRtcClientTransport: vi.fn(function WebRtcClientTransport() {
      harness.last = new FakeTransport();
      return harness.last;
    }),
  };
});

vi.mock("@hubbub/protocol", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@hubbub/protocol")>();
  return { ...actual, createRoomHttp: vi.fn().mockResolvedValue("ABCD") };
});

vi.mock("./screen-session", () => ({
  loadScreenSession: vi.fn().mockReturnValue(null),
  saveScreenSession: vi.fn(),
  clearScreenSession: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  seen.launchNow = undefined;
  seen.actionNow = undefined;
  seen.timeoutNow = [];
});

const SKEW_MS = 10_000;
const realSetTimeout = globalThis.setTimeout;

/** The driver arrives through a dynamic import and the game through the mocked loader, neither of
 * which a fake clock can advance: poll on the real one. */
async function until(check: () => boolean) {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => realSetTimeout(r, 10));
  expect(check()).toBe(true);
}

describe("game clock", () => {
  it("hands onAction the TV's clock whatever the relay stamped, so a deadline armed there fires the intended duration later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(1_700_000_000_000);
    const { App } = await import("./App");
    render(<App />);
    await vi.advanceTimersByTimeAsync(0);
    const t = harness.last!;
    const tvNow = () => Date.now();

    t.emit({ t: "roomCreated", code: "ABCD" });
    t.emit({
      t: "roomState",
      players: [{ id: "p1", name: "Ann", colorId: 0, avatarId: "bear", connected: true }],
      hostId: "p1",
      mode: "in-game",
      currentGameId: "skew",
      cursorIndex: 0,
      games: [{ id: "skew", name: "Skew", minPlayers: 1 }],
      suggestions: [],
      config: null,
      inputLegend: [],
    });
    // The relay's clock is 10 s ahead of this TV's on the launch and 10 s behind on the action.
    t.emit({ t: "gameLaunch", gameId: "skew", players: [{ id: "p1", name: "Ann" }], setupData: null, now: tvNow() + SKEW_MS });
    await until(() => seen.launchNow !== undefined);
    expect(seen.launchNow).toBe(tvNow());

    const actedAt = tvNow();
    t.emit({ t: "gameAction", playerId: "p1", payload: {}, now: actedAt - SKEW_MS });
    expect(seen.actionNow).toBe(actedAt);

    await vi.advanceTimersByTimeAsync(900);
    expect(seen.timeoutNow).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.timeoutNow).toEqual([actedAt + 1000]);
  }, 20000);
});
