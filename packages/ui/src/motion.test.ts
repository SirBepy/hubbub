// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { prefersReducedMotion, useCountUp, useInjectedStyles, usePresence, useSettled, vibrate } from "./motion";

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
});

describe("vibrate", () => {
  it("is a no-op where the Vibration API is missing", () => {
    expect("vibrate" in navigator).toBe(false);
    expect(() => vibrate(12)).not.toThrow();
  });

  it("passes the pattern through where the API exists", () => {
    const spy = vi.fn();
    vi.stubGlobal("navigator", { vibrate: spy });
    vibrate([10, 20]);
    expect(spy).toHaveBeenCalledWith([10, 20]);
  });
});

describe("prefersReducedMotion", () => {
  it("is false when matchMedia does not exist", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
  });

  it("reads the reduce query", () => {
    const query = vi.fn().mockReturnValue({ matches: true });
    vi.stubGlobal("matchMedia", query);
    expect(prefersReducedMotion()).toBe(true);
    expect(query).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  });
});

describe("useInjectedStyles", () => {
  it("appends one style tag per id across remounts", () => {
    renderHook(() => useInjectedStyles("motion-a", ".a{}")).unmount();
    renderHook(() => useInjectedStyles("motion-a", ".a{}"));
    renderHook(() => useInjectedStyles("motion-b", ".b{}"));
    const tags = document.head.querySelectorAll("style");
    expect(Array.from(tags).map((t) => [t.id, t.textContent])).toEqual([
      ["motion-a", ".a{}"],
      ["motion-b", ".b{}"],
    ]);
  });
});

describe("useCountUp", () => {
  afterEach(() => vi.useRealTimers());
  const fakeClock = () => vi.useFakeTimers({ toFake: ["Date", "requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });

  it("counts a growing total up from the old one, never back through 0", () => {
    fakeClock();
    const { result, rerender } = renderHook(({ to }) => useCountUp(to, 400), { initialProps: { to: 100 } });
    act(() => vi.advanceTimersByTime(500));
    expect(result.current).toBe(100);

    rerender({ to: 150 });
    const seen: number[] = [];
    for (let i = 0; i < 30; i++) {
      act(() => vi.advanceTimersByTime(16));
      seen.push(result.current);
    }
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(100);
    expect(seen.at(-1)).toBe(150);
  });

  it("jumps straight to the target under reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const { result } = renderHook(() => useCountUp(80, 400));
    expect(result.current).toBe(80);
  });
});

describe("usePresence", () => {
  afterEach(() => vi.useRealTimers());

  it("keeps the node mounted, hidden, for the exit time before unmounting it", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 200, false), { initialProps: { open: true } });
    expect(result.current).toEqual({ mounted: true, shown: true });
    rerender({ open: false });
    expect(result.current).toEqual({ mounted: true, shown: false });
    act(() => vi.advanceTimersByTime(199));
    expect(result.current.mounted).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.mounted).toBe(false);
  });

  it("with enter, mounts hidden and shows one frame later so the enter transition has a start", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 200), { initialProps: { open: false } });
    expect(result.current).toEqual({ mounted: false, shown: false });
    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, shown: false });
    act(() => vi.advanceTimersByTime(20));
    expect(result.current).toEqual({ mounted: true, shown: true });
  });

  it("reopening mid-exit cancels the unmount", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 200, false), { initialProps: { open: true } });
    rerender({ open: false });
    act(() => vi.advanceTimersByTime(100));
    rerender({ open: true });
    act(() => vi.advanceTimersByTime(300));
    expect(result.current).toEqual({ mounted: true, shown: true });
  });
});

describe("useSettled", () => {
  afterEach(() => vi.useRealTimers());

  it("flips true after the delay and resets when the key changes", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ k }) => useSettled(k, 200), { initialProps: { k: 1 } });
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toBe(true);
    rerender({ k: 2 });
    expect(result.current).toBe(false);
  });
});
