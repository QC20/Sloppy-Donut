import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim/world.js';
import { composeLoopFrame, planLoop } from '../src/sim/loop-plan.js';

/** The scalar field the shader thresholds, evaluated on the CPU. */
function field(frame, x, y) {
  let total = 0;
  for (let i = 0; i < frame.blobCount; i++) {
    const [bx, by, bz, bw] = frame.blobs.subarray(i * 4, i * 4 + 4);
    const r = Math.hypot(x - bx, y - by);
    total += bw >= 0 ? bz / Math.max(r, 1e-4) : bz * Math.exp(-((r / -bw) ** 2));
  }
  for (let i = 0; i < frame.rippleCount; i++) {
    const [rx, ry, rr, ra] = frame.ripples.subarray(i * 4, i * 4 + 4);
    total += ra * Math.exp(-(((Math.hypot(x - rx, y - ry) - rr) / 0.016) ** 2));
  }
  return total;
}

function maxDifference(a, b, aspect) {
  let worst = 0;
  for (let i = 0; i <= 12; i++) {
    for (let j = 0; j <= 12; j++) {
      const x = (i / 12 - 0.5) * aspect * 0.98;
      const y = (j / 12 - 0.5) * 0.98;
      worst = Math.max(worst, Math.abs(field(a, x, y) - field(b, x, y)));
    }
  }
  return worst;
}

describe('Seamless loop planning', () => {
  const world = new World({ seed: 4242, aspect: 0.46, params: { ecosystem: true } });
  for (let i = 0; i < 240; i++) world.step();
  const aspect = 1179 / 2556;
  const plan = planLoop(world, { aspect, fps: 30, duration: 4 });

  it('simulates the clip plus a cross-fade tail', () => {
    assert.equal(plan.frames, 120);
    assert.equal(plan.blend, 36);
    assert.equal(plan.states.length, plan.frames + plan.blend);
  });

  it('does not touch the live world', () => {
    assert.equal(world.tick, 240);
    assert.equal(world.aspect, 0.46);
  });

  it('starts exactly where the clip ends', () => {
    const first = composeLoopFrame(World.createFrame(), plan, 0);
    const tail = composeLoopFrame(World.createFrame(), { ...plan, blend: 0 }, plan.frames);
    assert.ok(maxDifference(first, tail, aspect) < 1e-5);
  });

  it('wraps around no more abruptly than an ordinary frame step', () => {
    const compose = (k) => composeLoopFrame(World.createFrame(), plan, k);
    const wrap = maxDifference(compose(plan.frames - 1), compose(0), aspect);
    let typical = 0;
    for (let k = 40; k < 60; k++) {
      typical = Math.max(typical, maxDifference(compose(k), compose(k + 1), aspect));
    }
    assert.ok(wrap <= typical * 1.5 + 1e-6, `wrap ${wrap} vs typical ${typical}`);
  });
});
