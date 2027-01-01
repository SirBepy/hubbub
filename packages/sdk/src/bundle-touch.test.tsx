// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_HEARTBEAT_MS } from "@hubbub/protocol";
import { defineGameBundle } from "./bundle.js";
import { reportTouches } from "./touch-report.js";
import { usePlatform } from "./platform.js";

afterEach(() => vi.restoreAllMocks());

describe("reportTouches", () => {
  it("reports one touch per window, counts keys too, and stops when told to", () => {
    let clock = 1_000;
    const report = vi.fn();
    const stop = reportTouches(window, report, () => clock);

    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new Event("keydown"));
    expect(report).toHaveBeenCalledTimes(1);

    clock += ACTIVITY_HEARTBEAT_MS - 1;
    window.dispatchEvent(new Event("keydown"));
    expect(report).toHaveBeenCalledTimes(1);

    clock += 1;
    window.dispatchEvent(new Event("pointerdown"));
    expect(report).toHaveBeenCalledTimes(2);

    stop();
    clock += ACTIVITY_HEARTBEAT_MS;
    window.dispatchEvent(new Event("pointerdown"));
    expect(report).toHaveBeenCalledTimes(2);
  });
});

describe("defineGameBundle touch reports", () => {
  function attach(role: "controller" | "screen") {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const bundle = defineGameBundle({
      logic: {} as never,
      Screen: () => null,
      Controller: () => {
        const p = usePlatform();
        return <button onClick={p.rematch}>again</button>;
      },
    });
    const channel = new MessageChannel();
    const seen: { t: string }[] = [];
    channel.port1.onmessage = (e) => seen.push(e.data);
    bundle.attach({ root, port: channel.port2, role });
    const touched = () => seen.filter((m) => m.t === "touched");
    const settle = () => new Promise((r) => setTimeout(r, 30));
    return { channel, root, seen, touched, settle };
  }

  it("sends nothing on a tap until the shell has asked, so a shell that cannot read it never sees one", async () => {
    const { channel, touched, settle } = attach("controller");
    window.dispatchEvent(new Event("pointerdown"));
    await settle();
    expect(touched()).toEqual([]);
    channel.port1.close();
  });

  it("sends one touched per heartbeat window once asked, and carries no payload", async () => {
    let clock = 5_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const { channel, touched, settle } = attach("controller");
    channel.port1.postMessage({ t: "watchTouch" });
    channel.port1.postMessage({ t: "watchTouch" }); // asking twice must not double the listener
    await settle();

    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new Event("keydown"));
    await settle();
    expect(touched()).toEqual([{ t: "touched" }]);

    clock += ACTIVITY_HEARTBEAT_MS;
    window.dispatchEvent(new Event("pointerdown"));
    await settle();
    expect(touched()).toHaveLength(2);
    channel.port1.close();
  });

  it("a screen-role frame never reports touches, even when asked", async () => {
    const { channel, touched, settle } = attach("screen");
    channel.port1.postMessage({ t: "watchTouch" });
    await settle();
    window.dispatchEvent(new Event("pointerdown"));
    await settle();
    expect(touched()).toEqual([]);
    channel.port1.close();
  });

  it("an unknown shell message is dropped and the frame keeps working", async () => {
    const { channel, root, seen, settle } = attach("controller");
    channel.port1.postMessage({ t: "from-a-newer-shell", anything: 1 });
    channel.port1.postMessage({ t: "platform", isHost: true });
    channel.port1.postMessage({ t: "state", state: {}, playerId: "p1" });
    await vi.waitFor(() => expect(root.querySelector("button")).not.toBeNull());
    root.querySelector("button")!.click();
    await vi.waitFor(() => expect(seen).toContainEqual({ t: "platform", action: "rematch" }));
    expect(seen.some((m) => m.t === "error")).toBe(false);
    await settle();
    channel.port1.close();
  });
});
