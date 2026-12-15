import { expect, test } from 'vitest';
import type { TrendPoint } from '../api/types';
import {
  fmtBucket, fmtBytes, fmtTick, gapMs, keepPick, nearestPoint, refreshEvery, stepPoint, tipX, trendAccount, trendGeometry, trendMachineNames,
  trendMachineOptions, trendMarks, trendMeta, trendNote, trendQuery, trendTable, trendTicks, trendTitle, trendLabel,
} from './trend';

const pt = (t: number, o: Partial<TrendPoint> = {}): TrendPoint => ({ t, gpu: 50, vram: null, cpu: 10, mem: 20, disk: 30, n: 4, session: 's1', ...o });

test('the refresh: 30 s for 1 hour and 6 hours, 5 minutes for the rest', () => {
  expect(['1h', '6h', '24h', '3d', '7d', '30d'].map(refreshEvery)).toEqual([30e3, 30e3, 300e3, 300e3, 300e3, 300e3]);
});

test('the length of a bucket in words', () => {
  expect(fmtBucket(15000)).toBe('15 秒');
  expect(fmtBucket(300000)).toBe('5 分钟');
  expect(fmtBucket(7200000)).toBe('2 小时');
  expect(trendNote(60000)).toBe('每个时间桶取均值 · 每格 1 分钟');
});

test('the size of the saved history', () => {
  expect(fmtBytes(512)).toBe('512 B');
  expect(fmtBytes(12 * 1024)).toBe('12 KB');
  expect(fmtBytes(3567000)).toBe('3.4 MB');
  expect(fmtBytes(5 * 1024 ** 3)).toBe('5.00 GB');
});

test('the labels of the ticks', () => {
  const t = new Date(2026, 11, 5, 9, 7).getTime();
  expect(fmtTick(t, '1h')).toBe('09:07');
  expect(fmtTick(t, '24h')).toBe('09:07');
  expect(fmtTick(t, '3d')).toBe('12/5 09:07');
  expect(fmtTick(t, '7d')).toBe('12/5');
  expect(fmtTick(t, '30d')).toBe('12/5');
});

test('the geometry: 320 wide at least, the margins, 0 at the bottom and 100 at the top, values held to the edges', () => {
  const g = trendGeometry(100, { start: 1000, end: 2000 });
  expect([g.w, g.x0, g.x1, g.y0, g.y1]).toEqual([320, 46, 306, 12, 270]);
  expect(g.x(1000)).toBe(46);
  expect(g.x(2000)).toBe(306);
  expect(g.x(1500)).toBe(176);
  expect(g.y(0)).toBe(270);
  expect(g.y(100)).toBe(12);
  expect(g.y(50)).toBe(141);
  expect(g.y(150)).toBe(12);
  expect(g.y(-3)).toBe(270);
  expect(trendGeometry(1000, { start: 0, end: 1 }).w).toBe(1000);
  // an empty span does not divide by zero
  expect(Number.isFinite(trendGeometry(500, { start: 5, end: 5 }).x(5))).toBe(true);
});

test('the ticks: round times of the zone, none within 20 px of an end', () => {
  const hour = 3600e3;
  // a zone that is 0 hours from UTC: the ticks of 1 h are every 10 minutes from the first round one
  const start = 10 * hour + 3 * 60e3;
  const end = 11 * hour + 3 * 60e3;
  const g = trendGeometry(1000, { start, end });
  const ticks = trendTicks({ start, end, range: '1h' }, g, 0);
  expect(ticks.map((x) => x.t)).toEqual([10 * hour + 10 * 60e3, 10 * hour + 20 * 60e3, 10 * hour + 30 * 60e3, 10 * hour + 40 * 60e3, 10 * hour + 50 * 60e3, 11 * hour]);
  expect(ticks.every((x) => x.px >= g.x0 + 20 && x.px <= g.x1 - 20)).toBe(true);
  // the zone moves the round times
  const east = trendTicks({ start, end, range: '1h' }, g, -5 * 60e3);
  expect(east[0]?.t).toBe(10 * hour + 5 * 60e3);
  // an unknown range is six steps; a span of none has no ticks
  expect(trendTicks({ start: 0, end: 6000, range: 'x' }, trendGeometry(1000, { start: 0, end: 6000 }), 0).length).toBeGreaterThan(0);
  expect(trendTicks({ start: 5, end: 5, range: 'x' }, trendGeometry(1000, { start: 5, end: 5 }), 0)).toEqual([]);
});

test('the marks of a curve: lines of two or more buckets, a lone bucket as a dot, a missing value or a long gap breaks it', () => {
  const g = { x: (t: number) => t / 10, y: (v: number) => 100 - v };
  const gap = gapMs(15000);
  expect(gap).toBe(180000);
  expect(gapMs(120000)).toBe(360000);
  const pts = [
    pt(0, { gpu: 10 }), pt(15000, { gpu: 20 }), pt(30000, { gpu: null }), pt(45000, { gpu: 40 }),
    pt(60000, { gpu: 50 }), pt(60000 + 200000, { gpu: 60 }), pt(60000 + 215000, { gpu: 70 }), pt(60000 + 400000, { gpu: 80 }),
  ];
  const { marks, last } = trendMarks(pts, 'gpu', g, gap);
  expect(marks).toEqual([
    { kind: 'line', points: '0.0,90.0 1500.0,80.0' },
    { kind: 'line', points: '4500.0,60.0 6000.0,50.0' },
    { kind: 'line', points: '26000.0,40.0 27500.0,30.0' },
    { kind: 'dot', cx: '46000.0', cy: '20.0' },
  ]);
  expect(last).toBe(7);
  // a curve with no values has no marks and no last bucket
  expect(trendMarks(pts, 'vram', g, gap)).toEqual({ marks: [], last: -1 });
  // a single bucket is a dot, and the last one
  expect(trendMarks([pt(100, { cpu: 3 })], 'cpu', g, gap)).toEqual({ marks: [{ kind: 'dot', cx: '10.0', cy: '97.0' }], last: 0 });
});

test('the nearest bucket and the arrow keys', () => {
  const x = (t: number): number => t;
  const pts = [pt(10), pt(50), pt(90)];
  expect(nearestPoint(0, pts, x)).toBe(0);
  expect(nearestPoint(31, pts, x)).toBe(1);
  expect(nearestPoint(30, pts, x)).toBe(0);
  expect(nearestPoint(500, pts, x)).toBe(2);
  expect(nearestPoint(5, [], x)).toBeNull();
  expect(stepPoint(null, 5, 'ArrowLeft')).toBe(3);
  expect(stepPoint(null, 5, 'ArrowRight')).toBe(4);
  expect(stepPoint(0, 5, 'ArrowLeft')).toBe(0);
  expect(stepPoint(4, 5, 'ArrowRight')).toBe(4);
  expect(stepPoint(2, 5, 'ArrowRight')).toBe(3);
  expect(keepPick(4, 5)).toBe(4);
  expect(keepPick(5, 5)).toBeNull();
  expect(keepPick(null, 0)).toBeNull();
});

test('the tooltip goes left of the crosshair when it would run out', () => {
  expect(tipX(100, 180, 1000)).toBe(114);
  expect(tipX(900, 180, 1000)).toBe(706);
  expect(tipX(806, 180, 1000)).toBe(820);
  expect(tipX(807, 180, 1000)).toBe(613);
});

test('the line under the legend', () => {
  const d = { selected: 'a', sessions: [{ name: 'a', gpu: 'T4', from: 0, to: 1 }, { name: 'b', gpu: null, from: 0, to: 1 }] };
  expect(trendMeta(d, { bytes: 3567000, oldest_day: '2026-12-10' })).toBe('a（T4） · 本账号共保存 3.4 MB，最早 2026-12-10');
  expect(trendMeta(d, { bytes: 2048, oldest_day: null })).toBe('a（T4） · 本账号共保存 2 KB');
  expect(trendMeta({ ...d, selected: 'b' }, { bytes: 0, oldest_day: null })).toBe('b · 还没有保存的监控数据');
  expect(trendMeta({ ...d, selected: null }, null)).toBe('还没有保存的监控数据');
});

test('the names: the chart\'s accessible name and the title', () => {
  expect(trendLabel('24h')).toBe('资源使用率趋势，24 小时，用左右方向键查看各时间点');
  expect(trendTitle('默认账号', 2)).toBe('默认账号 · 资源使用率趋势');
  expect(trendTitle('默认账号', 1)).toBe('资源使用率趋势');
});

test('the machines offered: seen, monitored, picked, each once; a dead entry when none', () => {
  expect(trendMachineNames([{ name: 'a' }, { name: 'b' }], [{ session: 'b' }, { session: 'c' }], 'd')).toEqual(['a', 'b', 'c', 'd']);
  expect(trendMachineNames([], [], null)).toEqual([]);
  expect(trendMachineOptions([])).toEqual([{ value: '', label: '暂无机器' }]);
  expect(trendMachineOptions(['a'])).toEqual([{ value: 'a', label: 'a' }]);
});

test('whose history opens', () => {
  const accounts = [{ id: 'x', name: 'X', auth_mode: '', is_default: false }, { id: 'y', name: 'Y', auth_mode: '', is_default: true }];
  expect(trendAccount({ account: 'x' }, accounts)).toBe('x');
  expect(trendAccount(null, accounts)).toBe('y');
  expect(trendAccount(null, [accounts[0]!])).toBe('x');
  expect(trendAccount(null, [])).toBeUndefined();
  expect(trendAccount(null, null)).toBeUndefined();
});

test('the table: the newest first, a dash for a missing value', () => {
  const { head, rows } = trendTable([pt(1000, { gpu: 12.34 }), pt(2000, { gpu: null, session: 's2', n: 7 })]);
  expect(head).toEqual(['时间', 'GPU 利用率', '显存', 'CPU', '内存', '磁盘', '机器', '样本数']);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toEqual([new Date(2000).toLocaleString(), '-', '-', '10.0%', '20.0%', '30.0%', 's2', '7']);
  expect(rows[1]?.[1]).toBe('12.3%');
});

test('the request: the range, and the machine when there is one', () => {
  expect(trendQuery('1h', null)).toBe('range=1h');
  expect(trendQuery('24h', 'grab-1')).toBe('range=24h&session=grab-1');
});
