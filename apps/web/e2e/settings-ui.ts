// Reading and driving a game's config screen: what the TV lists, what the host's phone lists, and
// pressing a setting on the phone. Shared by settings-sync (which checks every setting) and the
// per-game round tests (which change one before Start).
import { expect } from "vitest";
import { visibleSettingsFields, type SettingsField, type SettingsSchema } from "@hubbub/sdk";
import { configControlKind, stepperOptions } from "../../controller/src/config-controls.js";
import type { Page } from "./harness.js";

export interface Row {
  key: string;
  label: string;
  value: string;
}

export const tvRows = (tv: Page): Promise<Row[]> =>
  tv.evaluate(() =>
    [...document.querySelectorAll('dl > div[aria-hidden="false"]')].map((r) => {
      const label = r.querySelector("dt")?.textContent ?? "";
      return { key: label, label, value: r.querySelector("dd")?.textContent ?? "" };
    }),
  );

export const phoneRows = (phone: Page): Promise<Row[]> =>
  phone.evaluate(() =>
    [...document.querySelectorAll('section.hb-cfg-row[data-open="true"]')].map((r) => {
      const labelEl = r.querySelector(".hb-cfg-label");
      const select = r.querySelector("select");
      const value =
        r.querySelector("output")?.textContent ??
        r.querySelector('[role="radio"][aria-checked="true"]')?.textContent ??
        (select ? select.options[select.selectedIndex]?.text : null) ??
        r.querySelector("input")?.value ??
        "";
      return { key: (labelEl?.id ?? "").replace(/^cfg-/, ""), label: labelEl?.textContent ?? "", value };
    }),
  );

/** What a surface should show for the room's current values: the relay's visible fields, in order. */
export function expectedRows(schema: SettingsSchema, values: Record<string, string>, surface: "tv" | "phone"): Row[] {
  return visibleSettingsFields(schema, values).map((f) => {
    const v = values[f.key] ?? f.default;
    const shown = f.type === "choice" ? (f.options?.find((o) => o.value === v)?.label ?? v) : surface === "tv" ? v || "Not set" : v;
    return { key: surface === "tv" ? f.label : f.key, label: f.label, value: shown };
  });
}

export const defaults = (schema: SettingsSchema): Record<string, string> => Object.fromEntries(schema.map((f) => [f.key, f.default]));

/** Presses `field` on the host's config screen until it shows the option `optionValue` (or types it). */
export async function setOnPhone(phone: Page, field: SettingsField, optionValue: string) {
  const row = phone.locator('section.hb-cfg-row[data-open="true"]').filter({ has: phone.locator(`#cfg-${field.key}`) });
  if (field.type === "text") {
    await row.locator("input").fill(optionValue);
    return;
  }
  const target = field.options?.find((o) => o.value === optionValue);
  if (!target) throw new Error(`${field.key} has no option ${optionValue}`);
  const kind = configControlKind(field);
  if (kind === "segmented") {
    await row.getByRole("radio", { name: target.label, exact: true }).click();
  } else if (kind === "select") {
    await row.locator("select").selectOption({ label: target.label });
  } else if (kind === "stepper") {
    // Stepper buttons move one option along the ordered list; keep pressing toward the target.
    const ordered = stepperOptions(field).map((o) => o.value);
    for (let i = 0; i < ordered.length; i++) {
      const current = (await phoneRows(phone)).find((r) => r.key === field.key)?.value;
      if (current === target.label) return;
      const from = ordered.findIndex((v) => field.options!.find((o) => o.value === v)?.label === current);
      await row.getByRole("button", { name: `${from < ordered.indexOf(optionValue) ? "More" : "Less"} ${field.label}`, exact: true }).click();
      await expect.poll(async () => (await phoneRows(phone)).find((r) => r.key === field.key)?.value).not.toBe(current);
    }
  }
}

/** A value for `field` that differs from `current`: the last option, or typed text. */
export function otherValue(field: SettingsField, current: string): string {
  if (field.type === "text") return "https://example.test/playlist";
  const options = (field.options ?? []).map((o) => o.value).filter((v) => v !== current);
  return options[options.length - 1];
}

/** The TV, the host's phone and the guests' waiting panels all show `values` for `schema`. */
export async function expectInSync(
  room: { tv: Page; host: Page; guests: Page[] },
  schema: SettingsSchema,
  values: Record<string, string>,
) {
  await expect.poll(() => phoneRows(room.host), { timeout: 10_000, message: "host phone settings" }).toEqual(expectedRows(schema, values, "phone"));
  await expect.poll(() => tvRows(room.tv), { timeout: 10_000, message: "TV settings" }).toEqual(expectedRows(schema, values, "tv"));
  for (const guest of room.guests) {
    // A guest's phone has no controls: the relay honours only the host's configSet.
    await guest.getByText("Watch the TV - the host is setting things up").waitFor({ timeout: 10_000 });
    expect(await phoneRows(guest)).toEqual([]);
  }
}
