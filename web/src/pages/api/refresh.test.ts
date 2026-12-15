import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { EventThrottle } from './refresh';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(100_000); });
afterEach(() => { vi.useRealTimers(); });

function make(visible = true) {
  const state = { visible };
  const loads: number[] = [];
  const t: EventThrottle = new EventThrottle(() => { t.started(); loads.push(Date.now()); }, () => state.visible);
  return { t, state, loads };
}

test('an event long after the last load loads at once', () => {
  const { t, loads } = make();
  t.onEvent();
  expect(loads).toEqual([100_000]);
});

test('events within a second make one load when the second is over', () => {
  const { t, loads } = make();
  t.onEvent();
  vi.advanceTimersByTime(300);
  t.onEvent();
  t.onEvent();
  expect(loads).toHaveLength(1);
  vi.advanceTimersByTime(699);
  expect(loads).toHaveLength(1);
  vi.advanceTimersByTime(2);
  expect(loads).toEqual([100_000, 101_000]);
});

test('a hidden tab loads nothing, not even later', () => {
  const { t, state, loads } = make(false);
  t.onEvent();
  expect(loads).toHaveLength(0);
  state.visible = true;
  vi.advanceTimersByTime(5000);
  expect(loads).toHaveLength(0);
});

test('a tab hidden while the wait runs does not load when it ends', () => {
  const { t, state, loads } = make();
  t.onEvent();
  vi.advanceTimersByTime(100);
  t.onEvent();
  state.visible = false;
  vi.advanceTimersByTime(2000);
  expect(loads).toHaveLength(1);
});

test('dispose stops a wait that is running', () => {
  const { t, loads } = make();
  t.onEvent();
  t.onEvent();
  t.dispose();
  vi.advanceTimersByTime(2000);
  expect(loads).toHaveLength(1);
});
