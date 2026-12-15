import { expect, test } from 'vitest';
import { checkBuilt } from './workflow';

const bug = (d: string): Error => new Error(`BUG:${d}`);
const prompt = { '3': { class_type: 'KSampler', inputs: {} }, '9': { class_type: 'SaveImage' }, '10': { class_type: 'VAEDecode' } };
const spec = { progress: { stages: { KSampler: '采样中', SaveImage: '保存' } } };

test('labels: build\'s own, else the page\'s stage of the node type, else the node type; outputs by node id', () => {
  const r = checkBuilt(spec, { prompt, labels: { '9': '存图', '10': '' }, outputs: { image: 9 } }, bug);
  expect(r.labels).toEqual({ '3': '采样中', '9': '存图', '10': 'VAEDecode' });
  expect(r.outputs).toEqual({ image: '9' });
  expect(checkBuilt({}, { prompt }, bug)).toEqual({ labels: { '3': 'KSampler', '9': 'SaveImage', '10': 'VAEDecode' }, outputs: {} });
  expect(checkBuilt({ progress: { stages: { KSampler: 3 } } }, { prompt, labels: null, outputs: null }, bug).labels['3']).toBe('KSampler');
});

test('a bad build result is a bug of build.js, with the same words as before', () => {
  const msg = (built: unknown): string => {
    try {
      checkBuilt(spec, built, bug);
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  };
  expect(msg(null)).toBe('BUG:build() 没有返回结果');
  expect(msg([])).toBe('BUG:build() 没有返回结果');
  expect(msg({})).toBe('BUG:build() 没有返回 prompt（ComfyUI 的工作流）');
  expect(msg({ prompt: {} })).toBe('BUG:build() 没有返回 prompt（ComfyUI 的工作流）');
  expect(msg({ prompt: { '1': { inputs: {} } } })).toBe('BUG:prompt 里的「1」不是节点（没有 class_type）');
  expect(msg({ prompt: { '1': 5 } })).toBe('BUG:prompt 里的「1」不是节点（没有 class_type）');
  expect(msg({ prompt, labels: [] })).toBe('BUG:labels 应该是 {节点 id: 进度文字}');
  expect(msg({ prompt, labels: { '99': 'x' } })).toBe('BUG:labels 里的「99」不是工作流里的节点');
  expect(msg({ prompt, outputs: 'x' })).toBe('BUG:outputs 应该是 {输出 id: 节点 id}');
  expect(msg({ prompt, outputs: { image: '99' } })).toBe('BUG:outputs.image 指向的「99」不是工作流里的节点');
  expect(msg({ prompt, outputs: { image: null } })).toBe('BUG:outputs.image 指向的「null」不是工作流里的节点');
  expect(msg({ prompt, outputs: { image: 9 } })).toBe('');
});
