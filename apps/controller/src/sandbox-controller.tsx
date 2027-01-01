import { useEffect, useRef } from "react";
import type { Player } from "@hubbub/protocol";
import type { WebRtcClientTransport } from "@hubbub/protocol/webrtc";
import { SandboxFrame } from "@hubbub/sandbox/react";
import type { SandboxBridge } from "@hubbub/sandbox";
import type { GameResult } from "@hubbub/sdk";
import { SANDBOX_URL } from "./config";

export function SandboxController({
  gameId,
  state,
  privateState,
  playerId,
  players,
  transport,
  isHost,
  onResult,
  onFailure,
}: {
  gameId: string;
  state: any;
  privateState?: unknown;
  playerId: string;
  players: Player[];
  transport: WebRtcClientTransport;
  isHost: boolean;
  onResult: (result: GameResult | null) => void;
  onFailure: () => void;
}) {
  const bridgeRef = useRef<SandboxBridge | null>(null);

  // The frame holds the view, so a new state has to be handed across rather than re-rendered.
  useEffect(() => {
    bridgeRef.current?.send({ t: "state", state, playerId, private: privateState });
  }, [state, privateState, playerId]);

  useEffect(() => {
    bridgeRef.current?.send({ t: "platform", isHost });
  }, [isHost]);

  // The bootstrap postMessage only carries {id,name} (S12) and the bundle's controller branch
  // never gets a `launch` (only the screen role's reducer does), so without this the roster the
  // Controller view renders against never leaves `[]` - every player reads as a stranger and the
  // view can never find "you". `playersChanged` is the one message type the bundle's controller
  // branch already handles for exactly this roster.
  useEffect(() => {
    bridgeRef.current?.send({ t: "playersChanged", players });
  }, [players]);

  return (
    <SandboxFrame
      base={SANDBOX_URL}
      gameId={gameId}
      version="dev"
      role="controller"
      players={players.map((p) => ({ id: p.id, name: p.name }))}
      onConnect={(bridge: SandboxBridge) => {
        bridgeRef.current = bridge;
        bridge.send({ t: "playersChanged", players });
        bridge.send({ t: "platform", isHost });
        bridge.send({ t: "state", state, playerId, private: privateState });
      }}
      onMessage={(msg) => {
        // The phone is a dumb controller: the only things it sends upward are an
        // action, which the relay revalidates against the game's own schema, and the
        // result its own copy of the logic derived from the state it was given.
        if (msg.t === "action") transport.send({ t: "action", payload: msg.action });
        else if (msg.t === "result") onResult(msg.result);
        // A tap inside the frame never reaches this page's own activity listener. The transport
        // drops all but one beat per ACTIVITY_HEARTBEAT_MS, so a frame that floods these is harmless.
        else if (msg.t === "touched") transport.send({ t: "activity" });
        // The frame is untrusted: only the host's phone forwards, and the relay gates it again.
        else if (msg.t === "platform" && isHost) transport.send({ t: msg.action });
      }}
      onError={onFailure}
    />
  );
}
