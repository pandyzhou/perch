// The generated pages as a whole (the module part of static/pagegen.js): which plugins have a controller, where the 创作 tab is, and what the rest
// of the panel asks of the pages (the 素材库's tags, the editor's 试运行). `startGenPages()` is called once, by the 创作 tab (CreatePage), and
// follows the panel's store: the plugins, the machines, the settings and the login going away. A controller exists for every enabled plugin with a
// generated page (a chat page has its own, chat/controller.ts) as soon as the plugins are known, shown or not: the jobs of a page are recovered
// and the 素材库 needs every page's modes.
import type { Plugin } from '../../../api/types';
import { TICK_MS, pastedFiles } from '../../../lib/genpage';
import { canTakePicture } from '../../../lib/chatextras';
import { migrateId, modeLabel, modeOf, modeTag, normalizePage, pageSpecOk, testInput as plainTestInput, type PageLookup, type TestInput } from '../../../lib/page';
import { enabledPlugins, pluginById } from '../../../lib/plugins';
import { onStreamEvent } from '../../../store/events';
import { usePanel } from '../../../store/panel';
import { setPageHooks, touchPageHooks } from '../hooks';
import { ensureChatController, isChatPlugin } from '../chat/controller';
import type { GenController } from './controller';
import { createGenController } from './controller';
import { VIS, controllers } from './shared';
import { paramsViewOf, pictureActions, setActionPages, type ActionPage } from './view';

export { VIS };

/** The controllers by plugin id (the old `PAGES`). */
export const genPages = (): Map<string, GenController> => controllers;

/** The controller of a plugin's generated page: the one that is there, else a new one (the page can be drawn before the registry has seen the plugins). */
export const ensureGenController = (plugin: Plugin): GenController => controllers.get(plugin.id) ?? createGenController(plugin);

/** The controller of a plugin's generated page, if it has one. */
export const getGenController = (id: string): GenController | undefined => controllers.get(id);

const panelPlugins = (): Plugin[] => enabledPlugins(usePanel.getState().plugins?.plugins);

/** The pages in the panel's order (pagegen.js: orderedPages). */
function orderedPages(): GenController[] {
  const order = panelPlugins().map((p) => p.id);
  return Array.from(controllers.values()).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** The lookup the 素材库's tags use: a page by plugin id, and the one that takes the legacy page over. */
function lookup(): PageLookup<{ spec: GenController['page']['spec'] }> {
  return { get: (id) => controllers.get(id)?.page, migrate: migrateId(panelPlugins()) };
}

/** A plugin gets a controller here: a generated page that is not a chat page. */
const wantsPage = (p: Plugin): boolean => pageSpecOk(p) && !isChatPlugin(p);

/** The pages that are the sub-page shown are told so. (pagegen.js: syncShown) */
function syncShown(): void {
  controllers.forEach((c) => { c.setShown(VIS.sub === `create/${c.id}`); });
}

/** A chat page as the buttons on a picture ask of a page: no 复用参数, 「拿去对话」 for a picture the box can take. (chat/controller.ts: page.canSend, page.send) */
function chatEntry(p: Plugin): ActionPage {
  return {
    plugin: p.id,
    spec: normalizePage(p.page),
    canReuse: () => false,
    canSend: (item) => canTakePicture(item),
    reuse: () => Promise.resolve(),
    send: (item, action) => ensureChatController(p).page.send(item, action),
    fromParams: () => Promise.resolve(null),
  };
}

/** Every page, generated and chat, in the panel's order: whom a picture's buttons are asked of. (pagegen.js: orderedPages over PAGES) */
function actionPages(): ActionPage[] {
  const out: ActionPage[] = [];
  panelPlugins().forEach((p) => {
    const c = controllers.get(p.id);
    if (c && wantsPage(p)) out.push(c.page);
    else if (isChatPlugin(p)) out.push(chatEntry(p));
  });
  return out;
}

let hooksSig = '';

/** What the 素材库 and the enlarged view ask of the pages: the mode's tag and name of a picture, the buttons of a picture and its settings. They answer from the pages as they are now. */
function installHooks(): void {
  setActionPages(actionPages);
  setPageHooks({
    imageActions: pictureActions,
    paramsView: paramsViewOf,
    modeTag: (item) => {
      const t = modeTag(item, lookup());
      return t ? { color: String(t.color), label: String(t.label) } : null;
    },
    modeLabel: (plugin, params) => String(modeLabel(plugin, params, lookup()) ?? ''),
  });
}

/** The pages or their specs changed: the 素材库 draws its tags again. */
function touchHooks(): void {
  // the generated pages with their specs, and the chat pages (which have no controller here until they are shown)
  const sig = JSON.stringify([
    orderedPages().map((c) => [c.id, c.store.getState().sig]),
    panelPlugins().filter((p) => isChatPlugin(p)).map((p) => [p.id, JSON.stringify(p.page)]),
  ]);
  if (sig === hooksSig) return;
  hooksSig = sig;
  touchPageHooks();
}

/** The panel's plugins changed: a controller for each plugin that has a page, a plugin that has none any more loses its. (pagegen.js: onPlugins) */
function syncPages(): void {
  const s = usePanel.getState();
  if (!s.plugins || s.auth === 'login') return;
  const want = new Map<string, Plugin>();
  panelPlugins().forEach((p) => { if (wantsPage(p)) want.set(p.id, p); });
  Array.from(controllers.entries()).forEach(([pid, c]) => {
    if (!want.has(pid)) c.dispose();
  });
  want.forEach((p, pid) => {
    const c = controllers.get(pid);
    if (c) c.pluginChanged(p);
    else createGenController(p);
  });
  syncShown();
  if (VIS.visible) controllers.forEach((c) => { c.pick(); c.activate(); });
  touchHooks();
}

/** The 创作 tab is on screen or not. (pagegen.js: onTab) */
export function genOnTab(visible: boolean): void {
  VIS.visible = visible;
  if (!visible) return;
  controllers.forEach((c) => { c.pick(); c.activate(); });
}

/** The sub-page shown. (pagegen.js: onSub) */
export function genOnSub(sub: string | null): void {
  VIS.sub = sub;
  syncShown();
}

/** The page of the sub-page shown, if it is a generated one. (pagegen.js: shownPage) */
export function shownPage(): GenController | null {
  return VIS.sub && VIS.sub.startsWith('create/') ? controllers.get(VIS.sub.slice(7)) ?? null : null;
}

/** For the editor's 「试运行」: the spec, a mode's resolved values and the ctx the page would give build.js. (pagegen.js: testInput) */
export function testInput(pluginId: string, modeId: string): TestInput | {
  spec: GenController['page']['spec'];
  mode: string;
  values: Record<string, unknown>;
  ctx: ReturnType<GenController['page']['testCtx']>;
  machine: boolean;
} {
  const p = pluginById(usePanel.getState().plugins?.plugins, pluginId);
  const pg = controllers.get(pluginId);
  if (!pg) return plainTestInput(pluginId, modeId, p);
  const spec = pg.page.spec;
  const first = spec.modes[0] ? spec.modes[0].id : '';
  const mode = modeOf(spec, modeId) ? modeId : modeOf(spec, pg.page.mode()) ? pg.page.mode() : first;
  return { spec, mode, values: pg.page.resolved(mode), ctx: pg.page.testCtx(mode), machine: !!pg.page.machine() };
}

/**
 * Start following the panel: the plugins make and drop the controllers, the machines, the settings and the library events reach them, a picture
 * pasted while a page is shown goes to it, the 30 s look at the machines, the forms saved when the page unloads. Returns what stops it (the
 * controllers stay: they go with the login or with their plugin).
 */
export function startGenPages(): () => void {
  installHooks();
  hooksSig = '';
  let lastPlugins: unknown = usePanel.getState().plugins;
  let lastMachines: unknown = usePanel.getState().machines;
  let lastAccounts: unknown = usePanel.getState().accounts;
  let lastSettings: unknown = usePanel.getState().settings;
  let lastAuth = usePanel.getState().auth;
  syncPages();
  const off = usePanel.subscribe((s) => {
    // the login form is shown: the pages are gone with the shell
    if (s.auth === 'login') {
      Array.from(controllers.values()).forEach((c) => c.dispose());
      lastAuth = s.auth;
      return;
    }
    const back = lastAuth === 'login';
    lastAuth = s.auth;
    if (s.plugins !== lastPlugins || back) {
      lastPlugins = s.plugins;
      syncPages();
    }
    if (s.machines !== lastMachines || s.accounts !== lastAccounts || back) {
      lastMachines = s.machines;
      lastAccounts = s.accounts;
      controllers.forEach((c) => c.machinesChanged());
    }
    if (s.settings !== lastSettings) {
      lastSettings = s.settings;
      controllers.forEach((c) => c.settingsChanged());
    }
  });
  const offLibrary = onStreamEvent('library', (e) => { controllers.forEach((c) => c.libraryChanged(e || {})); });
  // a picture pasted while a page is the sub-page shown
  const onPaste = (e: ClipboardEvent): void => {
    if (!VIS.visible || !e.clipboardData) return;
    const pg = shownPage();
    if (!pg) return;
    const files = pastedFiles(e.clipboardData.files);
    if (!files.length) return;
    e.preventDefault();
    pg.addFiles(files);
  };
  document.addEventListener('paste', onPaste);
  const onUnload = (): void => { controllers.forEach((c) => c.saveNow()); };
  window.addEventListener('beforeunload', onUnload);
  // A7: models downloaded meanwhile, verdicts given elsewhere, a socket that went away
  const tick = setInterval(() => {
    if (!VIS.visible) return;
    controllers.forEach((c) => {
      c.runner.pending.dirty = true; // a page's waiting files
      c.activate();
    });
  }, TICK_MS);
  return () => {
    off();
    offLibrary();
    document.removeEventListener('paste', onPaste);
    window.removeEventListener('beforeunload', onUnload);
    clearInterval(tick);
  };
}
