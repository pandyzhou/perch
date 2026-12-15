// The values of a form: the type defaults, clean and resolve of the five ported input types, loadForm.
// Ported from static/components.js (nz, clampNum, TYPE_DEFAULT, clone, defaultValue, resolveRef, envOf, the
// text / textarea / number / toggle / select parts' clean and resolve, PageParts.clean / PageParts.resolve) and from
// static/pagegen.js (loadForm). See index.ts for which types are ported.
import { modeInputs, modeView } from './spec';
import type { InputType, PageInput, PageView, Rec, SpecLike } from './types';
import { clampNum, clone, isObj, nz } from './util';

/** The value of an input of each type when neither the mode nor the input has a default. (components.js: TYPE_DEFAULT) */
export const TYPE_DEFAULT: Rec = {
  text: '', textarea: '', number: 0, count: 1, toggle: false, select: '', seed: { value: 0, random: true },
  size: { aspect: '1:1', mp: 1, width: 1024, height: 1024 }, images: [], audio: [], loras: [],
};

/** The default of an input: the mode's, else the input's own, else the type's. (components.js: defaultValue) */
export function defaultValue(spec: PageInput, page?: PageView | null): unknown {
  let d: unknown = page && page.defaultOf ? page.defaultOf(spec.id as string) : undefined;
  if (d === undefined || d === null) d = spec.default;
  if (d === undefined || d === null) d = TYPE_DEFAULT[spec.type as string];
  return clone(d);
}

/** `${NAME}` references of a spec, with the deployed env; '' while a name is unknown. (components.js: resolveRef) */
export function resolveRef(text: unknown, env: unknown): string {
  if (typeof text !== 'string') return '';
  let ok = true;
  const out = text.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, n: string) => {
    const v = env && (env as Rec)[n];
    if (v == null || v === '') {
      ok = false;
      return '';
    }
    return String(v);
  });
  return ok ? out : '';
}

/** The selected machine's env, or null. (components.js: envOf) */
const envOf = (page: PageView): unknown => {
  const m = (page.machine && page.machine()) as Rec | null | undefined;
  return (m && m.env) || null;
};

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

/** A select whose options are a machine-read list (`options: {list: ...}`). (components.js: isDynamic) */
const isDynamic = (spec: PageInput): boolean => isObj(spec.options) && !!spec.options.list;

/** The files a dynamic select offers: [] while the list is unknown (known: false). (components.js: dynamicChoices) */
function dynamicChoices(spec: PageInput, page: PageView): { choices: string[]; known: boolean } {
  const o = spec.options as Rec;
  const files = page.list ? page.list(o.list as string) : null;
  const known = Array.isArray(files);
  let choices: string[] = known ? (files as string[]).slice() : [];
  if (!known && o.before_machine && page.setting) {
    const bm = o.before_machine as Rec;
    const s = page.setting(bm.setting as string);
    if (Array.isArray(s)) {
      choices = (s as Rec[]).filter((x) => !bm.folder || x.folder === bm.folder).map((x) => x.filename as string);
    }
  }
  const env = envOf(page);
  const ex = ((o.exclude || []) as unknown[]).map((e) => resolveRef(e, env)).filter(Boolean);
  choices = choices.filter((f) => !ex.includes(f));
  if (o.match) {
    const matcher = ((): RegExp | null => {
      try {
        return new RegExp(o.match as string, 'i');
      } catch {
        return null;
      }
    })();
    const hit = matcher ? choices.filter((f) => matcher.test(f)) : choices;
    if (hit.length) choices = hit; // none matches: all of them
  }
  return { choices, known };
}

/** The file the deployment follows ('' while it is unknown). (components.js: followFile) */
const followFile = (spec: PageInput, page: PageView): string => (spec.follow ? resolveRef(spec.follow, envOf(page)) : '');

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
]);

/**
 * Teach clean and resolve another input type (the ones of seed, size, images, audio, loras ... are ported with the parts
 * that need them). Replaces an entry of the same name.
 */
export function registerInputType(type: string, impl: InputType): void {
  TYPES.set(type, impl);
}

/** Whether clean and resolve know this type (the five ported ones, and what registerInputType added). */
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
