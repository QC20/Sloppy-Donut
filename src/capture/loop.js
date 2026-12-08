/**
 * Offline, frame-exact rendering of a seamless video loop for wallpapers.
 *
 * The simulation is cloned from the live view, run in the target's aspect ratio and
 * encoded with WebCodecs (via Mediabunny) at exactly the requested size and frame
 * rate, independent of how fast the device can draw in real time.
 *
 * Seamless looping: we simulate the clip plus a short tail. The first frames
 * cross-fade from the tail back into the start, but in the *field* (the charges are
 * mixed before the stipple is drawn), so the shape morphs rather than ghosting:
 *
 *   out(t) = mix(field(t + L), field(t), w(t)) for t < B,  field(t) otherwise
 *
 * out(0) = field(L), which continues straight on from out(L - dt) = field(L - dt).
 */
import { World } from '../sim/world.js';
import { planLoop, composeLoopFrame } from '../sim/loop-plan.js';
import { Renderer } from '../gl/renderer.js';
import { even } from './devices.js';

export class ExportError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
  }
}

export const videoExportSupported = () => typeof globalThis.VideoEncoder === 'function';

const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));
function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

/**
 * @param {object} options
 * @param {World} options.world live world to start from (not modified)
 * @param {number} options.width
 * @param {number} options.height
 * @param {number} options.fps
 * @param {number} options.duration seconds
 * @param {(progress: number) => import('../gl/renderer.js').Look} options.lookAt
 *        look for a point in the loop, 0..1 (lets hue drift loop too)
 * @param {(progress: number) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 */
export async function renderLoop({
  world,
  width,
  height,
  fps,
  duration,
  lookAt,
  onProgress,
  signal,
}) {
  if (!videoExportSupported()) {
    throw new ExportError(
      'This browser can’t encode video. A recent Chrome, Edge, Firefox or Safari can — or export a still instead.',
      'unsupported',
    );
  }
  const W = even(width);
  const H = even(height);
  const mb = await import('./encoder.js');
  const bitrate = Math.round(Math.min(60e6, Math.max(6e6, W * H * fps * 0.12)));
  const quality = new mb.Quality({ bitrate });
  const codec = await mb.getFirstEncodableVideoCodec(['avc', 'hevc'], {
    width: W,
    height: H,
    quality,
    frameRate: fps,
  });
  if (!codec) {
    throw new ExportError(
      `This browser can’t encode ${W} × ${H} MP4 video. Try a smaller size, 30 fps, or another browser.`,
      'codec',
    );
  }

  throwIfAborted(signal);
  onProgress?.(0.02);
  const plan = planLoop(world, { aspect: W / H, fps, duration });
  await yieldToBrowser();
  throwIfAborted(signal);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const renderer = new Renderer(canvas, { preserveDrawingBuffer: true });
  const output = new mb.Output({
    format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new mb.BufferTarget(),
  });
  const source = new mb.CanvasSource(canvas, { codec, quality, latencyMode: 'quality' });
  output.addVideoTrack(source, { frameRate: fps });

  const frame = World.createFrame();
  try {
    await output.start();
    for (let k = 0; k < plan.frames; k++) {
      throwIfAborted(signal);
      composeLoopFrame(frame, plan, k);
      renderer.render(frame, lookAt(k / plan.frames));
      await source.add(k / fps, 1 / fps);
      onProgress?.(0.05 + (0.9 * (k + 1)) / plan.frames);
      if (k % 3 === 2) await yieldToBrowser();
    }
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => {});
    throw err;
  } finally {
    renderer.dispose();
  }
  onProgress?.(1);
  return {
    blob: new Blob([output.target.buffer], { type: 'video/mp4' }),
    width: W,
    height: H,
    codec,
  };
}
