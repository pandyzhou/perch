// What the sound input of a page's form decides without a DOM (static/components.js, 1398-1995: AUDIO_TYPES, audioKeys, audioOk, looksAudio,
// the help line, slotLabel, place, addFiles, addRecording, addLibrary, the recorder's names and clock). The part (pages/create/form/AudioField.tsx)
// and the dialog 「录音」 (Recorder.tsx) draw these decisions; the requests, the object URLs and the toasts are theirs.
import { libFile } from '../http/liburl';
import type { PageInput } from './types';
import { clampNum, nz } from './util';

/** A sound of the list. The ones the service knows have `name` (and `lib`, `mtime`); a file on its way has `file` and `url`. */
export interface AudioItem {
  /** What tells the item from the others while it changes (a picked file has none else); the form does not keep it. */
  key?: string | undefined;
  name?: string | undefined;
  lib?: string | undefined;
  mtime?: unknown;
  title?: string | undefined;
  text?: string | undefined;
  file?: File | undefined;
  /** An object URL of `file`, or the 素材库's address of a sound that is being copied. */
  url?: string | undefined;
  uploading?: boolean | undefined;
  /** The name a recorded or copied sound gets in the 素材库 once it is stored. */
  wantTitle?: string | undefined;
}

/** Where the list of a sound input lives while a file is stored: `find` the item of a key as it is now, `change` it (`fn` null: drop it); false when it is gone. */
export interface SoundHost {
  find(key: string | undefined): AudioItem | undefined;
  change(key: string | undefined, fn: (it: AudioItem) => AudioItem | null): boolean;
}

/** key → [MIME type, name shown, other MIME types the browsers use] */
export const AUDIO_TYPES: Readonly<Record<string, readonly [string, string, readonly string[]]>> = {
  wav: ['audio/wav', 'WAV', ['audio/x-wav', 'audio/wave', 'audio/vnd.wave']],
  mp3: ['audio/mpeg', 'MP3', ['audio/mp3']],
  flac: ['audio/flac', 'FLAC', ['audio/x-flac']],
  ogg: ['audio/ogg', 'OGG', []],
  m4a: ['audio/mp4', 'M4A', ['audio/x-m4a', 'audio/m4a']],
  opus: ['audio/opus', 'OPUS', []],
  aac: ['audio/aac', 'AAC', ['audio/x-aac']],
};

/** The types the input takes: `accept` of the spec (the ones that are known), else all. */
export function audioKeys(spec: PageInput): string[] {
  const a = (Array.isArray(spec.accept) ? (spec.accept as string[]) : []).filter((k) => AUDIO_TYPES[k]);
  return a.length ? a : Object.keys(AUDIO_TYPES);
}

/** The lower-case extension of a name, '' without one. */
export const fileExt = (name: unknown): string => (/\.([A-Za-z0-9]+)$/.exec(String(name || '')) || [])[1]?.toLowerCase() || '';

interface Named { type: string; name: string }

/** A file is an accepted sound: by its MIME type, or by its extension when the browser gives none. */
export const audioOk = (f: Named, keys: readonly string[]): boolean => keys.some((k) => {
  const t = AUDIO_TYPES[k];
  return !!t && (f.type === t[0] || t[2].includes(f.type) || fileExt(f.name) === k);
});

/** A file looks like a sound (any audio MIME type, or the extension of a known type): what tells a dropped sound from a picture. */
export const looksAudio = (f: Named): boolean => /^audio\//.test(f.type) || !!AUDIO_TYPES[fileExt(f.name)];
export const isAudioFile = looksAudio;

/** The last piece of a path. */
export const baseName = (s: unknown): string => String(s || '').split('/').pop() || '';

/** The value of the file input's `accept`. */
export const audioAccept = (keys: readonly string[]): string => keys.flatMap((k) => [`.${k}`, (AUDIO_TYPES[k] as readonly [string, string, readonly string[]])[0]]).join(',');

/** What a spec says about the input, with the old defaults. */
export interface AudioView {
  max: number;
  keys: string[];
  maxMb: number;
  maxSeconds: number;
  canRecord: boolean;
  typeNames: string;
}

export function audioView(spec: PageInput): AudioView {
  const keys = audioKeys(spec);
  return {
    max: nz(spec.max, 1) as number,
    keys,
    maxMb: nz(spec.max_mb, 50) as number,
    maxSeconds: Math.round(clampNum(spec.max_seconds, 1, 600, 30) as number),
    canRecord: !!spec.record,
    typeNames: keys.map((k) => (AUDIO_TYPES[k] as readonly [string, string, readonly string[]])[1]).join('、'),
  };
}

/** The line under the buttons. `micOk`: the browser can record (it can not on a page that is not https). */
export function audioHelp(v: AudioView, micOk: boolean): string {
  const bits = [`${v.typeNames}，每个不超过 ${v.maxMb} MB`];
  if (v.max > 1) bits.push(`最多 ${v.max} 个`);
  if (v.canRecord && !micOk) bits.push('录音要在 https 页面上用');
  return bits.join('；');
}

/** The tag of a row: the spec's `slots` (the last one for the rest), else 声音 n. */
export function slotLabel(spec: PageInput, i: number): string {
  const slots = Array.isArray(spec.slots) ? (spec.slots as unknown[]) : [];
  const s = slots.length ? slots[Math.min(i, slots.length - 1)] : '声音 {n}';
  return String(s).replace('{n}', String(i + 1));
}

/** The tag is shown when the spec names slots or the input holds several sounds. */
export const showSlotTag = (spec: PageInput, max: number): boolean => (Array.isArray(spec.slots) && spec.slots.length > 0) || max > 1;

/** The buttons under the list: a full list shows none of them (a row's 换一个 is the way to another sound then). */
export interface AudioTools { upload: boolean; library: boolean; record: boolean }
export function audioTools(spec: PageInput, micOk: boolean, full: boolean): AudioTools {
  return { upload: !full, library: !full && !!spec.library, record: !full && !!spec.record && micOk };
}

/** The ways to get another sound under a row (换一个): 上传 always. */
export function swapTools(spec: PageInput, micOk: boolean): AudioTools {
  return { upload: true, library: !!spec.library, record: !!spec.record && micOk };
}

// ---------------------------------------------------------------- names

/** Where the 素材库 knows an item: its path. */
export const knownPath = (it: AudioItem): string => it.lib || `uploads/${it.name}`;

/** What the 素材库 knows of a sound by its path. */
export interface KnownSound { title?: string | undefined; text?: string | undefined }

/** The words of a row: its title (the 素材库's when it has none), else the file's name. */
export function itemTitle(it: AudioItem, known?: KnownSound | null): string {
  return it.title || (known && known.title) || baseName(it.name) || (it.file && it.file.name) || '';
}

/** The address the row's player loads. `libUrl` is the page's `url.libFile`. */
export function itemSrc(it: AudioItem, libUrl: (path: string, mtime?: unknown) => string = libFile): string {
  return it.url || (it.lib ? libUrl(it.lib, it.mtime) : libUrl(`uploads/${it.name}`, 0));
}

/** Items that came from a form on disk have no title: the 素材库's list (loaded once in a while) can say it. */
export const needsTitles = (items: readonly AudioItem[], has: (path: string) => boolean): boolean =>
  items.some((it) => !has(knownPath(it)) && !it.title && !it.text && !!it.name && !it.uploading);

/** The items with the title and the reference text the 素材库 has for them filled in (the same array when nothing was missing). */
export function fillKnown(items: readonly AudioItem[], known: (path: string) => KnownSound | undefined): readonly AudioItem[] {
  let changed = false;
  const next = items.map((it) => {
    // a sound on its way is not the one of that name in 上传的
    const k = it.uploading ? undefined : known(knownPath(it));
    if (!k) return it;
    const title = !it.title && k.title ? k.title : undefined;
    const text = !it.text && k.text ? k.text : undefined;
    if (!title && !text) return it;
    changed = true;
    return { ...it, ...(title ? { title } : {}), ...(text ? { text } : {}) };
  });
  return changed ? next : items;
}

/** A key for each row that keeps while the list changes: the item's own, else its path (the n-th of the same path is told apart). */
export function rowKeys(items: readonly AudioItem[]): string[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    if (it.key) return it.key;
    const base = `p:${it.lib || it.name || ''}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return `${base}#${n}`;
  });
}

// ---------------------------------------------------------------- adding

let keySeq = 0;
/** The things a call makes that are not pure: an object URL of a file, a key. A check stands in for them. */
export interface Maker {
  url: (f: File) => string;
  key: () => string;
}
export const browserMaker: Maker = {
  url: (f) => URL.createObjectURL(f),
  key: () => { keySeq += 1; return `a${keySeq}`; },
};

/** What an add did: the new list (the same when nothing came in), the items it pushed out (release their URLs), the toasts (all errors) and what must be sent. */
export interface AddResult {
  items: AudioItem[];
  released: AudioItem[];
  toasts: string[];
  changed: boolean;
  /** Files to upload to the 素材库, in the order they came; only the ones that are in the new list. */
  uploads: Array<{ item: AudioItem; file: File }>;
}

/** Put an item in: replace the place `at`, else append, else (full) take the last place. */
function place(list: AudioItem[], released: AudioItem[], it: AudioItem, at: number | null, max: number): void {
  const old = at != null ? list[at] : undefined;
  if (old) { released.push(old); list[at as number] = it; return; }
  if (list.length < max) { list.push(it); return; }
  const last = list[list.length - 1];
  if (last) released.push(last);
  list[list.length - 1] = it;
}

const noExt = (name: string): string => name.replace(/\.[A-Za-z0-9]+$/, '');

/** Local files (picked or dropped) are checked and put in with `uploading`: the ones that fit are to be uploaded at once. */
export function addAudioFiles(spec: PageInput, items: readonly AudioItem[], files: ArrayLike<File>, at: number | null, make: Maker = browserMaker): AddResult {
  const v = audioView(spec);
  const ok = Array.from(files).filter((f) => audioOk(f, v.keys));
  if (!ok.length) return { items: items.slice(), released: [], toasts: [`只支持 ${v.typeNames} 音频`], changed: false, uploads: [] };
  const list = items.slice();
  const released: AudioItem[] = [];
  const toasts: string[] = [];
  const started: Array<{ item: AudioItem; file: File }> = [];
  let target = at;
  ok.forEach((f) => {
    if (f.size > v.maxMb * 1024 * 1024) {
      toasts.push(`音频太大了（超过 ${v.maxMb} MB）`);
      return;
    }
    const item: AudioItem = { key: make.key(), file: f, url: make.url(f), uploading: true, title: noExt(f.name) };
    place(list, released, item, target, v.max);
    target = null;
    started.push({ item, file: f });
  });
  return { items: list, released, toasts, changed: started.length > 0, uploads: started.filter((s) => list.includes(s.item)) };
}

/** What the recorder gives. */
export interface Recording { blob: Blob; filename: string; title: string; seconds?: number }

/** A recording goes in like a file, with its name (the title it has is stored once the file is). */
export function addRecording(spec: PageInput, items: readonly AudioItem[], r: Recording, at: number | null, make: Maker = browserMaker): AddResult {
  const v = audioView(spec);
  const f = new File([r.blob], r.filename, { type: 'audio/wav' });
  const item: AudioItem = { key: make.key(), file: f, url: make.url(f), uploading: true, title: r.title || r.filename };
  if (r.title) item.wantTitle = r.title;
  const list = items.slice();
  const released: AudioItem[] = [];
  place(list, released, item, at, v.max);
  return { items: list, released, toasts: [], changed: true, uploads: [{ item, file: f }] };
}

/** A file of the 素材库 as the picker hands it over. */
export interface LibPick {
  path: string;
  name: string;
  mtime?: number | undefined;
  title?: string | undefined;
  text?: string | undefined;
}

/** What picks from the 素材库 did: like AddResult, but a generated sound has to be copied into 「上传的」 first (only uploads reach the machine). */
export interface PickResult {
  items: AudioItem[];
  released: AudioItem[];
  changed: boolean;
  copies: Array<{ item: AudioItem; pick: LibPick }>;
}

export function addLibraryPicks(spec: PageInput, items: readonly AudioItem[], picks: readonly LibPick[], at: number | null, make: Maker = browserMaker): PickResult {
  const v = audioView(spec);
  const list = items.slice();
  const released: AudioItem[] = [];
  const copies: Array<{ item: AudioItem; pick: LibPick }> = [];
  let target = at;
  picks.forEach((p) => {
    const path = String(p.path);
    if (!path.startsWith('uploads/')) {
      // a `name` too: a list without one (or a file) is not a list of sounds to `cleanAudio`
      const gi: AudioItem = { key: make.key(), name: p.name, uploading: true, url: libFile(p.path, p.mtime), title: p.title || String(p.name).replace(/\.[A-Za-z0-9]+$/, '') };
      if (p.title) gi.wantTitle = p.title;
      if (p.text) gi.text = p.text;
      place(list, released, gi, target, v.max);
      target = null;
      copies.push({ item: gi, pick: p });
      return;
    }
    const it: AudioItem = { key: make.key(), name: path.replace(/^uploads\//, ''), lib: p.path, mtime: p.mtime };
    if (p.title) it.title = p.title;
    if (p.text) it.text = p.text;
    place(list, released, it, target, v.max);
    target = null;
  });
  return { items: list, released, changed: true, copies: copies.filter((c) => list.includes(c.item)) };
}

/** The 素材库's answer to an upload. */
export interface UploadAnswer { path?: string; name?: string; mtime?: unknown; title?: string; text?: string }

/** The item once its file is stored: named by the 素材库's path, no longer a file. `wantTitle` is the title to put with PUT /api/library/meta, if any. */
export function storedItem(it: AudioItem, fileName: string, lib: UploadAnswer): { item: AudioItem; path: string; wantTitle: string } {
  const path = lib.path || `uploads/${lib.name || fileName}`;
  const { file: _file, url: _url, wantTitle, ...rest } = it;
  void _file; void _url;
  const item: AudioItem = { ...rest, uploading: false, name: path.replace(/^uploads\//, ''), lib: path, mtime: lib.mtime };
  if (!wantTitle && lib.title) item.title = lib.title;
  if (lib.text && !item.text) item.text = lib.text;
  return { item, path, wantTitle: wantTitle || '' };
}

// ---------------------------------------------------------------- the recorder

export const pad2 = (n: number): string => String(n).padStart(2, '0');

/** The file name of a recording: 录音-YYYYMMDD-HHMMSS.wav. */
export const stampName = (d: Date): string =>
  `录音-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}.wav`;

/** The title a recording starts with: 录音 MM-DD HH:mm. */
export const stampTitle = (d: Date): string => `录音 ${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** 00:07 / 00:30: the time recorded (held to the limit) and the limit. */
export function recClock(elapsed: number, maxSeconds: number): string {
  const shown = Math.min(elapsed, maxSeconds);
  return `${pad2(Math.floor(shown / 60))}:${pad2(Math.floor(shown % 60))} / ${pad2(Math.floor(maxSeconds / 60))}:${pad2(maxSeconds % 60)}`;
}

/** The name a recording is stored under: the field's text, spaces folded, at most 80 characters. */
export const recTitle = (raw: string): string => raw.trim().replace(/\s+/g, ' ').slice(0, 80);

/** What the dialog says. */
export const REC_TEXT = {
  idle: '点「开始录音」，对着麦克风说话。',
  recording: '正在录音…',
  working: '正在处理…',
  empty: '没有录到声音',
  namePlaceholder: '名字（可选）',
  done: (seconds: number): string => `录好了，共 ${seconds.toFixed(1)} 秒。听一听，满意就点「用这段」。`,
  failed: (why: string): string => `录音处理失败：${why}`,
} as const;

/** Why the microphone was not given, by the error's name. */
export function micError(name: unknown): string {
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '没有找到麦克风：请接上麦克风再试';
  if (name === 'NotReadableError') return '麦克风被别的程序占用了，关掉它再试';
  return '没有拿到麦克风权限：在浏览器的网站设置里允许这个网站使用麦克风';
}
