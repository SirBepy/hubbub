import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// apps/web may use the screen and controller apps only through their package exports, so a
// rename inside either app shows up as a missing export instead of a silent broken path.
const dir = new URL("./", import.meta.url);
const sources = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));

describe("apps/web package boundary", () => {
  it("never imports another app's source by relative path", () => {
    const offenders = sources.flatMap((f) =>
      readFileSync(new URL(f, dir), "utf8")
        .split("\n")
        .filter((line) => /from\s+["']\.\.\/\.\.\//.test(line) || /import\(\s*["']\.\.\/\.\.\//.test(line))
        .map((line) => `${f}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});
