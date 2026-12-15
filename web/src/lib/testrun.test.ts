import { describe, expect, it } from 'vitest';
import {
  KIND_TEXT, buildView, describeView, factsText, failureLine, failureText, jsonText, jumpText, metaOf, modeOptions, parseValues, timingText,
} from './testrun';

describe('KIND_TEXT and failureText', () => {
  it('names every kind of the build box in words', () => {
    expect(KIND_TEXT['user']).toBe('给用户的提示（cg.error）');
    expect(KIND_TEXT['error']).toBe('运行出错');
    expect(KIND_TEXT['timeout']).toBe('运行超时');
    expect(KIND_TEXT['missing']).toBe('没有这个函数');
    expect(KIND_TEXT['size']).toBe('结果不对');
    expect(KIND_TEXT['crash']).toBe('隔离环境出错');
    expect(KIND_TEXT['unsupported']).toBe('这个浏览器不支持');
    expect(KIND_TEXT['load']).toBe('加载出错');
    expect(KIND_TEXT['json']).toBe('输入不对');
    expect(KIND_TEXT['order']).toBe('还不能运行');
  });
  it('says the kind, then the message', () => {
    expect(failureText({ kind: 'error', message: 'TypeError: x' })).toBe('运行出错：TypeError: x');
    expect(failureText({ kind: 'json', message: 'form.values 不是 JSON：x' })).toBe('输入不对：form.values 不是 JSON：x');
  });
  it('says 出错 for a kind it does not know and for a value that is no error', () => {
    expect(failureText({ kind: 'weird', message: 'm' })).toBe('出错：m');
    expect(failureText(new Error('boom'))).toBe('出错：boom');
    expect(failureText('plain')).toBe('出错：plain');
    expect(failureText(null)).toBe('出错：null');
    expect(failureText(undefined)).toBe('出错：undefined');
    expect(failureText({ kind: 'crash' })).toBe('隔离环境出错：[object Object]');
  });
});

describe('failureLine and jumpText', () => {
  it('has a place only when the failure names a line', () => {
    expect(failureLine({ kind: 'error', message: 'm', line: 7, column: 3 })).toEqual({ line: 7, column: 3 });
    expect(failureLine({ kind: 'error', message: 'm', line: 0 })).toBeNull();
    expect(failureLine({ kind: 'error', message: 'm' })).toBeNull();
    expect(failureLine(null)).toBeNull();
    expect(failureLine('x')).toBeNull();
  });
  it('writes the button', () => {
    expect(jumpText(12)).toBe('跳到第 12 行');
  });
});

describe('factsText', () => {
  it('names the machine, with its variant when it has one', () => {
    expect(factsText(true, { label: 'GPU A100', variant_name: '' })).toBe('机器：GPU A100；列表取自这台机器（还没读到的是 null）。');
    expect(factsText(true, { label: 'GPU A100', variant_name: '40 GB' })).toBe('机器：GPU A100 · 40 GB；列表取自这台机器（还没读到的是 null）。');
  });
  it('says there is none', () => {
    const none = '没有选机器：机器上的列表是空的，缺少的文件会被列出来。';
    expect(factsText(false, null)).toBe(none);
    expect(factsText(true, null)).toBe(none);
    expect(factsText(false, { label: 'x' })).toBe(none);
  });
});

describe('modeOptions', () => {
  it('writes label and id', () => {
    expect(modeOptions([{ id: 't2i', label: '文生图' }, { id: 'i2i', label: '图生图' }])).toEqual([
      { value: 't2i', label: '文生图（t2i）' }, { value: 'i2i', label: '图生图（i2i）' },
    ]);
  });
});

describe('parseValues', () => {
  it('reads JSON', () => {
    expect(parseValues('{"a": 1}')).toEqual({ ok: true, value: { a: 1 } });
  });
  it('says what is wrong with a text that is none', () => {
    const r = parseValues('{"a": ');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message.startsWith('form.values 不是 JSON：')).toBe(true);
  });
});

describe('jsonText and timingText', () => {
  it('indents by two; no value is an empty text', () => {
    expect(jsonText({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(jsonText(undefined)).toBe('');
  });
  it('names the isolation', () => {
    expect(timingText(12, 'worker')).toBe('用时 12 毫秒 · 隔离环境：Worker');
    expect(timingText(12, 'frame')).toBe('用时 12 毫秒 · 隔离环境：frame');
    expect(timingText(0, null)).toBe('用时 0 毫秒 · 隔离环境：frame');
  });
});

describe('metaOf', () => {
  const spec = { inputs: [{ id: 'seed' }, { id: 'prompt', prompt: true }] };
  it('without meta from build: plugin, mode, the trimmed prompt and the form', () => {
    expect(metaOf(spec, 'p', {}, 't2i', { prompt: '  hi ', seed: 1 })).toEqual({ plugin: 'p', mode: 't2i', prompt: 'hi', form: { prompt: '  hi ', seed: 1 } });
    expect(metaOf(spec, 'p', null, 't2i', { prompt: 5 })).toEqual({ plugin: 'p', mode: 't2i', prompt: undefined, form: { prompt: 5 } });
  });
  it('with meta: what it leaves out is added, what it says stays', () => {
    expect(metaOf(spec, 'p', { meta: { a: 1 } }, 't2i', { prompt: ' x' })).toEqual({ a: 1, plugin: 'p', mode: 't2i', prompt: 'x' });
    expect(metaOf(spec, 'p', { meta: { plugin: 'q', mode: 'm', prompt: 'own' } }, 't2i', { prompt: 'x' })).toEqual({ plugin: 'q', mode: 'm', prompt: 'own' });
  });
  it('a page with no prompt input adds no prompt', () => {
    expect(metaOf({ inputs: [{ id: 'a' }] }, 'p', { meta: {} }, 'm', { a: 'x' })).toEqual({ plugin: 'p', mode: 'm' });
  });
});

describe('buildView', () => {
  const spec = { progress: { stages: { KSampler: '采样' } } };
  const built = {
    prompt: { 10: { class_type: 'SaveImage', inputs: { a: 1 } }, 2: { class_type: 'KSampler', inputs: {} }, b: { inputs: null } },
    labels: { 10: '保存' },
    missing: ['a.safetensors', 'b.safetensors'],
    missing_note: '去下载',
  };
  it('orders the nodes by number, then by name, and writes the four sections', () => {
    const v = buildView(spec, built, { plugin: 'p' });
    expect(v.flow.map((n) => n.summary)).toEqual(['2 · KSampler', '10 · SaveImage', 'b · ?']);
    expect(v.flow[1]?.inputs).toBe('{\n  "a": 1\n}');
    expect(v.flow[2]?.inputs).toBe('null');
    expect(v.labels).toBe('2  KSampler：采样\n10  SaveImage：保存\nb  undefined：undefined');
    expect(v.params).toBe('{\n  "plugin": "p"\n}');
    expect(v.missing).toBe('a.safetensors\nb.safetensors\n\n去下载');
  });
  it('says so when there is nothing', () => {
    const v = buildView({ progress: { stages: {} } }, {}, {});
    expect(v.flow).toEqual([]);
    expect(v.labels).toBe('（没有）');
    expect(v.missing).toBe('没有');
  });
});

describe('describeView', () => {
  it('a list of pairs is rows; entries that are no pairs are left out', () => {
    expect(describeView([['方式', 't2i'], ['空', null], 'x', [3, 4]])).toEqual({ rows: [['方式', 't2i'], ['空', ''], ['3', '4']] });
  });
  it('anything else is its JSON', () => {
    expect(describeView({ a: 1 })).toEqual({ text: '{\n  "a": 1\n}' });
    expect(describeView(undefined)).toEqual({ text: '' });
  });
});
