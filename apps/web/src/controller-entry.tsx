import { useState } from "react";
import { App as ControllerApp } from "@hubbub/controller";
import { transitionView } from "@hubbub/ui";
import { Settings } from "@hubbub/controller/settings";
import { loadIdentity, saveIdentity, type Identity } from "@hubbub/controller/identity";
import { parseJoinCode } from "@hubbub/controller/qr-code";
import { isNativeApp } from "@hubbub/controller/native";
import { describeServer, loadServerChoice, saveServerChoice } from "@hubbub/controller/server-address";
import { ServerScreen } from "@hubbub/controller/server-screen";
import { WelcomeScreen } from "./welcome";
import { JoinScreen, ServerLink } from "./join";

type Phase = "welcome" | "avatar" | "join" | "server" | "live";

/** Phone-side gate: welcome (first run) -> avatar picker -> join, every later visit
 * skipping straight to join. "live" hands off to the real ControllerApp untouched.
 *
 * A `roomCode` from the URL (the TV's QR opens `/?room=CODE`) already says which room the player
 * wants, so it skips the join screen: straight to live, or to live right after a first-run
 * identity is saved.
 *
 * In the Android app "Host instead" becomes the server picker: the app cannot host, and it has
 * to be told where the relay is (cloud by default, or a desktop host on the same Wi-Fi). */
export function ControllerEntry({ roomCode = "", onHostInstead }: { roomCode?: string; onHostInstead: () => void }) {
  const [urlCode] = useState(() => parseJoinCode(roomCode) ?? "");
  const [identity, setIdentity] = useState<Identity | null>(() => loadIdentity());
  const [phase, setPhase] = useState<Phase>(identity ? (urlCode ? "live" : "join") : "welcome");
  const [joinCode, setJoinCode] = useState(urlCode);
  const [native] = useState(isNativeApp);
  const [server] = useState(loadServerChoice);

  const serverLink = native ? (
    <ServerLink label={describeServer(server)} onChange={() => transitionView(() => setPhase("server"))} />
  ) : undefined;

  if (phase === "server") {
    return (
      <ServerScreen
        current={server}
        onBack={() => transitionView(() => setPhase("join"))}
        onSave={(choice) => {
          saveServerChoice(choice);
          // The relay and sandbox URLs are fixed when the page starts (bootstrap-config.ts).
          location.reload();
        }}
      />
    );
  }

  if (phase === "live") {
    return (
      <ControllerApp
        key="live"
        initialCode={joinCode}
        initialIdentity={identity ?? undefined}
        joinFooter={serverLink}
      />
    );
  }

  if (phase === "welcome") {
    return <WelcomeScreen onContinue={() => transitionView(() => setPhase("avatar"))} />;
  }

  if (phase === "avatar") {
    return (
      <Settings
        initial={identity ?? undefined}
        onCancel={identity ? () => transitionView(() => setPhase("join")) : undefined}
        onSave={(id) => {
          saveIdentity(id);
          setIdentity(id);
          // Editing an existing identity auto-saves repeatedly and leaves via onCancel; only the
          // first-run Continue moves on to joining (or straight into the URL's room).
          if (!identity) transitionView(() => setPhase(urlCode ? "live" : "join"));
        }}
      />
    );
  }

  return (
    <JoinScreen
      identity={identity!}
      onEditIdentity={() => transitionView(() => setPhase("avatar"))}
      onJoin={(code) => {
        setJoinCode(code);
        transitionView(() => setPhase("live"));
      }}
      footer={serverLink}
      onHostInstead={onHostInstead}
    />
  );
}
