/**
 * Sonification: every reaction in the field gets a small synthesised sound, pitched
 * on a pentatonic scale and panned by where it happened. Nothing is loaded; it is all
 * oscillators and a little filtered noise.
 */
let context = null;

/** One shared AudioContext (sound and microphone). Create it from a user gesture. */
export function audioContext() {
  if (!context) {
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) throw new Error('Web Audio is not available.');
    context = new AudioCtx();
  }
  return context;
}

export const audioSupported = () =>
  Boolean(globalThis.AudioContext || globalThis.webkitAudioContext);

const PENTATONIC = [0, 2, 4, 7, 9];
function note(step, base = 196) {
  const octave = Math.floor(step / 5);
  const degree = PENTATONIC[((step % 5) + 5) % 5];
  return base * 2 ** ((degree + 12 * octave) / 12);
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class Sonifier {
  enabled = false;
  #out = null;
  #noiseBuffer = null;
  #last = new Map();

  /** Safe to call without a user gesture: audio then starts on the next {@link wake}. */
  enable() {
    const ctx = audioContext();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    if (!this.#out) {
      const master = ctx.createGain();
      master.gain.value = 0.32;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.ratio.value = 8;
      master.connect(limiter);
      limiter.connect(ctx.destination);
      this.#out = master;
    }
    this.enabled = true;
  }

  disable() {
    this.enabled = false;
  }

  /** Browsers start audio suspended until a gesture; call this from one. */
  wake() {
    if (this.enabled && context?.state === 'suspended') context.resume().catch(() => {});
  }

  /** @param {{type: string, x: number, mass?: number}[]} events */
  play(events, aspect = 1) {
    if (!this.enabled || !events.length || context?.state !== 'running') return;
    const now = context.currentTime;
    let budget = 6;
    for (const e of events) {
      if (budget-- <= 0) break;
      const pan = clamp((e.x ?? 0) / (aspect / 2), -1, 1) * 0.75;
      if (!this.#allow(e.type, now)) continue;
      switch (e.type) {
        case 'tap':
          this.#tone({ freq: 392, to: 262, decay: 0.55, gain: 0.16, pan });
          break;
        case 'merge': {
          const step = 7 - Math.round((e.mass ?? 1) * 1.5);
          this.#tone({ freq: note(step), type: 'triangle', decay: 0.4, gain: 0.16, pan });
          this.#tone({
            freq: note(step + 2),
            type: 'triangle',
            decay: 0.35,
            gain: 0.12,
            pan,
            at: 0.07,
          });
          break;
        }
        case 'split':
          this.#tone({ freq: note(6), type: 'triangle', decay: 0.25, gain: 0.13, pan: pan - 0.2 });
          this.#tone({
            freq: note(8) * 1.004,
            type: 'triangle',
            decay: 0.25,
            gain: 0.13,
            pan: pan + 0.2,
            at: 0.05,
          });
          break;
        case 'shatter':
          this.#noise({ decay: 0.3, gain: 0.18, pan, filter: 'highpass', from: 2500, to: 7000 });
          for (let i = 0; i < 4; i++) {
            this.#tone({
              freq: note(10 + ((i * 3) % 5)),
              decay: 0.12,
              gain: 0.06,
              pan,
              at: i * 0.035,
            });
          }
          break;
        case 'annihilate':
          this.#noise({ decay: 1.3, gain: 0.42, pan, filter: 'lowpass', from: 1800, to: 90 });
          this.#tone({ freq: 72, to: 36, decay: 1, gain: 0.5, pan });
          break;
        case 'bloom':
          [7, 9, 11].forEach((s, i) =>
            this.#tone({ freq: note(s), decay: 0.6, gain: 0.11, pan, at: i * 0.07 }),
          );
          break;
        case 'feed':
          this.#tone({ freq: note(12), decay: 0.08, gain: 0.05, pan });
          break;
        case 'absorb':
          this.#tone({ freq: note(13), decay: 0.12, gain: 0.06, pan });
          break;
        case 'sprout':
          this.#tone({ freq: note(9), decay: 0.3, gain: 0.07, pan });
          break;
        case 'spawn':
          this.#tone({ freq: note(4), to: note(5), decay: 0.35, gain: 0.1, pan });
          break;
        case 'bump':
          this.#tone({ freq: 150, to: 90, decay: 0.07, gain: 0.07, pan });
          break;
        default:
          break;
      }
    }
  }

  /** Rate-limit frequent event types so busy scenes stay musical. */
  #allow(type, now) {
    const gap = { bump: 0.09, feed: 0.06, absorb: 0.08 }[type] ?? 0.03;
    if (now - (this.#last.get(type) ?? -1) < gap) return false;
    this.#last.set(type, now);
    return true;
  }

  #voice(pan) {
    const ctx = context;
    const gain = ctx.createGain();
    if (ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      gain.connect(panner);
      panner.connect(this.#out);
    } else {
      gain.connect(this.#out);
    }
    return gain;
  }

  #tone({ freq, to, type = 'sine', decay = 0.3, gain = 0.2, pan = 0, at = 0 }) {
    const ctx = context;
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const env = this.#voice(pan);
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + decay);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    osc.connect(env);
    osc.start(t);
    osc.stop(t + decay + 0.05);
  }

  #noise({ decay, gain, pan, filter, from, to }) {
    const ctx = context;
    if (!this.#noiseBuffer) {
      const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.#noiseBuffer = buffer;
    }
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.#noiseBuffer;
    const biquad = ctx.createBiquadFilter();
    biquad.type = filter;
    biquad.frequency.setValueAtTime(from, t);
    biquad.frequency.exponentialRampToValueAtTime(to, t + decay);
    const env = this.#voice(pan);
    env.gain.setValueAtTime(gain, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(biquad);
    biquad.connect(env);
    src.start(t);
    src.stop(t + decay + 0.05);
  }
}
