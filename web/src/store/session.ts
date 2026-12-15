// Login, logout and the requests that fill the store. static/app.js did the same in showApp() and
// catchUp(): after the stream's hello everything the pages show is asked for once, and from then on the
// events keep it up to date.
import { ApiError, api, setUnauthorizedHandler } from '../api/client';
import type {
  Account,
  McpSettings,
  Me,
  Meta,
  PanelSettings,
  PluginMachine,
  PluginsView,
  StatusView,
  UsageView,
} from '../api/types';
import { forgetConfig, loadConfigOnce } from './config';
import { onStreamEvent } from './events';
import { forgetExec, loadExec } from './exec';
import { loadLogs } from './logs';
import { setAccounts, toast, usePanel } from './panel';
import { connectEvents, disconnectEvents } from './stream';

/** Show the login form (the login ran out, or there never was one); the stream stops. */
export function showLogin(): void {
  disconnectEvents();
  forgetConfig();
  forgetExec();
  usePanel.setState({ auth: 'login' });
}

async function loadAccounts(): Promise<void> { setAccounts(await api<Account[]>('GET', '/api/accounts')); }

async function loadStatus(): Promise<void> {
  const data = await api<StatusView>('GET', '/api/status');
  const statuses = { ...usePanel.getState().statuses };
  data.accounts.forEach((e) => { statuses[e.account] = e.status; });
  usePanel.setState({ statuses, statusLoaded: true });
}

async function loadUsage(): Promise<void> {
  const data = await api<UsageView>('GET', '/api/usage');
  const usage = { ...usePanel.getState().usage };
  data.accounts.forEach((e) => { if (e.usage) usage[e.account] = e.usage; });
  usePanel.setState({ usage, usageInterval: data.interval_mins, usageLoaded: true });
}

async function loadMeta(): Promise<void> {
  usePanel.setState({ meta: await api<Meta>('GET', '/api/meta') });
}

async function loadSettings(): Promise<void> {
  usePanel.setState({ settings: await api<PanelSettings>('GET', '/api/settings') });
}

/** The MCP tab's switches (static/app.js loadMcp). A failure is told in a toast (a 401 has gone to the login form). */
export async function loadMcp(): Promise<void> {
  try {
    usePanel.setState({ mcp: await api<McpSettings>('GET', '/api/mcp') });
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) toast(e instanceof Error ? e.message : String(e), 'error');
  }
}

export async function loadPlugins(): Promise<void> {
  try {
    const plugins = await api<PluginsView>('GET', '/api/plugins');
    usePanel.setState({ plugins, pluginsError: null });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    usePanel.setState({ pluginsError: message });
    toast(`读取插件失败：${message}`, 'error');
  }
}

export async function loadMachines(): Promise<void> {
  const r = await api<{ machines: PluginMachine[] }>('GET', '/api/plugins/machines');
  usePanel.setState({ machines: r.machines });
}

let inFlight: Promise<void> | null = null;

/**
 * Ask for everything the shell shows. It runs at the stream's hello, again at every reconnection (what
 * was missed meanwhile), and once after 1.5 s without a hello. A failure of one request does not stop the
 * others (a 401 has switched to the login form by then).
 */
export function refreshAll(): Promise<void> {
  if (usePanel.getState().auth !== 'app') return Promise.resolve();
  if (inFlight) return inFlight;
  const quiet = (p: Promise<unknown>): Promise<unknown> => p.catch(() => undefined);
  inFlight = Promise.all([
    quiet(loadAccounts().then(() => loadExec())), quiet(loadStatus()), quiet(loadUsage()), quiet(loadMeta()), quiet(loadSettings()),
    loadPlugins(), quiet(loadMachines()), loadMcp(), quiet(loadLogs()), quiet(loadConfigOnce()),
  ]).then(() => undefined).finally(() => { inFlight = null; });
  return inFlight;
}

let pluginsTimer: ReturnType<typeof setTimeout> | undefined;

/** `plugins` event: plugins, their settings or the tokens changed; the machines' variants may follow. */
function pluginsChanged(): void {
  clearTimeout(pluginsTimer);
  pluginsTimer = setTimeout(() => {
    void loadPlugins();
    void loadMachines().catch(() => undefined);
  }, 300);
}
onStreamEvent('plugins', pluginsChanged);

/** The page was opened: is there a login? Then the panel with its stream, else the form. */
export async function boot(): Promise<void> {
  setUnauthorizedHandler(showLogin);
  try {
    const me = await api<Me | null>('GET', '/api/me');
    usePanel.setState({ auth: 'app', user: me?.user ?? null });
    connectEvents();
  } catch {
    showLogin();
  }
}

/** The login form. Rejects with the panel's message (「用户名或密码错误」 and the like). */
export async function login(username: string, password: string): Promise<void> {
  await api('POST', '/api/login', { username, password });
  const me = await api<Me | null>('GET', '/api/me').catch(() => null);
  usePanel.setState({ auth: 'app', user: me?.user ?? null });
  connectEvents();
}

export async function logout(): Promise<void> {
  try { await api('POST', '/api/logout'); } catch { /* ignore */ }
  showLogin();
}
