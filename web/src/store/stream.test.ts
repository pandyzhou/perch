import { expect, test } from 'vitest';
import { nextReconnectDelay, reloadVerdict, versionMismatch } from './stream';

test('a placeholder or equal version never asks for a reload', () => {
  expect(versionMismatch('__ASSET_VERSION__', 'abc')).toBe(false);
  expect(versionMismatch('', 'abc')).toBe(false);
  expect(versionMismatch('abc', 'abc')).toBe(false);
  expect(versionMismatch('abc', undefined)).toBe(false);
  expect(versionMismatch('abc', 'def')).toBe(true);
});

test('a reload for the same version is refused for a minute', () => {
  expect(reloadVerdict(null, 'v2', 1000)).toBe('reload');
  expect(reloadVerdict({ v: 'v2', t: 1000 }, 'v2', 30_000)).toBe('stuck');
  expect(reloadVerdict({ v: 'v2', t: 1000 }, 'v2', 61_001)).toBe('reload');
  expect(reloadVerdict({ v: 'v1', t: 1000 }, 'v2', 2000)).toBe('reload');
});

test('the reconnect wait grows by half up to 30 s', () => {
  expect(nextReconnectDelay(2000)).toBe(3000);
  expect(nextReconnectDelay(3000)).toBe(4500);
  expect(nextReconnectDelay(25_000)).toBe(30_000);
  expect(nextReconnectDelay(30_000)).toBe(30_000);
});
