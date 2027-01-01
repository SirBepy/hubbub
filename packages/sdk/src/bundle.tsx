import { createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { GameInstance, privateStatesOf, publicStateOf } from "./runtime.js";
import { ShellToFrameSchema, type FrameToShell, type GameBundle } from "./bridge.js";
import { PlatformProvider } from "./platform.js";
import { reportTouches } from "./touch-report.js";
import { createPortServerCaller, setServerCaller } from "./server-call.js";
import { sfx } from "./sfx.js";
import type { DisplayPlayer, GameLogic, GameResult } from "./types.js";

export type { GameBundle };

/** `Public` is what `logic.publicState` hands the phones, so a Controller typed against it cannot
 * read a field the projection leaves out. */
export interface GameBundleParts<State, Action, Public = State, Private = unknown> {
  logic: GameLogic<State, Action, Public, Private>;
  Screen: ComponentType<{ state: State; players: DisplayPlayer[] }>;
  Controller: ComponentType<{
    state: Public;
    /** This phone's own `logic.privateState` entry; undefined until one arrives. */
    privateState?: Private;
    playerId: string;
    players: DisplayPlayer[];
    send: (action: Action) => void;
  }>;
}

/** Every game's `src/bundle.ts` default-exports this. It ships INSIDE the bundle, so the React
 * and ReactDOM it renders with are the bundle's own copies - a component compiled against one
 * React cannot be rendered by another. Not a security boundary: this is as author-controlled as
 * the game, and the shell revalidates every message coming back over the port. */
export function defineGameBundle<State, Action, Public = State, Private = unknown>(parts: GameBundleParts<State, Action, Public, Private>): GameBundle {
  // A controller frame holds only the projection, yet the shell still wants its result; the
  // contract on `publicState` is that result() reads nothing the projection drops.
  const resultOf = (s: unknown) => (parts.logic.result as ((s: unknown) => GameResult | null) | undefined)?.(s) ?? null;
  return {
    logic: parts.logic as GameLogic<any, any>,
    attach({ root, port, role }) {
      const reactRoot: Root = createRoot(root);
      const post = (msg: FrameToShell) => port.postMessage(msg);

      // A click inside the frame (a game's own UI) unlocks audio too - the shell's own
      // installAutoUnlock covers clicks on shell chrome, but the frame is a separate document.
      if (role === "screen") sfx.installAutoUnlock();

      // Only the TV view asks the server anything. Calls reject until the shell says it relays them.
      const serverCalls = createPortServerCaller((id, request) => post({ t: "call", id, request }));
      if (role === "screen") setServerCaller(serverCalls.call);

      let players: DisplayPlayer[] = [];
      let instance: GameInstance<State, Action> | null = null;
      let state: State | null = null;
      // Controller role only: what the relay echoed, which is the projection, never the full state.
      let publicState: Public | null = null;
      let privateState: Private | undefined;
      let playerId = "";

      function renderScreen() {
        if (state === null) return;
        reactRoot.render(createElement(parts.Screen, { state, players }));
      }

      let isHost = false;
      let stopTouchReports: (() => void) | null = null;

      function renderController() {
        if (publicState === null) return;
        reactRoot.render(
          createElement(
            PlatformProvider,
            { isHost, onAction: (action) => post({ t: "platform", action }) },
            createElement(parts.Controller, {
              state: publicState,
              privateState,
              playerId,
              players,
              send: (action: Action) => post({ t: "action", action }),
            }),
          ),
        );
      }

      // Reports the whole post-step picture at once. `result` rides along on every step because
      // the shell's end-of-round chrome cannot call result() itself any more - the logic is in here.
      // Only the projection leaves this frame: the shell pushes whatever arrives here straight to
      // the relay, which fans it out to every phone. The TV renders the full state below.
      function publish() {
        if (!instance) return;
        state = instance.get();
        const priv = privateStatesOf(parts.logic, state, players.map((p) => p.id));
        post(priv ? { t: "state", state: publicStateOf(parts.logic, state), private: priv } : { t: "state", state: publicStateOf(parts.logic, state) });
        post({ t: "deadline", at: instance.nextDeadline() });
        post({ t: "result", result: parts.logic.result?.(state) ?? null });
        renderScreen();
      }

      port.onmessage = (event: MessageEvent) => {
        const parsed = ShellToFrameSchema.safeParse(event.data);
        if (!parsed.success) return;
        const msg = parsed.data;

        if (msg.t === "audio") {
          // Both roles track mute (a controller-role frame never plays, but a shared bundle
          // still reads sfx.muted consistently); only the screen role's TV speaker is ever heard.
          sfx.setMuted(msg.muted);
          if (msg.volume !== undefined) sfx.setVolume(msg.volume);
          // The shell has already had its gesture; allow="autoplay" on the iframe lets the frame
          // ride it, so resuming here needs no click inside the game.
          if (msg.unlocked && role === "screen") void sfx.unlock();
          return;
        }

        if (msg.t === "callable") {
          serverCalls.enable();
          return;
        }
        if (msg.t === "callResult") {
          serverCalls.settle(msg.id, msg.ok, msg.result);
          return;
        }

        if (role === "controller") {
          if (msg.t === "watchTouch") {
            // A tap in this document never reaches the shell's own page, so the shell's idle clock
            // only hears about it if the frame says so. Asked for once; repeats change nothing.
            stopTouchReports ??= reportTouches(window, () => post({ t: "touched" }));
          } else if (msg.t === "state") {
            publicState = msg.state as Public;
            privateState = msg.private as Private | undefined;
            playerId = msg.playerId;
            post({ t: "result", result: resultOf(publicState) });
            renderController();
          } else if (msg.t === "platform") {
            isHost = msg.isHost;
            renderController();
          } else if (msg.t === "playersChanged" || msg.t === "launch") {
            players = msg.players;
            renderController();
          }
          return;
        }

        if (msg.t === "launch") {
          players = msg.players;
          instance = new GameInstance(parts.logic, players, msg.setupData, msg.now);
          publish();
        } else if (msg.t === "action") {
          if (instance?.applyAction(msg.playerId, msg.action, msg.now)) publish();
        } else if (msg.t === "playersChanged") {
          players = msg.players;
          if (!instance) return;
          instance.playersChanged(players);
          publish();
        } else if (msg.t === "timeout") {
          if (instance?.checkTimeout(msg.now)) publish();
          else if (instance) post({ t: "deadline", at: instance.nextDeadline() });
        }
      };
      port.start();
      post({ t: "ready" });
    },
  };
}
