import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Play Console rejects a listing that breaks these limits only at upload time, by hand, so they
// are checked here instead: https://support.google.com/googleplay/android-developer/answer/9866151
const root = join(__dirname, "..");
const listing = join(__dirname, "listing", "en-US");
const images = join(listing, "images");

const text = (file: string) => readFileSync(join(listing, file), "utf8").replace(/\r?\n$/, "");

// A PNG's width and height are the two big-endian uint32s right after the IHDR chunk tag.
function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  expect(buf.subarray(1, 4).toString("latin1")).toBe("PNG");
  expect(buf.subarray(12, 16).toString("latin1")).toBe("IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe("Play store listing", () => {
  it("keeps every text field inside Play's character limits", () => {
    expect(text("title.txt").length).toBeGreaterThan(0);
    expect(text("title.txt").length).toBeLessThanOrEqual(30);
    expect(text("short_description.txt").length).toBeLessThanOrEqual(80);
    expect(text("full_description.txt").length).toBeLessThanOrEqual(4000);
  });

  it("keeps the release notes inside Play's 500-character limit", () => {
    const notes = readFileSync(join(__dirname, "whatsnew", "whatsnew-en-US"), "utf8");
    expect(notes.trim().length).toBeGreaterThan(0);
    expect(notes.trim().length).toBeLessThanOrEqual(500);
  });

  it("has a 512x512 icon and a 1024x500 feature graphic", () => {
    expect(pngSize(join(images, "icon.png"))).toEqual({ width: 512, height: 512 });
    expect(pngSize(join(images, "featureGraphic.png"))).toEqual({ width: 1024, height: 500 });
  });

  it("has 2 to 8 phone screenshots Play accepts", () => {
    const dir = join(images, "phoneScreenshots");
    const shots = readdirSync(dir).filter((f) => f.endsWith(".png"));
    expect(shots.length).toBeGreaterThanOrEqual(2);
    expect(shots.length).toBeLessThanOrEqual(8);
    for (const shot of shots) {
      const { width, height } = pngSize(join(dir, shot));
      const [short, long] = [Math.min(width, height), Math.max(width, height)];
      expect(short, shot).toBeGreaterThanOrEqual(320);
      expect(long, shot).toBeLessThanOrEqual(3840);
      expect(long / short, shot).toBeLessThanOrEqual(2);
    }
  });

  it("uploads to the same package id the Android app is built with", () => {
    const appId = JSON.parse(
      readFileSync(join(root, "apps", "controller-android", "capacitor.config.json"), "utf8"),
    ).appId;
    const workflow = readFileSync(join(root, ".github", "workflows", "android-apk.yml"), "utf8");
    expect(workflow).toContain(`packageName: ${appId}`);
  });
});
