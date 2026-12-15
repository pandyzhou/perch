import { describe, expect, it } from 'vitest';
import { IMAGE_PAGE_RAW, TTS_PAGE_RAW } from './fixtures.test-util';
import { normalizePage } from './spec';
import { ownPageNote, paramRows, planActions, usedImages, verdictPlan, type ActionsPage, type ParamsPage } from './viewActions';

const ACTIONS = [
  { do: 'reuse', label: '复用参数' },
  { do: 'copy', label: '复制提示词' },
  { do: 'send', label: '拿去改图', mode: 'edit', input: 'images' },
  { do: 'send', label: '拿去图生图', mode: 'img2img', input: 'images' },
];
const spec = normalizePage({ ...IMAGE_PAGE_RAW, actions: ACTIONS });
const page = (over: Partial<ActionsPage> = {}): ActionsPage => ({ spec, modeById: (id) => spec.modes.find((m) => m.id === id) ?? null, ...over });
const item = { params: { mode: 'gen', prompt: 'a cat' } };

describe('planActions', () => {
  it('the actions in the spec\'s order: 复用参数 (primary), the prompt copy, the 拿去… ones', () => {
    const plan = planActions(page(), item, false);
    expect(plan.map((p) => [p.what, p.label, p.cls, p.send])).toEqual([
      ['reuse', '复用参数', 'small primary', false],
      ['copy', '复制提示词', 'small', false],
      ['send', '拿去改图', 'small', true],
      ['send', '拿去图生图', 'small', true],
    ]);
  });
  it('the enlarged view has no 复制提示词 (the prompt has its own 复制)', () => {
    expect(planActions(page(), item, true).map((p) => p.label)).toEqual(['复用参数', '拿去改图', '拿去图生图']);
  });
  it('a waiting picture\'s 复用参数 is not the main button', () => {
    expect(planActions(page(), { ...item, waiting: {} }, true)[0]?.cls).toBe('small');
  });
  it('a picture of another page (or none) has no 复用参数 and no copy, but the sends stay', () => {
    expect(planActions(page({ canReuse: () => false }), item, false).map((p) => p.label)).toEqual(['拿去改图', '拿去图生图']);
    expect(planActions(page(), {}, false).map((p) => p.label)).toEqual(['拿去改图', '拿去图生图']);
    expect(planActions(page(), { params: { mode: 'gone' } }, false).map((p) => p.what)).toEqual(['send', 'send']);
  });
  it('a send the page cannot take is left out', () => {
    const only = planActions(page({ canSend: (_i, a) => (a as { mode: string }).mode === 'edit' }), item, false);
    expect(only.filter((p) => p.send).map((p) => p.label)).toEqual(['拿去改图']);
  });
  it('the first 复用参数 is the one that is checked against fromParams', () => {
    const two = { spec: { actions: [{ do: 'reuse' }, { do: 'reuse', label: '再来' }] }, canReuse: () => true };
    const plan = planActions(two, item, false);
    expect(plan.map((p) => [p.label, p.check])).toEqual([['复用参数', true], ['再来', false]]);
  });
  it('a page without actions, and the unknown ones, give nothing', () => {
    expect(planActions({ spec: {} }, item, false)).toEqual([]);
    expect(planActions({ spec: { actions: [{ do: 'other' }, 'x'] } }, item, false)).toEqual([]);
  });
  it('a chat page: the one 拿去对话 and no 复用参数', () => {
    const chat = { spec: normalizePage({ layout: 'chat', actions: [{ do: 'send', label: '拿去对话' }] }), canReuse: () => false, canSend: () => true };
    expect(planActions(chat, item, true).map((p) => [p.what, p.label])).toEqual([['send', '拿去对话']]);
  });
});

describe('verdictPlan', () => {
  it('放入素材库 (primary) then 丢弃, for a waiting picture only', () => {
    expect(verdictPlan({ waiting: { path: 'p' } })).toEqual([
      { label: '放入素材库', cls: 'small primary', keep: true },
      { label: '丢弃', cls: 'small', keep: false },
    ]);
    expect(verdictPlan({})).toEqual([]);
  });
});

describe('paramRows', () => {
  const rowsPage = (actions: unknown[] = []): ParamsPage => {
    const sp = normalizePage({ ...IMAGE_PAGE_RAW, actions });
    return { spec: sp, modeById: (id) => sp.modes.find((m) => m.id === id) ?? null };
  };
  const long = '一只猫坐在窗台上看雨，'.repeat(20);
  const meta = { mode: 'gen', prompt: long, form: { prompt: long, steps: 30, size: { aspect: '1:1', mp: 1, width: 1024, height: 1024 } } };
  it('the generic rows: the mode first, the free texts in blocks of their own before the rest', () => {
    const rows = paramRows(rowsPage(), meta, null);
    expect(rows[0]).toMatchObject({ label: '提示词', value: long, kind: 'text' });
    expect(rows.slice(1).map((r) => r.label)).toEqual(['方式', '画面比例', '步数']);
    expect(rows.find((r) => r.label === '方式')).toMatchObject({ value: '文生图', kind: '' });
  });
  it('rows of describe() are used as they are: blank values go, a long or many-line one is wide', () => {
    const rows = paramRows(rowsPage(), { mode: 'gen' }, [['A', 'x'], ['B', ''], ['C', '1\n2'], ['D', 'y'.repeat(25)], 'bad', ['E', 3]]);
    expect(rows.map((r) => [r.label, r.value, r.kind])).toEqual([['A', 'x', ''], ['C', '1\n2', 'wide'], ['D', 'y'.repeat(25), 'wide'], ['E', '3', '']]);
  });
  it('a page that offers 复制提示词 shows the prompt first when the rows lack it, labelled by the prompt input', () => {
    const rows = paramRows(rowsPage([{ do: 'copy' }]), { mode: 'gen', prompt: 'a cat' }, [['步数', '30']]);
    expect(rows.map((r) => [r.label, r.value])).toEqual([['提示词', 'a cat'], ['步数', '30']]);
    expect(rows[0]?.kind).toBe('text');
    expect(paramRows(rowsPage([{ do: 'copy' }]), { mode: 'gen', prompt: 'a cat' }, [['词', 'a cat']]).map((r) => r.label)).toEqual(['词']);
    expect(paramRows(rowsPage(), { mode: 'gen', prompt: 'a cat' }, [['步数', '30']]).map((r) => r.label)).toEqual(['步数']);
  });
  it('a prompt that is only blanks is not added', () => {
    expect(paramRows(rowsPage([{ do: 'copy' }]), { mode: 'gen', prompt: '  ' }, [['步数', '30']]).map((r) => r.label)).toEqual(['步数']);
  });
});

describe('usedImages', () => {
  const sp = normalizePage(IMAGE_PAGE_RAW);
  it('the names the job recorded, else the names in the form\'s images inputs', () => {
    expect(usedImages({ spec: sp }, { inputs: ['a.png', 3, 'b.png'] })).toEqual(['a.png', 'b.png']);
    expect(usedImages({ spec: sp }, { form: { images: [{ name: 'c.png' }, null, { name: 'd.png' }] } })).toEqual(['c.png', 'd.png']);
    expect(usedImages({ spec: sp }, { mode: 'gen' })).toEqual([]);
    expect(usedImages({ spec: normalizePage(TTS_PAGE_RAW) }, { form: { voice: [{ name: 'v.wav' }] } })).toEqual([]);
  });
});

describe('ownPageNote', () => {
  it('names the page, and the web UI the picture may come from', () => {
    expect(ownPageNote('MOSS 生图', 'ComfyUI')).toBe('不是「MOSS 生图」页面生成的（比如在 ComfyUI 里生成），没有记录参数。');
    expect(ownPageNote('语音', '')).toBe('不是「语音」页面生成的，没有记录参数。');
  });
});
