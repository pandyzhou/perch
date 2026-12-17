import { afterEach, expect, it, vi } from 'vitest';
import { imageArchive, type LibraryChoice } from './libraryZip';

const picture = (path: string): LibraryChoice => ({ path, name: path.split('/').pop()!, kind: 'image', mtime: 123 });

afterEach(() => { vi.unstubAllGlobals(); });

it('packs originals in selection order with distinct UTF-8 names across plugins', async () => {
  const originals = ['generated/a/风景.png', 'generated/b/风景.PNG', 'generated/c/风景.png'].map(picture);
  const fetchFile = vi.fn(async (url: string) => new Response(`original bytes of ${url}`));
  vi.stubGlobal('fetch', fetchFile);
  const progress = vi.fn();
  const blob = await imageArchive(originals, new AbortController().signal, progress);
  expect(fetchFile.mock.calls.map(([url]) => url)).toEqual(
    originals.map((it) => `/api/library/file?path=${encodeURIComponent(it.path)}&v=123`),
  );
  expect(progress.mock.calls).toEqual([[1], [2], [3]]);
  const text = await blob.text();
  expect(text).toContain('风景.png');
  expect(text).toContain('风景 (2).PNG');
  expect(text).toContain('风景 (3).png');
  expect(text.match(/original bytes/g)).toHaveLength(3);
});

it('stops fetching when the session ends', async () => {
  const controller = new AbortController();
  const fetchFile = vi.fn(async () => {
    controller.abort();
    return new Response('original');
  });
  vi.stubGlobal('fetch', fetchFile);
  await expect(imageArchive([picture('uploads/1.png'), picture('uploads/2.png')], controller.signal, vi.fn()))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchFile).toHaveBeenCalledTimes(1);
});
