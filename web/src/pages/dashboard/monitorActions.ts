// What the buttons of the 机器监控 card send (static/app.js: the clicks of #btn-probe-install, #btn-probe-external, #btn-probe-stop): each is a
// request with its note, and a question where the old page asked one. A failure is thrown: the button's `useBusy` says why in a toast.
import { api } from '../../api/client';
import { monMachines, panelHolds, selectedMachine, type MonMachine } from '../../lib/monitor';
import { machineKey } from '../../lib/machines';
import { accApi } from '../../store/accounts';
import { confirmDialog, promptDialog } from '../../store/dialogs';
import { toast, usePanel } from '../../store/panel';

/** The machine the card shows now. */
export function shownMachine(): MonMachine | null {
  const s = usePanel.getState();
  return selectedMachine(monMachines(s.accounts, s.probe, s.statuses), s.monSel);
}

/** 安装探针 / 重装探针: the panel installs the probe on the machine it holds. */
export async function installProbe(): Promise<void> {
  const m = shownMachine();
  if (!m || !panelHolds(m, usePanel.getState().statuses)) throw new Error('请先选中一台面板持有的机器');
  const r = await api<{ message: string }>('POST', accApi(m.account, `/probe/install?session=${encodeURIComponent(m.session)}`));
  toast(r.message, 'success');
}

/** 停止监控, after the user agreed: the probe leaves at its next report; the saved history stays. */
export async function stopMonitoring(): Promise<void> {
  const m = shownMachine();
  if (!m) return;
  if (!(await confirmDialog(`停止监控 ${m.session}？探针会在下一次上报时退出，已保存的历史数据不受影响。`, { okText: '停止监控' }))) return;
  await api('POST', accApi(m.account, '/probe/stop'), { session: m.session });
  toast(`已停止监控 ${m.session}`);
}

/** 监控其他机器: a name, then the code to run on that machine (null: the user gave no name). The machine is shown in the card at once. */
export async function addExternalMachine(): Promise<{ name: string; code: string } | null> {
  const name = await promptDialog('监控其他机器', { placeholder: '名称，例如这台机器的会话名', maxLength: 64 });
  if (!name) return null;
  // a machine the panel did not grab belongs to no account: its probe is kept with the default one
  const accounts = usePanel.getState().accounts ?? [];
  const owner = accounts.find((a) => a.is_default) ?? accounts[0];
  if (!owner) throw new Error('没有账号');
  const r = await api<{ code: string }>('POST', accApi(owner.id, '/probe/external'), { name });
  usePanel.setState({ monSel: machineKey(owner.id, name) });
  return { name, code: r.code };
}
