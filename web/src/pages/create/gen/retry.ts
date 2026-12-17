import type { ComfyJob } from '../../../lib/comfy/types';
import { FILE_INPUTS, modeInputs, modeOf, requiredFailure, resolveValues, type PageSpec, type PageView, type Rec } from '../../../lib/page';
import { clone, isObj } from '../../../lib/page/util';

type Input = { mode: string; values: Rec };

/** Older tabs saved only the plugin metadata, so use the same decoder as 复用参数 for those jobs. */
export async function retryInput(
  spec: PageSpec, job: ComfyJob, page: PageView, fromParams: (meta: Rec) => Promise<Input | null>,
): Promise<Input> {
  const saved = job.retryValues ?? job.meta['form'];
  const original = isObj(saved) ? { mode: job.mode ?? job.meta['mode'], values: saved } : await fromParams(job.meta);
  if (!original || typeof original.mode !== 'string' || !modeOf(spec, original.mode)) throw new Error('无法读取原任务的生成参数');
  const { mode } = original;
  // fromParams returns editable form fields. Snapshots and the generic meta.form are already resolved.
  const values = isObj(saved) ? clone(saved) : resolveValues(spec, mode, original.values, page, { dry: true });
  for (const input of modeInputs(spec, mode)) {
    const key = String(input.id);
    if (input.type === 'count') values[key] = 1;
    if (input.type === 'seed') {
      const seed = original.values[key];
      const fixed = isObj(seed) ? seed.value : seed;
      if (typeof fixed !== 'number' || !Number.isFinite(fixed)) throw new Error('原任务没有保存种子，请手动生成');
      values[key] = fixed;
    }
  }
  const form = { ...values };
  for (const input of modeInputs(spec, mode)) {
    const key = String(input.id);
    const items = values[key];
    if (FILE_INPUTS.includes(String(input.type)) && Array.isArray(items)) {
      form[key] = items.map((it: unknown) => typeof it === 'string' ? { name: it } : it);
    }
  }
  const failure = requiredFailure(spec, mode, form, page);
  if (failure) throw new Error(failure.message);
  return { mode, values };
}

/** Ensure the new machine has each original input, using the panel's upload if it hasn't synced yet. */
export async function restoreFiles(spec: PageSpec, mode: string, values: Rec, prepare: (name: string) => Promise<string>): Promise<void> {
  for (const input of modeInputs(spec, mode)) {
    if (!FILE_INPUTS.includes(String(input.type))) continue;
    const files = values[String(input.id)];
    if (!Array.isArray(files)) continue;
    for (const [index, item] of files.entries()) {
      const name = isObj(item) ? item.name : item;
      if (typeof name !== 'string' || !name) throw new Error('原任务缺少输入文件名');
      try {
        const uploaded = await prepare(name);
        files[index] = isObj(item) ? { ...item, name: uploaded } : uploaded;
      } catch (e) {
        throw new Error(`无法恢复「${name}」，请检查素材库中的原文件和机器连接`, { cause: e });
      }
    }
  }
}
