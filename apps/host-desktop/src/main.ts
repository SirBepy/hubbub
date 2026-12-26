import { app, BrowserWindow, dialog, powerSaveBlocker } from "electron";
import { join } from "node:path";
import { startHost, type RunningHost } from "./host.js";
import { installWindowGuards } from "./window-guards.js";

let host: RunningHost | undefined;
let win: BrowserWindow | undefined;
let awake: number | undefined;

async function createWindow() {
  const base = app.isPackaged ? process.resourcesPath : join(__dirname, "..");

  host = await startHost({
    screenDir: join(base, "static", "screen"),
    controllerDir: join(base, "static", "controller"),
    sandboxDir: join(base, "static", "sandbox"),
  });

  win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: "#111111",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // This window IS the TV: nobody clicks it before the game's sound effects need to play.
      autoplayPolicy: "no-user-gesture-required",
      additionalArguments: [
        `--hubbub-config=${JSON.stringify({
          serverUrl: host.serverUrl,
          controllerUrl: host.controllerUrl,
          sandboxUrl: host.sandboxUrl,
        })}`,
      ],
    },
  });

  installWindowGuards(win.webContents, win.webContents.session, host.screenUrl);
  // This window is the TV. Its own Wake Lock request depends on Chromium granting it inside
  // Electron (and the permission guard has no named permission for it), so the display is also
  // held awake natively while the window is open.
  awake = powerSaveBlocker.start("prevent-display-sleep");
  await win.loadURL(host.screenUrl + "/");
}

// A second copy would find every port taken by the first. Double-clicking the portable exe again
// should bring the running TV window back instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(createWindow).catch(async (err: unknown) => {
    // A packaged portable exe has no console, so without this it just vanishes.
    const reason = err instanceof Error ? err.message : String(err);
    console.error("Failed to start Hubbub host:", err);
    dialog.showErrorBox(
      "Hubbub could not start",
      `${reason}\n\nAnother program, or another copy of Hubbub, may be using that port. Close it and try again.`,
    );
    await host?.close();
    app.quit();
  });

  app.on("window-all-closed", async () => {
    // macOS keeps the app running with no window, where nothing needs the display awake.
    if (awake !== undefined) powerSaveBlocker.stop(awake);
    awake = undefined;
    await host?.close();
    host = undefined;
    win = undefined;
    if (process.platform !== "darwin") app.quit();
  });
}
