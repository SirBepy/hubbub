import "@hubbub/ui/styles.css";
import "./bootstrap-config";
import { createRoot } from "react-dom/client";
import { isNativeApp, onJoinUrl, openJoinTarget, takeLaunchUrl } from "@hubbub/controller/native";
import { App } from "./App";

function render() {
  createRoot(document.getElementById("root")!).render(<App />);
}

// The Android app opened from a join link reloads straight into that room (and onto that link's
// server) before painting anything, so the player never sees the join screen flash past. The
// timeout keeps a native side that never answers from leaving the app blank.
const LAUNCH_URL_WAIT_MS = 1500;

if (isNativeApp()) {
  onJoinUrl((url) => void openJoinTarget(url));
  Promise.race([takeLaunchUrl(), new Promise<null>((resolve) => setTimeout(() => resolve(null), LAUNCH_URL_WAIT_MS))]).then(
    (url) => {
      if (!url || !openJoinTarget(url)) render();
    },
  );
} else {
  render();
}
