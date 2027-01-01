import { describe, expect, it } from "vitest";
import type { ConfigField } from "@hubbub/protocol";
import type { SettingsField } from "./types.js";

// Compile-time only: typecheck fails when a game's SettingsField stops being assignable to the
// field the relay announces on the wire, or the other way round.
type Assignable<From, To> = From extends To ? true : false;
const sdkToWire: Assignable<SettingsField, ConfigField> = true;
const wireToSdk: Assignable<ConfigField, SettingsField> = true;

describe("settings field wire type", () => {
  it("is mutually assignable with the sdk's SettingsField", () => {
    expect([sdkToWire, wireToSdk]).toEqual([true, true]);
  });
});
