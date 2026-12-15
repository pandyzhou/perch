import { expect, test } from 'vitest';
import type { ExecResult, ExecSnapshot } from '../api/types';
import type { Held } from './machines';
import {
  HISTORY_KEY, HISTORY_MAX, OUTPUT_KEEP, OUTPUT_LIMIT, afterRun, dropGone, execByRun, execOf, historyLabel, loadHistory,
  onExecDone, onExecOutput, onExecStart, pickMachine, pushHistory, runsOf, stateOf, targetText, withHistory,
  type ExecMap,
} from './terminal';

const held = (account: string, name: string, label = 'GPU T4'): Held => ({ account, name, label, url: '', since: 0, keepalive_active: true });
const run = (session: string, run_id: number, extra: Partial<ExecSnapshot> = {}): ExecSnapshot => ({
  run_id, lang: 'python', code: 'x', source: 'web', session, started_at: 0, timeout_secs: 300, running: true, output: '', result: null, ...extra,
});
const result = (extra: Partial<ExecResult> = {}): ExecResult => ({ ok: true, exit_code: 0, timed_out: false, cancelled: false, duration_ms: 1234, ...extra });

function store(): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}

// ---------- the machine ----------

test('the machine is the one picked while it is held, else the first', () => {
  const list = [held('a', 'm1'), held('a', 'm2'), held('b', 'm3')];
  expect(pickMachine(list, 'b/m3')?.name).toBe('m3');
  expect(pickMachine(list, 'a/gone')?.name).toBe('m1');
  expect(pickMachine(list, null)?.name).toBe('m1');
  expect(pickMachine([], 'a/m1')).toBeNull();
});

test('the same session name on two accounts is two machines', () => {
  const list = [held('a', 'm'), held('b', 'm')];
  expect(pickMachine(list, 'b/m')?.account).toBe('b');
});

test('the run of a machine, and a run by its id', () => {
  const execs: ExecMap = { a: { m1: run('m1', 7) }, b: { m1: run('m1', 9) } };
  expect(execOf(execs, held('b', 'm1'))?.run_id).toBe(9);
  expect(execOf(execs, held('a', 'zz'))).toBeNull();
  expect(execOf(execs, null)).toBeNull();
  expect(execByRun(execs, 'a', 7)?.session).toBe('m1');
  expect(execByRun(execs, 'a', 9)).toBeNull();
  expect(execByRun(execs, 'nobody', 7)).toBeNull();
});

test('the target line: model, name, account; or the words for no machine', () => {
  expect(targetText(held('a', 'm1', 'GPU T4'), '')).toBe('GPU T4 · m1');
  expect(targetText(held('a', 'm1', 'GPU T4'), '工作号')).toBe('GPU T4 · m1 · 工作号');
  expect(targetText(held('a', 'm1', ''), '工作号')).toBe('m1 · 工作号');
  expect(targetText(null, '')).toBe('没有持有的机器');
});

// ---------- the events ----------

test('exec_start makes the run the machine\'s current one, and leaves the others alone', () => {
  const before: ExecMap = { a: { m1: run('m1', 1, { running: false }), m2: run('m2', 5) } };
  const after = onExecStart(before, 'a', run('m1', 2));
  expect(after['a']?.['m1']?.run_id).toBe(2);
  expect(after['a']?.['m2']?.run_id).toBe(5);
  expect(before['a']?.['m1']?.run_id).toBe(1);
  expect(onExecStart({}, 'z', run('m9', 3))['z']?.['m9']?.run_id).toBe(3);
});

test('exec_output joins the text to the run\'s output, in order', () => {
  let execs: ExecMap = { a: { m1: run('m1', 1, { output: 'a' }) } };
  for (const t of ['b', 'c\n', 'd']) {
    const r = onExecOutput(execs, 'a', 1, t);
    expect(r).not.toBeNull();
    execs = r?.execs ?? execs;
  }
  expect(execs['a']?.['m1']?.output).toBe('abc\nd');
});

test('exec_output of a run that is not known takes nothing', () => {
  expect(onExecOutput({ a: { m1: run('m1', 1) } }, 'a', 99, 'x')).toBeNull();
  expect(onExecOutput({}, 'a', 1, 'x')).toBeNull();
});

test('an output past 300000 characters keeps its last 200000, and says it was cut', () => {
  const execs: ExecMap = { a: { m1: run('m1', 1, { output: 'x'.repeat(OUTPUT_LIMIT - 1) }) } };
  const ok = onExecOutput(execs, 'a', 1, 'y');
  expect(ok?.cut).toBe(false);
  expect(ok?.run.output.length).toBe(OUTPUT_LIMIT);
  const over = onExecOutput(execs, 'a', 1, 'yz');
  expect(over?.cut).toBe(true);
  expect(over?.run.output.length).toBe(OUTPUT_KEEP);
  expect(over?.run.output.endsWith('xyz')).toBe(true);
  expect(over?.execs['a']?.['m1']?.output.length).toBe(OUTPUT_KEEP);
});

test('exec_done stops the run and keeps the result; an unknown run changes nothing', () => {
  const execs: ExecMap = { a: { m1: run('m1', 1, { output: 'hi' }) } };
  const done = onExecDone(execs, 'a', 1, result({ ok: false, exit_code: 2 }));
  expect(done['a']?.['m1']).toMatchObject({ running: false, output: 'hi', result: { ok: false, exit_code: 2 } });
  expect(onExecDone(execs, 'a', 5, result())).toBe(execs);
});

test('what was run on a machine goes when the machine goes', () => {
  const execs: ExecMap = { a: { m1: run('m1', 1), m2: run('m2', 2) }, b: { m3: run('m3', 3) } };
  const after = dropGone(execs, 'a', [{ name: 'm2' }]);
  expect(Object.keys(after['a'] ?? {})).toEqual(['m2']);
  expect(after['b']).toBe(execs['b']);
  expect(dropGone(execs, 'a', [{ name: 'm1' }, { name: 'm2' }, { name: 'm9' }])).toBe(execs);
  expect(dropGone(execs, 'a', [])['a']).toEqual({});
  expect(dropGone(execs, 'nobody', [])).toBe(execs);
});

test('the list of an account is its runs by session', () => {
  expect(Object.keys(runsOf([run('m1', 1), run('m2', 2)]))).toEqual(['m1', 'm2']);
  expect(runsOf([])).toEqual({});
});

test('the answer of 执行 is kept unless the events brought that run already', () => {
  const answer = run('m1', 4, { output: 'from the answer' });
  const fresh = afterRun({}, 'a', 4, answer);
  expect(fresh['a']?.['m1']?.output).toBe('from the answer');
  const known: ExecMap = { a: { m1: run('m1', 4, { output: 'from the events' }) } };
  expect(afterRun(known, 'a', 4, answer)).toBe(known);
  expect(afterRun({ a: { m1: run('m1', 3) } }, 'a', 4, answer)['a']?.['m1']?.run_id).toBe(4);
  expect(afterRun(known, 'a', 4, undefined)).toBe(known);
});

// ---------- the state tag ----------

test('no run: no tag; a run with no result yet and not running: no tag', () => {
  expect(stateOf(null)).toBeNull();
  expect(stateOf(run('m', 1, { running: false, result: null }))).toBeNull();
});

test('running, from the panel and from MCP', () => {
  expect(stateOf(run('m', 1))).toEqual({ text: '执行中…', kind: 'running' });
  expect(stateOf(run('m', 1, { source: 'mcp' }))).toEqual({ text: 'MCP 执行中…', kind: 'running' });
});

test('done: seconds with one decimal; MCP is named', () => {
  expect(stateOf(run('m', 1, { running: false, result: result() }))).toEqual({ text: '✓ 完成，用时 1.2 秒', kind: 'ok' });
  expect(stateOf(run('m', 1, { running: false, source: 'mcp', result: result({ duration_ms: 18400 }) }))).toEqual({ text: '✓ MCP 完成，用时 18.4 秒', kind: 'ok' });
});

test('not ok: time out, stopped waiting, or the exit code (a dash without one)', () => {
  const end = (r: Partial<ExecResult>) => stateOf(run('m', 1, { running: false, result: result({ ok: false, ...r }) }));
  expect(end({ timed_out: true })).toEqual({ text: '超时，远端可能仍在运行', kind: 'err' });
  expect(end({ cancelled: true })).toEqual({ text: '已停止等待，远端可能仍在运行', kind: 'err' });
  expect(end({ exit_code: 3 })).toEqual({ text: '✗ 失败，退出码 3', kind: 'err' });
  expect(end({ exit_code: 0 })).toEqual({ text: '✗ 失败，退出码 0', kind: 'err' });
  expect(end({ exit_code: null })).toEqual({ text: '✗ 失败，退出码 -', kind: 'err' });
});

// ---------- the history ----------

test('a run goes first; the same code in the same language is not kept twice, the same code in another is', () => {
  let list = withHistory([], 'python', 'a');
  list = withHistory(list, 'shell', 'a');
  list = withHistory(list, 'python', 'b');
  expect(list).toEqual([{ lang: 'python', code: 'b' }, { lang: 'shell', code: 'a' }, { lang: 'python', code: 'a' }]);
  list = withHistory(list, 'python', 'a');
  expect(list.map((x) => `${x.lang}:${x.code}`)).toEqual(['python:a', 'python:b', 'shell:a']);
});

test('thirty entries stay, the oldest go', () => {
  let list = withHistory([], 'python', 'c0');
  for (let i = 1; i < 40; i += 1) list = withHistory(list, 'python', `c${i}`);
  expect(list).toHaveLength(HISTORY_MAX);
  expect(list[0]?.code).toBe('c39');
  expect(list[29]?.code).toBe('c10');
});

test('the history is saved under the old key and read back', () => {
  const st = store();
  expect(loadHistory(st)).toEqual([]);
  pushHistory('shell', 'ls', st);
  const list = pushHistory('python', 'print(1)', st);
  expect(list).toEqual([{ lang: 'python', code: 'print(1)' }, { lang: 'shell', code: 'ls' }]);
  expect(JSON.parse(st.data[HISTORY_KEY] ?? 'null')).toEqual(list);
  expect(HISTORY_KEY).toBe('cg-term-history');
  expect(loadHistory(st)).toEqual(list);
});

test('a history that cannot be read is empty; a store that refuses still gives the new list', () => {
  const broken = { getItem: () => '{oops' };
  expect(loadHistory(broken)).toEqual([]);
  expect(loadHistory({ getItem: () => '{"a":1}' })).toEqual([]);
  expect(loadHistory(null)).toEqual([]);
  const refusing = { getItem: () => null, setItem: () => { throw new Error('full'); } };
  expect(pushHistory('python', 'x', refusing)).toEqual([{ lang: 'python', code: 'x' }]);
});

test('an entry reads as its language and the first line of its code, 40 characters at most', () => {
  expect(historyLabel({ lang: 'python', code: 'print(1)\nprint(2)' })).toBe('[Py] print(1)');
  expect(historyLabel({ lang: 'shell', code: '\n  ls -la  \nmore' })).toBe('[Shell] ls -la  ');
  expect(historyLabel({ lang: 'python', code: 'x'.repeat(40) })).toBe(`[Py] ${'x'.repeat(40)}`);
  expect(historyLabel({ lang: 'python', code: 'x'.repeat(41) })).toBe(`[Py] ${'x'.repeat(40)}…`);
});
