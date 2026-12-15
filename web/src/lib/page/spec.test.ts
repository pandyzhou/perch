import { describe, expect, it } from 'vitest';
import { CHAT_PAGE_RAW } from './fixtures.test-util';
import { defaultIn, inMode, modeInputs, modeOf, modeView, normalizePage, specFor } from './spec';
import type { PageInput } from './types';

describe('normalizePage', () => {
  it('turns anything that is no object into an empty studio page', () => {
    for (const raw of [undefined, null, 5, 'x', [], true]) {
      const p = normalizePage(raw);
      expect(p.runner).toBe('comfyui');
      expect(p.layout).toBe('studio');
      expect(p.build).toBe('build.js');
      expect(p.modes).toEqual([]);
      expect(p.inputs).toEqual([]);
      expect(p.groups).toEqual({});
      expect(p.outputs).toEqual([]);
      expect(p.actions).toEqual([]);
      expect(p.progress).toEqual({ stages: {} });
      expect(p.submit).toEqual({ label: '生成', many: '生成 {n} 张' });
      expect(p.advanced_label).toBe('高级设置');
      expect(p.deploy_hint).toBe('');
      expect('reset' in p).toBe(false);
    }
  });

  it('leaves out null members at every depth and keeps the order of the keys', () => {
    const p = normalizePage({ runner: 'http', title: null, lists: { a: null, b: { c: null, d: 1 } }, inputs: [{ id: 'a', type: 'text', help: null }] });
    expect(p.runner).toBe('http');
    expect('title' in p).toBe(false);
    expect(p.lists).toEqual({ b: { d: 1 } });
    expect(p.inputs).toEqual([{ id: 'a', type: 'text', section: 'basic' }]);
  });

  it('treats a chat page: no build file unless named, one default mode, no outputs', () => {
    const p = normalizePage({ runner: 'openai-chat', outputs: [{ id: 'o', type: 'image' }] });
    expect(p.layout).toBe('chat');
    expect('build' in p).toBe(false);
    expect(p.modes).toEqual([{ id: 'chat', label: '对话', sub: '', color: 'honey', hint: '', defaults: {}, override: {} }]);
    expect(p.outputs).toEqual([]);
    const q = normalizePage({ layout: 'chat', build: 'b.js' });
    expect(q.build).toBe('b.js');
    expect(q.runner).toBe('comfyui');
  });

  it('takes the real chat plugin page', () => {
    const p = normalizePage(CHAT_PAGE_RAW);
    expect(p.layout).toBe('chat');
    expect(p.build).toBe('build.js');
    expect(p.inputs).toHaveLength(8);
    expect(p.inputs.every((i) => i.section === 'basic')).toBe(true);
    expect(p.modes.map((m) => m.id)).toEqual(['chat']);
    expect(p.reset).toEqual({ label: '恢复默认参数', keep: [] });
    expect((p.inputs[0] as PageInput).when).toBeUndefined();
    expect('min' in (p.inputs[0] as PageInput)).toBe(false);
  });

  it('gives a simple page without modes one mode named by the title', () => {
    expect(normalizePage({ layout: 'simple', title: '标题' }).modes).toMatchObject([{ id: 'main', label: '标题' }]);
    expect(normalizePage({ layout: 'simple' }).modes).toMatchObject([{ id: 'main', label: '' }]);
    expect(normalizePage({ layout: 'simple', modes: [{ id: 'm' }] }).modes).toHaveLength(1);
  });

  it('keeps only the modes, inputs, outputs and actions that are objects with the key member', () => {
    const p = normalizePage({
      modes: [{ id: 'a' }, { id: '' }, { label: 'no id' }, null, 'x', [], { id: 'b', hint: 'h', sub: 's', color: 'blue', defaults: 3, override: [] }],
      inputs: [{ id: 'a', type: 'text' }, { id: 'b' }, { type: 'note' }, null, 7, { id: 'c', type: 'toggle', section: 'advanced' }],
      outputs: [{ id: 'o1', type: 'text' }, { id: 'o2', type: 'image' }, { id: 'o3', type: 'image', pending: false }, { type: 'x' }],
      actions: [{ do: 'x' }, null, 'y'],
    });
    expect(p.modes.map((m) => m.id)).toEqual(['a', 'b']);
    expect(p.modes[1]).toMatchObject({ hint: 'h', sub: 's', color: 'blue', defaults: {}, override: {} });
    expect(p.inputs.map((i) => [i.id, i.section])).toEqual([['a', 'basic'], [undefined, 'basic'], ['c', 'advanced']]);
    expect(p.outputs).toEqual([{ id: 'o1', type: 'text' }, { id: 'o2', type: 'image', pending: true }, { id: 'o3', type: 'image', pending: false }]);
    expect(p.actions).toEqual([{ do: 'x' }]);
  });

  it('takes wrong-typed members as the old code did', () => {
    const p = normalizePage({ lists: 'x', groups: [], progress: { stages: 5 }, submit: { label: 'Go' }, reset: true, modes: 'x', inputs: {}, advanced_label: '' });
    expect(p.lists).toEqual({});
    expect(p.groups).toEqual({});
    expect(p.progress).toEqual({ stages: {} });
    expect(p.submit).toEqual({ label: 'Go', many: '生成 {n} 张' });
    expect(p.reset).toBe(true);
    expect(p.modes).toEqual([]);
    expect(p.inputs).toEqual([]);
    expect(p.advanced_label).toBe('高级设置');
    expect(normalizePage({ reset: {} }).reset).toEqual({ label: '这个方式恢复默认参数', keep: [] });
    expect(normalizePage({ reset: { label: 'R', keep: ['a'] } }).reset).toEqual({ label: 'R', keep: ['a'] });
  });

  it('does not change what it is given', () => {
    const raw = structuredClone(CHAT_PAGE_RAW);
    normalizePage(raw);
    expect(raw).toEqual(CHAT_PAGE_RAW);
  });
});

describe('modeOf and inMode', () => {
  const spec = normalizePage({ modes: [{ id: 'a' }, { id: 'b' }] });
  it('finds a mode or gives null', () => {
    expect(modeOf(spec, 'b')?.id).toBe('b');
    expect(modeOf(spec, 'c')).toBeNull();
    expect(modeOf(null, 'a')).toBeNull();
    expect(modeOf(undefined, 'a')).toBeNull();
    expect(modeOf({ modes: 'x' }, 'a')).toBeNull();
    expect(modeOf({}, 'a')).toBeNull();
  });
  it('says whether an input is in a mode', () => {
    expect(inMode({ type: 't' }, 'a')).toBe(true);
    expect(inMode({ type: 't', modes: [] }, 'a')).toBe(true);
    expect(inMode({ type: 't', modes: 'a' as unknown as string[] }, 'b')).toBe(true);
    expect(inMode({ type: 't', modes: ['a'] }, 'a')).toBe(true);
    expect(inMode({ type: 't', modes: ['a'] }, 'b')).toBe(false);
  });
});

describe('specFor and modeInputs', () => {
  const spec = normalizePage({
    modes: [{ id: 'a', override: { x: { label: 'X in a', min: 3, max: null, help: undefined } } }, { id: 'b' }],
    inputs: [
      { id: 'x', type: 'number', label: 'X', min: 0, max: 9 },
      { id: 'y', type: 'text', modes: ['b'] },
      { id: 'n', type: 'note', text: 'hello' },
      { type: 'text' },
      { id: 'z', type: 'toggle' },
    ],
  });
  it('applies the override of the mode, skipping null members', () => {
    const x = spec.inputs[0] as PageInput;
    expect(specFor({ spec }, x, 'a')).toEqual({ id: 'x', type: 'number', label: 'X in a', min: 3, max: 9, section: 'basic' });
    expect(specFor({ spec }, x, 'b')).toBe(x);
    expect(specFor({ spec }, x, 'none')).toBe(x);
  });
  it('asks modeById first', () => {
    const x = spec.inputs[0] as PageInput;
    const page = { spec, modeById: () => ({ id: 'q', sub: '', color: '', hint: '', defaults: {}, override: { x: { label: 'Q' } } }) };
    expect(specFor(page, x, 'a').label).toBe('Q');
  });
  it('lists the inputs of a mode that hold a value, with the override', () => {
    expect(modeInputs(spec, 'a').map((i) => [i.id, i.label])).toEqual([['x', 'X in a'], ['z', undefined]]);
    expect(modeInputs(spec, 'b').map((i) => i.id)).toEqual(['x', 'y', 'z']);
    expect(modeInputs(spec, 'none').map((i) => i.id)).toEqual(['x', 'z']);
    expect(modeInputs({}, 'a')).toEqual([]);
  });
  it('throws on inputs that are no array, as before', () => {
    expect(() => modeInputs({ inputs: 'x' }, 'a')).toThrow();
  });
});

describe('defaultIn and modeView', () => {
  const spec = normalizePage({
    modes: [{ id: 'a', defaults: { n: 5, z: null, o: { k: [1] }, s: '' } }, { id: 'b' }],
    inputs: [
      { id: 'n', type: 'number', default: 2 },
      { id: 'z', type: 'toggle', default: true },
      { id: 'o', type: 'text' },
      { id: 'w', type: 'text', default: 0 },
      { id: 's', type: 'text', default: 'in' },
      { id: 'q', type: 'text' },
    ],
  });
  it('the mode default covers the input default, null counts as none, falsy values count', () => {
    expect(defaultIn(spec, 'a', 'n')).toBe(5);
    expect(defaultIn(spec, 'b', 'n')).toBe(2);
    expect(defaultIn(spec, 'a', 'z')).toBe(true);
    expect(defaultIn(spec, 'a', 's')).toBe('');
    expect(defaultIn(spec, 'a', 'w')).toBe(0);
    expect(defaultIn(spec, 'none', 'w')).toBe(0);
    expect(defaultIn(spec, 'a', 'q')).toBeUndefined();
    expect(defaultIn(spec, 'a', 'missing')).toBeUndefined();
  });
  it('gives a copy of an object default', () => {
    const d = defaultIn(spec, 'a', 'o') as { k: number[] };
    expect(d).toEqual({ k: [1] });
    expect(d).not.toBe(spec.modes[0]?.defaults.o);
  });
  it('builds the view: own members, the source behind them, stand-ins for machine, list, setting', () => {
    const v = modeView(spec, 'a');
    expect(v.mode?.()).toBe('a');
    expect(v.modeById?.('b')?.id).toBe('b');
    expect(v.defaultOf?.('n')).toBe(5);
    expect(v.machine?.()).toBeNull();
    expect(v.list?.('x')).toBeNull();
    expect(v.setting?.('x')).toBeUndefined();
    const src = { machine: () => ({ env: { A: '1' } }), list: () => ['f'], setting: () => 7, defaultOf: () => 'src', extra: 1 };
    const w = modeView(spec, 'b', src);
    expect(w.machine?.()).toEqual({ env: { A: '1' } });
    expect(w.list?.('x')).toEqual(['f']);
    expect(w.defaultOf?.('n')).toBe(2); // the view's own, not the source's
    expect((w as unknown as { extra: number }).extra).toBe(1);
  });
  it('reads a spec that is a getter of the source', () => {
    const src = { get spec() { return 1; } };
    expect(modeView(spec, 'a', src).spec).toBe(spec);
  });
});
