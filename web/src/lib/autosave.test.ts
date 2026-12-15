import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Autosaver, type SaveKind } from './autosave';

interface Rig {
  saver: Autosaver<{ n: number }>;
  notes: Array<[SaveKind, string]>;
  saved: Array<{ n: number }>;
  failures: string[];
  value: { n: number };
  hold: { release: Array<(err?: Error) => void>; manual: boolean };
  invalid: { on: boolean };
}

function rig(): Rig {
  const notes: Rig['notes'] = [];
  const saved: Rig['saved'] = [];
  const failures: string[] = [];
  const value = { n: 1 };
  const hold: Rig['hold'] = { release: [], manual: false };
  const invalid = { on: false };
  const saver = new Autosaver<{ n: number }>({
    collect: () => { if (invalid.on) throw new Error('「每轮间隔」不是有效数字'); return { n: value.n }; },
    save: (body) => {
      saved.push(body);
      if (!hold.manual) return Promise.resolve();
      return new Promise((resolve, reject) => { hold.release.push((err) => (err ? reject(err) : resolve(null))); });
    },
    note: (kind, text) => { notes.push([kind, text]); },
    failed: (e) => { failures.push(e.message); },
  });
  return { saver, notes, saved, failures, value, hold, invalid };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('Autosaver', () => {
  it('says 有改动… at once and saves after the delay, then says 已保存', async () => {
    const r = rig();
    r.saver.schedule(800);
    expect(r.notes).toEqual([['pending', '有改动…']]);
    expect(r.saved).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(799);
    expect(r.saved).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.saved).toEqual([{ n: 1 }]);
    expect(r.notes.map((n) => n[1])).toEqual(['有改动…', '保存中…', '已保存']);
    expect(r.saver.dirty).toBe(false);
  });

  it('merges edits: a newer one moves the save, one request carries the last value', async () => {
    const r = rig();
    r.saver.schedule(800);
    await vi.advanceTimersByTimeAsync(500);
    r.value.n = 2;
    r.saver.schedule(800);
    await vi.advanceTimersByTimeAsync(500);
    expect(r.saved).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(300);
    expect(r.saved).toEqual([{ n: 2 }]);
  });

  it('a delay of 0 still waits for the next turn', async () => {
    const r = rig();
    r.saver.schedule(0);
    expect(r.saved).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.saved).toHaveLength(1);
  });

  it('typing counts as an edit but does not save by itself', async () => {
    const r = rig();
    r.saver.markDirty();
    expect(r.saver.dirty).toBe(true);
    expect(r.notes).toEqual([['pending', '有改动…']]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.saved).toHaveLength(0);
    r.saver.schedule(200);
    await vi.advanceTimersByTimeAsync(200);
    expect(r.saved).toHaveLength(1);
  });

  it('flush saves at once and does nothing without edits', async () => {
    const r = rig();
    await r.saver.flush();
    expect(r.saved).toHaveLength(0);
    expect(r.notes).toEqual([]);
    r.saver.schedule(5000);
    await r.saver.flush();
    expect(r.saved).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(r.saved).toHaveLength(1);
  });

  it('a refused save says 未保存：…, tells the page and keeps the edit for the next try', async () => {
    const r = rig();
    r.hold.manual = true;
    r.saver.schedule(0);
    await vi.advanceTimersByTimeAsync(0);
    r.hold.release[0]?.(new Error('每轮间隔不能小于 30 秒'));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.notes.at(-1)).toEqual(['error', '未保存：每轮间隔不能小于 30 秒']);
    expect(r.failures).toEqual(['每轮间隔不能小于 30 秒']);
    expect(r.saver.dirty).toBe(true);
    // the next flush tries again
    r.hold.manual = false;
    await r.saver.flush();
    expect(r.saved).toHaveLength(2);
    expect(r.notes.at(-1)).toEqual(['ok', '已保存']);
  });

  it('input that is not valid is not sent: the note says why, the edit stays, flush rejects', async () => {
    const r = rig();
    r.invalid.on = true;
    r.saver.schedule(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.saved).toHaveLength(0);
    expect(r.notes.at(-1)).toEqual(['error', '未保存：「每轮间隔」不是有效数字']);
    expect(r.saver.dirty).toBe(true);
    await expect(r.saver.flush()).rejects.toThrow('不是有效数字');
    r.invalid.on = false;
    await r.saver.flush();
    expect(r.saved).toHaveLength(1);
  });

  it('an edit made while a save runs is saved after it, and 已保存 waits for it', async () => {
    const r = rig();
    r.hold.manual = true;
    r.saver.schedule(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.saved).toEqual([{ n: 1 }]);
    r.value.n = 2;
    r.saver.schedule(0);
    await vi.advanceTimersByTimeAsync(0);
    // the second flush waits for the first
    expect(r.saved).toHaveLength(1);
    r.hold.release[0]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.notes.filter((n) => n[0] === 'ok')).toHaveLength(0);
    expect(r.saved).toEqual([{ n: 1 }, { n: 2 }]);
    r.hold.release[1]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.notes.at(-1)).toEqual(['ok', '已保存']);
    expect(r.saver.dirty).toBe(false);
  });

  it('busy says whether what the server holds may be taken over what the page holds', async () => {
    const r = rig();
    expect(r.saver.busy).toBe(false);
    r.saver.schedule(100);
    expect(r.saver.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(r.saver.busy).toBe(false);
  });

  it('leave sends the edits that are not saved, and says no when they are not valid', () => {
    const r = rig();
    const sent: Array<{ n: number }> = [];
    expect(r.saver.leave((b) => sent.push(b))).toBe(true);
    expect(sent).toEqual([]);
    r.saver.markDirty();
    expect(r.saver.leave((b) => sent.push(b))).toBe(true);
    expect(sent).toEqual([{ n: 1 }]);
    r.invalid.on = true;
    expect(r.saver.leave((b) => sent.push(b))).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('reset forgets the edits and the waiting save', async () => {
    const r = rig();
    r.saver.schedule(100);
    r.saver.reset();
    await vi.advanceTimersByTimeAsync(500);
    expect(r.saved).toHaveLength(0);
    expect(r.saver.busy).toBe(false);
  });
});
