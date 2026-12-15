// What the form parts of the text-like inputs decide, as pure functions: the options a select offers and the value it
// holds, and the `required` / `pattern` check of every part. Ported from static/components.js (nameEntry, setOptions' input,
// staticOptions, selectOptions, the fill() and change handler of P.select.create, and finish().validate with the last argument
// each part gives it).
import { defaultValue, dynamicChoices, followFile, isDynamic } from './values';
import type { PageInput, PageView, Rec } from './types';
import { isObj, nz } from './util';

/** One entry of a select's list: [value, label, description]. The description is '' when there is none. */
export type SelectOption = [value: string, label: string, desc: string];

/**
 * A file's short name: the spec's `names` entry (an array [short, description] or an object), else the file name.
 * (components.js: nameEntry)
 */
export function nameEntry(spec: PageInput, file: string): [string, string] {
  const names = spec.names as Rec | undefined | null;
  const x: unknown = names && names[file];
  if (Array.isArray(x)) return [(x[0] || file) as string, (x[1] || '') as string];
  if (isObj(x)) return [(x.name || x.short || x.label || file) as string, (x.desc || x.help || x.description || '') as string];
  return [file || '-', ''];
}

/** The options a select writes out itself (`options: [...]`). (components.js: staticOptions) */
export function staticOptions(spec: PageInput): { value: string; label: string; help: string }[] {
  const o = Array.isArray(spec.options) ? (spec.options as unknown[]) : [];
  return o.map((x) => (isObj(x)
    ? { value: String(x.value), label: nz(x.label, String(x.value)) as string, help: nz(x.help, '') as string }
    : { value: String(x), label: String(x), help: '' }));
}

/**
 * What a select offers when it holds `cur`: the entry that follows the deployment, the machine's files (or the written options),
 * and the value held when the list has not got it. (components.js: selectOptions)
 */
export function selectOptions(spec: PageInput, page: PageView, cur: string): SelectOption[] {
  const out: SelectOption[] = [];
  const dyn = isDynamic(spec);
  const def = defaultValue(spec, page);
  const mark = spec.mark_default != null ? !!spec.mark_default : (!dyn && !spec.follow);
  if (spec.follow) {
    const file = followFile(spec, page);
    const m = (page.machine && page.machine()) as Rec | null | undefined;
    const name = m && m.variant_name;
    out.push(['', `跟随部署设置${file ? `（${nameEntry(spec, file)[0]}）` : ''}`, name ? `这台机器部署时选的是「${String(name)}」` : '']);
  }
  if (dyn) {
    const { choices, known } = dynamicChoices(spec, page);
    choices.forEach((f) => {
      const [short, desc] = nameEntry(spec, f);
      out.push([f, short, desc]);
    });
    if (cur && !choices.includes(cur)) {
      // before the list is read nothing is marked missing (the 1.26 bug)
      out.push([cur, known ? `${nameEntry(spec, cur)[0]}（机器上没有）` : nameEntry(spec, cur)[0], known ? '这台机器上没有这个文件' : '']);
    }
  } else {
    let stat = staticOptions(spec);
    if (spec.available && page.list) {
      const have = page.list(spec.available as string);
      if (Array.isArray(have) && have.length) stat = stat.filter((x) => have.includes(x.value));
    }
    stat.forEach((x) => out.push([x.value, mark && x.value === def ? `${x.label}（默认）` : x.label, x.help]));
    if (spec.keep_unknown !== false && cur && !stat.some((x) => x.value === cur)) {
      out.unshift([cur, `${cur}（之前选的）`, '不在这个列表里，换成别的以后不再显示']);
    }
  }
  return out;
}

/** What a select shows and holds for a value. */
export interface SelectView {
  options: SelectOption[];
  /**
   * The value the select holds: `cur`, except that a list without a `follow` entry which has no place for it gives the first entry's
   * (the old fill(): "a value the list cannot hold: the first one shows, so it is the value").
   */
  value: string;
  /** The value of the entry that is shown selected: `value`, or the first entry's when the list has no place for it ('' for a list with no entry; a list with a `follow` entry keeps `value`). */
  shown: string;
}

/** The list and the value of a select that holds `cur` (already cleaned). The first draw of the old part: fill(). */
export function selectView(spec: PageInput, page: PageView, cur: string): SelectView {
  const options = selectOptions(spec, page, cur);
  const first = options[0]?.[0];
  const has = options.some((o) => o[0] === cur);
  return { options, value: !spec.follow && first !== undefined && !has ? first : cur, shown: has ? cur : (first ?? '') };
}

/**
 * The message of a failed `required` / `pattern` of an input holding `value` (what the part's read() gives), '' when it passes.
 * (components.js: finish().validate; what is empty depends on the type: a text or textarea of blanks, a number, toggle, select and note never,
 * the other types '' or nothing.)
 */
export function validateInput(spec: PageInput, value: unknown): string {
  const t = spec.type;
  if (t === 'note') return '';
  const empty = t === 'text' || t === 'textarea' ? !String(value).trim()
    : t === 'number' || t === 'toggle' || t === 'select' ? false
      : value == null || value === '';
  const label = (spec.label || spec.id) as string;
  if (spec.required && empty) return typeof spec.required === 'string' ? spec.required : `请填写「${label}」`;
  if (spec.pattern && typeof value === 'string' && value.trim() && !new RegExp(spec.pattern as string).test(value)) {
    return (spec.pattern_message as string) || `「${label}」的格式不对`;
  }
  return '';
}
