import { expect, test } from 'vitest';
import type { Account, AccountStatus, HeldMachine, ProbeSample, ProbeView } from '../api/types';
import {
  adoptsOrigin, dotTitle, fmtAgo, fmtGb, fmtPct, GIB, machineOnline, monButtons, monMachines, monStatus, panelHolds, probeIntervalOptions,
  probeShared, reportTitle, selectedMachine, silentLimit, tableOf, tileBar, tileDefs, type MonMachine,
} from './monitor';

const acc = (id: string): Account => ({ id, name: id, auth_mode: 'oauth2', is_default: id === 'a' });
const held = (name: string): HeldMachine => ({ name, label: 'GPU T4' } as HeldMachine);
const status = (...names: string[]): AccountStatus => ({ phase: 'holding', grabbing: 0, machines: names.map(held) } as AccountStatus);
const sample = (ts: number, extra: Partial<ProbeSample> = {}): ProbeSample => ({
  ts, cpu: 40.4, cores: 12, load1: 4.25, mem_used: 10 * GIB, mem_total: 80 * GIB, disk_used: 50 * GIB, disk_total: 200 * GIB,
  gpus: [{ index: 0, name: 'A100', util: 90.2, mem_used: 20480, mem_total: 40960, temp: 60.4, power: 300.2 }], ...extra,
});
const mach = (session: string, extra: Partial<MonMachine> = {}): MonMachine => ({ session, account: 'a', external: false, installed: true, installing: false, error: null, samples: [], ...extra });

test('the machines: those with a probe, then held ones without (absent); held first', () => {
  const probe: Record<string, ProbeView> = {
    a: { interval_secs: 15, machines: [{ session: 'ext', external: true, installed: true, samples: [] }, { session: 'h1', installed: true, samples: [] }] },
  };
  const list = monMachines([acc('a'), acc('b')], probe, { a: status('h1', 'h2'), b: status('h3') });
  expect(list.map((m) => `${m.account}/${m.session}${m.absent ? '!' : ''}`)).toEqual(['a/h1', 'a/h2!', 'b/h3!', 'a/ext']);
  expect(list[1]).toMatchObject({ external: false, installed: false, installing: false, error: null, samples: [], absent: true });
});

test('the machine shown: the pick, else the first', () => {
  const list = [mach('x'), mach('y')];
  expect(selectedMachine(list, 'a/y')?.session).toBe('y');
  expect(selectedMachine(list, 'a/gone')?.session).toBe('x');
  expect(selectedMachine(list, null)?.session).toBe('x');
  expect(selectedMachine([], null)).toBeNull();
});

test('the panel holds a machine when its status lists it', () => {
  expect(panelHolds(mach('h1'), { a: status('h1') })).toBe(true);
  expect(panelHolds(mach('h1'), { a: status('h2') })).toBe(false);
  expect(panelHolds(null, {})).toBe(false);
  expect(probeShared({})).toBeNull();
  expect(probeShared({ a: { machines: [] } })).toEqual({ machines: [] });
});

test('online: three intervals, 45 s at least; no sample, no answer', () => {
  const m = mach('s', { samples: [sample(1000)] });
  expect(silentLimit(15)).toBe(45);
  expect(silentLimit(30)).toBe(90);
  expect(silentLimit(undefined)).toBe(45);
  expect(machineOnline(m, 15, 1000 + 45000)).toBe(true);
  expect(machineOnline(m, 15, 1000 + 45001)).toBe(false);
  expect(machineOnline(m, 30, 1000 + 90000)).toBe(true);
  expect(machineOnline(mach('s'), 15, 5)).toBeNull();
});

test('how long ago', () => {
  expect(fmtAgo(-3)).toBe('0 秒前');
  expect(fmtAgo(59.4)).toBe('59 秒前');
  expect(fmtAgo(60)).toBe('1 分钟前');
  expect(fmtAgo(3599)).toBe('59 分钟前');
  expect(fmtAgo(7300)).toBe('2 小时前');
});

test('figures', () => {
  expect(fmtPct(null)).toBe('-');
  expect(fmtPct(40.5)).toBe('41%');
  expect(fmtGb(undefined)).toBe('-');
  expect(fmtGb(1.5 * GIB)).toBe('1.5');
  expect(dotTitle(null)).toBe('还没有上报');
  expect(dotTitle(true)).toBe('正在上报');
  expect(dotTitle(false)).toBe('已离线');
});

test('the interval options add the one the panel holds', () => {
  expect(probeIntervalOptions(15).map((o) => o.label)).toEqual(['5 秒', '15 秒', '30 秒', '60 秒']);
  expect(probeIntervalOptions(7).map((o) => o.value)).toEqual(['5', '15', '30', '60', '7']);
  expect(probeIntervalOptions(undefined)).toHaveLength(4);
});

test('the address the page was opened from becomes the report address only on https, off this computer, when none is saved', () => {
  expect(adoptsOrigin({ public_url: '' }, { hostname: 'panel.example.com', protocol: 'https:' })).toBe(true);
  expect(adoptsOrigin({ public_url: 'https://x' }, { hostname: 'panel.example.com', protocol: 'https:' })).toBe(false);
  expect(adoptsOrigin({ public_url: '' }, { hostname: 'panel.example.com', protocol: 'http:' })).toBe(false);
  for (const h of ['localhost', '127.0.0.1', '[::1]']) expect(adoptsOrigin({}, { hostname: h, protocol: 'https:' })).toBe(false);
  expect(reportTitle({ public_url: 'https://p' })).toBe('上报地址：https://p/api/probe');
  expect(reportTitle(null)).toBe('');
});

const base = { loading: false, ours: true, hasUrl: true, heldCount: 1, v: { interval_secs: 15, machines: [] } as ProbeView, now: 100000 };

test('the state of the card, each case', () => {
  expect(monStatus({ ...base, loading: true, m: null })).toMatchObject({ tag: { kind: '', text: '-' }, empty: '加载中…' });
  expect(monStatus({ ...base, m: null })).toMatchObject({ tag: { kind: '', text: '没有机器' }, empty: '没有持有的机器，也没有在监控其他机器' });
  const absent = mach('h', { absent: true, installed: false });
  expect(monStatus({ ...base, m: absent })).toMatchObject({ tag: { kind: '', text: '未安装' }, empty: '还没有安装探针' });
  expect(monStatus({ ...base, m: absent, heldCount: 2 }).empty).toBe('还没有在 h 上安装探针');
  expect(monStatus({ ...base, m: absent, hasUrl: false }).empty).toBe('用域名打开面板后才能安装探针');
  expect(monStatus({ ...base, m: mach('h', { installed: false, error: 'boom' }) })).toMatchObject({ tag: { kind: 'err', text: '安装失败' }, empty: 'boom' });
  expect(monStatus({ ...base, m: mach('h', { installed: false }) }).empty).toBe('安装失败');
  expect(monStatus({ ...base, m: mach('h', { installing: true, installed: false }) })).toMatchObject({ tag: { kind: 'running', text: '安装中…' }, empty: '等待第一次上报…' });
  expect(monStatus({ ...base, m: mach('h') })).toMatchObject({ tag: { kind: 'running', text: '等待上报' }, empty: '等待第一次上报…' });
  expect(monStatus({ ...base, ours: false, m: mach('ext') }).empty).toBe('等待外部机器 ext 第一次上报…');
});

test('a machine that reports: running, then offline; the line says when', () => {
  const m = mach('h', { samples: [sample(100000 - 5000)] });
  expect(monStatus({ ...base, m })).toEqual({ tag: { kind: 'ok', text: '运行中' }, empty: null, updated: 'h · 最近上报 5 秒前 · 每 15 秒' });
  const late = monStatus({ ...base, m, now: 100000 + 60000 });
  expect(late.tag).toEqual({ kind: 'err', text: '离线' });
  expect(late.updated).toBe('h · 1 分钟前收到最后一次上报，探针可能已停止');
  expect(monStatus({ ...base, m: { ...m, installing: true } }).tag).toEqual({ kind: 'running', text: '安装中…' });
});

test('an external machine says so, and when it will be forgotten', () => {
  const m = mach('ext', { external: true, samples: [sample(0)] });
  const v: ProbeView = { interval_secs: 15, external_forget_secs: 300, machines: [] };
  expect(monStatus({ ...base, ours: false, v, m, now: 1000 }).updated).toBe('ext（外部） · 最近上报 1 秒前 · 每 15 秒');
  expect(monStatus({ ...base, ours: false, v, m, now: 120000 }).updated).toBe('ext（外部） · 2 分钟前收到最后一次上报，探针可能已停止；离线满 5 分钟会自动移除');
});

test('the buttons of the head', () => {
  expect(monButtons(true, null, false, 'u')).toMatchObject({ installHidden: true, stopHidden: true, installTitle: 'u' });
  const m = mach('h', { installed: true });
  expect(monButtons(false, m, true, '')).toEqual({ installHidden: false, installDisabled: false, installText: '重装探针', installTitle: '重装 h 的探针', stopHidden: false, stopTitle: '停止监控 h' });
  expect(monButtons(false, mach('h', { installed: false, absent: true }), true, '')).toMatchObject({ installText: '安装探针', installTitle: '安装 h 的探针', stopHidden: true });
  expect(monButtons(false, mach('h', { installing: true }), true, '').installDisabled).toBe(true);
  expect(monButtons(false, mach('e'), false, '')).toMatchObject({ installHidden: true, installDisabled: true, installTitle: '', stopHidden: false });
  expect(monButtons(false, null, false, '')).toMatchObject({ installHidden: true, stopHidden: true, stopTitle: '' });
});

test('the tiles of a sample: GPU, 显存, CPU, 内存, 磁盘, with their words', () => {
  const defs = tileDefs([sample(1000), sample(2000)], 15);
  expect(defs.map((d) => d.key)).toEqual(['gpu', 'vram', 'cpu', 'ram', 'disk']);
  expect(defs[0]).toMatchObject({ label: 'GPU 利用率', value: '90%', sub: 'A100 · 60°C · 300 W' });
  expect(defs[1]).toMatchObject({ label: '显存', value: '20.0 / 40.0 GB', ratio: 0.5 });
  expect(defs[2]).toMatchObject({ label: 'CPU', value: '40%', sub: '12 核 · 负载 4.25' });
  expect(defs[3]).toMatchObject({ label: '内存', value: '10.0 / 80.0 GB', ratio: 0.125 });
  expect(defs[4]).toMatchObject({ label: '磁盘', value: '50.0 / 200.0 GB', ratio: 0.25 });
  expect(defs[4]?.spark).toBeUndefined();
  expect(defs[1]?.spark?.values).toEqual([20, 20]);
  expect(defs[1]?.spark?.max).toBe(40);
  expect(defs[1]?.spark?.fmt(1.25)).toBe('1.3 GB');
  expect(defs[3]?.spark?.values).toEqual([10, 10]);
  expect(defs[0]?.spark?.times).toEqual([1000, 2000]);
});

test('no GPU, no GPU tiles; two GPUs say so; a sample without totals has no bars; missing figures read as -', () => {
  const bare = tileDefs([{ ts: 1, cpu: null, cores: null, load1: null, gpus: [] }], 15);
  expect(bare.map((d) => d.key)).toEqual(['cpu']);
  expect(bare[0]).toMatchObject({ value: '-', sub: '- 核 · 负载 -' });
  const two = tileDefs([sample(1, { gpus: [{ name: 'A', util: 1 }, { name: 'B' }] })], 15);
  expect(two[0]?.sub).toBe('A · 共 2 块');
  expect(two.map((d) => d.key)).not.toContain('vram');
  expect(tileDefs([], 15)).toEqual([]);
});

test('a chart covers 30 minutes: at most 1800 / interval samples, 2 at least', () => {
  const many = Array.from({ length: 400 }, (_, i) => sample(i));
  expect(tileDefs(many, 15)[0]?.spark?.values).toHaveLength(120);
  expect(tileDefs(many, 5)[0]?.spark?.values).toHaveLength(360);
  expect(tileDefs(many, 3600)[0]?.spark?.values).toHaveLength(2);
});

test('the bars: pale below 80 %, warn from 80, crit from 95; none without a ratio', () => {
  expect(tileBar('CPU', 0.5)).toEqual({ pct: 50, level: '', note: '50%', aria: 'CPU已用 50%' });
  expect(tileBar('CPU', 0.8)).toMatchObject({ level: 'warn', note: '偏高' });
  expect(tileBar('CPU', 0.9499)).toMatchObject({ level: 'warn' });
  expect(tileBar('CPU', 0.95)).toMatchObject({ level: 'crit', note: '接近上限' });
  expect(tileBar('CPU', 1.7)).toMatchObject({ pct: 100 });
  expect(tileBar('CPU', -1)).toMatchObject({ pct: 0 });
  expect(tileBar('CPU', NaN)).toBeNull();
  expect(tileBar('CPU', undefined)).toBeNull();
});

test('the table: the newest 20 first; the GPU columns only when a row has a GPU', () => {
  const rows = Array.from({ length: 25 }, (_, i) => sample(i));
  const t = tableOf(rows, (ts) => `t${ts}`);
  expect(t.head).toEqual(['时间', 'GPU', '显存 (GB)', 'CPU', '内存 (GB)', '磁盘 (GB)']);
  expect(t.rows).toHaveLength(20);
  expect(t.rows[0]).toEqual(['t24', '90%', '20.0', '40%', '10.0', '50.0']);
  expect(t.rows[19]?.[0]).toBe('t5');
  const none = tableOf([{ ts: 1, cpu: 3, gpus: [] }], (ts) => `t${ts}`);
  expect(none.head).toEqual(['时间', 'CPU', '内存 (GB)', '磁盘 (GB)']);
  expect(none.rows).toEqual([['t1', '3%', '-', '-']]);
  expect(tableOf([sample(1, { gpus: [] }), sample(2)], (ts) => `t${ts}`).rows[1]).toEqual(['t1', '-', '-', '40%', '10.0', '50.0']);
});
