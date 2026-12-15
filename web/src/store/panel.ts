// The panel's shared state: what every page reads. It is filled by the first requests after the login
// (store/session.ts) and kept up to date by the event stream (store/stream.ts, store/events.ts). The
// field names follow `state` of static/app.js, so the old code is the reference when a page moves over.
import { create } from 'zustand';
import type {
  Account,
  AccountStatus,
  AccountUsage,
  McpSettings,
  Meta,
  PanelSettings,
  PluginMachine,
  PluginsView,
} from '../api/types';

/** Where the page is: still asking whether there is a login, the login form, or the panel. */
export type AuthPhase = 'checking' | 'login' | 'app';
/** The state of the event stream. */
export type StreamState = 'idle' | 'connecting' | 'open' | 'reconnecting';

export interface SaveState {
  kind: 'pending' | 'ok' | 'error';
  text: string;
}

export interface Toast {
  /** Grows with every toast, so that the same text twice still restarts the timer. */
  id: number;
  msg: string;
  type: 'info' | 'error' | 'success';
}

export interface PanelState {
  auth: AuthPhase;
  user: string | null;

  stream: StreamState;
  /** The server process (hello.boot): a change means the server restarted. */
  boot: string | null;

  meta: Meta | null;
  accounts: Account[] | null;
  /** The account the 账号 tab is about. */
  current: string | null;
  /** account id -> its grabbing status. */
  statuses: Record<string, AccountStatus>;
  /** account id -> the last compute-unit query. */
  usage: Record<string, AccountUsage>;
  /** Minutes between automatic usage queries (0 = off). */
  usageInterval: number;
  settings: PanelSettings | null;
  /** GET /api/plugins; null until it is known. */
  plugins: PluginsView | null;
  /** Why the plugins could not be read (shown until they can). */
  pluginsError: string | null;
  /** Every held machine with its agent and deployments; null until it is known. */
  machines: PluginMachine[] | null;
  /** The 创作 sub-page shown: "create/<plugin id>", "library" or "plugins". */
  createSub: string | null;
  /** GET /api/mcp: the MCP tab's switches; null until it is known (or when it could not be read). */
  mcp: McpSettings | null;
  /** The token the last 「生成新令牌」 made: shown once (the tab keeps it until the page is reloaded). */
  mcpToken: string | null;

  /** The note in the top bar next to the theme switch (autosave): null shows nothing. */
  saveState: SaveState | null;
  toast: Toast | null;
}

export const initialState = (): PanelState => ({
  auth: 'checking',
  user: null,
  stream: 'idle',
  boot: null,
  meta: null,
  accounts: null,
  current: null,
  statuses: {},
  usage: {},
  usageInterval: 5,
  settings: null,
  plugins: null,
  pluginsError: null,
  machines: null,
  createSub: null,
  mcp: null,
  mcpToken: null,
  saveState: null,
  toast: null,
});

export const usePanel = create<PanelState>()(() => initialState());

/** The account list; `current` stays while that account exists, else it is the remembered one or the first. */
export function setAccounts(list: Account[]): void {
  const s = usePanel.getState();
  let current = s.current;
  if (!list.some((a) => a.id === current)) {
    let saved: string | null = null;
    try { saved = localStorage.getItem('cg-account'); } catch { /* no storage */ }
    current = list.some((a) => a.id === saved) ? saved : (list[0]?.id ?? null);
  }
  usePanel.setState({ accounts: list, current });
}

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** A short note in the corner: 3 s, an error 6 s. */
export function toast(msg: string, type: Toast['type'] = 'info'): void {
  toastSeq += 1;
  usePanel.setState({ toast: { id: toastSeq, msg, type } });
  clearTimeout(toastTimer);
  const mine = toastSeq;
  toastTimer = setTimeout(() => {
    if (usePanel.getState().toast?.id === mine) usePanel.setState({ toast: null });
  }, type === 'error' ? 6000 : 3000);
}

/** The autosave note in the top bar (null clears it). */
export function setSaveState(kind: SaveState['kind'] | null, text = ''): void {
  usePanel.setState({ saveState: kind ? { kind, text } : null });
}
