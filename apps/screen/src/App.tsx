import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import { createRoomHttp, roomSocketUrl, type Player } from "@hubbub/protocol";
import { WebRtcClientTransport } from "@hubbub/protocol/webrtc";
import { SandboxFrame } from "@hubbub/sandbox/react";
import { assertDistinctOrigin } from "@hubbub/sandbox";
import {
  TVStage,
  GameTopBar,
  EndOfRoundScreen,
  GameFailedScreen,
  GameLoadingScreen,
  FadeOutLayer,
  SandboxUnavailableScreen,
  type GameTopBarPlayer,
  type SettingsToggle,
} from "@hubbub/ui";
import { getSettingsSchema } from "./game";
import { useScreenAuthority } from "./use-screen-authority";
import { useScreenTransitions } from "./use-screen-transitions";
import { useScreenWakeLock } from "./use-screen-wake-lock";
import { rosterIdsChanged } from "./roster-diff";
import { gameEligible, launchRoster } from "./game-roster";
import { Lobby } from "./lobby";
import { Hero } from "./hero";
import { ConfigPanel } from "./config-panel";
import { SetupToast } from "./setup-toast";
import { SERVER_URL, CONTROLLER_URL, STUN_URL, SANDBOX_URL } from "./config";
import { formatHostLabel } from "./format-host-label";
import { loadScreenSession, saveScreenSession, clearScreenSession } from "./screen-session";
import { loadShowDebugGames, saveShowDebugGames } from "./debug-games-pref";

const HOST_LABEL = formatHostLabel(CONTROLLER_URL);
const tvStorage = () => localStorage;
const tabStorage = () => sessionStorage;

/** How long a reload's reattach waits for the relay's answer before giving up on the saved room.
 * A relay restarted mid-handshake, a dropped frame or an older relay never answers at all. */
export const REATTACH_TIMEOUT_MS = 5000;
/** Pause between attempts to open a fresh room after the old one was given up on. */
export const RECOVER_RETRY_MS = 5000;

declare const __HUBBUB_DEV_LOADER__: boolean;
const DEV_LOADER = __HUBBUB_DEV_LOADER__;

// Checked once at module load rather than per mount: a collapsed origin is a deployment fact, so
// there is no point discovering it again for every game the room tries. See S5.
const SANDBOX_ORIGIN_ERROR = (() => {
  if (DEV_LOADER) return null;
  try {
    assertDistinctOrigin(SANDBOX_URL, window.location.origin);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Sandbox origin is misconfigured.";
  }
})();

// Null in production, so rollup drops the import and the whole workspace-game loader with it (S1).
const LazyDirectGameView = DEV_LOADER ? lazy(() => import("./direct-game-view")) : null;

interface GameState {
  gameId: string;
  state: any;
}

/** Fluid by default. With an aspectRatio, letterboxes to the largest centred box of
 * that ratio via inset:0 + auto margins + aspect-ratio - no JS measuring needed. */
function GameSlot({ aspectRatio, children }: { aspectRatio?: number; children: ReactNode }) {
  if (!aspectRatio) {
    return <div style={{ flex: 1, minHeight: 0, position: "relative" }}>{children}</div>;
  }
  return (
    <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          margin: "auto",
          aspectRatio: String(aspectRatio),
          maxWidth: "100%",
          maxHeight: "100%",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div style={{ flex: 1, minHeight: 0, position: "relative" }}>{children}</div>
      </div>
    </div>
  );
}

/** `preplayCorner` is the shell's escape hatch (the web app's "Join instead"), shown only where
 * the role decision still matters: the hero and the lobby. Once a game is up the corner belongs to
 * the game and TVStage's settings gear. */
export function App({ preplayCorner }: { preplayCorner?: ReactNode } = {}) {
  const [code, setCode] = useState<string>("");
  const [qr, setQr] = useState<string>("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  // Outside the dev loader `game.state` is the FIRST state of the current game only (see the
  // gameState handler): read `game` for "has this game produced a state", never for its content.
  const [game, setGame] = useState<GameState | null>(null);
  const transportRef = useRef<WebRtcClientTransport>();
  const launchedGameIdRef = useRef<string | null>(null);

  const { room, applyRoom, resetRoom, result, applyResult, failedGameId, failedGame, applyFailedGameId, getFailedGameId } = useScreenTransitions();
  useScreenWakeLock();

  const { authority, sandboxRef, reportFailure, resendState, settleCall } = useScreenAuthority(transportRef, {
    onResult: applyResult,
    getFallbackGameId: () => launchedGameIdRef.current,
    setFailedGameId: applyFailedGameId,
    // The relay never sends the TV its own pushes, so the in-page TV view renders this full state.
    onLocalState: DEV_LOADER ? (gameId, state) => setGame({ gameId, state }) : undefined,
    // Same object kept for the same game, so the TV does not re-render at push rate.
    onStatePushed: (gameId, state) => setGame((prev) => (prev?.gameId === gameId ? prev : { gameId, state })),
  });

  useEffect(() => {
    let cancelled = false;
    let transport: WebRtcClientTransport | undefined;
    let off = () => {};
    // The ids the running game has been told about; null outside a game.
    let gameIds: Set<string> | null = null;
    let latestPlayers: Player[] = [];

    // The room this TV held is unreachable for good: the outage outlasted the transport's patience,
    // or the relay no longer knows this screen's token. Nothing can resume it, so the TV drops the
    // saved session and opens a fresh room rather than sitting on a lobby nobody can reach.
    function recover(from: WebRtcClientTransport) {
      if (cancelled || transport !== from) return;
      clearScreenSession(tabStorage);
      off();
      off = () => {};
      from.close();
      transport = undefined;
      transportRef.current = undefined;
      gameIds = null;
      latestPlayers = [];
      launchedGameIdRef.current = null;
      authority.reset();
      resetRoom();
      setGame(null);
      setCode("");
      setQr("");
      setSetupError(null);
      setConnectError(null);
      void recreate();
    }

    // Registers the steady-state handlers a screen needs for the room's entire lifetime,
    // whether this connection was a fresh createRoomHttp or a resumed reattach.
    function wire(t: WebRtcClientTransport, knownToken?: string) {
      // A dropped socket reopens as a stranger to the relay; the token puts it back as this
      // room's screen instead of the TV sitting on a lobby nobody can reach. A reattach already
      // holds it, so a drop before roomCreated arrives still has one to present.
      let screenToken = knownToken;
      let reconnected = false;
      // No showDebugGames on a reattach: the room already has one, and the host's phone may have
      // changed it while this TV was offline, which this TV's saved copy would silently undo. A
      // drop before the first roomCreated holds no token yet, so that attach is still the first.
      const offReconnect = t.onReconnect(() => {
        reconnected = true;
        t.send(screenToken ? { t: "attachScreen", token: screenToken } : { t: "attachScreen", showDebugGames: loadShowDebugGames(tvStorage) });
        // Pushes made while the socket was down were dropped, and the relay replays only the last
        // one it saw: the phones would stay on a stale view until the game next moved.
        resendState();
      });
      const offMessage = t.onMessage((msg) => {
        if (msg.t === "error" && msg.code === "invalid_screen_token" && reconnected) {
          recover(t);
        } else if (msg.t === "roomCreated") {
          screenToken = msg.screenToken;
          setCode(msg.code);
          if (msg.screenToken) saveScreenSession(tabStorage, { code: msg.code, token: msg.screenToken });
          // No QR is not fatal: the hero and lobby still show the code to type in.
          QRCode.toDataURL(`${CONTROLLER_URL}/?room=${msg.code}`).then(setQr, (err) => console.warn("Join QR failed to render", err));
        } else if (msg.t === "roomState") {
          if (msg.mode !== "configuring") setSetupError(null);
          // The room's value is the truth (a fresh room took this TV's on attach), so the TV keeps
          // whatever it says, including a toggle made on the host's phone.
          if (msg.showDebugGames !== undefined) saveShowDebugGames(tvStorage, msg.showDebugGames);
          latestPlayers = msg.players;
          if (msg.mode !== "in-game") gameIds = null;
          else if (gameIds) {
            const eligible = gameEligible(latestPlayers, gameIds);
            const ids = new Set(eligible.map((p) => p.id));
            if (rosterIdsChanged(gameIds, ids)) authority.playersChanged(eligible);
            gameIds = ids;
          }
          // Only a different, real launch clears the overlay. The failure's own flip to lobby
          // leaves currentGameId null, and that is exactly when it must still be showing.
          const currentFailed = getFailedGameId();
          if (msg.currentGameId && currentFailed && currentFailed !== msg.currentGameId) applyFailedGameId(null);
          applyRoom({
            players: msg.players,
            hostId: msg.hostId,
            mode: msg.mode,
            currentGameId: msg.currentGameId,
            cursorIndex: msg.cursorIndex,
            games: msg.games,
            suggestions: msg.suggestions,
            config: msg.config ?? null,
            inputLegend: msg.inputLegend ?? [],
            showDebugGames: msg.showDebugGames ?? false,
          });
        } else if (msg.t === "gameState") {
          // The relay does not send a screen its own pushes (onStatePushed covers "this game has a
          // state"), so this is only a state from elsewhere, e.g. an older relay still echoing. Keeping
          // the same object for the same game lets React skip re-rendering the TV at push rate.
          setGame((prev) => (prev?.gameId === msg.gameId ? prev : { gameId: msg.gameId, state: msg.state }));
        } else if (msg.t === "gameLaunch") {
          // setup() already ran server-side; the reducer starts here (screen authority) or, under
          // the sandbox, inside the frame - either way this screen drives it.
          setSetupError(null);
          applyResult(null);
          applyFailedGameId(null);
          launchedGameIdRef.current = msg.gameId;
          const roster = launchRoster(msg.players, latestPlayers);
          gameIds = new Set(roster.map((p) => p.id));
          // The TV's own clock, not the relay's stamp: every deadline a game arms is later compared
          // against this machine's Date.now() (onTimeout, the scheduler), so both must agree.
          authority.launch(msg.gameId, roster, msg.setupData, Date.now());
        } else if (msg.t === "gameFailure") {
          applyFailedGameId(msg.gameId);
        } else if (msg.t === "gameAction") {
          authority.action(msg.playerId, msg.payload, Date.now());
        } else if (msg.t === "gameCallResult") {
          settleCall(msg.callId, msg.ok, msg.result);
        } else if (msg.t === "error" && msg.code === "setup_failed") {
          // The relay sends this to the screen as well as the host's phone, so the room can see
          // why nothing happened. tryReattach's own error handler is scoped to its own promise.
          setSetupError(msg.message ?? "This game couldn't start.");
        }
      });
      return () => {
        offMessage();
        offReconnect();
      };
    }

    // A reload's saved room+token reattaches instead of creating a new room. Any failure
    // (dead room, rejected token) reports false so start() falls back to a fresh room -
    // never a hang or an error screen.
    async function tryReattach(stored: { code: string; token: string }): Promise<boolean> {
      const t: WebRtcClientTransport = new WebRtcClientTransport(roomSocketUrl(SERVER_URL, stored.code), "screen", {
        stunUrl: STUN_URL,
        reconnect: { onGiveUp: () => recover(t) },
      });
      try {
        await t.connect();
      } catch {
        return false; // unknown/dead room 404s the WS handshake itself
      }
      if (cancelled) { t.close(); return true; }
      const permanentOff = wire(t, stored.token);
      const accepted = await new Promise<boolean>((resolve) => {
        const settle = (ok: boolean) => {
          clearTimeout(timer);
          stopWaiting();
          resolve(ok);
        };
        const stopWaiting = t.onMessage((msg) => {
          if (msg.t === "roomCreated") settle(true);
          else if (msg.t === "error") settle(false);
        });
        const timer = setTimeout(() => settle(false), REATTACH_TIMEOUT_MS);
        t.send({ t: "attachScreen", token: stored.token });
      });
      if (!accepted) { permanentOff(); t.close(); return false; }
      transport = t;
      transportRef.current = t;
      off = permanentOff;
      return true;
    }

    // A Durable Object is addressed by name at connect time, so the room code has to exist
    // before the socket opens: POST for the code, then connect straight to /room/:code.
    async function createFresh(): Promise<boolean> {
      let t: WebRtcClientTransport | undefined;
      try {
        const roomCode = await createRoomHttp(SERVER_URL);
        if (cancelled) return true;
        const made: WebRtcClientTransport = new WebRtcClientTransport(roomSocketUrl(SERVER_URL, roomCode), "screen", {
          stunUrl: STUN_URL,
          reconnect: { onGiveUp: () => recover(made) },
        });
        t = made;
        transport = t;
        transportRef.current = t;
        await t.connect();
        off = wire(t);
        t.send({ t: "attachScreen", showDebugGames: loadShowDebugGames(tvStorage) });
        setConnectError(null);
        return true;
      } catch {
        // A socket that never opened may still be retrying underneath; nothing will use it now.
        t?.close();
        if (t && transport === t) {
          transport = undefined;
          transportRef.current = undefined;
        }
        if (!cancelled) setConnectError("Couldn't reach the server. Check your connection and refresh.");
        return false;
      }
    }

    // After a give-up the network was down moments ago and may still be: no transport is left
    // retrying, so this loop is what keeps the TV from sitting dead until someone refreshes it.
    async function recreate() {
      while (!cancelled && !(await createFresh())) {
        await new Promise<void>((r) => setTimeout(r, RECOVER_RETRY_MS));
      }
    }

    async function start() {
      const stored = loadScreenSession(tabStorage);
      if (stored) {
        if (await tryReattach(stored)) return;
        if (cancelled) return;
        clearScreenSession(tabStorage);
      }
      await createFresh();
    }
    start();

    return () => {
      cancelled = true;
      off();
      transport?.close();
    };
  }, []);

  // A returnToLobby (no follow-up gameLaunch) leaves the old instance/timer running otherwise -
  // a rematch's fresh gameLaunch already clears it via authority.launch, so only handle this exit.
  useEffect(() => {
    if (room?.mode !== "in-game") authority.reset();
  }, [room?.mode, authority]);

  const pendingGameId = room?.currentGameId ?? null;
  const pendingSummary = room?.games.find((g) => g.id === pendingGameId) ?? null;

  // Shows the room's value once there is one: it is what the lobby is actually listing. Saved here
  // as well as on the echo, so the choice holds for this TV's next fresh room even if no echo comes.
  const showDebugGames = room?.showDebugGames ?? loadShowDebugGames(tvStorage);
  const settingsToggles: SettingsToggle[] = [
    {
      label: "Show debug games",
      checked: showDebugGames,
      onChange: (on) => {
        saveShowDebugGames(tvStorage, on);
        transportRef.current?.send({ t: "setShowDebugGames", on });
      },
    },
  ];

  // Every TV surface's settings panel can remove any player the room still lists, a dropped phone
  // included: removal deletes the relay's record, which is also what takes them out of a running game.
  const stage = {
    inputLegend: room?.inputLegend,
    settingsToggles,
    settingsPlayers: (room?.players ?? []).map((p) => ({ id: p.id, name: p.name, away: !p.connected })),
    onRemovePlayer: (playerId: string) => transportRef.current?.send({ t: "kickPlayer", playerId }),
  };

  // The config panel shows a refusal itself; everywhere else (the lobby, a rematch from the
  // end-of-round screen) this carries it.
  const setupToast = <SetupToast message={room?.mode === "configuring" ? null : setupError} />;

  // Outranks every other in-game branch: once a game has died, nothing about it should keep
  // rendering, least of all its own last frame looking merely paused.
  if (failedGameId) {
    const failedSummary = failedGame ?? room?.games.find((g) => g.id === failedGameId) ?? null;
    return (
      <TVStage {...stage}>
        <GameFailedScreen gameName={failedSummary?.name ?? "Game"} identityColors={failedSummary?.identityColors} />
      </TVStage>
    );
  }

  if (room?.mode === "in-game" && SANDBOX_ORIGIN_ERROR) {
    return (
      <TVStage {...stage}>
        <SandboxUnavailableScreen />
      </TVStage>
    );
  }

  // The sandboxed driver needs its frame mounted to make ANY progress at all: the bridge only
  // attaches from the frame's own onConnect, and nothing produces a first gameState until that
  // bridge exists. Gating the mount on `game` (matching pendingGameId) was a deadlock - the frame
  // never mounted because there was no state, and there was no state because the frame never
  // mounted. So the game view mounts as soon as a game is pending, and the loading screen is an
  // overlay on top of it rather than a replacement for it (todo 85).
  if (room?.mode === "in-game" && pendingGameId) {
    const readyGame = game && game.gameId === pendingGameId ? game : null;

    if (readyGame && result) {
      const winnerPlayer = result.winnerId ? room.players.find((p) => p.id === result.winnerId) ?? null : null;
      const winner =
        !result.isDraw && winnerPlayer
          ? {
              name: winnerPlayer.name,
              avatarId: winnerPlayer.avatarId,
              rankLabel: "1",
              rankSuffix: "ST",
            }
          : null;
      // Games that rank their players supply standings; the screen shows the top places and every
      // phone shows the whole table, so the room shares the outcome and each player reads their own.
      const standings = result.standings
        ?.map((s) => {
          const p = room.players.find((pp) => pp.id === s.playerId);
          return p ? { position: s.position, name: p.name, avatarId: p.avatarId, score: s.score == null ? "" : String(s.score) } : null;
        })
        .filter((s): s is NonNullable<typeof s> => s !== null);
      return (
        <TVStage {...stage}>
          <EndOfRoundScreen
            gameName={pendingSummary?.name ?? "Game"}
            roundLabel="Results"
            roomCode={code}
            playerCount={room.players.length}
            winner={winner}
            standings={standings}
            showActions
          />
          {setupToast}
        </TVStage>
      );
    }

    const topBarPlayers: GameTopBarPlayer[] = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatarId: p.avatarId,
      host: p.id === room.hostId,
      connected: p.connected,
    }));

    return (
      <TVStage {...stage}>
        <div style={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <div
            className="hb-anim-enter"
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              animation: "hb-game-in 260ms cubic-bezier(.2,.8,.2,1) 1 both",
            }}
          >
            <GameTopBar title={pendingSummary?.name ?? ""} roomCode={code} hostLabel={HOST_LABEL} players={topBarPlayers} />
            <GameSlot aspectRatio={pendingSummary?.aspectRatio}>
              {LazyDirectGameView ? (
                readyGame ? (
                  <Suspense fallback={null}>
                    <LazyDirectGameView gameId={readyGame.gameId} state={readyGame.state} players={room.players} />
                  </Suspense>
                ) : null
              ) : (
                <SandboxFrame
                  base={SANDBOX_URL}
                  gameId={pendingGameId}
                  version="dev"
                  role="screen"
                  players={room.players.map((p) => ({ id: p.id, name: p.name }))}
                  onConnect={(bridge) => sandboxRef.current?.attach(bridge)}
                  onMessage={(msg) => sandboxRef.current?.handle(msg)}
                  onError={() => reportFailure()}
                />
              )}
            </GameSlot>
          </div>
          <FadeOutLayer show={!readyGame}>
            <GameLoadingScreen
              gameName={pendingSummary?.name ?? "Game"}
              identityColors={pendingSummary?.identityColors}
              category={pendingSummary?.category}
            />
          </FadeOutLayer>
        </div>
      </TVStage>
    );
  }

  if (room?.mode === "configuring" && room.config) {
    const schema = room.config.fields ?? getSettingsSchema(room.config.gameId) ?? [];
    const gameName = room.games.find((g) => g.id === room.config!.gameId)?.name ?? "";
    return (
      <TVStage {...stage}>
        {/* Plain fade, not a second choreography: the lobby-to-game beat already opened the box. */}
        <div className="hb-anim-enter" style={{ flex: 1, minHeight: 0, display: "flex", animation: "hb-fade-in 200ms ease-out 1 both" }}>
        <ConfigPanel
          code={code}
          hostLabel={HOST_LABEL}
          hostName={room.players.find((p) => p.id === room.hostId)?.name ?? ""}
          gameName={gameName}
          fields={schema}
          values={room.config.values}
          setupError={setupError ?? undefined}
        />
        </div>
      </TVStage>
    );
  }

  // Zero players: hero screen instead of the lobby. First join flips this for good.
  if ((room?.players.length ?? 0) === 0) {
    return (
      <TVStage {...stage}>
        <Hero code={code} qr={qr} error={connectError ?? undefined} />
        {preplayCorner}
      </TVStage>
    );
  }

  return (
    <TVStage {...stage}>
      <Lobby
        code={code}
        qr={qr}
        controllerLabel={HOST_LABEL}
        players={room?.players ?? []}
        hostId={room?.hostId ?? null}
        games={room?.games ?? []}
        cursorIndex={room?.cursorIndex ?? 0}
        suggestions={room?.suggestions ?? []}
      />
      {setupToast}
      {preplayCorner}
    </TVStage>
  );
}
