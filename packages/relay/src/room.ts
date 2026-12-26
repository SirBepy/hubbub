import { MAX_STATE_BYTES, ROOM_MAX_PLAYERS, ROOM_MAX_PLAYER_RECORDS, jsonByteLength, type Identity } from "@hubbub/protocol";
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
// Host-only messages each broadcast a full roomState to every connection, and "host" is only the
// oldest connected player, so anyone holding the code can end up with it. One budget shared by
// every host-gated type, counted before the host check so a non-host spamming them is too.
// 20/s still clears a held gamepad d-pad's repeat rate.
const HOST_ACTION_LIMIT: RateLimitConfig = UI_ACTION_LIMIT;
const HOST_GATED_TYPES = new Set<ClientMessage["t"]>([
  "lobbyNav", "lobbyFocus", "lobbyConfirm", "returnToLobby", "transferHost", "rematch", "inputLegend",
  "setShowDebugGames", "configStart", "configSet", "configConfirm", "configCancel",
]);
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
  // a host transfer or disconnect drops it rather than leaving the TV advertising a dead pad.
  inputLegend: { playerId: string; entries: InputLegendEntry[] } | null;
  screenConnId: string | null;
  // Minted on the first attachScreen (mirrors a player's join() token), null until then.
  // A later attachScreen must present it to reattach - see the handler below.
  screenToken: string | null;
  // Off hides every debug-flagged game from the lobby. cursorIndex and every lobby message index
  // into that visible list, never into catalog.summaries.
  showDebugGames: boolean;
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
    }, logger);
    logger.info(`[${code}] room created`);
    return room;
  }

  /** Reconstructs a room from a previously-taken snapshot() - the DO rehydration path. */
  static fromSnapshot(snapshot: RoomSnapshot, catalog: GameCatalog, tokens: TokenSource, logger: RelayLogger = noopLogger): Room {
    // A snapshot taken before inputLegend existed has no such key; default it rather than
    // letting a hibernated DO rehydrate with it undefined.
    const room = new Room(catalog, tokens, {
      ...snapshot,
      inputLegend: snapshot.inputLegend ?? null,
      failedGameId: snapshot.failedGameId ?? null,
      showDebugGames: snapshot.showDebugGames ?? false,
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
    return { state: this.stateText(), gameState: this.data.lastGameState };
  }
  markSaved(mark: SaveMark): void {
    this.saved = mark;
  }
  /** What changed since the last markSaved(). Game state is split out because it is a
   * best-effort cache a store may write lazily; every other field is a real room change. */
  unsavedChanges(): { state: boolean; gameState: boolean } {
    const last = this.saved;
    if (last === null) return { state: true, gameState: true };
    // An accepted push always stores a fresh object, so identity is enough for game state.
    return { state: last.state !== this.stateText(), gameState: last.gameState !== this.data.lastGameState };
  }
  // Game state is left out: it can be large and changes on every push, which identity covers.
  private stateText(): string {
    return JSON.stringify({ ...this.data, lastGameState: null });
  }

  /** Connections currently attached (sent attachScreen or joinRoom) - the caller's socket set
   * for "to: all" should be exactly these ids, never every raw-connected socket. */
  connIds(): string[] {
    return Object.keys(this.data.connections);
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
  private closeConn(connId: string, reason: string): Outbound[] {
    this.info(`closing connId=${connId} reason=${reason}`);
    return [...this.handleDisconnect(connId), { to: "close", connId, code: POLICY_CLOSE_CODE, reason }];
  }

  /** For a message the caller could not parse; the room never sees its content. */
  handleBadMessage(connId: string, now: number): Outbound[] {
    const recent = this.record("badMessage", connId, now, BAD_MESSAGE_LIMIT);
    if (recent.length > BAD_MESSAGE_LIMIT.max) return this.closeConn(connId, "Too many invalid messages");
    if (recent.length > 1) return [];
    return [{ to: "conn", connId, msg: { t: "error", code: "bad_message", message: "Invalid message" } }];
  }

  async handleMessage(connId: string, msg: ClientMessage, now: number): Promise<Outbound[]> {
    const out = HOST_GATED_TYPES.has(msg.t) && this.limited("host", connId, now, HOST_ACTION_LIMIT)
      ? []
      : await this.dispatch(connId, msg, now);
    return this.closing.has(connId) ? [...out, ...this.closeConn(connId, "Too many messages")] : out;
  }

  private async dispatch(connId: string, msg: ClientMessage, now: number): Promise<Outbound[]> {
    const conn = this.data.connections[connId];

    if (msg.t === "attachScreen") {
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
      this.data.screenConnId = connId;
      if (msg.showDebugGames !== undefined) this.setShowDebugGames(msg.showDebugGames);
      return [
        { to: "conn", connId, msg: { t: "roomCreated", code: this.data.code, screenToken } },
        ...this.broadcastRoomState(),
      ];
    }

    if (msg.t === "joinRoom") {
      // A socket already holding a player slot cannot mint another one - the actual flood fix,
      // not a rate limit (a limiter only slows an unbounded resource, never bounds it).
      if (conn?.playerId) return [{ to: "conn", connId, msg: { t: "error", code: "already_joined", message: "Connection already joined" } }];
      const result = this.join({ name: msg.name, colorId: msg.colorId, avatarId: msg.avatarId }, msg.token);
      if (!result.ok) return [{ to: "conn", connId, msg: { t: "error", code: result.code, message: result.message } }];
      this.info(`${result.via === "reconnect" ? "reconnected" : "joined"} playerId=${result.playerId}`);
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

    if (msg.t === "setIdentity") {
      if (!conn?.playerId) return [];
      if (this.limited("setIdentity", connId, now, UI_ACTION_LIMIT)) return [];
      const p = this.data.players[conn.playerId];
      if (p) { p.name = msg.name; p.colorId = msg.colorId; p.avatarId = msg.avatarId; }
      return this.broadcastRoomState();
    }

    // Host-gated types (here, config* below) share HOST_ACTION_LIMIT, applied in handleMessage.
    if (msg.t === "lobbyNav" || msg.t === "lobbyFocus" || msg.t === "lobbyConfirm" || msg.t === "returnToLobby" || msg.t === "transferHost" || msg.t === "rematch" || msg.t === "inputLegend") {
      if (!conn?.playerId || this.data.hostId !== conn.playerId) return [];
      if (msg.t === "inputLegend") {
        const next = msg.entries.length ? { playerId: conn.playerId, entries: msg.entries } : null;
        if (JSON.stringify(next) === JSON.stringify(this.data.inputLegend)) return [];
        this.data.inputLegend = next;
        return this.broadcastRoomState();
      }
      const count = this.visibleGames().length;
      if (msg.t === "lobbyNav") {
        if (this.data.mode !== "lobby") return [];
        this.moveCursor(msg.dir, count);
        return this.broadcastRoomState();
      }
      if (msg.t === "lobbyFocus") {
        if (this.data.mode !== "lobby") return [];
        this.focusCursor(msg.index, count);
        return this.broadcastRoomState();
      }
      if (msg.t === "lobbyConfirm") {
        if (this.data.mode !== "lobby") return [];
        const summary = this.visibleGames()[this.data.cursorIndex];
        if (!summary) return [];
        return this.launch(summary.id, msg.options, connId, now);
      }
      if (msg.t === "returnToLobby") {
        this.abandonLaunch();
        this.info(`game finished gameId=${this.data.currentGameId}`);
        this.data.lastGameState = null;
        this.data.failedGameId = null;
        this.data.mode = "lobby";
        this.data.currentGameId = null;
        this.data.suggestions = {};
        return this.broadcastRoomState();
      }
      if (msg.t === "transferHost") {
        const target = this.data.players[msg.toPlayerId];
        if (!target?.connected) return [];
        this.abandonLaunch();
        this.data.hostId = msg.toPlayerId;
        this.data.inputLegend = null;
        return this.broadcastRoomState();
      }
      // rematch
      if (this.data.mode !== "in-game" || !this.data.currentGameId) return [];
      if (now - this.lastLaunchAt < REMATCH_COOLDOWN_MS) return [];
      const summary = this.catalog.summaries.find((s) => s.id === this.data.currentGameId);
      if (!summary) return [];
      return this.launch(summary.id, this.data.lastOptions, connId, now);
    }

    if (msg.t === "setShowDebugGames") {
      const isScreen = conn?.role === "screen" && this.data.screenConnId === connId;
      const isHost = !!conn?.playerId && this.data.hostId === conn.playerId;
      if (!isScreen && !isHost) return [];
      if (msg.on === this.data.showDebugGames) return [];
      this.setShowDebugGames(msg.on);
      return this.broadcastRoomState();
    }

    if (msg.t === "suggestGame") {
      if (!conn?.playerId || this.data.mode !== "lobby") return [];
      if (this.limited("suggestGame", connId, now, UI_ACTION_LIMIT)) return [];
      if (!this.visibleGames().some((s) => s.id === msg.gameId)) return [];
      if (!this.data.players[conn.playerId]) return [];
      if (this.data.suggestions[conn.playerId] === msg.gameId) delete this.data.suggestions[conn.playerId];
      else this.data.suggestions[conn.playerId] = msg.gameId;
      return this.broadcastRoomState();
    }

    if (msg.t === "configStart") {
      if (!conn?.playerId || this.data.hostId !== conn.playerId) return [];
      if (this.data.mode !== "lobby") return [];
      const summary = this.visibleGames()[this.data.cursorIndex];
      if (!summary) return [];
      const schema = this.catalog.settingsSchema(summary.id);
      if (!schema) return this.launch(summary.id, undefined, connId, now);
      this.data.mode = "configuring";
      this.data.config = { gameId: summary.id, values: defaultConfigValues(schema) };
      return this.broadcastRoomState();
    }

    if (msg.t === "configSet" || msg.t === "configConfirm" || msg.t === "configCancel") {
      if (!conn?.playerId || this.data.hostId !== conn.playerId) return [];
      if (this.data.mode !== "configuring" || !this.data.config) return [];
      const cfg = this.data.config;
      const schema = this.catalog.settingsSchema(cfg.gameId) ?? [];

      if (msg.t === "configSet") {
        const field = schema.find((f) => f.key === msg.field);
        if (!field) return [];
        // A choice only ever holds one of its own options: the game's setup() trusts that.
        if (field.type === "choice" && !field.options?.some((o) => o.value === msg.value)) return [];
        if (cfg.values[msg.field] === msg.value) return [];
        cfg.values[msg.field] = msg.value;
        return this.broadcastRoomState();
      }
      if (msg.t === "configConfirm") {
        return this.launch(cfg.gameId, { ...cfg.values }, connId, now);
      }
      // configCancel
      this.abandonLaunch();
      this.data.mode = "lobby";
      this.data.config = null;
      return this.broadcastRoomState();
    }

    if (msg.t === "action") {
      if (!conn?.playerId || this.data.mode !== "in-game" || !this.data.screenConnId) return [];
      if (this.limited("action", connId, now, ACTION_LIMIT)) return [];
      return [{ to: "conn", connId: this.data.screenConnId, msg: { t: "gameAction", playerId: conn.playerId, payload: msg.payload, now } }];
    }

    if (msg.t === "rtcSignal") {
      // Pure forwarding by connId - the payload (SDP/ICE) is never parsed or stored here.
      // Unknown first: a limiter entry for a connId the room never knew is never cleaned up.
      if (!conn) return [];
      if (this.limited("rtcSignal", connId, now, RTC_SIGNAL_LIMIT)) return [];
      if (conn?.role === "screen") {
        const targetConnId = msg.toPlayerId ? this.connIdForPlayer(msg.toPlayerId) : null;
        if (!targetConnId) return [];
        return [{ to: "conn", connId: targetConnId, msg: { t: "rtcSignal", data: msg.data } }];
      }
      if (!conn?.playerId || !this.data.screenConnId) return [];
      return [{ to: "conn", connId: this.data.screenConnId, msg: { t: "rtcSignal", fromPlayerId: conn.playerId, data: msg.data } }];
    }

    if (msg.t === "gameStatePush") {
      // The obvious forgery hole: only the room's own screen connection may push state, and
      // only for the game currently in play - not a controller, and not a stale/superseded launch.
      if (conn?.role !== "screen" || this.data.screenConnId !== connId) return [];
      if (this.data.mode !== "in-game" || this.data.currentGameId !== msg.gameId) return [];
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
      if (!pushed.private) return [{ to: "all", msg: { t: "gameState", gameId: msg.gameId, state: msg.state } }];
      // One message per connection, so no socket ever carries another player's private entry.
      return Object.entries(this.data.connections).map(([id, info]): Outbound => ({
        to: "conn",
        connId: id,
        msg: gameStateFor(pushed, info.role === "controller" ? info.playerId : undefined),
      }));
    }

    // Same trust boundary as gameStatePush: only the room's own screen, only for the game in play.
    // The staleness half matters more here than there - these arrive on a 4s delay, so without it
    // a timer from a dead game can yank the room out of the next one.
    if (msg.t === "reportGameFailure" || msg.t === "returnFromFailure") {
      if (conn?.role !== "screen" || this.data.screenConnId !== connId) return [];
      if (this.data.mode !== "in-game" || this.data.currentGameId !== msg.gameId) return [];
      if (msg.t === "reportGameFailure") {
        this.info(`game failed gameId=${msg.gameId}`);
        this.data.failedGameId = msg.gameId;
        return [{ to: "all", msg: { t: "gameFailure", gameId: msg.gameId } }];
      }
      if (this.data.failedGameId !== msg.gameId) return [];
      this.data.failedGameId = null;
      this.data.lastGameState = null;
      this.data.mode = "lobby";
      this.data.currentGameId = null;
      this.data.suggestions = {};
      return this.broadcastRoomState();
    }

    return [];
  }

  handleDisconnect(connId: string): Outbound[] {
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
    if (conn.playerId) {
      this.info(`left playerId=${conn.playerId}`);
      this.setConnected(conn.playerId, false);
      delete this.data.suggestions[conn.playerId];
      return this.broadcastRoomState();
    }
    return [];
  }

  /** For a host that lost every socket without seeing them close (a Durable Object restarted by
   * a deploy or crash, rather than hibernating): the snapshot still lists those connections, so
   * their players would stay "connected" forever and could hold host. `liveConnIds` is every
   * socket the host can still reach. */
  pruneConnections(liveConnIds: Iterable<string>): Outbound[] {
    const live = new Set(liveConnIds);
    const out: Outbound[] = [];
    for (const connId of Object.keys(this.data.connections)) {
      if (!live.has(connId)) out.push(...this.handleDisconnect(connId));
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
  private lastLaunchAt = Number.NEGATIVE_INFINITY;

  private abandonLaunch(): void {
    if (this.launchInFlight === null) return;
    this.info("launch abandoned while setup was running");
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
    if (!summary) return [];
    const startMode = this.data.mode;
    const startHost = this.data.hostId;
    let players = Object.values(this.data.players).filter((p) => p.connected).map((p) => ({ id: p.id, name: p.name }));
    if (players.length < summary.minPlayers) return [];
    if (summary.maxPlayers !== undefined && players.length > summary.maxPlayers) {
      // setup_failed, not a new code: both clients already show it where the room is looking
      // (the host's config remote and the TV), and nothing else about the room changes.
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
    if (epoch !== this.launchEpoch || this.data.mode !== startMode || this.data.hostId !== startHost) {
      this.info(`launch discarded gameId=${gameId}: the room moved on during setup`);
      return [];
    }
    if (failure !== null) {
      this.info(`setup_failed gameId=${gameId} reason=${failure}`);
      return this.launchFailed(notifyConnId, failure);
    }
    // setupData was built for the roster setup saw; anyone who left meanwhile is not seated. A
    // player who joined meanwhile is not either, since setup never planned for them.
    players = players.filter((p) => this.data.players[p.id]?.connected);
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

  private join(identity: Identity, token?: string): { ok: true; playerId: string; token: string; via: "reconnect" | "new" } | { ok: false; code: "room_full"; message: string } {
    if (token) {
      for (const p of Object.values(this.data.players)) {
        if (timingSafeEqual(p.token, token)) {
          p.name = identity.name; p.colorId = identity.colorId; p.avatarId = identity.avatarId;
          p.connected = true;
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

  /** Players are kept in join order, so the first disconnected one is the longest-known ghost.
   * Its token stops working, which is the price of a player who left long ago. */
  private evictOldestGhost(): void {
    const ghost = Object.values(this.data.players).find((p) => !p.connected && p.id !== this.data.hostId);
    if (!ghost) return;
    delete this.data.players[ghost.id];
    delete this.data.suggestions[ghost.id];
  }

  private setConnected(playerId: string, connected: boolean): void {
    const p = this.data.players[playerId];
    if (!p) return;
    p.connected = connected;
    if (!connected && this.data.hostId === playerId) this.data.hostId = this.oldestConnected();
    else if (connected) this.ensureHost();
  }

  private ensureHost(): void {
    if (this.data.hostId && this.data.players[this.data.hostId]?.connected) return;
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
    return this.data.players[legend.playerId]?.connected ? legend.entries : undefined;
  }

  private broadcastRoomState(): Outbound[] {
    const msg: ServerMessage = {
      t: "roomState",
      players: Object.values(this.data.players).map(({ token, ...pub }) => pub),
      hostId: this.data.hostId,
      mode: this.data.mode,
      currentGameId: this.data.currentGameId,
      cursorIndex: this.data.cursorIndex,
      games: this.listedGames(),
      suggestions: Object.entries(this.data.suggestions).map(([playerId, gameId]) => ({ gameId, playerId })),
      config: this.data.config,
      inputLegend: this.liveInputLegend(),
      showDebugGames: this.data.showDebugGames,
    };
    return [{ to: "all", msg }];
  }
}
