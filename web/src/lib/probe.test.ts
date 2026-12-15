import { expect, test } from 'vitest';
import type { ProbeView } from '../api/types';
import { addSample, liveVram, replaceProbeState, SAMPLE_KEEP } from './probe';

const sample = (ts: number, used = 39000, total = 40960) => ({ ts, gpus: [{ mem_used: used, mem_total: total }] });
const view = (...samples: ReturnType<typeof sample>[]): ProbeView => ({ interval_secs: 15, machines: [{ session: 's', installed_at: 1, samples }] });

test('the live memory is the newest sample, in GB', () => {
  expect(liveVram(view(sample(1000), sample(2000, 20480, 40960)), 's', 3000)).toEqual({ used: 20, total: 40 });
});

test('no probe, no machine, no samples, no GPU: nothing', () => {
  expect(liveVram(undefined, 's', 0)).toBeNull();
  expect(liveVram(view(sample(1)), 'other', 0)).toBeNull();
  expect(liveVram(view(), 's', 0)).toBeNull();
  expect(liveVram({ machines: [{ session: 's', samples: [{ ts: 1, gpus: [] }] }] }, 's', 2)).toBeNull();
  expect(liveVram({ machines: [{ session: 's', samples: [{ ts: 1, gpus: [{ mem_total: 1 }] }] }] }, 's', 2)).toBeNull();
});

test('a total of 0 is no total', () => {
  expect(liveVram(view(sample(1, 1024, 0)), 's', 2)).toEqual({ used: 1, total: null });
});

test('a probe that went quiet says nothing: four intervals, 90 s at least', () => {
  expect(liveVram(view(sample(1000)), 's', 1000 + 90000)).not.toBeNull();
  expect(liveVram(view(sample(1000)), 's', 1000 + 90001)).toBeNull();
  const slow: ProbeView = { ...view(sample(1000)), interval_secs: 60 };
  expect(liveVram(slow, 's', 1000 + 240000)).not.toBeNull();
  expect(liveVram(slow, 's', 1000 + 240001)).toBeNull();
});

test('a sample joins its machine; an unknown machine or account takes nothing', () => {
  const probe = { a: view(sample(1)) };
  const next = addSample(probe, { account: 'a', session: 's', sample: sample(2) });
  expect(next['a']?.machines[0]?.samples).toHaveLength(2);
  expect(probe['a']?.machines[0]?.samples).toHaveLength(1);
  expect(addSample(probe, { account: 'a', session: 'x', sample: sample(2) })).toBe(probe);
  expect(addSample(probe, { account: 'b', session: 's', sample: sample(2) })).toBe(probe);
  // the session may come with the sample
  expect(addSample(probe, { account: 'a', sample: { ...sample(3), session: 's' } })['a']?.machines[0]?.samples).toHaveLength(2);
});

test('a machine keeps its last 360 samples', () => {
  let probe: Record<string, ProbeView> = { a: view() };
  for (let i = 0; i < SAMPLE_KEEP + 5; i++) probe = addSample(probe, { account: 'a', session: 's', sample: sample(i) });
  const kept = probe['a']?.machines[0]?.samples ?? [];
  expect(kept).toHaveLength(SAMPLE_KEEP);
  expect(kept[0]?.ts).toBe(5);
});

test('a new probe state keeps the samples of a machine that stays (same install), not of one that was installed again', () => {
  const probe = { a: view(sample(1), sample(2)) };
  const same = replaceProbeState(probe, { account: 'a', state: { machines: [{ session: 's', installed_at: 1 }, { session: 't', installed_at: 5 }] } });
  expect(same['a']?.machines[0]?.samples).toHaveLength(2);
  expect(same['a']?.machines[1]?.samples).toEqual([]);
  const again = replaceProbeState(probe, { account: 'a', state: { machines: [{ session: 's', installed_at: 9 }] } });
  expect(again['a']?.machines[0]?.samples).toEqual([]);
  expect(replaceProbeState({}, { account: 'z', state: { machines: [] } })['z']?.machines).toEqual([]);
});
