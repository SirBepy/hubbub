// Shared by the App render tests. vi.mock factories are hoisted above static imports, so a test
// file reaches this module through `await import` inside its factory, never a top-level import.
type Handler = (msg: any) => void;

export class FakeTransport {
  private handlers: Handler[] = [];
  private reconnectHandlers: (() => void)[] = [];
  sent: any[] = [];
  async connect() {}
  onMessage(fn: Handler) {
    this.handlers.push(fn);
    return () => {
      this.handlers = this.handlers.filter((h) => h !== fn);
    };
  }
  onReconnect(fn: () => void) {
    this.reconnectHandlers.push(fn);
    return () => {
      this.reconnectHandlers = this.reconnectHandlers.filter((h) => h !== fn);
    };
  }
  send(msg: any) {
    this.sent.push(msg);
  }
  close() {}
  emit(msg: any) {
    for (const h of this.handlers) h(msg);
  }
  /** The socket dropped and reopened: the relay now sees a new, unattached connection. */
  reconnect() {
    for (const h of this.reconnectHandlers) h();
  }
}

export const harness: { last?: FakeTransport } = {};

/**
 * Creates a room and launches Tic-Tac-Toe, leaving the game pending: no `game` state has arrived.
 * A core game, never a sibling one: CI checks hubbub out alone, so the generated registry there
 * holds only ttt and uttt, and a sibling id renders the "game hit a problem" fallback instead.
 */
export function launchPendingGame(transport: FakeTransport) {
  transport.emit({ t: "roomCreated", code: "ABCD" });
  transport.emit({
    t: "roomState",
    players: [{ id: "p1", name: "Bepy", colorId: 0, avatarId: "bear", connected: true }],
    hostId: "p1",
    mode: "in-game",
    currentGameId: "ttt",
    cursorIndex: 0,
    games: [{ id: "ttt", name: "Tic-Tac-Toe", minPlayers: 1 }],
    suggestions: [],
    config: null,
    inputLegend: [],
  });
  transport.emit({
    t: "gameLaunch",
    gameId: "ttt",
    players: [{ id: "p1", name: "Bepy" }],
    setupData: null,
    now: Date.now(),
  });
}
