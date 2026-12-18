// 开始抢机 and 停止抢机 for every account at once (static/app.js: the two buttons under the candidate rows).
import { api, ApiError } from '../api/client';
import { defaultAccountId } from '../lib/candidates';
import {
  NOTHING_TO_START, STOP_WHILE_TRYING, anotherQuestion, grabbable, grabbing, machinesOf, startedNote, stoppedNote,
} from '../lib/grab';
import { errorText } from '../lib/errors';
import { collectTask } from '../lib/taskconfig';
import { accApi } from './accounts';
import { refreshConfig, taskSaver } from './config';
import { confirmDialog } from './dialogs';
import { toast, usePanel } from './panel';

/**
 * Start every account that has candidate rows and is not grabbing. What was just typed into the settings counts
 * for this grab, so it is saved first (a failed save has said why: nothing starts). An account that holds machines
 * grabs one more only after the user said so, and the panel is told (`another=true`).
 */
export async function startGrab(): Promise<void> {
  // Never substitute a new plan while a save or the extra-machine confirmation is pending.
  const s = usePanel.getState();
  const saving = taskSaver.busy;
  try { await taskSaver.flush(); } catch { return; }
  const defaultId = defaultAccountId(s.accounts);
  const go = grabbable(s.accounts, s.config, s.statuses, defaultId);
  if (!go.length || !s.config || !s.draft) {
    toast(NOTHING_TO_START, 'error');
    return;
  }
  const expected = saving ? collectTask(s.config, s.draft, defaultId) : s.config;
  const more = go.map((a) => ({ name: a.name, held: machinesOf(s.statuses, a.id).length })).filter((a) => a.held > 0);
  if (more.length && !(await confirmDialog(anotherQuestion(more, go), { okText: '开始抢机' }))) return;
  const failed: Array<readonly [(typeof go)[number], string]> = [];
  for (const [index, a] of go.entries()) {
    // Only the accounts covered by the confirmation may request an additional machine.
    const another = machinesOf(s.statuses, a.id).length > 0;
    try {
      await api('POST', accApi(a.id, `/task/start${another ? '?another=true' : ''}`), { expected });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        for (const pending of go.slice(index)) failed.push([pending, err.message]);
        refreshConfig();
        break;
      }
      failed.push([a, errorText(err)]);
    }
  }
  const note = startedNote(go, failed);
  toast(note.text, note.type);
}

/** Stop every account that grabs; a request in progress is only interrupted after the user agreed. */
export async function stopGrab(): Promise<void> {
  const s = usePanel.getState();
  const on = grabbing(s.accounts, s.statuses);
  if (!on.length) return;
  if (on.some((a) => s.statuses[a.id]?.current_try) && !(await confirmDialog(STOP_WHILE_TRYING))) return;
  const failed: string[] = [];
  for (const a of on) {
    try { await api('POST', accApi(a.id, '/task/stop')); } catch (err) { failed.push(`「${a.name}」：${errorText(err)}`); }
  }
  const note = stoppedNote(on, failed);
  toast(note.text, note.type);
}
