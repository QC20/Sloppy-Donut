import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs, so the build works at any path (e.g. GitHub Pages' /Sloppy-Donut/).
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  server: {
    host: true,
  },
});
