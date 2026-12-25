/** A zoom range the scanner's slider and pinch both work in. `native` means the camera itself
 * zooms (optical or sensor crop, via applyConstraints); otherwise the scanner zooms digitally by
 * cropping the frame centre. */
export interface ZoomRange {
  min: number;
  max: number;
  step: number;
  native: boolean;
}

// 4x is about where a TV's QR across a living room fills the reticle; past that a digital crop of
// a phone's stream has too few pixels left to decode.
export const DIGITAL_ZOOM: ZoomRange = { min: 1, max: 4, step: 0.1, native: false };

type ZoomCapabilities = { zoom?: { min?: number; max?: number; step?: number } };

/** Chrome on Android exposes `zoom` in a camera track's capabilities; Safari and desktop browsers
 * mostly do not, and those get the digital range instead. */
export function zoomRangeFor(track: MediaStreamTrack | undefined): ZoomRange {
  const zoom = (track?.getCapabilities?.() as ZoomCapabilities | undefined)?.zoom;
  if (zoom && typeof zoom.min === "number" && typeof zoom.max === "number" && zoom.max > zoom.min) {
    return { min: zoom.min, max: zoom.max, step: zoom.step && zoom.step > 0 ? zoom.step : 0.1, native: true };
  }
  return DIGITAL_ZOOM;
}

export function clampZoom(value: number, range: ZoomRange): number {
  return Math.min(range.max, Math.max(range.min, value));
}

/** Two-finger pinch: the zoom scales with how far the fingers spread from where they started. */
export function pinchZoom(startZoom: number, startDistance: number, distance: number, range: ZoomRange): number {
  if (startDistance <= 0) return clampZoom(startZoom, range);
  return clampZoom(startZoom * (distance / startDistance), range);
}

/** The centred source rectangle a digital zoom shows, matching the CSS scale on the preview. */
export function centerCrop(width: number, height: number, zoom: number) {
  const z = Math.max(1, zoom);
  const sw = width / z;
  const sh = height / z;
  return { sx: (width - sw) / 2, sy: (height - sh) / 2, sw, sh };
}
