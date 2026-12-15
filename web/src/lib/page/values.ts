// The values of a form: the type defaults, clean and resolve of every input type, loadForm.
// Ported from static/components.js (nz, clampNum, TYPE_DEFAULT, clone, defaultValue, resolveRef, envOf, the
// text / textarea / number / toggle / select parts' clean and resolve, PageParts.clean / PageParts.resolve) and from
// static/pagegen.js (loadForm). The count / seed / size / images / audio / loras / note types are in inputs.ts and
// registered in the table below; see index.ts.
import { TYPE_DEFAULT, defaultValue, dynamicChoices, followFile, isDynamic, resolveRef } from './base';
import { audio, images, loras, note, seed, size } from './inputs';
import { modeInputs, modeView } from './spec';
import type { InputType, PageInput, PageView, Rec, SpecLike } from './types';
import { clampNum, clone, isObj, nz } from './util';

export { TYPE_DEFAULT, defaultValue, resolveRef, isDynamic, dynamicChoices, followFile };

// ---------------------------------------------------------------- text, textarea

const textClean = (spec: PageInput, v: unknown, page: PageView): string => {
  let s = typeof v === 'string' ? v : v == null ? String(defaultValue(spec, page) || '') : String(v);
  // maxlength may be anything the yaml says: String.slice coerces it, as before
  if (spec.maxlength) s = s.slice(0, spec.maxlength as number);
  return s;
};

const text: InputType = {
  clean: textClean,
  resolve(spec, v, page) {
    const s = textClean(spec, v, page).trim();
    return spec.empty === 'default' && !s ? defaultValue(spec, page) : s;
  },
};

const textarea: InputType = {
  clean: textClean,
  resolve: textClean,
};

// ---------------------------------------------------------------- number (count shares the code in components.js)

/** The range and step of a number input; a count has lo 1 and hi `max` (8). (components.js: numberBounds) */
function numberBounds(spec: PageInput): { lo: unknown; hi: unknown; step: unknown } {
  if (spec.type === 'count') return { lo: 1, hi: nz(spec.max, 8), step: 1 };
  return { lo: nz(spec.min, -Infinity), hi: nz(spec.max, Infinity), step: spec.step };
}

/** A number held in its range, rounded to an integer step; unparsable → the default (held in the range too). (components.js: cleanNumber) */
export function cleanNumber(spec: PageInput, v: unknown, page: PageView): number {
  const { lo, hi, step } = numberBounds(spec);
  const d = defaultValue(spec, page);
  let n = clampNum(v, lo, hi, clampNum(d, lo, hi, Number.isFinite(lo) ? lo : 0)) as number;
  if (step != null && Number.isInteger(step) && (step as number) > 0) n = Math.round(n / (step as number)) * (step as number);
  return n;
}

const number: InputType = { clean: cleanNumber, resolve: cleanNumber };

// ---------------------------------------------------------------- toggle

const toggleClean = (spec: PageInput, v: unknown, page: PageView): boolean => (v == null ? !!defaultValue(spec, page) : !!v);

const toggle: InputType = { clean: toggleClean, resolve: toggleClean };

// ---------------------------------------------------------------- select

const selectClean = (spec: PageInput, v: unknown, page: PageView): string => {
  let s: unknown = v == null ? defaultValue(spec, page) : String(v);
  if (typeof s !== 'string') s = '';
  // `retired` is a list; a string there is searched for the value as a substring, as it was
  if (spec.follow && ((spec.retired || []) as string[]).includes(s as string)) s = '';
  return s as string;
};

const select: InputType = {
  clean: selectClean,
  /** What build.js gets: with `follow`, '' becomes the deployed file, or the first offered one when that file is not there. */
  resolve(spec, v, page) {
    const s = selectClean(spec, v, page);
    if (s || !spec.follow) return s;
    const file = followFile(spec, page);
    if (isDynamic(spec)) {
      const { choices, known } = dynamicChoices(spec, page);
      if (known && choices.length && (!file || !choices.includes(file))) return choices[0];
    }
    return file;
  },
};

// ---------------------------------------------------------------- the table of types

const TYPES = new Map<unknown, InputType>([
  ['text', text],
  ['textarea', textarea],
  ['number', number],
  ['toggle', toggle],
  ['select', select],
  ['count', number], // the old P.count shares the number's clean and resolve
  ['seed', seed],
  ['size', size],
  ['images', images],
  ['audio', audio],
  ['loras', loras],
  ['note', note],
]);

/**
 * Teach clean and resolve another input type (every type of the old PageParts is in the table already; `image` and a
 * type nobody wrote are not). Replaces an entry of the same name.
 */
export function registerInputType(type: string, impl: InputType): void {
  TYPES.set(type, impl);
}

/** Whether clean and resolve know this type (the ones of the old PageParts, and what registerInputType added). */
export const isPortedType = (type: unknown): boolean => TYPES.has(type);

/**
 * A stored value → the value the form holds, by the input's type. A type that is not registered gives the stored value
 * as it is, or the default (defaultValue) when there is none. (components.js: PageParts.clean, which gave `v` back for
 * a type without a part, also when `v` was missing.)
 */
export function clean(spec: PageInput, v: unknown, page?: PageView | null): unknown {
  const t = TYPES.get(spec.type);
  // `page` goes on as it is (the old parts read it without a check; only defaultValue tolerates a missing one)
  if (t) return t.clean(spec, v, page as PageView);
  return v == null ? defaultValue(spec, page) : v;
}

/** The value as build.js gets it, by the input's type; undefined for a type that is not registered. (components.js: PageParts.resolve) */
export function resolve(spec: PageInput, v: unknown, page?: PageView | null): unknown {
  const t = TYPES.get(spec.type);
  return t ? t.resolve(spec, v, page as PageView) : undefined;
}

// ---------------------------------------------------------------- loadForm

/**
 * A mode's values on load: the saved value, else the mode's default, the input's, the type's; cleaned. Unknown keys
 * stay. (pagegen.js: loadForm)
 */
export function loadForm(spec: SpecLike, modeId: unknown, saved: unknown, src?: PageView | null): Rec {
  const view = modeView(spec, modeId, src);
  const out: Rec = isObj(saved) ? clone(saved) : {};
  modeInputs(spec, modeId).forEach((i) => {
    const v = isObj(saved) && saved[i.id as string] !== null ? clone(saved[i.id as string]) : undefined;
    out[i.id as string] = clean(i, v, view);
  });
  return out;
}
