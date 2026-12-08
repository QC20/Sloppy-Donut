#version 300 es
// Sloppy Donut field shader.
//
// Sums a metaball field from the simulation's charges and prints only the band of it
// that sits near 1.0, as stochastic stipple: the further a cell is from the iso-line,
// the more likely it gets a dot. The dot pattern is a fixed per-seed noise in screen
// space, so the band slides through it rather than shimmering.

precision highp float;
precision highp int;

#define MAX_BLOBS 128
#define MAX_RIPPLES 32
#define RIPPLE_WIDTH 0.016

uniform vec2 u_resolution; // drawing buffer size in pixels
uniform float u_grain;     // size of one stipple cell in pixels
uniform uint u_seed;
uniform float u_band;      // band thickness multiplier (1 = original)
uniform vec3 u_paper;
uniform vec3 u_ink;
uniform vec3 u_accent;

// (x, y, strength, kind): kind 0 = donut, 1 = creature, < 0 = void (gaussian, width -kind)
uniform vec4 u_blobs[MAX_BLOBS];
uniform int u_blobCount;
// (x, y, radius, amplitude)
uniform vec4 u_ripples[MAX_RIPPLES];
uniform int u_rippleCount;

out vec4 outColor;

// lowbias32 integer hash (Chris Wellons) — stable on every GPU, unlike fract(sin()).
uint hash(uint x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}

float rand(uvec2 cell) {
  return float(hash(cell.x + hash(cell.y + u_seed)) >> 8) * (1.0 / 16777216.0);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy / u_grain);
  // Evaluate the field at the centre of the cell so every dot is a crisp square.
  // World units: the short side of the frame is 1.
  vec2 p = ((cell + 0.5) * u_grain - 0.5 * u_resolution) / min(u_resolution.x, u_resolution.y);

  float total = 0.0;
  float all = 0.0;
  float other = 0.0;

  for (int i = 0; i < MAX_BLOBS; i++) {
    if (i >= u_blobCount) break;
    vec4 b = u_blobs[i];
    float r = length(p - b.xy);
    float c;
    if (b.w >= 0.0) {
      c = b.z / max(r, 1e-4);
      if (b.w > 0.5) other += abs(c);
    } else {
      float q = r / -b.w;
      c = b.z * exp(-q * q);
      other += abs(c);
    }
    total += c;
    all += abs(c);
  }

  for (int i = 0; i < MAX_RIPPLES; i++) {
    if (i >= u_rippleCount) break;
    vec4 w = u_ripples[i];
    float q = (length(p - w.xy) - w.z) / RIPPLE_WIDTH;
    float c = w.w * exp(-q * q);
    total += c;
    all += abs(c);
    other += abs(c);
  }

  vec3 color = u_paper;
  float lo = 1.0 - 0.2 * u_band;
  float hi = 1.0 + 0.22 * u_band;
  if (total > lo && total < hi) {
    float d = (1.0 - total) * 5.0 / u_band;
    if (d * d > rand(uvec2(cell))) {
      float mixAccent = smoothstep(0.35, 0.85, other / max(all, 1e-5));
      color = mix(u_ink, u_accent, mixAccent);
    }
  }
  outColor = vec4(color, 1.0);
}
