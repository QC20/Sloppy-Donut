import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY,
  createStore,
  decodeShare,
  defaults,
  encodeShare,
  initialState,
  normalize,
  savePersisted,
} from '../src/settings/store.js';
import {
  PALETTES,
  contrast,
  hexToRgb,
  randomPalette,
  rgbToHex,
  rotateHue,
} from '../src/settings/palettes.js';
import { createRng } from '../src/sim/rng.js';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

describe('settings', () => {
  it('validates and clamps values', () => {
    assert.equal(normalize('blobs', 99), 12);
    assert.equal(normalize('blobs', '7.6'), 8);
    assert.equal(normalize('band', 1.234), 1.25);
    assert.equal(normalize('grain', 0.1), 0.5);
    assert.equal(normalize('ecosystem', '1'), true);
    assert.equal(normalize('ink', 'FF00AA'), '#ff00aa');
    assert.equal(normalize('ink', 'red'), undefined);
    assert.equal(normalize('palette', 'nope'), undefined);
    assert.equal(normalize('blobs', 'abc'), undefined);
  });

  it('round-trips a look through a share link', () => {
    const state = {
      ...defaults({ seed: 31337 }),
      palette: 'riso',
      blobs: 9,
      ecosystem: true,
      speed: 1.5,
    };
    const decoded = decodeShare(`#${encodeShare(state)}`);
    assert.deepEqual(
      { ...defaults(), ...decoded },
      {
        ...defaults(),
        seed: 31337,
        palette: 'riso',
        blobs: 9,
        ecosystem: true,
        speed: 1.5,
        ...pick('riso'),
      },
    );
  });

  it('keeps share links short', () => {
    const link = encodeShare(defaults({ seed: 5 }));
    assert.equal(link, 's=5');
  });

  it('carries custom colours in links', () => {
    const state = {
      ...defaults(),
      palette: 'custom',
      paper: '#101010',
      ink: '#fafafa',
      accent: '#00ff00',
    };
    const decoded = decodeShare(encodeShare(state));
    assert.equal(decoded.palette, 'custom');
    assert.equal(decoded.ink, '#fafafa');
  });

  it('ignores garbage in links', () => {
    assert.deepEqual(decodeShare('#b=lots&zz=1&p=<script>'), {});
  });

  it('prefers a shared link over saved settings, and never restores the seed', () => {
    const storage = memoryStorage();
    savePersisted(storage, {
      ...defaults({ seed: 99 }),
      blobs: 4,
      palette: 'night',
      ...pick('night'),
    });
    assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).seed, undefined);
    const fromSaved = initialState({ storage, seed: 7 });
    assert.equal(fromSaved.blobs, 4);
    assert.equal(fromSaved.palette, 'night');
    assert.equal(fromSaved.seed, 7);
    const fromLink = initialState({ storage, seed: 7, hash: '#s=123&b=10' });
    assert.equal(fromLink.blobs, 10);
    assert.equal(fromLink.seed, 123);
  });

  it('starts calmer for people who prefer reduced motion', () => {
    assert.ok(defaults({ reducedMotion: true }).speed < 1);
  });
});

describe('store', () => {
  it('reports exactly what changed and keeps palettes consistent', () => {
    const store = createStore(defaults());
    const seen = [];
    store.subscribe((_, changed) => seen.push([...changed].sort()));
    store.set({ palette: 'moss' });
    assert.deepEqual(seen.at(-1), ['accent', 'ink', 'palette', 'paper']);
    store.set({ ink: '#123456' });
    assert.equal(store.get().palette, 'custom');
    assert.equal(store.set({ ink: '#123456' }).size, 0);
    assert.equal(seen.length, 2);
  });
});

describe('palettes', () => {
  it('converts colours both ways', () => {
    assert.equal(rgbToHex(hexToRgb('#e8432a')), '#e8432a');
  });

  it('rotating hue by zero changes nothing', () => {
    const rgb = hexToRgb('#6b2fd6');
    rotateHue(rgb, 0).forEach((c, i) => assert.ok(Math.abs(c - rgb[i]) < 0.01));
  });

  it('presets are readable', () => {
    for (const p of PALETTES) assert.ok(contrast(p.paper, p.ink) >= 4.5, p.id);
  });

  it('random palettes are readable', () => {
    const rng = createRng(1);
    for (let i = 0; i < 50; i++) {
      const p = randomPalette(rng);
      assert.ok(contrast(p.paper, p.ink) >= 4.5);
    }
  });
});

function pick(id) {
  const { paper, ink, accent } = PALETTES.find((p) => p.id === id);
  return { paper, ink, accent };
}
