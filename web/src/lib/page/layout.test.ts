import { describe, expect, it } from 'vitest';
import { CHAT_PAGE_RAW } from './fixtures.test-util';
import { formLayout, whenHolds } from './layout';
import type { GroupBlock, LayoutBlock } from './layout';
import { normalizePage } from './spec';
import { loadForm } from './values';

const ids = (b: LayoutBlock): string[] => (b.kind === 'input' ? [b.item.spec.id as string] : b.kind === 'loose' ? b.items.map((i) => i.spec.id as string) : b.items.map((i) => i.spec.id as string));

describe('whenHolds', () => {
  const v = (o: Record<string, unknown>) => (id: string) => o[id];
  it('holds without a usable when', () => {
    for (const w of [undefined, null, 'x', 5, [], [{ a: 1 }], true]) expect(whenHolds(w, v({}))).toBe(true);
    expect(whenHolds({}, v({}))).toBe(true);
  });
  it('compares a value, a list of values, every named input', () => {
    expect(whenHolds({ a: true }, v({ a: true }))).toBe(true);
    expect(whenHolds({ a: true }, v({ a: false }))).toBe(false);
    expect(whenHolds({ a: true }, v({}))).toBe(false);
    expect(whenHolds({ a: 'x' }, v({ a: 'x' }))).toBe(true);
    expect(whenHolds({ a: 1 }, v({ a: '1' }))).toBe(false);
    expect(whenHolds({ a: ['x', 'y'] }, v({ a: 'y' }))).toBe(true);
    expect(whenHolds({ a: ['x', 'y'] }, v({ a: 'z' }))).toBe(false);
    expect(whenHolds({ a: [] }, v({ a: 'z' }))).toBe(false);
    expect(whenHolds({ a: 1, b: 2 }, v({ a: 1, b: 3 }))).toBe(false);
    expect(whenHolds({ a: 1, b: 2 }, v({ a: 1, b: 2 }))).toBe(true);
    expect(whenHolds({ a: { k: 1 } }, v({ a: { k: 1 } }))).toBe(true); // objects compare by JSON
    expect(whenHolds({ a: [[1]] }, v({ a: [1] }))).toBe(true);
    expect(whenHolds({ a: null }, v({ a: null }))).toBe(true);
    expect(whenHolds({ a: null }, v({}))).toBe(false);
    expect(whenHolds({ a: undefined }, v({}))).toBe(true);
  });
});

describe('formLayout of the chat page', () => {
  const spec = normalizePage(CHAT_PAGE_RAW);
  const page = { spec };
  it('shows the sampling inputs only when custom is on', () => {
    const off = formLayout(page, 'chat', loadForm(spec, 'chat', {}, null));
    expect(off.hint).toBe('');
    expect(off.blocks.map((b) => b.kind)).toEqual(['input', 'input', 'group', 'input']);
    const hidden = (l: typeof off) => l.blocks.flatMap((b) => (b.kind === 'input' ? [b.item.hidden] : b.kind === 'group' ? [b.hidden, ...b.items.map((i) => i.hidden)] : []));
    expect(hidden(off)).toEqual([false, true, true, true, true, true, true, true, true]);
    const on = formLayout(page, 'chat', loadForm(spec, 'chat', { custom: true }, null));
    expect(hidden(on)).toEqual([false, false, false, false, false, false, false, false, false]);
  });
  it('groups the four neighbours in two columns', () => {
    const l = formLayout(page, 'chat', {});
    const g = l.blocks[2] as GroupBlock;
    expect(g.kind).toBe('group');
    expect(g.group).toBe('samp');
    expect(g.layout).toBe('grid');
    expect(g.columns).toBe(2);
    expect(g.numbers).toBe(false);
    expect(ids(g)).toEqual(['top_p', 'top_k', 'min_p', 'repeat_penalty', 'presence_penalty']);
  });
  it('has the advanced details, with the reset button, because the spec has a reset', () => {
    const l = formLayout(page, 'chat', {});
    expect(l.advanced).toEqual({ label: '高级设置', reset: { label: '恢复默认参数' }, blocks: [] });
  });
});

describe('formLayout', () => {
  const lay = (raw: unknown, values: Record<string, unknown> = {}, mode = 'm', known?: (t: string) => boolean) => {
    const spec = normalizePage(raw);
    return formLayout({ spec }, mode, values, known);
  };
  it('has no advanced details without advanced inputs and without a reset', () => {
    const l = lay({ modes: [{ id: 'm' }], inputs: [{ id: 'a', type: 'text' }] });
    expect(l.advanced).toBeNull();
    expect(l.blocks).toHaveLength(1);
  });
  it('splits basic and advanced; a typo in section is basic', () => {
    const l = lay({
      modes: [{ id: 'm' }],
      inputs: [{ id: 'a', type: 'text' }, { id: 'b', type: 'text', section: 'advanced' }, { id: 'c', type: 'text', section: 'oops' }, { id: 'd', type: 'text', section: 'advanced' }],
    });
    expect(l.blocks.flatMap(ids)).toEqual(['a', 'c']);
    expect(l.advanced?.blocks.flatMap(ids)).toEqual(['b', 'd']);
    expect(l.advanced?.reset).toBeNull();
    expect(l.advanced?.label).toBe('高级设置');
  });
  it('puts neighbours of the advanced section into one grid, a group ends it', () => {
    const l = lay({
      modes: [{ id: 'm' }],
      groups: { g: { columns: 4 } },
      inputs: [
        { id: 'a', type: 'text', section: 'advanced' },
        { id: 'b', type: 'text', section: 'advanced' },
        { id: 'c', type: 'number', section: 'advanced', group: 'g' },
        { id: 'd', type: 'number', section: 'advanced', group: 'g' },
        { id: 'e', type: 'text', section: 'advanced' },
      ],
      advanced_label: '更多',
      reset: { label: '重来' },
    });
    expect(l.advanced?.label).toBe('更多');
    expect(l.advanced?.reset).toEqual({ label: '重来' });
    expect(l.advanced?.blocks.map((b) => [b.kind, ids(b)])).toEqual([['loose', ['a', 'b']], ['group', ['c', 'd']], ['loose', ['e']]]);
    const g = l.advanced?.blocks[1] as GroupBlock;
    expect(g.columns).toBe(4);
    expect(g.numbers).toBe(true);
  });
  it('a group of toggles is a checklist without columns; a run is broken by a loose input or another group', () => {
    const l = lay({
      modes: [{ id: 'm' }],
      groups: { t: { columns: 3 }, u: {} },
      inputs: [
        { id: 'a', type: 'toggle', group: 't' },
        { id: 'b', type: 'toggle', group: 't' },
        { id: 'c', type: 'text' },
        { id: 'd', type: 'toggle', group: 't' },
        { id: 'e', type: 'number', group: 'u' },
        { id: 'f', type: 'toggle', group: 'u' },
        { id: 'g', type: 'number', group: 'nosuch' },
      ],
    });
    expect(l.blocks.map((b) => (b.kind === 'group' ? [b.group, b.layout, b.columns, b.numbers, ids(b)] : [b.kind, ids(b)]))).toEqual([
      ['t', 'checks', undefined, false, ['a', 'b']],
      ['input', ['c']],
      ['t', 'checks', undefined, false, ['d']],
      ['u', 'grid', undefined, false, ['e', 'f']],
      ['nosuch', 'grid', undefined, false, ['g']],
    ]);
  });
  it('columns: any truthy number is kept, 4 is the number grid', () => {
    const l = lay({
      modes: [{ id: 'm' }],
      groups: { two: { columns: 2 }, four: { columns: 4 }, zero: { columns: 0 } },
      inputs: [{ id: 'a', type: 'number', group: 'two' }, { id: 'b', type: 'number', group: 'four' }, { id: 'c', type: 'number', group: 'zero' }],
    });
    expect((l.blocks as GroupBlock[]).map((b) => [b.columns, b.numbers])).toEqual([[2, false], [4, true], [0, false]]);
  });
  it('hides an input whose when fails, and a group whose members are all hidden', () => {
    const raw = {
      modes: [{ id: 'm' }],
      inputs: [
        { id: 'sw', type: 'select' },
        { id: 'a', type: 'text', when: { sw: ['x', 'y'] } },
        { id: 'b', type: 'text', group: 'g', when: { sw: 'x' } },
        { id: 'c', type: 'text', group: 'g', when: { sw: 'y' } },
        { id: 'n', type: 'note', text: 'no id', when: { sw: 'x' } },
        { id: 'late', type: 'text', when: { missing: 1 } },
      ],
    };
    const hid = (v: Record<string, unknown>) => {
      const l = lay(raw, v);
      return l.blocks.map((b) => (b.kind === 'group' ? ['g', b.hidden, b.items.map((i) => i.hidden)] : [b.kind === 'input' ? b.item.spec.id : '', b.kind === 'input' && b.item.hidden]));
    };
    expect(hid({ sw: 'x' })).toEqual([['sw', false], ['a', false], ['g', false, [false, true]], ['n', false], ['late', true]]);
    expect(hid({ sw: 'y' })).toEqual([['sw', false], ['a', false], ['g', false, [true, false]], ['n', true], ['late', true]]);
    expect(hid({ sw: 'z' })).toEqual([['sw', false], ['a', true], ['g', true, [true, true]], ['n', true], ['late', true]]);
    expect(hid({})).toEqual([['sw', false], ['a', true], ['g', true, [true, true]], ['n', true], ['late', true]]);
  });
  it('an input without an id is never hidden, nor is an input whose type has no part left in', () => {
    const l = lay({ modes: [{ id: 'm' }], inputs: [{ type: 'note', text: 't', when: { a: 1 } }, { id: 'u', type: 'mystery', when: { a: 1 } }, { id: 'v', type: 'text' }] }, {}, 'm', (t) => t !== 'mystery');
    expect(l.blocks).toHaveLength(2);
    expect(l.blocks[0]).toMatchObject({ kind: 'input', item: { hidden: false } });
  });
  it('a value of an input whose type has no part reads as undefined', () => {
    const raw = { modes: [{ id: 'm' }], inputs: [{ id: 'u', type: 'mystery' }, { id: 'a', type: 'text', when: { u: 1 } }] };
    expect((lay(raw, { u: 1 }).blocks[0] as { item: { hidden: boolean } }).item.hidden).toBe(false);
    const l = lay(raw, { u: 1 }, 'm', (t) => t !== 'mystery');
    expect((l.blocks[0] as { item: { hidden: boolean } }).item.hidden).toBe(true);
  });
  it('only the inputs of the mode, with the mode override and hint', () => {
    const raw = {
      modes: [{ id: 'm', hint: '提示', override: { a: { label: 'A2', when: null } } }, { id: 'o' }],
      inputs: [{ id: 'a', type: 'text', label: 'A', when: { z: 1 } }, { id: 'b', type: 'text', modes: ['o'] }, { id: 'c', type: 'text', modes: ['m'] }],
    };
    const l = lay(raw, {});
    expect(l.hint).toBe('提示');
    expect(l.blocks.flatMap(ids)).toEqual(['a', 'c']);
    const a = (l.blocks[0] as { item: { input: { label: string }; spec: { label: string }; hidden: boolean } }).item;
    expect(a.input.label).toBe('A');
    expect(a.spec.label).toBe('A2');
    expect(a.hidden).toBe(true); // `when` is read from the input as written, the override does not touch it (null is no override)
    expect(lay(raw, {}, 'o').hint).toBe('');
    expect(lay(raw, {}, 'none').blocks.flatMap(ids)).toEqual(['a']);
  });
  it('the reset label has a default, and a reset that is no object still gives the button', () => {
    expect(lay({ modes: [{ id: 'm' }], reset: {} }).advanced?.reset).toEqual({ label: '这个方式恢复默认参数' });
    expect(lay({ modes: [{ id: 'm' }], reset: true }).advanced?.reset).toEqual({ label: '这个方式恢复默认参数' });
    expect(lay({ modes: [{ id: 'm' }], reset: false }).advanced).toBeNull();
  });
  it('two inputs with one id share the later part, hidden by the later when', () => {
    const l = lay({ modes: [{ id: 'm' }], inputs: [{ id: 'a', type: 'text', when: { z: 1 } }, { id: 'a', type: 'text' }] }, { z: 2 });
    expect(l.blocks.map((b) => (b.kind === 'input' ? b.item.hidden : null))).toEqual([false, false]);
    const k = lay({ modes: [{ id: 'm' }], inputs: [{ id: 'a', type: 'text' }, { id: 'a', type: 'text', when: { z: 1 } }] }, { z: 2 });
    expect(k.blocks.map((b) => (b.kind === 'input' ? b.item.hidden : null))).toEqual([false, true]);
  });
  it('uses page.modeById when the page has one', () => {
    const spec = normalizePage({ modes: [{ id: 'm', hint: 'from spec' }], inputs: [] });
    const l = formLayout({ spec, modeById: () => ({ id: 'm', sub: '', color: '', hint: 'from page', defaults: {}, override: {} }) }, 'm', {});
    expect(l.hint).toBe('from page');
  });
});
