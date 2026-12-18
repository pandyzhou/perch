// Task settings are shared by all accounts and clients. Keep the last server snapshot
// separate from the editable rows and number fields, including for a save on page exit.
import { api, ApiError } from '../api/client';
import type { Candidate, TaskConfig, TaskFlagKey, TaskNumberKey } from '../api/types';
import { Autosaver } from '../lib/autosave';
import { defaultAccountId, newCandidate } from '../lib/candidates';
import { collectTask, draftOf } from '../lib/taskconfig';
import { confirmDialog } from './dialogs';
import { setSaveState, toast, usePanel } from './panel';

let saved: TaskConfig | null = null;
let sequence = 0;
let refreshPending = false;

export const taskSaver: Autosaver<TaskConfig & { expected: TaskConfig }> = new Autosaver({
  collect: () => {
    const s = usePanel.getState();
    if (!s.config || !s.draft || !saved) throw new Error('配置还没有读到');
    return { ...collectTask(s.config, s.draft, defaultAccountId(s.accounts)), expected: saved };
  },
  save: async (body) => {
    const seq = ++sequence;
    const result = await api<TaskConfig>('PUT', '/api/config', body);
    if (seq !== sequence) return;
    saved = result;
    // Keep normalized settings (including typed numbers) for the next start, not just for the next save.
    if (!taskSaver.dirty) usePanel.setState({ config: result });
  },
  note: (kind, text) => {
    setSaveState(kind, text);
    // The SSE notification can arrive before our own PUT response.
    if (kind === 'ok' && refreshPending) queueMicrotask(refreshConfig);
  },
  failed: (e) => {
    if (e instanceof ApiError && e.status === 409) void resolveConflict();
    else toast(`配置未保存：${e.message}`, 'error');
  },
});

async function resolveConflict(): Promise<void> {
  const before = usePanel.getState();
  const discard = await confirmDialog('其他客户端已修改抢机配置，本页改动未保存。要放弃本页改动，载入最新配置吗？',
    { okText: '载入最新配置', cancelText: '保留本页改动', danger: true });
  if (!discard) return;
  const now = usePanel.getState();
  if (before.config !== now.config || before.draft !== now.draft) return;
  try { await loadConfig(true); } catch { toast('读取最新配置失败，本页改动仍保留', 'error'); }
}

/** A slow GET may not replace a newer load, a save, or an edit made since the request. */
export async function loadConfig(discard = false): Promise<void> {
  if (!discard && taskSaver.busy) {
    refreshPending = true;
    return;
  }
  const before = usePanel.getState();
  const seq = ++sequence;
  const config = await api<TaskConfig>('GET', '/api/config');
  const now = usePanel.getState();
  if (seq !== sequence || before.config !== now.config || before.draft !== now.draft) return;
  if (discard) {
    taskSaver.reset();
    setSaveState(null);
  }
  refreshPending = false;
  saved = config;
  usePanel.setState({ config, draft: draftOf(config) });
}

export function refreshConfig(): void {
  void loadConfig().catch(() => toast('抢机配置同步失败，请刷新页面核对机型', 'error'));
}

export function forgetConfig(): void {
  ++sequence;
  saved = null;
  refreshPending = false;
  taskSaver.reset();
  usePanel.setState({ config: null, draft: null });
}

/** Change the rows and save them (a row's dropdown, check box, buttons, 「+ 添加」). */
export function editCandidates(fn: (list: Candidate[]) => Candidate[]): void {
  const c = usePanel.getState().config;
  if (!c) return;
  usePanel.setState({ config: { ...c, candidates: fn(c.candidates) } });
  taskSaver.schedule(0);
}

/** 「+ 添加」: a row like the one above it. */
export function addCandidate(): void {
  const s = usePanel.getState();
  if (!s.config) return;
  const row = newCandidate(s.config.candidates, s.meta, defaultAccountId(s.accounts));
  editCandidates((list) => [...list, row]);
}

/** A check box of the settings. */
export function setFlag(key: TaskFlagKey, on: boolean): void {
  const c = usePanel.getState().config;
  if (!c) return;
  usePanel.setState({ config: { ...c, [key]: on } });
  taskSaver.schedule(0);
}

/** A key pressed in a number field: it is an edit, but the save waits for the field to be left (`leaveNumber`). */
export function typeNumber(key: TaskNumberKey, text: string): void {
  const d = usePanel.getState().draft;
  if (!d) return;
  usePanel.setState({ draft: { ...d, [key]: text } });
  taskSaver.markDirty();
}

/** A number field was left (or Enter): save in a moment. */
export function leaveNumber(): void {
  taskSaver.schedule(200);
}
