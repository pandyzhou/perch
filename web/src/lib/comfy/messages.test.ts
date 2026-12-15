import { expect, test } from 'vitest';
import { applyMessage, labelOf, previewOf, promptIdOf, queueRemaining } from './messages';
import type { ComfyJob } from './types';

const job = (over: Partial<ComfyJob> = {}): ComfyJob => ({
  id: 'p1',
  machine: 'default/m1',
  mode: 't2i',
  number: 3,
  at: 1000,
  status: 'queued',
  meta: {},
  labels: { '3': '采样', '9': '解码' },
  outputs: {},
  files: [],
  texts: {},
  ...over,
});

test('the queue count of a status message, and the prompt a message names', () => {
  expect(queueRemaining({ type: 'status', data: { status: { exec_info: { queue_remaining: 2 } } } })).toBe(2);
  expect(queueRemaining({ type: 'status', data: { status: { exec_info: { queue_remaining: 0 } } } })).toBe(0);
  expect(queueRemaining({ type: 'status', data: { status: { exec_info: {} } } })).toBeNull();
  expect(queueRemaining({ type: 'status', data: { status: {} } })).toBeNull();
  expect(queueRemaining({ type: 'status' })).toBeNull();
  expect(promptIdOf({ data: { prompt_id: 'abc' } })).toBe('abc');
  expect(promptIdOf({ data: { prompt_id: 5 } })).toBe('');
  expect(promptIdOf({})).toBe('');
});

test('execution_start runs the job, with the stage 准备', () => {
  const j = job();
  expect(applyMessage(j, { type: 'execution_start', data: { prompt_id: 'p1' } }, 5000)).toEqual({ action: 'change', full: true });
  expect(j).toMatchObject({ status: 'running', started: 5000, stage: '准备', value: 0, max: 0 });
});

test('executing: a node names the stage by the job\'s labels; the display node is the second choice; no node ends the prompt', () => {
  const j = job();
  expect(applyMessage(j, { type: 'executing', data: { node: '3' } }, 1)).toEqual({ action: 'change', full: true });
  expect(j.stage).toBe('采样');
  expect(applyMessage(j, { type: 'executing', data: { node: '77', display_node: '9' } }, 1)).toEqual({ action: 'change', full: false });
  expect(j.stage).toBe('解码');
  // a node with no label keeps the stage
  applyMessage(j, { type: 'executing', data: { node: '77' } }, 1);
  expect(j.stage).toBe('解码');
  expect(applyMessage(j, { type: 'executing', data: { node: null } }, 1)).toEqual({ action: 'finish' });
  expect(labelOf(j, { node: 3 })).toBe('采样');
  expect(labelOf(j, {})).toBe('');
});

test('progress: the value and the maximum; only the first one after a pause is a full change', () => {
  const j = job();
  expect(applyMessage(j, { type: 'progress', data: { node: '3', value: 4, max: 20 } }, 1)).toEqual({ action: 'change', full: true });
  expect(j).toMatchObject({ status: 'running', stage: '采样', value: 4, max: 20 });
  expect(applyMessage(j, { type: 'progress', data: { node: '3', value: 5, max: 20 } }, 1)).toEqual({ action: 'change', full: false });
  applyMessage(j, { type: 'progress', data: { node: '3', value: 'x', max: null } }, 1);
  expect(j).toMatchObject({ value: 0, max: 0 });
});

test('executed, success, error and interrupted say what the runner has to do', () => {
  const j = job();
  expect(applyMessage(j, { type: 'executed', data: { node: '9', display_node: '10', output: { images: [] } } }, 1)).toEqual({
    action: 'change',
    full: true,
    take: { node: '9', display: '10', output: { images: [] } },
  });
  expect(applyMessage(j, { type: 'execution_success', data: {} }, 1)).toEqual({ action: 'finish' });
  expect(applyMessage(j, { type: 'execution_error', data: { node_type: 'KSampler', exception_message: 'OOM' } }, 1)).toEqual({
    action: 'change',
    full: true,
    end: { status: 'error', error: 'KSampler：OOM' },
  });
  expect(applyMessage(j, { type: 'execution_error', data: {} }, 1)).toMatchObject({ end: { error: '出错了' } });
  expect(applyMessage(j, { type: 'execution_interrupted', data: {} }, 1)).toEqual({ action: 'change', full: true, end: { status: 'cancelled' } });
  expect(applyMessage(j, { type: 'progress_state', data: {} }, 1)).toEqual({ action: 'skip' });
  expect(applyMessage(j, {}, 1)).toEqual({ action: 'skip' });
});

test('a preview frame: type 1, PNG for 2, else JPEG, the picture after 8 bytes', () => {
  const frame = (a: number, b: number, n = 4): ArrayBuffer => {
    const buf = new ArrayBuffer(8 + n);
    const dv = new DataView(buf);
    dv.setUint32(0, a);
    dv.setUint32(4, b);
    new Uint8Array(buf).set([9, 8, 7, 6].slice(0, n), 8);
    return buf;
  };
  const png = previewOf(frame(1, 2));
  expect(png?.type).toBe('image/png');
  expect(Array.from(new Uint8Array(png?.bytes as ArrayBuffer))).toEqual([9, 8, 7, 6]);
  expect(previewOf(frame(1, 1))?.type).toBe('image/jpeg');
  expect(previewOf(frame(3, 2))).toBeNull(); // another event
  expect(previewOf(frame(1, 2, 0))).toBeNull(); // 8 bytes: shorter than 9
  expect(previewOf('text')).toBeNull();
  expect(previewOf(new Uint8Array(20))).toBeNull(); // not an ArrayBuffer
});
