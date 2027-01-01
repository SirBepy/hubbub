import { DurableObject } from "cloudflare:workers";
import { MAX_MESSAGE_BYTES, parseClientMessage } from "@hubbub/protocol";
import { hit } from "@hubbub/protocol/rate-limit";
import { newToken } from "@hubbub/protocol/tokens";
import { createLogger, JOIN_FAILS_PER_CODE, ROOM_IDLE_MS, Room, type Outbound, type RoomSnapshot, type TokenSource } from "@hubbub/relay";
import { catalog } from "./catalog.js";
import type { WorkerEnv } from "./env.js";

const tokens: TokenSource = { next: newToken };
// console.* is captured by `wrangler tail`. "debug" also emits per-gameStatePush lines (noisy
// for a tickRateHz game) - flip only for local debugging, never the hosted default.
const logger = createLogger("info", (line) => console.log(line));

// gameStatePush is a best-effort cache (design spec), and each player's idle clock (activity) is
// only a timer's start, so both buffer behind an alarm rather than costing a write per message.
// Membership, host, mode, config and cursor still flush immediately.
// 5s, not 1s: the free plan's daily write quota is the binding limit, and a longer window only
// widens what an eviction can lose, which is the best-effort replay cache a rejoiner gets.
export const GAME_STATE_COALESCE_MS = 5_000;
// Activity (each player's idle clock) moves on nearly every message, so it waits longer. What an
// eviction loses here only makes an idle player's 3 minutes start up to this much earlier.
export const ACTIVITY_COALESCE_MS = 30_000;
// Pure forwards: handleMessage never touches this.data for these.
const NO_PERSIST_TYPES = new Set(["action", "rtcSignal", "gameCall"]);

interface ConnAttachment { connId: string; }

/** A room stored before the avatarId rename still has each player's old `emoji` key on disk
 * (DO storage survives a deploy, unlike the wire schema). One-time compat read, not a dual-key
 * wire format. */
function migrateEmojiField(snap: RoomSnapshot): RoomSnapshot {
  for (const p of Object.values(snap.players) as (RoomSnapshot["players"][string] & { emoji?: string })[]) {
    if (p.avatarId === undefined && typeof p.emoji === "string") p.avatarId = p.emoji;
  }
  return snap;
}

/** One Durable Object instance IS one room, addressed by env.ROOM.idFromName(code). Room state
 * lives in ctx.storage (design constraint 4); `this.room` is only a same-wake memoization,
 * rebuilt from storage on every cold start - hibernation evicts it, never the storage. */
export class RoomDO extends DurableObject<WorkerEnv> {
  private room: Room | undefined;
  // Per-code failed-join counter: naturally scoped to this one DO, so it needs no global
  // coordination the way per-IP limiting does (see RateLimiterDO). In-memory only, like
  // apps/server's equivalent counter.
  private codeFails: number[] = [];
  // When the one alarm is set for (null: none), so a 60/s push stream does not read storage per
  // message. Undefined until this wake has asked storage once: the alarm outlives an eviction, this does not.
  private alarmAt: number | null | undefined;
  // Whether that alarm is there only to flush a lazy write, which a full write makes unneeded.
  private alarmForFlush = false;
  // connId per socket, so routing skips a deserializeAttachment() per socket per message. Keyed by
  // the socket itself and filled from getWebSockets(), which stays the only source of which
  // sockets are live (design constraint 3); a miss just deserializes again.
  private connIdOf = new WeakMap<WebSocket, string>();

  /** Idempotent reservation: false means this code was already taken (the HTTP handler's signal
   * to retry with a fresh code), true means this DO now holds a freshly created room. */
  async create(code: string): Promise<boolean> {
    if (await this.ctx.storage.get<RoomSnapshot>("room")) return false;
    const room = Room.create(code, catalog, tokens, logger);
    // No TV has attached yet; a room that never gets one expires like any other empty room.
    room.syncEmpty(Date.now());
    await this.persist(room);
    await this.schedule(room);
    return true;
  }

  private async getRoom(): Promise<Room | null> {
    if (this.room) return this.room;
    const snap = await this.ctx.storage.get<RoomSnapshot>("room");
    if (!snap) return null;
    const room = Room.fromSnapshot(migrateEmojiField(snap), catalog, tokens, logger);
    this.room = room;
    const now = Date.now();
    // Hibernation keeps sockets, so getWebSockets() still lists them; a restart (deploy, crash)
    // drops them without any webSocketClose, leaving players "connected" in storage forever.
    const live = this.ctx.getWebSockets().flatMap((ws) => {
      const att = ws.deserializeAttachment() as ConnAttachment | null;
      return att?.connId ? [att.connId] : [];
    });
    const before = room.connIds().length;
    const outbound = room.pruneConnections(live, now);
    // A room stored before the idle clock existed starts its clock on its first wake with nobody in it.
    room.syncEmpty(now);
    if (room.connIds().length !== before || room.unsavedChanges().state) {
      await this.flush(room);
      await this.schedule(room);
      this.route(room, outbound);
    }
    return room;
  }

  /** Handles the /room/:code WS upgrade forwarded from the top-level Worker. Rejects with
   * 404/429 before ever calling acceptWebSocket, exactly like the Node server's upgrade gate. */
  async fetch(request: Request): Promise<Response> {
    const room = await this.getRoom();
    if (!room) {
      this.codeFails = hit(this.codeFails, Date.now(), JOIN_FAILS_PER_CODE);
      return new Response(null, { status: this.codeFails.length > JOIN_FAILS_PER_CODE.max ? 429 : 404 });
    }
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected websocket", { status: 400 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const attachment: ConnAttachment = { connId: crypto.randomUUID() };
    server.serializeAttachment(attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const room = await this.getRoom();
    if (!room) return;
    const connId = this.connIdFor(ws);
    if (!connId) return;
    // Same cap as the Node relay's maxPayload, checked before any decode or parse work.
    // A string's length counts UTF-16 units, up to 3x fewer than its UTF-8 bytes, so a long one
    // is encoded to measure it; a short one cannot be over the cap whatever it holds.
    const size = typeof message !== "string"
      ? message.byteLength
      : message.length * 3 <= MAX_MESSAGE_BYTES ? message.length : new TextEncoder().encode(message).byteLength;
    if (size > MAX_MESSAGE_BYTES) {
      ws.close(1009, "Message too big");
      return;
    }
    let msg;
    try {
      msg = parseClientMessage(typeof message === "string" ? message : new TextDecoder().decode(message));
    } catch {
      const outbound = room.handleBadMessage(connId, Date.now());
      if (outbound.some((o) => o.to === "close")) {
        await this.flushBestEffort(room);
        await this.schedule(room);
      }
      this.route(room, outbound);
      return;
    }
    const outbound = await room.handleMessage(connId, msg, Date.now());
    // A close means the room just dropped that connection, which must reach storage whatever
    // type the last message was.
    const closing = outbound.some((o) => o.to === "close");
    // A push's game state, and activity from any message, ride the alarm (schedule() below).
    // Other unsaved fields on a push mean an earlier write failed; they ride the same alarm, so a
    // failing store costs one retry per window instead of one per push.
    if (closing || (msg.t !== "gameStatePush" && msg.t !== "activity" && !NO_PERSIST_TYPES.has(msg.t))) {
      await this.flushBestEffort(room);
    }
    // A pure forward or a heartbeat can only move an idle clock later, so an alarm already due
    // within the activity window covers it: this skips stringifying the room per 60/s action.
    const cheap = !closing && (NO_PERSIST_TYPES.has(msg.t) || msg.t === "activity");
    const current = this.alarmAt;
    if (!(cheap && typeof current === "number" && current <= Date.now() + ACTIVITY_COALESCE_MS)) await this.schedule(room);
    this.route(room, outbound);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const room = await this.getRoom();
    if (!room) return;
    const connId = this.connIdFor(ws);
    if (!connId) return;
    const outbound = room.handleDisconnect(connId, Date.now());
    await this.flushBestEffort(room);
    await this.schedule(room);
    this.route(room, outbound);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  /** The one alarm slot serves both a coalesced write coming due and the room's own deadlines
   * (Room.nextDeadline: host grace, idle players). The alarm survives hibernation, but an eviction
   * before it runs loses the unflushed push: that blob is best-effort by design. */
  async alarm(): Promise<void> {
    this.alarmAt = null;
    this.alarmForFlush = false;
    const room = await this.getRoom();
    if (!room) return;
    const now = Date.now();
    const outbound = room.tick(now);
    if (room.isExpired(now)) {
      await this.expire();
      return;
    }
    const pending = room.unsavedChanges();
    // Whatever was pending is likely still streaming in (a game's pushes, phones in use), so the
    // next alarm is set one window out now: re-armed here once per window, it is never moved
    // later to a far deadline and then back again by the very next message.
    const window = pending.state || pending.gameState ? GAME_STATE_COALESCE_MS : pending.activity ? ACTIVITY_COALESCE_MS : null;
    if (pending.state || pending.gameState || pending.activity) {
      try {
        await this.persist(room);
      } catch (err) {
        // schedule() sees the write still owed and retries it on the next window.
        console.log(`room flush failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    await this.schedule(room, false, window);
    this.route(room, outbound);
  }

  /** The room sat empty past ROOM_IDLE_MS: forget it, so the code 404s and the free plan keeps no
   * storage for it. A socket that connected but never attached is closed, since its room is gone. */
  private async expire(): Promise<void> {
    logger.info(`room expired after ${ROOM_IDLE_MS}ms with nobody attached`);
    this.room = undefined;
    for (const ws of this.ctx.getWebSockets()) ws.close(1001, "Room expired");
    // deleteAll() leaves an alarm standing, and a later one would wake an empty instance for nothing.
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.alarmAt = null;
    this.alarmForFlush = false;
  }

  /** Writes the room and releases an alarm that was only waiting to flush, since this write covers it. */
  private async flush(room: Room): Promise<void> {
    await this.persist(room);
    if (this.alarmForFlush) await this.schedule(room, true);
  }

  /** Points the alarm at the earliest of a lazy write coming due and the room's next deadline.
   * Throttle, not debounce: an earlier alarm is left alone (it fires, finds little to do and
   * schedules again), since moving it on every message would cost a storage write each time.
   * `release` moves a flush-only alarm later, or deletes it, once a full write made it unneeded.
   * `expectWindow` books a flush that many ms out even with nothing unsaved yet. */
  private async schedule(room: Room, release = false, expectWindow: number | null = null): Promise<void> {
    const now = Date.now();
    const pending = room.unsavedChanges();
    const flushAt = pending.state || pending.gameState ? now + GAME_STATE_COALESCE_MS
      : pending.activity ? now + ACTIVITY_COALESCE_MS
      : expectWindow !== null ? now + expectWindow
      : null;
    const deadline = room.nextDeadline();
    const want = flushAt === null ? deadline : deadline === null ? flushAt : Math.min(flushAt, deadline);
    const current = await this.currentAlarm();
    if (current !== null && !release && (want === null || current <= want)) return;
    if (current === want) return;
    if (want === null) {
      // deleteAlarm() is a storage write op even with no alarm set; getAlarm() is only a read.
      await this.ctx.storage.deleteAlarm();
    } else {
      await this.ctx.storage.setAlarm(want);
    }
    this.alarmAt = want;
    this.alarmForFlush = want !== null && want === flushAt;
  }

  private async currentAlarm(): Promise<number | null> {
    if (this.alarmAt === undefined) this.alarmAt = await this.ctx.storage.getAlarm();
    return this.alarmAt;
  }

  /** Storage is the replay cache for a DO that gets evicted, while the in-memory room is what the
   * live sockets see. A failed write must not also cancel the broadcast: the room would keep
   * changing while every player stopped hearing about it. */
  private async flushBestEffort(room: Room): Promise<void> {
    // A rejected, rate-limited or no-op message changed nothing, so it costs no write.
    const changes = room.unsavedChanges();
    if (!changes.state && !changes.gameState) return;
    try {
      await this.flush(room);
    } catch (err) {
      console.log(`room flush failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async persist(room: Room): Promise<void> {
    // storage.put() structured-clones the value itself, so handing it the live state skips the
    // JSON round trip snapshot() would add on every write.
    // Marked before the put: it clones synchronously, so this is exactly what got written.
    const mark = room.saveMark();
    await this.ctx.storage.put("room", room.storageValue());
    room.markSaved(mark);
  }

  private connIdFor(ws: WebSocket): string | undefined {
    let connId = this.connIdOf.get(ws);
    if (connId === undefined) {
      connId = (ws.deserializeAttachment() as ConnAttachment | null)?.connId;
      if (connId) this.connIdOf.set(ws, connId);
    }
    return connId;
  }

  /** Resolves each Outbound's symbolic destination against the sockets hibernation actually woke
   * with (ctx.getWebSockets()) - never an in-memory connId->socket map, which eviction would
   * silently empty (design constraint 3). */
  private route(room: Room, outbound: Outbound[]): void {
    const byConnId = new Map<string, WebSocket>();
    for (const ws of this.ctx.getWebSockets()) {
      const connId = this.connIdFor(ws);
      if (connId) byConnId.set(connId, ws);
    }
    for (const o of outbound) {
      if (o.to === "close") {
        byConnId.get(o.connId)?.close(o.code, o.reason);
        continue;
      }
      const payload = JSON.stringify(o.msg);
      if (o.to === "all") {
        for (const connId of room.connIds()) byConnId.get(connId)?.send(payload);
      } else if (o.to === "controllers") {
        for (const connId of room.controllerConnIds()) byConnId.get(connId)?.send(payload);
      } else {
        byConnId.get(o.connId)?.send(payload);
      }
    }
  }
}
