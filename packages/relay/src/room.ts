import { IDLE_KICK_MS, MAX_BLOB_BYTES, MAX_STATE_BYTES, ROOM_MAX_PLAYERS, ROOM_MAX_PLAYER_RECORDS, countsAsActivity, jsonByteLength, type Identity } from "@hubbub/protocol";
import { ACTION_LIMIT, hit, type RateLimitConfig } from "@hubbub/protocol/rate-limit";
import { noopLogger, type RelayLogger } from "./log.js";
import type {
  ClientMessage,
  GameCatalog,
  InputLegendEntry,
  Outbound,
  RelaySettingsField,
  ServerMessage,
  TokenSource,
} from "./types.js";

// Same 60fps ceiling as ACTION_LIMIT; generous headroom for the taps/signaling limits below.
const GAME_STATE_PUSH_LIMIT: RateLimitConfig = { max: 120, windowMs: 1_000 };
const UI_ACTION_LIMIT: RateLimitConfig = { max: 20, windowMs: 1_000 };
// A host's phone shows no pressed state for a beat, so they mash Rematch; repeats inside this
// window are the same intent, not N relaunches.
const REMATCH_COOLDOWN_MS = 2_000;
const RTC_SIGNAL_LIMIT: RateLimitConfig = { max: 60, windowMs: 1_000 };
// Music Guesser's setup makes a few dozen sequential Deezer fetches, a couple of seconds on a
// good day; past this the upstream is not coming back and the host should get to try again.
export const SETUP_TIMEOUT_MS = 20_000;
// A game's `serve` hook is one upstream lookup (a fresh Deezer link): longer than that is a dead
// upstream, and the TV is better off saying "unavailable" than waiting on it.
export const GAME_CALL_TIMEOUT_MS = 10_000;
// Each call is a request the relay makes to a third party on a room's behalf, so both the rate and
// the number outstanding are bounded. A real clip failure is one call per round.
const GAME_CALL_LIMIT: RateLimitConfig = { max: 10, windowMs: 10_000 };
const MAX_GAME_CALLS_IN_FLIGHT = 4;
// Host-only messages each broadcast a full roomState to every connection, and "host" is only the
// oldest connected player, so anyone holding the code can end up with it. One budget shared by
// every host-gated type (see Room.hostBudgeted), counted before the host check so a non-host
// spamming them is too. 20/s still clears a held gamepad d-pad's repeat rate.
const HOST_ACTION_LIMIT: RateLimitConfig = UI_ACTION_LIMIT;
// A host's phone that drops is usually a page refresh, back within a second or two: for this long
// the room, and so the TV, carries on as if nothing happened.
export const HOST_GRACE_MS = 5_000;
// A host who dropped and comes back within this long of leaving gets the room back from whoever
// held it in the meantime.
export const HOST_RECLAIM_MS = 2 * 60_000;
// A room nobody is attached to is deleted this long after its last connection went: well past
// HOST_GRACE_MS and HOST_RECLAIM_MS, so a long WiFi outage or a TV restart still finds its room.
export const ROOM_IDLE_MS = 10 * 60_000;
const MAX_KICKED_TOKENS = 50;
// App-defined (4000-4999), so a client can tell "the room let you go" from a network drop.
export const REMOVED_CLOSE_CODE = 4000;
// A dropped message is cheap, but each one still arrived and, on Cloudflare, was billed. A
// connection that keeps hitting its budgets is a flood, not a fast player: past this many drops
// it is closed. A real burst over a budget costs a handful of drops, nowhere near 100.
const VIOLATION_LIMIT: RateLimitConfig = { max: 100, windowMs: 10_000 };
// Unparseable messages: the first in a window gets a bad_message reply, the rest none, and a
// connection that keeps sending them is closed.
const BAD_MESSAGE_LIMIT: RateLimitConfig = { max: 10, windowMs: 10_000 };
/** WebSocket close code for a policy violation (RFC 6455). */
export const POLICY_CLOSE_CODE = 1008;

export type RoomMode = "lobby" | "configuring" | "in-game";

interface StoredPlayer {
  id: string;
  name: string;
  colorId: number;
  avatarId: string;
  connected: boolean;
  token: string;
  /** `now` of the drop, set while `connected` is false. Absent on a record stored before it was
   * tracked, which reads as the longest gone when the room evicts a ghost. */
  disconnectedAt?: number;
}
interface RoomConfig {
  gameId: string;
  values: Record<string, string>;
}
interface ConnInfo {
  role: "screen" | "controller";
  playerId?: string;
}
export interface SaveMark {
  state: string;
  gameState: LastGameState | null;
  activity: number;
}
/** Who may send a message type. "host" and "screen-or-host" share the host action budget. */
type Auth = "any" | "attached" | "player" | "host" | "screen" | "screen-or-host";
type MsgOf<T extends ClientMessage["t"]> = Extract<ClientMessage, { t: T }>;
interface Ctx {
  connId: string;
  conn: ConnInfo | undefined;
  playerId: string | undefined;
  now: number;
}
interface Route<T extends ClientMessage["t"]> {
  auth: Auth;
  /** Phases the message is acted on in; any other phase drops it. */
  modes?: RoomMode[];
  /** Per-connection budget, counted once the auth and phase checks pass. */
  limit?: RateLimitConfig;
  run(room: Room, c: Ctx, msg: MsgOf<T>): Outbound[] | Promise<Outbound[]>;
}
type Routes = { [T in ClientMessage["t"]]: Route<T> };
interface HostClaim {
  playerId: string;
  until: number;
}
interface LastGameState {
  gameId: string;
  state: unknown;
  /** playerId -> what only that player's phone may see. Absent for a game with no private state. */
  private?: Record<string, unknown>;
}

/** Every field here must be JSON-safe: a Durable Object using WebSocket Hibernation is evicted
 * from memory between messages, so this is the only thing that survives - no Map/Set, no
 * live socket handles. */
export interface RoomSnapshot {
  code: string;
  players: Record<string, StoredPlayer>;
  hostId: string | null;
  mode: RoomMode;
  currentGameId: string | null;
  cursorIndex: number;
  suggestions: Record<string, string>; // playerId -> gameId (latest wins)
  config: RoomConfig | null;
  lastOptions: unknown;
  lastGameState: LastGameState | null;
  // Set when the screen announces a sandboxed game died, cleared by the return beat or by any
  // fresh launch. Makes the two-beat failure exchange a handshake: a gameId alone cannot say
  // whether a delayed return belongs to the dead game or to a relaunch of that same game.
  failedGameId: string | null;
  connections: Record<string, ConnInfo>;
  // Legend published by the host's phone when a gamepad is bound to it. Stored with its author so
  // a host transfer, or a host who does not return within HOST_GRACE_MS, drops it rather than
  // leaving the TV advertising a dead pad.
  inputLegend: { playerId: string; entries: InputLegendEntry[] } | null;
  screenConnId: string | null;
  // Minted on the first attachScreen (mirrors a player's join() token), null until then.
  // A later attachScreen must present it to reattach - see the handler below.
  screenToken: string | null;
  // Off hides every debug-flagged game from the lobby. cursorIndex and every lobby message index
  // into that visible list, never into catalog.summaries.
  showDebugGames: boolean;
  // playerId -> `now` of their last message that counts as activity. Written on nearly every
  // message, so it is left out of the change check: a store saves it lazily (unsavedChanges).
  lastActiveAt: Record<string, number>;
  // The host dropped: hostId still names them until `until`, and roomState shows them connected.
  hostGrace: HostClaim | null;
  // The grace ran out and host moved on: this player takes it back on a rejoin before `until`.
  hostReclaim: HostClaim | null;
  // Tokens of players the host removed, so a phone that was offline at the time is told on its next
  // join instead of silently becoming a new player. Capped; the oldest fall off.
  kickedTokens: string[];
  // `now` from which no connection has been attached (null while any is). After ROOM_IDLE_MS of
  // that the room is expired and its host deletes it. Absent on a snapshot stored before this
  // existed, which reads as null until the host's own wake starts the clock.
  emptySince?: number | null;
}

// Guards against timing side channels on token comparison. Length is checked first (not
// secret - all real tokens share one fixed length), then every char is compared unconditionally.
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The gameState one connection may receive: the shared state plus only its own private entry. */
function gameStateFor(cached: LastGameState, playerId: string | undefined): ServerMessage {
  const mine = playerId !== undefined && cached.private && Object.hasOwn(cached.private, playerId) ? cached.private[playerId] : undefined;
  return mine === undefined
    ? { t: "gameState", gameId: cached.gameId, state: cached.state }
    : { t: "gameState", gameId: cached.gameId, state: cached.state, private: mine };
}

function defaultConfigValues(schema: RelaySettingsField[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of schema) values[f.key] = f.default;
  return values;
}

/** One room's relay state and message handling - the whole point of this class is that a Node
 * server and a Cloudflare Durable Object can both drive the exact same logic through
 * handleMessage/handleDisconnect, identified only by opaque connId strings. */
export class Room {
  private data: RoomSnapshot;
  private msgHits: Record<string, Record<string, number[]>> = {};
  // Connections that crossed VIOLATION_LIMIT during the message being handled.
  private closing = new Set<string>();
  // What the store last accepted (see saveMark). Null until the first save, so a fresh room
  // always reads as unsaved.
  private saved: SaveMark | null = null;
  // Counts lastActiveAt writes, so a save can tell whether activity moved after the last one.
  private activityVersion = 0;

  private constructor(
    private readonly catalog: GameCatalog,
    private readonly tokens: TokenSource,
    snapshot: RoomSnapshot,
    private readonly logger: RelayLogger,
  ) {
    this.data = snapshot;
  }

  static create(code: string, catalog: GameCatalog, tokens: TokenSource, logger: RelayLogger = noopLogger): Room {
    const room = new Room(catalog, tokens, {
      code,
      players: {},
      hostId: null,
      mode: "lobby",
      currentGameId: null,
      cursorIndex: 0,
      suggestions: {},
      config: null,
      lastOptions: undefined,
      lastGameState: null,
      failedGameId: null,
      connections: {},
      inputLegend: null,
      screenConnId: null,
      screenToken: null,
      showDebugGames: false,
      lastActiveAt: {},
      hostGrace: null,
      hostReclaim: null,
      kickedTokens: [],
      emptySince: null,
    }, logger);
    logger.info(`[${code}] room created`);
    return room;
  }

  /** Reconstructs a room from a previously-taken snapshot() - the DO rehydration path. */
  static fromSnapshot(snapshot: RoomSnapshot, catalog: GameCatalog, tokens: TokenSource, logger: RelayLogger = noopLogger): Room {
    // A snapshot taken before a field existed has no such key; default it rather than
    // letting a hibernated DO rehydrate with it undefined.
    const room = new Room(catalog, tokens, {
      ...snapshot,
      inputLegend: snapshot.inputLegend ?? null,
      failedGameId: snapshot.failedGameId ?? null,
      showDebugGames: snapshot.showDebugGames ?? false,
      lastActiveAt: snapshot.lastActiveAt ?? {},
      hostGrace: snapshot.hostGrace ?? null,
      hostReclaim: snapshot.hostReclaim ?? null,
      kickedTokens: snapshot.kickedTokens ?? [],
      emptySince: snapshot.emptySince ?? null,
    }, logger);
    room.saved = room.saveMark();
    return room;
  }

  /** Plain JSON-safe value; round-tripping it through JSON.stringify/parse and passing the
   * result to fromSnapshot() must reproduce identical behaviour. */
  snapshot(): RoomSnapshot {
    return JSON.parse(JSON.stringify(this.data));
  }

  /** The live state, uncopied, for a store that copies on write (Durable Object storage.put()
   * structured-clones synchronously). Never mutate it or hold it past that call: use snapshot()
   * for a value of your own. */
  storageValue(): Readonly<RoomSnapshot> {
    return this.data;
  }

  /** Taken just before a write and handed to markSaved() once it lands, so a store can skip
   * writing for a message the room ignored (rejected, rate-limited or a no-op). */
  saveMark(): SaveMark {
    return { state: this.stateText(), gameState: this.data.lastGameState, activity: this.activityVersion };
  }
  markSaved(mark: SaveMark): void {
    this.saved = mark;
  }
  /** What changed since the last markSaved(). Game state and activity are split out because a
   * store may write them lazily (game state is a best-effort cache, activity moves on nearly every
   * message); every other field is a real room change. */
  unsavedChanges(): { state: boolean; gameState: boolean; activity: boolean } {
    const last = this.saved;
    if (last === null) return { state: true, gameState: true, activity: true };
    // An accepted push always stores a fresh object, so identity is enough for game state.
    return {
      state: last.state !== this.stateText(),
      gameState: last.gameState !== this.data.lastGameState,
      activity: last.activity !== this.activityVersion,
    };
  }
  // Game state is left out: it can be large and changes on every push, which identity covers.
  // Activity is left out because it changes on nearly every message; activityVersion covers it.
  private stateText(): string {
    return JSON.stringify({ ...this.data, lastGameState: null, lastActiveAt: null });
  }

  /** The earliest `now` at which tick() has something to do, or null when nothing is pending.
   * The caller sets one timer (a Durable Object alarm) for it; firing early is harmless. */
  nextDeadline(): number | null {
    let next = this.data.hostGrace?.until ?? Number.POSITIVE_INFINITY;
    if (this.data.emptySince != null) next = Math.min(next, this.data.emptySince + ROOM_IDLE_MS);
    for (const p of Object.values(this.data.players)) {
      const last = this.data.lastActiveAt[p.id];
      // No clock yet (a room stored before idle tracking existed) is due now, so tick() starts one.
      if (p.connected) next = Math.min(next, last === undefined ? 0 : last + IDLE_KICK_MS);
    }
    return Number.isFinite(next) ? next : null;
  }

  /** Starts (or stops) the idle clock from whether any connection is attached right now. The host
   * calls it for a room nobody has connected to yet: a created room that no TV ever attaches to must
   * expire too. Everything that removes a connection already calls it. */
  syncEmpty(now: number): void {
    if (Object.keys(this.data.connections).length > 0) this.data.emptySince = null;
    else if (this.data.emptySince == null) this.data.emptySince = now;
  }

  /** True once nobody has been attached for ROOM_IDLE_MS: the host drops the room and its storage. */
  isExpired(now: number): boolean {
    const since = this.data.emptySince;
    return since != null && now >= since + ROOM_IDLE_MS && Object.keys(this.data.connections).length === 0;
  }

  /** Runs whatever came due by `now`: the end of a host's grace, and idle players being let go.
   * The room never reads a clock itself, so the caller calls this from its own timer. */
  tick(now: number): Outbound[] {
    let changed = false;
    const out: Outbound[] = [];
    const grace = this.data.hostGrace;
    if (grace && now >= grace.until) {
      this.data.hostGrace = null;
      // roomState showed them connected all grace, so it is owed a fresh one whoever holds host now.
      if (!this.data.players[grace.playerId]?.connected) {
        changed = true;
        delete this.data.suggestions[grace.playerId];
        if (this.data.hostId === grace.playerId) {
          this.info(`host did not come back playerId=${grace.playerId}`);
          this.data.hostReclaim = { playerId: grace.playerId, until: grace.until - HOST_GRACE_MS + HOST_RECLAIM_MS };
          this.data.hostId = this.oldestConnected();
          this.data.inputLegend = null;
        }
      }
    }
    if (this.data.hostReclaim && now >= this.data.hostReclaim.until) this.data.hostReclaim = null;
    for (const p of Object.values(this.data.players)) {
      if (!p.connected) continue;
      const last = this.data.lastActiveAt[p.id];
      // A room stored before idle tracking existed: its players start their clock now.
      if (last === undefined) { this.touch(p.id, now); continue; }
      if (now - last < IDLE_KICK_MS) continue;
      out.push(...this.removePlayer(p.id, "idle", "You were away for a while, so the room let you go. Join again to carry on where you left off.", now));
      changed = true;
    }
    this.syncEmpty(now);
    return changed ? [...out, ...this.broadcastRoomState()] : out;
  }

  private touch(playerId: string, now: number): void {
    if (this.data.lastActiveAt[playerId] === now) return;
    this.data.lastActiveAt[playerId] = now;
    this.activityVersion++;
  }

  /** Disconnects every socket of a player and tells each why. The player record, token included,
   * stays, so the same phone rejoining gets its slot back; a caller that wants the seat gone deletes
   * the record itself. No roomState: the caller sends one. */
  private removePlayer(playerId: string, code: "kicked" | "idle", message: string, now: number): Outbound[] {
    const out: Outbound[] = [];
    for (const [connId, info] of Object.entries(this.data.connections)) {
      if (info.playerId !== playerId) continue;
      out.push({ to: "conn", connId, msg: { t: "error", code, message } });
      out.push({ to: "close", connId, code: REMOVED_CLOSE_CODE, reason: code });
      this.forgetConn(connId);
    }
    this.info(`removed playerId=${playerId} reason=${code}`);
    if (this.data.hostReclaim?.playerId === playerId) this.data.hostReclaim = null;
    if (this.data.hostGrace?.playerId === playerId) this.data.hostGrace = null;
    // Host moves at once: unlike a refresh, nobody let go this way is about to come straight back.
    this.setConnected(playerId, false, now);
    delete this.data.suggestions[playerId];
    return out;
  }

  /** Connections currently attached (sent attachScreen or joinRoom) - the caller's socket set
   * for "to: all" should be exactly these ids, never every raw-connected socket. */
  connIds(): string[] {
    return Object.keys(this.data.connections);
  }
  /** Attached phones only: the socket set for "to: controllers". */
  controllerConnIds(): string[] {
    return Object.entries(this.data.connections).flatMap(([id, info]) => (info.role === "controller" ? [id] : []));
  }
  currentScreenConnId(): string | null {
    return this.data.screenConnId;
  }

  private info(line: string): void {
    this.logger.info(`[${this.data.code}] ${line}`);
  }
  private debug(build: () => string): void {
    this.logger.debug(() => `[${this.data.code}] ${build()}`);
  }

  /** Records one hit in hit()'s sliding window per (bucket, connId) and returns the window. */
  private record(bucket: string, connId: string, now: number, cfg: RateLimitConfig): number[] {
    const perConn = this.msgHits[bucket] ?? (this.msgHits[bucket] = {});
    const recent = hit(perConn[connId] ?? [], now, cfg);
    perConn[connId] = recent;
    return recent;
  }

  /** true means over budget, and the drop counts toward closing the connection. */
  private limited(type: string, connId: string, now: number, cfg: RateLimitConfig): boolean {
    if (this.record(type, connId, now, cfg).length <= cfg.max) return false;
    if (this.record("violation", connId, now, VIOLATION_LIMIT).length > VIOLATION_LIMIT.max) this.closing.add(connId);
    return true;
  }

  /** Treats the connection as gone right now and tells the caller to close its socket. */
  private closeConn(connId: string, reason: string, now: number): Outbound[] {
    this.info(`closing connId=${connId} reason=${reason}`);
    return [...this.handleDisconnect(connId, now), { to: "close", connId, code: POLICY_CLOSE_CODE, reason }];
  }

  /** For a message the caller could not parse; the room never sees its content. */
  handleBadMessage(connId: string, now: number): Outbound[] {
    const recent = this.record("badMessage", connId, now, BAD_MESSAGE_LIMIT);
    if (recent.length > BAD_MESSAGE_LIMIT.max) return this.closeConn(connId, "Too many invalid messages", now);
    if (recent.length > 1) return [];
    return [{ to: "conn", connId, msg: { t: "error", code: "bad_message", message: "Invalid message" } }];
  }

  async handleMessage(connId: string, msg: ClientMessage, now: number): Promise<Outbound[]> {
    const playerId = this.data.connections[connId]?.playerId;
    if (playerId && countsAsActivity(msg)) this.touch(playerId, now);
    const out = Room.hostBudgeted(msg.t) && this.limited("host", connId, now, HOST_ACTION_LIMIT)
      ? []
      : await this.dispatch(connId, msg, now);
    return this.closing.has(connId) ? [...out, ...this.closeConn(connId, "Too many messages", now)] : out;
  }

  /** Every message type's gate, applied once here so a handler only holds its own logic. A rejected
   * message gets no reply at all (an attach or join that is refused says so itself, inside its handler).
   * Order is auth, phase, rate limit, handler: a hit is only counted for a message the room would act on. */
  private async dispatch(connId: string, msg: ClientMessage, now: number): Promise<Outbound[]> {
    const route = Room.ROUTES[msg.t] as unknown as Route<ClientMessage["t"]> | undefined;
    if (!route) return [];
    const conn = this.data.connections[connId];
    const c: Ctx = { connId, conn, playerId: conn?.playerId, now };
    if (!this.authorised(route.auth, c)) return [];
    if (route.modes && !route.modes.includes(this.data.mode)) return [];
    if (route.limit && this.limited(msg.t, connId, now, route.limit)) return [];
    return route.run(this, c, msg);
  }

  private authorised(auth: Auth, c: Ctx): boolean {
    const isHost = !!c.playerId && this.data.hostId === c.playerId;
    // The TV is the room's owner as much as the host's phone is; only its current connection counts.
    const isScreen = c.conn?.role === "screen" && this.data.screenConnId === c.connId;
    switch (auth) {
      case "any": return true;
      case "attached": return !!c.conn;
      case "player": return !!c.playerId;
      case "host": return isHost;
      case "screen": return isScreen;
      case "screen-or-host": return isScreen || isHost;
    }
  }

  /** Host-only types (and the TV's twins of them) each broadcast a full roomState, so they share one
   * budget, counted before the auth check so a non-host spamming them is limited too. */
  private static hostBudgeted(t: ClientMessage["t"]): boolean {
    const auth = (Room.ROUTES as Record<string, Route<ClientMessage["t"]> | undefined>)[t]?.auth;
    return auth === "host" || auth === "screen-or-host";
  }

  private static readonly ROUTES: Routes = {
    attachScreen: { auth: "any", run: (r, c, m) => r.onAttachScreen(c, m) },
    joinRoom: { auth: "any", run: (r, c, m) => r.onJoinRoom(c, m) },
    setIdentity: { auth: "player", limit: UI_ACTION_LIMIT, run: (r, c, m) => r.onSetIdentity(c, m) },
    lobbyNav: { auth: "host", modes: ["lobby"], run: (r, _c, m) => r.onLobbyNav(m) },
    lobbyFocus: { auth: "host", modes: ["lobby"], run: (r, _c, m) => r.onLobbyFocus(m) },
    lobbyConfirm: { auth: "host", modes: ["lobby"], run: (r, c, m) => r.onLobbyConfirm(c, m) },
    returnToLobby: { auth: "host", run: (r) => r.onReturnToLobby() },
    transferHost: { auth: "host", run: (r, _c, m) => r.onTransferHost(m) },
    rematch: { auth: "host", modes: ["in-game"], run: (r, c) => r.onRematch(c) },
    inputLegend: { auth: "host", run: (r, c, m) => r.onInputLegend(c, m) },
    setShowDebugGames: { auth: "screen-or-host", run: (r, _c, m) => r.onSetShowDebugGames(m) },
    kickPlayer: { auth: "screen-or-host", run: (r, c, m) => r.onKickPlayer(c, m) },
    // Its only job, resetting the idle clock, is done in handleMessage for every counted message.
    // Limited anyway: a real phone sends one per ACTIVITY_HEARTBEAT_MS, and a flood should close.
    activity: { auth: "any", limit: UI_ACTION_LIMIT, run: () => [] },
    suggestGame: { auth: "player", modes: ["lobby"], limit: UI_ACTION_LIMIT, run: (r, c, m) => r.onSuggestGame(c, m) },
    configStart: { auth: "host", modes: ["lobby"], run: (r, c) => r.onConfigStart(c) },
    configSet: { auth: "host", modes: ["configuring"], run: (r, _c, m) => r.onConfigSet(m) },
    configConfirm: { auth: "host", modes: ["configuring"], run: (r, c) => r.onConfigConfirm(c) },
    configCancel: { auth: "host", modes: ["configuring"], run: (r) => r.onConfigCancel() },
    // action and gameStatePush count their hit inside the handler: each has a further precondition
    // (a screen to forward to, the game in play) that must pass first, or a stale message would
    // spend budget and could close a healthy connection.
    action: { auth: "player", modes: ["in-game"], run: (r, c, m) => r.onAction(c, m) },
    // Unknown first: a limiter entry for a connId the room never knew is never cleaned up.
    rtcSignal: { auth: "attached", limit: RTC_SIGNAL_LIMIT, run: (r, c, m) => r.onRtcSignal(c, m) },
    gameStatePush: { auth: "screen", modes: ["in-game"], run: (r, c, m) => r.onGameStatePush(c, m) },
    // Same trust boundary as gameStatePush: only the room's own screen, only for the game in play.
    // The staleness half matters more here than there - these arrive on a 4s delay, so without it
    // a timer from a dead game can yank the room out of the next one.
    reportGameFailure: { auth: "screen", modes: ["in-game"], run: (r, _c, m) => r.onReportGameFailure(m) },
    returnFromFailure: { auth: "screen", modes: ["in-game"], run: (r, _c, m) => r.onReturnFromFailure(m) },
    // Counts its hit inside the handler, for the same reason as gameStatePush.
    gameCall: { auth: "screen", modes: ["in-game"], run: (r, c, m) => r.onGameCall(c, m) },
  };

  private onAttachScreen({ connId, conn }: Ctx, msg: MsgOf<"attachScreen">): Outbound[] {
    // A joined controller must not be able to flip its own connId into the screen role.
    if (conn?.playerId) return [{ to: "conn", connId, msg: { t: "error", code: "already_joined", message: "Connection already joined as a player" } }];
    // Mint on first attach (mirrors join()'s token); after that only the holder may (re)attach.
    let screenToken = this.data.screenToken;
    if (screenToken) {
      if (!msg.token || !timingSafeEqual(msg.token, screenToken)) {
        return [{ to: "conn", connId, msg: { t: "error", code: "invalid_screen_token", message: "Wrong or missing screen token" } }];
      }
    } else {
      screenToken = this.tokens.next();
      this.data.screenToken = screenToken;
    }
    if (this.data.screenConnId && this.data.screenConnId !== connId) this.forgetConn(this.data.screenConnId);
    this.data.connections[connId] = { role: "screen" };
    this.data.emptySince = null;
    this.data.screenConnId = connId;
    if (msg.showDebugGames !== undefined) this.setShowDebugGames(msg.showDebugGames);
    return [
      { to: "conn", connId, msg: { t: "roomCreated", code: this.data.code, screenToken } },
      ...this.broadcastRoomState(),
    ];
  }

  private onJoinRoom({ connId, conn, now }: Ctx, msg: MsgOf<"joinRoom">): Outbound[] {
    // A socket already holding a player slot cannot mint another one - the actual flood fix,
    // not a rate limit (a limiter only slows an unbounded resource, never bounds it).
    if (conn?.playerId) return [{ to: "conn", connId, msg: { t: "error", code: "already_joined", message: "Connection already joined" } }];
    const result = this.join({ name: msg.name, colorId: msg.colorId, avatarId: msg.avatarId }, msg.token, now);
    if (!result.ok) return [{ to: "conn", connId, msg: { t: "error", code: result.code, message: result.message } }];
    this.info(`${result.via === "reconnect" ? "reconnected" : "joined"} playerId=${result.playerId}`);
    this.touch(result.playerId, now);
    // A reconnect usually beats the server noticing the old socket died. Forgetting it now is
    // what stops its late close from marking the player gone, and stops it acting as them.
    // The old socket is told, since it can still be live: a second tab sharing the token.
    const replaced: Outbound[] = [];
    if (result.via === "reconnect") {
      for (const [other, info] of Object.entries(this.data.connections)) {
        if (info.playerId !== result.playerId) continue;
        replaced.push({ to: "conn", connId: other, msg: { t: "error", code: "replaced", message: "You joined from another tab or device." } });
        this.forgetConn(other);
      }
    }
    this.data.connections[connId] = { role: "controller", playerId: result.playerId };
    this.data.emptySince = null;
    const out: Outbound[] = [
      ...replaced,
      { to: "conn", connId, msg: { t: "joined", playerId: result.playerId, token: result.token } },
      ...this.broadcastRoomState(),
    ];
    const cached = this.data.lastGameState;
    if (this.data.mode === "in-game" && cached) {
      out.push({ to: "conn", connId, msg: gameStateFor(cached, result.playerId) });
    }
    return out;
  }

  private onSetIdentity({ playerId }: Ctx, msg: MsgOf<"setIdentity">): Outbound[] {
    const p = this.data.players[playerId!];
    if (p) { p.name = msg.name; p.colorId = msg.colorId; p.avatarId = msg.avatarId; }
    return this.broadcastRoomState();
  }

  private onLobbyNav(msg: MsgOf<"lobbyNav">): Outbound[] {
    this.moveCursor(msg.dir, this.visibleGames().length);
    return this.broadcastRoomState();
  }

  private onLobbyFocus(msg: MsgOf<"lobbyFocus">): Outbound[] {
    this.focusCursor(msg.index, this.visibleGames().length);
    return this.broadcastRoomState();
  }

  private onLobbyConfirm({ connId, now }: Ctx, msg: MsgOf<"lobbyConfirm">): Promise<Outbound[]> | Outbound[] {
    const summary = this.visibleGames()[this.data.cursorIndex];
    if (!summary) return this.replyFailed(connId, "That game is not available.");
    return this.launch(summary.id, msg.options, connId, now);
  }

  private onReturnToLobby(): Outbound[] {
    this.abandonLaunch({ quiet: true });
    this.info(`game finished gameId=${this.data.currentGameId}`);
    this.data.lastGameState = null;
    this.data.failedGameId = null;
    this.data.mode = "lobby";
    this.data.currentGameId = null;
    this.data.suggestions = {};
    return this.broadcastRoomState();
  }

  private onTransferHost(msg: MsgOf<"transferHost">): Outbound[] {
    const target = this.data.players[msg.toPlayerId];
    if (!target?.connected) return [];
    this.abandonLaunch();
    this.data.hostId = msg.toPlayerId;
    this.data.inputLegend = null;
    // Handing the remote on is a choice: a dropped host coming back must not undo it.
    this.data.hostReclaim = null;
    return this.broadcastRoomState();
  }

  private onRematch({ connId, now }: Ctx): Promise<Outbound[]> | Outbound[] {
    if (!this.data.currentGameId) return [];
    if (now - this.lastLaunchAt < REMATCH_COOLDOWN_MS) return [];
    const summary = this.catalog.summaries.find((s) => s.id === this.data.currentGameId);
    if (!summary) return [];
    return this.launch(summary.id, this.data.lastOptions, connId, now);
  }

  private onInputLegend({ playerId }: Ctx, msg: MsgOf<"inputLegend">): Outbound[] {
    const next = msg.entries.length ? { playerId: playerId!, entries: msg.entries } : null;
    if (JSON.stringify(next) === JSON.stringify(this.data.inputLegend)) return [];
    this.data.inputLegend = next;
    return this.broadcastRoomState();
  }

  private onSetShowDebugGames(msg: MsgOf<"setShowDebugGames">): Outbound[] {
    if (msg.on === this.data.showDebugGames) return [];
    this.setShowDebugGames(msg.on);
    return this.broadcastRoomState();
  }

  private onKickPlayer({ playerId, now }: Ctx, msg: MsgOf<"kickPlayer">): Outbound[] {
    if (msg.playerId === playerId) return [];
    // Any record counts, a phone that already dropped included: the host asked for them gone, and
    // a record left behind keeps them in the roster, the scores and the turn order.
    if (!this.data.players[msg.playerId]) return [];
    const wasOnline = Object.values(this.data.connections).some((info) => info.playerId === msg.playerId);
    const out = this.removePlayer(msg.playerId, "kicked", "The host removed you from the room. You can join again with the same code.", now);
    // The record goes, token with it: a phone still holding that token joins as a new player
    // instead of silently taking the seat back. Idle removal keeps the record on purpose.
    // Only an offline phone's token is remembered: an online one was just told, and refusing its
    // rejoin with the same message a second time would cost it a wasted attempt.
    if (!wasOnline) {
      this.data.kickedTokens.push(this.data.players[msg.playerId].token);
      if (this.data.kickedTokens.length > MAX_KICKED_TOKENS) this.data.kickedTokens.shift();
    }
    delete this.data.players[msg.playerId];
    delete this.data.lastActiveAt[msg.playerId];
    return [...out, ...this.broadcastRoomState()];
  }

  private onSuggestGame({ playerId }: Ctx, msg: MsgOf<"suggestGame">): Outbound[] {
    if (!this.visibleGames().some((s) => s.id === msg.gameId)) return [];
    if (!this.data.players[playerId!]) return [];
    if (this.data.suggestions[playerId!] === msg.gameId) delete this.data.suggestions[playerId!];
    else this.data.suggestions[playerId!] = msg.gameId;
    return this.broadcastRoomState();
  }

  private onConfigStart({ connId, now }: Ctx): Promise<Outbound[]> | Outbound[] {
    const summary = this.visibleGames()[this.data.cursorIndex];
    if (!summary) return [];
    // Refused here, before the settings screen: otherwise the host fills it in and Start then fails.
    if (this.presentCount() < summary.minPlayers) return this.launchFailed(connId, this.tooFewMessage(summary, this.presentCount()));
    const schema = this.catalog.settingsSchema(summary.id);
    if (!schema) return this.launch(summary.id, undefined, connId, now);
    this.data.mode = "configuring";
    this.data.config = { gameId: summary.id, values: defaultConfigValues(schema) };
    return this.broadcastRoomState();
  }

  private onConfigSet(msg: MsgOf<"configSet">): Outbound[] {
    const cfg = this.data.config;
    if (!cfg) return [];
    const field = (this.catalog.settingsSchema(cfg.gameId) ?? []).find((f) => f.key === msg.field);
    if (!field) return [];
    // A choice only ever holds one of its own options: the game's setup() trusts that.
    if (field.type === "choice" && !field.options?.some((o) => o.value === msg.value)) return [];
    if (cfg.values[msg.field] === msg.value) return [];
    cfg.values[msg.field] = msg.value;
    return this.broadcastRoomState();
  }

  private onConfigConfirm({ connId, now }: Ctx): Promise<Outbound[]> | Outbound[] {
    const cfg = this.data.config;
    if (!cfg) return [];
    return this.launch(cfg.gameId, { ...cfg.values }, connId, now);
  }

  private onConfigCancel(): Outbound[] {
    if (!this.data.config) return [];
    this.abandonLaunch();
    this.data.mode = "lobby";
    this.data.config = null;
    return this.broadcastRoomState();
  }

  private onAction({ connId, playerId, now }: Ctx, msg: MsgOf<"action">): Outbound[] {
    if (!this.data.screenConnId) return [];
    if (this.limited("action", connId, now, ACTION_LIMIT)) return [];
    return [{ to: "conn", connId: this.data.screenConnId, msg: { t: "gameAction", playerId: playerId!, payload: msg.payload, now } }];
  }

  private onRtcSignal({ conn, playerId }: Ctx, msg: MsgOf<"rtcSignal">): Outbound[] {
    // Pure forwarding by connId - the payload (SDP/ICE) is never parsed or stored here.
    if (conn?.role === "screen") {
      const targetConnId = msg.toPlayerId ? this.connIdForPlayer(msg.toPlayerId) : null;
      if (!targetConnId) return [];
      return [{ to: "conn", connId: targetConnId, msg: { t: "rtcSignal", data: msg.data } }];
    }
    if (!playerId || !this.data.screenConnId) return [];
    return [{ to: "conn", connId: this.data.screenConnId, msg: { t: "rtcSignal", fromPlayerId: playerId, data: msg.data } }];
  }

  private onGameStatePush({ connId, now }: Ctx, msg: MsgOf<"gameStatePush">): Outbound[] {
    // The obvious forgery hole: only the room's own screen connection may push state (the route's
    // auth), and only for the game currently in play - not a stale/superseded launch.
    if (this.data.currentGameId !== msg.gameId) return [];
    if (this.limited("gameStatePush", connId, now, GAME_STATE_PUSH_LIMIT)) return [];
    // The sdk bridge caps state leaving a sandbox frame, but the relay cannot trust the socket
    // to have gone through it: an over-cap blob would be persisted, replayed to every joiner
    // and could fail the Durable Object's per-value storage limit.
    // The private map is persisted and replayed beside the state, so it shares the one cap.
    const bytes = jsonByteLength(msg.private ? { state: msg.state, private: msg.private } : msg.state);
    if (bytes === null || bytes > MAX_STATE_BYTES) {
      this.info(`dropped oversized state push gameId=${msg.gameId} bytes=${bytes ?? "unserializable"}`);
      return [];
    }
    const pushed: LastGameState = msg.private
      ? { gameId: msg.gameId, state: msg.state, private: msg.private }
      : { gameId: msg.gameId, state: msg.state };
    this.data.lastGameState = pushed;
    // Noisy path: a real-time game pushes state at tickRateHz, so this stays off by default
    // (state itself is never logged - only relay knows a push happened, never its shape).
    this.debug(() => `state pushed gameId=${msg.gameId}`);
    // The screen made this state and renders it from its own copy, so only phones are sent it.
    if (!pushed.private) return [{ to: "controllers", msg: { t: "gameState", gameId: msg.gameId, state: msg.state } }];
    // One message per phone, so no socket ever carries another player's private entry.
    return Object.entries(this.data.connections).flatMap(([id, info]): Outbound[] =>
      info.role === "controller" ? [{ to: "conn", connId: id, msg: gameStateFor(pushed, info.playerId) }] : []);
  }

  /** Runs the game's own `serve` hook for the TV and replies to that connection alone. The answer is
   * capped like any other client-bound blob, and a hook that throws, hangs or is missing is "no
   * answer", never an error the room has to carry. */
  private async onGameCall({ connId, now }: Ctx, msg: MsgOf<"gameCall">): Promise<Outbound[]> {
    const reply = (ok: boolean, result?: unknown): Outbound[] => [
      { to: "conn", connId, msg: ok ? { t: "gameCallResult", callId: msg.callId, ok, result } : { t: "gameCallResult", callId: msg.callId, ok } },
    ];
    // Refused calls are answered "no" rather than dropped, so the TV does not wait out its own timeout.
    if (this.limited("gameCall", connId, now, GAME_CALL_LIMIT)) return reply(false);
    if (this.data.currentGameId !== msg.gameId) return reply(false);
    const { serve } = this.catalog;
    if (!serve || this.gameCallsInFlight >= MAX_GAME_CALLS_IN_FLIGHT) return reply(false);
    this.gameCallsInFlight++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), GAME_CALL_TIMEOUT_MS);
      });
      // The slot frees when the hook itself settles, not when we stop waiting: a hook that hangs
      // still holds an upstream request, so giving up on it must not let another one start.
      const running = Promise.resolve().then(() => serve.call(this.catalog, msg.gameId, msg.request));
      const release = () => void this.gameCallsInFlight--;
      running.then(release, release);
      const result = await Promise.race([running, timeout]);
      const bytes = jsonByteLength(result);
      if (bytes === null || bytes > MAX_BLOB_BYTES) {
        this.info(`game call answer dropped gameId=${msg.gameId} bytes=${bytes ?? "unserializable"}`);
        return reply(false);
      }
      return reply(true, result);
    } catch (err) {
      this.info(`game call failed gameId=${msg.gameId} reason=${err instanceof Error ? err.message : "unknown"}`);
      return reply(false);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private onReportGameFailure(msg: MsgOf<"reportGameFailure">): Outbound[] {
    if (this.data.currentGameId !== msg.gameId) return [];
    this.info(`game failed gameId=${msg.gameId}`);
    this.data.failedGameId = msg.gameId;
    return [{ to: "all", msg: { t: "gameFailure", gameId: msg.gameId } }];
  }

  private onReturnFromFailure(msg: MsgOf<"returnFromFailure">): Outbound[] {
    if (this.data.currentGameId !== msg.gameId) return [];
    if (this.data.failedGameId !== msg.gameId) return [];
    this.data.failedGameId = null;
    this.data.lastGameState = null;
    this.data.mode = "lobby";
    this.data.currentGameId = null;
    this.data.suggestions = {};
    return this.broadcastRoomState();
  }

  handleDisconnect(connId: string, now: number): Outbound[] {
    const out = this.disconnect(connId, now);
    this.syncEmpty(now);
    return out;
  }

  private disconnect(connId: string, now: number): Outbound[] {
    this.closing.delete(connId);
    const conn = this.data.connections[connId];
    // Limiter windows exist for sockets that never joined too (a flood of bad or host messages).
    if (!conn) { this.forgetHits(connId); return []; }
    this.forgetConn(connId);
    if (conn.role === "screen") {
      if (this.data.screenConnId === connId) this.data.screenConnId = null;
      this.info("screen closed");
      return [];
    }
    if (conn.playerId && conn.playerId === this.data.hostId) {
      // No broadcast: during the grace roomState still shows the host connected, so nothing a
      // client can see changed. tick() moves host on if they are not back in time.
      this.info(`host left playerId=${conn.playerId}, holding host for ${HOST_GRACE_MS}ms`);
      const p = this.data.players[conn.playerId];
      if (p) { p.connected = false; p.disconnectedAt = now; }
      this.data.hostGrace = { playerId: conn.playerId, until: now + HOST_GRACE_MS };
      return [];
    }
    if (conn.playerId) {
      this.info(`left playerId=${conn.playerId}`);
      this.setConnected(conn.playerId, false, now);
      delete this.data.suggestions[conn.playerId];
      return this.broadcastRoomState();
    }
    return [];
  }

  /** For a host that lost every socket without seeing them close (a Durable Object restarted by
   * a deploy or crash, rather than hibernating): the snapshot still lists those connections, so
   * their players would stay "connected" forever and could hold host. `liveConnIds` is every
   * socket the host can still reach. */
  pruneConnections(liveConnIds: Iterable<string>, now: number): Outbound[] {
    const live = new Set(liveConnIds);
    const out: Outbound[] = [];
    for (const connId of Object.keys(this.data.connections)) {
      if (!live.has(connId)) out.push(...this.handleDisconnect(connId, now));
    }
    // Each disconnect broadcast a full roomState; only the last one is current.
    const last = out.filter((o) => o.to !== "close" && o.msg.t === "roomState").pop();
    return last ? [last] : [];
  }

  private forgetConn(connId: string): void {
    delete this.data.connections[connId];
    this.forgetHits(connId);
  }
  private forgetHits(connId: string): void {
    for (const perConn of Object.values(this.msgHits)) delete perConn[connId];
  }

  // setup() can await a network fetch for seconds, and other messages are handled meanwhile. The
  // epoch identifies one launch attempt: a second launch request is dropped while one is in
  // flight, and anything that walks the room away from it (cancel, return to lobby, a new host)
  // bumps the epoch, so the attempt's own result is discarded when setup finally settles.
  private launchEpoch = 0;
  private launchInFlight: number | null = null;
  // Not persisted: a call cannot outlive the instance that is awaiting it.
  private gameCallsInFlight = 0;
  private lastLaunchAt = Number.NEGATIVE_INFINITY;

  // Epochs the host walked away from on purpose (return to lobby). Such a launch ends without the
  // "Try again" banner even when the room is back in the phase it started in: a lobby-mode Start
  // and a lobby are the same mode, so the mode comparison alone cannot tell a cancel from a
  // host handed on mid-setup. Every epoch settles (setup is raced against SETUP_TIMEOUT_MS).
  private quietEpochs = new Set<number>();

  private abandonLaunch(opts?: { quiet?: boolean }): void {
    if (this.launchInFlight === null) return;
    this.info("launch abandoned while setup was running");
    if (opts?.quiet) this.quietEpochs.add(this.launchInFlight);
    this.launchEpoch++;
    this.launchInFlight = null;
  }

  private async launch(gameId: string, options: unknown, notifyConnId: string | undefined, now: number): Promise<Outbound[]> {
    if (this.launchInFlight !== null) return [];
    const epoch = ++this.launchEpoch;
    this.launchInFlight = epoch;
    try {
      return await this.launchInner(gameId, options, notifyConnId, now, epoch);
    } finally {
      if (this.launchInFlight === epoch) this.launchInFlight = null;
    }
  }

  /** Races setup() against SETUP_TIMEOUT_MS, so an upstream that never answers cannot hold the
   * room's one launch slot forever. The losing setup keeps running; its result is ignored. */
  private setupWithTimeout(gameId: string, options: unknown, players: { id: string; name: string }[]): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The game took too long to start. Try again.")), SETUP_TIMEOUT_MS);
    });
    return Promise.race([this.catalog.setup(gameId, options, players), timeout]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  }

  private async launchInner(gameId: string, options: unknown, notifyConnId: string | undefined, now: number, epoch: number): Promise<Outbound[]> {
    const summary = this.catalog.summaries.find((s) => s.id === gameId);
    if (!summary) return this.replyFailed(notifyConnId, "That game is not available.");
    const startMode = this.data.mode;
    const startHost = this.data.hostId;
    let players = Object.values(this.data.players).filter((p) => this.present(p.id)).map((p) => ({ id: p.id, name: p.name }));
    if (players.length < summary.minPlayers) return this.launchFailed(notifyConnId, this.tooFewMessage(summary, players.length));
    if (summary.maxPlayers !== undefined && players.length > summary.maxPlayers) {
      // setup_failed, not a new code: both clients already show it where the room is looking
      // (the host's phone and the TV), and nothing else about the room changes.
      return this.launchFailed(notifyConnId, `${summary.name} takes at most ${summary.maxPlayers} players; ${players.length} are connected.`);
    }
    this.info(`setup started gameId=${gameId} players=${players.length}`);
    let setupData: unknown;
    // setup() may await a network fetch for many seconds. The caller's `now` was stamped before
    // it, so a game whose init starts a clock would begin its first round already that far
    // behind. Elapsed, not a wall clock: the room still never reads the time itself.
    const setupStartedAt = performance.now();
    let failure: string | null = null;
    try {
      setupData = await this.setupWithTimeout(gameId, options, players);
    } catch (err) {
      failure = err instanceof Error ? err.message : "Game setup failed";
    }
    const cancelled = this.quietEpochs.delete(epoch);
    if (epoch !== this.launchEpoch || this.data.mode !== startMode || this.data.hostId !== startHost) {
      this.info(`launch discarded gameId=${gameId}: the room moved on during setup`);
      // A phase change already ended the phone's pending Start (its roomState arrived), and a host
      // who cancelled on purpose needs no banner. Within the same phase nothing else will, e.g. a
      // host handed on mid-setup, so the requester hears it here.
      return this.data.mode === startMode && !cancelled
        ? this.replyFailed(notifyConnId, "The room changed while the game was starting, so it was not started. Try again.")
        : [];
    }
    if (failure !== null) {
      this.info(`setup_failed gameId=${gameId} reason=${failure}`);
      return this.launchFailed(notifyConnId, failure);
    }
    // setupData was built for the roster setup saw; anyone who left meanwhile is not seated. A
    // player who joined meanwhile is not either, since setup never planned for them.
    players = players.filter((p) => this.present(p.id));
    if (players.length < summary.minPlayers) {
      return this.launchFailed(notifyConnId, `${summary.name} needs at least ${summary.minPlayers} players; someone left while it was starting.`);
    }
    this.info(`game launched gameId=${gameId}`);
    this.lastLaunchAt = now;
    this.data.lastOptions = options;
    this.data.lastGameState = null;
    this.data.failedGameId = null;
    this.data.mode = "in-game";
    this.data.currentGameId = gameId;
    this.data.config = null;
    this.data.suggestions = {};
    const out = this.broadcastRoomState();
    if (this.data.screenConnId) {
      const launchedAt = now + Math.round(performance.now() - setupStartedAt);
      out.push({ to: "conn", connId: this.data.screenConnId, msg: { t: "gameLaunch", gameId, players, setupData, now: launchedAt } });
    }
    return out;
  }

  private presentCount(): number {
    return Object.values(this.data.players).filter((p) => this.present(p.id)).length;
  }

  /** A press that cannot start the game must say why: a silent no-op reads as a dead button. */
  private tooFewMessage(summary: { name: string; minPlayers: number }, here: number): string {
    return `${summary.name} needs at least ${summary.minPlayers} players; ${here} ${here === 1 ? "is" : "are"} here.`;
  }

  /** For a refusal only the presser needs: the TV has nothing to show for a press it never saw act. */
  private replyFailed(connId: string | undefined, message: string): Outbound[] {
    return connId ? [{ to: "conn", connId, msg: { t: "error", code: "setup_failed", message } }] : [];
  }

  /** The TV is the surface a room full of people is looking at, so it gets the message too - the
   * host's phone alone leaves everyone else staring at an unchanged screen. */
  private launchFailed(notifyConnId: string | undefined, message: string): Outbound[] {
    const out: Outbound[] = [];
    const err = { t: "error", code: "setup_failed", message } as const;
    if (notifyConnId) out.push({ to: "conn", connId: notifyConnId, msg: err });
    if (this.data.screenConnId && this.data.screenConnId !== notifyConnId) {
      out.push({ to: "conn", connId: this.data.screenConnId, msg: err });
    }
    return out;
  }

  private join(identity: Identity, token: string | undefined, now: number): { ok: true; playerId: string; token: string; via: "reconnect" | "new" } | { ok: false; code: "room_full" | "kicked"; message: string } {
    if (token) {
      // A phone removed while offline never heard about it and reconnects with its old token. Refusing
      // that once tells it so, instead of it quietly coming back as a new player. One-shot: the token
      // is forgotten here, so the person's next attempt is a plain new join.
      const kickedAt = this.data.kickedTokens.findIndex((k) => timingSafeEqual(k, token));
      if (kickedAt >= 0) {
        this.data.kickedTokens.splice(kickedAt, 1);
        return { ok: false, code: "kicked", message: "The host removed you from the room. You can join again with the same code." };
      }
      for (const p of Object.values(this.data.players)) {
        if (timingSafeEqual(p.token, token)) {
          p.name = identity.name; p.colorId = identity.colorId; p.avatarId = identity.avatarId;
          p.connected = true;
          delete p.disconnectedAt;
          if (this.data.hostGrace?.playerId === p.id) this.data.hostGrace = null;
          const reclaim = this.data.hostReclaim;
          if (reclaim?.playerId === p.id) {
            this.data.hostReclaim = null;
            if (now < reclaim.until && this.data.hostId !== p.id) {
              this.info(`host back playerId=${p.id}`);
              this.abandonLaunch();
              this.data.hostId = p.id;
              // The stand-in's legend is not theirs; their phone publishes its own once it loads.
              this.data.inputLegend = null;
            }
          }
          this.ensureHost();
          return { ok: true, playerId: p.id, token: p.token, via: "reconnect" };
        }
      }
    }
    const all = Object.values(this.data.players);
    if (all.filter((p) => p.connected).length >= ROOM_MAX_PLAYERS) {
      return { ok: false, code: "room_full", message: "This room is full." };
    }
    if (all.length >= ROOM_MAX_PLAYER_RECORDS) this.evictOldestGhost();
    const id = this.tokens.next();
    const tok = this.tokens.next();
    this.data.players[id] = { id, name: identity.name, colorId: identity.colorId, avatarId: identity.avatarId, connected: true, token: tok };
    this.ensureHost();
    return { ok: true, playerId: id, token: tok, via: "new" };
  }

  /** Drops the ghost that has been gone longest, so a long-time player on a short WiFi blip keeps
   * their token. Its token stops working, which is the price of a player who left long ago. A
   * record with no disconnectedAt (stored before it was tracked) counts as gone longest; ties go to
   * the earlier joiner, since players are kept in join order. */
  private evictOldestGhost(): void {
    let ghost: StoredPlayer | undefined;
    for (const p of Object.values(this.data.players)) {
      if (p.connected || p.id === this.data.hostId || p.id === this.data.hostReclaim?.playerId) continue;
      if (!ghost || (p.disconnectedAt ?? Number.NEGATIVE_INFINITY) < (ghost.disconnectedAt ?? Number.NEGATIVE_INFINITY)) ghost = p;
    }
    if (!ghost) return;
    delete this.data.players[ghost.id];
    delete this.data.suggestions[ghost.id];
    delete this.data.lastActiveAt[ghost.id];
  }

  private setConnected(playerId: string, connected: boolean, now: number): void {
    const p = this.data.players[playerId];
    if (!p) return;
    p.connected = connected;
    if (connected) delete p.disconnectedAt;
    else p.disconnectedAt = now;
    if (!connected && this.data.hostId === playerId) this.data.hostId = this.oldestConnected();
    else if (connected) this.ensureHost();
  }

  /** Connected, or the host inside their grace: everything a client sees treats both the same. */
  private present(playerId: string): boolean {
    return !!this.data.players[playerId]?.connected || this.data.hostGrace?.playerId === playerId;
  }

  private ensureHost(): void {
    if (this.data.hostId && this.data.players[this.data.hostId]?.connected) return;
    // A host inside their grace still holds it: a newcomer joining in those seconds must not take it.
    if (this.data.hostId && this.data.hostGrace?.playerId === this.data.hostId) return;
    this.data.hostId = this.oldestConnected();
  }
  private oldestConnected(): string | null {
    for (const p of Object.values(this.data.players)) if (p.connected) return p.id;
    return null;
  }
  private connIdForPlayer(playerId: string): string | null {
    for (const [connId, info] of Object.entries(this.data.connections)) {
      if (info.playerId === playerId) return connId;
    }
    return null;
  }

  private moveCursor(dir: "up" | "down" | "left" | "right", count: number): void {
    if (count <= 0) return;
    const delta = dir === "left" || dir === "up" ? -1 : 1;
    this.data.cursorIndex = Math.min(count - 1, Math.max(0, this.data.cursorIndex + delta));
  }
  private focusCursor(index: number, count: number): void {
    if (count <= 0) return;
    this.data.cursorIndex = Math.min(count - 1, Math.max(0, index));
  }

  /** The lobby's list. Launch, rematch and failure lookups read catalog.summaries instead, so a
   * debug game already running is not orphaned by someone turning the setting off mid-game. */
  private visibleGames() {
    return this.data.showDebugGames ? this.catalog.summaries : this.catalog.summaries.filter((s) => !s.debug);
  }

  /** What roomState lists. Clients look the running or configuring game up in `games` for its name,
   * colours and aspect ratio, so a debug game hidden mid-game rides along at the END: the lobby
   * cursor's indices into the visible prefix stay valid. */
  private listedGames() {
    const visible = this.visibleGames();
    if (this.data.mode === "lobby") return visible;
    const activeId = this.data.mode === "configuring" ? this.data.config?.gameId : this.data.currentGameId;
    if (!activeId || visible.some((s) => s.id === activeId)) return visible;
    const active = this.catalog.summaries.find((s) => s.id === activeId);
    return active ? [...visible, active] : visible;
  }

  /** The list's indices shift when debug games appear or vanish, so the cursor follows the game
   * it was on, and a vote for a game nobody can now see is dropped. */
  private setShowDebugGames(on: boolean): void {
    const focusedId = this.visibleGames()[this.data.cursorIndex]?.id;
    this.data.showDebugGames = on;
    const visible = this.visibleGames();
    const index = visible.findIndex((s) => s.id === focusedId);
    this.data.cursorIndex = index >= 0 ? index : Math.min(Math.max(0, visible.length - 1), this.data.cursorIndex);
    for (const [playerId, gameId] of Object.entries(this.data.suggestions)) {
      if (!visible.some((s) => s.id === gameId)) delete this.data.suggestions[playerId];
    }
  }

  /** Read through the author check on every broadcast, so a host that drops or hands the room on
   * takes its legend with it without every mutation site having to remember. */
  private liveInputLegend(): InputLegendEntry[] | undefined {
    const legend = this.data.inputLegend;
    if (!legend || legend.playerId !== this.data.hostId) return undefined;
    return this.present(legend.playerId) ? legend.entries : undefined;
  }

  private broadcastRoomState(): Outbound[] {
    const graced = this.data.hostGrace?.playerId;
    const msg: ServerMessage = {
      t: "roomState",
      // A host inside their grace reads as connected, so the TV and the game do not flicker for a refresh.
      players: Object.values(this.data.players).map(({ token, ...pub }) => (pub.id === graced ? { ...pub, connected: true } : pub)),
      hostId: this.data.hostId,
      mode: this.data.mode,
      currentGameId: this.data.currentGameId,
      cursorIndex: this.data.cursorIndex,
      games: this.listedGames(),
      suggestions: Object.entries(this.data.suggestions).map(([playerId, gameId]) => ({ gameId, playerId })),
      // The schema rides every broadcast but is never stored: the catalog is the one source, so a
      // rehydrated room cannot replay a stale copy.
      config: this.data.config
        ? { ...this.data.config, fields: this.catalog.settingsSchema(this.data.config.gameId) ?? undefined }
        : null,
      inputLegend: this.liveInputLegend(),
      showDebugGames: this.data.showDebugGames,
    };
    return [{ to: "all", msg }];
  }
}
