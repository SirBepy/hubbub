import type { SettingsField, SettingsFieldOption } from "@hubbub/sdk";

export type ConfigControlKind = "stepper" | "segmented" | "select" | "text";

// "5", "10", "30s", "90 min": a count with at most a short unit. A label like "5 rounds" is
// prose, not a quantity, and falls through to a picker that shows the words.
const QUANTITY = /^\d+(?:\.\d+)?\s?([a-z%]{0,3})$/i;

/** True when every label is a count in one shared unit: "90s" and "2m" do not sort by their
 * numbers alone, so a mixed-unit list is shown as words instead of stepped. */
function isQuantityList(options: SettingsFieldOption[]): boolean {
  const units = options.map((o) => QUANTITY.exec(o.label.trim())?.[1].toLowerCase());
  return units.every((u) => u !== undefined && u === units[0]);
}

/** The schema only says "choice"; the phone picks the control from the options so a game author
 * never has to name one. Three segments is the most that still fit a phone's width as words. */
export function configControlKind(field: SettingsField): ConfigControlKind {
  if (field.type === "text") return "text";
  const options = field.options ?? [];
  if (options.length >= 2 && isQuantityList(options)) return "stepper";
  if (options.length <= 3) return "segmented";
  return "select";
}

/** A stepper runs low to high whatever order the schema lists them in (Music Guesser lists its
 * clip lengths 30s, 10s, 5s), so minus always means less. */
export function stepperOptions(field: SettingsField): SettingsFieldOption[] {
  return [...(field.options ?? [])].sort((a, b) => parseFloat(a.label) - parseFloat(b.label));
}

/** The option one step from `value`, or null at either end: a stepper stops, it never wraps
 * from the most rounds back to the fewest. */
export function stepValue(field: SettingsField, value: string, dir: -1 | 1): string | null {
  const ordered = stepperOptions(field);
  const index = ordered.findIndex((o) => o.value === value);
  if (index < 0) return null;
  return ordered[index + dir]?.value ?? null;
}
