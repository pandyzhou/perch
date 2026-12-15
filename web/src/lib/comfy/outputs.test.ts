import { expect, test } from 'vitest';
import { endingOf, filesOf, historyEntry, outputsOf, take, textOf, textOutputOf, textState } from './outputs';
import type { ComfyJob } from './types';

const job = (over: Partial<ComfyJob> = {}): ComfyJob => ({
  id: 'p1',
  machine: 'm',
  mode: 'x',
  number: null,
  at: 1,
  status: 'running',
  meta: {},
  labels: {},
  outputs: {},
  files: [],
  texts: {},
  ...over,
});

test('the saved files of a node: type output only, the kind by extension then by key', () => {
  const o = {
    images: [
      { filename: 'a.png', subfolder: 'gen/new', type: 'output' },
      { filename: 'tmp.png', subfolder: '', type: 'temp' },
      { filename: '', type: 'output' },
      null,
      { filename: 'b.webp', type: 'output' },
    ],
    audio: [{ filename: 'c.flac', subfolder: '', type: 'output' }],
    gifs: [{ filename: 'd.mp4', type: 'output' }],
    text: 'x',
  };
  expect(filesOf(o)).toEqual([
    { kind: 'image', filename: 'a.png', subfolder: 'gen/new', type: 'output' },
    { kind: 'image', filename: 'b.webp', subfolder: '', type: 'output' },
    { kind: 'audio', filename: 'c.flac', subfolder: '', type: 'output' },
    { kind: 'video', filename: 'd.mp4', subfolder: '', type: 'output' },
  ]);
  expect(filesOf({ images: 'no' })).toEqual([]);
});

test('text: a list is joined', () => {
  expect(textOf('a')).toBe('a');
  expect(textOf(['a', 'b'])).toBe('ab');
  expect(textOf(5)).toBe('5');
});

test('the text output of a node: the one build mapped, by display node too, else the page\'s only text output', () => {
  const spec = { outputs: [{ id: 'image', type: 'image' }, { id: 'caption', type: 'text' }] };
  expect(textOutputOf(spec, job({ outputs: { cap: '9' } }), '9', undefined)).toBe('cap');
  expect(textOutputOf(spec, job({ outputs: { cap: '9' } }), '5', '9')).toBe('cap');
  expect(textOutputOf(spec, job(), '5', undefined)).toBe('caption');
  expect(textOutputOf(spec, job({ outputs: { caption: '1' } }), '5', undefined)).toBeNull();
  expect(textOutputOf({ outputs: [{ id: 'a', type: 'text' }, { id: 'b', type: 'text' }] }, job(), '5', undefined)).toBeNull();
  expect(textOutputOf({}, job(), '5', undefined)).toBeNull();
});

test('take: files once each (what this tab knew of a file is kept), the text to its output', () => {
  const spec = { outputs: [{ id: 'caption', type: 'text' }] };
  const j = job();
  const out = { images: [{ filename: 'a.png', subfolder: 'gen/new', type: 'output' }], text: ['he', 'llo'] };
  take(spec, j, '7', undefined, out);
  take(spec, j, '7', undefined, out);
  expect(j.files).toHaveLength(1);
  expect(j.texts).toEqual({ caption: 'hello' });
  const j2 = job();
  take(spec, j2, '7', undefined, out, [{ kind: 'image', filename: 'a.png', subfolder: 'gen/new', type: 'output', verdict: 'keep', kept: 'gen/a.png' }]);
  expect(j2.files[0]).toMatchObject({ verdict: 'keep', kept: 'gen/a.png', kind: 'image' });
  take(spec, j2, '7', undefined, 'not an object');
  expect(j2.files).toHaveLength(1);
});

test('how a prompt ended, from its history', () => {
  const entry = (status: unknown): Record<string, unknown> => ({ outputs: {}, status });
  expect(endingOf(entry({ status_str: 'success', completed: true, messages: [] }))).toEqual({ status: 'done' });
  expect(endingOf({})).toEqual({ status: 'done' });
  expect(endingOf(entry({ status_str: 'error', messages: [['execution_error', { node_type: 'K', exception_message: 'boom' }]] }))).toEqual({ status: 'error', error: 'K：boom' });
  expect(endingOf(entry({ status_str: 'error', messages: [['execution_error', {}]] }))).toEqual({ status: 'error', error: '生成失败' });
  expect(endingOf(entry({ status_str: 'error', messages: [['execution_interrupted', {}]] }))).toEqual({ status: 'cancelled' });
  expect(endingOf(entry({ status_str: 'error', messages: [] }))).toEqual({ status: 'error', error: '生成失败' });
});

test('the entry of a history answer and its outputs', () => {
  expect(historyEntry({ p1: { outputs: { '9': {} } } }, 'p1')).toEqual({ outputs: { '9': {} } });
  expect(historyEntry({}, 'p1')).toBeNull();
  expect(historyEntry(null, 'p1')).toBeNull();
  expect(historyEntry({ p1: 'x' }, 'p1')).toBeNull();
  expect(outputsOf({ outputs: { a: 1, b: 2 } })).toEqual([['a', 1], ['b', 2]]);
  expect(outputsOf({})).toEqual([]);
});

test('the 扩写 workflow\'s history: the text, an error, nothing yet', () => {
  expect(textState({ outputs: { '5': { text: ['a', 'b'] } } }, 5)).toEqual({ text: 'ab' });
  expect(textState({ outputs: {}, status: { messages: [['execution_error', { node_type: 'T', exception_message: 'bad' }]] } }, '5')).toEqual({ error: 'T：bad' });
  expect(textState({ outputs: {}, status: { messages: [['execution_error', {}]] } }, '5')).toEqual({ error: '机器上的扩写出错了' });
  expect(textState({ outputs: {}, status: { status_str: 'error' } }, '5')).toEqual({ error: '机器上的扩写出错了' });
  expect(textState({ outputs: {}, status: { completed: true } }, '5')).toEqual({ error: '机器上的扩写没有返回文字' });
  expect(textState({ outputs: {}, status: { status_str: 'success' } }, '5')).toBeNull();
  expect(textState({}, '5')).toBeNull();
});
