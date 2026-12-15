// The state of a form: what is stored, what the legacy page's state becomes, what build.js gets, whether a required input
// is empty, and 复用参数. Ported from static/pagegen.js, "// ---------- form state ----------" and "what build.js gets"
// (persistForm, migrateForms, migrateJobs, resolveValues, isEmpty, requiredFailure, reuseForm). loadForm is in values.ts.
import { resolveRef } from './base';
import { persistAudio, persistImages, sizeOf } from './inputs';
import { whenHolds } from './layout';
import { FILE_INPUTS, randomSeed } from './pages';
import { modeInputs, modeOf, modeView } from './spec';
import type { PageInput, PageView, Rec, SpecLike } from './types';
import { clone, isObj } from './util';
import { clean, loadForm, resolve } from './values';

/** What is stored of a form: file inputs keep only what the service has a name for. (pagegen.js: persistForm) */
export function persistForm(spec: SpecLike, form: unknown): Rec {
  const inputs = (spec.inputs || []) as PageInput[];
  const files = new Set(inputs.filter((i) => i.id && FILE_INPUTS.includes(i.type as string)).map((i) => i.id));
  const out: Rec = {};
  const f = (form || {}) as Rec;
  Object.keys(f).forEach((k) => {
    const v = f[k];
    if (v === undefined) return;
    out[k] = files.has(k) ? ((inputs.find((i) => i.id === k) || {}).type === 'audio' ? persistAudio(v) : persistImages(v)) : v;
  });
  return out;
}

/** The forms of a page as the panel keeps them (localStorage): `{v: 1, mode, forms: {<mode id>: <form>}}`. */
export interface StoredForms {
  v: number;
  mode: unknown;
  forms: Record<string, Rec>;
}

/** Taking the legacy page over, localStorage part: the legacy page's {mode, forms, inputs} → {v, mode, forms}. (pagegen.js: migrateForms) */
export function migrateForms(spec: SpecLike, old: unknown): StoredForms {
  const o: Rec = isObj(old) ? old : {};
  const pick = (src: Rec, keys: string[]): Rec => {
    const r: Rec = {};
    keys.forEach((k) => {
      if (src[k] !== undefined) r[k] = clone(src[k]);
    });
    return r;
  };
  const modes = spec.modes as Rec[];
  const out: StoredForms = { v: 1, mode: modeOf(spec, o.mode) ? o.mode : modes[0] ? modes[0].id : '', forms: {} };
  modes.forEach((m) => {
    const f = isObj(o.forms) ? o.forms[m.id as string] : null;
    const ins = modeInputs(spec, m.id);
    const form: Rec = {};
    if (isObj(f)) {
      // the legacy keys are the input ids
      ins.forEach((i) => {
        if (f[i.id as string] !== undefined) form[i.id as string] = clone(f[i.id as string]);
      });
      const size = ins.find((i) => i.type === 'size');
      const sz = pick(f, ['aspect', 'mp', 'width', 'height']);
      if (size && Object.keys(sz).length) form[size.id as string] = sz;
      const seed = ins.find((i) => i.type === 'seed');
      const sd = pick({ value: f.seed, random: f.seedRandom }, ['value', 'random']);
      if (seed && Object.keys(sd).length) form[seed.id as string] = sd;
    }
    const files = ins.find((i) => i.type === 'images');
    const names = isObj(o.inputs) ? o.inputs[m.id as string] : null;
    if (files && Array.isArray(names)) {
      form[files.id as string] = names
        .filter((n) => typeof n === 'string' && n)
        .slice(0, (files.max || 1) as number)
        .map((name) => ({ name }));
    }
    out.forms[m.id as string] = form;
  });
  return out;
}

/** Taking the legacy page over, sessionStorage part: the legacy page's jobs → the runner's job records. (pagegen.js: migrateJobs) */
export function migrateJobs(spec: SpecLike, list: unknown): Rec[] {
  const text = ((spec.outputs || []) as Rec[]).find((o) => o.type === 'text');
  return (Array.isArray(list) ? list : [])
    .filter((j): j is Rec => isObj(j) && typeof j.id === 'string' && !!j.id && typeof j.machine === 'string' && !!j.machine)
    .map((j) => {
      const { params, images, text: t, ...rest } = j;
      const meta: Rec = isObj(params) ? params : {};
      return {
        ...rest,
        mode: meta.mode,
        meta,
        files: (Array.isArray(images) ? images : []).filter((im): im is Rec => isObj(im) && typeof im.filename === 'string').map((im) => ({ kind: 'image', ...im })),
        texts: t && text ? { [text.id as string]: String(t) } : {},
      };
    });
}

/** The options of resolveValues: the job's number, a dry run, and the source of a random seed. */
export interface ResolveOptions {
  index?: number;
  /** A dry run (the editor's 试运行): a random seed stays the form's number. */
  dry?: boolean;
  /** The old option: a function of the job's number that gives its seed. */
  randomSeed?: (index: number) => number;
  /** Instead of Math.random, for a test. */
  random?: () => number;
}

/**
 * The values of one job. A random seed is drawn per job (dry runs use the form's number), a fixed one is seed + index;
 * file inputs become the names the service knows, a file not uploaded yet `(待上传 n)`. (pagegen.js: resolveValues)
 */
export function resolveValues(spec: SpecLike, modeId: unknown, form: unknown, src?: PageView | null, opt?: ResolveOptions): Rec {
  const o = opt || {};
  const index = o.index || 0;
  const view = modeView(spec, modeId, src);
  const out: Rec = {};
  modeInputs(spec, modeId).forEach((i) => {
    const raw = form ? (form as Rec)[i.id as string] : undefined;
    let v: unknown = resolve(i, raw === null ? undefined : raw, view);
    if (i.type === 'seed') {
      const sd = v as { value: number; random: boolean };
      v = sd.random && !o.dry ? (o.randomSeed ? o.randomSeed(index) : randomSeed(o.random)) : sd.value + index;
    } else if (FILE_INPUTS.includes(i.type as string)) {
      let waiting = 0;
      v = (Array.isArray(v) ? v : []).map((it: Rec | null) => {
        // a sound's 参考文本 goes along, so build.js can send it (plugins/tts: voice_text); everything else stays a name
        if (it && typeof it.name === 'string' && it.name) return i.type === 'audio' && it.text ? { name: it.name, text: it.text } : it.name;
        waiting += 1;
        return `(待上传 ${waiting})`;
      });
    }
    out[i.id as string] = v;
  });
  return out;
}

/** Whether a required input counts as empty: as the parts judge it (spaces only are empty). (pagegen.js: isEmpty) */
export function isEmpty(input: PageInput, v: unknown): boolean {
  if (input.type === 'text' || input.type === 'textarea') return !String(v == null ? '' : v).trim();
  if (FILE_INPUTS.includes(input.type as string) || input.type === 'loras') return !(Array.isArray(v) && v.length);
  if (input.type === 'number' || input.type === 'count') return v == null || v === '';
  return false;
}

/** The first required input left empty (or `pattern` failed), the prompt input first; shown inputs only. (pagegen.js: requiredFailure) */
export function requiredFailure(spec: SpecLike, modeId: unknown, form: unknown, src?: PageView | null): { input: unknown; message: string } | null {
  const view = modeView(spec, modeId, src);
  const ins = modeInputs(spec, modeId);
  const value = (i: PageInput): unknown => clean(i, form ? (form as Rec)[i.id as string] : undefined, view);
  const valueOf = (id: string): unknown => {
    const i = ins.find((x) => x.id === id);
    return i ? value(i) : undefined;
  };
  const shown = ins.filter((i) => whenHolds(i.when, valueOf));
  const order = shown.filter((i) => i.prompt === true).concat(shown.filter((i) => i.prompt !== true));
  for (const i of order) {
    const v = value(i);
    const label = i.label || i.id;
    if (i.required && isEmpty(i, v)) return { input: i.id, message: typeof i.required === 'string' ? i.required : `请填写「${String(label)}」` };
    if (i.pattern && typeof v === 'string' && v.trim()) {
      let ok = true;
      try {
        ok = new RegExp(i.pattern as string).test(v);
      } catch {
        // a pattern that does not compile passes
      }
      if (!ok) return { input: i.id, message: (i.pattern_message as string) || `「${String(label)}」的格式不对` };
    }
  }
  return null;
}

/**
 * The first shown sound input that still has a file on its way up, the prompt input first. (components.js: P.audio's validate; its
 * form's validate() ran it, which the old doSubmit never called)
 */
export function uploadingFailure(spec: SpecLike, modeId: unknown, form: unknown, src?: PageView | null): { input: unknown; message: string } | null {
  const view = modeView(spec, modeId, src);
  const ins = modeInputs(spec, modeId);
  const value = (i: PageInput): unknown => clean(i, form ? (form as Rec)[i.id as string] : undefined, view);
  const valueOf = (id: string): unknown => {
    const i = ins.find((x) => x.id === id);
    return i ? value(i) : undefined;
  };
  const shown = ins.filter((i) => whenHolds(i.when, valueOf));
  const order = shown.filter((i) => i.prompt === true).concat(shown.filter((i) => i.prompt !== true));
  for (const i of order) {
    const raw = form ? (form as Rec)[i.id as string] : undefined;
    // the raw items: the cleaned list leaves out a file that has no name yet
    if (i.type === 'audio' && Array.isArray(raw) && raw.some((it) => isObj(it) && it.uploading)) return { input: i.id, message: '声音还在上传，稍等一下' };
  }
  return null;
}

/**
 * 复用参数, steps 2-6: fromParams()'s {mode, values} over the current form of that mode (on top of its defaults);
 * followed files and retired ones back to follow; the seed fixed, the count 1; a known ratio kept only when it gives the
 * same size, else a custom size; pictures cut to max. (pagegen.js: reuseForm)
 */
export function reuseForm(spec: SpecLike, modeId: unknown, current: unknown, fp: unknown, src?: PageView | null): Rec {
  const view = modeView(spec, modeId, src);
  const m = (view.machine as () => unknown)() as Rec | null;
  const env = (m && m.env) || null;
  const ins = modeInputs(spec, modeId);
  const f = loadForm(spec, modeId, current, src);
  const pv: Rec = fp && isObj(fp) && isObj(fp.values) ? fp.values : {};
  const typeOf = (k: string): unknown => (ins.find((i) => i.id === k) || {}).type;
  Object.keys(pv).forEach((k) => {
    if (typeOf(k) !== 'size') f[k] = clone(pv[k]);
  });
  ins.forEach((i) => {
    const id = i.id as string;
    if (i.type === 'select' && i.follow) {
      const file = resolveRef(i.follow, env);
      if (f[id] && ((file && f[id] === file) || ((i.retired || []) as string[]).includes(f[id] as string))) f[id] = '';
    } else if (i.type === 'seed') {
      const s: Rec = isObj(pv[id]) ? pv[id] : isObj(f[id]) ? (f[id] as Rec) : {};
      f[id] = { value: s.value, random: false };
    } else if (i.type === 'count') {
      f[id] = 1;
    } else if (i.type === 'size' && isObj(pv[id])) {
      const ps = pv[id];
      const cur: Rec = isObj(f[id]) ? (f[id] as Rec) : {};
      if (ps.aspect !== undefined) {
        const known = Array.isArray(i.aspects) && i.aspects.includes(ps.aspect);
        const calc = known ? sizeOf(i, { aspect: ps.aspect, mp: ps.mp }) : null;
        // a kept ratio keeps the current width and height: they only seed 「自定义」
        f[id] = known && (calc as number[])[0] === ps.width && (calc as number[])[1] === ps.height
          ? { ...cur, aspect: ps.aspect, mp: ps.mp }
          : { ...cur, aspect: 'custom', mp: ps.mp, width: ps.width, height: ps.height };
      } else if (ps.mp !== undefined) {
        f[id] = { ...cur, mp: ps.mp };
      }
    }
    if (FILE_INPUTS.includes(i.type as string) && Array.isArray(f[id])) f[id] = (f[id] as unknown[]).slice(0, (i.max || 1) as number);
  });
  return f;
}
