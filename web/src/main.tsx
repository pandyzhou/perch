import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { api } from './api/client';
import { initTheme } from './lib/theme';
import { formatHash, getRoute, initRouter, navigate, parseHash } from './router';
import { usePanel } from './store/panel';
import './styles/app.css';

initTheme();
initRouter();

// For the browser checks (e2e/web): the store and the router are readable from outside.
declare global {
  interface Window {
    __cg: {
      store: typeof usePanel;
      router: { getRoute: typeof getRoute; navigate: typeof navigate; parseHash: typeof parseHash; formatHash: typeof formatHash };
      api: typeof api;
    };
  }
}
window.__cg = { store: usePanel, router: { getRoute, navigate, parseHash, formatHash }, api };

const root = document.getElementById('root');
if (!root) throw new Error('no #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
