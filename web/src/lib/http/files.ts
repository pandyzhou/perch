// Small helpers of the http runner and the waiting files, ported from the head of the old `PageRunners` (static/runners.js):
// plain-object checks, the kind of a file by its extension, the paths of outputs and the unique part of a job's file names.
import type { HttpJobFile, Obj } from './types';

export const enc = encodeURIComponent;

/** Files saved here wait for the user's verdict (the panel's library/pending); kept ones move up to gen/. */
export const NEW_DIR = 'gen/new';
export const FILE_OUTPUTS = ['image', 'audio', 'video'];
export const KINDS: Record<string, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  audio: ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'opus'],
  video: ['mp4', 'webm', 'mov'],
};

/** A plain object: not null, not an array (the old `isObj`). */
export const isObj = (v: unknown): v is Obj => v != null && typeof v === 'object' && !Array.isArray(v);
export const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
/** `Number(v)` when finite, else 0. */
export const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** A property of whatever was thrown or returned (the old code read `e.kind` off the caught value). */
export function prop(v: unknown, name: string): unknown {
  return v !== null && (typeof v === 'object' || typeof v === 'function') ? (v as Record<string, unknown>)[name] : undefined;
}

export const extOfName = (name: unknown): string => {
  const m = /\.([a-z0-9]{1,5})$/i.exec(String(name || ''));
  return m && m[1] ? m[1].toLowerCase() : '';
};

/** 'image' | 'audio' | 'video' by the extension; else by `key` ('images' and 'audio' name theirs, anything else is a video). */
export function kindOf(name: unknown, key?: string): string {
  const ext = extOfName(name);
  const hit = Object.keys(KINDS).find((k) => (KINDS[k] as string[]).includes(ext));
  if (hit) return hit;
  return key === 'images' ? 'image' : key === 'audio' ? 'audio' : 'video';
}

export const sameFile =
  (a: HttpJobFile) =>
  (b: HttpJobFile): boolean =>
    b.filename === a.filename && (b.subfolder || '') === (a.subfolder || '');

/** A file's path among the outputs: the same on the machine and, under generated/<plugin>/, on the panel. */
export const outPath = (f: { subfolder?: string; filename: string }): string => (f.subfolder ? `${f.subfolder}/${f.filename}` : f.filename);

/** Waiting for a verdict: right in gen/new, as the panel's pending list takes them. */
export const isPending = (f: unknown): boolean => isObj(f) && (f['subfolder'] || '') === NEW_DIR;

export function splitPath(p: unknown): { subfolder: string; filename: string } {
  const s = String(p || '');
  const i = s.lastIndexOf('/');
  return { subfolder: i >= 0 ? s.slice(0, i) : '', filename: s.slice(i + 1) };
}

/** The address of a plugin's service on a machine: /p/<account>/<session>/<plugin>. */
export const baseOf = (machine: unknown, plugin: string): string => `/p/${String(machine || '').split('/').map(enc).join('/')}/${enc(plugin)}`;

/**
 * The unique part of a job's file names: the day, the time and three random characters. A file with a name of its own is called
 * the same on the machine and in the panel, and a verdict finds it by that name.
 */
export function stamp(): string {
  const d = new Date();
  const p2 = (n: number): string => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
  const time = `${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  return `${day}-${time}-${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`;
}
