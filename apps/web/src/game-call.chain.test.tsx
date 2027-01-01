// @vitest-environment jsdom
//
// A game's TV view runs in a frame whose CSP is `default-src 'none'; script-src 'self'; connect-src
// 'self'`, so it cannot reach api.deezer.com by script tag, fetch or socket. This runs the whole
// chain a server call takes in production with the real pieces of every hop: the SDK bundle runtime
// in the frame, the MessageChannel bridge and sandbox authority in the shell, the screen's call
// bookkeeping, the relay's room and the game's `serve` hook. The frame may not touch the network or
// inject a script, exactly as the CSP enforces, and must still get its answer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { connectSandbox, createSandboxAuthority } from "@hubbub/sandbox";
import { frameCsp } from "@hubbub/sandbox/csp";
import { defineGameBundle } from "@hubbub/sdk/bundle";
import { callServer, setServerCaller } from "@hubbub/sdk/server-call";
import { Room, toCatalog, type GameCatalog, type TokenSource } from "@hubbub/relay";
import type { ClientMessage } from "@hubbub/protocol";
import { createGameCalls } from "../../screen/src/game-calls";

afterEach(() => {
  setServerCaller(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function tokens(): TokenSource {
  let n = 0;
  return { next: () => `tok${n++}` };
}

async function roomInGame(catalog: GameCatalog) {
  const room = Room.create("ABCD", catalog, tokens());
  await room.handleMessage("tv", { t: "attachScreen" }, 0);
  await room.handleMessage("bepy", { t: "joinRoom", name: "Bepy", colorId: 0, avatarId: "x" }, 0);
  await room.handleMessage("bepy", { t: "lobbyConfirm" }, 0);
  return room;
}

/** The frame and the shell joined through one real MessageChannel, with a relay behind the shell. */
async function wire(serve: (request: unknown) => Promise<unknown>) {
  const catalog = toCatalog(
    { g: { serve } },
    [{ id: "g", name: "G", minPlayers: 1 }],
    () => null,
  );
  const room = await roomInGame(catalog);
  const calls = createGameCalls((msg: ClientMessage) => {
    void room.handleMessage("tv", msg, 1).then((out) => {
      for (const o of out) if (o.to === "conn" && o.connId === "tv" && o.msg.t === "gameCallResult") calls.settle(o.msg.callId, o.msg.ok, o.msg.result);
    });
    return true;
  });

  let fire: () => void = () => {};
  const posted: { ports: readonly MessagePort[] }[] = [];
  const iframe = {
    addEventListener: (_t: string, fn: () => void) => (fire = fn),
    contentWindow: { postMessage: (_d: unknown, _t: string, ports: MessagePort[]) => posted.push({ ports }) },
  } as unknown as HTMLIFrameElement;
  let authority: ReturnType<typeof createSandboxAuthority>;
  const bridge = connectSandbox({
    iframe,
    role: "screen",
    players: [],
    onMessage: (m) => authority.handle(m),
    onError: (reason) => {
      throw new Error(`the shell tore the game down: ${reason}`);
    },
  });
  authority = createSandboxAuthority(bridge, {
    onState: vi.fn(),
    onResult: vi.fn(),
    onError: vi.fn(),
    onCall: (request) => calls.call("g", request),
  });
  fire();

  const root = document.createElement("div");
  document.body.appendChild(root);
  const game = defineGameBundle({ logic: {} as never, Screen: () => createElement("i"), Controller: () => null });
  game.attach({ root, port: posted[0]!.ports[0]!, role: "screen" });
  return { bridge };
}

describe("a server call from a sandboxed TV view", () => {
  it("reaches the game's serve hook in the relay and comes back, with no script tag and no network in the frame", async () => {
    const serve = vi.fn(async () => ({ preview: "https://cdnt-preview.dzcdn.net/fresh.mp3" }));
    const { bridge } = await wire(serve);

    // What the frame's CSP forbids: a script element pointing off-origin, a fetch, a socket.
    const blocked = () => {
      throw new Error("blocked by the frame's CSP");
    };
    vi.stubGlobal("fetch", blocked);
    vi.stubGlobal("WebSocket", blocked);
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag.toLowerCase() === "script") blocked();
      return realCreate(tag);
    }) as typeof document.createElement);

    // The shell tells the frame it may call once the frame is ready; a call made before that waits
    // on nothing and is refused, so retry until the handshake has landed.
    await vi.waitFor(async () => {
      await expect(callServer({ t: "preview", trackId: 42 })).resolves.toEqual({ preview: "https://cdnt-preview.dzcdn.net/fresh.mp3" });
    });
    expect(serve).toHaveBeenCalledWith({ t: "preview", trackId: 42 });
    bridge.close();
  });

  it("rejects, rather than hanging, when the game has no answer", async () => {
    const { bridge } = await wire(async () => {
      throw new Error("Deezer is down");
    });
    await vi.waitFor(async () => {
      await expect(callServer({ t: "preview", trackId: 1 })).rejects.toThrow("had no answer");
    });
    bridge.close();
  });

  it("is the only way out the production frame CSP leaves: it grants no script or connection beyond 'self'", () => {
    const csp = frameCsp({ shellOrigin: "https://hubbub.example" });
    const directive = (name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `));
    expect(directive("default-src")).toBe("default-src 'none'");
    expect(directive("script-src")).toBe("script-src 'self'");
    expect(directive("connect-src")).toBe("connect-src 'self'");
    expect(csp).not.toMatch(/deezer/);
  });
});
