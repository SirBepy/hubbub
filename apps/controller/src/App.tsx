import { lazy, Suspense, useState, type CSSProperties, type ReactNode } from "react";
import { InputActionProvider } from "@hubbub/sdk/input";
import { FadeOutLayer, GameLoadingScreen, transitionView } from "@hubbub/ui";
import { getSettingsSchema } from "./game";
import { EndActions } from "./end-actions";
import { GameFailed } from "./game-failed";
import { usePublishInputLegend } from "./input-legend";
import { useRoomState } from "./use-room-state";
import { useStartPending } from "./start-pending";
import { SandboxController } from "./sandbox-controller";
import { ConnectionLost } from "./connection-lost";
import { HostLobby, PlayerLobby } from "./lobby";
import { ConfigRemote } from "./config-remote";
import { SetupErrorBanner } from "./setup-error";
import { Settings } from "./settings";
import { MenuScreen } from "./menu";
import { SearchScreen } from "./search";
import { Scoreboard } from "./scoreboard";
import { GamePage } from "./game-page";
import { ShareScreen } from "./share";
import { AboutScreen } from "./about";
import { HowToPlayScreen } from "./how-to-play";
import { PassRemoteScreen } from "./pass-remote";
import { RemovePlayerScreen } from "./remove-player";
import { useActivityHeartbeat } from "./activity";
import { JoinScreen } from "./join";
import { IdentityHeader } from "./header";
import { loadIdentity, saveIdentity, type Identity } from "./identity";
import { parseJoinCode } from "./qr-code";
import { useNativeRoomMode } from "./native";
import { backStep, useBackNavigation, type PhoneView } from "./back-navigation";

const roomFromUrl = new URLSearchParams(location.search).get("room") ?? "";
// The TV's QR opens `/?room=CODE`: a valid code there is a request to join, not just a prefill.
const urlJoinCode = parseJoinCode(roomFromUrl) ?? undefined;

declare const __HUBBUB_DEV_LOADER__: boolean;
const DEV_LOADER = __HUBBUB_DEV_LOADER__;
// Null in production, so rollup drops the import and the workspace-game loader with it (S1).
const LazyDirectControllerView = DEV_LOADER ? lazy(() => import("./direct-controller-view")) : null;

/** The phone owns the gamepad: it is already the thing allowed to send rematch/returnToLobby,
 * so binding a pad here needs no new server authority. The TV only displays the legend. */
export function App(props: { initialCode?: string; initialIdentity?: Identity; joinFooter?: ReactNode } = {}) {
  return (
    <InputActionProvider>
      <ControllerApp {...props} />
    </InputActionProvider>
  );
}

function ControllerApp({
  initialCode,
  initialIdentity,
  joinFooter,
}: { initialCode?: string; initialIdentity?: Identity; joinFooter?: ReactNode } = {}) {
  // The web shell hands over the identity it just collected: with unwritable storage, re-reading
  // it here would find nothing and ask the player for their name a second time.
  const [identity, setIdentityState] = useState<Identity | null>(() => initialIdentity ?? loadIdentity());
  const [code, setCode] = useState((initialCode ?? roomFromUrl).toUpperCase());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phoneView, setPhoneView] = useState<PhoneView>(null);

  // Every sub-screen swap is a real page change on a phone, so both go through transitionView
  // rather than the raw setters - a bare setState here would hard-cut instead of cross-fading.
  const openView = (v: PhoneView) => transitionView(() => setPhoneView(v));
  const openSettings = (v: boolean) => transitionView(() => setSettingsOpen(v));

  const {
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
    leaveRoom: leaveRoomConnection,
  } = useRoomState(code, identity, initialCode ?? urlJoinCode);

  const isHost = room?.hostId === playerId;
  // Pressed in the tap's own render; the relay's answer (a new phase, or an error) settles it.
  const [starting, beginStart] = useStartPending(`${room?.mode ?? ""}|${configErrorSeq}`);
  const startGame = (msg: "configStart" | "configConfirm") => {
    setConfigError("");
    beginStart();
    transportRef.current?.send({ t: msg });
  };

  usePublishInputLegend(transportRef, status);
  useActivityHeartbeat(transportRef, status === "in");

  const pendingGameId = room?.currentGameId ?? null;
  // A player in a room is waiting on the TV even between games, so the app keeps the phone awake
  // from joining to leaving, not only mid-game. Orientation follows the running game alone.
  useNativeRoomMode(
    status === "in",
    room?.mode === "in-game" ? room.games.find((g) => g.id === pendingGameId)?.controllerOrientation : undefined,
  );

  // Leaving is also a phone-menu reset, not just a room disconnect - otherwise a rejoin
  // would land back on whatever sub-screen the player left from.
  function leaveRoom() {
    leaveRoomConnection();
    openView(null);
  }

  // Back steps out of the topmost screen and stops on the lobby or running game. A room (or a
  // join in flight) traps it so it can never leave; outside one only an open settings page needs it.
  const step = backStep({
    settingsOpen,
    phoneView: status === "in" ? phoneView : null,
    configuringAsHost: status === "in" && isHost && room?.mode === "configuring" && !!room.config,
  });
  const inRoomFlow = status === "in" || status === "joining";
  useBackNavigation(
    inRoomFlow,
    !step
      ? null
      : () => {
          if (step.kind === "closeSettings") openSettings(false);
          else if (step.kind === "view") openView(step.to);
          else {
            setConfigError("");
            transportRef.current?.send({ t: "configCancel" });
          }
        },
  );

  // Identity-first: no saved identity means show Settings before anything else.
  if (!identity) {
    return (
      <Settings
        onSave={(id) => {
          saveIdentity(id);
          // The first identity save is a real page swap (Settings -> join/lobby), unlike the
          // in-room identity edit below which stays on the same page.
          transitionView(() => setIdentityState(id));
        }}
      />
    );
  }

  // After the identity gate, before the room: a room this phone can no longer reach must not keep
  // showing a lobby or game that looks alive.
  if (connectionLost) {
    return <ConnectionLost onRejoin={() => void join()} busy={status === "joining"} />;
  }

  if (status === "in" && room) {
    const me = room.players.find((p) => p.id === playerId);

    const applyIdentity = (id: Identity) => {
      saveIdentity(id);
      setIdentityState(id);
      transportRef.current?.send({ t: "setIdentity", name: id.name, colorId: id.colorId, avatarId: id.avatarId });
      // No close here: Settings auto-saves and calls this on every change; only its back path closes it.
    };

    if (settingsOpen) {
      return (
        <Settings
          initial={identity}
          onSave={applyIdentity}
          onCancel={() => openSettings(false)}
          roomPlayers={room.players}
          ownPlayerId={playerId}
        />
      );
    }

    if (!me) {
      return <main style={loadingPage}>Joining…</main>;
    }

    if (phoneView === "menu") {
      return (
        <MenuScreen
          me={me}
          isHost={isHost}
          showDebugGames={room.showDebugGames ?? false}
          onShowDebugGames={(on) => transportRef.current?.send({ t: "setShowDebugGames", on })}
          onClose={() => openView(null)}
          onShare={() => openView("share")}
          onPassRemote={() => openView("passRemote")}
          onRemovePlayer={() => openView("removePlayer")}
          onChangeAvatar={() => openSettings(true)}
          onHowToPlay={() => openView("howToPlay")}
          onAbout={() => openView("about")}
          onLeave={leaveRoom}
        />
      );
    }
    if (phoneView === "share") {
      return <ShareScreen code={code} onBack={() => openView("menu")} />;
    }
    if (phoneView === "howToPlay") {
      return <HowToPlayScreen onBack={() => openView("menu")} />;
    }
    if (phoneView === "about") {
      return <AboutScreen onBack={() => openView("menu")} />;
    }
    if (phoneView === "passRemote") {
      return (
        <PassRemoteScreen
          players={room.players}
          playerId={playerId}
          onTransfer={(toPlayerId) => transportRef.current?.send({ t: "transferHost", toPlayerId })}
          onBack={() => openView("menu")}
        />
      );
    }
    if (phoneView === "removePlayer" && isHost) {
      return (
        <RemovePlayerScreen
          players={room.players}
          playerId={playerId}
          onRemove={(target) => transportRef.current?.send({ t: "kickPlayer", playerId: target })}
          onBack={() => openView("menu")}
        />
      );
    }
    if (phoneView === "search") {
      return (
        <SearchScreen
          games={room.games}
          suggestions={room.suggestions}
          playerId={playerId}
          onSuggest={(gameId) => transportRef.current?.send({ t: "suggestGame", gameId })}
          onBack={() => openView(null)}
        />
      );
    }

    if (room.mode === "configuring" && room.config) {
      // The relay's own list first: this bundle's copy is frozen at build time (the Android app
      // can be months old) while the relay validates against the game that is actually deployed.
      const schema = room.config.fields ?? getSettingsSchema(room.config.gameId) ?? [];
      const gameName = room.games.find((g) => g.id === room.config!.gameId)?.name ?? "";
      return (
        <ConfigRemote
          gameName={gameName}
          fields={schema}
          values={room.config.values}
          isHost={isHost}
          error={configError}
          onSet={(field, value) => transportRef.current?.send({ t: "configSet", field, value })}
          starting={starting}
          onConfirm={() => startGame("configConfirm")}
          onCancel={() => { setConfigError(""); transportRef.current?.send({ t: "configCancel" }); }}
        />
      );
    }

    if (room.mode === "in-game") {
      const live = game && pendingGameId === game.gameId ? game : null;
      const result = gameResult;
      const pendingSummary = room.games.find((g) => g.id === pendingGameId) ?? null;

      return (
        <GamePage
          header={
            <>
              <IdentityHeader
                name={me.name}
                avatarId={me.avatarId}
                isHost={isHost}
                onOpenMenu={() => openView("menu")}
                connectionTier={tier.tier}
                connectionRttMs={tier.rttMs}
                onExit={isHost ? () => transportRef.current?.send({ t: "returnToLobby" }) : undefined}
              />
              {result && isHost ? (
                <EndActions
                  onRematch={() => transportRef.current?.send({ t: "rematch" })}
                  onBack={() => transportRef.current?.send({ t: "returnToLobby" })}
                />
              ) : null}
              {/* A rematch the relay refused (someone left, a game's setup failed) names itself here;
                  the host's phone is where they pressed it. */}
              {isHost ? <div style={{ padding: "0 16px" }}><SetupErrorBanner message={configError} /></div> : null}
            </>
          }
          scoreboard={result?.standings?.length ? <Scoreboard standings={result.standings} players={room.players} meId={playerId} /> : null}
        >
          {failedGameId ? (
            <GameFailed isHost={isHost} />
          ) : live && transportRef.current ? (
            LazyDirectControllerView ? (
              <Suspense fallback={null}>
                <LazyDirectControllerView
                  gameId={live.gameId}
                  state={live.state}
                  privateState={live.private}
                  playerId={playerId}
                  players={room.players}
                  transport={transportRef.current}
                  isHost={isHost}
                  onResult={setGameResult}
                />
              </Suspense>
            ) : (
              <SandboxController
                gameId={live.gameId}
                state={live.state}
                privateState={live.private}
                playerId={playerId}
                players={room.players}
                transport={transportRef.current}
                isHost={isHost}
                onResult={setGameResult}
                onFailure={() => setFailedGameId(live.gameId)}
              />
            )
          ) : null}
          {/* Over the game slot rather than in place of it, so the controller mounts under the
              loading screen and the loader dissolves into it instead of being swapped out. */}
          <FadeOutLayer show={!failedGameId && !(live && transportRef.current)}>
            <GameLoadingScreen
              gameName={pendingSummary?.name ?? "Game"}
              identityColors={pendingSummary?.identityColors}
              category={pendingSummary?.category}
            />
          </FadeOutLayer>
        </GamePage>
      );
    }

    return isHost ? (
      <HostLobby
        me={me}
        players={room.players}
        games={room.games}
        cursorIndex={room.cursorIndex}
        suggestions={room.suggestions}
        onFocus={(index) => transportRef.current?.send({ t: "lobbyFocus", index })}
        starting={starting}
        error={configError}
        onStart={() => startGame("configStart")}
        onOpenMenu={() => openView("menu")}
        onOpenSearch={() => openView("search")}
      />
    ) : (
      <PlayerLobby
        me={me}
        playerId={playerId}
        players={room.players}
        hostId={room.hostId}
        games={room.games}
        suggestions={room.suggestions}
        onSuggest={(gameId) => transportRef.current?.send({ t: "suggestGame", gameId })}
        onOpenMenu={() => openView("menu")}
        onOpenSearch={() => openView("search")}
      />
    );
  }

  return (
    <JoinScreen
      identity={identity}
      code={code}
      onCodeChange={setCode}
      status={status}
      error={error}
      onJoin={join}
      settingsOpen={settingsOpen}
      onOpenSettings={() => openSettings(true)}
      onSaveIdentity={(id) => {
        saveIdentity(id);
        setIdentityState(id);
        // Stays open: Settings auto-saves repeatedly and closes only through onCancelSettings.
      }}
      onCancelSettings={() => openSettings(false)}
      footer={joinFooter}
    />
  );
}

const loadingPage: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  height: "100dvh",
  background: "var(--surface-0)",
  color: "var(--text-muted)",
  font: "500 14px var(--font-ui)",
};
