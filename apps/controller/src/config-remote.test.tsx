// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SettingsField } from "@hubbub/sdk";
import { ConfigRemote } from "./config-remote";

afterEach(cleanup);

const SCHEMA: SettingsField[] = [
  {
    key: "source", label: "Song pool", type: "choice", default: "oldies",
    options: [
      { value: "oldies", label: "Oldies" }, { value: "80s", label: "80s hits" }, { value: "rock", label: "Rock" },
      { value: "pop", label: "Pop" }, { value: "custom", label: "Custom playlist URL" },
    ],
  },
  { key: "playlistUrl", label: "Playlist URL", type: "text", default: "", placeholder: "https://deezer.com/playlist/...", showIf: { field: "source", value: "custom" } },
  { key: "roundMode", label: "Round mode", type: "choice", default: "mixed", options: [{ value: "mixed", label: "Mixed" }, { value: "title", label: "Title" }, { value: "artist", label: "Artist" }] },
  { key: "roundCount", label: "Rounds", type: "choice", default: "10", options: ["5", "10", "15", "20"].map((v) => ({ value: v, label: v })) },
];
const DEFAULTS = { source: "oldies", playlistUrl: "", roundMode: "mixed", roundCount: "10" };

function renderRemote(values: Record<string, string> = DEFAULTS, isHost = true) {
  const onSet = vi.fn();
  const view = render(
    <ConfigRemote gameName="Music Guesser" fields={SCHEMA} values={values} isHost={isHost} onSet={onSet} onConfirm={() => {}} onCancel={() => {}} />,
  );
  return { onSet, ...view };
}

describe("ConfigRemote touch feedback", () => {
  it("buzzes when a select changes", () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
    renderRemote();
    fireEvent.change(screen.getByRole("combobox", { name: "Song pool" }), { target: { value: "rock" } });
    expect(vibrate).toHaveBeenCalledWith(8);
  });

  it("sizes text controls at 16px so iOS does not zoom on focus", () => {
    renderRemote();
    const css = Array.from(document.querySelectorAll("style")).map((s) => s.textContent).join(" ");
    expect(css).toMatch(/\.hb-cfg-select select, \.hb-cfg-input \{[^}]*font: 600 16px/);
  });
});

describe("ConfigRemote", () => {
  it("lists every visible setting at once, with no cursor or field-stepping controls", () => {
    renderRemote();
    expect(screen.getByRole("combobox", { name: "Song pool" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Round mode" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Rounds" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Field (up|down)/ })).toBeNull();
    expect(screen.queryByText(/\d+ \/ \d+/)).toBeNull();
  });

  it("sets a segmented choice directly to the tapped option", () => {
    const { onSet } = renderRemote();
    fireEvent.click(screen.getByRole("radio", { name: "Artist" }));
    expect(onSet).toHaveBeenCalledWith("roundMode", "artist");
  });

  it("does not resend the option that is already selected", () => {
    const { onSet } = renderRemote();
    fireEvent.click(screen.getByRole("radio", { name: "Mixed" }));
    expect(onSet).not.toHaveBeenCalled();
  });

  it("steps a quantity one option and disables the end it reached", () => {
    const { onSet, rerender } = renderRemote();
    fireEvent.click(screen.getByRole("button", { name: "More Rounds" }));
    expect(onSet).toHaveBeenCalledWith("roundCount", "15");
    rerender(<ConfigRemote gameName="Music Guesser" fields={SCHEMA} values={{ ...DEFAULTS, roundCount: "20" }} isHost onSet={onSet} onConfirm={() => {}} onCancel={() => {}} />);
    expect((screen.getByRole("button", { name: "More Rounds" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Less Rounds" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("sets a long list from its dropdown", () => {
    const { onSet } = renderRemote();
    fireEvent.change(screen.getByRole("combobox", { name: "Song pool" }), { target: { value: "custom" } });
    expect(onSet).toHaveBeenCalledWith("source", "custom");
  });

  it("keeps a field whose condition is unmet collapsed and out of reach, and opens it once met", () => {
    const { rerender, onSet } = renderRemote();
    const row = () => screen.getByText("Playlist URL").closest("section")!;
    expect(row().getAttribute("data-open")).toBe("false");
    expect(row().hasAttribute("inert")).toBe(true);
    rerender(<ConfigRemote gameName="Music Guesser" fields={SCHEMA} values={{ ...DEFAULTS, source: "custom" }} isHost onSet={onSet} onConfirm={() => {}} onCancel={() => {}} />);
    expect(row().getAttribute("data-open")).toBe("true");
    expect(row().hasAttribute("inert")).toBe(false);
  });

  it("keeps typed text when the room's echo lags behind the keystrokes", () => {
    const values = { ...DEFAULTS, source: "custom" };
    const { onSet, rerender } = renderRemote(values);
    const input = screen.getByRole("textbox", { name: "Playlist URL" }) as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "https://dee" } });
    // The relay has only confirmed an older value so far; the field must not snap back to it.
    rerender(<ConfigRemote gameName="Music Guesser" fields={SCHEMA} values={{ ...values, playlistUrl: "https://d" }} isHost onSet={onSet} onConfirm={() => {}} onCancel={() => {}} />);
    expect(input.value).toBe("https://dee");
    expect(onSet).toHaveBeenLastCalledWith("playlistUrl", "https://dee");
  });

  it("shows a non-host phone a waiting screen instead of controls", () => {
    renderRemote(DEFAULTS, false);
    expect(screen.getByText(/Watch the TV/)).toBeTruthy();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });
});
