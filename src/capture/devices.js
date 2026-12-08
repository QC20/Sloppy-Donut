/**
 * Wallpaper targets. Sizes are the panel's native resolution in portrait (or the
 * format's canonical size); `scale` is the device pixel ratio, used to size the stipple
 * so it looks the same on that screen as it does here. Phones ship every year, so the
 * "This screen" option covers anything missing from the list.
 */
export const DEVICE_GROUPS = Object.freeze([
  {
    label: 'iPhone',
    items: [
      { id: 'iphone-pro-max', name: 'iPhone 17 Pro Max · 16 Pro Max', w: 1320, h: 2868, scale: 3 },
      { id: 'iphone-air', name: 'iPhone Air', w: 1260, h: 2736, scale: 3 },
      { id: 'iphone-pro', name: 'iPhone 17 · 17 Pro · 16 Pro', w: 1206, h: 2622, scale: 3 },
      {
        id: 'iphone-plus',
        name: 'iPhone 16 Plus · 15 Plus · 15 Pro Max',
        w: 1290,
        h: 2796,
        scale: 3,
      },
      { id: 'iphone-16', name: 'iPhone 16 · 15 · 15 Pro', w: 1179, h: 2556, scale: 3 },
      { id: 'iphone-14', name: 'iPhone 16e · 14 · 13', w: 1170, h: 2532, scale: 3 },
      { id: 'iphone-se', name: 'iPhone SE', w: 750, h: 1334, scale: 2 },
    ],
  },
  {
    label: 'Android',
    items: [
      { id: 'pixel-pro-xl', name: 'Pixel 10 Pro XL · 9 Pro XL', w: 1344, h: 2992, scale: 3 },
      { id: 'pixel-pro', name: 'Pixel 10 Pro · 9 Pro', w: 1280, h: 2856, scale: 3 },
      { id: 'pixel', name: 'Pixel 10 · 9', w: 1080, h: 2424, scale: 2.6 },
      { id: 'galaxy-ultra', name: 'Galaxy S25 Ultra · S25+', w: 1440, h: 3120, scale: 3.5 },
      { id: 'galaxy', name: 'Galaxy S25 · S24', w: 1080, h: 2340, scale: 2.8 },
      { id: 'android-fhd', name: 'Android FHD+ (20:9)', w: 1080, h: 2400, scale: 2.75 },
    ],
  },
  {
    label: 'Tablet',
    items: [
      { id: 'ipad-pro-13', name: 'iPad Pro 13″', w: 2064, h: 2752, scale: 2 },
      { id: 'ipad-pro-11', name: 'iPad Pro 11″', w: 1668, h: 2420, scale: 2 },
      { id: 'ipad-air-11', name: 'iPad Air 11″ · iPad 11″', w: 1640, h: 2360, scale: 2 },
      { id: 'ipad-mini', name: 'iPad mini', w: 1488, h: 2266, scale: 2 },
    ],
  },
  {
    label: 'Desktop',
    items: [
      { id: 'uhd', name: '4K UHD', w: 3840, h: 2160, scale: 2 },
      { id: 'mbp-16', name: 'MacBook Pro 16″', w: 3456, h: 2234, scale: 2 },
      { id: 'mbp-14', name: 'MacBook Pro 14″', w: 3024, h: 1964, scale: 2 },
      { id: 'mba-13', name: 'MacBook Air 13″', w: 2560, h: 1664, scale: 2 },
      { id: 'qhd', name: '1440p', w: 2560, h: 1440, scale: 1 },
      { id: 'ultrawide', name: 'Ultrawide 21:9', w: 3440, h: 1440, scale: 1 },
      { id: 'fhd', name: '1080p', w: 1920, h: 1080, scale: 1 },
    ],
  },
  {
    label: 'Social',
    items: [
      { id: 'story', name: 'Story / Reel 9:16', w: 1080, h: 1920, scale: 2 },
      { id: 'portrait', name: 'Portrait post 4:5', w: 1080, h: 1350, scale: 2 },
      { id: 'square', name: 'Square 1:1', w: 1080, h: 1080, scale: 2 },
      { id: 'landscape', name: 'Video 16:9', w: 1920, h: 1080, scale: 2 },
    ],
  },
]);

export const DEVICES = Object.freeze(DEVICE_GROUPS.flatMap((g) => g.items));

export const findDevice = (id) => DEVICES.find((d) => d.id === id);

/** Largest edge we will render, to stay inside common GPU and encoder limits. */
export const MAX_EDGE = 4096;

/** Round up to an even number (H.264/HEVC need even frame sizes). */
export const even = (n) => Math.ceil(n / 2) * 2;

/** Stipple cell size in output pixels for a device and the "grain" setting. */
export function grainFor(scale, grainSetting = 1) {
  return Math.max(1, Math.round(scale * grainSetting));
}

/** The current screen as a preset (physical pixels, current orientation). */
export function screenPreset(win = globalThis) {
  const dpr = win.devicePixelRatio || 1;
  const w = Math.round((win.screen?.width || win.innerWidth || 1280) * dpr);
  const h = Math.round((win.screen?.height || win.innerHeight || 800) * dpr);
  return fitToLimits({ id: 'screen', name: 'This screen', w, h, scale: dpr });
}

/** Clamp a size to MAX_EDGE while keeping its aspect ratio (and the stipple's look). */
export function fitToLimits(preset) {
  const k = Math.min(1, MAX_EDGE / Math.max(preset.w, preset.h));
  if (k === 1) return preset;
  return {
    ...preset,
    w: Math.round(preset.w * k),
    h: Math.round(preset.h * k),
    scale: preset.scale * k,
  };
}

/**
 * Guess which preset matches the device we are running on (same physical size in
 * either orientation), so phone visitors get their own phone pre-selected.
 */
export function suggestDevice(win = globalThis) {
  const dpr = win.devicePixelRatio || 1;
  const sw = Math.round((win.screen?.width || 0) * dpr);
  const sh = Math.round((win.screen?.height || 0) * dpr);
  const short = Math.min(sw, sh);
  const long = Math.max(sw, sh);
  const match = DEVICES.find(
    (d) => Math.abs(d.w - short) <= 2 && Math.abs(d.h - long) <= 2 && d.h > d.w,
  );
  return match?.id ?? 'screen';
}

export function slug(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
