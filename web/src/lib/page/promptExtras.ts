// What the two extras of a prompt's text area decide, as pure functions (no DOM): the 扩写 row (spec.expand) and the 触发词 picker
// (spec.prompt, fed by a `loras` input's `triggers`). Ported from static/components.js: expandBar, triggerPicker and the insert of
// P.textarea.create. The parts that draw them are pages/create/form/ExpandBar.tsx and TriggerPicker.tsx.
import type { ExpandChoices } from './types';

// ---------------------------------------------------------------- the model choice

/** The two models 扩写 can use: the machine's (build.js expand) and the outside one (the 设置 tab's). */
export type ExpandModel = 'machine' | 'external';

/** The models in the order of the list. */
export const EXPAND_MODELS: readonly ExpandModel[] = ['machine', 'external'];

/** What each model is, which is also what its entry says where the page does not know its name. */
export const EXPAND_WHAT: Readonly<Record<ExpandModel, string>> = { machine: '机器上的模型', external: '外部模型' };

/** What stands under the outside model's name while it is not set up. */
export const EXPAND_NOT_SET = '还没有配置：到「设置」里填';

/** The storage key of a plugin's choice. */
export const expandKey = (plugin: unknown): string => `cg-expand-model:${String(plugin)}`;

/** A stored choice: only one of the two names counts. */
export function savedModel(raw: unknown): ExpandModel | null {
  return raw === 'machine' || raw === 'external' ? raw : null;
}

/** The model shown at first: the stored one (also when it is not set up), else the outside one when it is, else the machine's. */
export function chosenModel(saved: unknown, choices: ExpandChoices): ExpandModel {
  return savedModel(saved) ?? (choices.external ? 'external' : 'machine');
}

/** Each model by its name where the page knows it, else by what it is. */
export function modelNames(choices: ExpandChoices): Record<ExpandModel, string> {
  return {
    machine: choices.machineName || EXPAND_WHAT.machine,
    external: choices.externalName || EXPAND_WHAT.external,
  };
}

/** One entry of the model list: the name, and under it what it is (or that it is not set up). */
export interface ModelEntry {
  value: ExpandModel;
  label: string;
  desc?: string;
}

/** The entries of the list. A model with a known name has what it is under it; the outside one without a setup says where to set it up. */
export function modelEntries(choices: ExpandChoices): ModelEntry[] {
  const names = modelNames(choices);
  const known: Record<ExpandModel, string> = { machine: choices.machineName || '', external: choices.externalName || '' };
  return EXPAND_MODELS.map((value): ModelEntry => {
    const under = known[value] ? EXPAND_WHAT[value] : value === 'external' && choices.external === false ? EXPAND_NOT_SET : '';
    return under ? { value, label: names[value], desc: under } : { value, label: names[value] };
  });
}

/** The tooltip of the model picker: what the model is and its name, nothing while it shows only what it is. */
export function modelTitle(model: ExpandModel, choices: ExpandChoices): string {
  const name = modelNames(choices)[model];
  return name === EXPAND_WHAT[model] ? '' : `${EXPAND_WHAT[model]}：${name}`;
}

/** A name in Latin letters stands apart from the Chinese around it. */
export function apart(name: string, before: string, after: string): string {
  return `${before}${/^[\x21-\x7e]/.test(name) && before ? ' ' : ''}${name}${/[\x21-\x7e]$/.test(name) ? ' ' : ''}${after}`;
}

/** The note while 扩写 works. */
export const expandingNote = (label: string, model: ExpandModel): string =>
  apart(label, '', model === 'machine' ? '在扩写（第一次要先加载模型，会慢一些）…' : '在扩写…');

/** The note once there is a result. */
export const expandedNote = (label: string): string => apart(label, '已用', '扩写：看过、改好再生成');

// ---------------------------------------------------------------- busy and 还原

/** The 扩写 row's state: working, the text before the last 扩写 (null: nothing to go back to), the note beside the buttons. */
export interface ExpandRun {
  busy: boolean;
  before: string | null;
  note: string;
}

export const EXPAND_IDLE: ExpandRun = { busy: false, before: null, note: '' };

/** The button's words. */
export const expandButtonText = (run: ExpandRun): string => (run.busy ? '扩写中…' : '扩写');

/** Whether a press on 扩写 does anything (not while one is working). */
export const canExpand = (run: ExpandRun): boolean => !run.busy;

/** 扩写 starts: busy, with the note naming the model. */
export const expandBegin = (run: ExpandRun, label: string, model: ExpandModel): ExpandRun => ({ ...run, busy: true, note: expandingNote(label, model) });

/** A result is in the box: `before` is what the box held; 还原 can go back to it. */
export const expandDone = (before: string, label: string): ExpandRun => ({ busy: false, before, note: expandedNote(label) });

/** It failed: not busy, no note; what 还原 can go back to stays. */
export const expandFail = (run: ExpandRun): ExpandRun => ({ ...run, busy: false, note: '' });

/** 还原: the text to put back and the state after, or null when there is nothing to go back to or it is working. */
export function expandUndo(run: ExpandRun): { text: string; run: ExpandRun } | null {
  if (run.before == null || run.busy) return null;
  return { text: run.before, run: { busy: run.busy, before: null, note: '' } };
}

/** The box got a value from elsewhere (复用参数, 恢复默认参数): nothing to go back to. */
export const expandForeign = (run: ExpandRun): ExpandRun => (run.before == null && !run.note ? run : { ...run, before: null, note: '' });

// ---------------------------------------------------------------- lead words

/** A word of a trigger panel: what it is in the text and what the chip says. */
export interface TriggerWord {
  word: string;
  label: string;
}

/** The words of one LoRA (or of all when there is one group). */
export interface TriggerGroup {
  name: string;
  words: TriggerWord[];
}

/** What a `loras` input feeds a prompt: the panel's title, the groups and the lead pattern's source. */
export interface TriggerSet {
  title: string;
  groups: TriggerGroup[];
  lead: string;
}

/** The groups that have words (what the old setTriggers kept). */
export const usableGroups = (g: unknown): TriggerGroup[] =>
  (Array.isArray(g) ? g : []).filter((x): x is TriggerGroup => !!x && Array.isArray((x as TriggerGroup).words) && (x as TriggerGroup).words.length > 0);

/** The pattern of the lead words (a LoRA's style tags) from its source; null when there is none or it does not compile. */
export function leadPattern(source: string | null | undefined): RegExp | null {
  try {
    return source ? new RegExp(source) : null;
  } catch {
    return null;
  }
}

const escRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether a word is a lead word: it matches the pattern as a whole. */
export const isLead = (w: string, lead: RegExp | null): boolean => !!lead && new RegExp(`^(?:${lead.source})$`).test(w);

/** Where a word is in the prompt, -1 when it is not; a plain word only between separators. */
export function findWord(v: string, w: string, lead: RegExp | null): number {
  if (isLead(w, lead)) return v.indexOf(w);
  const m = new RegExp(`(^|[\\s,，、])${escRe(w)}(?=$|[\\s,，、])`).exec(v);
  return m ? m.index + m[1]!.length : -1;
}

/** The prompt without the word at i, and without one comma beside it. */
export function cutWord(v: string, w: string, i: number): string {
  let before = v.slice(0, i);
  let after = v.slice(i + w.length);
  const comma = /^[ \t]*[,，、][ \t]*/;
  if (comma.test(after)) after = after.replace(comma, '');
  else before = before.replace(/[ \t]*[,，、][ \t]*$/, '');
  if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) after = after.replace(/^[ \t]+/, '');
  return before + after;
}

/** The lead words at the start of the prompt (commas or spaces between them) and the rest. */
export function splitLead(v: string, lead: RegExp | null): { tags: string[]; rest: string } {
  const tags: string[] = [];
  if (!lead) return { tags, rest: v };
  const one = new RegExp(`^\\s*(${lead.source})[ \\t]*[,，]?`);
  let rest = v;
  for (let m = one.exec(rest); m && m[1]; m = one.exec(rest)) {
    tags.push(m[1]);
    rest = rest.slice(m[0].length);
  }
  return { tags, rest: tags.length ? rest.replace(/^\s+/, '') : v };
}

/** Lead words on the first line, the rest below them. */
export const joinLead = (tags: string[], rest: string): string => (tags.length ? tags.join(', ') + (rest ? `\n${rest}` : '') : rest);

/** A click on a word: the new text (a lead word in or out at the start of the first line, a plain word out), or `insert` (a plain word in, where the caret is). */
export type ToggleResult = { kind: 'set'; value: string } | { kind: 'insert' };

export function toggleWord(v: string, w: string, lead: RegExp | null): ToggleResult {
  const i = findWord(v, w, lead);
  if (isLead(w, lead)) {
    const { tags, rest } = splitLead(v, lead);
    if (tags.includes(w)) return { kind: 'set', value: joinLead(tags.filter((x) => x !== w), rest) };
    if (i >= 0) return { kind: 'set', value: cutWord(v, w, i) }; // written somewhere else in the prompt
    return { kind: 'set', value: joinLead(tags.concat(w), rest) };
  }
  if (i >= 0) return { kind: 'set', value: cutWord(v, w, i) };
  return { kind: 'insert' };
}

// ---------------------------------------------------------------- the caret

/** Where the user was typing: `[from, to]`, null when it is not known. */
export type Caret = readonly [number, number] | null;

/**
 * A word put into the prompt at the caret (else at the end), with ", " around it unless the neighbour is a space or comma;
 * the new value and the caret after the word.
 */
export function insertWord(text: string, value: string, caret: Caret): { value: string; caret: [number, number] } {
  const [from, to] = caret && caret[1] <= value.length ? caret : [value.length, value.length];
  const before = value.slice(0, from);
  const after = value.slice(to);
  const sep = before && !/[\s,，、]$/.test(before) ? ', ' : '';
  const sepAfter = after && !/^[\s,，、]/.test(after) ? ', ' : '';
  const pos = (before + sep + text).length;
  return { value: before + sep + text + sepAfter + after, caret: [pos, pos] };
}

// ---------------------------------------------------------------- the panel

/** The search box's test of one word: the chip's words or the word itself contains the query (trimmed, lower case). */
export function wordMatches(w: TriggerWord, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const shown = w.label || w.word;
  return shown.toLowerCase().includes(q) || w.word.toLowerCase().includes(q);
}

/** The text of the button: how many words the text holds of how many there are, else how many there are. */
export const triggerButtonText = (used: number, total: number): string => (used ? `触发词 ${used}/${total}` : `触发词（${total}）`);

/** One chip as the panel shows it. */
export interface ChipView extends TriggerWord {
  /** The word is in the text (the chip is pressed). */
  on: boolean;
  /** It matches the search box. */
  shown: boolean;
}

/** One group as the panel shows it. */
export interface GroupView {
  name: string;
  /** The LoRA's name above its words: only where there are several groups. */
  heading: boolean;
  words: ChipView[];
  /** At least one word matches (else the group is hidden). */
  shown: boolean;
}

export interface TriggerView {
  total: number;
  used: number;
  button: string;
  groups: GroupView[];
  /** The line 没有匹配的触发词 shows. */
  none: boolean;
}

/** What the picker shows for the groups, the text, the lead pattern and the search box. */
export function triggerView(groups: TriggerGroup[], value: string, lead: RegExp | null, query: string): TriggerView {
  let total = 0;
  let used = 0;
  let matching = 0;
  const views = groups.map((g): GroupView => {
    const words = g.words.map((w): ChipView => {
      const on = findWord(value, w.word, lead) >= 0;
      const shown = wordMatches(w, query);
      total += 1;
      if (on) used += 1;
      if (shown) matching += 1;
      return { word: w.word, label: w.label, on, shown };
    });
    return { name: g.name || '', heading: groups.length > 1, words, shown: words.some((x) => x.shown) };
  });
  return { total, used, button: triggerButtonText(used, total), groups: views, none: !matching && groups.length > 0 };
}

/** The only chip the search box leaves, whose word Enter takes; null when there are none or several. */
export function onlyWord(view: TriggerView): string | null {
  const shown = view.groups.flatMap((g) => g.words.filter((w) => w.shown));
  return shown.length === 1 ? shown[0]!.word : null;
}
