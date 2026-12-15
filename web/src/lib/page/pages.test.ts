import { describe, expect, it } from 'vitest';
import { FILE_INPUTS, KINDS, RUNNERS, bugText, kindOfName, migrateId, modeLabel, modeTag, ownerOf, pageSpecOk, randomSeed } from './pages';
import type { PluginLike } from './pages';
import { normalizePage } from './spec';
import { CHAT_PAGE_RAW, IMAGE_PAGE_RAW, TTS_PAGE_RAW } from './fixtures.test-util';

describe('constants', () => {
  it('are the old ones', () => {
    expect(FILE_INPUTS).toEqual(['images', 'audio']);
    expect(RUNNERS).toEqual(['comfyui', 'openai-chat', 'http']);
    expect(Object.keys(KINDS)).toEqual(['image', 'audio', 'video']);
  });
});

describe('randomSeed', () => {
  it('is below 2^48 and takes the source it is given', () => {
    expect(randomSeed(() => 0)).toBe(0);
    expect(randomSeed(() => 0.5)).toBe(2 ** 47);
    expect(randomSeed(() => 0.999999999999)).toBeLessThan(2 ** 48);
    const a = randomSeed();
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(2 ** 48);
    expect(Number.isInteger(a)).toBe(true);
  });
  it('uses Math.random by default', () => {
    const keep = Math.random;
    Math.random = () => 0.25;
    try {
      expect(randomSeed()).toBe(2 ** 46);
    } finally {
      Math.random = keep;
    }
  });
});

describe('kindOfName', () => {
  it('tells pictures, sounds and videos by their ending, and nothing else', () => {
    expect(kindOfName('a.PNG')).toBe('image');
    expect(kindOfName('x/y.jpeg')).toBe('image');
    expect(kindOfName('a.webp')).toBe('image');
    expect(kindOfName('a.wav')).toBe('audio');
    expect(kindOfName('a.OPUS')).toBe('audio');
    expect(kindOfName('a.aac')).toBe('');
    expect(kindOfName('a.mp4')).toBe('video');
    expect(kindOfName('a.png.txt')).toBe('');
    expect(kindOfName('')).toBe('');
    expect(kindOfName(undefined)).toBe('');
    expect(kindOfName(null)).toBe('');
    expect(kindOfName(5)).toBe('');
  });
});

describe('pageSpecOk and migrateId', () => {
  const plug = (o: PluginLike): PluginLike => ({ id: 'p', enabled: true, page: { runner: 'comfyui' }, ...o });
  it('wants enabled, a page that is not stage 1, no problems, a runner of this stage', () => {
    expect(pageSpecOk(plug({}))).toBe(true);
    expect(pageSpecOk(plug({ page: {} }))).toBe(true);
    expect(pageSpecOk(plug({ page: { runner: 'http' } }))).toBe(true);
    expect(pageSpecOk(plug({ page: { runner: 'openai-chat' } }))).toBe(true);
    expect(pageSpecOk(plug({ page: { runner: 'other' } }))).toBe(false);
    expect(pageSpecOk(plug({ enabled: false }))).toBe(false);
    expect(pageSpecOk(plug({ page: { legacy: 'moss-gen' } }))).toBe(false);
    expect(pageSpecOk(plug({ page: null }))).toBe(false);
    expect(pageSpecOk(plug({ page: [] }))).toBe(false);
    expect(pageSpecOk(plug({ problems: ['x'] }))).toBe(false);
    expect(pageSpecOk(plug({ problems: [] }))).toBe(true);
    expect(pageSpecOk(plug({ problems: 'x' }))).toBe(true);
    expect(pageSpecOk(null)).toBe(false);
    expect(pageSpecOk(undefined)).toBe(false);
  });
  it('migrateId is the first plugin with a page that migrates moss-gen', () => {
    const list = [
      plug({ id: 'a' }),
      plug({ id: 'b', enabled: false, page: { migrate: 'moss-gen' } }),
      plug({ id: 'c', page: { migrate: 'moss-gen', legacy: 'x' } }),
      plug({ id: 'd', page: { migrate: 'other' } }),
      plug({ id: 'e', page: { migrate: 'moss-gen' } }),
      plug({ id: 'f', page: { migrate: 'moss-gen' } }),
    ];
    expect(migrateId(list)).toBe('e');
    expect(migrateId(list.slice(0, 4))).toBeNull();
    expect(migrateId([])).toBeNull();
  });
});

describe('ownerOf, modeTag, modeLabel', () => {
  const pages = new Map([
    ['img', { spec: normalizePage(IMAGE_PAGE_RAW) }],
    ['tts', { spec: normalizePage(TTS_PAGE_RAW) }],
    ['chat', { spec: normalizePage(CHAT_PAGE_RAW) }],
  ]);
  const look = (migrate: string | null) => ({ get: (id: string) => pages.get(id), migrate });
  it('params.plugin first, then the picture\'s plugin folder, then the migrate page for v1', () => {
    expect(ownerOf({ plugin: 'tts' }, 'img', look('img'))).toBe(pages.get('tts'));
    expect(ownerOf({ plugin: 'nosuch' }, 'img', look('img'))).toBeNull();
    expect(ownerOf({}, 'img', look(null))).toBe(pages.get('img'));
    expect(ownerOf({}, 'nosuch', look('img'))).toBeNull();
    expect(ownerOf({ v: 1 }, undefined, look('img'))).toBe(pages.get('img'));
    expect(ownerOf({ v: 1 }, '', look('img'))).toBe(pages.get('img'));
    expect(ownerOf({ v: 1 }, undefined, look(null))).toBeNull();
    expect(ownerOf({ v: 2 }, undefined, look('img'))).toBeNull();
    expect(ownerOf({ plugin: '', v: 1 }, undefined, look('img'))).toBe(pages.get('img'));
    expect(ownerOf({ plugin: 5, v: 1 }, undefined, look('img'))).toBe(pages.get('img'));
    expect(ownerOf(null, 'img', look('img'))).toBeNull();
    expect(ownerOf([], 'img', look('img'))).toBeNull();
    expect(ownerOf('x', 'img', look('img'))).toBeNull();
  });
  it('modeTag gives the colour (honey when the mode has none) and the label', () => {
    expect(modeTag({ params: { mode: 'edit' }, plugin: 'img' }, look(null))).toEqual({ color: 'blue', label: '改图' });
    expect(modeTag({ meta: { mode: 'gen', plugin: 'img' } }, look(null))).toEqual({ color: 'honey', label: '文生图' });
    expect(modeTag({ params: { mode: 'speak' }, plugin: 'tts' }, look(null))).toEqual({ color: 'honey', label: '配音' });
    expect(modeTag({ params: { mode: 'nosuch' }, plugin: 'img' }, look(null))).toBeNull();
    expect(modeTag({ params: {}, plugin: 'img' }, look(null))).toBeNull();
    expect(modeTag({ plugin: 'img' }, look(null))).toBeNull();
    expect(modeTag({ params: { mode: 'edit' }, plugin: 'zz' }, look(null))).toBeNull();
    expect(modeTag({ params: { mode: 'img2img', v: 1 } }, look('img'))).toEqual({ color: 'grape', label: '重绘' });
  });
  it('params wins over meta', () => {
    expect(modeTag({ params: { mode: 'edit' }, meta: { mode: 'gen' }, plugin: 'img' }, look(null))).toEqual({ color: 'blue', label: '改图' });
  });
  it('modeLabel is the label, or an empty string', () => {
    expect(modeLabel('img', { mode: 'edit' }, look(null))).toBe('改图');
    expect(modeLabel(undefined, { mode: 'speak', plugin: 'tts' }, look(null))).toBe('配音');
    expect(modeLabel('img', { mode: 'zz' }, look(null))).toBe('');
    expect(modeLabel('img', {}, look(null))).toBe('');
    expect(modeLabel('img', null, look(null))).toBe('');
    expect(modeLabel('img', undefined, look(null))).toBe('');
    expect(modeLabel('nosuch', { mode: 'edit' }, look(null))).toBe('');
  });
});

describe('bugText', () => {
  it('names the plugin, the line and the message', () => {
    expect(bugText('画图', { message: 'x is not defined', line: 12 })).toBe('「画图」的 build.js 出错（第 12 行）：x is not defined');
    expect(bugText('画图', { message: 'boom' })).toBe('「画图」的 build.js 出错：boom');
    expect(bugText('画图', { message: 'm', line: 0 })).toBe('「画图」的 build.js 出错：m');
    expect(bugText('画图', { kind: 'unsupported', message: '这个版本不支持' })).toBe('这个版本不支持');
    expect(bugText('画图', 'plain')).toBe('「画图」的 build.js 出错：plain');
    expect(bugText('画图', null)).toBe('「画图」的 build.js 出错：null');
    expect(bugText('画图', undefined)).toBe('「画图」的 build.js 出错：undefined');
    expect(bugText('画图', {})).toBe('「画图」的 build.js 出错：undefined');
  });
});
