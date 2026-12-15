// The params kept with a job (a PNG's colab_grabber, a sidecar's params), ported from `promptTextOf` and `buildMeta` of
// static/runners.js.
import { isObj, prop } from './files';
import type { Obj } from './types';

/** The params stored in a PNG or a sidecar. */
export const META_MAX = 64 * 1024;

/** The prompt input's text: what the job list shows and 「复制提示词」 copies. */
export function promptTextOf(spec: Obj, values: unknown): string | undefined {
  const inputs = (spec['inputs'] || []) as unknown[];
  const input = inputs.find((i) => isObj(i) && i['prompt'] === true && i['id']) as Obj | undefined;
  const v = input && isObj(values) ? values[String(input['id'])] : undefined;
  return typeof v === 'string' ? v.trim() : undefined;
}

/** The job's own part of what `buildMeta` reads. */
export interface MetaJob {
  mode?: unknown;
  values?: unknown;
}

/** The params kept with a job: build's meta with plugin, mode and prompt added; `bug` makes the Error of a bad one. */
export function buildMeta(spec: Obj, plugin: string, given: unknown, job: MetaJob, bug: (detail: string) => Error): Obj {
  const prompt = promptTextOf(spec, job.values);
  let meta: Obj;
  if (given == null) {
    meta = { plugin, mode: job.mode, prompt, form: isObj(job.values) ? job.values : {} };
  } else {
    if (!isObj(given)) throw bug('meta 应该是一个对象');
    meta = { ...given };
    if (meta['plugin'] === undefined) meta['plugin'] = plugin;
    if (meta['mode'] === undefined) meta['mode'] = job.mode;
    if (meta['prompt'] === undefined && prompt !== undefined) meta['prompt'] = prompt;
  }
  let size: number;
  try {
    size = new TextEncoder().encode(JSON.stringify(meta)).length;
  } catch (e) {
    throw bug(`meta 不能存成 JSON：${String(prop(e, 'message'))}`);
  }
  if (size > META_MAX) throw bug(`meta 有 ${Math.ceil(size / 1024)} KB，超过了 64 KB`);
  return meta;
}
