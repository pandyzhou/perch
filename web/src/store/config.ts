// The task settings in the store (static/app.js: loadConfig, collectTask, the savers, the edits of renderCandidates).
// The settings are shared by every account. They load once after the login; every edit saves itself
// (lib/autosave.ts): rows, dropdowns and check boxes at once, a number when its field is left. What the server
// holds is not taken over what is being edited: a load while edits wait for their save is dropped.
import { api } from '../api/client';
import type { Candidate, TaskConfig, TaskFlagKey, TaskNumberKey } from '../api/types';
import { Autosaver } from '../lib/autosave';
import { defaultAccountId, newCandidate } from '../lib/candidates';
import { collectTask, draftOf } from '../lib/taskconfig';
import { setSaveState, toast, usePanel } from './panel';

export const taskSaver = new Autosaver<TaskConfig>({
  collect: () => {
    const s = usePanel.getState();
    if (!s.config || !s.draft) throw new Error('配置还没有读到');
    return collectTask(s.config, s.draft, defaultAccountId(s.accounts));
  },
  save: (body) => api('PUT', '/api/config', body),
  note: setSaveState,
  failed: (e) => { toast(`配置未保存：${e.message}`, 'error'); },
});

/** GET /api/config. Dropped while an edit has not reached the server (the page's text wins). */
export async function loadConfig(): Promise<void> {
  const config = await api<TaskConfig>('GET', '/api/config');
  if (taskSaver.busy) return;
  usePanel.setState({ config, draft: draftOf(config) });
}

/** The first load after a login: the settings are not asked for again by a reconnection. */
export async function loadConfigOnce(): Promise<void> {
  if (usePanel.getState().config) return;
  await loadConfig();
}

/** A login ended: the next one reads the settings again. */
export function forgetConfig(): void {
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
