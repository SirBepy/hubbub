import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { WebSocket as WsWebSocket, WebSocketServer } from "ws";
import { isHotPathEligible, trySendOverChannel, WebRtcClientTransport } from "./webrtc-transport.js";
import type { ClientMessage } from "./messages.js";
import { MAX_BLOB_BYTES, MAX_MESSAGE_BYTES } from "./limits.js";
import { ACTION_LIMIT, OFFER_LIMIT } from "./rate-limit.js";
import { ACTIVITY_HEARTBEAT_MS } from "./constants.js";

globalThis.WebSocket ??= WsWebSocket as unknown as typeof globalThis.WebSocket;

/** Just enough of RTCPeerConnection for the signalling paths: Node has none. */
class FakePeerConnection {
  static all: FakePeerConnection[] = [];
  closed = false;
  localDescription: { toJSON(): unknown } | null = null;
  onicecandidate: unknown = null;
  ondatachannel: unknown = null;
  constructor() {
    FakePeerConnection.all.push(this);
  }
  channel: { readyState: string; onclose: unknown; close(): void } | null = null;
  createDataChannel() {
    this.channel = { readyState: "connecting", onclose: null, close() {} };
    return this.channel;
  }
  async createOffer() {
    return { type: "offer", sdp: "o" };
  }
  async createAnswer() {
    return { type: "answer", sdp: "a" };
  }
  async setLocalDescription(d: unknown) {
    this.localDescription = { toJSON: () => d };
  }
  /** Set by a test to hold this pc's setRemoteDescription open until it rejects. */
  static hold: Promise<void> | null = null;
  async setRemoteDescription() {
    const held = FakePeerConnection.hold;
    FakePeerConnection.hold = null;
    if (held) await held;
  }
  async addIceCandidate() {}
  close() {
    this.closed = true;
  }
}

describe("WebRtcClientTransport peer links", () => {
  let wss: WebSocketServer;
  let server: Promise<WsWebSocket>;
  let url: string;
  const realPc = (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection;

  beforeEach(async () => {
    FakePeerConnection.all = [];
    (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection = FakePeerConnection;
    wss = new WebSocketServer({ port: 0 });
    await new Promise((r) => wss.on("listening", r));
    url = `ws://localhost:${(wss.address() as { port: number }).port}`;
    server = new Promise((r) => wss.once("connection", r));
  });
  afterEach(() => {
    (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection = realPc;
    wss.close();
  });

  const nextSignal = (ws: WsWebSocket) =>
    new Promise<any>((r) => ws.once("message", (raw) => r(JSON.parse(raw.toString()))));

  it("a controller tells the relay it is in use at most every ACTIVITY_HEARTBEAT_MS, and not right after a counted message", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const t = new WebRtcClientTransport(url, "controller", { stunUrl: "" });
    await t.connect();
    const ws = await server;
    const got: string[] = [];
    ws.on("message", (raw) => got.push(JSON.parse(raw.toString()).t));

    t.send({ t: "activity" });
    t.send({ t: "activity" });
    clock.mockReturnValue(1_000_000 + ACTIVITY_HEARTBEAT_MS);
    t.send({ t: "suggestGame", gameId: "g" });
    t.send({ t: "activity" });
    // Signalling is not activity, so it does not stand in for a heartbeat.
    t.send({ t: "rtcSignal", data: { kind: "candidate" } });
    clock.mockReturnValue(1_000_000 + 2 * ACTIVITY_HEARTBEAT_MS);
    t.send({ t: "activity" });
    await new Promise((r) => setTimeout(r, 50));

    expect(got).toEqual(["activity", "suggestGame", "rtcSignal", "activity"]);
    t.close();
    clock.mockRestore();
  });

  it("the screen replaces a player's link when that player offers again (a phone that reloaded or reconnected)", async () => {
    const t = new WebRtcClientTransport(url, "screen", { stunUrl: "" });
    await t.connect();
    const ws = await server;
    const offer = JSON.stringify({ t: "rtcSignal", fromPlayerId: "p1", data: { kind: "offer", sdp: { type: "offer", sdp: "o" } } });

    ws.send(offer);
    expect((await nextSignal(ws)).data.kind).toBe("answer");
    ws.send(offer);
    expect((await nextSignal(ws)).data.kind).toBe("answer");

    expect(FakePeerConnection.all).toHaveLength(2);
    expect(FakePeerConnection.all[0].closed).toBe(true);
    t.close();
  });

  it("an old offer failing after a newer one replaced its link leaves the newer link alive", async () => {
    const t = new WebRtcClientTransport(url, "screen", { stunUrl: "" });
    await t.connect();
    const ws = await server;
    const offer = JSON.stringify({ t: "rtcSignal", fromPlayerId: "p1", data: { kind: "offer", sdp: { type: "offer", sdp: "o" } } });

    let failFirst!: (e: Error) => void;
    FakePeerConnection.hold = new Promise<void>((_, reject) => (failFirst = reject));
    ws.send(offer);
    await new Promise((r) => setTimeout(r, 20));
    ws.send(offer);
    expect((await nextSignal(ws)).data.kind).toBe("answer");
    failFirst(new Error("pc closed")); // the first pc's await throws only now
    await new Promise((r) => setTimeout(r, 20));

    expect(FakePeerConnection.all).toHaveLength(2);
    expect(FakePeerConnection.all[1].closed).toBe(false);
    // A candidate for the live link must reach it, not spawn a third, offer-less pc.
    ws.send(JSON.stringify({ t: "rtcSignal", fromPlayerId: "p1", data: { kind: "candidate", candidate: {} } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(FakePeerConnection.all).toHaveLength(2);
    t.close();
  });

  /** Opens a screen-side link for `playerId` and hands back the fake channel its pc delivered. */
  async function screenChannel(ws: WsWebSocket, playerId: string) {
    ws.send(JSON.stringify({ t: "rtcSignal", fromPlayerId: playerId, data: { kind: "offer", sdp: { type: "offer", sdp: "o" } } }));
    await nextSignal(ws); // answer
    const channel = { readyState: "open", send() {}, close() {}, onmessage: null as null | ((ev: { data: string }) => void) };
    (FakePeerConnection.all.at(-1)!.ondatachannel as (ev: unknown) => void)({ channel });
    return (data: string) => channel.onmessage!({ data });
  }

  it("the screen holds each player's DataChannel actions to the relay's action budget", async () => {
    const t = new WebRtcClientTransport(url, "screen", { stunUrl: "" });
    const actions: Record<string, number> = {};
    t.onMessage((m) => { if (m.t === "gameAction") actions[m.playerId] = (actions[m.playerId] ?? 0) + 1; });
    await t.connect();
    const ws = await server;
    const p1 = await screenChannel(ws, "p1");
    const p2 = await screenChannel(ws, "p2");

    for (let i = 0; i < 200; i++) p1(JSON.stringify({ k: "action", payload: i }));
    for (let i = 0; i < 10; i++) p2(JSON.stringify({ k: "action", payload: i }));

    expect(actions.p1).toBe(ACTION_LIMIT.max);
    expect(actions.p2).toBe(10);
    t.close();
  });

  it("the screen drops a DataChannel message over the relay's message size cap unparsed", async () => {
    const t = new WebRtcClientTransport(url, "screen", { stunUrl: "" });
    let actions = 0;
    t.onMessage((m) => { if (m.t === "gameAction") actions++; });
    await t.connect();
    const ws = await server;
    const p1 = await screenChannel(ws, "p1");

    p1(JSON.stringify({ k: "action", payload: "x".repeat(MAX_MESSAGE_BYTES) }));
    p1(JSON.stringify({ k: "action", payload: "ok" }));
    expect(actions).toBe(1);
    t.close();
  });

  // The relay refuses an action payload over MAX_BLOB_BYTES; the direct link must not be the
  // way around that.
  it("the screen drops a DataChannel action whose payload is over the relay's payload cap", async () => {
    const t = new WebRtcClientTransport(url, "screen", { stunUrl: "" });
    let actions = 0;
    t.onMessage((m) => { if (m.t === "gameAction") actions++; });
    await t.connect();
    const ws = await server;
    const p1 = await screenChannel(ws, "p1");

    p1(JSON.stringify({ k: "action", payload: "x".repeat(MAX_BLOB_BYTES + 1) }));
    p1(JSON.stringify({ k: "action", payload: "ok" }));
    expect(actions).toBe(1);
    t.close();
  });

  it("an offer flood from one player cannot make the screen churn peer connections", async () => {
    const t = new WebRtcClientTransport(url, "screen", { stunUrl: "" });
    await t.connect();
    const ws = await server;
    const offer = (from: string) =>
      JSON.stringify({ t: "rtcSignal", fromPlayerId: from, data: { kind: "offer", sdp: { type: "offer", sdp: "o" } } });

    const answersTo: string[] = [];
    ws.on("message", (raw) => answersTo.push(JSON.parse(raw.toString()).toPlayerId));
    const answered = async (who: string, n: number) => {
      while (answersTo.filter((p) => p === who).length < n) await new Promise((r) => setTimeout(r, 5));
    };

    for (let i = 0; i < 30; i++) ws.send(offer("p1"));
    await answered("p1", OFFER_LIMIT.max);
    await new Promise((r) => setTimeout(r, 50)); // room for any offer past the budget to land
    expect(FakePeerConnection.all.length).toBe(OFFER_LIMIT.max);

    ws.send(offer("p2"));
    await answered("p2", 1);
    expect(FakePeerConnection.all.length).toBe(OFFER_LIMIT.max + 1);
    t.close();
  });

  it("the controller starts a fresh link on every joined, since a rejoin is a new peer to the screen", async () => {
    const t = new WebRtcClientTransport(url, "controller", { stunUrl: "" });
    await t.connect();
    const ws = await server;
    const joined = JSON.stringify({ t: "joined", playerId: "p1", token: "tok" });

    ws.send(joined);
    expect((await nextSignal(ws)).data.kind).toBe("offer");
    ws.send(joined);
    expect((await nextSignal(ws)).data.kind).toBe("offer");

    expect(FakePeerConnection.all).toHaveLength(2);
    expect(FakePeerConnection.all[0].closed).toBe(true);
    // The dead link's late channel close must not report "relay" over the new link's tier.
    expect(FakePeerConnection.all[0].channel?.onclose).toBeNull();
    t.close();
  });
});

describe("isHotPathEligible", () => {
  it("only `action` is eligible for the DataChannel", () => {
    expect(isHotPathEligible({ t: "action", payload: { x: 1 } })).toBe(true);
  });

  it("everything else, including rtcSignal itself, stays off the channel", () => {
    const nonHot: ClientMessage[] = [
      { t: "attachScreen" },
      { t: "joinRoom", name: "Ann", colorId: 0, avatarId: "🦊" },
      { t: "returnToLobby" },
      { t: "gameStatePush", gameId: "g", state: {} },
      { t: "rtcSignal", data: { kind: "offer", sdp: {} } },
    ];
    for (const msg of nonHot) expect(isHotPathEligible(msg)).toBe(false);
  });
});

describe("trySendOverChannel", () => {
  it("returns true when the send succeeds", () => {
    expect(trySendOverChannel(() => {})).toBe(true);
  });

  it("returns false, never throws, when the send throws (channel closing mid-send)", () => {
    expect(() => trySendOverChannel(() => { throw new Error("channel closed"); })).not.toThrow();
    expect(trySendOverChannel(() => { throw new Error("channel closed"); })).toBe(false);
  });
});
