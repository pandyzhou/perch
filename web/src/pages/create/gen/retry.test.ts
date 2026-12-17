import { expect, test, vi } from 'vitest';
import type { ComfyJob } from '../../../lib/comfy/types';
import { normalizePage } from '../../../lib/page';
import { restoreFiles, retryInput } from './retry';

const spec = normalizePage({
  modes: [{ id: 'edit' }], inputs: [
    { id: 'images', type: 'images', required: true },
    { id: 'prompt', type: 'textarea', required: true },
    { id: 'count', type: 'count' },
    { id: 'seed', type: 'seed' },
  ],
});
const job: ComfyJob = {
  id: 'queued', machine: 'a/m1', at: 100, status: 'lost', lostFrom: 'queued', number: 2, mode: 'edit',
  meta: { mode: 'edit', seed: 0, prompt: 'edit', inputs: ['file.png'] }, labels: {}, outputs: {}, texts: {}, files: [],
};

test('each retry uses one resolved seed and a copy of the original inputs independent of the editor', async () => {
  const retryValues = {
    prompt: 'edit', seed: 12345, count: 5, images: ['file.png'], size: { width: 512, height: 1024 },
    loras: [{ name: 'one', strength: 0.8 }],
  };
  const decode = vi.fn();
  const { mode, values } = await retryInput(spec, { ...job, retryValues }, {}, decode);
  expect(decode).not.toHaveBeenCalled();
  expect(values).toEqual({ ...retryValues, count: 1 });
  await restoreFiles(spec, mode, values, async (name) => `new/${name}`);
  expect(values.images).toEqual(['new/file.png']);
  expect(retryValues.images).toEqual(['file.png']);
});

test('old jobs use the plugin decoder, including a zero seed and a reference image', async () => {
  const { mode, values } = await retryInput(spec, job, {}, async (meta) => ({
    mode: 'edit', values: { seed: { value: meta.seed, random: false }, prompt: meta.prompt, images: [{ name: 'file.png' }] },
  }));
  expect(values).toEqual({ seed: 0, prompt: 'edit', count: 1, images: ['file.png'] });
  await expect(restoreFiles(spec, mode, values, async () => { throw new Error('404'); })).rejects.toThrow('file.png');
});

test('missing metadata, original seed or required image cannot result in a different prompt', async () => {
  await expect(retryInput(spec, job, {}, async () => null)).rejects.toThrow('生成参数');
  await expect(retryInput(spec, job, {}, async () => ({ mode: 'edit', values: {} }))).rejects.toThrow('种子');
  await expect(retryInput(spec, { ...job, retryValues: { seed: 123, prompt: 'edit' } }, {}, vi.fn())).rejects.toThrow('请填写');
});
