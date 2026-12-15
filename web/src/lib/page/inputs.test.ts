import { describe, expect, it } from 'vitest';
import { IMAGE_PAGE_RAW } from './fixtures.test-util';
import {
  cleanAudio, cleanImages, loraAddDisabled, loraEmptyText, loraInfo, loraKnown, loraLabel, loraNames, loraNewRow, loraRowView, loraShort,
  loraTriggers, loraView, parseAspect, persistAudio, persistImages, seedFromInput, seedView, sizeAspects, sizeCustom, sizeEditSide, sizeMps,
  sizeOf, sizePick, sizeSettleSide, sizeView,
} from './inputs';
import { normalizePage } from './spec';
import type { PageInput, PageView } from './types';
import { clean, resolve } from './values';

const inp = (type: string, o: Record<string, unknown> = {}): PageInput => ({ id: 'x', type, ...o }) as PageInput;
const spec = normalizePage(IMAGE_PAGE_RAW);
const input = (id: string): PageInput => spec.inputs.find((i) => i.id === id) as PageInput;

describe('count', () => {
  const c = inp('count', { max: 4 });
  it('holds 1 to max, whole numbers, and defaults to 1', () => {
    expect(clean(c, undefined, {})).toBe(1);
    expect(clean(c, '3', {})).toBe(3);
    expect(clean(c, 0, {})).toBe(1);
    expect(clean(c, 9, {})).toBe(4);
    expect(clean(c, 2.6, {})).toBe(3);
    expect(clean(c, 'x', {})).toBe(1);
    expect(resolve(c, 7, {})).toBe(4);
  });
  it('max defaults to 8; a default of the input is held to the range', () => {
    expect(clean(inp('count'), 100, {})).toBe(8);
    expect(clean(inp('count', { default: 5 }), null, {})).toBe(5);
    expect(clean(inp('count', { default: 50 }), null, {})).toBe(8);
  });
  it('the real input of the image page', () => {
    expect(clean(input('count'), undefined, {})).toBe(1);
    expect(clean(input('count'), 12, {})).toBe(8);
  });
});

describe('seed', () => {
  const s = input('seed');
  it('takes an object, a bare number (fixed), or the default', () => {
    expect(clean(s, undefined, {})).toEqual({ value: 0, random: true });
    expect(clean(s, { value: 5, random: false }, {})).toEqual({ value: 5, random: false });
    expect(clean(s, 7, {})).toEqual({ value: 7, random: false });
    expect(clean(s, '12.9', {})).toEqual({ value: 12, random: false });
    expect(clean(s, { value: 3 }, {})).toEqual({ value: 3, random: true });
    expect(clean(s, { random: false }, {})).toEqual({ value: 0, random: false });
    expect(clean(s, null, {})).toEqual({ value: 0, random: true });
  });
  it('holds the value in 0..max (2^52) and floors it', () => {
    expect(clean(s, { value: -4, random: false }, {})).toEqual({ value: 0, random: false });
    expect(clean(s, { value: 1e30, random: false }, {})).toEqual({ value: 2 ** 52, random: false });
    expect(clean(inp('seed', { max: 100 }), { value: 250.5, random: 1 }, {})).toEqual({ value: 100, random: true });
    expect(clean(s, { value: 'abc', random: false }, {})).toEqual({ value: 0, random: false });
  });
  it('the mode default of the page and a default that is no object', () => {
    const page: PageView = { defaultOf: () => ({ value: 9, random: false }) };
    expect(clean(s, undefined, page)).toEqual({ value: 9, random: false });
    expect(clean(inp('seed', { default: 3 }), undefined, {})).toEqual({ value: 0, random: true });
  });
  it('resolve is clean', () => {
    expect(resolve(s, { value: 4.2, random: false }, {})).toEqual({ value: 4, random: false });
  });
  it('seedView: the words of the part, with defaults', () => {
    expect(seedView(inp('seed'))).toEqual({ max: 2 ** 52, randomHelp: '每张图用新的随机种子', randomLabel: '随机' });
    expect(seedView(inp('seed', { max: 9, random_help: 'h', random_label: 'r' }))).toEqual({ max: 9, randomHelp: 'h', randomLabel: 'r' });
  });
  it('seedFromInput: typing ignores a text that is no number, leaving cleans it anyway', () => {
    const cur = { value: 5, random: true };
    expect(seedFromInput(s, {}, cur, 'x', false)).toBeNull();
    expect(seedFromInput(s, {}, cur, '12', false)).toEqual({ value: 12, random: true });
    expect(seedFromInput(s, {}, cur, 'x', true)).toEqual({ value: 0, random: true });
    expect(seedFromInput(s, {}, cur, '-3', true)).toEqual({ value: 0, random: true });
  });
});

describe('size', () => {
  const sz = input('size');
  it('the helpers of the spec', () => {
    expect(parseAspect('16:9')).toEqual([16, 9]);
    expect(parseAspect('16x9')).toBeNull();
    expect(parseAspect('1:')).toBeNull();
    expect(sizeAspects(sz)).toEqual(['1:1', '4:3', '16:9']);
    expect(sizeAspects(inp('size', { aspects: ['1:1', 'bad', '2:3'] }))).toEqual(['1:1', '2:3']);
    expect(sizeAspects(inp('size', { aspects: false }))).toEqual([]);
    expect(sizeCustom(sz)).toEqual({ min: 256, max: 2048, step: 16 });
    expect(sizeCustom(inp('size', { custom: {} }))).toEqual({ min: 256, max: 2048, step: 16 });
    expect(sizeCustom(inp('size', { aspects: false, custom: {} }))).toBeNull();
    expect(sizeCustom(inp('size'))).toBeNull();
    expect(sizeMps(sz).map((m) => m.value)).toEqual([0.5, 1, 2]);
    expect(sizeMps(inp('size', { megapixels: 3 }))).toEqual([]);
  });
  it('sizeOf: ratios follow the megapixels and snap, custom is held to the limits', () => {
    expect(sizeOf(sz, { aspect: '1:1', mp: 1 })).toEqual([1024, 1024]);
    expect(sizeOf(sz, { aspect: '16:9', mp: 1 })).toEqual([1360, 768]);
    expect(sizeOf(sz, { aspect: '4:3', mp: 0.5 })).toEqual([832, 624]);
    expect(sizeOf(sz, { aspect: 'custom', width: 1000, height: 5000 })).toEqual([1008, 2048]);
    expect(sizeOf(sz, { aspect: 'custom', width: 10, height: 'x' })).toEqual([256, 256]);
    expect(sizeOf(inp('size'), { aspect: 'custom', mp: 1 })).toEqual([1024, 1024]);
    expect(sizeOf(inp('size'), { aspect: 'junk', mp: 99 })).toEqual([2048, 2048]);
    expect(sizeOf(inp('size', { snap: 8, max_side: 600 }), { aspect: '1:1', mp: 4 })).toEqual([600, 600]);
  });
  it('clean: the default, a held value, a ratio that is not offered, a megapixel that is not offered', () => {
    expect(clean(sz, undefined, {})).toEqual({ aspect: '1:1', mp: 1, width: 1024, height: 1024 });
    expect(clean(sz, { aspect: '16:9', mp: 2, width: 500, height: 400 }, {})).toEqual({ aspect: '16:9', mp: 2, width: 500, height: 400 });
    expect(clean(sz, { aspect: '3:2', mp: 0.5 }, {})).toMatchObject({ aspect: '1:1', mp: 0.5 });
    expect(clean(sz, { aspect: 'custom', mp: 3 }, {})).toMatchObject({ aspect: 'custom', mp: 1 });
    expect(clean(sz, { aspect: 'custom', width: 99999, height: 3 }, {})).toMatchObject({ width: 2048, height: 256 });
    expect(clean(sz, { aspect: 5, mp: '2' }, {})).toMatchObject({ aspect: '1:1', mp: 2 });
    expect(clean(sz, 'junk', {})).toEqual({ aspect: '1:1', mp: 1, width: 1024, height: 1024 });
  });
  it('clean: a spec without ratios or custom keeps what it is given; a mode override takes the ratios away', () => {
    const bare = inp('size');
    expect(clean(bare, { aspect: 'whatever', mp: 9, width: 10, height: 5000 }, {})).toEqual({ aspect: 'whatever', mp: 4, width: 256, height: 4096 });
    expect(clean(inp('size', { aspects: false, megapixels: [{ value: 1 }, { value: 2 }] }), { mp: 5 }, {})).toMatchObject({ aspect: '1:1', mp: 1 });
  });
  it('resolve gives the pixels', () => {
    expect(resolve(sz, { aspect: '16:9', mp: 1 }, {})).toEqual({ aspect: '16:9', mp: 1, width: 1360, height: 768 });
    expect(resolve(sz, { aspect: 'custom', width: 1000, height: 1000 }, {})).toEqual({ aspect: 'custom', mp: 1, width: 1008, height: 1008 });
  });
  it('sizeView: chips with icons, the custom row, the megapixel select, the line under', () => {
    const v = sizeView(sz, { aspect: '16:9', mp: 2, width: 1024, height: 1024 });
    expect(v.hasRatios).toBe(true);
    expect(v.chips.map((c) => [c.key, c.label, c.active])).toEqual([['1:1', '1:1', false], ['4:3', '4:3', false], ['16:9', '16:9', true], ['custom', '自定义', false]]);
    expect(v.chips[0]?.shape).toEqual({ width: 18, height: 18 });
    expect(v.chips[2]?.shape).toEqual({ width: 18, height: 10 });
    expect(v.chips[3]?.shape).toBeNull();
    expect(v.showCustom).toBe(false);
    expect(v.showMp).toBe(true);
    expect(v.mpLabel).toBe('清晰度');
    expect(v.mpOptions).toEqual([['0.5', '0.5 MP'], ['1', '1 MP'], ['2', '2 MP']]);
    expect(v.mpValue).toBe('2');
    expect(v.out).toBe('输出 1936 × 1088');
    const c = sizeView(sz, { aspect: 'custom', mp: 1, width: 1000, height: 600 });
    expect(c.showCustom).toBe(true);
    expect(c.showMp).toBe(false);
    expect(c.out).toBe('输出 1008 × 608');
    const none = sizeView(inp('size', { aspects: false, megapixels: [{ value: 1 }] }), { aspect: '1:1', mp: 1 });
    expect(none.hasRatios).toBe(false);
    expect(none.chips).toEqual([]);
    expect(none.out).toBe('按原图的比例缩放到这个大小');
    expect(sizeView(inp('size', { aspects: false, fit_note: 'N' }), { aspect: '1:1', mp: 1 }).out).toBe('N');
  });
  it('sizePick: 自定义 starts from the size computed now, once', () => {
    const cur = { aspect: '16:9', mp: 1, width: 640, height: 480 };
    expect(sizePick(sz, cur, 'custom')).toEqual({ aspect: 'custom', mp: 1, width: 1360, height: 768 });
    expect(sizePick(sz, { ...cur, aspect: 'custom' }, 'custom')).toEqual({ aspect: 'custom', mp: 1, width: 640, height: 480 });
    expect(sizePick(sz, cur, '4:3')).toEqual({ ...cur, aspect: '4:3' });
    expect(cur.aspect).toBe('16:9');
  });
  it('sizeEditSide and sizeSettleSide', () => {
    const cur = { aspect: 'custom', mp: 1, width: 1024, height: 512 };
    expect(sizeEditSide(sz, cur, 'width', 'x')).toBeNull();
    expect(sizeEditSide(sz, cur, 'width', '5000')).toEqual({ ...cur, width: 2048 });
    expect(sizeEditSide(sz, cur, 'height', '100')).toEqual({ ...cur, height: 256 });
    expect(sizeEditSide(inp('size'), cur, 'width', '100')).toBeNull();
    expect(sizeSettleSide(sz, cur, 'width', '1000')).toEqual({ cur: { ...cur, width: 1008 }, text: '1008' });
    expect(sizeSettleSide(sz, cur, 'height', 'x')).toEqual({ cur, text: '512' });
    expect(sizeSettleSide(inp('size'), cur, 'height', '1')).toBeNull();
    // a limit that is no number gives no size: the field holds nothing, which reads as 0
    expect(sizeSettleSide(inp('size', { custom: { min: 'x' } }), cur, 'width', '100')).toEqual({ cur: { ...cur, width: 0 }, text: '' });
  });
});

describe('images and audio', () => {
  it('cleanImages: objects with a name or a file, cut to max (1)', () => {
    const a = { name: 'a.png' };
    const b = { name: 'b.png' };
    const f = { file: {} };
    expect(cleanImages(inp('images'), [a, b])).toEqual([a]);
    expect(cleanImages(inp('images', { max: 3 }), [a, 5, null, { x: 1 }, f, b, 'z', []])).toEqual([a, f, b]);
    expect(cleanImages(inp('images', { max: 0 }), [a])).toEqual([]);
    expect(cleanImages(inp('images'), 'x')).toEqual([]);
    expect(cleanImages(inp('images'), undefined)).toEqual([]);
    expect(cleanImages(inp('images', { max: '2' }), [a, b, a])).toEqual([a, b]);
    expect(clean(inp('images'), [a], {})).toEqual([a]);
    expect(resolve(inp('images', { max: 2 }), [a, b, a], {})).toEqual([a, b]);
    expect(clean(inp('images'), undefined, {})).toEqual([]);
  });
  it('cleanAudio is the same', () => {
    const a = { name: 'a.wav', text: 't' };
    expect(cleanAudio(inp('audio'), [a, { name: 'b.wav' }])).toEqual([a]);
    expect(clean(inp('audio', { max: 2 }), [a, 4, { name: 'b' }], {})).toEqual([a, { name: 'b' }]);
    expect(resolve(inp('audio'), null, {})).toEqual([]);
  });
  it('persistImages keeps what the service has a name for', () => {
    expect(persistImages([{ name: 'a.png', lib: 'L', mtime: 3, extra: 1 }, { name: 'b.png', mtime: 3 }, { file: {} }, null, { name: '' }]))
      .toEqual([{ name: 'a.png', lib: 'L', mtime: 3 }, { name: 'b.png' }]);
    expect(persistImages(undefined)).toEqual([]);
    expect(persistImages(null)).toEqual([]);
  });
  it('persistAudio also drops the ones still uploading and keeps the title and text of a library sound', () => {
    expect(persistAudio([
      { name: 'a.wav', lib: 'L', mtime: 1, title: 'T', text: 'x' },
      { name: 'b.wav', lib: 'L', mtime: 2 },
      { name: 'c.wav', text: 'ignored' },
      { name: 'd.wav', uploading: true },
      { file: {} },
    ])).toEqual([{ name: 'a.wav', lib: 'L', mtime: 1, title: 'T', text: 'x' }, { name: 'b.wav', lib: 'L', mtime: 2 }, { name: 'c.wav' }]);
  });
});

describe('loras', () => {
  const l = input('loras');
  const settings = [
    { filename: 'a.safetensors', name: 'Alpha | v2', trained_words: ['alpha', '<|artist|>bob<|/artist|>'] },
    { filename: 'b.safetensors', name: 'Beta · v1', trained_words: ['alpha', 'beta'] },
    { filename: 'c.safetensors' },
  ];
  const page = (extra: Partial<PageView> = {}): PageView => ({
    machine: () => ({ env: { EDIT_LORA: 'x.safetensors' } }),
    list: (n) => (n === 'loras' ? ['a.safetensors', 'x.safetensors', 'sub/b.safetensors', 'd.safetensors'] : null),
    setting: (id) => (id === 'extra_models' ? settings : undefined),
    ...extra,
  });
  it('clean drops rows without a text name, holds the strength, cuts to max', () => {
    expect(clean(l, undefined, {})).toEqual([]);
    expect(clean(l, 'x', {})).toEqual([]);
    expect(clean(l, [{ name: 'a', strength: 9 }, { name: 'b' }, { strength: 1 }, 'x', null, { name: 3 }, { name: 'c', strength: '0.5' }], {}))
      .toEqual([{ name: 'a', strength: 4 }, { name: 'b', strength: 1 }]);
    expect(clean(l, [{ name: 'a', strength: -9 }], {})).toEqual([{ name: 'a', strength: -4 }]);
    expect(clean(l, [{ name: '' }], {})).toEqual([{ name: '', strength: 1 }]);
  });
  it('the strength limits and default come from the spec', () => {
    const t = inp('loras', { strength: { min: 0, max: 2, default: 0.5, step: 0.1 }, max: 1 });
    expect(clean(t, [{ name: 'a', strength: 5 }, { name: 'b' }], {})).toEqual([{ name: 'a', strength: 2 }]);
    expect(clean(t, [{ name: 'b' }], {})).toEqual([{ name: 'b', strength: 0.5 }]);
    expect(clean(inp('loras', { strength: 5 }), [{ name: 'q', strength: 100 }], {})).toEqual([{ name: 'q', strength: 4 }]);
    expect(loraView(t)).toEqual({ min: 0, max: 2, step: 0.1, default: 0.5, rows: 1 });
    expect(loraView(inp('loras'))).toEqual({ min: -4, max: 4, step: 0.05, default: 1, rows: 4 });
  });
  it('resolve also drops the rows with an empty name', () => {
    expect(resolve(l, [{ name: '', strength: 1 }, { name: 'a', strength: 2 }], {})).toEqual([{ name: 'a', strength: 2 }]);
  });
  it('loraInfo, loraShort, loraLabel', () => {
    expect(loraInfo(l, page(), 'a.safetensors')?.name).toBe('Alpha | v2');
    expect(loraInfo(l, page(), 'sub/b.safetensors')?.filename).toBe('b.safetensors');
    expect(loraInfo(l, page(), 'zz')).toBeNull();
    expect(loraInfo(l, page(), '')).toBeNull();
    expect(loraInfo(inp('loras'), page(), 'a.safetensors')).toBeNull();
    expect(loraInfo(l, {}, 'a.safetensors')).toBeNull();
    expect(loraShort(null)).toBe('');
    expect(loraShort({ name: 'Beta · v1' })).toBe('Beta');
    expect(loraShort({ name: ' Gamma ' })).toBe('Gamma');
    expect(loraShort({})).toBe('');
    expect(loraLabel(l, page(), 'a.safetensors')).toBe('Alpha · a.safetensors');
    expect(loraLabel(l, page(), 'c.safetensors')).toBe('c.safetensors');
    expect(loraLabel(l, page(), 'unknown')).toBe('unknown');
  });
  it('loraNames: the machine list without the excluded file, else the settings', () => {
    expect(loraNames(l, page())).toEqual(['a.safetensors', 'sub/b.safetensors', 'd.safetensors']);
    expect(loraKnown(l, page())).toBe(true);
    const before = page({ list: () => null, setting: () => [{ filename: 's1', folder: 'loras' }, { filename: 's2', folder: 'other' }] });
    expect(loraNames(l, before)).toEqual(['s1']);
    expect(loraKnown(l, before)).toBe(false);
    expect(loraNames(inp('loras'), page())).toEqual([]);
    expect(loraKnown(inp('loras'), page())).toBe(false);
  });
  it('loraRowView: the row\'s own file first, 机器上没有 once the list is read, an empty name takes the first', () => {
    const v = loraRowView(l, page(), 'old.safetensors');
    expect(v.options.map((o) => o.value)).toEqual(['old.safetensors', 'a.safetensors', 'sub/b.safetensors', 'd.safetensors']);
    expect(v.options[0]?.label).toBe('old.safetensors（机器上没有）');
    expect(v.options[1]?.label).toBe('Alpha · a.safetensors');
    expect(v.value).toBe('old.safetensors');
    expect(loraRowView(l, page(), '').value).toBe('a.safetensors');
    const before = page({ list: () => null, setting: () => [{ filename: 's1', folder: 'loras' }] });
    expect(loraRowView(l, before, 'old').options.map((o) => o.label)).toEqual(['old', 's1']);
    expect(loraRowView(l, page({ list: () => [] }), '')).toEqual({ options: [], value: '' });
  });
  it('loraNewRow, loraAddDisabled, loraEmptyText', () => {
    expect(loraNewRow(l, page(), [{ name: 'a.safetensors' }])).toEqual({ name: 'sub/b.safetensors', strength: 1 });
    expect(loraNewRow(l, page(), [{ name: 'a.safetensors' }, { name: 'sub/b.safetensors' }, { name: 'd.safetensors' }])).toEqual({ name: 'a.safetensors', strength: 1 });
    expect(loraNewRow(l, page({ list: () => [] }), [])).toEqual({ name: '', strength: 1 });
    expect(loraAddDisabled(l, page(), [])).toBe(false);
    expect(loraAddDisabled(l, page(), [1, 2])).toBe(true);
    expect(loraAddDisabled(l, page({ list: () => [] }), [])).toBe(true);
    expect(loraEmptyText(l, page(), '画图')).toBe('没有用 LoRA。');
    expect(loraEmptyText(inp('loras'), page(), '画图')).toBe('机器上还没有 LoRA：可以在「插件」页「画图」的设置里添加额外模型。');
    expect(loraEmptyText(inp('loras', { empty_none: 'N {plugin}!' }), page(), 'P')).toBe('N P!');
    expect(() => loraEmptyText(inp('loras', { empty_none: 5 }), page(), 'P')).toThrow();
  });
  it('loraTriggers: words per LoRA in the rows\' order, each once, with the labels of show', () => {
    const t = inp('loras', { info: 'extra_models', triggers: { into: 'prompt', title: 'T', lead: 'L', show: [{ match: '<\\|artist\\|>(.*?)<\\|/artist\\|>', as: '画师 $1' }, { match: '(', as: 'bad' }] } });
    const g = loraTriggers(t, page(), [{ name: 'a.safetensors' }, { name: 'b.safetensors' }, { name: 'c.safetensors' }, { name: 'zz' }]);
    expect(g).toEqual({
      into: 'prompt', title: 'T', lead: 'L',
      groups: [
        { name: 'Alpha', words: [{ word: 'alpha', label: 'alpha' }, { word: '<|artist|>bob<|/artist|>', label: '画师 bob' }] },
        { name: 'Beta', words: [{ word: 'beta', label: 'beta' }] },
      ],
    });
    expect(loraTriggers(inp('loras'), page(), [])).toBeNull();
    expect(loraTriggers(inp('loras', { triggers: {} }), page(), [])).toBeNull();
    const d = loraTriggers(inp('loras', { info: 'extra_models', triggers: { into: 'p' } }), page(), []);
    expect(d).toMatchObject({ title: '点一下加进提示词，再点一下去掉', lead: '', groups: [] });
    // a show entry that is no object cannot be read: all of them are dropped, as before
    expect(loraTriggers(inp('loras', { info: 'extra_models', triggers: { into: 'p', show: [null, { match: 'alpha', as: 'A' }] } }), page(), [{ name: 'a.safetensors' }]))
      .toMatchObject({ groups: [{ name: 'Alpha', words: [{ word: 'alpha', label: 'A' }, { word: '<|artist|>bob<|/artist|>', label: '<|artist|>bob<|/artist|>' }] }] });
  });
});

describe('note', () => {
  it('holds nothing', () => {
    expect(clean(inp('note', { default: 'x' }), 'v', {})).toBeUndefined();
    expect(resolve(inp('note'), 'v', {})).toBeUndefined();
  });
});
