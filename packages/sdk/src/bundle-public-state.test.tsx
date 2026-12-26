// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineGameBundle } from "./bundle.js";
import type { GameLogic } from "./types.js";

interface Full { answer: number; guesses: number }
interface Public { guesses: number }

const logic: GameLogic<Full, { t: "guess" }, Public> = {
  meta: { name: "Hidden answer", minPlayers: 1 },
  actionSchema: z.object({ t: z.literal("guess") }),
  init: () => ({ answer: 42, guesses: 0 }),
  onAction: (s) => ({ ...s, guesses: s.guesses + 1 }),
  onPlayersChanged: (s) => s,
  publicState: (s) => ({ guesses: s.guesses }),
};

const PLAYERS = [{ id: "p1", name: "Ann", colorId: 0, avatarId: "", connected: true }];

function wire(role: "screen" | "controller", parts: Parameters<typeof defineGameBundle<Full, { t: "guess" }, Public>>[0]) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const channel = new MessageChannel();
  const posted: { t: string; state?: unknown }[] = [];
  channel.port1.onmessage = (e) => posted.push(e.data);
  defineGameBundle(parts).attach({ root, port: channel.port2, role });
  return { root, posted, send: (m: unknown) => channel.port1.postMessage(m), close: () => channel.port1.close() };
}

describe("defineGameBundle publicState", () => {
  it("posts only the projection to the shell while the TV renders the full state", async () => {
    const rendered: Full[] = [];
    const frame = wire("screen", {
      logic,
      Screen: ({ state }) => {
        rendered.push(state);
        return <span>{state.answer}</span>;
      },
      Controller: () => null,
    });

    frame.send({ t: "launch", players: PLAYERS, setupData: null, now: 0 });
    frame.send({ t: "action", playerId: "p1", action: { t: "guess" }, now: 1 });

    const states = () => frame.posted.filter((m) => m.t === "state").map((m) => m.state);
    await vi.waitFor(() => expect(states()).toHaveLength(2));
    for (const s of states()) expect(s).not.toHaveProperty("answer");
    expect(states().at(-1)).toEqual({ guesses: 1 });
    await vi.waitFor(() => expect(frame.root.textContent).toBe("42"));
    expect(rendered.at(-1)).toEqual({ answer: 42, guesses: 1 });
    frame.close();
  });

  it("a controller frame renders the state the relay echoed", async () => {
    const frame = wire("controller", {
      logic,
      Screen: () => null,
      Controller: ({ state }) => <span>{state.guesses}</span>,
    });
    frame.send({ t: "state", state: { guesses: 3 }, playerId: "p1" });
    await vi.waitFor(() => expect(frame.root.textContent).toBe("3"));
    frame.close();
  });
});
