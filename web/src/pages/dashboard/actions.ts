// What the buttons of a held machine's block do (static/app.js: machineBlock): each is a question and a request with its note.
// A failure is thrown: the button's `useBusy` says why in a toast.
import { api } from '../../api/client';
import type { HeldMachine } from '../../api/types';
import { accApi } from '../../store/accounts';
import { confirmDialog } from '../../store/dialogs';
import { toast } from '../../store/panel';

/** 释放机器: after the user agreed, give the machine back to Colab. */
export async function releaseMachine(account: string, m: Pick<HeldMachine, 'name' | 'label'> | null, name: string): Promise<void> {
  if (!(await confirmDialog(`确定释放 ${name}${m ? `（${m.label}）` : ''}？释放后需要重新抢。`))) return;
  const r = await api<{ message: string }>('POST', accApi(account, '/held/release'), { name, force: false });
  toast(r.message, 'success');
}

/** 停止保活 / 恢复保活: `active` is what the machine does now. */
export async function toggleKeepalive(account: string, name: string, active: boolean): Promise<void> {
  const on = !active;
  await api('POST', accApi(account, '/held/keepalive'), { name, on });
  toast(on ? `已开始为 ${name} 保活` : `已停止为 ${name} 保活，机器仍保留`);
}

/** 仅从面板移除: forget the machine without stopping it, after the user agreed. */
export async function forgetMachine(account: string, name: string): Promise<void> {
  if (!(await confirmDialog(`只把 ${name} 从面板移除，不会调用 colab stop。如果机器还在运行，会继续消耗计算单元。确定？`))) return;
  const r = await api<{ message: string }>('POST', accApi(account, '/held/release'), { name, force: true });
  toast(r.message);
}
