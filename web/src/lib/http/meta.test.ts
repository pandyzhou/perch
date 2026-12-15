import { expect, test } from 'vitest';
import { META_MAX, buildMeta, promptTextOf } from './meta';

const bug = (d: string): Error => new Error(`bug: ${d}`);
const spec = { inputs: [{ id: 'note' }, { id: 'text', prompt: true }] };

test('the prompt is the text of the input marked prompt, trimmed', () => {
  expect(promptTextOf(spec, { text: '  你好 ' })).toBe('你好');
  expect(promptTextOf(spec, { text: 5 })).toBeUndefined();
  expect(promptTextOf(spec, null)).toBeUndefined();
  expect(promptTextOf({}, { text: 'x' })).toBeUndefined();
});

test('without a meta of build.js: plugin, mode, prompt and the form', () => {
  expect(buildMeta(spec, 'tts', undefined, { mode: 'speak', values: { text: ' a ' } }, bug)).toEqual({ plugin: 'tts', mode: 'speak', prompt: 'a', form: { text: ' a ' } });
  expect(Object.keys(buildMeta(spec, 'tts', null, { mode: 'speak', values: 1 }, bug))).toEqual(['plugin', 'mode', 'prompt', 'form']);
  expect(buildMeta(spec, 'tts', null, { mode: 'speak', values: 1 }, bug)['form']).toEqual({});
});

test('with a meta: plugin, mode and prompt are added where it has none', () => {
  expect(buildMeta(spec, 'tts', { v: 1, mode: 'x' }, { mode: 'speak', values: { text: 'hi' } }, bug)).toEqual({ v: 1, mode: 'x', plugin: 'tts', prompt: 'hi' });
  expect(buildMeta(spec, 'tts', { prompt: 'mine' }, { mode: 'speak', values: { text: 'hi' } }, bug)['prompt']).toBe('mine');
  expect(() => buildMeta(spec, 'tts', 'x', {}, bug)).toThrow('bug: meta 应该是一个对象');
  expect(() => buildMeta(spec, 'tts', [1], {}, bug)).toThrow('bug: meta 应该是一个对象');
});

test('a meta over 64 KB, or one that is not JSON, is a bug', () => {
  expect(META_MAX).toBe(65536);
  const room = META_MAX - JSON.stringify({ plugin: 'p', mode: 'm', big: '' }).length;
  expect(() => buildMeta({}, 'p', { mode: 'm', big: 'x'.repeat(room) }, {}, bug)).not.toThrow();
  expect(() => buildMeta({}, 'p', { mode: 'm', big: 'x'.repeat(room + 1) }, {}, bug)).toThrow('bug: meta 有 65 KB，超过了 64 KB');
  const loop: Record<string, unknown> = {};
  loop['self'] = loop;
  expect(() => buildMeta({}, 'p', loop, {}, bug)).toThrow(/^bug: meta 不能存成 JSON：/);
});
