// What the store keeps of the monitoring probe: each account's view (GET /api/accounts/<id>/probe), kept by the
// `probe` and `probe_state` events. The live GPU memory of the 插件 and 状态 pages reads it (the 状态 page's
// monitor, not moved yet, will too).
import { api } from '../api/client';
import type { ProbeEvent, ProbeStateEvent, ProbeView } from '../api/types';
import { addSample, replaceProbeState } from '../lib/probe';
import { accApi } from './accounts';
import { usePanel } from './panel';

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
