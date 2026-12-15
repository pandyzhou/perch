// What every input type's clean / resolve shares: the type defaults, defaultValue, `${NAME}` references, the machine's
// env, and the dynamic select's choices. Ported from static/components.js (TYPE_DEFAULT, defaultValue, resolveRef, envOf,
// isDynamic, dynamicChoices, followFile). They live here, and values.ts re-exports them, so that inputs.ts (which values.ts
// registers) can use them without an import cycle.
import type { PageInput, PageView, Rec } from './types';
import { clone, isObj } from './util';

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
export const envOf = (page: PageView): unknown => {
  const m = (page.machine && page.machine()) as Rec | null | undefined;
  return (m && m.env) || null;
};

/** A select whose options are a machine-read list (`options: {list: ...}`). (components.js: isDynamic) */
export const isDynamic = (spec: PageInput): boolean => isObj(spec.options) && !!spec.options.list;

/** The files a dynamic select offers: [] while the list is unknown (known: false). (components.js: dynamicChoices) */
export function dynamicChoices(spec: PageInput, page: PageView): { choices: string[]; known: boolean } {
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
export const followFile = (spec: PageInput, page: PageView): string => (spec.follow ? resolveRef(spec.follow, envOf(page)) : '');
