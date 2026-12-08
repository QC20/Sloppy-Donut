/**
 * Small seeded PRNG (mulberry32) whose state can be read and restored, so a
 * simulation can be cloned mid-run and continue identically.
 *
 * @param {number} seed
 */
export function createRng(seed) {
  let state = seed >>> 0;

  const rng = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /** Uniform float in [min, max). */
  rng.range = (min, max) => min + (max - min) * rng();
  rng.getState = () => state;
  rng.setState = (value) => {
    state = value >>> 0;
  };

  return rng;
}

/** A fresh 31-bit seed from the platform's entropy source. */
export function randomSeed() {
  if (globalThis.crypto?.getRandomValues) {
    return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
  }
  return Math.floor(Math.random() * 0x7fffffff);
}
