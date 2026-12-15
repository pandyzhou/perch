import { expect, test } from 'vitest';
import type { Held } from './machines';
import { nextNotices, noticeSession } from './notices';

const held = (account: string, name: string, label = 'GPU T4'): Held => ({ account, name, label, url: '', since: 0, keepalive_active: true });
const tag = (id: string) => (id === 'w' ? '工作号' : '');

test('what is held when the page opens is no news', () => {
  const r = nextNotices(null, [], [held('d', 'm1'), held('d', 'm2')], tag);
  expect(r.notices).toEqual([]);
  expect([...r.seen]).toEqual(['d/m1', 'd/m2']);
});

test('a machine that turns up gets one notice, with the account\'s tag', () => {
  const first = nextNotices(new Set(['d/m1']), [], [held('d', 'm1'), held('w', 'm9', 'TPU v6e1')], tag);
  expect(first.notices).toEqual([{ key: 'w/m9', account: 'w', session: 'm9', label: 'TPU v6e1', tag: '工作号' }]);
  // the same status again: still one
  const again = nextNotices(first.seen, first.notices, [held('d', 'm1'), held('w', 'm9')], tag);
  expect(again.notices).toHaveLength(1);
});

test('a notice that was closed does not come back while the machine is held', () => {
  const first = nextNotices(new Set(), [], [held('d', 'm1')], tag);
  const closed = first.notices.filter((n) => n.key !== 'd/m1');
  expect(nextNotices(first.seen, closed, [held('d', 'm1')], tag).notices).toEqual([]);
});

test('a released machine takes its notice with it', () => {
  const first = nextNotices(new Set(), [], [held('d', 'm1'), held('d', 'm2')], tag);
  expect(first.notices.map((n) => n.key)).toEqual(['d/m1', 'd/m2']);
  const gone = nextNotices(first.seen, first.notices, [held('d', 'm2')], tag);
  expect(gone.notices.map((n) => n.key)).toEqual(['d/m2']);
});

test('the words of a notice\'s machine', () => {
  expect(noticeSession({ session: 'grab-1', tag: '' })).toBe('（grab-1）');
  expect(noticeSession({ session: 'grab-1', tag: '工作号' })).toBe('（grab-1 · 工作号）');
});
