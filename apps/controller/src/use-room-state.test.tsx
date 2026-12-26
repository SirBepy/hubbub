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
});
