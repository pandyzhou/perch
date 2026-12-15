import { describe, expect, it } from 'vitest';
import { barNote, legendText, machineName, openText, pickerOptions, pctText, queueText, rowKeys, rowsView, runs, stateOf, tipShown, tipTarget, uiReady } from './machinebar';
import type { MachineEntry, MachineInstanceView } from './page';

const inst = (over: Partial<MachineInstanceView> = {}): MachineInstanceView => ({
  phase: 'ready', connected: true, step: null, progress: null, error: null, url: null, variant: '', variant_name: '', log: null, changed: false,
  settings_changed: false, nonce: '', started_at: 0, ready_at: 0, deploy: '', ...over,
});
const m = (key: string, instance: MachineInstanceView | null, over: Partial<MachineEntry> = {}): MachineEntry => ({
  key, session: key.split('/')[1] ?? '', label: 'GPU T4', accountTag: '', installing: false, instance, ...over,
});
const none = (): string => '';

describe('the state of a deployment', () => {
  it('names the kind and the words', () => {
    expect(stateOf(null, 'X')).toBeNull();
    expect(stateOf(inst(), 'X')).toEqual(['ok', 'X 运行中']);
    expect(stateOf(inst({ phase: 'deploying' }), 'X')).toEqual(['running', 'X 部署中']);
    expect(stateOf(inst({ phase: 'failed' }), 'X')).toEqual(['err', 'X 部署失败']);
    expect(stateOf(inst({ connected: false }), 'X')).toEqual(['err', 'X 连接中断']);
    expect(stateOf(inst({ phase: 'odd' }), 'X')).toEqual(['', 'X odd']);
  });
  it('runs and uiReady', () => {
    expect(runs(m('a/s', inst()))).toBe(true);
    expect(runs(m('a/s', inst({ connected: false })))).toBe(false);
    expect(runs(m('a/s', null))).toBe(false);
    expect(runs(null)).toBe(false);
    expect(uiReady(m('a/s', inst({ url: '/p/x/' })))).toBe(true);
    expect(uiReady(m('a/s', inst()))).toBe(false);
  });
  it('the percent', () => {
    expect(pctText({ progress: 39.6 })).toBe('（40%）');
    expect(pctText({ progress: null })).toBe('');
  });
});

describe('the picker', () => {
  it('names a machine with its account only when there is one', () => {
    expect(machineName(m('a/s1', null))).toBe('GPU T4 · s1');
    expect(machineName(m('a/s1', null, { accountTag: '工作号' }))).toBe('GPU T4 · s1 · 工作号');
  });
  it('marks what is not running', () => {
    const o = pickerOptions([m('a/s1', inst()), m('a/s2', null), m('a/s3', inst({ phase: 'deploying' })), m('a/s4', inst({ phase: 'failed' })), m('a/s5', inst({ connected: false }))], 'a/s1');
    expect(o.map((x) => x.label)).toEqual(['GPU T4 · s1', 'GPU T4 · s2 · 未部署', 'GPU T4 · s3 · 部署中', 'GPU T4 · s4 · 部署失败', 'GPU T4 · s5 · 连接中断']);
    expect(o[1]?.value).toBe('a/s2');
  });
  it('a machine that was given back stays first; no machine says so', () => {
    expect(pickerOptions([m('a/s1', null)], 'a/gone')[0]).toEqual({ value: 'a/gone', label: 'gone（机器已释放）' });
    expect(pickerOptions([], '')).toEqual([{ value: '', label: '没有持有的机器' }]);
    expect(pickerOptions([], 'a/gone')).toEqual([{ value: 'a/gone', label: 'gone（机器已释放）' }]);
  });
});

describe('the note', () => {
  const args = { name: '对话模型', deployHint: '', blocker: none, hasVariants: false };
  it('says nothing while the machines are not known, or when all is well', () => {
    expect(barNote({ ...args, all: null, key: '' }).text).toBe('');
    expect(barNote({ ...args, all: [m('a/s1', inst())], key: 'a/s1' })).toEqual({ text: '', error: false, deploy: null, variants: false, meter: null });
  });
  it('no machine, none picked, one given back', () => {
    expect(barNote({ ...args, all: [], key: '' }).text).toBe('没有持有的机器：先抢到机器，再来使用「对话模型」。');
    expect(barNote({ ...args, all: [m('a/s1', null)], key: '' }).text).toBe('选一台机器使用「对话模型」。');
    expect(barNote({ ...args, all: [m('a/s1', null)], key: 'a/gone' }).text).toBe('选中的机器 gone 已经释放了：请在右上角换一台机器。');
    expect(barNote({ ...args, all: [m('a/s1', null)], key: 'a/gone', rows: true }).text).toContain('请在上面换一台机器');
  });
  it('a machine without the plugin: the deploy button, with the hint and the reason it cannot', () => {
    const n = barNote({ ...args, all: [m('a/s1', null)], key: 'a/s1', deployHint: '要编译', hasVariants: true });
    expect(n.text).toBe('「对话模型」还没有部署在 s1 上（要编译）。');
    expect(n.deploy).toEqual({ label: '在这台上部署「对话模型」', key: 'a/s1', again: false, fresh: true, disabled: false });
    expect(n.variants).toBe(true);
    const b = barNote({ ...args, all: [m('a/s1', null)], key: 'a/s1', blocker: () => '先在设置里填写「模型链接」' });
    expect(b.text).toBe('「对话模型」还没有部署在 s1 上。现在不能部署：先在设置里填写「模型链接」。');
    expect(b.deploy?.disabled).toBe(true);
    expect(barNote({ ...args, all: [m('a/s1', null, { installing: true })], key: 'a/s1' }).deploy?.disabled).toBe(true);
  });
  it('a deployment under way: the step, the percent and a bar', () => {
    const n = barNote({ ...args, all: [m('a/s1', inst({ phase: 'deploying', step: '编译', progress: 40 }))], key: 'a/s1' });
    expect(n.text).toBe('「对话模型」正在部署：编译（40%）');
    expect(n.meter).toEqual({ busy: false, width: '40%' });
    const w = barNote({ ...args, all: [m('a/s1', inst({ phase: 'deploying', step: '等待' }))], key: 'a/s1' });
    expect(w.meter).toEqual({ busy: true, width: '100%' });
    expect(w.deploy).toBeNull();
  });
  it('a failure: the last line of the error, and 重新部署', () => {
    const n = barNote({ ...args, all: [m('a/s1', inst({ phase: 'failed', error: 'Traceback\nboom\n' }), { installing: true })], key: 'a/s1' });
    expect(n.text).toBe('「对话模型」部署失败：boom');
    expect(n.error).toBe(true);
    expect(n.deploy).toEqual({ label: '重新部署', key: 'a/s1', again: true, fresh: false, disabled: true });
    expect(barNote({ ...args, all: [m('a/s1', inst({ phase: 'failed', error: null }))], key: 'a/s1' }).text).toBe('「对话模型」部署失败：');
  });
  it('an agent that is away, and settings that wait for a new deployment', () => {
    expect(barNote({ ...args, all: [m('a/s1', inst({ connected: false }))], key: 'a/s1' }).text).toBe('「对话模型」和面板的连接断开了，正在等它重新连上。');
    const n = barNote({ ...args, all: [m('a/s1', inst({ settings_changed: true }))], key: 'a/s1' });
    expect(n.text).toBe('「对话模型」的设置改过了，重新部署后才用上（现在用的还是部署时的设置）。');
    expect(n.deploy?.again).toBe(true);
  });
});

describe('the rows of a plugin with an interface of its own', () => {
  const ui = { url: '/p/a/s1/x/' };
  it('says the queue only for a machine that runs it', () => {
    expect(queueText(true, 3)).toBe('ComfyUI 队列里还有 3 个');
    expect(queueText(true, 0)).toBe('');
    expect(queueText(true, null)).toBe('');
    expect(queueText(false, 3)).toBe('');
    expect(openText('ComfyUI')).toBe('打开 ComfyUI');
    expect(openText('')).toBe('打开界面');
  });
  it('keeps the order of the machines, a released pick first', () => {
    expect(rowKeys([m('a/s1', null), m('a/s2', null)], 'a/s2')).toEqual(['a/s1', 'a/s2']);
    expect(rowKeys([m('a/s1', null)], 'a/gone')).toEqual(['a/gone', 'a/s1']);
    expect(rowKeys([], '')).toEqual([]);
  });
  it('words and buttons of every state', () => {
    const rows = rowsView([
      m('a/s1', inst(ui)), m('a/s2', null), m('a/s3', inst({ phase: 'deploying', progress: 62.4 })), m('a/s4', inst({ phase: 'deploying' })),
      m('a/s5', inst({ phase: 'failed' })), m('a/s6', inst({ connected: false, ...ui })), m('a/s7', inst()),
    ], 'a/s1', 'ComfyUI', '生图', 5);
    expect(rows.map((r) => [r.kind, r.state, r.canOpen, r.on])).toEqual([
      ['ok', 'ComfyUI 运行中', true, true],
      ['', '未部署', false, false],
      ['running', 'ComfyUI 部署中（62%）', false, false],
      ['running', 'ComfyUI 部署中', false, false],
      ['err', 'ComfyUI 部署失败', false, false],
      ['err', 'ComfyUI 连接中断', false, false],
      ['ok', 'ComfyUI 运行中', false, false],
    ]);
    expect(rows[0]?.queue).toBe('ComfyUI 队列里还有 5 个');
    expect(rows[0]?.open).toBe('打开 ComfyUI');
    expect(rows[6]?.queue).toBe('');
    expect(rows[0]?.name).toBe('GPU T4 · s1');
  });
  it('the plugin\'s name stands in for an interface without a title; the queue is the picked one\'s only', () => {
    const rows = rowsView([m('a/s1', inst()), m('a/s2', inst())], 'a/s2', '', '生图', 2);
    expect(rows.map((r) => r.state)).toEqual(['生图 运行中', '生图 运行中']);
    expect(rows.map((r) => r.queue)).toEqual(['', 'ComfyUI 队列里还有 2 个']);
    expect(rows[0]?.open).toBe('打开界面');
  });
  it('a released machine is one row with its session', () => {
    const rows = rowsView([m('a/s1', null)], 'a/gone', 'ComfyUI', '生图', 0);
    expect(rows[0]).toMatchObject({ key: 'a/gone', on: true, gone: true, name: 'gone', kind: 'err', state: '机器已释放', canOpen: false });
  });
  it('the legend and the hint', () => {
    expect(legendText('ComfyUI')).toBe('选中的那台用于这个页面；每台都可以单独打开自己的 ComfyUI。');
    expect(legendText('')).toBe('选中的那台用于这个页面；每台都可以单独打开自己的 界面。');
    const run = m('a/s1', inst(ui));
    expect(tipShown(false, '提示', [run])).toBe(true);
    expect(tipShown(true, '提示', [run])).toBe(false);
    expect(tipShown(false, '', [run])).toBe(false);
    expect(tipShown(false, '提示', [m('a/s1', inst())])).toBe(false);
    expect(tipShown(false, '提示', [])).toBe(false);
  });
  it('the hint opens the picked machine\'s interface, else the first that runs it', () => {
    const a = m('a/s1', inst({ url: '/1' }));
    const b = m('a/s2', inst({ url: '/2' }));
    expect(tipTarget([a, b], 'a/s2')).toBe('a/s2');
    expect(tipTarget([a, b], 'a/gone')).toBe('a/s1');
    expect(tipTarget([m('a/s1', null), b], 'a/s1')).toBe('a/s2');
    expect(tipTarget([m('a/s1', null)], 'a/s1')).toBe('');
  });
});
