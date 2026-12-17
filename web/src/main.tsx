import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { api } from './api/client';
import { initTheme } from './lib/theme';
import { getChatController } from './pages/create/chat/controller';
import { getGenController, genPages, testInput } from './pages/create/gen/registry';
import { pageHooks, setPageHooks } from './pages/create/hooks';
import { openLibraryPicker } from './pages/create/library/LibraryPicker';
import { closeLightbox, openLightbox } from './pages/create/lightbox/store';
import { openPluginEditor } from './pages/create/plugins/editor';
import { openPluginSettings } from './pages/create/plugins/settings';
import { formatHash, getRoute, initRouter, navigate, parseHash } from './router';
import { addAccount, manageAccount } from './store/accounts';
import { confirmDialog } from './store/dialogs';
import { usePanel } from './store/panel';
import { openDeployDialog } from './store/pluginDialogs';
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
      confirmDialog: typeof confirmDialog;
      /** What other pages call to reach the 账号 tab (the checks call them as such a page would). */
      accounts: { manageAccount: typeof manageAccount; addAccount: typeof addAccount };
      /** What other pages call from the 插件 page's side: the deploy dialog (the 状态 page's 部署插件), the settings dialog and the editor (their batches). */
      plugins: { openDeployDialog: typeof openDeployDialog; openPluginSettings: typeof openPluginSettings; openPluginEditor: typeof openPluginEditor };
      /** The chat page of a plugin: its controller (`conversation()` and `caps()` are on its `page`, as on the old page object). */
      chat: { controller: typeof getChatController };
      /** The enlarged view of pictures: what the 素材库 and the plugin pages call (the checks call them as such a page would). */
      lightbox: { open: typeof openLightbox; close: typeof closeLightbox };
      /** What the 素材库 and the enlarged view ask of the plugin pages: they set it (`set`) when they exist, until then every answer is "nothing". */
      pageHooks: { set: typeof setPageHooks; get: typeof pageHooks };
      /** The 素材库 picker the plugin pages open (the checks open it as such a page would). */
      library: { openPicker: typeof openLibraryPicker };
      /** The generated plugin pages: `get(id)` a page's controller (its `page` is the old page object), `all()` the map, `testInput` the editor's 试运行 input. */
      pages: { get: typeof getGenController; all: typeof genPages; testInput: typeof testInput };
    };
  }
}
window.__cg = { store: usePanel, router: { getRoute, navigate, parseHash, formatHash }, api, confirmDialog, accounts: { manageAccount, addAccount }, plugins: { openDeployDialog, openPluginSettings, openPluginEditor }, chat: { controller: getChatController }, lightbox: { open: openLightbox, close: closeLightbox }, pageHooks: { set: setPageHooks, get: pageHooks }, library: { openPicker: openLibraryPicker }, pages: { get: getGenController, all: genPages, testInput } };

const root = document.getElementById('root');
if (!root) throw new Error('no #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
