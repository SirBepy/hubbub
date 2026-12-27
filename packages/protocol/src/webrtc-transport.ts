import { countsAsActivity, type ClientMessage, type ServerMessage } from "./messages.js";
import type { ClientTransport, ReconnectOptions } from "./transport.js";
import { WebSocketClientTransport } from "./transport.js";
import { classifyConnectionTier, type ConnectionTier, type StatsEntryLike } from "./ice-classify.js";
import { ACTIVITY_HEARTBEAT_MS, DEFAULT_STUN_URL } from "./constants.js";
import { MAX_BLOB_BYTES, MAX_MESSAGE_BYTES, jsonByteLength } from "./limits.js";
import { ACTION_LIMIT, KeyedLimiter, OFFER_LIMIT, type RateLimitConfig } from "./rate-limit.js";

export type TransportRole = "screen" | "controller";

export interface TierState {
  tier: ConnectionTier | null; // null = no peer link yet / still negotiating
  rttMs: number | null;
}

// Carried only inside the DataChannel payload - the relay/protocol wire schema never sees this,
// since the channel is a private hop between one controller and the screen (design constraint 2).
type ChannelWire = { k: "action"; payload: unknown } | { k: "ping"; id: number } | { k: "pong"; id: number };

type RtcSignalData =
  | { kind: "offer"; sdp: RTCSessionDescriptionInit }
  | { kind: "answer"; sdp: RTCSessionDescriptionInit }
  | { kind: "candidate"; candidate: RTCIceCandidateInit };

function isRtcSignalData(v: unknown): v is RtcSignalData {
  return !!v && typeof v === "object" && "kind" in v;
}

/** Only `action` ever crosses the DataChannel (design constraint 2) - everything else, including
 * rtcSignal itself, always stays on the WebSocket. */
export function isHotPathEligible(msg: ClientMessage): msg is Extract<ClientMessage, { t: "action" }> {
  return msg.t === "action";
}

/** A channel.send() can throw (e.g. the channel closing mid-send) - that must fall back to the
 * WebSocket per-message, never surface as an error to game code. */
export function trySendOverChannel(sendFn: () => void): boolean {
  try {
    sendFn();
    return true;
  } catch {
    return false;
  }
}

const PING_INTERVAL_MS = 2000;
// The far side pings every PING_INTERVAL_MS; this leaves room for a reconnect overlap and stops a
// phone from making the screen answer pings as fast as it can send them.
const PING_LIMIT: RateLimitConfig = { max: 10, windowMs: PING_INTERVAL_MS };

/** One WebRTC peer connection: a controller has exactly one (to the screen); the screen has one
 * per connected controller, keyed by playerId. Not unit-tested - it touches RTCPeerConnection,
 * which does not exist in the Node test environment (no `wrtc`/`node-webrtc` dependency here). */
class PeerLink {
  readonly pc: RTCPeerConnection;
  channel: RTCDataChannel | null = null;
  private tierState: TierState = { tier: null, rttMs: null };
  private readonly pendingPings = new Map<number, number>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private nextPingId = 1;

  constructor(
    stunUrl: string,
    private readonly onSignal: (data: RtcSignalData) => void,
    private readonly onAction: (payload: unknown) => void,
    private readonly onTierChange: (state: TierState) => void,
    /** Says whether one more inbound message of this kind is inside the peer's budget. */
    private readonly admit: (kind: "action" | "ping") => boolean = () => true,
  ) {
    this.pc = new RTCPeerConnection({ iceServers: stunUrl ? [{ urls: stunUrl }] : [] });
    this.pc.onicecandidate = (ev) => {
      if (ev.candidate) this.onSignal({ kind: "candidate", candidate: ev.candidate.toJSON() });
    };
    this.pc.ondatachannel = (ev) => this.bindChannel(ev.channel);
  }

  // Controller side only: it initiates, so it owns the channel and the offer.
  createOffer(): void {
    this.bindChannel(this.pc.createDataChannel("action"));
    this.pc
      .createOffer()
      .then((offer) => this.pc.setLocalDescription(offer))
      .then(() => {
        if (this.pc.localDescription) this.onSignal({ kind: "offer", sdp: this.pc.localDescription.toJSON() });
      })
      .catch(() => {});
  }

  async handleSignal(data: RtcSignalData): Promise<void> {
    if (data.kind === "offer") {
      await this.pc.setRemoteDescription(data.sdp);
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      if (this.pc.localDescription) this.onSignal({ kind: "answer", sdp: this.pc.localDescription.toJSON() });
    } else if (data.kind === "answer") {
      await this.pc.setRemoteDescription(data.sdp);
    } else {
      // A candidate that arrives before setRemoteDescription, or after the link died, is routine.
      try {
        await this.pc.addIceCandidate(data.candidate);
      } catch {
        /* stray/late candidate - ignore */
      }
    }
  }

  get channelOpen(): boolean {
    return this.channel?.readyState === "open";
  }

  send(payload: unknown): boolean {
    const channel = this.channel;
    if (!channel || channel.readyState !== "open") return false;
    return trySendOverChannel(() => channel.send(JSON.stringify({ k: "action", payload } satisfies ChannelWire)));
  }

  close(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    // Its onclose fires asynchronously, after a replacement link may already have reported a
    // tier; detached first so this dead link cannot overwrite that with "relay".
    if (this.channel) {
      this.channel.onopen = null;
      this.channel.onclose = null;
      this.channel.onmessage = null;
    }
    this.channel?.close();
    this.pc.close();
  }

  private bindChannel(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.onopen = () => {
      void this.refreshTier();
      this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
      this.ping();
    };
    channel.onclose = () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.tierState = { tier: "relay", rttMs: null };
      this.onTierChange(this.tierState);
    };
    channel.onmessage = (ev: MessageEvent) => {
      // Same cap the relay puts on a WebSocket frame; checked on the raw string so a huge
      // payload is never parsed on the TV's main thread. String length counts UTF-16 units, at
      // most the UTF-8 byte count, so this never drops what the relay would accept.
      if (typeof ev.data !== "string" || ev.data.length > MAX_MESSAGE_BYTES) return;
      let wire: ChannelWire;
      try {
        wire = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (wire?.k === "action") {
        // The relay refuses an action payload over this cap, so the direct link must too.
        const bytes = jsonByteLength(wire.payload);
        if (bytes === null || bytes > MAX_BLOB_BYTES) return;
        if (this.admit("action")) this.onAction(wire.payload);
      } else if (wire?.k === "ping") {
        if (this.admit("ping")) channel.send(JSON.stringify({ k: "pong", id: wire.id } satisfies ChannelWire));
      } else if (wire?.k === "pong") this.resolvePong(wire.id);
    };
  }

  private ping(): void {
    if (this.channel?.readyState !== "open") return;
    const id = this.nextPingId++;
    this.pendingPings.set(id, Date.now());
    this.channel.send(JSON.stringify({ k: "ping", id } satisfies ChannelWire));
  }

  private resolvePong(id: number): void {
    const sentAt = this.pendingPings.get(id);
    if (sentAt === undefined) return;
    this.pendingPings.delete(id);
    this.tierState = { ...this.tierState, rttMs: Date.now() - sentAt };
    this.onTierChange(this.tierState);
  }

  private async refreshTier(): Promise<void> {
    try {
      const report = await this.pc.getStats();
      // RTCStatsReport only exposes forEach, not values() - collect into an array for the
      // pure classifier, which just needs something iterable.
      const entries: StatsEntryLike[] = [];
      report.forEach((v) => entries.push(v as StatsEntryLike));
      const { tier } = classifyConnectionTier(entries);
      this.tierState = { ...this.tierState, tier };
      this.onTierChange(this.tierState);
    } catch {
      /* stats unavailable this tick - leave tier as last known */
    }
  }
}

/** Decorates WebSocketClientTransport with an opportunistic WebRTC DataChannel for `action`
 * messages only (design constraint 2/3). Game code and the SDK only ever see ClientTransport -
 * this class is the one place in the repo that knows WebRTC exists. */
export class WebRtcClientTransport implements ClientTransport {
  private readonly ws: WebSocketClientTransport;
  private readonly messageHandlers = new Set<(msg: ServerMessage) => void>();
  private readonly stunUrl: string;
  private readonly onTierChange: (state: TierState) => void;
  // controller: one link, to the screen. screen: one link per controller, keyed by playerId.
  private controllerLink: PeerLink | null = null;
  private readonly screenLinks = new Map<string, PeerLink>();
  // Screen only, keyed by playerId and kept on the transport rather than the link, so a fresh
  // offer (a new link) does not hand a flooding phone a fresh budget. A WS-relayed action is
  // limited by the relay; one over the DataChannel never touches the relay, so it is limited here.
  private readonly actionLimiter = new KeyedLimiter(ACTION_LIMIT);
  private readonly pingLimiter = new KeyedLimiter(PING_LIMIT);
  private readonly offerLimiter = new KeyedLimiter(OFFER_LIMIT);
  private wsUnsubMessage: () => void = () => {};
  // When this controller last sent the relay a message that resets its idle clock.
  private lastActivityAt = Number.NEGATIVE_INFINITY;

  constructor(
    url: string,
    private readonly role: TransportRole,
    opts: { stunUrl?: string; onTierChange?: (state: TierState) => void; reconnect?: ReconnectOptions | false } = {},
  ) {
    this.ws = new WebSocketClientTransport(url, { reconnect: opts.reconnect });
    this.stunUrl = opts.stunUrl ?? DEFAULT_STUN_URL;
    this.onTierChange = opts.onTierChange ?? (() => {});
  }

  async connect(): Promise<void> {
    await this.ws.connect();
    this.wsUnsubMessage = this.ws.onMessage((msg) => this.handleWsMessage(msg));
  }

  send(msg: ClientMessage): void {
    if (this.role === "controller" && isHotPathEligible(msg) && this.controllerLink?.channelOpen) {
      if (this.controllerLink.send(msg.payload)) {
        this.heartbeat();
        return;
      }
    }
    if (msg.t === "activity") {
      this.heartbeat();
      return;
    }
    if (this.role === "controller" && countsAsActivity(msg)) this.lastActivityAt = Date.now();
    this.ws.send(msg);
  }

  /** Tells the relay this phone is in use, unless the relay already heard something that counts
   * within ACTIVITY_HEARTBEAT_MS. Input only, never a timer: an untouched phone must go idle. */
  private heartbeat(): void {
    const now = Date.now();
    if (now - this.lastActivityAt < ACTIVITY_HEARTBEAT_MS) return;
    this.lastActivityAt = now;
    this.ws.send({ t: "activity" });
  }

  onMessage(handler: (msg: ServerMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onClose(handler: () => void): () => void {
    return this.ws.onClose(handler);
  }

  onReconnect(handler: () => void): () => void {
    return this.ws.onReconnect(handler);
  }

  close(): void {
    this.wsUnsubMessage();
    this.controllerLink?.close();
    for (const link of this.screenLinks.values()) link.close();
    this.screenLinks.clear();
    this.actionLimiter.clear();
    this.pingLimiter.clear();
    this.offerLimiter.clear();
    this.ws.close();
  }

  private dispatch(msg: ServerMessage): void {
    this.messageHandlers.forEach((h) => h(msg));
  }

  private handleWsMessage(msg: ServerMessage): void {
    if (msg.t === "rtcSignal") {
      void this.handleRtcSignal(msg);
      return; // signalling never reaches game/SDK code
    }
    if (msg.t === "joined" && this.role === "controller") {
      // Safe to start only once the relay has this connId's playerId registered (design
      // constraint 4) - "joined" is proof of that, since Room only replies after joinRoom.
      // Never let a WebRTC failure (no RTCPeerConnection, STUN unreachable, etc.) break the
      // base WS flow - this.dispatch(msg) below must always still run.
      // A second "joined" is a rejoin after a dropped socket: the screen replaces its link for
      // this player on the new offer, so the old one is dead either way.
      this.controllerLink?.close();
      this.controllerLink = null;
      try {
        this.startAsController();
      } catch {
        /* stays on the WebSocket - no DataChannel this session */
      }
    }
    this.dispatch(msg);
  }

  private startAsController(): void {
    const link = new PeerLink(
      this.stunUrl,
      (data) => this.ws.send({ t: "rtcSignal", data }),
      () => {}, // a controller's own channel never carries inbound `action` traffic
      (state) => this.onTierChange(state),
    );
    this.controllerLink = link;
    link.createOffer();
  }

  private async handleRtcSignal(msg: Extract<ServerMessage, { t: "rtcSignal" }>): Promise<void> {
    if (!isRtcSignalData(msg.data)) return;
    if (this.role === "controller") {
      try {
        await this.controllerLink?.handleSignal(msg.data);
      } catch {
        /* malformed/late signal - the channel just never opens for this peer */
      }
      return;
    }
    const playerId = msg.fromPlayerId;
    if (!playerId) return;
    // Each accepted offer tears down a peer connection and builds another: past the budget the
    // phone keeps whatever link it has, and a dropped one stays on the WebSocket.
    if (msg.data.kind === "offer" && !this.offerLimiter.allow(playerId, Date.now())) return;
    let link = this.screenLinks.get(playerId);
    try {
      // An offer only ever opens a session: from a player who already has a link it means that
      // phone reloaded or rejoined with a new peer connection, and the old pc cannot answer it.
      if (link && msg.data.kind === "offer") {
        link.close();
        this.screenLinks.delete(playerId);
        link = undefined;
      }
      if (!link) {
        link = new PeerLink(
          this.stunUrl,
          (data) => this.ws.send({ t: "rtcSignal", toPlayerId: playerId, data }),
          // now stamped on arrival at the screen (design blocker #4), same as a WS-relayed action.
          (payload) => this.dispatch({ t: "gameAction", playerId, payload, now: Date.now() }),
          (state) => this.onTierChange(state),
          (kind) => (kind === "action" ? this.actionLimiter : this.pingLimiter).allow(playerId, Date.now()),
        );
        this.screenLinks.set(playerId, link);
      }
      await link.handleSignal(msg.data);
    } catch {
      /* this one controller stays on the WebSocket - other peers/links are unaffected */
      // Only if it is still this player's link: a newer offer may have replaced it mid-await, and
      // the old, closed pc throwing must not take the new link down with it.
      if (link && this.screenLinks.get(playerId) === link) {
        link.close();
        this.screenLinks.delete(playerId);
      }
    }
  }
}
