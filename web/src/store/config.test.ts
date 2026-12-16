import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, TaskConfig } from '../api/types';
import { addCandidate, editCandidates, forgetConfig, leaveNumber, loadConfig, loadConfigOnce, setFlag, taskSaver, typeNumber } from './config';
import { startGrab, stopGrab } from './grab';
import { settleDialog, useDialogs } from './dialogs';
import { initialState, usePanel } from './panel';

const acc = (id: string, name = id, is_default = false): Account => ({ id, name, auth_mode: 'oauth2', is_default });
const server = (): TaskConfig => ({
  candidates: [
    { kind: 'gpu', model: 'A100', high_mem: true, enabled: true },
    { kind: 'gpu', model: 'L4', high_mem: false, enabled: true },
  ],
  interval_secs: 120, jitter_secs: 30, max_rounds: 0, attempt_timeout_secs: 300, cli_assign_retries: 0,
  keepalive_enabled: true, keepalive_interval_secs: 300, regrab_on_lost: false, gpu_warm: true,
});

interface Req { method: string; url: string; body: unknown }
let reqs: Req[] = [];
let reply: (r: Req) => { status: number; json: unknown } = () => ({ status: 200, json: {} });

beforeEach(() => {
  vi.useFakeTimers();
  usePanel.setState(initialState());
  useDialogs.setState({ list: [] });
  forgetConfig();
  reqs = [];
  reply = (r) => (r.method === 'GET' && r.url === '/api/config' ? { status: 200, json: server() } : { status: 200, json: {} });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const r: Req = { method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : null };
    reqs.push(r);
    const a = reply(r);
    return new Response(JSON.stringify(a.json), { status: a.status });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const puts = (): Req[] => reqs.filter((r) => r.method === 'PUT');

async function loaded(): Promise<void> {
  usePanel.setState({ accounts: [acc('default', '默认账号', true), acc('w', '工作号')], meta: { gpu_models: ['T4', 'L4'], tpu_models: ['v6e1'] } });
  await loadConfig();
}

test('loadConfig keeps the settings and what the number fields hold', async () => {
  await loadConfig();
  const s = usePanel.getState();
  expect(s.config?.candidates).toHaveLength(2);
  expect(s.draft).toMatchObject({ interval_secs: '120', keepalive_interval_secs: '300' });
});

test('loadConfigOnce asks only the first time (a reconnection does not read the settings again)', async () => {
  await loadConfigOnce();
  await loadConfigOnce();
  expect(reqs.filter((r) => r.url === '/api/config')).toHaveLength(1);
  forgetConfig();
  await loadConfigOnce();
  expect(reqs.filter((r) => r.url === '/api/config')).toHaveLength(2);
});

test('a load that comes while an edit waits for its save does not overwrite the edit', async () => {
  await loaded();
  typeNumber('interval_secs', '45');
  await loadConfig();
  expect(usePanel.getState().draft?.interval_secs).toBe('45');
  // once it is saved the server's word is taken again
  leaveNumber();
  await vi.advanceTimersByTimeAsync(200);
  expect(taskSaver.busy).toBe(false);
  await loadConfig();
  expect(usePanel.getState().draft?.interval_secs).toBe('120');
});

test('a row edit saves at once, with every row carrying its account', async () => {
  await loaded();
  editCandidates((l) => [l[1]!, l[0]!]);
  await vi.advanceTimersByTimeAsync(0);
  expect(puts()).toHaveLength(1);
  const body = puts()[0]!.body as TaskConfig;
  expect(body.candidates.map((c) => c.model)).toEqual(['L4', 'A100']);
  expect(body.candidates.map((c) => c.account)).toEqual(['default', 'default']);
  expect(usePanel.getState().saveState).toEqual({ kind: 'ok', text: '已保存' });
});

test('+ 添加: a GPU of the first model with the account of the row above', async () => {
  await loaded();
  editCandidates((l) => [{ ...l[0]!, account: 'w' }, l[1]!]);
  editCandidates((l) => l.slice(0, 1));
  addCandidate();
  await vi.advanceTimersByTimeAsync(0);
  const list = usePanel.getState().config!.candidates;
  expect(list).toHaveLength(2);
  expect(list[1]).toEqual({ kind: 'gpu', model: 'T4', high_mem: false, enabled: true, account: 'w' });
  expect(puts()).toHaveLength(1);
});

test('typing in a number says 有改动… and waits; leaving the field saves in 200 ms, merged into one request', async () => {
  await loaded();
  typeNumber('interval_secs', '4');
  typeNumber('interval_secs', '45');
  expect(usePanel.getState().saveState).toEqual({ kind: 'pending', text: '有改动…' });
  await vi.advanceTimersByTimeAsync(3000);
  expect(puts()).toHaveLength(0);
  leaveNumber();
  await vi.advanceTimersByTimeAsync(199);
  expect(puts()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(puts()).toHaveLength(1);
  expect((puts()[0]!.body as TaskConfig).interval_secs).toBe(45);
});

test('a check box saves at once', async () => {
  await loaded();
  setFlag('regrab_on_lost', true);
  await vi.advanceTimersByTimeAsync(0);
  expect((puts()[0]!.body as TaskConfig).regrab_on_lost).toBe(true);
});

test('a number that is not valid is not sent: the note says which field, and the next try carries the fix', async () => {
  await loaded();
  typeNumber('jitter_secs', '-5');
  leaveNumber();
  await vi.advanceTimersByTimeAsync(200);
  expect(puts()).toHaveLength(0);
  expect(usePanel.getState().saveState).toEqual({ kind: 'error', text: '未保存：「随机抖动（秒，每次额外等待 0～N 秒）」不是有效数字' });
  typeNumber('jitter_secs', '5');
  leaveNumber();
  await vi.advanceTimersByTimeAsync(200);
  expect(puts()).toHaveLength(1);
  expect(usePanel.getState().saveState?.kind).toBe('ok');
});

test('a refusal of the panel: the note and a toast say why, the edit is kept', async () => {
  await loaded();
  reply = (r) => (r.method === 'PUT' ? { status: 400, json: { error: '每轮间隔不能小于 30 秒' } } : { status: 200, json: server() });
  typeNumber('interval_secs', '10');
  leaveNumber();
  await vi.advanceTimersByTimeAsync(200);
  expect(usePanel.getState().saveState).toEqual({ kind: 'error', text: '未保存：每轮间隔不能小于 30 秒' });
  expect(usePanel.getState().toast).toMatchObject({ msg: '配置未保存：每轮间隔不能小于 30 秒', type: 'error' });
  expect(taskSaver.dirty).toBe(true);
});

test('开始抢机 saves what was typed first, then starts each account that has rows; one that holds a machine is asked and told', async () => {
  await loaded();
  usePanel.setState({
    statusLoaded: true,
    statuses: {
      default: { phase: 'holding', grabbing: 0, machines: [{ name: 'm1', label: 'GPU A100', url: '', since: 0, keepalive_active: true }] },
      w: { phase: 'idle', grabbing: 0, machines: [] },
    },
  });
  editCandidates((l) => [l[0]!, { ...l[1]!, account: 'w' }]);
  await vi.advanceTimersByTimeAsync(0);
  typeNumber('interval_secs', '45');
  const done = startGrab();
  await vi.advanceTimersByTimeAsync(0);
  // the typed number is saved, then the question
  expect((puts().at(-1)!.body as TaskConfig).interval_secs).toBe(45);
  const q = useDialogs.getState().list.at(-1)!;
  expect(q).toMatchObject({ kind: 'confirm', okText: '开始抢机' });
  expect((q as { message: string }).message).toContain('「默认账号」已经持有 1 台机器');
  expect((q as { message: string }).message).toContain('一起开始的账号：「默认账号」、「工作号」');
  settleDialog(q.id, true);
  await vi.advanceTimersByTimeAsync(0);
  await done;
  const starts = reqs.filter((r) => r.url.includes('/task/start'));
  expect(starts.map((r) => r.url)).toEqual(['/api/accounts/default/task/start?another=true', '/api/accounts/w/task/start']);
  expect(usePanel.getState().toast).toMatchObject({ msg: '已开始抢机：「默认账号」、「工作号」', type: 'success' });
});

test('开始抢机 says so when no account has rows, and does not ask to continue when the user says no', async () => {
  await loaded();
  usePanel.setState({ statusLoaded: true });
  editCandidates(() => []);
  await vi.advanceTimersByTimeAsync(0);
  await startGrab();
  expect(usePanel.getState().toast).toMatchObject({ msg: '没有可以开始的账号：先在上面的列表里给账号分一行机型', type: 'error' });
  expect(reqs.filter((r) => r.url.includes('/task/start'))).toHaveLength(0);
});

test('停止抢机 asks first when an attempt is on, then stops every account that grabs', async () => {
  await loaded();
  usePanel.setState({
    statuses: {
      default: { phase: 'grabbing', grabbing: 1, current_try: 'GPU L4', machines: [] },
      w: { phase: 'grabbing', grabbing: 1, machines: [] },
    },
  });
  const done = stopGrab();
  const q = useDialogs.getState().list.at(-1)!;
  expect((q as { message: string }).message).toContain('有申请正在进行');
  settleDialog(q.id, true);
  await vi.advanceTimersByTimeAsync(0);
  await done;
  expect(reqs.filter((r) => r.url.endsWith('/task/stop')).map((r) => r.url)).toEqual(['/api/accounts/default/task/stop', '/api/accounts/w/task/stop']);
  expect(usePanel.getState().toast).toMatchObject({ msg: '已停止抢机：「默认账号」、「工作号」', type: 'info' });
});

test('停止抢机 stops nothing when the user says no', async () => {
  await loaded();
  usePanel.setState({ statuses: { default: { phase: 'grabbing', grabbing: 1, current_try: 'GPU L4', machines: [] } } });
  const done = stopGrab();
  settleDialog(useDialogs.getState().list.at(-1)!.id, false);
  await done;
  expect(reqs.filter((r) => r.url.endsWith('/task/stop'))).toHaveLength(0);
});
