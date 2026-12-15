import { describe, expect, it } from 'vitest';
import { fmtDuration, fmtNear, fmtNum, fmtTime } from './format';
import { colabLink, heldBarWidth, heldFacts, heldPlugins, intervalLabel, intervalOptions, intervalSaved, usageMeta, vramText } from './held';
import { inst, machine } from './fixtures.test-util';

const NOW = new Date(2026, 11, 15, 10, 0, 0).getTime();
const MIN = 60000;
const base = { since: NOW - 47 * MIN, keepalive_active: true, keepalive_failures: 0, last_keepalive: NOW - 3 * MIN, next_keepalive_at: NOW + 2 * MIN };

describe('heldFacts', () => {
  it('says how long, since when and the keep-alive that runs', () => {
    const f = heldFacts(base, NOW);
    expect(f.since).toBe(fmtDuration(47 * 60));
    expect(f.got).toBe(`${fmtNear(base.since, { today: true, now: NOW })} 获得`);
    expect(f.got.startsWith('今天 ')).toBe(true);
    expect(f.gotTitle).toBe(`获得时间 ${fmtTime(base.since)}`);
    expect(f.keepalive).toBe('运行中');
    expect(f.fail).toBe('');
    expect(f.last).toBe(`上次成功 ${fmtNear(base.last_keepalive, { seconds: true, now: NOW })}`);
    expect(f.next).toBe('下次 2 分 0 秒 后');
    expect(f.toggle).toBe('停止保活');
  });
  it('says 昨天 for a machine held since yesterday', () => {
    expect(heldFacts({ ...base, since: NOW - 21.5 * 60 * MIN }, NOW).got.startsWith('昨天 ')).toBe(true);
  });
  it('a stopped keep-alive has no next time and offers 恢复保活', () => {
    const f = heldFacts({ ...base, keepalive_active: false }, NOW);
    expect(f.keepalive).toBe('未运行');
    expect(f.next).toBe('');
    expect(f.toggle).toBe('恢复保活');
  });
  it('shows the failures in a row, and no last or next time when there is none', () => {
    const f = heldFacts({ ...base, keepalive_failures: 2, last_keepalive: null, next_keepalive_at: null }, NOW);
    expect(f.fail).toBe('连续失败 2 次');
    expect(f.last).toBe('');
    expect(f.next).toBe('');
  });
  it('a next time in the past counts 0 seconds', () => {
    expect(heldFacts({ ...base, next_keepalive_at: NOW - 5000 }, NOW).next).toBe('下次 0 秒 后');
  });
});

describe('colabLink', () => {
  it('leads to the page, or says there is no link', () => {
    expect(colabLink('https://x/y')).toEqual({ href: 'https://x/y', text: '打开 Colab ↗' });
    expect(colabLink('')).toEqual({ href: null, text: '链接未获取到' });
    expect(colabLink(undefined)).toEqual({ href: null, text: '链接未获取到' });
  });
});

describe('heldPlugins', () => {
  it('is empty for a machine that is not known or has nothing deployed', () => {
    expect(heldPlugins(null)).toEqual([]);
    expect(heldPlugins(machine())).toEqual([]);
  });
  it('a running one has its words and its interface, a deploying one its step and figure', () => {
    const [ready, dep, bare] = heldPlugins(machine({
      instances: [
        inst({ plugin: 'a', name: 'MOSS 生图', phase: 'ready', url: '/p/a/' }),
        inst({ plugin: 'b', name: '语音', phase: 'deploying', step: '下载模型', progress: 62.4, url: '/p/b/' }),
        inst({ plugin: 'c', name: '三', phase: 'deploying', step: null, progress: null }),
      ],
    }));
    expect(ready).toMatchObject({ text: 'MOSS 生图 运行中', bad: false, deploying: false, url: '/p/a/', error: '' });
    expect(dep).toMatchObject({ text: '语音 部署中', deploying: true, step: '下载模型', progress: 62.4, url: '' });
    expect(bare).toMatchObject({ step: '', progress: null });
  });
  it('a failed one is red and says the last line of its error', () => {
    const [f] = heldPlugins(machine({ instances: [inst({ phase: 'failed', error: 'Traceback\n  File x\nRuntimeError: CUDA out of memory\n\n', url: '/p/' })] }));
    expect(f).toMatchObject({ text: '插件一 失败', bad: true, error: 'RuntimeError: CUDA out of memory', url: '' });
  });
  it('a failed one without an error text says no line', () => {
    expect(heldPlugins(machine({ instances: [inst({ phase: 'failed', error: null })] }))[0]?.error).toBe('');
  });
  it('a running one whose agent is away is red, says 连接中断 and offers no interface', () => {
    const [x] = heldPlugins(machine({ instances: [inst({ phase: 'ready', connected: false, url: '/p/' })] }));
    expect(x).toMatchObject({ text: '插件一 连接中断', bad: true, url: '' });
  });
  it('the bar is full without a figure', () => {
    expect(heldBarWidth(62.4)).toBe('62.4%');
    expect(heldBarWidth(0)).toBe('0%');
    expect(heldBarWidth(null)).toBe('100%');
  });
});

describe('vramText', () => {
  it('says used and total, or used only', () => {
    expect(vramText({ used: 38.14, total: 40 })).toBe(`实际占用 ${fmtNum(38.1, 1)} / ${fmtNum(40, 1)} GB`);
    expect(vramText({ used: 3, total: null })).toBe('实际占用 3 GB');
  });
});

describe('the interval of the balance', () => {
  it('has its five words and a sixth for a value the panel holds that is none of them', () => {
    expect(intervalOptions(5).map((o) => o.label)).toEqual(['关闭', '每 1 分钟', '每 5 分钟', '每 10 分钟', '每 30 分钟']);
    expect(intervalOptions(5).map((o) => o.value)).toEqual(['0', '1', '5', '10', '30']);
    expect(intervalOptions(45).map((o) => o.label)).toEqual(['关闭', '每 1 分钟', '每 5 分钟', '每 10 分钟', '每 30 分钟', '每 45 分钟']);
    expect(intervalLabel(0)).toBe('关闭');
  });
  it('says what was saved', () => {
    expect(intervalSaved(10)).toBe('已设置为每 10 分钟自动刷新');
    expect(intervalSaved(0)).toBe('已关闭自动刷新');
  });
});

describe('usageMeta', () => {
  const u = (t: number) => ({ ok: true, updated_at: t });
  it('is a dash before the first answer', () => {
    expect(usageMeta({}, 5, false)).toBe('-');
  });
  it('says only how often when no account was queried yet', () => {
    expect(usageMeta({}, 5, true)).toBe('每 5 分钟自动刷新');
    expect(usageMeta({}, 0, true)).toBe('自动刷新已关闭');
  });
  it('takes the newest time of all accounts', () => {
    expect(usageMeta({ a: u(1000), b: u(5000), c: undefined, d: { ok: false } }, 10, true)).toBe(`余额更新于 ${fmtTime(5000)}，每 10 分钟自动刷新`);
    expect(usageMeta({ a: u(1000) }, 0, true)).toBe(`余额更新于 ${fmtTime(1000)}，自动刷新已关闭`);
  });
  it('an event before the first answer already counts', () => {
    expect(usageMeta({ a: u(1000) }, 5, false)).toBe(`余额更新于 ${fmtTime(1000)}，每 5 分钟自动刷新`);
  });
});
