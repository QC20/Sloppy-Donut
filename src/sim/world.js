/**
 * The Sloppy Donut simulation.
 *
 * It is DOM-free and deterministic for a given seed and input sequence, so the same
 * code drives the live view, the offline wallpaper renderer and the unit tests.
 *
 * World units: the frame's *short* side is 1 unit, so a phone in portrait shows the
 * same composition as a laptop in landscape. It is centred on the origin with y
 * pointing up (the GL convention used by the shader).
 *
 * The "donut" is the original sketch: a handful of charges pushed around by a slowly
 * rotating force, integrated with 10 substeps per tick. Everything else (drifters,
 * seeds, voids and ripples) is the optional ecosystem layered on top.
 */
import { createRng } from './rng.js';

export const TICK_RATE = 60;
const DT = 1 / TICK_RATE;
const SUBSTEPS = 10;
/** Ball velocities are stored per substep; multiply by this to get world units/second. */
const BALL_V_TO_WORLD = SUBSTEPS * TICK_RATE;
/** The original sketch worked in screen pixels; this maps its constants onto world units. */
const PX = 1 / 1000;
const MAX_TICKS_PER_ADVANCE = 8;
const TAU = Math.PI * 2;

export const KIND = Object.freeze({ DRIFTER: 1, SEED: 2, VOID: 3 });
export const LIMITS = Object.freeze({ balls: 12, drifters: 16, seeds: 24, voids: 6, ripples: 10 });

/** Capacity of the shader uniform arrays. Sized for two blended world states (loop export). */
export const MAX_BLOBS = 128;
export const MAX_RIPPLES = 32;

const DRIFTER_K = 0.028; // field strength per unit of mass
const SEED_MASS = 0.25;
const DRIFTER_MAX_MASS = 3;
const VOID_SIGMA = 0.034; // width of a void's gaussian hole per unit of mass
const VOID_DEPTH = 1.6;
const VOID_MAX_MASS = 2.6;
const SHATTER_SPEED = 0.55; // relative speed (world/s) above which drifters shatter instead of merging

export const DEFAULT_PARAMS = Object.freeze({
  blobs: 6,
  scale: 1,
  ecosystem: false,
  drifters: 5,
  voids: 2,
  seeds: 8,
  reactions: true,
});

const CAP = {
  [KIND.DRIFTER]: LIMITS.drifters,
  [KIND.SEED]: LIMITS.seeds,
  [KIND.VOID]: LIMITS.voids,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const easeOutCubic = (t) => 1 - (1 - t) ** 3;

/** Distance at which an entity's own contour sits (used for contact tests). */
function reach(e) {
  return e.kind === KIND.VOID ? VOID_SIGMA * e.mass * 1.2 : DRIFTER_K * e.mass;
}

export class World {
  /**
   * @param {object} [options]
   * @param {number} [options.seed]
   * @param {number} [options.aspect] width / height of the frame
   * @param {Partial<typeof DEFAULT_PARAMS>} [options.params]
   * @param {{x:number,y:number,radius:number}|null} [options.spawn] cluster the donut here
   * @param {number} [options.introDuration] seconds for the donut to grow in (0 = instant)
   */
  constructor({ seed = 1, aspect = 1, params = {}, spawn = null, introDuration = 0 } = {}) {
    this.seed = seed >>> 0;
    this.rng = createRng(this.seed);
    this.aspect = aspect;
    this.tick = 0;
    this.acc = 0;
    this.params = { ...DEFAULT_PARAMS, ...params };
    this.balls = [];
    this.entities = [];
    this.ripples = [];
    this.events = [];
    this.pointer = { down: false, x: 0, y: 0 };
    this.gravity = { x: 0, y: 0 };
    this.level = 0; // external energy (microphone), 0..1
    this.swell = 0; // temporary growth after the donut absorbs seeds
    this.introDuration = introDuration;
    this.intro = introDuration > 0 ? 0 : 1;
    this.timers = { seed: 30, drift: 20, void: 90 };
    this.nextId = 1;
    this.ecoActive = false;

    this.#spawnBalls(clamp(this.params.blobs, 2, LIMITS.balls), spawn);
    if (this.params.ecosystem) this.#bootstrapEcosystem();
    this.ecoActive = this.params.ecosystem;
  }

  get time() {
    return this.tick * DT;
  }

  get halfWidth() {
    return Math.max(this.aspect, 1) / 2;
  }

  get halfHeight() {
    return Math.max(1 / this.aspect, 1) / 2;
  }

  /** Factors that map positions from one aspect ratio's frame onto another's. */
  static remap(fromAspect, toAspect) {
    return {
      x: Math.max(toAspect, 1) / Math.max(fromAspect, 1),
      y: Math.max(1 / toAspect, 1) / Math.max(1 / fromAspect, 1),
    };
  }

  /* ------------------------------------------------------------------ setup */

  #spawnBalls(count, spawn) {
    const { rng } = this;
    const hx = this.halfWidth;
    const hy = this.halfHeight;
    for (let i = 0; i < count; i++) {
      let x;
      let y;
      if (spawn && i > 0) {
        x = spawn.x + rng.range(-1, 1) * spawn.radius;
        y = spawn.y + rng.range(-1, 1) * spawn.radius;
      } else if (spawn) {
        // Ball 0 barely moves (it is the anchor in the original sketch), so keep it
        // away from the spawn point or it would pin the cluster there forever.
        let tries = 0;
        do {
          x = rng.range(-0.8, 0.8) * hx;
          y = rng.range(-0.8, 0.8) * hy;
        } while (Math.hypot(x - spawn.x, y - spawn.y) < 0.45 && ++tries < 12);
      } else {
        x = rng.range(-hx, hx);
        y = rng.range(-hy, hy);
      }
      this.balls.push({
        x: clamp(x, -hx, hx),
        y: clamp(y, -hy, hy),
        vx: rng() * PX,
        vy: rng() * PX,
      });
    }
  }

  /**
   * Apply new parameters. Safe to call every time settings change.
   * @param {Partial<typeof DEFAULT_PARAMS>} next
   */
  configure(next) {
    this.params = { ...this.params, ...next };
    const want = clamp(Math.round(this.params.blobs), 2, LIMITS.balls);
    if (this.balls.length < want) {
      const c = this.centroid();
      while (this.balls.length < want) {
        this.balls.push({
          x: clamp(c.x + this.rng.range(-0.08, 0.08), -this.halfWidth, this.halfWidth),
          y: clamp(c.y + this.rng.range(-0.08, 0.08), -this.halfHeight, this.halfHeight),
          vx: 0,
          vy: 0,
        });
      }
    } else if (this.balls.length > want) {
      this.balls.length = want;
    }
    if (this.params.ecosystem && !this.ecoActive) this.#bootstrapEcosystem();
    this.ecoActive = this.params.ecosystem;
  }

  /** Change the frame's aspect ratio, stretching positions to the new frame. */
  setAspect(aspect) {
    if (!(aspect > 0) || aspect === this.aspect) return;
    const k = World.remap(this.aspect, aspect);
    for (const p of [...this.balls, ...this.entities, ...this.ripples]) {
      p.x *= k.x;
      p.y *= k.y;
    }
    this.aspect = aspect;
  }

  /* --------------------------------------------------------------- stepping */

  /** Advance by `dt` seconds of simulated time using fixed 60 Hz ticks. */
  advance(dt) {
    if (!(dt > 0)) return;
    this.acc += dt * TICK_RATE;
    let n = Math.floor(this.acc);
    this.acc -= n;
    if (n > MAX_TICKS_PER_ADVANCE) n = MAX_TICKS_PER_ADVANCE;
    for (let i = 0; i < n; i++) this.step();
  }

  step() {
    this.tick++;
    if (this.intro < 1) this.intro = Math.min(1, this.intro + DT / this.introDuration);
    this.swell *= 0.985;
    this.#stepDonut();
    if (this.entities.length || this.params.ecosystem) this.#stepEntities();
    this.#stepRipples();
    this.#populate();
    if (this.entities.some((e) => e.dead)) this.entities = this.entities.filter((e) => !e.dead);
  }

  /** The original sketch's motion, ported 1:1 into world units. */
  #stepDonut() {
    const { balls, pointer, gravity } = this;
    const n = balls.length;
    const hx = this.halfWidth;
    const hy = this.halfHeight;
    const angle = this.tick / 100;
    const fx = Math.cos(angle) * 0.015 * PX;
    const fy = Math.sin(angle) * 0.015 * PX;
    const gx = gravity.x * 6e-6;
    const gy = gravity.y * 6e-6;
    const pull = 0.001 / SUBSTEPS;

    for (let s = 0; s < SUBSTEPS; s++) {
      for (let i = 0; i < n; i++) {
        const b = balls[i];
        // Ball i is pushed i times harder, spread over 0..5 whatever the count.
        const k = (i * 5) / (n - 1) / SUBSTEPS;
        let vx = b.vx + fx * k + gx;
        let vy = b.vy + fy * k + gy;
        if (pointer.down) {
          vx += (pointer.x - b.x) * pull;
          vy += (pointer.y - b.y) * pull;
        }
        let x = b.x + vx;
        let y = b.y + vy;
        if (x < -hx) {
          x = -hx;
          vx = Math.abs(vx);
        } else if (x > hx) {
          x = hx;
          vx = -Math.abs(vx);
        }
        if (y < -hy) {
          y = -hy;
          vy = Math.abs(vy);
        } else if (y > hy) {
          y = hy;
          vy = -Math.abs(vy);
        }
        b.x = x;
        b.y = y;
        b.vx = vx * 0.99;
        b.vy = vy * 0.99;
      }
    }
  }

  /** Field strength of donut ball `i` right now. */
  ballStrength(i) {
    return (
      0.03 *
      (Math.sin(this.time * 0.01 + (i + 1) / 6) + 1) *
      this.params.scale *
      (1 + this.swell + this.level * 0.8) *
      easeOutCubic(this.intro)
    );
  }

  centroid() {
    const { balls } = this;
    let x = 0;
    let y = 0;
    // Skip the anchor ball when there is a cluster to look at.
    const from = balls.length > 2 ? 1 : 0;
    for (let i = from; i < balls.length; i++) {
      x += balls[i].x;
      y += balls[i].y;
    }
    const n = balls.length - from || 1;
    return { x: x / n, y: y / n };
  }

  /* ---------------------------------------------------------------- ecosystem */

  #count(kind) {
    let n = 0;
    for (const e of this.entities) if (e.kind === kind && !e.dying && !e.dead) n++;
    return n;
  }

  /** Spawn an entity, respecting the hard caps. Returns it, or null if full. */
  spawnEntity(kind, x, y, vx = 0, vy = 0, mass) {
    if (this.#count(kind) >= CAP[kind]) return null;
    const { rng } = this;
    const e = {
      id: this.nextId++,
      kind,
      x: clamp(x, -this.halfWidth, this.halfWidth),
      y: clamp(y, -this.halfHeight, this.halfHeight),
      vx,
      vy,
      mass:
        mass ??
        (kind === KIND.SEED
          ? SEED_MASS
          : kind === KIND.VOID
            ? rng.range(0.9, 1.4)
            : rng.range(0.7, 1.3)),
      life: 0,
      fade: 0.6,
      dying: false,
      dead: false,
      age: 0,
      span: kind === KIND.SEED ? rng.range(9, 15) : Infinity,
      heading: rng() * TAU,
      grow: 0,
      into: 0, // id of the entity absorbing this one; -1 = the donut
      intoBall: -1,
    };
    this.entities.push(e);
    return e;
  }

  #randomInterior(margin = 0.08) {
    const { rng } = this;
    const c = this.centroid();
    let x = 0;
    let y = 0;
    for (let tries = 0; tries < 8; tries++) {
      x = rng.range(-this.halfWidth + margin, this.halfWidth - margin);
      y = rng.range(-this.halfHeight + margin, this.halfHeight - margin);
      if (Math.hypot(x - c.x, y - c.y) > 0.28) break;
    }
    return { x, y };
  }

  #spawnFromEdge(kind) {
    const { rng } = this;
    const hx = this.halfWidth;
    const hy = this.halfHeight;
    const side = Math.floor(rng() * 4);
    const along = rng.range(-0.8, 0.8);
    const speed = rng.range(0.1, 0.2);
    const drift = rng.range(-0.08, 0.08);
    if (side === 0) return this.spawnEntity(kind, -hx + 0.01, along * hy, speed, drift);
    if (side === 1) return this.spawnEntity(kind, hx - 0.01, along * hy, -speed, drift);
    if (side === 2) return this.spawnEntity(kind, along * hx, -hy + 0.01, drift, speed);
    return this.spawnEntity(kind, along * hx, hy - 0.01, drift, -speed);
  }

  #shedSeed() {
    const { rng, balls } = this;
    if (balls.length < 2) return;
    const i = 1 + Math.floor(rng() * (balls.length - 1));
    const b = balls[i];
    const a = rng() * TAU;
    const r = this.ballStrength(i) * 1.1;
    const speed = rng.range(0.25, 0.45);
    this.spawnEntity(
      KIND.SEED,
      b.x + Math.cos(a) * r,
      b.y + Math.sin(a) * r,
      Math.cos(a) * speed + b.vx * BALL_V_TO_WORLD * 0.3,
      Math.sin(a) * speed + b.vy * BALL_V_TO_WORLD * 0.3,
    );
  }

  #bootstrapEcosystem() {
    const p = this.params;
    for (let i = 0; i < Math.ceil(p.drifters * 0.6); i++) {
      const { x, y } = this.#randomInterior();
      this.spawnEntity(
        KIND.DRIFTER,
        x,
        y,
        this.rng.range(-0.05, 0.05),
        this.rng.range(-0.05, 0.05),
      );
    }
    for (let i = 0; i < Math.ceil(p.voids * 0.5); i++) this.#spawnFromEdge(KIND.VOID);
    for (let i = 0; i < Math.ceil(p.seeds * 0.4); i++) this.#shedSeed();
    this.timers = { seed: 20, drift: 60, void: 120 };
  }

  /** Spawn something by hand (keyboard shortcuts, menu buttons). */
  spawnAt(kind, x, y) {
    const { rng } = this;
    if (kind === KIND.SEED) {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU + rng() * 0.6;
        const s = rng.range(0.3, 0.55);
        this.spawnEntity(KIND.SEED, x, y, Math.cos(a) * s, Math.sin(a) * s);
      }
    } else {
      this.spawnEntity(kind, x, y, rng.range(-0.05, 0.05), rng.range(-0.05, 0.05));
    }
    this.#addRipple(x, y, { amp: 0.9, life: 0.9, speed: 0.3, push: 0.2 });
    this.events.push({ type: 'spawn', kind, x, y });
  }

  #stepEntities() {
    const { entities, rng, pointer, gravity, params } = this;
    const hx = this.halfWidth;
    const hy = this.halfHeight;

    // Behaviour and integration.
    for (const e of entities) {
      if (e.dead) continue;
      e.age += DT;
      if (e.dying) {
        e.life -= DT / e.fade;
        if (e.life <= 0) {
          e.dead = true;
          continue;
        }
      } else if (e.life < 1) {
        e.life = Math.min(1, e.life + DT / 0.6);
      }
      if (e.grow > e.mass) e.mass = Math.min(e.grow, e.mass + DT * 0.6);

      if (e.into) {
        this.#absorbStep(e);
        continue;
      }

      let ax = 0;
      let ay = 0;
      if (e.kind === KIND.DRIFTER) {
        e.heading += (rng() - 0.5) * 0.5;
        ax += Math.cos(e.heading) * 0.05;
        ay += Math.sin(e.heading) * 0.05;
        // Drifters keep away from voids.
        for (const o of entities) {
          if (o.kind !== KIND.VOID || o.dying || o.dead) continue;
          const dx = e.x - o.x;
          const dy = e.y - o.y;
          const d = Math.hypot(dx, dy);
          if (d > 0 && d < 0.3) {
            const f = (0.25 * (1 - d / 0.3)) / d;
            ax += dx * f;
            ay += dy * f;
          }
        }
      } else if (e.kind === KIND.SEED) {
        ax += (rng() - 0.5) * 0.2;
        ay += (rng() - 0.5) * 0.2;
      } else {
        // Voids hunt the nearest drifter and keep their distance from each other.
        let best = null;
        let bestD = 0.7;
        for (const o of entities) {
          if (o === e || o.dying || o.dead) continue;
          const dx = o.x - e.x;
          const dy = o.y - e.y;
          const d = Math.hypot(dx, dy);
          if (o.kind === KIND.DRIFTER && d < bestD) {
            best = o;
            bestD = d;
          } else if (o.kind === KIND.VOID && d > 0 && d < 0.25) {
            const f = (0.2 * (1 - d / 0.25)) / d;
            ax -= dx * f;
            ay -= dy * f;
          }
        }
        if (best && bestD > 0) {
          ax += ((best.x - e.x) / bestD) * 0.16;
          ay += ((best.y - e.y) / bestD) * 0.16;
        } else {
          e.heading += (rng() - 0.5) * 0.3;
          ax += Math.cos(e.heading) * 0.04;
          ay += Math.sin(e.heading) * 0.04;
        }
      }

      if (pointer.down) {
        const dx = pointer.x - e.x;
        const dy = pointer.y - e.y;
        if (e.kind === KIND.VOID) {
          const d = Math.hypot(dx, dy) + 0.05;
          ax -= (dx / d) * (0.5 / (d * 4 + 0.5));
          ay -= (dy / d) * (0.5 / (d * 4 + 0.5));
        } else {
          const k = e.kind === KIND.SEED ? 1.8 : 1.1;
          ax += dx * k;
          ay += dy * k;
        }
      }
      ax += gravity.x * 0.35;
      ay += gravity.y * 0.35;

      const damping = e.kind === KIND.SEED ? 0.975 : e.kind === KIND.VOID ? 0.98 : 0.985;
      e.vx = (e.vx + ax * DT) * damping;
      e.vy = (e.vy + ay * DT) * damping;
      const speed = Math.hypot(e.vx, e.vy);
      if (speed > 1.5) {
        e.vx *= 1.5 / speed;
        e.vy *= 1.5 / speed;
      }
      e.x += e.vx * DT;
      e.y += e.vy * DT;
      if (e.x < -hx) {
        e.x = -hx;
        e.vx = Math.abs(e.vx) * 0.8;
      } else if (e.x > hx) {
        e.x = hx;
        e.vx = -Math.abs(e.vx) * 0.8;
      }
      if (e.y < -hy) {
        e.y = -hy;
        e.vy = Math.abs(e.vy) * 0.8;
      } else if (e.y > hy) {
        e.y = hy;
        e.vy = -Math.abs(e.vy) * 0.8;
      }

      if (e.kind === KIND.SEED && !e.dying && e.age > e.span) {
        if (params.ecosystem && params.reactions && this.#count(KIND.DRIFTER) < params.drifters) {
          e.kind = KIND.DRIFTER;
          e.grow = 0.8;
          e.span = Infinity;
          this.events.push({ type: 'sprout', x: e.x, y: e.y });
        } else {
          e.dying = true;
          e.fade = 1;
        }
      }
    }

    if (params.ecosystem) {
      this.#collideEntities();
      this.#collideDonut();
    }
  }

  /** Pull an entity into whatever is absorbing it; merge once it arrives. */
  #absorbStep(e) {
    let tx;
    let ty;
    let target = null;
    if (e.into === -1) {
      const b = this.balls[e.intoBall];
      if (!b) {
        e.into = 0;
        return;
      }
      tx = b.x;
      ty = b.y;
    } else {
      target = this.entities.find((o) => o.id === e.into);
      if (!target || target.dying || target.dead) {
        e.into = 0;
        return;
      }
      tx = target.x;
      ty = target.y;
    }
    e.x += (tx - e.x) * 0.22;
    e.y += (ty - e.y) * 0.22;
    if (Math.hypot(tx - e.x, ty - e.y) > 0.004) return;

    e.dead = true;
    if (!target) {
      this.swell = Math.min(0.35, this.swell + 0.04);
      this.events.push({ type: 'absorb', x: tx, y: ty });
      return;
    }
    const m = target.mass + e.mass;
    target.vx = (target.vx * target.mass + e.vx * e.mass) / m;
    target.vy = (target.vy * target.mass + e.vy * e.mass) / m;
    if (target.kind === KIND.VOID) {
      target.mass += e.mass * 0.9;
      this.events.push({ type: 'feed', x: tx, y: ty, mass: target.mass });
      if (target.mass > VOID_MAX_MASS) this.#bloom(target);
    } else {
      target.mass = m;
      if (target.grow > 0) target.grow += e.mass;
      const merged = e.kind === KIND.DRIFTER;
      if (merged) this.#addRipple(tx, ty, { amp: 0.9, life: 0.9, speed: 0.32, push: 0 });
      this.events.push({ type: merged ? 'merge' : 'feed', x: tx, y: ty, mass: target.mass });
      if (target.mass > DRIFTER_MAX_MASS) this.#split(target);
    }
  }

  #collideEntities() {
    const { entities, params } = this;
    const n = entities.length;
    for (let i = 0; i < n; i++) {
      const a = entities[i];
      if (a.dead || a.dying || a.into) continue;
      for (let j = i + 1; j < n; j++) {
        const b = entities[j];
        if (a.dead || a.dying || a.into) break;
        if (b.dead || b.dying || b.into) continue;
        if (a.kind === KIND.SEED && b.kind === KIND.SEED) continue;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d = Math.hypot(dx, dy);
        const contact = (reach(a) + reach(b)) * 0.85;
        if (d >= contact) continue;

        const seedA = a.kind === KIND.SEED;
        const seedB = b.kind === KIND.SEED;
        if (!params.reactions) {
          if (seedA || seedB) continue;
          this.#bounce(a, b, dx, dy, d, contact);
          continue;
        }

        if (seedA || seedB) {
          // Drifters and voids feed on seeds.
          const seed = seedA ? a : b;
          const eater = seedA ? b : a;
          seed.into = eater.id;
        } else if (a.kind === KIND.DRIFTER && b.kind === KIND.DRIFTER) {
          const rel = Math.hypot(a.vx - b.vx, a.vy - b.vy);
          if (rel > SHATTER_SPEED) this.#shatter(a, b);
          else if (a.mass >= b.mass) b.into = a.id;
          else a.into = b.id;
        } else if (a.kind === KIND.VOID && b.kind === KIND.VOID) {
          this.#bounce(a, b, dx, dy, d, contact);
        } else {
          this.#annihilate(a, b);
        }
      }
    }
  }

  #bounce(a, b, dx, dy, d, contact) {
    const nx = d > 0 ? dx / d : 1;
    const ny = d > 0 ? dy / d : 0;
    const overlap = (contact - d) / 2;
    a.x += nx * overlap;
    a.y += ny * overlap;
    b.x -= nx * overlap;
    b.y -= ny * overlap;
    const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (vn >= 0) return;
    const j = (-1.85 * vn) / (1 / a.mass + 1 / b.mass);
    a.vx += (j * nx) / a.mass;
    a.vy += (j * ny) / a.mass;
    b.vx -= (j * nx) / b.mass;
    b.vy -= (j * ny) / b.mass;
    this.events.push({ type: 'bump', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }

  /** Entities meet the donut: seeds get eaten, everything else bounces off. */
  #collideDonut() {
    const { balls, entities, params } = this;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      const bs = this.ballStrength(i);
      if (bs < 0.005) continue;
      for (const e of entities) {
        if (e.dead || e.dying || e.into) continue;
        const dx = e.x - b.x;
        const dy = e.y - b.y;
        const d = Math.hypot(dx, dy);
        const contact = (bs + reach(e)) * 0.8;
        if (d >= contact) continue;
        if (e.kind === KIND.SEED) {
          if (params.reactions) {
            e.into = -1;
            e.intoBall = i;
          }
          continue;
        }
        const nx = d > 0 ? dx / d : 1;
        const ny = d > 0 ? dy / d : 0;
        e.x = b.x + nx * contact;
        e.y = b.y + ny * contact;
        const bvx = b.vx * BALL_V_TO_WORLD;
        const bvy = b.vy * BALL_V_TO_WORLD;
        const vn = (e.vx - bvx) * nx + (e.vy - bvy) * ny;
        if (vn < 0) {
          e.vx -= 1.8 * vn * nx;
          e.vy -= 1.8 * vn * ny;
          const kick = (e.kind === KIND.VOID ? 0.12 : 0.06) * vn;
          b.vx += (kick * nx) / BALL_V_TO_WORLD;
          b.vy += (kick * ny) / BALL_V_TO_WORLD;
          this.events.push({ type: 'bump', x: e.x, y: e.y, kind: e.kind });
        }
      }
    }
  }

  #shatter(a, b) {
    const { rng } = this;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const vx = (a.vx * a.mass + b.vx * b.mass) / (a.mass + b.mass);
    const vy = (a.vy * a.mass + b.vy * b.mass) / (a.mass + b.mass);
    const count = clamp(Math.round(((a.mass + b.mass) / SEED_MASS) * 0.5), 3, 8);
    a.dead = true;
    b.dead = true;
    for (let k = 0; k < count; k++) {
      const ang = (k / count) * TAU + rng() * 0.5;
      const s = rng.range(0.45, 0.8);
      const seed = this.spawnEntity(
        KIND.SEED,
        mx,
        my,
        vx + Math.cos(ang) * s,
        vy + Math.sin(ang) * s,
      );
      if (seed) seed.life = 1;
    }
    this.#addRipple(mx, my, { amp: 1.35, life: 1.2, speed: 0.5, push: 0.6 });
    this.events.push({ type: 'shatter', x: mx, y: my, mass: a.mass + b.mass });
  }

  #split(e) {
    const half = e.mass / 2;
    e.mass = half;
    e.grow = 0;
    const s = Math.hypot(e.vx, e.vy) || 1;
    const px = (-e.vy / s) * 0.22;
    const py = (e.vx / s) * 0.22;
    const child = this.spawnEntity(KIND.DRIFTER, e.x, e.y, e.vx - px, e.vy - py, half);
    if (child) {
      child.life = e.life;
      e.vx += px;
      e.vy += py;
    } else {
      e.mass = half * 2;
      return;
    }
    this.#addRipple(e.x, e.y, { amp: 1, life: 0.9, speed: 0.3, push: 0.2 });
    this.events.push({ type: 'split', x: e.x, y: e.y, mass: half });
  }

  #annihilate(a, b) {
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    for (const e of [a, b]) {
      e.dying = true;
      e.fade = 0.18 * Math.max(e.life, 0.01);
    }
    this.#addRipple(x, y, { amp: 1.9, life: 2.2, speed: 0.55, push: 1.6 });
    this.events.push({ type: 'annihilate', x, y, mass: a.mass + b.mass });
  }

  #bloom(v) {
    const { rng } = this;
    v.dying = true;
    v.fade = 0.3;
    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * TAU + rng() * 0.4;
      const s = rng.range(0.35, 0.6);
      this.spawnEntity(KIND.SEED, v.x, v.y, v.vx + Math.cos(ang) * s, v.vy + Math.sin(ang) * s);
    }
    this.#addRipple(v.x, v.y, { amp: 1.4, life: 1.4, speed: 0.45, push: 0.5 });
    this.events.push({ type: 'bloom', x: v.x, y: v.y });
  }

  /** Keep each population near its target. */
  #populate() {
    const p = this.params;
    if (!p.ecosystem) {
      for (const e of this.entities) {
        if (!e.dying) {
          e.dying = true;
          e.fade = 0.6 * Math.max(e.life, 0.05);
        }
      }
      return;
    }
    const t = this.timers;
    if (--t.seed <= 0) {
      t.seed = 75;
      if (this.#count(KIND.SEED) < p.seeds) this.#shedSeed();
    }
    if (--t.drift <= 0) {
      t.drift = 150;
      if (this.#count(KIND.DRIFTER) < p.drifters) this.#spawnFromEdge(KIND.DRIFTER);
    }
    if (--t.void <= 0) {
      t.void = 300;
      if (this.#count(KIND.VOID) < p.voids) this.#spawnFromEdge(KIND.VOID);
    }
    if (this.tick % 30 === 0) {
      this.#cull(KIND.DRIFTER, p.drifters + (p.drifters > 0 ? 2 : 0));
      this.#cull(KIND.VOID, p.voids);
      this.#cull(KIND.SEED, p.seeds + (p.seeds > 0 ? 4 : 0));
    }
  }

  #cull(kind, max) {
    if (this.#count(kind) <= max) return;
    const oldest = this.entities
      .filter((e) => e.kind === kind && !e.dying && !e.dead && !e.into)
      .sort((a, b) => b.age - a.age)[0];
    if (oldest) {
      oldest.dying = true;
      oldest.fade = 0.8;
    }
  }

  /* ----------------------------------------------------------------- ripples */

  #addRipple(x, y, { amp, life, speed, push }) {
    if (this.ripples.length >= LIMITS.ripples) this.ripples.shift();
    this.ripples.push({ x, y, r: 0.005, amp, life, speed, push, age: 0 });
  }

  static rippleAmp(r) {
    return r.amp * Math.max(0, 1 - r.age / r.life) ** 1.5;
  }

  #stepRipples() {
    const { balls, entities } = this;
    for (const r of this.ripples) {
      r.age += DT;
      r.r += r.speed * DT;
      if (!r.push) continue;
      // The wavefront carries whatever it passes over.
      const a = r.push * World.rippleAmp(r) * 4;
      for (const e of entities) {
        if (e.dead) continue;
        const dx = e.x - r.x;
        const dy = e.y - r.y;
        const d = Math.hypot(dx, dy);
        if (d > 0 && Math.abs(d - r.r) < 0.05) {
          e.vx += (dx / d) * a * DT;
          e.vy += (dy / d) * a * DT;
        }
      }
      for (const b of balls) {
        const dx = b.x - r.x;
        const dy = b.y - r.y;
        const d = Math.hypot(dx, dy);
        if (d > 0 && Math.abs(d - r.r) < 0.05) {
          b.vx += ((dx / d) * a * DT) / BALL_V_TO_WORLD;
          b.vy += ((dy / d) * a * DT) / BALL_V_TO_WORLD;
        }
      }
    }
    if (this.ripples.length) this.ripples = this.ripples.filter((r) => r.age < r.life);
  }

  /** A ripple from the user tapping the canvas. */
  tap(x, y) {
    this.#addRipple(x, y, { amp: 1.3, life: 1.6, speed: 0.42, push: 0.9 });
    this.events.push({ type: 'tap', x, y });
  }

  /** A ripple from the donut's centre (e.g. a loud sound). */
  pulse(strength = 1) {
    const c = this.centroid();
    this.#addRipple(c.x, c.y, {
      amp: 0.8 + Math.min(strength, 1) * 0.8,
      life: 1.3,
      speed: 0.45,
      push: 0.5,
    });
    this.events.push({ type: 'pulse', x: c.x, y: c.y });
  }

  /* ------------------------------------------------------------------ output */

  /** Take (and clear) the events since the last call. */
  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Approximate field value at a point (ignores ripples). */
  chargeAt(x, y) {
    let c = 0;
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      c += this.ballStrength(i) / Math.max(Math.hypot(x - b.x, y - b.y), 1e-4);
    }
    for (const e of this.entities) {
      if (e.dead || e.life <= 0) continue;
      const d = Math.max(Math.hypot(x - e.x, y - e.y), 1e-4);
      if (e.kind === KIND.VOID) {
        const q = d / (VOID_SIGMA * e.mass);
        c -= VOID_DEPTH * e.life * Math.exp(-q * q);
      } else {
        c += (DRIFTER_K * e.mass * e.life) / d;
      }
    }
    return c;
  }

  /** Allocate buffers for {@link World#pack}. */
  static createFrame() {
    return {
      blobs: new Float32Array(MAX_BLOBS * 4),
      ripples: new Float32Array(MAX_RIPPLES * 4),
      blobCount: 0,
      rippleCount: 0,
    };
  }

  static clearFrame(frame) {
    frame.blobCount = 0;
    frame.rippleCount = 0;
    return frame;
  }

  /**
   * Append this world's charges to a frame for the shader.
   *
   * blobs:   (x, y, strength, kind) — kind 0 = donut, 1 = creature; a negative kind is
   *          a void, drawn as a gaussian hole of width -kind.
   * ripples: (x, y, radius, amplitude)
   *
   * Every contribution is linear in `weight`, so packing two states with weights w and
   * 1 - w cross-fades the field itself rather than the pixels.
   *
   * @param {ReturnType<typeof World.createFrame>} frame
   * @param {number} [weight]
   * @param {{x: number, y: number}} [remap] position scaling, for drawing into a frame
   *        with a different aspect ratio (see {@link World.remap})
   */
  pack(frame, weight = 1, remap = null) {
    const sx = remap?.x ?? 1;
    const sy = remap?.y ?? 1;
    const { blobs, ripples } = frame;
    let bc = frame.blobCount;
    let rc = frame.rippleCount;
    for (let i = 0; i < this.balls.length && bc < MAX_BLOBS; i++, bc++) {
      const b = this.balls[i];
      const o = bc * 4;
      blobs[o] = b.x * sx;
      blobs[o + 1] = b.y * sy;
      blobs[o + 2] = this.ballStrength(i) * weight;
      blobs[o + 3] = 0;
    }
    const t = this.time;
    for (const e of this.entities) {
      if (e.dead || e.life <= 0) continue;
      if (bc >= MAX_BLOBS) break;
      const o = bc * 4;
      blobs[o] = e.x * sx;
      blobs[o + 1] = e.y * sy;
      if (e.kind === KIND.VOID) {
        const sigma = VOID_SIGMA * e.mass;
        blobs[o + 2] = -VOID_DEPTH * e.life * weight;
        blobs[o + 3] = -sigma;
        if (rc < MAX_RIPPLES) {
          const p = rc * 4;
          ripples[p] = e.x * sx;
          ripples[p + 1] = e.y * sy;
          ripples[p + 2] = sigma * 1.75 + 0.003 * Math.sin(t * 2.3 + e.id);
          ripples[p + 3] = 1.12 * e.life * weight;
          rc++;
        }
      } else {
        blobs[o + 2] = DRIFTER_K * e.mass * e.life * weight;
        blobs[o + 3] = 1;
      }
      bc++;
    }
    for (const r of this.ripples) {
      if (rc >= MAX_RIPPLES) break;
      const p = rc * 4;
      ripples[p] = r.x * sx;
      ripples[p + 1] = r.y * sy;
      ripples[p + 2] = r.r;
      ripples[p + 3] = World.rippleAmp(r) * weight;
      rc++;
    }
    frame.blobCount = bc;
    frame.rippleCount = rc;
    return frame;
  }

  /* ------------------------------------------------------------ persistence */

  /** Plain-data copy of the full state (structured-clone friendly). */
  snapshot() {
    return structuredClone({
      seed: this.seed,
      rng: this.rng.getState(),
      aspect: this.aspect,
      tick: this.tick,
      acc: this.acc,
      params: this.params,
      balls: this.balls,
      entities: this.entities,
      ripples: this.ripples,
      level: this.level,
      swell: this.swell,
      intro: this.intro,
      introDuration: this.introDuration,
      timers: this.timers,
      nextId: this.nextId,
      ecoActive: this.ecoActive,
    });
  }

  /** Rebuild a world from {@link World#snapshot}. Input (pointer, gravity) starts neutral. */
  static restore(snap) {
    const s = structuredClone(snap);
    const w = new World({
      seed: s.seed,
      aspect: s.aspect,
      params: { ...s.params, ecosystem: false },
    });
    w.rng.setState(s.rng);
    w.tick = s.tick;
    w.acc = s.acc;
    w.params = s.params;
    w.balls = s.balls;
    w.entities = s.entities;
    w.ripples = s.ripples;
    w.level = s.level;
    w.swell = s.swell;
    w.intro = s.intro;
    w.introDuration = s.introDuration;
    w.timers = s.timers;
    w.nextId = s.nextId;
    w.ecoActive = s.ecoActive;
    w.events = [];
    return w;
  }
}
