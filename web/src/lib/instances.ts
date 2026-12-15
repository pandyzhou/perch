// What the `instance` and `agent` events do to the list of machines (static/app.js: onInstanceEvent, onAgentEvent).
import type { AgentEvent, AgentView, Instance, InstanceEvent, PluginMachine } from '../api/types';

/** The agent a machine has once the panel forgot it. */
export const NO_AGENT: AgentView = { connected: false, installing: false, version: null, outdated: false };

/**
 * An `instance` event: the deployment is replaced, added (the panel's order: by plugin id) or, with no state, removed.
 * Null for a machine the page does not know (the list is asked for again).
 */
export function applyInstance(machines: readonly PluginMachine[], e: InstanceEvent): PluginMachine[] | null {
  if (!machines.some((m) => m.account === e.account && m.session === e.session)) return null;
  return machines.map((m) => {
    if (m.account !== e.account || m.session !== e.session) return m;
    let instances = m.instances.filter((i) => i.plugin !== e.plugin);
    if (e.state) {
      const at = m.instances.findIndex((i) => i.plugin === e.plugin);
      if (at >= 0) instances = m.instances.map((i, k) => (k === at ? (e.state as Instance) : i));
      else instances = [...instances, e.state].sort((a, b) => (a.plugin < b.plugin ? -1 : 1));
    }
    return { ...m, instances };
  });
}

/** The note after an `instance` event: a deployment that just got ready, or one that failed while it deployed. */
export function instanceToast(was: Instance | null, st: Instance | null, session: string, now: number): { msg: string; type: 'success' | 'error' } | null {
  if (!st) return null;
  const ready = (x: Instance | null): boolean => !!x && x.phase === 'ready' && x.connected;
  if (!ready(was) && ready(st) && st.ready_at && now - st.ready_at < 60000) return { msg: `${session} 上的「${st.name}」已就绪`, type: 'success' };
  if (st.phase === 'failed' && was && was.phase === 'deploying') return { msg: `${session} 上的「${st.name}」部署失败`, type: 'error' };
  return null;
}

/**
 * An `agent` event: the machine's agent, and the deployments there are reachable exactly while it is connected; with no agent
 * (the machine was forgotten) they are gone. Null for a machine the page does not know.
 */
export function applyAgent(machines: readonly PluginMachine[], e: AgentEvent): PluginMachine[] | null {
  if (!machines.some((m) => m.account === e.account && m.session === e.session)) return null;
  return machines.map((m) => {
    if (m.account !== e.account || m.session !== e.session) return m;
    const agent = e.agent ?? NO_AGENT;
    return { ...m, agent, instances: e.agent ? m.instances.map((i) => ({ ...i, connected: agent.connected })) : [] };
  });
}
