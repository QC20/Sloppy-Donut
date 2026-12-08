/**
 * Real-time screen recording of the live canvas (what you see, including what you do
 * to it). MP4 where the browser can record it, WebM otherwise.
 */
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.640034',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function pickRecordingMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported?.(t)) ?? null;
}

export function liveRecordingSupported(canvas) {
  return typeof canvas?.captureStream === 'function' && pickRecordingMime() !== null;
}

export class LiveRecorder {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ fps?: number, maxSeconds?: number, onAutoStop?: () => void }} [options]
   */
  constructor(canvas, { fps = 60, maxSeconds = 30, onAutoStop } = {}) {
    this.canvas = canvas;
    this.fps = fps;
    this.maxSeconds = maxSeconds;
    this.onAutoStop = onAutoStop;
    this.startedAt = 0;
    this.stopping = null;
  }

  get elapsed() {
    return this.startedAt ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  start() {
    const mimeType = pickRecordingMime();
    if (!mimeType) throw new Error('Recording is not supported in this browser.');
    const { canvas, fps } = this;
    this.mimeType = mimeType;
    this.stream = canvas.captureStream(fps);
    // Stipple is noisy to compress, so be generous with bits.
    const bitrate = Math.min(40e6, Math.max(8e6, canvas.width * canvas.height * fps * 0.08));
    this.recorder = new MediaRecorder(this.stream, { mimeType, videoBitsPerSecond: bitrate });
    this.chunks = [];
    this.recorder.addEventListener('dataavailable', (e) => {
      if (e.data?.size) this.chunks.push(e.data);
    });
    this.recorder.start(250);
    this.startedAt = performance.now();
    this.timer = setTimeout(() => {
      this.onAutoStop?.();
    }, this.maxSeconds * 1000);
  }

  /** @returns {Promise<{ blob: Blob, extension: string }>} */
  stop() {
    if (this.stopping) return this.stopping;
    clearTimeout(this.timer);
    this.stopping = new Promise((resolve, reject) => {
      const rec = this.recorder;
      if (!rec || rec.state === 'inactive') {
        reject(new Error('Not recording.'));
        return;
      }
      rec.addEventListener(
        'stop',
        () => {
          this.stream.getTracks().forEach((t) => t.stop());
          const type = this.mimeType.split(';')[0];
          resolve({
            blob: new Blob(this.chunks, { type }),
            extension: type === 'video/mp4' ? 'mp4' : 'webm',
          });
        },
        { once: true },
      );
      rec.stop();
    });
    return this.stopping;
  }
}
