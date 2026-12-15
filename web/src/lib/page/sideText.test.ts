import { describe, expect, it } from 'vitest';
import { IMAGE_PAGE_RAW } from './fixtures.test-util';
import { formatValue, freeTexts, genericRows, rowKind, stageState, statusText, verdictText } from './sideText';
import type { RowsPage } from './sideText';
import { modeOf, normalizePage } from './spec';
import type { PageInput } from './types';

describe('stageState', () => {
  const w = (path: string) => ({ path });
  const mk = (list: { path: string }[], jobs: { status: string }[], sel: string | null) => ({ waitingItems: () => list, jobs: () => jobs, selected: () => sel });
  it('the picked waiting image wins, even while a job runs', () => {
    const s = stageState(mk([w('a'), w('b')], [{ status: 'running' }], 'b'));
    expect(s.item).toEqual(w('b'));
    expect(s.running).toEqual({ status: 'running' });
    expect(s.active).toBe(s.running);
  });
  it('nothing picked: the oldest waiting one when nothing is active, else none', () => {
    expect(stageState(mk([w('a'), w('b')], [], null)).item).toEqual(w('a'));
    expect(stageState(mk([w('a')], [{ status: 'done' }], 'zz')).item).toEqual(w('a'));
    expect(stageState(mk([w('a')], [{ status: 'queued' }], null)).item).toBeNull();
    expect(stageState(mk([w('a')], [{ status: 'queued' }], null)).active).toEqual({ status: 'queued' });
    expect(stageState(mk([], [], null)).item).toBeNull();
  });
  it('a running job is the one in front of a queued one', () => {
    const s = stageState(mk([], [{ status: 'queued' }, { status: 'running' }], null));
    expect(s.running).toEqual({ status: 'running' });
    expect(s.active).toEqual({ status: 'running' });
  });
});

describe('verdictText and statusText', () => {
  const pend = { subfolder: 'gen/new/x' };
  it('the verdict of a waiting file', () => {
    expect(verdictText(undefined)).toBe('');
    expect(verdictText({ subfolder: 'gen/old' })).toBe('');
    expect(verdictText({ subfolder: 'gen/newer' })).toBe('');
    expect(verdictText({ subfolder: 'gen/new' })).toBe('待确认');
    expect(verdictText({ ...pend, verdict: 'keep' })).toBe('已放入素材库');
    expect(verdictText({ ...pend, verdict: 'discard' })).toBe('已丢弃');
    expect(verdictText({ ...pend, verdict: 'other' })).toBe('已处理');
    expect(verdictText({ ...pend, gone: true })).toBe('图片找不到了');
    expect(verdictText({ ...pend, gone: true }, '声音')).toBe('声音找不到了');
    expect(verdictText(pend, '声音')).toBe('待确认');
  });
  it('the line of each status', () => {
    expect(statusText({ status: 'queued' })).toBe('排队中');
    expect(statusText({ status: 'running' })).toBe('生成中');
    expect(statusText({ status: 'running', stage: '采样', value: 3, max: 20 })).toBe('采样 3/20');
    expect(statusText({ status: 'done' })).toBe('完成');
    expect(statusText({ status: 'done', started: 1000, ended: 1200 })).toBe('完成 · 用时 1 秒');
    expect(statusText({ status: 'done', started: 1000, ended: 13400 })).toBe('完成 · 用时 12 秒');
    expect(statusText({ status: 'done', files: [{ ...pend, verdict: 'keep' }] })).toBe('完成 · 已放入素材库');
    expect(statusText({ status: 'done', files: [pend] }, '声音')).toBe('完成 · 待确认');
    expect(statusText({ status: 'done', files: [{ subfolder: 'x' }] })).toBe('完成');
    expect(statusText({ status: 'error', error: '内存不够' })).toBe('失败：内存不够');
    expect(statusText({ status: 'error' })).toBe('失败：');
    expect(statusText({ status: 'cancelled' })).toBe('已取消');
    expect(statusText({ status: 'lost' })).toBe('找不到了（ComfyUI 可能重启过）');
    expect(statusText({ status: 'weird' })).toBe('weird');
  });
});

describe('formatValue, genericRows, freeTexts, rowKind', () => {
  const spec = normalizePage(IMAGE_PAGE_RAW);
  const page: RowsPage = {
    spec,
    modeById: (id) => modeOf(spec, id),
    setting: (id) => (id === 'extra_models' ? [{ filename: 'a.safetensors', name: 'Alpha | v2' }] : undefined),
  };
  const input = (id: string): PageInput => spec.inputs.find((i) => i.id === id) as PageInput;
  it('formatValue by type', () => {
    expect(formatValue({ type: 'toggle' }, true, page)).toBe('开');
    expect(formatValue({ type: 'toggle' }, 0, page)).toBe('关');
    expect(formatValue({ type: 'select', follow: '${F}' }, '', page)).toBe('跟随部署设置');
    expect(formatValue({ type: 'select', options: [{ value: 'a', label: 'A' }] }, 'a', page)).toBe('A');
    expect(formatValue({ type: 'select', options: ['a'] }, 'zz', page)).toBe('zz');
    expect(formatValue({ type: 'select', options: { list: 'm' }, names: { 'a.gguf': ['短', 'x'] } }, 'a.gguf', page)).toBe('短');
    expect(formatValue(input('size'), { aspect: 'custom', width: 640, height: 480 }, page)).toBe('640 × 480');
    expect(formatValue(input('size'), { aspect: '16:9', mp: 1, width: 1, height: 1 }, page)).toBe('1360 × 768');
    expect(formatValue(input('size'), { mp: 2 }, page)).toBe('2 MP（按原图比例）');
    expect(formatValue(input('size'), null, page)).toBe('null MP（按原图比例）');
    expect(formatValue(input('size'), { aspect: 'custom', mp: 1 }, page)).toBe('1 MP（按原图比例）');
    expect(formatValue(input('seed'), { value: 7, random: true }, page)).toBe('7');
    expect(formatValue(input('seed'), 8, page)).toBe('8');
    expect(formatValue(input('loras'), [{ name: 'a.safetensors', strength: 0.8 }, { name: 'zz', strength: 1 }], page)).toBe('Alpha · a.safetensors  ×0.8\nzz  ×1');
    expect(formatValue(input('loras'), null, page)).toBe('');
    expect(formatValue({ type: 'number' }, 3.5, page)).toBe('3.5');
    expect(formatValue({ type: 'text' }, 'x', page)).toBe('x');
    expect(formatValue({ type: 'images' }, [1, 2], page)).toBe('2 项');
  });
  it('genericRows: the mode, then every input of it that has a value', () => {
    const rows = genericRows(page, { mode: 'gen', plugin: 'img', steps: 30, prompt: 'a cat', count: 2, seed: { value: 5, random: false }, sampler: '', negative: '', images: [{ name: 'a' }], loras: [] });
    expect(rows).toEqual([['方式', '文生图'], ['提示词', 'a cat'], ['步数', '30'], ['数量', '2'], ['种子', '5'], ['LoRA', '']]);
  });
  it('genericRows: reads `form` when there is one; a select with follow keeps its empty value; an unknown mode is its id', () => {
    const sp = normalizePage({ modes: [{ id: 'm' }], inputs: [{ id: 's', type: 'select', follow: '${F}', options: ['a'] }, { id: 't', type: 'text', label: '字' }] });
    const pg: RowsPage = { spec: sp, modeById: (id) => modeOf(sp, id) };
    expect(genericRows(pg, { mode: 'm', form: { s: '', t: 'x', zz: 1 }, t: 'ignored' })).toEqual([['方式', undefined], ['s', '跟随部署设置'], ['字', 'x']]);
    expect(genericRows(pg, { mode: 'gone', t: 'x' })).toEqual([['方式', 'gone'], ['字', 'x']]);
    expect(genericRows(pg, {})).toEqual([['方式', '']]);
  });
  it('genericRows: an override changes the label shown', () => {
    const sp = normalizePage({ modes: [{ id: 'm', override: { t: { label: '改过' } } }], inputs: [{ id: 't', type: 'text', label: '字' }] });
    expect(genericRows({ spec: sp, modeById: (id) => modeOf(sp, id) }, { mode: 'm', t: 'x' })[1]).toEqual(['改过', 'x']);
  });
  it('freeTexts: the textareas with text, and the prompt', () => {
    expect(freeTexts(page, { prompt: ' p ', steps: 3 })).toEqual(new Set([' p ']));
    expect(freeTexts(page, { form: { prompt: 'q' }, prompt: '  ' })).toEqual(new Set(['q']));
    expect(freeTexts(page, { form: { prompt: 'q' }, prompt: 'p2' })).toEqual(new Set(['q', 'p2']));
    expect(freeTexts(page, { form: { steps: 'x' } })).toEqual(new Set());
    expect(freeTexts(page, {})).toEqual(new Set());
    expect(freeTexts({ spec: {} }, { prompt: 'x' })).toEqual(new Set(['x']));
  });
  it('rowKind: free texts and long ones are text, lists and medium ones wide', () => {
    const texts = new Set(['free']);
    expect(rowKind(texts, 'free')).toBe('text');
    expect(rowKind(texts, 'a\nb')).toBe('wide');
    expect(rowKind(texts, 'short')).toBe('');
    expect(rowKind(texts, 'x'.repeat(20))).toBe('');
    expect(rowKind(texts, 'x'.repeat(21))).toBe('wide');
    expect(rowKind(texts, 'x'.repeat(160))).toBe('wide');
    expect(rowKind(texts, 'x'.repeat(161))).toBe('text');
    expect(rowKind(texts, '字'.repeat(10))).toBe('');
    expect(rowKind(texts, '字'.repeat(11))).toBe('wide');
    expect(rowKind(texts, '字'.repeat(80))).toBe('wide');
    expect(rowKind(texts, '字'.repeat(81))).toBe('text');
    expect(rowKind(texts, '')).toBe('');
  });
});
