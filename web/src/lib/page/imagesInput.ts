// What the pictures input of a plugin's form decides without a DOM (static/components.js: P.images, the part of `images`): the types it
// takes and their names, the slot labels, the texts, what adding files or 素材库 pictures does to the list, the thumbnail's address.
// The part (pages/create/form/ImagesField.tsx) draws it; the page adds files that were pasted or dropped on its card through addImageFiles.
import type { PageInput } from './types';
import { nz } from './util';

/** One picture of the list: one the service knows (`name`, from the 素材库 also `lib` and `mtime`), or a local one (`file` and its object URL). */
export interface ImageItem {
  name?: string;
  lib?: string;
  mtime?: unknown;
  file?: File;
  url?: string;
}

/** The result of adding: the new list, the items that left it (their object URLs are to be released) and the toasts. */
export interface ImagesAdded {
  items: ImageItem[];
  released: ImageItem[];
  said: Array<{ text: string; type: 'error' }>;
}

/** The part's way to an address of a picture: what `page.url` of the page object has. */
export interface ImageUrls {
  libThumb: (path: string, mtime?: unknown) => string;
  inputThumb: (name: string) => string;
  inputView: (name: string) => string;
}

/** key → [mime type, name]. */
export const IMAGE_TYPES: Readonly<Record<string, readonly [string, string]>> = {
  png: ['image/png', 'PNG'],
  jpeg: ['image/jpeg', 'JPG'],
  webp: ['image/webp', 'WebP'],
  gif: ['image/gif', 'GIF'],
};

/** The kinds a spec accepts: its `accept` list without the unknown ones, else png, jpeg and webp. */
export const acceptKeys = (spec: PageInput): string[] => {
  const a = (Array.isArray(spec.accept) ? (spec.accept as unknown[]) : []).filter((k): k is string => typeof k === 'string' && k in IMAGE_TYPES);
  return a.length ? a : ['png', 'jpeg', 'webp'];
};

/** The file chooser's `accept`. */
export const acceptAttr = (spec: PageInput): string => acceptKeys(spec).map((k) => (IMAGE_TYPES[k] as readonly [string, string])[0]).join(',');

/** The names of the accepted kinds, as the toast lists them. */
export const typeNames = (spec: PageInput): string => acceptKeys(spec).map((k) => (IMAGE_TYPES[k] as readonly [string, string])[1]).join('、');

/** How many pictures fit (the spec's `max`, 1 without one). */
export const maxOf = (spec: PageInput): number => nz(spec.max, 1) as number;

/** The biggest file in MB (`max_mb`, 40 without one). */
export const maxMbOf = (spec: PageInput): number => nz(spec.max_mb, 40) as number;

/** The tag of a slot: the spec's `slots` entry (the last one for the slots beyond), `{n}` is the number; 「图片 {n}」 without `slots`. */
export const slotLabel = (spec: PageInput, i: number): string => {
  const slots = Array.isArray(spec.slots) && spec.slots.length ? (spec.slots as unknown[]) : null;
  const s = slots ? slots[Math.min(i, slots.length - 1)] : '图片 {n}';
  return String(s).replace('{n}', String(i + 1));
};

/** The words in the drop zone. */
export const dropText = (count: number): string => (count ? '再加一张参考图（可选）：点击、拖进来或 Ctrl+V' : '点击选择图片、拖进来，或直接 Ctrl+V 粘贴');

/** Nothing more fits: the drop zone and the tools are hidden. */
export const isFull = (spec: PageInput, items: readonly ImageItem[]): boolean => items.length >= maxOf(spec);

/** How many the 素材库 picker may hand over (at least one: a full list lets the pick take the last place). */
export const roomLeft = (spec: PageInput, items: readonly ImageItem[]): number => Math.max(1, maxOf(spec) - items.length);

/** A local item's object URL is released with this (nothing for the others). */
export const releasable = (it: ImageItem | undefined): it is ImageItem & { url: string } => !!it && !!it.file && !!it.url;

/** The same item: itself, or a copy of it (a form that keeps its values through a JSON copy empties the `File` but keeps the object URL). */
const same = (a: ImageItem, b: ImageItem | undefined): boolean => a === b || (!!a.url && !!b && a.url === b.url);

/** The items of `prev` that are not in `next`: by identity, or by the object URL of a local one (never an item that is still there). */
export const leftOut = (prev: readonly ImageItem[], next: readonly ImageItem[]): ImageItem[] => prev.filter((it) => !next.some((n) => same(it, n)));

/** The two lists hold the same items, in the same order. */
export const sameItems = (a: readonly ImageItem[], b: readonly ImageItem[]): boolean => a.length === b.length && a.every((it, i) => same(it, b[i]));

/**
 * Add local files (picked, dropped or pasted). `at`: replace that slot with the first accepted one. Kinds that are not accepted are left
 * out (and said when none is), a file over `max_mb` is said and skipped, one that finds the list full takes the last place. `makeUrl` is
 * `URL.createObjectURL`. When no file was accepted the list is given back as it is (the same array).
 */
export function addImageFiles(
  spec: PageInput,
  items: ImageItem[],
  files: File[],
  at: number | null,
  makeUrl: (f: File) => string,
): { items: ImageItem[]; released: ImageItem[]; said: Array<{ text: string; type: 'error' }> } {
  const keys = acceptKeys(spec);
  const mimes = keys.map((k) => (IMAGE_TYPES[k] as readonly [string, string])[0]);
  const said: Array<{ text: string; type: 'error' }> = [];
  const ok = Array.from(files).filter((f) => mimes.includes(f.type));
  if (!ok.length) {
    said.push({ text: `只支持 ${typeNames(spec)} 图片`, type: 'error' });
    return { items, released: [], said };
  }
  const max = maxOf(spec);
  const maxMb = maxMbOf(spec);
  const next = items.slice();
  const released: ImageItem[] = [];
  let target = at;
  ok.forEach((f) => {
    if (f.size > maxMb * 1024 * 1024) {
      said.push({ text: `图片太大了（超过 ${maxMb} MB）`, type: 'error' });
      return;
    }
    const it: ImageItem = { file: f, url: makeUrl(f) };
    const slot = target != null ? next[target] : undefined;
    if (target != null && slot) {
      released.push(slot);
      next[target] = it;
      target = null;
    } else if (next.length < max) {
      next.push(it);
    } else {
      released.push(next[next.length - 1] as ImageItem); // full: the new one takes the last place
      next[next.length - 1] = it;
    }
  });
  return { items: next, released, said };
}

/** Pictures taken from the 素材库 (its items: `path`, `mtime`): added after the others, the last place taken when the list is full. */
export function addLibraryPicks(spec: PageInput, items: ImageItem[], picks: ReadonlyArray<{ path: string; mtime?: unknown }>): ImagesAdded {
  const max = maxOf(spec);
  const next = items.slice();
  const released: ImageItem[] = [];
  picks.forEach((p) => {
    const it: ImageItem = { name: String(p.path).replace(/^uploads\//, ''), lib: p.path, mtime: p.mtime };
    if (next.length < max) next.push(it);
    else {
      released.push(next[next.length - 1] as ImageItem);
      next[next.length - 1] = it;
    }
  });
  return { items: next, released, said: [] };
}

/** What a thumbnail shows first: the local file, a 素材库 picture's thumbnail, else the service's thumbnail of the named input. */
export const thumbOf = (it: ImageItem, urls: ImageUrls): string => it.url || (it.lib ? urls.libThumb(it.lib, it.mtime) : urls.inputThumb(it.name ?? ''));

/** The address to try once after a thumbnail failed (uploaded on the machine, not copied to the panel yet): only a named item, and only when the page is ready. */
export const retryOf = (it: ImageItem, urls: ImageUrls, ready: boolean): string | null => (it.name && ready ? urls.inputView(it.name) : null);
