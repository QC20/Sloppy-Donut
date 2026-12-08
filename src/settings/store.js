/**
 * Settings: schema, validation, share links (URL hash), local persistence and a tiny
 * observable store. No DOM access at import time, so it is unit-testable in Node.
 */
import { PALETTES, findPalette, normalizeHex } from './palettes.js';

/**
 * `url` is the short key used in share links; `persist: false` keeps a value out of
 * localStorage; `share: false` keeps it out of links.
 */
export const SCHEMA = Object.freeze({
  seed: { type: 'int', min: 0, max: 0x7fffffff, def: 1, url: 's', persist: false },
  palette: {
    type: 'enum',
    values: [...PALETTES.map((p) => p.id), 'custom'],
    def: 'original',
    url: 'p',
  },
  paper: { type: 'color', def: PALETTES[0].paper, url: 'pc' },
  ink: { type: 'color', def: PALETTES[0].ink, url: 'ic' },
  accent: { type: 'color', def: PALETTES[0].accent, url: 'ac' },
  hueDrift: { type: 'bool', def: false, url: 'h' },
  blobs: { type: 'int', min: 2, max: 12, def: 6, url: 'b' },
  band: { type: 'float', min: 0.4, max: 2.5, step: 0.05, def: 1, url: 'w' },
  grain: { type: 'float', min: 0.5, max: 4, step: 0.5, def: 1, url: 'g' },
  scale: { type: 'float', min: 0.5, max: 2, step: 0.05, def: 1, url: 'z' },
  speed: { type: 'float', min: 0, max: 3, step: 0.05, def: 1, url: 'v' },
  ecosystem: { type: 'bool', def: false, url: 'e' },
  drifters: { type: 'int', min: 0, max: 12, def: 5, url: 'd' },
  voids: { type: 'int', min: 0, max: 6, def: 2, url: 'o' },
  seeds: { type: 'int', min: 0, max: 20, def: 8, url: 'n' },
  reactions: { type: 'bool', def: true, url: 'r' },
  sound: { type: 'bool', def: false, share: false },
});

export const KEYS = Object.freeze(Object.keys(SCHEMA));
const COLOR_KEYS = ['paper', 'ink', 'accent'];
export const STORAGE_KEY = 'sloppy-donut:settings:v1';

/** Validate and coerce one value. Returns undefined if it cannot be used. */
export function normalize(key, raw) {
  const spec = SCHEMA[key];
  if (!spec || raw === undefined || raw === null) return undefined;
  switch (spec.type) {
    case 'bool':
      if (typeof raw === 'boolean') return raw;
      if (raw === '1' || raw === 'true') return true;
      if (raw === '0' || raw === 'false') return false;
      return undefined;
    case 'int':
    case 'float': {
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(n)) return undefined;
      let v = Math.min(spec.max, Math.max(spec.min, n));
      if (spec.type === 'int') v = Math.round(v);
      else if (spec.step) v = Math.round(v / spec.step) * spec.step;
      return Number(v.toFixed(4));
    }
    case 'enum':
      return spec.values.includes(raw) ? raw : undefined;
    case 'color':
      return normalizeHex(raw) ?? undefined;
    default:
      return undefined;
  }
}

/** Default settings. Motion-sensitive users start with a calmer speed. */
export function defaults({ reducedMotion = false, seed = 1 } = {}) {
  const out = Object.fromEntries(KEYS.map((k) => [k, SCHEMA[k].def]));
  out.seed = seed;
  if (reducedMotion) out.speed = 0.35;
  return out;
}

/** Validate a partial object; unknown or invalid entries are dropped. */
export function sanitize(partial) {
  const out = {};
  if (!partial || typeof partial !== 'object') return out;
  for (const key of KEYS) {
    const v = normalize(key, partial[key]);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * Keep palette and colours consistent: choosing a preset fills in its colours, and
 * editing a colour by hand switches the palette to "custom".
 */
export function reconcilePalette(patch) {
  const next = { ...patch };
  if (next.palette && next.palette !== 'custom') {
    const preset = findPalette(next.palette);
    if (preset) for (const k of COLOR_KEYS) next[k] = preset[k];
  } else if (!('palette' in next) && COLOR_KEYS.some((k) => k in next)) {
    next.palette = 'custom';
  }
  return next;
}

/** Encode settings that differ from the defaults into a compact `a=1&b=2` string. */
export function encodeShare(state) {
  const base = defaults();
  const params = new URLSearchParams();
  for (const key of KEYS) {
    const spec = SCHEMA[key];
    if (spec.share === false || !spec.url) continue;
    if (COLOR_KEYS.includes(key) && state.palette !== 'custom') continue;
    const value = state[key];
    if (key !== 'seed' && value === base[key]) continue;
    if (spec.type === 'bool') params.set(spec.url, value ? '1' : '0');
    else if (spec.type === 'color') params.set(spec.url, String(value).replace('#', ''));
    else params.set(spec.url, String(value));
  }
  return params.toString();
}

/** Decode a share string (with or without the leading `#`). */
export function decodeShare(hash) {
  const text = String(hash ?? '').replace(/^#/, '');
  if (!text) return {};
  const params = new URLSearchParams(text);
  const raw = {};
  for (const key of KEYS) {
    const spec = SCHEMA[key];
    if (!spec.url || spec.share === false || !params.has(spec.url)) continue;
    raw[key] = params.get(spec.url);
  }
  const clean = sanitize(raw);
  if (clean.palette === undefined && COLOR_KEYS.some((k) => k in clean)) clean.palette = 'custom';
  return reconcilePalette(clean);
}

export function loadPersisted(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    const clean = sanitize(parsed);
    delete clean.seed;
    return clean;
  } catch {
    return {};
  }
}

export function savePersisted(storage, state) {
  try {
    const out = {};
    for (const key of KEYS) if (SCHEMA[key].persist !== false) out[key] = state[key];
    storage?.setItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    // Private mode or quota: settings just won't survive a reload.
  }
}

/**
 * Starting state: defaults, then what this browser saved, then a shared link (which wins).
 */
export function initialState({ hash = '', storage = null, reducedMotion = false, seed = 1 } = {}) {
  const shared = decodeShare(hash);
  const saved = reconcilePalette(loadPersisted(storage));
  return { ...defaults({ reducedMotion, seed }), ...saved, ...shared };
}

/**
 * Minimal observable store.
 * @param {Record<string, unknown>} initial
 */
export function createStore(initial) {
  let state = { ...initial };
  const listeners = new Set();
  return {
    get: () => state,
    /** Merge a patch (validated). Listeners get the new state and the changed keys. */
    set(patch) {
      const next = reconcilePalette(sanitize(patch));
      const changed = new Set();
      for (const [k, v] of Object.entries(next)) {
        if (state[k] !== v) changed.add(k);
      }
      if (!changed.size) return changed;
      state = { ...state, ...next };
      for (const fn of listeners) fn(state, changed);
      return changed;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
