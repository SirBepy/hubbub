// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

type Handler = (msg: any) => void;
class FakeTransport {
  sent: any[] = [];
  private messageHandlers: Handler[] = [];
  private reconnectHandlers: (() => void)[] = [];
  async connect() {}
  send(msg: any) {
    this.sent.push(msg);
  }
  onMessage(fn: Handler) {
    this.messageHandlers.push(fn);
    return () => {};
  }
  onReconnect(fn: () => void) {
    this.reconnectHandlers.push(fn);
    return () => {};
  }
  onClose() {
    return () => {};
  }
  closed = false;
  close() {
    this.closed = true;
  }
  emit(msg: any) {
    for (const h of this.messageHandlers) h(msg);
  }
  reconnect() {
    for (const h of this.reconnectHandlers) h();
  }
}
const harness: { last?: FakeTransport } = {};

vi.mock("@hubbub/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@hubbub/ui")>();
  return { ...actual, transitionView: vi.fn((fn: () => void) => fn()) };
});

vi.mock("@hubbub/protocol/webrtc", () => ({
  WebRtcClientTransport: vi.fn(function WebRtcClientTransport() {
    harness.last = new FakeTransport();
    return harness.last;
  }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("useRoomState reconnect", () => {
  it("rejoins with the slot's token and the player's current identity once the socket is back", async () => {
    const { useRoomState } = await import("./use-room-state");
    const first = { name: "Ann", colorId: 1, avatarId: "bear" };
    const { result, rerender } = renderHook(({ identity }) => useRoomState("ABCD", identity), {
      initialProps: { identity: first },
    });

    await act(async () => {
      await result.current.join();
    });
    const t = harness.last!;
    expect(t.sent).toEqual([{ t: "joinRoom", name: "Ann", colorId: 1, avatarId: "bear", token: undefined }]);

    act(() => t.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
    await waitFor(() => expect(result.current.status).toBe("in"));
    // The player picks a new name in settings after joining; a rejoin must keep that name.
    rerender({ identity: { name: "Annie", colorId: 1, avatarId: "bear" } });

    act(() => t.reconnect());
    expect(t.sent.at(-1)).toEqual({ t: "joinRoom", name: "Annie", colorId: 1, avatarId: "bear", token: "tok-1" });
  });

  it("marks the connection lost when the transport gives up, and Rejoin dials a fresh room connection", async () => {
    const webrtc = await import("@hubbub/protocol/webrtc");
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    const lost = harness.last!;
    act(() => lost.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
    await waitFor(() => expect(result.current.status).toBe("in"));
    expect(result.current.connectionLost).toBe(false);

    const opts = vi.mocked(webrtc.WebRtcClientTransport).mock.calls.at(-1)![2] as { reconnect?: { onGiveUp?: () => void } };
    act(() => opts.reconnect!.onGiveUp!());
    expect(result.current.connectionLost).toBe(true);
    expect(lost.closed).toBe(true);

    await act(async () => {
      await result.current.join();
    });
    // The lost card stays up until the room answers, so a press that goes nowhere cannot drop the
    // player onto an empty join screen.
    expect(result.current.connectionLost).toBe(true);
    expect(harness.last).not.toBe(lost);
    // The slot's token is presented again, so a room that is still there hands the seat back.
    expect(harness.last!.sent).toEqual([{ t: "joinRoom", name: "Ann", colorId: 1, avatarId: "bear", token: "tok-1" }]);
    act(() => harness.last!.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
    expect(result.current.connectionLost).toBe(false);
  });

  it("a Rejoin that connects, drops before the room answers and gives up leaves Rejoin pressable again", async () => {
    const webrtc = await import("@hubbub/protocol/webrtc");
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    act(() => harness.last!.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
    const first = vi.mocked(webrtc.WebRtcClientTransport).mock.calls.at(-1)![2] as { reconnect?: { onGiveUp?: () => void } };
    act(() => first.reconnect!.onGiveUp!());

    // Rejoin: the socket opens, but the room never answers `joined` before the transport gives up.
    await act(async () => {
      await result.current.join();
    });
    expect(result.current.status).toBe("joining");
    const second = vi.mocked(webrtc.WebRtcClientTransport).mock.calls.at(-1)![2] as { reconnect?: { onGiveUp?: () => void } };
    act(() => second.reconnect!.onGiveUp!());
    expect(result.current.connectionLost).toBe(true);
    // App.tsx passes `busy={status === "joining"}` to the lost card's Rejoin button.
    expect(result.current.status).not.toBe("joining");
  });

  it("a joined player whose transport gives up stays in the room, so the back trap still guards the lost card", async () => {
    const webrtc = await import("@hubbub/protocol/webrtc");
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    act(() => harness.last!.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
    expect(result.current.status).toBe("in");
    const opts = vi.mocked(webrtc.WebRtcClientTransport).mock.calls.at(-1)![2] as { reconnect?: { onGiveUp?: () => void } };
    act(() => opts.reconnect!.onGiveUp!());
    expect(result.current.connectionLost).toBe(true);
    // App.tsx arms useBackNavigation with `status === "in" || status === "joining"`.
    expect(result.current.status).toBe("in");
  });

  it("a Rejoin that cannot dial keeps the lost state and does not claim the room is gone", async () => {
    const webrtc = await import("@hubbub/protocol/webrtc");
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    const opts = vi.mocked(webrtc.WebRtcClientTransport).mock.calls.at(-1)![2] as { reconnect?: { onGiveUp?: () => void } };
    act(() => opts.reconnect!.onGiveUp!());
    expect(result.current.connectionLost).toBe(true);

    vi.mocked(webrtc.WebRtcClientTransport).mockImplementationOnce(function () {
      const offline = new FakeTransport();
      offline.connect = () => Promise.reject(new Error("offline"));
      harness.last = offline;
      return offline as any;
    });
    await act(async () => {
      await result.current.join();
    });
    expect(result.current.connectionLost).toBe(true);
    expect(result.current.error).not.toBe("Room not found");
  });

  it("stops for good when another tab takes the slot, so it cannot rejoin and take it back", async () => {
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    const t = harness.last!;
    act(() => t.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
    act(() => t.emit({ t: "error", code: "replaced", message: "You joined from another tab or device." }));
    expect(t.closed).toBe(true);
    expect(result.current.status).toBe("error");
    expect(localStorage.getItem("hubbub:token:ABCD")).toBe("tok-1");
  });

  it("still joins, takes its slot and leaves when storage throws", async () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    const spies = [
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked),
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked),
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked),
    ];
    try {
      const { useRoomState } = await import("./use-room-state");
      const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
      await act(async () => {
        await result.current.join();
      });
      const t = harness.last!;
      expect(t.sent).toEqual([{ t: "joinRoom", name: "Ann", colorId: 1, avatarId: "bear", token: undefined }]);
      act(() => t.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
      await waitFor(() => expect(result.current.status).toBe("in"));
      expect(() => act(() => result.current.leaveRoom())).not.toThrow();
      expect(result.current.status).toBe("idle");
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("rejoins with the slot's token after a socket drop even when storage throws", async () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    const spies = [
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked),
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked),
    ];
    try {
      const { useRoomState } = await import("./use-room-state");
      const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
      await act(async () => {
        await result.current.join();
      });
      const t = harness.last!;
      act(() => t.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
      await waitFor(() => expect(result.current.status).toBe("in"));
      act(() => t.reconnect());
      expect(t.sent.at(-1)).toEqual({ t: "joinRoom", name: "Ann", colorId: 1, avatarId: "bear", token: "tok-1" });
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("a retry after a join error closes the first socket instead of stacking a second", async () => {
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    const first = harness.last!;
    act(() => first.emit({ t: "error", code: "name_taken", message: "Pick another name" }));
    expect(result.current.status).toBe("error");

    await act(async () => {
      await result.current.join();
    });
    const second = harness.last!;
    expect(second).not.toBe(first);
    expect(first.closed).toBe(true);
    expect(second.closed).toBe(false);
  });

  it("closes a socket whose connect failed", async () => {
    const webrtc = await import("@hubbub/protocol/webrtc");
    const failing = new FakeTransport();
    failing.connect = () => Promise.reject(new Error("404"));
    vi.mocked(webrtc.WebRtcClientTransport).mockImplementationOnce(function () {
      return failing as any;
    });
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    expect(result.current.status).toBe("error");
    expect(failing.closed).toBe(true);
  });

  it("counts every setup_failed arrival, even a repeat of the same text, and a clear is not an arrival", async () => {
    const { useRoomState } = await import("./use-room-state");
    const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
    await act(async () => {
      await result.current.join();
    });
    const t = harness.last!;
    const why = "Besties needs at least 3 players; 2 are here.";
    act(() => t.emit({ t: "error", code: "setup_failed", message: why }));
    expect(result.current.configErrorSeq).toBe(1);
    act(() => result.current.setConfigError(""));
    expect(result.current.configErrorSeq).toBe(1);
    act(() => t.emit({ t: "error", code: "setup_failed", message: why }));
    expect(result.current.configErrorSeq).toBe(2);
    expect(result.current.configError).toBe(why);
  });

  it("a retry after an error stays pending until a new answer arrives; clearing the old error is not one", async () => {
    const { useRoomState } = await import("./use-room-state");
    const { useStartPending } = await import("./start-pending");
    // The App's wiring: the press clears the shown error and begins pending.
    const { result } = renderHook(() => {
      const room = useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" });
      const [pending, begin] = useStartPending(`lobby|${room.configErrorSeq}`);
      return { room, pending, begin };
    });
    await act(async () => {
      await result.current.room.join();
    });
    const t = harness.last!;
    const err = { t: "error", code: "setup_failed", message: "Alpha needs at least 3 players; 1 is here." };
    act(() => t.emit(err));
    act(() => {
      result.current.room.setConfigError("");
      result.current.begin();
    });
    expect(result.current.pending).toBe(true);
    act(() => t.emit(err));
    expect(result.current.pending).toBe(false);
  });

  describe("a refusal goes stale", () => {
    const person = (id: string, connected = true) => ({ id, name: id, colorId: 0, avatarId: "bear", connected });
    const state = (mode: string, players: ReturnType<typeof person>[]) => ({
      t: "roomState", players, hostId: "a", mode, currentGameId: mode === "in-game" ? "g" : null, cursorIndex: 0, games: [], suggestions: [], config: null,
    });
    async function refused(mode: "lobby" | "in-game") {
      const { useRoomState } = await import("./use-room-state");
      const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
      await act(async () => {
        await result.current.join();
      });
      const t = harness.last!;
      act(() => t.emit(state(mode, [person("a")])));
      act(() => t.emit({ t: "error", code: "setup_failed", message: "Alpha needs at least 3 players; 1 is here." }));
      expect(result.current.configError).not.toBe("");
      return { result, t };
    }

    it("clears when the head count changes inside the same phase, and not on a same-count tick", async () => {
      const { result, t } = await refused("lobby");
      act(() => t.emit(state("lobby", [person("a")])));
      expect(result.current.configError).not.toBe("");
      act(() => t.emit(state("lobby", [person("a"), person("b")])));
      expect(result.current.configError).toBe("");
    });

    it("counts a dropped connection as a head-count change", async () => {
      const { result, t } = await refused("lobby");
      act(() => t.emit(state("lobby", [person("a"), person("b", false)])));
      expect(result.current.configError).not.toBe("");
      act(() => t.emit(state("lobby", [person("a"), person("b", true)])));
      expect(result.current.configError).toBe("");
    });

    it("a refused rematch survives same-round gameState pushes", async () => {
      const { useRoomState } = await import("./use-room-state");
      const { result } = renderHook(() => useRoomState("ABCD", { name: "Ann", colorId: 1, avatarId: "bear" }));
      await act(async () => {
        await result.current.join();
      });
      const t = harness.last!;
      act(() => t.emit(state("in-game", [person("a")])));
      act(() => t.emit({ t: "gameState", gameId: "g", state: { n: 1 } }));
      act(() => t.emit({ t: "error", code: "setup_failed", message: "Alpha needs at least 3 players; 1 is here." }));
      act(() => t.emit({ t: "gameState", gameId: "g", state: { n: 2 } }));
      act(() => t.emit({ t: "gameState", gameId: "g", state: { n: 3 } }));
      expect(result.current.configError).not.toBe("");
    });

    it("a refusal clears when the host presses rematch again, from any surface, and a new refusal shows", async () => {
      const { result, t } = await refused("in-game");
      act(() => t.send({ t: "rematch" }));
      expect(result.current.configError).toBe("");
      expect(t.sent.at(-1)).toEqual({ t: "rematch" });
      act(() => t.emit({ t: "error", code: "setup_failed", message: "Still too few." }));
      expect(result.current.configError).toBe("Still too few.");
    });

    it("a refusal clears when a different game's state arrives", async () => {
      const { result, t } = await refused("in-game");
      act(() => t.emit({ t: "gameState", gameId: "other", state: { n: 1 } }));
      expect(result.current.configError).toBe("");
    });
  });

  it("leaving resets every per-room leftover, so the next room starts clean", async () => {
    const ui = await import("@hubbub/ui");
    const { useRoomState } = await import("./use-room-state");
    const identity = { name: "Ann", colorId: 1, avatarId: "bear" };
    const { result, rerender } = renderHook(({ code }) => useRoomState(code, identity), { initialProps: { code: "ABCD" } });
    await act(async () => {
      await result.current.join();
    });
    const t = harness.last!;
    const roomState = (mode: string) => ({ t: "roomState", players: [], hostId: null, mode, currentGameId: null, cursorIndex: 0, games: [], suggestions: [], config: null });
    act(() => t.emit({ t: "joined", playerId: "p1", token: "tok-1" }));
    act(() => t.emit(roomState("in-game")));
    act(() => t.emit({ t: "gameFailure", gameId: "ttt" }));
    act(() => t.emit({ t: "error", code: "setup_failed", message: "Deezer is down" }));
    act(() => result.current.setGameResult({ winnerId: null, isDraw: true }));
    act(() => result.current.leaveRoom());
    expect(result.current.failedGameId).toBeNull();
    expect(result.current.configError).toBe("");
    expect(result.current.gameResult).toBeNull();

    rerender({ code: "WXYZ" });
    await act(async () => {
      await result.current.join();
    });
    const next = harness.last!;
    act(() => next.emit({ t: "joined", playerId: "p2", token: "tok-2" }));
    vi.mocked(ui.transitionView).mockClear();
    // The new room's first state is a first paint, not a phase change from the old room's game.
    act(() => next.emit(roomState("lobby")));
    expect(ui.transitionView).not.toHaveBeenCalled();
  });
});
