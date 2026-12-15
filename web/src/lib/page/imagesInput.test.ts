import { describe, expect, it } from 'vitest';
import {
  acceptAttr, acceptKeys, addImageFiles, addLibraryPicks, dropText, isFull, leftOut, maxMbOf, maxOf, releasable, retryOf, roomLeft, sameItems,
  slotLabel, thumbOf, typeNames, type ImageItem, type ImageUrls,
} from './imagesInput';
import type { PageInput } from './types';

const inp = (o: Record<string, unknown> = {}): PageInput => ({ id: 'pics', type: 'images', ...o }) as PageInput;
const file = (type: string, size = 10, name = 'a'): File => ({ type, size, name }) as unknown as File;
let n = 0;
const makeUrl = (): string => { n += 1; return `blob:${n}`; };
const local = (url: string): ImageItem => ({ file: file('image/png'), url });

describe('the kinds', () => {
  it('png, jpeg and webp without an accept list', () => {
    expect(acceptKeys(inp())).toEqual(['png', 'jpeg', 'webp']);
    expect(acceptAttr(inp())).toBe('image/png,image/jpeg,image/webp');
    expect(typeNames(inp())).toBe('PNG、JPG、WebP');
  });
  it('the spec\'s list, without the unknown kinds; none known is the default', () => {
    expect(acceptKeys(inp({ accept: ['gif', 'bmp', 'png'] }))).toEqual(['gif', 'png']);
    expect(acceptAttr(inp({ accept: ['gif'] }))).toBe('image/gif');
    expect(typeNames(inp({ accept: ['gif', 'png'] }))).toBe('GIF、PNG');
    expect(acceptKeys(inp({ accept: ['bmp'] }))).toEqual(['png', 'jpeg', 'webp']);
    expect(acceptKeys(inp({ accept: 'png' }))).toEqual(['png', 'jpeg', 'webp']);
  });
  it('max is 1 and max_mb 40 without them', () => {
    expect(maxOf(inp())).toBe(1);
    expect(maxOf(inp({ max: 4 }))).toBe(4);
    expect(maxMbOf(inp())).toBe(40);
    expect(maxMbOf(inp({ max_mb: 2 }))).toBe(2);
  });
});

describe('the words', () => {
  it('a slot is 图片 {n} without slots; with slots the last one serves the rest', () => {
    expect(slotLabel(inp(), 0)).toBe('图片 1');
    expect(slotLabel(inp(), 2)).toBe('图片 3');
    expect(slotLabel(inp({ slots: ['底图', '参考 {n}'] }), 0)).toBe('底图');
    expect(slotLabel(inp({ slots: ['底图', '参考 {n}'] }), 1)).toBe('参考 2');
    expect(slotLabel(inp({ slots: ['底图', '参考 {n}'] }), 4)).toBe('参考 5');
    expect(slotLabel(inp({ slots: [] }), 1)).toBe('图片 2');
  });
  it('the drop zone says another thing once there is a picture', () => {
    expect(dropText(0)).toBe('点击选择图片、拖进来，或直接 Ctrl+V 粘贴');
    expect(dropText(1)).toBe('再加一张参考图（可选）：点击、拖进来或 Ctrl+V');
  });
  it('full, and the room the picker gets', () => {
    expect(isFull(inp(), [])).toBe(false);
    expect(isFull(inp(), [{ name: 'a' }])).toBe(true);
    expect(roomLeft(inp({ max: 3 }), [{ name: 'a' }])).toBe(2);
    expect(roomLeft(inp({ max: 3 }), [{ name: 'a' }, { name: 'b' }, { name: 'c' }])).toBe(1);
    expect(roomLeft(inp(), [{ name: 'a' }])).toBe(1);
  });
});

describe('adding files', () => {
  it('a file of a kind that is not accepted says so, and the list is the same', () => {
    const items: ImageItem[] = [{ name: 'a' }];
    const r = addImageFiles(inp({ max: 3 }), items, [file('image/gif')], null, makeUrl);
    expect(r.items).toBe(items);
    expect(r.released).toEqual([]);
    expect(r.said).toEqual([{ text: '只支持 PNG、JPG、WebP 图片', type: 'error' }]);
  });
  it('the kinds are the spec\'s', () => {
    const r = addImageFiles(inp({ accept: ['gif'] }), [], [file('image/png'), file('image/gif')], null, makeUrl);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]?.file?.type).toBe('image/gif');
    expect(r.said).toEqual([]);
    expect(addImageFiles(inp({ accept: ['gif'] }), [], [file('image/png')], null, makeUrl).said[0]?.text).toBe('只支持 GIF 图片');
  });
  it('a file over max_mb is said and skipped, the others go in', () => {
    const r = addImageFiles(inp({ max: 3, max_mb: 1 }), [], [file('image/png', 2 * 1024 * 1024), file('image/png', 1024 * 1024)], null, makeUrl);
    expect(r.items).toHaveLength(1);
    expect(r.said).toEqual([{ text: '图片太大了（超过 1 MB）', type: 'error' }]);
  });
  it('all files too large: the list is a copy, nothing released, nothing made', () => {
    let made = 0;
    const r = addImageFiles(inp({ max_mb: 1 }), [], [file('image/png', 5 * 1024 * 1024)], null, () => { made += 1; return 'x'; });
    expect(r.items).toEqual([]);
    expect(made).toBe(0);
    expect(r.said).toHaveLength(1);
  });
  it('several at once go after the others, in order, up to max', () => {
    const r = addImageFiles(inp({ max: 3 }), [{ name: 'a' }], [file('image/png', 1, 'x'), file('image/webp', 1, 'y')], null, makeUrl);
    expect(r.items.map((i) => i.name ?? i.file?.name)).toEqual(['a', 'x', 'y']);
    expect(r.released).toEqual([]);
    expect(r.items.every((i) => !i.file || (i.url ?? '').startsWith('blob:'))).toBe(true);
  });
  it('more than fit: each one that finds the list full takes the last place and the one it replaces is released', () => {
    const first = local('blob:a');
    const r = addImageFiles(inp({ max: 2 }), [{ name: 'a' }, first], [file('image/png', 1, 'x'), file('image/png', 1, 'y')], null, makeUrl);
    expect(r.items).toHaveLength(2);
    expect(r.items[1]?.file?.name).toBe('y');
    expect(r.released[0]).toBe(first);
    expect(r.released).toHaveLength(2);
    expect(r.released[1]?.file?.name).toBe('x');
  });
  it('a full list of max 1: the new one takes the place, the old one is released', () => {
    const old = local('blob:old');
    const r = addImageFiles(inp(), [old], [file('image/png', 1, 'x')], null, makeUrl);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).not.toBe(old);
    expect(r.released).toEqual([old]);
  });
  it('a slot picked: the first file replaces it, the next ones go after the others', () => {
    const a: ImageItem = { name: 'a' };
    const b = local('blob:b');
    const r = addImageFiles(inp({ max: 4 }), [a, b], [file('image/png', 1, 'x'), file('image/png', 1, 'y')], 1, makeUrl);
    expect(r.items).toHaveLength(3);
    expect(r.items[0]).toBe(a);
    expect(r.items[1]?.file?.name).toBe('x');
    expect(r.items[2]?.file?.name).toBe('y');
    expect(r.released).toEqual([b]);
  });
  it('a slot picked and the first file too large: the next one takes the slot', () => {
    const a = local('blob:a');
    const r = addImageFiles(inp({ max: 2, max_mb: 1 }), [a], [file('image/png', 9e6, 'big'), file('image/png', 1, 'ok')], 0, makeUrl);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]?.file?.name).toBe('ok');
    expect(r.released).toEqual([a]);
  });
  it('a slot that is not there: the file goes after the others', () => {
    const r = addImageFiles(inp({ max: 3 }), [{ name: 'a' }], [file('image/png', 1, 'x')], 5, makeUrl);
    expect(r.items).toHaveLength(2);
    expect(r.released).toEqual([]);
  });
  it('does not change the list it was given', () => {
    const items: ImageItem[] = [{ name: 'a' }];
    addImageFiles(inp({ max: 3 }), items, [file('image/png')], null, makeUrl);
    expect(items).toEqual([{ name: 'a' }]);
  });
});

describe('adding 素材库 pictures', () => {
  it('a name without uploads/, the path and the mtime kept', () => {
    const r = addLibraryPicks(inp({ max: 3 }), [], [{ path: 'uploads/cat.png', mtime: 5 }, { path: 'generated/x.png', mtime: 6 }]);
    expect(r.items).toEqual([
      { name: 'cat.png', lib: 'uploads/cat.png', mtime: 5 },
      { name: 'generated/x.png', lib: 'generated/x.png', mtime: 6 },
    ]);
    expect(r.released).toEqual([]);
    expect(r.said).toEqual([]);
  });
  it('a full list: the pick takes the last place, a local picture there is released', () => {
    const l = local('blob:l');
    const r = addLibraryPicks(inp({ max: 2 }), [{ name: 'a' }, l], [{ path: 'uploads/c.png', mtime: 1 }]);
    expect(r.items).toEqual([{ name: 'a' }, { name: 'c.png', lib: 'uploads/c.png', mtime: 1 }]);
    expect(r.released).toEqual([l]);
  });
});

describe('the thumbnails', () => {
  const urls: ImageUrls = {
    libThumb: (p, m) => `lib:${p}:${String(m)}`,
    inputThumb: (nm) => `thumb:${nm}`,
    inputView: (nm) => `view:${nm}`,
  };
  it('a local file shows itself, a 素材库 picture the library\'s thumbnail, a named one the input\'s', () => {
    expect(thumbOf(local('blob:z'), urls)).toBe('blob:z');
    expect(thumbOf({ name: 'c.png', lib: 'uploads/c.png', mtime: 3 }, urls)).toBe('lib:uploads/c.png:3');
    expect(thumbOf({ name: 'c.png' }, urls)).toBe('thumb:c.png');
  });
  it('the retry is the view of a named picture, and only when the page is ready', () => {
    expect(retryOf({ name: 'c.png' }, urls, true)).toBe('view:c.png');
    expect(retryOf({ name: 'c.png' }, urls, false)).toBeNull();
    expect(retryOf(local('blob:z'), urls, true)).toBeNull();
  });
});

describe('what leaves a list', () => {
  it('leftOut is by identity, releasable only a local picture with its URL', () => {
    const a = local('blob:a');
    const b: ImageItem = { name: 'b' };
    expect(leftOut([a, b], [b])).toEqual([a]);
    expect(leftOut([a, b], [a, b])).toEqual([]);
    expect(releasable(a)).toBe(true);
    expect(releasable(b)).toBe(false);
    expect(releasable(undefined)).toBe(false);
    expect(sameItems([a, b], [a, b])).toBe(true);
    expect(sameItems([a, b], [b, a])).toBe(false);
  });
  it('a copy of a local item (same object URL) is the same item: it is not released', () => {
    const a = local('blob:a');
    const copy: ImageItem = { file: {} as File, url: 'blob:a' };
    expect(leftOut([a], [copy])).toEqual([]);
    expect(sameItems([a], [copy])).toBe(true);
    expect(leftOut([a, local('blob:b')], [copy])).toHaveLength(1);
  });
});
