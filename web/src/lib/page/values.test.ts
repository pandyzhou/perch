import { describe, expect, it } from 'vitest';
import { CHAT_PAGE_RAW } from './fixtures.test-util';
import { normalizePage } from './spec';
import type { PageInput, PageView } from './types';
import { TYPE_DEFAULT, clean, defaultValue, isPortedType, loadForm, registerInputType, resolve, resolveRef } from './values';

const inp = (o: Record<string, unknown>): PageInput => ({ type: 'text', ...o }) as PageInput;
const sameValue = (a: unknown, b: unknown): boolean => Object.is(a, b);

describe('TYPE_DEFAULT', () => {
  it('is the old table', () => {
    expect(TYPE_DEFAULT).toEqual({
      text: '', textarea: '', number: 0, count: 1, toggle: false, select: '', seed: { value: 0, random: true },
      size: { aspect: '1:1', mp: 1, width: 1024, height: 1024 }, images: [], audio: [], loras: [],
    });
  });
});

describe('defaultValue', () => {
  it('goes mode, input, type; null and undefined count as none, 0 and empty do not', () => {
    const page: PageView = { defaultOf: (id) => (id === 'a' ? 3 : id === 'b' ? null : id === 'c' ? 0 : undefined) };
    expect(defaultValue(inp({ id: 'a', type: 'number', default: 1 }), page)).toBe(3);
    expect(defaultValue(inp({ id: 'b', type: 'number', default: 1 }), page)).toBe(1);
    expect(defaultValue(inp({ id: 'c', type: 'number', default: 1 }), page)).toBe(0);
    expect(defaultValue(inp({ id: 'd', type: 'number', default: null }), page)).toBe(0);
    expect(defaultValue(inp({ id: 'd', type: 'toggle' }), page)).toBe(false);
    expect(defaultValue(inp({ id: 'd', type: 'count' }), null)).toBe(1);
    expect(defaultValue(inp({ id: 'd', type: 'nosuch' }), undefined)).toBeUndefined();
  });
  it('gives a copy', () => {
    const d = { value: 1 };
    const out = defaultValue(inp({ type: 'seed', default: d }), {}) as { value: number };
    expect(out).toEqual(d);
    expect(out).not.toBe(d);
    const t = defaultValue(inp({ type: 'seed' }), {}) as { value: number };
    t.value = 9;
    expect(TYPE_DEFAULT.seed).toEqual({ value: 0, random: true });
  });
});

describe('resolveRef', () => {
  it('fills ${NAME} from the env, or gives an empty string when one is unknown', () => {
    expect(resolveRef('${A}/x', { A: 'a' })).toBe('a/x');
    expect(resolveRef('${A}-${B}', { A: 1, B: 'b' })).toBe('1-b');
    expect(resolveRef('${A}-${B}', { A: 1 })).toBe('');
    expect(resolveRef('${A}', { A: '' })).toBe('');
    expect(resolveRef('${A}', null)).toBe('');
    expect(resolveRef('plain', null)).toBe('plain');
    expect(resolveRef(5, { A: 1 })).toBe('');
    expect(resolveRef(undefined, {})).toBe('');
    expect(resolveRef('${A}', { A: 0 })).toBe('0');
  });
});

describe('text and textarea', () => {
  const t = inp({ id: 't', type: 'text' });
  it('clean keeps a string, stringifies another value, defaults null and undefined', () => {
    expect(clean(t, 'abc', {})).toBe('abc');
    expect(clean(t, '', {})).toBe('');
    expect(clean(t, 12, {})).toBe('12');
    expect(clean(t, false, {})).toBe('false');
    expect(clean(t, NaN, {})).toBe('NaN');
    expect(clean(t, [1, 2], {})).toBe('1,2');
    expect(clean(t, {}, {})).toBe('[object Object]');
    expect(clean(t, undefined, {})).toBe('');
    expect(clean(t, null, {})).toBe('');
    expect(clean(inp({ type: 'text', default: 'dd' }), undefined, {})).toBe('dd');
    expect(clean(inp({ type: 'text', default: 'dd' }), '', {})).toBe('');
    expect(clean(inp({ type: 'text', default: 0 }), null, {})).toBe('');
    expect(clean(inp({ type: 'text', default: 7 }), null, {})).toBe('7');
    expect(clean(inp({ id: 'k', type: 'text', default: 'dd' }), undefined, { defaultOf: () => 'mode' })).toBe('mode');
  });
  it('clean cuts to maxlength', () => {
    expect(clean(inp({ maxlength: 3 }), 'abcdef', {})).toBe('abc');
    expect(clean(inp({ maxlength: 0 }), 'abcdef', {})).toBe('abcdef');
    expect(clean(inp({ maxlength: '2' }), 'abcdef', {})).toBe('ab');
    expect(clean(inp({ maxlength: 'x' }), 'abcdef', {})).toBe('');
    expect(clean(inp({ maxlength: 2, default: 'wxyz' }), undefined, {})).toBe('wx');
  });
  it('text resolve trims and may fall back to the default', () => {
    expect(resolve(t, '  hi  ', {})).toBe('hi');
    expect(resolve(t, '   ', {})).toBe('');
    expect(resolve(inp({ empty: 'default', default: ' dd ' }), '  ', {})).toBe(' dd ');
    expect(resolve(inp({ empty: 'default' }), '', {})).toBe('');
    expect(resolve(inp({ empty: 'skip', default: 'dd' }), '', {})).toBe('');
    expect(resolve(inp({ maxlength: 3 }), '  abcdef', {})).toBe('a');
  });
  it('textarea clean and resolve are the text clean (no trim)', () => {
    const ta = inp({ type: 'textarea', default: 'd' });
    expect(clean(ta, undefined, {})).toBe('d');
    expect(resolve(ta, '  x  ', {})).toBe('  x  ');
    expect(resolve(ta, null, {})).toBe('d');
    expect(resolve(inp({ type: 'textarea', maxlength: 2 }), 'abc', {})).toBe('ab');
    expect(resolve(inp({ type: 'textarea', empty: 'default', default: 'd' }), '', {})).toBe('');
  });
});

describe('number', () => {
  const n = (o: Record<string, unknown> = {}): PageInput => inp({ id: 'n', type: 'number', ...o });
  it('holds the value in its range', () => {
    expect(clean(n({ min: 0, max: 10 }), 5, {})).toBe(5);
    expect(clean(n({ min: 0, max: 10 }), -3, {})).toBe(0);
    expect(clean(n({ min: 0, max: 10 }), 99, {})).toBe(10);
    expect(clean(n(), 1e9, {})).toBe(1e9);
    expect(clean(n(), -1e9, {})).toBe(-1e9);
    expect(clean(n({ min: 0 }), Infinity, {})).toBe(0); // no finite number: the default
  });
  it('reads strings with parseFloat, and falls back to the default when nothing parses', () => {
    expect(clean(n({ min: 0, max: 10 }), '3.5abc', {})).toBe(3.5);
    expect(clean(n({ min: 0, max: 10 }), ' 4 ', {})).toBe(4);
    expect(clean(n({ min: 1, max: 10, default: 6 }), 'abc', {})).toBe(6);
    expect(clean(n({ min: 1, max: 10, default: 6 }), '', {})).toBe(6);
    expect(clean(n({ min: 1, max: 10, default: 6 }), NaN, {})).toBe(6);
    expect(clean(n({ min: 1, max: 10, default: 6 }), undefined, {})).toBe(6);
    expect(clean(n({ min: 1, max: 10, default: 6 }), null, {})).toBe(6);
    expect(clean(n({ min: 1, max: 10, default: 6 }), {}, {})).toBe(6);
    expect(clean(n({ min: 1, max: 10, default: 6 }), [], {})).toBe(6);
    expect(clean(n({ min: 1, max: 10, default: 6 }), [4], {})).toBe(4);
    expect(clean(n({ min: 1, max: 10, default: 6 }), true, {})).toBe(6);
  });
  it('holds the default in the range too, and with no default and no finite min gives 0', () => {
    expect(clean(n({ min: 5, max: 10, default: 1 }), 'x', {})).toBe(5);
    expect(clean(n({ min: 5, max: 10, default: 99 }), 'x', {})).toBe(10);
    expect(clean(n({ min: 5, max: 10 }), 'x', {})).toBe(5);
    expect(clean(n({ max: 10 }), 'x', {})).toBe(0);
    expect(clean(n({ max: -3 }), 'x', {})).toBe(-3);
    expect(clean(n({ min: 2 }), 'x', {})).toBe(2);
    expect(clean(n({ default: 'abc' }), 'x', {})).toBe(0);
  });
  it('the mode default comes before the input default', () => {
    expect(clean(n({ default: 4 }), undefined, { defaultOf: () => 8 })).toBe(8);
  });
  it('rounds to an integer step only', () => {
    expect(clean(n({ step: 5 }), 7, {})).toBe(5);
    expect(clean(n({ step: 5 }), 8, {})).toBe(10);
    expect(clean(n({ step: 1, min: 0 }), 2.5, {})).toBe(3);
    expect(clean(n({ step: 2, min: 0, max: 7 }), 7, {})).toBe(8); // rounded after the range
    expect(clean(n({ step: 0.05 }), 0.123, {})).toBe(0.123);
    expect(clean(n({ step: 0 }), 4.4, {})).toBe(4.4);
    expect(clean(n({ step: -1 }), 4.4, {})).toBe(4.4);
    expect(clean(n({ step: '5' }), 7, {})).toBe(7);
    expect(clean(n({ step: 1 }), -0.4, {})).toBe(-0);
    expect(sameValue(clean(n({ step: 1 }), -0.4, {}), -0)).toBe(true);
  });
  it('bounds that the yaml wrote as strings still work as they did', () => {
    expect(clean(n({ min: '2', max: '5' }), 9, {})).toBe(5);
    expect(clean(n({ min: '2', max: '5' }), 'x', {})).toBe(2); // the fallback 0 is clamped with the coerced bounds
  });
  it('resolve is clean', () => {
    expect(resolve(n({ min: 0, max: 2, default: 0.7 }), '1.5', {})).toBe(1.5);
    expect(resolve(n({ min: 0, max: 2, default: 0.7 }), undefined, {})).toBe(0.7);
  });
});

describe('toggle', () => {
  const t = inp({ id: 't', type: 'toggle' });
  it('keeps the truthiness; null and undefined take the default', () => {
    expect(clean(t, true, {})).toBe(true);
    expect(clean(t, false, {})).toBe(false);
    expect(clean(t, 0, {})).toBe(false);
    expect(clean(t, '', {})).toBe(false);
    expect(clean(t, 'false', {})).toBe(true);
    expect(clean(t, [], {})).toBe(true);
    expect(clean(t, NaN, {})).toBe(false);
    expect(clean(t, undefined, {})).toBe(false);
    expect(clean(t, null, {})).toBe(false);
    expect(clean(inp({ type: 'toggle', default: true }), null, {})).toBe(true);
    expect(clean(inp({ type: 'toggle', default: true }), false, {})).toBe(false);
    expect(clean(inp({ type: 'toggle', default: 'x' }), undefined, {})).toBe(true);
    expect(clean(inp({ id: 'a', type: 'toggle', default: true }), undefined, { defaultOf: () => false })).toBe(false);
    expect(resolve(inp({ type: 'toggle', default: true }), undefined, {})).toBe(true);
  });
});

describe('select', () => {
  const s = (o: Record<string, unknown> = {}): PageInput => inp({ id: 's', type: 'select', ...o });
  it('is a string; null and undefined take the default; another type is stringified', () => {
    expect(clean(s(), 'a', {})).toBe('a');
    expect(clean(s(), '', {})).toBe('');
    expect(clean(s(), 5, {})).toBe('5');
    expect(clean(s(), false, {})).toBe('false');
    expect(clean(s(), undefined, {})).toBe('');
    expect(clean(s({ default: 'd' }), null, {})).toBe('d');
    expect(clean(s({ default: 5 }), null, {})).toBe('');
    expect(clean(s({ default: 'd' }), '', {})).toBe('');
  });
  it('keeps a value that the options no longer offer', () => {
    expect(clean(s({ options: ['a', 'b'] }), 'gone', {})).toBe('gone');
    expect(clean(s({ options: { list: 'models' } }), 'gone.gguf', { list: () => ['x.gguf'] })).toBe('gone.gguf');
  });
  it('sends a retired choice of a follow select back to follow', () => {
    const f = s({ follow: '${F}', retired: ['old'] });
    expect(clean(f, 'old', {})).toBe('');
    expect(clean(f, 'new', {})).toBe('new');
    expect(clean(s({ retired: ['old'] }), 'old', {})).toBe('old');
    expect(clean(s({ follow: '${F}', retired: 'older' }), 'old', {})).toBe('');
    expect(clean(s({ follow: '${F}', default: 'old', retired: ['old'] }), undefined, {})).toBe('');
  });
  it('resolve gives the value; with follow, an empty one becomes the deployed file', () => {
    expect(resolve(s(), 'a', {})).toBe('a');
    expect(resolve(s(), '', {})).toBe('');
    const f = s({ follow: '${FILE}' });
    expect(resolve(f, '', { machine: () => ({ env: { FILE: 'm.gguf' } }) })).toBe('m.gguf');
    expect(resolve(f, 'own', { machine: () => ({ env: { FILE: 'm.gguf' } }) })).toBe('own');
    expect(resolve(f, undefined, {})).toBe('');
    expect(() => resolve(f, '', undefined)).toThrow();
  });
  it('resolve of a dynamic follow select checks the file against the list', () => {
    const f = s({ follow: '${FILE}', options: { list: 'models' } });
    const page = (list: unknown): PageView => ({ machine: () => ({ env: { FILE: 'm.gguf' } }), list: () => list });
    expect(resolve(f, '', page(['a.gguf', 'm.gguf']))).toBe('m.gguf');
    expect(resolve(f, '', page(['a.gguf', 'b.gguf']))).toBe('a.gguf');
    expect(resolve(f, '', page([]))).toBe('m.gguf');
    expect(resolve(f, '', page(null))).toBe('m.gguf');
    expect(resolve(f, '', { list: () => ['a.gguf'] })).toBe('a.gguf');
  });
  it('dynamic choices: before_machine settings, exclude, match', () => {
    const base = { follow: '${FILE}', options: { list: 'models' } };
    const settings = [{ filename: 's1.gguf', folder: 'f' }];
    const pg = (extra: PageView): PageView => ({ machine: () => ({ env: {} }), list: () => null, ...extra });
    // before_machine only fills the options while the list is unknown; resolve takes the first one only of a known list
    expect(resolve(s({ ...base, options: { list: 'm', before_machine: { setting: 'x' } } }), '', pg({ setting: () => settings }))).toBe('');
    expect(resolve(s({ ...base, options: { list: 'm', exclude: ['${BAD}', 'a.gguf'] } }), '', pg({ list: () => ['a.gguf', 'b.gguf'], machine: () => ({ env: { BAD: 'b.gguf' } }) }))).toBe('');
    expect(resolve(s({ ...base, options: { list: 'm', exclude: ['a.gguf'] } }), '', pg({ list: () => ['a.gguf', 'b.gguf'] }))).toBe('b.gguf');
    expect(resolve(s({ ...base, options: { list: 'm', match: 'Q4' } }), '', pg({ list: () => ['a-q8.gguf', 'b-q4.gguf'] }))).toBe('b-q4.gguf');
    expect(resolve(s({ ...base, options: { list: 'm', match: 'zzz' } }), '', pg({ list: () => ['a.gguf'] }))).toBe('a.gguf');
    expect(resolve(s({ ...base, options: { list: 'm', match: '(' } }), '', pg({ list: () => ['a.gguf'] }))).toBe('a.gguf');
  });
});

describe('the table of types', () => {
  it('knows the five ported types and no other', () => {
    for (const t of ['text', 'textarea', 'number', 'toggle', 'select']) expect(isPortedType(t)).toBe(true);
    for (const t of ['count', 'seed', 'size', 'images', 'image', 'audio', 'loras', 'note', 'nosuch', '', undefined, 5]) expect(isPortedType(t)).toBe(false);
  });
  it('a type that is not registered: clean passes the value, or the default; resolve gives undefined', () => {
    const seed = inp({ id: 'sd', type: 'seed' });
    expect(clean(seed, { value: 3, random: false }, {})).toEqual({ value: 3, random: false });
    expect(clean(seed, 'junk', {})).toBe('junk');
    expect(clean(seed, 0, {})).toBe(0);
    expect(clean(seed, undefined, {})).toEqual({ value: 0, random: true });
    expect(clean(seed, null, {})).toEqual({ value: 0, random: true });
    expect(clean(inp({ type: 'nosuch', default: 4 }), undefined, {})).toBe(4);
    expect(resolve(seed, { value: 3, random: false }, {})).toBeUndefined();
    expect(resolve(inp({ type: 'nosuch' }), 'x', {})).toBeUndefined();
  });
  it('registerInputType teaches another type (and is undone here so the tests stay apart)', () => {
    registerInputType('shout', { clean: (_s, v) => String(v).toUpperCase(), resolve: (_s, v) => `${String(v)}!` });
    expect(isPortedType('shout')).toBe(true);
    expect(clean(inp({ type: 'shout' }), 'a', {})).toBe('A');
    expect(resolve(inp({ type: 'shout' }), 'a', {})).toBe('a!');
    registerInputType('shout', { clean: () => 1, resolve: () => 2 });
    expect(clean(inp({ type: 'shout' }), 'a', {})).toBe(1);
  });
});

describe('loadForm', () => {
  const spec = normalizePage({
    modes: [{ id: 'a', defaults: { n: 9, t: 'mode text' }, override: { n: { max: 20 } } }, { id: 'b' }],
    inputs: [
      { id: 'n', type: 'number', min: 0, max: 10, default: 3 },
      { id: 't', type: 'text', default: 'in text' },
      { id: 'g', type: 'toggle', default: true },
      { id: 's', type: 'select', default: 'x', follow: '${F}', retired: ['old'] },
      { id: 'only_b', type: 'text', modes: ['b'] },
      { id: 'note', type: 'note' },
      { type: 'text' },
    ],
  });
  it('fills the mode default, then the input default, then the type default', () => {
    expect(loadForm(spec, 'a', undefined, null)).toEqual({ n: 9, t: 'mode text', g: true, s: 'x' });
    expect(loadForm(spec, 'b', {}, null)).toEqual({ n: 3, t: 'in text', g: true, s: 'x', only_b: '' });
  });
  it('takes the saved value, cleans it, keeps unknown keys; null counts as missing', () => {
    const f = loadForm(spec, 'a', { n: '15', t: null, g: false, s: 'old', extra: { k: 1 }, note: 'kept' }, null);
    expect(f).toEqual({ n: 15, t: 'mode text', g: false, s: '', extra: { k: 1 }, note: 'kept' });
    expect(loadForm(spec, 'b', { n: 99 }, null).n).toBe(10);
  });
  it('a saved value that is no object counts as nothing saved', () => {
    for (const saved of [null, 5, 'x', [], undefined]) expect(loadForm(spec, 'b', saved, null)).toEqual({ n: 3, t: 'in text', g: true, s: 'x', only_b: '' });
  });
  it('does not change the saved object and copies what it keeps', () => {
    const saved = { extra: { k: [1] }, n: 2 };
    const f = loadForm(spec, 'b', saved, null);
    expect(saved).toEqual({ extra: { k: [1] }, n: 2 });
    expect(f.extra).not.toBe(saved.extra);
  });
  it('reads the machine and the lists of the page it is given', () => {
    const sp = normalizePage({ inputs: [{ id: 's', type: 'select', follow: '${F}', options: { list: 'm' }, retired: ['old'], default: 'old' }] });
    expect(loadForm(sp, undefined, {}, { list: () => ['q'] })).toEqual({ s: '' });
  });
  it('runs the real chat page of the plugin', () => {
    const chat = normalizePage(CHAT_PAGE_RAW);
    expect(loadForm(chat, 'chat', {}, null)).toEqual({
      custom: false, temperature: 0.7, top_p: 0.95, top_k: 40, min_p: 0.05, repeat_penalty: 1, presence_penalty: 0, max_tokens: 0,
    });
    const f = loadForm(chat, 'chat', { custom: true, temperature: 5, top_p: -1, top_k: 12.6, min_p: 'abc', repeat_penalty: null, presence_penalty: 0.26, max_tokens: '300' }, null);
    expect(f).toEqual({
      custom: true, temperature: 2, top_p: 0, top_k: 13, min_p: 0.05, repeat_penalty: 1, presence_penalty: 0.26, max_tokens: 300,
    });
    const picked = chat.inputs.filter((i) => i.id !== 'custom').map((i) => resolve(i, (f as Record<string, unknown>)[i.id as string], {}));
    expect(picked).toEqual([2, 0, 13, 0.05, 1, 0.26, 300]);
    expect(resolve(chat.inputs[0] as PageInput, f.custom, {})).toBe(true);
  });
});
