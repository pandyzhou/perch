import { beforeEach, expect, test } from 'vitest';
import { initialState, usePanel } from '../store/panel';
import { withBusy } from './busy';
import { errorText } from './errors';

beforeEach(() => { usePanel.setState(initialState()); });

test('withBusy is busy while the action runs, and not after', async () => {
  const seen: boolean[] = [];
  const r = await withBusy((b) => { seen.push(b); }, async () => 42);
  expect(r).toBe(42);
  expect(seen).toEqual([true, false]);
  expect(usePanel.getState().toast).toBeNull();
});

test('a failed action says why in an error toast and returns undefined', async () => {
  const seen: boolean[] = [];
  const r = await withBusy((b) => { seen.push(b); }, async () => { throw new Error('没有这个令牌'); });
  expect(r).toBeUndefined();
  expect(seen).toEqual([true, false]);
  expect(usePanel.getState().toast).toMatchObject({ msg: '没有这个令牌', type: 'error' });
});

test('errorText: the message of an Error, else the value as text', () => {
  expect(errorText(new Error('x'))).toBe('x');
  expect(errorText('plain')).toBe('plain');
  expect(errorText(7)).toBe('7');
});
