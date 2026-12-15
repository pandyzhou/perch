// What the store keeps of the monitoring probe: each account's view (GET /api/accounts/<id>/probe), kept by the
// `probe` and `probe_state` events, and the probe's settings (GET /api/probe/settings). The 状态 page's 机器监控 card and the live GPU
// memory of the 插件 and 状态 pages read them.
import { api } from '../api/client';
import type { ProbeEvent, ProbeSettings, ProbeStateEvent, ProbeView } from '../api/types';
import { errorText } from '../lib/errors';
import { adoptsOrigin } from '../lib/monitor';
import { addSample, replaceProbeState } from '../lib/probe';
import { accApi } from './accounts';
import { toast, usePanel } from './panel';

/** The probe's view of every account (an account whose answer failed keeps what it had). */
export async function loadProbe(): Promise<void> {
  const ids = (usePanel.getState().accounts ?? []).map((a) => a.id);
  const views = await Promise.all(ids.map((id) => api<ProbeView>('GET', accApi(id, '/probe')).catch(() => null)));
  const probe = { ...usePanel.getState().probe };
  ids.forEach((id, i) => { const v = views[i]; if (v) probe[id] = v; });
  usePanel.setState({ probe, probeLoaded: true });
}

export function onProbeEvent(e: ProbeEvent): void {
  const s = usePanel.getState();
  const next = addSample(s.probe, e);
  if (next !== s.probe) usePanel.setState({ probe: next });
}

export function onProbeStateEvent(e: ProbeStateEvent): void {
  usePanel.setState({ probe: replaceProbeState(usePanel.getState().probe, e) });
}

let settingsAsked = false;

/** The next login asks for the settings again. */
export function forgetProbeSettings(): void {
  settingsAsked = false;
}

/**
 * The probe's settings. The probe reports to the address the panel is opened from: a panel on https (not on this computer) whose settings have no
 * address saves the one it is opened from.
 */
export async function loadProbeSettings(): Promise<void> {
  let cfg = await api<ProbeSettings>('GET', '/api/probe/settings');
  if (typeof location !== 'undefined' && adoptsOrigin(cfg, location)) {
    try { cfg = await api<ProbeSettings>('PUT', '/api/probe/settings', { ...cfg, public_url: location.origin }); } catch { /* keep */ }
  }
  usePanel.setState({ probeCfg: cfg });
}

/**
 * The settings are asked for once per login (the old page asked when it opened and never again: a reconnecting stream only catches up on the
 * probes). A failed request is asked again at the next hello.
 */
export function loadProbeSettingsOnce(): Promise<void> {
  if (settingsAsked) return Promise.resolve();
  settingsAsked = true;
  return loadProbeSettings().catch((e: unknown) => { settingsAsked = false; throw e; });
}

/**
 * 抢到后自动安装 / 上报间隔 changed: show it at once, save the whole settings with the change, say so, and ask what the panel holds (which also
 * takes a refused change back).
 */
export async function saveProbeSettings(patch: Partial<ProbeSettings>): Promise<void> {
  const cur = usePanel.getState().probeCfg;
  if (cur) usePanel.setState({ probeCfg: { ...cur, ...patch } });
  try {
    usePanel.setState({ probeCfg: await api<ProbeSettings>('PUT', '/api/probe/settings', { ...cur, ...patch }) });
    toast('已保存', 'success');
  } catch (e) {
    toast(errorText(e), 'error');
  }
  loadProbeSettings().catch(() => undefined);
}

/** The card shows this machine (the user picked it). */
export function pickMonitored(key: string): void {
  usePanel.setState({ monSel: key });
}
