import { defineConfig } from 'vite';

// Only for the browser check of the Markdown renderer (e2e/web/cdp_markdown.mjs): builds
// src/lib/markdown/index.ts alone, as one classic script that sets `window.MdNew`, into
// ../e2e/out/md-dist. It does not touch the app's entry or the normal vite.config.ts.
// Run from web/:  npx vite build --config vite.md.config.ts
export default defineConfig({
  publicDir: false,
  build: {
    outDir: '../e2e/out/md-dist',
    emptyOutDir: true,
    minify: false,
    target: 'es2022',
    lib: {
      entry: 'src/lib/markdown/index.ts',
      name: 'MdNew',
      formats: ['iife'],
      fileName: () => 'markdown.js',
    },
  },
});
