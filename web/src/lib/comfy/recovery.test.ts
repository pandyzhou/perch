import { afterEach, expect, test, vi } from 'vitest';
import { JOBS_MAX, parseJobs } from '../http/jobs';
import { interrupted, retireMissing, retryQueue } from './recovery';
import { createComfyRunner } from './runner';
import type { ComfyJob } from './types';

const job = (id: string, status: ComfyJob['status'], machine = 'a/old'): ComfyJob => ({
  id, status, machine, mode: 't2i', number: 1, at: 100,
  meta: { prompt: id, seed: 42 }, labels: {}, outputs: {}, files: [], texts: {},
});

afterEach(() => { vi.unstubAllGlobals(); });

test('unknown machines, a deployment going away and switching machines do not retire jobs', () => {
  const jobs = [job('live', 'running'), job('next', 'queued')];
  expect(retireMissing(jobs, null, 200)).toBe(false);
  expect(retireMissing(jobs, [{ key: 'b/new' }, { key: 'a/old' }], 200)).toBe(false);
  expect(jobs.map((j) => j.status)).toEqual(['running', 'queued']);
});

test('retire only open jobs of the missing machine and remember them in submission order over a reload', () => {
  const active = { ...job('sampling', 'running'), value: 32, max: 50, stage: '采样', started: 150 };
  const waiting = job('waiting', 'queued');
  const others = [job('other', 'queued', 'b/old'), job('ok', 'done'), job('stop', 'cancelled'), job('failed', 'error'), job('restart', 'lost')];
  const before = JSON.stringify(others);
  const jobs = [waiting, active, ...others];
  expect(retireMissing(jobs, [{ key: 'b/old' }], 200)).toBe(true);
  expect(retireMissing(jobs, [{ key: 'b/old' }], 300)).toBe(false);
  expect(active).toMatchObject({ status: 'lost', lostFrom: 'running', ended: 200, meta: { seed: 42 } });
  expect(active).not.toHaveProperty('stage');
  expect(active).not.toHaveProperty('value');
  expect(active).not.toHaveProperty('max');
  expect(waiting.lostFrom).toBe('queued');
  expect(JSON.stringify(others)).toBe(before);
  expect(retryQueue(parseJobs(JSON.stringify(jobs)))).toEqual([active, waiting]);
  expect(retryQueue(jobs, waiting)).toEqual([waiting]);
  expect(retryQueue(jobs, job('other', 'queued'))).toEqual([]);
});

function makeRunner(saved: ComfyJob[]) {
  const store = new Map([['cg-page:moss:jobs', JSON.stringify(saved)]]);
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k), setItem: (k: string, v: string) => store.set(k, v) });
  return createComfyRunner({
    plugin: 'moss', spec: {}, machineKey: () => 'a/old', ready: () => false,
    preview: vi.fn(), queue: vi.fn(), jobChanged: vi.fn(), onUnauthorized: vi.fn(),
  });
}

test.each(['queue', 'history', 'cancel'])('a late %s response cannot overwrite machine loss', async (step) => {
  const runner = makeRunner([job('one', 'queued')]);
  const original = runner.jobs[0]!;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (step === 'history' && url.endsWith('/queue')) return Response.json({ queue_running: [], queue_pending: [] });
    retireMissing(runner.jobs, [], 200);
    return Response.json(step === 'history' ? { one: { outputs: {} } } : { queue_running: [[1, 'one']], queue_pending: [] });
  }));
  if (step === 'cancel') await runner.cancel(original);
  else await runner.recover();
  expect(interrupted(original)).toBe(true);
  expect(original.ended).toBe(200);
  runner.dispose();
});

test('a failed submission keeps the original, a successful one replaces exactly one job even at the limit', async () => {
  const runner = makeRunner(Array.from({ length: JOBS_MAX }, (_, i) => job(String(i), 'queued')));
  retireMissing(runner.jobs, [], 200);
  const replace = runner.jobs[0]!;
  const retry = { values: { seed: 42 }, replace };
  const built = { prompt: { '1': { class_type: 'KSampler' } } };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ prompt_id: 'new' })));
  await expect(runner.submit(built, {}, retry)).rejects.toThrow();
  expect(runner.jobs).toContain(replace);
  await runner.submit(built, {}, retry);
  expect(runner.jobs[0]).toMatchObject({ id: 'new', status: 'queued', retryValues: { seed: 42 } });
  expect(runner.jobs).not.toContain(replace);
  expect(runner.jobs.at(-1)?.id).toBe(String(JOBS_MAX - 1));
  runner.clearJobs();
  expect(retryQueue(runner.jobs)).toHaveLength(JOBS_MAX - 1);
  runner.clearJobs('interrupted');
  expect(runner.jobs.map((j) => j.id)).toEqual(['new']);
  runner.dispose();
});
