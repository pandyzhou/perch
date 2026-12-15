import { beforeEach, expect, test, vi } from 'vitest';
import type { LogEntry } from '../api/types';
import { applyEvent } from './events';
import { clearLogs, loadLogs, onLogEvent, resetLogs } from './logs';
import { initialState, usePanel } from './panel';

const line = (id: number): LogEntry => ({ id, ts: id, level: 'info', msg: `m${id}` });
const ids = (): number[] => usePanel.getState().logs.map((l) => l.id);

function answer(lines: LogEntry[]): void {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ logs: lines }), { status: 200 })));
}

beforeEach(() => {
  usePanel.setState(initialState());
  vi.unstubAllGlobals();
});

test('lines of the stream that come before the first answer wait, then follow the answer in order', async () => {
  onLogEvent(line(5));
  onLogEvent(line(6));
  expect(ids()).toEqual([]);
  answer([line(1), line(2), line(3), line(4), line(5)]);
  await loadLogs();
  expect(ids()).toEqual([1, 2, 3, 4, 5, 6]);
  expect(usePanel.getState().logsLoaded).toBe(true);
  expect(usePanel.getState().logWait).toEqual([]);
});

test('after the first answer a line of the stream goes in at once, and a repeat is dropped', async () => {
  answer([line(1)]);
  await loadLogs();
  onLogEvent(line(2));
  onLogEvent(line(2));
  expect(ids()).toEqual([1, 2]);
  // a second request after a reconnection: what came meanwhile joins, what is there stays single
  answer([line(1), line(2), line(3)]);
  await loadLogs();
  expect(ids()).toEqual([1, 2, 3]);
});

test('the log event of the stream reaches the store', async () => {
  answer([]);
  await loadLogs();
  applyEvent('log', line(1));
  expect(ids()).toEqual([1]);
});

test('清屏 empties the list but not the memory of the last line', async () => {
  answer([line(1), line(2)]);
  await loadLogs();
  clearLogs();
  expect(ids()).toEqual([]);
  expect(usePanel.getState().lastLogId).toBe(2);
  onLogEvent(line(2));
  expect(ids()).toEqual([]);
  onLogEvent(line(3));
  expect(ids()).toEqual([3]);
});

test('a restarted server starts the ids over: after the reset its lines are taken again', async () => {
  answer([line(1), line(2), line(3)]);
  await loadLogs();
  resetLogs();
  expect(usePanel.getState().lastLogId).toBe(0);
  answer([line(1)]);
  await loadLogs();
  expect(ids()).toEqual([1]);
});
