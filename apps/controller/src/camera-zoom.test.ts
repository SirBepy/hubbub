import { describe, expect, it } from "vitest";
import { DIGITAL_ZOOM, centerCrop, clampZoom, pinchZoom, zoomRangeFor } from "./camera-zoom";

const trackWith = (caps: unknown) => ({ getCapabilities: () => caps }) as unknown as MediaStreamTrack;

describe("zoomRangeFor", () => {
  it("uses the camera's own zoom range when the track advertises one", () => {
    expect(zoomRangeFor(trackWith({ zoom: { min: 1, max: 8, step: 0.5 } }))).toEqual({ min: 1, max: 8, step: 0.5, native: true });
  });

  it("falls back to digital zoom without getCapabilities, without zoom, or with a flat range", () => {
    expect(zoomRangeFor(undefined)).toBe(DIGITAL_ZOOM);
    expect(zoomRangeFor({} as MediaStreamTrack)).toBe(DIGITAL_ZOOM);
    expect(zoomRangeFor(trackWith({ width: { min: 1, max: 1920 } }))).toBe(DIGITAL_ZOOM);
    expect(zoomRangeFor(trackWith({ zoom: { min: 1, max: 1 } }))).toBe(DIGITAL_ZOOM);
  });

  it("gives a usable step when the camera reports none", () => {
    expect(zoomRangeFor(trackWith({ zoom: { min: 1, max: 4, step: 0 } })).step).toBe(0.1);
  });
});

describe("pinchZoom", () => {
  it("scales with the finger spread and clamps to the range", () => {
    expect(pinchZoom(1, 100, 200, DIGITAL_ZOOM)).toBe(2);
    expect(pinchZoom(2, 100, 50, DIGITAL_ZOOM)).toBe(1);
    expect(pinchZoom(2, 100, 1000, DIGITAL_ZOOM)).toBe(DIGITAL_ZOOM.max);
    expect(pinchZoom(3, 100, 10, DIGITAL_ZOOM)).toBe(DIGITAL_ZOOM.min);
    expect(pinchZoom(2, 0, 100, DIGITAL_ZOOM)).toBe(2);
  });

  it("clampZoom keeps a value inside the range", () => {
    expect(clampZoom(0.2, DIGITAL_ZOOM)).toBe(1);
    expect(clampZoom(9, DIGITAL_ZOOM)).toBe(4);
  });
});

describe("centerCrop", () => {
  it("returns the whole frame at 1x and the centred quarter-area at 2x", () => {
    expect(centerCrop(640, 480, 1)).toEqual({ sx: 0, sy: 0, sw: 640, sh: 480 });
    expect(centerCrop(640, 480, 2)).toEqual({ sx: 160, sy: 120, sw: 320, sh: 240 });
  });
});
