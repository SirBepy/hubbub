// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { sfx } from "@hubbub/sdk/sfx";
import { TVSettings } from "./TVSettings";

beforeEach(() => {
  localStorage.clear();
  sfx.setMuted(false);
  sfx.setVolume(1);
  vi.spyOn(sfx, "unlock").mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const gear = () => screen.getByRole("button", { name: "Settings" });
const slider = () => screen.getByRole("slider", { name: "Volume" }) as HTMLInputElement;

describe("TVSettings closed", () => {
  it("shows a quiet Settings button and none of the old 'Click for sound' nag", () => {
    render(<TVSettings />);
    expect(gear()).toBeTruthy();
    expect(screen.queryByText(/click for sound/i)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps a 44px minimum hit area", () => {
    render(<TVSettings />);
    expect(gear().style.minWidth).toBe("44px");
    expect(gear().style.minHeight).toBe("44px");
  });

  it("sizes its glyphs through style, never a var() in the svg's width/height attributes", () => {
    // An engine that cannot parse a var() size attribute draws the svg at its default size: the
    // oversized-gear bug. jsdom has no layout, so the attribute itself is what can be checked.
    render(<TVSettings />);
    fireEvent.click(gear());
    const svgs = [gear(), screen.getByRole("button", { name: "Mute" })].map((b) => b.querySelector("svg")!);
    for (const svg of svgs) {
      expect(svg.getAttribute("width") ?? "").not.toContain("var(");
      expect(svg.getAttribute("height") ?? "").not.toContain("var(");
      expect(svg.style.width).toContain("var(--u)");
      expect(svg.style.height).toContain("var(--u)");
    }
  });

  it("shows no nag while nothing has unlocked the audio context yet", () => {
    // jsdom has no AudioContext, so the engine is genuinely locked here.
    expect(sfx.unlocked).toBe(false);
    render(<TVSettings />);
    expect(screen.queryByText(/click|sound|unmute/i)).toBeNull();
  });
});

describe("TVSettings open and close", () => {
  it("opens on click, closes on a second click, and exposes the state to assistive tech", () => {
    render(<TVSettings />);
    expect(gear().getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(gear());
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(gear().getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(gear());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape and hands focus back to the button", () => {
    render(<TVSettings />);
    fireEvent.click(gear());
    fireEvent.keyDown(slider(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(gear());
  });

  it("closes on a press outside, but not on a press inside the panel", () => {
    render(<TVSettings />);
    fireEvent.click(gear());

    fireEvent.pointerDown(slider());
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("counts opening the panel as an unlock gesture", () => {
    render(<TVSettings />);
    fireEvent.click(gear());
    expect(sfx.unlock).toHaveBeenCalled();
  });
});

describe("TVSettings volume row", () => {
  it("renders the slider at the engine's current volume, 0 to 100", () => {
    sfx.setVolume(0.4);
    render(<TVSettings />);
    fireEvent.click(gear());
    expect(slider().type).toBe("range");
    expect(slider().min).toBe("0");
    expect(slider().max).toBe("100");
    expect(slider().value).toBe("40");
  });

  it("calls the engine's setter live as the slider moves", () => {
    const setVolume = vi.spyOn(sfx, "setVolume");
    render(<TVSettings />);
    fireEvent.click(gear());

    fireEvent.change(slider(), { target: { value: "35" } });
    expect(setVolume).toHaveBeenLastCalledWith(0.35);
    expect(sfx.volume).toBe(0.35);
    expect(slider().value).toBe("35");
  });

  it("plays one short blip on release, not per drag step", () => {
    const play = vi.spyOn(sfx, "play");
    render(<TVSettings />);
    fireEvent.click(gear());

    fireEvent.change(slider(), { target: { value: "20" } });
    fireEvent.change(slider(), { target: { value: "30" } });
    expect(play).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider());
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith("pop");
  });

  it("blips on an arrow-key release too, but not on Tab", () => {
    const play = vi.spyOn(sfx, "play");
    render(<TVSettings />);
    fireEvent.click(gear());

    fireEvent.keyUp(slider(), { key: "Tab" });
    expect(play).not.toHaveBeenCalled();
    fireEvent.keyUp(slider(), { key: "ArrowRight" });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("toggles mute from the speaker button and shows the muted state", () => {
    render(<TVSettings />);
    fireEvent.click(gear());

    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(sfx.muted).toBe(true);
    expect(screen.getByText("Muted")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(sfx.muted).toBe(false);
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("moving the slider while muted un-mutes, so the control never looks dead", () => {
    sfx.setMuted(true);
    render(<TVSettings />);
    fireEvent.click(gear());

    fireEvent.change(slider(), { target: { value: "50" } });
    expect(sfx.muted).toBe(false);
    expect(sfx.volume).toBe(0.5);
  });

  it("un-muting from a slider dragged to zero restores an audible volume", () => {
    sfx.setVolume(0);
    render(<TVSettings />);
    fireEvent.click(gear());

    fireEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(sfx.volume).toBeGreaterThan(0);
  });
});

describe("TVSettings toggle rows", () => {
  it("renders no switch unless a toggle is passed", () => {
    render(<TVSettings />);
    fireEvent.click(gear());
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("renders a passed toggle as a labelled switch that reports the flipped value", () => {
    const onChange = vi.fn();
    render(<TVSettings toggles={[{ label: "Show debug games", checked: false, onChange }]} />);
    fireEvent.click(gear());
    const toggle = screen.getByRole("switch", { name: "Show debug games" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("closes on Escape from the switch too", () => {
    render(<TVSettings toggles={[{ label: "Show debug games", checked: true, onChange: vi.fn() }]} />);
    fireEvent.click(gear());
    fireEvent.keyDown(screen.getByRole("switch"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("TVSettings players", () => {
  const players = [
    { id: "p1", name: "Mira" },
    { id: "p2", name: "Juno", away: true },
  ];

  it("has no Players section without a remove handler, or without players", () => {
    const { unmount } = render(<TVSettings players={players} />);
    fireEvent.click(gear());
    expect(screen.queryByText("Players")).toBeNull();
    unmount();

    render(<TVSettings players={[]} onRemovePlayer={vi.fn()} />);
    fireEvent.click(gear());
    expect(screen.queryByText("Players")).toBeNull();
  });

  it("marks an away player '(not here)' and leaves a present one plain", () => {
    render(<TVSettings players={players} onRemovePlayer={vi.fn()} />);
    fireEvent.click(gear());
    expect(screen.getByText("Mira")).toBeTruthy();
    expect(screen.getByText("Juno (not here)")).toBeTruthy();
  });

  it("asks again in place: Remove toggles the confirm, and nothing is sent until 'Yes, remove'", () => {
    const onRemovePlayer = vi.fn();
    render(<TVSettings players={players} onRemovePlayer={onRemovePlayer} />);
    fireEvent.click(gear());
    const remove = screen.getByRole("button", { name: "Remove Mira" });
    expect(remove.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(remove);
    expect(remove.getAttribute("aria-expanded")).toBe("true");
    expect(onRemovePlayer).not.toHaveBeenCalled();

    fireEvent.click(remove);
    expect(remove.getAttribute("aria-expanded")).toBe("false");
    expect(onRemovePlayer).not.toHaveBeenCalled();
  });

  it("'Yes, remove' calls onRemovePlayer once with that player's id and closes the confirm", () => {
    const onRemovePlayer = vi.fn();
    render(<TVSettings players={players} onRemovePlayer={onRemovePlayer} />);
    fireEvent.click(gear());
    fireEvent.click(screen.getByRole("button", { name: "Remove Juno" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove Juno" }));

    expect(onRemovePlayer).toHaveBeenCalledTimes(1);
    expect(onRemovePlayer).toHaveBeenCalledWith("p2");
    expect(screen.getByRole("button", { name: "Remove Juno" }).getAttribute("aria-expanded")).toBe("false");
  });
});
