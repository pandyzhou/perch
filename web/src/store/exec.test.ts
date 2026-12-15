import { beforeEach, expect, test, vi } from 'vitest';
import type { Account, AccountStatus, ExecSnapshot } from '../api/types';
import { applyEvent } from './events';
import { curExec, loadExec, pickTermMachine, termMachine } from './exec';
import { initialState, usePanel } from './panel';

const acc = (id: string, name: string): Account => ({ id, name, auth_mode: 'oauth2', is_default: false });
const status = (...names: string[]): AccountStatus => ({
  phase: 'holding', grabbing: 0, machines: names.map((name) => ({ name, label: '', url: '', since: 0, keepalive_active: true })),
});
const run = (session: string, run_id: number, extra: Partial<ExecSnapshot> = {}): ExecSnapshot => ({
  run_id, lang: 'python', code: 'x', source: 'web', session, started_at: 0, timeout_secs: 300, running: true, output: '', result: null, ...extra,
});
const st = () => usePanel.getState();

beforeEach(() => {
  vi.unstubAllGlobals();
  usePanel.setState({
    ...initialState(),
    accounts: [acc('a', 'A'), acc('b', 'B')],
    statuses: { a: status('m1', 'm2'), b: status('m3') },
  });
});

function answer(by: Record<string, ExecSnapshot[]>): ReturnType<typeof vi.fn> {
  const f = vi.fn(async (url: string) => {
    const id = decodeURIComponent(url.split('/')[3] ?? '');
    return new Response(JSON.stringify(by[id] ? { execs: by[id] } : { error: 'x' }), { status: by[id] ? 200 : 500 });
  });
  vi.stubGlobal('fetch', f);
  return f;
}

test('the terminal works on the first machine until another is picked, and on the first again when the pick is gone', () => {
  expect(termMachine(st())?.name).toBe('m1');
  pickTermMachine('b', 'm3');
  expect(termMachine(st())?.name).toBe('m3');
  applyEvent('status', { account: 'b', status: status() });
  expect(termMachine(st())?.name).toBe('m1');
  // the pick is remembered: the machine is back, so it is the one again
  applyEvent('status', { account: 'b', status: status('m3') });
  expect(termMachine(st())?.name).toBe('m3');
});

test('picking a machine draws its output anew', () => {
  const before = st().termEpoch;
  pickTermMachine('a', 'm2');
  expect(st().termEpoch).toBe(before + 1);
});

test('exec_start, exec_output and exec_done build the run up in the store', async () => {
  answer({ a: [] });
  applyEvent('exec_start', { account: 'a', exec: run('m1', 1) });
  applyEvent('exec_output', { account: 'a', run_id: 1, text: 'hello ' });
  applyEvent('exec_output', { account: 'a', run_id: 1, text: 'world\n' });
  expect(curExec(st())?.output).toBe('hello world\n');
  expect(curExec(st())?.running).toBe(true);
  applyEvent('exec_done', { account: 'a', run_id: 1, result: { ok: true, exit_code: 0, duration_ms: 5 } });
  expect(curExec(st())).toMatchObject({ running: false, output: 'hello world\n', result: { ok: true } });
});

test('the start of a run on the shown machine redraws the output, on another machine it does not', () => {
  const n = st().termEpoch;
  applyEvent('exec_start', { account: 'a', exec: run('m2', 1) });
  expect(st().termEpoch).toBe(n);
  applyEvent('exec_start', { account: 'a', exec: run('m1', 2) });
  expect(st().termEpoch).toBe(n + 1);
});

test('output of another machine joins its run but does not touch the shown one', () => {
  applyEvent('exec_start', { account: 'b', exec: run('m3', 7) });
  applyEvent('exec_output', { account: 'b', run_id: 7, text: 'z' });
  expect(st().execs['b']?.['m3']?.output).toBe('z');
  expect(curExec(st())).toBeNull();
});

test('a cut output of the shown machine redraws; of another machine it does not', () => {
  applyEvent('exec_start', { account: 'a', exec: run('m1', 1, { output: 'x'.repeat(299_999) }) });
  applyEvent('exec_start', { account: 'b', exec: run('m3', 2, { output: 'x'.repeat(299_999) }) });
  const n = st().termEpoch;
  applyEvent('exec_output', { account: 'b', run_id: 2, text: 'yy' });
  expect(st().termEpoch).toBe(n);
  expect(st().execs['b']?.['m3']?.output.length).toBe(200_000);
  applyEvent('exec_output', { account: 'a', run_id: 1, text: 'yy' });
  expect(st().termEpoch).toBe(n + 1);
  expect(curExec(st())?.output.length).toBe(200_000);
});

test('an output for a run that is not known is dropped', () => {
  applyEvent('exec_output', { account: 'a', run_id: 42, text: 'lost' });
  expect(st().execs).toEqual({});
});

test('exec_done asks for the account\'s list once more, and what it answers replaces the runs', async () => {
  const f = answer({ a: [run('m1', 1, { running: false, output: 'whole output', result: { ok: true, duration_ms: 1 } })] });
  applyEvent('exec_start', { account: 'a', exec: run('m1', 1) });
  applyEvent('exec_done', { account: 'a', run_id: 1, result: { ok: true, duration_ms: 1 } });
  await vi.waitFor(() => { expect(curExec(st())?.output).toBe('whole output'); });
  expect(f).toHaveBeenCalledTimes(1);
  expect(String(f.mock.calls[0]?.[0])).toBe('/api/accounts/a/exec');
});

test('exec_done of an unknown run asks for nothing', () => {
  const f = answer({});
  applyEvent('exec_done', { account: 'a', run_id: 9, result: { ok: true, duration_ms: 1 } });
  expect(f).not.toHaveBeenCalled();
});

test('the status of an account without a machine drops that machine\'s run, and only that', () => {
  applyEvent('exec_start', { account: 'a', exec: run('m1', 1) });
  applyEvent('exec_start', { account: 'a', exec: run('m2', 2) });
  applyEvent('exec_start', { account: 'b', exec: run('m3', 3) });
  applyEvent('status', { account: 'a', status: status('m2') });
  expect(Object.keys(st().execs['a'] ?? {})).toEqual(['m2']);
  expect(Object.keys(st().execs['b'] ?? {})).toEqual(['m3']);
});

test('loadExec asks every account, keeps the old runs of one that did not answer, and redraws', async () => {
  usePanel.setState({ execs: { b: { m3: run('m3', 3) } } });
  const f = answer({ a: [run('m1', 1, { running: false })] });
  const n = st().termEpoch;
  await loadExec();
  expect(f).toHaveBeenCalledTimes(2);
  expect(Object.keys(st().execs['a'] ?? {})).toEqual(['m1']);
  expect(st().execs['b']?.['m3']?.run_id).toBe(3);
  expect(st().termEpoch).toBe(n + 1);
});
