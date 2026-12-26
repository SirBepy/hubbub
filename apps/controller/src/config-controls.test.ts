import { describe, expect, it } from "vitest";
import type { SettingsField } from "@hubbub/sdk";
import { configControlKind, stepValue, stepperOptions } from "./config-controls";

const choice = (labels: string[], key = "f"): SettingsField => ({
  key, label: key, type: "choice", default: labels[0],
  options: labels.map((l) => ({ value: l.toLowerCase().replace(/\s/g, "-"), label: l })),
});

describe("configControlKind", () => {
  it("gives quantities a stepper, with or without a short unit", () => {
    expect(configControlKind(choice(["5", "10", "15", "20"]))).toBe("stepper");
    expect(configControlKind(choice(["30s", "10s", "5s"]))).toBe("stepper");
  });

  it("gives up to three worded options a segmented picker", () => {
    expect(configControlKind(choice(["Mixed", "Title", "Artist"]))).toBe("segmented");
    expect(configControlKind(choice(["From the start", "Random moment"]))).toBe("segmented");
  });

  it("gives a long worded list a dropdown", () => {
    expect(configControlKind(choice(["Oldies", "70s hits", "Rock", "Pop", "Custom playlist URL"]))).toBe("select");
  });

  it("shows counts in mixed units as words, since their numbers alone would step out of order", () => {
    expect(configControlKind(choice(["90s", "2m", "5m"]))).toBe("segmented");
  });

  it("reads a count with a long word after it as prose, not a quantity", () => {
    expect(configControlKind(choice(["5 rounds", "10 rounds"]))).toBe("segmented");
  });

  it("keeps free text as a text input", () => {
    expect(configControlKind({ key: "url", label: "URL", type: "text", default: "" })).toBe("text");
  });
});

describe("stepper order", () => {
  // Music Guesser lists its clip lengths longest first.
  const clip = choice(["30s", "10s", "5s"]);

  it("runs low to high whatever order the schema lists", () => {
    expect(stepperOptions(clip).map((o) => o.label)).toEqual(["5s", "10s", "30s"]);
  });

  it("steps one option at a time and stops at either end instead of wrapping", () => {
    expect(stepValue(clip, "10s", 1)).toBe("30s");
    expect(stepValue(clip, "10s", -1)).toBe("5s");
    expect(stepValue(clip, "30s", 1)).toBeNull();
    expect(stepValue(clip, "5s", -1)).toBeNull();
  });

  it("refuses to step from a value the field does not offer", () => {
    expect(stepValue(clip, "99s", 1)).toBeNull();
  });
});
