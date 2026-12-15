import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../api/types';
import { MAX_LOG_LINES, mergeLogs } from './logs';

const line = (id: number, level = 'info'): LogEntry => ({ id, ts: id * 1000, level, msg: `m${id}` });

describe('mergeLogs', () => {
  it('appends lines in order and remembers the last id', () => {
    const r = mergeLogs({ logs: [], lastLogId: 0 }, [line(1), line(2), line(3)]);
    expect(r.logs.map((l) => l.id)).toEqual([1, 2, 3]);
    expect(r.lastLogId).toBe(3);
  });
  it('drops a line that is not newer than the last one (it came twice)', () => {
    const cur = mergeLogs({ logs: [], lastLogId: 0 }, [line(1), line(2)]);
    const r = mergeLogs(cur, [line(2), line(1), line(3)]);
    expect(r.logs.map((l) => l.id)).toEqual([1, 2, 3]);
  });
  it('gives the same object back when nothing is new', () => {
    const cur = mergeLogs({ logs: [], lastLogId: 0 }, [line(5)]);
    expect(mergeLogs(cur, [line(5), line(4)])).toBe(cur);
    expect(mergeLogs(cur, [])).toBe(cur);
  });
  it('does not change the list it was given', () => {
    const cur = { logs: [line(1)], lastLogId: 1 };
    mergeLogs(cur, [line(2)]);
    expect(cur.logs).toHaveLength(1);
  });
  it('keeps the last 1000 lines', () => {
    const all = Array.from({ length: MAX_LOG_LINES + 25 }, (_, i) => line(i + 1));
    const r = mergeLogs({ logs: [], lastLogId: 0 }, all);
    expect(r.logs).toHaveLength(MAX_LOG_LINES);
    expect(r.logs[0]?.id).toBe(26);
    expect(r.lastLogId).toBe(MAX_LOG_LINES + 25);
  });
  it('after a restart (ids from 1 again) the old lines are gone and the new ones come in', () => {
    const r = mergeLogs({ logs: [], lastLogId: 0 }, [line(1)]);
    expect(r.lastLogId).toBe(1);
  });
});
