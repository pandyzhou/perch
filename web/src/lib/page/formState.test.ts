import { describe, expect, it } from 'vitest';
import { IMAGE_PAGE_RAW, TTS_PAGE_RAW } from './fixtures.test-util';
import { isEmpty, migrateForms, migrateJobs, persistForm, requiredFailure, resolveValues, reuseForm, uploadingFailure } from './formState';
import { normalizePage } from './spec';
import type { PageInput, PageView } from './types';
import { loadForm } from './values';

const img = normalizePage(IMAGE_PAGE_RAW);
const tts = normalizePage(TTS_PAGE_RAW);
const inp = (o: Record<string, unknown>): PageInput => ({ id: 'x', type: 'text', ...o }) as PageInput;

describe('persistForm', () => {
  it('file inputs keep what the service has a name for; everything else as it is; undefined is dropped', () => {
    const out = persistForm(img, {
      prompt: 'a cat', steps: undefined, seed: { value: 1, random: true }, images: [{ name: 'a.png', lib: 'L', mtime: 2, file: {} }, { file: {} }], extra: [1],
    });
    expect(out).toEqual({ prompt: 'a cat', seed: { value: 1, random: true }, images: [{ name: 'a.png', lib: 'L', mtime: 2 }], extra: [1] });
    expect(Object.keys(out)).toEqual(['prompt', 'seed', 'images', 'extra']);
  });
  it('a sound keeps its title and text, not the ones still uploading', () => {
    expect(persistForm(tts, { voice: [{ name: 'v.wav', lib: 'L', mtime: 1, title: 'T', text: 'hi' }, { name: 'w.wav', uploading: true }] }))
      .toEqual({ voice: [{ name: 'v.wav', lib: 'L', mtime: 1, title: 'T', text: 'hi' }] });
  });
  it('a missing form or spec without inputs', () => {
    expect(persistForm(img, null)).toEqual({});
    expect(persistForm(img, undefined)).toEqual({});
    expect(persistForm({}, { a: 1 })).toEqual({ a: 1 });
  });
  it('a file key with duplicate ids is judged by the first input of that id', () => {
    const sp = { inputs: [{ id: 'f', type: 'text' }, { id: 'f', type: 'audio' }, { id: 'g', type: 'audio' }] };
    expect(persistForm(sp, { f: [{ name: 'a', uploading: true }], g: [{ name: 'b', uploading: true }] })).toEqual({ f: [{ name: 'a' }], g: [] });
  });
});

describe('migrateForms (the legacy page\'s state)', () => {
  const old = {
    mode: 'edit',
    forms: {
      gen: { prompt: 'cat', aspect: '16:9', mp: 2, width: 800, height: 600, seed: 42, seedRandom: false, steps: 12, count: 2, junk: 1 },
      edit: { prompt: 'dog', seed: 7 },
      other: { prompt: 'zz' },
    },
    inputs: { edit: ['a.png', '', 5, 'b.png', 'c.png', 'd.png'], gen: ['x.png'], img2img: 'nope' },
  };
  it('the mode, the form of each mode with size and seed rebuilt, the file names of the images input', () => {
    const out = migrateForms(img, old);
    expect(out.v).toBe(1);
    expect(out.mode).toBe('edit');
    expect(Object.keys(out.forms)).toEqual(['gen', 'edit', 'img2img']);
    expect(out.forms.gen).toEqual({
      prompt: 'cat', steps: 12, count: 2, size: { aspect: '16:9', mp: 2, width: 800, height: 600 }, seed: { value: 42, random: false },
    });
    // the images input is not in mode gen (its names are not taken); in edit its override says max 3
    expect(out.forms.edit).toEqual({ prompt: 'dog', seed: { value: 7 }, images: [{ name: 'a.png' }, { name: 'b.png' }, { name: 'c.png' }] });
    expect(out.forms.img2img).toEqual({});
  });
  it('the images input takes as many names as its max', () => {
    const sp = normalizePage({ modes: [{ id: 'e' }], inputs: [{ id: 'pics', type: 'images', max: 2 }] });
    expect(migrateForms(sp, { inputs: { e: ['a', 'b', 'c'] } }).forms.e).toEqual({ pics: [{ name: 'a' }, { name: 'b' }] });
    expect(migrateForms(sp, { inputs: { e: [] } }).forms.e).toEqual({ pics: [] });
  });
  it('an unknown mode, or none, falls back to the first mode; junk is no state', () => {
    expect(migrateForms(img, { mode: 'zz' }).mode).toBe('gen');
    expect(migrateForms(img, null).mode).toBe('gen');
    expect(migrateForms(img, 'junk').forms).toEqual({ gen: {}, edit: {}, img2img: {} });
    expect(migrateForms(img, { forms: 5, inputs: 5 }).forms.gen).toEqual({});
    expect(migrateForms({ modes: [], inputs: [] }, {}).mode).toBe('');
  });
  it('only the keys that exist are copied; the seed needs a value or a random flag', () => {
    expect(migrateForms(img, { forms: { gen: { seedRandom: true } } }).forms.gen).toEqual({ seed: { random: true } });
    expect(migrateForms(img, { forms: { gen: { width: 5 } } }).forms.gen).toEqual({ size: { width: 5 } });
    expect(migrateForms(img, { forms: { gen: { prompt: undefined } } }).forms.gen).toEqual({});
  });
  it('copies what it takes', () => {
    const o = { forms: { gen: { loras: [{ name: 'a' }] } } };
    const out = migrateForms(img, o);
    expect(out.forms.gen?.loras).toEqual([{ name: 'a' }]);
    expect(out.forms.gen?.loras).not.toBe(o.forms.gen.loras);
  });
});

describe('migrateJobs', () => {
  const spec = normalizePage({ ...IMAGE_PAGE_RAW });
  const job = {
    id: 'j1', machine: 'm1', status: 'done', params: { mode: 'gen', prompt: 'cat' },
    images: [{ filename: 'a.png', subfolder: 'gen/new' }, { filename: 5 }, null, { subfolder: 'x' }], text: 'caption',
  };
  it('into the runner\'s records: meta, mode, files, texts', () => {
    const out = migrateJobs(spec, [job]);
    expect(out).toEqual([{
      id: 'j1', machine: 'm1', status: 'done', mode: 'gen', meta: { mode: 'gen', prompt: 'cat' },
      files: [{ kind: 'image', filename: 'a.png', subfolder: 'gen/new' }], texts: { caption: 'caption' },
    }]);
  });
  it('drops what has no id or machine; no text output means no texts; junk is a list of nothing', () => {
    const noText = normalizePage(TTS_PAGE_RAW);
    expect(migrateJobs(spec, [{ id: '', machine: 'm' }, { id: 'a' }, { id: 'a', machine: '' }, null, 5, { id: 1, machine: 'm' }])).toEqual([]);
    expect(migrateJobs(noText, [job])[0]?.texts).toEqual({});
    expect(migrateJobs(spec, [{ ...job, text: '' }])[0]?.texts).toEqual({});
    expect(migrateJobs(spec, undefined)).toEqual([]);
    expect(migrateJobs(spec, 'x')).toEqual([]);
    expect(migrateJobs(spec, [{ id: 'a', machine: 'm', params: 5, images: 'x' }])).toEqual([{ id: 'a', machine: 'm', mode: undefined, meta: {}, files: [], texts: {} }]);
  });
  it('a spec with no outputs array', () => {
    expect(migrateJobs({}, [{ id: 'a', machine: 'm', text: 't' }])[0]?.texts).toEqual({});
  });
});

describe('resolveValues', () => {
  const form = {
    prompt: 'cat', steps: '50', count: 3, size: { aspect: '16:9', mp: 1 }, seed: { value: 10, random: false }, loras: [{ name: 'a', strength: 1 }, { name: '', strength: 2 }],
    images: [{ name: 'a.png' }, { file: {} }, { name: '' }, { file: {} }],
  };
  it('the values of a mode as build.js gets them; a fixed seed moves by the job\'s number', () => {
    const v = resolveValues(img, 'edit', form, null, { index: 2 });
    expect(v).toEqual({
      images: ['a.png', '(待上传 1)', '(待上传 2)'],
      prompt: 'cat',
      size: { aspect: '16:9', mp: 1, width: 1360, height: 768 },
      steps: 50,
      count: 3,
      seed: 12,
      loras: [{ name: 'a', strength: 1 }],
      sampler: 'euler',
    });
  });
  it('the pictures are cut to the mode\'s max (the override of edit says 3, img2img keeps 1)', () => {
    expect(resolveValues(img, 'edit', { images: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }] }, null).images).toEqual(['a', 'b', 'c']);
    expect(resolveValues(img, 'img2img', { images: [{ name: 'a' }, { name: 'b' }] }, null).images).toEqual(['a']);
  });
  it('a random seed is drawn per job from the source given; a dry run keeps the form\'s number', () => {
    const rnd = { seed: { value: 5, random: true } };
    let n = 0;
    const random = (): number => [0.25, 0.5][n++ % 2] as number;
    expect(resolveValues(img, 'gen', rnd, null, { random }).seed).toBe(2 ** 46);
    expect(resolveValues(img, 'gen', rnd, null, { random }).seed).toBe(2 ** 47);
    expect(resolveValues(img, 'gen', rnd, null, { dry: true, index: 3 }).seed).toBe(8);
    expect(resolveValues(img, 'gen', rnd, null, { randomSeed: (i) => 100 + i, index: 4 }).seed).toBe(104);
  });
  it('Math.random is the default source', () => {
    const keep = Math.random;
    Math.random = () => 0.125;
    try {
      expect(resolveValues(img, 'gen', { seed: { value: 5, random: true } }, null).seed).toBe(2 ** 45);
    } finally {
      Math.random = keep;
    }
  });
  it('a sound goes along with its text; one without a name waits', () => {
    const v = resolveValues(tts, 'speak', { text: ' hi ', voice: [{ name: 'v.wav', text: 'ref' }] }, null);
    expect(v.voice).toEqual([{ name: 'v.wav', text: 'ref' }]);
    expect(v.text).toBe(' hi ');
    expect(resolveValues(tts, 'speak', { voice: [{ name: 'v.wav' }] }, null).voice).toEqual(['v.wav']);
    expect(resolveValues(tts, 'speak', { voice: [{ file: {} }] }, null).voice).toEqual(['(待上传 1)']);
  });
  it('a missing form, a null value and an unknown mode', () => {
    expect(resolveValues(img, 'gen', undefined, null, { dry: true }).steps).toBe(30);
    expect(resolveValues(img, 'gen', { steps: null }, null).steps).toBe(30);
    expect(resolveValues(img, 'nosuch', {}, null, { dry: true })).toMatchObject({ prompt: '', count: 1 });
  });
  it('a type that is not registered gives undefined', () => {
    const sp = { inputs: [{ id: 'q', type: 'image' }] };
    expect(resolveValues(sp, 'm', { q: 1 }, null)).toEqual({ q: undefined });
  });
});

describe('isEmpty', () => {
  it('by type', () => {
    expect(isEmpty(inp({ type: 'text' }), '  ')).toBe(true);
    expect(isEmpty(inp({ type: 'textarea' }), null)).toBe(true);
    expect(isEmpty(inp({ type: 'text' }), 0)).toBe(false);
    expect(isEmpty(inp({ type: 'images' }), [])).toBe(true);
    expect(isEmpty(inp({ type: 'audio' }), [{ name: 'a' }])).toBe(false);
    expect(isEmpty(inp({ type: 'loras' }), 'x')).toBe(true);
    expect(isEmpty(inp({ type: 'number' }), null)).toBe(true);
    expect(isEmpty(inp({ type: 'count' }), '')).toBe(true);
    expect(isEmpty(inp({ type: 'number' }), 0)).toBe(false);
    for (const t of ['select', 'toggle', 'seed', 'size']) expect(isEmpty(inp({ type: t }), '')).toBe(false);
  });
});

describe('requiredFailure', () => {
  it('the prompt input first, with its own words', () => {
    expect(requiredFailure(img, 'edit', {}, null)).toEqual({ input: 'prompt', message: '先写提示词' });
    expect(requiredFailure(img, 'edit', { prompt: 'x' }, null)).toEqual({ input: 'images', message: '先选一张图片' });
    expect(requiredFailure(img, 'edit', { prompt: 'x', images: [{ name: 'a' }] }, null)).toBeNull();
    expect(requiredFailure(img, 'gen', { prompt: ' ' }, null)).toEqual({ input: 'prompt', message: '先写提示词' });
    expect(requiredFailure(img, 'gen', { prompt: 'x' }, null)).toBeNull();
  });
  it('a required input that is not a string asks with the label', () => {
    const sp = normalizePage({ inputs: [{ id: 'a', type: 'text', label: '名字', required: true }, { id: 'b', type: 'text', required: 1 }] });
    expect(requiredFailure(sp, undefined, { a: '' }, null)).toEqual({ input: 'a', message: '请填写「名字」' });
    expect(requiredFailure(sp, undefined, { a: 'x' }, null)).toEqual({ input: 'b', message: '请填写「b」' });
  });
  it('an input that is not shown (when) is not asked for', () => {
    const sp = normalizePage({ inputs: [{ id: 'sw', type: 'toggle' }, { id: 'a', type: 'text', required: true, when: { sw: true } }] });
    expect(requiredFailure(sp, undefined, { sw: false }, null)).toBeNull();
    expect(requiredFailure(sp, undefined, { sw: true }, null)).toEqual({ input: 'a', message: '请填写「a」' });
    expect(requiredFailure(sp, undefined, undefined, null)).toBeNull();
  });
  it('pattern: its message or the label; blank passes; a pattern that does not compile passes', () => {
    const sp = normalizePage({ inputs: [{ id: 'a', type: 'text', label: '码', pattern: '^[a-z]+$' }, { id: 'b', type: 'text', pattern: '^x$', pattern_message: '只能是 x' }, { id: 'c', type: 'text', pattern: '(' }] });
    expect(requiredFailure(sp, undefined, { a: 'ab1', b: 'x', c: 'z' }, null)).toEqual({ input: 'a', message: '「码」的格式不对' });
    expect(requiredFailure(sp, undefined, { a: 'ab', b: 'y', c: 'z' }, null)).toEqual({ input: 'b', message: '只能是 x' });
    expect(requiredFailure(sp, undefined, { a: ' ', b: '', c: 'z' }, null)).toBeNull();
  });
  it('a sound still uploading is not a required failure (uploadingFailure says it)', () => {
    const sp = normalizePage({ inputs: [{ id: 'v', type: 'audio', label: '声音', required: true }, { id: 't', type: 'text', required: true }] });
    expect(requiredFailure(sp, undefined, { v: [{ name: 'a.wav' }], t: 'x' }, null)).toBeNull();
    expect(requiredFailure(sp, undefined, { v: [], t: 'x' }, null)).toEqual({ input: 'v', message: '请填写「声音」' });
  });
  it('the values are cleaned first (a number out of range is held, so never empty)', () => {
    const sp = normalizePage({ inputs: [{ id: 'n', type: 'number', required: true, min: 1 }] });
    expect(requiredFailure(sp, undefined, { n: '' }, null)).toBeNull();
  });
});

describe('reuseForm', () => {
  const page = (env: Record<string, string> | null): PageView => ({ machine: () => (env ? { env } : null) });
  const fp = {
    mode: 'gen',
    values: {
      prompt: 'old prompt', steps: 44, count: 5, seed: { value: 99, random: true },
      size: { aspect: '16:9', mp: 2, width: 1936, height: 1088 }, images: [{ name: 'a' }, { name: 'b' }], zz: { keep: 1 },
    },
  };
  it('the values over the current form, the seed fixed, the count 1, a kept ratio keeps the width and height', () => {
    const cur = { prompt: 'now', size: { aspect: '1:1', mp: 1, width: 640, height: 480 }, steps: 3 };
    const f = reuseForm(img, 'gen', cur, fp, page(null));
    expect(f.prompt).toBe('old prompt');
    expect(f.steps).toBe(44);
    expect(f.count).toBe(1);
    expect(f.seed).toEqual({ value: 99, random: false });
    expect(f.size).toEqual({ aspect: '16:9', mp: 2, width: 640, height: 480 });
    expect(f.zz).toEqual({ keep: 1 });
    // the images input is not in mode gen: copied as a key, not cut
    expect(f.images).toEqual([{ name: 'a' }, { name: 'b' }]);
  });
  it('a ratio that gives another size becomes a custom size', () => {
    const f = reuseForm(img, 'gen', {}, { values: { size: { aspect: '16:9', mp: 2, width: 1000, height: 500 } } }, page(null));
    expect(f.size).toEqual({ aspect: 'custom', mp: 2, width: 1000, height: 500 });
    const g = reuseForm(img, 'gen', {}, { values: { size: { aspect: '5:7', mp: 1, width: 640, height: 896 } } }, page(null));
    expect(g.size).toMatchObject({ aspect: 'custom', width: 640, height: 896 });
  });
  it('a size with megapixels only changes the megapixels; a size that is no object is left alone', () => {
    expect(reuseForm(img, 'gen', {}, { values: { size: { mp: 0.5 } } }, page(null)).size).toEqual({ aspect: '1:1', mp: 0.5, width: 1024, height: 1024 });
    expect(reuseForm(img, 'gen', {}, { values: { size: 5 } }, page(null)).size).toEqual({ aspect: '1:1', mp: 1, width: 1024, height: 1024 });
  });
  it('pictures are cut to the mode\'s max', () => {
    const f = reuseForm(img, 'edit', {}, { values: { images: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }] } }, page(null));
    expect(f.images).toEqual([{ name: 'a' }, { name: 'b' }, { name: 'c' }]);
    expect(reuseForm(img, 'img2img', {}, { values: { images: [{ name: 'a' }, { name: 'b' }] } }, page(null)).images).toEqual([{ name: 'a' }]);
    const keep = reuseForm(normalizePage({ modes: [{ id: 'm', override: { p: { max: 3 } } }], inputs: [{ id: 'p', type: 'images' }] }), 'm', {}, { values: { p: [1, 2, 3, 4] } }, page(null));
    expect(keep.p).toEqual([1, 2, 3]);
  });
  it('a select that follows the deployment goes back to follow when it is the deployed file or a retired one', () => {
    const sp = normalizePage({ modes: [{ id: 'm' }], inputs: [{ id: 's', type: 'select', follow: '${F}', retired: ['old'], options: { list: 'x' } }] });
    const f = (v: string, env: Record<string, string> | null) => reuseForm(sp, 'm', {}, { values: { s: v } }, page(env)).s;
    expect(f('m.gguf', { F: 'm.gguf' })).toBe('');
    expect(f('old', { F: 'm.gguf' })).toBe('');
    expect(f('other.gguf', { F: 'm.gguf' })).toBe('other.gguf');
    expect(f('m.gguf', null)).toBe('m.gguf');
    expect(f('', { F: 'm.gguf' })).toBe('');
  });
  it('no fromParams: the current form only (the seed fixed, count 1)', () => {
    const f = reuseForm(img, 'gen', { prompt: 'p', seed: { value: 5, random: true } }, null, page(null));
    expect(f).toEqual({ ...loadForm(img, 'gen', { prompt: 'p' }, page(null)), seed: { value: 5, random: false }, count: 1 });
    expect(reuseForm(img, 'gen', {}, { values: 5 }, page(null)).seed).toEqual({ value: 0, random: false });
  });
  it('reads the machine from the page when it has none', () => {
    expect(() => reuseForm(img, 'gen', {}, fp, null)).not.toThrow();
  });
});

describe('uploadingFailure', () => {
  const sp = normalizePage({ inputs: [{ id: 'v', type: 'audio', label: '声音', required: true }, { id: 'w', type: 'audio' }, { id: 'sw', type: 'toggle' }, { id: 'h', type: 'audio', when: { sw: true } }] });
  const msg = '声音还在上传，稍等一下';
  it('names the first sound input that has a file on its way up, also when it is not required', () => {
    expect(uploadingFailure(sp, undefined, { v: [{ name: 'a.wav' }], w: [{ file: {}, uploading: true }] }, null)).toEqual({ input: 'w', message: msg });
    expect(uploadingFailure(sp, undefined, { v: [{ file: {}, uploading: true }], w: [] }, null)).toEqual({ input: 'v', message: msg });
  });
  it('a list with nothing uploading, no form, and an input that is not shown pass', () => {
    expect(uploadingFailure(sp, undefined, { v: [{ name: 'a.wav' }], w: [] }, null)).toBeNull();
    expect(uploadingFailure(sp, undefined, undefined, null)).toBeNull();
    expect(uploadingFailure(sp, undefined, { sw: false, h: [{ file: {}, uploading: true }] }, null)).toBeNull();
    expect(uploadingFailure(sp, undefined, { sw: true, h: [{ file: {}, uploading: true }] }, null)).toEqual({ input: 'h', message: msg });
  });
});
