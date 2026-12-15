import { expect, test } from 'vitest';
import { comfyError, errText } from './errors';

test('a refusal as one line: text, message, node errors, or the status', () => {
  expect(comfyError(null, 500)).toBe('ComfyUI 返回 HTTP 500');
  expect(comfyError([], 502)).toBe('ComfyUI 返回 HTTP 502');
  expect(comfyError({ error: '机器不在' }, 503)).toBe('机器不在');
  expect(comfyError({ error: { message: 'Prompt outputs failed validation' } }, 400)).toBe('Prompt outputs failed validation');
  expect(
    comfyError(
      {
        error: { message: 'bad' },
        node_errors: { '3': { class_type: 'KSampler', errors: [{ details: 'steps: 0', message: 'm' }, { message: 'only message' }] }, '4': { class_type: 'X' } },
      },
      400,
    ),
  ).toBe('bad；KSampler：steps: 0；KSampler：only message');
  expect(comfyError({ error: {}, node_errors: null }, 418)).toBe('ComfyUI 返回 HTTP 418');
  expect(comfyError({ node_errors: { a: null } }, 400)).toBe('ComfyUI 返回 HTTP 400');
});

test('the text of an execution error', () => {
  expect(errText({ node_type: 'KSampler', exception_message: 'CUDA out of memory' })).toBe('KSampler：CUDA out of memory');
  expect(errText({ exception_message: 'x' })).toBe('x');
  expect(errText({})).toBe('');
  expect(errText(null)).toBe('');
  expect(errText('no')).toBe('');
});
