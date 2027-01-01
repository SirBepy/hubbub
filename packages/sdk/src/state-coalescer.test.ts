import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStateCoalescer } from "./screen-authority.js";

describe("createStateCoalescer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const sent: [string, unknown][] = [];
    const c = createStateCoalescer((gameId, state) => sent.push([gameId, state]), 30);
    return { sent, c };
  }

  it("sends the first push at once and the newest held one when the window closes", () => {
    const { sent, c } = setup();
    c.push("g", 1);
    c.push("g", 2);
    c.push("g", 3);
    expect(sent).toEqual([["g", 1]]);
    vi.advanceTimersByTime(30);
    expect(sent).toEqual([["g", 1], ["g", 3]]);
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([["g", 1], ["g", 3]]);
  });

  it("keeps each held state paired with the private map it came with", () => {
    const sent: unknown[][] = [];
    const c = createStateCoalescer((...args) => sent.push(args), 30);
    c.push("g", 1, { p1: "a" });
    c.push("g", 2, { p1: "b" });
    c.push("g", 3, { p1: "c" });
    vi.advanceTimersByTime(30);
    expect(sent).toEqual([["g", 1, { p1: "a" }], ["g", 3, { p1: "c" }]]);
  });

  it("caps a sustained 60fps stream near one push per window", () => {
    const { sent, c } = setup();
    for (let i = 0; i < 60; i++) {
      c.push("g", i);
      vi.advanceTimersByTime(16);
    }
    vi.advanceTimersByTime(100);
    expect(sent.length).toBeLessThanOrEqual(34);
    expect(sent.at(-1)).toEqual(["g", 59]);
  });

  it("sends a new game's state at once and never the old game's held one", () => {
    const { sent, c } = setup();
    c.push("a", 1);
    c.push("a", 2);
    c.push("b", 1);
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([["a", 1], ["b", 1]]);
  });

  it("flush sends the held state without waiting", () => {
    const { sent, c } = setup();
    c.push("g", 1);
    c.push("g", 2);
    c.flush();
    expect(sent).toEqual([["g", 1], ["g", 2]]);
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([["g", 1], ["g", 2]]);
  });

  it("cancel drops the held state and lets the next push go at once", () => {
    const { sent, c } = setup();
    c.push("g", 1);
    c.push("g", 2);
    c.cancel();
    c.push("g", 3);
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([["g", 1], ["g", 3]]);
  });

  it("resend repeats the newest state without advancing anything", () => {
    const { sent, c } = setup();
    c.push("g", 1);
    vi.advanceTimersByTime(100);
    c.resend();
    expect(sent).toEqual([["g", 1], ["g", 1]]);
  });

  it("resend sends a held state once, as the newest, rather than twice", () => {
    const { sent, c } = setup();
    c.push("g", 1);
    c.push("g", 2);
    c.resend();
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([["g", 1], ["g", 2]]);
  });

  it("resend sends nothing after cancel or before any push", () => {
    const { sent, c } = setup();
    c.resend();
    c.push("g", 1);
    c.cancel();
    c.resend();
    expect(sent).toEqual([["g", 1]]);
  });
});
