import { describe, expect, it } from 'vitest';
import type { Account, AccountStatus, TaskConfig } from '../api/types';
import { anotherQuestion, grabbable, grabbing, machinesOf, quoted, startedNote, stoppedNote } from './grab';

const acc = (id: string, name: string, is_default = false): Account => ({ id, name, auth_mode: 'oauth2', is_default });
const A = acc('default', '默认账号', true);
const B = acc('w', '工作号');
const cfg = (...owners: Array<string | undefined>): TaskConfig => ({
  candidates: owners.map((account) => ({ kind: 'gpu', model: 'L4', high_mem: false, enabled: true, ...(account ? { account } : {}) })),
  interval_secs: 1, jitter_secs: 0, max_rounds: 0, attempt_timeout_secs: 300, cli_assign_retries: 0,
  keepalive_enabled: true, keepalive_interval_secs: 300, regrab_on_lost: false, gpu_warm: true,
});
const st = (grabbingN: number, machines = 0): AccountStatus => ({
  phase: grabbingN ? 'grabbing' : 'idle', grabbing: grabbingN,
  machines: Array.from({ length: machines }, (_, i) => ({ name: `m${i}`, label: 'x', url: '', since: 0, keepalive_active: true })),
});

describe('grabbable', () => {
  it('is the accounts with rows that do not grab yet', () => {
    expect(grabbable([A, B], cfg(undefined, 'w'), { default: st(0), w: st(0) }, 'default').map((a) => a.id)).toEqual(['default', 'w']);
    expect(grabbable([A, B], cfg(undefined, 'w'), { default: st(0), w: st(1) }, 'default').map((a) => a.id)).toEqual(['default']);
  });
  it('leaves out an account without rows, and the rows of a deleted account are nobody\'s', () => {
    expect(grabbable([A, B], cfg('default', 'default'), {}, 'default').map((a) => a.id)).toEqual(['default']);
    expect(grabbable([A, B], cfg('gone'), {}, 'default')).toEqual([]);
  });
  it('is empty without accounts or settings', () => {
    expect(grabbable(null, cfg('default'), {}, 'default')).toEqual([]);
    expect(grabbable([A], null, {}, 'default')).toEqual([]);
  });
});

describe('grabbing and machinesOf', () => {
  it('lists the accounts that grab, and the machines of an account', () => {
    expect(grabbing([A, B], { default: st(0), w: st(2) }).map((a) => a.id)).toEqual(['w']);
    expect(machinesOf({ default: st(0, 2) }, 'default')).toHaveLength(2);
    expect(machinesOf({}, 'default')).toEqual([]);
  });
});

describe('the words', () => {
  it('names the accounts in 「」 and joins them with 、', () => {
    expect(quoted([A, B])).toBe('「默认账号」、「工作号」');
  });
  it('asks before grabbing one more, naming who holds how many and who starts', () => {
    expect(anotherQuestion([{ name: '默认账号', held: 2 }], [A, B])).toBe(
      '「默认账号」已经持有 2 台机器，这次会再抢一台；已有的机器继续保活，每台机器都消耗它所属账号的计算单元。一起开始的账号：「默认账号」、「工作号」。继续吗？');
    expect(anotherQuestion([{ name: 'a', held: 1 }, { name: 'b', held: 3 }], [A])).toContain('「a」已经持有 1 台机器，「b」已经持有 3 台机器');
  });
  it('tells that all started', () => {
    expect(startedNote([A, B], [])).toEqual({ text: '已开始抢机：「默认账号」、「工作号」', type: 'success' });
  });
  it('tells which started and which did not, with the reasons', () => {
    expect(startedNote([A, B], [[B, '这个账号已经在抢机了']])).toEqual({ text: '已开始：「默认账号」。没有开始：「工作号」：这个账号已经在抢机了', type: 'error' });
    expect(startedNote([A], [[A, 'x']])).toEqual({ text: '没有开始：「默认账号」：x', type: 'error' });
  });
  it('tells that all stopped, or which did not', () => {
    expect(stoppedNote([B], [])).toEqual({ text: '已停止抢机：「工作号」', type: 'info' });
    expect(stoppedNote([A, B], ['「工作号」：boom'])).toEqual({ text: '没有停下：「工作号」：boom', type: 'error' });
  });
});
