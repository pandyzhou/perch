import { describe, expect, it } from 'vitest';
import { nameEntry, selectOptions, selectView, staticOptions, validateInput } from './fields';
import type { PageInput, PageView } from './types';

const inp = (o: Record<string, unknown>): PageInput => ({ id: 'x', type: 'select', ...o }) as PageInput;
const withEnv = (env: Record<string, string> | null, extra: Partial<PageView> = {}): PageView => ({
  machine: () => (env ? { env, variant_name: 'Q4' } : null),
  ...extra,
});

describe('nameEntry', () => {
  it('reads an array, an object, or falls back to the file', () => {
    expect(nameEntry(inp({ names: { a: ['短', '说明'] } }), 'a')).toEqual(['短', '说明']);
    expect(nameEntry(inp({ names: { a: [''] } }), 'a')).toEqual(['a', '']);
    expect(nameEntry(inp({ names: { a: { short: 'S', help: 'H' } } }), 'a')).toEqual(['S', 'H']);
    expect(nameEntry(inp({ names: { a: { desc: 'D' } } }), 'a')).toEqual(['a', 'D']);
    expect(nameEntry(inp({}), 'a')).toEqual(['a', '']);
    expect(nameEntry(inp({}), '')).toEqual(['-', '']);
  });
});

describe('staticOptions', () => {
  it('takes strings and objects', () => {
    expect(staticOptions(inp({ options: ['a', { value: 'b', label: 'B', help: 'hb' }, { value: 3 }] }))).toEqual([
      { value: 'a', label: 'a', help: '' },
      { value: 'b', label: 'B', help: 'hb' },
      { value: '3', label: '3', help: '' },
    ]);
    expect(staticOptions(inp({ options: { list: 'm' } }))).toEqual([]);
  });
});

describe('selectOptions: written options', () => {
  const spec = inp({ options: [{ value: 'a', label: 'A', help: '甲' }, 'b'], default: 'b' });
  it('marks the default and carries the help as the description', () => {
    expect(selectOptions(spec, {}, 'a')).toEqual([['a', 'A', '甲'], ['b', 'b（默认）', '']]);
  });
  it('`mark_default: false` leaves the mark out, true puts it on a select that follows a file', () => {
    expect(selectOptions(inp({ options: ['a', 'b'], default: 'b', mark_default: false }), {}, 'a')[1]?.[1]).toBe('b');
    const f = inp({ options: ['a', 'b'], default: 'b', mark_default: true, follow: '${F}' });
    expect(selectOptions(f, withEnv({ F: 'a' }), 'a').map((o) => o[1])).toEqual(['跟随部署设置（a）', 'a', 'b（默认）']);
  });
  it('a held value that is not offered goes first, marked, unless `keep_unknown` is false', () => {
    expect(selectOptions(spec, {}, 'zz')[0]).toEqual(['zz', 'zz（之前选的）', '不在这个列表里，换成别的以后不再显示']);
    expect(selectOptions({ ...spec, keep_unknown: false }, {}, 'zz').map((o) => o[0])).toEqual(['a', 'b']);
    expect(selectOptions(spec, {}, '').map((o) => o[0])).toEqual(['a', 'b']);
  });
  it('`available` keeps the options the machine has, when it knows a list', () => {
    const s = inp({ options: ['a', 'b', 'c'], available: 'have', keep_unknown: false });
    expect(selectOptions(s, { list: () => ['a', 'c'] }, 'a').map((o) => o[0])).toEqual(['a', 'c']);
    expect(selectOptions(s, { list: () => [] }, 'a').map((o) => o[0])).toEqual(['a', 'b', 'c']);
    expect(selectOptions(s, { list: () => null }, 'a').map((o) => o[0])).toEqual(['a', 'b', 'c']);
    expect(selectOptions(s, {}, 'a').map((o) => o[0])).toEqual(['a', 'b', 'c']);
  });
});

describe('selectOptions: the machine\'s files', () => {
  const spec = inp({ options: { list: 'models', exclude: ['${X}'], match: 'q4' }, names: { 'a-q4.gguf': ['甲', '好'] }, follow: '${F}' });
  const page = (list: string[] | null): PageView => withEnv({ F: 'a-q4.gguf', X: 'c-q4.gguf' }, { list: () => list });
  it('follows the deployment first, then the files with their short names', () => {
    expect(selectOptions(spec, page(['a-q4.gguf', 'b-q4.gguf', 'c-q4.gguf', 'd.gguf']), '')).toEqual([
      ['', '跟随部署设置（甲）', '这台机器部署时选的是「Q4」'],
      ['a-q4.gguf', '甲', '好'],
      ['b-q4.gguf', 'b-q4.gguf', ''],
    ]);
  });
  it('says 机器上没有 for a missing file only once the list is known', () => {
    expect(selectOptions(spec, page(['a-q4.gguf']), 'old.gguf')[2]).toEqual(['old.gguf', 'old.gguf（机器上没有）', '这台机器上没有这个文件']);
    expect(selectOptions(spec, page(null), 'old.gguf')).toEqual([
      ['', '跟随部署设置（甲）', '这台机器部署时选的是「Q4」'],
      ['old.gguf', 'old.gguf', ''],
    ]);
  });
  it('names no file while the deployment names none, and has no description without a variant', () => {
    expect(selectOptions(spec, { list: () => [], machine: () => null }, '')).toEqual([['', '跟随部署设置', '']]);
  });
});

describe('selectView', () => {
  const spec = inp({ options: ['a', 'b'], keep_unknown: false });
  it('a value the list cannot hold becomes the first entry\'s', () => {
    expect(selectView(spec, {}, 'zz')).toMatchObject({ value: 'a', shown: 'a' });
    expect(selectView(spec, {}, '')).toMatchObject({ value: 'a', shown: 'a' });
    expect(selectView(spec, {}, 'b')).toMatchObject({ value: 'b', shown: 'b' });
  });
  it('with a follow entry the value stays and the first entry shows', () => {
    const f = inp({ options: ['a'], follow: '${F}', keep_unknown: false });
    expect(selectView(f, withEnv({ F: 'a' }), 'zz')).toMatchObject({ value: 'zz', shown: '' });
    expect(selectView(f, withEnv({ F: 'a' }), '')).toMatchObject({ value: '', shown: '' });
  });
  it('an unknown value is kept and shown while keep_unknown allows it, and leaves once another is taken', () => {
    const k = inp({ options: ['a', 'b'] });
    expect(selectView(k, {}, 'zz')).toMatchObject({ value: 'zz', shown: 'zz' });
    expect(selectView(k, {}, 'zz').options[0]?.[1]).toBe('zz（之前选的）');
    expect(selectView(k, {}, 'b').options.map((o) => o[0])).toEqual(['a', 'b']);
  });
  it('a list with nothing in it holds the value as it is', () => {
    expect(selectView(inp({ options: [] }), {}, 'q')).toMatchObject({ value: 'q' });
    expect(selectView(inp({ options: [] }), {}, '')).toMatchObject({ value: '', shown: '' });
    expect(selectView(inp({ options: [], keep_unknown: false }), {}, 'q')).toMatchObject({ value: 'q', shown: '' });
  });
});

describe('validateInput', () => {
  it('required: its own words when it is a string, else the label', () => {
    expect(validateInput(inp({ type: 'text', label: '名字', required: true }), '')).toBe('请填写「名字」');
    expect(validateInput(inp({ type: 'text', label: '名字', required: '名字不能空' }), '  ')).toBe('名字不能空');
    expect(validateInput(inp({ type: 'text', id: 'n', required: true }), '')).toBe('请填写「n」');
    expect(validateInput(inp({ type: 'text', required: true }), 'a')).toBe('');
  });
  it('a textarea of blanks is empty, a select, a number and a toggle never are', () => {
    expect(validateInput(inp({ type: 'textarea', label: '词', required: true }), ' \n ')).toBe('请填写「词」');
    expect(validateInput(inp({ type: 'select', required: true }), '')).toBe('');
    expect(validateInput(inp({ type: 'number', required: true }), 0)).toBe('');
    expect(validateInput(inp({ type: 'toggle', required: true }), false)).toBe('');
    expect(validateInput(inp({ type: 'note', required: true }), undefined)).toBe('');
    expect(validateInput(inp({ type: 'images', required: true }), null)).toBe('请填写「x」');
  });
  it('pattern: its message, else the label; a blank value passes', () => {
    const s = inp({ type: 'text', label: '码', pattern: '^[a-z]+$' });
    expect(validateInput(s, 'abc')).toBe('');
    expect(validateInput(s, 'ab1')).toBe('「码」的格式不对');
    expect(validateInput({ ...s, pattern_message: '只要小写字母' }, 'ab1')).toBe('只要小写字母');
    expect(validateInput(s, '  ')).toBe('');
  });
  it('an invalid pattern throws, as before', () => {
    expect(() => validateInput(inp({ type: 'text', pattern: '(' }), 'a')).toThrow();
  });
});
