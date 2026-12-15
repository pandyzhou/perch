import { describe, expect, it } from 'vitest';
import { fmtHours, fmtNum } from './format';
import { grabFailed, grabText, isGrabbing, usageFailed, usageLine } from './usage';

describe('fmtNum and fmtHours', () => {
  it('cut the decimals', () => {
    expect(fmtNum(2114.1849)).toBe((2114.18).toLocaleString(undefined, { maximumFractionDigits: 2 }));
    expect(fmtNum(1.239, 1)).toBe((1.2).toLocaleString());
  });
  it('say minutes, hours or days', () => {
    expect(fmtHours(0.001)).toBe('约 1 分钟');
    expect(fmtHours(0.5)).toBe('约 30 分钟');
    expect(fmtHours(3.54)).toBe(`约 ${(3.5).toLocaleString()} 小时`);
    expect(fmtHours(72)).toBe(`约 ${(3).toLocaleString()} 天`);
  });
});

describe('usageLine', () => {
  it('waits for the first answer, then for the first query, or says it is off', () => {
    expect(usageLine(undefined, false, 5)).toBe('余额：加载中…');
    expect(usageLine(undefined, true, 5)).toBe('余额：等待第一次查询…');
    expect(usageLine(undefined, true, 0)).toBe('余额：自动刷新已关闭，点「刷新余额」查询');
  });
  it('tells a login that is missing, or why the query failed', () => {
    expect(usageLine({ ok: false, auth_required: true }, true, 5)).toBe('未登录：点「登录与凭证」登录这个账号');
    expect(usageLine({ ok: false, error: '超时' }, true, 5)).toBe('余额查询失败：超时');
    expect(usageLine({ ok: false }, true, 5)).toBe('余额查询失败：-');
  });
  it('tells the balance, the rate, what it lasts and the machines', () => {
    expect(usageLine({ ok: true, balance: 100, rate: 10, active: 1 }, true, 5)).toBe(
      `余额 ${fmtNum(100)} CU · 每小时消耗 ${fmtNum(10)} · 按当前消耗可用${fmtHours(10)} · 活动中的机器 1 台`);
  });
  it('says 未在消耗 without a rate or with a rate of 0', () => {
    expect(usageLine({ ok: true, balance: 5 }, true, 5)).toBe(`余额 ${fmtNum(5)} CU · 未在消耗`);
    expect(usageLine({ ok: true, balance: 5, rate: 0, active: 0 }, true, 5)).toBe(`余额 ${fmtNum(5)} CU · 每小时消耗 ${fmtNum(0)} · 未在消耗 · 活动中的机器 0 台`);
  });
  it('is an error only for a failed query', () => {
    expect(usageFailed({ ok: false })).toBe(true);
    expect(usageFailed({ ok: true })).toBe(false);
    expect(usageFailed(undefined)).toBe(false);
  });
});

describe('grabText', () => {
  const now = new Date(2026, 11, 15, 10, 0, 0).getTime();
  it('is empty for an account that does nothing', () => {
    expect(grabText({ phase: 'idle', grabbing: 0 }, now)).toBe('');
    expect(grabText(undefined, now)).toBe('');
  });
  it('tells the round, the countdown to the next one and when it began', () => {
    const s = { grabbing: 1, round: 6, attempts: 12, next_attempt_at: now + 95000, started_at: now - 20 * 60000 };
    expect(grabText(s, now)).toBe('第 6 轮 · 第 12 次尝试 · 下一轮 1 分 35 秒 后 · 今天 09:40开始');
    expect(grabText(s, now + 1000)).toContain('下一轮 1 分 34 秒 后');
    expect(grabText(s, now + 200000)).toContain('下一轮 0 秒 后');
  });
  it('tells what is tried now instead of the countdown', () => {
    expect(grabText({ grabbing: 1, round: 1, attempts: 1, current_try: 'GPU L4', next_attempt_at: now + 5000 }, now)).toBe('第 1 轮 · 第 1 次尝试 · 正在尝试 GPU L4');
  });
  it('counts a missing round and attempt as 0', () => {
    expect(grabText({ grabbing: 1 }, now)).toBe('第 0 轮 · 第 0 次尝试');
  });
  it('adds the last error, alone when the grab is over', () => {
    expect(grabText({ grabbing: 0, last_error: 'HTTP 503' }, now)).toBe('最近错误：HTTP 503');
    expect(grabText({ grabbing: 1, round: 2, attempts: 3, last_error: 'x' }, now)).toBe('第 2 轮 · 第 3 次尝试 · 最近错误：x');
  });
  it('is an error (red) only when the grab is over with an error', () => {
    expect(grabFailed({ grabbing: 0, last_error: 'x' })).toBe(true);
    expect(grabFailed({ grabbing: 1, last_error: 'x' })).toBe(false);
    expect(grabFailed({ grabbing: 0 })).toBe(false);
  });
  it('isGrabbing wants a count above 0', () => {
    expect(isGrabbing({ grabbing: 2 })).toBe(true);
    expect(isGrabbing({ grabbing: 0 })).toBe(false);
    expect(isGrabbing(undefined)).toBe(false);
  });
});
