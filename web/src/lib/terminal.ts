// The logic of the 终端 tab (static/app.js, the terminal part): which machine it works on, what the events do to
// the runs, the words of the state tag, and the history of what was run (localStorage).
import type { ExecResult, ExecSnapshot } from '../api/types';
import { machineKey, type Held } from './machines';

/** The runs of every account: account id -> session name -> its current or last run. */
export type ExecMap = Readonly<Record<string, Readonly<Record<string, ExecSnapshot>>>>;

/** An output longer than this is cut ... */
export const OUTPUT_LIMIT = 300_000;
/** ... to its last this many characters. */
export const OUTPUT_KEEP = 200_000;

/** The machine the terminal works on: the user's pick while it is held, else the first one. */
export function pickMachine(list: readonly Held[], sel: string | null): Held | null {
  return list.find((m) => machineKey(m.account, m.name) === sel) ?? list[0] ?? null;
}

/** The current or last run on a machine. */
export function execOf(execs: ExecMap, m: Held | null): ExecSnapshot | null {
  return (m && execs[m.account]?.[m.name]) || null;
}

/** The run of an account with this id (it is on one of the account's machines), if it is still known. */
export function execByRun(execs: ExecMap, account: string, runId: number): ExecSnapshot | null {
  return Object.values(execs[account] ?? {}).find((x) => x.run_id === runId) ?? null;
}

function withRun(execs: ExecMap, account: string, run: ExecSnapshot): ExecMap {
  return { ...execs, [account]: { ...(execs[account] ?? {}), [run.session]: run } };
}

/** exec_start: the run is the machine's current one. */
export function onExecStart(execs: ExecMap, account: string, exec: ExecSnapshot): ExecMap {
  return withRun(execs, account, exec);
}

/**
 * exec_output: the text goes to the end of the run's output; past 300000 characters only the last 200000 stay
 * (`cut`). A run that is not known (the event came before the list) takes nothing.
 */
export function onExecOutput(
  execs: ExecMap,
  account: string,
  runId: number,
  text: string,
): { execs: ExecMap; run: ExecSnapshot; cut: boolean } | null {
  const snap = execByRun(execs, account, runId);
  if (!snap) return null;
  let output = snap.output + text;
  const cut = output.length > OUTPUT_LIMIT;
  if (cut) output = output.slice(-OUTPUT_KEEP);
  const run = { ...snap, output };
  return { execs: withRun(execs, account, run), run, cut };
}

/** exec_done: the run stops and keeps its result. */
export function onExecDone(execs: ExecMap, account: string, runId: number, result: ExecResult): ExecMap {
  const snap = execByRun(execs, account, runId);
  return snap ? withRun(execs, account, { ...snap, running: false, result }) : execs;
}

/** What was run on a machine goes with the machine: the runs of sessions the account no longer holds are dropped. */
export function dropGone(execs: ExecMap, account: string, held: ReadonlyArray<{ name: string }>): ExecMap {
  const runs = execs[account];
  if (!runs) return execs;
  const keep = Object.entries(runs).filter(([session]) => held.some((m) => m.name === session));
  if (keep.length === Object.keys(runs).length) return execs;
  return { ...execs, [account]: Object.fromEntries(keep) };
}

/** The list GET /exec answered, as the account's runs (by session). */
export function runsOf(list: readonly ExecSnapshot[]): Record<string, ExecSnapshot> {
  return Object.fromEntries(list.map((x) => [x.session, x]));
}

/** What the POST /exec answered, taken in: the run is kept unless the events already brought the same one. */
export function afterRun(execs: ExecMap, account: string, runId: number, exec: ExecSnapshot | undefined): ExecMap {
  if (!exec) return execs;
  const known = execs[account]?.[exec.session];
  return known && known.run_id === runId ? execs : withRun(execs, account, exec);
}

export type StateKind = 'running' | 'ok' | 'err';

/** The words and colour of the state tag next to the buttons; null shows nothing (no run yet, or one with no result). */
export function stateOf(snap: ExecSnapshot | null): { text: string; kind: StateKind } | null {
  if (!snap) return null;
  const who = snap.source === 'mcp' ? 'MCP ' : '';
  if (snap.running) return { text: `${who}执行中…`, kind: 'running' };
  const r = snap.result;
  if (!r) return null;
  if (r.ok) return { text: `✓ ${who}完成，用时 ${(r.duration_ms / 1000).toFixed(1)} 秒`, kind: 'ok' };
  if (r.timed_out) return { text: '超时，远端可能仍在运行', kind: 'err' };
  if (r.cancelled) return { text: '已停止等待，远端可能仍在运行', kind: 'err' };
  return { text: `✗ 失败，退出码 ${r.exit_code == null ? '-' : r.exit_code}`, kind: 'err' };
}

/** The line beside the card's title: the machine's model, its name and the account's. */
export function targetText(held: Held | null, tag: string): string {
  return held ? [held.label, held.name, tag].filter(Boolean).join(' · ') : '没有持有的机器';
}

// ---------- the history of what was run ----------

export const HISTORY_KEY = 'cg-term-history';
export const HISTORY_MAX = 30;

export interface HistoryItem {
  lang: string;
  code: string;
}

/** The saved history (newest first); [] when there is none or it cannot be read. */
export function loadHistory(storage: Pick<Storage, 'getItem'> | null = safeStorage()): HistoryItem[] {
  try {
    const list = JSON.parse(storage?.getItem(HISTORY_KEY) || '[]') as unknown;
    return Array.isArray(list) ? (list as HistoryItem[]) : [];
  } catch {
    return [];
  }
}

/** A run goes first; the same code in the same language is not kept twice; 30 stay. */
export function withHistory(list: readonly HistoryItem[], lang: string, code: string): HistoryItem[] {
  return [{ lang, code }, ...list.filter((x) => !(x.lang === lang && x.code === code))].slice(0, HISTORY_MAX);
}

/** Add a run to the saved history; returns the new list (saving may fail: it is still the list to show). */
export function pushHistory(
  lang: string,
  code: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
): HistoryItem[] {
  const list = withHistory(loadHistory(storage), lang, code);
  try { storage?.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* no storage */ }
  return list;
}

/** What a history entry reads in the list: [Py] or [Shell] and the first line of the code, 40 characters at most. */
export function historyLabel(x: HistoryItem): string {
  const first = (x.code.trim().split('\n')[0] ?? '');
  return `[${x.lang === 'shell' ? 'Shell' : 'Py'}] ${first.slice(0, 40)}${first.length > 40 ? '…' : ''}`;
}

function safeStorage(): Storage | null {
  try { return localStorage; } catch { return null; }
}
