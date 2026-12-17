import { describe, expect, it } from 'vitest';
import type { ViewCtx } from '../pages/create/lightbox/types';
import {
  DEFAULT_FILTERS, LIB_UPLOAD_MAX, deleteSelectedQuestion, libCardTitle, libCountText, libEmptyText, libEventConcerns, libExt, libFacts, libPageCount, libPageNumbers,
  libNote, libPageItem, libQuery, libSigOf, libSoundName, libViewItem, loadFilters, metaBody, metaCount, metaProblem, pageActionCtx, pluginOptions,
  uploadContentType, uploadDoneText, uploadErrorText, uploadProgressText, uploadTooBig, type LibItem, type ViewDeps,
} from './library';

const img = (extra: Partial<LibItem> = {}): LibItem => ({ path: 'generated/p/a.png', section: 'generated', plugin: 'p', kind: 'image', name: 'a.png', size: 2048, mtime: 1000, ...extra });

describe('loadFilters', () => {
  it('takes the saved filters', () => {
    expect(loadFilters('{"section":"uploads","kind":"audio","plugin":"x","mine":true}')).toEqual({ section: 'uploads', kind: 'audio', plugin: 'x', mine: true });
  });
  it('falls back to the default for nothing, rubbish and wrong values', () => {
    expect(loadFilters(null)).toEqual(DEFAULT_FILTERS);
    expect(loadFilters('{')).toEqual(DEFAULT_FILTERS);
    expect(loadFilters('[1]')).toEqual(DEFAULT_FILTERS);
    expect(loadFilters('{"section":"x","kind":"constructor","plugin":3,"mine":0}')).toEqual(DEFAULT_FILTERS);
  });
  it('knows the empty kind', () => {
    expect(loadFilters('{"kind":""}').kind).toBe('');
    expect(loadFilters('{"kind":"text"}').kind).toBe('text');
  });
});

describe('libQuery', () => {
  it('asks for the section and the page', () => {
    expect(libQuery(DEFAULT_FILTERS, 0, 60)).toBe('section=generated&offset=0&limit=60');
  });
  it('adds kind, plugin and mine, the last two only in the generated section', () => {
    expect(libQuery({ section: 'generated', kind: 'image', plugin: 'p', mine: true }, 60, 60)).toBe('section=generated&offset=60&limit=60&kind=image&plugin=p&mine=1');
    expect(libQuery({ section: 'uploads', kind: 'audio', plugin: 'p', mine: true }, 0, 5)).toBe('section=uploads&offset=0&limit=5&kind=audio');
  });
  it('counts partial pages without adding an extra one for exact multiples', () => {
    expect([0, 1, 60, 61, 120, 121].map(libPageCount)).toEqual([1, 1, 1, 2, 2, 3]);
  });
  it('keeps the ends and neighbors of the current page in a short list', () => {
    expect(libPageNumbers(2, 3)).toEqual([1, 2, 3]);
    expect(libPageNumbers(1, 10)).toEqual([1, 2, 3, 4, 5, null, 10]);
    expect(libPageNumbers(8, 1000)).toEqual([1, null, 7, 8, 9, null, 1000]);
    expect(libPageNumbers(9, 10)).toEqual([1, null, 6, 7, 8, 9, 10]);
  });
});

describe('pluginOptions', () => {
  const list = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  it('lists all and every plugin', () => {
    expect(pluginOptions(list, '').map((o) => o.label)).toEqual(['全部插件', 'A', 'B']);
  });
  it('adds a saved plugin that is gone, by its id', () => {
    expect(pluginOptions(list, 'gone')).toEqual([{ value: '', label: '全部插件' }, { value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'gone', label: 'gone' }]);
    expect(pluginOptions(list, 'a')).toHaveLength(3);
  });
});

describe('the words', () => {
  it('has a note per section', () => {
    expect(libNote('generated')).toContain('放入素材库');
    expect(libNote('uploads')).toContain('所有插件共用');
  });
  it('says what the empty grid is', () => {
    expect(libEmptyText(DEFAULT_FILTERS, true, false)).toBe('加载中…');
    expect(libEmptyText(DEFAULT_FILTERS, false, false)).toBe('加载中…');
    expect(libEmptyText(DEFAULT_FILTERS, false, true)).toBe('还没有生成的文件。');
    expect(libEmptyText({ ...DEFAULT_FILTERS, kind: 'other' }, false, true)).toBe('还没有生成的其他。');
    expect(libEmptyText({ ...DEFAULT_FILTERS, mine: true, kind: 'image' }, false, true)).toBe('还没有页面生成的图片。');
    expect(libEmptyText({ ...DEFAULT_FILTERS, section: 'uploads' }, false, true)).toBe('还没有上传的文件：点「上传文件」，或把文件拖到这里。');
    expect(libEmptyText({ ...DEFAULT_FILTERS, section: 'uploads', kind: 'audio' }, false, true)).toBe('还没有上传的音频：点「上传文件」，或把文件拖到这里。');
  });
  it('counts', () => {
    expect(libCountText(0)).toBe('');
    expect(libCountText(10)).toBe('共 10 个');
  });
});

describe('a card', () => {
  it('names the extension of a file', () => {
    expect(libExt('a.json')).toBe('JSON');
    expect(libExt('x.tar.gz')).toBe('GZ');
    expect(libExt('longname.abcdefgh')).toBe('ABCDE');
    expect(libExt('.hidden')).toBe('文件');
    expect(libExt('plain')).toBe('文件');
  });
  it('writes the facts: plugin, size, day', () => {
    const now = new Date(2026, 11, 15, 12, 0).getTime();
    const mtime = Math.floor(new Date(2026, 11, 15, 9, 5).getTime() / 1000);
    expect(libFacts({ plugin: 'p', size: 312, mtime }, '语音实验', now)).toBe('语音实验 · 312 B · 今天 09:05');
    expect(libFacts({ plugin: 'p', size: 312, mtime }, null, now)).toBe('p · 312 B · 今天 09:05');
    expect(libFacts({ plugin: null, size: 2048, mtime: 0 }, null, now)).toBe('2 KB');
    expect(libFacts({ size: undefined }, undefined, now)).toBe('0 B');
  });
  it('titles a card with the start of the prompt', () => {
    expect(libCardTitle(img(), 'f')).toBe('a.png\nf');
    expect(libCardTitle(img({ params: { prompt: 'x'.repeat(200) } }), 'f')).toBe(`a.png\nf\n${'x'.repeat(120)}`);
  });
  it('calls a sound by its title, else its name', () => {
    expect(libSoundName({ title: '小明', name: 'a.wav' })).toBe('小明');
    expect(libSoundName({ name: 'a.wav' })).toBe('a.wav');
    expect(libSoundName({ title: '', name: 'a.wav' })).toBe('a.wav');
  });
  it('makes a sound card again only for another file', () => {
    const s: LibItem = { ...img({ kind: 'audio', name: 'a.wav' }), title: 'a' };
    expect(libSigOf(s, 'x')).toBe(libSigOf({ ...s, title: 'b', text: 't', params: { prompt: 'p' } }, 'y'));
    expect(libSigOf(s, '')).not.toBe(libSigOf({ ...s, mtime: 2 }, ''));
  });
  it('makes another card again for the settings and the tag too', () => {
    const a = img();
    expect(libSigOf(a, '')).toBe('1000:2048:0:');
    expect(libSigOf({ ...a, params: { prompt: 'p' } }, '')).not.toBe(libSigOf(a, ''));
    expect(libSigOf(a, 'c-coral|文生图')).not.toBe(libSigOf(a, ''));
  });
});

describe('libEventConcerns', () => {
  const gen = { ...DEFAULT_FILTERS };
  it('takes an event for this section, or for none', () => {
    expect(libEventConcerns({ section: 'generated' }, gen)).toBe(true);
    expect(libEventConcerns({}, gen)).toBe(true);
    expect(libEventConcerns(null, gen)).toBe(true);
    expect(libEventConcerns({ section: 'uploads' }, gen)).toBe(false);
  });
  it('drops the event of another plugin when one is chosen (generated only)', () => {
    expect(libEventConcerns({ section: 'generated', plugin: 'b' }, { ...gen, plugin: 'a' })).toBe(false);
    expect(libEventConcerns({ section: 'generated', plugin: 'a' }, { ...gen, plugin: 'a' })).toBe(true);
    expect(libEventConcerns({ section: 'generated', plugin: 'b' }, gen)).toBe(true);
    expect(libEventConcerns({ plugin: 'b' }, { section: 'uploads', kind: '', plugin: 'a', mine: false })).toBe(true);
  });
});

describe('the meta dialog', () => {
  it('counts characters, not code units', () => {
    expect(metaCount('title', '😀😀')).toBe('2 / 80');
    expect(metaCount('text', '')).toBe('0 / 2000');
  });
  it('limits a title to 80 characters without the spaces at its ends', () => {
    expect(metaProblem('title', '长'.repeat(80))).toBe('');
    expect(metaProblem('title', `  ${'长'.repeat(80)}  `)).toBe('');
    expect(metaProblem('title', '长'.repeat(81))).toBe('名字最多 80 个字（现在 81 个）');
    expect(metaProblem('title', '😀'.repeat(81))).toBe('名字最多 80 个字（现在 81 个）');
  });
  it('wants a title on one line', () => {
    expect(metaProblem('title', 'a\nb')).toBe('名字只能写一行');
  });
  it('limits the text to 2000 characters, newlines allowed', () => {
    expect(metaProblem('text', 'a\nb')).toBe('');
    expect(metaProblem('text', '字'.repeat(2000))).toBe('');
    expect(metaProblem('text', '字'.repeat(2001))).toBe('参考文本最多 2000 个字（现在 2001 个）');
  });
  it('sends the title trimmed and the text as it is', () => {
    expect(metaBody('uploads/a.wav', 'title', '  x ')).toEqual({ path: 'uploads/a.wav', title: 'x' });
    expect(metaBody('uploads/a.wav', 'text', ' x\n')).toEqual({ path: 'uploads/a.wav', text: ' x\n' });
  });
});

describe('uploads', () => {
  it('refuses a file over 200 MB', () => {
    expect(uploadTooBig(LIB_UPLOAD_MAX)).toBe(false);
    expect(uploadTooBig(LIB_UPLOAD_MAX + 1)).toBe(true);
  });
  it('words the progress and the end', () => {
    expect(uploadProgressText(0, 1, 'a.png')).toBe('正在上传 a.png…');
    expect(uploadProgressText(1, 3, 'b.png')).toBe('正在上传 2/3：b.png');
    expect(uploadDoneText(1)).toBe('已上传');
    expect(uploadDoneText(2)).toBe('已上传 2 个文件');
  });
  it('words a refusal', () => {
    expect(uploadErrorText('a', { error: '磁盘满' }, 500)).toBe('「a」上传失败：磁盘满');
    expect(uploadErrorText('a', 'oops', 502)).toBe('「a」上传失败：HTTP 502');
    expect(uploadContentType('')).toBe('application/octet-stream');
    expect(uploadContentType('image/png')).toBe('image/png');
  });
  it('words the question of a selection', () => {
    expect(deleteSelectedQuestion(2)).toBe('从面板上删除选中的 2 个文件？删除后无法恢复，机器上的不受影响。');
  });
});

describe('what the pages and the enlarged view get', () => {
  it('gives a sound as the pages take an item', () => {
    const p = libPageItem({ ...img({ kind: 'audio', path: 'uploads/a.wav', name: 'a.wav', section: 'uploads', plugin: null }), title: 'T' });
    expect(p).toMatchObject({ src: '/api/library/file?path=uploads%2Fa.wav&v=1000', name: 'a.wav', plugin: null, title: 'T', text: '', params: null, kind: 'audio' });
  });
  it('makes the action objects of the pages', () => {
    const ctx = pageActionCtx();
    expect(ctx.button('x', 'small ghost', () => 1)).toMatchObject({ kind: 'button', label: 'x', cls: 'small ghost' });
    expect(ctx.link('下载', '/a', undefined)).toMatchObject({ kind: 'link', href: '/a', download: '' });
    expect(ctx.send('s', () => 1)).toMatchObject({ kind: 'button', send: true });
    expect(() => { ctx.close(); ctx.drop(); }).not.toThrow();
  });
  const calls: string[] = [];
  const deps: ViewDeps = {
    pluginName: (id) => (id === 'p' ? 'MOSS 生图' : null),
    hooks: {
      modeLabel: (_p, params) => (params ? '文生图' : ''),
      imageActions: (_item, ctx) => [ctx.button('复用参数', 'small primary', () => 0)],
    },
    confirm: (m) => { calls.push(m); return Promise.resolve(true); },
    deleteNow: (paths, after) => { calls.push(`delete ${paths.join()}`); after?.(); return Promise.resolve(); },
  };
  const ctx = (): ViewCtx => ({ ...pageActionCtx(), close: () => { calls.push('close'); } });
  it('gives a picture with its address, title and place', () => {
    const v = libViewItem(img({ params: { prompt: 'x' }, width: 8, height: 9 }), deps);
    expect(v).toMatchObject({
      src: '/api/library/file?path=generated%2Fp%2Fa.png&v=1000', view: '/api/library/thumb?path=generated%2Fp%2Fa.png&v=1000&size=view',
      thumb: '/api/library/thumb?path=generated%2Fp%2Fa.png&v=1000', title: '文生图', where: 'MOSS 生图', width: 8, height: 9,
    });
    expect(libViewItem(img({ section: 'uploads', plugin: null }), deps)).toMatchObject({ title: '', where: '上传的' });
    expect(libViewItem(img({ plugin: 'gone' }), deps).where).toBe('gone');
  });
  it('lists 下载, the pages\' buttons, 删除 last, and deletes after asking', async () => {
    calls.length = 0;
    const v = libViewItem(img(), deps);
    const acts = v.actions?.(ctx()) ?? [];
    expect(acts.map((a) => a.label)).toEqual(['下载', '复用参数', '删除']);
    expect(acts[0]).toMatchObject({ kind: 'link', download: 'a.png' });
    expect(acts[2]).toMatchObject({ kind: 'button', cls: 'small danger' });
    await acts[2]?.run?.();
    expect(calls).toEqual(['从面板上删除「a.png」？删除后无法恢复。', 'delete generated/p/a.png', 'close']);
  });
  it('does not delete when the question is declined', async () => {
    calls.length = 0;
    const v = libViewItem(img(), { ...deps, confirm: () => Promise.resolve(false) });
    await v.actions?.(ctx())[2]?.run?.();
    expect(calls).toEqual([]);
  });
});
