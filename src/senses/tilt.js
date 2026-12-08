/**
 * Device tilt as gravity. The orientation at the moment you switch it on counts as
 * level, so it works whether the phone is flat on a table or held upright.
 */
const clamp = (v) => Math.min(1, Math.max(-1, v));

export class Tilt {
  active = false;
  x = 0;
  y = 0;
  #base = null;

  static supported() {
    return (
      typeof globalThis.DeviceOrientationEvent !== 'undefined' &&
      Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches)
    );
  }

  /** Must be called from a user gesture (iOS asks for permission). */
  async start() {
    const Orientation = globalThis.DeviceOrientationEvent;
    if (typeof Orientation.requestPermission === 'function') {
      const result = await Orientation.requestPermission();
      if (result !== 'granted') throw new Error('Motion access was not granted.');
    }
    this.#base = null;
    globalThis.addEventListener('deviceorientation', this.#onOrientation);
    this.active = true;
  }

  stop() {
    globalThis.removeEventListener('deviceorientation', this.#onOrientation);
    this.active = false;
    this.x = 0;
    this.y = 0;
  }

  #onOrientation = (event) => {
    if (event.beta === null || event.gamma === null) return;
    if (!this.#base) this.#base = { beta: event.beta, gamma: event.gamma };
    const dx = (event.gamma - this.#base.gamma) / 30;
    const dy = -(event.beta - this.#base.beta) / 30;
    // Rotate device axes into screen axes for landscape orientations.
    const angle = ((globalThis.screen?.orientation?.angle ?? 0) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.x = clamp(dx * cos - dy * sin);
    this.y = clamp(dx * sin + dy * cos);
  };
}
