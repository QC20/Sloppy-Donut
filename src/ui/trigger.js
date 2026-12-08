/**
 * The menu button that only shows up when you go looking for it.
 *
 * Its opacity is the strongest of several cues:
 *   - activity: any movement makes it faintly present; it fades after ~2 s of stillness
 *   - proximity: the pointer is close to it
 *   - intent: the pointer is moving *towards* it, even from far away
 *   - the field: the donut (or a creature) drifts over the corner and lights it up
 *   - intro, keyboard focus, or the menu being open: fully visible
 */
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class MenuTrigger {
  /**
   * @param {HTMLButtonElement} button
   * @param {HTMLElement} hint
   * @param {{ firstVisit: boolean }} options
   */
  constructor(button, hint, { firstVisit }) {
    this.button = button;
    this.hint = hint;
    this.reveal = 1;
    this.pointer = { x: -1e4, y: -1e4, vx: 0, vy: 0, t: 0, coarse: false };
    this.lastMove = -Infinity;
    // First visit: explain. Later visits: just a brief glow so people remember where it is.
    this.introUntil = performance.now() + (firstVisit ? 7500 : 2600);
    if (firstVisit) requestAnimationFrame(() => hint.classList.add('is-visible'));
    this.measure();
  }

  measure() {
    const r = this.button.getBoundingClientRect();
    this.cx = r.left + r.width / 2;
    this.cy = r.top + r.height / 2;
  }

  /** @param {PointerEvent} e */
  notePointer(e) {
    const p = this.pointer;
    const now = performance.now();
    const dt = Math.max(8, now - p.t);
    if (p.t && now - p.t < 200) {
      p.vx += ((e.clientX - p.x) / dt - p.vx) * 0.35;
      p.vy += ((e.clientY - p.y) / dt - p.vy) * 0.35;
    } else {
      p.vx = 0;
      p.vy = 0;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    p.t = now;
    p.coarse = e.pointerType !== 'mouse';
    this.lastMove = now;
  }

  /** The visitor did something; the intro hint can go soon. */
  noteInteraction() {
    this.introUntil = Math.min(this.introUntil, performance.now() + 2200);
  }

  /**
   * @param {number} dt seconds
   * @param {{ fieldCharge: number, open: boolean }} context
   */
  update(dt, { fieldCharge = 0, open = false }) {
    const now = performance.now();
    if (open) this.introUntil = Math.min(this.introUntil, now); // the hint has done its job
    const intro = now < this.introUntil;
    if (!intro && this.hint.classList.contains('is-visible')) {
      this.hint.classList.remove('is-visible');
    }

    let target = 1;
    if (!open && !intro && !this.button.matches(':focus-visible')) {
      const p = this.pointer;
      const idle = now - this.lastMove;
      const activity = p.coarse
        ? 0.55 * (1 - smoothstep(2200, 3800, idle))
        : 0.28 * (1 - smoothstep(900, 2200, idle));
      const dx = this.cx - p.x;
      const dy = this.cy - p.y;
      const dist = Math.hypot(dx, dy);
      const near = p.coarse ? 0 : 1 - smoothstep(56, 240, dist);
      let intent = 0;
      const speed = Math.hypot(p.vx, p.vy);
      if (!p.coarse && speed > 0.25 && idle < 250 && dist > 0) {
        const cos = (p.vx * dx + p.vy * dy) / (speed * dist);
        intent = smoothstep(0.6, 0.95, cos) * (1 - smoothstep(180, 900, dist)) * 0.9;
      }
      const field = smoothstep(0.45, 1.05, fieldCharge) * 0.85;
      target = Math.max(activity, near, intent, field);
    }

    const rate = target > this.reveal ? 9 : 1.4;
    this.reveal += (target - this.reveal) * (1 - Math.exp(-rate * dt));
    this.button.style.setProperty('--reveal', this.reveal.toFixed(3));
  }
}
