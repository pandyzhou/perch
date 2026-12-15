// The job records of the http runner: what is read back from sessionStorage, the limit of 60, and the transitions a job goes
// through (ended, following), ported from `httpRunner` of static/runners.js. The members are set in the old order: the
// record is stored as JSON and the old and the new front end share the browser's storage.
import { isObj, num } from './files';
import type { Following } from './request';
import type { HttpJob, JobStatus, Obj } from './types';

/** Jobs kept in this tab. */
export const JOBS_MAX = 60;

/** The key of a plugin's jobs in sessionStorage. */
export const jobsKey = (plugin: string): string => `cg-page:${plugin}:jobs`;

/** The jobs as stored: a record needs an id and a machine; its lists and objects are made when missing. A text that is not a list is no jobs. */
export function parseJobs(text: string | null): HttpJob[] {
  let saved: unknown;
  try {
    saved = JSON.parse(text || '[]');
  } catch {
    saved = null;
  }
  const list = (Array.isArray(saved) ? saved : []).filter(
    (j): j is HttpJob => isObj(j) && typeof j['id'] === 'string' && !!j['id'] && typeof j['machine'] === 'string' && !!j['machine'],
  );
  list.forEach((j) => {
    const r = j as unknown as Obj;
    j.files = Array.isArray(r['files']) ? (r['files'] as unknown[]).filter((f): f is HttpJob['files'][number] => isObj(f) && typeof f['filename'] === 'string') : [];
    if (!isObj(r['texts'])) j.texts = {};
    if (!isObj(r['labels'])) j.labels = {};
    if (!isObj(r['meta'])) j.meta = {};
  });
  return list;
}

/** A job that is queued or running. */
export const isOpen = (j: { status: JobStatus }): boolean => j.status === 'queued' || j.status === 'running';

/** The job is over: its status, the error when there is one, the time; nothing to poll or cancel any more. */
export function endJob(job: HttpJob, status: JobStatus, error: string | undefined, now: number): void {
  job.status = status;
  if (error !== undefined) job.error = error;
  job.ended = now;
  job.poll = null;
  job.cancel = null;
}

/**
 * A `{done: false}` result is taken: the poll and cancel requests, the queue, the status (queued while something is ahead),
 * the start and the progress. True when the status changed.
 */
export function followJob(job: HttpJob, f: Following, r: Obj, now: number): boolean {
  const was = job.status;
  job.poll = f.poll;
  job.cancel = f.cancel;
  job.queue = f.queue;
  job.status = f.queue > 0 ? 'queued' : 'running';
  if (job.status === 'running' && !job.started) job.started = now;
  const pg = isObj(r['progress']) ? r['progress'] : {};
  job.stage = typeof pg['label'] === 'string' ? pg['label'] : job.stage || '';
  job.value = num(pg['value']);
  job.max = num(pg['max']);
  return was !== job.status;
}

/** The jobs that stay after 清空: those of another machine and the open ones of this one. */
export const afterClear = (jobs: HttpJob[], machine: string): HttpJob[] => jobs.filter((j) => j.machine !== machine || isOpen(j));
