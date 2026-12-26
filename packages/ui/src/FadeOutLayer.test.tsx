// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { FADE_OUT_LAYER_MS, FadeOutLayer } from "./FadeOutLayer";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FadeOutLayer", () => {
  it("covers from its first frame, then fades out over the game instead of being cut", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <FadeOutLayer show>
        <span>Loading</span>
      </FadeOutLayer>,
    );
    const layer = screen.getByText("Loading").parentElement!;
    expect(layer.style.opacity).toBe("1");
    expect(layer.style.transition).toContain("opacity");

    rerender(
      <FadeOutLayer show={false}>
        <span>Loading</span>
      </FadeOutLayer>,
    );
    expect(screen.getByText("Loading").parentElement!.style.opacity).toBe("0");
    expect(screen.getByText("Loading").parentElement!.style.pointerEvents).toBe("none");
    act(() => vi.advanceTimersByTime(FADE_OUT_LAYER_MS));
    expect(screen.queryByText("Loading")).toBeNull();
  });
});
