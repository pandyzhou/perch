import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { api } from './api/client';
import { initTheme } from './lib/theme';
import { formatHash, getRoute, initRouter, navigate, parseHash } from './router';
import { addAccount, manageAccount } from './store/accounts';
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
      /** What other pages call to reach the 账号 tab (the checks call them as such a page would). */
      accounts: { manageAccount: typeof manageAccount; addAccount: typeof addAccount };
    };
  }
}
window.__cg = { store: usePanel, router: { getRoute, navigate, parseHash, formatHash }, api, accounts: { manageAccount, addAccount } };

const root = document.getElementById('root');
if (!root) throw new Error('no #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
