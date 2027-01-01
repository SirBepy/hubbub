import { useEffect, useRef, useState } from "react";
import { roomSocketUrl, type Suggestion, type Player, type GameSummary, type RoomConfig } from "@hubbub/protocol";
import { WebRtcClientTransport, type TierState } from "@hubbub/protocol/webrtc";
import type { GameResult } from "@hubbub/sdk";
import { localStore, safeGet, safeRemove, safeSet, transitionView } from "@hubbub/ui";
import type { Identity } from "./identity";
import { SERVER_URL, STUN_URL } from "./config";

export type RoomState = {
  players: Player[];
  hostId: string | null;
  mode: "lobby" | "configuring" | "in-game";
  currentGameId: string | null;
  cursorIndex: number;
  games: GameSummary[];
  suggestions: Suggestion[];
  config: RoomConfig | null;
  showDebugGames?: boolean;
};
/** `private` is this phone's own privateState entry; no other phone ever receives it. */
export type GameSlot = { gameId: string; state: any; private?: unknown };

/** Owns the room connection: the transport, the reducer-style handling of every server-pushed
 * message (roomState/gameState/gameFailure/error), and the join/leave actions that drive it. */
export function useRoomState(code: string, identity: Identity | null, initialCode?: string) {
  const [status, setStatus] = useState<"idle" | "joining" | "in" | "error">("idle");
  const [error, setError] = useState("");
  const [playerId, setPlayerId] = useState("");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [game, setGame] = useState<GameSlot | null>(null);
  const [configError, setConfigError] = useState("");
  // Counts arrivals, unlike configError, which a retry clears and the same text can refill: a start
  // that is waiting on the relay settles on an arrival, never on its own clear.
  const [configErrorSeq, setConfigErrorSeq] = useState(0);
  const [tier, setTier] = useState<TierState>({ tier: null, rttMs: null });
  // Set when the transport stopped retrying: the room is unreachable until the player presses Rejoin.
  const [connectionLost, setConnectionLost] = useState(false);
  const transportRef = useRef<WebRtcClientTransport>();

  const [failedGameId, setFailedGameId] = useState<string | null>(null);
  const [gameResult, setGameResult] = useState<GameResult | null>(null);
  const gameIdRef = useRef<string | null>(null);
  // Read instead of `room.mode` because the onMessage handler below is registered once inside
  // join() and closes over state frozen at that first render - same reason gameIdRef exists.
  const roomModeRef = useRef<RoomState["mode"] | null>(null);
  const connectedCountRef = useRef<number | null>(null);
  const identityRef = useRef(identity);
  identityRef.current = identity;

  // Everything that belongs to one room. Left set, a later join shows the old room's failure
  // overlay or config error, and its first roomState reads as a phase change from the old mode.
  function resetRoomState() {
    setRoom(null);
    setGame(null);
    setPlayerId("");
    setTier({ tier: null, rttMs: null });
    setFailedGameId(null);
    setConfigError("");
    setGameResult(null);
    gameIdRef.current = null;
    roomModeRef.current = null;
    connectedCountRef.current = null;
  }

  async function join() {
    if (!identity) return;
    const wasLost = connectionLost;
    // A retry after an error still has the failed attempt's socket open, wired to every handler
    // below and rejoining on each drop: two sockets in the room as one player.
    transportRef.current?.close();
    transportRef.current = undefined;
    resetRoomState();
    setStatus("joining");
    const t: WebRtcClientTransport = new WebRtcClientTransport(roomSocketUrl(SERVER_URL, code), "controller", {
      stunUrl: STUN_URL,
      onTierChange: setTier,
      reconnect: {
        onGiveUp: () => {
          // A later join() replaced this transport: its give-up is no longer the player's problem.
          if (transportRef.current !== t) return;
          t.close();
          setConnectionLost(true);
          // A give-up before `joined` (a Rejoin that connected, then dropped) leaves status at
          // "joining", which the lost card reads as a rejoin in flight: a disabled button for good.
          // A joined player stays "in": App's back trap guards the lost card only while in the room.
          setStatus((s) => (s === "joining" ? "error" : s));
        },
      },
    });
    transportRef.current = t;
    // A rematch press is how a refusal goes stale when the head count and game did not change.
    // Rematch is sent from three places (the result screen, a game's own button through the
    // platform provider, the sandbox frame), so the one choke point is the transport itself.
    const sendOnWire = t.send.bind(t);
    t.send = (msg) => {
      if (msg.t === "rematch") setConfigError("");
      sendOnWire(msg);
    };
    try {
      await t.connect();
    } catch {
      t.close();
      // A Rejoin that cannot dial yet leaves the lost card up: the room is not known to be gone.
      // An unknown/rate-limited code now fails the WS handshake itself (HTTP layer, before any
      // wire message) - same user-facing outcome as the old joinRoom "no_room" error reply.
      if (!wasLost) setError("Room not found");
      setStatus("error");
      return;
    }
    // Held in memory as well as stored: with storage blocked, a WiFi-blip rejoin on this same
    // socket must still present the slot's token, or the player comes back as a stranger.
    let heldToken: string | undefined;
    t.onMessage((msg) => {
      if (msg.t === "joined") {
        heldToken = msg.token;
        setConnectionLost(false);
        // Unstorable means no reclaim after a reload, never a failed join.
        safeSet(localStore, `hubbub:token:${code}`, msg.token);
        setPlayerId(msg.playerId);
        // Join succeeding is a real page swap (join screen -> lobby), not a roster tick.
        transitionView(() => setStatus("in"));
      } else if (msg.t === "roomState") {
        const nextRoom = msg as RoomState;
        // A transition is earned by an actual phase change (lobby/configuring/in-game), never by
        // the roster ticking inside the same phase - otherwise every join/leave would replay it.
        const modeChanged = roomModeRef.current !== null && roomModeRef.current !== nextRoom.mode;
        roomModeRef.current = nextRoom.mode;
        // A refusal ("needs 3 players, 1 is here") describes the roster it was sent against, so a
        // different head count makes it stale even inside the same phase.
        const heads = nextRoom.players.filter((p) => p.connected).length;
        const rosterChanged = connectedCountRef.current !== null && connectedCountRef.current !== heads;
        connectedCountRef.current = heads;
        if (rosterChanged) setConfigError("");
        if (modeChanged) {
          // An error about the last phase's start (too few players, a failed setup) is stale now.
          setConfigError("");
          transitionView(() => setRoom(nextRoom));
        } else {
          setRoom(nextRoom);
        }
        // Only a different, real launch clears it; the failure's own flip to lobby leaves
        // currentGameId null, which is exactly when the overlay must still be up.
        if (msg.currentGameId) setFailedGameId((f) => (f && f !== msg.currentGameId ? null : f));
      } else if (msg.t === "gameState") {
        // Compared against a ref, not the `game` state: this handler is registered once inside
        // join(), so any state it closes over is frozen at its first render.
        if (gameIdRef.current !== msg.gameId) {
          gameIdRef.current = msg.gameId;
          setGameResult(null);
          // A different game is a different room of play: the refusal belonged to the last one.
          setConfigError("");
        }
        setGame({ gameId: msg.gameId, state: msg.state, private: msg.private });
        // A refused rematch leaves the room in-game on the same game, and a game may push state
        // at any cadence while its result screen is up (timers, animations), so a push is no proof
        // a later rematch went through. The next rematch press clears it instead (see below).
      } else if (msg.t === "gameFailure") {
        setFailedGameId(msg.gameId);
      } else if (msg.t === "error") {
        // A failed per-game setup (e.g. Music Guesser's Deezer fetch) happens mid-room, after
        // join - surface it in the config remote or the host lobby (a too-few-players refusal
        // lands there) instead of ejecting to the join screen.
        if (msg.code === "setup_failed") {
          setConfigError(msg.message);
          setConfigErrorSeq((n) => n + 1);
        } else if (msg.code === "replaced") {
          // Another tab or device took this slot with the same token. Left open, this transport
          // would rejoin on its next drop and take the slot back; its peer link could still act.
          // The stored token stays: it is the other tab's now too.
          t.close();
          setConnectionLost(false);
          setError(msg.message);
          setStatus("error");
        } else {
          // Back on the join screen, so this socket is done; the next join opens its own.
          t.close();
          setConnectionLost(false);
          setError(msg.message);
          setStatus("error");
        }
      }
    });
    // The relay sees a reconnected socket as a stranger until it presents the slot's token again.
    // Identity read through a ref: a rename since join() must not be reverted by the rejoin.
    const sendJoin = () => {
      const id = identityRef.current ?? identity;
      const token = heldToken ?? safeGet(localStore, `hubbub:token:${code}`) ?? undefined;
      t.send({ t: "joinRoom", name: id.name, colorId: id.colorId, avatarId: id.avatarId, token });
    };
    t.onReconnect(sendJoin);
    sendJoin();
  }

  // A code that arrives already chosen (apps/web's join screen, or a scanned TV QR's ?room=)
  // joins on its own: making the player confirm the same code again is the bug this prevents.
  const autoJoined = useRef(false);
  useEffect(() => {
    if (!initialCode || autoJoined.current || !identity || status !== "idle") return;
    autoJoined.current = true;
    void join();
  }, [initialCode, identity, status]);

  // Leaving is a deliberate exit, unlike a WiFi-blip reconnect - drop the token so
  // a future join doesn't try to reclaim this slot.
  function leaveRoom() {
    transportRef.current?.close();
    transportRef.current = undefined;
    safeRemove(localStore, `hubbub:token:${code}`);
    setStatus("idle");
    setConnectionLost(false);
    resetRoomState();
  }

  return {
    status,
    error,
    playerId,
    room,
    game,
    gameResult,
    setGameResult,
    failedGameId,
    setFailedGameId,
    configError,
    configErrorSeq,
    setConfigError,
    tier,
    connectionLost,
    transportRef,
    join,
    leaveRoom,
  };
}
