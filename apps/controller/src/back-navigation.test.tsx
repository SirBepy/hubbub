// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { backStep, useBackNavigation, type PhoneView } from "./back-navigation";

afterEach(cleanup);

/** jsdom fires popstate asynchronously after history.back(), like a real back press. Waits for
 * that popstate rather than a fixed delay, which raced on a loaded machine. */
async function pressBack() {
  await act(async () => {
    const landed = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    history.back();
    await landed;
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("backStep", () => {
  const base = { settingsOpen: false, phoneView: null as PhoneView, configuringAsHost: false };

  it("undoes the topmost screen first and is null on the base screen", () => {
    expect(backStep(base)).toBeNull();
    expect(backStep({ ...base, settingsOpen: true, phoneView: "menu" })).toEqual({ kind: "closeSettings" });
    expect(backStep({ ...base, phoneView: "menu" })).toEqual({ kind: "view", to: null });
    expect(backStep({ ...base, phoneView: "search" })).toEqual({ kind: "view", to: null });
    expect(backStep({ ...base, phoneView: "share" })).toEqual({ kind: "view", to: "menu" });
    expect(backStep({ ...base, phoneView: "removePlayer" })).toEqual({ kind: "view", to: "menu" });
    expect(backStep({ ...base, configuringAsHost: true })).toEqual({ kind: "cancelConfig" });
  });
});

/** A room stand-in: a base screen ("game") with the menu tree on top, wired like App is. */
function Room() {
  const [view, setView] = useState<PhoneView>(null);
  const step = backStep({ settingsOpen: false, phoneView: view, configuringAsHost: false });
  useBackNavigation(true, step?.kind === "view" ? () => setView(step.to) : null);
  return (
    <div>
      <span data-testid="view">{view ?? "game"}</span>
      <button onClick={() => setView("menu")}>menu</button>
      <button onClick={() => setView("about")}>about</button>
    </div>
  );
}

describe("useBackNavigation in a room", () => {
  it("steps back through the screens and stops at the game, never running out of history", async () => {
    const start = history.length;
    render(<Room />);
    expect(history.length).toBe(start + 1);

    act(() => screen.getByText("menu").click());
    act(() => screen.getByText("about").click());
    expect(screen.getByTestId("view").textContent).toBe("about");

    await pressBack();
    expect(screen.getByTestId("view").textContent).toBe("menu");
    await pressBack();
    expect(screen.getByTestId("view").textContent).toBe("game");

    // On the game itself, back keeps absorbing: the trap entry is re-armed every time.
    const before = location.href;
    for (let i = 0; i < 3; i++) {
      await pressBack();
      expect(screen.getByTestId("view").textContent).toBe("game");
    }
    expect(location.href).toBe(before);
    const pushed = vi.spyOn(history, "pushState");
    await pressBack();
    expect(pushed).toHaveBeenCalledTimes(1);
    pushed.mockRestore();
  });
});

function Overlay() {
  const [open, setOpen] = useState(false);
  useBackNavigation(false, open ? () => setOpen(false) : null);
  return (
    <div>
      <span data-testid="open">{String(open)}</span>
      <button onClick={() => setOpen(true)}>open</button>
      <button onClick={() => setOpen(false)}>close</button>
    </div>
  );
}

describe("useBackNavigation outside a room", () => {
  it("closes an open overlay on back, and leaves no stray entry when the overlay closes itself", async () => {
    const start = history.length;
    const startIndex = history.state;
    render(<Overlay />);
    expect(history.length).toBe(start);

    act(() => screen.getByText("open").click());
    expect(history.length).toBe(start + 1);
    await pressBack();
    expect(screen.getByTestId("open").textContent).toBe("false");

    act(() => screen.getByText("open").click());
    act(() => screen.getByText("close").click());
    await waitFor(() => expect(history.state).toEqual(startIndex));
    // Nothing armed any more: a back press is not ours.
    expect(screen.getByTestId("open").textContent).toBe("false");
  });
});

describe("useBackNavigation toggled inside one tick", () => {
  const closed = vi.fn();
  function Toggle({ on }: { on: boolean }) {
    useBackNavigation(false, on ? closed : null);
    return null;
  }

  it("ends with exactly one trap entry and catches the next back", async () => {
    const start = history.length;
    const view = render(<Toggle on={false} />);
    act(() => view.rerender(<Toggle on />));
    expect(history.length).toBe(start + 1);

    // off then on with no await in between: the queued history.back() has not landed yet.
    const landed = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    act(() => view.rerender(<Toggle on={false} />));
    act(() => view.rerender(<Toggle on />));
    await act(async () => {
      await landed;
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(history.length).toBe(start + 1);

    await pressBack();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
