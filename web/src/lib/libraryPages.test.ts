import { afterEach, expect, it, vi } from 'vitest';
import { LibraryPages, type LibraryPageData } from './libraryPages';

const data = { items: [], total: 1200 };
afterEach(() => { vi.restoreAllMocks(); });

it('coalesces a turn with an in-flight neighbour and keeps ten recently visited pages', async () => {
  const cache = new LibraryPages();
  const load = vi.fn(async (page: number) => ({ ...data, page }));
  for (let page = 1; page <= 10; page++) {
    await cache.read(page, load);
    cache.prefetch(page, data.total, load);
  }
  expect(load.mock.calls.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  await cache.read(1, load);
  await cache.read(11, load);
  expect(load).toHaveBeenCalledTimes(11);
  await cache.read(2, load);
  expect(load).toHaveBeenCalledTimes(12);
  expect(load).toHaveBeenLastCalledWith(2);
});

it('retries failed prefetches and expires old entries without polling', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const cache = new LibraryPages();
  const load = vi.fn(async (page: number) => ({ ...data, page })).mockRejectedValueOnce(new Error('offline'));
  cache.prefetch(1, 61, load);
  await Promise.resolve();
  await cache.read(2, load);
  await cache.read(2, load);
  expect(load).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(61_000);
  await cache.read(2, load);
  expect(load).toHaveBeenCalledTimes(3);
});

it('shares pending requests and isolates late results after invalidation', async () => {
  const old = new LibraryPages();
  const next = new LibraryPages();
  let resolve!: (value: LibraryPageData) => void;
  const pending = new Promise<LibraryPageData>((done) => { resolve = done; });
  const load = vi.fn(() => pending);
  old.prefetch(1, 61, load);
  const turn = old.read(2, load);
  expect(load).toHaveBeenCalledTimes(1);
  await next.read(2, async () => data);
  resolve({ items: [], total: 61 });
  expect((await turn).total).toBe(61);
  expect(await next.read(2, load)).toBe(data);
});
