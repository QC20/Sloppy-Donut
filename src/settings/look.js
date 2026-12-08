import { hexToRgb, rotateHue } from './palettes.js';

/** Hue drift speed in radians per second of real time. */
export const HUE_DRIFT_SPEED = 0.06;

/**
 * Build the renderer's `Look` from settings.
 * @param {Record<string, any>} state settings
 * @param {{ grain: number, hueAngle?: number }} options grain in drawing-buffer pixels
 * @returns {import('../gl/renderer.js').Look}
 */
export function buildLook(state, { grain, hueAngle = 0 }) {
  let ink = hexToRgb(state.ink);
  let accent = hexToRgb(state.accent);
  if (state.hueDrift && hueAngle) {
    ink = rotateHue(ink, hueAngle);
    accent = rotateHue(accent, hueAngle);
  }
  return { paper: hexToRgb(state.paper), ink, accent, band: state.band, grain, seed: state.seed };
}
