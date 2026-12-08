#!/usr/bin/env node
/**
 * Renders the static images in public/ (app icons, favicon.ico, social preview) using
 * the real simulation and a CPU port of the field shader, so they match the live piece.
 *
 *   npm run assets
 *
 * No dependencies: PNGs are written with node:zlib.
 */
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { World } from '../src/sim/world.js';

const OUT = fileURLToPath(new URL('../public/', import.meta.url));
const PAPER = [255, 249, 224];
const INK = [0, 0, 0];
const ACCENT = [232, 67, 42];

/* ------------------------------------------------------------- PNG writing */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** @param {Uint8Array} rgba width*height*4 */
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(
      raw,
      y * (width * 4 + 1) + 1,
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A .ico holding a single PNG image (supported by every browser that still asks for .ico). */
function encodeIco(size, png) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = size >= 256 ? 0 : size;
  header[7] = size >= 256 ? 0 : size;
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12); // bpp
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, png]);
}

/* ------------------------------------------------- CPU port of the shader */

function hash(x) {
  x >>>= 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

const rand = (cx, cy, seed) => (hash((cx + hash((cy + seed) >>> 0)) >>> 0) >>> 8) / 16777216;
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function shade(frame, { width, height, grain, seed, band = 1 }) {
  const rgba = new Uint8Array(width * height * 4);
  const lo = 1 - 0.2 * band;
  const hi = 1 + 0.22 * band;
  for (let row = 0; row < height; row++) {
    const fy = height - 1 - row + 0.5; // GL's y axis points up
    for (let col = 0; col < width; col++) {
      const fx = col + 0.5;
      const cx = Math.floor(fx / grain);
      const cy = Math.floor(fy / grain);
      const unit = Math.min(width, height);
      const px = ((cx + 0.5) * grain - 0.5 * width) / unit;
      const py = ((cy + 0.5) * grain - 0.5 * height) / unit;
      let total = 0;
      let all = 0;
      let other = 0;
      for (let i = 0; i < frame.blobCount; i++) {
        const [bx, by, bz, bw] = frame.blobs.subarray(i * 4, i * 4 + 4);
        const r = Math.hypot(px - bx, py - by);
        let c;
        if (bw >= 0) {
          c = bz / Math.max(r, 1e-4);
          if (bw > 0.5) other += Math.abs(c);
        } else {
          const q = r / -bw;
          c = bz * Math.exp(-q * q);
          other += Math.abs(c);
        }
        total += c;
        all += Math.abs(c);
      }
      for (let i = 0; i < frame.rippleCount; i++) {
        const [rx, ry, rr, ra] = frame.ripples.subarray(i * 4, i * 4 + 4);
        const q = (Math.hypot(px - rx, py - ry) - rr) / 0.016;
        const c = ra * Math.exp(-q * q);
        total += c;
        all += Math.abs(c);
        other += Math.abs(c);
      }
      let color = PAPER;
      if (total > lo && total < hi) {
        const d = ((1 - total) * 5) / band;
        if (d * d > rand(cx, cy, seed)) {
          const m = smoothstep(0.35, 0.85, other / Math.max(all, 1e-5));
          color = INK.map((v, k) => Math.round(v + (ACCENT[k] - v) * m));
        }
      }
      const o = (row * width + col) * 4;
      rgba[o] = color[0];
      rgba[o + 1] = color[1];
      rgba[o + 2] = color[2];
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

/* ----------------------------------------------------------------- scenes */

/** A centred, slightly lopsided donut for icons. `size` scales it within the square. */
function iconFrame(size) {
  const frame = World.createFrame();
  const spec = [
    [0, 0.11, 0.05],
    [72, 0.1, 0.046],
    [144, 0.115, 0.052],
    [216, 0.095, 0.044],
    [288, 0.105, 0.05],
  ];
  spec.forEach(([deg, r, s], i) => {
    const a = (deg * Math.PI) / 180 + 0.3;
    frame.blobs.set([Math.cos(a) * r * size, Math.sin(a) * r * size, s * size, 0], i * 4);
  });
  frame.blobCount = spec.length;
  return frame;
}

function write(name, buffer) {
  writeFileSync(OUT + name, buffer);
  console.log(`  ${name.padEnd(24)} ${(buffer.length / 1024).toFixed(1)} KB`);
}

function icon(name, px, grain, size) {
  const rgba = shade(iconFrame(size), { width: px, height: px, grain, seed: 11 });
  write(name, encodePng(px, px, rgba));
}

/** Tiny favicon: a ring of round dots, drawn directly with anti-aliasing. */
function favicon() {
  const n = 32;
  const rgba = new Uint8Array(n * n * 4);
  const dots = [];
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    dots.push([16 + Math.cos(a) * 10, 16 + Math.sin(a) * 10, 2.1, INK]);
  }
  dots.push([16, 16, 2.4, ACCENT]);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // Rounded-square paper background.
      const cx = Math.max(Math.abs(x + 0.5 - 16) - 9, 0);
      const cy = Math.max(Math.abs(y + 0.5 - 16) - 9, 0);
      const bgAlpha = Math.min(1, Math.max(0, 7.5 - Math.hypot(cx, cy)));
      let color = PAPER;
      let cover = 0;
      for (const [dx, dy, r, c] of dots) {
        const a = Math.min(1, Math.max(0, r - Math.hypot(x + 0.5 - dx, y + 0.5 - dy) + 0.5));
        if (a > cover) {
          cover = a;
          color = c;
        }
      }
      const o = (y * n + x) * 4;
      for (let k = 0; k < 3; k++)
        rgba[o + k] = Math.round(PAPER[k] + (color[k] - PAPER[k]) * cover);
      rgba[o + 3] = Math.round(bgAlpha * 255);
    }
  }
  write('favicon.ico', encodeIco(n, encodePng(n, n, rgba)));
}

function socialImage() {
  const width = 1200;
  const height = 630;
  const world = new World({
    seed: 3,
    aspect: width / height,
    spawn: { x: -0.08, y: 0.03, radius: 0.11 },
  });
  for (let t = 0; t < 40; t++) world.step();
  const frame = world.pack(World.createFrame());
  write(
    'og-image.png',
    encodePng(width, height, shade(frame, { width, height, grain: 2, seed: 5 })),
  );
}

console.log('Rendering assets into public/');
favicon();
icon('apple-touch-icon.png', 180, 2, 1);
icon('icon-192.png', 192, 2, 1);
icon('icon-512.png', 512, 4, 1);
icon('icon-maskable-512.png', 512, 4, 0.78);
socialImage();
