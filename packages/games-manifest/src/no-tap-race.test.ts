import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// Tap Race was a test fixture that deploy built and shipped but the relay hid behind "Show debug
// games", so it looked missing from the live list. It was dropped for good; these read the sources
// directly because the generated registry only reflects whichever sibling repos sit on disk.
describe("tap-race is not a registered game", () => {
  it("is absent from the generator roster", () => {
    expect(read("../scripts/generate.mjs")).not.toMatch(/tap-race|tapRace/i);
  });

  it("is not a linked dependency, so deploy.yml does not clone and build it", () => {
    expect(read("../package.json")).not.toContain("tap-race");
  });
});
