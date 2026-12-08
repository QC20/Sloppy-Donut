import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { KIND, World } from '../src/sim/world.js';

/** A world with the ecosystem on but no automatic spawning, and the donut out of the way. */
function lab({ reactions = true } = {}) {
  const w = new World({
    seed: 9,
    aspect: 1.6,
    params: { ecosystem: true, reactions, drifters: 16, voids: 6, seeds: 24 },
  });
  w.entities = [];
  w.timers = { seed: 1e9, drift: 1e9, void: 1e9 };
  for (const b of w.balls) {
    b.x = -0.78;
    b.y = -0.48;
    b.vx = 0;
    b.vy = 0;
  }
  w.params.scale = 0.5; // keep the donut small, in its corner
  return w;
}

const alive = (w, kind) => w.entities.filter((e) => e.kind === kind && !e.dying && !e.dead);
const run = (w, ticks) => {
  for (let i = 0; i < ticks; i++) w.step();
};

describe('World', () => {
  it('is deterministic for a given seed', () => {
    const a = new World({ seed: 1234, aspect: 1.5, params: { ecosystem: true } });
    const b = new World({ seed: 1234, aspect: 1.5, params: { ecosystem: true } });
    run(a, 900);
    run(b, 900);
    assert.deepEqual(a.balls, b.balls);
    assert.deepEqual(a.entities, b.entities);
  });

  it('keeps everything inside the frame, even when pulled outside', () => {
    const w = new World({ seed: 5, aspect: 0.46, params: { ecosystem: true } });
    w.pointer = { down: true, x: 3, y: -3 };
    run(w, 1200);
    const { halfWidth: hx, halfHeight: hy } = w;
    assert.equal(hx, 0.5); // portrait: the short side (width) is one unit
    assert.ok(Math.abs(hy - 0.5 / 0.46) < 1e-12);
    for (const p of [...w.balls, ...w.entities]) {
      assert.ok(p.x >= -hx && p.x <= hx, `x=${p.x}`);
      assert.ok(p.y >= -hy && p.y <= hy, `y=${p.y}`);
    }
  });

  it('stretches positions to the new frame when the aspect ratio changes', () => {
    const w = new World({ seed: 2, aspect: 2 });
    run(w, 120);
    const before = w.balls.map((b) => ({ ...b }));
    w.setAspect(0.5); // landscape 2:1 → portrait 1:2
    w.balls.forEach((b, i) => {
      assert.ok(Math.abs(b.x - before[i].x / 2) < 1e-12);
      assert.ok(Math.abs(b.y - before[i].y * 2) < 1e-12);
      assert.ok(Math.abs(b.x) <= w.halfWidth + 1e-12 && Math.abs(b.y) <= w.halfHeight + 1e-12);
    });
  });

  it('continues identically after snapshot/restore', () => {
    const a = new World({ seed: 77, aspect: 1.2, params: { ecosystem: true } });
    run(a, 300);
    const b = World.restore(a.snapshot());
    run(a, 400);
    run(b, 400);
    assert.deepEqual(b.balls, a.balls);
    assert.deepEqual(b.entities, a.entities);
    assert.equal(b.rng(), a.rng());
  });

  it('grows the donut in during the intro', () => {
    const w = new World({ seed: 1, introDuration: 1 });
    assert.equal(w.ballStrength(1), 0);
    run(w, 60);
    assert.ok(w.ballStrength(1) > 0.03);
  });

  it('adds and removes donut balls when the count changes', () => {
    const w = new World({ seed: 1, params: { blobs: 6 } });
    w.configure({ blobs: 10 });
    assert.equal(w.balls.length, 10);
    w.configure({ blobs: 3 });
    assert.equal(w.balls.length, 3);
  });
});

describe('Ecosystem reactions', () => {
  it('merges gently touching drifters and conserves mass', () => {
    const w = lab();
    w.spawnEntity(KIND.DRIFTER, 0, 0, 0, 0, 1);
    w.spawnEntity(KIND.DRIFTER, 0.03, 0, 0, 0, 0.8);
    run(w, 90);
    const drifters = alive(w, KIND.DRIFTER);
    assert.equal(drifters.length, 1);
    assert.ok(Math.abs(drifters[0].mass - 1.8) < 1e-9);
    assert.ok(w.drainEvents().some((e) => e.type === 'merge'));
  });

  it('shatters drifters that collide fast into seeds', () => {
    const w = lab();
    w.spawnEntity(KIND.DRIFTER, -0.02, 0, 0.6, 0, 1);
    w.spawnEntity(KIND.DRIFTER, 0.02, 0, -0.6, 0, 1);
    run(w, 3);
    assert.equal(alive(w, KIND.DRIFTER).length, 0);
    assert.ok(alive(w, KIND.SEED).length >= 3);
    assert.ok(w.drainEvents().some((e) => e.type === 'shatter'));
  });

  it('divides a drifter that grows too big', () => {
    const w = lab();
    w.spawnEntity(KIND.DRIFTER, 0, 0, 0, 0, 2.5);
    w.spawnEntity(KIND.DRIFTER, 0.05, 0, 0, 0, 1);
    run(w, 120);
    const drifters = alive(w, KIND.DRIFTER);
    assert.equal(drifters.length, 2);
    assert.ok(Math.abs(drifters[0].mass + drifters[1].mass - 3.5) < 1e-9);
    assert.ok(w.drainEvents().some((e) => e.type === 'split'));
  });

  it('annihilates a drifter and a void with a shockwave', () => {
    const w = lab();
    w.spawnEntity(KIND.DRIFTER, 0, 0, 0, 0, 1);
    w.spawnEntity(KIND.VOID, 0.02, 0, 0, 0, 1);
    run(w, 2);
    assert.ok(w.ripples.length > 0);
    assert.ok(w.drainEvents().some((e) => e.type === 'annihilate'));
    run(w, 60);
    assert.equal(w.entities.length, 0);
  });

  it('lets drifters feed on seeds', () => {
    const w = lab();
    w.spawnEntity(KIND.DRIFTER, 0, 0, 0, 0, 1);
    w.spawnEntity(KIND.SEED, 0.02, 0, 0, 0);
    run(w, 60);
    assert.equal(alive(w, KIND.SEED).length, 0);
    assert.ok(Math.abs(alive(w, KIND.DRIFTER)[0].mass - 1.25) < 1e-9);
  });

  it('only bounces when reactions are off', () => {
    const w = lab({ reactions: false });
    w.spawnEntity(KIND.DRIFTER, 0, 0, 0.2, 0, 1);
    w.spawnEntity(KIND.DRIFTER, 0.05, 0, -0.2, 0, 1);
    w.spawnEntity(KIND.VOID, 0.3, 0.2, 0, 0, 1);
    run(w, 120);
    assert.equal(alive(w, KIND.DRIFTER).length, 2);
    assert.equal(alive(w, KIND.VOID).length, 1);
  });

  it('fades every creature out when the ecosystem is switched off', () => {
    const w = new World({ seed: 3, params: { ecosystem: true } });
    run(w, 300);
    assert.ok(w.entities.length > 0);
    w.configure({ ecosystem: false });
    run(w, 120);
    assert.equal(w.entities.length, 0);
  });

  it('never produces NaN, even as ripples expire mid-push', () => {
    const w = new World({ seed: 4242, aspect: 0.46, params: { ecosystem: true } });
    const finite = (p) => ['x', 'y', 'vx', 'vy'].every((k) => Number.isFinite(p[k]));
    for (let i = 0; i < 60 * 60; i++) {
      w.step();
      if (i % 30 === 0) w.tap(0, 0);
      assert.ok(w.balls.every(finite) && w.entities.every(finite), `tick ${w.tick}`);
    }
  });

  it('keeps populations within their caps', () => {
    const w = new World({
      seed: 8,
      params: { ecosystem: true, drifters: 12, voids: 6, seeds: 20 },
    });
    run(w, 60 * 90);
    assert.ok(alive(w, KIND.DRIFTER).length <= 16);
    assert.ok(alive(w, KIND.VOID).length <= 6);
    assert.ok(alive(w, KIND.SEED).length <= 24);
  });
});

describe('World#pack', () => {
  it('packs one blob per ball and living creature, linear in weight', () => {
    const w = lab();
    w.spawnEntity(KIND.DRIFTER, 0.2, 0.1, 0, 0, 1).life = 1;
    w.spawnEntity(KIND.VOID, -0.2, 0.1, 0, 0, 1).life = 1;
    const full = w.pack(World.createFrame());
    const half = w.pack(World.createFrame(), 0.5);
    assert.equal(full.blobCount, w.balls.length + 2);
    assert.equal(full.rippleCount, 1); // the void's halo
    for (let i = 0; i < full.blobCount; i++) {
      assert.ok(Math.abs(half.blobs[i * 4 + 2] - full.blobs[i * 4 + 2] * 0.5) < 1e-6);
    }
    const voidBlob = full.blobs.subarray((full.blobCount - 1) * 4, full.blobCount * 4);
    assert.ok(voidBlob[2] < 0 && voidBlob[3] < 0, 'voids are encoded as negative gaussians');
  });
});
