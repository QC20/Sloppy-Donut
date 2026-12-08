# Sloppy Donut

**[Open it → qc20.github.io/Sloppy-Donut](https://qc20.github.io/Sloppy-Donut/)**

A small piece of interactive generative art. A handful of invisible charges drift around
the screen, and only the thin band of their combined field that sits close to a threshold
is printed, as stipple: dense at the edges and thinning to nothing along the contour itself.
The result is a sloppy, breathing donut that you can steer, fill with tiny creatures,
recolour, and take home as a wallpaper.

![A ring of black stipple dots on cream paper](public/og-image.png)

## Using it

| Do this                       | And                                                           |
| ----------------------------- | ------------------------------------------------------------- |
| Drag (or press and hold)      | the donut is pulled towards you                               |
| Click / tap                   | a ripple spreads out and pushes everything it passes          |
| A second finger               | more ripples                                                  |
| Head for the top-right corner | the menu appears; it fades away again when you leave it alone |

The menu button deliberately hides. It reappears when you move, when you move _towards_ it,
when you hover near it, when the donut itself drifts over the corner, or when you reach it
with the keyboard. On a first visit the donut is born right next to it, with a short note.

### The menu

- **Capture** — a full-resolution PNG snapshot, or a clip (up to 30 s) of what you see and do.
- **Wallpaper** — choose a phone, tablet, desktop or social format (or _This screen_ /
  a custom size) and export a still PNG or a moving MP4 at that device's native
  resolution. Loops are rendered frame by frame, independent of how fast your device
  draws, and fold back into themselves so they repeat without a seam. The stipple is
  sized to the target screen's pixel density so it looks the same there as it does here.
  Phones visiting the site get their own model pre-selected.
- **Colour** — eight palettes, custom paper/ink/accent colours, invert, _Surprise me_,
  and a slow hue drift. The interface re-themes itself to match.
- **Form** — number of blobs, size, band thickness, grain (dot size), speed, and the seed.
- **Life** — an optional ecosystem (see below), with population sliders.
- **Senses** — sound for every reaction, a microphone mode where the donut breathes with
  the room, and tilt-as-gravity on phones. Microphone audio never leaves the page.
- **Share & about** — copy a link that recreates the exact look (seed included),
  fullscreen, reset, keyboard shortcuts.

### The ecosystem

|              |                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Drifters** | wander and merge when they meet gently. Collide fast and they shatter into seeds; grow too big and they divide.                           |
| **Voids**    | are holes in the field that hunt drifters. Contact annihilates both in a shockwave. A void that eats enough seeds collapses into a bloom. |
| **Seeds**    | are shed by the donut. Drifters and voids feed on them, the donut swallows them back, and old seeds sprout into drifters.                 |

With _Reactions_ off, everything simply bounces. Creatures are drawn in the palette's accent
colour; with the ecosystem off the piece looks exactly like the original.

### Keyboard

`M` menu · `Space` pause · `S` snapshot · `R` record · `F` fullscreen · `N` new seed ·
`E` ecosystem · `C` surprise colours · `I` invert · `1` `2` `3` spawn a drifter, void or seeds
at the cursor · `Esc` close the menu

### Setting a wallpaper

- **iPhone** — tap _Save_ in the export card to put the file in Photos. Stills can be set
  directly. Lock Screens animate Live Photos rather than videos, so convert the MP4 with any
  video-to-Live-Photo app first, then choose it in Settings → Wallpaper.
- **Android** — most phones accept an MP4 directly (Wallpaper → choose from gallery).
  Samsung allows clips up to 15 s on the Lock Screen.
- **Desktop** — use the PNG, or the MP4 with a live-wallpaper app.

Moving loops need a browser with WebCodecs video encoding (current Chrome, Edge, Firefox and
Safari). Elsewhere the studio falls back to stills.

## How it works

- **Simulation** (`src/sim/world.js`) — the original sketch's motion, ported unchanged into
  resolution-independent units and a fixed 60 Hz timestep (so it runs the same on 60 Hz and
  120 Hz screens). The frame's short side is one unit, so a phone in portrait shows the same
  composition as a laptop in landscape. It is DOM-free and deterministic for a given seed,
  which is what lets the wallpaper renderer clone the live scene and re-run it offline.
- **Rendering** (`src/gl/`) — one WebGL 2 full-screen pass. Every pixel sums the metaball
  field (plus gaussian "voids" and ripple rings), and cells near the iso-line get a dot with a
  probability that grows with the distance from it. The dot pattern is a fixed integer hash
  per seed, so the band slides through it instead of shimmering.
- **Seamless loops** (`src/sim/loop-plan.js`, `src/capture/loop.js`) — the clip is simulated
  with a short tail, and the start cross-fades from that tail in the _field_ (charges are
  mixed before the stipple is drawn), so the shape morphs rather than ghosting. Frames are
  encoded to H.264 (or HEVC) MP4 with [Mediabunny](https://mediabunny.dev), loaded only when
  you export.
- **Performance** — the drawing buffer is capped at ~6 megapixels and drops resolution if a
  device can't keep up; dots stay crisp because the canvas is upscaled with nearest-neighbour
  filtering.

## Development

Requires Node.js 18.18 or newer (CI uses the version in `.nvmrc`).

```sh
git clone https://github.com/QC20/Sloppy-Donut.git
cd Sloppy-Donut
npm install
npm run dev        # local dev server with hot reload
```

| Script            | What it does                                                    |
| ----------------- | --------------------------------------------------------------- |
| `npm run dev`     | development server                                              |
| `npm run build`   | production build into `dist/`                                   |
| `npm run preview` | serve the production build                                      |
| `npm test`        | unit tests (Node's built-in test runner, no extra dependencies) |
| `npm run lint`    | ESLint                                                          |
| `npm run format`  | Prettier                                                        |
| `npm run check`   | lint, formatting, tests and build — what CI runs                |
| `npm run assets`  | re-render the icons and social image in `public/`               |

```text
src/
  main.js            app wiring: render loop, input, keyboard, actions
  sim/               simulation, seeded RNG, loop planning (no DOM; unit-tested)
  gl/                WebGL 2 renderer and GLSL shaders
  settings/          settings schema, share links, persistence, palettes
  capture/           snapshots, live recording, wallpaper devices, MP4 loop export
  senses/            sound, microphone, tilt
  ui/                menu trigger, panel, wallpaper studio, toasts, export card
  styles/main.css
scripts/generate-assets.mjs   renders public/ images with a CPU port of the shader
tests/                         node:test suites
```

## Deployment

Pushes to `main` are built and published to GitHub Pages by
`.github/workflows/deploy.yml`. In the repository settings, **Pages → Build and deployment →
Source** must be set to **GitHub Actions**. Pull requests run the same checks via
`.github/workflows/ci.yml`. The build uses relative paths, so it works at any URL.

## Privacy

No analytics, cookies or network calls beyond loading the page. Settings are kept in your
browser's local storage. Microphone and motion access are opt-in and processed on-device.

## Credits

The shader setup started from Adam Ferriss' [p5.js shader examples](https://github.com/aferriss/p5jsShaderExamples).
Released under the [MIT licence](LICENSE).
