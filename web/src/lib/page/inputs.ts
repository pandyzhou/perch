// The input types that came after the five of values.ts: seed, size, images, audio, loras (and note, which holds nothing).
// Ported from static/components.js: P.seed, the size part (parseAspect, sizeAspects, sizeCustom, sizeMps, sizeOf, P.size),
// cleanImages and P.images.persist, cleanAudio and P.audio.persist, the loras part (loraInfo, loraShort, loraLabel,
// loraNames, loraKnown, P.loras), P.note. The `clean` / `resolve` of each are the old ones line by line (they are
// registered in the table of values.ts). What the old `create` of a part decides without touching the DOM is here too, as
// functions the React parts will call: seedView / seedFromInput, sizeView / sizePick / sizeEditSide / sizeSettleSide,
// loraView / loraRowView / loraNewRow / loraAddDisabled / loraEmptyText / loraTriggers. The DOM is not.
import { TYPE_DEFAULT, defaultValue, dynamicChoices } from './base';
import type { InputType, PageInput, PageView, Rec } from './types';
import { clampNum, isObj, nz } from './util';

// ---------------------------------------------------------------- seed

/** The seed's own clean (and resolve): `{value, random}`; a bare number is a fixed seed. (components.js: P.seed.clean) */
function seedClean(spec: PageInput, v: unknown, page: PageView): { value: number; random: boolean } {
  const max = nz(spec.max, 2 ** 52);
  const d = defaultValue(spec, page);
  let value: unknown;
  let random: unknown;
  if (isObj(v)) {
    value = v.value;
    random = v.random;
  } else if (v != null) {
    value = v;
    random = false;
  }
  if (value === undefined) value = isObj(d) ? d.value : 0;
  if (random === undefined) random = isObj(d) ? !!d.random : true;
  return { value: Math.floor(clampNum(value, 0, max, 0) as number), random: !!random };
}

export const seed: InputType = { clean: seedClean, resolve: seedClean };

/** What the seed part writes: the largest value, the title of the 随机 box and its label. (components.js: P.seed.create) */
export function seedView(spec: PageInput): { max: unknown; randomHelp: unknown; randomLabel: unknown } {
  return {
    max: nz(spec.max, 2 ** 52),
    randomHelp: nz(spec.random_help, '每张图用新的随机种子'),
    randomLabel: nz(spec.random_label, '随机'),
  };
}

/**
 * The seed after the number field says `text`: while typing (`settle` false) a text that is no number changes nothing
 * (null); on change it is cleaned anyway. (components.js: P.seed.create, the input and change handlers)
 */
export function seedFromInput(
  spec: PageInput,
  page: PageView,
  cur: { value: number; random: boolean },
  text: string,
  settle: boolean,
): { value: number; random: boolean } | null {
  const v = parseFloat(text);
  if (!settle && !Number.isFinite(v)) return null;
  return seedClean(spec, { value: v, random: cur.random }, page);
}

// ---------------------------------------------------------------- size

/** The value of a size input: a ratio key or 'custom', the megapixels, and the custom width and height. */
export interface SizeValue {
  aspect: string;
  mp: number;
  width: number;
  height: number;
}

/** `16:9` → [16, 9]; null when the key is not of that shape. (components.js: parseAspect) */
export const parseAspect = (key: string): [number, number] | null => {
  const m = /^(\d+):(\d+)$/.exec(key);
  return m ? [Number(m[1]), Number(m[2])] : null;
};

/** The ratios the spec offers (the ones that parse). (components.js: sizeAspects) */
export const sizeAspects = (spec: PageInput): string[] =>
  Array.isArray(spec.aspects) ? (spec.aspects as string[]).filter((a) => parseAspect(a)) : [];

/** The custom size's limits; null when `aspects: false` (the picture decides the ratio) or no `custom:`. (components.js: sizeCustom) */
export const sizeCustom = (spec: PageInput): { min: unknown; max: unknown; step: unknown } | null =>
  spec.aspects !== false && isObj(spec.custom)
    ? { min: nz(spec.custom.min, 256), max: nz(spec.custom.max, 2048), step: nz(spec.custom.step, 16) }
    : null;

/** The megapixel steps the spec offers. (components.js: sizeMps) */
export const sizeMps = (spec: PageInput): Rec[] => (Array.isArray(spec.megapixels) ? (spec.megapixels as Rec[]) : []);

/** Output size in pixels: custom sizes are snapped and held to the spec's own limits; ratios follow mp. (components.js: sizeOf) */
export function sizeOf(spec: PageInput, v: Rec): [number, number] {
  const snap = nz(spec.snap, 16) as number;
  const maxSide = nz(spec.max_side, 4096) as number;
  const custom = sizeCustom(spec);
  const sn = (x: unknown, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(Number(x) / snap) * snap || lo));
  if (v.aspect === 'custom' && custom) {
    return [
      sn(v.width, custom.min as number, Math.min(custom.max as number, maxSide)),
      sn(v.height, custom.min as number, Math.min(custom.max as number, maxSide)),
    ];
  }
  const [a, b] = parseAspect(v.aspect as string) || [1, 1];
  const total = (clampNum(v.mp, 0.25, 4, 1) as number) * 1024 * 1024;
  const lo = custom ? (custom.min as number) : 256;
  const w = Math.sqrt((total * a) / b);
  return [sn(w, lo, maxSide), sn((w * b) / a, lo, maxSide)];
}

function sizeClean(spec: PageInput, v: unknown, page: PageView): SizeValue {
  const d = (isObj(defaultValue(spec, page)) ? defaultValue(spec, page) : TYPE_DEFAULT.size) as Rec;
  const o = isObj(v) ? v : {};
  const aspects = sizeAspects(spec);
  const custom = sizeCustom(spec);
  let aspect = (typeof o.aspect === 'string' ? o.aspect : d.aspect) as string;
  if (aspects.length || custom) {
    const okAspect = aspect === 'custom' ? !!custom : aspects.includes(aspect);
    if (!okAspect) aspect = aspects.includes(d.aspect as string) ? (d.aspect as string) : aspects[0] || 'custom';
  }
  const mps = sizeMps(spec);
  let mp = clampNum(o.mp, 0.25, 4, NaN) as number;
  // a megapixel value that is not offered falls back to the default
  if (mps.length && !mps.some((m) => Number(m.value) === mp)) {
    const dm = clampNum(d.mp, 0.25, 4, NaN) as number;
    mp = mps.some((m) => Number(m.value) === dm) ? dm : Number((mps[0] as Rec).value);
  }
  if (!Number.isFinite(mp)) mp = clampNum(d.mp, 0.25, 4, 1) as number;
  const lim = custom || { min: 256, max: nz(spec.max_side, 4096) };
  return {
    aspect,
    mp,
    width: clampNum(o.width, lim.min, lim.max, clampNum(d.width, lim.min, lim.max, 1024)) as number,
    height: clampNum(o.height, lim.min, lim.max, clampNum(d.height, lim.min, lim.max, 1024)) as number,
  };
}

export const size: InputType = {
  clean: sizeClean,
  resolve(spec, v, page) {
    const c = sizeClean(spec, v, page);
    const [width, height] = sizeOf(spec, c as unknown as Rec);
    return { aspect: c.aspect, mp: c.mp, width, height };
  },
};

/** One ratio chip of the size part. `shape` is the icon's box in px (null for 自定义). */
export interface SizeChip {
  key: string;
  label: string;
  active: boolean;
  shape: { width: number; height: number } | null;
}

/** What the size part shows for the value it holds. (components.js: P.size.create, the chips and sync()) */
export interface SizeView {
  /** Chips are drawn (there are ratios or a custom size). */
  hasRatios: boolean;
  chips: SizeChip[];
  custom: { min: unknown; max: unknown; step: unknown } | null;
  /** The width / height row is shown. */
  showCustom: boolean;
  /** The megapixel select is shown (the spec has steps, and 自定义 is not taken). */
  showMp: boolean;
  mpLabel: unknown;
  /** The megapixel select's entries: [String(value), label]. */
  mpOptions: [string, unknown][];
  mpValue: string;
  /** The line under the part. */
  out: unknown;
}

/** (components.js: P.size.create: chips, sync) */
export function sizeView(spec: PageInput, cur: Rec): SizeView {
  const aspects = sizeAspects(spec);
  const custom = sizeCustom(spec);
  const mps = sizeMps(spec);
  const keys = aspects.concat(custom ? ['custom'] : []);
  const chips: SizeChip[] = keys.map((key) => {
    const ar = parseAspect(key);
    let shape: SizeChip['shape'] = null;
    if (ar) {
      const s = 18 / Math.max(ar[0], ar[1]);
      shape = { width: Math.max(6, Math.round(ar[0] * s)), height: Math.max(6, Math.round(ar[1] * s)) };
    }
    return { key, label: key === 'custom' ? '自定义' : key, active: key === cur.aspect, shape };
  });
  const isCustom = cur.aspect === 'custom' && !!custom;
  let out: unknown;
  if (aspects.length || custom) {
    const [w, hh] = sizeOf(spec, cur);
    out = `输出 ${w} × ${hh}`;
  } else {
    out = nz(spec.fit_note, '按原图的比例缩放到这个大小');
  }
  return {
    hasRatios: !!(aspects.length || custom),
    chips: aspects.length || custom ? chips : [],
    custom,
    showCustom: isCustom,
    showMp: mps.length > 0 && !isCustom,
    mpLabel: nz(spec.mp_label, '清晰度'),
    mpOptions: mps.map((m) => [String(m.value), nz(m.label, `${m.value} MP`)]),
    mpValue: String(cur.mp),
    out,
  };
}

/** The value after a ratio chip is pressed: 自定义 starts from the size computed now. (components.js: P.size.create, the chip's click) */
export function sizePick(spec: PageInput, cur: SizeValue, key: string): SizeValue {
  const next = { ...cur };
  if (key === 'custom' && next.aspect !== 'custom') [next.width, next.height] = sizeOf(spec, next as unknown as Rec);
  next.aspect = key;
  return next;
}

/**
 * The value after a custom width or height is typed (not yet settled): a text that is no number changes nothing (null).
 * (components.js: P.size.create, the field's input handler)
 */
export function sizeEditSide(spec: PageInput, cur: SizeValue, side: 'width' | 'height', text: string): SizeValue | null {
  const custom = sizeCustom(spec);
  if (!custom) return null;
  const v = parseFloat(text);
  if (!Number.isFinite(v)) return null;
  return { ...cur, [side]: clampNum(v, custom.min, custom.max, cur[side]) };
}

/**
 * The value, and the text the field shows, after a custom width or height is left: held to the limits, snapped by sizeOf.
 * A size that is no finite number (a spec with `snap: 0`) leaves the field empty and the value 0, as the number field did.
 * (components.js: P.size.create, the field's change handler)
 */
export function sizeSettleSide(spec: PageInput, cur: SizeValue, side: 'width' | 'height', text: string): { cur: SizeValue; text: string } | null {
  const custom = sizeCustom(spec);
  if (!custom) return null;
  const next: SizeValue = { ...cur, [side]: clampNum(parseFloat(text), custom.min, custom.max, cur[side]) as number };
  const px = sizeOf(spec, { ...next, aspect: 'custom' } as unknown as Rec)[side === 'width' ? 0 : 1];
  // the old part wrote the pixels to a number field and read them back: a number field keeps no 'NaN' (it holds '', which reads as 0)
  const shown = Number.isFinite(px) ? String(px) : '';
  next[side] = Number(shown);
  return { cur: next, text: shown };
}

// ---------------------------------------------------------------- images, audio

const cleanFiles = (spec: PageInput, v: unknown): unknown[] => {
  const max = nz(spec.max, 1) as number;
  return (Array.isArray(v) ? v : []).filter((it) => isObj(it) && (typeof it.name === 'string' || it.file)).slice(0, max);
};

/** The pictures held: objects with a name or a file, cut to `max` (1). (components.js: cleanImages) */
export const cleanImages = (spec: PageInput, v: unknown): unknown[] => cleanFiles(spec, v);

/** The sounds held, the same. (components.js: cleanAudio) */
export const cleanAudio = (spec: PageInput, v: unknown): unknown[] => cleanFiles(spec, v);

export const images: InputType = { clean: (spec, v) => cleanImages(spec, v), resolve: (spec, v) => cleanImages(spec, v) };
export const audio: InputType = { clean: (spec, v) => cleanAudio(spec, v), resolve: (spec, v) => cleanAudio(spec, v) };

/** What the form keeps of the pictures: the ones the service has a name for. (components.js: P.images.persist) */
export const persistImages = (items: unknown): unknown[] =>
  ((items || []) as Rec[]).filter((it) => it && it.name).map((it) => (it.lib ? { name: it.name, lib: it.lib, mtime: it.mtime } : { name: it.name }));

/** What the form keeps of the sounds: the ones the service has a name for. (components.js: P.audio.persist) */
export const persistAudio = (items: unknown): unknown[] =>
  ((items || []) as Rec[])
    .filter((it) => it && it.name && !it.uploading)
    .map((it) => (it.lib
      ? { name: it.name, lib: it.lib, mtime: it.mtime, ...(it.title ? { title: it.title } : {}), ...(it.text ? { text: it.text } : {}) }
      : { name: it.name }));

// ---------------------------------------------------------------- loras

/** The 额外模型 entry of a LoRA file (`info:` names the setting), or null. (components.js: loraInfo) */
export const loraInfo = (spec: PageInput, page: PageView, name: string): Rec | null => {
  const list = spec.info && page.setting ? page.setting(spec.info as string) : null;
  return (Array.isArray(list) && name && (list as Rec[]).find((x) => x.filename === name || name.endsWith(`/${x.filename as string}`))) || null;
};

/** A model's name from 额外模型 up to its first " | " or " · ". (components.js: loraShort) */
export const loraShort = (info: Rec | null): string => (info ? ((info.name || '') as string).split(/\s[|·]\s/)[0]!.trim() : '');

/** The name a row shows for a file: `<short name> · <file>` when the settings know it. (components.js: loraLabel) */
export const loraLabel = (spec: PageInput, page: PageView, name: string): string => {
  const short = loraShort(loraInfo(spec, page, name));
  return short ? `${short} · ${name}` : name;
};

/** The files the rows may choose: the machine's list when read, else the settings' models. (components.js: loraNames) */
export function loraNames(spec: PageInput, page: PageView): string[] {
  const opt = spec.options as Rec | undefined;
  const { choices } = dynamicChoices({ ...spec, options: opt && opt.list ? opt : { list: '' } }, page);
  return choices;
}

/** Whether the machine's list is read (a missing file is only called missing then). (components.js: loraKnown) */
export const loraKnown = (spec: PageInput, page: PageView): boolean => {
  const opt = spec.options as Rec | undefined;
  return !!(opt && opt.list && page.list && Array.isArray(page.list(opt.list as string)));
};

/** The strength's limits, step and default, and the most rows. (components.js: P.loras.create, the first lines) */
export function loraView(spec: PageInput): { min: unknown; max: unknown; step: unknown; default: unknown; rows: unknown } {
  const st = isObj(spec.strength) ? spec.strength : {};
  return { min: nz(st.min, -4), max: nz(st.max, 4), step: nz(st.step, 0.05), default: nz(st.default, 1), rows: nz(spec.max, 4) };
}

function lorasClean(spec: PageInput, v: unknown): { name: string; strength: number }[] {
  const st = isObj(spec.strength) ? spec.strength : {};
  const lo = nz(st.min, -4);
  const hi = nz(st.max, 4);
  const d = nz(st.default, 1);
  return (Array.isArray(v) ? v : [])
    .filter((l): l is Rec => isObj(l) && typeof l.name === 'string')
    .slice(0, nz(spec.max, 4) as number)
    .map((l) => ({ name: l.name as string, strength: clampNum(l.strength, lo, hi, d) as number }));
}

export const loras: InputType = {
  clean: (spec, v) => lorasClean(spec, v),
  resolve: (spec, v) => lorasClean(spec, v).filter((l) => l.name),
};

/**
 * What one row's select offers and holds: the list, the row's own file first when the list lacks it, a file the read
 * list lacks marked 「机器上没有」; an empty name takes the first entry. (components.js: P.loras.create, render())
 */
export function loraRowView(spec: PageInput, page: PageView, name: string): { options: { value: string; label: string }[]; value: string } {
  const names = loraNames(spec, page);
  const known = loraKnown(spec, page);
  const opts = names.slice();
  if (name && !opts.includes(name)) opts.unshift(name);
  const options = opts.map((n) => ({
    value: n,
    label: known && !names.includes(n) ? `${loraLabel(spec, page, n)}（机器上没有）` : loraLabel(spec, page, n),
  }));
  return { options, value: !name && opts.length ? (opts[0] as string) : name };
}

/** The row 添加 LoRA appends: the first file no row has, else the first, else none. (components.js: P.loras.create, the add button) */
export function loraNewRow(spec: PageInput, page: PageView, rows: { name: string }[]): { name: string; strength: unknown } {
  const names = loraNames(spec, page);
  const unused = names.find((n) => !rows.some((l) => l.name === n));
  return { name: unused || names[0] || '', strength: loraView(spec).default };
}

/** The add button is off: nothing to choose from, or the rows are full. (components.js: P.loras.create, render()) */
export function loraAddDisabled(spec: PageInput, page: PageView, rows: unknown[]): boolean {
  return !loraNames(spec, page).length || rows.length >= (loraView(spec).rows as number);
}

/** The line of an empty list of rows: `empty` when there are files, else `empty_none` with the plugin's name. (components.js: P.loras.create, render()) */
export function loraEmptyText(spec: PageInput, page: PageView, pluginName: string): unknown {
  const names = loraNames(spec, page);
  const none = (nz(spec.empty_none, '机器上还没有 LoRA：可以在「插件」页「{plugin}」的设置里添加额外模型。') as string).replace('{plugin}', pluginName);
  return names.length ? nz(spec.empty, '没有用 LoRA。') : none;
}

/**
 * The trigger words of the chosen LoRAs, for the prompt box that `triggers.into` names: each LoRA's words in the rows'
 * order, a word only once, with the labels `triggers.show` gives them; null when the spec names no box.
 * (components.js: P.loras.create, pushTriggers)
 */
export function loraTriggers(
  spec: PageInput,
  page: PageView,
  rows: { name: string }[],
): { into: unknown; title: unknown; lead: unknown; groups: { name: string; words: { word: string; label: string }[] }[] } | null {
  const trig = spec.triggers as Rec | undefined;
  if (!trig || !trig.into) return null;
  const show = ((trig.show || []) as Rec[])
    .map((r) => {
      try {
        return [new RegExp(r.match as string, 'g'), nz(r.as, nz(r.as_, r.replace || ''))] as [RegExp, string];
      } catch {
        return null;
      }
    })
    .filter((x): x is [RegExp, string] => !!x);
  const label = (w: string): string => show.reduce((s, [re, as]) => s.replace(re, as), w);
  const seen = new Set<string>();
  const groups: { name: string; words: { word: string; label: string }[] }[] = [];
  rows.forEach((l) => {
    const info = loraInfo(spec, page, l.name);
    const words: { word: string; label: string }[] = [];
    (((info && info.trained_words) || []) as string[]).forEach((w) => {
      if (seen.has(w)) return;
      seen.add(w);
      words.push({ word: w, label: label(w) });
    });
    if (words.length) groups.push({ name: loraShort(info) || l.name, words });
  });
  return { into: trig.into, title: nz(trig.title, '点一下加进提示词，再点一下去掉'), lead: nz(trig.lead, ''), groups };
}

// ---------------------------------------------------------------- note

/** A note holds nothing. (components.js: P.note) */
export const note: InputType = { clean: () => undefined, resolve: () => undefined };
