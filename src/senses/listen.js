/**
 * Microphone input: loudness makes the donut breathe, sudden sounds send a ripple.
 * Audio is analysed in the page and never recorded, stored or sent anywhere.
 */
import { audioContext } from './audio.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class Listener {
  active = false;
  level = 0;
  #fast = 0;
  #slow = 0;
  #cooldown = 0;

  static supported() {
    return Boolean(navigator.mediaDevices?.getUserMedia);
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = audioContext();
    await ctx.resume().catch(() => {});
    this.source = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);
    this.active = true;
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source?.disconnect();
    this.active = false;
    this.level = 0;
    this.#fast = 0;
    this.#slow = 0;
  }

  /** @returns {{ level: number, onset: number }} level 0..1, onset > 0 on a sudden sound */
  sample(dt) {
    if (!this.active) return { level: 0, onset: 0 };
    this.analyser.getFloatTimeDomainData(this.buffer);
    let sum = 0;
    for (const v of this.buffer) sum += v * v;
    const rms = Math.sqrt(sum / this.buffer.length);
    const db = 20 * Math.log10(rms + 1e-8);
    const loud = clamp((db + 58) / 42, 0, 1);

    const attack = loud > this.level ? 0.5 : 0.06;
    this.level += (loud - this.level) * attack;
    this.#fast += (loud - this.#fast) * 0.6;
    this.#slow += (loud - this.#slow) * 0.02;
    this.#cooldown -= dt;

    let onset = 0;
    if (this.#cooldown <= 0 && this.#fast > 0.3 && this.#fast > this.#slow * 1.6 + 0.08) {
      onset = this.#fast;
      this.#cooldown = 0.28;
    }
    return { level: this.level, onset };
  }
}
