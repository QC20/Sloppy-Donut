import './styles/main.css';
import { KIND, World } from './sim/world.js';
import { randomSeed } from './sim/rng.js';
import { Renderer } from './gl/renderer.js';
import {
  createStore,
  defaults,
  encodeShare,
  initialState,
  savePersisted,
} from './settings/store.js';
import { luminance, randomPalette, readableInk } from './settings/palettes.js';
import { buildLook, HUE_DRIFT_SPEED } from './settings/look.js';
import { renderStill } from './capture/still.js';
import { LiveRecorder, liveRecordingSupported } from './capture/recorder.js';
import { prefersShareSheet, timestamp } from './capture/deliver.js';
import { audioSupported, Sonifier } from './senses/audio.js';
import { Listener } from './senses/listen.js';
import { Tilt } from './senses/tilt.js';
import { MenuTrigger } from './ui/trigger.js';
import { Panel } from './ui/panel.js';
import { WallpaperStudio } from './ui/wallpaper.js';
import { presentFile } from './ui/tray.js';
import { toast } from './ui/toast.js';

/** Cap on drawing-buffer pixels for the live view; dots stay crisp via CSS pixelated scaling. */
const MAX_PIXELS = 6_000_000;
const SEEN_KEY = 'sloppy-donut:seen';
const WORLD_KEYS = ['blobs', 'scale', 'ecosystem', 'drifters', 'voids', 'seeds', 'reactions'];
const COLOR_KEYS = ['palette', 'paper', 'ink', 'accent'];

const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const $ = (id) => document.getElementById(id);

function safeStorage() {
  try {
    const s = globalThis.localStorage;
    s.getItem(SEEN_KEY);
    return s;
  } catch {
    return null;
  }
}

const worldParams = (s) => Object.fromEntries(WORLD_KEYS.map((k) => [k, s[k]]));

class App {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {Renderer} renderer
   */
  constructor(canvas, renderer) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.storage = safeStorage();
    this.store = createStore(
      initialState({
        hash: location.hash,
        storage: this.storage,
        reducedMotion,
        seed: randomSeed(),
      }),
    );
    // A shared link has been applied; keep the address bar clean from here on.
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);

    const firstVisit = !this.storage?.getItem(SEEN_KEY);
    this.storage?.setItem(SEEN_KEY, '1');

    this.view = { cssW: 1, cssH: 1, scale: 1, governor: 1 };
    this.frame = World.createFrame();
    this.hue = 0;
    this.paused = false;
    this.busy = false;
    this.primary = null;
    this.press = null;
    this.last = performance.now();
    this.lastActivity = this.last;
    this.slowEma = 1 / 60;
    this.lastGovern = 0;

    this.trigger = new MenuTrigger($('menu-trigger'), $('hint'), { firstVisit });
    this.#measure();
    this.world = this.#createWorld({ intro: true });

    this.panel = new Panel({
      root: $('panel'),
      trigger: $('menu-trigger'),
      store: this.store,
    });
    this.studio = new WallpaperStudio({ app: this });
    this.sonifier = new Sonifier();
    this.listener = new Listener();
    this.tilt = new Tilt();

    this.#bindPointer();
    this.#bindKeyboard();
    this.#bindActions();
    this.#bindSenses();
    this.store.subscribe((state, changed) => this.#onSettings(state, changed));
    this.#applyTheme(this.store.get());
    if (this.store.get().sound && audioSupported()) this.sonifier.enable();

    addEventListener('resize', () => this.#measure());
    addEventListener('pagehide', () => savePersisted(this.storage, this.store.get()));
    requestAnimationFrame((t) => this.#loop(t));
  }

  get panelOpen() {
    return this.panel?.isOpen ?? false;
  }

  setBusy(busy) {
    this.busy = busy;
  }

  /* ---------------------------------------------------------------- world */

  #createWorld({ intro }) {
    const state = this.store.get();
    let spawn = null;
    if (intro) {
      // Start the donut right next to the menu so the first thing you see is where it lives.
      const icon = this.#iconWorld();
      spawn = { x: icon.x - 0.2, y: icon.y - 0.2, radius: 0.05 };
    }
    return new World({
      seed: state.seed,
      aspect: this.view.cssW / this.view.cssH,
      params: worldParams(state),
      spawn,
      introDuration: intro && !reducedMotion ? 1.4 : 0,
    });
  }

  #toWorld(clientX, clientY) {
    const { cssW, cssH } = this.view;
    const unit = Math.min(cssW, cssH);
    return { x: (clientX - cssW / 2) / unit, y: (cssH / 2 - clientY) / unit };
  }

  #iconWorld() {
    return this.#toWorld(this.trigger.cx, this.trigger.cy);
  }

  #measure() {
    const cssW = Math.max(1, this.canvas.clientWidth || innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || innerHeight);
    const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
    const cap = Math.sqrt(MAX_PIXELS / (cssW * cssH));
    const scale = Math.max(0.5, Math.min(dpr, cap) * this.view.governor);
    this.view = { ...this.view, cssW, cssH, scale };
    this.renderer.resize(Math.round(cssW * scale), Math.round(cssH * scale));
    this.trigger.measure();
    this.world?.setAspect(cssW / cssH);
  }

  /** Stipple cell size in drawing-buffer pixels (1 CSS px at grain 1, like the original). */
  #grainPx() {
    return Math.max(1, Math.round(this.view.scale * this.store.get().grain));
  }

  /* ----------------------------------------------------------------- loop */

  #loop(now) {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const state = this.store.get();
    const { world } = this;

    if (this.listener.active) {
      const { level, onset } = this.listener.sample(dt);
      world.level = level;
      if (onset && !this.paused) world.pulse(onset);
    } else {
      world.level = 0;
    }
    world.gravity.x = this.tilt.active ? this.tilt.x : 0;
    world.gravity.y = this.tilt.active ? this.tilt.y : 0;

    if (!this.paused) {
      world.advance(dt * state.speed);
      if (state.hueDrift) this.hue += dt * HUE_DRIFT_SPEED;
    }
    this.sonifier.play(world.drainEvents(), world.aspect);

    World.clearFrame(this.frame);
    world.pack(this.frame);
    this.renderer.render(
      this.frame,
      buildLook(state, { grain: this.#grainPx(), hueAngle: this.hue }),
    );

    const icon = this.#iconWorld();
    this.trigger.update(dt, { fieldCharge: world.chargeAt(icon.x, icon.y), open: this.panelOpen });
    this.studio.renderPreview();

    if (this.recorder) $('rec-time').textContent = formatClock(this.recorder.elapsed);
    document.body.classList.toggle(
      'is-idle',
      !this.panelOpen && now - this.lastActivity > 2500 && this.primary === null,
    );
    this.#govern(now, dt);
    requestAnimationFrame((t) => this.#loop(t));
  }

  /** If the device struggles, render fewer pixels (dots stay crisp, just a little larger). */
  #govern(now, dt) {
    if (this.busy || this.recorder || dt <= 0 || dt >= 0.1 || document.hidden) return;
    this.slowEma += (dt - this.slowEma) * 0.05;
    if (this.slowEma > 0.042 && this.view.governor > 0.55 && now - this.lastGovern > 2500) {
      this.view.governor *= 0.8;
      this.lastGovern = now;
      this.#measure();
    }
  }

  /* ---------------------------------------------------------------- input */

  #bindPointer() {
    const { canvas } = this;
    const setPointer = (e) => {
      const p = this.#toWorld(e.clientX, e.clientY);
      this.world.pointer.x = p.x;
      this.world.pointer.y = p.y;
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.sonifier.wake();
      this.trigger.notePointer(e);
      this.trigger.noteInteraction();
      this.lastActivity = performance.now();
      if (this.primary !== null) {
        // Extra fingers make ripples.
        const p = this.#toWorld(e.clientX, e.clientY);
        this.world.tap(p.x, p.y);
        return;
      }
      this.primary = e.pointerId;
      canvas.setPointerCapture?.(e.pointerId);
      this.press = { t: performance.now(), x: e.clientX, y: e.clientY, moved: false };
      setPointer(e);
      this.world.pointer.down = true;
    });

    addEventListener('pointermove', (e) => {
      this.trigger.notePointer(e);
      this.lastActivity = performance.now();
      if (e.pointerId === this.primary || (this.primary === null && e.pointerType === 'mouse')) {
        setPointer(e);
      }
      if (this.press && e.pointerId === this.primary) {
        if (Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 8) {
          this.press.moved = true;
        }
      }
    });

    const end = (e) => {
      if (e.pointerId !== this.primary) return;
      const { press } = this;
      this.primary = null;
      this.press = null;
      this.world.pointer.down = false;
      if (e.type === 'pointerup' && press && !press.moved && performance.now() - press.t < 280) {
        const p = this.#toWorld(e.clientX, e.clientY);
        this.world.tap(p.x, p.y);
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  #bindKeyboard() {
    const typing = (el) =>
      el?.tagName === 'SELECT' ||
      el?.tagName === 'TEXTAREA' ||
      (el?.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'color'].includes(el.type));

    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        if (this.panelOpen) {
          e.preventDefault();
          this.panel.close();
        }
        return;
      }
      if (typing(e.target) || e.repeat) return;
      // Space activates buttons and toggles; only take it over on the canvas itself.
      if (e.key === ' ' && e.target !== document.body && e.target !== this.canvas) return;

      const action = {
        m: () => this.panel.toggle(),
        s: () => this.snapshot(),
        r: () => this.toggleRecording(),
        f: () => this.toggleFullscreen(),
        ' ': () => this.togglePause(),
        n: () => this.reseed(),
        e: () => this.store.set({ ecosystem: !this.store.get().ecosystem }),
        c: () => this.store.set(randomPalette()),
        i: () => this.invert(),
        1: () => this.spawn(KIND.DRIFTER, true),
        2: () => this.spawn(KIND.VOID, true),
        3: () => this.spawn(KIND.SEED, true),
        '?': () => this.panel.open('group-about'),
      }[e.key.toLowerCase()];
      if (action) {
        e.preventDefault();
        action();
      }
    });
  }

  #bindActions() {
    const handlers = {
      snapshot: () => this.snapshot(),
      record: () => this.toggleRecording(),
      invert: () => this.invert(),
      shuffle: () => this.store.set(randomPalette()),
      reseed: () => this.reseed(),
      'share-link': () => this.shareLink(),
      fullscreen: () => this.toggleFullscreen(),
      reset: () => this.reset(),
    };
    $('panel').addEventListener('click', (e) => {
      const target = e.target.closest('[data-action], [data-spawn]');
      if (!target) return;
      if (target.dataset.spawn) {
        const kind = { drifter: KIND.DRIFTER, void: KIND.VOID, seed: KIND.SEED }[
          target.dataset.spawn
        ];
        this.spawn(kind, false);
      } else {
        handlers[target.dataset.action]?.();
      }
    });
    $('rec-pill').addEventListener('click', () => this.stopRecording());

    const root = document.documentElement;
    const canFullscreen = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!canFullscreen) document.querySelector('[data-action="fullscreen"]').hidden = true;
    if (!liveRecordingSupported(this.canvas)) {
      document.querySelector('[data-action="record"]').disabled = true;
    }
  }

  #bindSenses() {
    if (!audioSupported()) $('sense-sound').hidden = true;
    if (!Listener.supported()) $('sense-listen').hidden = true;
    if (Tilt.supported()) $('sense-tilt').hidden = false;

    const listen = document.querySelector('[data-sense="listen"]');
    listen.addEventListener('change', async () => {
      if (!listen.checked) {
        this.listener.stop();
        return;
      }
      try {
        await this.listener.start();
        toast('Listening — make some noise');
      } catch {
        listen.checked = false;
        toast('Microphone unavailable or not allowed');
      }
    });

    const tilt = document.querySelector('[data-sense="tilt"]');
    tilt.addEventListener('change', async () => {
      if (!tilt.checked) {
        this.tilt.stop();
        return;
      }
      try {
        await this.tilt.start();
        toast('Tilt your phone');
      } catch {
        tilt.checked = false;
        toast('Motion sensors unavailable or not allowed');
      }
    });
  }

  /* ------------------------------------------------------------- settings */

  #onSettings(state, changed) {
    if (changed.has('seed')) {
      this.world = this.#createWorld({ intro: false });
    } else if (WORLD_KEYS.some((k) => changed.has(k))) {
      this.world.configure(worldParams(state));
    }
    if (COLOR_KEYS.some((k) => changed.has(k))) this.#applyTheme(state);
    if (changed.has('sound')) {
      if (state.sound) this.sonifier.enable();
      else this.sonifier.disable();
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => savePersisted(this.storage, this.store.get()), 300);
  }

  #applyTheme(state) {
    const root = document.documentElement;
    root.style.setProperty('--paper', state.paper);
    // The art can use any ink; the interface text must stay readable.
    root.style.setProperty('--ink', readableInk(state.paper, state.ink));
    root.style.setProperty('--accent', state.accent);
    root.classList.toggle('theme-dark', luminance(state.paper) < 0.25);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', state.paper);
  }

  /* -------------------------------------------------------------- actions */

  reseed() {
    this.store.set({ seed: randomSeed() });
    toast(`Seed ${this.store.get().seed}`);
  }

  invert() {
    const { paper, ink } = this.store.get();
    this.store.set({ paper: ink, ink: paper });
  }

  reset() {
    this.store.set(defaults({ reducedMotion, seed: this.store.get().seed }));
    this.hue = 0;
    toast('Back to the original');
  }

  togglePause() {
    this.paused = !this.paused;
    $('paused').hidden = !this.paused;
  }

  spawn(kind, atPointer) {
    if (!this.store.get().ecosystem) this.store.set({ ecosystem: true });
    const { world } = this;
    const p = atPointer
      ? world.pointer
      : {
          x: (Math.random() - 0.5) * world.halfWidth * 1.6,
          y: (Math.random() - 0.5) * world.halfHeight * 1.6,
        };
    world.spawnAt(kind, p.x, p.y);
  }

  toggleFullscreen() {
    const d = document;
    const root = d.documentElement;
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      (d.exitFullscreen || d.webkitExitFullscreen)?.call(d);
    } else {
      const request = root.requestFullscreen || root.webkitRequestFullscreen;
      request?.call(root)?.catch?.(() => toast('Fullscreen was blocked'));
    }
  }

  async shareLink() {
    const url = `${location.origin}${location.pathname}#${encodeShare(this.store.get())}`;
    if (prefersShareSheet() && navigator.share) {
      try {
        await navigator.share({ title: 'Sloppy Donut', url });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied — it recreates this exact look');
    } catch {
      prompt('Copy this link:', url);
    }
  }

  async snapshot() {
    if (this.busy) return;
    const flash = $('flash');
    flash.classList.remove('is-on');
    void flash.offsetWidth;
    flash.classList.add('is-on');

    const state = this.store.get();
    const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
    const k = Math.min(1, 8192 / (Math.max(this.view.cssW, this.view.cssH) * dpr));
    const width = Math.round(this.view.cssW * dpr * k);
    const height = Math.round(this.view.cssH * dpr * k);
    const grain = Math.max(1, Math.round(dpr * k * state.grain));
    try {
      const blob = await renderStill({
        world: this.world,
        width,
        height,
        look: buildLook(state, { grain, hueAngle: this.hue }),
      });
      presentFile({
        blob,
        filename: `sloppy-donut_${timestamp()}.png`,
        kind: 'image',
        detail: `${width} × ${height} PNG`,
      });
    } catch (err) {
      console.error(err);
      toast('Snapshot failed');
    }
  }

  toggleRecording() {
    if (this.recorder) {
      this.stopRecording();
      return;
    }
    if (!liveRecordingSupported(this.canvas)) {
      toast('Recording isn’t supported in this browser');
      return;
    }
    const recorder = new LiveRecorder(this.canvas, {
      fps: 60,
      maxSeconds: 30,
      onAutoStop: () => this.stopRecording(),
    });
    try {
      recorder.start();
    } catch (err) {
      toast(err.message);
      return;
    }
    this.recorder = recorder;
    this.panel.close();
    $('rec-pill').hidden = false;
    const button = document.querySelector('[data-action="record"]');
    button.setAttribute('aria-pressed', 'true');
    button.querySelector('[data-label]').textContent = 'Stop recording';
  }

  async stopRecording() {
    const recorder = this.recorder;
    if (!recorder) return;
    this.recorder = null;
    const seconds = recorder.elapsed;
    $('rec-pill').hidden = true;
    const button = document.querySelector('[data-action="record"]');
    button.setAttribute('aria-pressed', 'false');
    button.querySelector('[data-label]').textContent = 'Record clip';
    try {
      const { blob, extension } = await recorder.stop();
      presentFile({
        blob,
        filename: `sloppy-donut_${timestamp()}.${extension}`,
        kind: 'video',
        detail: `${formatClock(seconds)} clip · ${extension.toUpperCase()}`,
      });
    } catch (err) {
      console.error(err);
      toast('Recording failed');
    }
  }
}

function formatClock(seconds) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function boot() {
  const canvas = $('stage');
  let renderer;
  try {
    renderer = new Renderer(canvas);
  } catch (err) {
    console.error(err);
    canvas.hidden = true;
    $('menu-trigger').hidden = true;
    $('hint').hidden = true;
    $('fallback').hidden = false;
    return;
  }
  const app = new App(canvas, renderer);
  if (import.meta.env?.DEV) globalThis.sloppyDonut = app;
}

boot();
