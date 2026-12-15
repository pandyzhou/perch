// Who 开始抢机 starts and what it says (static/app.js: grabbable, machinesOf and the words of the two buttons).
import type { Account, AccountStatus, HeldMachine, TaskConfig } from '../api/types';
import { candidatesFor } from './candidates';
import { isGrabbing } from './usage';

/** The machines an account holds, in the order they were obtained. */
export function machinesOf(statuses: Record<string, AccountStatus>, id: string): HeldMachine[] {
  return statuses[id]?.machines ?? [];
}

/** The accounts 开始抢机 starts: each with candidate rows, not grabbing already. */
export function grabbable(
  accounts: readonly Account[] | null,
  config: TaskConfig | null,
  statuses: Record<string, AccountStatus>,
  defaultId: string,
): Account[] {
  return (accounts ?? []).filter((a) => candidatesFor(config, a.id, defaultId).length > 0 && !isGrabbing(statuses[a.id]));
}

/** The accounts that grab now (what 停止抢机 stops). */
export function grabbing(accounts: readonly Account[] | null, statuses: Record<string, AccountStatus>): Account[] {
  return (accounts ?? []).filter((a) => isGrabbing(statuses[a.id]));
}

/** 「A」、「B」 */
export const quoted = (list: readonly Pick<Account, 'name'>[]): string => list.map((a) => `「${a.name}」`).join('、');

/** The question before an account that holds machines grabs one more. */
export function anotherQuestion(more: ReadonlyArray<{ name: string; held: number }>, go: readonly Pick<Account, 'name'>[]): string {
  return `${more.map((a) => `「${a.name}」已经持有 ${a.held} 台机器`).join('，')}，这次会再抢一台；已有的机器继续保活，每台机器都消耗它所属账号的计算单元。一起开始的账号：${quoted(go)}。继续吗？`;
}

export const STOP_WHILE_TRYING = '有申请正在进行，停止会中断它（程序会检查是否已经分配到机器）。确定停止？';
export const NOTHING_TO_START = '没有可以开始的账号：先在上面的列表里给账号分一行机型';

/** The note after 开始抢机: all started, or which did not and why. */
export function startedNote(go: readonly Pick<Account, 'name'>[], failed: ReadonlyArray<readonly [Pick<Account, 'name'>, string]>): { text: string; type: 'success' | 'error' } {
  if (!failed.length) return { text: `已开始抢机：${quoted(go)}`, type: 'success' };
  const started = go.filter((a) => !failed.some(([f]) => f === a));
  return {
    text: `${started.length ? `已开始：${quoted(started)}。` : ''}没有开始：${failed.map(([f, m]) => `「${f.name}」：${m}`).join('；')}`,
    type: 'error',
  };
}

/** The note after 停止抢机. */
export function stoppedNote(on: readonly Pick<Account, 'name'>[], failed: readonly string[]): { text: string; type: 'info' | 'error' } {
  if (failed.length) return { text: `没有停下：${failed.join('；')}`, type: 'error' };
  return { text: `已停止抢机：${quoted(on)}`, type: 'info' };
}
