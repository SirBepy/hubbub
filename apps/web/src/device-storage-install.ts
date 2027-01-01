import { installDeviceStorage } from "./device-storage";

// A side-effect module, imported first in main.tsx: ES modules evaluate in import order, so
// everything after it that reads storage at load already sees the device's own storage.
installDeviceStorage(window, location.search);
