/**
 * Colour palettes. Each one is three colours: paper (background), ink (the donut)
 * and accent (creatures, ripples and other events). "Original" reproduces the
 * first version of the piece exactly; its accent only shows up when the ecosystem
 * is switched on.
 */
export const PALETTES = Object.freeze([
  { id: 'original', name: 'Original', paper: '#fff9e0', ink: '#000000', accent: '#e8432a' },
  { id: 'night', name: 'Night', paper: '#0e0f12', ink: '#f3ecd6', accent: '#ff7a45' },
  { id: 'riso', name: 'Riso', paper: '#f4efe6', ink: '#3255a4', accent: '#ff48b0' },
  { id: 'blueprint', name: 'Blueprint', paper: '#163d82', ink: '#eaf2ff', accent: '#ffd23f' },
  { id: 'moss', name: 'Moss', paper: '#e8ecda', ink: '#2c4a2a', accent: '#d9822b' },
  { id: 'ember', name: 'Ember', paper: '#170c08', ink: '#ff9f45', accent: '#ffe7b0' },
  { id: 'newsprint', name: 'Newsprint', paper: '#ecebe6', ink: '#1c1c1c', accent: '#2e5bff' },
  { id: 'candy', name: 'Candy', paper: '#ffe9f1', ink: '#6b2fd6', accent: '#00a89a' },
]);

export const findPalette = (id) => PALETTES.find((p) => p.id === id);

const HEX = /^#?([0-9a-f]{6})$/i;

export function isHexColor(value) {
  return typeof value === 'string' && HEX.test(value);
}

/** Normalise to lowercase `#rrggbb`, or return null. */
export function normalizeHex(value) {
  const m = typeof value === 'string' && value.trim().match(HEX);
  return m ? `#${m[1].toLowerCase()}` : null;
}

/** `#rrggbb` → [r, g, b] in 0..1 */
export function hexToRgb(hex) {
  const n = parseInt(normalizeHex(hex)?.slice(1) ?? '000000', 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** [r, g, b] in 0..1 → `#rrggbb` */
export function rgbToHex(rgb) {
  return `#${rgb
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, c)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** Rotate hue by `angle` radians in YIQ space (keeps perceived brightness roughly constant). */
export function rotateHue([r, g, b], angle) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const i = 0.596 * r - 0.274 * g - 0.322 * b;
  const q = 0.211 * r - 0.523 * g + 0.312 * b;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const i2 = i * cos - q * sin;
  const q2 = i * sin + q * cos;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return [
    clamp(y + 0.956 * i2 + 0.621 * q2),
    clamp(y - 0.272 * i2 - 0.647 * q2),
    clamp(y - 1.106 * i2 + 1.703 * q2),
  ];
}

/** WCAG relative luminance of an `#rrggbb` colour. */
export function luminance(hex) {
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = hexToRgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Ink for interface text: the palette's ink if it reads well on the paper, else black or white. */
export function readableInk(paper, ink) {
  if (contrast(paper, ink) >= 4.5) return ink;
  return contrast(paper, '#111111') >= contrast(paper, '#f5f5f5') ? '#111111' : '#f5f5f5';
}

export function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex([f(0), f(8), f(4)]);
}

/**
 * A random but readable palette: a tinted paper, a contrasting ink and an accent
 * roughly opposite the ink on the colour wheel.
 * @param {() => number} [random]
 */
export function randomPalette(random = Math.random) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const hue = random() * 360;
    const dark = random() < 0.35;
    const paper = dark
      ? hslToHex(hue, 0.2 + random() * 0.3, 0.06 + random() * 0.08)
      : hslToHex(hue, 0.25 + random() * 0.5, 0.9 + random() * 0.06);
    const inkHue = (hue + 150 + random() * 60) % 360;
    const ink = dark
      ? hslToHex(inkHue, 0.6 + random() * 0.4, 0.62 + random() * 0.2)
      : hslToHex(inkHue, 0.55 + random() * 0.45, 0.18 + random() * 0.25);
    const accent = hslToHex(
      (inkHue + 120 + random() * 120) % 360,
      0.75 + random() * 0.25,
      dark ? 0.6 : 0.5,
    );
    if (contrast(paper, ink) >= 4.5 && contrast(paper, accent) >= 2.2) {
      return { paper, ink, accent };
    }
  }
  return { paper: '#fff9e0', ink: '#000000', accent: '#e8432a' };
}
