import { defineConfig } from 'vite';

// Only for the browser check of the build box's parent side (e2e/web/cdp_buildbox.mjs): builds
// src/lib/buildbox/index.ts alone, as one classic script that sets `window.BuildBoxNew`, into
// ../e2e/out/buildbox-dist. It does not touch the app's entry or the normal vite.config.ts.
// Run from web/:  npx vite build --config vite.buildbox.config.ts
export default defineConfig({
  publicDir: false,
  build: {
    outDir: '../e2e/out/buildbox-dist',
    emptyOutDir: true,
    minify: false,
    target: 'es2022',
    lib: {
      entry: 'src/lib/buildbox/index.ts',
      name: 'BuildBoxNew',
      formats: ['iife'],
      fileName: () => 'buildbox.js',
    },
  },
});
