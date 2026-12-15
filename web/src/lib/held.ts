// The words of the 状态 page's first two cards that are not in a shared module: a held machine's facts (how long it has been
// held, the keep-alive), the plugins on it, the memory the GPU really holds, and the balance's line under the accounts
// (static/app.js: machineBlock, renderMachines, renderHeldPlugins, renderHeldVram, tickMachines, renderUsage).
import type { AccountUsage, HeldMachine, PluginMachine } from '../api/types';
import type { DropdownOption } from '../ui/Dropdown';
import { fmtDuration, fmtNear, fmtNum, fmtTime } from './format';
import { errorLines, instancePhaseText } from './plugins';

/** The parts of a held machine's two fact lines (an empty part is not shown), as the clock `now` has them. */
export interface HeldFacts {
  /** How long it has been held: "47 分 0 秒". */
  since: string;
  /** When it was got: "今天 09:13 获得". */
  got: string;
  /** The hover text of that: the full time. */
  gotTitle: string;
  keepalive: string;
  /** "连续失败 2 次", or empty. */
  fail: string;
  /** "上次成功 09:57:00", or empty. */
  last: string;
  /** "下次 2 分 0 秒 后", or empty (not running, or no time known). */
  next: string;
  /** What the keep-alive button does now. */
  toggle: string;
}

export function heldFacts(m: Pick<HeldMachine, 'since' | 'keepalive_active' | 'keepalive_failures' | 'last_keepalive' | 'next_keepalive_at'>, now: number): HeldFacts {
  return {
    since: fmtDuration((now - m.since) / 1000),
    got: `${fmtNear(m.since, { today: true, now })} 获得`,
    gotTitle: `获得时间 ${fmtTime(m.since)}`,
    keepalive: m.keepalive_active ? '运行中' : '未运行',
    fail: m.keepalive_failures ? `连续失败 ${m.keepalive_failures} 次` : '',
    last: m.last_keepalive ? `上次成功 ${fmtNear(m.last_keepalive, { seconds: true, now })}` : '',
    next: m.keepalive_active && m.next_keepalive_at ? `下次 ${fmtDuration((m.next_keepalive_at - now) / 1000)} 后` : '',
    toggle: m.keepalive_active ? '停止保活' : '恢复保活',
  };
}

/** The link of a machine to its Colab page: its words, and whether it leads anywhere. */
export const colabLink = (url: string | null | undefined): { href: string | null; text: string } =>
  url ? { href: url, text: '打开 Colab ↗' } : { href: null, text: '链接未获取到' };

/** One deployment in the 插件 line of a held machine. */
export interface HeldPlugin {
  plugin: string;
  /** "MOSS 生图 运行中". */
  text: string;
  /** The words are red: failed, or running with the agent away. */
  bad: boolean;
  deploying: boolean;
  /** The step while deploying ("部署中" when it has none). */
  step: string;
  /** 0 to 100, null while there is no figure. */
  progress: number | null;
  /** The last line of the error of a failed deployment, "" otherwise. */
  error: string;
  /** Where its interface is: only for a running one that is connected. */
  url: string;
}

/** The deployments of a machine, for its 插件 line (an empty list reads 未部署). */
export function heldPlugins(m: Pick<PluginMachine, 'instances'> | null): HeldPlugin[] {
  return (m?.instances ?? []).map((i) => {
    const deploying = i.phase === 'deploying';
    return {
      plugin: i.plugin,
      text: `${i.name} ${instancePhaseText(i)}`,
      bad: i.phase === 'failed' || (i.phase === 'ready' && !i.connected),
      deploying,
      step: deploying ? (i.step || '') : '',
      progress: deploying ? i.progress : null,
      error: i.phase === 'failed' ? (errorLines(i.error).pop() ?? '') : '',
      url: i.phase === 'ready' && i.connected ? i.url || '' : '',
    };
  });
}

/** "38.1%" style width of the bar of a deployment: its progress, a full bar (moving) without one. */
export const heldBarWidth = (progress: number | null): string => `${progress != null ? progress : 100}%`;

/** The 显存 line: what the GPU really holds, "实际占用 38.1 / 40 GB". */
export function vramText(live: { used: number; total: number | null }): string {
  return `实际占用 ${fmtNum(live.used, 1)}${live.total ? ` / ${fmtNum(live.total, 1)}` : ''} GB`;
}

/** The minutes the 余额自动刷新 dropdown offers; the one the panel holds is added when it is none of these. */
const INTERVALS: readonly number[] = [0, 1, 5, 10, 30];

/** The words of an interval: 关闭, 每 5 分钟. */
export const intervalLabel = (mins: number): string => (mins === 0 ? '关闭' : `每 ${mins} 分钟`);

export function intervalOptions(current: number): DropdownOption[] {
  const list = INTERVALS.includes(current) ? INTERVALS : [...INTERVALS, current];
  return list.map((m) => ({ value: String(m), label: intervalLabel(m) }));
}

/** The note after the interval was saved. */
export const intervalSaved = (mins: number): string => (mins ? `已设置为每 ${mins} 分钟自动刷新` : '已关闭自动刷新');

/**
 * The line under the accounts: when the balances were last queried and how often they are. "-" until the first answer.
 * `usage` is every account's last query.
 */
export function usageMeta(usage: Readonly<Record<string, AccountUsage | null | undefined>>, interval: number, loaded: boolean): string {
  const times = Object.values(usage).map((u) => u?.updated_at).filter((t): t is number => !!t);
  if (!loaded && !times.length) return '-';
  const auto = interval ? `每 ${interval} 分钟自动刷新` : '自动刷新已关闭';
  return times.length ? `余额更新于 ${fmtTime(Math.max(...times))}，${auto}` : auto;
}
