import { installDeviceStorage } from "./device-storage";

// A side-effect module, imported first in main.tsx: ES modules evaluate in import order, so
// everything after it that reads storage at load already sees the device's own storage.
// Dev only: the multi-device page is a dev tool, and a shipped build honouring `?device=` would
// let a stray parameter on a real link swap the player's identity and reconnect token for an
// empty scoped view.
if (import.meta.env.DEV) installDeviceStorage(window, location.search);
