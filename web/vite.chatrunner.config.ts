import { defineConfig } from 'vite';

// Only for the browser check of the chat runner (e2e/web/cdp_chatrunner.mjs): builds src/lib/chat/index.ts alone
// (with the build box and api client it imports), as one classic script that sets `window.ChatRunnerNew`, into
// ../e2e/out/chatrunner-dist. It does not touch the app's entry or the normal vite.config.ts.
// Run from web/:  npx vite build --config vite.chatrunner.config.ts
export default defineConfig({
  publicDir: false,
  build: {
    outDir: '../e2e/out/chatrunner-dist',
    emptyOutDir: true,
    minify: false,
    target: 'es2022',
    lib: {
      entry: 'src/lib/chat/index.ts',
      name: 'ChatRunnerNew',
      formats: ['iife'],
      fileName: () => 'chatrunner.js',
    },
  },
});
