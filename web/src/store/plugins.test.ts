import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, PluginMachine } from '../api/types';
import { inst, machine, plugin } from '../lib/fixtures.test-util';
import { dismissNotice, forgetNotices, onHeldChange } from './notices';
import { initialState, usePanel } from './panel';
import {
  loadMachines, loadMachinesSoon, loadPlugins, loadPluginsSoon, machineCurrent, markPluginsStale, onAgentEvent, onInstanceEvent,
} from './plugins';
import { closePluginDialog, openDeployDialog, usePluginDialogs } from './pluginDialogs';

const acc = (id: string, name = id): Account => ({ id, name, auth_mode: 'oauth2', is_default: false });
const held = (name: string, label = 'GPU T4') => ({ name, label, url: '', since: 0, keepalive_active: true });

let reqs: string[] = [];
let machinesAnswer: PluginMachine[] = [];
let pluginsStatus = 200;

beforeEach(() => {
  vi.useFakeTimers();
  usePanel.setState(initialState());
  usePluginDialogs.setState({ list: [] });
  forgetNotices();
  reqs = [];
  machinesAnswer = [machine()];
  pluginsStatus = 200;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    reqs.push(url);
    if (url === '/api/plugins') {
      return pluginsStatus === 200
        ? new Response(JSON.stringify({ plugins: [plugin()], dismissed: [], tokens: {} }), { status: 200 })
        : new Response(JSON.stringify({ error: '读不出来' }), { status: pluginsStatus });
    }
    if (url === '/api/plugins/machines') return new Response(JSON.stringify({ machines: machinesAnswer }), { status: 200 });
    return new Response('{}', { status: 200 });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('callers that ask together share one request; again asks anew', async () => {
  const a = loadPlugins();
  const b = loadPlugins();
  await Promise.all([a, b]);
  expect(reqs.filter((u) => u === '/api/plugins')).toHaveLength(1);
  expect(usePanel.getState().plugins?.plugins).toHaveLength(1);
  const c = loadPlugins({ again: true });
  const d = loadPlugins({ again: true });
  await Promise.all([c, d]);
  expect(reqs.filter((u) => u === '/api/plugins')).toHaveLength(3);
});

test('a change heard of while a load is on its way makes the next caller ask anew (the one on its way may be out of date)', async () => {
  const first = loadPlugins();
  loadPluginsSoon();
  await first;
  vi.advanceTimersByTime(250);
  await vi.runAllTimersAsync();
  expect(reqs.filter((u) => u === '/api/plugins')).toHaveLength(2);
});

test('a failed read is kept as the reason and told once; a later one clears it', async () => {
  pluginsStatus = 500;
  await loadPlugins();
  expect(usePanel.getState().pluginsError).toBe('读不出来');
  expect(usePanel.getState().toast?.msg).toBe('读取插件失败：读不出来');
  expect(usePanel.getState().plugins).toBeNull();
  pluginsStatus = 200;
  await loadPlugins();
  expect(usePanel.getState().pluginsError).toBeNull();
  expect(usePanel.getState().plugins).not.toBeNull();
});

test('the machines load; a burst of changes is one request after 300 ms', async () => {
  await loadMachines();
  expect(usePanel.getState().machines).toHaveLength(1);
  reqs = [];
  loadMachinesSoon();
  loadMachinesSoon();
  loadMachinesSoon();
  expect(reqs).toEqual([]);
  await vi.advanceTimersByTimeAsync(299);
  expect(reqs).toEqual([]);
  await vi.advanceTimersByTimeAsync(2);
  expect(reqs).toEqual(['/api/plugins/machines']);
  markPluginsStale();
});

test('a stale empty snapshot cannot replace a newer list of held machines', async () => {
  let release!: (value: Response) => void;
  const slow = new Promise<Response>((resolve) => { release = resolve; });
  vi.mocked(fetch).mockReturnValueOnce(slow);
  const earlier = loadMachines();
  await loadMachines({ again: true });
  release(Response.json({ machines: [] }));
  await earlier;
  expect(usePanel.getState().machines).toEqual(machinesAnswer);
});

test('an instance event changes one deployment; a machine that is not known asks for the list again', async () => {
  usePanel.setState({ machines: [machine({ instances: [inst({ plugin: 'p1', phase: 'deploying' })] })] });
  onInstanceEvent({ account: 'a', session: 's1', plugin: 'p1', state: inst({ plugin: 'p1', phase: 'ready', ready_at: Date.now() }) });
  expect(usePanel.getState().machines?.[0]?.instances[0]?.phase).toBe('ready');
  expect(usePanel.getState().toast?.msg).toBe('s1 上的「插件一」已就绪');
  onInstanceEvent({ account: 'a', session: 's1', plugin: 'p1', state: null });
  expect(usePanel.getState().machines?.[0]?.instances).toEqual([]);
  reqs = [];
  onInstanceEvent({ account: 'a', session: 'unknown', plugin: 'p1', state: null });
  await vi.advanceTimersByTimeAsync(400);
  expect(reqs).toEqual(['/api/plugins/machines']);
});

test('an agent event sets the agent of the machine', () => {
  usePanel.setState({ machines: [machine({ instances: [inst()] })] });
  onAgentEvent({ account: 'a', session: 's1', agent: { connected: false, installing: true, version: null, outdated: false } });
  const m = usePanel.getState().machines?.[0];
  expect(m?.agent.installing).toBe(true);
  expect(m?.instances[0]?.connected).toBe(false);
});

test('the machine is current while the stream is up, nothing is due, and its memory follows the probe', () => {
  usePanel.setState({ machines: [machine({ vram_gb: 15, vram_source: 'table' })], stream: 'open' });
  expect(machineCurrent('a', 's1')).toBe(true);
  expect(machineCurrent('a', 'nope')).toBe(false);
  usePanel.setState({ stream: 'reconnecting' });
  expect(machineCurrent('a', 's1')).toBe(false);
  usePanel.setState({ stream: 'open' });
  // the probe measures 40 GB but the machine's figure is a table's: not current
  usePanel.setState({ probe: { a: { machines: [{ session: 's1', samples: [{ ts: 1, gpus: [{ mem_used: 1, mem_total: 40960 }] }] }] } } });
  expect(machineCurrent('a', 's1')).toBe(false);
  usePanel.setState({ machines: [machine({ vram_gb: 40, vram_source: 'probe' })] });
  expect(machineCurrent('a', 's1')).toBe(true);
  // a probe that has nothing, and a machine that says its figure is measured: not current either
  usePanel.setState({ probe: {} });
  expect(machineCurrent('a', 's1')).toBe(false);
});

test('a load that is due or on its way makes the machine not current', async () => {
  usePanel.setState({ machines: [machine()], stream: 'open' });
  loadMachinesSoon();
  expect(machineCurrent('a', 's1')).toBe(false);
  await vi.advanceTimersByTimeAsync(400);
  expect(machineCurrent('a', 's1')).toBe(true);
});

test('the deploy dialog opens on the machine\'s current view, with the plugins that are not there yet; a gone machine is refused', async () => {
  usePanel.setState({
    machines: [machine({ instances: [inst({ plugin: 'a' })] })],
    plugins: { plugins: [plugin({ id: 'a' }), plugin({ id: 'b', name: 'B' }), plugin({ id: 'c', enabled: false })] },
    stream: 'open',
  });
  const done = openDeployDialog('a', 's1', 'b');
  await vi.advanceTimersByTimeAsync(0);
  const [d] = usePluginDialogs.getState().list;
  expect(d?.kind).toBe('deploy');
  if (d?.kind !== 'deploy') return;
  expect(d.candidates.map((p) => p.id)).toEqual(['b']);
  expect(d.preselect).toBe('b');
  expect(d.anyEnabled).toBe(true);
  d.resolve();
  closePluginDialog(d.id);
  await done;
  machinesAnswer = [];
  usePanel.setState({ machines: [] });
  await expect(openDeployDialog('a', 'gone')).rejects.toThrow('gone 已经不在面板上了');
});

test('a machine that turns up while the page is open gets a notice, once; one held at the start gets none; a released one loses its', () => {
  usePanel.setState({ accounts: [acc('a'), acc('b', '工作号')], machines: [], statusLoaded: false });
  usePanel.setState({ statuses: { a: { phase: 'holding', grabbing: 0, machines: [held('m1')] } }, statusLoaded: true });
  expect(usePanel.getState().grabNotices).toEqual([]);
  usePanel.setState({ statuses: { a: { phase: 'holding', grabbing: 0, machines: [held('m1'), held('m2', 'TPU v6e1')] }, b: { phase: 'holding', grabbing: 0, machines: [held('w1')] } } });
  expect(usePanel.getState().grabNotices.map((n) => [n.key, n.label, n.tag])).toEqual([['a/m2', 'TPU v6e1', 'a'], ['b/w1', 'GPU T4', '工作号']]);
  onHeldChange();
  expect(usePanel.getState().grabNotices).toHaveLength(2);
  dismissNotice('a/m2');
  usePanel.setState({ statuses: { a: { phase: 'holding', grabbing: 0, machines: [held('m1'), held('m2')] }, b: { phase: 'idle', grabbing: 0, machines: [] } } });
  expect(usePanel.getState().grabNotices).toEqual([]);
});

test('the status that comes before the accounts is no news: what it holds is not noticed when the accounts arrive', () => {
  usePanel.setState({ accounts: null, statuses: { a: { phase: 'holding', grabbing: 0, machines: [held('m1')] } }, statusLoaded: true });
  expect(usePanel.getState().grabNotices).toEqual([]);
  usePanel.setState({ accounts: [acc('a'), acc('b')] });
  usePanel.setState({ statuses: { a: { phase: 'holding', grabbing: 0, machines: [held('m1')] } } });
  expect(usePanel.getState().grabNotices).toEqual([]);
  usePanel.setState({ statuses: { a: { phase: 'holding', grabbing: 0, machines: [held('m1'), held('m2')] } } });
  expect(usePanel.getState().grabNotices.map((n) => n.key)).toEqual(['a/m2']);
});
