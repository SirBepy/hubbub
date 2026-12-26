import { isNativeApp } from "@hubbub/controller/native";
import { loadServerChoice } from "@hubbub/controller/server-address";
import { resolveWebConfig, resolveNativeConfig, injectHubbubConfig } from "./config-resolve";

// Side effect at module-eval time: must run before ScreenApp/ControllerApp's own static
// imports evaluate, since their config.ts files read window.__HUBBUB__ at THEIR top level
// too. Importing this first in main.tsx (ESM evaluates deps depth-first, source order)
// guarantees that ordering without a runtime race. The Android app's WebView defines
// window.Capacitor before any page script, so isNativeApp() is already settled here.
injectHubbubConfig(
  isNativeApp()
    ? resolveNativeConfig(loadServerChoice(), import.meta.env as { VITE_STUN_URL?: string })
    : resolveWebConfig(import.meta.env as { VITE_SERVER_URL?: string }, location, {
        dev: import.meta.env.DEV,
      }),
);
