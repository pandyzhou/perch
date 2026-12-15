import { describe, expect, test } from 'vitest';
import {
  agentChip, agentNote, chosenRows, classifyInstall, declaredVram, deployDot, deployRows, deploySum, deleteAsk, enabledPlugins, errorLines,
  fittingPlugins, instanceKind, instancePhaseText, instanceTimes, liveVramLine, onlyFitting, plugApiModel, plugBlocker, plugEmpty,
  plugFacts, plugGb, plugProblemText, plugVram, redeployVariant, stopAsk, variantLabel,
} from './plugins';
import { inst, machine, plugin } from './fixtures.test-util';

const required = { id: 'url', type: 'text', label: '模型链接', required: true };
const variants = [{ id: 'small', name: '小模型', vram_gb: 6 }, { id: 'large', name: '大模型', vram_gb: 18 }];

describe('why a plugin cannot be deployed', () => {
  test('problems in its files come first', () => {
    const bad = plugin({ problems: [{ file: 'plugin.yaml', line: 1, column: 1, message: 'x' }], placeholder: 'later' });
    expect(plugBlocker(bad, machine())).toBe('插件文件有错误：先在「编辑」里改好');
  });
  test('a placeholder says why', () => {
    expect(plugBlocker(plugin({ placeholder: '还没有接模型' }), machine())).toBe('「插件一」还不能部署：还没有接模型');
  });
  test('a required setting that is empty names its label', () => {
    expect(plugBlocker(plugin({ settings_schema: [required], settings: { url: ' ' } }), machine())).toBe('先在设置里填写「模型链接」');
    expect(plugBlocker(plugin({ settings_schema: [required], settings: { url: 'https://x' } }), machine())).toBe('');
  });
  test('a plugin that needs a GPU is refused on a machine without one', () => {
    expect(plugBlocker(plugin({ gpu: 'required' }), machine({ label: 'TPU v6e1' }))).toBe('需要 GPU，这台机器没有');
    expect(plugBlocker(plugin({ gpu: 'required' }), machine({ label: 'GPU L4' }))).toBe('');
    expect(plugBlocker(plugin({ gpu: 'optional' }), machine({ label: 'TPU v6e1' }))).toBe('');
  });
});

test('what counts as empty for a required setting', () => {
  expect(plugEmpty({ type: 'secret' }, { set: false })).toBe(true);
  expect(plugEmpty({ type: 'secret' }, { set: true })).toBe(false);
  expect(plugEmpty({ type: 'text' }, null)).toBe(true);
  expect(plugEmpty({ type: 'text' }, '')).toBe(true);
  expect(plugEmpty({ type: 'models' }, [])).toBe(true);
  expect(plugEmpty({ type: 'number' }, 0)).toBe(false);
  expect(plugEmpty({ type: 'bool' }, false)).toBe(false);
});

describe('GPU memory', () => {
  test('a variant decides, else the plugin does', () => {
    expect(plugVram(plugin({ vram_gb: 8 }), '')).toBe(8);
    expect(plugVram(plugin({ variants, vram_gb: 8 }), 'large')).toBe(18);
    expect(plugVram(plugin({ variants }), 'nope')).toBe(0);
    expect(variantLabel(variants[0]!)).toBe('小模型（6 GB）');
    expect(plugGb(2114.18)).toBe('2,114.2 GB');
  });
  test('declared: used against the machine, warn above 85 %, crit and 超出了 above 100 %', () => {
    const at = (used: number, vram: number | null) => declaredVram(machine({ vram_gb: vram, instances: [inst({ vram_gb: used })] }));
    expect(at(14, 15)).toMatchObject({ meter: true, level: 'warn', width: '93%', text: '14 GB / 共 15 GB' });
    expect(at(10, 40)).toMatchObject({ level: '', width: '25%' });
    expect(at(20, 15)).toMatchObject({ level: 'crit', width: '100%', text: '20 GB / 共 15 GB，超出了' });
    expect(at(6, null)).toMatchObject({ meter: false, text: '显存未知 · 插件声明 6 GB' });
    expect(declaredVram(machine({ vram_gb: null }))).toMatchObject({ meter: false, text: '显存未知' });
  });
  test('declared: where the machine\'s figure comes from', () => {
    expect(declaredVram(machine({ vram_source: 'probe' })).title).toContain('探针测得');
    expect(declaredVram(machine({ vram_source: 'table' })).title).toContain('按型号估计');
  });
  test('live: crit above 97 %, warn above 85 %, no bar without a total, a line of its own without data', () => {
    expect(liveVramLine({ used: 39.9, total: 40 })).toMatchObject({ meter: true, level: 'crit', width: '100%', text: '39.9 GB / 共 40 GB' });
    expect(liveVramLine({ used: 36, total: 40 })).toMatchObject({ level: 'warn', width: '90%' });
    expect(liveVramLine({ used: 5, total: null })).toMatchObject({ meter: false, text: '5 GB' });
    expect(liveVramLine(null)).toMatchObject({ meter: false, text: '没有探针数据（监控探针运行时显示）' });
  });
});

describe('a deployment', () => {
  test('its state in words and colour', () => {
    expect(instancePhaseText(inst({ phase: 'deploying' }))).toBe('部署中');
    expect(instancePhaseText(inst({ phase: 'ready' }))).toBe('运行中');
    expect(instancePhaseText(inst({ phase: 'failed' }))).toBe('失败');
    expect(instancePhaseText(inst({ phase: 'ready', connected: false }))).toBe('连接中断');
    expect(instancePhaseText(inst({ phase: 'weird' }))).toBe('weird');
    expect(instanceKind(inst({ phase: 'deploying' }))).toBe('running');
    expect(instanceKind(inst({ phase: 'ready' }))).toBe('ok');
    expect(instanceKind(inst({ phase: 'ready', connected: false }))).toBe('err');
    expect(instanceKind(inst({ phase: 'weird' }))).toBe('');
  });
  test('the error: its lines without blanks', () => {
    expect(errorLines('Traceback\n\n  File x\nRuntimeError: boom\n')).toEqual(['Traceback', 'File x', 'RuntimeError: boom']);
    expect(errorLines(null)).toEqual([]);
  });
  test('the times: start, ready, and how long it took', () => {
    const now = new Date(2026, 11, 15, 12, 0, 0).getTime();
    const at = (h: number, m: number, s: number) => new Date(2026, 11, 15, h, m, s).getTime();
    expect(instanceTimes(inst({ started_at: at(11, 50, 0), ready_at: at(11, 53, 5) }), now)).toBe('开始于 今天 11:50:00 · 就绪于 今天 11:53:05 · 用了 3 分 5 秒');
    expect(instanceTimes(inst({ started_at: at(11, 50, 0) }), now)).toBe('开始于 今天 11:50:00');
    expect(instanceTimes(inst(), now)).toBe('');
    expect(instanceTimes(inst({ started_at: at(11, 50, 0), ready_at: at(11, 40, 0) }), now)).not.toContain('用了');
  });
  test('the stop question names the machine and the plugin', () => {
    expect(stopAsk('grab-1', 'MOSS 生图')).toContain('停止 grab-1 上的「MOSS 生图」');
  });
});

describe('a machine\'s agent', () => {
  type Agent = ReturnType<typeof machine>['agent'];
  const m = (agent: Partial<Agent>, n = 0) => machine({
    agent: { connected: false, installing: false, version: null, outdated: false, ...agent },
    instances: Array.from({ length: n }, () => inst()),
  });
  test('the chip: starting, connected, lost with deployments, never started', () => {
    expect(agentChip(m({ installing: true }))).toEqual({ kind: 'running', text: '正在启动代理程序' });
    expect(agentChip(m({ connected: true }))).toEqual({ kind: 'ok', text: '代理程序已连接' });
    expect(agentChip(m({}, 1))).toEqual({ kind: 'err', text: '代理程序未连接' });
    expect(agentChip(m({}))).toEqual({ kind: '', text: '代理程序未启动' });
  });
  test('the note: a new version, a lost connection, or nothing', () => {
    expect(agentNote(m({ connected: true, outdated: true }))).toContain('代理程序有新版本');
    expect(agentNote(m({}, 1))).toBe('代理程序与面板的连接断开了，正在等它重新连上。');
    expect(agentNote(m({ installing: true }, 1))).toBe('');
    expect(agentNote(m({ connected: true }, 1))).toBe('');
    expect(agentNote(m({}))).toBe('');
  });
});

describe('the deploy dialog', () => {
  const two = [plugin({ id: 'a', name: 'A', variants }), plugin({ id: 'b', name: 'B', settings_schema: [required], settings: {} })];
  const m = machine({ auto_variants: { a: 'large' } });
  test('nothing is ticked when there are several, a blocked one never; the variant is the machine\'s pick', () => {
    const rows = deployRows(two, m);
    expect(rows.map((r) => [r.plugin.id, r.checked, r.variant, r.reason])).toEqual([['a', false, 'large', ''], ['b', false, '', '先在设置里填写「模型链接」']]);
  });
  test('a single candidate that can run is ticked; a preselected one too; the first variant when the machine picks none', () => {
    expect(deployRows([two[0]!], m)[0]?.checked).toBe(true);
    expect(deployRows([two[0]!], machine())[0]?.variant).toBe('small');
    expect(deployRows(two, m, 'a').map((r) => r.checked)).toEqual([true, false]);
    expect(deployRows(two, m, 'b')[1]?.checked).toBe(false);
    expect(deployRows([two[1]!], m)[0]?.checked).toBe(false);
  });
  test('the sum: what is deployed + this time, against the memory, with the warning only when it is over', () => {
    const rows = deployRows([two[0]!], m);
    expect(chosenRows(rows)).toHaveLength(1);
    expect(deploySum(14, rows, 40)).toEqual({ total: 32, over: false, text: '显存：已部署 14 GB + 这次 18 GB = 32 GB，这台机器有 40 GB' });
    expect(deploySum(14, rows, 15)).toEqual({
      total: 32, over: true, text: '显存：已部署 14 GB + 这次 18 GB = 32 GB，这台机器有 15 GB。超出了，可能会显存不足而部署失败，仍然可以部署。',
    });
    expect(deploySum(0, rows, null)).toMatchObject({ over: false, text: '显存：已部署 0 GB + 这次 18 GB = 18 GB；这台机器的显存未知，没法比较。' });
    expect(deploySum(5, [], 15)).toMatchObject({ total: 5, over: false });
  });
  test('only the plugins that fit, and one that fits alone is preselected after a grab', () => {
    const tpu = machine({ label: 'TPU v6e1' });
    const gpuOnly = plugin({ id: 'g', gpu: 'required' });
    const any = plugin({ id: 'any', gpu: 'optional' });
    expect(fittingPlugins([gpuOnly, any], tpu).map((p) => p.id)).toEqual(['any']);
    expect(onlyFitting(fittingPlugins([gpuOnly, any], tpu))).toBe('any');
    expect(onlyFitting(fittingPlugins([gpuOnly, any], machine()))).toBeUndefined();
    expect(fittingPlugins([any], machine({ instances: [inst({ plugin: 'any' })] }))).toEqual([]);
  });
  test('the redeploy dialog starts on the running variant, else the machine\'s, else the first', () => {
    const p = plugin({ variants });
    expect(redeployVariant(p, inst({ variant: 'large' }), machine())).toBe('large');
    expect(redeployVariant(p, null, machine({ auto_variants: { p1: 'large' } }))).toBe('large');
    expect(redeployVariant(p, null, null)).toBe('small');
  });
});

describe('what an install answers', () => {
  test('done: installed or updated', () => {
    expect(classifyInstall(200, true, { name: '你好', version: '0.1.0', replaced: false }, false)).toEqual({ kind: 'done', message: '已安装插件「你好」0.1.0' });
    expect(classifyInstall(200, true, { name: 'M', version: '1.0.2', replaced: true }, true)).toEqual({ kind: 'done', message: '已更新插件「M」1.0.2' });
  });
  test('409 asks to overwrite, once', () => {
    const d = { id: 'moss-image', installed_version: '1.0.0', new_version: '1.0.2', error: 'x' };
    const r = classifyInstall(409, false, d, false);
    expect(r).toMatchObject({ kind: 'conflict' });
    expect((r as { ask: string }).ask).toContain('已经装了插件「moss-image」1.0.0，要用 1.0.2 覆盖吗？');
    expect(classifyInstall(409, false, d, true)).toEqual({ kind: 'error', message: 'x' });
  });
  test('400 with problems is a list, without it an error', () => {
    const problems = [{ file: 'plugin.yaml', line: 4, column: 7, path: 'kind', message: 'm' }];
    expect(classifyInstall(400, false, { error: 'e', problems }, false)).toEqual({ kind: 'problems', error: 'e', problems });
    expect(classifyInstall(400, false, { error: 'e', problems: [] }, false)).toEqual({ kind: 'error', message: 'e' });
  });
  test('anything else is the panel\'s sentence, else the status', () => {
    expect(classifyInstall(500, false, { error: '坏了' }, false)).toEqual({ kind: 'error', message: '坏了' });
    expect(classifyInstall(502, false, 'bad gateway', false)).toEqual({ kind: 'error', message: 'HTTP 502' });
    expect(classifyInstall(502, false, null, false)).toEqual({ kind: 'error', message: 'HTTP 502' });
  });
});

describe('the plugin card', () => {
  test('the line of facts', () => {
    const p = plugin({ author: 'demo', gpu: 'required', variants, tokens: ['huggingface', 'civitai'], web_ui: { title: 'ComfyUI' } });
    expect(plugFacts(p)).toBe('作者 demo · id p1 · 需要 GPU · 显存 6–18 GB · 2 个规格（小模型、大模型） · 用下载令牌 HuggingFace、Civitai · 自带界面 ComfyUI');
    expect(plugFacts(plugin({ vram_gb: 8, gpu: 'none' }))).toBe('id p1 · 不用 GPU · 显存 8 GB');
    expect(plugFacts(plugin({ variants: [variants[0]!] }))).toBe('id p1 · GPU 可选 · 显存 6 GB');
  });
  test('the model the OpenAI interface goes by', () => {
    const api = { kind: 'openai-chat', model_setting: 'model_name' };
    expect(plugApiModel(plugin({ api, settings: { model_name: ' qwen3 ' } }))).toBe('qwen3');
    expect(plugApiModel(plugin({ api, settings: { model_name: '' } }))).toBe('p1');
    expect(plugApiModel(plugin({ api: { kind: 'openai-chat' } }))).toBe('p1');
  });
  test('a problem is worded with its place', () => {
    expect(plugProblemText({ file: 'plugin.yaml', line: 3, column: 5, path: 'variants[1].id', message: 'bad' })).toBe('plugin.yaml 第 3 行第 5 列，variants[1].id：bad');
    expect(plugProblemText({ file: 'build.js', line: 1, column: 2, message: 'bad' })).toBe('build.js 第 1 行第 2 列：bad');
  });
  test('the delete question adds a word for a built-in plugin', () => {
    expect(deleteAsk({ name: 'X', builtin: null })).not.toContain('内置');
    expect(deleteAsk({ name: 'X', builtin: { version: '1' } })).toContain('删掉的内置插件');
  });
  test('the enabled plugins come by kind, then name', () => {
    const list = [plugin({ id: 'z', kind: 'speech' }), plugin({ id: 'y', kind: 'image', enabled: false }), plugin({ id: 'x', kind: 'image' }), plugin({ id: 'w', kind: 'other' })];
    expect(enabledPlugins(list).map((p) => p.id)).toEqual(['x', 'z', 'w']);
    expect(enabledPlugins(null)).toEqual([]);
  });
});

describe('the dots on the sub-page buttons', () => {
  const d = (...xs: Array<[string, boolean]>) => deployDot(xs.map(([phase, connected]) => ({ phase, connected })));
  test('mint when one runs, blue while one deploys and none runs, coral when only failed ones are left, none without', () => {
    expect(d(['ready', true], ['failed', true])).toEqual({ kind: 'on', title: '1 台运行中' });
    expect(d(['ready', false], ['deploying', true])).toEqual({ kind: 'busy', title: '1 台部署中' });
    expect(d(['failed', true], ['failed', true])).toEqual({ kind: 'err', title: '2 台部署失败' });
    expect(d()).toEqual({ kind: '', title: '' });
    expect(d(['ready', false])).toEqual({ kind: '', title: '' });
  });
});
