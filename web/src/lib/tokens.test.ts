import { expect, test } from 'vitest';
import { tokenBody, tokenClearAsk, tokenLabel, tokenView } from './tokens';

test('the form sends only the tokens that were filled in, trimmed', () => {
  expect(tokenBody({ huggingface: '', civitai: ' ct_abc ' })).toEqual({ civitai: 'ct_abc' });
  expect(tokenBody({ huggingface: 'hf_1', civitai: 'ct_2' })).toEqual({ huggingface: 'hf_1', civitai: 'ct_2' });
});

test('nothing filled in is nothing to save', () => {
  expect(tokenBody({ huggingface: '  ', civitai: '' })).toBeNull();
  expect(tokenBody({})).toBeNull();
});

test('a name that is none of the two is not sent', () => {
  expect(tokenBody({ other: 'x' })).toBeNull();
});

test('a token\'s state: set, not set, or 「…」 while the plugins are not known', () => {
  expect(tokenView({ huggingface: true, civitai: false }, true, 'huggingface')).toEqual({ set: true, state: '已设置', placeholder: '已设置（留空不修改）' });
  expect(tokenView({ huggingface: true, civitai: false }, true, 'civitai')).toEqual({ set: false, state: '未设置', placeholder: '未设置' });
  expect(tokenView(undefined, false, 'civitai')).toEqual({ set: false, state: '…', placeholder: '未设置' });
});

test('the names and the question before a clear', () => {
  expect(tokenLabel('huggingface')).toBe('HuggingFace');
  expect(tokenLabel('civitai')).toBe('Civitai');
  expect(tokenClearAsk('civitai')).toBe('清除 Civitai 令牌？之后需要它的下载会失败，直到再设置一个。');
});
