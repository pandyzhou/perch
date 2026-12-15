import { defineConfig } from 'vite';

// Only for the browser check of the http runner (e2e/web/cdp_httprunner.mjs): builds src/lib/http/index.ts alone
// (with the build box, api client and stores it imports), as one classic script that sets `window.HttpRunnerNew`, into
// ../e2e/out/httprunner-dist. It does not touch the app's entry or the normal vite.config.ts.
// Run from web/:  npx vite build --config vite.httprunner.config.ts
export default defineConfig({
  publicDir: false,
  // a library build leaves `process.env.NODE_ENV` as it is, and the panel store (zustand) reads it in the page
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: '../e2e/out/httprunner-dist',
    emptyOutDir: true,
    minify: false,
    target: 'es2022',
    lib: {
      entry: 'src/lib/http/index.ts',
      name: 'HttpRunnerNew',
      formats: ['iife'],
      fileName: () => 'httprunner.js',
    },
  },
});
