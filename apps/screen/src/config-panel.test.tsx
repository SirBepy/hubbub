// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { SettingsField } from "@hubbub/sdk";
import { ConfigPanel } from "./config-panel";

afterEach(cleanup);

const base = { code: "ABCD", hostLabel: "localhost:5175", hostName: "Bepy", gameName: "Music Guesser", fields: [], values: {} };

const SCHEMA: SettingsField[] = [
  { key: "source", label: "Song pool", type: "choice", default: "oldies", options: [{ value: "oldies", label: "Oldies (70s-00s)" }, { value: "custom", label: "Custom playlist URL" }] },
  { key: "playlistUrl", label: "Playlist URL", type: "text", default: "", showIf: { field: "source", value: "custom" } },
  { key: "roundCount", label: "Rounds", type: "choice", default: "10", options: ["5", "10"].map((v) => ({ value: v, label: v })) },
];

describe("ConfigPanel summary", () => {
  it("states every chosen value by its label, with no focused row", () => {
    const { container } = render(<ConfigPanel {...base} fields={SCHEMA} values={{ source: "oldies", playlistUrl: "", roundCount: "10" }} />);
    expect(screen.getByText("Song pool")).toBeTruthy();
    expect(screen.getByText("Oldies (70s-00s)")).toBeTruthy();
    expect(screen.getByText("10")).toBeTruthy();
    // The old cursor drew a highlighted, glowing row; a summary has none.
    expect(container.innerHTML).not.toMatch(/box-shadow: 0 0 calc/);
  });

  it("collapses a field whose condition is unmet and opens it once met", () => {
    const { rerender } = render(<ConfigPanel {...base} fields={SCHEMA} values={{ source: "oldies", playlistUrl: "", roundCount: "10" }} />);
    const row = () => screen.getByText("Playlist URL").closest("[aria-hidden]")!;
    expect(row().getAttribute("aria-hidden")).toBe("true");
    rerender(<ConfigPanel {...base} fields={SCHEMA} values={{ source: "custom", playlistUrl: "", roundCount: "10" }} />);
    expect(row().getAttribute("aria-hidden")).toBe("false");
    expect(screen.getByText("Not set")).toBeTruthy();
  });

  it("fades a collapsing row with the platform ease-out, not the generic ease", () => {
    render(<ConfigPanel {...base} fields={SCHEMA} values={{ source: "oldies", playlistUrl: "", roundCount: "10" }} />);
    const t = (screen.getByText("Playlist URL").closest("[aria-hidden]") as HTMLElement).style.transition;
    expect(t).toContain("opacity 200ms cubic-bezier(0.16,1,0.3,1)");
    expect(t).not.toMatch(/opacity 200ms ease(,|$)/);
  });

  it("lands only the value that changed, never every value on first paint", () => {
    const values = { source: "oldies", playlistUrl: "", roundCount: "10" };
    const { rerender } = render(<ConfigPanel {...base} fields={SCHEMA} values={values} />);
    expect(screen.getByText("10").className).not.toContain("hb-anim-land");
    rerender(<ConfigPanel {...base} fields={SCHEMA} values={{ ...values, roundCount: "5" }} />);
    expect(screen.getByText("5").className).toContain("hb-anim-land");
    // A re-render that changes no value (a player joining) must not land the untouched lines.
    rerender(<ConfigPanel {...base} hostName="Mira" fields={SCHEMA} values={{ ...values, roundCount: "5" }} />);
    expect(screen.getByText("Oldies (70s-00s)").className).not.toContain("hb-anim-land");
  });
});

describe("ConfigPanel setup failure", () => {
  it("names the host whose phone starts the game, with no alert when setup has not failed", () => {
    render(<ConfigPanel {...base} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Press Start on Bepy's phone to begin")).toBeTruthy();
  });

  it("renders the game's own message verbatim, replacing the hint", () => {
    const message = "You need internet to play this game - Deezer could not be reached";
    render(<ConfigPanel {...base} setupError={message} />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(message);
    expect(screen.queryByText(/to begin/)).toBeNull();
    expect(screen.getByText(/press Start again/)).toBeTruthy();
  });
});
