// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { transitionView } from "./transition";

// ui has no @types/node; vitest still runs under Node, so reach its process through globalThis.
const nodeProcess = (globalThis as unknown as { process: { on(e: string, f: () => void): void; off(e: string, f: () => void): void } }).process;

type FakeTransition = { ready: Promise<void>; finished: Promise<void>; updateCallbackDone: Promise<void> };

afterEach(() => {
  vi.unstubAllGlobals();
  delete (document as { startViewTransition?: unknown }).startViewTransition;
});

describe("transitionView", () => {
  it("applies the update directly where the API is missing", () => {
    const update = vi.fn();
    transitionView(update);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("swallows the rejection a skipped transition raises, so the TV logs no uncaught error", async () => {
    const skipped = () => Promise.reject(new DOMException("Transition was skipped", "AbortError"));
    let made: FakeTransition | null = null;
    (document as unknown as { startViewTransition: (cb: () => void) => FakeTransition }).startViewTransition = (cb) => {
      cb();
      made = { ready: skipped(), finished: skipped(), updateCallbackDone: skipped() };
      return made;
    };
    const unhandled = vi.fn();
    nodeProcess.on("unhandledRejection", unhandled);
    const update = vi.fn();
    transitionView(update);
    await new Promise((r) => setTimeout(r, 0));
    nodeProcess.off("unhandledRejection", unhandled);
    expect(update).toHaveBeenCalledTimes(1);
    expect(made).not.toBeNull();
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("still transitions under reduced motion: the CSS turns the root swap into a crossfade", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const start = vi.fn((cb: () => void) => {
      cb();
      const ok = Promise.resolve();
      return { ready: ok, finished: ok, updateCallbackDone: ok };
    });
    (document as unknown as { startViewTransition: typeof start }).startViewTransition = start;
    const update = vi.fn();
    transitionView(update);
    expect(start).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });
});
