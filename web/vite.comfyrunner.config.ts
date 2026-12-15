import { defineConfig } from 'vite';

// Only for the browser check of the comfyui runner (e2e/web/cdp_comfyrunner.mjs): builds src/lib/comfy/index.ts alone
// (with the api client and the stores it imports), as one classic script that sets `window.ComfyRunnerNew`, into
// ../e2e/out/comfyrunner-dist. It does not touch the app's entry or the normal vite.config.ts.
// Run from web/:  npx vite build --config vite.comfyrunner.config.ts
export default defineConfig({
  publicDir: false,
  // a library build leaves `process.env.NODE_ENV` as it is, and the panel store (zustand) reads it in the page
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: '../e2e/out/comfyrunner-dist',
    emptyOutDir: true,
    minify: false,
    target: 'es2022',
    lib: {
      entry: 'src/lib/comfy/index.ts',
      name: 'ComfyRunnerNew',
      formats: ['iife'],
      fileName: () => 'comfyrunner.js',
    },
  },
});
