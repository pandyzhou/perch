// The hash router. The address is the same as the old panel's (static/app.js activateTab):
//   #dashboard #create #terminal #config #credentials #mcp #api #settings
//   #create/<plugin id>   a plugin's page in 创作 (also #library and #plugins for the two fixed sub-pages;
//                         #create/library and #create/plugins are taken as the same)
// An empty or unknown hash leaves the page where it is (the 状态 page at first). Nothing is pushed on
// the history: a click replaces the hash, as before, and an edited address (hashchange) is followed.
import { useSyncExternalStore } from 'react';

export const TABS = [
  { id: 'dashboard', label: '状态' },
  { id: 'create', label: '创作' },
  { id: 'terminal', label: '终端' },
  { id: 'config', label: '抢机' },
  { id: 'credentials', label: '账号' },
  { id: 'mcp', label: 'MCP' },
  { id: 'api', label: 'API' },
  { id: 'settings', label: '设置' },
] as const;

export type TabId = (typeof TABS)[number]['id'];

/** The 创作 sub-pages that every panel has; besides them each enabled plugin has one, "create/<plugin id>". */
export const CREATE_FIXED = ['library', 'plugins'] as const;
const PLUGIN_PAGE = /^create\/[a-z0-9][a-z0-9-]{1,39}$/;
/** Addresses of the old 生图 tab: its image page (now the page that took it over), its gallery and its ComfyUI page. */
const CREATE_OLD: Record<string, string> = { gen: 'migrated', gallery: 'library', comfy: 'plugins' };
export const CREATE_SUB_KEY = 'colab-create-sub';

export interface Route {
  tab: TabId;
  /** For 创作: the sub-page asked for ("create/<id>", "library", "plugins", "migrated"), else null. */
  sub: string | null;
}

export const DEFAULT_ROUTE: Route = { tab: 'dashboard', sub: null };

const isTab = (name: string): name is TabId => TABS.some((t) => t.id === name);

/** The route a hash (with or without the "#") names; null when it names none. */
export function parseHash(hash: string): Route | null {
  let name = hash.startsWith('#') ? hash.slice(1) : hash;
  if (name === 'create/library' || name === 'create/plugins') name = name.slice(7);
  let sub: string | null = null;
  if ((CREATE_FIXED as readonly string[]).includes(name) || PLUGIN_PAGE.test(name)) sub = name;
  else if (CREATE_OLD[name]) sub = CREATE_OLD[name] ?? null;
  if (sub) return { tab: 'create', sub };
  return isTab(name) ? { tab: name, sub: null } : null;
}

/** The hash of a route: 创作 with its sub-page's own address ("#library", "#create/<id>"). */
export function formatHash(route: Route): string {
  return `#${route.tab === 'create' ? route.sub || 'create' : route.tab}`;
}

/** Plugins of the 创作 sub-pages: the enabled ones, by kind (image, chat, speech, other), then name. */
export function sortPlugins<T extends { kind?: string | undefined; name?: string | undefined; id: string }>(list: readonly T[]): T[] {
  const order = ['image', 'chat', 'speech'];
  const rank = (p: T): number => { const i = order.indexOf(p.kind ?? ''); return i < 0 ? order.length : i; };
  return [...list].sort((a, b) => rank(a) - rank(b) || String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh'));
}

export interface SubPlugin {
  id: string;
  name?: string | undefined;
  enabled: boolean;
  kind?: string | undefined;
  page?: { migrate?: string | undefined } | null | undefined;
}

/**
 * The 创作 sub-page a wish leads to: "create/<id>", "library" or "plugins". `wish` is the one the address
 * names, `stored` the one shown last in this browser tab. Null while the plugins are not known yet (and
 * did not fail to load). "migrated" is the page that took the old image page over (`migrate: moss-gen`).
 */
export function resolveCreateSub(
  wish: string | null,
  stored: string | null,
  plugins: readonly SubPlugin[] | null,
  failed = false,
): string | null {
  const want = wish || stored;
  if ((CREATE_FIXED as readonly string[]).includes(want ?? '')) return want;
  if (!plugins) return failed ? 'plugins' : null;
  const enabled = sortPlugins(plugins.filter((p) => p.enabled));
  if (want === 'migrated') {
    const p = enabled.find((x) => x.page?.migrate === 'moss-gen');
    return p ? `create/${p.id}` : 'plugins';
  }
  const pages = enabled.map((p) => `create/${p.id}`);
  return want && pages.includes(want) ? want : pages[0] || 'plugins';
}

// ---------- the current route, as a store the components can follow ----------

let current: Route = DEFAULT_ROUTE;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((l) => l());

export const getRoute = (): Route => current;

function set(route: Route): void {
  if (route.tab === current.tab && route.sub === current.sub) return;
  current = route;
  emit();
}

/** Go to a route (or an address such as "#config"); the hash is replaced, not pushed. */
export function navigate(to: Route | string): void {
  const route = typeof to === 'string' ? parseHash(to) : to;
  if (!route) return;
  set(route);
  const hash = formatHash(route);
  if (location.hash !== hash) history.replaceState(null, '', hash);
}

/** Write the hash of the route without changing the route (the 创作 page's sub-page became known). */
export function replaceHash(route: Route): void {
  const hash = formatHash(route);
  if (location.hash !== hash) history.replaceState(null, '', hash);
}

/** Start: take the route of the address, and follow an address that is edited. */
export function initRouter(): void {
  set(parseHash(location.hash) ?? DEFAULT_ROUTE);
  window.addEventListener('hashchange', () => {
    const route = parseHash(location.hash);
    if (route) set(route);
  });
}

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
};

/** The route now; the component renders again when it changes. */
export function useRoute(): Route {
  return useSyncExternalStore(subscribe, getRoute, getRoute);
}
