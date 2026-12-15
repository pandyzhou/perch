import { expect, test } from 'vitest';
import { applyAgent, applyInstance, instanceToast, NO_AGENT } from './instances';
import { inst, machine } from './fixtures.test-util';

const m1 = machine({ session: 's1', instances: [inst({ plugin: 'b', phase: 'deploying' })] });
const m2 = machine({ session: 's2' });

test('an instance event replaces a deployment, adds one in the panel\'s order, and removes one with no state', () => {
  const replaced = applyInstance([m1, m2], { account: 'a', session: 's1', plugin: 'b', state: inst({ plugin: 'b', phase: 'ready' }) });
  expect(replaced?.[0]?.instances.map((i) => i.phase)).toEqual(['ready']);
  expect(replaced?.[1]).toBe(m2);
  const added = applyInstance([m1], { account: 'a', session: 's1', plugin: 'a', state: inst({ plugin: 'a' }) });
  expect(added?.[0]?.instances.map((i) => i.plugin)).toEqual(['a', 'b']);
  const removed = applyInstance([m1], { account: 'a', session: 's1', plugin: 'b', state: null });
  expect(removed?.[0]?.instances).toEqual([]);
  expect(m1.instances).toHaveLength(1);
});

test('a machine the page does not know is a reason to load the list again', () => {
  expect(applyInstance([m1], { account: 'a', session: 'nope', plugin: 'b', state: null })).toBeNull();
  expect(applyAgent([m1], { account: 'x', session: 's1', agent: NO_AGENT })).toBeNull();
});

test('an agent event sets the agent and the reach of every deployment; no agent takes the deployments away', () => {
  const agent = { connected: false, installing: true, version: null, outdated: false };
  const away = applyAgent([m1], { account: 'a', session: 's1', agent });
  expect(away?.[0]?.agent).toEqual(agent);
  expect(away?.[0]?.instances.map((i) => i.connected)).toEqual([false]);
  const forgotten = applyAgent([m1], { account: 'a', session: 's1', agent: null });
  expect(forgotten?.[0]?.agent).toEqual(NO_AGENT);
  expect(forgotten?.[0]?.instances).toEqual([]);
});

test('a deployment that just got ready is told once, a failure of one that deployed too', () => {
  const now = 100000;
  const dep = inst({ phase: 'deploying' });
  const ready = inst({ phase: 'ready', ready_at: now - 1000 });
  expect(instanceToast(dep, ready, 's1', now)).toEqual({ msg: 's1 上的「插件一」已就绪', type: 'success' });
  expect(instanceToast(null, ready, 's1', now)).toMatchObject({ type: 'success' });
  // already ready: no second note
  expect(instanceToast(ready, ready, 's1', now)).toBeNull();
  // ready long ago (the page just opened): not news
  expect(instanceToast(dep, inst({ phase: 'ready', ready_at: now - 61000 }), 's1', now)).toBeNull();
  // ready but the agent is away
  expect(instanceToast(dep, inst({ phase: 'ready', connected: false, ready_at: now }), 's1', now)).toBeNull();
  expect(instanceToast(dep, inst({ phase: 'failed' }), 's1', now)).toEqual({ msg: 's1 上的「插件一」部署失败', type: 'error' });
  expect(instanceToast(null, inst({ phase: 'failed' }), 's1', now)).toBeNull();
  expect(instanceToast(dep, null, 's1', now)).toBeNull();
});
