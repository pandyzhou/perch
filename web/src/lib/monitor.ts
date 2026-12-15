// The 状态 page's 机器监控 card, as logic (static/app.js: monMachines, selectedMachine, machineOnline, fmtAgo, tileDefs, renderMonitor,
// tickMonitor, renderMonTable): which machines the card lists, which one it shows, whether it reports, the words of the state tag and of the
// note under it, the tiles of the latest sample and the rows of the data table. No DOM here: the card (pages/dashboard/MonitorCard.tsx) draws.
import type { Account, AccountStatus, ProbeMachine, ProbeSample, ProbeSettings, ProbeView } from '../api/types';
import { machineKey } from './machines';

export const GIB = 1073741824;

/** A machine of the card: one the probe knows, or a held one that has no probe yet (`absent`). */
export interface MonMachine extends ProbeMachine {
  account: string;
  absent?: boolean;
}

/** "account/session". */
export const monKey = (m: Pick<MonMachine, 'account' | 'session'>): string => machineKey(m.account, m.session);

/** Whether the panel holds this machine (and so installs its probe itself). */
export function panelHolds(m: Pick<MonMachine, 'account' | 'session'> | null, statuses: Readonly<Record<string, AccountStatus>>): boolean {
  return !!m && (statuses[m.account]?.machines ?? []).some((h) => h.name === m.session);
}

/** The probe settings the accounts' views share (the interval, how long an external machine may be silent): the first view there is. */
export function probeShared(probe: Readonly<Record<string, ProbeView>>): ProbeView | null {
  return Object.values(probe).find(Boolean) ?? null;
}

/**
 * The machines of the card, of every account: those with a probe, and the held ones that have none yet (`absent`), so that each of them can get
 * one. Held machines first (the sort keeps the order otherwise).
 */
export function monMachines(
  accounts: readonly Account[] | null,
  probe: Readonly<Record<string, ProbeView>>,
  statuses: Readonly<Record<string, AccountStatus>>,
): MonMachine[] {
  const list: MonMachine[] = [];
  (accounts ?? []).forEach((a) => {
    const v = probe[a.id];
    (v ? v.machines : []).forEach((m) => { list.push({ ...m, account: a.id }); });
    (statuses[a.id]?.machines ?? []).forEach((h) => {
      if (!list.some((m) => m.account === a.id && m.session === h.name)) {
        list.push({ session: h.name, account: a.id, external: false, installed: false, installing: false, error: null, samples: [], absent: true });
      }
    });
  });
  const rank = (m: MonMachine): number => (panelHolds(m, statuses) ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b));
}

/** The machine shown in the card: the user's pick, else the first held machine, else the first one. */
export function selectedMachine(list: readonly MonMachine[], sel: string | null): MonMachine | null {
  return list.find((m) => monKey(m) === sel) ?? list[0] ?? null;
}

/** How long a machine may be silent before it counts as gone, in seconds: three intervals, 45 s at least. */
export const silentLimit = (interval: number | undefined): number => Math.max(45, 3 * (interval || 15));

/** The newest sample of a machine, or null. */
export function lastOf(m: Pick<MonMachine, 'samples'>): ProbeSample | null {
  const s = m.samples;
  return s && s.length ? (s[s.length - 1] ?? null) : null;
}

/** true / false = reporting / silent; null = no report yet. */
export function machineOnline(m: Pick<MonMachine, 'samples'>, interval: number | undefined, now: number): boolean | null {
  const last = lastOf(m);
  if (!last) return null;
  return (now - (last.ts ?? NaN)) / 1000 <= silentLimit(interval);
}

/** "5 秒前", "3 分钟前", "2 小时前". */
export function fmtAgo(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} 秒前`;
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  return `${Math.floor(s / 3600)} 小时前`;
}

export const fmtPct = (v: number | null | undefined): string => (v == null ? '-' : `${Math.round(v)}%`);
export const fmtGb = (bytes: number | null | undefined): string => (bytes == null ? '-' : (bytes / GIB).toFixed(1));

/** The titles of a machine's dot in the picker. */
export const dotTitle = (online: boolean | null): string => (online == null ? '还没有上报' : online ? '正在上报' : '已离线');

/** The sizes of the interval dropdown (seconds); one the panel holds that is not among them is added at the end. */
export const PROBE_INTERVALS = [5, 15, 30, 60];
export function probeIntervalOptions(current: number | undefined): { value: string; label: string }[] {
  const list = current != null && !PROBE_INTERVALS.includes(current) ? [...PROBE_INTERVALS, current] : PROBE_INTERVALS;
  return list.map((n) => ({ value: String(n), label: `${n} 秒` }));
}

/**
 * Whether the page sends the address it was opened from as the probe's report address: the settings have none, the page is
 * on https and not on this computer.
 */
export function adoptsOrigin(cfg: Pick<ProbeSettings, 'public_url'>, loc: { hostname: string; protocol: string }): boolean {
  const host = loc.hostname;
  const local = host === 'localhost' || host.startsWith('127.') || host === '[::1]';
  return !cfg.public_url && loc.protocol === 'https:' && !local;
}

export type MonKind = '' | 'ok' | 'running' | 'err';

/** What the head and the body of the card say. */
export interface MonStatus {
  /** The state tag: its colour and words. */
  tag: { kind: MonKind; text: string };
  /** The words that stand in for the tiles (null: the tiles show). */
  empty: string | null;
  /** The line under the tiles ('' when there is none). */
  updated: string;
}

/** What `monStatus` looks at. */
export interface MonInput {
  /** The card's first answers (status, probe, settings) are not all in. */
  loading: boolean;
  m: MonMachine | null;
  /** The probe view of the machine's account (else the shared one). */
  v: ProbeView | null | undefined;
  /** The panel holds the machine. */
  ours: boolean;
  /** The settings know the address the probe reports to. */
  hasUrl: boolean;
  /** How many machines the accounts hold. */
  heldCount: number;
  now: number;
}

/** The state of the card for a machine at a moment: the state tag, the empty words, the line of the last report. */
export function monStatus({ loading, m, v, ours, hasUrl, heldCount, now }: MonInput): MonStatus {
  if (loading) return { tag: { kind: '', text: '-' }, empty: '加载中…', updated: '' };
  if (!m) return { tag: { kind: '', text: '没有机器' }, empty: '没有持有的机器，也没有在监控其他机器', updated: '' };
  if (m.absent) {
    return {
      tag: { kind: '', text: '未安装' },
      empty: !hasUrl ? '用域名打开面板后才能安装探针' : heldCount > 1 ? `还没有在 ${m.session} 上安装探针` : '还没有安装探针',
      updated: '',
    };
  }
  if (!m.installed && !m.installing) return { tag: { kind: 'err', text: '安装失败' }, empty: m.error || '安装失败', updated: '' };
  const last = lastOf(m);
  if (!last) {
    return {
      tag: { kind: 'running', text: m.installing ? '安装中…' : '等待上报' },
      empty: ours ? '等待第一次上报…' : `等待外部机器 ${m.session} 第一次上报…`,
      updated: '',
    };
  }
  // the tiles show; the tag and the line follow the clock (a machine that is being installed has no line of its own yet)
  if (!v || !m.installed) return { tag: { kind: 'running', text: '安装中…' }, empty: null, updated: '' };
  const age = (now - (last.ts ?? NaN)) / 1000;
  const limit = silentLimit(v.interval_secs);
  const tag: MonStatus['tag'] = m.installing ? { kind: 'running', text: '安装中…' } : age > limit ? { kind: 'err', text: '离线' } : { kind: 'ok', text: '运行中' };
  const who = `${m.session}${ours ? '' : '（外部）'} · `;
  // the panel does not learn that a machine it did not create was reclaimed: silent long enough, it leaves the list
  const forget = m.external && v.external_forget_secs ? `；离线满 ${Math.round(v.external_forget_secs / 60)} 分钟会自动移除` : '';
  const every = v.interval_secs ?? 15;
  return { tag, empty: null, updated: who + (age > limit ? `${fmtAgo(age)}收到最后一次上报，探针可能已停止${forget}` : `最近上报 ${fmtAgo(age)} · 每 ${every} 秒`) };
}

/** The buttons of the card's head for a machine. */
export interface MonButtons {
  installHidden: boolean;
  installDisabled: boolean;
  installText: string;
  installTitle: string;
  stopHidden: boolean;
  stopTitle: string;
}

export function monButtons(loading: boolean, m: MonMachine | null, ours: boolean, reportTitle: string): MonButtons {
  // while the first answers are on their way both are hidden (the install one keeps the address it reports to as its title)
  if (loading) return { installHidden: true, installDisabled: false, installText: '安装探针', installTitle: reportTitle, stopHidden: true, stopTitle: '' };
  return {
    installHidden: !ours,
    installDisabled: !ours || !!m?.installing,
    installText: ours && m?.installed ? '重装探针' : '安装探针',
    installTitle: ours && m ? `${m.installed ? '重装' : '安装'} ${m.session} 的探针` : '',
    stopHidden: !m || !!m.absent,
    stopTitle: m ? `停止监控 ${m.session}` : '',
  };
}

/** The title of the install button from the settings: where the probe reports to. */
export const reportTitle = (cfg: Pick<ProbeSettings, 'public_url'> | null): string => (cfg?.public_url ? `上报地址：${cfg.public_url}/api/probe` : '');

// ---------- the tiles ----------

/** The line of a tile's chart: one value per sample (null: none), the time of each, the top of the scale and how a value reads. */
export interface SparkSeries {
  values: (number | null | undefined)[];
  times: number[];
  max: number;
  fmt: (x: number) => string;
}

export interface TileDef {
  key: 'gpu' | 'vram' | 'cpu' | 'ram' | 'disk';
  label: string;
  value: string;
  sub?: string;
  /** used / total, for the bar. */
  ratio?: number;
  spark?: SparkSeries;
}

const gb1 = (x: number): string => `${x.toFixed(1)} GB`;

/** The tiles of the latest sample; a chart covers the last 30 minutes. `interval` is the report interval in seconds. */
export function tileDefs(samples: readonly ProbeSample[], interval: number): TileDef[] {
  const windowed = samples.slice(-Math.max(2, Math.ceil(1800 / interval)));
  const last = samples[samples.length - 1];
  if (!last) return [];
  const gpus = last.gpus ?? [];
  const g = gpus[0];
  const series = (fn: (s: ProbeSample) => number | null | undefined): Pick<SparkSeries, 'values' | 'times'> => ({ values: windowed.map(fn), times: windowed.map((s) => s.ts ?? 0) });
  // `Number(x)` is what the old `x / 1024` made of a missing figure: null is 0, undefined is not a number
  const defs: TileDef[] = [];
  if (g) {
    defs.push({
      key: 'gpu', label: 'GPU 利用率', value: fmtPct(g.util),
      sub: [g.name, g.temp != null ? `${Math.round(g.temp)}°C` : null, g.power != null ? `${Math.round(g.power)} W` : null]
        .filter(Boolean).join(' · ') + (gpus.length > 1 ? ` · 共 ${gpus.length} 块` : ''),
      spark: { ...series((s) => (s.gpus?.[0] ? s.gpus[0].util : null)), max: 100, fmt: fmtPct },
    });
    if (g.mem_total) {
      defs.push({
        key: 'vram', label: '显存', value: `${(Number(g.mem_used) / 1024).toFixed(1)} / ${(g.mem_total / 1024).toFixed(1)} GB`,
        ratio: Number(g.mem_used) / g.mem_total,
        spark: { ...series((s) => (s.gpus?.[0] ? Number(s.gpus[0].mem_used) / 1024 : null)), max: g.mem_total / 1024, fmt: gb1 },
      });
    }
  }
  defs.push({
    key: 'cpu', label: 'CPU', value: fmtPct(last.cpu),
    sub: `${last.cores == null ? '-' : last.cores} 核 · 负载 ${last.load1 == null ? '-' : last.load1}`,
    spark: { ...series((s) => s.cpu), max: 100, fmt: fmtPct },
  });
  if (last.mem_total) {
    defs.push({
      key: 'ram', label: '内存', value: `${fmtGb(last.mem_used)} / ${fmtGb(last.mem_total)} GB`,
      ratio: Number(last.mem_used) / last.mem_total,
      spark: { ...series((s) => (s.mem_used == null ? null : s.mem_used / GIB)), max: last.mem_total / GIB, fmt: gb1 },
    });
  }
  if (last.disk_total) {
    defs.push({
      key: 'disk', label: '磁盘', value: `${fmtGb(last.disk_used)} / ${fmtGb(last.disk_total)} GB`,
      ratio: Number(last.disk_used) / last.disk_total,
    });
  }
  return defs;
}

/** A tile's bar: the share used (0 to 100), the level it is at, the word beside it. Null when there is no ratio to show. */
export function tileBar(label: string, ratio: number | undefined): { pct: number; level: '' | 'warn' | 'crit'; note: string; aria: string } | null {
  if (ratio == null || !Number.isFinite(ratio)) return null;
  const pct = Math.min(100, Math.max(0, ratio * 100));
  const level = pct >= 95 ? 'crit' : pct >= 80 ? 'warn' : '';
  const round = Math.round(pct);
  return { pct, level, note: level === 'crit' ? '接近上限' : level === 'warn' ? '偏高' : `${round}%`, aria: `${label}已用 ${round}%` };
}

// ---------- the data table ----------

/** The table of the latest 20 samples, newest first: the head and the cells of each row. `time` says a moment (the browser's time of day). */
export function tableOf(samples: readonly ProbeSample[], time: (ts: number) => string = (ts) => new Date(ts).toLocaleTimeString()): { head: string[]; rows: string[][] } {
  const rows = samples.slice(-20).reverse();
  const hasGpu = rows.some((s) => s.gpus && s.gpus.length);
  return {
    head: ['时间', ...(hasGpu ? ['GPU', '显存 (GB)'] : []), 'CPU', '内存 (GB)', '磁盘 (GB)'],
    rows: rows.map((s) => {
      const g = s.gpus?.[0];
      return [
        time(s.ts ?? 0),
        ...(hasGpu ? [g ? fmtPct(g.util) : '-', g && g.mem_used != null ? (g.mem_used / 1024).toFixed(1) : '-'] : []),
        fmtPct(s.cpu), fmtGb(s.mem_used), fmtGb(s.disk_used),
      ];
    }),
  };
}
