import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { initialState, usePanel } from '../store/panel';
import { copyText } from './clipboard';

beforeEach(() => { usePanel.setState(initialState()); });
afterEach(() => { vi.unstubAllGlobals(); });

test('copyText writes to the clipboard and says 已复制', async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  expect(await copyText('abc')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('abc');
  expect(usePanel.getState().toast).toMatchObject({ msg: '已复制', type: 'success' });
});

test('without a clipboard and without a page it says it failed', async () => {
  vi.stubGlobal('navigator', {});
  expect(await copyText('abc')).toBe(false);
  expect(usePanel.getState().toast).toMatchObject({ msg: '复制失败，请手动选中复制', type: 'error' });
});

test('a refused clipboard falls through to the failure note when nothing else can copy', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
  expect(await copyText('abc')).toBe(false);
  expect(usePanel.getState().toast?.type).toBe('error');
});
