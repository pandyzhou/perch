import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LIVE_WAIT_MS, liveHello, liveLate, liveReset, whenLive } from './live';

beforeEach(() => {
  vi.useFakeTimers();
  liveReset();
});
afterEach(() => {
  vi.useRealTimers();
});

const settled = async (p: Promise<void>): Promise<boolean> => {
  let done = false;
  void p.then(() => {
    done = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  return done;
};

test('it waits for the hello and goes on when it comes', async () => {
  const p = whenLive();
  expect(await settled(p)).toBe(false);
  expect(liveHello()).toBe(true); // the first hello, the stream was not late: nothing to catch up on
  expect(await settled(p)).toBe(true);
});

test('a hello that does not come is not waited for beyond 1.5 s', async () => {
  const p = whenLive();
  vi.advanceTimersByTime(LIVE_WAIT_MS - 1);
  expect(await settled(p)).toBe(false);
  vi.advanceTimersByTime(1);
  expect(await settled(p)).toBe(true);
  // after that the hello is not the first one any more
  expect(liveHello()).toBe(false);
});

test('once live, or failed, nothing waits', async () => {
  expect(liveHello()).toBe(true); // nothing asked before it
  expect(await settled(whenLive())).toBe(true);
  liveReset();
  liveLate();
  expect(await settled(whenLive())).toBe(true);
});

test('the login form lets go of what waits and starts over', async () => {
  const p = whenLive();
  liveReset();
  expect(await settled(p)).toBe(true);
  expect(await settled(whenLive())).toBe(false);
});
