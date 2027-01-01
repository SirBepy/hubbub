// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { usePendingPress } from "./use-pending-press.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePendingPress", () => {
  it("is pending at once and settles when the key moves", () => {
    const { result, rerender } = renderHook(({ k }) => usePendingPress(k, 1000), { initialProps: { k: "a" } });
    expect(result.current[0]).toBe(false);
    act(() => result.current[1]());
    expect(result.current[0]).toBe(true);
    rerender({ k: "b" });
    expect(result.current[0]).toBe(false);
  });

  it("frees itself after maxMs and not a tick before", () => {
    const { result } = renderHook(() => usePendingPress("a", 1000));
    act(() => result.current[1]());
    act(() => void vi.advanceTimersByTime(999));
    expect(result.current[0]).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current[0]).toBe(false);
  });

  it("each caller's cap is its own", () => {
    const short = renderHook(() => usePendingPress("a", 100));
    const long = renderHook(() => usePendingPress("a", 5000));
    act(() => {
      short.result.current[1]();
      long.result.current[1]();
    });
    act(() => void vi.advanceTimersByTime(100));
    expect(short.result.current[0]).toBe(false);
    expect(long.result.current[0]).toBe(true);
  });
});
