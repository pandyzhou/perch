// What a message on ComfyUI's WebSocket means for a job: the text frames (status, execution_start, executing, progress,
// executed, execution_success, execution_error, execution_interrupted) and the binary preview frame. Ported from `onMessage`,
// `labelOf`, `apply` and `onBinary` of static/runners.js; the runner does what a result says.
import { isObj, num } from '../http/files';
import type { Obj } from '../http/types';
import { errText } from './errors';
import type { ComfyJob } from './types';

/** Prompt ids ComfyUI reported before this tab knew them, and messages kept per id. */
export const EARLY_IDS = 50;
export const EARLY_MSGS = 300;

/** The prompts the service still has to run, from a `status` message: null when it says none. */
export function queueRemaining(m: Obj): number | null {
  const d = isObj(m['data']) ? m['data'] : {};
  const info = isObj(d['status']) ? d['status']['exec_info'] : null;
  return isObj(info) && Number.isFinite(info['queue_remaining']) ? (info['queue_remaining'] as number) : null;
}

/** The prompt a message is about, '' when it names none (a `status`, a message of a newer kind without one). */
export function promptIdOf(m: Obj): string {
  const d = isObj(m['data']) ? m['data'] : {};
  return typeof d['prompt_id'] === 'string' ? d['prompt_id'] : '';
}

/** What the progress says for a node: the job's label of the node, or of the node it is displayed as ('' when none). */
export function labelOf(job: ComfyJob, d: Obj): unknown {
  const l = isObj(job.labels) ? job.labels : {};
  return (d['node'] != null && l[d['node'] as string]) || (d['display_node'] != null && l[d['display_node'] as string]) || '';
}

/** What the runner does after the job took a message (the job's members are set already for the progress kinds). */
export type Applied =
  | { action: 'skip' }
  | { action: 'finish' }
  | { action: 'change'; full: boolean; take?: { node: unknown; display: unknown; output: unknown }; end?: { status: 'error' | 'cancelled'; error?: string } };

/**
 * A message of the job's prompt: the progress kinds are applied to the job here (status, start time, stage, value, max), the
 * kinds that need the runner say so (`finish`, `end`, `take`). A kind that is not known is skipped.
 */
export function applyMessage(job: ComfyJob, m: Obj, t: number): Applied {
  const d = isObj(m['data']) ? m['data'] : {};
  switch (m['type']) {
    case 'execution_start':
      Object.assign(job, { status: 'running', started: t, stage: '准备', value: 0, max: 0 });
      return { action: 'change', full: true };
    case 'executing': {
      // older servers end a prompt this way; newer ones send it after success, error and interrupt too
      if (d['node'] == null) return { action: 'finish' };
      const full = job.status !== 'running';
      Object.assign(job, { status: 'running', stage: labelOf(job, d) || job.stage, value: 0, max: 0 });
      return { action: 'change', full };
    }
    case 'progress': {
      const full = job.status !== 'running';
      Object.assign(job, { status: 'running', stage: labelOf(job, d) || job.stage, value: num(d['value']), max: num(d['max']) });
      return { action: 'change', full };
    }
    case 'executed':
      return { action: 'change', full: true, take: { node: d['node'], display: d['display_node'], output: d['output'] } };
    case 'execution_success':
      return { action: 'finish' };
    case 'execution_error':
      return { action: 'change', full: true, end: { status: 'error', error: errText(d) || '出错了' } };
    case 'execution_interrupted':
      return { action: 'change', full: true, end: { status: 'cancelled' } };
    default:
      return { action: 'skip' };
  }
}

/** A preview picture of a binary frame: event type 1, the format (2: PNG, else JPEG) and the picture after 8 bytes. */
export function previewOf(buf: unknown): { type: string; bytes: ArrayBuffer } | null {
  if (Object.prototype.toString.call(buf) !== '[object ArrayBuffer]' || (buf as ArrayBuffer).byteLength < 9) return null;
  const b = buf as ArrayBuffer;
  const dv = new DataView(b);
  if (dv.getUint32(0) !== 1) return null; // 1 = a preview picture
  return { type: dv.getUint32(4) === 2 ? 'image/png' : 'image/jpeg', bytes: b.slice(8) };
}
