import { describe, expect, it } from 'vitest';
import {
  NO_BUILD,
  buildBroken,
  buildBrokenText,
  buildCtx,
  buildNote,
  computeHint,
  dryKeyOf,
  emptyLists,
  fileShares,
  fileTargets,
  jobCount,
  loadStateOf,
  looksAudio,
  machineSigOf,
  missingText,
  modelNameOf,
  noPageView,
  parseSaved,
  pastedFiles,
  placeholderText,
  respec,
  settingsView,
  storedForms,
  submitLabel,
  type BuildState,
  type HintInput,
} from './genpage';
import { normalizePage } from './page';

const ok = (over: Partial<BuildState> = {}): BuildState => ({ key: 'p@1', state: 'ok', fns: ['build'], error: null, ...over });
const hint = (over: Partial<HintInput> = {}): string =>
  computeHint({ placeholder: '', name: '生图', ready: true, refusal: '', listsKnown: true, listsError: '', dryError: '', dryResult: null, ...over });
const file = (name: string, type = ''): File => ({ name, type }) as File;

describe('the build note', () => {
  it('is only for a build.js that is broken: not loaded, not runnable, or without parse() on an http page', () => {
    expect(buildBroken('comfyui', NO_BUILD)).toBe(false);
    expect(buildBroken('comfyui', ok())).toBe(false);
    expect(buildBroken('comfyui', ok({ state: 'error' }))).toBe(true);
    expect(buildBroken('comfyui', ok({ state: 'unsupported' }))).toBe(true);
    expect(buildBroken('http', ok())).toBe(true);
    expect(buildBroken('http', ok({ fns: ['build', 'parse'] }))).toBe(false);
  });

  it('words a syntax error with its line, a missing file, a crash and a missing parse()', () => {
    const err = (e: BuildState['error']): BuildState => ok({ state: 'error', error: e });
    expect(buildBrokenText('坏脚本', 'comfyui', err({ kind: 'load', message: 'SyntaxError: x', line: 2 }), 'build.js')).toBe('「坏脚本」的 build.js 第 2 行有错误：SyntaxError: x。在「插件」页「编辑」里改好后刷新。');
    expect(buildBrokenText('坏脚本', 'comfyui', err({ kind: 'fetch', message: '文件不存在' }), 'build.js')).toBe('读不到「坏脚本」的 build.js（build.js）：文件不存在');
    expect(buildBrokenText('坏脚本', 'comfyui', err({ kind: 'crash', message: '' }), 'build.js')).toBe('「坏脚本」的 build.js 有错误：加载失败。在「插件」页「编辑」里改好后刷新。');
    expect(buildBrokenText('语音', 'http', ok(), 'build.js')).toBe('「语音」的 build.js 没有 parse()：runner: http 要用它读服务的回复');
    expect(buildBrokenText('x', 'comfyui', ok({ state: 'unsupported', error: { message: '换个浏览器' } }), 'build.js')).toBe('换个浏览器');
    expect(buildBrokenText('x', 'comfyui', ok({ state: 'unsupported' }), 'build.js')).toBe('这个浏览器不能隔离运行插件脚本');
  });

  it('has 编辑 for an error, not for an unsupported browser; the unsupported note says what to do', () => {
    expect(buildNote('生图', 'comfyui', ok(), 'build.js')).toBeNull();
    const e = buildNote('生图', 'comfyui', ok({ state: 'error', error: { kind: 'load', message: 'm', line: 3 } }), 'build.js');
    expect(e && e.edit).toBe(true);
    const u = buildNote('生图', 'comfyui', ok({ state: 'unsupported' }), 'build.js');
    expect(u && u.edit).toBe(false);
    expect(u && u.text).toContain('换一个新版的 Edge、Chrome、Firefox 或 Safari 再试。');
  });
});

describe('the hint line', () => {
  it('is empty when all is in order', () => {
    expect(hint()).toBe('');
  });

  it('says in this order: a placeholder, not running, a refusal, lists being read, a bug, the files the machine lacks', () => {
    expect(hint({ placeholder: 'x', ready: false })).toBe('还没有接模型，现在不能生成。');
    expect(hint({ ready: false, refusal: 'r' })).toBe('「生图」没有运行，暂时生成不了；「素材库」里的图片照样能看。');
    expect(hint({ refusal: '先写提示词', listsKnown: false })).toBe('先写提示词');
    expect(hint({ listsKnown: false })).toBe('正在读取机器上的模型…');
    expect(hint({ listsKnown: false, listsError: '读不到' })).toBe('读不到');
    expect(hint({ dryError: '「生图」的 build.js 出错：x', dryResult: { missing: ['a'] } })).toBe('「生图」的 build.js 出错：x');
    expect(hint({ dryResult: { missing: ['a.safetensors', 'b.safetensors'] } })).toBe('机器上没有这些模型：a.safetensors、b.safetensors');
    expect(hint({ dryResult: { missing: ['a'], missing_note: '缺少 a' } })).toBe('缺少 a');
    expect(hint({ dryResult: { missing: [] } })).toBe('');
  });

  it('missingText is the same words for a refused submit', () => {
    expect(missingText({ missing: ['a'] })).toBe('机器上没有这些模型：a');
    expect(missingText({ missing: ['a'], missing_note: 'n' })).toBe('n');
    expect(missingText({ missing: [] })).toBe('');
    expect(missingText(null)).toBe('');
    expect(missingText({})).toBe('');
  });
});

describe('the submit button', () => {
  const spec = normalizePage({ runner: 'comfyui', submit: { label: '合成', many: '合成 {n} 段' } });
  it('says how many jobs go: 1 to 32', () => {
    expect(submitLabel(spec, 1)).toBe('合成');
    expect(submitLabel(spec, 3)).toBe('合成 3 段');
    expect(submitLabel(spec, 99)).toBe('合成 32 段');
    expect(submitLabel(spec, 0)).toBe('合成');
    expect(submitLabel(spec, 'x')).toBe('合成');
    expect(submitLabel(normalizePage({}), 2)).toBe('生成 2 张');
    expect(jobCount(2.6)).toBe(3);
  });
});

describe('placeholder words', () => {
  it('start with 还没有接模型 once', () => {
    expect(placeholderText('还没有接模型：等 IndexTTS')).toBe('还没有接模型：等 IndexTTS');
    expect(placeholderText('等 IndexTTS')).toBe('还没有接模型：等 IndexTTS');
    expect(placeholderText('还没有接模型: x')).toBe('还没有接模型：x');
  });
});

describe('what build.js gets', () => {
  it('the settings without the secret ones, copied', () => {
    const s = { a: [1], tok: { set: true } };
    const v = settingsView({ settings: s, settings_schema: [{ id: 'tok', type: 'secret' }, { id: 'a', type: 'text' }] });
    expect(v).toEqual({ a: [1] });
    expect(v['a']).not.toBe(s.a);
  });

  it('the ctx: the machine with its env copied, the lists copied, dry, a default job', () => {
    const spec = normalizePage({ runner: 'comfyui' });
    const lists = { l: ['a'] };
    const m = { label: 'GPU', vram_gb: 15, variant: 'v', variant_name: 'V', env: { A: '1' } };
    const c = buildCtx('p', spec, m, lists, { s: 1 }, null, true);
    expect(c).toMatchObject({ plugin: 'p', dry: true, job: { index: 0, count: 1, stamp: '', prefix: '' }, settings: { s: 1 }, machine: { label: 'GPU', env: { A: '1' } } });
    expect(c.lists).toEqual(lists);
    expect(c.lists).not.toBe(lists);
    expect(buildCtx('p', spec, null, {}, {}, { index: 1, count: 2, stamp: 's', prefix: 'x' }, false).job.index).toBe(1);
  });

  it('a test run without a machine has every list known and empty', () => {
    const spec = normalizePage({ runner: 'comfyui' });
    expect(emptyLists(buildCtx('p', spec, null, { a: null, b: ['x'] }, {}, null, false)).lists).toEqual({ a: [], b: [] });
    expect(emptyLists(buildCtx('p', spec, { label: 'G', vram_gb: null, variant: '', variant_name: '', env: {} }, { a: null }, {}, null, false)).lists).toEqual({ a: null });
  });

  it('the dry key changes with the values, the lists, the env and the settings', () => {
    const spec = normalizePage({ runner: 'comfyui' });
    const ctx = (lists: Record<string, unknown>, env: Record<string, unknown>) => buildCtx('p', spec, { label: 'G', vram_gb: 1, variant: '', variant_name: '', env }, lists, {}, null, true);
    const k = dryKeyOf('p@1', 'm', { a: 1 }, ctx({}, {}));
    expect(dryKeyOf('p@1', 'm', { a: 1 }, ctx({}, {}))).toBe(k);
    expect(dryKeyOf('p@2', 'm', { a: 1 }, ctx({}, {}))).not.toBe(k);
    expect(dryKeyOf('p@1', 'm', { a: 2 }, ctx({}, {}))).not.toBe(k);
    expect(dryKeyOf('p@1', 'm', { a: 1 }, ctx({ l: [] }, {}))).not.toBe(k);
    expect(dryKeyOf('p@1', 'm', { a: 1 }, ctx({}, { E: 1 }))).not.toBe(k);
  });

  it('the name of the model 扩写 uses', () => {
    const named = { id: 'unet', names: { 'a/b.safetensors': ['SFT 高画质', 'x'] } };
    expect(modelNameOf(named, 'a/b.safetensors')).toBe('SFT 高画质');
    expect(modelNameOf({ id: 'unet' }, 'models\\sub\\Qwen3-9B.gguf')).toBe('Qwen3-9B');
    expect(modelNameOf({ id: 'unet' }, '')).toBe('');
    expect(modelNameOf(null, 'x')).toBe('');
    expect(modelNameOf({ id: 'u' }, 5)).toBe('');
  });

  it('the machine signature changes with the machine, its variant and env, and whether it runs', () => {
    const a = machineSigOf('m', { variant: 'v', env: { A: 1 } }, true);
    expect(machineSigOf('m', { variant: 'v', env: { A: 1 } }, true)).toBe(a);
    expect(machineSigOf('m', { variant: 'w', env: { A: 1 } }, true)).not.toBe(a);
    expect(machineSigOf('m', { variant: 'v', env: { A: 2 } }, true)).not.toBe(a);
    expect(machineSigOf('m', { variant: 'v', env: { A: 1 } }, false)).not.toBe(a);
    expect(machineSigOf('', null, false)).toBe('["",null,null,false]');
  });
});

describe('dropped and pasted files', () => {
  const spec = (inputs: object[]) => normalizePage({ runner: 'comfyui', modes: [{ id: 'm' }], inputs });
  const inputsOf = (s: ReturnType<typeof spec>) => s.inputs;

  it('a sound is told by its type, else by its extension', () => {
    expect(looksAudio(file('a.wav'))).toBe(true);
    expect(looksAudio(file('a', 'audio/ogg'))).toBe(true);
    expect(looksAudio(file('a.PNG', 'image/png'))).toBe(false);
    expect(looksAudio(file('a.opus', ''))).toBe(true);
  });

  it('go to the first picture input and the first sound input', () => {
    const t = fileTargets(inputsOf(spec([{ id: 'a', type: 'text' }, { id: 'p1', type: 'images' }, { id: 'p2', type: 'images' }, { id: 's', type: 'audio' }])));
    expect(t.images?.id).toBe('p1');
    expect(t.audio?.id).toBe('s');
    const shares = fileShares(t, [file('a.png', 'image/png'), file('b.wav', 'audio/wav'), file('c.jpg', 'image/jpeg')]);
    expect(shares.map((x) => [x.kind, x.input.id, x.files.map((f) => f.name)])).toEqual([['images', 'p1', ['a.png', 'c.jpg']], ['audio', 's', ['b.wav']]]);
    expect(fileShares(t, [file('a.png', 'image/png')]).map((x) => x.kind)).toEqual(['images']);
  });

  it('a mode with one kind of input gives it every file', () => {
    const pics = fileTargets(inputsOf(spec([{ id: 'p', type: 'images' }])));
    expect(fileShares(pics, [file('a.wav')]).map((x) => [x.kind, x.files.length])).toEqual([['images', 1]]);
    const snd = fileTargets(inputsOf(spec([{ id: 's', type: 'audio' }])));
    expect(fileShares(snd, [file('a.png'), file('b.png')]).map((x) => [x.kind, x.files.length])).toEqual([['audio', 2]]);
    expect(fileShares(fileTargets([]), [file('a.png')])).toEqual([]);
  });

  it('a paste keeps pictures and sounds only', () => {
    expect(pastedFiles([file('a', 'image/png'), file('b', 'text/plain'), file('c', 'audio/wav')]).map((f) => f.name)).toEqual(['a', 'c']);
    expect(pastedFiles(null)).toEqual([]);
  });
});

describe('the state of a page', () => {
  const spec = normalizePage({
    runner: 'comfyui',
    modes: [{ id: 'a', label: 'A', defaults: { n: 5 } }, { id: 'b', label: 'B' }],
    inputs: [{ id: 'p', type: 'text', default: 'x' }, { id: 'n', type: 'number', min: 1, max: 9, default: 2 }],
  });
  const src = {};

  it('parses what the browser holds: a {mode, forms}, else nothing', () => {
    expect(parseSaved(null)).toBeNull();
    expect(parseSaved('not json')).toBeNull();
    expect(parseSaved('[1]')).toBeNull();
    expect(parseSaved('{"v":1,"mode":"b"}')).toEqual({ mode: 'b', forms: {} });
    expect(parseSaved('{"mode":"b","forms":{"a":{"p":"q"}}}')).toEqual({ mode: 'b', forms: { a: { p: 'q' } } });
  });

  it('loads every mode from what was saved and the defaults; a mode the spec lacks is kept apart; the mode is the saved one or the first', () => {
    const s = loadStateOf(spec, { mode: 'b', forms: { a: { p: 'saved' }, gone: { p: 'z' } } }, src);
    expect(s.mode).toBe('b');
    expect(s.forms['a']).toMatchObject({ p: 'saved', n: 5 });
    expect(s.forms['b']).toMatchObject({ p: 'x', n: 2 });
    expect(s.otherForms).toEqual({ gone: { p: 'z' } });
    expect(loadStateOf(spec, null, src).mode).toBe('a');
    expect(loadStateOf(spec, { mode: 'nope', forms: {} }, src).mode).toBe('a');
  });

  it('stores every mode\'s form and the modes the spec lacks', () => {
    const s = loadStateOf(spec, { mode: 'a', forms: { gone: { p: 'z' } } }, src);
    expect(Object.keys(storedForms(spec, s.forms, s.otherForms)).sort()).toEqual(['a', 'b', 'gone']);
  });

  it('makes the forms again for a new spec: values stay, a new mode gets its defaults, a dropped mode is kept apart, the mode moves when it is gone', () => {
    const live = loadStateOf(spec, { mode: 'b', forms: { a: { p: 'typed' } } }, src);
    const next = normalizePage({
      runner: 'comfyui',
      modes: [{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }],
      inputs: [{ id: 'p', type: 'text', default: 'x' }, { id: 'n', type: 'number', min: 1, max: 9, default: 3 }],
    });
    const r = respec(spec, next, 'b', live.forms, live.otherForms, src);
    expect(r.forms['a']).toMatchObject({ p: 'typed' });
    expect(r.forms['c']).toMatchObject({ p: 'x', n: 3 });
    expect('b' in r.forms).toBe(false);
    expect(r.otherForms['b']).toBeTruthy();
    expect(r.mode).toBe('a');
  });

  it('keeps the pictures not uploaded yet when a spec changes, cut to the mode\'s limit', () => {
    const withFiles = normalizePage({ runner: 'comfyui', modes: [{ id: 'a', label: 'A' }], inputs: [{ id: 'img', type: 'images', max: 2 }] });
    const live = { a: { img: [{ name: 'x' }, { file: 1, url: 'u' }, { file: 2, url: 'v' }] } };
    const r = respec(withFiles, withFiles, 'a', live, {}, src);
    expect((r.forms['a']?.['img'] as unknown[]).length).toBe(2);
  });
});

describe('a plugin without a generated page', () => {
  const machines = [{ session: 's1', instances: [{ plugin: 'p', phase: 'failed', connected: true, url: null }] }, { session: 's2', instances: [{ plugin: 'p', phase: 'ready', connected: true, url: '/p/x/' }] }];
  it('says there is no page description, where it runs, and the interface of a machine that runs it', () => {
    const v = noPageView({ id: 'p', name: 'P', page: null }, machines);
    expect(v.note).toEqual({ text: '这个插件没有页面描述（plugin.yaml 里没有 page: 一段），这里只显示它部署在哪里。', error: false, update: null });
    expect(v.state).toBe('部署在 s1（失败）、s2（运行中）');
    expect(v.open).toBe('/p/x/');
    expect(noPageView({ id: 'p', name: 'P', page: null }, []).state).toBe('还没有部署到机器上：在「插件」页部署。');
  });

  it('a runner the panel does not support, problems, a stage-1 copy with a built-in version, a placeholder', () => {
    expect(noPageView({ id: 'p', name: 'P', page: { runner: 'x' } }, []).note.text).toBe('这个插件的页面要用「x」运行，面板还不支持。');
    const bad = noPageView({ id: 'p', name: 'P', page: {}, problems: [{ message: '错了' }] }, machines);
    expect(bad.note).toEqual({ text: '插件文件有错误，画不出它的页面：先在「插件」页「编辑」里改好。', error: true, update: null });
    expect(bad.state).toBe('插件文件有错误，修好前不能部署：错了');
    const stale = noPageView({ id: 'p', name: 'P', page: { legacy: 'moss-gen' }, problems: [{ message: '旧版' }], builtin: { version: '1.1.0' } }, []);
    expect(stale.note.update).toBe('1.1.0');
    expect(stale.note.error).toBe(true);
    expect(stale.note.text).toContain('内置版本 1.1.0');
    expect(noPageView({ id: 'p', name: 'P', page: { legacy: 'x' }, problems: [{ message: 'm' }] }, []).note.text).toContain('page: legacy');
    expect(noPageView({ id: 'p', name: 'P', page: null, placeholder: '还没有接模型：等一等' }, []).state).toBe('还没有接模型：等一等');
  });
});
