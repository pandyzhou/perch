import { expect, test } from 'vitest';
import { JOBS_MAX, afterClear, endJob, followJob, isOpen, jobsKey, parseJobs } from './jobs';
import type { HttpJob } from './types';

const job = (over: Partial<HttpJob> = {}): HttpJob => ({
  id: 'h_1',
  machine: 'default/m1',
  mode: 'speak',
  number: null,
  at: 1,
  status: 'queued',
  meta: {},
  labels: {},
  outputs: {},
  files: [],
  texts: {},
  ctx: { index: 0, count: 1, stamp: '', prefix: '' },
  ...over,
});

test('the key and the limit are the old ones', () => {
  expect(jobsKey('tts')).toBe('cg-page:tts:jobs');
  expect(JOBS_MAX).toBe(60);
});

test('stored jobs: records without an id or a machine go, the lists are made', () => {
  const text = JSON.stringify([
    { id: 'a', machine: 'x/y', files: [{ filename: 'f.wav' }, { nope: 1 }, 'x'], texts: 5 },
    { id: '', machine: 'x/y' },
    { id: 'b' },
    null,
    'x',
  ]);
  const l = parseJobs(text);
  expect(l.map((j) => j.id)).toEqual(['a']);
  expect(l[0]).toMatchObject({ files: [{ filename: 'f.wav' }], texts: {}, labels: {}, meta: {} });
  expect(parseJobs(null)).toEqual([]);
  expect(parseJobs('{bad')).toEqual([]);
  expect(parseJobs('{"a":1}')).toEqual([]);
});

test('ending a job: status, error only when given, the time, nothing to poll or cancel', () => {
  const j = job({ status: 'running', poll: { method: 'GET', path: '/a' }, cancel: { method: 'POST', path: '/b' } });
  endJob(j, 'done', undefined, 99);
  expect(j).toMatchObject({ status: 'done', ended: 99, poll: null, cancel: null });
  expect('error' in j).toBe(false);
  endJob(j, 'error', 'boom', 100);
  expect(j).toMatchObject({ status: 'error', error: 'boom', ended: 100 });
});

test('following: queued while something is ahead, running (and started once) otherwise', () => {
  const j = job();
  const poll = { method: 'GET', path: '/jobs/1', after_ms: 1000 };
  expect(followJob(j, { poll, cancel: null, queue: 2 }, { progress: { label: '排队中' } }, 10)).toBe(false);
  expect(j).toMatchObject({ status: 'queued', queue: 2, stage: '排队中', value: 0, max: 0 });
  expect(j.started).toBeUndefined();
  expect(followJob(j, { poll, cancel: null, queue: 0 }, { progress: { label: '合成', value: '30', max: 100 } }, 20)).toBe(true);
  expect(j).toMatchObject({ status: 'running', stage: '合成', value: 30, max: 100, started: 20 });
  expect(followJob(j, { poll, cancel: null, queue: 0 }, {}, 30)).toBe(false);
  expect(j.started).toBe(20);
  expect(j.stage).toBe('合成'); // no label: the stage stays
  expect(j.value).toBe(0);
});

test('the order of the members is the old one (the record is stored as JSON)', () => {
  const j = job();
  followJob(j, { poll: { method: 'GET', path: '/a' }, cancel: null, queue: 0 }, {}, 5);
  endJob(j, 'done', undefined, 6);
  expect(Object.keys(j).slice(12)).toEqual(['poll', 'cancel', 'queue', 'started', 'stage', 'value', 'max', 'ended']);
});

test('clearing keeps the open jobs and the other machines\' jobs', () => {
  const a = job({ id: 'a', status: 'done' });
  const b = job({ id: 'b', status: 'running' });
  const c = job({ id: 'c', status: 'done', machine: 'other/m' });
  expect(afterClear([a, b, c], 'default/m1').map((j) => j.id)).toEqual(['b', 'c']);
  expect(isOpen(a)).toBe(false);
  expect(isOpen(b)).toBe(true);
});
