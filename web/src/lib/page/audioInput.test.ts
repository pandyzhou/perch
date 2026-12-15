import { describe, expect, it } from 'vitest';
import {
  addAudioFiles, addLibraryPicks, addRecording, audioAccept, audioHelp, audioKeys, audioOk, audioTools, audioView, fillKnown, isAudioFile,
  itemSrc, itemTitle, looksAudio, micError, needsTitles, recClock, recTitle, rowKeys, showSlotTag, slotLabel, stampName, stampTitle,
  storedItem, swapTools, type AudioItem, type Maker,
} from './audioInput';
import type { PageInput } from './types';

const spec = (o: Record<string, unknown> = {}): PageInput => ({ id: 'ref', type: 'audio', ...o }) as PageInput;
const file = (name: string, type = 'audio/wav', size = 10): File => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
let n = 0;
const make: Maker = { url: (f) => `blob:${f.name}`, key: () => { n += 1; return `k${n}`; } };
const names = (items: readonly AudioItem[]): string[] => items.map((i) => i.name || i.file?.name || '?');

describe('the types', () => {
  it('accept names the known ones, else all', () => {
    expect(audioKeys(spec())).toEqual(['wav', 'mp3', 'flac', 'ogg', 'm4a', 'opus', 'aac']);
    expect(audioKeys(spec({ accept: ['mp3', 'zip', 'wav'] }))).toEqual(['mp3', 'wav']);
    expect(audioKeys(spec({ accept: ['zip'] }))).toHaveLength(7);
    expect(audioKeys(spec({ accept: 'mp3' }))).toHaveLength(7);
  });
  it('the file input accepts the extension and the MIME type of each', () => {
    expect(audioAccept(['wav', 'mp3'])).toBe('.wav,audio/wav,.mp3,audio/mpeg');
  });
  it('a file is ok by its MIME type, a variant of it or its extension', () => {
    const k = ['wav', 'mp3'];
    expect(audioOk({ type: 'audio/wav', name: 'a' }, k)).toBe(true);
    expect(audioOk({ type: 'audio/x-wav', name: 'a' }, k)).toBe(true);
    expect(audioOk({ type: 'audio/mp3', name: 'a' }, k)).toBe(true);
    expect(audioOk({ type: '', name: 'A.MP3' }, k)).toBe(true);
    expect(audioOk({ type: 'audio/flac', name: 'a.flac' }, k)).toBe(false);
    expect(audioOk({ type: 'text/plain', name: 'a.txt' }, k)).toBe(false);
  });
  it('looksAudio is any audio type or a known extension (isAudioFile is the same)', () => {
    expect(looksAudio({ type: 'audio/whatever', name: 'a' })).toBe(true);
    expect(looksAudio({ type: '', name: 'a.OPUS' })).toBe(true);
    expect(looksAudio({ type: 'image/png', name: 'a.png' })).toBe(false);
    expect(isAudioFile).toBe(looksAudio);
  });
});

describe('what the spec says', () => {
  it('defaults', () => {
    expect(audioView(spec())).toMatchObject({ max: 1, maxMb: 50, maxSeconds: 30, canRecord: false, typeNames: 'WAV、MP3、FLAC、OGG、M4A、OPUS、AAC' });
  });
  it('max_seconds is whole and held to 1..600', () => {
    expect(audioView(spec({ max_seconds: 3.4 })).maxSeconds).toBe(3);
    expect(audioView(spec({ max_seconds: 9999 })).maxSeconds).toBe(600);
    expect(audioView(spec({ max_seconds: 0 })).maxSeconds).toBe(1);
    expect(audioView(spec({ max_seconds: 'x' })).maxSeconds).toBe(30);
  });
  it('the help line: formats and size, the count when several, the https hint when recording is asked but not possible', () => {
    expect(audioHelp(audioView(spec()), true)).toBe('WAV、MP3、FLAC、OGG、M4A、OPUS、AAC，每个不超过 50 MB');
    expect(audioHelp(audioView(spec({ accept: ['wav'], max: 3, max_mb: 2 })), true)).toBe('WAV，每个不超过 2 MB；最多 3 个');
    expect(audioHelp(audioView(spec({ accept: ['wav'], record: true })), false)).toBe('WAV，每个不超过 50 MB；录音要在 https 页面上用');
    expect(audioHelp(audioView(spec({ accept: ['wav'], record: true })), true)).toBe('WAV，每个不超过 50 MB');
    expect(audioHelp(audioView(spec({ accept: ['wav'], max: 2, record: true })), false)).toBe('WAV，每个不超过 50 MB；最多 2 个；录音要在 https 页面上用');
  });
  it('the slot tags', () => {
    expect(slotLabel(spec(), 0)).toBe('声音 1');
    expect(slotLabel(spec(), 2)).toBe('声音 3');
    expect(slotLabel(spec({ slots: ['参考音', '备用音'] }), 1)).toBe('备用音');
    expect(slotLabel(spec({ slots: ['参考音', '备用音'] }), 5)).toBe('备用音');
    expect(slotLabel(spec({ slots: ['音 {n}'] }), 3)).toBe('音 {n}'.replace('{n}', '4'));
    expect(showSlotTag(spec(), 1)).toBe(false);
    expect(showSlotTag(spec(), 2)).toBe(true);
    expect(showSlotTag(spec({ slots: ['a'] }), 1)).toBe(true);
    expect(showSlotTag(spec({ slots: [] }), 1)).toBe(false);
  });
  it('the buttons: by the spec, the microphone and a full list', () => {
    const all = spec({ library: true, record: true });
    expect(audioTools(all, true, false)).toEqual({ upload: true, library: true, record: true });
    expect(audioTools(all, false, false)).toEqual({ upload: true, library: true, record: false });
    expect(audioTools(spec(), true, false)).toEqual({ upload: true, library: false, record: false });
    expect(audioTools(all, true, true)).toEqual({ upload: false, library: false, record: false });
    expect(swapTools(all, true)).toEqual({ upload: true, library: true, record: true });
    expect(swapTools(spec({ record: true }), false)).toEqual({ upload: true, library: false, record: false });
  });
});

describe('the names of items', () => {
  it('a title, else the 素材库 title, else the file name of the path, else the picked file', () => {
    expect(itemTitle({ name: 'a/b.wav', title: 'T' }, { title: 'K' })).toBe('T');
    expect(itemTitle({ name: 'a/b.wav' }, { title: 'K' })).toBe('K');
    expect(itemTitle({ name: 'a/b.wav' }, undefined)).toBe('b.wav');
    expect(itemTitle({ file: file('c.wav') })).toBe('c.wav');
    expect(itemTitle({})).toBe('');
  });
  it('the source: the object URL, the library file by its mtime, or uploads/<name>', () => {
    const lib = (p: string, m?: unknown): string => `L:${p}:${String(m)}`;
    expect(itemSrc({ url: 'blob:x', lib: 'uploads/a.wav' }, lib)).toBe('blob:x');
    expect(itemSrc({ lib: 'generated/p/a.wav', mtime: 5 }, lib)).toBe('L:generated/p/a.wav:5');
    expect(itemSrc({ name: 'a.wav' }, lib)).toBe('L:uploads/a.wav:0');
    expect(itemSrc({ name: 'a b.wav' })).toBe('/api/library/file?path=uploads%2Fa%20b.wav');
  });
  it('titles are asked for only when an item that is stored has no title, no text and is not known', () => {
    const none = (): boolean => false;
    expect(needsTitles([{ name: 'a.wav' }], none)).toBe(true);
    expect(needsTitles([{ name: 'a.wav', title: 'T' }], none)).toBe(false);
    expect(needsTitles([{ name: 'a.wav', text: 'x' }], none)).toBe(false);
    expect(needsTitles([{ name: 'a.wav', uploading: true }], none)).toBe(false);
    expect(needsTitles([{ file: file('a.wav') }], none)).toBe(false);
    expect(needsTitles([{ name: 'a.wav' }], (p) => p === 'uploads/a.wav')).toBe(false);
  });
  it('what the 素材库 knows fills a missing title and text, nothing else; the same list when nothing is missing', () => {
    const known = (p: string) => (p === 'uploads/a.wav' ? { title: 'K', text: 'words' } : undefined);
    const items: AudioItem[] = [{ name: 'a.wav' }, { name: 'b.wav' }, { name: 'a.wav', title: 'own', text: 'mine' }];
    const out = fillKnown(items, known);
    expect(out).toEqual([{ name: 'a.wav', title: 'K', text: 'words' }, { name: 'b.wav' }, { name: 'a.wav', title: 'own', text: 'mine' }]);
    expect(out[2]).toBe(items[2]);
    expect(fillKnown(out, known)).toBe(out);
    // a sound on its way is not the sound of that name that the 素材库 has
    expect(fillKnown([{ name: 'a.wav', uploading: true }], known)).toEqual([{ name: 'a.wav', uploading: true }]);
  });
  it('row keys: the item\'s own, else its path, the second of one path told apart', () => {
    expect(rowKeys([{ key: 'k', name: 'a' }, { lib: 'uploads/a.wav' }, { lib: 'uploads/a.wav' }, { name: 'b' }])).toEqual(['k', 'p:uploads/a.wav#0', 'p:uploads/a.wav#1', 'p:b#0']);
  });
});

describe('adding files', () => {
  const s = spec({ max: 2, max_mb: 1, accept: ['wav', 'mp3'] });
  it('a wrong type says so and changes nothing', () => {
    const r = addAudioFiles(s, [], [file('a.txt', 'text/plain')], null, make);
    expect(r.toasts).toEqual(['只支持 WAV、MP3 音频']);
    expect(r.changed).toBe(false);
    expect(r.uploads).toEqual([]);
  });
  it('a sound goes in uploading, with its title without the extension, and is to be uploaded', () => {
    const f = file('声音一.wav');
    const r = addAudioFiles(s, [], [f], null, make);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ file: f, url: 'blob:声音一.wav', uploading: true, title: '声音一' });
    expect(r.uploads).toEqual([{ item: r.items[0], file: f }]);
    expect(r.toasts).toEqual([]);
    expect(r.changed).toBe(true);
  });
  it('a file that is too large is refused with the limit, the others still go in', () => {
    const r = addAudioFiles(s, [], [file('big.wav', 'audio/wav', 1024 * 1024 + 1), file('ok.wav', 'audio/wav', 1024 * 1024)], null, make);
    expect(r.toasts).toEqual(['音频太大了（超过 1 MB）']);
    expect(names(r.items)).toEqual(['ok.wav']);
    const only = addAudioFiles(s, [], [file('big.wav', 'audio/wav', 5e6)], null, make);
    expect(only.toasts).toEqual(['音频太大了（超过 1 MB）']);
    expect(only.changed).toBe(false);
    expect(only.items).toEqual([]);
  });
  it('a file by its MIME type alone is taken', () => {
    expect(addAudioFiles(s, [], [file('noext', 'audio/mpeg')], null, make).items).toHaveLength(1);
  });
  it('when more come than fit, the newest takes the last place and the pushed out one is released and not uploaded', () => {
    const one: AudioItem = { name: '一.wav', lib: 'uploads/一.wav' };
    const r = addAudioFiles(s, [one], [file('三.wav'), file('四.wav')], null, make);
    expect(names(r.items)).toEqual(['一.wav', '四.wav']);
    expect(r.released).toHaveLength(1);
    expect(r.released[0]?.file?.name).toBe('三.wav');
    expect(r.uploads.map((u) => u.file.name)).toEqual(['四.wav']);
  });
  it('`at` replaces that place with the first file and releases what was there; the next finds the list full and takes the last place', () => {
    const a: AudioItem = { name: 'a.wav', url: 'blob:a' };
    const b: AudioItem = { name: 'b.wav' };
    const r = addAudioFiles(s, [a, b], [file('x.wav'), file('y.wav')], 0, make);
    expect(names(r.items)).toEqual(['x.wav', 'y.wav']);
    expect(r.released[0]).toBe(a);
    expect(r.released[1]).toBe(b);
    const one = addAudioFiles(s, [a, b], [file('x.wav')], 0, make);
    expect(names(one.items)).toEqual(['x.wav', 'b.wav']);
    expect(one.released).toEqual([a]);
  });
  it('does not change the list it was given', () => {
    const list: AudioItem[] = [{ name: 'a.wav' }];
    addAudioFiles(s, list, [file('x.wav')], null, make);
    expect(list).toEqual([{ name: 'a.wav' }]);
  });
  it('the default is one sound: a new one takes its place', () => {
    const r = addAudioFiles(spec(), [{ name: 'a.wav' }], [file('x.wav')], null, make);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]?.file?.name).toBe('x.wav');
    expect(r.released).toEqual([{ name: 'a.wav' }]);
  });
});

describe('adding a recording', () => {
  it('goes in like a file named so, with its title to store', () => {
    const r = addRecording(spec({ max: 2 }), [], { blob: new Blob(['x']), filename: '录音-20261215-100000.wav', title: '小红（开心）' }, null, make);
    expect(r.items[0]).toMatchObject({ uploading: true, title: '小红（开心）', wantTitle: '小红（开心）' });
    expect(r.items[0]?.file?.name).toBe('录音-20261215-100000.wav');
    expect(r.items[0]?.file?.type).toBe('audio/wav');
    expect(r.uploads).toHaveLength(1);
  });
  it('without a title the file name is the title and none is to be stored', () => {
    const r = addRecording(spec(), [], { blob: new Blob(['x']), filename: 'r.wav', title: '' }, null, make);
    expect(r.items[0]?.title).toBe('r.wav');
    expect(r.items[0]?.wantTitle).toBeUndefined();
  });
});

describe('adding from the 素材库', () => {
  const s = spec({ max: 3 });
  it('an upload is the item at once, by its path, with title and text', () => {
    const r = addLibraryPicks(s, [], [{ path: 'uploads/ref_voice.wav', name: 'ref_voice.wav', mtime: 7, title: '甲', text: '你好' }], null, make);
    expect(r.items).toEqual([{ key: expect.any(String), name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', mtime: 7, title: '甲', text: '你好' }]);
    expect(r.copies).toEqual([]);
  });
  it('a generated sound is a copy on its way: shown from the library, uploading, its title to be stored', () => {
    const p = { path: 'generated/voice-lab/tts_0001.wav', name: 'tts_0001.wav', mtime: 5, title: '小明（温柔）', text: '词' };
    const r = addLibraryPicks(s, [], [p], null, make);
    expect(r.items[0]).toMatchObject({ name: 'tts_0001.wav', uploading: true, url: '/api/library/file?path=generated%2Fvoice-lab%2Ftts_0001.wav&v=5', title: '小明（温柔）', wantTitle: '小明（温柔）', text: '词' });
    expect(r.copies).toEqual([{ item: r.items[0], pick: p }]);
    const bare = addLibraryPicks(s, [], [{ path: 'generated/x/a.b.wav', name: 'a.b.wav' }], null, make);
    expect(bare.items[0]?.title).toBe('a.b');
    expect(bare.items[0]?.wantTitle).toBeUndefined();
  });
  it('several picks fill the places; `at` is for the first only', () => {
    const picks = [1, 2].map((i) => ({ path: `uploads/${i}.wav`, name: `${i}.wav` }));
    const old: AudioItem = { name: '0.wav', lib: 'uploads/0.wav' };
    const r = addLibraryPicks(s, [old], picks, 0, make);
    expect(r.items.map((i) => i.name)).toEqual(['1.wav', '2.wav']);
    expect(r.released).toEqual([old]);
  });
});

describe('a stored sound', () => {
  it('is named by the path the 素材库 answered, no longer a file', () => {
    const it: AudioItem = { key: 'k', file: file('a.wav'), url: 'blob:a', uploading: true, title: 'a' };
    const r = storedItem(it, 'a.wav', { path: 'uploads/a.wav', mtime: 9, title: 'Z', text: 'T' });
    expect(r.item).toEqual({ key: 'k', uploading: false, title: 'Z', name: 'a.wav', lib: 'uploads/a.wav', mtime: 9, text: 'T' });
    expect(r.path).toBe('uploads/a.wav');
    expect(r.wantTitle).toBe('');
  });
  it('without a path the name decides; a title to store stays the item\'s title until it is stored', () => {
    const it: AudioItem = { file: file('b.wav'), url: 'blob:b', uploading: true, title: '小红', wantTitle: '小红' };
    const r = storedItem(it, 'b.wav', { name: 'b2.wav', title: 'Other' });
    expect(r.path).toBe('uploads/b2.wav');
    expect(r.item.title).toBe('小红');
    expect(r.item).not.toHaveProperty('wantTitle');
    expect(r.wantTitle).toBe('小红');
    expect(storedItem({ uploading: true }, 'c.wav', {}).path).toBe('uploads/c.wav');
  });
  it('the text of the item is not replaced by the answer\'s', () => {
    expect(storedItem({ text: 'mine' }, 'a.wav', { text: 'theirs' }).item.text).toBe('mine');
  });
});

describe('the recorder', () => {
  it('names: 录音-YYYYMMDD-HHMMSS.wav and 录音 MM-DD HH:mm', () => {
    const d = new Date(2026, 11, 5, 9, 4, 7);
    expect(stampName(d)).toBe('录音-20261205-090407.wav');
    expect(stampTitle(d)).toBe('录音 12-05 09:04');
  });
  it('the clock: the time held to the limit over the limit', () => {
    expect(recClock(0, 3)).toBe('00:00 / 00:03');
    expect(recClock(1.9, 3)).toBe('00:01 / 00:03');
    expect(recClock(7, 3)).toBe('00:03 / 00:03');
    expect(recClock(75.4, 600)).toBe('01:15 / 10:00');
  });
  it('the title: trimmed, spaces folded, 80 characters', () => {
    expect(recTitle('  小红   开心 ')).toBe('小红 开心');
    expect(recTitle('字'.repeat(100))).toHaveLength(80);
    expect(recTitle('   ')).toBe('');
  });
  it('why the microphone was not given', () => {
    expect(micError('NotFoundError')).toBe('没有找到麦克风：请接上麦克风再试');
    expect(micError('OverconstrainedError')).toBe('没有找到麦克风：请接上麦克风再试');
    expect(micError('NotReadableError')).toBe('麦克风被别的程序占用了，关掉它再试');
    expect(micError('NotAllowedError')).toBe('没有拿到麦克风权限：在浏览器的网站设置里允许这个网站使用麦克风');
    expect(micError(undefined)).toBe('没有拿到麦克风权限：在浏览器的网站设置里允许这个网站使用麦克风');
  });
});
