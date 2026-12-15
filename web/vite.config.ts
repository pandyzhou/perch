import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The paths the panel itself answers (src/web.rs): in development they go to the mock panel (e2e/README.md),
// which is started on MOCK_PORT (default 18080) with `node e2e/mock/mock.js static`.
const PROXIED = [
  '/api', '/p', '/v1', '/mcp', '/assets', '/fonts', '/guide.html', '/buildbox.html', '/buildbox-prelude.js',
  '/vendor', '/mock',
];

export default defineConfig(({ mode }) => {
  // prefix '': also the variables that do not start with VITE_ (MOCK_PORT)
  const env = loadEnv(mode, '.', '');
  const target = `http://127.0.0.1:${env['MOCK_PORT'] || 18080}`;
  return {
    plugins: [react(), tailwindcss()],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      // not the default "assets": the panel serves a plugin's files under /assets/ already
      assetsDir: 'ui',
    },
    server: {
      proxy: Object.fromEntries(PROXIED.map((p) => [p, { target, changeOrigin: false }])),
    },
  };
});
