// The installed plugins and the held machines with their deployments: loading them, keeping them up to date with
// the events (static/app.js: loadPlugins, loadMachines, machineCurrent, followHeldMachines, onInstanceEvent,
// onAgentEvent). No polling: an event says what changed.
import { api } from '../api/client';
import type { AgentEvent, InstanceEvent, PluginMachine, PluginsView } from '../api/types';
import { errorText } from '../lib/errors';
import { applyAgent, applyInstance, instanceToast } from '../lib/instances';
import { allMachines, machineKey } from '../lib/machines';
import { instanceOf, machineOf } from '../lib/plugins';
import { notifyWorkspace } from '../lib/pluginUi';
import { lastSample } from '../lib/probe';
import { toast, usePanel } from './panel';

/**
 * Changes heard of since the page started (events, the page's own changes, a reconnect): a load sent before the last one
 * may be out of date, one sent after it answers for every caller (one request).
 */
let pluginsAsk = 0;
let pluginsFlight: { ask: number; promise: Promise<void> } | null = null;
let machinesAsk = 0;
let machinesFlight: { ask: number; promise: Promise<void> } | null = null;
let pluginsTimer: ReturnType<typeof setTimeout> | undefined;
let machinesTimer: ReturnType<typeof setTimeout> | undefined;

/** The plugins could not be read: the 插件 page says so (until they can be), and a plugin's page asked for stops waiting. */
function pluginsFailed(e: unknown): void {
  const message = errorText(e);
  usePanel.setState({ pluginsError: message });
  toast(`读取插件失败：${message}`, 'error');
}

/** The installed plugins; `again`: a new request even with one on its way (after a change of the page's own). Never rejects. */
export function loadPlugins({ again = false }: { again?: boolean } = {}): Promise<void> {
  if (!again && pluginsFlight && pluginsFlight.ask === pluginsAsk) return pluginsFlight.promise;
  const flight = { ask: pluginsAsk, promise: Promise.resolve() };
  flight.promise = (async () => {
    try {
      const plugins = await api<PluginsView>('GET', '/api/plugins');
      usePanel.setState({ plugins, pluginsError: null });
    } catch (e) {
      pluginsFailed(e);
    } finally {
      if (pluginsFlight === flight) pluginsFlight = null;
    }
  })();
  pluginsFlight = flight;
  return flight.promise;
}

/** The plugins changed (an event, an install, a switch): load them again in a moment (200 ms, one request for a burst). */
export function loadPluginsSoon(): void {
  pluginsAsk += 1;
  clearTimeout(pluginsTimer);
  pluginsTimer = setTimeout(() => { pluginsTimer = undefined; void loadPlugins(); }, 200);
}

/** The held machines with their agents and deployments; `again`: a new request even with one on its way. Rejects when the request fails. */
export function loadMachines({ again = false }: { again?: boolean } = {}): Promise<void> {
  if (!again && machinesFlight && machinesFlight.ask === machinesAsk) return machinesFlight.promise;
  const flight = { ask: machinesAsk, promise: Promise.resolve() };
  flight.promise = (async () => {
    try {
      const r = await api<{ machines: PluginMachine[] }>('GET', '/api/plugins/machines');
      // A late snapshot must not retire jobs on a machine a newer request already saw.
      if (machinesFlight !== flight || flight.ask !== machinesAsk) return;
      usePanel.setState({ machines: r.machines });
    } finally {
      if (machinesFlight === flight) machinesFlight = null;
    }
  })();
  machinesFlight = flight;
  return flight.promise;
}

export function loadMachinesSoon(): void {
  machinesAsk += 1;
  clearTimeout(machinesTimer);
  machinesTimer = setTimeout(() => { machinesTimer = undefined; void loadMachines().catch(() => undefined); }, 300);
}

/** The stream (re)connected: a load sent before this moment cannot stand in for the ones after it. */
export function markPluginsStale(): void {
  pluginsAsk += 1;
  machinesAsk += 1;
}

/** `plugins` event: plugins, their settings or the tokens changed; the machines' variants may follow. */
export function onPluginsEvent(): void {
  loadPluginsSoon();
  loadMachinesSoon();
}

/**
 * Whether the page has a held machine as the panel would tell it now: the stream is up, no reload is due or on its way, and
 * its GPU memory already follows its probe, the one part of GET /api/plugins/machines that no event of its own brings.
 */
export function machineCurrent(account: string, session: string): boolean {
  const s = usePanel.getState();
  const m = machineOf(s.machines, account, session);
  if (!m || s.stream !== 'open' || machinesTimer !== undefined || machinesFlight) return false;
  const g = lastSample(s.probe[account], session)?.gpus?.[0];
  if (g && g.mem_total && g.mem_total > 0) return m.vram_source === 'probe' && m.vram_gb === Math.round((g.mem_total / 1024) * 10) / 10;
  return m.vram_source !== 'probe';
}

/** A machine was grabbed or let go: the panel's view of the machines (VRAM, variants) is asked for again. */
export function followHeldMachines(): void {
  const s = usePanel.getState();
  // before the first status the page does not know what is held yet
  if (!s.machines || !s.statusLoaded) return;
  const held = allMachines(s.accounts, s.statuses).map((m) => machineKey(m.account, m.name)).sort().join('|');
  const known = s.machines.map((m) => machineKey(m.account, m.session)).sort().join('|');
  if (held !== known) loadMachinesSoon();
}

/** An `instance` event: one deployment changed, or it went away (stopped, machine forgotten). */
export function onInstanceEvent(e: InstanceEvent): void {
  const s = usePanel.getState();
  const next = s.machines ? applyInstance(s.machines, e) : null;
  if (!next) {
    loadMachinesSoon();
    return;
  }
  const was = instanceOf(machineOf(s.machines, e.account, e.session), e.plugin);
  const i = e.state;
  if (i?.comfy_workflow && i.url && i.phase === 'ready' && i.connected &&
      (was?.phase !== 'ready' || !was.connected || was.started_at !== i.started_at || was.comfy_workflow !== i.comfy_workflow)) {
    notifyWorkspace(i.url);
  }
  usePanel.setState({ machines: next });
  const note = instanceToast(was, e.state, e.session, Date.now());
  if (note) toast(note.msg, note.type);
}

/** An `agent` event: a machine's agent connected, went away, is being started or was forgotten. */
export function onAgentEvent(e: AgentEvent): void {
  const s = usePanel.getState();
  const next = s.machines ? applyAgent(s.machines, e) : null;
  if (!next) {
    loadMachinesSoon();
    return;
  }
  usePanel.setState({ machines: next });
}
