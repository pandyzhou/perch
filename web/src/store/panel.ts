// The panel's shared state: what every page reads. It is filled by the first requests after the login
// (store/session.ts) and kept up to date by the event stream (store/stream.ts, store/events.ts). The
// field names follow `state` of static/app.js, so the old code is the reference when a page moves over.
import { create } from 'zustand';
import type {
  Account,
  AccountStatus,
  AccountUsage,
  LogEntry,
  McpSettings,
  Meta,
  PanelSettings,
  PluginMachine,
  PluginsView,
  ProbeSettings,
  ProbeView,
  TaskConfig,
  TaskDraft,
} from '../api/types';
import type { GrabNotice } from '../lib/notices';
import type { ExecMap } from '../lib/terminal';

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
  /** The first answers of GET /api/status and /api/usage are in (until then the pages say 加载中…). */
  statusLoaded: boolean;
  usageLoaded: boolean;
  settings: PanelSettings | null;
  /** GET /api/plugins; null until it is known. */
  plugins: PluginsView | null;
  /** Why the plugins could not be read (shown until they can). */
  pluginsError: string | null;
  /** Every held machine with its agent and deployments; null until it is known. */
  machines: PluginMachine[] | null;
  /** The monitoring probe's view of each account (account id -> view); the 状态 page's 机器监控 and the live GPU memory of the 插件 and 状态 pages read it. */
  probe: Record<string, ProbeView>;
  probeLoaded: boolean;
  /** GET /api/probe/settings (auto install, interval, the address it reports to); null until it is known. */
  probeCfg: ProbeSettings | null;
  /** The machine ("account/session") the 机器监控 card shows, as the user picked it; null = the first held one. */
  monSel: string | null;
  /** The notices after a grab, oldest first (shown over every tab). */
  grabNotices: GrabNotice[];
  /** The 创作 sub-page shown: "create/<plugin id>", "library" or "plugins". */
  createSub: string | null;
  /** GET /api/mcp: the MCP tab's switches; null until it is known (or when it could not be read). */
  mcp: McpSettings | null;
  /** The token the last 「生成新令牌」 made: shown once (the tab keeps it until the page is reloaded). */
  mcpToken: string | null;

  /** The task settings the 抢机 tab edits (GET /api/config); null until they are known. */
  config: TaskConfig | null;
  /** What the number fields of those settings hold (text, as typed); null with `config`. */
  draft: TaskDraft | null;
  /** The live log, the newest last (at most 1000 lines), and the id of the last one. */
  logs: LogEntry[];
  lastLogId: number;
  /** GET /api/logs answered once; lines that came by the stream before that wait in `logWait`. */
  logsLoaded: boolean;
  logWait: LogEntry[];

  /** What was run on the held machines (the 终端 tab): account id -> session name -> the current or last run. */
  execs: ExecMap;
  /** The machine ("account/session") the 终端 tab works on, as the user picked it; null = the first one held. */
  termSel: string | null;
  /** Grows when the output of the shown machine is drawn anew from the run (the 终端 tab's 清空输出 is then undone). */
  termEpoch: number;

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
  statusLoaded: false,
  usageLoaded: false,
  settings: null,
  plugins: null,
  pluginsError: null,
  machines: null,
  probe: {},
  probeLoaded: false,
  probeCfg: null,
  monSel: null,
  grabNotices: [],
  createSub: null,
  mcp: null,
  mcpToken: null,
  config: null,
  draft: null,
  logs: [],
  lastLogId: 0,
  logsLoaded: false,
  logWait: [],
  execs: {},
  termSel: null,
  termEpoch: 0,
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
