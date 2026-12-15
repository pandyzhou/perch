// What the monitoring probe says about a machine now (static/app.js: liveVram, the probe events).
import type { ProbeEvent, ProbeSample, ProbeStateEvent, ProbeView } from '../api/types';

/** The newest sample the probe keeps for a machine, or null. */
export function lastSample(v: ProbeView | undefined, session: string): ProbeSample | null {
  const m = v?.machines.find((x) => x.session === session);
  const samples = m?.samples;
  return samples && samples.length ? (samples[samples.length - 1] ?? null) : null;
}

/**
 * The GPU memory in use on a machine now, from its monitoring probe: { used, total } in GB, or null while the probe
 * reports nothing (not installed, no GPU, or silent for a while: four intervals, 90 s at least).
 */
export function liveVram(v: ProbeView | undefined, session: string, now: number): { used: number; total: number | null } | null {
  const last = lastSample(v, session);
  const g = last?.gpus?.[0];
  if (!g || g.mem_used == null) return null;
  const fresh = Math.max(90000, (v?.interval_secs || 15) * 4000);
  if (last?.ts && now - last.ts > fresh) return null;
  return { used: g.mem_used / 1024, total: g.mem_total ? g.mem_total / 1024 : null };
}

/** How many samples a machine keeps. */
export const SAMPLE_KEEP = 360;

/** The `probe` event: the sample joins its machine's samples (a machine the probe does not know takes nothing: same object back). */
export function addSample(probe: Readonly<Record<string, ProbeView>>, e: ProbeEvent): Record<string, ProbeView> {
  const v = probe[e.account];
  const session = e.session || e.sample.session;
  const m = v?.machines.find((x) => x.session === session);
  if (!v || !m) return probe as Record<string, ProbeView>;
  const machines = v.machines.map((x) => (x === m ? { ...x, samples: (x.samples ?? []).concat(e.sample).slice(-SAMPLE_KEEP) } : x));
  return { ...probe, [e.account]: { ...v, machines } };
}

/** The `probe_state` event: the account's new view; a machine that stays (same session and install) keeps its samples. */
export function replaceProbeState(probe: Readonly<Record<string, ProbeView>>, e: ProbeStateEvent): Record<string, ProbeView> {
  const prev = probe[e.account];
  const machines = e.state.machines.map((m) => {
    const old = prev?.machines.find((x) => x.session === m.session && x.installed_at === m.installed_at);
    return { ...m, samples: old ? (old.samples ?? []) : [] };
  });
  return { ...probe, [e.account]: { ...e.state, machines } };
}
