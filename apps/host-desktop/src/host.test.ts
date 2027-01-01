import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createNetServer } from "node:net";
import { WebSocket } from "ws";
import { ROOM_CODE_LENGTH, createRoomHttp, roomSocketUrl } from "@hubbub/protocol";
import { startHost, type RunningHost } from "./host.js";

let screenDir: string;
let controllerDir: string;
let sandboxDir: string;
let host: RunningHost;

const open = (url: string) =>
  new Promise<WebSocket>((res, rej) => {
    const ws = new WebSocket(url);
    ws.on("open", () => res(ws));
    ws.on("error", rej);
  });
const nextOf = (ws: WebSocket, t: string) =>
  new Promise<any>((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`timed out waiting for "${t}"`)), 4000);
    const h = (m: any) => {
      const msg = JSON.parse(m.toString());
      if (msg.t === t) {
        clearTimeout(timer);
        ws.off("message", h);
        res(msg);
      }
    };
    ws.on("message", h);
  });

beforeAll(async () => {
  screenDir = await mkdtemp(join(tmpdir(), "hubbub-screen-"));
  controllerDir = await mkdtemp(join(tmpdir(), "hubbub-controller-"));
  sandboxDir = await mkdtemp(join(tmpdir(), "hubbub-sandbox-"));
  await writeFile(join(screenDir, "index.html"), "<title>screen</title>");
  await writeFile(join(controllerDir, "index.html"), "<title>controller</title>");
  await writeFile(join(sandboxDir, "frame.html"), "<title>frame</title>");
  host = await startHost({
    screenDir,
    controllerDir,
    sandboxDir,
    wsPort: 0,
    controllerPort: 0,
    screenPort: 0,
    sandboxPort: 0,
  });
});

afterAll(async () => {
  await host.close();
  await rm(screenDir, { recursive: true, force: true });
  await rm(controllerDir, { recursive: true, force: true });
  await rm(sandboxDir, { recursive: true, force: true });
});

describe("startHost on a taken relay port", () => {
  // A second copy of the portable exe, or a dev relay already running, holds 7787.
  it("rejects with the port in the error instead of crashing the main process", async () => {
    const blocker = createNetServer();
    // No host, same as the relay itself, so the two really contend for one socket.
    await new Promise<void>((r) => blocker.listen(0, () => r()));
    const port = (blocker.address() as { port: number }).port;
    try {
      await expect(
        startHost({ screenDir, controllerDir, sandboxDir, wsPort: port, controllerPort: 0, screenPort: 0, sandboxPort: 0 }),
      ).rejects.toThrow(String(port));
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  });
});

describe("startHost", () => {
  it("reports a LAN controller URL and a localhost screen URL", () => {
    expect(host.controllerUrl).toMatch(/^http:\/\/.+:\d+$/);
    expect(host.screenUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(host.serverUrl).toBe(`ws://localhost:${host.wsPort}`);
  });

  it("serves the controller app over HTTP", async () => {
    const port = new URL(host.controllerUrl).port;
    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(await res.text()).toContain("<title>controller</title>");
  });

  it("serves the screen app over HTTP", async () => {
    const res = await fetch(host.screenUrl + "/");
    expect(await res.text()).toContain("<title>screen</title>");
  });

  it("accepts a screen attachScreen then a controller join over WS", async () => {
    const code = await createRoomHttp(host.serverUrl);
    expect(code).toHaveLength(ROOM_CODE_LENGTH);

    const screen = await open(roomSocketUrl(host.serverUrl, code));
    screen.send(JSON.stringify({ t: "attachScreen" }));
    await nextOf(screen, "roomCreated");

    const phone = await open(roomSocketUrl(host.serverUrl, code));
    phone.send(JSON.stringify({ t: "joinRoom", name: "Ada", colorId: 3, avatarId: "🦊" }));
    const joined = await nextOf(phone, "joined");
    expect(joined.playerId).toBeTruthy();

    screen.close();
    phone.close();
  });

  // Both shells embed untrusted game frames and hold reconnect tokens; the controller is served
  // to the whole LAN.
  it("serves the screen and controller with the shell's CSP and nosniff", async () => {
    for (const url of [host.screenUrl, host.controllerUrl.replace(host.lanIp, "127.0.0.1")]) {
      const res = await fetch(`${url}/`);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      // Phones reach the sandbox on whatever host they used for the controller, at its port.
      expect(csp.split("; ")).toContain(`frame-src http://*:${new URL(host.sandboxUrl).port}`);
      const directives = csp.split("; ");
      expect(directives).toContain("default-src 'self'");
      expect(directives).toContain("img-src 'self' data: blob:");
      // The TV creates rooms with an http fetch to the relay's port, a different origin from its own.
      expect(directives).toContain(`connect-src 'self' ws: wss: http://*:${host.wsPort}`);
    }
  });

  // Every production-built screen and controller runs games only inside the sandbox origin's
  // frame, so a host without one plays nothing at all.
  describe("sandbox origin", () => {
    it("is its own origin, distinct from the screen's", () => {
      expect(host.sandboxUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(new URL(host.sandboxUrl).origin).not.toBe(new URL(host.screenUrl).origin);
    });

    it("serves the frame with a CSP that lets both the TV and the phones frame it", async () => {
      const res = await fetch(`${host.sandboxUrl}/frame.html?game=x&role=screen&v=dev`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<title>frame</title>");
      const csp = res.headers.get("content-security-policy") ?? "";
      const ancestors = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("frame-ancestors")) ?? "";
      expect(ancestors.split(" ")).toEqual(
        // Phones frame it from whatever address they used to reach the controller.
        // The Android app frames it from its bundled http://localhost shell.
        expect.arrayContaining([new URL(host.screenUrl).origin, `http://*:${new URL(host.controllerUrl).port}`, "http://localhost"]),
      );
      expect(csp).toContain("sandbox allow-scripts");
      // The frame has an opaque origin, so every module it imports is a CORS request.
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
    });

    it("gives game code no network reach beyond its own origin, the relay included", async () => {
      const res = await fetch(`${host.sandboxUrl}/frame.html?game=x&role=screen&v=dev`);
      const csp = res.headers.get("content-security-policy") ?? "";
      const connect = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src"));
      expect(connect).toBe("connect-src 'self'");
    });

    it("lists only games with a bundle the sandbox origin can serve", async () => {
      const code = await createRoomHttp(host.serverUrl);
      const screen = await open(roomSocketUrl(host.serverUrl, code));
      const state = nextOf(screen, "roomState");
      screen.send(JSON.stringify({ t: "attachScreen" }));
      const ids = (await state).games.map((g: { id: string }) => g.id);
      expect(ids).not.toContain("ttt");
      expect(ids).not.toContain("uttt");
      screen.close();
    });
  });
});
