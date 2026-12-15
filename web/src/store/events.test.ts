import { beforeEach, expect, test, vi } from 'vitest';
import type { AccountStatus } from '../api/types';
import { applyEvent, onStreamEvent, parseEvent } from './events';
import { initialState, setAccounts, usePanel } from './panel';

beforeEach(() => { usePanel.setState(initialState()); });

const status = (phase: string): AccountStatus => ({ phase, grabbing: 0, machines: [] });

test('parseEvent ignores broken data', () => {
  expect(parseEvent('{"a":1}')).toEqual({ a: 1 });
  expect(parseEvent('{oops')).toBeNull();
});

test('status and usage events update one account', () => {
  applyEvent('status', { account: 'a', status: status('holding') });
  applyEvent('status', { account: 'b', status: status('idle') });
  applyEvent('status', { account: 'a', status: status('grabbing') });
  expect(Object.keys(usePanel.getState().statuses)).toEqual(['a', 'b']);
  expect(usePanel.getState().statuses['a']?.phase).toBe('grabbing');
  applyEvent('usage', { account: 'a', usage: { units: 3 } });
  expect(usePanel.getState().usage).toEqual({ a: { units: 3 } });
});

test('accounts and settings events replace the lists', () => {
  applyEvent('accounts', [{ id: 'x', name: 'X', auth_mode: 'oauth2', is_default: true }]);
  expect(usePanel.getState().accounts?.map((a) => a.id)).toEqual(['x']);
  expect(usePanel.getState().current).toBe('x');
  applyEvent('settings', { auto_keep: false });
  expect(usePanel.getState().settings).toEqual({ auto_keep: false });
});

test('the current account stays while it exists', () => {
  const acc = (id: string) => ({ id, name: id, auth_mode: 'oauth2', is_default: false });
  setAccounts([acc('a'), acc('b')]);
  usePanel.setState({ current: 'b' });
  setAccounts([acc('a'), acc('b'), acc('c')]);
  expect(usePanel.getState().current).toBe('b');
  setAccounts([acc('a')]);
  expect(usePanel.getState().current).toBe('a');
});

test('pages hear the events through the bus', () => {
  const heard = vi.fn();
  const stop = onStreamEvent('chat', heard);
  applyEvent('chat', { id: 'c1' });
  stop();
  applyEvent('chat', { id: 'c2' });
  expect(heard).toHaveBeenCalledTimes(1);
  expect(heard).toHaveBeenCalledWith({ id: 'c1' });
});
