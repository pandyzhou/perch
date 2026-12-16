// The 抢机 tab of the React front end (web/src/pages/config). Part one is the old e2e/cdp_grab.mjs moved over, assertion for
// assertion: each candidate row is one account's (no 所有账号; an old row without one is the default account's); one 开始抢机
// starts every account that has rows and is not grabbing (each tries only its rows), one 停止抢机 stops them all; under the
// list each account shows what it grabs, its state, progress and compute units; the live log is at the bottom; starting saves
// a setting still being edited first. Part two is what the old check did not say: the table's states, the 「i」 popover, the
// themed dropdown with the keyboard and the mouse, the autosave notes, the number fields, the events that change the blocks,
// the live log (levels, following the end, 清屏, a restarted server) and the phone's layout.
// usage: node web/cdp_grab.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh; the mock's
// 工作号 grabs at first, and needs MOCK_MACHINES=2 and MOCK_WORK_MACHINE=1, which run_check.sh sets)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, shot, fullShot } = b;
// a failed expression says which one it was
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const until = untilFn(ev);
await pageSetup(b, dark);

const CG = 'window.__cg.store.getState()';
const js = (s) => JSON.stringify(s);
const q = (sel) => `document.querySelector(${js(sel)})`;
const labels = (sel) => ev(`Array.from(document.querySelectorAll(${js(sel)})).map((x) => x.textContent)`);
/** Open a themed dropdown (by its button) and take its entry: `exact` is its whole text, `includes` a part of it. */
async function choose(btnSel, { exact, includes }) {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await sleep(100);
  const ok = await ev(`(() => { const w = ${q(btnSel)}.closest('[data-part=select]'); const li = Array.from(w.querySelectorAll('[data-part=select-list] li')).find((x) => ${exact !== undefined ? `x.textContent === ${js(exact)}` : `x.textContent.includes(${js(includes)})`});
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await sleep(100);
  return ok;
}
await send('Page.navigate', { url: `${BASE}/#config` });
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.statusLoaded && ${CG}.usageLoaded && ${CG}.logsLoaded && !!${CG}.config && document.querySelectorAll('#grab-accounts [data-part=grab-acct]').length === 2 && document.querySelectorAll('#cand-list [data-part=cand-acct]').length > 0`, 20000);
await sleep(600);

const blocks = () => ev(`Array.from(document.querySelectorAll('#grab-accounts [data-part=grab-acct]')).map((x) => ({ id: x.dataset.id, name: x.querySelector('[data-part=acct-name]').textContent,
  plan: x.querySelector('[data-part=grab-plan]').textContent, none: x.querySelector('[data-part=grab-plan]').dataset.none === 'true', line: x.querySelector('[data-part=grab-line]').hidden ? '' : x.querySelector('[data-part=grab-line]').textContent,
  phase: x.querySelector('[data-part=acct-phase]').textContent, cu: x.querySelector('[data-part=grab-cu]').textContent }))`);
const buttons = () => ev(`({ start: !document.getElementById('btn-grab-start').disabled, stop: !document.getElementById('btn-grab-stop').disabled })`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const lastPut = () => ev(`(() => { const r = window.__reqs.filter((x) => x[1] === 'PUT' && x[0].endsWith('/api/config')).pop(); return r ? JSON.parse(r[2]) : null; })()`);
const putCount = () => ev(`window.__reqs.filter((x) => x[1] === 'PUT' && x[0].endsWith('/api/config')).length`);
const rowAccounts = () => ev(`Array.from(document.querySelectorAll('#cand-list tr [data-part=cand-acct] [data-part=select-label]')).map((x) => x.textContent)`);
/** Give candidate row i to an account (by its name in the row's dropdown). */
const give = (i, name) => choose(`#cand-list tr:nth-child(${i + 1}) [data-part=cand-acct] [data-part=select-btn]`, { exact: name });
const confirmOk = () => ev(`(() => { const m = Array.from(document.querySelectorAll('[role=dialog]')).pop(); m.querySelector('button[type=submit]').click(); return true; })()`);
const holds = (id) => ev(`(${CG}.statuses[${js(id)}] || { machines: [] }).machines.length`);
const BOTH = 'GPU A100（高内存） → GPU L4';

// ---------- the tab, the 账号 column ----------
const tabs = await ev(`Array.from(document.querySelectorAll('nav.tabs button[data-tab]')).map((x) => x.textContent)`);
check('the tab is 抢机, shown for #config', tabs.includes('抢机') && !tabs.includes('任务配置') && (await ev(`!document.getElementById('tab-config').classList.contains('hidden')`)), JSON.stringify(tabs));
// (from the old e2e/cdp_overview.mjs)
check('抢机 (was 任务配置): the shared settings and the account row', (await ev(`document.querySelector('nav.tabs button[data-tab="config"]').textContent`)) === '抢机' && (await ev(`document.querySelectorAll('#cand-list tr').length`)) >= 1
  && (await ev(`document.querySelector('#tab-config').textContent`)).includes('所有账号共用') && (await ev(`!!document.querySelector('#tab-config [data-part=grab-run] #btn-grab-start') && document.querySelector('[data-part=cand-table] thead').textContent.includes('账号')`)));
const head = await ev(`Array.from(document.querySelectorAll('[data-part=cand-table] thead th')).map((x) => x.textContent)`);
check('the candidate list has a 账号 column after #', JSON.stringify(head) === JSON.stringify(['#', '账号', '类型', '型号', '启用', '']), JSON.stringify(head));
check('old rows without an account are the default account\'s', JSON.stringify(await rowAccounts()) === JSON.stringify(['默认账号', '默认账号']), JSON.stringify(await rowAccounts()));
const OFFER = '#cand-list tr:first-child [data-part=cand-acct] [data-part=select-btn]';
await ev(`${q(OFFER)}.click(); true`);
await sleep(100);
const offered = await labels('#cand-list tr:first-child [data-part=cand-acct] [data-part=select-list] li');
await ev(`${q(OFFER)}.click(); true`);
check('a row offers the accounts, no 所有账号', JSON.stringify(offered.map((t) => t.replace(/^✓ /, ''))) === JSON.stringify(['默认账号', '工作号']), JSON.stringify(offered));
check('no account dropdown beside the buttons any more', await ev(`!document.getElementById('grab-account') && document.querySelectorAll('[data-part=grab-run] button').length === 2`));

// ---------- each account's part ----------
const b1 = await blocks();
check('a block per account: 默认账号 grabs A100 then L4, 工作号 has no rows (said so)', b1.length === 2 && b1[0].name === '默认账号' && b1[1].name === '工作号' && b1[0].plan === `会抢：${BOTH}` && b1[1].none && b1[1].plan.includes('没有分到机型'), JSON.stringify(b1));
check('工作号 grabs (the mock): its progress; 默认账号 its compute units', b1[1].line.includes('第 6 轮') && b1[1].phase.includes('抢机中') && b1[0].cu.includes('余额 2,114.18'), JSON.stringify(b1));
const k1 = await buttons();
check('开始抢机 on (默认账号 is not grabbing), 停止抢机 on (工作号 is)', k1.start && k1.stop, JSON.stringify(k1));
await shot(join(out, 'grab-all.png'));

// the countdown moves by itself, once a second (the old page ticked too; nothing is asked of the panel)
const cd0 = b1[1].line;
await sleep(2300);
const cd1 = (await blocks())[1].line;
check('the countdown to the next round moves every second', /下一轮 .* 后/.test(cd0) && /下一轮 .* 后/.test(cd1) && cd0 !== cd1, JSON.stringify([cd0, cd1]));

// ---------- give rows to accounts ----------
await give(1, '工作号');
await sleep(500);
const p1 = await lastPut();
let bl = await blocks();
check('L4 to 工作号: saved with the account ids (the old row as the default account\'s); A grabs A100, B grabs L4', p1 && p1.candidates[1].account === 'awork1234' && p1.candidates[0].account === 'default'
  && bl[0].plan === '会抢：GPU A100（高内存）' && bl[1].plan === '会抢：GPU L4', JSON.stringify([p1 && p1.candidates, bl.map((x) => x.plan)]));
check('the rows say whose they are', JSON.stringify(await rowAccounts()) === JSON.stringify(['默认账号', '工作号']));
// a new row is the account of the row above
await ev(`(document.getElementById('btn-add-cand').click(), true)`);
await sleep(500);
const p2 = await lastPut();
check('+ 添加: the new row is the account of the row above (工作号)', (await rowAccounts())[2] === '工作号' && p2.candidates.length === 3 && p2.candidates[2].account === 'awork1234', JSON.stringify([await rowAccounts(), p2 && p2.candidates]));
await ev(`(document.querySelectorAll('#cand-list tr')[2].querySelector('[data-part=cand-ops] button:last-child').click(), true)`);
await sleep(500);
check('…and ✕ takes it away again', (await lastPut()).candidates.length === 2 && (await rowAccounts()).length === 2);
await shot(join(out, 'grab-split.png'));

// ---------- 停止抢机: every account that grabs ----------
await ev(`(document.getElementById('btn-grab-stop').click(), true)`);
await sleep(300);
if (await ev(`!!document.querySelector('[role=dialog]')`)) await confirmOk();
await until(`document.getElementById('btn-grab-stop').disabled`);
check('停止抢机 stops 工作号 (the one grabbing): one stop request, then nothing grabs', (await reqs(/POST .*\/task\/stop$/)).length === 1 && (await reqs(/POST .*\/accounts\/awork1234\/task\/stop$/)).length === 1
  && !(await buttons()).stop && (await buttons()).start);

// ---------- 开始抢机: all at once, a setting typed just before saved first ----------
const heldA = await holds('default');
const heldB = await holds('awork1234');
await ev(`(() => { const i = document.getElementById('cfg-interval'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '45'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.getElementById('btn-grab-start').click(), true)`);
let ask = '';
if (heldA || heldB) {
  await until(`!!document.querySelector('[role=dialog]')`);
  ask = await ev(`document.querySelector('[role=dialog]').textContent`);
  await confirmOk();
}
await until(`document.getElementById('btn-grab-start').disabled && !document.getElementById('btn-grab-stop').disabled`);
await sleep(300);
const order = await ev(`window.__reqs.filter((r) => (r[1] === 'PUT' && r[0].endsWith('/api/config')) || (r[1] === 'POST' && r[0].includes('/task/start')))`);
const tail = order.slice(-3);
check('开始抢机 saves the typed setting, then starts both accounts (another=true where one holds a machine)', tail.length === 3 && tail[0][1] === 'PUT' && JSON.parse(tail[0][2]).interval_secs === 45
  && tail[1][0].endsWith(`/api/accounts/default/task/start${heldA ? '?another=true' : ''}`) && tail[2][0].endsWith(`/api/accounts/awork1234/task/start${heldB ? '?another=true' : ''}`), JSON.stringify(tail));
check('an account that holds a machine is named in a confirmation first (再抢一台), with all who start', !(heldA || heldB) || (ask.includes('再抢一台') && ask.includes('「默认账号」') && ask.includes('「工作号」')), ask);
bl = await blocks();
check('both grab from round 1', bl.every((x) => x.line.includes('第 1 轮') && x.phase.includes('抢机中')), JSON.stringify(bl.map((x) => x.line)));
await ev(`(document.getElementById('btn-grab-stop').click(), true)`);
await sleep(300);
if (await ev(`!!document.querySelector('[role=dialog]')`)) await confirmOk();
await until(`document.getElementById('btn-grab-stop').disabled`);
check('停止抢机 stops both', (await reqs(/POST .*\/task\/stop$/)).length === 3);

// ---------- an account without rows is left out ----------
await give(1, '默认账号');
await sleep(500);
bl = await blocks();
check('both rows to 默认账号: 工作号 has none (said so)', bl[0].plan === `会抢：${BOTH}` && bl[1].none && bl[1].plan.includes('没有分到机型'), JSON.stringify(bl.map((x) => x.plan)));
const startsBefore = (await reqs(/POST .*\/task\/start/)).length;
await ev(`(document.getElementById('btn-grab-start').click(), true)`);
if (heldA) { await until(`!!document.querySelector('[role=dialog]')`); await confirmOk(); }
await until(`document.getElementById('btn-grab-start').disabled || !document.getElementById('btn-grab-stop').disabled`);
await sleep(400);
const starts = (await reqs(/POST .*\/task\/start/)).slice(startsBefore);
check('开始抢机 starts 默认账号 only', starts.length === 1 && starts[0][0].includes('/api/accounts/default/task/start'), JSON.stringify(starts));
await ev(`(document.getElementById('btn-grab-stop').click(), true)`);
await sleep(300);
if (await ev(`!!document.querySelector('[role=dialog]')`)) await confirmOk();
await until(`document.getElementById('btn-grab-stop').disabled`);

// ---------- a row of a deleted account ----------
await ev(`(() => { const s = window.__cg.store; const c = s.getState().config; s.setState({ config: { ...c, candidates: c.candidates.map((r, i) => (i === 1 ? { ...r, account: 'gone1' } : r)) } }); return true; })()`);
await sleep(200);
bl = await blocks();
check('a row of a deleted account says so and is nobody\'s', (await rowAccounts())[1] === '已删除的账号' && bl[0].plan === '会抢：GPU A100（高内存）' && bl[1].none, JSON.stringify([await rowAccounts(), bl.map((x) => x.plan)]));
// back to the default account
await give(1, '默认账号');
await sleep(500);
check('back to 默认账号: saved with its id', (await lastPut()).candidates.every((c) => c.account === 'default'));

// ---------- the log ----------
const log = await ev(`({ here: !!document.querySelector('#tab-config #log-box'), lines: document.querySelectorAll('#tab-config #log-box > *').length, dash: !!document.querySelector('#tab-dashboard #log-box') })`);
check('the live log is on 抢机 with lines, not on 状态', log.here && log.lines > 0 && !log.dash, JSON.stringify(log));
await ev(`document.querySelector('nav.tabs button[data-tab=dashboard]').click(); true`);
await sleep(300);
check('and 抢机 is hidden while 状态 shows', await ev(`document.getElementById('tab-config').classList.contains('hidden') && !!document.getElementById('log-box')`));
await ev(`document.querySelector('nav.tabs button[data-tab=config]').click(); true`);
await sleep(300);

if (phone) {
  const over = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: 抢机 does not overflow', over <= 1, String(over));
}
await fullShot(join(out, 'grab-tab.png'));

// =====================================================================================================================
// Part two: what the old check did not say
// =====================================================================================================================
const text = (sel) => ev(`${q(sel)}.textContent`);
const vis = (sel) => ev(`(() => { const e = ${q(sel)}; return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`);
const rows = () => ev(`Array.from(document.querySelectorAll('#cand-list tr [data-part=cand-num]')).length`);
const ROW = (i) => `#cand-list tr:nth-child(${i + 1})`;
const cell = (i, part) => `${ROW(i)} [data-part=${part}]`;
const cfgRows = () => ev(`${CG}.config.candidates.map((c) => ({ kind: c.kind, model: c.model, high_mem: c.high_mem, enabled: c.enabled, account: c.account }))`);
const saveNote = () => ev(`(() => { const e = document.getElementById('save-state'); return { text: e.textContent, kind: ['pending', 'ok', 'error'].find((k) => e.classList.contains(k)) || '', shown: e.getClientRects().length > 0, title: e.title }; })()`);
const toastText = () => ev(`(() => { const t = document.getElementById('toast'); return t ? t.textContent : ''; })()`);
const clearToast = () => ev(`${CG.replace('.getState()', '')}.setState({ toast: null }); true`);
const KEYS = { Backspace: [8, 'Backspace'], ArrowDown: [40, 'ArrowDown'], ArrowUp: [38, 'ArrowUp'], Enter: [13, 'Enter', '\r'], Escape: [27, 'Escape'], Tab: [9, 'Tab'], Space: [32, 'Space', ' '] };
/** A real key press (the browser's own, so focus moves with Tab). */
async function press(name) {
  const [vk, code, text] = KEYS[name];
  const key = name === 'Space' ? ' ' : name;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await sleep(120);
}
async function center(sel) {
  const r = await ev(`(() => { const e = ${q(sel)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  return { x: r[0], y: r[1] };
}
/** A real click with the mouse. */
async function mouse(sel) {
  const { x, y } = await center(sel);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(150);
}
const aside = async () => { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 2, y: 2, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 2, y: 2, button: 'left', clickCount: 1 }); await sleep(150); };
const dd = (sel) => ev(`(() => { const w = ${q(sel)}.closest('[data-part=select]'); const l = w.querySelector('[data-part=select-list]'); const btn = w.querySelector('[data-part=select-btn]');
  return { open: w.dataset.open === 'true', expanded: btn.getAttribute('aria-expanded'), list: !!l, items: l ? Array.from(l.children).map((x) => x.textContent.replace(/^✓ /, '')) : [],
    active: l ? Array.from(l.children).findIndex((x) => x.dataset.active === 'true') : -1, selected: l ? Array.from(l.children).findIndex((x) => x.getAttribute('aria-selected') === 'true') : -1,
    label: btn.querySelector('[data-part=select-label]').textContent, focused: document.activeElement === btn }; })()`);
const focusBtn = (sel) => ev(`${q(sel)}.focus(); document.activeElement === ${q(sel)}`);
const typeInto = async (sel, value) => {
  await ev(`(() => { const e = ${q(sel)}; e.focus(); e.select(); return true; })()`);
  await send('Input.insertText', { text: value });
};
const clearField = async (sel) => {
  await ev(`(() => { const e = ${q(sel)}; e.focus(); e.select(); return true; })()`);
  await press('Backspace');
};
const blur = () => ev(`document.activeElement && document.activeElement.blur(); true`);
const rowBtn = (i, part) => `${cell(i, part)} [data-part=select-btn]`;

// ---------- the rows: order, enable, kind, model ----------
await clearToast();
await ev(`window.scrollTo(0, 0); true`);
check('two rows: the first cannot go up, the last cannot go down', await ev(`(() => { const o = (i) => Array.from(document.querySelectorAll('#cand-list tr')[i].querySelectorAll('[data-part=cand-ops] button')).map((x) => x.disabled); return JSON.stringify([o(0), o(1)]); })()`) === JSON.stringify([[true, false, false], [false, true, false]]));
check('the buttons say 上移 / 下移 / 删除', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#cand-list tr:first-child [data-part=cand-ops] button')).map((x) => x.title + x.textContent)`)) === JSON.stringify(['上移↑', '下移↓', '删除✕']));
let before = await putCount();
await ev(`${q(`${ROW(0)} [data-part=cand-ops] button:nth-child(2)`)}.click(); true`);
await sleep(400);
let rws = await cfgRows();
check('↓ on the first row swaps it with the next, and saves the order', rws[0].model === 'L4' && rws[1].model === 'A100' && (await putCount()) === before + 1 && (await lastPut()).candidates[0].model === 'L4', JSON.stringify(rws));
check('the plan follows the order: 默认账号 grabs L4 then A100', (await blocks())[0].plan === '会抢：GPU L4 → GPU A100（高内存）');
await ev(`${q(`${ROW(1)} [data-part=cand-ops] button:nth-child(1)`)}.click(); true`);
await sleep(400);
rws = await cfgRows();
check('↑ on the second row swaps back', rws[0].model === 'A100' && rws[1].model === 'L4', JSON.stringify(rws));
// enable
await ev(`${q(`${cell(1, 'cand-en')} input`)}.click(); true`);
await sleep(400);
rws = await cfgRows();
check('a row switched off is saved as such and left out of the plan', rws[1].enabled === false && (await lastPut()).candidates[1].enabled === false && (await blocks())[0].plan === '会抢：GPU A100（高内存）', JSON.stringify(rws));
await ev(`${q(`${cell(1, 'cand-en')} input`)}.click(); true`);
await sleep(400);
check('and back on', (await cfgRows())[1].enabled === true && (await blocks())[0].plan === `会抢：${BOTH}`);
// kind
await ev(`${q(rowBtn(0, 'cand-kind'))}.click(); true`);
check('the kind offers GPU, TPU, CPU', JSON.stringify((await dd(rowBtn(0, 'cand-kind'))).items) === JSON.stringify(['GPU', 'TPU', 'CPU']));
await choose(rowBtn(0, 'cand-kind'), { includes: 'TPU' });
await sleep(300);
rws = await cfgRows();
check('a TPU row takes the first TPU model and loses the high-memory flag', rws[0].kind === 'tpu' && rws[0].model === 'v5e1' && rws[0].high_mem === false, JSON.stringify(rws[0]));
await ev(`${q(rowBtn(0, 'cand-model'))}.click(); true`);
check('and its model dropdown lists the TPUs', JSON.stringify((await dd(rowBtn(0, 'cand-model'))).items) === JSON.stringify(['v5e1', 'v6e1']), JSON.stringify(await dd(rowBtn(0, 'cand-model'))));
await ev(`${q(rowBtn(0, 'cand-model'))}.click(); true`);
await choose(rowBtn(0, 'cand-kind'), { includes: 'CPU' });
await sleep(300);
rws = await cfgRows();
check('a CPU row has no model; its shapes are 标准 and 高内存', rws[0].kind === 'cpu' && rws[0].model === '', JSON.stringify(rws[0]));
await ev(`${q(rowBtn(0, 'cand-model'))}.click(); true`);
const cpuShapes = await dd(rowBtn(0, 'cand-model'));
check('…the plan says CPU', JSON.stringify(cpuShapes.items) === JSON.stringify(['标准', '高内存']) && (await blocks())[0].plan === '会抢：CPU → GPU L4', JSON.stringify([cpuShapes.items, (await blocks())[0].plan]));
await choose(rowBtn(0, 'cand-model'), { includes: '高内存' });
await sleep(300);
check('a CPU with high memory: saved, and the plan says so', (await cfgRows())[0].high_mem === true && (await blocks())[0].plan === '会抢：CPU（高内存） → GPU L4');
// back to a GPU A100 with high memory
await choose(rowBtn(0, 'cand-kind'), { includes: 'GPU' });
await sleep(300);
rws = await cfgRows();
check('back to GPU: the first GPU model; the high-memory flag stays because T4 has that shape too', rws[0].kind === 'gpu' && rws[0].model === 'T4' && rws[0].high_mem === true, JSON.stringify(rws[0]));
await ev(`${q(rowBtn(0, 'cand-model'))}.click(); true`);
const gpuShapes = await dd(rowBtn(0, 'cand-model'));
check('the GPU shapes: T4 and A100 have a high-memory variant, L4, G4 and H100 not', JSON.stringify(gpuShapes.items) === JSON.stringify(['T4', 'T4 · 高内存', 'L4', 'G4', 'H100', 'A100', 'A100 · 高内存']), JSON.stringify(gpuShapes.items));
await choose(rowBtn(0, 'cand-model'), { exact: 'A100 · 高内存' });
await sleep(300);
check('A100 · 高内存 is saved as model A100 with high_mem', JSON.stringify((await lastPut()).candidates[0]) === JSON.stringify({ kind: 'gpu', model: 'A100', high_mem: true, enabled: true, account: 'default' }), JSON.stringify((await lastPut()).candidates[0]));
check('the model dropdown shows what was picked', (await dd(rowBtn(0, 'cand-model'))).label === 'A100 · 高内存');
await shot(join(out, 'grab-rows.png'));

// ---------- the 「i」 popover ----------
const info = (i) => `${cell(i, 'info-btn')}`;
check('the 「i」 button: title and aria-label 查看机器配置, closed at first', await ev(`${q(info(0))}.title === '查看机器配置' && ${q(info(0))}.getAttribute('aria-label') === '查看机器配置' && ${q(info(0))}.getAttribute('aria-expanded') === 'false' && !${q(cell(0, 'spec-pop'))}`));
await ev(`${q(info(0))}.click(); true`);
await sleep(150);
const pop = await ev(`(() => { const p = ${q(cell(0, 'spec-pop'))}; return p ? { role: p.getAttribute('role'), head: p.querySelector('h3').textContent, dts: Array.from(p.querySelectorAll('dt')).map((x) => x.textContent), dds: Array.from(p.querySelectorAll('dd')).map((x) => x.textContent), note: p.lastElementChild.textContent, expanded: ${q(info(0))}.getAttribute('aria-expanded') } : null; })()`);
check('it pops up the specs of A100 with high memory: a name, the facts it has, the note', pop && pop.role === 'dialog' && pop.head === 'NVIDIA A100' && JSON.stringify(pop.dts) === JSON.stringify(['显存', '系统内存', '计算单元/小时', '账号要求'])
  && pop.dds.includes('约 167 GB') && pop.note.includes('社区实测') && pop.expanded === 'true', JSON.stringify(pop));
await press('Escape');
check('Escape closes it', !(await vis(cell(0, 'spec-pop'))) && (await ev(`${q(info(0))}.getAttribute('aria-expanded')`)) === 'false');
await ev(`${q(info(0))}.click(); true`);
await sleep(100);
await ev(`${q(info(1))}.click(); true`);
await sleep(150);
check('opening another row\'s pops it up and the first one closes (a press outside closes it)', !(await ev(`!!${q(cell(0, 'spec-pop'))}`)) && (await ev(`!!${q(cell(1, 'spec-pop'))}`)));
const pop2 = await text(`${cell(1, 'spec-pop')}`);
check('a measured shape (L4) says what measured it', pop2.includes('NVIDIA L4') && pop2.includes('监控探针') && pop2.includes('22.5 GB'), pop2);
await aside();
check('a press outside closes it', !(await ev(`!!${q(cell(1, 'spec-pop'))}`)));
await ev(`${q(info(1))}.click(); true`);
await sleep(100);
await ev(`${q(info(1))}.click(); true`);
await sleep(100);
check('the button toggles it', !(await ev(`!!${q(cell(1, 'spec-pop'))}`)));
await ev(`${q(info(1))}.click(); true`);
await sleep(100);
check('with the pop up, the card is raised over the cards below', await ev(`getComputedStyle(${q('#tab-config > [data-part=card]')}).zIndex`) === '15');
await aside();
check('…and not any more once it is closed', (await ev(`getComputedStyle(${q('#tab-config > [data-part=card]')}).zIndex`)) === 'auto');

// ---------- the themed dropdown ----------
const KB = rowBtn(1, 'cand-kind');
await ev(`window.scrollTo(0, 0); true`);
check('a dropdown shows its choice, closed, with aria-haspopup=listbox', await ev(`${q(KB)}.getAttribute('aria-haspopup') === 'listbox' && ${q(KB)}.getAttribute('aria-expanded') === 'false' && ${q(KB)}.textContent === 'GPU'`));
await focusBtn(KB);
await press('ArrowDown');
let d = await dd(KB);
check('ArrowDown opens the list on the chosen entry', d.open && d.expanded === 'true' && d.items.join() === 'GPU,TPU,CPU' && d.active === 0 && d.selected === 0, JSON.stringify(d));
await press('ArrowDown');
d = await dd(KB);
check('ArrowDown goes to the next entry', d.active === 1, JSON.stringify(d));
await press('ArrowDown');
await press('ArrowDown');
d = await dd(KB);
check('…and from the last to the first', d.active === 0, JSON.stringify(d));
await press('ArrowUp');
d = await dd(KB);
check('ArrowUp from the first goes to the last', d.active === 2, JSON.stringify(d));
check('the card of an open list is raised', await ev(`getComputedStyle(${q('#tab-config > [data-part=card]')}).zIndex`) === '15');
await press('Escape');
d = await dd(KB);
check('Escape closes the list, nothing changed, and the focus stays on the button', !d.open && d.expanded === 'false' && d.label === 'GPU' && d.focused && (await cfgRows())[1].kind === 'gpu', JSON.stringify(d));
check('(and Escape does not leave the page or close anything else)', await vis('#tab-config'));
before = await putCount();
await press('ArrowDown');
await press('ArrowDown');
await press('Enter');
d = await dd(KB);
await sleep(400);
check('Enter takes the highlighted entry: closed, the label is TPU, the focus is on the button, one save', !d.open && d.label === 'TPU' && d.focused && (await cfgRows())[1].kind === 'tpu' && (await putCount()) === before + 1, JSON.stringify(d));
await press('Space');
d = await dd(KB);
check('Space opens it (on the chosen entry)', d.open && d.active === 1 && d.selected === 1, JSON.stringify(d));
await press('Tab');
d = await dd(KB);
check('Tab closes it and moves on', !d.open && !d.focused, JSON.stringify(d));
await focusBtn(KB);
await press('Enter');
check('Enter on a closed one opens it', (await dd(KB)).open);
await press('Enter');
check('Enter on the entry that is chosen already closes it without a save', !(await dd(KB)).open && (await putCount()) === before + 1);
await press('ArrowDown');
await aside();
check('a press outside closes it', !(await dd(KB)).open);
await ev(`${q(KB)}.focus(); true`);
await mouse(KB);
d = await dd(KB);
check('a click on the button opens it', d.open && d.focused, JSON.stringify(d));
const li2 = `${cell(1, 'cand-kind')} [data-part=select-list] li:nth-child(3)`;
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(await center(li2)) });
await sleep(150);
d = await dd(KB);
check('the entry under the pointer is the highlighted one', d.active === 2, JSON.stringify(d));
await mouse(KB);
check('a second click on the button closes it', !(await dd(KB)).open);
// another dropdown opening closes this one
await mouse(KB);
await mouse(rowBtn(1, 'cand-acct'));
check('opening another dropdown closes the first', !(await dd(KB)).open && (await dd(rowBtn(1, 'cand-acct'))).open);
await mouse(`${cell(1, 'cand-acct')} [data-part=select-list] li:nth-child(2)`);
await sleep(400);
d = await dd(rowBtn(1, 'cand-acct'));
check('a click on an entry takes it (工作号), closes, and keeps the focus on the button', !d.open && d.label === '工作号' && d.focused && (await cfgRows())[1].account === 'awork1234', JSON.stringify(d));
await give(1, '默认账号');
await sleep(400);
// kind back to GPU for what follows
await choose(KB, { includes: 'GPU' });
await sleep(300);
await choose(rowBtn(1, 'cand-model'), { exact: 'L4' });
await sleep(300);
check('the rows are A100 with high memory and L4, both the default account\'s again', JSON.stringify((await lastPut()).candidates.map((c) => [c.kind, c.model, c.high_mem, c.account])) === JSON.stringify([['gpu', 'A100', true, 'default'], ['gpu', 'L4', false, 'default']]), JSON.stringify(await lastPut()));

// ---------- the number fields and the autosave notes ----------
const INT = '#cfg-interval';
check('the number fields: ids, min and max of the old page', await ev(`JSON.stringify(Array.from(document.querySelectorAll('#tab-config input[type=number]')).map((i) => [i.id, i.min, i.max]))`) === JSON.stringify([['cfg-interval', '30', ''], ['cfg-jitter', '0', ''], ['cfg-max-rounds', '0', ''], ['cfg-timeout', '30', '1800'], ['cfg-retries', '0', '10'], ['cfg-keepalive-interval', '60', '']]));
check('the labels are the old words', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-config input[type=number]')).map((i) => i.closest('label').firstChild.textContent.trim())`)) === JSON.stringify(['每轮间隔（秒，≥30）', '随机抖动（秒，每次额外等待 0～N 秒）', '最大轮数（0 = 不限）', '单次申请超时（秒）', 'CLI 内部重试次数（COLAB_CLI_ASSIGN_RETRIES）', '保活间隔（秒，≥60）']));
check('the values of the settings', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-config input[type=number]')).map((i) => i.value)`)) === JSON.stringify(['45', '30', '0', '300', '0', '300']));
before = await putCount();
await typeInto(INT, '60');
await sleep(200);
let n = await saveNote();
check('typing says 有改动… (dashed) and saves nothing yet', n.text === '有改动…' && n.kind === 'pending' && (await putCount()) === before, JSON.stringify(n));
await sleep(1500);
check('…not even after a long pause (a number is saved when its field is left)', (await putCount()) === before);
await typeInto(INT, '75');
await blur();
await sleep(100);
n = await saveNote();
await sleep(500);
check('leaving the field saves once, with the number as typed last', (await putCount()) === before + 1 && (await lastPut()).interval_secs === 75, String(await putCount()));
n = await saveNote();
check('the note says 已保存 (green, with the tick)', n.text === '已保存' && n.kind === 'ok', JSON.stringify(n));
// a slow save shows 保存中…, a refusal shows why
await ev(`window.__fail = { re: 'PUT /api/config', status: 400, error: '每轮间隔不能小于 30 秒', delay: 700 }; true`);
await typeInto(INT, '10');
await blur();
await sleep(350);
n = await saveNote();
check('while the request runs the note says 保存中…', n.text === '保存中…' && n.kind === 'pending', JSON.stringify(n));
await sleep(700);
n = await saveNote();
check('a refusal: the note says 未保存：why (coral, the whole text in its title), and a toast says it too', n.text === '未保存：每轮间隔不能小于 30 秒' && n.kind === 'error' && n.title === n.text && (await toastText()) === '配置未保存：每轮间隔不能小于 30 秒', JSON.stringify([n, await toastText()]));
check('the typed number stays in the field', (await ev(`${q(INT)}.value`)) === '10');
await ev(`window.__fail = null; true`);
await clearToast();
await typeInto(INT, '90');
await blur();
await sleep(500);
n = await saveNote();
check('the next try saves it, and the note says 已保存 again', n.text === '已保存' && n.kind === 'ok' && (await lastPut()).interval_secs === 90, JSON.stringify(n));
// not a valid number
before = await putCount();
await typeInto(INT, '-5');
await blur();
await sleep(500);
n = await saveNote();
check('a negative number is not sent: 未保存：「每轮间隔（秒，≥30）」不是有效数字', (await putCount()) === before && n.kind === 'error' && n.text === '未保存：「每轮间隔（秒，≥30）」不是有效数字', JSON.stringify(n));
const startsBefore2 = (await reqs(/POST .*\/task\/start/)).length;
await ev(`(document.getElementById('btn-grab-start').click(), true)`);
await sleep(600);
check('开始抢机 with such a field starts nothing (the save is tried first and said why)', (await reqs(/POST .*\/task\/start/)).length === startsBefore2 && !(await ev(`!!document.querySelector('[role=dialog]')`)) && (await saveNote()).kind === 'error');
// the page is left with an invalid field: the browser warns
check('leaving the page with an invalid field is stopped (the browser asks)', await ev(`(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`));
await clearField(INT);
await blur();
await sleep(500);
check('an empty field counts as 0 (as a number input reads it) and the panel gets 0', (await lastPut()).interval_secs === 0);
await typeInto(INT, '120');
await blur();
await sleep(500);
// merged edits: several fields, one request
before = await putCount();
await typeInto('#cfg-jitter', '31');
await typeInto('#cfg-retries', '2');
await typeInto('#cfg-max-rounds', '3');
await blur();
await sleep(600);
const merged = await lastPut();
check('several fields typed, one request carries them all', (await putCount()) === before + 1 && merged.jitter_secs === 31 && merged.cli_assign_retries === 2 && merged.max_rounds === 3 && merged.interval_secs === 120, JSON.stringify([await putCount() - before, merged]));
// the page is left with a typed number: it is sent with the closing page
await typeInto('#cfg-timeout', '777');
check('typing is an edit that waits (有改动…)', (await saveNote()).text === '有改动…');
await ev(`window.dispatchEvent(new Event('beforeunload', { cancelable: true })); true`);
await sleep(600);
const held = await ev(`fetch('/api/config').then((r) => r.json()).then((j) => j.attempt_timeout_secs)`);
check('leaving the page (beforeunload) sends what was typed (keepalive request)', held === 777, String(held));
await blur();
await sleep(500);
// check boxes
before = await putCount();
await ev(`document.getElementById('cfg-regrab').click(); true`);
await sleep(400);
check('a check box saves at once (会话丢失后自动重新抢)', (await putCount()) === before + 1 && (await lastPut()).regrab_on_lost === true && (await ev(`document.getElementById('cfg-regrab').checked`)));
await ev(`document.getElementById('cfg-keepalive-enabled').click(); true`);
await sleep(400);
check('…and 自动保活', (await lastPut()).keepalive_enabled === false);
before = await putCount();
await ev(`document.getElementById('cfg-regrab').click(); document.getElementById('cfg-keepalive-enabled').click(); true`);
await sleep(500);
check('two check boxes within a moment make one request', (await putCount()) === before + 1 && (await lastPut()).regrab_on_lost === false && (await lastPut()).keepalive_enabled === true);
before = await putCount();
await ev(`document.getElementById('cfg-gpu-warm').click(); true`);
await sleep(400);
check('a check box saves at once (空闲时让显卡定时工作)', (await putCount()) === before + 1 && (await lastPut()).gpu_warm === false);
await ev(`document.getElementById('cfg-gpu-warm').click(); true`);
await sleep(400);
check('…and back to the default', (await lastPut()).gpu_warm === true);
await typeInto('#cfg-timeout', '300');
await blur();
await sleep(400);
// the log's own switch is no setting
before = await putCount();
await ev(`document.getElementById('log-autoscroll').click(); true`);
await sleep(500);
check('自动滚动 is no setting: it saves nothing and says nothing in the bar', (await putCount()) === before);
await ev(`document.getElementById('log-autoscroll').click(); true`);
await sleep(200);

// ---------- the blocks follow the events ----------
const push = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then(() => true)`);
const MACH = { name: 'grab-1765341021', label: 'GPU A100（高内存）', url: '', since: Date.now() - 60000, keepalive_active: true };
await push('status', { account: 'default', status: { phase: 'grabbing', grabbing: 1, round: 3, attempts: 5, current_try: 'GPU L4', next_attempt_at: null, started_at: Date.now() - 600000, last_error: null, machines: [MACH] } });
await sleep(300);
bl = await blocks();
check('a status event: 默认账号 grabs, what it tries now (not the countdown), its start', bl[0].line.startsWith('第 3 轮 · 第 5 次尝试 · 正在尝试 GPU L4 · ') && bl[0].line.endsWith('开始') && !bl[0].line.includes('下一轮') && bl[0].phase === '抢机中 · 已持有 1 台 · 保活中', JSON.stringify(bl[0]));
check('and its badge says it grabs', await ev(`${q('#grab-accounts [data-id=default] [data-part=acct-phase]')}.dataset.phase === 'grabbing'`));
check('开始抢机 is off while all accounts with rows grab, 停止抢机 on', await ev(`document.getElementById('btn-grab-start').disabled && !document.getElementById('btn-grab-stop').disabled`));
await ev(`(document.getElementById('btn-grab-stop').click(), true)`);
await until(`!!document.querySelector('[role=dialog]')`);
const stopAsk = await ev(`document.querySelector('[role=dialog]').textContent`);
check('停止抢机 with an attempt running asks first: stopping interrupts it', stopAsk.includes('有申请正在进行，停止会中断它') && stopAsk.includes('确定停止？'), stopAsk);
const stops0 = (await reqs(/POST .*\/task\/stop$/)).length;
await ev(`Array.from(document.querySelectorAll('[role=dialog] button')).find((x) => x.textContent === '取消').click(); true`);
await sleep(300);
check('取消 stops nothing', (await reqs(/POST .*\/task\/stop$/)).length === stops0 && !(await ev(`!!document.querySelector('[role=dialog]')`)));
await push('status', { account: 'default', status: { phase: 'holding', grabbing: 0, round: 3, attempts: 5, current_try: null, next_attempt_at: null, last_error: 'GPU L4：Failed to assign runtime (HTTP 503)', machines: [MACH, { ...MACH, name: 'm2', keepalive_active: false }] } });
await sleep(300);
bl = await blocks();
const errLine = await ev(`${q('#grab-accounts [data-id=default] [data-part=grab-line]')}.className.includes('text-error-text')`);
check('a grab that is over with an error: the error alone, in red; the badge says what it holds', bl[0].line === '最近错误：GPU L4：Failed to assign runtime (HTTP 503)' && errLine && bl[0].phase === '已持有 2 台机器 · 1 台保活中', JSON.stringify(bl[0]));
await push('status', { account: 'default', status: { phase: 'idle', grabbing: 0, machines: [] } });
await sleep(300);
bl = await blocks();
check('idle: nothing on the grab line (hidden), 空闲, no error text', bl[0].line === '' && bl[0].phase === '空闲' && (await ev(`${q('#grab-accounts [data-id=default] [data-part=grab-line]')}.hidden`)), JSON.stringify(bl[0]));
check('an idle account with rows can start, so 开始抢机 is on', (await buttons()).start && !(await buttons()).stop);
await push('usage', { account: 'default', usage: { ok: true, balance: 100, rate: 0, active: 0, updated_at: Date.now() } });
await sleep(300);
check('a usage event: balance without consumption', (await blocks())[0].cu === '余额 100 CU · 每小时消耗 0 · 未在消耗 · 活动中的机器 0 台', (await blocks())[0].cu);
await push('usage', { account: 'default', usage: { ok: false, auth_required: false, error: '查询超时' } });
await sleep(300);
check('a failed query: its reason, in red', (await blocks())[0].cu === '余额查询失败：查询超时' && (await ev(`${q('#grab-accounts [data-id=default] [data-part=grab-cu]')}.className.includes('text-error-text')`)));
check('an account that is not logged in is told to log in (工作号, the mock)', (await blocks())[1].cu === '未登录：点「登录与凭证」登录这个账号');
await push('usage', { account: 'default', usage: { ok: true, balance: 2114.18, rate: 12.35, active: 1, updated_at: Date.now() } });
await sleep(300);
check('and back to the balance (not in red)', (await blocks())[0].cu.startsWith('余额 2,114.18 CU · 每小时消耗 12.35 · 按当前消耗可用约 ') && !(await ev(`${q('#grab-accounts [data-id=default] [data-part=grab-cu]')}.className.includes('text-error-text')`)));
// a refusal of start says why
await ev(`window.__fail = { re: 'POST .*task/start', status: 409, error: '这个账号已经在抢机了' }; true`);
await clearToast();
await ev(`(document.getElementById('btn-grab-start').click(), true)`);
await sleep(600);
check('a start the panel refuses: a toast names the account and says why', (await toastText()) === '没有开始：「默认账号」：这个账号已经在抢机了', await toastText());
await ev(`window.__fail = null; true`);
await clearToast();
// accounts changed in another browser
await push('accounts', [{ id: 'default', name: '主号', auth_mode: 'oauth2', is_default: true }, { id: 'awork1234', name: '工作号', auth_mode: 'adc', is_default: false }]);
await sleep(300);
check('an accounts event: the blocks and the rows take the new name', JSON.stringify((await blocks()).map((x) => x.name)) === JSON.stringify(['主号', '工作号']) && (await rowAccounts())[0] === '主号', JSON.stringify([await blocks(), await rowAccounts()]));
await push('accounts', [{ id: 'default', name: '默认账号', auth_mode: 'oauth2', is_default: true }, { id: 'awork1234', name: '工作号', auth_mode: 'adc', is_default: false }]);
await sleep(300);

// ---------- the live log ----------
const logLines = () => ev(`Array.from(document.querySelectorAll('#log-box > [data-part=log-line]')).map((l) => ({ level: l.dataset.level, time: l.querySelector('[data-part=log-time]').textContent, acc: (l.querySelector('[data-part=log-account]') || {}).textContent || '', msg: l.querySelector('[data-part=log-msg]').textContent }))`);
const logPush = (id, level, msg, account) => push('log', { id, ts: Date.now(), level, msg, account });
const atEnd = () => ev(`(() => { const e = document.getElementById('log-box'); return e.scrollHeight - e.scrollTop - e.clientHeight <= 2; })()`);
const ll0 = await logLines();
check('the log: lines with their time, the account (there are two) and the words; levels in their own marks', ll0.length === 14 && ll0.every((l) => /^\d\d:\d\d:\d\d$/.test(l.time)) && ll0[1].acc === '默认账号' && ll0[0].acc === '' && ll0[4].level === 'success' && ll0[2].level === 'warn' && ll0[0].msg.startsWith('Perch 启动'), JSON.stringify(ll0.slice(0, 5)));
check('the box is scrolled to its end (自动滚动 is on)', await atEnd());
const lvl = await ev(`(() => { const c = (l) => getComputedStyle(document.querySelectorAll('#log-box > [data-part=log-line]')[l]).backgroundColor; return [c(0), c(2), c(4)]; })()`);
check('a warning has a wash behind it, a success is mint, an info line has none', lvl[0] === 'rgba(0, 0, 0, 0)' && lvl[1] !== 'rgba(0, 0, 0, 0)' && lvl[2] === 'rgb(29, 209, 161)', JSON.stringify(lvl));
for (let i = 0; i < 30; i++) await logPush(100 + i, i % 7 === 0 ? 'error' : i % 5 === 0 ? 'warn' : 'info', `第 ${i} 条日志：这一行很长，用来把日志框撑出滚动条，让自动滚动有东西可跟`, i % 2 ? 'awork1234' : 'default');
await sleep(500);
const ll1 = await logLines();
check('lines of the stream come at the end, in order', ll1.length === 44 && ll1[14].msg.startsWith('第 0 条') && ll1.at(-1).msg.startsWith('第 29 条') && ll1[14].level === 'error' && ll1[14].acc === '默认账号' && ll1[15].acc === '工作号', JSON.stringify([ll1.length, ll1.at(-1)]));
check('with 自动滚动 on the box follows the newest line', await atEnd());
await logPush(129, 'info', '同一个 id 再来一次');
await sleep(200);
check('a line that comes twice (same id) is shown once', (await logLines()).length === 44);
await ev(`document.getElementById('log-autoscroll').click(); document.getElementById('log-box').scrollTop = 0; true`);
await logPush(130, 'success', '抢到了');
await sleep(300);
check('with 自动滚动 off the box stays where it is', (await ev(`document.getElementById('log-box').scrollTop`)) === 0 && (await logLines()).length === 45 && (await logLines()).at(-1).level === 'success');
await ev(`document.getElementById('log-autoscroll').click(); true`);
await logPush(131, 'info', '再来一条');
await sleep(300);
check('switched on again, the next line takes the box to its end', await atEnd());
await ev(`document.getElementById('btn-clear-log').click(); true`);
await sleep(200);
check('清屏 empties the box', (await logLines()).length === 0);
await logPush(130, 'info', '清屏之前的 id，不会再出现');
await logPush(132, 'warn', '清屏之后的新行');
await sleep(300);
const ll2 = await logLines();
check('after 清屏 only newer lines show (an id that was shown is not shown again)', ll2.length === 1 && ll2[0].msg === '清屏之后的新行' && ll2[0].level === 'warn', JSON.stringify(ll2));
// a restarted server: ids start over, the log is read again
await push('hello', { version: 'x', boot: 'otherboot' });
await until(`${CG}.boot === 'otherboot'`, 5000);
await until(`document.querySelectorAll('#log-box > [data-part=log-line]').length === 14`, 5000);
const ll3 = await logLines();
check('a hello with another boot (the server restarted): the log is read again from the start', ll3.length === 14 && ll3[0].msg.startsWith('Perch 启动'), JSON.stringify(ll3.length));
await logPush(15, 'info', '重启之后的第一行');
await sleep(300);
check('and its new lines (ids from the start) come in', (await logLines()).length === 15);
await push('hello', { version: 'x', boot: 'otherboot' });
await sleep(500);
check('a hello with the same boot keeps the lines', (await logLines()).length === 15);
await push('hello', { version: 'x', boot: 'mockboot' });
await sleep(500);

// ---------- the table's other states ----------
await ev(`document.querySelector('nav.tabs button[data-tab=config]').click(); window.scrollTo(0, 0); true`);
// delete every row
while ((await rows()) > 0) {
  await ev(`document.querySelector('#cand-list [data-part=cand-ops] button:last-child').click(); true`);
  await sleep(300);
}
check('no rows: the table says so and the buttons say there is nothing to start', (await text('#cand-list')) === '还没有候选机型，点右上角「添加」' && !(await buttons()).start && (await blocks()).every((x) => x.none), JSON.stringify([await text('#cand-list'), await buttons()]));
check('…and saved as an empty list', JSON.stringify((await lastPut()).candidates) === '[]');
await shot(join(out, 'grab-empty.png'));
await ev(`document.getElementById('btn-add-cand').click(); true`);
await sleep(400);
rws = await cfgRows();
check('+ 添加 from nothing: a GPU of the first model (T4) for the default account', rws.length === 1 && rws[0].kind === 'gpu' && rws[0].model === 'T4' && rws[0].high_mem === false && rws[0].enabled === true && rws[0].account === 'default', JSON.stringify(rws));
check('one row: neither ↑ nor ↓ can be used, ✕ can', await ev(`Array.from(document.querySelectorAll('#cand-list [data-part=cand-ops] button')).map((x) => x.disabled).join() === 'true,true,false'`));
check('…and 默认账号 grabs it, 开始抢机 is on', (await blocks())[0].plan === '会抢：GPU T4' && (await buttons()).start);
await ev(`document.getElementById('btn-add-cand').click(); true`);
await sleep(300);
await choose(rowBtn(0, 'cand-model'), { exact: 'A100 · 高内存' });
await sleep(300);
await choose(rowBtn(1, 'cand-model'), { exact: 'L4' });
await sleep(300);
check('the rows are as the mock had them again (A100 with high memory, L4)', JSON.stringify((await cfgRows()).map((c) => [c.model, c.high_mem])) === JSON.stringify([['A100', true], ['L4', false]]), JSON.stringify(await cfgRows()));

if (phone) {
  check('phone: the table is a block per row, its header is hidden', await ev(`getComputedStyle(${q('[data-part=cand-table] thead')}).display === 'none' && getComputedStyle(${q('#cand-list tr')}).display === 'grid'`));
  check('phone: a row carries 启用 as words beside its box (clicking them toggles it)', await ev(`(() => { const l = ${q(cell(0, 'cand-en-label'))}; return l.getClientRects().length > 0 && l.textContent === '启用'; })()`));
  const was = (await cfgRows())[0].enabled;
  await ev(`${q(cell(0, 'cand-en-label'))}.click(); true`);
  await sleep(400);
  check('…the label toggles it and it is saved', (await cfgRows())[0].enabled === !was && (await lastPut()).candidates[0].enabled === !was);
  await ev(`${q(cell(0, 'cand-en-label'))}.click(); true`);
  await sleep(400);
  await ev(`${q(info(0))}.click(); true`);
  await sleep(200);
  const pr = await ev(`(() => { const r = ${q(cell(0, 'spec-pop'))}.getBoundingClientRect(); return [r.left, r.right, window.innerWidth]; })()`);
  check('phone: the popover stays inside the window', pr[0] >= 0 && pr[1] <= pr[2], JSON.stringify(pr));
  await shot(join(out, 'grab-pop-phone.png'));
  await aside();
  const over2 = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: still no sideways overflow', over2 <= 1, String(over2));
} else {
  check('desktop: the table is a table, its header shows', await ev(`getComputedStyle(${q('[data-part=cand-table] thead')}).display !== 'none' && getComputedStyle(${q('#cand-list tr')}).display === 'table-row'`));
  check('desktop: the 启用 words beside the box are not shown', !(await vis(cell(0, 'cand-en-label'))));
}
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
process.exit(summary() ? 0 : 1);
