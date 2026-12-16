import { describe, expect, it } from 'vitest';
import type { TaskConfig } from '../api/types';
import { KEEPALIVE_FIELD, RETRY_FIELDS, collectTask, draftOf, readNumber } from './taskconfig';

const base = (): TaskConfig => ({
  candidates: [
    { kind: 'gpu', model: 'A100', high_mem: true, enabled: true },
    { kind: 'gpu', model: 'L4', high_mem: false, enabled: false, account: 'w' },
  ],
  interval_secs: 120, jitter_secs: 30, max_rounds: 0, attempt_timeout_secs: 300, cli_assign_retries: 0,
  keepalive_enabled: true, keepalive_interval_secs: 300, regrab_on_lost: false, gpu_warm: true,
  future_field: { x: 1 },
});

describe('the form', () => {
  it('has the five retry fields and the keep-alive one, with the ids of the old page', () => {
    expect(RETRY_FIELDS.map((f) => f.id)).toEqual(['cfg-interval', 'cfg-jitter', 'cfg-max-rounds', 'cfg-timeout', 'cfg-retries']);
    expect(KEEPALIVE_FIELD.id).toBe('cfg-keepalive-interval');
  });
  it('shows the numbers of the settings as text', () => {
    expect(draftOf(base())).toEqual({
      interval_secs: '120', jitter_secs: '30', max_rounds: '0', attempt_timeout_secs: '300', cli_assign_retries: '0', keepalive_interval_secs: '300',
    });
  });
});

describe('readNumber', () => {
  it('takes the whole part of a number from 0 up', () => {
    expect(readNumber('45', 'x')).toBe(45);
    expect(readNumber('45.9', 'x')).toBe(45);
    expect(readNumber('0', 'x')).toBe(0);
  });
  it('reads an empty field as 0, as a number input does', () => {
    expect(readNumber('', 'x')).toBe(0);
  });
  it('turns down a negative number and a text that is none, naming the field', () => {
    expect(() => readNumber('-1', '每轮间隔（秒，≥30）')).toThrow('「每轮间隔（秒，≥30）」不是有效数字');
    expect(() => readNumber('abc', 'f')).toThrow('「f」不是有效数字');
    expect(() => readNumber('Infinity', 'f')).toThrow('不是有效数字');
  });
});

describe('collectTask', () => {
  it('sends the settings with the typed numbers, keeps the fields it does not know, and does not touch what it was given', () => {
    const c = base();
    const d = draftOf(c);
    d.interval_secs = '45';
    const out = collectTask(c, d, 'default');
    expect(out.interval_secs).toBe(45);
    expect(out.future_field).toEqual({ x: 1 });
    expect(out.keepalive_enabled).toBe(true);
    expect(c.interval_secs).toBe(120);
  });
  it('gives every row an account: the default account for a row that has none', () => {
    const out = collectTask(base(), draftOf(base()), 'default');
    expect(out.candidates.map((x) => x.account)).toEqual(['default', 'w']);
    expect(out.candidates[1]?.enabled).toBe(false);
  });
  it('fails on the first field that is not valid, with its words', () => {
    const d = draftOf(base());
    d.jitter_secs = '-3';
    expect(() => collectTask(base(), d, 'default')).toThrow('「随机抖动（秒，每次额外等待 0～N 秒）」不是有效数字');
  });
});
