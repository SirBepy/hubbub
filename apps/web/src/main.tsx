import "./device-storage-install";
import "@hubbub/ui/styles.css";
import "./bootstrap-config";
import { createRoot } from "react-dom/client";
import { bootNativeApp, isNativeApp, onJoinUrl, openJoinTarget } from "@hubbub/controller/native";
import { App } from "./App";

function render() {
  createRoot(document.getElementById("root")!).render(<App />);
}

// The longest a native side that never answers can leave the Android app blank.
const LAUNCH_URL_WAIT_MS = 1500;

if (isNativeApp()) {
  onJoinUrl((url) => void openJoinTarget(url));
  bootNativeApp(render, LAUNCH_URL_WAIT_MS);
} else {
  render();
}
