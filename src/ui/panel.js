/**
 * The side panel (a bottom sheet on phones). Inputs marked `data-setting` are bound to
 * the settings store generically using the schema for ranges and formatting.
 */
import { SCHEMA } from '../settings/store.js';
import { PALETTES } from '../settings/palettes.js';

const FORMAT = {
  scale: (v) => `${Math.round(v * 100)}%`,
  band: (v) => `${v.toFixed(2)}×`,
  grain: (v) => `${v}×`,
  speed: (v) => `${v.toFixed(2)}×`,
};

export class Panel {
  /**
   * @param {{ root: HTMLElement, trigger: HTMLButtonElement,
   *           store: ReturnType<typeof import('../settings/store.js').createStore>,
   *           onOpenChange?: (open: boolean) => void }} options
   */
  constructor({ root, trigger, store, onOpenChange }) {
    this.root = root;
    this.trigger = trigger;
    this.store = store;
    this.onOpenChange = onOpenChange;
    this.isOpen = false;

    this.#buildSwatches();
    this.#bindSettings();
    this.sync(store.get());
    store.subscribe((state) => this.sync(state));

    trigger.addEventListener('click', () => this.toggle());
    root.querySelector('[data-action="close"]')?.addEventListener('click', () => this.close());
  }

  /** @param {string} [groupId] a section to open and scroll to */
  open(groupId) {
    if (!this.isOpen) {
      this.isOpen = true;
      this.root.inert = false;
      this.root.classList.add('is-open');
      this.trigger.setAttribute('aria-expanded', 'true');
      this.trigger.setAttribute('aria-label', 'Close menu');
      this.root.querySelector('summary')?.focus({ preventScroll: true });
      this.onOpenChange?.(true);
    }
    if (groupId) {
      const group = document.getElementById(groupId);
      if (group) {
        group.open = true;
        group.querySelector('summary')?.focus({ preventScroll: true });
        group.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  close() {
    if (!this.isOpen) return;
    const hadFocus = this.root.contains(document.activeElement);
    this.isOpen = false;
    this.root.classList.remove('is-open');
    this.root.inert = true;
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.setAttribute('aria-label', 'Open menu');
    if (hadFocus) this.trigger.focus({ preventScroll: true });
    this.onOpenChange?.(false);
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  #buildSwatches() {
    const wrap = this.root.querySelector('#swatches');
    this.swatches = PALETTES.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', `${p.name} palette`);
      b.dataset.palette = p.id;
      b.style.setProperty('--sw-paper', p.paper);
      b.style.setProperty('--sw-ink', p.ink);
      b.style.setProperty('--sw-accent', p.accent);
      const label = document.createElement('span');
      label.className = 'swatch__name';
      label.textContent = p.name;
      b.append(label);
      b.addEventListener('click', () => this.store.set({ palette: p.id }));
      wrap.append(b);
      return b;
    });
  }

  #bindSettings() {
    for (const input of this.root.querySelectorAll('[data-setting]')) {
      const key = input.dataset.setting;
      const spec = SCHEMA[key];
      if (!spec) continue;
      if (input.type === 'range') {
        input.min = String(spec.min);
        input.max = String(spec.max);
        input.step = String(spec.type === 'int' ? 1 : (spec.step ?? 0.01));
        input.addEventListener('input', () => this.store.set({ [key]: Number(input.value) }));
      } else if (input.type === 'checkbox') {
        input.addEventListener('change', () => this.store.set({ [key]: input.checked }));
      } else if (input.type === 'color') {
        input.addEventListener('input', () => this.store.set({ [key]: input.value }));
      }
    }
  }

  sync(state) {
    for (const input of this.root.querySelectorAll('[data-setting]')) {
      const value = state[input.dataset.setting];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else if (input.value !== String(value)) input.value = String(value);
    }
    for (const out of this.root.querySelectorAll('output[data-for]')) {
      const key = out.dataset.for;
      out.textContent = (FORMAT[key] ?? String)(state[key]);
    }
    for (const b of this.swatches) {
      b.setAttribute('aria-checked', String(b.dataset.palette === state.palette));
    }
    const seed = this.root.querySelector('#seed-value');
    if (seed) seed.textContent = String(state.seed);
    for (const el of this.root.querySelectorAll('[data-requires]')) {
      el.classList.toggle('is-off', !state[el.dataset.requires]);
    }
  }
}
