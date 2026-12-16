// The 创作 › 插件 page of the React front end (web/src/pages/create/plugins), first part: the machines and what runs on them, the
// installed plugins, the download tokens, the deploy / redeploy / log dialogs, the notice after a grab and the dots on the sub-page
// buttons. Part one is what the old checks said about these (e2e/cdp_plugins.mjs: the deploy dialog, install, enable, delete,
// built-in update, the tokens; e2e/cdp_overview.mjs: the 插件 page's machines, 日志, 重新部署, 停止, 更新代理程序, the dots;
// e2e/cdp_deployflow.mjs: the notice after a grab, 插件声明 / 实际占用), assertion for assertion. Part two is what they did not say:
// every state of a machine block and a deployment row (no machine, loading, a failed load, an agent that is away, a step without
// a figure, a one-line error, the notes of a changed plugin, the address of the web UI), the log dialog (refresh, a failed read, the end
// in view), the deploy dialog (Escape, several plugins, a failure, the empty lists, a machine that is gone), the plugin cards (built-in,
// placeholder, problems, switched off, the OpenAI line), the install's other answers, a switch that fails, the tokens' empty and cancelled
// cases, the notice for a second account, for a released machine, and on a phone.
// Part three, the settings dialog: the old check's assertions (a field per type, saved with only the changes), then every state of it (the
// words, the keys, 恢复默认, a secret, the range and the pattern, a failing save, a models-only plugin) and the models setting (额外模型: the
// old check's add a link, delete and folder choice, then the list, the empty list, an empty and a malformed link, a failing add and delete, the
// busy buttons, the list following a `plugins` event, Enter, the question, the phone).
// Part four, the editor of a plugin's files: the old assertions (e2e/cdp_plugins.mjs: the files, Tab, Ctrl+S refused with its line, the jump, the
// JavaScript check, unsaved changes, a new file, a delete, closing; e2e/cdp_t6.mjs: the 说明 link, a U+2028 refused, build.js checked in the build
// box), then every state of it: the opening (the plugin's problems, a file given with a line and a column), a failing read and save, the keys, the
// versioned build box. The 试运行 dialog (e2e/cdp_t6.mjs: the mode and values, the machine's facts, 运行 build / describe / fromParams, a bug and a syntax error with 跳到第 N 行), then
// the states it did not play: JSON that does not parse, a mode change, the runs that need a build first, no machine, every way out (关闭, Escape, the veil, the editor under it) dropping the loaded text
// (the Workers of the build box are counted), a page with no modes, the phone.
// NOT here: the 状态 page's 部署插件 button and live states are checked in cdp_dashboard.mjs.
// usage: node web/cdp_plugins.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh; it needs
// MOCK_MACHINES=2 and MOCK_WORK_MACHINE=1, which run_check.sh sets: three machines, the default account's two and 工作号's one)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, shot } = b;
// a failed expression says which one it was
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const until = untilFn(ev);
await pageSetup(b, dark);

const CG = 'window.__cg.store.getState()';
const js = (s) => JSON.stringify(s);
const q = (sel) => `document.querySelector(${js(sel)})`;
const A100 = 'default/grab-1765341021';
const G4 = 'default/grab-1765344444';
const T4 = 'awork1234/grab-1765362222';
const block = (key) => `document.querySelector('[data-part=pm-machine][data-key="${key}"]')`;
const rowOf = (key, plugin) => `${block(key)}.querySelector('[data-part=pm-inst][data-plugin="${plugin}"]')`;
const part = (root, name) => `${root}.querySelector('[data-part=${name}]')`;
const card = (id) => `document.querySelector('[data-part=pl-item][data-id="${id}"]')`;
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const mock = (path) => ev(`fetch('/mock/${path}').then((r) => r.json())`);
const emit = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then(() => true)`);
const click = (sel) => ev(`(${q(sel)}.click(), true)`);
const text = (expr) => ev(`${expr}.textContent`);
const hiddenOf = (expr) => ev(`${expr}.hidden`);
const top = `Array.from(document.querySelectorAll('[role=dialog]')).pop()`;
const dialogs = () => ev(`document.querySelectorAll('[role=dialog]').length`);
const confirmOk = () => ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
const confirmCancel = () => ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`);
const topText = () => ev(`${top}.textContent`);
const modalMsg = () => ev(`${top}.querySelector('[data-part=modal-msg]').textContent`);
const fillInput = (sel, v) => ev(`(() => { const i = ${q(sel)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${js(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const press = async (key, code, vk) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
};
/** Open a themed dropdown (by its button) and take its entry: `exact` is its whole text, `includes` a part of it. */
async function choose(btnSel, { exact, includes }) {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await sleep(100);
  const ok = await ev(`(() => { const w = ${q(btnSel)}.closest('[data-part=select]'); const li = Array.from(w.querySelectorAll('[data-part=select-list] li')).find((x) => ${exact !== undefined ? `x.textContent.replace(/^✓ /, '') === ${js(exact)}` : `x.textContent.includes(${js(includes)})`});
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await sleep(100);
  return ok;
}
/** One instance of the store (what the page holds), as JSON. */
const storeInst = (key, plugin) => ev(`JSON.stringify((${CG}.machines.find((m) => m.account + '/' + m.session === ${js(key)}) || { instances: [] }).instances.find((i) => i.plugin === ${js(plugin)}) || null)`);
/** An `instance` event for a deployment: what the page holds of it, with these changes. */
async function patchInst(key, plugin, patch) {
  const cur = JSON.parse(await storeInst(key, plugin));
  const [account, session] = [key.split('/')[0], key.split('/').slice(1).join('/')];
  await emit('instance', { account, session, plugin, state: { ...cur, ...patch } });
}
/**
 * The 插件 page, ready: the plugins, the machines, the probe, the status are in and the `n` machines are drawn (three
 * as the mock starts; null: as many as the store holds, for after the check has grabbed more).
 */
async function open(n = 3) {
  await send('Page.navigate', { url: `${BASE}/#plugins` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines && ${CG}.probeLoaded && ${CG}.statusLoaded && document.querySelectorAll('[data-part=pl-item]').length > 0 && document.querySelectorAll('[data-part=pm-machine]').length === ${n === null ? `${CG}.machines.length && ${CG}.machines.length > 0` : n}`, 25000);
  await sleep(500);
}
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 0, `overflow ${o}px`);
};

await open();

// ====================================================================================================================
// the machines: one block each (old e2e/cdp_overview.mjs)
// ====================================================================================================================
const keys = await ev(`Array.from(document.querySelectorAll('[data-part=pm-machine]')).map((x) => x.dataset.key)`);
check('插件 page: a block per held machine', JSON.stringify(keys) === JSON.stringify([A100, G4, T4]), JSON.stringify(keys));
const head = await ev(`Array.from(document.querySelectorAll('[data-part=pm-machine]')).map((x) => ({ label: x.querySelector('[data-part=held-label]').textContent, name: x.querySelector('[data-part=held-name]').textContent, acc: x.querySelector('[data-part=held-acc]').textContent, aria: x.getAttribute('aria-label'), role: x.getAttribute('role') }))`);
check('a block says the model, the session and (two accounts) the account; it is a group named by them', head.length === 3 && head[0].label === 'GPU A100（高内存）' && head[0].name === 'grab-1765341021' && head[0].acc === '默认账号'
  && head[2].acc === '工作号' && head[2].aria === 'GPU T4（高内存） grab-1765362222 工作号' && head.every((h) => h.role === 'group'), JSON.stringify(head));
check('the cards: 机器上的插件, 已安装的插件, 下载令牌, in this order', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#create-pane-plugins > [data-part=card]')).map((c) => c.querySelector('h2').textContent)`)) === JSON.stringify(['机器上的插件', '已安装的插件', '下载令牌']));
check('no 没有持有的机器 line while machines are held', await hiddenOf(q('#pm-empty')));

const a100 = await ev(`(() => { const bl = ${block(A100)}; const d = bl.querySelector('[data-part=pm-vram-declared]'); return { agent: bl.querySelector('[data-part=pm-agent]').textContent, kind: bl.querySelector('[data-part=pm-agent]').className.includes('bg-mint'), vram: d.querySelector('[data-part=pm-vram-text]').textContent, level: d.querySelector('[data-part=pm-vram-meter]').dataset.level || '', fill: d.querySelector('[data-part=meter-fill]').style.width,
  rows: Array.from(bl.querySelectorAll('[data-part=pm-inst]')).map((r) => ({ p: r.dataset.plugin, phase: r.querySelector('[data-part=pm-phase]').textContent, variant: r.querySelector('[data-part=pm-variant]').textContent, open: !r.querySelector('[data-part=pm-open]').hidden, buttons: Array.from(r.querySelectorAll('[data-part=pm-inst] button, button')).filter((x) => !x.hidden && x.closest('[data-part=pm-inst]') === r && !x.matches('[data-part=pm-error-more]')).map((x) => x.textContent), changed: !r.querySelector('[data-part=pm-changed]').hidden, err: r.querySelector('[data-part=pm-error]').hidden ? '' : r.querySelector('[data-part=pm-error-line]').textContent, more: !r.querySelector('[data-part=pm-error-more]').hidden, times: r.querySelector('[data-part=pm-times]').textContent })) }; })()`);
check('A100: agent connected, VRAM 38 / 40 GB, near full', a100.agent === '代理程序已连接' && a100.kind && a100.vram.includes('38 GB') && a100.vram.includes('40 GB') && a100.level === 'warn' && a100.fill === '95%', JSON.stringify(a100));
const moss = a100.rows.find((r) => r.p === 'moss-image') || {};
const voice = a100.rows.find((r) => r.p === 'voice-lab') || {};
check('A100: MOSS 生图 running (高画质): 打开界面, 日志, 重新部署, 停止; changed note; start and ready times', moss.phase === '运行中' && moss.variant === '高画质' && moss.open
  && JSON.stringify(moss.buttons) === JSON.stringify(['打开界面', '日志', '重新部署', '停止']) && moss.changed && moss.times.includes('就绪于') && moss.times.includes('开始于'), JSON.stringify(moss));
check('A100: 语音实验 failed: last line of the error, 展开, no 打开界面 (no web UI)', voice.phase === '失败' && voice.err.startsWith('RuntimeError: CUDA out of memory') && voice.more && !voice.open, JSON.stringify(voice));
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="voice-lab"] [data-part=pm-error-more]`);
const full = await ev(`(() => { const r = ${rowOf(A100, 'voice-lab')}; return { shown: !r.querySelector('[data-part=pm-error-full]').hidden, text: r.querySelector('[data-part=pm-error-full]').textContent, btn: r.querySelector('[data-part=pm-error-more]').textContent }; })()`);
check('展开 shows the whole error', full.shown && full.text.includes('Traceback') && full.btn === '收起', JSON.stringify(full).slice(0, 200));
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="voice-lab"] [data-part=pm-error-more]`);
check('收起 hides it again', (await hiddenOf(part(rowOf(A100, 'voice-lab'), 'pm-error-full'))) && (await text(part(rowOf(A100, 'voice-lab'), 'pm-error-more'))) === '展开');
const g4 = await ev(`(() => { const bl = ${block(G4)}; return { agent: bl.querySelector('[data-part=pm-agent]').textContent, vram: bl.querySelector('[data-part=pm-vram-declared] [data-part=pm-vram-text]').textContent, meter: bl.querySelector('[data-part=pm-vram-declared] [data-part=pm-vram-meter]').hidden, none: !bl.querySelector('[data-part=pm-none]').hidden, update: !bl.querySelector('[data-part=pm-update]').hidden }; })()`);
check('G4: 显存未知, agent not started, nothing deployed', g4.vram.startsWith('显存未知') && g4.meter && g4.none && g4.agent === '代理程序未启动' && !g4.update, JSON.stringify(g4));
const t4 = await ev(`(() => { const bl = ${block(T4)}; const r = bl.querySelector('[data-part=pm-inst]'); return { update: !bl.querySelector('[data-part=pm-update]').hidden, note: bl.querySelector('[data-part=pm-agent-note]').textContent, phase: r.querySelector('[data-part=pm-phase]').textContent, step: r.querySelector('[data-part=pm-step]').hidden ? '' : r.querySelector('[data-part=pm-step-text]').textContent, pct: r.querySelector('[data-part=pm-pct]').textContent, meter: !r.querySelector('[data-part=pm-meter]').hidden, fill: r.querySelector('[data-part=pm-meter] [data-part=meter-fill]').style.width, busy: r.querySelector('[data-part=pm-meter]').dataset.busy || '' }; })()`);
check('T4: 更新代理程序 offered; deploying with its step and a 62% bar', t4.update && t4.note.includes('新版本') && t4.phase === '部署中' && t4.step.includes('下载模型') && t4.pct === '62%' && t4.meter && t4.fill === '62.4%' && !t4.busy, JSON.stringify(t4));
await shot(join(out, 'plugins-top.png'));
await noOverflow('the machines');

// ====================================================================================================================
// the live memory: 插件声明 and 实际占用 (old e2e/cdp_deployflow.mjs)
// ====================================================================================================================
const rowsOf = (key) => ev(`Array.from(${block(key)}.querySelectorAll('[data-part=pm-vram-declared], [data-part=pm-vram-live]')).map((r) => [r.firstElementChild.textContent, r.querySelector('[data-part=pm-vram-text]').textContent, !r.querySelector('[data-part=pm-vram-meter]').hidden, r.querySelector('[data-part=meter-fill]').style.width, r.querySelector('[data-part=pm-vram-meter]').dataset.level || ''])`);
const v1 = await rowsOf(A100);
check('A100: two clearly distinct rows, 插件声明 and 实际占用', v1.length === 2 && v1[0][0] === '插件声明' && v1[1][0] === '实际占用' && v1[0][1] !== v1[1][1], JSON.stringify(v1));
check('A100: the live figure from the probe, with a bar', /^\d+(\.\d)? GB \/ 共 40 GB$/.test(v1[1][1]) && v1[1][2], JSON.stringify(v1[1]));
const v2 = await rowsOf(G4);
check('G4: no probe data, the row says so', v2[1][0] === '实际占用' && v2[1][1].includes('没有探针数据') && !v2[1][2], JSON.stringify(v2));
check('the line without data is in the secondary colour, the one with data is not', await ev(`getComputedStyle(${part(block(G4), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]')).color !== getComputedStyle(${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]')).color`));
// the probe reports a higher figure: the page follows
const sampleOf = (ts, used) => ({ account: 'default', session: 'grab-1765341021', sample: { session: 'grab-1765341021', ts, cpu: 40, cores: 12, load1: 4, mem_used: 1e10, mem_total: 8e10, disk_used: 1e10, disk_total: 2e11, gpus: [{ index: 0, name: 'A100', util: 90, mem_used: used, mem_total: 40960, temp: 60, power: 300 }] } });
const before = v1[1][1];
await emit('probe', sampleOf(Date.now(), 39000));
check('a new probe sample moves the figure', await until(`${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]').textContent === '38.1 GB / 共 40 GB'`), before);
check('near full: the bar turns warn', (await ev(`${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-meter]').dataset.level`)) === 'warn');
await emit('probe', sampleOf(Date.now(), 40800));
check('above 97 %: the bar turns crit', await until(`${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-meter]').dataset.level === 'crit'`));
await emit('probe', sampleOf(Date.now(), 12288));
check('and back: 12 GB of 40, a plain bar', await until(`${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]').textContent === '12 GB / 共 40 GB' && !${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-meter]').dataset.level`));
await emit('probe', sampleOf(Date.now() - 10 * 60 * 1000, 20480));
check('a sample that is old says nothing: the row goes back to 没有探针数据', await until(`${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]').textContent.includes('没有探针数据')`));
await emit('probe', sampleOf(Date.now(), 20480));
check('a fresh one brings the figure back', await until(`${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]').textContent === '20 GB / 共 40 GB'`));
await emit('probe', { account: 'default', session: 'no-such-machine', sample: sampleOf(Date.now(), 1).sample });
await sleep(300);
check('a sample of a machine the probe does not know takes nothing', (await text(part(block(A100), 'pm-vram-live') + `.querySelector('[data-part=pm-vram-text]')`)) === '20 GB / 共 40 GB');
await emit('probe_state', { account: 'default', state: { held: [], interval_secs: 15, external_forget_secs: 300, machines: [] } });
check('a probe state without the machine: the row says there is no data', await until(`${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]').textContent.includes('没有探针数据')`));
await ev(`window.__cg.api('GET', '/api/accounts/default/probe').then((v) => window.__cg.store.setState((s) => ({ probe: { ...s.probe, default: v } }))).then(() => true)`);
check('the probe\'s view comes back with a reload', await until(`/GB \\/ 共 40 GB$/.test(${part(block(A100), 'pm-vram-live')}.querySelector('[data-part=pm-vram-text]').textContent)`));
await shot(join(out, 'plugins-vram.png'));

// ====================================================================================================================
// the deployments' states, as events bring them
// ====================================================================================================================
// a step without a figure: the bar is the moving one and full
await patchInst(T4, 'moss-image', { progress: null, step: '等待代理程序' });
check('a step without a figure: no percentage, a busy full bar', await until(`${part(rowOf(T4, 'moss-image'), 'pm-meter')}.dataset.busy === 'true' && ${part(rowOf(T4, 'moss-image'), 'pm-pct')}.textContent === '' && ${part(rowOf(T4, 'moss-image'), 'pm-meter-fill')}.style.width === '100%'`.replace('pm-meter-fill', 'meter-fill')));
await patchInst(T4, 'moss-image', { progress: 100, step: '启动服务' });
check('100 %: the bar is full and says so', await until(`${part(rowOf(T4, 'moss-image'), 'pm-pct')}.textContent === '100%' && !${part(rowOf(T4, 'moss-image'), 'pm-meter')}.dataset.busy`));
await patchInst(T4, 'moss-image', { progress: 62.4, step: '下载模型（共 16.4 GB）' });
// the notes of a plugin that changed
await patchInst(T4, 'moss-image', { changed: false, settings_changed: true });
check('only the settings changed: only that note (it has the 8 px before it as in the old sheet)', await until(`${part(rowOf(T4, 'moss-image'), 'pm-changed')}.hidden && !${part(rowOf(T4, 'moss-image'), 'pm-settings-changed')}.hidden`) && (await text(part(rowOf(T4, 'moss-image'), 'pm-settings-changed'))) === '设置改过了，重新部署后生效');
await patchInst(T4, 'moss-image', { changed: true, settings_changed: true });
check('both changed: both notes', await until(`!${part(rowOf(T4, 'moss-image'), 'pm-changed')}.hidden && !${part(rowOf(T4, 'moss-image'), 'pm-settings-changed')}.hidden`) && (await text(part(rowOf(T4, 'moss-image'), 'pm-changed'))) === '插件已修改，重新部署后生效');
await patchInst(T4, 'moss-image', { changed: false, settings_changed: false });
await until(`${part(rowOf(T4, 'moss-image'), 'pm-changed')}.hidden && ${part(rowOf(T4, 'moss-image'), 'pm-settings-changed')}.hidden`);
// ready, with the times
await mock('instance?account=awork1234&session=grab-1765362222&plugin=moss-image&phase=ready');
const t4r = await until(`${part(rowOf(T4, 'moss-image'), 'pm-phase')}.textContent === '运行中'`) && await ev(`(() => { const r = ${rowOf(T4, 'moss-image')}; return { step: r.querySelector('[data-part=pm-step]').hidden, meter: r.querySelector('[data-part=pm-meter]').hidden, open: !r.querySelector('[data-part=pm-open]').hidden, times: r.querySelector('[data-part=pm-times]').textContent, phase: r.dataset.phase, chip: r.querySelector('[data-part=pm-phase]').className.includes('bg-mint') }; })()`);
check('ready: the step and the bar go, 打开界面 comes, 运行中 in mint, the times follow', t4r && t4r.step && t4r.meter && t4r.open && t4r.chip && t4r.phase === 'ready' && t4r.times.includes('就绪于') && t4r.times.includes('用了'), JSON.stringify(t4r));
check('ready: the agent is connected now, the 更新代理程序 stays offered (it is out of date)', (await text(part(block(T4), 'pm-agent'))) === '代理程序已连接' && !(await hiddenOf(part(block(T4), 'pm-update'))));
await mock('instance?account=awork1234&session=grab-1765362222&plugin=moss-image&phase=deploying&progress=62.4&step=' + encodeURIComponent('下载模型（共 16.4 GB）'));
await until(`${part(rowOf(T4, 'moss-image'), 'pm-phase')}.textContent === '部署中'`);
// a failure with one line, and with several
await patchInst(T4, 'moss-image', { phase: 'failed', step: '部署失败', progress: null, error: '安装失败：找不到 ComfyUI' });
const f1 = await until(`${part(rowOf(T4, 'moss-image'), 'pm-phase')}.textContent === '失败'`) && await ev(`(() => { const r = ${rowOf(T4, 'moss-image')}; return { err: r.querySelector('[data-part=pm-error]').hidden ? '' : r.querySelector('[data-part=pm-error-line]').textContent, more: r.querySelector('[data-part=pm-error-more]').hidden, step: r.querySelector('[data-part=pm-step]').hidden, bg: getComputedStyle(r).backgroundColor, chip: r.querySelector('[data-part=pm-phase]').className.includes('bg-coral') }; })()`);
check('failed with one line: it is shown, no 展开, no step; the row is on the red tint, the word is coral', f1 && f1.err === '安装失败：找不到 ComfyUI' && f1.more && f1.step && f1.chip && f1.bg !== (await ev(`getComputedStyle(${rowOf(A100, 'moss-image')}).backgroundColor`)), JSON.stringify(f1));
await patchInst(T4, 'moss-image', { phase: 'failed', error: 'Traceback\n  File "x"\nValueError: 坏了\n' });
check('failed with several lines: the last one and 展开', await until(`${part(rowOf(T4, 'moss-image'), 'pm-error-line')}.textContent === 'ValueError: 坏了' && !${part(rowOf(T4, 'moss-image'), 'pm-error-more')}.hidden`));
await patchInst(T4, 'moss-image', { phase: 'failed', error: '' });
check('failed without a message: no error line at all', await until(`${part(rowOf(T4, 'moss-image'), 'pm-error')}.hidden`));
await mock('instance?account=awork1234&session=grab-1765362222&plugin=moss-image&phase=deploying&progress=62.4&step=' + encodeURIComponent('下载模型（共 16.4 GB）'));
await patchInst(T4, 'moss-image', { error: null });
// the failed row of the machine reads the same after a reload (the mock keeps the original)
const machinesGets = () => ev(`window.__reqs.filter((r) => /^GET \\/api\\/plugins\\/machines/.test(r[1] + ' ' + r[0])).length`);
const machinesBefore = await machinesGets();
await emit('plugins', {});
check('a plugins event loads the machines again: the mock\'s own state is back', await until(`${part(rowOf(T4, 'moss-image'), 'pm-phase')}.textContent === '部署中' && ${part(rowOf(T4, 'moss-image'), 'pm-pct')}.textContent === '62%'`));
// the reload that event started (300 ms later) must have been answered, or it lands on the agent steps below
await until(`(() => { const n = window.__reqs.filter((r) => /^GET \\/api\\/plugins\\/machines/.test(r[1] + ' ' + r[0])).length; return n > ${machinesBefore} && performance.getEntriesByType('resource').filter((e) => /\\/api\\/plugins\\/machines/.test(e.name)).length >= n; })()`, 20000);
// the web UI's address
const openTitle = await ev(`${part(rowOf(A100, 'moss-image'), 'pm-open')}.title`);
check('打开界面 names the shared interface and the address', openTitle === `打开 ComfyUI：${await ev('location.origin')}/p/${A100}/_comfy/`, openTitle);
await ev(`window.__opened = []; window.open = (...a) => { window.__opened.push(a); return window.__tab = { opener: window, location: { pathname: a[0] }, focus() { this.focused = true; } }; }; true`);
const openMoss = `[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="moss-image"] [data-part=pm-open]`;
await click(openMoss);
await click(openMoss);
const opened = await ev(`window.__opened`);
check('打开界面 severs the opener before navigation, then focuses the same workspace', opened.length === 1 && opened[0][0] === `/p/${A100}/_comfy/` && await ev(`window.__tab.opener === null && window.__tab.focused`), JSON.stringify(opened));
check('a plugin without a web UI has no address on its (hidden) button', (await ev(`${part(rowOf(A100, 'voice-lab'), 'pm-open')}.title`)) === '');

// ====================================================================================================================
// the agent
// ====================================================================================================================
await emit('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: false, installing: false, version: 'x', outdated: false } });
const lost = await until(`${part(block(A100), 'pm-agent')}.textContent === '代理程序未连接'`) && await ev(`(() => { const bl = ${block(A100)}; return { chip: bl.querySelector('[data-part=pm-agent]').className.includes('bg-coral'), note: bl.querySelector('[data-part=pm-agent-note]').hidden ? '' : bl.querySelector('[data-part=pm-agent-note]').textContent, phases: Array.from(bl.querySelectorAll('[data-part=pm-phase]')).map((x) => x.textContent), moss: bl.querySelector('[data-part=pm-inst][data-plugin="moss-image"] [data-part=pm-phase]').className.includes('bg-coral'), update: !bl.querySelector('[data-part=pm-update]').hidden }; })()`);
check('agent away: 代理程序未连接 in coral, the note says the page is waiting; a running deployment says 连接中断 in coral, a failed one stays 失败', lost && lost.chip && lost.note === '代理程序与面板的连接断开了，正在等它重新连上。' && JSON.stringify(lost.phases) === JSON.stringify(['连接中断', '失败']) && lost.moss && !lost.update, JSON.stringify(lost));
await shot(join(out, 'plugins-agent-away.png'));
await emit('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: false, installing: true, version: null, outdated: false } });
check('agent starting: 正在启动代理程序 (blue), no note', await until(`${part(block(A100), 'pm-agent')}.textContent === '正在启动代理程序' && ${part(block(A100), 'pm-agent')}.className.includes('bg-blue') && ${part(block(A100), 'pm-agent-note')}.hidden`));
await emit('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: true, installing: false, version: 'x', outdated: true } });
const old = await until(`${part(block(A100), 'pm-agent')}.textContent === '代理程序已连接' && !${part(block(A100), 'pm-update')}.hidden`) && await ev(`({ note: ${part(block(A100), 'pm-agent-note')}.textContent, phases: Array.from(${block(A100)}.querySelectorAll('[data-part=pm-phase]')).map((x) => x.textContent) })`);
check('agent back but out of date: connected again, the running one is 运行中, 更新代理程序 and its note', old && old.note.includes('下次在这台机器上部署时自动更新') && old.phases[0] === '运行中', JSON.stringify(old));
await emit('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: true, installing: true, version: 'x', outdated: true } });
check('while it installs, 更新代理程序 is disabled', await until(`${part(block(A100), 'pm-update')}.disabled`));
await emit('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: true, installing: false, version: 'v', outdated: false } });
check('up to date: no 更新代理程序, no note', await until(`${part(block(A100), 'pm-update')}.hidden && ${part(block(A100), 'pm-agent-note')}.hidden`));
await emit('agent', { account: 'default', session: 'grab-1765362222', agent: null });
await emit('agent', { account: 'awork1234', session: 'grab-1765362222', agent: null });
check('an agent event with no agent (the machine was forgotten): the deployments go, the agent is 未启动', await until(`${part(block(T4), 'pm-agent')}.textContent === '代理程序未启动' && ${block(T4)}.querySelectorAll('[data-part=pm-inst]').length === 0 && !${part(block(T4), 'pm-none')}.hidden`));
await emit('plugins', {});
await until(`${block(T4)}.querySelectorAll('[data-part=pm-inst]').length === 1`);
// 更新代理程序 (old)
await click(`[data-part=pm-machine][data-key="${T4}"] [data-part=pm-update]`);
await sleep(300);
const inst1 = await text(part(block(T4), 'pm-agent'));
await sleep(1200);
const inst2 = await ev(`({ chip: ${part(block(T4), 'pm-agent')}.textContent, update: !${part(block(T4), 'pm-update')}.hidden })`);
check('更新代理程序: starting, then connected and up to date (events)', inst1 === '正在启动代理程序' && inst2.chip === '代理程序已连接' && !inst2.update, `${inst1} ${JSON.stringify(inst2)}`);
check('更新代理程序 asked the panel to restart that machine\'s agent', (await reqs(/POST .*\/api\/plugins\/agent\/restart$/)).length === 1 && JSON.parse((await reqs(/POST .*\/api\/plugins\/agent\/restart$/))[0][2]).session === 'grab-1765362222');
check('and told what the panel answered', (await toastText()).includes('正在重启 grab-1765362222 上的代理程序'), await toastText());

// ====================================================================================================================
// the buttons of a deployment: 日志, 重新部署, 停止 (old e2e/cdp_overview.mjs)
// ====================================================================================================================
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="moss-image"] [data-part=pm-log]`);
await until(`document.querySelector('[data-log]') && ${top}.textContent.includes('开始部署')`);
const log1 = await ev(`(() => { const m = ${top}; return { title: m.querySelector('h2').textContent, tabs: Array.from(m.querySelectorAll('[data-log]')).map((x) => x.textContent), pressed: Array.from(m.querySelectorAll('[data-log]')).map((x) => x.getAttribute('aria-pressed')), text: m.querySelector('[data-part=lg-text]').textContent, note: m.querySelector('[data-part=lg-note]').textContent, focus: document.activeElement && document.activeElement.dataset.log }; })()`);
check('日志: a dialog with the panel log first', log1.title.includes('MOSS 生图') && JSON.stringify(log1.tabs) === JSON.stringify(['面板记录', '安装', '服务', '后台']) && log1.text.includes('开始部署「MOSS 生图」') && JSON.stringify(log1.pressed) === JSON.stringify(['true', 'false', 'false', 'false']), JSON.stringify(log1));
check('日志: the first tab has the focus; the note names the machine', log1.focus === 'panel' && log1.note.startsWith('grab-1765341021 · '), JSON.stringify([log1.focus, log1.note]));
check('日志: the panel\'s lines come with their time', /^\d{1,2}:\d{2}:\d{2}.*  开始部署「MOSS 生图」/.test(log1.text), log1.text.slice(0, 80));
await click('[data-log="service"]');
await sleep(200);
const log2 = await ev(`${top}.querySelector('[data-part=lg-text]').textContent`);
check('日志: the machine\'s service log', log2.includes('Starting server'), log2);
check('日志: the pressed tab follows', (await ev(`${q('[data-log="service"]')}.getAttribute('aria-pressed')`)) === 'true' && (await ev(`${q('[data-log="panel"]')}.getAttribute('aria-pressed')`)) === 'false');
await click('[data-log="background"]');
check('日志: an empty file says （空）', (await ev(`${top}.querySelector('[data-part=lg-text]').textContent`)) === '（空）');
const gets0 = (await reqs(/GET .*\/api\/plugins\/log\?/)).length;
await click('[data-part=lg-refresh]');
await sleep(400);
const gets1 = await reqs(/GET .*\/api\/plugins\/log\?/);
check('日志: 刷新 reads it again (the same account, session and plugin), the tab stays', gets1.length === gets0 + 1 && gets1[0][0].includes('account=default') && gets1[0][0].includes('session=grab-1765341021') && gets1[0][0].includes('plugin=moss-image') && (await ev(`${q('[data-log="background"]')}.getAttribute('aria-pressed')`)) === 'true');
await shot(join(out, 'log-dialog.png'));
await click('[data-log="panel"]');
// the end of a long log is in view
await ev(`(() => { const inner = window.fetch; window.__longLog = true; window.fetch = (u, o) => { if (window.__longLog && String(u).includes('/api/plugins/log?')) { const lines = []; for (let i = 1; i <= 200; i++) lines.push([Date.now() + i, 'line ' + i]); return Promise.resolve(new Response(JSON.stringify({ panel: lines, machine: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })); } return inner(u, o); }; return true; })()`);
await click('[data-part=lg-refresh]');
await until(`${top}.querySelector('[data-part=lg-text]').textContent.includes('line 200')`);
const sc = await ev(`(() => { const p = ${top}.querySelector('[data-part=lg-text]'); return [p.scrollTop, p.scrollHeight - p.clientHeight]; })()`);
check('日志: a long log shows its end', sc[1] > 100 && Math.abs(sc[0] - sc[1]) <= 1, JSON.stringify(sc));
check('日志: without the agent the machine\'s files cannot be read, and it says so', (await click('[data-log="setup"]'), (await ev(`${top}.querySelector('[data-part=lg-text]').textContent`)) === '代理程序没有连着面板，读不到机器上的日志。'));
await ev(`window.__longLog = false; window.__fail = { re: 'GET /api/plugins/log', status: 500, error: '日志读不出来' }; true`);
// the refresh of the 'setup' tab reads nothing: show the panel tab first, then the refresh reads and fails
await click('[data-log="panel"]');
await click('[data-part=lg-refresh]');
await until(`${top}.querySelector('[data-part=lg-text]').textContent.includes('读取失败')`);
check('日志: a failed read says why, in the panel\'s own lines', (await ev(`${top}.querySelector('[data-part=lg-text]').textContent`)).endsWith('读取失败：日志读不出来'));
await ev(`window.__fail = null; true`);
await ev(`(() => { ${top}.querySelector('[data-part=trend-head] button').click(); return true; })()`);
await sleep(200);
check('日志: 关闭 closes it', (await dialogs()) === 0);
// Escape and a click on the veil close it too
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="voice-lab"] [data-part=pm-log]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await press('Escape', 'Escape', 27);
await sleep(200);
check('日志: Escape closes it', (await dialogs()) === 0);
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="voice-lab"] [data-part=pm-log]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await ev(`(${q('[data-part=modal-backdrop]')}.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), true)`);
await sleep(200);
check('日志: a press on the veil closes it', (await dialogs()) === 0);

// 重新部署
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="moss-image"] [data-part=pm-redeploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
const re = await ev(`(() => { const m = ${top}; return { title: m.querySelector('h2').textContent, value: m.querySelector('[data-part=select-label]').textContent, ok: m.querySelector('button[type=submit]').textContent, msg: m.querySelector('[data-part=modal-msg]').textContent, focus: document.activeElement === m.querySelector('button[type=submit]') }; })()`);
check('重新部署: dialog with the current variant preselected', re.title.includes('重新部署') && re.value === '高画质（20 GB）' && re.ok === '重新部署', JSON.stringify(re));
check('重新部署: says the plugin restarts, and that its changed files will be used (it was changed); the OK button has the focus', re.msg.includes('在 grab-1765341021 上重新部署') && re.msg.includes('正在进行的任务会中断') && re.msg.includes('插件改过的文件这次会用上。') && re.focus, re.msg);
await confirmCancel();
await sleep(200);
check('重新部署: 取消 sends nothing', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/plugins\/deploy$/)).length === 0);
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="voice-lab"] [data-part=pm-redeploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('重新部署 of an unchanged plugin does not promise its changed files', !(await modalMsg()).includes('改过的文件'));
await press('Escape', 'Escape', 27);
await sleep(200);
check('重新部署: Escape is 取消 too', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/plugins\/deploy$/)).length === 0);
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="moss-image"] [data-part=pm-redeploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('重新部署: the variants are in the dropdown with their memory', await choose('[role=dialog] [data-part=select-btn]', { exact: '标准（14 GB）' }));
await confirmOk();
for (let i = 0; i < 30 && (await reqs(/POST .*\/api\/plugins\/deploy$/)).length < 1; i++) await sleep(100);
await sleep(600);
const rd = await reqs(/POST .*\/api\/plugins\/deploy$/);
check('重新部署: one call with the variant chosen; the row goes back to 部署中 (event) with the new variant', rd.length === 1 && JSON.parse(rd[0][2]).plugin === 'moss-image' && JSON.parse(rd[0][2]).variant === 'standard' && JSON.parse(rd[0][2]).account === 'default'
  && (await text(part(rowOf(A100, 'moss-image'), 'pm-phase'))) === '部署中' && (await text(part(rowOf(A100, 'moss-image'), 'pm-variant'))) === '标准', JSON.stringify(rd));
check('重新部署: the panel\'s answer is told', (await toastText()).includes('已开始在 grab-1765341021 上部署「MOSS 生图」'), await toastText());
await mock('instance?account=default&session=grab-1765341021&plugin=moss-image&phase=ready');
await until(`${part(rowOf(A100, 'moss-image'), 'pm-phase')}.textContent === '运行中'`);
check('a "ready" toast follows when a deployment gets ready', (await toastText()).includes('grab-1765341021 上的「MOSS 生图」已就绪'), await toastText());

// 停止: asks first; 取消 sends nothing
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="voice-lab"] [data-part=pm-stop]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
const ask = await modalMsg();
const okLabel = await ev(`${top}.querySelector('button[type=submit]').textContent`);
await confirmCancel();
await sleep(300);
check('停止: asks first (the machine, the plugin, what stays); 取消 sends nothing and the row stays', ask.includes('停止 grab-1765341021 上的「语音实验」') && ask.includes('文件会留着') && okLabel === '停止' && (await reqs(/POST .*\/api\/plugins\/stop$/)).length === 0 && !!(await ev(`!!${rowOf(A100, 'voice-lab')}`)), ask);
await click(`[data-part=pm-machine][data-key="${A100}"] [data-part=pm-inst][data-plugin="voice-lab"] [data-part=pm-stop]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
await sleep(900);
const after = await ev(`Array.from(${block(A100)}.querySelectorAll('[data-part=pm-inst]')).map((r) => r.dataset.plugin)`);
check('停止: asks first, then the row goes (event)', JSON.stringify(after) === '["moss-image"]' && (await reqs(/POST .*\/api\/plugins\/stop$/)).length === 1 && JSON.parse((await reqs(/POST .*\/api\/plugins\/stop$/))[0][2]).plugin === 'voice-lab', `${ask} ${JSON.stringify(after)}`);
check('停止: the panel\'s answer is told; 声明 of the machine follows (14 GB of the T4\'s... A100: only MOSS\'s 14 GB now)', (await toastText()).includes('已停止 grab-1765341021 上的「语音实验」') && (await text(`${part(block(A100), 'pm-vram-declared')}.querySelector('[data-part=pm-vram-text]')`)) === '14 GB / 共 40 GB', await toastText());
await shot(join(out, 'plugins-after-stop.png'));

// ====================================================================================================================
// the deploy dialog (old e2e/cdp_plugins.mjs and e2e/cdp_deployflow.mjs)
// ====================================================================================================================
const deploysBefore = (await mock('deploys')).deploys.length;
const dialogState = `(() => { const m = ${top}; return m && { title: m.querySelector('h2').textContent, msg: m.querySelector('[data-part=modal-msg]').textContent, rows: Array.from(m.querySelectorAll('[data-part=pd-row]')).map((r) => ({ name: r.querySelector('[data-part=pd-name]').textContent, kind: r.querySelector('[data-part=kind-tag]').textContent, disabled: r.querySelector('input[type=checkbox]').disabled, checked: r.querySelector('input[type=checkbox]').checked, variant: r.querySelector('[data-part=select-label]') ? r.querySelector('[data-part=select-label]').textContent : '', need: r.querySelector('[data-part=pd-need]').textContent, why: r.querySelector('[data-part=pd-why]') ? r.querySelector('[data-part=pd-why]').textContent : '' })), sum: m.querySelector('[data-part=pd-sum]').textContent, over: m.querySelector('[data-part=pd-sum]').dataset.over === 'true', ok: m.querySelector('button[type=submit]').disabled, empty: m.querySelector('[data-part=pd-list]').textContent, focus: document.activeElement && (document.activeElement.type === 'checkbox' ? 'check:' + document.activeElement.closest('[data-part=pd-row]').dataset.plugin : document.activeElement.dataset.part || document.activeElement.textContent) }; })()`;
await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await sleep(300);
const d0 = await ev(dialogState);
const dm = d0.rows.find((r) => r.name === 'MOSS 生图');
const dv = d0.rows.find((r) => r.name === '语音实验');
check('deploy dialog (G4): every enabled plugin not there yet, with its kind', d0.rows.length === 2 && dm.kind === '生图' && dv.kind === '语音', JSON.stringify(d0));
check('deploy dialog: titled by the machine; says the model and the account', d0.title === '在 grab-1765344444 上部署插件' && d0.msg.startsWith('GPU G4（默认账号）。可以选几个，各自部署；这台机器上已有的插件在它那一行「重新部署」。'), d0.title + ' ' + d0.msg);
check('deploy dialog: the variant the machine would pick (G4: 高画质)', dm && dm.variant === '高画质（20 GB）' && !dm.disabled, JSON.stringify(dm));
check('deploy dialog: a plugin with an empty required setting is disabled, with why', dv && dv.disabled && dv.why === '先在设置里填写「模型链接」', JSON.stringify(dv));
check('deploy dialog: memory unknown on the G4, no warning; nothing chosen yet', d0.sum.includes('显存未知') && !d0.over && d0.ok, d0.sum);
check('deploy dialog: each row says what the plugin declares', dm.need === '声明 20 GB' && dv.need.startsWith('声明'), JSON.stringify([dm.need, dv.need]));
check('deploy dialog: the first plugin that can be chosen has the focus', d0.focus === 'check:moss-image', d0.focus);
await shot(join(out, 'deploy-g4.png'));
await click('[data-part=pd-row][data-plugin="moss-image"] input[type=checkbox]');
const dChk = await ev(dialogState);
check('ticking one: the sum counts it (20 GB), the 部署 button is on, no warning without a known memory', dChk.sum.includes('这次 20 GB = 20 GB') && !dChk.ok && !dChk.over, dChk.sum);
await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
await sleep(300);
check('取消 closes it and deploys nothing', (await dialogs()) === 0 && (await mock('deploys')).deploys.length === deploysBefore);
await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await press('Escape', 'Escape', 27);
await sleep(200);
check('Escape closes it; nothing deployed; the 部署插件 button is usable again', (await dialogs()) === 0 && (await mock('deploys')).deploys.length === deploysBefore && !(await ev(`${part(block(G4), 'pm-deploy')}.disabled`)));
await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await ev(`(${q('[data-part=modal-backdrop]')}.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), true)`);
await sleep(200);
check('a press on the veil closes it', (await dialogs()) === 0);

// ====================================================================================================================
// the settings dialog (old e2e/cdp_plugins.mjs: a field per type, saved with only the changes; then every state of it).
// The old check's three assertions about the models list (add a link, delete, the folder choice) are in the models part below.
// ====================================================================================================================
const settingsOf = (id) => ev(`JSON.stringify((${CG}.plugins.plugins.find((p) => p.id === ${js(id)}) || { settings: null }).settings)`).then((x) => JSON.parse(x));
const openSettings = async (id) => {
  await click(`[data-part=pl-item][data-id="${id}"] [data-part=pl-settings]`);
  await until(`document.querySelectorAll('[role=dialog]').length === 1 && !!${top}.querySelector('[data-part=ps-field]')`);
  await sleep(200);
};
const fld = (id) => `${top}.querySelector('[data-part=ps-field][data-setting="${id}"]')`;
const fillText = (sel, v) => ev(`(() => { const i = ${q(sel)}; const proto = i.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(i, ${js(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const putsOf = (id) => reqs(new RegExp(`PUT .*/api/plugins/${id}/settings$`));
const lastBody = async (id) => { const r = await putsOf(id); return r.length ? JSON.parse(r[r.length - 1][2]) : null; };
const saveBtn = '[role=dialog] [data-part=ps-ok]';
// A save is followed by a reload of the plugins (the panel's event, 200 ms later): one sent before the save may land after its answer,
// so what the store holds is only final once those reloads have been answered and no new one comes.
const plugGets = () => ev(`[window.__reqs.filter((r) => /^GET \\/api\\/plugins$/.test(r[1] + ' ' + r[0])).length, performance.getEntriesByType('resource').filter((e) => /\\/api\\/plugins$/.test(e.name)).length]`);
const saveClose = async () => {
  const n0 = (await plugGets())[0];
  const p0 = (await putsOf('voice-lab')).length;
  await click(saveBtn);
  await until(`document.querySelectorAll('[role=dialog]').length === 0`, 15000);
  if ((await putsOf('voice-lab')).length === p0) return;
  await until(`window.__reqs.filter((r) => /^GET \\/api\\/plugins$/.test(r[1] + ' ' + r[0])).length > ${n0}`, 15000);
  let still = 0;
  let last = -1;
  const end = Date.now() + 15000;
  while (still < 6 && Date.now() < end) {
    const [sent, done] = await plugGets();
    still = sent === last && done >= sent ? still + 1 : 0;
    last = sent;
    await sleep(100);
  }
};
const clearToast = () => ev(`${CG.replace('getState()', 'setState')}({ toast: null }); true`);
const pressEnter = async () => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};
const dropdownTexts = (btnSel) => ev(`(() => { const b = ${q(btnSel)}; if (b.getAttribute('aria-expanded') !== 'true') b.click(); return true; })()`)
  .then(() => sleep(150)).then(() => ev(`Array.from(${q(btnSel)}.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).map((x) => x.textContent.replace(/^✓ /, ''))`));

await ev(`window.__cg.plugins.openPluginSettings('no-such-plugin'); true`);
await sleep(200);
check('settings: a plugin that is not on the panel opens nothing', (await dialogs()) === 0);

await openSettings('voice-lab');
const sd = await ev(`(() => { const m = ${top}; const f = (id) => m.querySelector('[data-part=ps-field][data-setting="' + id + '"]'); const num = m.querySelector('#ps-voice-lab-speed'); const sec = f('api_key');
  return { title: m.querySelector('h2').textContent, intro: m.querySelector('[data-part=modal-msg]').textContent, noValidate: m.querySelector('form').noValidate, role: m.getAttribute('role'),
    fields: Array.from(m.querySelectorAll('[data-part=ps-field]')).map((x) => ({ id: x.dataset.setting, type: x.dataset.type, label: x.querySelector('[data-part=ps-label]').textContent, labelFor: x.querySelector('[data-part=ps-label]').htmlFor, applies: x.querySelector('[data-part=ps-applies]').textContent, live: x.querySelector('[data-part=ps-applies]').dataset.live, required: !!x.querySelector('[data-part=ps-required]'), requiredText: (x.querySelector('[data-part=ps-required]') || {}).textContent || '', help: (x.querySelector('[data-part=ps-help]') || {}).textContent || '', reset: !!x.querySelector('[data-part=ps-reset]') && !x.querySelector('[data-part=ps-reset]').hidden })),
    num: [num.type, num.min, num.max, num.step, num.value], selLabel: f('voice').querySelector('[data-part=select-label]').textContent, selBtnId: f('voice').querySelector('[data-part=select-btn]').id,
    secret: [sec.querySelector('input').type, sec.querySelector('[data-part=ps-state]').textContent, !sec.querySelector('[data-part=ps-clear]').hidden, sec.querySelector('input').placeholder, sec.querySelector('input').value, sec.querySelector('input').autocomplete],
    bool: [f('fp16').querySelector('input').checked, f('fp16').querySelector('input').closest('label').textContent], text: [f('model_url').querySelector('input').value, f('model_url').querySelector('input').autocomplete, f('model_url').querySelector('input').spellcheck], area: [f('prompt').querySelector('textarea').value, f('prompt').querySelector('textarea').rows],
    models: [f('voices').querySelectorAll('[data-part=ps-model]').length, (f('voices').querySelector('[data-part=ps-model-empty]') || {}).textContent, f('voices').querySelector('[data-part=ps-models-pending]') === null],
    focus: document.activeElement && document.activeElement.id, buttons: Array.from(m.querySelectorAll('[data-part=row] button')).map((x) => x.textContent + ':' + x.type + ':' + x.disabled) }; })()`);
check('settings: titled by the plugin; the intro says whose and when; the form is checked by the panel (no browser bubbles)', sd.title === '「语音实验」的设置' && sd.intro === '所有机器共用这一份。标着「立即生效」的改了马上发给运行中的机器，「下次部署生效」的在下次部署时用上。' && sd.noValidate && sd.role === 'dialog', JSON.stringify([sd.title, sd.intro, sd.noValidate]));
check('settings: a field per setting, in order, every type', JSON.stringify(sd.fields.map((f) => f.id)) === JSON.stringify(['model_url', 'prompt', 'speed', 'fp16', 'voice', 'api_key', 'voices'])
  && JSON.stringify(sd.fields.map((f) => f.type)) === JSON.stringify(['text', 'textarea', 'number', 'bool', 'select', 'secret', 'models']), JSON.stringify(sd.fields.map((f) => [f.id, f.type])));
check('settings: each label is for its control (ps-<plugin>-<setting>)', sd.fields.every((f) => f.labelFor === `ps-voice-lab-${f.id}`) && sd.selBtnId === 'ps-voice-lab-voice' && sd.fields.map((f) => f.label).join() === '模型链接,提示模板,语速,半精度,音色,API 密钥,参考音色', JSON.stringify(sd.fields.map((f) => [f.label, f.labelFor])));
check('settings: 立即生效 / 下次部署生效, 必填, help', sd.fields[0].applies === '下次部署生效' && sd.fields[0].live === 'false' && sd.fields[0].required && sd.fields[0].requiredText === '必填' && sd.fields[2].applies === '立即生效' && sd.fields[2].live === 'true' && sd.fields[6].applies === '立即生效'
  && sd.fields[0].help.includes('HuggingFace') && sd.fields[1].help === '{text} 换成要读的文字' && !sd.fields[1].required && sd.fields[4].help === '' && sd.fields.slice(1).every((f) => !f.required), JSON.stringify(sd.fields));
check('settings: number with min, max, step; select with its entry; bool; textarea; text', JSON.stringify(sd.num) === JSON.stringify(['number', '0.5', '2', '0.1', '1']) && sd.selLabel === '清亮' && sd.bool[0] === true && sd.bool[1] === '开启'
  && sd.area[0].includes('{text}') && sd.area[1] === 4 && sd.text[0] === '' && sd.text[1] === 'off' && sd.text[2] === false, JSON.stringify([sd.num, sd.selLabel, sd.bool, sd.area, sd.text]));
check('settings: a secret stays empty, says 已设置, can be cleared', sd.secret[0] === 'password' && sd.secret[1] === '已设置' && sd.secret[2] && sd.secret[3] === '已设置（留空不修改）' && sd.secret[4] === '' && sd.secret[5] === 'new-password', JSON.stringify(sd.secret));
check('settings: the values equal the defaults here: no 恢复默认 anywhere', sd.fields.every((f) => !f.reset), JSON.stringify(sd.fields.map((f) => f.reset)));
check('settings: the models setting is drawn (empty here: its line, no line that says it is not moved over)', sd.models[0] === 0 && sd.models[1] === '还没有添加模型。' && sd.models[2], JSON.stringify(sd.models));
check('settings: the first field has the focus; the buttons are 取消 and 保存', sd.focus === 'ps-voice-lab-model_url' && JSON.stringify(sd.buttons) === JSON.stringify(['取消:button:false', '保存:submit:false']), JSON.stringify([sd.focus, sd.buttons]));
check('settings: the select lists its entries', JSON.stringify(await dropdownTexts('#ps-voice-lab-voice')) === JSON.stringify(['清亮', '低沉', '温柔']));
await ev(`(${q('#ps-voice-lab-voice')}.click(), true)`);
const layout = await ev(`(() => { const m = ${top}; const r = m.getBoundingClientRect(); const cs = getComputedStyle(m); return { w: Math.round(r.width), left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight, overflowY: cs.overflowY, rotate: cs.transform, tall: m.scrollHeight > m.clientHeight, maxW: cs.maxWidth }; })()`);
check('settings: wide (780 px, or the window less its margins), upright, scrolls inside when taller than the window, within the window', (phone ? layout.w === layout.vw - 48 : layout.w === 780) && layout.maxW === '780px' && layout.overflowY === 'auto' && (layout.rotate === 'none' || layout.rotate === 'matrix(1, 0, 0, 1, 0, 0)')
  && layout.left >= 0 && layout.right <= layout.vw && layout.top >= 0 && layout.bottom <= layout.vh, JSON.stringify(layout));
await noOverflow('the settings dialog');
await shot(join(out, 'settings.png'));

// Enter in a field sends the form; nothing was changed: closed, nothing sent, nothing said
await clearToast();
await ev(`(${q('#ps-voice-lab-model_url')}.focus(), true)`);
await pressEnter();
await sleep(300);
check('settings: Enter in a field saves; with nothing changed it closes without a request and without a word', (await dialogs()) === 0 && (await putsOf('voice-lab')).length === 0 && (await toastText()) === '', await toastText());
await openSettings('voice-lab');
await press('Escape', 'Escape', 27);
await sleep(200);
check('settings: Escape closes it, nothing sent', (await dialogs()) === 0 && (await putsOf('voice-lab')).length === 0);
await openSettings('voice-lab');
await fillText('#ps-voice-lab-speed', '1.9');
await click('[role=dialog] [data-part=ps-cancel]');
await sleep(200);
check('settings: 取消 closes it, nothing sent (what was typed is dropped)', (await dialogs()) === 0 && (await putsOf('voice-lab')).length === 0);
await openSettings('voice-lab');
check('settings: opened again it starts from the saved values (the dropped edit is gone)', (await ev(`${q('#ps-voice-lab-speed')}.value`)) === '1');
await ev(`(${q('[data-part=modal-backdrop]')}.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), true)`);
await sleep(200);
check('settings: a press on the veil closes it, nothing sent', (await dialogs()) === 0 && (await putsOf('voice-lab')).length === 0);
await openSettings('voice-lab');
await click(saveBtn);
await sleep(300);
check('settings: 保存 with nothing changed closes it, nothing sent, nothing said', (await dialogs()) === 0 && (await putsOf('voice-lab')).length === 0 && (await toastText()) === '', await toastText());

// a number out of range is refused before saving
await openSettings('voice-lab');
await fillText('#ps-voice-lab-speed', '5');
await click(saveBtn);
await sleep(300);
check('settings: a number out of range is not sent: the toast says the range, the dialog stays, the field keeps what was typed', (await toastText()) === '「语速」要在 0.5 到 2 之间' && (await dialogs()) === 1 && (await putsOf('voice-lab')).length === 0 && (await ev(`${q('#ps-voice-lab-speed')}.value`)) === '5', await toastText());
check('settings: the refusal is an error toast', (await ev(`${CG}.toast && ${CG}.toast.type`)) === 'error');

// fill in, then save: only what changed is sent
await fillText('#ps-voice-lab-model_url', 'https://huggingface.co/x/voice.bin');
await fillText('#ps-voice-lab-prompt', '请读：\n{text}');
await fillText('#ps-voice-lab-speed', '1.3');
await click('#ps-voice-lab-fp16');
await click('[role=dialog] [data-part=ps-clear]');
const secClear = await ev(`(() => { const f = ${fld('api_key')}; return [f.querySelector('[data-part=ps-state]').textContent, f.querySelector('[data-part=ps-state]').dataset.set, f.querySelector('[data-part=ps-clear]').hidden, f.querySelector('input').value]; })()`);
check('settings: 清除 empties the field, says 保存后清除 and the button goes', JSON.stringify(secClear) === JSON.stringify(['保存后清除', 'false', true, '']), JSON.stringify(secClear));
check('settings: the select takes an entry with the mouse', await choose('#ps-voice-lab-voice', { exact: '温柔' }) && (await text(`${fld('voice')}.querySelector('[data-part=select-label]')`)) === '温柔');
const putsBefore = (await putsOf('voice-lab')).length;
await saveClose();
const putAll = await putsOf('voice-lab');
const sentBody = putAll.length ? JSON.parse(putAll[putAll.length - 1][2]) : null;
check('settings: saved with only the changes, in the schema\'s order (secret cleared with "")', putAll.length === putsBefore + 1 && sentBody && JSON.stringify(sentBody) === JSON.stringify({ values: { model_url: 'https://huggingface.co/x/voice.bin', prompt: '请读：\n{text}', speed: 1.3, fp16: false, voice: 'nova', api_key: '' } }), JSON.stringify(sentBody));
check('settings: saved: the dialog closes and says so (success)', (await toastText()) === '设置已保存' && (await ev(`${CG}.toast.type`)) === 'success', await toastText());
const savedNow = JSON.stringify(await settingsOf('voice-lab'));
check('settings: the page shows the saved values', savedNow.includes('voice.bin') && savedNow.includes('"api_key":{"set":false}') && savedNow.includes('"voice":"nova"') && savedNow.includes('"speed":1.3') && savedNow.includes('"fp16":false'), after);

// opened again: what differs from the default offers 恢复默认
await openSettings('voice-lab');
const sr = await ev(`(() => { const m = ${top}; const r = (id) => { const b = m.querySelector('[data-part=ps-field][data-setting="' + id + '"] [data-part=ps-reset]'); return b && !b.hidden ? b.textContent : null; };
  return { reset: ['model_url', 'prompt', 'speed', 'fp16', 'voice', 'api_key'].map(r), model: m.querySelector('#ps-voice-lab-model_url').value, speed: m.querySelector('#ps-voice-lab-speed').value, fp16: m.querySelector('#ps-voice-lab-fp16').checked, voice: m.querySelector('[data-part=ps-field][data-setting=voice] [data-part=select-label]').textContent,
    secret: [m.querySelector('[data-part=ps-field][data-setting=api_key] [data-part=ps-state]').textContent, m.querySelector('#ps-voice-lab-api_key').placeholder, m.querySelector('[data-part=ps-clear]').hidden],
    resetStyle: (() => { const b = m.querySelector('[data-part=ps-reset]'); return b && { ml: getComputedStyle(b).marginLeft, ghost: getComputedStyle(b).backgroundColor }; })() }; })()`);
check('settings: 恢复默认 names the default (空, 开 / 关, the text) and is there only where the value differs from it', JSON.stringify(sr.reset) === JSON.stringify([null, '恢复默认（请用自然的语气读：\n{text}）', '恢复默认（1）', '恢复默认（开）', '恢复默认（alloy）', null]), JSON.stringify(sr.reset));
check('settings: the saved values are in the fields; the secret now says 未设置 and has no 清除', sr.model === 'https://huggingface.co/x/voice.bin' && sr.speed === '1.3' && sr.fp16 === false && sr.voice === '温柔' && sr.secret[0] === '未设置' && sr.secret[1] === '未设置' && sr.secret[2], JSON.stringify(sr));
await click('[role=dialog] [data-part=ps-field][data-setting="prompt"] [data-part=ps-reset]');
await click('[role=dialog] [data-part=ps-field][data-setting="speed"] [data-part=ps-reset]');
await click('[role=dialog] [data-part=ps-field][data-setting="fp16"] [data-part=ps-reset]');
await click('[role=dialog] [data-part=ps-field][data-setting="voice"] [data-part=ps-reset]');
const rs = await ev(`(() => { const m = ${top}; return { gone: Array.from(m.querySelectorAll('[data-part=ps-reset]')).every((b) => b.hidden), prompt: m.querySelector('#ps-voice-lab-prompt').value, speed: m.querySelector('#ps-voice-lab-speed').value, fp16: m.querySelector('#ps-voice-lab-fp16').checked, voice: m.querySelector('[data-part=ps-field][data-setting=voice] [data-part=select-label]').textContent }; })()`);
check('settings: 恢复默认 puts the default in the field and goes', rs.gone && rs.prompt === '请用自然的语气读：\n{text}' && rs.speed === '1' && rs.fp16 === true && rs.voice === '清亮', JSON.stringify(rs));
// an edit after 恢复默认 takes it back (the button stays away): the speed is sent as typed, the others as null
await fillText('#ps-voice-lab-speed', '1.7');
check('settings: an edit after 恢复默认 does not bring the button back', await ev(`${fld('speed')}.querySelector('[data-part=ps-reset]').hidden`));
await saveClose();
check('settings: 恢复默认 sends null for the fields it was pressed on (the typed one wins after an edit)', JSON.stringify(await lastBody('voice-lab')) === JSON.stringify({ values: { prompt: null, speed: 1.7, fp16: null, voice: null } }), JSON.stringify(await lastBody('voice-lab')));
const savedNow2 = await settingsOf('voice-lab');
check('settings: the panel put the defaults back; the page shows them', savedNow2.prompt === '请用自然的语气读：\n{text}' && savedNow2.fp16 === true && savedNow2.voice === 'alloy' && savedNow2.speed === 1.7, JSON.stringify(savedNow2));

// an emptied number goes back to the default; and its 恢复默认 is there
await openSettings('voice-lab');
check('settings: a number that differs from its default offers 恢复默认（1）', (await text(`${fld('speed')}.querySelector('[data-part=ps-reset]')`)) === '恢复默认（1）' && !(await ev(`${fld('speed')}.querySelector('[data-part=ps-reset]').hidden`)));
await fillText('#ps-voice-lab-speed', '');
await saveClose();
check('settings: an emptied number field sends null (the default)', JSON.stringify(await lastBody('voice-lab')) === JSON.stringify({ values: { speed: null } }) && (await settingsOf('voice-lab')).speed === 1, JSON.stringify(await lastBody('voice-lab')));

// the secret: a typed key (trimmed), 清除 and typing, nothing
await openSettings('voice-lab');
await fillText('#ps-voice-lab-api_key', '  fake-key-123  ');
await saveClose();
check('settings: a typed secret is sent trimmed, never shown back: the page only knows that it is set', JSON.stringify(await lastBody('voice-lab')) === JSON.stringify({ values: { api_key: 'fake-key-123' } }) && JSON.stringify((await settingsOf('voice-lab')).api_key) === '{"set":true}');
await openSettings('voice-lab');
check('settings: a set secret: 已设置 in the green, 清除 offered', (await text(`${fld('api_key')}.querySelector('[data-part=ps-state]')`)) === '已设置' && (await ev(`${fld('api_key')}.querySelector('[data-part=ps-state]').dataset.set`)) === 'true' && !(await ev(`${fld('api_key')}.querySelector('[data-part=ps-clear]').hidden`)));
await click('[role=dialog] [data-part=ps-clear]');
await fillText('#ps-voice-lab-api_key', 'x');
await fillText('#ps-voice-lab-api_key', '');
const secState = await ev(`(() => { const f = ${fld('api_key')}; return [f.querySelector('[data-part=ps-state]').textContent, f.querySelector('[data-part=ps-clear]').hidden]; })()`);
const putsSec = (await putsOf('voice-lab')).length;
await click(saveBtn);
await sleep(300);
check('settings: typing after 清除 cancels it (the state word and the button stay as they were); nothing typed, nothing sent', JSON.stringify(secState) === JSON.stringify(['保存后清除', true]) && (await dialogs()) === 0 && (await putsOf('voice-lab')).length === putsSec && JSON.stringify((await settingsOf('voice-lab')).api_key) === '{"set":true}', JSON.stringify(secState));

// a save that fails: told, the dialog stays with what was typed, the button is off while it runs, and it can be tried again
await openSettings('voice-lab');
await fillText('#ps-voice-lab-speed', '1.4');
const putsN = (await putsOf('voice-lab')).length;
await ev(`window.__fail = { re: 'PUT /api/plugins/voice-lab/settings', status: 400, error: '设置有误：试验用的失败', delay: 700 }; true`);
await click(saveBtn);
await sleep(150);
const during = await ev(`${q(saveBtn)}.disabled`);
await click(saveBtn);
await sleep(900);
check('settings: while it is sent the 保存 button is off (a second press sends nothing)', during === true && (await putsOf('voice-lab')).length === putsN + 1, `${during} ${(await putsOf('voice-lab')).length - putsN}`);
check('settings: a failed save: the panel\'s words in an error toast, the dialog stays with what was typed, the button works again', (await toastText()) === '设置有误：试验用的失败' && (await ev(`${CG}.toast.type`)) === 'error' && (await dialogs()) === 1 && (await ev(`${q('#ps-voice-lab-speed')}.value`)) === '1.4' && !(await ev(`${q(saveBtn)}.disabled`)) && (await settingsOf('voice-lab')).speed === 1);
await ev(`window.__fail = null; true`);
await saveClose();
check('settings: and tried again it is saved', JSON.stringify(await lastBody('voice-lab')) === JSON.stringify({ values: { speed: 1.4 } }) && (await settingsOf('voice-lab')).speed === 1.4 && (await toastText()) === '设置已保存');

// a text with a pattern, a select without a value, a type the panel does not know (the schemas are set in the page: the mock has none of these)
await sleep(600);
await ev(`${CG.replace('getState()', 'setState')}((s) => ({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((p) => (p.id !== 'voice-lab' ? p : { ...p,
  settings: { ...p.settings, voice: null },
  settings_schema: [...p.settings_schema.map((x) => (x.id === 'model_url' ? { ...x, pattern: '^https://', pattern_message: ' 只能是 https 链接 ' } : x)), { id: 'tint', type: 'colour', label: '颜色', help: '不认识的类型', applies: 'deploy' }] })) } })); true`);
await openSettings('voice-lab');
const ux = await ev(`(() => { const f = (id) => ${top}.querySelector('[data-part=ps-field][data-setting="' + id + '"]'); const u = f('tint'); return { sel: f('voice').querySelector('[data-part=select-label]').textContent, selReset: !!f('voice').querySelector('[data-part=ps-reset]') && !f('voice').querySelector('[data-part=ps-reset]').hidden, unknown: u.querySelector('[data-part=ps-unknown]').textContent, controls: u.querySelectorAll('input, select, textarea, button').length, help: u.querySelector('[data-part=ps-help]').textContent, err: f('model_url').querySelector('[data-part=ps-error]').hidden }; })()`);
check('settings: a select without a value shows its first entry; a type the panel does not know says so (with its help), no control', ux.sel === '清亮' && !ux.selReset && ux.unknown === '面板不认识的设置类型 colour' && ux.controls === 0 && ux.help === '不认识的类型' && ux.err, JSON.stringify(ux));
await fillText('#ps-voice-lab-model_url', 'ftp://x/y.bin');
await click(saveBtn);
await sleep(300);
const pat = await ev(`(() => { const e = ${fld('model_url')}.querySelector('[data-part=ps-error]'); return { hidden: e.hidden, text: e.textContent, red: getComputedStyle(e).color !== getComputedStyle(${fld('model_url')}.querySelector('[data-part=ps-label]')).color, focus: document.activeElement.id }; })()`);
check('settings: a text that does not match its pattern: the pattern\'s words (trimmed) under the field and in the toast, the field has the focus, nothing sent', !pat.hidden && pat.text === '只能是 https 链接' && pat.red && pat.focus === 'ps-voice-lab-model_url' && (await toastText()) === '只能是 https 链接' && (await dialogs()) === 1 && (await putsOf('voice-lab')).length === putsN + 2, JSON.stringify(pat));
await fillText('#ps-voice-lab-model_url', 'ftp://x/z.bin');
check('settings: typing takes the words away', await ev(`${fld('model_url')}.querySelector('[data-part=ps-error]').hidden`));
await ev(`${CG.replace('getState()', 'setState')}((s) => ({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((p) => (p.id !== 'voice-lab' ? p : { ...p, settings_schema: p.settings_schema.map((x) => (x.id === 'model_url' ? { ...x, pattern_message: '' } : x)) })) } })); true`);
await click('[role=dialog] [data-part=ps-cancel]');
await openSettings('voice-lab');
await fillText('#ps-voice-lab-model_url', 'ftp://x/z.bin');
await click(saveBtn);
await sleep(300);
check('settings: without words of its own the refusal says the field\'s format is wrong', (await toastText()) === '「模型链接」的格式不对' && (await text(`${fld('model_url')}.querySelector('[data-part=ps-error]')`)) === '「模型链接」的格式不对');
await fillText('#ps-voice-lab-model_url', 'https://huggingface.co/x/voice2.bin');
await choose('#ps-voice-lab-voice', { exact: '低沉' });
await saveClose();
check('settings: a text that matches is sent; a select that had no value sends the entry taken; the unknown type sends nothing', JSON.stringify(await lastBody('voice-lab')) === JSON.stringify({ values: { model_url: 'https://huggingface.co/x/voice2.bin', voice: 'echo' } }), JSON.stringify(await lastBody('voice-lab')));
await emit('plugins', {});
check('settings: a plugins event brings the panel\'s own schemas back', await until(`!${CG}.plugins.plugins.find((p) => p.id === 'voice-lab').settings_schema.some((x) => x.id === 'tint')`));

// a plugin with only a models setting: nothing to save, 完成 closes it
await openSettings('moss-image');
const mo = await ev(`(() => { const m = ${top}; return { title: m.querySelector('h2').textContent, fields: Array.from(m.querySelectorAll('[data-part=ps-field]')).map((x) => [x.dataset.setting, x.dataset.type, x.querySelector('[data-part=ps-label]').textContent, x.querySelector('[data-part=ps-applies]').textContent, (x.querySelector('[data-part=ps-help]') || {}).textContent]), pending: m.querySelectorAll('[data-part=ps-models-pending]').length, controls: m.querySelectorAll('input').length, rows: m.querySelectorAll('[data-part=ps-model]').length, buttons: Array.from(m.querySelectorAll('[data-part=row] button')).map((x) => x.textContent + ':' + x.type), focus: document.activeElement.id }; })()`);
check('settings: a plugin with only models: their label, 立即生效 and help; the list and the link field; only 完成, the focus in the link field', mo.title === '「MOSS 生图」的设置' && JSON.stringify(mo.fields) === JSON.stringify([['extra_models', 'models', '额外模型', '立即生效', '从 Civitai 或 HuggingFace 粘贴链接添加，部署了这个插件的机器会自动下载']])
  && mo.pending === 0 && mo.controls === 1 && mo.rows === 1 && JSON.stringify(mo.buttons) === JSON.stringify(['完成:submit']) && mo.focus === 'ps-moss-image-extra_models', JSON.stringify(mo));
await shot(join(out, 'settings-models.png'));
const mossPuts = (await putsOf('moss-image')).length;
await click(saveBtn);
await sleep(300);
check('settings: 完成 closes it and sends nothing', (await dialogs()) === 0 && (await putsOf('moss-image')).length === mossPuts);
// ====================================================================================================================
// the models setting (额外模型): old e2e/cdp_plugins.mjs (add a link, delete asks first, the folder choice), then every state of it
// ====================================================================================================================
const modelsBox = `document.querySelector('[role=dialog] [data-part=ps-models]')`;
const modelRows = () => ev(`Array.from(${modelsBox}.querySelectorAll('[data-part=ps-model]')).map((li) => ({ id: li.dataset.id, name: li.querySelector('[data-part=ps-model-name]').textContent, href: li.querySelector('[data-part=ps-model-name]').href, target: li.querySelector('[data-part=ps-model-name]').target, rel: li.querySelector('[data-part=ps-model-name]').rel,
  meta: li.querySelector('[data-part=ps-model-meta]').textContent, words: Array.from(li.querySelectorAll('[data-part=ps-word]')).map((w) => [w.textContent, w.title]), del: li.querySelector('[data-part=ps-model-del]').textContent, delOff: li.querySelector('[data-part=ps-model-del]').disabled }))`);
const urlId = (plugin, setting) => `#ps-${plugin}-${setting}`;
const addBtnOff = () => ev(`${modelsBox}.querySelector('[data-part=ps-model-add-btn]').disabled`);
const addClick = () => ev(`(${modelsBox}.querySelector('[data-part=ps-model-add-btn]').click(), true)`);
const folderBtn = `[role=dialog] [data-part=ps-models] [data-part=select-btn]`;
const postsOf = (plugin) => reqs(new RegExp(`POST .*/api/plugins/${plugin}/models$`));
const delsOf = (plugin) => reqs(new RegExp(`DELETE .*/api/plugins/${plugin}/models/`));
const errorToast = async () => (await ev(`${CG}.toast && ${CG}.toast.type`)) === 'error' ? await toastText() : '';

// the list as it is: a model of the plugin (the MOSS one), what its row shows
await openSettings('moss-image');
const mr = await modelRows();
const moe = mr[0];
check('models: a row per model: the name links to its page in a new tab; the folder, file, size and base model; the trigger words in plain words, whole in the tooltip',
  mr.length === 1 && moe.name.startsWith('MoeMoeMoss | 20 Artist Styles') && moe.href === 'https://civitai.com/models/1?modelVersionId=3431413' && moe.target === '_blank' && moe.rel === 'noopener noreferrer'
  && moe.meta === '放到 loras · style21-lokr-f8-step18500-comfy.safetensors · 约 141.9 MB · 基础模型 MOSS Image' && moe.del === '删除'
  && moe.words.length === 9 && JSON.stringify(moe.words[0]) === JSON.stringify(['deepseek-tan', 'deepseek-tan']) && JSON.stringify(moe.words[1]) === JSON.stringify(['画师 ciloranko', '<|artist|>ciloranko<|/artist|>']), JSON.stringify(mr));
check('models: the words 触发词 before the chips; the link field and the folder choice name themselves (the label is for the field)', await ev(`(() => { const li = ${modelsBox}.querySelector('[data-part=ps-model]'); const w = li.querySelector('[data-part=ps-model-words]'); const i = document.getElementById('ps-moss-image-extra_models');
  return w.firstElementChild.textContent === '触发词' && i.type === 'url' && i.placeholder === '粘贴 Civitai 模型页面链接，或 HuggingFace 文件链接' && i.autocomplete === 'off' && ${fld('extra_models')}.querySelector('[data-part=ps-label]').htmlFor === i.id
    && ${modelsBox}.querySelector('[data-part=inline-select]').textContent.startsWith('放到') && ${modelsBox}.querySelector('[data-part=select-label]').textContent === '自动'; })()`));
const mossFolders = await dropdownTexts(folderBtn);
await click(folderBtn);
await until(`${q(folderBtn)}.getAttribute('aria-expanded') !== 'true'`);
check('models: the folder choice is 自动 and the folders the plugin names', mossFolders.length === 13 && mossFolders[0] === '自动' && mossFolders[1] === 'loras' && mossFolders[12] === 'clip' && (await dialogs()) === 1, JSON.stringify(mossFolders));
await press('Escape', 'Escape', 27);
await until(`document.querySelectorAll('[role=dialog]').length === 0`);
check('settings: Escape closes the models-only one too', (await dialogs()) === 0);

await openSettings('voice-lab');
const emptyBox = await ev(`(() => { const e = ${modelsBox}.querySelector('[data-part=ps-model-empty]'); const cs = getComputedStyle(e); return { text: e.textContent, border: cs.borderTopStyle, rows: ${modelsBox}.querySelectorAll('[data-part=ps-model]').length }; })()`);
check('models: an empty list says so, in a dashed frame', emptyBox.text === '还没有添加模型。' && emptyBox.border === 'dashed' && emptyBox.rows === 0, JSON.stringify(emptyBox));
check('models: the folder choice of a plugin is 自动 and its folders', JSON.stringify(await dropdownTexts(folderBtn)) === JSON.stringify(['自动', 'voices', 'checkpoints']));
await click(folderBtn);
await until(`${q(folderBtn)}.getAttribute('aria-expanded') !== 'true'`);
const postsBefore = (await postsOf('voice-lab')).length;

// an empty link, and one of spaces: the panel's words, the focus goes to the field, nothing is sent
await clearToast();
await addClick();
await until(`${CG}.toast && ${CG}.toast.msg`);
check('models: an empty link: 「先粘贴模型链接」 as an error, the focus in the field, nothing sent', (await errorToast()) === '先粘贴模型链接' && (await ev(`document.activeElement.id`)) === 'ps-voice-lab-voices' && (await postsOf('voice-lab')).length === postsBefore);
await clearToast();
await fillInput(urlId('voice-lab', 'voices'), '   ');
await ev(`${q('#ps-voice-lab-model_url')}.focus(); true`);
await addClick();
await until(`${CG}.toast && ${CG}.toast.msg`);
check('models: a link of spaces is the same', (await errorToast()) === '先粘贴模型链接' && (await ev(`document.activeElement.id`)) === 'ps-voice-lab-voices' && (await postsOf('voice-lab')).length === postsBefore);

// a malformed link: sent, the panel refuses it, its words are shown, the field keeps what was typed, the button works again
await clearToast();
await fillInput(urlId('voice-lab', 'voices'), ' not a link ');
await addClick();
await until(`${CG}.toast && ${CG}.toast.msg`);
const badLink = await postsOf('voice-lab');
check('models: a malformed link: sent trimmed, the panel\'s words in an error toast, the field keeps it, no row, 添加 usable again',
  badLink.length === postsBefore + 1 && JSON.parse(badLink[badLink.length - 1][2]).url === 'not a link' && (await errorToast()) === '只支持 https 链接' && (await ev(`${q(urlId('voice-lab', 'voices'))}.value`)) === 'not a link'
  && (await modelRows()).length === 0 && !(await addBtnOff()), JSON.stringify([badLink.length - postsBefore, badLink[badLink.length - 1], await errorToast(), await ev(`${q(urlId('voice-lab', 'voices'))}.value`), await addBtnOff()]));

// a failing add: the button is off while it runs (a second press sends nothing), then the words, the field kept
await clearToast();
await fillInput(urlId('voice-lab', 'voices'), 'https://civitai.com/models/2');
await ev(`window.__fail = { re: 'POST /api/plugins/voice-lab/models', status: 502, error: '下载失败：试验用的失败', delay: 700 }; true`);
const nBeforeFail = (await postsOf('voice-lab')).length;
await addClick();
await until(`${modelsBox}.querySelector('[data-part=ps-model-add-btn]').disabled`);
const addDuring = await addBtnOff();
await addClick();
await until(`${CG}.toast && ${CG}.toast.msg`);
check('models: a failing add: 添加 is off while it runs (one request), then the panel\'s words, the link stays, no row, and it can be tried again',
  addDuring === true && (await postsOf('voice-lab')).length === nBeforeFail + 1 && (await errorToast()) === '下载失败：试验用的失败' && (await ev(`${q(urlId('voice-lab', 'voices'))}.value`)) === 'https://civitai.com/models/2'
  && (await modelRows()).length === 0 && !(await addBtnOff()));
await ev(`window.__fail = null; true`);

// the old check: add a link into a folder: the row with its folder, size and trigger words; the field is emptied, the folder stays
await clearToast();
check('models: the folder is taken from the choice', await choose(folderBtn, { exact: 'voices' }));
const putsBeforeModels = (await putsOf('voice-lab')).length;
await addClick();
await until(`${modelsBox}.querySelectorAll('[data-part=ps-model]').length === 1`);
const added = await modelRows();
const madd = await postsOf('voice-lab');
check('models: add a link: the entry with its folder, size and trigger words', added.length === 1 && added[0].name === 'Mock LoRA · v2' && /^放到 voices · mock_[a-z0-9]+\.safetensors · 约 217\.4 MB · 基础模型 MOSS Image$/.test(added[0].meta)
  && JSON.stringify(added[0].words) === JSON.stringify([['mock-word', 'mock-word'], ['画师 someone', '<|artist|>someone<|/artist|>']]) && added[0].href === 'https://civitai.com/models/2'
  && JSON.parse(madd[madd.length - 1][2]).folder === 'voices' && JSON.parse(madd[madd.length - 1][2]).setting === 'voices' && JSON.parse(madd[madd.length - 1][2]).url === 'https://civitai.com/models/2', JSON.stringify([added, madd[madd.length - 1]]));
check('models: after it: the toast with the name (success), the field empty, the folder kept, the empty line gone, 添加 usable, nothing saved with the dialog',
  (await toastText()) === '已添加：Mock LoRA · v2' && (await ev(`${CG}.toast.type`)) === 'success' && (await ev(`${q(urlId('voice-lab', 'voices'))}.value`)) === '' && (await text(`${modelsBox}.querySelector('[data-part=select-label]')`)) === 'voices'
  && (await ev(`${modelsBox}.querySelector('[data-part=ps-model-empty]')`)) === null && !(await addBtnOff()) && (await putsOf('voice-lab')).length === putsBeforeModels && (await dialogs()) === 1);
check('models: the store has it (the list is the plugin\'s)', (await settingsOf('voice-lab')).voices.length === 1);

// Enter adds the link instead of saving the dialog; 自动 sends an empty folder
await choose(folderBtn, { exact: '自动' });
await ev(`${q(urlId('voice-lab', 'voices'))}.focus(); true`);
await fillInput(urlId('voice-lab', 'voices'), 'https://huggingface.co/x/y/resolve/main/z.safetensors');
await pressEnter();
await until(`${modelsBox}.querySelectorAll('[data-part=ps-model]').length === 2`);
const madd2 = await postsOf('voice-lab');
check('models: Enter adds the link (the dialog stays open, nothing is saved); 自动 sends an empty folder', (await dialogs()) === 1 && (await putsOf('voice-lab')).length === putsBeforeModels && JSON.parse(madd2[madd2.length - 1][2]).folder === '' && JSON.parse(madd2[madd2.length - 1][2]).url.endsWith('z.safetensors'));

// delete: it asks first; 取消 leaves it; a failing delete says why and keeps the row; the button is off while it runs
const rowsNow = await modelRows();
const delSel = (i) => `${modelsBox}.querySelectorAll('[data-part=ps-model-del]')[${i}]`;
const delsBefore = (await delsOf('voice-lab')).length;
await ev(`(${delSel(0)}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
check('models: delete asks first, with the name and what stays; the button is 删除', (await topText()).includes('删除「Mock LoRA · v2」？已经下载到机器上的文件不会删，只是以后部署不再下载它。') && (await ev(`${top}.querySelector('button[type=submit]').textContent`)) === '删除'
  && (await ev(`${delSel(0)}.disabled`)) === true);
await confirmCancel();
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('models: 取消 deletes nothing and the button works again', (await delsOf('voice-lab')).length === delsBefore && (await modelRows()).length === 2 && !(await ev(`${delSel(0)}.disabled`)));
await clearToast();
await ev(`window.__fail = { re: 'DELETE .*/api/plugins/voice-lab/models/', status: 500, error: '删除失败：试验用的失败', delay: 700 }; true`);
await ev(`(${delSel(0)}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
await confirmOk();
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
const delDuring = await ev(`${delSel(0)}.disabled`);
await until(`${CG}.toast && ${CG}.toast.msg`);
check('models: a failing delete: the button is off while it runs, then the panel\'s words as an error; the row stays; it works again', delDuring === true && (await errorToast()) === '删除失败：试验用的失败' && (await modelRows()).length === 2 && !(await ev(`${delSel(0)}.disabled`)) && (await delsOf('voice-lab')).length === delsBefore + 1);
await ev(`window.__fail = null; true`);
await clearToast();
const firstId = rowsNow[0].id;
await ev(`(${delSel(0)}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
await confirmOk();
await until(`${modelsBox}.querySelectorAll('[data-part=ps-model]').length === 1`);
const dels = await delsOf('voice-lab');
check('models: delete (asks first): the request names the model and the setting; the row goes; the toast says 已删除', dels.length === delsBefore + 2 && dels[dels.length - 1][0].endsWith(`/api/plugins/voice-lab/models/${firstId}?setting=voices`) && (await toastText()) === '已删除'
  && (await modelRows())[0].id === rowsNow[1].id);
await until(`${CG}.plugins.plugins.find((p) => p.id === 'voice-lab').settings.voices.length === 1`);

// the list follows the panel: an add and a delete that this dialog did not make arrive with the `plugins` event
await ev(`fetch('/api/plugins/voice-lab/models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setting: 'voices', url: 'https://example.com/other.safetensors', folder: 'checkpoints' }) }).then(() => true)`);
check('models: a model added elsewhere shows up (the plugins event)', await until(`${modelsBox}.querySelectorAll('[data-part=ps-model]').length === 2`));
const lastId = (await modelRows())[1].id;
await ev(`fetch('/api/plugins/voice-lab/models/${lastId}?setting=voices', { method: 'DELETE' }).then(() => true)`);
check('models: and one removed elsewhere goes', await until(`${modelsBox}.querySelectorAll('[data-part=ps-model]').length === 1`));
const listReads = (await reqs(/GET \/api\/plugins$/)).length;
await emit('plugins', {});
await until(`window.__reqs.filter((r) => (r[1] + ' ' + r[0]).endsWith('GET /api/plugins')).length > ${listReads}`);
check('models: the list is the plugin\'s: after an event it is the same', (await modelRows()).length === 1);

// the phone and the small window: the row of the field, the folder and the button stays inside the dialog
const fit = await ev(`(() => { const m = ${top}.getBoundingClientRect(); const kids = Array.from(${modelsBox}.querySelector('[data-part=ps-model-add]').children).map((c) => c.getBoundingClientRect()); const li = ${modelsBox}.querySelector('[data-part=ps-model]').getBoundingClientRect();
  return { inside: kids.every((r) => r.left >= m.left && r.right <= m.right) && li.left >= m.left && li.right <= m.right, rows: new Set(kids.map((r) => Math.round((r.top + r.bottom) / 2 / 10))).size }; })()`);
check('models: the field, the folder choice and 添加 are inside the dialog' + (phone ? ' (they wrap)' : ' (one line)'), fit.inside && (phone ? fit.rows >= 2 : fit.rows === 1), JSON.stringify(fit));
await noOverflow('the models setting');
await shot(join(out, 'settings-models-list.png'));
// models are not part of 保存: with nothing else changed it closes and sends nothing
await saveClose();
check('models: they are live, not saved with 保存: nothing is sent when it closes', (await putsOf('voice-lab')).length === putsBeforeModels);
await sleep(500);
// T4: the warning
await click(`[data-part=pm-machine][data-key="${T4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await sleep(300);
const d1 = await ev(dialogState);
check('deploy dialog (T4): only what is not there; the T4 picks 小模型; one choice is preselected', d1.rows.length === 1 && d1.rows[0].name === '语音实验' && !d1.rows[0].disabled && d1.rows[0].checked && d1.rows[0].variant === '小模型（6 GB）', JSON.stringify(d1));
check('deploy dialog: 14 + 6 = 20 GB of 15: the warning shows (coral)', d1.over && d1.sum.includes('已部署 14 GB + 这次 6 GB = 20 GB') && d1.sum.includes('15 GB') && d1.sum.includes('超出了'), d1.sum);
check('deploy dialog: the over-memory sum is on the coral ground', await ev(`getComputedStyle(${top}.querySelector('[data-part=pd-sum]')).backgroundColor`) !== (await ev(`getComputedStyle(${top}.querySelector('[data-part=pd-row]')).backgroundColor`)));
await choose('[role=dialog] [data-part=pd-row] [data-part=select-btn]', { exact: '大模型（18 GB）' });
const d2 = await ev(`${top}.querySelector('[data-part=pd-sum]').textContent`);
check('deploy dialog: the sum follows the variant (large: 18 GB)', d2.includes('这次 18 GB = 32 GB') && (await ev(dialogState)).rows[0].need === '声明 18 GB', d2);
check('deploy dialog: the variant dropdown lists both with their memory', await ev(`(() => { ${top}.querySelector('[data-part=pd-row] [data-part=select-btn]').click(); return true; })()`) && await until(`${top}.querySelectorAll('[data-part=select-list] li').length === 2`) && JSON.stringify(await ev(`Array.from(${top}.querySelectorAll('[data-part=select-list] li')).map((x) => x.textContent.replace(/^✓ /, ''))`)) === JSON.stringify(['小模型（6 GB）', '大模型（18 GB）']));
await ev(`(${top}.querySelector('[data-part=pd-row] [data-part=select-btn]').click(), true)`);
await shot(join(out, 'deploy-dialog.png'));
await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
const warn = await modalMsg();
check('deploy: over the memory, asks before deploying', warn.includes('32 GB') && warn.includes('15 GB') && (await reqs(/POST .*\/api\/plugins\/deploy$/)).length === 1 && (await ev(`${top}.querySelector('button[type=submit]').textContent`)) === '仍然部署', warn);
await confirmCancel();
await sleep(200);
check('deploy: saying no to the warning keeps the dialog and sends nothing', (await dialogs()) === 1 && (await reqs(/POST .*\/api\/plugins\/deploy$/)).length === 1);
await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
await confirmOk();
await sleep(1200);
const dep = await reqs(/POST .*\/api\/plugins\/deploy$/);
const t4rows = await ev(`Array.from(${block(T4)}.querySelectorAll('[data-part=pm-inst]')).map((r) => [r.dataset.plugin, r.querySelector('[data-part=pm-phase]').textContent, r.querySelector('[data-part=pm-variant]').textContent])`);
check('deploy: one call per plugin, with the variant; the row appears (event)', dep.length === 2 && JSON.parse(dep[1][2]).plugin === 'voice-lab' && JSON.parse(dep[1][2]).variant === 'large' && JSON.parse(dep[1][2]).account === 'awork1234' && (await dialogs()) === 0
  && JSON.stringify(t4rows) === JSON.stringify([['moss-image', '部署中', '标准'], ['voice-lab', '部署中', '大模型']]), JSON.stringify([dep, t4rows]));
check('deploy: the panel\'s answer is told as a success', (await toastText()).includes('已开始在 grab-1765362222 上部署「语音实验」') && (await ev(`document.getElementById('toast').classList.contains('success')`)), await toastText());
check('deploy: the machine\'s declared memory follows the new row (14 + 18 of 15: over)', await until(`${part(block(T4), 'pm-vram-declared')}.querySelector('[data-part=pm-vram-text]').textContent === '32 GB / 共 15 GB，超出了' && ${part(block(T4), 'pm-vram-declared')}.querySelector('[data-part=pm-vram-meter]').dataset.level === 'crit' && ${part(block(T4), 'pm-vram-declared')}.querySelector('[data-part=meter-fill]').style.width === '100%'`));
await shot(join(out, 'plugins-t4-over.png'));

// several plugins at once: each on its own, a failure told
await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await sleep(300);
const d3 = await ev(dialogState);
check('with the setting filled in both plugins can be chosen; none is preselected', d3.rows.length === 2 && d3.rows.every((r) => !r.disabled && !r.checked && !r.why) && d3.ok, JSON.stringify(d3.rows));
await click('[data-part=pd-row][data-plugin="moss-image"] input[type=checkbox]');
await click('[data-part=pd-row][data-plugin="voice-lab"] input[type=checkbox]');
await choose('[role=dialog] [data-part=pd-row][data-plugin="voice-lab"] [data-part=select-btn]', { includes: '小模型' });
const d4 = await ev(dialogState);
check('two chosen: the sum counts both (20 + 6 GB), no limit known so no warning', d4.sum.includes('这次 26 GB = 26 GB') && !d4.over, d4.sum);
await ev(`window.__fail = { re: 'POST /api/plugins/deploy', status: 400, error: '这台机器没有 GPU' }; true`);
await confirmOk();
await sleep(800);
await ev(`window.__fail = null; true`);
const t3 = await toastText();
check('a failure of every plugin is told, named, with the panel\'s words; the dialog closes', t3.startsWith('部署失败 ') && t3.includes('「MOSS 生图」：这台机器没有 GPU') && t3.includes('「语音实验」：这台机器没有 GPU') && t3.includes('；') && (await dialogs()) === 0 && (await ev(`document.getElementById('toast').classList.contains('error')`)), t3);
await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await click('[data-part=pd-row][data-plugin="moss-image"] input[type=checkbox]');
await click('[data-part=pd-row][data-plugin="voice-lab"] input[type=checkbox]');
await choose('[role=dialog] [data-part=pd-row][data-plugin="voice-lab"] [data-part=select-btn]', { includes: '小模型' });
await confirmOk();
await sleep(1500);
const dep2 = (await reqs(/POST .*\/api\/plugins\/deploy$/)).slice(-2).map((r) => JSON.parse(r[2]));
check('two chosen: two calls in the order of the rows, each with its own variant', dep2.length === 2 && dep2[0].plugin === 'moss-image' && dep2[0].variant === 'quality' && dep2[1].plugin === 'voice-lab' && dep2[1].variant === 'small' && dep2.every((x) => x.session === 'grab-1765344444'), JSON.stringify(dep2));
const tt = await toastText();
check('and the answers are joined with ； in one toast', tt.includes('已开始在 grab-1765344444 上部署「MOSS 生图」；已开始在 grab-1765344444 上部署「语音实验」'), tt);
check('the G4 block shows both rows now (部署中), no more 还没有部署插件', await until(`${block(G4)}.querySelectorAll('[data-part=pm-inst]').length === 2 && ${part(block(G4), 'pm-none')}.hidden`));
check('with both deployed there is nothing left to choose: the dialog says so', (await (async () => {
  await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
  await until(`document.querySelectorAll('[role=dialog]').length === 1`);
  const s = await ev(dialogState);
  await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
  return s;
})()).empty.includes('启用的插件都已经部署在这台机器上了。'));
// no plugin enabled at all
await ev(`window.__cg.store.setState((s) => ({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((p) => ({ ...p, enabled: false })) } })); true`);
await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('with no plugin enabled the dialog sends the user to 已安装的插件', (await ev(dialogState)).empty.includes('还没有启用的插件：在下面「已安装的插件」里启用或安装一个。'));
await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
await emit('plugins', {});
await until(`${CG}.plugins.plugins.some((p) => p.enabled)`);
// a machine that is not on the panel: the dialog refuses
const gone = await ev(`window.__cg.plugins.openDeployDialog('default', 'grab-gone').then(() => 'opened', (e) => e.message)`);
check('openDeployDialog for a machine that is not there: it says so and opens nothing', gone === 'grab-gone 已经不在面板上了' && (await dialogs()) === 0, gone);
// a button that waits for the dialog is disabled while it is open
await click(`[data-part=pm-machine][data-key="${G4}"] [data-part=pm-deploy]`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('while its dialog is open the 部署插件 button is disabled (it waits for the dialog)', await ev(`${part(block(G4), 'pm-deploy')}.disabled`));
await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
await sleep(200);
check('and it is usable again after', !(await ev(`${part(block(G4), 'pm-deploy')}.disabled`)));
// a plugin whose files have problems / a placeholder, in the dialog
await ev(`window.__cg.store.setState((s) => ({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((p) => (p.id === 'voice-lab' ? { ...p, placeholder: '还没有接模型：等下一版' } : p)) } })); true`);
await ev(`window.__cg.plugins.openDeployDialog('awork1234', 'grab-1765362222'); true`);
await emit('plugins', {});
await sleep(100);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
await sleep(300);

// ====================================================================================================================
// the notice after a grab (old e2e/cdp_deployflow.mjs)
// ====================================================================================================================
check('no notice for the machines held at load', (await ev(`document.querySelectorAll('[data-part=grab-notice]').length`)) === 0);
check('the notices have a place of their own, over every tab', await ev(`!!${q('#grab-notices')} && ${q('#grab-notices')}.getAttribute('role') === 'status' && getComputedStyle(${q('#grab-notices')}).position === 'fixed'`));
// a required setting empty would block voice-lab: fill it on the page's copy so one plugin can run on a TPU (it is set already by the PUT above)
await mock('grab?account=default&name=grab-tpu-1&label=' + encodeURIComponent('TPU v6e1'));
check('a machine grabbed while the page is open: one notice', await until(`document.querySelectorAll('[data-part=grab-notice]').length === 1`));
const n1 = await ev(`(() => { const n = ${q('[data-part=grab-notice]')}; return { text: n.textContent, key: n.dataset.key, btn: n.querySelector('button').textContent, close: n.querySelector('button[aria-label]').getAttribute('aria-label') + n.querySelector('button[aria-label]').textContent, bold: n.querySelector('strong').textContent, mono: n.querySelector('span').textContent }; })()`);
check('notice says what was grabbed and asks', n1.text.includes('抢到 TPU v6e1') && n1.text.includes('grab-tpu-1') && n1.text.includes('部署插件？') && n1.btn === '部署插件' && n1.bold === '抢到 TPU v6e1' && n1.mono === '（grab-tpu-1 · 默认账号）' && n1.close === '关闭×', JSON.stringify(n1));
check('a machine that turned up gets its block on the page', await until(`!!document.querySelector('[data-part=pm-machine][data-key="default/grab-tpu-1"]')`) && (await text(part(block('default/grab-tpu-1'), 'held-label'))) === 'TPU v6e1');
const nrect = await ev(`(() => { const r = ${q('#grab-notices')}.getBoundingClientRect(); return { left: r.left, bottom: window.innerHeight - r.bottom, width: r.width, vw: window.innerWidth }; })()`);
check(phone ? 'on a phone the notices sit 12 px from the left, 84 px above the bottom (over the toast), the width of the window less 24' : 'the notices sit at the lower left: 24 px from the edges, 420 px wide', phone ? nrect.left === 12 && Math.round(nrect.bottom) === 84 && Math.round(nrect.width) === nrect.vw - 24 : nrect.left === 24 && Math.round(nrect.bottom) === 24 && Math.round(nrect.width) === 420, JSON.stringify(nrect));
await shot(join(out, 'notice-shot.png'));
await noOverflow('with the notice');
// the same status again (an event after a reconnect): no second notice
await ev(`fetch('/mock/push?event=status&data=' + encodeURIComponent(JSON.stringify({ account: 'default', status: ${CG}.statuses.default })))`);
await sleep(600);
check('the same machine again: still one notice', (await ev(`document.querySelectorAll('[data-part=grab-notice]').length`)) === 1);
await ev(`(${q('[data-part=grab-notice] button')}.click(), true)`);
check('notice button opens the dialog of the new machine', await until(`document.querySelector('[role=dialog] h2') && document.querySelector('[role=dialog] h2').textContent.includes('grab-tpu-1')`));
await sleep(300);
const rows1 = await ev(`Array.from(document.querySelectorAll('[role=dialog] [data-part=pd-row]')).map((r) => [r.querySelector('[data-part=pd-name]').textContent, r.querySelector('input').checked, r.querySelector('input').disabled])`);
check('exactly one plugin can run on the TPU: preselected (MOSS needs a GPU)', JSON.stringify(rows1) === JSON.stringify([['MOSS 生图', false, true], ['语音实验', true, false]]), JSON.stringify(rows1));
check('the notice is gone once its dialog opens', (await ev(`document.querySelectorAll('[data-part=grab-notice]').length`)) === 0);
await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
await sleep(300);
check('nothing was deployed by itself', (await mock('deploys')).deploys.every((x) => x.session !== 'grab-tpu-1'));
// a GPU: two plugins fit, none preselected; closing the notice just closes it
await mock('grab?account=default&name=grab-gpu-2&label=' + encodeURIComponent('GPU T4（高内存）'));
check('a second grab: its own notice', await until(`document.querySelectorAll('[data-part=grab-notice]').length === 1 && document.querySelector('[data-part=grab-notice]').dataset.key === 'default/grab-gpu-2'`));
await ev(`(${q('[data-part=grab-notice] button')}.click(), true)`);
await until(`document.querySelector('[role=dialog] h2') && document.querySelector('[role=dialog] h2').textContent.includes('grab-gpu-2')`);
await sleep(300);
const rows2 = await ev(`Array.from(document.querySelectorAll('[role=dialog] [data-part=pd-row]')).map((r) => [r.querySelector('[data-part=pd-name]').textContent, r.querySelector('input').checked])`);
check('two plugins fit a GPU: none preselected', rows2.length === 2 && rows2.every((r) => !r[1]), JSON.stringify(rows2));
await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
await sleep(300);
await mock('grab?account=default&name=grab-gpu-3&label=' + encodeURIComponent('GPU L4'));
await until(`document.querySelectorAll('[data-part=grab-notice]').length === 1`);
await ev(`(${q('[data-part=grab-notice] button[aria-label]')}.click(), true)`);
check('× closes the notice, and it does not come back', (await ev(`document.querySelectorAll('[data-part=grab-notice]').length`)) === 0);
await sleep(500);
check('still nothing deployed by a notice', (await mock('deploys')).deploys.every((x) => !/grab-(tpu-1|gpu-2|gpu-3)/.test(x.session)));
// two notices at once, and one for the second account (tagged), taken away when the machine is let go
await mock('grab?account=default&name=grab-gpu-4&label=' + encodeURIComponent('GPU L4'));
await mock('grab?account=awork1234&name=grab-w-5&label=' + encodeURIComponent('GPU A100'));
check('two machines at once: two notices, the account of the second is named', await until(`document.querySelectorAll('[data-part=grab-notice]').length === 2`) && (await ev(`Array.from(document.querySelectorAll('[data-part=grab-notice]')).map((n) => n.querySelector('span').textContent)`)).join() === '（grab-gpu-4 · 默认账号）,（grab-w-5 · 工作号）');
const w5 = await ev(`${q('[data-part=grab-notice][data-key="awork1234/grab-w-5"]')}.querySelector('button').click()`);
await until(`document.querySelector('[role=dialog] h2') && document.querySelector('[role=dialog] h2').textContent.includes('grab-w-5')`);
await sleep(300);
check('the dialog of the second account\'s machine names the account', (await ev(dialogState)).msg.startsWith('GPU A100（工作号）。'), (await ev(dialogState)).msg);
await ev(`(${q('[data-part=pd-cancel]')}.click(), true)`);
await sleep(200);
// a machine is let go: its notice goes with it, and the page asks for the machines again
const machinesAsked = (await reqs(/GET .*\/api\/plugins\/machines$/)).length;
await ev(`fetch('/mock/push?event=status&data=' + encodeURIComponent(JSON.stringify({ account: 'default', status: { ...${CG}.statuses.default, machines: ${CG}.statuses.default.machines.filter((m) => m.name !== 'grab-gpu-4') } })))`);
check('a machine let go takes its notice away', await until(`document.querySelectorAll('[data-part=grab-notice]').length === 0`));
check('and the page asks for the machines again (a machine was let go)', await (async () => { for (let i = 0; i < 30; i++) { if ((await reqs(/GET .*\/api\/plugins\/machines$/)).length > machinesAsked) return true; await sleep(100); } return false; })());

// ====================================================================================================================
// the sub-page buttons: the dots
// ====================================================================================================================
await open(null); // the grabs above left more than three machines in the mock
const dots = () => ev(`Array.from(document.querySelectorAll('#create-sub [data-sub]')).map((b) => [b.dataset.sub, b.querySelector('[data-part=dot]').hidden ? '' : b.querySelector('[data-part=dot]').dataset.dot, b.title])`);
const dd = await dots();
check('sub-nav dots: 插件\'s dot is mint with "N 台运行中"; the plugin\'s own too', dd.find((x) => x[0] === 'plugins')[1] === 'on' && /^\d 台运行中$/.test(dd.find((x) => x[0] === 'plugins')[2]) && dd.find((x) => x[0] === 'create/moss-image')[1] === 'on' && dd.find((x) => x[0] === 'library')[1] === '', JSON.stringify(dd));
check('the dot is mint', await ev(`getComputedStyle(${q('#create-sub-plugins [data-part=dot]')}).backgroundColor === getComputedStyle(${q('[data-part=pt-state][data-set=true]')}).backgroundColor`));
await ev(`window.__cg.store.setState((s) => ({ machines: s.machines.map((m) => ({ ...m, instances: m.instances.map((i) => ({ ...i, phase: 'failed' })) })) })); true`);
const dd2 = await dots();
check('dot: coral when all that are left failed ("N 台部署失败")', dd2.find((x) => x[0] === 'plugins')[1] === 'err' && /台部署失败$/.test(dd2.find((x) => x[0] === 'plugins')[2]), JSON.stringify(dd2));
await ev(`window.__cg.store.setState((s) => ({ machines: s.machines.map((m) => ({ ...m, instances: m.instances.map((i) => ({ ...i, phase: 'deploying' })) })) })); true`);
const dd3 = await dots();
check('dot: pulsing blue while one deploys and none runs ("N 台部署中")', dd3.find((x) => x[0] === 'plugins')[1] === 'busy' && /台部署中$/.test(dd3.find((x) => x[0] === 'plugins')[2]), JSON.stringify(dd3));
await ev(`window.__cg.store.setState((s) => ({ machines: s.machines.map((m) => ({ ...m, instances: [] })) })); true`);
const dd4 = await dots();
check('dot: none when nothing is deployed, and no title', dd4.every((x) => !x[1] && !x[2]), JSON.stringify(dd4));
await emit('plugins', {});
check('a plugins event brings the mock\'s deployments back, and the dots with them', await until(`${q('#create-sub-plugins [data-part=dot]')} && !${q('#create-sub-plugins [data-part=dot]')}.hidden`));

// ====================================================================================================================
// the installed plugins
// ====================================================================================================================
const cards = await ev(`Array.from(document.querySelectorAll('[data-part=pl-item]')).map((c) => c.dataset.id)`);
check('a card per installed plugin, in the panel\'s order', JSON.stringify(cards) === JSON.stringify(['moss-image', 'voice-lab', 'broken-demo']), JSON.stringify(cards));
const c1 = await ev(`(() => { const c = ${card('moss-image')}; return { name: c.querySelector('[data-part=pl-name]').textContent, version: c.querySelector('[data-part=pl-version]').textContent, kind: c.querySelector('[data-part=kind-tag]').textContent, builtin: !!c.querySelector('[data-part=pl-builtin]'), placeholder: !!c.querySelector('[data-part=pl-placeholder]'), enable: c.querySelector('[data-part=pl-enable]').checked, enableText: c.querySelector('label').textContent, desc: c.querySelector('[data-part=pl-desc]').textContent, facts: c.querySelector('[data-part=pl-facts]').textContent, api: !!c.querySelector('[data-part=pl-api]'), problems: !!c.querySelector('[data-part=problems]'), update: c.querySelector('[data-part=pl-update]') && c.querySelector('[data-part=pl-update]').textContent, buttons: Array.from(c.querySelectorAll('[data-part=row] > *')).map((x) => x.textContent), dashed: getComputedStyle(c).borderStyle }; })()`);
check('MOSS 生图: name, version, the 生图 tag, 内置, enabled, the description, the facts', c1.name === 'MOSS 生图' && c1.version === '1.0.0' && c1.kind === '生图' && c1.builtin && !c1.placeholder && c1.enable && c1.enableText === '已启用' && c1.desc.startsWith('用 ComfyUI 运行 MOSS-Image 生图。') && c1.dashed === 'solid'
  && c1.facts === 'id moss-image · 需要 GPU · 显存 14–20 GB · 2 个规格（标准、高画质） · 用下载令牌 HuggingFace、Civitai · 自带界面 ComfyUI' && !c1.api && !c1.problems, JSON.stringify(c1));
check('MOSS 生图: the built-in copy is newer: 更新到内置版本 1.0.1 offered; the buttons are 设置, 编辑, 导出, 删除', c1.update.includes('面板自带的版本是 1.0.1，这里装的是 1.0.0。') && c1.update.includes('更新到内置版本 1.0.1') && JSON.stringify(c1.buttons) === JSON.stringify(['设置', '编辑', '导出', '删除']), JSON.stringify([c1.update, c1.buttons]));
const c2 = await ev(`(() => { const c = ${card('broken-demo')}; return { version: c.querySelector('[data-part=pl-version]').textContent, kind: c.querySelector('[data-part=kind-tag]').textContent, enable: c.querySelector('[data-part=pl-enable]').checked, enableText: c.querySelector('label').textContent, dashed: getComputedStyle(c).borderStyle, shadow: getComputedStyle(c).boxShadow, problems: Array.from(c.querySelectorAll('[data-part=problems] li')).map((x) => x.textContent), buttons: Array.from(c.querySelectorAll('[data-part=row] > *')).map((x) => x.textContent), nameColor: getComputedStyle(c.querySelector('[data-part=pl-name]')).color, normalColor: getComputedStyle(${card('moss-image')}.querySelector('[data-part=pl-name]')).color, desc: !!c.querySelector('[data-part=pl-desc]') }; })()`);
check('a plugin whose files are wrong: 版本未知, 其他, switched off (dashed, no shadow, its name faint), the problem with its place', c2.version === '版本未知' && c2.kind === '其他' && !c2.enable && c2.enableText === '已停用' && c2.dashed === 'dashed' && c2.shadow === 'none' && c2.nameColor !== c2.normalColor && !c2.desc
  && JSON.stringify(c2.problems) === JSON.stringify(['plugin.yaml 第 3 行第 7 列，kind：「kind」只能是 image、chat、speech、other 之一，不能是「picture」']) && JSON.stringify(c2.buttons) === JSON.stringify(['编辑', '导出', '删除']), JSON.stringify(c2));
check('a plugin without settings has no 设置 button', !(await ev(`!!${card('broken-demo')}.querySelector('[data-part=pl-settings]')`)));
check('the 导出 link downloads the plugin\'s zip', (await ev(`(() => { const a = ${card('moss-image')}.querySelector('[data-part=pl-export]'); return a.getAttribute('href') + ' ' + a.download + ' ' + a.tagName; })()`)) === '/api/plugins/moss-image/export moss-image.zip A');
// the states a card can have that the mock does not make: a placeholder, an OpenAI interface, a copy with no version, a builtin that is the same
await ev(`window.__cg.store.setState((s) => ({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((p) => (p.id === 'voice-lab' ? { ...p, placeholder: '还没有接模型：等下一版', api: { kind: 'openai-chat', model_setting: 'model_name' }, settings: { ...p.settings, model_name: ' my-voice ' }, builtin: { version: '0.2.0' } } : p.id === 'broken-demo' ? { ...p, builtin: { version: '2.0.0' } } : p)) } })); true`);
const c3 = await ev(`(() => { const c = ${card('voice-lab')}; return { tag: !!c.querySelector('[data-part=pl-placeholder]') && c.querySelector('[data-part=pl-placeholder]').textContent, text: c.querySelector('[data-part=pl-placeholder-text]').textContent, api: c.querySelector('[data-part=pl-api]').textContent, builtin: !!c.querySelector('[data-part=pl-builtin]'), update: !!c.querySelector('[data-part=pl-update]') }; })()`);
check('a placeholder plugin: the 占位 tag and its text; an OpenAI interface: its model; a built-in copy of the same version: no offer', c3.tag === '占位' && c3.text === '还没有接模型：等下一版' && c3.api === 'OpenAI 接口：my-voice' && c3.builtin && !c3.update, JSON.stringify(c3));
check('a built-in newer than a plugin without a version: the offer says 改坏的一份', (await ev(`${card('broken-demo')}.querySelector('[data-part=pl-update]').textContent`)).includes('这里装的是 改坏的一份'));
await emit('plugins', {});
await until(`!${card('voice-lab')}.querySelector('[data-part=pl-placeholder]')`);
// the button of the part that is moved over later: a place that says so (the 设置 button opens the settings dialog, checked above)
check('设置: the button opens the settings dialog', await (async () => { await click('[data-part=pl-item][data-id="moss-image"] [data-part=pl-settings]'); const ok = await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${top}.querySelector('h2').textContent === '「MOSS 生图」的设置'`, 5000); await press('Escape', 'Escape', 27); await sleep(200); return ok && (await dialogs()) === 0; })());
await ev(`window.__cg.store.setState({ toast: null }); true`);
check('openPluginSettings, openPluginEditor and openDeployDialog are reachable from the page (for the pages that call them)', await ev(`typeof window.__cg.plugins.openPluginSettings === 'function' && typeof window.__cg.plugins.openPluginEditor === 'function' && typeof window.__cg.plugins.openDeployDialog === 'function'`));
await shot(join(out, 'plugins-cards.png'));

// ====================================================================================================================
// the editor of a plugin's files (third part: old e2e/cdp_plugins.mjs and cdp_t6.mjs, then every state of it)
// ====================================================================================================================
const EDQ = (n) => q(`[data-part=${n}]`);
const TA = EDQ('ed-text');
const pressMod = async (key, code, vk, modifiers) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
};
const edSet = (v) => ev(`(() => { const t = ${TA}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${js(v)}); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const edValue = () => ev(`${TA}.value`);
const edState = () => ev(`${EDQ('ed-state')}.textContent`);
const edPath = () => ev(`${EDQ('ed-path')}.textContent`);
const edFileBtn = (name) => `Array.from(document.querySelectorAll('[data-part=ed-file]')).find((f) => f.dataset.path === ${js(name)})`;
const edNames = () => ev(`Array.from(document.querySelectorAll('[data-part=ed-file-name]')).map((f) => f.textContent)`);
const edProblems = () => ev(`Array.from(document.querySelectorAll('[data-part=ed-problem]')).map((p) => p.textContent)`);
const edLine = () => ev(`(() => { const t = ${TA}; return t.value.slice(0, t.selectionStart).split('\\n').length; })()`);
const edSel = () => ev(`(() => { const t = ${TA}; return t.value.slice(t.selectionStart, t.selectionEnd); })()`);
const edAsk = async () => { await until(`document.querySelectorAll('[role=dialog]').length === 2`, 5000); return modalMsg(); };
const edOpen = async (id, file = 'plugin.yaml') => {
  await click(`[data-part=pl-item][data-id="${id}"] [data-part=pl-edit]`);
  return until(`document.querySelectorAll('[role=dialog]').length === 1 && !!${EDQ('ed-path')} && ${EDQ('ed-path')}.textContent === ${js(file)}`, 8000);
};
const edGo = async (name) => { await ev(`(${edFileBtn(name)}.click(), true)`); return until(`${EDQ('ed-path')}.textContent === ${js(name)}`, 8000); };
const edClose = async () => { await click('[data-part=ed-close]'); return until(`document.querySelectorAll('[role=dialog]').length === 0`, 5000); };
const filePuts = (name, id = 'moss-image') => reqs(new RegExp(`PUT .*\\/api\\/plugins\\/${id}\\/file\\?path=${encodeURIComponent(name).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`));
const fillTop = (v) => ev(`(() => { const i = ${top}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${js(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const toastIs = (t, ms = 5000) => until(`document.getElementById('toast').textContent === ${js(t)} && !document.getElementById('toast').classList.contains('hidden')`, ms);

// opened at a place: the build.js error of a page (the page that shows it is not moved over; the call is checked here)
await mock('buildjs?break=1');
await ev(`(window.__cg.plugins.openPluginEditor('moss-image', { file: 'build.js', line: 3, column: 16 }), true)`);
const atOk = await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${EDQ('ed-path')} && ${EDQ('ed-path')}.textContent === 'build.js' && !${EDQ('ed-mark')}.hidden`, 8000);
const at1 = await ev(`(() => { const t = ${TA}; const n = t.value.slice(0, t.selectionStart).split('\\n').length; return { line: n, text: t.value.split('\\n')[n - 1], sel: t.value.slice(t.selectionStart, t.selectionEnd), focus: document.activeElement === t, state: ${EDQ('ed-state')}.textContent, run: !${EDQ('ed-test-run')}.hidden }; })()`);
check('at a place: build.js opens at that line and column, marked, selected to the end of the line, with the focus in the text', atOk && at1.line === 3 && at1.text === 'const broken = ;' && at1.sel === ';' && at1.focus && at1.state === '已保存' && at1.run, JSON.stringify(at1));
check('at a place: plugin.yaml was not opened first (build.js is the file shown, the list has it pressed)', (await ev(`${edFileBtn('build.js')}.getAttribute('aria-pressed')`)) === 'true' && (await ev(`${edFileBtn('plugin.yaml')}.getAttribute('aria-pressed')`)) === 'false');
await shot(join(out, 'editor-at.png'));
await edClose();
// a column in the middle of the line, and a line past the end
await ev(`(window.__cg.plugins.openPluginEditor('moss-image', { file: 'build.js', line: 3, column: 7 }), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1 && !${EDQ('ed-mark')}.hidden`, 8000);
check('at a place: a column inside the line selects from there', (await edSel()) === 'broken = ;', await edSel());
await edClose();
await ev(`(window.__cg.plugins.openPluginEditor('moss-image', { file: 'build.js', line: 9999, column: 1 }), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1 && !${EDQ('ed-mark')}.hidden`, 8000);
check('at a place: a line past the end is the last line', (await edLine()) === (await ev(`${TA}.value.split('\\n').length`)), String(await edLine()));
await edClose();
// a file that is not there, or cannot be edited: plugin.yaml opens, nothing is jumped to
await ev(`(window.__cg.plugins.openPluginEditor('moss-image', { file: 'assets/icon.png', line: 3, column: 1 }), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${EDQ('ed-path')}.textContent === 'plugin.yaml'`, 8000);
check('at a place: a file that cannot be edited is not opened; plugin.yaml is, with no mark and nothing selected, the focus in the text', await ev(`${EDQ('ed-mark')}.hidden && ${TA}.selectionStart === ${TA}.selectionEnd && document.activeElement === ${TA}`));
await edClose();
await ev(`(window.__cg.plugins.openPluginEditor('moss-image', { file: 'nope.js', line: 3, column: 1 }), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${EDQ('ed-path')}.textContent === 'plugin.yaml'`, 8000);
check('at a place: a file that is not there is not opened either', await ev(`${EDQ('ed-mark')}.hidden`));
await edClose();
await mock('buildjs?break=0');
await ev(`window.__cg.store.setState({ toast: null }); true`);
check('编辑: the button opens the editor on plugin.yaml', await edOpen('moss-image'), await edPath().catch(() => ''));
check('the editor is one dialog named for the plugin, over the page', await ev(`(() => { const d = ${top}; return d.getAttribute('aria-modal') === 'true' && d.getAttribute('aria-label') === '编辑「MOSS 生图」的文件' && d.querySelector('h2').textContent === '编辑「MOSS 生图」' && document.querySelectorAll('[role=dialog]').length === 1; })()`));
const e0 = await ev(`(() => { const m = ${top}; const ta = ${TA}; return { files: Array.from(m.querySelectorAll('[data-part=ed-file]')).map((f) => [f.querySelector('[data-part=ed-file-name]').textContent, f.disabled, f.getAttribute('aria-pressed') === 'true', f.querySelector('small').textContent, f.title]), path: m.querySelector('[data-part=ed-path]').textContent, lines: ta.value.split('\\n').length, gutter: m.querySelector('[data-part=ed-gutter]').textContent.split('\\n').length, del: m.querySelector('[data-part=ed-delete]').disabled, state: m.querySelector('[data-part=ed-state]').textContent, stateColor: getComputedStyle(m.querySelector('[data-part=ed-state]')).backgroundColor }; })()`);
check('editor: the files, plugin.yaml open, a non-text file listed but not editable', e0.path === 'plugin.yaml' && e0.files.some((f) => f[0] === 'assets/icon.png' && f[1]) && e0.files.find((f) => f[0] === 'plugin.yaml')[2] && e0.del && e0.state === '已保存', JSON.stringify(e0));
check('editor: a number for every line', e0.lines > 50 && e0.gutter === e0.lines, `${e0.lines} lines, ${e0.gutter} numbers`);
check('editor: each file shows its size, a file that cannot be edited says so and why', e0.files.every((f) => (f[1] ? f[3] === '不能编辑' && f[4].includes('不是文本文件，或大于 2 MB，不能在面板里编辑') : /^\d+ (B|KB|MB)$/.test(f[3]) && f[4] === f[0])) && e0.files.filter((f) => f[2]).length === 1, JSON.stringify(e0.files));
check('editor: the text box is a plain code box (no spell check, no wrapping, named), with the focus in it', await ev(`(() => { const t = ${TA}; return t.spellcheck === false && t.wrap === 'off' && t.getAttribute('autocapitalize') === 'off' && t.getAttribute('aria-label') === '文件内容' && document.activeElement === t && t.tagName === 'TEXTAREA'; })()`));
const e0b = await ev(`(() => { const m = ${top}; const g = m.querySelector('[data-part=ed-guide]'); const r = m.querySelector('[data-part=ed-test-run]'); const k = m.querySelector('[data-part=ed-keys]'); return { guide: g.getAttribute('href'), target: g.target, rel: g.rel, text: g.textContent, act: g.dataset.act, run: r.hidden, runText: r.textContent, runAct: r.dataset.act, keys: k.textContent, keysShown: getComputedStyle(k).display !== 'none', save: m.querySelector('[data-part=ed-save]').textContent, saveOff: m.querySelector('[data-part=ed-save]').disabled, close: m.querySelector('[data-part=ed-close]').textContent, newText: m.querySelector('[data-part=ed-new]').textContent, delText: m.querySelector('[data-part=ed-delete]').textContent, probsHidden: m.querySelector('[data-part=ed-problems]').hidden, markHidden: m.querySelector('[data-part=ed-mark]').hidden }; })()`);
check('plugin.yaml: no 试运行; 说明 opens the guide at 页面, in a new tab', e0b.run && e0b.guide === '/guide.html#page' && e0b.target === '_blank' && e0b.rel === 'noopener' && e0b.text === '说明' && e0b.act === 'guide' && e0b.runAct === 'test-run' && e0b.runText === '试运行', JSON.stringify(e0b));
check('editor: the words of the buttons and of the hint (the hint goes on a phone), no problems, no mark', e0b.keys === 'Tab 缩进两格 · Ctrl+S 保存' && e0b.keysShown === !phone && e0b.save === '保存' && !e0b.saveOff && e0b.close === '关闭' && e0b.newText === '新建文件' && e0b.delText === '删除' && e0b.probsHidden && e0b.markHidden, JSON.stringify(e0b));
const geo = await ev(`(() => { const m = ${top}; const r = m.getBoundingClientRect(); return { cols: getComputedStyle(m.querySelector('[data-part=ed-body]')).gridTemplateColumns.split(' ').length, h: Math.round(r.height), w: Math.round(r.width), filesMax: getComputedStyle(m.querySelector('[data-part=ed-files]')).maxHeight, rot: getComputedStyle(m).transform, scrollW: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
check('editor: two columns on a desktop, one on a phone; the dialog fills the window, upright', geo.cols === (phone ? 1 : 2) && geo.rot === 'none' && geo.filesMax === (phone ? '116px' : 'none') && Math.abs(geo.h - Math.min(1000, (phone ? 844 : 900) - 48)) <= 1 && geo.scrollW <= 0, JSON.stringify(geo));
await shot(join(out, 'editor-open.png'));

// Tab inserts two spaces
await ev(`(() => { const ta = ${TA}; ta.focus(); ta.setSelectionRange(0, 0); return true; })()`);
await press('Tab', 'Tab', 9);
check('editor: Tab inserts two spaces and keeps the focus', await until(`${TA}.value.slice(0, 4) === '  # ' && document.activeElement === ${TA} && ${EDQ('ed-state')}.textContent === '有未保存的修改'`, 3000), JSON.stringify(await ev(`({ start: ${TA}.value.slice(0, 4), state: ${EDQ('ed-state')}.textContent })`)));
check('editor: a changed text says so in honey, a saved one in mint; the line numbers follow the lines', (await ev(`getComputedStyle(${EDQ('ed-state')}).backgroundColor`)) === 'rgb(254, 202, 87)' && e0.stateColor === 'rgb(29, 209, 161)' && (await ev(`${EDQ('ed-gutter')}.textContent.split('\\n').length`)) === (await ev(`${TA}.value.split('\\n').length`)));
// Shift+Tab is not a tab to insert: the focus leaves the box (the browser's own Tab); nothing is put in
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
await sleep(100);
check('editor: Shift+Tab inserts nothing', (await ev(`${TA}.value.slice(0, 8)`)) === '  # MOSS', await ev(`${TA}.value.slice(0, 8)`));
await ev(`(() => { ${TA}.focus(); return true; })()`);
// a bad key at line 12, saved with Ctrl+S: refused, the problem names the line, a click jumps there
const withBad = (await edValue()).slice(2).split('\n');
withBad.splice(11, 0, 'bad_key: 1');
await edSet(withBad.join('\n'));
await ev(`${TA}.scrollTop = 0; true`);
await pressMod('s', 'KeyS', 83, 2);
check('editor: Ctrl+S saves; an invalid plugin.yaml is refused with the line', await until(`document.querySelectorAll('[data-part=ed-problem]').length === 1`, 5000) && (await filePuts('plugin.yaml')).length === 1 && (await edProblems())[0].includes('plugin.yaml 第 12 行第 1 列'), JSON.stringify(await edProblems()));
const e1 = await ev(`(() => { const m = ${top}; const ta = ${TA}; const before = ta.value.slice(0, ta.selectionStart); return { title: (m.querySelector('[data-part=ed-problems-title]') || {}).textContent, line: before.split('\\n').length, sel: ta.value.slice(ta.selectionStart, ta.selectionEnd), mark: !m.querySelector('[data-part=ed-mark]').hidden, state: m.querySelector('[data-part=ed-state]').textContent, toast: document.getElementById('toast').textContent, focus: document.activeElement === ta }; })()`);
check('editor: the title says nothing was saved and how many', e1.title === '没有保存：1 处问题，点一下跳到那一行', JSON.stringify(e1));
check('editor: the cursor goes to that line, it is marked, the changes stay unsaved', e1.line === 12 && e1.sel === 'bad_key: 1' && e1.mark && e1.state === '有未保存的修改' && e1.focus, JSON.stringify(e1));
check('editor: the panel\'s sentence is told in a toast', e1.toast.includes('plugin.yaml 第 12 行第 1 列') && e1.toast.includes('bad_key'), e1.toast);
check('editor: the save button is usable again after a refusal', !(await ev(`${EDQ('ed-save')}.disabled`)));
await shot(join(out, 'editor-error.png'));
// the mark follows the line: typing takes it away
await ev(`(() => { const ta = ${TA}; ta.setSelectionRange(0, 0); ta.scrollTop = 0; return true; })()`);
await ev(`(${q('[data-part=ed-problem]')}.click(), true)`);
await until(`${EDQ('ed-mark')} && !${EDQ('ed-mark')}.hidden`, 3000);
await sleep(150);
const e2 = await ev(`(() => { const m = ${top}; const ta = ${TA}; const mark = m.querySelector('[data-part=ed-mark]').getBoundingClientRect(); const code = m.querySelector('[data-part=ed-code]'); const cr = code.getBoundingClientRect(); return { line: ta.value.slice(0, ta.selectionStart).split('\\n').length, markTop: Math.round(mark.top - cr.top - code.clientTop), lh: parseFloat(getComputedStyle(ta).lineHeight), scroll: ta.scrollTop, gutter: m.querySelector('[data-part=ed-gutter]').scrollTop, active: m.querySelector('[data-part=ed-problem]').className.includes('active') }; })()`);
check('editor: clicking the problem jumps to its line; the mark sits on it; the numbers scroll with the text', e2.line === 12 && Math.abs(e2.markTop - (10 + 11 * e2.lh - e2.scroll)) <= 1 && e2.gutter === e2.scroll && e2.active, JSON.stringify(e2));
await edSet((await edValue()).replace('bad_key: 1\n', 'bad_key: 1 \n'));
check('editor: typing takes the mark away', await ev(`${EDQ('ed-mark')}.hidden`));
// fixed: saved
await edSet((await edValue()).replace('bad_key: 1 \n', ''));
await click('[data-part=ed-save]');
check('editor: fixed, it saves', await until(`${EDQ('ed-state')}.textContent === '已保存' && document.querySelectorAll('[data-part=ed-problem]').length === 0`, 8000), JSON.stringify([await edState(), await edProblems()]));
const saved = await filePuts('plugin.yaml');
check('editor: the text goes as it is, as text', saved.length === 2 && saved[1][2] === (await edValue()), String(saved.length));
check('editor: 已保存 <file> is told; the list of files and the page\'s plugins are read again', (await toastText()) === '已保存 plugin.yaml' && (await reqs(/GET .*\/api\/plugins\/moss-image\/files$/)).length >= 2 && (await reqs(/GET .*\/api\/plugins$/)).length >= 2);
check('editor: a clean text sets the problem area away', await ev(`${EDQ('ed-problems')}.hidden`));
// beforeunload: only with unsaved changes
check('editor: a clean editor lets the page go', await ev(`(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; })()`));
// unsaved changes: switching files asks
await edSet(`${await edValue()}# x\n`);
check('editor: a page with unsaved changes asks the browser to warn', await ev(`(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`));
await ev(`(${edFileBtn('README.md')}.click(), true)`);
const ask1 = await edAsk();
check('editor: switching files with unsaved changes asks; the file\'s button waits meanwhile', ask1 === '「plugin.yaml」有没保存的修改，放弃这些修改吗？' && (await ev(`${edFileBtn('README.md')}.disabled`)) && (await ev(`${top}.querySelector('button[type=submit]').textContent`)) === '放弃修改', ask1);
await confirmCancel();
await until(`document.querySelectorAll('[role=dialog]').length === 1 && !${edFileBtn('README.md')}.disabled`, 3000);
check('editor: cancel stays on the file, the changes stay', (await edPath()) === 'plugin.yaml' && (await edValue()).endsWith('# x\n'));
// Ctrl+S under a confirmation is the confirmation's business: nothing is saved
const edPutsBefore = (await reqs(/PUT .*\/file\?path=/)).length;
await ev(`(${edFileBtn('README.md')}.click(), true)`);
await edAsk();
await pressMod('s', 'KeyS', 83, 2);
await sleep(300);
check('editor: Ctrl+S with a confirmation over the editor saves nothing', (await reqs(/PUT .*\/file\?path=/)).length === edPutsBefore && (await dialogs()) === 2);
await confirmOk();
check('editor: 放弃修改 opens the other file, shown by its name, in place of the changes', await until(`${EDQ('ed-path')}.textContent === 'README.md' && ${EDQ('ed-state')}.textContent === '已保存' && ${EDQ('ed-mark')}.hidden && ${TA}.scrollTop === 0`, 5000) && !(await edValue()).endsWith('# x\n'));
check('editor: README.md has no 试运行, its 说明 is the guide\'s start', (await ev(`${EDQ('ed-test-run')}.hidden`)) && (await ev(`${EDQ('ed-guide')}.getAttribute('href')`)) === '/guide.html');
check('editor: the shown file is the pressed one in the list, and only it', JSON.stringify(await ev(`Array.from(document.querySelectorAll('[data-part=ed-file]')).filter((f) => f.getAttribute('aria-pressed') === 'true').map((f) => f.dataset.path)`)) === '["README.md"]');
check('editor: a script has 说明 at the part about scripts', (await edGo('setup.py')) && (await ev(`${EDQ('ed-guide')}.getAttribute('href')`)) === '/guide.html#scripts');
await edGo('plugin.yaml');
// a file that cannot be read stays where it is
await clearToast();
await ev(`window.__fail = { re: 'GET .*file\\\\?path=README\\\\.md', status: 500, error: '读不出来' }; true`);
await ev(`(${edFileBtn('README.md')}.click(), true)`);
check('editor: a file that cannot be read says why and the editor stays on the one before', (await toastIs('读不出来')) && (await edPath()) === 'plugin.yaml' && !(await ev(`${edFileBtn('README.md')}.disabled`)));
await ev(`window.__fail = null; true`);
// a new file, then deleted
await ev(`(() => { ${EDQ('ed-state')}; return true; })()`);
await edSet((await edValue()).replace(/# x\n$/, ''));
await click('[data-part=ed-new]');
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
const nfp = await ev(`(() => { const m = ${top}; const i = m.querySelector('input'); return { title: m.querySelector('h2').textContent, ph: i.placeholder, max: i.maxLength, ok: m.querySelector('button[type=submit]').textContent, msg: m.querySelector('[data-part=modal-msg]').textContent }; })()`);
check('新建文件: a prompt for a path (200 characters), saying where it starts', nfp.title === '新建文件' && nfp.ph === '例如 scripts/run.sh' && nfp.max === 200 && nfp.ok === '新建' && nfp.msg === '路径从插件文件夹算起，可以带子文件夹，例如 scripts/run.sh。', JSON.stringify(nfp));
const edPutsN = (await reqs(/PUT .*\/file\?path=/)).length;
await fillTop('../x');
await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
check('新建文件: a path that climbs out of the folder is refused, nothing is sent', (await toastIs('只能用相对路径，不能有 .. 和空的部分')) && (await dialogs()) === 1 && (await reqs(/PUT .*\/file\?path=/)).length === edPutsN);
await clearToast();
await click('[data-part=ed-new]');
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
await fillTop('README.md');
await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
check('新建文件: a name that is in the list opens that file, nothing is created', await until(`${EDQ('ed-path')}.textContent === 'README.md'`, 5000) && (await reqs(/PUT .*\/file\?path=README\.md$/)).length === 0);
await edGo('plugin.yaml');
await click('[data-part=ed-new]');
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
await fillTop('scripts/run.sh');
await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
const nfOk = await until(`${EDQ('ed-path')}.textContent === 'scripts/run.sh'`, 8000);
const nf = await ev(`({ path: ${EDQ('ed-path')}.textContent, listed: Array.from(document.querySelectorAll('[data-part=ed-file-name]')).map((f) => f.textContent).includes('scripts/run.sh'), del: ${EDQ('ed-delete')}.disabled, focus: document.activeElement === ${TA}, size: (Array.from(document.querySelectorAll('[data-part=ed-file]')).find((f) => f.dataset.path === 'scripts/run.sh') || { querySelector: () => ({}) }).querySelector('small').textContent })`);
check('editor: 新建文件 creates and opens it', nfOk && nf.path === 'scripts/run.sh' && nf.listed && !nf.del && nf.focus && nf.size === '0 B', JSON.stringify(nf));
check('editor: the empty file is created by an empty PUT, as text', (await reqs(/PUT .*\/file\?path=scripts%2Frun\.sh$/)).length === 1 && (await reqs(/PUT .*\/file\?path=scripts%2Frun\.sh$/))[0][2] === '');
check('editor: a script has 说明 at the part about scripts; no 试运行', (await ev(`${EDQ('ed-guide')}.getAttribute('href')`)) === '/guide.html#scripts' && (await ev(`${EDQ('ed-test-run')}.hidden`)));
await click('[data-part=ed-delete]');
check('editor: 删除 asks, naming the file', (await edAsk()) === '删除 scripts/run.sh？');
await confirmOk();
const dfOk = await until(`${EDQ('ed-path')}.textContent === 'plugin.yaml' && !Array.from(document.querySelectorAll('[data-part=ed-file-name]')).some((f) => f.textContent === 'scripts/run.sh')`, 8000);
check('editor: 删除 removes it and plugin.yaml opens', dfOk && (await reqs(/DELETE .*\/file\?path=scripts%2Frun\.sh$/)).length === 1, JSON.stringify(await edNames()));
check('editor: 已删除 is told', await toastIs('已删除 scripts/run.sh', 3000), await toastText());
// a refused delete: 取消 asks and sends nothing
await edGo('build.js');
await click('[data-part=ed-delete]');
await edAsk();
await confirmCancel();
await sleep(200);
check('editor: 删除 then 取消 sends nothing and the file stays open', (await reqs(/DELETE .*\/file\?path=/)).length === 1 && (await edPath()) === 'build.js' && (await dialogs()) === 1);
// build.js of the page: 试运行 is offered (and not moved over yet), 说明 is at build
const jsTools = await ev(`({ run: !${EDQ('ed-test-run')}.hidden, guide: ${EDQ('ed-guide')}.getAttribute('href'), target: ${EDQ('ed-guide')}.target })`);
check('build.js: 试运行 offered; 说明 opens the guide at build.js, in a new tab', jsTools.run && jsTools.guide === '/guide.html#build' && jsTools.target === '_blank', JSON.stringify(jsTools));
// 试运行: the dialog (old e2e/cdp_t6.mjs, then the states it did not play)
const TR = '[role=dialog][data-part=test-run]';
const trq = (s) => q(`${TR} ${s}`);
const trOpen = async () => { await click('[data-part=ed-test-run]'); return until(`!!${q(TR)}`, 5000); };
const trVals = () => ev(`JSON.parse(${trq('[data-part=values]')}.value)`);
const trSet = (v) => ev(`(() => { const t = ${trq('[data-part=values]')}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${js(typeof v === 'string' ? v : JSON.stringify(v, null, 2))}); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const trRun = (fn) => click(`${TR} [data-act=run-${fn}]`);
const trResults = (cond, ms = 8000) => until(`(() => { const o = ${trq('[data-part=results]')}; return o && (${cond}) ? true : false; })()`, ms);
const trFail = () => ev(`(() => { const o = ${trq('[data-part=results]')}; const p = o.querySelector('.error-text'); const j = o.querySelector('[data-act=jump]'); return p ? { text: p.textContent, jump: j ? j.textContent : null, sections: o.querySelectorAll('h3').length } : null; })()`);
const trClose = (how) => (how === 'close'
  ? ev(`(Array.from(${trq('[data-part=trend-head]')}.querySelectorAll('button')).find((b) => b.textContent === '关闭').click(), true)`)
  : how === 'escape' ? press('Escape', 'Escape', 27)
    : ev(`(() => { const bd = Array.from(document.querySelectorAll('[data-part=modal-backdrop]')).pop(); bd.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`));
const trGone = () => until(`!${q(TR)}`, 4000);
const loadsNow = () => ev(`window.__loads.slice()`);
await ev(`window.__loads = []; window.addEventListener('message', (e) => { if (e.data && e.data.t === 'loaded') window.__loads.push(e.data.key); }); true`);
await clearToast();
// the first run of the dialog starts the build box (the one frame of the page): at the versioned addresses, as the page's version says
await ev(`document.documentElement.dataset.version = 'test-v1'; true`);
check('试运行: the dialog opens over the editor', (await trOpen()) && (await dialogs()) === 2);
const dlg = await ev(`(() => { const m = ${q(TR)}; const r = m.getBoundingClientRect(); const v = JSON.parse(m.querySelector('[data-part=values]').value); const ta = m.querySelector('[data-part=values]'); const lab = ta.closest('label'); const rows = m.querySelector('[data-part=row]'); return {
  aria: m.getAttribute('aria-modal'), title: m.querySelector('h2').textContent, head: Array.from(m.querySelectorAll('[data-part=trend-head] button')).map((b) => b.textContent), msg: m.querySelector('[data-part=modal-msg]').textContent,
  modeWord: m.querySelector('[data-part=inline-select]').textContent, mode: m.querySelector('[data-part=select-btn]').textContent, valuesWord: lab.firstChild.textContent, rowsN: ta.rows, spell: ta.spellcheck,
  seed: typeof v.seed, prompt: v.prompt, images: v.images, facts: Array.from(m.querySelectorAll('p.muted')).map((p) => p.textContent).pop(),
  buttons: Array.from(rows.querySelectorAll('button')).map((b) => [b.textContent, b.dataset.act, b.className.includes('bg-coral')]), focus: document.activeElement && document.activeElement.dataset.act, results: m.querySelector('[data-part=results]').children.length,
  w: Math.round(r.width), maxH: getComputedStyle(m).maxHeight, rot: getComputedStyle(m).transform, left: Math.round(r.left), right: Math.round(r.right) }; })()`);
check('试运行: the title, 关闭, the words, the mode picker, the values (a seed number), the machine\'s facts', dlg.aria === 'true' && dlg.title === '试运行 build.js' && dlg.head.join() === '关闭' && dlg.msg === '运行的是编辑器里还没保存的文字，在隔离环境里运行，不会提交到机器上。'
  && dlg.modeWord.startsWith('方式') && dlg.mode === '文生图（t2i）' && dlg.valuesWord === '传给 build 的值（JSON，可以改）' && dlg.rowsN === 10 && !dlg.spell
  && dlg.seed === 'number' && dlg.prompt === '' && dlg.images === undefined && dlg.facts.startsWith('机器：GPU A100') && dlg.facts.endsWith('；列表取自这台机器（还没读到的是 null）。'), JSON.stringify(dlg));
check('试运行: three buttons (运行 build is the coral one and has the focus), nothing under them yet; wide, upright, a window that scrolls', JSON.stringify(dlg.buttons) === JSON.stringify([['运行 build', 'run-build', true], ['运行 describe', 'run-describe', false], ['运行 fromParams', 'run-fromParams', false]])
  && dlg.focus === 'run-build' && dlg.results === 0 && dlg.w <= 780 && (phone ? dlg.right <= 390 && dlg.left >= 0 : dlg.w === 780) && dlg.rot === 'none' && dlg.maxH === `${(phone ? 844 : 900) - 48}px`, JSON.stringify(dlg));
await noOverflow('the 试运行 dialog');
// the mode picker: the four modes of the page, as label (id)
await click(`${TR} [data-part=select-btn]`);
check('试运行: the picker lists the four modes as label（id）', JSON.stringify(await ev(`Array.from(${trq('[data-part=select-list]')}.querySelectorAll('li')).map((l) => l.textContent.replace(/^✓ /, ''))`)) === JSON.stringify(['文生图（t2i）', '一句话改图（edit）', '按参考图重画（control）', '图生图重绘（img2img）']));
await click(`${TR} [data-part=select-btn]`);
await shot(join(out, 'test-run-open.png'));
// run describe / fromParams before build: they need what build left
await trRun('describe');
const o1 = (await trResults(`o.querySelector('.error-text')`)) && (await trFail());
await trRun('fromParams');
await until(`${trq('[data-part=results] .error-text')}.textContent.includes('fromParams')`, 4000);
const o2 = await trFail();
check('运行 describe / fromParams before 运行 build: 还不能运行, and nothing is loaded for it', o1.text === '还不能运行：先运行 build：describe 用它记下的参数' && o2.text === '还不能运行：先运行 build：fromParams 用它记下的参数' && !o1.jump && !o2.jump && (await loadsNow()).length === 0, JSON.stringify([o1, o2]));
// JSON that does not parse
await trSet('{"prompt": ');
await trRun('build');
await trResults(`o.querySelector('.error-text').textContent.startsWith('输入不对')`);
const o3 = await trFail();
check('values that are not JSON: 输入不对 with the parser\'s words, no 跳到, nothing loaded', o3.text.startsWith('输入不对：form.values 不是 JSON：') && !o3.jump && (await loadsNow()).length === 0, JSON.stringify(o3));
// a mode change asks again and fills the values anew (the edit is gone)
await trSet({ sentinel: 1 });
await choose(`${TR} [data-part=select-btn]`, { includes: '按参考图重画' });
const m2 = await ev(`({ btn: ${trq('[data-part=select-btn]')}.textContent, v: JSON.parse(${trq('[data-part=values]')}.value) })`);
check('a mode change: the picker shows it and the values are the new mode\'s (what was typed is gone)', m2.btn === '按参考图重画（control）' && m2.v.sentinel === undefined && m2.v.prompt === '' && typeof m2.v.seed === 'number' && m2.v.ctlStrength !== undefined, JSON.stringify(m2));
await choose(`${TR} [data-part=select-btn]`, { includes: '文生图' });
check('and back: the first mode\'s values again', (await ev(`${trq('[data-part=select-btn]')}.textContent`)) === '文生图（t2i）' && (await trVals()).ctlStrength === undefined);
// 运行 build with a changed prompt
await ev(`(() => { const t = ${trq('[data-part=values]')}; const v = JSON.parse(t.value); v.prompt = '试运行的提示词'; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, JSON.stringify(v, null, 2)); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await trRun('build');
const res = (await trResults(`o.querySelector('h3')`)) && await ev(`(() => { const o = ${trq('[data-part=results]')}; return { heads: Array.from(o.querySelectorAll('h3')).map((h) => h.textContent), nodes: o.querySelectorAll('details').length, first: o.querySelector('details summary').textContent, timing: o.querySelector('p.muted').textContent, text: o.textContent, open: o.querySelectorAll('details[open]').length, pres: o.querySelectorAll('pre').length, first1: o.firstElementChild.tagName }; })()`);
check('运行 build: 工作流 folded per node, 进度标签, PNG 里记下的参数, 缺少的文件, the time and Worker', res && res.heads.join() === '工作流,进度标签,PNG 里记下的参数,缺少的文件' && res.nodes === 9 && res.first === '1 · CLIPLoader' && res.open === 0 && res.pres === 12 && res.first1 === 'P'
  && /^用时 \d+ 毫秒 · 隔离环境：Worker$/.test(res.timing) && res.text.includes('"plugin": "moss-image"') && res.text.includes('7  KSampler：采样') && !res.text.includes('TextGenerateV2') && res.text.includes('试运行的提示词'), JSON.stringify(res));
await shot(join(out, 'test-run.png'));
await ev(`(() => { const d = ${trq('[data-part=results] details')}; d.open = true; return true; })()`);
check('a node opens to its inputs as JSON', (await ev(`${trq('[data-part=results] details pre')}.textContent`)).startsWith('{'));
await trRun('describe');
const desc = await until(`(() => { const o = ${trq('[data-part=results]')}; const dl = o.querySelector('dl'); return dl ? Array.from(dl.querySelectorAll('dt')).map((d) => d.textContent) : null; })()`, 8000);
check('运行 describe: the rows of the enlarged view, on the params of the last build; the time above, no build sections left', Array.isArray(desc) && desc[0] === '方式' && desc[1] === '提示词' && desc.includes('模型')
  && (await ev(`(() => { const o = ${trq('[data-part=results]')}; return Array.from(o.querySelectorAll('h3')).map((h) => h.textContent).join() === 'describe 的结果' && /^用时 \\d+ 毫秒 · 隔离环境：Worker$/.test(o.querySelector('p.muted').textContent) && o.querySelectorAll('details').length === 0; })()`)), JSON.stringify(desc));
await shot(join(out, 'test-run-describe.png'));
await trRun('fromParams');
const fp = await until(`(() => { const o = ${trq('[data-part=results]')}; const h = o.querySelector('h3'); return h && h.textContent === 'fromParams 的结果' ? JSON.parse(o.querySelector('pre').textContent) : null; })()`, 8000);
check('运行 fromParams: the form values from those params', fp && fp.mode === 't2i' && fp.values.prompt === '试运行的提示词' && fp.values.seed.random === false, JSON.stringify(fp));
check('the dialog\'s runs started the build box at its versioned addresses', (await ev(`Array.from(document.querySelectorAll('iframe[sandbox]')).map((f) => f.getAttribute('src'))`)).join() === '/buildbox.html?v=test-v1' && (await reqs(/GET \/buildbox-prelude\.js\?v=test-v1$/)).length >= 1);
check('the three runs loaded the text once, under the dialog\'s own key', JSON.stringify(await loadsNow()) === JSON.stringify(['moss-image@test-1']), JSON.stringify(await loadsNow()));
// a bug: its kind, message and the line, and the editor goes there
await trSet({ prompt: 'x', loras: 5 });
await trRun('build');
const bug = (await trResults(`o.querySelector('.error-text') && o.querySelector('[data-act=jump]')`)) && (await trFail());
check('a bug in build.js: its kind and message, and 跳到第 N 行; the earlier results are gone', bug && bug.text.startsWith('运行出错：TypeError') && /^跳到第 \d+ 行$/.test(bug.jump) && bug.sections === 0, JSON.stringify(bug));
await shot(join(out, 'test-run-fail.png'));
const want = Number((/(\d+)/.exec(bug ? bug.jump : '') || [])[1]);
await click(`${TR} [data-act=jump]`);
await trGone();
const at = await ev(`(() => { const ta = ${TA}; const n = ta.value.slice(0, ta.selectionStart).split('\\n').length; return { dialogs: document.querySelectorAll('[role=dialog]').length, line: n, text: ta.value.split('\\n')[n - 1], focus: document.activeElement === ta, mark: !${EDQ('ed-mark')}.hidden }; })()`);
check('跳到第 N 行: the dialog closes, the editor is on that line (the one that failed), marked, with the focus', at.dialogs === 1 && at.line === want && at.text.includes('v.loras') && at.focus && at.mark, JSON.stringify([want, at]));
check('and the loads stayed one per dialog', JSON.stringify(await loadsNow()) === JSON.stringify(['moss-image@test-1']));
// every way out ends the dialog and its copy of the text: the next one loads again, under the next number
const workers = async () => (await send('Target.getTargets')).targetInfos.filter((t) => t.type === 'worker').length;
for (const [how, n] of [['close', 2], ['escape', 3], ['veil', 4]]) {
  await trOpen();
  await trRun('build');
  await trResults(`o.querySelector('h3')`);
  const wOpen = await workers();
  await trClose(how);
  await trGone();
  const wGone = (await (async () => { for (let i = 0; i < 30; i += 1) { if ((await workers()) === 0) return 0; await sleep(100); } return await workers(); })());
  check(`试运行: ${how === 'close' ? '关闭' : how === 'escape' ? 'Escape' : 'a click on the veil'} ends it: the editor and its text stay, the focus goes back to what had it (the text); its Worker is gone (one Worker while it was open); the run before it loaded once, under its own number`,
    wOpen === 1 && wGone === 0 && (await dialogs()) === 1 && (await edPath()) === 'build.js' && (await ev(`document.activeElement === ${TA}`)) && JSON.stringify((await loadsNow()).slice(-1)) === JSON.stringify([`moss-image@test-${n}`]) && (await loadsNow()).length === n, JSON.stringify([wOpen, wGone, await loadsNow(), await ev(`document.activeElement && (document.activeElement.dataset.part || document.activeElement.tagName)`)]));
}
// the text that is run is the editor's, saved or not: a syntax error in it fails to load, with the line
const edText0 = await edValue();
await edSet(edText0.replace('const MODES = [', 'const MODES = [['));
await trOpen();
await trRun('build');
const syn0 = (await trResults(`o.querySelector('[data-act=jump]')`)) && (await trFail());
check('a syntax error in the editor\'s text: the failure with 跳到第 N 行 (nothing is built)', syn0 && /^加载出错：/.test(syn0.text) && syn0.jump === '跳到第 7 行' && syn0.sections === 0, JSON.stringify(syn0));
await click(`${TR} [data-act=jump]`);
await trGone();
check('跳到第 7 行: the dialog closes, the caret is on line 7 of the editor, which is still the unsaved text', (await dialogs()) === 1 && (await edLine()) === 7 && (await edState()) === '有未保存的修改', JSON.stringify([await edLine(), await edState()]));
await edSet(edText0);
// no machine: the lists are empty and the facts say so
await ev(`window.__keepMachines = ${CG}.machines; window.__cg.store.setState({ machines: [] }); true`);
await trOpen();
check('no machine selected: the facts line says the lists are empty', (await ev(`Array.from(document.querySelectorAll(${js(TR + ' p.muted')})).map((p) => p.textContent).pop()`)) === '没有选机器：机器上的列表是空的，缺少的文件会被列出来。');
await trRun('build');
check('and 运行 build lists what is missing', (await trResults(`o.querySelector('h3')`)) && (await ev(`Array.from(${trq('[data-part=results]')}.querySelectorAll('pre')).pop().textContent`)) !== '没有');
await trClose('close');
await trGone();
await ev(`window.__cg.store.setState({ machines: window.__keepMachines }); true`);
// a U+2028 would put every line after it off by one: not saved
await edSet((await edValue()).split('\n').map((l, i) => (i === 4 ? `${l}${String.fromCharCode(0x2028)}// hidden` : l)).join('\n'));
await click('[data-part=ed-save]');
check('a U+2028 in build.js: not saved, the line named', await until(`document.querySelectorAll('[data-part=ed-problem]').length === 1`, 5000) && (await filePuts('build.js')).length === 0 && (await edProblems())[0].startsWith('build.js 第 5 行') && (await edProblems())[0].includes('看不见的换行字符'), JSON.stringify(await edProblems()));
const ls = await ev(`({ title: ${EDQ('ed-problems-title')}.textContent, toast: document.getElementById('toast').textContent, line: ${TA}.value.slice(0, ${TA}.selectionStart).split('\\n').length, mark: !${EDQ('ed-mark')}.hidden, state: ${EDQ('ed-state')}.textContent })`);
check('a U+2028: the title says nothing was saved, the toast names the line, the cursor is on it', ls.title === '没有保存：' && ls.toast === 'build.js 第 5 行有一个看不见的换行字符，删掉它再保存' && ls.line === 5 && ls.mark && ls.state === '有未保存的修改', JSON.stringify(ls));
// a syntax error in build.js before saving: the build box's line and column; the frame is the versioned one
await ev(`document.documentElement.dataset.version = 'test-v1'; true`);
await edSet((await edValue()).replace(String.fromCharCode(0x2028) + '// hidden', '').replace('const MODES = [', 'const MODES = [['));
await click('[data-part=ed-save]');
const askJs = await edAsk();
const syn = await ev(`({ problems: Array.from(document.querySelectorAll('[data-part=ed-problem]')).map((p) => p.textContent), title: ${EDQ('ed-problems-title')}.textContent, line: ${TA}.value.slice(0, ${TA}.selectionStart).split('\\n').length, ok: ${top}.querySelector('button[type=submit]').textContent, danger: ${top}.querySelector('button[type=submit]').className.includes('bg-grape') })`);
check('build.js checked before saving in the build box: line and column, asks', syn.problems.length === 1 && /^build\.js 第 7 行第 \d+ 列：语法错误：/.test(syn.problems[0]) && askJs.includes('仍然保存') && askJs.startsWith('build.js 第 7 行第 ') && syn.title === '保存前的检查发现：' && syn.line === 7 && syn.ok === '仍然保存' && !syn.danger, JSON.stringify([syn, askJs]));
check('the build box is asked at its versioned addresses (the page\'s asset version)', (await ev(`Array.from(document.querySelectorAll('iframe[sandbox]')).map((f) => f.getAttribute('src'))`)).includes('/buildbox.html?v=test-v1') && (await reqs(/GET \/buildbox-prelude\.js\?v=test-v1$/)).length >= 1, JSON.stringify(await ev(`Array.from(document.querySelectorAll('iframe')).map((f) => f.getAttribute('src'))`)));
await ev(`document.documentElement.dataset.version = '__ASSET_VERSION__'; true`);
await confirmCancel();
await until(`!${EDQ('ed-save')}.disabled`, 4000);
check('editor: not saved when the user says no', (await filePuts('build.js')).length === 0);
// 仍然保存 saves it
await click('[data-part=ed-save]');
await edAsk();
await confirmOk();
check('editor: 仍然保存 saves the file with the error in it', await until(`${EDQ('ed-state')}.textContent === '已保存'`, 6000) && (await filePuts('build.js')).length === 1);
// the save before it is still reloading the list (its button is busy until then): a click now would do nothing
check('editor: the save that went before has ended (the button is usable again)', await until(`!${EDQ('ed-save')}.disabled`, 15000));
await edSet((await edValue()).replace('const MODES = [[', 'const MODES = ['));
await click('[data-part=ed-save]');
check('editor: correct JavaScript saves without asking', await until(`${EDQ('ed-state')}.textContent === '已保存'`, 6000) && (await filePuts('build.js')).length === 2 && (await dialogs()) === 1);
// a script that is not the page's build.js is compiled, not run: its line and column too; a module is not a classic script
await click('[data-part=ed-new]');
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
await fillTop('scripts/t.js');
await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
await until(`${EDQ('ed-path')}.textContent === 'scripts/t.js'`, 8000);
await edSet('const a = ;\n');
await click('[data-part=ed-save]');
const askT = await edAsk();
check('another .js file: checked too (compiled, not run), the place is on the file\'s own lines', /^scripts\/t\.js 第 1 行第 \d+ 列：语法错误：/.test((await edProblems())[0] || '') && askT.includes('仍然保存'), JSON.stringify([await edProblems(), askT]));
await confirmCancel();
await until(`!${EDQ('ed-save')}.disabled`, 4000);
await click('[data-part=ed-new]');
await until(`document.querySelectorAll('[role=dialog]').length === 2`);
await fillTop('scripts/m.mjs');
await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
// the unsaved text of t.js is asked about first
check('editor: a new file asks first when the text has changes', (await edAsk()) === '「scripts/t.js」有没保存的修改，放弃这些修改吗？');
await confirmOk();
await until(`${EDQ('ed-path')}.textContent === 'scripts/m.mjs'`, 8000);
await edSet('export const a = 1;\n');
await click('[data-part=ed-save]');
check('editor: a .mjs module is not read as a classic script: saved without asking', await until(`${EDQ('ed-state')}.textContent === '已保存'`, 6000) && (await filePuts('scripts/m.mjs')).length === 2 && (await dialogs()) === 1);
// top-level code that fails to load in the page's build.js: said as a load error
await edGo('build.js');
await edSet(`${await edValue()}\nthrow new Error('boom');\n`);
await click('[data-part=ed-save]');
const askL = await edAsk();
check('build.js that throws when it loads: said as an error of loading, with its place', /^build\.js 第 \d+ 行第 \d+ 列：加载时出错：/.test((await edProblems())[0] || '') && askL.includes('仍然保存'), JSON.stringify([await edProblems(), askL]));
await confirmCancel();
await until(`!${EDQ('ed-save')}.disabled`, 4000);
// a save that fails without a sentence of its own; one with an error from the panel
await clearToast();
await ev(`window.__fail = { re: 'PUT .*file\\\\?path=build\\\\.js', status: 500 }; true`);
await edSet((await edValue()).replace("\nthrow new Error('boom');\n", '// edited\n'));
await click('[data-part=ed-save]');
check('editor: a save that fails without a sentence says the status; the changes stay', (await toastIs('保存失败（HTTP 500）')) && (await edState()) === '有未保存的修改', JSON.stringify([await toastText(), await edState(), await dialogs(), await edProblems()]));
await clearToast();
await ev(`window.__fail = { re: 'PUT .*file\\\\?path=build\\\\.js', status: 500, error: '磁盘满了' }; true`);
await click('[data-part=ed-save]');
check('editor: a save that fails with the panel\'s sentence tells it; the list of problems is left as it was, the save button is usable again', (await toastIs('磁盘满了')) && (await edProblems()).length === 1 && !(await ev(`${EDQ('ed-save')}.disabled`)), JSON.stringify([await toastText(), await edState(), await dialogs(), await edProblems()]));
await ev(`window.__fail = null; true`);
// close: with unsaved changes it asks
await edSet(`${await edValue()}# y\n`);
await click('[data-part=ed-close]');
const ask2 = await edAsk();
check('editor: closing with unsaved changes asks (放弃修改)', ask2.includes('build.js') && ask2.includes('没保存') && (await ev(`${top}.querySelector('button[type=submit]').textContent`)) === '放弃修改', ask2);
await confirmCancel();
await sleep(200);
check('editor: 取消 keeps the editor open', (await dialogs()) === 1 && (await edPath()) === 'build.js');
await press('Escape', 'Escape', 27);
await edAsk();
await confirmOk();
check('editor: Escape asks too; 放弃修改 closes, the focus goes back to the page', await until(`document.querySelectorAll('[role=dialog]').length === 0`, 4000) && (await ev(`!document.activeElement || !document.activeElement.closest('[role=dialog]')`)));
// the veil: a click on it closes (clean: at once)
await edOpen('moss-image');
await ev(`(() => { const bd = ${q('[data-part=modal-backdrop]')}; bd.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`);
check('editor: a click on the veil closes a clean editor at once; Escape too', await until(`document.querySelectorAll('[role=dialog]').length === 0`, 4000) && (await edOpen('moss-image')) && (await (async () => { await press('Escape', 'Escape', 27); return until(`document.querySelectorAll('[role=dialog]').length === 0`, 4000); })()));
// Tab stays in the editor
await edOpen('moss-image');
await ev(`(() => { ${EDQ('ed-guide')}.focus(); return true; })()`);
await press('Tab', 'Tab', 9);
const tabIn = await ev(`({ inside: !!document.activeElement.closest('[role=dialog]'), ta: document.activeElement === ${TA}, v: ${TA}.value.slice(0, 2) })`);
check('editor: Tab from the last link goes on inside the editor, into the text, and inserts nothing', tabIn.inside && tabIn.ta && tabIn.v !== '  ', JSON.stringify(tabIn));
await ev(`(() => { ${EDQ('ed-close')}.focus(); return true; })()`);
await press('Tab', 'Tab', 9);
check('editor: Tab from 关闭 goes to the files, not out of the dialog', await ev(`!!document.activeElement.closest('[role=dialog]') && document.activeElement.dataset.part !== 'ed-close'`));
await edClose();
// a second editor takes the place of the first, without asking
await edOpen('moss-image');
// with a 试运行 open over it, whose text is loaded
await edGo('build.js');
await trOpen();
await trRun('build');
await trResults(`o.querySelector('h3')`);
const wUnder = await workers();
await edSet(`${await edValue()}# z\n`);
await ev(`(window.__cg.plugins.openPluginEditor('voice-lab'), true)`);
check('openPluginEditor for another plugin closes the open editor without asking and opens that plugin\'s', await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${top}.querySelector('h2').textContent === '编辑「语音实验」' && ${EDQ('ed-path')}.textContent === 'plugin.yaml' && ${EDQ('ed-state')}.textContent === '已保存'`, 8000));
check('the editor closing under a 试运行 takes it along, and its Worker is gone', wUnder === 1 && !(await ev(`!!${q(TR)}`)) && (await dialogs()) === 1 && (await (async () => { for (let i = 0; i < 30; i += 1) { if ((await workers()) === 0) return true; await sleep(100); } return false; })()));
check('a plugin without a generated page: 说明 at plugin.yaml\'s own part, and build.js has no 试运行', (await ev(`${EDQ('ed-guide')}.getAttribute('href')`)) === '/guide.html#yaml' && (await edGo('build.js')) && (await ev(`${EDQ('ed-test-run')}.hidden`)) && (await ev(`${EDQ('ed-guide')}.getAttribute('href')`)) === '/guide.html');
// JavaScript with a syntax error, in a plugin with no page: wrapped, line 3 (old e2e/cdp_plugins.mjs)
await edSet((await edValue()).replace('return { text: form.text, voice: form.voice };', 'return { text: form.text,, voice };'));
await click('[data-part=ed-save]');
const askV = await edAsk();
const js1 = await ev(`({ problems: Array.from(document.querySelectorAll('[data-part=ed-problem]')).map((p) => p.textContent) })`);
check('editor: a .js syntax error is found before saving, with its line', js1.problems.length === 1 && js1.problems[0].includes('build.js 第 3 行') && askV.includes('仍然保存'), JSON.stringify([js1, askV]));
await confirmCancel();
await until(`!${EDQ('ed-save')}.disabled`, 4000);
check('editor: not saved when the user says no (voice-lab)', (await filePuts('build.js', 'voice-lab')).length === 0);
await edSet((await edValue()).replace('form.text,, voice', 'form.text, voice'));
await click('[data-part=ed-save]');
check('editor: correct JavaScript saves without asking (voice-lab)', await until(`${EDQ('ed-state')}.textContent === '已保存'`, 6000) && (await filePuts('build.js', 'voice-lab')).length === 1 && (await dialogs()) === 1);
// a page: without modes: 试运行 says so (an error toast), nothing opens, the button is usable again
await edGo('plugin.yaml');
await edSet(`${await edValue()}\npage:\n  runner: comfyui\n  build: build.js\n`);
await click('[data-part=ed-save]');
await until(`${EDQ('ed-state')}.textContent === '已保存'`, 6000);
await edGo('build.js');
check('a page with a build.js: 试运行 is offered', await until(`!${EDQ('ed-test-run')}.hidden`, 6000));
await clearToast();
await click('[data-part=ed-test-run]');
check('试运行 for a page without modes: the toast says so, nothing opens, the button is usable again', (await toastIs('page: 里还没有生成方式（modes）')) && (await ev(`document.getElementById('toast').className`)).includes('error') && (await dialogs()) === 1 && !(await ev(`${EDQ('ed-test-run')}.disabled`)), await toastText());
await edClose();

// a plugin that is not on the panel: nothing opens
await ev(`(window.__cg.plugins.openPluginEditor('no-such-plugin'), true)`);
await sleep(300);
check('openPluginEditor for a plugin that is not on the panel does nothing', (await dialogs()) === 0 && (await reqs(/GET .*\/api\/plugins\/no-such-plugin/)).length === 0);

// the plugin's own problems are in the editor's list; a save that leaves some says so
await edOpen('broken-demo');
const bd = await ev(`({ title: ${EDQ('ed-problems-title')}.textContent, problems: Array.from(document.querySelectorAll('[data-part=ed-problem]')).map((p) => p.textContent), shown: !${EDQ('ed-problems')}.hidden, delOff: ${EDQ('ed-delete')}.disabled })`);
check('a plugin with problems: the editor lists them, with the title that says how many', bd.shown && bd.title === '插件文件现在有 1 处问题：点一下跳到那一行' && bd.problems.length === 1 && bd.problems[0].startsWith('plugin.yaml 第 3 行第 7 列，kind：'), JSON.stringify(bd));
await ev(`(${q('[data-part=ed-problem]')}.click(), true)`);
await until(`!${EDQ('ed-mark')}.hidden`, 3000);
check('a problem of the plugin: a click goes to its line and column (to the end of the line)', (await edLine()) === 3 && (await edSel()) === 'picture', await edSel());
await edSet((await edValue()).replace('kind: picture', 'kind: image'));
await click('[data-part=ed-save]');
check('a save that leaves problems with the plugin says how many are left', await until(`${EDQ('ed-state')}.textContent === '已保存' && ${EDQ('ed-problems-title')} && ${EDQ('ed-problems-title')}.textContent === '插件文件还有 1 处问题：'`, 8000), JSON.stringify(await edProblems()));
await edClose();
// a problem of another file: a click opens that file first
await ev(`window.__cg.store.setState((s) => ({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((p) => (p.id === 'voice-lab' ? { ...p, problems: [{ file: 'serve.py', line: 1, column: 6, path: '', message: '这里有问题' }] } : p)) } })); true`);
await edOpen('voice-lab');
await ev(`(${q('[data-part=ed-problem]')}.click(), true)`);
check('a problem of another file: a click opens that file and goes to the line', await until(`${EDQ('ed-path')}.textContent === 'serve.py'`, 5000) && (await edLine()) === 1 && (await edSel()) === '("serving")', await edSel());
await edClose();
await emit('plugins', {});
await until(`${CG}.plugins.plugins.find((p) => p.id === 'voice-lab').problems.length === 0`, 5000);

// the list that cannot be read: nothing opens, the button says why and can be pressed again
await clearToast();
await ev(`window.__fail = { re: 'GET .*/api/plugins/voice-lab/files', status: 500, error: '文件列表读不出来' }; true`);
await click('[data-part=pl-item][data-id="voice-lab"] [data-part=pl-edit]');
check('编辑: a list of files that cannot be read says why; no editor, the button is usable again', (await toastIs('文件列表读不出来')) && (await dialogs()) === 0 && !(await ev(`${q('[data-part=pl-item][data-id="voice-lab"] [data-part=pl-edit]')}.disabled`)));
await ev(`window.__fail = null; true`);
// plugin.yaml that cannot be read: the editor opens, empty; the button says why
await clearToast();
await ev(`window.__fail = { re: 'GET .*file\\\\?path=plugin\\\\.yaml', status: 500, error: '读不出来' }; true`);
await click('[data-part=pl-item][data-id="voice-lab"] [data-part=pl-edit]');
const emptyOk = (await toastIs('读不出来', 6000)) && (await until(`document.querySelectorAll('[role=dialog]').length === 1`, 3000));
check('编辑: plugin.yaml that cannot be read: the editor opens without a file, says why; nothing can be saved', emptyOk && (await edPath()) === '' && (await edState()) === '' && (await ev(`${EDQ('ed-save')}.disabled && ${EDQ('ed-delete')}.disabled && ${TA}.value === ''`)));
await ev(`window.__fail = null; true`);
await edGo('serve.py');
check('editor: another file can be opened from the empty editor', (await edValue()).includes('serving') && (await edState()) === '已保存');
await edClose();
await ev(`window.__cg.store.setState({ toast: null }); true`);
await shot(join(out, 'editor-closed.png'));
// the editor's file requests (DELETE /api/plugins/<id>/file) are not what the install and delete checks below count
await ev(`window.__reqs.length = 0; true`);

// ---------- install ----------
await click('#btn-pl-url');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
const pr = await ev(`(() => { const m = ${top}; const i = m.querySelector('input'); return { title: m.querySelector('h2').textContent, type: i.type, ph: i.placeholder, max: i.maxLength, ok: m.querySelector('button[type=submit]').textContent, msg: m.querySelector('[data-part=modal-msg]').textContent }; })()`);
check('从链接安装: a prompt for a link (type url, 2000 characters), saying what the zip must hold', pr.title === '从链接安装插件' && pr.type === 'url' && pr.ph === 'https://…/plugin.zip' && pr.max === 2000 && pr.ok === '安装' && pr.msg.includes('plugin.yaml') && pr.msg.includes('Download ZIP'), JSON.stringify(pr));
await ev(`(() => { const m = ${top}; m.querySelector('input').value = ''; m.querySelector('button[type=submit]').click(); return true; })()`);
await sleep(200);
check('从链接安装: an empty field keeps the dialog and sends nothing', (await dialogs()) === 1 && (await reqs(/POST .*\/api\/plugins\/install/)).length === 0);
await ev(`(() => { ${top}.querySelector('button[type=button]').click(); return true; })()`);
await sleep(200);
check('从链接安装: 取消 sends nothing', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/plugins\/install/)).length === 0);
const askUrl = async (url) => {
  await click('#btn-pl-url');
  await until(`document.querySelectorAll('[role=dialog]').length === 1`);
  await fillInput('[role=dialog] input', url);
  await confirmOk();
};
await askUrl('https://example.com/moss-image.zip');
await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${top}.textContent.includes('覆盖')`);
const ow = await ev(`(() => { const m = ${top}; return { msg: m.querySelector('[data-part=modal-msg]').textContent, ok: m.querySelector('button[type=submit]').textContent }; })()`);
check('install from a link: 409 asks whether to overwrite, naming both versions', ow && ow.msg.includes('moss-image') && ow.msg.includes('1.0.0') && ow.msg.includes('1.0.2') && ow.ok === '覆盖', JSON.stringify(ow));
await confirmCancel();
await sleep(300);
check('install: saying no to the overwrite stops there (one request)', (await reqs(/POST .*\/api\/plugins\/install/)).length === 1 && (await dialogs()) === 0);
await askUrl('https://example.com/moss-image.zip');
await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${top}.textContent.includes('覆盖')`);
await confirmOk();
await sleep(1200);
const inst = await reqs(/POST .*\/api\/plugins\/install/);
check('install: repeated with overwrite=1; the card shows the new version', inst.length === 3 && inst[0][0] === '/api/plugins/install' && inst[2][0].endsWith('?overwrite=1') && (await text(part(card('moss-image'), 'pl-version'))) === '1.0.2', JSON.stringify(inst));
check('install: the link goes as JSON; the answer is told (更新)', JSON.parse(inst[2][2]).url === 'https://example.com/moss-image.zip' && (await toastText()).includes('已更新插件「MOSS 生图」1.0.2'), await toastText());
await askUrl('https://example.com/bad.zip');
await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${top}.textContent.includes('没有安装')`);
const bad = await ev(`(() => { const m = ${top}; return { title: m.querySelector('h2').textContent, msg: m.querySelector('[data-part=modal-msg]').textContent, items: Array.from(m.querySelectorAll('[data-part=problems] li')).map((li) => li.textContent), ok: m.querySelector('button[type=submit]').textContent, focus: document.activeElement === m.querySelector('button[type=submit]') }; })()`);
check('install: 400 shows the problems with their lines', bad.title.includes('没有安装') && bad.items.length === 2 && bad.items[0].startsWith('plugin.yaml 第 4 行第 7 列，kind') && bad.items[1].includes('variants[0].id') && bad.msg.includes('plugin.yaml 第 4 行第 7 列，kind') && bad.ok === '知道了' && bad.focus, JSON.stringify(bad));
await shot(join(out, 'install-problems.png'));
await confirmOk();
await sleep(300);
check('知道了 closes it', (await dialogs()) === 0);
// a refusal without a list: the panel's sentence
await ev(`window.__fail = { re: 'POST /api/plugins/install', status: 400, error: '这个 zip 里没有 plugin.yaml' }; true`);
await askUrl('https://example.com/x.zip');
await sleep(600);
check('install: a refusal without a list of problems is the panel\'s sentence, in a toast', (await toastText()) === '这个 zip 里没有 plugin.yaml' && (await dialogs()) === 0, await toastText());
await ev(`window.__fail = { re: 'POST /api/plugins/install', status: 500, error: '' }; true`);
await askUrl('https://example.com/x.zip');
await sleep(600);
check('install: a failure with no words is the status', (await toastText()) === 'HTTP 500', await toastText());
await ev(`window.__fail = null; true`);
// upload
await ev(`(() => { const input = document.getElementById('pl-file'); const dt = new DataTransfer(); dt.items.add(new File(['PK-hello-plugin'], 'hello.zip', { type: 'application/zip' })); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(1500);
const up = (await reqs(/POST .*\/api\/plugins\/install/)).slice(-1)[0];
check('install: an uploaded zip; the new plugin gets a card and a sub-page', !!(await ev(`!!${card('hello-plugin')}`)) && !!(await ev(`!!document.getElementById('create-sub-p-hello-plugin')`)), await ev(`Array.from(document.querySelectorAll('[data-part=pl-item]')).map((x) => x.dataset.id).join()`));
check('install: the zip goes as it is (application/zip, no overwrite); the answer is told (安装)', up[0] === '/api/plugins/install' && (await toastText()).includes('已安装插件「你好插件」0.1.0') && (await ev(`document.getElementById('pl-file').value`)) === '', JSON.stringify(up));
check('the 上传 zip button opens the file chooser: it is the hidden zip input\'s', await ev(`(() => { const i = document.getElementById('pl-file'); return i.hidden && i.accept === '.zip,application/zip' && i.type === 'file'; })()`));
const clickedFile = await ev(`(() => { let n = 0; const i = document.getElementById('pl-file'); i.addEventListener('click', (e) => { n += 1; e.preventDefault(); }, { once: true }); document.getElementById('btn-pl-upload').click(); return n; })()`);
check('上传 zip clicks that input', clickedFile === 1);
check('插件编写说明 is a link to the guide, in a new tab', (await ev(`(() => { const a = document.getElementById('btn-pl-guide'); return a.tagName + ' ' + a.getAttribute('href') + ' ' + a.target + ' ' + a.rel; })()`)) === 'A /guide.html _blank noopener');

// ---------- enable, delete, built-in ----------
await ev(`(() => { ${card('moss-image')}.querySelector('[data-part=pl-enable]').click(); return true; })()`);
await sleep(800);
check('disable while deployed: refused (409), the switch goes back', (await toastText()).includes('先在机器上停止它') && (await ev(`${card('moss-image')}.querySelector('[data-part=pl-enable]').checked`)), await toastText());
check('the refusal is worded with what was tried (停用「…」失败：…)', (await toastText()) === '停用「MOSS 生图」失败：先在机器上停止它', await toastText());
check('the switch is usable again after a refusal', !(await ev(`${card('moss-image')}.querySelector('[data-part=pl-enable]').disabled`)));
await ev(`(() => { ${card('hello-plugin')}.querySelector('[data-part=pl-enable]').click(); return true; })()`);
await sleep(1000);
check('disable: the sub-page goes, the card says 已停用', !(await ev(`!!document.getElementById('create-sub-p-hello-plugin')`)) && (await ev(`${card('hello-plugin')}.querySelector('label').textContent`)) === '已停用');
check('disable: told', (await toastText()).includes('已停用「你好插件」'), await toastText());
await ev(`(() => { ${card('hello-plugin')}.querySelector('[data-part=pl-enable]').click(); return true; })()`);
check('enable: the sub-page comes back, the card says 已启用', await until(`!!document.getElementById('create-sub-p-hello-plugin') && ${card('hello-plugin')}.querySelector('label').textContent === '已启用'`));
check('enable: told', (await toastText()).includes('已启用「你好插件」'), await toastText());
await ev(`window.__fail = { re: 'PATCH /api/plugins/hello-plugin', status: 500, error: '写不进去' }; true`);
await ev(`(() => { ${card('hello-plugin')}.querySelector('[data-part=pl-enable]').click(); return true; })()`);
await sleep(600);
check('a switch that fails: the switch goes back, the toast says what was tried and why', (await ev(`${card('hello-plugin')}.querySelector('[data-part=pl-enable]').checked`)) && (await toastText()) === '停用「你好插件」失败：写不进去' && !(await ev(`${card('hello-plugin')}.querySelector('[data-part=pl-enable]').disabled`)), await toastText());
await ev(`window.__fail = null; true`);
await ev(`(() => { ${card('hello-plugin')}.querySelector('[data-part=pl-enable]').click(); return true; })()`);
await until(`!${card('hello-plugin')}.querySelector('[data-part=pl-enable]').checked && !document.getElementById('create-sub-p-hello-plugin')`);
// delete
await click('[data-part=pl-item][data-id="hello-plugin"] [data-part=pl-delete]');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
const delAsk = await modalMsg();
await confirmCancel();
await sleep(300);
check('delete: asks first; 取消 sends nothing and the card stays', delAsk.includes('删除插件「你好插件」？') && delAsk.includes('设置留着') && !delAsk.includes('内置') && (await reqs(/DELETE .*\/api\/plugins\//)).length === 0 && !!(await ev(`!!${card('hello-plugin')}`)), delAsk);
await click('[data-part=pl-item][data-id="hello-plugin"] [data-part=pl-delete]');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('delete: the confirmation is the destructive one (删除)', (await ev(`${top}.querySelector('button[type=submit]').textContent`)) === '删除');
await confirmOk();
await sleep(1000);
check('delete: asks, then the card goes', !(await ev(`!!${card('hello-plugin')}`)) && (await toastText()).includes('已删除「你好插件」'));
await click('[data-part=pl-item][data-id="moss-image"] [data-part=pl-delete]');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('delete of a built-in one: the question says it can be installed again', (await modalMsg()).includes('它是内置插件：删除后可以在下面「删掉的内置插件」里重新安装。'));
await confirmOk();
await sleep(800);
check('delete while deployed: the refusal is shown', (await toastText()).includes('先在机器上停止它') && !!(await ev(`!!${card('moss-image')}`)), await toastText());
const upd = await ev(`(() => { const u = ${card('moss-image')}.querySelector('[data-part=pl-update]'); return u && [u.textContent, u.querySelector('button').textContent]; })()`);
check('built-in: after the overwrite (1.0.2) the panel\'s copy is 1.0.1: 更新到内置版本 1.0.1 offered', upd && upd[0].includes('面板自带的版本是 1.0.1，这里装的是 1.0.2。') && upd[1] === '更新到内置版本 1.0.1', JSON.stringify(upd));
await click('[data-part=pl-item][data-id="moss-image"] [data-part=pl-update] button');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
const updAsk = await modalMsg();
const updOk = await ev(`${top}.querySelector('button[type=submit]').textContent`);
check('built-in: the question names the version; the OK button is the plain one (更新)', updAsk.includes('用内置的 1.0.1 替换「MOSS 生图」现在的文件') && updOk === '更新' && !(await ev(`${top}.querySelector('button[type=submit]').className.includes('bg-grape')`)), updAsk);
await confirmCancel();
await sleep(300);
check('built-in: 取消 sends nothing', (await reqs(/POST .*\/api\/plugins\/builtin\//)).length === 0);
await click('[data-part=pl-item][data-id="moss-image"] [data-part=pl-update] button');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
await sleep(1000);
check('built-in: updated, the offer is gone', (await text(part(card('moss-image'), 'pl-version'))) === '1.0.1' && !(await ev(`!!${card('moss-image')}.querySelector('[data-part=pl-update]')`)));
check('built-in: the answer is told', (await toastText()).includes('「MOSS 生图」已更新到 1.0.1'), await toastText());
const dis = await ev(`({ shown: !document.getElementById('pl-dismissed').hidden, items: Array.from(document.querySelectorAll('#pl-dismissed-list li')).map((li) => li.textContent), head: document.querySelector('#pl-dismissed h3').textContent })`);
check('dismissed built-ins listed with 安装', dis.shown && dis.items.length === 1 && dis.items[0].includes('对话（llama.cpp）') && dis.items[0].includes('0.1.0') && dis.items[0].includes('安装') && dis.head === '删掉的内置插件', JSON.stringify(dis));
await shot(join(out, 'plugins-dismissed.png'));
await click('#pl-dismissed-list button');
await sleep(1000);
check('安装 a dismissed built-in: it is installed, the list goes', !!(await ev(`!!${card('llama-chat')}`)) && (await ev(`document.getElementById('pl-dismissed').hidden`)) && (await toastText()).includes('已安装「对话（llama.cpp）」0.1.0'), await toastText());
check('export is a download of the plugin', (await ev(`(() => { const a = ${card('moss-image')}.querySelector('a'); return a.getAttribute('href') + ' ' + a.download; })()`)) === '/api/plugins/moss-image/export moss-image.zip');

// ---------- the list's other states ----------
check('with plugins and no cards the page says to upload or install', await (async () => {
  await ev(`window.__cg.store.setState((s) => ({ plugins: { ...s.plugins, plugins: [], dismissed: [] } })); true`);
  const t = await ev(`document.getElementById('pl-list').textContent`);
  const dh = await ev(`document.getElementById('pl-dismissed').hidden`);
  await emit('plugins', {});
  await until(`document.querySelectorAll('[data-part=pl-item]').length > 0`);
  return t === '还没有安装插件：上传一个 zip，或者从链接安装。' && dh;
})());

// ====================================================================================================================
// the tokens (old e2e/cdp_plugins.mjs)
// ====================================================================================================================
const tk0 = await ev(`({ hf: document.getElementById('pt-huggingface-state').textContent, cv: document.getElementById('pt-civitai-state').textContent, hfClear: !document.querySelector('[data-part=pt-token][data-token="huggingface"] [data-part=pt-clear]').hidden, cvClear: !document.querySelector('[data-part=pt-token][data-token="civitai"] [data-part=pt-clear]').hidden, ph: document.getElementById('pt-huggingface').placeholder, phc: document.getElementById('pt-civitai').placeholder, type: document.getElementById('pt-civitai').type, labels: Array.from(document.querySelectorAll('[data-part=pt-token] label')).map((l) => l.textContent + '>' + l.htmlFor), ac: document.getElementById('pt-civitai').autocomplete })`);
check('tokens: 已设置 / 未设置, password inputs, 清除 for a set one', tk0.hf === '已设置' && tk0.cv === '未设置' && tk0.hfClear && !tk0.cvClear && tk0.ph.includes('留空不修改') && tk0.phc === '未设置' && tk0.type === 'password', JSON.stringify(tk0));
check('tokens: the labels belong to their fields; no autocompletion', JSON.stringify(tk0.labels) === JSON.stringify(['HuggingFace 令牌>pt-huggingface', 'Civitai 令牌>pt-civitai']) && tk0.ac === 'off', JSON.stringify(tk0.labels));
check('tokens: a set one has its state in mint', await ev(`getComputedStyle(${q('#pt-huggingface-state')}).backgroundColor !== getComputedStyle(${q('#pt-civitai-state')}).backgroundColor`));
await click('#btn-pt-save');
await sleep(300);
check('tokens: saving with nothing filled in says so and sends nothing', (await toastText()) === '没有要保存的令牌：先填上新的令牌' && (await reqs(/PUT .*\/api\/tokens$/)).length === 0, await toastText());
await fillInput('#pt-civitai', '  ');
await click('#btn-pt-save');
await sleep(300);
check('tokens: spaces are nothing either', (await reqs(/PUT .*\/api\/tokens$/)).length === 0);
await fillInput('#pt-civitai', 'ct_abc');
check('tokens: what is typed is in the field (and hidden)', (await ev(`document.getElementById('pt-civitai').value`)) === 'ct_abc');
await click('#btn-pt-save');
await sleep(800);
const tput = await reqs(/PUT .*\/api\/tokens$/);
check('tokens: save sends only the filled one; the state follows', tput.length === 1 && tput[0][2] === '{"civitai":"ct_abc"}' && (await text('document.getElementById(\'pt-civitai-state\')')) === '已设置' && (await ev(`document.getElementById('pt-civitai').value`)) === '', JSON.stringify(tput));
check('tokens: told, and 清除 is offered for the new one', (await toastText()) === '令牌已保存' && !(await ev(`document.querySelector('[data-part=pt-token][data-token="civitai"] [data-part=pt-clear]').hidden`)) && (await ev(`document.getElementById('pt-civitai').placeholder`)).includes('留空不修改'));
await click('[data-part=pt-token][data-token="huggingface"] [data-part=pt-clear]');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
const clearAsk = await modalMsg();
await confirmCancel();
await sleep(300);
check('tokens: 清除 asks (naming it); 取消 sends nothing', clearAsk === '清除 HuggingFace 令牌？之后需要它的下载会失败，直到再设置一个。' && (await reqs(/PUT .*\/api\/tokens$/)).length === 1 && (await text(`document.getElementById('pt-huggingface-state')`)) === '已设置', clearAsk);
await fillInput('#pt-civitai', 'half-typed');
await click('[data-part=pt-token][data-token="huggingface"] [data-part=pt-clear]');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
await sleep(800);
check('tokens: 清除 asks, sends an empty one', (await text(`document.getElementById('pt-huggingface-state')`)) === '未设置' && (await reqs(/PUT .*\/api\/tokens$/)).slice(-1)[0][2] === '{"huggingface":""}');
check('tokens: told; both fields are empty after (what was half typed is gone, as before)', (await toastText()) === '已清除 HuggingFace 令牌' && (await ev(`document.getElementById('pt-civitai').value`)) === '', await toastText());
await ev(`window.__fail = { re: 'PUT /api/tokens', status: 500, error: '写不进去' }; true`);
await fillInput('#pt-huggingface', 'hf_new');
await click('#btn-pt-save');
await sleep(500);
check('tokens: a failure is told and the typed token stays in its field', (await toastText()) === '写不进去' && (await ev(`document.getElementById('pt-huggingface').value`)) === 'hf_new');
await ev(`window.__fail = null; true`);
check('tokens: the save button is usable again', !(await ev(`document.getElementById('btn-pt-save').disabled`)));
await shot(join(out, 'tokens.png'));

// ====================================================================================================================
// the machine list's own states
// ====================================================================================================================
await ev(`window.__cg.store.setState({ machines: [] }); true`);
check('no held machine: the line says so, no blocks', !(await hiddenOf(q('#pm-empty'))) && (await text(q('#pm-empty'))) === '没有持有的机器：抢到机器后，在这里选择要部署的插件。' && (await ev(`document.querySelectorAll('[data-part=pm-machine]').length`)) === 0);
await shot(join(out, 'plugins-no-machines.png'));
await ev(`window.__cg.store.setState({ machines: null }); true`);
check('machines not known yet: 加载中…, and not the line about no machine', (await text(q('#pm-list'))) === '加载中…' && await hiddenOf(q('#pm-empty')));
await emit('plugins', {});
check('a plugins event brings the machines back', await until(`document.querySelectorAll('[data-part=pm-machine]').length >= 3 && ${q('#pm-list')} && !${q('#pm-list')}.textContent.includes('加载中')`));
// the plugins list while it is not known
await ev(`window.__cg.store.setState({ plugins: null, pluginsError: null }); true`);
check('plugins not known yet: 加载中… in the list, no dismissed list, tokens say …', (await text(q('#pl-list'))) === '加载中…' && !(await ev(`!!${q('#pl-dismissed')}`)) && (await text(q('#pt-huggingface-state'))) === '…' && (await ev(`document.getElementById('pt-huggingface').placeholder`)) === '未设置');
await ev(`window.__cg.store.setState({ pluginsError: '连接被拒绝' }); true`);
check('plugins that could not be read: the reason, in red, and that it will be read again', (await text(q('#pl-list'))) === '读取插件失败：连接被拒绝（面板重新连上后会再读）' && (await ev(`${q('#pl-list p')}.className.includes('text-error-text')`)));
await emit('plugins', {});
check('and a plugins event reads them again', await until(`document.querySelectorAll('[data-part=pl-item]').length > 0 && !${q('#pl-list')}.textContent.includes('读取插件失败')`));

// ====================================================================================================================
// a page that opens while the plugins cannot be read
// ====================================================================================================================
await ev(`sessionStorage.setItem('cg-fail', JSON.stringify({ re: '^GET /api/plugins$', status: 500, error: '插件目录读不出来' })); true`);
await send('Page.reload');
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && ${CG}.pluginsError !== null && ${CG}.statusLoaded`, 25000);
await sleep(500);
check('the first read of the plugins fails: the page says why', (await text(q('#pl-list'))) === '读取插件失败：插件目录读不出来（面板重新连上后会再读）' && (await toastText()) === '读取插件失败：插件目录读不出来');
check('the 创作 tab opens on the 插件 page then (no plugin pages to show), the machines are there', (await ev(`document.getElementById('create-sub-plugins').getAttribute('aria-selected')`)) === 'true' && (await ev(`document.querySelectorAll('[data-part=pm-machine]').length`)) >= 3);
await ev(`sessionStorage.removeItem('cg-fail'); window.__fail = null; true`);
await emit('plugins', {});
check('when it can be read again the cards come, and the error goes', await until(`document.querySelectorAll('[data-part=pl-item]').length > 0 && ${CG}.pluginsError === null`));

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
