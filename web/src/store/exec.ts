// What the 终端 tab keeps in the store (static/app.js: loadExec, termMachine, the exec_* events): the runs on the
// held machines, the machine picked, and the signal that the shown output is drawn anew.
import { api } from '../api/client';
import type { ExecList, ExecResult, ExecSnapshot } from '../api/types';
import { allMachines, machineKey, type Held } from '../lib/machines';
import { dropGone, execOf, onExecDone, onExecOutput, onExecStart, pickMachine, runsOf } from '../lib/terminal';
import { accApi } from './accounts';
import { usePanel, type PanelState } from './panel';

/** The machine the terminal works on now. */
export function termMachine(s: PanelState): Held | null {
  return pickMachine(allMachines(s.accounts, s.statuses), s.termSel);
}

/** The current or last run on the terminal's machine. */
export function curExec(s: PanelState): ExecSnapshot | null {
  return execOf(s.execs, termMachine(s));
}

/** The output of the shown machine is drawn anew from its run (a 清空输出 before it is undone). */
export function redrawTerm(): void {
  usePanel.setState((s) => ({ termEpoch: s.termEpoch + 1 }));
}

/** A click on a machine of the picker. */
export function pickTermMachine(account: string, name: string): void {
  usePanel.setState((s) => ({ termSel: machineKey(account, name), termEpoch: s.termEpoch + 1 }));
}

/** What was run on the machines of these accounts (all by default). */
export async function loadExec(ids?: readonly string[]): Promise<void> {
  const list = ids ?? (usePanel.getState().accounts ?? []).map((a) => a.id);
  const answers = await Promise.all(list.map((id) => api<ExecList>('GET', accApi(id, '/exec')).catch(() => null)));
  usePanel.setState((s) => {
    const execs = { ...s.execs };
    list.forEach((id, i) => {
      const r = answers[i];
      if (r) execs[id] = runsOf(r.execs || []);
    });
    return { execs, termEpoch: s.termEpoch + 1 };
  });
}

/** exec_start: the run is the machine's current one; the shown output starts over when it is the shown machine's. */
export function onExecStartEvent(account: string, exec: ExecSnapshot): void {
  const before = usePanel.getState();
  const shown = termMachine(before);
  const execs = onExecStart(before.execs, account, exec);
  usePanel.setState({
    execs,
    termEpoch: shown && shown.account === account && shown.name === exec.session ? before.termEpoch + 1 : before.termEpoch,
  });
}

/** exec_output: the text joins the run's output (the page draws it); a cut of the shown machine's output redraws it. */
export function onExecOutputEvent(account: string, runId: number, text: string): void {
  const s = usePanel.getState();
  const r = onExecOutput(s.execs, account, runId, text);
  if (!r) return;
  const shown = termMachine(s);
  const mine = !!shown && shown.account === account && shown.name === r.run.session;
  usePanel.setState({ execs: r.execs, termEpoch: r.cut && mine ? s.termEpoch + 1 : s.termEpoch });
}

/** exec_done: the run has its result; the account's list is asked for once more (anything dropped on the way). */
export function onExecDoneEvent(account: string, runId: number, result: ExecResult): void {
  const s = usePanel.getState();
  const execs = onExecDone(s.execs, account, runId, result);
  if (execs === s.execs) return;
  usePanel.setState({ execs });
  loadExec([account]).catch(() => undefined);
}

/** `status` event: what was run on a machine goes with the machine. */
export function dropGoneRuns(account: string, held: ReadonlyArray<{ name: string }>): void {
  const s = usePanel.getState();
  const execs = dropGone(s.execs, account, held);
  if (execs !== s.execs) usePanel.setState({ execs });
}

/** The runs and the pick are forgotten (the login form shows). */
export function forgetExec(): void {
  usePanel.setState({ execs: {}, termSel: null });
}
