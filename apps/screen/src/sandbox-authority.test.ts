import { describe, it, expect, vi } from "vitest";
import type { SandboxBridge } from "@hubbub/sandbox";
import type { DisplayPlayer } from "@hubbub/sdk";
import { createSandboxScreenAuthority } from "./sandbox-authority.js";

const players = [{ id: "p1", name: "Bepy" }] as unknown as DisplayPlayer[];

function fakeBridge() {
  return { send: vi.fn(), close: vi.fn() } satisfies SandboxBridge;
}

function callbacks() {
  return { onState: vi.fn(), onResult: vi.fn(), onFailure: vi.fn(), onCall: vi.fn(async (_gameId: string, _request: unknown) => ({})) };
}

const launches = (b: ReturnType<typeof fakeBridge>) =>
  b.send.mock.calls.map(([m]) => m).filter((m) => m.t === "launch");

describe("createSandboxScreenAuthority", () => {
  // The frame's onConnect can beat gameLaunch off the wire: a warm frame connects before the
  // relay finishes setup. The launch must still reach that frame, or the TV sits on "Loading".
  it("delivers a launch that arrives after the frame already connected", () => {
    const authority = createSandboxScreenAuthority(callbacks());
    const bridge = fakeBridge();
    authority.attach(bridge);
    authority.launch("split-opinions", players, { seed: 1 }, 1000);
    expect(launches(bridge)).toEqual([{ t: "launch", players, setupData: { seed: 1 }, now: 1000 }]);
    expect(authority.currentGameId()).toBe("split-opinions");
  });

  it("replays a launch that arrived before the frame connected", () => {
    const authority = createSandboxScreenAuthority(callbacks());
    const bridge = fakeBridge();
    authority.launch("music-guesser", players, null, 5);
    expect(launches(bridge)).toEqual([]);
    authority.attach(bridge);
    expect(launches(bridge)).toEqual([{ t: "launch", players, setupData: null, now: 5 }]);
  });

  it("routes frame messages to the launched game's callbacks", () => {
    const cb = callbacks();
    const authority = createSandboxScreenAuthority(cb);
    authority.attach(fakeBridge());
    authority.launch("tap-race", players, null, 0);
    authority.handle({ t: "state", state: { n: 1 } });
    expect(cb.onState).toHaveBeenCalledWith("tap-race", { n: 1 }, undefined);
  });

  it("passes the frame's private map on with its state", () => {
    const cb = callbacks();
    const authority = createSandboxScreenAuthority(cb);
    authority.attach(fakeBridge());
    authority.launch("whose-word", players, null, 0);
    authority.handle({ t: "state", state: { n: 1 }, private: { p1: ["volcano"] } });
    expect(cb.onState).toHaveBeenCalledWith("whose-word", { n: 1 }, { p1: ["volcano"] });
  });

  // The frame has no network, so its `call` is the shell's to relay, tagged with the game that asked.
  it("relays a frame's call to the screen's callbacks with the launched game's id and answers it", async () => {
    const cb = callbacks();
    cb.onCall.mockResolvedValue({ preview: "https://cdnt-preview.dzcdn.net/x.mp3" });
    const authority = createSandboxScreenAuthority(cb);
    const bridge = fakeBridge();
    authority.attach(bridge);
    authority.launch("music-guesser", players, null, 0);
    authority.handle({ t: "call", id: "7", request: { trackId: 3 } });
    expect(cb.onCall).toHaveBeenCalledWith("music-guesser", { trackId: 3 });
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith({ t: "callResult", id: "7", ok: true, result: { preview: "https://cdnt-preview.dzcdn.net/x.mp3" } }),
    );
  });

  // A rematch keeps the room in-game, so no reset() runs, but the end-of-round screen has
  // unmounted the old frame: the relaunch lands on the dead bridge and the new frame must get it.
  it("replays a rematch launch into the frame that mounts after it", () => {
    const authority = createSandboxScreenAuthority(callbacks());
    const first = fakeBridge();
    authority.attach(first);
    authority.launch("split-opinions", players, { round: 1 }, 1);
    authority.launch("split-opinions", players, { round: 2 }, 2);
    const second = fakeBridge();
    authority.attach(second);
    expect(launches(second)).toEqual([{ t: "launch", players, setupData: { round: 2 }, now: 2 }]);
  });

  it("replays the roster as it stood when the new frame attaches", () => {
    const authority = createSandboxScreenAuthority(callbacks());
    authority.launch("tap-race", players, null, 0);
    const later = [...players, { id: "p2", name: "Mira" }] as unknown as DisplayPlayer[];
    authority.playersChanged(later);
    const bridge = fakeBridge();
    authority.attach(bridge);
    expect(launches(bridge)[0].players).toEqual(later);
  });

  // reset() is the return to the lobby, which unmounts the frame and closes its bridge, so the
  // next game must wait for its own frame's attach rather than post into the closed one.
  it("does not send a later launch into a bridge from before reset", () => {
    const authority = createSandboxScreenAuthority(callbacks());
    const old = fakeBridge();
    authority.attach(old);
    authority.launch("tap-race", players, null, 0);
    authority.reset();
    authority.launch("tap-race", players, null, 1);
    expect(launches(old)).toHaveLength(1);
    const fresh = fakeBridge();
    authority.attach(fresh);
    expect(launches(fresh)).toEqual([{ t: "launch", players, setupData: null, now: 1 }]);
  });
});
