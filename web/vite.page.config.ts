import { defineConfig } from 'vite';

// Only for the browser check of the page logic (e2e/web/cdp_pagecore.mjs): builds src/lib/page/index.ts alone, as one
// classic script that sets `window.PageCoreNew`, into ../e2e/out/page-dist. It does not touch the app's entry or the
// normal vite.config.ts.
// Run from web/:  npx vite build --config vite.page.config.ts
export default defineConfig({
  publicDir: false,
  build: {
    outDir: '../e2e/out/page-dist',
    emptyOutDir: true,
    minify: false,
    target: 'es2022',
    lib: {
      entry: 'src/lib/page/index.ts',
      name: 'PageCoreNew',
      formats: ['iife'],
      fileName: () => 'pagecore.js',
    },
  },
});
