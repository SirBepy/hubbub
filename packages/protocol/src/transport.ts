import {
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
} from "./messages.js";

// The client transport boundary. WebSocket is the first implementation;
// a future WebRTC DataChannel impl plugs in behind this same interface.
// Game/app code must depend on ClientTransport, never a concrete class.
export interface ClientTransport {
  connect(): Promise<void>;
  send(msg: ClientMessage): void;
  onMessage(handler: (msg: ServerMessage) => void): () => void; // returns unsubscribe
  /** Fires each time the live socket drops, including one that will be reopened. */
  onClose(handler: () => void): () => void;
  /** Fires once a dropped socket is open again. The relay sees a brand-new connection, so this
   * is where a client re-presents its token (joinRoom / attachScreen) to reclaim its slot. */
  onReconnect(handler: () => void): () => void;
  close(): void;
}

export interface ReconnectOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** A retry still CONNECTING after this long is abandoned for the next one. A phone that just
   * switched networks can sit on a SYN for a minute, and Windows takes ~2s per refused port. */
  attemptTimeoutMs?: number;
  /** A drop that keeps failing for this long is no longer a blip: the room or the network is
   * gone, so the transport stops dialling and calls `onGiveUp` once. Measured from the drop and
   * reset by the relay's first reply: a socket that reopens and drops without the relay ever
   * answering counts as one continuous outage, but any reply starts the clock over. */
  giveUpAfterMs?: number;
  /** Fires at most once, after the transport has stopped retrying. Its owner decides what a dead
   * connection means (a phone offers Rejoin, the TV opens a fresh room). */
  onGiveUp?: () => void;
}

type ReconnectConfig = Required<Omit<ReconnectOptions, "onGiveUp">> & Pick<ReconnectOptions, "onGiveUp">;

// First retry is quick (a WiFi blip is usually over in well under a second); the cap keeps a
// phone whose room is gone from spending the relay's per-IP join budget (JOIN_LIMIT_PER_IP in
// packages/relay/src/http-gate.ts) on retries.
const DEFAULT_RECONNECT = { baseDelayMs: 500, maxDelayMs: 8_000, attemptTimeoutMs: 5_000, giveUpAfterMs: 150_000 };

// Uses the global WHATWG WebSocket, so this module bundles cleanly for the browser with no
// Node-only deps. Node only exposes it globally from 22, which is why the test polyfills it
// rather than the repo raising its Node floor for browser-only code.
export class WebSocketClientTransport implements ClientTransport {
  private ws?: WebSocket;
  private messageHandlers = new Set<(msg: ServerMessage) => void>();
  private closeHandlers = new Set<() => void>();
  private reconnectHandlers = new Set<() => void>();
  private readonly reconnect: ReconnectConfig | null;
  private closedByCaller = false;
  private gaveUp = false;
  private outageTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private url: string, opts: { reconnect?: ReconnectOptions | false } = {}) {
    this.reconnect = opts.reconnect === false ? null : { ...DEFAULT_RECONNECT, ...opts.reconnect };
  }

  /** Resolves on the first open and rejects if that first attempt fails: an unknown room code
   * fails the handshake itself, and retrying that would only spin. Only a socket that has opened
   * once is reopened after a drop. */
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = this.open();
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (e) => reject(e));
    });
  }

  private open(): WebSocket {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    let opened = false;
    ws.addEventListener("open", () => {
      opened = true;
      if (this.attempt > 0) this.reconnectHandlers.forEach((h) => h());
    });
    let down = false;
    const onDown = () => {
      if (this.ws !== ws || down) return;
      down = true;
      if (opened) this.closeHandlers.forEach((h) => h());
      // A retry that never opened keeps backing off; the very first attempt is connect()'s to report.
      if (this.closedByCaller || this.gaveUp || !this.reconnect || !(opened || this.attempt > 0)) return;
      this.startOutageClock(this.reconnect);
      this.scheduleRetry(this.reconnect);
    };
    ws.addEventListener("close", onDown);
    // Node's built-in (undici) WebSocket fires only `error` for a refused connection and stays
    // CONNECTING, with no `close` ever following. A browser fires both; `down` dedupes them.
    ws.addEventListener("error", () => {
      if (!opened) onDown();
    });
    ws.addEventListener("message", (ev: MessageEvent) => {
      // Backoff resets on the relay's first reply, not on open: a server that accepts and then
      // drops every socket would otherwise be redialled, and rejoined, several times a second.
      this.attempt = 0;
      this.clearOutageClock();
      const msg = parseServerMessage(String(ev.data));
      this.messageHandlers.forEach((h) => h(msg));
    });
    return ws;
  }

  private startOutageClock(cfg: ReconnectConfig): void {
    if (this.outageTimer) return;
    this.outageTimer = setTimeout(() => {
      this.outageTimer = null;
      if (this.closedByCaller || this.gaveUp) return;
      this.gaveUp = true;
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      // A retry still CONNECTING would otherwise finish dialling; its close event is ignored above.
      this.ws?.close();
      cfg.onGiveUp?.();
    }, cfg.giveUpAfterMs);
  }

  private clearOutageClock(): void {
    if (this.outageTimer) clearTimeout(this.outageTimer);
    this.outageTimer = null;
  }

  private scheduleRetry(cfg: ReconnectConfig): void {
    const exp = Math.min(cfg.maxDelayMs, cfg.baseDelayMs * 2 ** this.attempt);
    this.attempt++;
    // Jitter spreads a whole room's phones out after a shared outage (one relay restart drops
    // them all at once), so they don't land on the per-IP join limiter in the same instant.
    const delay = exp / 2 + Math.random() * (exp / 2);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.closedByCaller || this.gaveUp) return;
      const ws = this.open();
      // close() on a CONNECTING socket fires its close event, which schedules the next retry.
      const giveUp = setTimeout(() => {
        if (ws.readyState === WebSocket.CONNECTING) ws.close();
      }, cfg.attemptTimeoutMs);
      ws.addEventListener("open", () => clearTimeout(giveUp));
      ws.addEventListener("close", () => clearTimeout(giveUp));
    }, delay);
  }

  /** Dropped while no socket is open (mid-reconnect): a browser WebSocket throws on a send while
   * CONNECTING, and a message for a connection the relay has not seen yet has nowhere to go. */
  send(msg: ClientMessage): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  onMessage(handler: (msg: ServerMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  onReconnect(handler: () => void): () => void {
    this.reconnectHandlers.add(handler);
    return () => this.reconnectHandlers.delete(handler);
  }

  close(): void {
    this.closedByCaller = true;
    this.clearOutageClock();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.ws?.close();
  }
}
