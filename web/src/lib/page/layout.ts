// What a form shows and how it lays out: which inputs are visible, how they are grouped, which are in the advanced
// section, the reset button. The old code decided all of this inside `form(page, modeId)` of static/components.js,
// among the DOM calls that built the parts; here it is lifted out as data, and nothing in this file knows a DOM.
// The line numbers in formLayout's comment are those of static/components.js at the time of the port; each decision
// is kept as it was.
import { inMode, specFor } from './spec';
import type { PageInput, PageView, Rec, SpecLike } from './types';
import { isObj, nz } from './util';

/** Does the `when` map hold for the current values? (components.js: whenHolds, line 2170) */
export function whenHolds(when: unknown, valueOf: (id: string) => unknown): boolean {
  if (!isObj(when)) return true;
  return Object.keys(when).every((id) => {
    const want = Array.isArray(when[id]) ? (when[id] as unknown[]) : [when[id]];
    const have = valueOf(id);
    return want.some((w) => w === have || JSON.stringify(w) === JSON.stringify(have));
  });
}

/** One input of the layout. */
export interface LayoutItem {
  /** The input as the spec has it (what `group`, `section`, `when` and `modes` were read from). */
  input: PageInput;
  /** The input as the mode sees it: `override` applied (what the part is made from; its `id` is the key of the value). */
  spec: PageInput;
  /** `when` does not hold: the part is there but hidden. */
  hidden: boolean;
}

/** `group` / `groups` of the spec: a run of neighbours with the same `group`. */
export interface GroupBlock {
  kind: 'group';
  group: string;
  /** 'checks': every member is a toggle, laid out as a checklist; 'grid': everything else. */
  layout: 'checks' | 'grid';
  /** `groups.<name>.columns` as the plugin wrote it (undefined: none). Only a grid has columns. */
  columns: unknown;
  /** `columns` is 4: the compact four-column number grid (the old `gen-nums`). A grid only. */
  numbers: boolean;
  /** Every member is hidden, so the group is too (an empty grid would still take margin). */
  hidden: boolean;
  items: LayoutItem[];
}

export type LayoutBlock =
  /** An ungrouped input of the basic section, directly in the form. */
  | { kind: 'input'; item: LayoutItem }
  /** Ungrouped inputs of the advanced section that follow each other share one grid. */
  | { kind: 'loose'; items: LayoutItem[] }
  | GroupBlock;

/** The 高级设置 details. */
export interface AdvancedLayout {
  /** `advanced_label` of the spec, else 高级设置. */
  label: string;
  /** The reset button of the spec's `reset`: its label (else 这个方式恢复默认参数); null when the spec has none. */
  reset: { label: string } | null;
  blocks: LayoutBlock[];
}

export interface FormLayout {
  /** The mode's `hint` ('' : no hint line). */
  hint: string;
  /** The inputs of the basic section. */
  blocks: LayoutBlock[];
  /** null: no advanced inputs and no `reset`. Otherwise it is shown (the old code never hid it again). */
  advanced: AdvancedLayout | null;
}

interface Part {
  item: LayoutItem;
  hidden: boolean;
}

/**
 * The layout of a mode's form for the given values (the form's current values by input id, as loadForm gives them).
 *
 * `known(type)` says which input types have a part to draw; an input of another type is left out, as `make` left it out. Default: all of them.
 *
 * What it takes from form() (the line numbers of static/components.js):
 *   2187-2189  the mode: `page.modeById(modeId)` else the spec's modes; the hint line, hidden without text
 *   2199       `inputs` = the spec's inputs that are in the mode (`inMode`)
 *   2201-2207  `make`: `specFor` (the override) is applied, an input of a type without a part is left out (`if (!T)
 *              return null`), the part is keyed by that spec's `id`
 *   2212-2250  `layout()`: a run of neighbours with the same `group` (2218-2222) becomes one group box (a loose input
 *              before or after ends the run); a run whose inputs are all toggles (2224) is a checklist ('checks', no
 *              columns), any other a grid whose columns come from `spec.groups[group].columns` (2229: 4 is the compact
 *              number grid, another truthy value that many columns); the box holds the members `make` made.
 *              Ungrouped inputs: in the basic section each one by itself; in the advanced one the neighbours share a
 *              grid, which a group between them ends (the `loose` variable)
 *   2252-2253  the split: `section` other than 'advanced' (a missing one counts as basic, so does a typo) → the basic
 *              section, 'advanced' → the advanced one
 *   2256       the advanced details exist when there are advanced inputs (counting those of an unknown type) or the
 *              spec has a `reset`
 *   2146-2158  `advanced()`: label `nz(spec.advanced_label, '高级设置')` (2152); the reset button when `spec.reset` is
 *              truthy, its label `nz(spec.reset.label, '这个方式恢复默认参数')`
 *   2264-2271  updateVisibility: an input with an id whose part exists is hidden when `when` does not hold
 *              (`whenHolds`; the value of an id is that of its part, an id without a part reads undefined); an input
 *              without an id is never hidden; two inputs with one id share the part made last, and the later `when`
 *              in the spec order wins; a group is hidden when all of its parts are (2269, an empty group too); the
 *              advanced details are never hidden once they exist (2270 `!adv.length && !spec.reset` cannot hold for a
 *              box that was made).
 */
export function formLayout(
  page: PageView,
  modeId: unknown,
  values: Rec | null | undefined,
  known: (type: string) => boolean = () => true,
): FormLayout {
  const spec = page.spec as SpecLike;
  const mode = ((page.modeById && page.modeById(modeId as string)) || ((spec.modes || []) as Rec[]).find((m) => m.id === modeId)) as
    | Rec
    | null
    | undefined;
  const hint = mode && mode.hint ? String(mode.hint) : '';

  const inputs = ((spec.inputs || []) as PageInput[]).filter((i) => inMode(i, modeId));
  const partsById = new Map<unknown, Part>();
  const make = (input: PageInput): Part | null => {
    const s = specFor(page, input, modeId);
    if (!known(s.type as string)) return null;
    const part: Part = { item: { input, spec: s, hidden: false }, hidden: false };
    if (s.id) partsById.set(s.id, part);
    return part;
  };

  // group blocks and loose grids, with their Part objects: hidden is settled after, from the values
  type RawBlock =
    | { kind: 'input'; part: Part }
    | { kind: 'loose'; parts: Part[] }
    | { kind: 'group'; group: string; layout: 'checks' | 'grid'; columns: unknown; parts: Part[] };

  const layout = (list: PageInput[], section: 'basic' | 'advanced'): RawBlock[] => {
    const groups = (spec.groups || {}) as Rec;
    const out: RawBlock[] = [];
    let i = 0;
    let loose: { kind: 'loose'; parts: Part[] } | null = null; // the grid of consecutive ungrouped advanced inputs
    while (i < list.length) {
      const input = list[i] as PageInput;
      if (input.group) {
        loose = null;
        let j = i;
        while (j < list.length && (list[j] as PageInput).group === input.group) j += 1;
        const run = list.slice(i, j);
        const made = run.map(make).filter((p): p is Part => !!p);
        const allToggles = run.every((x) => x.type === 'toggle');
        const g = groups[input.group] as Rec | undefined;
        const columns = allToggles ? undefined : g && g.columns;
        out.push({ kind: 'group', group: input.group, layout: allToggles ? 'checks' : 'grid', columns, parts: made });
        i = j;
      } else {
        const part = make(input);
        if (part) {
          if (section === 'advanced') {
            if (!loose) {
              loose = { kind: 'loose', parts: [] };
              out.push(loose);
            }
            loose.parts.push(part);
          } else {
            out.push({ kind: 'input', part });
          }
        }
        i += 1;
      }
    }
    return out;
  };

  const basic = inputs.filter((x) => (x.section || 'basic') !== 'advanced');
  const adv = inputs.filter((x) => x.section === 'advanced');
  const basicRaw = layout(basic, 'basic');
  const hasAdvanced = !!(adv.length || spec.reset);
  const advRaw = hasAdvanced ? layout(adv, 'advanced') : [];

  const have = (id: string): unknown => (partsById.has(id) && values && Object.hasOwn(values, id) ? values[id] : undefined);
  inputs.forEach((input) => {
    const part = input.id ? partsById.get(input.id) : null;
    if (part) part.hidden = !whenHolds(input.when, have);
  });

  const item = (p: Part): LayoutItem => ({ ...p.item, hidden: p.hidden });
  const finish = (raw: RawBlock[]): LayoutBlock[] =>
    raw.map((b): LayoutBlock => {
      if (b.kind === 'input') return { kind: 'input', item: item(b.part) };
      if (b.kind === 'loose') return { kind: 'loose', items: b.parts.map(item) };
      return {
        kind: 'group',
        group: b.group,
        layout: b.layout,
        columns: b.columns,
        numbers: b.layout === 'grid' && b.columns === 4,
        hidden: b.parts.every((p) => p.hidden),
        items: b.parts.map(item),
      };
    });

  const reset = spec.reset ? { label: String(nz((spec.reset as Rec).label, '这个方式恢复默认参数')) } : null;
  return {
    hint,
    blocks: finish(basicRaw),
    advanced: hasAdvanced ? { label: String(nz(spec.advanced_label, '高级设置')), reset, blocks: finish(advRaw) } : null,
  };
}
