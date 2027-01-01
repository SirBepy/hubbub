import { createServer as createWsServer } from "@hubbub/server";
import { SANDBOX_GAME_LOGICS } from "@hubbub/games-manifest";
import { FRAME_SECURITY_HEADERS, NATIVE_APP_ORIGIN, SHELL_SECURITY_HEADERS, frameCsp, shellCsp } from "@hubbub/sandbox/csp";
import type { GameRegistry } from "@hubbub/sdk";
import { getLanIp } from "./lan.js";
import { startStaticServer } from "./static-server.js";

export interface HostOptions {
  screenDir: string;
  controllerDir: string;
  /** apps/sandbox's build: frame.html plus every game bundle under games/<id>/dev.js. */
  sandboxDir: string;
  wsPort?: number;
  controllerPort?: number;
  screenPort?: number;
  sandboxPort?: number;
  games?: GameRegistry;
}

export interface RunningHost {
  lanIp: string;
  serverUrl: string;
  controllerUrl: string;
  screenUrl: string;
  /** The TV's address for the sandbox origin. Phones reach the same server on the LAN IP. */
  sandboxUrl: string;
  wsPort: number;
  close: () => Promise<void>;
}

// The phone controller has no injected config and falls back to its own hostname on this port
// (apps/controller/src/config.ts), so the sandbox must listen here for phones to load games.
const DEFAULT_SANDBOX_PORT = 5176;

export async function startHost(opts: HostOptions): Promise<RunningHost> {
  const lanIp = getLanIp();

  // Both the screen and the controller ship as production builds, which run every game in the
  // sandbox frame; a core game with no bundle would be listed and then fail to load.
  const ws = createWsServer(opts.wsPort ?? 7787, opts.games ?? SANDBOX_GAME_LOGICS);
  try {
    await ws.listening;
  } catch (err) {
    await ws.close();
    throw err;
  }
  const wsPort = (ws.server.address() as { port: number }).port;

  type Static = Awaited<ReturnType<typeof startStaticServer>>;
  let controller: Static | undefined;
  let screen: Static | undefined;
  let sandbox: Static | undefined;
  // Both shells embed untrusted game frames and hold reconnect tokens, and the controller is
  // served to the whole LAN. Shared by reference: the CSP names the sandbox's port, known only
  // once it listens below, and the static server spreads this object on every response.
  const shellHeaders: Record<string, string> = { ...SHELL_SECURITY_HEADERS };
  try {
    controller = await startStaticServer(
      opts.controllerDir,
      opts.controllerPort ?? 7780,
      "0.0.0.0",
      shellHeaders,
    );
    screen = await startStaticServer(
      opts.screenDir,
      opts.screenPort ?? 7781,
      "127.0.0.1",
      shellHeaders,
    );
    // Same policy the cloud sandbox origin ships in its _headers (apps/sandbox/build-assets.ts),
    // with the shells as frame ancestors: the TV on loopback, phones on any host at the
    // controller's port, and the Android app's bundled shell.
    sandbox = await startStaticServer(opts.sandboxDir, opts.sandboxPort ?? DEFAULT_SANDBOX_PORT, "0.0.0.0", {
      ...FRAME_SECURITY_HEADERS,
      "access-control-allow-origin": "*",
      "cache-control": "no-cache",
      "content-security-policy": frameCsp({
        // Any host at the controller's port, like the shell's frame-src below: a phone may reach
        // the controller on another address than the LAN IP this host picked.
        // The Android app frames it from its own bundled shell, wherever it reached the host.
        shellOrigin: [`http://127.0.0.1:${screen.port}`, `http://*:${controller.port}`, NATIVE_APP_ORIGIN],
      }),
    });
    // Any host at the sandbox's port: a phone frames it on whatever address it used to reach the
    // controller (apps/controller/src/config.ts), which need not be the LAN IP this host picked.
    // The TV creates rooms with an http fetch to the relay's port (createRoomHttp), which is not
    // its own origin; any host, like the frames, since phones reach the relay on the LAN IP.
    shellHeaders["content-security-policy"] = shellCsp({
      frameOrigins: [`http://*:${sandbox.port}`],
      connectOrigins: [`http://*:${wsPort}`],
    });
  } catch (err) {
    await ws.close();
    await controller?.close();
    await screen?.close();
    throw err;
  }

  return {
    lanIp,
    serverUrl: `ws://localhost:${wsPort}`,
    controllerUrl: `http://${lanIp}:${controller!.port}`,
    screenUrl: `http://127.0.0.1:${screen!.port}`,
    sandboxUrl: `http://127.0.0.1:${sandbox!.port}`,
    wsPort,
    close: async () => {
      await ws.close();
      await controller!.close();
      await screen!.close();
      await sandbox!.close();
    },
  };
}
