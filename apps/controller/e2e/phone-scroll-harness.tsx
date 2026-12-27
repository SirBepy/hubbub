// The phone's in-game page with one game mounted in the real cross-origin sandbox frame, and
// no relay: phone-scroll.e2e.mjs serves this page and apps/sandbox on two origins and checks that
// everything a game draws can be scrolled to on a small phone.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "@hubbub/ui/styles.css";
import type { GameResult } from "@hubbub/sdk";
import { SandboxFrame } from "@hubbub/sandbox/react";
import { GamePage } from "../src/game-page";
import { IdentityHeader } from "../src/header";
import { Scoreboard } from "../src/scoreboard";
import { PLAYERS, SCENARIOS } from "./phone-scroll-fixtures";

const params = new URLSearchParams(location.search);
const sandboxBase = params.get("sandbox") ?? "";
const makeScenario = SCENARIOS[params.get("scenario") ?? ""];
if (!makeScenario) throw new Error(`Unknown scenario "${params.get("scenario")}"`);
const scenario = makeScenario(Date.now());
const me = PLAYERS[0]!;

function Harness() {
  const [result, setResult] = useState<GameResult | null>(null);
  return (
    <GamePage
      header={<IdentityHeader name={me.name} avatarId={me.avatarId} isHost onOpenMenu={() => {}} onExit={() => {}} />}
      scoreboard={result?.standings?.length ? <Scoreboard standings={result.standings} players={PLAYERS} meId={me.id} /> : null}
    >
      {/* The same three messages, in the same order, as SandboxController's onConnect. */}
      <SandboxFrame
        base={sandboxBase}
        gameId={scenario.gameId}
        version="dev"
        role="controller"
        players={PLAYERS.map((p) => ({ id: p.id, name: p.name }))}
        onConnect={(bridge) => {
          bridge.send({ t: "playersChanged", players: PLAYERS });
          bridge.send({ t: "platform", isHost: true });
          bridge.send({ t: "state", state: scenario.state, playerId: me.id });
        }}
        onMessage={(msg) => {
          if (msg.t === "result") setResult(msg.result);
        }}
        onError={(reason) => {
          document.body.dataset.frameError = reason;
        }}
      />
    </GamePage>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
