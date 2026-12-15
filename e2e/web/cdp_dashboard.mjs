// The 状态 tab of the React front end (web/src/pages/dashboard), first part: the 账号 card and the 持有的机器 card. Part one is what
// the old checks said about them, assertion for assertion: e2e/cdp_overview.mjs (the account blocks, the held machines with their
// 插件 line), e2e/cdp_deployflow.mjs (a 部署插件 button on every machine, the plugins' states, the dialog it opens, 实际占用 from the
// probe, and that it follows a new sample), e2e/cdp_grab.mjs (each account has 登录与凭证 only, and a word on where grabbing starts), and
// e2e/cdp_flow.mjs (an agent that goes away: the 插件 line says 连接中断). Part two is what they did not say: every state of the two
// cards (loading, nothing, one account, several; each phase, the grab line and its error; the balance reading, failed, not logged in;
// the interval's options, its saving and a failed one; 刷新余额 with one failing; 添加账号; each keep-alive state, no link, the clock
// that moves; 部署插件 / 释放机器 / 停止保活 / 仅从面板移除 with their questions, their busy state and a failure; every state of a machine's
// plugins; the memory that follows the probe and goes when the probe is silent), the events, that nothing polls, and a phone.
// NOT here (the batches after this one): 机器监控 (a placeholder card stands in its place: only its words are checked) and the 历史趋势 dialog.
// The mock does not push a `status` event after a keep-alive switch or a release of a machine it lacks, and has no failing release: the
// check plays the panel's `status` event itself (from what GET /api/status says) and makes requests fail with window.__fail.
// usage: node web/cdp_dashboard.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh; it needs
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
const { send, shot, fullShot } = b;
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
const blk = (key) => `document.querySelector('[data-part=held-item][data-key="${key}"]')`;
const part = (root, name) => `${root}.querySelector('[data-part=${name}]')`;
const acct = (id) => `document.querySelector('[data-part=acct-item][data-id="${id}"]')`;
const text = (expr) => ev(`${expr}.textContent`);
const hiddenOf = (expr) => ev(`${expr}.hidden`);
const click = (sel) => ev(`(${q(sel)}.click(), true)`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const emit = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then(() => true)`);
const top = `Array.from(document.querySelectorAll('[role=dialog]')).pop()`;
const dialogs = () => ev(`document.querySelectorAll('[role=dialog]').length`);
const confirmOk = () => ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
const confirmCancel = () => ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`);
const modalMsg = () => ev(`${top}.querySelector('[data-part=modal-msg]').textContent`);
/** The button of a block with these words. */
const btnOf = (root, label) => `Array.from(${root}.querySelectorAll('button')).find((x) => x.textContent === ${js(label)})`;
/** Open a themed dropdown (by its button) and take its entry. */
async function choose(btnSel, label) {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await sleep(100);
  const ok = await ev(`(() => { const w = ${q(btnSel)}.closest('[data-part=select]'); const li = Array.from(w.querySelectorAll('[data-part=select-list] li')).find((x) => x.textContent.replace(/^✓ /, '') === ${js(label)});
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await sleep(100);
  return ok;
}
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 0, `overflow ${o}px`);
};
/** The status of an account as the page holds it; and a `status` event from it with these changes. */
const statusOf = async (id) => JSON.parse(await ev(`JSON.stringify(${CG}.statuses[${js(id)}])`));
const putStatus = async (id, patch) => { const cur = await statusOf(id); const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch }; await emit('status', { account: id, status: next }); return next; };
/** What the panel would say once it knows the state of the mock (the mock changes it but pushes nothing after a keep-alive switch). */
const syncStatus = async (id) => { const all = await ev(`fetch('/api/status').then((r) => r.json())`); const e = all.accounts.find((x) => x.account === id); await emit('status', { account: id, status: e.status }); };
const factsOf = (key) => ev(`(() => { const r = ${blk(key)}; const t = (n) => r.querySelector('[data-part=' + n + ']').textContent; return { since: t('held-since'), got: t('held-got'), gotTitle: r.querySelector('[data-part=held-got]').title, keepalive: t('held-keepalive'), fail: t('held-fail'), last: t('held-last'), next: t('held-next') }; })()`);
const instLine = (key) => ev(`Array.from(${blk(key)}.querySelectorAll('[data-part=held-inst]')).map((r) => r.firstElementChild.firstElementChild.textContent)`);

async function open(hash = '#dashboard') {
  await send('Page.navigate', { url: `${BASE}/${hash}` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines && ${CG}.probeLoaded && ${CG}.statusLoaded && ${CG}.usageLoaded && document.querySelectorAll('[data-part=held-item]').length === 3 && document.querySelectorAll('[data-part=acct-item]').length === 2`, 25000);
  await sleep(500);
}
await open();
// a request that is answered late (the real answer, after `ms`): window.__slow = { re, ms }
await ev(`(() => { const f = window.fetch; window.__slow = null; window.fetch = (u, o) => { const s = window.__slow; if (s && new RegExp(s.re).test(((o && o.method) || 'GET') + ' ' + String(u))) return new Promise((r) => setTimeout(r, s.ms)).then(() => f(u, o)); return f(u, o); }; return true; })()`);

// ====================================================================================================================
// the account blocks (old e2e/cdp_overview.mjs)
// ====================================================================================================================
check('no account bar', !(await ev(`!!document.querySelector('.account-bar')`)));
const accts = await ev(`Array.from(document.querySelectorAll('[data-part=acct-item]')).map((el) => [el.querySelector('[data-part=acct-name]').textContent, el.querySelector('[data-part=acct-phase]').textContent, Array.from(el.querySelectorAll('[data-part=acct-buttons] button')).map((x) => x.textContent).join('|'), '', '', el.querySelector('[data-part=acct-cu]').textContent, el.querySelector('[data-part=acct-grab]').hidden ? '' : el.querySelector('[data-part=acct-grab]').textContent])`);
check('two account blocks', accts.length === 2, JSON.stringify(accts));
check('the blocks start and stop nothing (that is on 抢机): only 登录与凭证', accts.length === 2 && accts.every((a) => a[2] === '登录与凭证'), JSON.stringify(accts.map((a) => a[2])));
check('second (grabbing): its grab line', accts[1] && accts[1][6].includes('第 6 轮'), JSON.stringify(accts[1]));
check('状态 has no log card any more (it is on 抢机)', !(await ev(`!!document.querySelector('#tab-dashboard #log-box')`)) && (await ev(`!!document.querySelector('#tab-config #log-box')`)));
check('compute units in the blocks', accts[0] && accts[0][5].includes('余额 2,114.18') && accts[1][5].includes('未登录'), accts.map((a) => a[5]).join(' | '));
check('the first block: 默认账号, holding two machines, kept alive; the second 工作号, grabbing', accts[0][0] === '默认账号' && accts[0][1] === '已持有 2 台机器 · 保活中' && accts[1][0] === '工作号' && accts[1][1] === '抢机中 · 已持有 1 台 · 保活中', JSON.stringify(accts.map((a) => [a[0], a[1]])));
const held = await ev(`Array.from(document.querySelectorAll('[data-part=held-item]')).map((el) => [el.dataset.key, el.querySelector('[data-part=held-acc]').textContent, Array.from(el.querySelectorAll('[data-part=held-inst]')).map((s) => s.firstElementChild.firstElementChild.textContent).join('|') || el.querySelector('[data-part=held-plugins]').textContent])`);
check('three machines of both accounts, tagged', held.length === 3 && held.every((h) => h[1]), JSON.stringify(held));
check('held machines: a 插件 line each (running, failed, none, deploying)',
  held[0][2] === 'MOSS 生图 运行中|语音实验 失败' && held[1][2] === '未部署' && held[2][2] === 'MOSS 生图 部署中', JSON.stringify(held.map((h) => h[2])));
check('the cards: 账号, 持有的机器, and the placeholder of 机器监控 (the last one only says it is not moved)', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-dashboard > [data-part=card], #tab-dashboard > [data-part=monitor-card]')).map((c) => c.querySelector('h2').textContent)`)) === JSON.stringify(['账号', '持有的机器', '机器监控'])
  && (await text(q('[data-part=monitor-card]'))).includes('机器监控还没有迁移') && (await ev(`document.querySelector('[data-part=monitor-card]').classList.contains('monitor-card')`)));
await fullShot(join(out, 'dashboard.png'));

// ====================================================================================================================
// the held machines (old e2e/cdp_deployflow.mjs)
// ====================================================================================================================
check('no notice for the machines held at load', (await ev(`document.querySelectorAll('[data-part=grab-notice]').length`)) === 0);
const btns = await ev(`Array.from(document.querySelectorAll('[data-part=held-item]')).map((el) => { const b = el.querySelector('[data-part=held-deploy]'); return [el.dataset.key, b && b.textContent]; })`);
check('every held machine has 部署插件', btns.length === 3 && btns.every((x) => x[1] === '部署插件'), JSON.stringify(btns));
const a100 = await ev(`(() => { const el = ${blk(A100)}; return { text: el.querySelector('[data-part=held-plugins]').textContent, err: (el.querySelector('[data-part=held-inst-error]') || {}).textContent || '', open: Array.from(el.querySelectorAll('[data-part=held-plugins] button')).map((x) => x.textContent), vram: el.querySelector('[data-part=held-vram]').hidden ? '' : el.querySelector('[data-part=held-vram]').textContent }; })()`);
check('A100: MOSS 生图 运行中 with 打开界面, 语音实验 失败 with the last error line', a100.text.includes('MOSS 生图 运行中') && a100.open.join() === '打开界面'
  && a100.err.startsWith('部署失败：RuntimeError: CUDA out of memory') && !a100.err.includes('Traceback'), JSON.stringify(a100));
check('A100: 实际占用 from the probe', /^实际占用 \d+(\.\d)? \/ \d+(\.\d)? GB$/.test(a100.vram), a100.vram);
const t4 = await ev(`(() => { const el = ${blk(T4)}; return { text: el.querySelector('[data-part=held-plugins]').textContent, meter: el.querySelector('[data-part=held-inst-meter] [data-part=meter-fill]').style.width, vramHidden: el.querySelector('[data-part=held-vram]').hidden }; })()`);
check('T4: MOSS 生图 部署中 with step and progress', t4.text.includes('MOSS 生图 部署中') && t4.text.includes('下载模型') && t4.text.includes('62%') && t4.meter === '62.4%', JSON.stringify(t4));
check('T4: no probe, no memory line', t4.vramHidden);
const g4s = await text(part(blk(G4), 'held-plugins'));
check('G4: 未部署', g4s === '未部署', g4s);
await click(`[data-part=held-item][data-key="${G4}"] [data-part=held-deploy]`);
check('状态 部署插件 opens the deploy dialog of that machine', await until(`document.querySelector('[role=dialog] h2') && document.querySelector('[role=dialog] h2').textContent.includes('grab-1765344444')`));
const rows0 = await ev(`Array.from(document.querySelectorAll('[role=dialog] [data-part=pd-row]')).map((r) => [r.querySelector('[data-part=pd-name]').textContent, r.querySelector('input').checked])`);
check('dialog: the same one as the 插件 page (both plugins listed)', rows0.length === 2, JSON.stringify(rows0));
check('while the dialog is open, that machine\'s 部署插件 is switched off (it waits for the dialog)', await ev(`${part(blk(G4), 'held-deploy')}.disabled && !${part(blk(A100), 'held-deploy')}.disabled`));
await confirmCancel();
await sleep(300);
check('closed: the button is back', (await dialogs()) === 0 && (await ev(`!${part(blk(G4), 'held-deploy')}.disabled`)));
await noOverflow('状态');
if (phone) {
  const lay = await ev(`(() => { const r = (el) => el.getBoundingClientRect(); const it = ${blk(A100)}; const url = it.querySelector('[data-part=held-url]'); const name = it.querySelector('[data-part=held-label]'); return { vw: innerWidth, card: r(document.querySelector('.acct-card')).right, url: [r(url).left, r(url).right, r(url).top], label: [r(name).left, r(name).top], btns: Array.from(it.querySelectorAll('button')).filter((b) => !b.closest('[data-part=held-plugins]')).map((b) => r(b).right <= innerWidth) }; })()`);
  check('phone: the cards and the buttons stay in the window, the link wraps under the model and follows the name (no auto margin to the right edge)', lay.card <= lay.vw && lay.btns.every(Boolean) && lay.url[1] <= lay.vw && lay.url[2] > lay.label[1] && lay.url[1] < lay.vw * 0.6, JSON.stringify(lay));
  await shot(join(out, 'phone-top.png'));
}

// ---------- nothing polls ----------
const reqs0 = await ev(`window.__reqs.length`);
await sleep(2500);
const polled = await ev(`window.__reqs.slice(${reqs0}).map((r) => r[1] + ' ' + r[0])`);
check('nothing asks the panel on its own while the page stays open (the clocks only move the words)', polled.length === 0, JSON.stringify(polled));


// ====================================================================================================================
// 状态 in old e2e/cdp_grab.mjs: each account has 登录与凭证 only, and a word on where grabbing starts
// ====================================================================================================================
const dash = await ev(`Array.from(document.querySelectorAll('[data-part=acct-item]')).map((x) => Array.from(x.querySelectorAll('button')).map((y) => y.textContent).join('|'))`);
check('状态: each account 登录与凭证 only, and a word on where grabbing starts', dash.length === 2 && dash.every((x) => x === '登录与凭证') && (await text(q('.acct-card'))).includes('「抢机」页') && (await text(q('.acct-card'))).includes('开始和停止抢机在「抢机」页。所有账号共用那里的候选机型和重试设置；每个账号各自抢机，消耗自己的计算单元。'), JSON.stringify(dash));

// ====================================================================================================================
// the live memory (old e2e/cdp_deployflow.mjs)
// ====================================================================================================================
const sampleOf = (ts, used) => ({ account: 'default', session: 'grab-1765341021', sample: { session: 'grab-1765341021', ts, cpu: 40, cores: 12, load1: 4, mem_used: 1e10, mem_total: 8e10, disk_used: 1e10, disk_total: 2e11, gpus: [{ index: 0, name: 'A100', util: 90, mem_used: used, mem_total: 40960, temp: 60, power: 300 }] } });
await emit('probe', sampleOf(Date.now(), 39000));
check('the 状态 page follows a new probe sample', await until(`${part(blk(A100), 'held-vram')}.textContent === '实际占用 38.1 / 40 GB'`));
check('the 显存 line has its title and its label', (await ev(`${part(blk(A100), 'held-vram')}.title`)) === '监控探针测得的显存占用' && (await text(part(blk(A100), 'held-vram-dt'))) === '显存');

// ====================================================================================================================
// the agent goes away (old e2e/cdp_flow.mjs)
// ====================================================================================================================
await emit('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: false, installing: false, version: 'a1b2c3d4e5f6', outdated: false } });
check('agent gone (event): the 状态 page says the connection is down, in red, with no 打开界面', await until(`${blk(A100)}.querySelector('[data-part=held-inst]').firstElementChild.firstElementChild.textContent === 'MOSS 生图 连接中断'`)
  && await ev(`${blk(A100)}.querySelector('[data-part=held-inst]').firstElementChild.firstElementChild.className.includes('text-error-text') && !${blk(A100)}.querySelector('[data-part=held-inst]').querySelector('button')`));
await emit('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: true, installing: false, version: 'a1b2c3d4e5f6', outdated: false } });
check('agent back (event): running again, with its button', await until(`${blk(A100)}.querySelector('[data-part=held-inst]').firstElementChild.firstElementChild.textContent === 'MOSS 生图 运行中' && !!${blk(A100)}.querySelector('[data-part=held-inst] button')`));

// ====================================================================================================================
// Part two: the account blocks, every state
// ====================================================================================================================
const phaseOf = (id) => text(part(acct(id), 'acct-phase'));
const grabOf = (id) => ev(`(() => { const g = ${part(acct(id), 'acct-grab')}; return g.hidden ? '' : g.textContent; })()`);
check('the badge is the phase\'s: holding is mint, grabbing is blue, the account name is its own', await ev(`(() => { const a = ${part(acct('default'), 'acct-phase')}; const g = ${part(acct('awork1234'), 'acct-phase')}; return a.dataset.phase === 'holding' && a.className.includes('bg-mint') && g.dataset.phase === 'grabbing' && g.className.includes('bg-blue'); })()`));
check('each block is a group named by the account', await ev(`Array.from(document.querySelectorAll('[data-part=acct-item]')).map((x) => x.getAttribute('role') + ':' + x.getAttribute('aria-label')).join('|')`) === 'group:默认账号|group:工作号');
check('the grabbing account says the round, the next one in a countdown, and when it began; its last error is in the line', /^第 6 轮 · 第 12 次尝试 · 下一轮 (\d+ 分 )?\d+ 秒 后 · (今天 )?\d\d:\d\d开始 · 最近错误：TPU v6e1：Failed to assign runtime \(HTTP 503\)$/.test(await grabOf('awork1234')), await grabOf('awork1234'));
check('the holding account has no grab line (hidden)', (await hiddenOf(part(acct('default'), 'acct-grab'))) && !(await ev(`${part(acct('default'), 'acct-grab')}.className.includes('text-error-text')`)));
check('the grab line of a grab that is on is not red, the balance error is', !(await ev(`${part(acct('awork1234'), 'acct-grab')}.className.includes('text-error-text')`)) && (await ev(`${part(acct('awork1234'), 'acct-cu')}.className.includes('text-error-text')`)) && !(await ev(`${part(acct('default'), 'acct-cu')}.className.includes('text-error-text')`)));
// the countdown moves
const cd1 = await grabOf('awork1234');
await sleep(2300);
const cd2 = await grabOf('awork1234');
check('the countdown to the next round moves with the clock', cd1 !== cd2 && /下一轮/.test(cd2), `${cd1} -> ${cd2}`);

// phases by events
await putStatus('awork1234', { phase: 'grabbing', grabbing: 1, current_try: 'GPU H100', next_attempt_at: null, last_error: null });
check('trying now: the line says what is tried', await until(`${part(acct('awork1234'), 'acct-grab')}.textContent.includes('正在尝试 GPU H100') && !${part(acct('awork1234'), 'acct-grab')}.textContent.includes('下一轮')`));
await putStatus('awork1234', { phase: 'idle', grabbing: 0, current_try: null, next_attempt_at: null, last_error: '第 7 轮失败（测试）', machines: [] });
check('idle with an error left: 空闲, the error line is red', await until(`${part(acct('awork1234'), 'acct-phase')}.textContent === '空闲' && ${part(acct('awork1234'), 'acct-grab')}.textContent === '最近错误：第 7 轮失败（测试）'`) && await ev(`${part(acct('awork1234'), 'acct-grab')}.className.includes('text-error-text') && !${part(acct('awork1234'), 'acct-grab')}.hidden && ${part(acct('awork1234'), 'acct-phase')}.dataset.phase === 'idle'`));
check('and its machine is gone from 持有的机器 at once', (await ev(`document.querySelectorAll('[data-part=held-item]').length`)) === 2 && !(await ev(`!!${blk(T4)}`)));
await putStatus('awork1234', { last_error: null });
check('no error, not grabbing: nothing under the name', await until(`${part(acct('awork1234'), 'acct-grab')}.hidden`));
await putStatus('awork1234', { phase: 'idle', machines: [], grabbing: 0 });
// the machine of the second account comes back
await putStatus('awork1234', { phase: 'grabbing', grabbing: 1, round: 6, attempts: 12, next_attempt_at: Date.now() + 95000, last_error: null, machines: [{ name: 'grab-1765362222', label: 'GPU T4（高内存）', url: 'https://colab.research.google.com/tun/m/gpu-t4-s-1a2b3c', since: Date.now() - 33 * 60000, last_keepalive: Date.now() - 120000, keepalive_failures: 0, keepalive_active: true, next_keepalive_at: Date.now() + 180000 }] });
check('a machine that turns up in the status is drawn (in its place, after the first account\'s)', await until(`document.querySelectorAll('[data-part=held-item]').length === 3 && ${blk(T4)} === document.querySelectorAll('[data-part=held-item]')[2]`));

// the balance, every reading
await emit('usage', { account: 'default', usage: { ok: true, balance: 3, rate: 0, active: 0, auth_required: false, error: null, updated_at: Date.now() } });
check('a usage event: a rate of 0 says 未在消耗', await until(`${part(acct('default'), 'acct-cu')}.textContent === '余额 3 CU · 每小时消耗 0 · 未在消耗 · 活动中的机器 0 台'`), await text(part(acct('default'), 'acct-cu')));
await emit('usage', { account: 'default', usage: { ok: true, balance: 100, rate: 10, active: 2, updated_at: Date.now() } });
check('with a rate: what the balance lasts', await until(`${part(acct('default'), 'acct-cu')}.textContent === '余额 100 CU · 每小时消耗 10 · 按当前消耗可用约 10 小时 · 活动中的机器 2 台'`), await text(part(acct('default'), 'acct-cu')));
await emit('usage', { account: 'default', usage: { ok: true, balance: 100, updated_at: Date.now() } });
check('no rate known: 未在消耗 and no machine count', await until(`${part(acct('default'), 'acct-cu')}.textContent === '余额 100 CU · 未在消耗'`));
await emit('usage', { account: 'default', usage: { ok: false, balance: null, auth_required: false, error: '查询超时（测试）', updated_at: Date.now() } });
check('a failed query says why, in red', await until(`${part(acct('default'), 'acct-cu')}.textContent === '余额查询失败：查询超时（测试）'`) && await ev(`${part(acct('default'), 'acct-cu')}.className.includes('text-error-text')`));
await emit('usage', { account: 'default', usage: { ok: false, balance: null, auth_required: true, error: null, updated_at: Date.now() } });
check('a login that is missing says where to log in', await until(`${part(acct('default'), 'acct-cu')}.textContent === '未登录：点「登录与凭证」登录这个账号'`));
await emit('usage', { account: 'default', usage: { ok: true, balance: 2114.18, rate: 12.35, active: 1, updated_at: Date.now() } });
await until(`${part(acct('default'), 'acct-cu')}.textContent.includes('余额 2,114.18')`);

// the loading states, drawn from the store
await ev(`window.__cg.store.setState({ statusLoaded: false, usageLoaded: false, usage: {} }); true`);
await sleep(150);
check('before the first answers: 加载中… on the badges, in the balance line and for the machines', await ev(`Array.from(document.querySelectorAll('[data-part=acct-phase]')).every((x) => x.textContent === '加载中…') && Array.from(document.querySelectorAll('[data-part=acct-cu]')).every((x) => x.textContent === '余额：加载中…') && document.getElementById('u-meta').textContent === '-'`));
await ev(`window.__cg.store.setState({ statusLoaded: true, usageLoaded: true }); true`);
await sleep(150);
check('the answers are in but no balance was queried yet: waiting for the first query (or off)', await ev(`Array.from(document.querySelectorAll('[data-part=acct-cu]')).every((x) => x.textContent === '余额：等待第一次查询…') && document.getElementById('u-meta').textContent === '每 5 分钟自动刷新'`));
await ev(`window.__cg.store.setState({ usageInterval: 0 }); true`);
await sleep(150);
check('with the refresh off: the line says to press 刷新余额', await ev(`Array.from(document.querySelectorAll('[data-part=acct-cu]')).every((x) => x.textContent === '余额：自动刷新已关闭，点「刷新余额」查询') && document.getElementById('u-meta').textContent === '自动刷新已关闭'`));
await ev(`window.__cg.store.setState({ usageInterval: 5 }); true`);
// the real values again from the panel
await ev(`fetch('/api/usage').then((r) => r.json()).then((d) => { const usage = {}; d.accounts.forEach((e) => { if (e.usage) usage[e.account] = e.usage; }); window.__cg.store.setState({ usage }); return true; })`);
await until(`${part(acct('default'), 'acct-cu')}.textContent.includes('余额 2,114.18')`);

// ====================================================================================================================
// the interval of the automatic balance query
// ====================================================================================================================
const optionTexts = async () => {
  await ev(`document.getElementById('usage-interval').click(); true`);
  await sleep(100);
  const t = await ev(`Array.from(document.getElementById('usage-interval').closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).map((x) => x.textContent.replace(/^✓ /, ''))`);
  await ev(`document.getElementById('usage-interval').click(); true`);
  await sleep(100);
  return t;
};
check('the interval: its label and its five entries; the panel\'s value (5) is the one shown', (await text(`document.getElementById('usage-interval').closest('[data-part=inline-select]')`)).startsWith('余额自动刷新') && JSON.stringify(await optionTexts()) === JSON.stringify(['关闭', '每 1 分钟', '每 5 分钟', '每 10 分钟', '每 30 分钟']) && (await ev(`document.querySelector('#usage-interval [data-part=select-label]').textContent`)) === '每 5 分钟');
const putsBefore = (await reqs(/^PUT .*\/api\/usage\/settings/)).length;
check('choosing the one shown sends nothing', (await choose('#usage-interval', '每 5 分钟')) && (await reqs(/^PUT .*\/api\/usage\/settings/)).length === putsBefore);
check('每 10 分钟: PUT with the minutes', await choose('#usage-interval', '每 10 分钟'));
await until(`${CG}.usageInterval === 10`);
const put1 = (await reqs(/^PUT .*\/api\/usage\/settings/)).pop();
check('…the body, the toast, the line under the accounts, the value held', put1 && put1[2] === '{"interval_mins":10}' && (await toastText()) === '已设置为每 10 分钟自动刷新' && (await text(q('#u-meta'))).endsWith('，每 10 分钟自动刷新') && (await ev(`document.querySelector('#usage-interval [data-part=select-label]').textContent`)) === '每 10 分钟', JSON.stringify([put1, await toastText(), await text(q('#u-meta'))]));
await choose('#usage-interval', '关闭');
await until(`${CG}.usageInterval === 0`);
check('关闭: 0 minutes, 已关闭自动刷新, the line says it is off, and the line of an account without a balance would say to press 刷新余额', (await reqs(/^PUT .*\/api\/usage\/settings/)).pop()[2] === '{"interval_mins":0}' && (await toastText()) === '已关闭自动刷新' && (await text(q('#u-meta'))).endsWith('，自动刷新已关闭'), await text(q('#u-meta')));
await ev(`window.__fail = { re: 'PUT /api/usage/settings', status: 400, error: '间隔不对（测试）' }; true`);
await choose('#usage-interval', '每 30 分钟');
check('a failed save: its message in a toast, and the page asks the panel again (back to what it holds: 关闭)', await until(`document.getElementById('toast').textContent === '间隔不对（测试）'`) && await until(`${CG}.usageInterval === 0 && document.querySelector('#usage-interval [data-part=select-label]').textContent === '关闭'`) && (await reqs(/^GET .*\/api\/usage$/)).length >= 2, JSON.stringify(await reqs(/^GET .*\/api\/usage$/)));
await ev(`window.__fail = null; true`);
await ev(`window.__cg.store.setState({ usageInterval: 45 }); true`);
await sleep(150);
check('an interval that is none of the five (set elsewhere) gets an entry of its own, and is the shown one', JSON.stringify(await optionTexts()) === JSON.stringify(['关闭', '每 1 分钟', '每 5 分钟', '每 10 分钟', '每 30 分钟', '每 45 分钟']) && (await ev(`document.querySelector('#usage-interval [data-part=select-label]').textContent`)) === '每 45 分钟');
await choose('#usage-interval', '每 5 分钟');
await until(`${CG}.usageInterval === 5`);
check('and the five again', JSON.stringify(await optionTexts()) === JSON.stringify(['关闭', '每 1 分钟', '每 5 分钟', '每 10 分钟', '每 30 分钟']));

// ---------- 刷新余额 ----------
const metaBefore = await text(q('#u-meta'));
await ev(`window.__slow = { re: 'POST .*/usage/refresh', ms: 700 }; true`);
const refreshes0 = (await reqs(/^POST .*\/usage\/refresh/)).length;
await click('#btn-usage-refresh');
await sleep(150);
check('刷新余额 is switched off while the queries run', await ev(`document.getElementById('btn-usage-refresh').disabled`));
await ev(`window.__slow = null; true`);
await until(`!document.getElementById('btn-usage-refresh').disabled`);
const refreshes = (await reqs(/^POST .*\/usage\/refresh/)).slice(refreshes0);
check('…one query for each account, then the button is back', refreshes.length >= 2 && refreshes.some((r) => /accounts\/default\/usage\/refresh/.test(r[0])) && refreshes.some((r) => /accounts\/awork1234\/usage\/refresh/.test(r[0])), JSON.stringify(refreshes));
await sleep(300);
check('the time in the line under the accounts moved on (the mock stamps the query with its clock)', (await text(q('#u-meta'))) !== metaBefore, `${metaBefore} -> ${await text(q('#u-meta'))}`);
// one fails, the other is kept: it keeps its last result
const cuWork = await text(part(acct('awork1234'), 'acct-cu'));
await ev(`window.__fail = { re: 'POST .*accounts/awork1234/usage/refresh', status: 500, error: '查询失败（测试）' }; true`);
await click('#btn-usage-refresh');
await until(`!document.getElementById('btn-usage-refresh').disabled && window.__reqs.filter((r) => /usage.refresh/.test(r[0])).length >= ${refreshes0 + 4}`);
check('one account fails: no toast, its block keeps what it had, the button is back', (await toastText()) !== '查询失败（测试）' && (await text(part(acct('awork1234'), 'acct-cu'))) === cuWork && !(await ev(`document.getElementById('btn-usage-refresh').disabled`)));
await ev(`window.__fail = null; true`);

// ---------- + 添加账号 ----------
const accountsBefore = (await reqs(/^POST .*\/api\/accounts$/)).length;
await click('#btn-add-account-ov');
check('+ 添加账号 asks for a name', await until(`document.querySelectorAll('[role=dialog]').length === 1`) && (await ev(`${top}.querySelector('h2').textContent`)) === '添加账号');
await ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`);
await sleep(300);
check('cancelled: nothing sent, still on 状态', (await reqs(/^POST .*\/api\/accounts$/)).length === accountsBefore && (await ev(`location.hash`)) === '#dashboard' && (await dialogs()) === 0);
check('登录与凭证 of an account opens the 账号 tab on it', await (async () => { await ev(`(${part(acct('awork1234'), 'acct-buttons')}.querySelector('button').click(), true)`); await sleep(300); return (await ev(`location.hash`)) === '#credentials' && (await ev(`${CG}.current`)) === 'awork1234' && (await ev(`!document.getElementById('tab-credentials').classList.contains('hidden')`)); })());
await ev(`document.querySelector('nav.tabs button[data-tab=dashboard]').click(); true`);
await sleep(300);
await click('#btn-add-account-ov');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await ev(`(() => { const i = ${top}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '备用号'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await confirmOk();
await until(`(location.hash === '#credentials')`);
const addReq = (await reqs(/^POST .*\/api\/accounts$/)).pop();
check('a name given: POST it, the 账号 tab opens on the new account, the note says to log in', addReq && addReq[2] === '{"name":"备用号"}' && (await ev(`${CG}.accounts.length`)) === 3 && (await ev(`${CG}.accounts[2].name`)) === '备用号' && (await ev(`${CG}.current`)) === (await ev(`${CG}.accounts[2].id`)) && (await toastText()) === '账号已添加，请登录这个账号的 Google 账号', JSON.stringify(addReq));
await ev(`document.querySelector('nav.tabs button[data-tab=dashboard]').click(); true`);
await sleep(300);
const third = await ev(`Array.from(document.querySelectorAll('[data-part=acct-item]')).map((el) => [el.querySelector('[data-part=acct-name]').textContent, el.querySelector('[data-part=acct-phase]').textContent, el.querySelector('[data-part=acct-cu]').textContent, el.querySelector('[data-part=acct-grab]').hidden])`);
check('the new account has its block at the end (it is idle; the panel has no balance for it yet)', third.length === 3 && third[2][0] === '备用号' && third[2][1] === '空闲' && third[2][2] === '余额：等待第一次查询…' && third[2][3] === true, JSON.stringify(third));
// the account list changes by event: a rename, a removal
await emit('accounts', [{ id: 'default', name: '主号', auth_mode: 'oauth2', is_default: true }, { id: 'awork1234', name: '工作号', auth_mode: 'adc', is_default: false }]);
check('an accounts event: the third block goes, a rename is drawn (name, aria-label, the machine\'s account chip)', await until(`document.querySelectorAll('[data-part=acct-item]').length === 2 && ${part(acct('default'), 'acct-name')}.textContent === '主号' && ${acct('default')}.getAttribute('aria-label') === '主号'`)
  && (await text(part(blk(A100), 'held-acc'))) === '主号' && (await ev(`${blk(A100)}.getAttribute('aria-label')`)) === 'GPU A100（高内存） grab-1765341021 主号');
await emit('accounts', [{ id: 'default', name: '主号', auth_mode: 'oauth2', is_default: true }]);
check('with one account the machine has no account chip (nothing to tell apart), and the machines of the other account are not listed', await until(`document.querySelectorAll('[data-part=acct-item]').length === 1`) && (await text(part(blk(A100), 'held-acc'))) === '' && (await ev(`${blk(A100)}.getAttribute('aria-label')`)) === 'GPU A100（高内存） grab-1765341021' && (await ev(`document.querySelectorAll('[data-part=held-item]').length`)) === 2);
await emit('accounts', [{ id: 'default', name: '默认账号', auth_mode: 'oauth2', is_default: true }, { id: 'awork1234', name: '工作号', auth_mode: 'adc', is_default: false }]);
await until(`document.querySelectorAll('[data-part=acct-item]').length === 2 && document.querySelectorAll('[data-part=held-item]').length === 3`);

// ====================================================================================================================
// the held machines, every state
// ====================================================================================================================
const f1 = await factsOf(A100);
check('A100: held for about 47 minutes, since today, kept alive, the last one a few minutes ago, the next in about 2', /^4[78] 分 \d+ 秒$/.test(f1.since) && /^(今天 |昨天 |\d+\/\d+ )\d\d:\d\d 获得$/.test(f1.got) && f1.gotTitle.startsWith('获得时间 ') && f1.keepalive === '运行中' && f1.fail === ''
  && /^上次成功 (昨天 |\d+\/\d+ )?\d\d:\d\d:\d\d$/.test(f1.last) && /^下次 (\d+ 分 )?\d+ 秒 后$/.test(f1.next), JSON.stringify(f1));
check('A100: a link to its Colab page, opening in another tab', await ev(`(() => { const a = ${part(blk(A100), 'held-url')}; return a.getAttribute('href') === 'https://colab.research.google.com/tun/m/gpu-a100-s-2x7k9q' && a.textContent === '打开 Colab ↗' && a.target === '_blank' && a.rel === 'noopener noreferrer'; })()`));
check('the block says the model, the session and the account; it is a group named by them', await ev(`(() => { const r = ${blk(A100)}; return r.getAttribute('role') === 'group' && r.querySelector('[data-part=held-label]').textContent === 'GPU A100（高内存）' && r.querySelector('[data-part=held-name]').textContent === 'grab-1765341021' && r.querySelector('[data-part=held-acc]').textContent === '默认账号' && r.getAttribute('aria-label') === 'GPU A100（高内存） grab-1765341021 默认账号'; })()`));
check('the buttons: 部署插件, 释放机器, 停止保活, 仅从面板移除, the last two with their hover words', JSON.stringify(await ev(`Array.from(${blk(A100)}.querySelectorAll('button')).filter((x) => !x.closest('[data-part=held-plugins]')).map((x) => [x.textContent, x.title])`)) === JSON.stringify([['部署插件', ''], ['释放机器', ''], ['停止保活', '停止后机器仍保留，但空闲时可能被 Colab 回收'], ['仅从面板移除', '不调用 colab stop，只从面板移除']]));
// the states the mock shows with 3 or 4 machines: a stopped keep-alive without a link held since yesterday, a failing keep-alive
const L4 = { name: 'grab-1765350001', label: 'GPU L4', url: '', since: Date.now() - 21.5 * 3600000, last_keepalive: Date.now() - 21 * 3600000, keepalive_failures: 0, keepalive_active: false, next_keepalive_at: null };
const TPU = { name: 'grab-1765359999', label: 'TPU v6e1', url: 'https://colab.research.google.com/tun/m/tpu-v6e1-s-0a1b2c', since: Date.now() - 190 * 60000, last_keepalive: Date.now() - 14 * 60000, keepalive_failures: 2, keepalive_active: true, next_keepalive_at: Date.now() + 40000 };
await putStatus('default', (cur) => ({ ...cur, machines: [...cur.machines, L4, TPU] }));
await until(`document.querySelectorAll('[data-part=held-item]').length === 5`);
const L4K = 'default/grab-1765350001';
const TPUK = 'default/grab-1765359999';
const fl = await factsOf(L4K);
check('L4: held since yesterday, keep-alive 未运行, no next time', /^21 小时 \d+ 分$/.test(fl.since) && fl.got.startsWith('昨天 ') && fl.keepalive === '未运行' && fl.next === '' && fl.fail === '' && /^上次成功 昨天 \d\d:\d\d:\d\d$/.test(fl.last), JSON.stringify(fl));
check('L4: no link: plain words, no address, muted (not a link)', await ev(`(() => { const a = ${part(blk(L4K), 'held-url')}; return !a.hasAttribute('href') && a.textContent === '链接未获取到' && getComputedStyle(a).textDecorationLine === 'none' && getComputedStyle(a).color === getComputedStyle(${part(blk(L4K), 'held-name')}).color; })()`));
check('L4: the button says 恢复保活', await ev(`!!${btnOf(blk(L4K), '恢复保活')} && !${btnOf(blk(L4K), '停止保活')}`));
const ft = await factsOf(TPUK);
check('TPU: two failures in a row, in red, with the other parts after them', ft.fail === '连续失败 2 次' && ft.keepalive === '运行中' && /^下次 \d+ 秒 后$/.test(ft.next), JSON.stringify(ft));
check('TPU: a dot after each part that another follows, none after the last', JSON.stringify(await ev(`Array.from(${part(blk(TPUK), 'held-keepalive')}.parentElement.children).map((s) => getComputedStyle(s, '::after').content)`)) === JSON.stringify(['"·"', '"·"', '"·"', 'none']));
check('L4: no empty part takes room (no dot after 运行中 when nothing follows)', await ev(`(() => { const dd = ${part(blk(L4K), 'held-keepalive')}.parentElement; const c = Array.from(dd.children).map((s) => getComputedStyle(s, '::after').content); const last = ${part(blk(L4K), 'held-last')}; return getComputedStyle(${part(blk(L4K), 'held-fail')}).display === 'none' && getComputedStyle(${part(blk(L4K), 'held-next')}).display === 'none' && c[2] === 'none' && last.textContent !== ''; })()`));
check('TPU: the red of the failures is the error colour', await ev(`getComputedStyle(${part(blk(TPUK), 'held-fail')}).color !== getComputedStyle(${part(blk(TPUK), 'held-keepalive')}).color`));
// the clock moves the times
const n1 = (await factsOf(TPUK)).next;
const s1 = (await factsOf(A100)).since;
await sleep(2300);
const n2 = (await factsOf(TPUK)).next;
const s2 = (await factsOf(A100)).since;
check('the next keep-alive counts down and the time held counts up, without any request', n1 !== n2 && s1 !== s2, `${n1} -> ${n2}; ${s1} -> ${s2}`);
await shot(join(out, 'held-states.png'));
await noOverflow('状态 with five machines');
// the next keep-alive is due: the time in the past counts 0 seconds
await putStatus('default', (cur) => ({ ...cur, machines: cur.machines.map((m) => (m.name === 'grab-1765359999' ? { ...m, next_keepalive_at: Date.now() - 5000, keepalive_failures: 0 } : m)) }));
check('a keep-alive past its time says 下次 0 秒 后; no failures, no failure words', await until(`${part(blk(TPUK), 'held-next')}.textContent === '下次 0 秒 后' && ${part(blk(TPUK), 'held-fail')}.textContent === ''`));
// back to the three machines
await putStatus('default', (cur) => ({ ...cur, machines: cur.machines.filter((m) => m.name !== 'grab-1765350001' && m.name !== 'grab-1765359999') }));
await until(`document.querySelectorAll('[data-part=held-item]').length === 3`);

// ---------- the plugins of a machine, every state ----------
const instOf = (key, plugin) => ev(`JSON.stringify((${CG}.machines.find((m) => m.account + '/' + m.session === ${js(key)}) || { instances: [] }).instances.find((i) => i.plugin === ${js(plugin)}) || null)`);
async function patchInst(key, plugin, patch) {
  const cur = JSON.parse(await instOf(key, plugin));
  const [account, session] = [key.split('/')[0], key.split('/').slice(1).join('/')];
  await emit('instance', { account, session, plugin, state: { ...cur, ...patch } });
}
await emit('instance', { account: 'default', session: 'grab-1765344444', plugin: 'moss-image', state: { plugin: 'moss-image', name: 'MOSS 生图', variant: '', variant_name: '', vram_gb: 20, phase: 'deploying', step: '等待代理程序', progress: null, error: null, started_at: Date.now(), ready_at: null, connected: true, changed: false, settings_changed: false, url: '/p/moss-image/' } });
await until(`${part(blk(G4), 'held-plugins')}.textContent.includes('MOSS 生图 部署中')`);
check('G4: a deployment that has no figure yet: its step, a bar that is full and moving (no %)', await ev(`(() => { const r = ${blk(G4)}.querySelector('[data-part=held-inst]'); const m = r.querySelector('[data-part=held-inst-meter]'); return r.querySelector('[data-part=held-inst-step]').textContent === '等待代理程序' && m.dataset.busy === 'true' && m.querySelector('[data-part=meter-fill]').style.width === '100%' && !r.querySelector('button'); })()`));
await patchInst(G4, 'moss-image', { step: null, progress: 30 });
check('a step that is empty says 部署中; the figure is rounded, the bar is that wide', await until(`(() => { const r = ${blk(G4)}.querySelector('[data-part=held-inst-step]'); return r.textContent === '部署中30%' && ${blk(G4)}.querySelector('[data-part=held-inst-meter] [data-part=meter-fill]').style.width === '30%' && ${blk(G4)}.querySelector('[data-part=held-inst-meter]').dataset.busy !== 'true'; })()`));
await patchInst(G4, 'moss-image', { step: '下载模型', progress: 45.6 });
check('45.6 is shown as 46%, the bar keeps the figure', await until(`${blk(G4)}.querySelector('[data-part=held-inst-step]').textContent === '下载模型46%' && ${blk(G4)}.querySelector('[data-part=held-inst-meter] [data-part=meter-fill]').style.width === '45.6%'`));
await patchInst(G4, 'moss-image', { phase: 'ready', step: '运行中', progress: null, ready_at: Date.now() });
check('ready: 运行中 with 打开界面, no step and no bar', await until(`${blk(G4)}.querySelector('[data-part=held-plugins]').textContent === 'MOSS 生图 运行中打开界面' && !${blk(G4)}.querySelector('[data-part=held-inst-step]') && !${blk(G4)}.querySelector('[data-part=held-inst-meter]')`));
await ev(`window.__opened = []; window.open = (...a) => { window.__opened.push(a); return null; }; true`);
await ev(`(${blk(G4)}.querySelector('[data-part=held-plugins] button').click(), true)`);
check('打开界面 opens the plugin\'s own address in a new tab, without an opener', JSON.stringify(await ev(`window.__opened`)) === JSON.stringify([['/p/moss-image/', '_blank', 'noopener']]));
check('ready is not red', !(await ev(`${blk(G4)}.querySelector('[data-part=held-inst]').firstElementChild.firstElementChild.className.includes('text-error-text')`)));
await patchInst(G4, 'moss-image', { phase: 'failed', error: '  \nTraceback (most recent call last):\n  File "x.py", line 1\nValueError: 显存不够（测试）\n\n', url: null });
check('failed: 失败 in red, only the last line of the error under it ("部署失败："), no button', await until(`${blk(G4)}.querySelector('[data-part=held-inst-error]') && ${blk(G4)}.querySelector('[data-part=held-inst-error]').textContent === '部署失败：ValueError: 显存不够（测试）' && ${blk(G4)}.querySelector('[data-part=held-plugins]').textContent.startsWith('MOSS 生图 失败') && !${blk(G4)}.querySelector('[data-part=held-plugins] button')`)
  && await ev(`${blk(G4)}.querySelector('[data-part=held-inst-error]').className.includes('text-error-text') && ${blk(G4)}.querySelector('[data-part=held-inst]').firstElementChild.firstElementChild.className.includes('text-error-text')`));
await patchInst(G4, 'moss-image', { phase: 'failed', error: '' });
check('failed with no error text: no error line', await until(`!${blk(G4)}.querySelector('[data-part=held-inst-error]') && ${blk(G4)}.querySelector('[data-part=held-plugins]').textContent === 'MOSS 生图 失败'`));
await emit('instance', { account: 'default', session: 'grab-1765344444', plugin: 'moss-image', state: null });
check('the deployment is stopped: 未部署 again, in the secondary colour', await until(`${part(blk(G4), 'held-plugins')}.textContent === '未部署'`) && await ev(`${part(blk(G4), 'held-plugins')}.firstElementChild.className.includes('text-muted')`));
// the list of machines is not known: no 插件 line at all
await ev(`window.__cg.store.setState({ machines: null }); true`);
await sleep(150);
check('while the panel\'s view of the machines is not known, the 插件 line (label and value) is hidden', await ev(`Array.from(document.querySelectorAll('[data-part=held-item]')).every((r) => r.querySelector('[data-part=held-plugins]').hidden && r.querySelector('[data-part=held-plugins-dt]').hidden && getComputedStyle(r.querySelector('[data-part=held-plugins-dt]')).display === 'none')`));
await ev(`fetch('/api/plugins/machines').then((r) => r.json()).then((d) => { window.__cg.store.setState({ machines: d.machines }); return true; })`);
await until(`!${part(blk(A100), 'held-plugins')}.hidden`);
check('and it is back with the machines', (await text(part(blk(G4), 'held-plugins'))) === '未部署' && (await text(part(blk(A100), 'held-plugins'))).includes('MOSS 生图 运行中'));

// ---------- the live memory: when there is none to show ----------
check('G4 has no probe data: no 显存 line (label and value hidden)', (await hiddenOf(part(blk(G4), 'held-vram'))) && (await hiddenOf(part(blk(G4), 'held-vram-dt'))));
await emit('probe', sampleOf(Date.now(), 40800));
check('above the figure before: the line follows (39.8 / 40)', await until(`${part(blk(A100), 'held-vram')}.textContent === '实际占用 39.8 / 40 GB'`));
await emit('probe', sampleOf(Date.now() - 600000, 1024));
check('a sample older than the time the probe may be silent (90 s at least): the line goes', await until(`${part(blk(A100), 'held-vram')}.hidden && ${part(blk(A100), 'held-vram-dt')}.hidden`));
await emit('probe', sampleOf(Date.now(), 12288));
check('a fresh one brings it back (12 / 40 GB)', await until(`${part(blk(A100), 'held-vram')}.textContent === '实际占用 12 / 40 GB' && !${part(blk(A100), 'held-vram')}.hidden`));
// a total that is not known: used only
await emit('probe', { account: 'default', session: 'grab-1765341021', sample: { session: 'grab-1765341021', ts: Date.now(), cpu: 40, cores: 12, load1: 4, mem_used: 1e10, mem_total: 8e10, disk_used: 1e10, disk_total: 2e11, gpus: [{ index: 0, name: 'A100', util: 90, mem_used: 3072, mem_total: 0, temp: 60, power: 300 }] } });
check('a GPU that does not tell its total: only what is used', await until(`${part(blk(A100), 'held-vram')}.textContent === '实际占用 3 GB'`));
await emit('probe', sampleOf(Date.now(), 38000 ));

// ====================================================================================================================
// the buttons of a machine
// ====================================================================================================================
// ---------- 停止保活 / 恢复保活 ----------
await ev(`window.__slow = { re: 'POST .*/held/keepalive', ms: 600 }; true`);
await ev(`(${btnOf(blk(G4), '停止保活')}.click(), true)`);
await sleep(150);
check('停止保活 is switched off while it runs, the others are not', await ev(`${btnOf(blk(G4), '停止保活')}.disabled && !${btnOf(blk(G4), '释放机器')}.disabled && !${btnOf(blk(A100), '停止保活')}.disabled`));
await ev(`window.__slow = null; true`);
await until(`!${btnOf(blk(G4), '停止保活')}.disabled`);
const k1 = (await reqs(/^POST .*\/held\/keepalive/)).pop();
check('停止保活 sends the name and on=false; the toast says it, the machine stays', k1 && /accounts\/default\/held\/keepalive/.test(k1[0]) && k1[2] === '{"name":"grab-1765344444","on":false}' && (await toastText()) === '已停止为 grab-1765344444 保活，机器仍保留', JSON.stringify([k1, await toastText()]));
await syncStatus('default');
check('the status says it: 未运行, no next time, the button now says 恢复保活', await until(`${part(blk(G4), 'held-keepalive')}.textContent === '未运行' && ${part(blk(G4), 'held-next')}.textContent === '' && ${part(blk(G4), 'held-toggle')}.textContent === '恢复保活'`));
await ev(`(${part(blk(G4), 'held-toggle')}.click(), true)`);
await until(`window.__reqs.filter((r) => /held.keepalive/.test(r[0])).length === 2`);
const k2 = (await reqs(/^POST .*\/held\/keepalive/)).pop();
check('恢复保活 sends on=true; the toast says it started', k2[2] === '{"name":"grab-1765344444","on":true}' && (await toastText()) === '已开始为 grab-1765344444 保活', JSON.stringify([k2, await toastText()]));
await syncStatus('default');
check('running again, with a next time', await until(`${part(blk(G4), 'held-keepalive')}.textContent === '运行中' && /^下次 /.test(${part(blk(G4), 'held-next')}.textContent) && ${part(blk(G4), 'held-toggle')}.textContent === '停止保活'`));
await ev(`window.__fail = { re: 'POST .*/held/keepalive', status: 500, error: '保活开关失败（测试）' }; true`);
await ev(`(${part(blk(G4), 'held-toggle')}.click(), true)`);
check('a failure: its message in a toast, the machine unchanged, the button back', await until(`document.getElementById('toast').textContent === '保活开关失败（测试）'`) && await ev(`!${part(blk(G4), 'held-toggle')}.disabled && ${part(blk(G4), 'held-toggle')}.textContent === '停止保活'`));
await ev(`window.__fail = null; true`);

// ---------- 释放机器 ----------
const releasesBefore = (await reqs(/^POST .*\/held\/release/)).length;
await ev(`(${btnOf(blk(G4), '释放机器')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('释放机器 asks first, with the session and the model; the OK button is the grape one', (await modalMsg()) === '确定释放 grab-1765344444（GPU G4）？释放后需要重新抢。' && await ev(`${top}.querySelector('button[type=submit]').className.includes('bg-grape')`), await modalMsg());
await confirmCancel();
await sleep(300);
check('取消: nothing sent, the machine stays, the button is back', (await reqs(/^POST .*\/held\/release/)).length === releasesBefore && !(await ev(`${btnOf(blk(G4), '释放机器')}.disabled`)) && (await ev(`!!${blk(G4)}`)));
await ev(`window.__fail = { re: 'POST .*/held/release', status: 500, error: '释放失败（测试）' }; true`);
await ev(`(${btnOf(blk(G4), '释放机器')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
check('a failed release: the message in a toast, the machine stays, the button is back', await until(`document.getElementById('toast').textContent === '释放失败（测试）'`) && (await ev(`!!${blk(G4)}`)) && await until(`!${btnOf(blk(G4), '释放机器')}.disabled`));
await ev(`window.__fail = null; true`);
// 仅从面板移除 asks its own question and sends force
await ev(`(${btnOf(blk(G4), '仅从面板移除')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('仅从面板移除 asks: no colab stop, the machine may go on costing compute units', (await modalMsg()) === '只把 grab-1765344444 从面板移除，不会调用 colab stop。如果机器还在运行，会继续消耗计算单元。确定？', await modalMsg());
await confirmCancel();
await sleep(300);
check('取消: nothing sent', (await reqs(/^POST .*\/held\/release/)).length === releasesBefore + 1 /* the failed one */);
await ev(`window.__fail = { re: 'POST .*/held/release', status: 500, error: '移除失败（测试）' }; true`);
await ev(`(${btnOf(blk(G4), '仅从面板移除')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
check('a failed removal says why too', await until(`document.getElementById('toast').textContent === '移除失败（测试）'`) && (await ev(`!!${blk(G4)}`)));
await ev(`window.__fail = null; true`);
await shot(join(out, 'before-release.png'));
// the real one: 释放机器 of G4
await ev(`(${btnOf(blk(G4), '释放机器')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
await until(`!${blk(G4)}`);
const rel = (await reqs(/^POST .*\/held\/release/)).pop();
check('释放机器 sends the name and force=false; the panel\'s answer is the toast; the machine leaves the list', rel && /accounts\/default\/held\/release/.test(rel[0]) && rel[2] === '{"name":"grab-1765344444","force":false}' && (await toastText()) === '已释放机器 grab-1765344444'
  && (await ev(`document.querySelectorAll('[data-part=held-item]').length`)) === 2, JSON.stringify([rel, await toastText()]));
check('the account block says one machine now (the badge follows the status event)', await until(`${part(acct('default'), 'acct-phase')}.textContent === '已持有机器 · 保活中'`), await phaseOf('default'));
// 仅从面板移除 for real
await ev(`(${btnOf(blk(T4), '仅从面板移除')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
await until(`!${blk(T4)}`);
const rel2 = (await reqs(/^POST .*\/held\/release/)).pop();
check('仅从面板移除 sends force=true (to the machine\'s own account); the machine leaves the list', rel2 && /accounts\/awork1234\/held\/release/.test(rel2[0]) && rel2[2] === '{"name":"grab-1765362222","force":true}' && (await ev(`document.querySelectorAll('[data-part=held-item]').length`)) === 1, JSON.stringify(rel2));
// the last machine: the card says 暂无
await ev(`(${btnOf(blk(A100), '释放机器')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
await until(`document.querySelectorAll('[data-part=held-item]').length === 0`);
check('with none held: 暂无 (the line shows), no block', (await text(q('#held-empty'))) === '暂无' && !(await hiddenOf(q('#held-empty'))) && (await ev(`document.getElementById('held-list').children.length`)) === 0);
await ev(`window.__cg.store.setState({ statusLoaded: false }); true`);
await sleep(150);
check('and before the first status: 加载中…', (await text(q('#held-empty'))) === '加载中…');
await ev(`window.__cg.store.setState({ statusLoaded: true }); true`);
await shot(join(out, 'none-held.png'));
await ev(`window.__cg.store.setState({ accounts: [], statuses: {} }); true`);
await sleep(200);
check('no accounts at all: no block, no machine, the words under the accounts are still there', (await ev(`document.querySelectorAll('[data-part=acct-item]').length`)) === 0 && (await text(q('.acct-card'))).includes('开始和停止抢机在「抢机」页') && (await text(q('#held-empty'))) === '暂无');

// a fresh load for the last states: the first answers fail, the page says 加载中… and nothing else
await ev(`sessionStorage.setItem('cg-fail', JSON.stringify({ re: 'GET /api/(status|usage)$', status: 500, error: '读取失败（测试）', delay: 0 })); true`);
await send('Page.reload');
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.accounts && ${CG}.accounts.length > 0`, 25000);
await sleep(800);
const lo = await ev(`({ phases: Array.from(document.querySelectorAll('[data-part=acct-phase]')).map((x) => x.textContent), cu: Array.from(document.querySelectorAll('[data-part=acct-cu]')).map((x) => x.textContent), empty: document.getElementById('held-empty').textContent, held: document.querySelectorAll('[data-part=held-item]').length, meta: document.getElementById('u-meta').textContent, loaded: [${CG}.statusLoaded, ${CG}.usageLoaded] })`);
check('a first status and balance that cannot be read: the page stays at 加载中… (no machines are invented)', lo.phases.length > 0 && lo.phases.every((x) => x === '加载中…') && lo.cu.every((x) => x === '余额：加载中…') && lo.empty === '加载中…' && lo.held === 0 && lo.meta === '-', JSON.stringify(lo));
await ev(`sessionStorage.removeItem('cg-fail'); window.__fail = null; true`);

await fullShot(join(out, 'dashboard-end.png'));
check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
