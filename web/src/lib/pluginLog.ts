// What the log dialog of a deployment shows (static/plugins.js: plugLogDialog).
import type { InstanceLog } from '../api/types';

/** The tabs: the panel's own record, then the machine's three log files. */
export const LOG_TABS = [['panel', '面板记录'], ['setup', '安装'], ['service', '服务'], ['background', '后台']] as const;
export type LogTab = (typeof LOG_TABS)[number][0];

/** The text of one tab: 「读取中…」 while the log is not in, the panel's lines with their time, or the machine's file. */
export function logText(data: InstanceLog | null, shown: LogTab): string {
  if (!data) return '读取中…';
  if (shown === 'panel') {
    return data.panel.length ? data.panel.map(([ts, line]) => `${new Date(ts).toLocaleTimeString()}  ${line}`).join('\n') : '（没有记录）';
  }
  if (!data.machine) return '代理程序没有连着面板，读不到机器上的日志。';
  return (data.machine[shown] as string | undefined) || '（空）';
}
