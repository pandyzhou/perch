// 开始抢机 and 停止抢机 for every account at once (static/app.js: the two buttons under the candidate rows).
import { api } from '../api/client';
import { defaultAccountId } from '../lib/candidates';
import {
  NOTHING_TO_START, STOP_WHILE_TRYING, anotherQuestion, grabbable, grabbing, machinesOf, startedNote, stoppedNote,
} from '../lib/grab';
import { errorText } from '../lib/errors';
import { accApi } from './accounts';
import { taskSaver } from './config';
import { confirmDialog } from './dialogs';
import { toast, usePanel } from './panel';

/**
 * Start every account that has candidate rows and is not grabbing. What was just typed into the settings counts
 * for this grab, so it is saved first (a failed save has said why: nothing starts). An account that holds machines
 * grabs one more only after the user said so, and the panel is told (`another=true`).
 */
export async function startGrab(): Promise<void> {
  try { await taskSaver.flush(); } catch { return; }
  const s = usePanel.getState();
  const go = grabbable(s.accounts, s.config, s.statuses, defaultAccountId(s.accounts));
  if (!go.length) {
    toast(NOTHING_TO_START, 'error');
    return;
  }
  const more = go.map((a) => ({ name: a.name, held: machinesOf(s.statuses, a.id).length })).filter((a) => a.held > 0);
  if (more.length && !(await confirmDialog(anotherQuestion(more, go), { okText: '开始抢机' }))) return;
  const failed: Array<readonly [(typeof go)[number], string]> = [];
  for (const a of go) {
    // the panel grabs one more only when told so, so that an out-of-date page cannot do it by accident
    const held = machinesOf(usePanel.getState().statuses, a.id).length;
    try { await api('POST', accApi(a.id, `/task/start${held ? '?another=true' : ''}`)); } catch (err) { failed.push([a, errorText(err)]); }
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
