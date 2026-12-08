/**
 * Wallpaper studio: pick a device, preview the framing live, export a still PNG or a
 * seamless MP4 loop at that device's native resolution.
 */
import {
  DEVICE_GROUPS,
  even,
  findDevice,
  fitToLimits,
  grainFor,
  MAX_EDGE,
  screenPreset,
  slug,
  suggestDevice,
} from '../capture/devices.js';
import { renderStill } from '../capture/still.js';
import { renderLoop, videoExportSupported } from '../capture/loop.js';
import { Renderer } from '../gl/renderer.js';
import { World } from '../sim/world.js';
import { buildLook } from '../settings/look.js';
import { presentFile } from './tray.js';
import { toast } from './toast.js';

const PREVIEW_BOX = { w: 220, h: 170 };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class WallpaperStudio {
  /**
   * @param {{ app: { store: any, world: World, hue: number, panelOpen: boolean,
   *                  setBusy: (busy: boolean) => void } }} options
   */
  constructor({ app }) {
    this.app = app;
    this.group = document.getElementById('group-wallpaper');
    this.select = document.getElementById('wp-device');
    this.custom = document.getElementById('wp-custom');
    this.customW = document.getElementById('wp-w');
    this.customH = document.getElementById('wp-h');
    this.frameEl = document.getElementById('wp-frame');
    this.canvas = document.getElementById('wp-preview');
    this.meta = document.getElementById('wp-meta');
    this.button = document.getElementById('wp-export');
    this.progress = document.getElementById('wp-progress');
    this.progressLabel = this.progress.querySelector('.progress__label');
    this.cancelButton = document.getElementById('wp-cancel');
    this.frame = World.createFrame();
    this.busy = false;
    this.tick = 0;

    this.#populate();
    this.select.value = suggestDevice();
    this.select.addEventListener('change', () => this.#onDeviceChange());
    for (const el of [this.customW, this.customH])
      el.addEventListener('input', () => this.#refresh());
    for (const r of document.querySelectorAll('input[name="wp-format"]')) {
      r.addEventListener('change', () => this.#refresh());
    }
    this.button.addEventListener('click', () => this.run());
    this.cancelButton.addEventListener('click', () => this.abort?.abort());
    addEventListener('resize', () => this.#refresh());

    if (!videoExportSupported()) {
      const video = document.querySelector('input[name="wp-format"][value="video"]');
      video.disabled = true;
      document.querySelector('input[name="wp-format"][value="still"]').checked = true;
      document.getElementById('wp-note').textContent =
        'This browser can’t encode video, so only stills are available here. A recent Chrome, Edge, Firefox or Safari can make moving loops.';
    }
    this.#onDeviceChange();
  }

  get visible() {
    return this.app.panelOpen && this.group.open;
  }

  #populate() {
    const own = document.createElement('optgroup');
    own.label = 'Yours';
    const screen = screenPreset();
    own.append(
      new Option(`This screen (${screen.w} × ${screen.h})`, 'screen'),
      new Option('Custom size…', 'custom'),
    );
    this.select.append(own);
    for (const group of DEVICE_GROUPS) {
      const og = document.createElement('optgroup');
      og.label = group.label;
      for (const d of group.items) og.append(new Option(`${d.name} — ${d.w}×${d.h}`, d.id));
      this.select.append(og);
    }
  }

  get preset() {
    const id = this.select.value;
    if (id === 'screen') return screenPreset();
    if (id === 'custom') {
      const w = even(clamp(Number(this.customW.value) || 1080, 64, MAX_EDGE));
      const h = even(clamp(Number(this.customH.value) || 1920, 64, MAX_EDGE));
      return fitToLimits({
        id: 'custom',
        name: 'Custom',
        w,
        h,
        scale: globalThis.devicePixelRatio || 1,
      });
    }
    return findDevice(id) ?? screenPreset();
  }

  get format() {
    return document.querySelector('input[name="wp-format"]:checked')?.value ?? 'still';
  }

  get duration() {
    return Number(document.querySelector('input[name="wp-duration"]:checked')?.value ?? 8);
  }

  get fps() {
    return Number(document.querySelector('input[name="wp-fps"]:checked')?.value ?? 30);
  }

  #onDeviceChange() {
    this.custom.hidden = this.select.value !== 'custom';
    this.#refresh();
  }

  #refresh() {
    const p = this.preset;
    const grain = grainFor(p.scale, this.app.store.get().grain);
    this.meta.textContent = `${p.w} × ${p.h} px · ${grain}px dots`;
    const k = Math.min(PREVIEW_BOX.w / p.w, PREVIEW_BOX.h / p.h);
    this.frameEl.style.width = `${Math.round(p.w * k)}px`;
    this.frameEl.style.height = `${Math.round(p.h * k)}px`;
    const video = this.format === 'video';
    for (const fs of [document.getElementById('wp-length'), document.getElementById('wp-fps')]) {
      fs.disabled = !video;
    }
    this.button.textContent = video ? 'Make moving wallpaper' : 'Make still wallpaper';
  }

  /** Draw the live scene into the preview frame (called from the main loop). */
  renderPreview() {
    if (!this.visible || this.busy) return;
    if ((this.tick++ & 1) === 1) return; // half rate is plenty for a thumbnail
    if (!this.renderer) {
      try {
        this.renderer = new Renderer(this.canvas);
      } catch {
        this.frameEl.hidden = true;
        return;
      }
    }
    const p = this.preset;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const cw = Math.max(2, Math.round(this.frameEl.clientWidth * dpr));
    const ch = Math.max(2, Math.round(this.frameEl.clientHeight * dpr));
    this.renderer.resize(cw, ch);
    const { world } = this.app;
    World.clearFrame(this.frame);
    world.pack(this.frame, 1, World.remap(world.aspect, cw / ch));
    const state = this.app.store.get();
    const grain = Math.max(1, Math.round((grainFor(p.scale, state.grain) * cw) / p.w));
    this.renderer.render(this.frame, buildLook(state, { grain, hueAngle: this.app.hue }));
  }

  #setBusy(busy) {
    this.busy = busy;
    this.app.setBusy(busy);
    this.button.hidden = busy;
    this.progress.hidden = !busy;
    this.select.disabled = busy;
    if (busy) this.#setProgress(0, 'Preparing…');
  }

  #setProgress(value, label) {
    this.progress.style.setProperty('--p', String(value));
    this.progressLabel.textContent = label ?? `Rendering ${Math.round(value * 100)}%`;
  }

  async run() {
    if (this.busy) return;
    const p = this.preset;
    const state = this.app.store.get();
    const grain = grainFor(p.scale, state.grain);
    const look = buildLook(state, { grain, hueAngle: this.app.hue });
    const name = `sloppy-donut_${slug(p.id)}_${p.w}x${p.h}`;
    // Freeze the scene as it is right now; the live view keeps running meanwhile.
    const world = World.restore(this.app.world.snapshot());
    this.#setBusy(true);
    try {
      if (this.format === 'still') {
        const blob = await renderStill({ world, width: p.w, height: p.h, look });
        presentFile({
          blob,
          filename: `${name}.png`,
          kind: 'image',
          detail: `${p.w} × ${p.h} PNG`,
        });
      } else {
        this.abort = new AbortController();
        const { duration, fps } = this;
        const started = performance.now();
        const result = await renderLoop({
          world,
          width: p.w,
          height: p.h,
          fps,
          duration,
          lookAt: () => look,
          signal: this.abort.signal,
          onProgress: (v) => this.#setProgress(v),
        });
        const secs = ((performance.now() - started) / 1000).toFixed(1);
        presentFile({
          blob: result.blob,
          filename: `sloppy-donut_${slug(p.id)}_${result.width}x${result.height}_${duration}s.mp4`,
          kind: 'video',
          detail: `${result.width} × ${result.height} · ${duration} s loop · ${fps} fps`,
        });
        toast(`Rendered in ${secs} s`);
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        toast('Export cancelled');
      } else {
        console.error(err);
        toast(err?.message ?? 'Export failed', { timeout: 6000 });
      }
    } finally {
      this.abort = null;
      this.#setBusy(false);
    }
  }
}
