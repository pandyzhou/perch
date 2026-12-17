import type { ComfyJob } from './types';

/** A lost prompt on a released machine is distinct from missing history after a ComfyUI restart. */
export const interrupted = (job: ComfyJob): boolean =>
  job.status === 'lost' && (job.lostFrom === 'running' || job.lostFrom === 'queued');

/** Only a complete list of held machines can retire jobs, including jobs of an unselected machine. */
export function retireMissing(jobs: ComfyJob[], machines: readonly { key: string }[] | null, now: number): boolean {
  if (machines === null) return false;
  const held = new Set(machines.map((m) => m.key));
  let changed = false;
  for (const job of jobs) {
    if ((job.status !== 'running' && job.status !== 'queued') || held.has(job.machine)) continue;
    job.lostFrom = job.status;
    job.status = 'lost';
    job.ended = now;
    delete job.stage;
    delete job.value;
    delete job.max;
    delete job.queue;
    changed = true;
  }
  return changed;
}

/** The runner stores the newest first. Retry in submission order, one prompt per original record. */
export function retryQueue(jobs: ComfyJob[], one?: ComfyJob): ComfyJob[] {
  return jobs.filter((job) => interrupted(job) && (!one || job === one)).reverse();
}
