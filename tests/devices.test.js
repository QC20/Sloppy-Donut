import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_GROUPS,
  DEVICES,
  MAX_EDGE,
  even,
  fitToLimits,
  grainFor,
  suggestDevice,
} from '../src/capture/devices.js';

describe('wallpaper devices', () => {
  it('have unique ids and sensible sizes', () => {
    assert.equal(new Set(DEVICES.map((d) => d.id)).size, DEVICES.length);
    for (const d of DEVICES) {
      assert.ok(d.w > 0 && d.h > 0 && d.w <= MAX_EDGE && d.h <= MAX_EDGE, d.id);
      assert.ok(d.scale >= 1, d.id);
    }
  });

  it('lists phones and tablets in portrait', () => {
    for (const g of DEVICE_GROUPS.filter((g) =>
      ['iPhone', 'Android', 'Tablet'].includes(g.label),
    )) {
      for (const d of g.items) assert.ok(d.h > d.w, d.id);
    }
  });

  it('rounds video sizes up to even numbers', () => {
    assert.equal(even(1179), 1180);
    assert.equal(even(2556), 2556);
  });

  it('sizes stipple to the screen density', () => {
    assert.equal(grainFor(3, 1), 3);
    assert.equal(grainFor(2.6, 1), 3);
    assert.equal(grainFor(1, 0.5), 1);
  });

  it('shrinks oversized targets but keeps the aspect ratio', () => {
    const p = fitToLimits({ id: 'x', name: 'x', w: 6016, h: 3384, scale: 2 });
    assert.equal(Math.max(p.w, p.h), MAX_EDGE);
    assert.ok(Math.abs(p.w / p.h - 6016 / 3384) < 0.001);
  });

  it('recognises the phone it runs on', () => {
    const iphone16 = { devicePixelRatio: 3, screen: { width: 393, height: 852 } };
    assert.equal(suggestDevice(iphone16), 'iphone-16');
    const landscape = { devicePixelRatio: 3, screen: { width: 852, height: 393 } };
    assert.equal(suggestDevice(landscape), 'iphone-16');
    const laptop = { devicePixelRatio: 2, screen: { width: 1512, height: 982 } };
    assert.equal(suggestDevice(laptop), 'screen');
  });
});
