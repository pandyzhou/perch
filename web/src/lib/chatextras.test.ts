import { describe, expect, it } from 'vitest';
import {
  NO_VISION,
  canTakePicture,
  failedQuietly,
  isPicFile,
  libPathOf,
  libraryRoom,
  maxPicMb,
  maxPics,
  mergeParams,
  noVision,
  numberView,
  outputText,
  picName,
  planFiles,
  planLibrary,
  presetOn,
  resetValues,
  takenType,
} from './chatextras';
import { normalizePage, type PageInput, type SpecLike } from './page';

const f = (name: string, type = 'image/png', size = 100) => ({ name, type, size });
const base = { noVision: false, have: 0, max: 8, maxMb: 20, pasted: false, now: 1700000000000, seq: 0 };

describe('isPicFile', () => {
  it('goes by the type, and by the name only when there is no type', () => {
    expect(isPicFile(f('a.png'))).toBe(true);
    expect(isPicFile(f('a.bin', 'image/webp'))).toBe(true);
    expect(isPicFile(f('a.JPG', ''))).toBe(true);
    expect(isPicFile(f('a.svg', 'image/svg+xml'))).toBe(false);
    expect(isPicFile(f('a.png', 'application/octet-stream'))).toBe(false);
    expect(isPicFile(f('notes.txt', 'text/plain'))).toBe(false);
  });
});

describe('the limits', () => {
  it('maxPics: 8 by default, held between 1 and 16', () => {
    expect(maxPics({})).toBe(8);
    expect(maxPics(null)).toBe(8);
    expect(maxPics({ chat: { max_images: 3 } })).toBe(3);
    expect(maxPics({ chat: { max_images: 99 } })).toBe(16);
    expect(maxPics({ chat: { max_images: -4 } })).toBe(1);
    expect(maxPics({ chat: 'x' })).toBe(8);
  });
  it('maxPicMb: 20 by default, held between 1 and 50', () => {
    expect(maxPicMb({})).toBe(20);
    expect(maxPicMb({ chat: { max_image_mb: 1 } })).toBe(1);
    expect(maxPicMb({ chat: { max_image_mb: 500 } })).toBe(50);
    expect(maxPicMb({ chat: { max_image_mb: 'abc' } })).toBe(20);
  });
  it('noVision: only a model that says no', () => {
    expect(noVision({ state: 'ok', data: { vision: false } })).toBe(true);
    expect(noVision({ state: 'ok', data: { vision: null } })).toBe(false);
    expect(noVision({ state: 'ok', data: { vision: true } })).toBe(false);
    expect(noVision({ state: 'loading', data: null })).toBe(false);
    expect(noVision({ state: 'none', data: null })).toBe(false);
  });
});

describe('picName', () => {
  it('renames a pasted image.<ext>, no other', () => {
    expect(picName('image.png', true, 'image/png', 5, 2)).toBe('pasted-5-2.png');
    expect(picName('image.jpeg', true, 'image/jpeg', 5, 3)).toBe('pasted-5-3.jpg');
    expect(picName('', true, 'image/webp', 5, 4)).toBe('pasted-5-4.webp');
    expect(picName('image.png', false, 'image/png', 5, 2)).toBe('image.png');
    expect(picName('cat.png', true, 'image/png', 5, 2)).toBe('cat.png');
    expect(picName('', false, 'image/png', 5, 2)).toBe('image.png');
  });
});

describe('planFiles', () => {
  it('takes pictures and numbers them after seq', () => {
    const p = planFiles([f('a.png'), f('b.png')], { ...base, seq: 4 });
    expect(p.toasts).toEqual([]);
    expect(p.accepted.map((x) => [x.name, x.id])).toEqual([['a.png', 5], ['b.png', 6]]);
  });
  it('says nothing for no files', () => {
    expect(planFiles([], base)).toEqual({ accepted: [], toasts: [] });
  });
  it('a model that cannot see takes nothing and says so', () => {
    const p = planFiles([f('a.png')], { ...base, noVision: true });
    expect(p).toEqual({ accepted: [], toasts: [NO_VISION] });
  });
  it('files that are no pictures take nothing', () => {
    const p = planFiles([f('a.txt', 'text/plain')], base);
    expect(p.accepted).toEqual([]);
    expect(p.toasts).toEqual(['只能发 PNG、JPG、WebP、GIF 图片']);
  });
  it('leaves the files that are no pictures when others are', () => {
    const p = planFiles([f('a.txt', 'text/plain'), f('b.png')], base);
    expect(p.accepted.map((x) => x.name)).toEqual(['b.png']);
    expect(p.toasts).toEqual([]);
  });
  it('passes over a picture that is too big and goes on', () => {
    const p = planFiles([f('big.png', 'image/png', 2 * 1024 * 1024 + 1), f('ok.png')], { ...base, maxMb: 2 });
    expect(p.accepted.map((x) => x.name)).toEqual(['ok.png']);
    expect(p.toasts).toEqual(['「big.png」超过 2 MB，没有加进来']);
    expect(planFiles([f('edge.png', 'image/png', 2 * 1024 * 1024)], { ...base, maxMb: 2 }).accepted).toHaveLength(1);
  });
  it('stops at the number of pictures a message takes, and says so once', () => {
    const p = planFiles([f('1.png'), f('2.png'), f('3.png'), f('4.png')], { ...base, max: 3, have: 1 });
    expect(p.accepted.map((x) => x.name)).toEqual(['1.png', '2.png']);
    expect(p.toasts).toEqual(['一条消息最多 3 张图片']);
  });
  it('a too big picture does not use up a place', () => {
    const p = planFiles([f('big.png', 'image/png', 9e6), f('a.png'), f('b.png')], { ...base, max: 2, maxMb: 1 });
    expect(p.accepted.map((x) => x.name)).toEqual(['a.png', 'b.png']);
  });
  it('names pasted pictures', () => {
    const p = planFiles([f('image.png')], { ...base, pasted: true, seq: 0 });
    expect(p.accepted[0]?.name).toBe('pasted-1700000000000-1.png');
  });
});

describe('libPathOf', () => {
  it('takes the answer\'s path, else builds one from the name', () => {
    expect(libPathOf({ path: 'uploads/x.png', mtime: 7 }, 'a.png')).toEqual({ lib: 'uploads/x.png', mtime: 7 });
    expect(libPathOf({ name: 'x2.png' }, 'a.png')).toEqual({ lib: 'uploads/x2.png', mtime: 0 });
    expect(libPathOf(null, 'a.png')).toEqual({ lib: 'uploads/a.png', mtime: 0 });
  });
});

describe('presetOn', () => {
  it('needs the same non-empty text', () => {
    expect(presetOn({ system: 'abc' }, 'abc')).toBe(true);
    expect(presetOn({ system: 'abc' }, 'abd')).toBe(false);
    expect(presetOn({ system: '' }, '')).toBe(false);
  });
});

describe('failedQuietly', () => {
  it('is quiet for a lapsed login, and for a conversation that is gone when asked', () => {
    expect(failedQuietly({ auth: true }, false)).toBe(true);
    expect(failedQuietly({ status: 401 }, false)).toBe(true);
    expect(failedQuietly({ status: 404 }, true)).toBe(true);
    expect(failedQuietly({ status: 404 }, false)).toBe(false);
    expect(failedQuietly(new Error('x'), true)).toBe(false);
  });
});

const spec = normalizePage({
  runner: 'openai-chat',
  layout: 'chat',
  inputs: [
    { id: 'custom', type: 'toggle', label: 'c' },
    { id: 'temperature', type: 'number', min: 0, max: 2, step: 0.05, default: 0.7, display: 'slider', digits: 2, ends: ['a', 'b', 'c'] },
    { id: 'top_k', type: 'number', min: 0, max: 200, step: 1, default: 40 },
    { id: 'lang', type: 'text', default: 'zh' },
  ],
  reset: { label: 'r', keep: ['lang'] },
}) as unknown as SpecLike;

describe('mergeParams', () => {
  it('lays the form over what was saved', () => {
    expect(mergeParams({ a: 1, b: 2 }, { b: 3, c: 4 })).toEqual({ a: 1, b: 3, c: 4 });
    expect(mergeParams(null, { b: 3 })).toEqual({ b: 3 });
    expect(mergeParams([1], { b: 3 })).toEqual({ b: 3 });
  });
});

describe('resetValues', () => {
  it('gives the defaults and keeps what reset.keep names', () => {
    const r = resetValues(spec, { custom: true, temperature: 0.3, top_k: 5, lang: 'en' }, {});
    expect(r).toEqual({ custom: false, temperature: 0.7, top_k: 40, lang: 'en' });
  });
  it('a kept input that was not there gets its default', () => {
    expect(resetValues(spec, { custom: true }, {})['lang']).toBe('zh');
  });
});

describe('numberView', () => {
  const view = (s: PageInput) => numberView(s);
  it('a slider has its range, digits and at most two ends', () => {
    const v = view({ id: 't', type: 'number', min: 0, max: 2, step: 0.05, display: 'slider', digits: 3, ends: ['a', 'b', 'c'] });
    expect(v).toEqual({ slider: true, min: 0, max: 2, step: 0.05, digits: 3, ends: ['a', 'b'] });
  });
  it('a plain field without bounds has none to set', () => {
    expect(view({ id: 't', type: 'number' })).toEqual({ slider: false, min: null, max: null, step: null, digits: 2, ends: [] });
  });
  it('display slider counts for a number only', () => {
    expect(view({ id: 't', type: 'count', display: 'slider' }).slider).toBe(false);
    expect(view({ id: 't', type: 'count' })).toMatchObject({ min: 1, max: 8, step: 1 });
  });
});

describe('outputText', () => {
  it('writes the decimals', () => {
    expect(outputText(0.7, 2)).toBe('0.70');
    expect(outputText(40, 0)).toBe('40');
    expect(outputText(undefined, 2)).toBe('');
  });
});

describe('planLibrary', () => {
  const o = { noVision: false, have: [] as string[], haveCount: 0, max: 3, seq: 10 };
  it('takes the pictures by their path, numbered on', () => {
    const p = planLibrary([{ path: 'uploads/a.png', name: 'a.png', mtime: 5 }, { path: 'generated/b.png' }], o);
    expect(p.accepted).toEqual([{ id: 11, name: 'a.png', lib: 'uploads/a.png', mtime: 5 }, { id: 12, name: 'b.png', lib: 'generated/b.png', mtime: 0 }]);
    expect(p.toasts).toEqual([]);
  });
  it('says the model cannot see and takes nothing', () => {
    const p = planLibrary([{ path: 'a.png' }], { ...o, noVision: true });
    expect(p.accepted).toEqual([]);
    expect(p.toasts).toEqual([NO_VISION]);
  });
  it('passes over what is there or has no path', () => {
    const p = planLibrary([{ path: 'a.png' }, { name: 'x' }, null, { path: 'a.png' }], { ...o, have: ['a.png'], haveCount: 1 });
    expect(p.accepted).toEqual([]);
    expect(p.toasts).toEqual([]);
  });
  it('stops at the number a message takes and says so once', () => {
    const p = planLibrary([{ path: 'a' }, { path: 'b' }, { path: 'c' }], { ...o, have: ['x', 'y'], haveCount: 2 });
    expect(p.accepted.map((x) => x.lib)).toEqual(['a']);
    expect(p.toasts).toEqual(['一条消息最多 3 张图片']);
  });
  it('does not take one twice in a list', () => {
    expect(planLibrary([{ path: 'a' }, { path: 'a' }], o).accepted.map((x) => x.lib)).toEqual(['a']);
  });
});

describe('libraryRoom', () => {
  it('is what is left, or the reason there is none', () => {
    expect(libraryRoom({ noVision: false, have: 2, max: 8 })).toEqual({ room: 6, toast: '' });
    expect(libraryRoom({ noVision: false, have: 8, max: 8 })).toEqual({ room: 0, toast: '一条消息最多 8 张图片' });
    expect(libraryRoom({ noVision: true, have: 0, max: 8 })).toEqual({ room: 0, toast: NO_VISION });
  });
});

describe('canTakePicture', () => {
  it('wants a picture: by its kind, else by its name', () => {
    expect(canTakePicture({ kind: 'image', name: 'x' })).toBe(true);
    expect(canTakePicture({ name: 'a.PNG' })).toBe(true);
    expect(canTakePicture({ path: 'uploads/a.webp' })).toBe(true);
    expect(canTakePicture({ kind: 'audio', name: 'a.png' })).toBe(false);
    expect(canTakePicture({ name: 'a.wav' })).toBe(false);
    expect(canTakePicture(null)).toBe(false);
    expect(canTakePicture('a.png')).toBe(false);
  });
  it('gives a picture from a page a type', () => {
    expect(takenType('image/jpeg')).toBe('image/jpeg');
    expect(takenType('')).toBe('image/png');
    expect(takenType('image/svg+xml')).toBe('image/png');
  });
});
