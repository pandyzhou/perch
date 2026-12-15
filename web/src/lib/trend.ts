// The 历史趋势 dialog's logic (static/app.js, "monitoring history: trend chart": TREND_SERIES, TREND_RANGES, TREND_TICK, fmtBucket, fmtBytes,
// fmtTick, trendGeometry, renderTrend, attachTrendHover, renderTrendTable): the ranges and their ticks, the words, the geometry of the chart,
// the points of each curve with its breaks, the pointer's nearest time, the rows of the table. No DOM here: the dialog
// (pages/dashboard/TrendDialog.tsx) draws what these say.
import type { Account, TrendPoint, TrendRange, TrendSeries, TrendStorage } from '../api/types';
import type { MonMachine } from './monitor';

export type TrendKey = 'gpu' | 'vram' | 'cpu' | 'mem' | 'disk';

/**
 * The curves, with their colours: variables of the style sheet, one set for each theme (steps of the Memphis hues, checked against the card
 * they are drawn on; disk is below 3:1 contrast, so the chart always offers a table view).
 */
export const TREND_SERIES: readonly { key: TrendKey; name: string; color: string }[] = [
  { key: 'gpu', name: 'GPU 利用率', color: 'var(--series-gpu)' },
  { key: 'vram', name: '显存', color: 'var(--series-vram)' },
  { key: 'cpu', name: 'CPU', color: 'var(--series-cpu)' },
  { key: 'mem', name: '内存', color: 'var(--series-mem)' },
  { key: 'disk', name: '磁盘', color: 'var(--series-disk)' },
];

export const TREND_RANGES: readonly (readonly [TrendRange, string])[] = [
  ['1h', '1 小时'], ['6h', '6 小时'], ['24h', '24 小时'], ['3d', '3 天'], ['7d', '7 天'], ['30d', '30 天'],
];

/** The distance between two ticks of the time axis, ms. */
export const TREND_TICK: Readonly<Record<string, number>> = {
  '1h': 600e3, '6h': 3600e3, '24h': 3 * 3600e3, '3d': 12 * 3600e3, '7d': 86400e3, '30d': 5 * 86400e3,
};

export const TREND_H = 300;
export const TREND_M = { left: 46, right: 14, top: 12, bottom: 30 } as const;

/** The range the dialog starts on, and every time it is opened after that the one it was left on. */
export const TREND_DEFAULT_RANGE: TrendRange = '1h';

/** How often the open dialog asks again: 30 s for the short ranges, 5 minutes for the long ones. */
export const refreshEvery = (range: string): number => (range === '1h' || range === '6h' ? 30e3 : 300e3);

/** "15 秒", "5 分钟", "2 小时" (a bucket's length). */
export function fmtBucket(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${s / 60} 分钟`;
  return `${s / 3600} 小时`;
}

/** The size of the saved history: "512 B", "12 KB", "3.4 MB", "1.25 GB". */
export function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** The label of a tick: the time of day (up to 24 h), the day and the time (3 days), the day. */
export function fmtTick(t: number, range: string): string {
  const d = new Date(t);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (range === '1h' || range === '6h' || range === '24h') return hm;
  if (range === '3d') return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** The chart's box: its width (320 at least), the plot area inside the margins, and the maps from a time and a percent to a pixel. */
export interface TrendGeometry {
  w: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  x: (t: number) => number;
  y: (v: number) => number;
}

export function trendGeometry(clientWidth: number, d: Pick<TrendSeries, 'start' | 'end'>): TrendGeometry {
  const w = Math.max(320, clientWidth);
  const x0 = TREND_M.left;
  const x1 = w - TREND_M.right;
  const y0 = TREND_M.top;
  const y1 = TREND_H - TREND_M.bottom;
  const x = (t: number): number => x0 + ((t - d.start) / Math.max(1, d.end - d.start)) * (x1 - x0);
  const y = (v: number): number => y1 - (Math.min(100, Math.max(0, v)) / 100) * (y1 - y0);
  return { w, x0, x1, y0, y1, x, y };
}

/** The values of the horizontal grid lines, in percent. */
export const GRID_VALUES: readonly number[] = [0, 25, 50, 75, 100];

export interface TrendTick {
  t: number;
  px: number;
  label: string;
}

/**
 * The ticks of the time axis: at round times of the browser's day (the zone's offset of now), left out near the two ends of the axis (20 px).
 * `offsetMs` is the zone's offset of now (`new Date().getTimezoneOffset() * 60e3`), a parameter for the tests.
 */
export function trendTicks(
  d: Pick<TrendSeries, 'start' | 'end' | 'range'>,
  g: Pick<TrendGeometry, 'x' | 'x0' | 'x1'>,
  offsetMs: number = new Date().getTimezoneOffset() * 60e3,
): TrendTick[] {
  const step = TREND_TICK[d.range] || (d.end - d.start) / 6;
  const ticks: TrendTick[] = [];
  if (!(step > 0)) return ticks;
  for (let t = Math.ceil((d.start - offsetMs) / step) * step + offsetMs; t <= d.end; t += step) {
    const px = g.x(t);
    if (px < g.x0 + 20 || px > g.x1 - 20) continue;
    ticks.push({ t, px, label: fmtTick(t, d.range) });
  }
  return ticks;
}

/** A thing to draw for a curve: a line through two or more buckets, or a lone bucket as a dot (cx and cy as the attribute strings). */
export type TrendMark = { kind: 'line'; points: string } | { kind: 'dot'; cx: string; cy: string };

/** How long a curve may go without a bucket before it is broken: three buckets, 3 minutes at least. */
export const gapMs = (bucketMs: number): number => Math.max(3 * bucketMs, 180e3);

/**
 * The marks of one curve in the order they are drawn, and the index of the last bucket that has a value (-1: none). A bucket without a value
 * ends the run, and so does a gap longer than `gapMs`.
 */
export function trendMarks(points: readonly TrendPoint[], key: TrendKey, g: Pick<TrendGeometry, 'x' | 'y'>, gap: number): { marks: TrendMark[]; last: number } {
  const marks: TrendMark[] = [];
  let seg: string[] = [];
  let lastT: number | null = null;
  let last = -1;
  const flush = (): void => {
    if (seg.length > 1) {
      marks.push({ kind: 'line', points: seg.join(' ') });
    } else if (seg.length === 1) {
      const [cx = '', cy = ''] = (seg[0] ?? '').split(',');
      marks.push({ kind: 'dot', cx, cy });
    }
    seg = [];
  };
  points.forEach((p, i) => {
    const v = p[key];
    if (v == null || (lastT != null && p.t - lastT > gap)) flush();
    if (v == null) { lastT = null; return; }
    seg.push(`${g.x(p.t).toFixed(1)},${g.y(v).toFixed(1)}`);
    lastT = p.t;
    last = i;
  });
  flush();
  return { marks, last };
}

/** The bucket nearest to the pointer (`px`: its x in the chart's box); null when there is none. */
export function nearestPoint(px: number, points: readonly TrendPoint[], x: (t: number) => number): number | null {
  if (!points.length) return null;
  let best = 0;
  let bestD = Infinity;
  points.forEach((p, i) => {
    const dd = Math.abs(x(p.t) - px);
    if (dd < bestD) { bestD = dd; best = i; }
  });
  return best;
}

/** The bucket after an arrow key (from the last one when none is picked), held inside the series. */
export function stepPoint(cur: number | null, n: number, key: 'ArrowLeft' | 'ArrowRight'): number {
  const from = cur == null ? n - 1 : cur;
  return Math.min(n - 1, Math.max(0, from + (key === 'ArrowRight' ? 1 : -1)));
}

/** The picked bucket after new data came: dropped when the series got shorter than that. */
export const keepPick = (i: number | null, n: number): number | null => (i != null && i >= n ? null : i);

/** The left of the tooltip: right of the crosshair, or left of it when it would run out of the chart. */
export const tipX = (px: number, tipWidth: number, w: number): number => (px + 14 + tipWidth > w ? px - 14 - tipWidth : px + 14);

/** "30%" style reading of a value, "-" when there is none. */
export const fmtTrendValue = (v: number | null | undefined): string => (v == null ? '-' : `${v.toFixed(1)}%`);

/** The words by the legend. */
export const trendNote = (bucketMs: number): string => `每个时间桶取均值 · 每格 ${fmtBucket(bucketMs)}`;

/** The line under the legend: the machine (with its GPU), and what the account's saved history takes up. */
export function trendMeta(d: Pick<TrendSeries, 'sessions' | 'selected'>, storage: Partial<TrendStorage> | null): string {
  const cur = d.sessions.find((m) => m.name === d.selected);
  const st = storage ?? {};
  return [
    cur ? `${cur.name}${cur.gpu ? `（${cur.gpu}）` : ''}` : '',
    st.bytes ? `本账号共保存 ${fmtBytes(st.bytes)}${st.oldest_day ? `，最早 ${st.oldest_day}` : ''}` : '还没有保存的监控数据',
  ].filter(Boolean).join(' · ');
}

/** The chart's accessible name. */
export const trendLabel = (range: string): string => `资源使用率趋势，${TREND_RANGES.find((r) => r[0] === range)?.[1] ?? range}，用左右方向键查看各时间点`;

/** The title of the dialog: with the account's name when there are several accounts. */
export const trendTitle = (accountName: string, accountCount: number): string => (accountCount > 1 ? `${accountName} · 资源使用率趋势` : '资源使用率趋势');

/** The machines the dialog offers: those seen in the range, the monitored ones of the account, the one picked (each once, in that order). */
export function trendMachineNames(seen: readonly { name: string }[], monitored: readonly Pick<MonMachine, 'session'>[], picked: string | null): string[] {
  const names = new Set<string>();
  seen.forEach((m) => names.add(m.name));
  monitored.forEach((m) => names.add(m.session));
  if (picked) names.add(picked);
  return Array.from(names);
}

/** The dropdown's entries for those names (a single dead one when there are none). */
export const trendMachineOptions = (names: readonly string[]): { value: string; label: string }[] => (
  names.length ? names.map((n) => ({ value: n, label: n })) : [{ value: '', label: '暂无机器' }]
);

/** The account whose history opens: that of the machine shown in the 机器监控 card, else the default account's, else the first. */
export function trendAccount(shown: Pick<MonMachine, 'account'> | null, accounts: readonly Account[] | null): string | undefined {
  if (shown) return shown.account;
  const list = accounts ?? [];
  return (list.find((a) => a.is_default) ?? list[0])?.id;
}

/** The table: the head and a row for each bucket, the newest first. */
export function trendTable(points: readonly TrendPoint[]): { head: string[]; rows: string[][] } {
  return {
    head: ['时间', ...TREND_SERIES.map((s) => s.name), '机器', '样本数'],
    rows: points.slice().reverse().map((p) => [
      new Date(p.t).toLocaleString(), ...TREND_SERIES.map((s) => fmtTrendValue(p[s.key])), p.session, String(p.n),
    ]),
  };
}

/** The request for a range and a machine. */
export function trendQuery(range: string, session: string | null): string {
  const q = new URLSearchParams({ range });
  if (session) q.set('session', session);
  return q.toString();
}
