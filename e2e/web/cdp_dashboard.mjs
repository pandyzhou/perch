// The 状态 tab of the React front end (web/src/pages/dashboard), first part: the 账号 card and the 持有的机器 card. Part one is what
// the old checks said about them, assertion for assertion: e2e/cdp_overview.mjs (the account blocks, the held machines with their
// 插件 line), e2e/cdp_deployflow.mjs (a 部署插件 button on every machine, the plugins' states, the dialog it opens, 实际占用 from the
// probe, and that it follows a new sample), e2e/cdp_grab.mjs (each account has 登录与凭证 only, and a word on where grabbing starts), and
// e2e/cdp_flow.mjs (an agent that goes away: the 插件 line says 连接中断). Part two is what they did not say: every state of the two
// cards (loading, nothing, one account, several; each phase, the grab line and its error; the balance reading, failed, not logged in;
// the interval's options, its saving and a failed one; 刷新余额 with one failing; 添加账号; each keep-alive state, no link, the clock
// that moves; 部署插件 / 释放机器 / 停止保活 / 仅从面板移除 with their questions, their busy state and a failure; every state of a machine's
// plugins; the memory that follows the probe and goes when the probe is silent), the events, that nothing polls, and a phone.
// Part three is the 机器监控 card (the old checks said nothing about it: only the 实际占用 that reads the probe, above): every state of its head and
// body, the settings and their saving, the picker, the tiles with their bars and charts (the exact path data), the hover and the keys of a chart, the
// data table, 安装探针 / 停止监控 / 监控其他机器 with their questions, busy states and failures, the events. The samples are fixed ones, and the page's
// Date.now() is held still for that part (window.__t), so the words that follow the clock and the figures can be exact.
// NOT here (the batch after this one): the 历史趋势 dialog (its button says it has not moved).
// The mock lacks /probe/stop and /probe/external: the check answers those two in the page (window.__stub).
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
  await until(`!!${q(btnSel)}.closest('[data-part=select]').querySelector('[data-part=select-list] li')`);
  const ok = await ev(`(() => { const w = ${q(btnSel)}.closest('[data-part=select]'); const li = Array.from(w.querySelectorAll('[data-part=select-list] li')).find((x) => x.textContent.replace(/^✓ /, '') === ${js(label)});
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await until(`${q(btnSel)}.getAttribute('aria-expanded') !== 'true'`);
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
// answers made up by the check (window.__stub = [{ re, status, json }]: no request is sent), and requests held back until window.__release()
// (window.__hold = 'regexp'); window.__machinesFlight counts the requests for the machines that are on their way
await ev(`(() => { const f = window.fetch; window.__stub = []; window.__hold = null; window.__held = []; window.__machinesFlight = 0; window.__release = () => { window.__hold = null; window.__held.splice(0).forEach((r) => r()); };
  window.fetch = (u, o) => {
    const method = (o && o.method) || 'GET'; const key = method + ' ' + String(u);
    const st = window.__stub.find((x) => new RegExp(x.re).test(key));
    if (st) { window.__reqs.push([String(u), method, o && typeof o.body === 'string' ? o.body : null]); return Promise.resolve(new Response(JSON.stringify(st.json), { status: st.status || 200, headers: { 'Content-Type': 'application/json' } })); }
    if (window.__hold && new RegExp(window.__hold).test(key)) return new Promise((r) => window.__held.push(r)).then(() => f(u, o));
    if (/^GET .*\\/api\\/plugins\\/machines/.test(key)) { window.__machinesFlight += 1; return f(u, o).finally(() => { window.__machinesFlight -= 1; }); }
    return f(u, o);
  }; return true; })()`);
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
check('the cards: 账号, 持有的机器, 机器监控 (the last one is the card with the class and the part name of its place)', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-dashboard > [data-part=card], #tab-dashboard > [data-part=monitor-card]')).map((c) => c.querySelector('h2').textContent)`)) === JSON.stringify(['账号', '持有的机器', '机器监控'])
  && (await ev(`document.querySelector('[data-part=monitor-card]').classList.contains('monitor-card')`)));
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
await until(`document.querySelectorAll('[role=dialog]').length === 0`);
check('closed: the button is back', (await dialogs()) === 0 && (await until(`!${part(blk(G4), 'held-deploy')}.disabled`)));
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
await until(`${part(acct('awork1234'), 'acct-grab')}.textContent !== ${js(cd1)}`, 8000);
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
check('before the first answers: 加载中… on the badges, in the balance line and for the machines', await until(`Array.from(document.querySelectorAll('[data-part=acct-phase]')).every((x) => x.textContent === '加载中…') && Array.from(document.querySelectorAll('[data-part=acct-cu]')).every((x) => x.textContent === '余额：加载中…') && document.getElementById('u-meta').textContent === '-'`));
await ev(`window.__cg.store.setState({ statusLoaded: true, usageLoaded: true }); true`);
check('the answers are in but no balance was queried yet: waiting for the first query (or off)', await until(`Array.from(document.querySelectorAll('[data-part=acct-cu]')).every((x) => x.textContent === '余额：等待第一次查询…') && document.getElementById('u-meta').textContent === '每 5 分钟自动刷新'`));
await ev(`window.__cg.store.setState({ usageInterval: 0 }); true`);
check('with the refresh off: the line says to press 刷新余额', await until(`Array.from(document.querySelectorAll('[data-part=acct-cu]')).every((x) => x.textContent === '余额：自动刷新已关闭，点「刷新余额」查询') && document.getElementById('u-meta').textContent === '自动刷新已关闭'`));
await ev(`window.__cg.store.setState({ usageInterval: 5 }); true`);
// the real values again from the panel
await ev(`fetch('/api/usage').then((r) => r.json()).then((d) => { const usage = {}; d.accounts.forEach((e) => { if (e.usage) usage[e.account] = e.usage; }); window.__cg.store.setState({ usage }); return true; })`);
await until(`${part(acct('default'), 'acct-cu')}.textContent.includes('余额 2,114.18')`);

// ====================================================================================================================
// the interval of the automatic balance query
// ====================================================================================================================
const optionTexts = async () => {
  await ev(`document.getElementById('usage-interval').click(); true`);
  await until(`!!document.querySelector('#usage-interval').closest('[data-part=select]').querySelector('[data-part=select-list] li')`);
  const t = await ev(`Array.from(document.getElementById('usage-interval').closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).map((x) => x.textContent.replace(/^✓ /, ''))`);
  await ev(`document.getElementById('usage-interval').click(); true`);
  await until(`document.getElementById('usage-interval').getAttribute('aria-expanded') !== 'true'`);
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
await until(`document.querySelector('#usage-interval [data-part=select-label]').textContent === '每 45 分钟'`);
check('an interval that is none of the five (set elsewhere) gets an entry of its own, and is the shown one', JSON.stringify(await optionTexts()) === JSON.stringify(['关闭', '每 1 分钟', '每 5 分钟', '每 10 分钟', '每 30 分钟', '每 45 分钟']) && (await ev(`document.querySelector('#usage-interval [data-part=select-label]').textContent`)) === '每 45 分钟');
await choose('#usage-interval', '每 5 分钟');
await until(`${CG}.usageInterval === 5`);
check('and the five again', JSON.stringify(await optionTexts()) === JSON.stringify(['关闭', '每 1 分钟', '每 5 分钟', '每 10 分钟', '每 30 分钟']));

// ---------- 刷新余额 ----------
const metaBefore = await text(q('#u-meta'));
await ev(`window.__slow = { re: 'POST .*/usage/refresh', ms: 700 }; true`);
const refreshes0 = (await reqs(/^POST .*\/usage\/refresh/)).length;
await click('#btn-usage-refresh');
check('刷新余额 is switched off while the queries run', await until(`document.getElementById('btn-usage-refresh').disabled`));
await ev(`window.__slow = null; true`);
await until(`!document.getElementById('btn-usage-refresh').disabled`);
const refreshes = (await reqs(/^POST .*\/usage\/refresh/)).slice(refreshes0);
check('…one query for each account, then the button is back', refreshes.length >= 2 && refreshes.some((r) => /accounts\/default\/usage\/refresh/.test(r[0])) && refreshes.some((r) => /accounts\/awork1234\/usage\/refresh/.test(r[0])), JSON.stringify(refreshes));
check('the time in the line under the accounts moved on (the mock stamps the query with its clock)', await until(`document.getElementById('u-meta').textContent !== ${js(metaBefore)}`), `${metaBefore} -> ${await text(q('#u-meta'))}`);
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
await until(`document.querySelectorAll('[role=dialog]').length === 0`);
check('cancelled: nothing sent, still on 状态', (await reqs(/^POST .*\/api\/accounts$/)).length === accountsBefore && (await ev(`location.hash`)) === '#dashboard' && (await dialogs()) === 0);
check('登录与凭证 of an account opens the 账号 tab on it', await (async () => { await ev(`(${part(acct('awork1234'), 'acct-buttons')}.querySelector('button').click(), true)`); await until(`location.hash === '#credentials' && !document.getElementById('tab-credentials').classList.contains('hidden')`); return (await ev(`location.hash`)) === '#credentials' && (await ev(`${CG}.current`)) === 'awork1234' && (await ev(`!document.getElementById('tab-credentials').classList.contains('hidden')`)); })());
await ev(`document.querySelector('nav.tabs button[data-tab=dashboard]').click(); true`);
await until(`!document.getElementById('tab-dashboard').classList.contains('hidden')`);
await click('#btn-add-account-ov');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await ev(`(() => { const i = ${top}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '备用号'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await confirmOk();
await until(`(location.hash === '#credentials')`);
const addReq = (await reqs(/^POST .*\/api\/accounts$/)).pop();
check('a name given: POST it, the 账号 tab opens on the new account, the note says to log in', addReq && addReq[2] === '{"name":"备用号"}' && (await ev(`${CG}.accounts.length`)) === 3 && (await ev(`${CG}.accounts[2].name`)) === '备用号' && (await ev(`${CG}.current`)) === (await ev(`${CG}.accounts[2].id`)) && (await toastText()) === '账号已添加，请登录这个账号的 Google 账号', JSON.stringify(addReq));
await ev(`document.querySelector('nav.tabs button[data-tab=dashboard]').click(); true`);
await until(`!document.getElementById('tab-dashboard').classList.contains('hidden') && document.querySelectorAll('[data-part=acct-item]').length === 3`);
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
await until(`${part(blk(TPUK), 'held-next')}.textContent !== ${js(n1)} && ${part(blk(A100), 'held-since')}.textContent !== ${js(s1)}`, 8000);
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
// no request for the machines may land while the page holds none: the ones that are on their way are let through first, later ones are held
await ev(`window.__hold = 'GET .*/api/plugins/machines'; true`);
await until(`window.__machinesFlight === 0`);
await ev(`window.__cg.store.setState({ machines: null }); true`);
check('while the panel\'s view of the machines is not known, the 插件 line (label and value) is hidden', await until(`Array.from(document.querySelectorAll('[data-part=held-item]')).every((r) => r.querySelector('[data-part=held-plugins]').hidden && r.querySelector('[data-part=held-plugins-dt]').hidden && getComputedStyle(r.querySelector('[data-part=held-plugins-dt]')).display === 'none')`));
await ev(`(window.__release(), true)`);
await ev(`fetch('/api/plugins/machines').then((r) => r.json()).then((d) => { window.__cg.store.setState({ machines: d.machines }); return true; })`);
await until(`!${part(blk(A100), 'held-plugins')}.hidden && !!${part(blk(G4), 'held-plugins')}.textContent`);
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
// Part three: 机器监控
// ====================================================================================================================
const T0 = 1800000000000;
const GIB = 1073741824;
const SESS = A100.split('/')[1];
const SESS_G4 = G4.split('/')[1];
const g = (id) => `document.getElementById('${id}')`;
const MON_KEYS = { a100: A100, g4: G4, t4: T4, ext: 'default/my-g4' };
// the page's clock stands still for this part: the words that follow it (how long ago, online or not) are then exact
await ev(`window.__realNow = Date.now.bind(Date); window.__t = ${T0}; Date.now = () => window.__t; true`);
const setClock = (ms) => ev(`(window.__t = ${ms}, true)`);
const sampleAt = (i, n, o = {}) => ({ session: SESS, ts: T0 - 5000 - (n - 1 - i) * 15000, cpu: 20 + (i * 7) % 40, cores: 12, load1: 2.5, mem_used: (10 + i * 0.3) * GIB, mem_total: 83.5 * GIB, disk_used: 48 * GIB, disk_total: 235.7 * GIB,
  gpus: [{ index: 0, name: 'NVIDIA A100-SXM4-40GB', util: (i * 13) % 100, mem_used: 20000 + i * 300, mem_total: 40960, temp: 61, power: 268 }], ...o });
const series = (n = 40, o = {}) => Array.from({ length: n }, (_, i) => sampleAt(i, n, o));
const mach = (session, o = {}) => ({ session, external: false, installed: true, installing: false, error: null, installed_at: T0 - 3600000, samples: [], ...o });
const pview = (machines, o = {}) => ({ held: [], interval_secs: 15, external_forget_secs: 300, machines, ...o });
const extSamples = [0, 1, 2].map((i) => ({ session: 'my-g4', ts: T0 - 200000 - (2 - i) * 15000, cpu: 2.6, cores: 48, load1: 1.2, mem_used: 72 * GIB, mem_total: 176.9 * GIB, disk_used: 58.7 * GIB, disk_total: 235.7 * GIB,
  gpus: [{ index: 0, name: 'NVIDIA RTX PRO 6000', util: 90, mem_used: 39700, mem_total: 97887, temp: 61, power: 338 }, { index: 1, name: 'second', util: 1, mem_used: 1, mem_total: 2, temp: 1, power: 1 }] }));
// the usual: the held machine reports (40 samples), the external one has gone quiet, the second held machine has no probe
const P1 = () => ({ default: pview([mach(SESS, { samples: series() }), mach('my-g4', { external: true, samples: extSamples, installed_at: T0 - 7200000 })]), awork1234: pview([]) });
const setProbe = (def) => ev(`(window.__cg.store.setState({ probe: ${js(def)} }), true)`);
const setSel = (key) => ev(`(window.__cg.store.setState({ monSel: ${js(key)} }), true)`);
const setStore = (patch) => ev(`(window.__cg.store.setState(${js(patch)}), true)`);
const SNAP = `(() => { const t = ${g('mon-state')}; const i = ${g('btn-probe-install')}; const s = ${g('btn-probe-stop')};
  return { tag: t.textContent, kind: ['ok', 'running', 'err'].find((k) => t.classList.contains(k)) || '', empty: ${g('mon-empty')}.hidden ? null : ${g('mon-empty')}.textContent, body: !${g('mon-body')}.hidden,
    install: i.hidden ? null : [i.textContent, i.disabled, i.title], stop: s.hidden ? null : s.title, picker: ${g('mon-machines')}.hidden ? 0 : ${g('mon-machines')}.querySelectorAll('[data-part=machine]').length }; })()`;
const snap = () => ev(SNAP);
/** The card in a state: the probe views, the pick and what the card says (the answer is waited for, then compared whole). */
async function scene(name, def, want, sel = null) {
  await setProbe(def);
  await setSel(sel);
  const ok = await until(`JSON.stringify(${SNAP}) === ${js(JSON.stringify(want))}`);
  check(name, ok, JSON.stringify(await snap()));
}
const untilVal = async (read, want, ms = 15000) => { const end = Date.now() + ms; let got; for (;;) { try { got = await read(); } catch { got = undefined; } if (JSON.stringify(got) === JSON.stringify(want)) return [true, got]; if (Date.now() > end) return [false, got]; await sleep(100); } };
const updatedText = () => ev(`${g('mon-updated')}.textContent`);
const pickerOf = () => ev(`Array.from(${g('mon-machines')}.querySelectorAll('[data-part=machine]')).map((b) => [b.dataset.key, b.getAttribute('aria-pressed'), b.querySelector('[data-part=machine-dot]').dataset.dot, b.title, b.getAttribute('aria-label')])`);
const tileSel = (key) => `[data-part=mon-tile][data-key=${key}]`;
const tilesOf = () => ev(`Array.from(document.querySelectorAll('#mon-grid [data-part=mon-tile]')).map((t) => [t.dataset.key, t.querySelector('[data-part=mon-k]').textContent, t.querySelector('[data-part=mon-v]').textContent, (t.querySelector('[data-part=mon-sub]') || {}).textContent || null])`);
const tileInfo = (key) => ev(`(() => { const t = document.querySelector('${tileSel(key)}'); if (!t) return null; const m = t.querySelector('[data-part=meter]'); const n = t.querySelector('[data-part=meter-note]'); const s = t.querySelector('[data-part=spark]');
  return { meter: m ? { level: m.dataset.level || '', width: Math.round(parseFloat(m.querySelector('[data-part=meter-fill]').style.width) * 10) / 10, now: m.getAttribute('aria-valuenow'), min: m.getAttribute('aria-valuemin'), max: m.getAttribute('aria-valuemax'), role: m.getAttribute('role'), label: m.getAttribute('aria-label'), note: n.textContent } : null,
    spark: s ? s.getAttribute('aria-label') : null, subTitle: (t.querySelector('[data-part=mon-sub]') || {}).title || null }; })()`);
const sparkOf = (key) => ev(`(() => { const box = document.querySelector('${tileSel(key)} [data-part=spark]'); if (!box) return null; const svg = box.querySelector('svg'); const a = (e, n) => e.getAttribute(n);
  return { w: a(svg, 'width'), h: a(svg, 'height'), vb: a(svg, 'viewBox'), box: box.clientWidth, tab: box.tabIndex, nodes: Array.from(svg.children).map((e) => e.tagName),
    lines: Array.from(svg.querySelectorAll('line')).map((l) => [a(l, 'x1'), a(l, 'x2'), a(l, 'y1'), a(l, 'y2'), l.style.stroke, a(l, 'stroke-width')]),
    polys: Array.from(svg.querySelectorAll('polyline')).map((p) => [a(p, 'points'), p.style.stroke, a(p, 'fill'), a(p, 'stroke-width'), a(p, 'stroke-linejoin'), a(p, 'stroke-linecap')]),
    dots: Array.from(svg.querySelectorAll('circle')).map((c) => [a(c, 'cx'), a(c, 'cy'), a(c, 'r'), c.style.fill, c.style.stroke, a(c, 'stroke-width')]),
    tip: (() => { const t = box.querySelector('[data-part=spark-tip]'); return { hidden: t.hidden, text: t.textContent, left: t.style.left, strong: (t.querySelector('strong') || {}).textContent || null }; })() }; })()`);
// the geometry, written out once more here (not taken from the page): w wide, 44 high, 5 px padding
const gx = (i, n, w) => (n < 2 ? w - 5 : 5 + (i / (n - 1)) * (w - 10));
const gy = (v, max, h = 44) => h - 5 - (Math.min(max, Math.max(0, v)) / max) * (h - 10);
const runsOf = (vals, max, w) => { const out = []; let seg = []; vals.forEach((v, i) => { if (v == null || !Number.isFinite(v)) { if (seg.length > 1) out.push(seg.join(' ')); seg = []; return; } seg.push(`${gx(i, vals.length, w).toFixed(1)},${gy(v, max).toFixed(1)}`); }); if (seg.length > 1) out.push(seg.join(' ')); return out; };
const hoverTile = (key, index, n) => ev(`(() => { const box = document.querySelector('${tileSel(key)} [data-part=spark]'); const r = box.getBoundingClientRect(); const t = ${index} / ${n - 1};
  box.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + 5 + t * (r.width - 10), clientY: r.top + 20 })); return true; })()`);
const timeText = (ts) => ev(`new Date(${ts}).toLocaleTimeString()`);

// ---------- the head ----------
await setProbe(P1());
await setSel(null);
await until(`${g('mon-state')}.textContent === '运行中'`);
const head = await ev(`(() => { const c = document.querySelector('[data-part=monitor-card]'); const cb = ${g('probe-auto')}; const sel = ${g('probe-interval')};
  return { title: c.querySelector('h2').textContent, auto: [cb.type, cb.checked, cb.closest('label').textContent.trim()], interval: [sel.closest('[data-part=inline-select]').firstChild.textContent.trim(), sel.querySelector('[data-part=select-label]').textContent],
    buttons: ['btn-probe-install', 'btn-probe-external', 'btn-probe-stop', 'btn-mon-trend'].map((id) => { const b = document.getElementById(id); return [b.textContent, b.hidden, b.disabled]; }),
    order: Array.from(c.querySelectorAll('[data-part=card-head] button, [data-part=card-head] input, [data-part=card-head] [data-part=mon-state]')).map((e) => e.id).filter(Boolean),
    group: [${g('mon-machines')}.getAttribute('role'), ${g('mon-machines')}.getAttribute('aria-label')], cls: c.classList.contains('monitor-card') }; })()`);
check('the head: 机器监控, the state tag, 抢到后自动安装 (a checkbox, on as the panel holds it), 上报间隔 (15 秒), the four buttons in their order',
  head.title === '机器监控' && JSON.stringify(head.auto) === JSON.stringify(['checkbox', true, '抢到后自动安装']) && head.interval[0] === '上报间隔' && head.interval[1] === '15 秒'
  && JSON.stringify(head.order) === JSON.stringify(['mon-state', 'probe-auto', 'probe-interval', 'btn-probe-install', 'btn-probe-external', 'btn-probe-stop', 'btn-mon-trend']), JSON.stringify(head));
check('the buttons: 重装探针 (the probe is installed), 监控其他机器 never shown, 停止监控, 历史趋势', JSON.stringify(head.buttons) === JSON.stringify([['重装探针', false, false], ['监控其他机器', true, false], ['停止监控', false, false], ['历史趋势', false, false]]), JSON.stringify(head.buttons));
check('the row of machines is a group named 监控的机器', JSON.stringify(head.group) === JSON.stringify(['group', '监控的机器']));

// ---------- a machine that reports ----------
check('the held machine reports: 运行中 in green, the line says when and how often', await until(`${g('mon-updated')}.textContent === '${SESS} · 最近上报 5 秒前 · 每 15 秒'`) && (await snap()).kind === 'ok' && (await snap()).tag === '运行中' && (await snap()).empty === null && (await snap()).body, JSON.stringify([await snap(), await updatedText()]));
check('the tiles in their order, with the figures of the newest sample', JSON.stringify(await tilesOf()) === JSON.stringify([
  ['gpu', 'GPU 利用率', '7%', 'NVIDIA A100-SXM4-40GB · 61°C · 268 W'], ['vram', '显存', '31.0 / 40.0 GB', null], ['cpu', 'CPU', '53%', '12 核 · 负载 2.5'],
  ['ram', '内存', '21.7 / 83.5 GB', null], ['disk', '磁盘', '48.0 / 235.7 GB', null]]), JSON.stringify(await tilesOf()));
const tv = await tileInfo('vram');
check('显存: a bar of 77 % (the share used), its note, the ARIA values and a label', JSON.stringify(tv.meter) === JSON.stringify({ level: '', width: 77.4, now: '77', min: '0', max: '100', role: 'meter', label: '显存已用 77%', note: '77%' }), JSON.stringify(tv.meter));
const tg = await tileInfo('gpu');
check('GPU 利用率 and CPU have a chart and no bar; the disk has a bar and no chart; the detail line has its text as a title',
  tg.meter === null && (await tileInfo('cpu')).meter === null && (await tileInfo('disk')).spark === null && (await tileInfo('disk')).meter.note === '20%' && tg.subTitle === 'NVIDIA A100-SXM4-40GB · 61°C · 268 W');
check('the chart is a focusable box named by its tile, its figure and the keys', tg.spark === 'GPU 利用率最近 30 分钟趋势，当前 7%，用左右方向键查看各时间点' && (await sparkOf('gpu')).tab === 0, tg.spark);

// ---------- the charts: the nodes ----------
const sg = await sparkOf('gpu');
const W = Number(sg.w);
const utils = series().map((s) => s.gpus[0].util);
check('the chart is drawn at its box\'s width (80 at least), 44 high, with a view box of that size', W === Math.max(80, sg.box) && sg.h === '44' && sg.vb === `0 0 ${W} 44`, JSON.stringify([sg.w, sg.box, sg.h, sg.vb]));
check('the nodes: the baseline, the line, the dot of the newest value', JSON.stringify(sg.nodes) === JSON.stringify(['line', 'polyline', 'circle']), JSON.stringify(sg.nodes));
check('the baseline: from 5 px to 5 px short of the right edge, 5 px above the bottom, 1 px, in the variable for it', JSON.stringify(sg.lines) === JSON.stringify([['5', String(W - 5), '39', '39', 'var(--spark-base)', '1']]), JSON.stringify(sg.lines));
check('the line: the points of the 40 values on a 0 to 100 scale (one decimal), 2 px, grey, round', JSON.stringify(sg.polys) === JSON.stringify([[runsOf(utils, 100, W)[0], 'var(--spark-line)', 'none', '2', 'round', 'round']]), JSON.stringify(sg.polys).slice(0, 400));
check('the dot: on the newest value, 4 px, the accent fill, a ring of the ground', sg.dots.length === 1 && sg.dots[0][0] === String(gx(39, 40, W)) && sg.dots[0][1] === String(gy(7, 100)) && sg.dots[0][2] === '4' && sg.dots[0][3] === 'var(--spark-dot)' && sg.dots[0][4] === 'var(--chart-ring)' && sg.dots[0][5] === '2', JSON.stringify(sg.dots));
const sv = await sparkOf('vram');
check('显存\'s chart: the values in GB on a scale up to the total (40 GB)', JSON.stringify(sv.polys.map((p) => p[0])) === JSON.stringify(runsOf(series().map((s) => s.gpus[0].mem_used / 1024), 40, Number(sv.w))), JSON.stringify(sv.polys).slice(0, 300));
check('CPU\'s and 内存\'s too (percent; GB up to the total)', JSON.stringify((await sparkOf('cpu')).polys.map((p) => p[0])) === JSON.stringify(runsOf(series().map((s) => s.cpu), 100, Number((await sparkOf('cpu')).w)))
  && JSON.stringify((await sparkOf('ram')).polys.map((p) => p[0])) === JSON.stringify(runsOf(series().map((s) => s.mem_used / GIB), 83.5, Number((await sparkOf('ram')).w))));
check('a chart covers the last 30 minutes: 40 samples at 15 s are 120 at most, so all 40 are drawn (40 points)', (sg.polys[0][0].match(/ /g) || []).length === 39);
// two samples, the extremes: the points can be written out
await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 2, { cpu: 0 }), sampleAt(1, 2, { cpu: 100 })] })]), awork1234: pview([]) });
await until(`document.querySelectorAll('${tileSel('cpu')} polyline').length === 1 && document.querySelector('${tileSel('cpu')} polyline').getAttribute('points').startsWith('5.0,39.0')`);
const sTwo = await sparkOf('cpu');
check('two values, 0 and 100: the line runs from the bottom left corner of the plot to the top right (5.0,39.0 to W-5,5.0)', sTwo.polys.length === 1 && sTwo.polys[0][0] === `5.0,39.0 ${(Number(sTwo.w) - 5).toFixed(1)},5.0` && sTwo.dots[0][0] === String(Number(sTwo.w) - 5) && sTwo.dots[0][1] === '5', JSON.stringify(sTwo.polys));
// one sample: no line, the dot at the right end; a value outside the scale is held to the edge
await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 1, { cpu: 250 })] })]), awork1234: pview([]) });
await until(`document.querySelectorAll('${tileSel('cpu')} circle').length === 1 && document.querySelectorAll('${tileSel('cpu')} polyline').length === 0`);
const sOne = await sparkOf('cpu');
check('one sample: no line (a line needs two), the dot at the right end; 250 % is held to the top of the scale', sOne.polys.length === 0 && sOne.dots[0][0] === String(Number(sOne.w) - 5) && sOne.dots[0][1] === '5' && JSON.stringify(sOne.nodes) === JSON.stringify(['line', 'circle']), JSON.stringify([sOne.polys, sOne.dots]));
// a gap: two runs, the dot on the last value that there is
const gapped = [10, 20, null, 40, 50, null].map((cpu, i) => sampleAt(i, 6, { cpu }));
await setProbe({ default: pview([mach(SESS, { samples: gapped })]), awork1234: pview([]) });
await until(`document.querySelectorAll('${tileSel('cpu')} polyline').length === 2`);
const sgap = await sparkOf('cpu');
check('a sample without a value breaks the line in two; the dot is on the last value there is (the 5th)', JSON.stringify(sgap.polys.map((p) => p[0])) === JSON.stringify(runsOf([10, 20, null, 40, 50, null], 100, Number(sgap.w))) && sgap.dots.length === 1 && sgap.dots[0][0] === String(gx(4, 6, Number(sgap.w))) && sgap.dots[0][1] === String(gy(50, 100)), JSON.stringify([sgap.polys, sgap.dots]));
check('and the tile says - for a value that is missing now', (await tilesOf()).find((t) => t[0] === 'cpu')[2] === '-');

// ---------- the chart under the pointer and under the keys ----------
await setProbe(P1());
await until(`document.querySelectorAll('${tileSel('gpu')} polyline').length === 1`);
await hoverTile('gpu', 10, 40);
const H = await (async () => { await until(`!document.querySelector('${tileSel('gpu')} [data-part=spark-tip]').hidden`); return sparkOf('gpu'); })();
const w10 = Number(H.w);
check('the pointer on a chart picks the value under it: a crosshair, the dot on that value, a tooltip with the figure and the time',
  H.tip.strong === '30%' && H.tip.text === `30%${await timeText(T0 - 5000 - 29 * 15000)}` && H.dots.length === 1 && H.dots[0][0] === String(gx(10, 40, w10)) && H.dots[0][1] === String(gy(30, 100))
  && H.lines.length === 2 && JSON.stringify(H.lines[1]) === JSON.stringify([String(gx(10, 40, w10)), String(gx(10, 40, w10)), '1', '43', 'var(--spark-cross)', '1']) && JSON.stringify(H.nodes) === JSON.stringify(['line', 'polyline', 'line', 'circle']), JSON.stringify([H.tip, H.dots, H.lines]));
check('the tooltip sits under the picked value, 40 px from the edges at the most', Math.abs(parseFloat(H.tip.left) - Math.min(w10 - 40, Math.max(40, gx(10, 40, w10)))) < 0.001 && H.tip.left.endsWith('px'), H.tip.left);
await hoverTile('gpu', 0, 40);
await until(`document.querySelector('${tileSel('gpu')} [data-part=spark-tip]').style.left === '40px'`);
check('at the left end the tooltip keeps its 40 px', (await sparkOf('gpu')).tip.left === '40px' && (await sparkOf('gpu')).tip.strong === '0%');
await ev(`(document.querySelector('${tileSel('gpu')} [data-part=spark]').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null })), true)`);
check('the pointer leaving takes the crosshair and the tooltip away, and the dot goes back to the newest value', await until(`document.querySelector('${tileSel('gpu')} [data-part=spark-tip]').hidden && document.querySelectorAll('${tileSel('gpu')} circle').length === 1 && document.querySelectorAll('${tileSel('gpu')} line').length === 1`) && (await sparkOf('gpu')).dots[0][0] === String(gx(39, 40, w10)));
// keys
await ev(`(document.querySelector('${tileSel('gpu')} [data-part=spark]').focus(), true)`);
check('focus on a chart shows the newest value (7%)', await until(`document.querySelector('${tileSel('gpu')} [data-part=spark-tip] strong') && document.querySelector('${tileSel('gpu')} [data-part=spark-tip] strong').textContent === '7%'`));
const key = (k) => ev(`(document.querySelector('${tileSel('gpu')} [data-part=spark]').dispatchEvent(new KeyboardEvent('keydown', { key: ${js(k)}, bubbles: true, cancelable: true })), true)`);
await key('ArrowLeft');
check('ArrowLeft picks the one before (94%)', await until(`document.querySelector('${tileSel('gpu')} [data-part=spark-tip] strong').textContent === '94%'`));
await key('ArrowRight');
await key('ArrowRight');
check('ArrowRight goes back and stops at the newest (7%)', await until(`document.querySelector('${tileSel('gpu')} [data-part=spark-tip] strong').textContent === '7%'`));
await key('Home');
check('another key does nothing', (await sparkOf('gpu')).tip.strong === '7%');
await ev(`(document.querySelector('${tileSel('gpu')} [data-part=spark]').blur(), true)`);
check('leaving the chart (blur) takes the tooltip away', await until(`document.querySelector('${tileSel('gpu')} [data-part=spark-tip]').hidden`));
// a pick on a value that is missing
await setProbe({ default: pview([mach(SESS, { samples: gapped })]), awork1234: pview([]) });
await until(`document.querySelectorAll('${tileSel('cpu')} polyline').length === 2`);
await hoverTile('cpu', 2, 6);
check('a picked value that is missing says 无数据 and has no dot', await until(`!document.querySelector('${tileSel('cpu')} [data-part=spark-tip]').hidden && document.querySelector('${tileSel('cpu')} [data-part=spark-tip] strong').textContent === '无数据'`) && (await sparkOf('cpu')).dots.length === 0);
await ev(`(document.querySelector('${tileSel('cpu')} [data-part=spark]').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null })), true)`);
// the pick stays when a new sample comes, and is held to the series when it gets shorter
await setProbe(P1());
await until(`document.querySelectorAll('${tileSel('gpu')} polyline').length === 1`);
await hoverTile('gpu', 39, 40);
await until(`!document.querySelector('${tileSel('gpu')} [data-part=spark-tip]').hidden`);
await emit('probe', { account: 'default', session: SESS, sample: sampleAt(40, 41, { ts: T0, gpus: [{ index: 0, name: 'NVIDIA A100-SXM4-40GB', util: 55, mem_used: 20000, mem_total: 40960, temp: 61, power: 268 }] }) });
check('a new sample: the tile follows (55%), the pick stays on its value', await until(`${q(tileSel('gpu') + ' [data-part=mon-v]')}.textContent === '55%'`) && !(await sparkOf('gpu')).tip.hidden);
await ev(`(document.querySelector('${tileSel('gpu')} [data-part=spark]').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null })), true)`);

// ---------- the bars ----------
const lvl = async (name, o, want) => {
  await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 1, o)] })]), awork1234: pview([]) });
  const read = () => Promise.all(['vram', 'ram', 'disk'].map((k) => tileInfo(k).then((x) => x && [x.meter.level, x.meter.width, x.meter.note])));
  const [ok, got] = await untilVal(read, want);
  check(name, ok, JSON.stringify(got));
};
const gpuMem = (used) => [{ index: 0, name: 'g', util: 1, mem_used: used, mem_total: 1000, temp: 1, power: 1 }];
await lvl('bars below 80 %: the plain fill and the share in the note', { gpus: gpuMem(790), mem_used: 10 * GIB, mem_total: 100 * GIB, disk_used: 50 * GIB, disk_total: 100 * GIB }, [['', 79, '79%'], ['', 10, '10%'], ['', 50, '50%']]);
await lvl('from 80 %: warn (偏高); from 95 %: crit (接近上限)', { gpus: gpuMem(800), mem_used: 80 * GIB, mem_total: 100 * GIB, disk_used: 95 * GIB, disk_total: 100 * GIB }, [['warn', 80, '偏高'], ['warn', 80, '偏高'], ['crit', 95, '接近上限']]);
await lvl('94.9 % is still warn; 100 % and above is crit, the fill held to 100 %', { gpus: gpuMem(949), mem_used: 150 * GIB, mem_total: 100 * GIB, disk_used: 100 * GIB, disk_total: 100 * GIB }, [['warn', 94.9, '偏高'], ['crit', 100, '接近上限'], ['crit', 100, '接近上限']]);
// a missing total: no tile and no bar
await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 1, { mem_total: null, disk_total: 0, gpus: [{ index: 0, name: 'g', util: 5, mem_used: 5, mem_total: 0, temp: null, power: null }] })] })]), awork1234: pview([]) });
await until(`document.querySelectorAll('#mon-grid [data-part=mon-tile]').length === 2`);
check('a GPU without a total has no 显存; no memory total: no 内存; no disk total: no 磁盘; a temperature and power that are missing leave the detail line', JSON.stringify(await tilesOf()) === JSON.stringify([['gpu', 'GPU 利用率', '5%', 'g'], ['cpu', 'CPU', '20%', '12 核 · 负载 2.5']]), JSON.stringify(await tilesOf()));
await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 1, { gpus: [] })] })]), awork1234: pview([]) });
await until(`!document.querySelector('${tileSel('gpu')}')`);
check('no GPU on the machine: no GPU tiles at all, CPU first', JSON.stringify((await tilesOf()).map((t) => t[0])) === JSON.stringify(['cpu', 'ram', 'disk']));
await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 1, { gpus: [{ index: 0, name: 'A', util: 10, mem_used: 1, mem_total: 2, temp: 70.4, power: null }, { index: 1, name: 'B', util: 1, mem_used: 1, mem_total: 2, temp: 1, power: 1 }] })] })]), awork1234: pview([]) });
await until(`document.querySelector('${tileSel('gpu')} [data-part=mon-sub]') && document.querySelector('${tileSel('gpu')} [data-part=mon-sub]').textContent.includes('共 2 块')`);
check('two GPUs: the first is shown, the detail says how many (· 共 2 块); a missing power is left out', (await tilesOf())[0][3] === 'A · 70°C · 共 2 块', JSON.stringify((await tilesOf())[0]));
await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 1, { cpu: null, cores: null, load1: null })] })]), awork1234: pview([]) });
await until(`${q(tileSel('cpu') + ' [data-part=mon-sub]')}.textContent === '- 核 · 负载 -'`);
check('cores and load that are missing read -', (await tilesOf()).find((t) => t[0] === 'cpu').slice(2).join('|') === '-|- 核 · 负载 -');

// ---------- the data table ----------
await setProbe(P1());
await until(`${g('mon-state')}.textContent === '运行中'`);
check('the table is closed: its button says 数据表 and is not expanded, the wrapper is hidden and empty', (await ev(`[${g('btn-mon-table')}.textContent, ${g('btn-mon-table')}.getAttribute('aria-expanded'), ${g('mon-table-wrap')}.hidden, ${g('mon-table-wrap')}.children.length].join('|')`)) === '数据表|false|true|0');
await click('#btn-mon-table');
await until(`!${g('mon-table-wrap')}.hidden`);
const tb = await ev(`(() => { const t = document.querySelector('[data-part=mon-table]'); return { btn: [${g('btn-mon-table')}.textContent, ${g('btn-mon-table')}.getAttribute('aria-expanded')], head: Array.from(t.querySelectorAll('th')).map((x) => x.textContent), rows: Array.from(t.querySelectorAll('tbody tr')).map((r) => Array.from(r.children).map((c) => c.textContent)) }; })()`);
check('open: 收起数据表, expanded; the head with GPU and 显存 columns', JSON.stringify(tb.btn) === JSON.stringify(['收起数据表', 'true']) && JSON.stringify(tb.head) === JSON.stringify(['时间', 'GPU', '显存 (GB)', 'CPU', '内存 (GB)', '磁盘 (GB)']), JSON.stringify([tb.btn, tb.head]));
check('the latest 20 samples, the newest first, each with its time and its figures', tb.rows.length === 20 && JSON.stringify(tb.rows[0]) === JSON.stringify([await timeText(T0 - 5000), '7%', '31.0', '53%', '21.7', '48.0']) && JSON.stringify(tb.rows[1]) === JSON.stringify([await timeText(T0 - 5000 - 15000), '94%', '30.7', '46%', '21.4', '48.0']) && tb.rows[19][0] === (await timeText(T0 - 5000 - 19 * 15000)), JSON.stringify(tb.rows.slice(0, 2)));
check('the table follows a new sample (the newest row is on top, still 20 rows)', await (async () => { await emit('probe', { account: 'default', session: SESS, sample: sampleAt(41, 42, { ts: T0, cpu: 77.4 }) }); return until(`document.querySelectorAll('[data-part=mon-table] tbody tr').length === 20 && document.querySelector('[data-part=mon-table] tbody tr td:nth-child(4)').textContent === '77%'`); })());
await setProbe({ default: pview([mach(SESS, { samples: [sampleAt(0, 2, { gpus: [] }), sampleAt(1, 2, { gpus: [], cpu: null, mem_used: null, disk_used: null })] })]), awork1234: pview([]) });
await until(`JSON.stringify(Array.from(document.querySelectorAll('[data-part=mon-table] th')).map((x) => x.textContent)) === ${js(JSON.stringify(['时间', 'CPU', '内存 (GB)', '磁盘 (GB)']))}`);
check('…and a missing figure reads - (the newest row first)', JSON.stringify(await ev(`Array.from(document.querySelectorAll('[data-part=mon-table] tbody tr')).map((r) => Array.from(r.children).slice(1).map((c) => c.textContent))`)) === JSON.stringify([['-', '-', '-'], ['20%', '10.0', '48.0']]));
check('the table stays open when the machine changes, and keeps its button', await (async () => { await setProbe(P1()); await setSel(MON_KEYS.ext); return until(`!${g('mon-table-wrap')}.hidden && ${g('btn-mon-table')}.textContent === '收起数据表' && document.querySelectorAll('[data-part=mon-table] tbody tr').length === 3`); })());
await click('#btn-mon-table');
check('closed again: 数据表, not expanded, the wrapper hidden and empty', await until(`${g('mon-table-wrap')}.hidden && ${g('btn-mon-table')}.textContent === '数据表' && ${g('btn-mon-table')}.getAttribute('aria-expanded') === 'false' && ${g('mon-table-wrap')}.children.length === 0`));
await setSel(null);

// ---------- the picker ----------
await setProbe(P1());
await until(`document.querySelectorAll('#mon-machines [data-part=machine]').length === 4`);
const pk = await pickerOf();
check('four machines: the two held ones and the third account\'s, then the external one; the first is the shown one; each button says model, session and account (外部 for the external)', JSON.stringify(pk.map((p) => [p[0], p[1], p[4]])) === JSON.stringify([
  [A100, 'true', 'GPU A100（高内存） grab-1765341021 默认账号'], [G4, 'false', 'GPU G4 grab-1765344444 默认账号'], [T4, 'false', 'GPU T4（高内存） grab-1765362222 工作号'], ['default/my-g4', 'false', 'my-g4 外部']]), JSON.stringify(pk));
check('the dots: green for a machine that reports, grey for one with no report, red for one that went quiet; and their titles', JSON.stringify(pk.map((p) => [p[2], p[3]])) === JSON.stringify([['on', '正在上报'], ['idle', '还没有上报'], ['idle', '还没有上报'], ['off', '已离线']]), JSON.stringify(pk.map((p) => [p[2], p[3]])));
check('the row is shown (more than one machine)', await ev(`!${g('mon-machines')}.hidden`));
await click(`#mon-machines [data-key="default/my-g4"]`);
check('a click on the external machine shows it: 离线 in red, its line (外部, the minutes, the time it is forgotten), no 安装探针, 停止监控 with its name, the pick is kept', await until(`${g('mon-state')}.textContent === '离线'`)
  && (await updatedText()) === 'my-g4（外部） · 3 分钟前收到最后一次上报，探针可能已停止；离线满 5 分钟会自动移除' && (await snap()).kind === 'err' && (await snap()).install === null && (await snap()).stop === '停止监控 my-g4' && (await ev(`${CG}.monSel`)) === 'default/my-g4', JSON.stringify([await snap(), await updatedText()]));
check('its tiles: two GPUs (· 共 2 块), the first one\'s name', (await tilesOf())[0][3] === 'NVIDIA RTX PRO 6000 · 61°C · 338 W · 共 2 块', JSON.stringify((await tilesOf())[0]));
check('the pressed button is the external one', JSON.stringify((await pickerOf()).map((p) => p[1])) === JSON.stringify(['false', 'false', 'false', 'true']));
await click(`#mon-machines [data-key="${G4}"]`);
check('a held machine with no probe: 未安装, its words name it (there is more than one machine)', await until(`${g('mon-state')}.textContent === '未安装' && ${g('mon-empty')}.textContent === '还没有在 ${SESS_G4} 上安装探针' && ${g('mon-body')}.hidden`));
await click(`#mon-machines [data-key="${A100}"]`);
check('and back to the first: it reports', await until(`${g('mon-state')}.textContent === '运行中'`));
// a pick that is gone falls back to the first
await setSel('default/gone');
check('a pick that no machine has any more: the first machine is shown', await until(`JSON.stringify(Array.from(${g('mon-machines')}.querySelectorAll('[data-part=machine]')).map((b) => b.getAttribute('aria-pressed'))) === ${js(JSON.stringify(['true', 'false', 'false', 'false']))}`));
await setSel(null);

// ---------- the states of the card ----------
const PU = `https://panel.example.com`;
const cfg0 = await ev(`JSON.stringify(${CG}.probeCfg)`);
const stat0 = await ev(`JSON.stringify(${CG}.statuses)`);
await setStore({ statusLoaded: false });
check('before the status is known: 加载中…, the tag says -, the buttons and the row are hidden', await until(`JSON.stringify(${SNAP}) === ${js(JSON.stringify({ tag: '-', kind: '', empty: '加载中…', body: false, install: null, stop: null, picker: 0 }))}`), JSON.stringify(await snap()));
await setStore({ statusLoaded: true, probeLoaded: false });
check('before the probes are known: the same', await until(`${g('mon-state')}.textContent === '-' && ${g('mon-empty')}.textContent === '加载中…' && ${g('btn-probe-install')}.hidden && ${g('btn-probe-stop')}.hidden && ${g('mon-machines')}.hidden && ${g('mon-body')}.hidden`));
await setStore({ probeLoaded: true, probeCfg: null });
check('before the settings are known: the same; the checkbox is off and the interval is the first (5 秒)', await until(`${g('mon-state')}.textContent === '-' && ${g('mon-empty')}.textContent === '加载中…' && ${g('btn-probe-install')}.hidden`) && !(await ev(`${g('probe-auto')}.checked`)) && (await ev(`document.querySelector('#probe-interval [data-part=select-label]').textContent`)) === '5 秒');
await setStore({ probeCfg: JSON.parse(cfg0) });
const N = (o) => ({ tag: '', kind: '', empty: null, body: false, install: null, stop: null, picker: 0, ...o });
await setStore({ statuses: {} });
await scene('no machine held and none monitored: 没有机器, its words, nothing to press', { default: pview([]), awork1234: pview([]) }, N({ tag: '没有机器', empty: '没有持有的机器，也没有在监控其他机器' }));
await setStore({ statuses: JSON.parse(stat0) });
await scene('three held machines, no probe: the first held is shown, 未安装, 还没有在 … 上安装探针, 安装探针 with its title, no 停止监控, a row of three',
  { default: pview([]), awork1234: pview([]) }, N({ tag: '未安装', empty: `还没有在 ${SESS} 上安装探针`, install: ['安装探针', false, `安装 ${SESS} 的探针`], picker: 3 }));
await setStore({ probeCfg: { ...JSON.parse(cfg0), public_url: '' } });
await scene('no address to report to: it says to open the panel by its domain', { default: pview([]), awork1234: pview([]) }, N({ tag: '未安装', empty: '用域名打开面板后才能安装探针', install: ['安装探针', false, `安装 ${SESS} 的探针`], picker: 3 }));
await setStore({ probeCfg: JSON.parse(cfg0) });
await setStore({ statuses: { default: { ...JSON.parse(stat0).default, machines: JSON.parse(stat0).default.machines.slice(0, 1) } } });
await scene('one machine held, no probe: still 未安装, the words do not name it, no row of buttons', { default: pview([]), awork1234: pview([]) }, N({ tag: '未安装', empty: '还没有安装探针', install: ['安装探针', false, `安装 ${SESS} 的探针`], picker: 0 }));
await setStore({ statuses: JSON.parse(stat0) });
await scene('being installed, nothing reported yet: 安装中… in blue, waiting for the first report, 安装探针 switched off',
  { default: pview([mach(SESS, { installed: false, installing: true })]), awork1234: pview([]) }, N({ tag: '安装中…', kind: 'running', empty: '等待第一次上报…', install: ['安装探针', true, `安装 ${SESS} 的探针`], stop: `停止监控 ${SESS}`, picker: 3 }));
await scene('installed, nothing reported yet: 等待上报 in blue, 重装探针', { default: pview([mach(SESS)]), awork1234: pview([]) }, N({ tag: '等待上报', kind: 'running', empty: '等待第一次上报…', install: ['重装探针', false, `重装 ${SESS} 的探针`], stop: `停止监控 ${SESS}`, picker: 3 }));
await scene('the install failed: 安装失败 in red and the panel\'s reason', { default: pview([mach(SESS, { installed: false, error: 'colab exec 超时（测试）' })]), awork1234: pview([]) }, N({ tag: '安装失败', kind: 'err', empty: 'colab exec 超时（测试）', install: ['安装探针', false, `安装 ${SESS} 的探针`], stop: `停止监控 ${SESS}`, picker: 3 }));
await scene('the install failed without a reason: just 安装失败', { default: pview([mach(SESS, { installed: false })]), awork1234: pview([]) }, N({ tag: '安装失败', kind: 'err', empty: '安装失败', install: ['安装探针', false, `安装 ${SESS} 的探针`], stop: `停止监控 ${SESS}`, picker: 3 }));
await scene('an external machine that has not reported: its name in the words, nothing to install (the panel did not create it), 停止监控',
  { default: pview([mach('my-g4', { external: true })]), awork1234: pview([]) }, N({ tag: '等待上报', kind: 'running', empty: '等待外部机器 my-g4 第一次上报…', install: null, stop: '停止监控 my-g4', picker: 4 }), 'default/my-g4');
await scene('reporting: 运行中 in green, the tiles, 重装探针 and 停止监控', P1(), N({ tag: '运行中', kind: 'ok', body: true, install: ['重装探针', false, `重装 ${SESS} 的探针`], stop: `停止监控 ${SESS}`, picker: 4 }));
await scene('reinstalling a machine that reports: 安装中… in blue over the tiles, 重装探针 switched off', { default: pview([mach(SESS, { installing: true, samples: series() })]), awork1234: pview([]) }, N({ tag: '安装中…', kind: 'running', body: true, install: ['重装探针', true, `重装 ${SESS} 的探针`], stop: `停止监控 ${SESS}`, picker: 3 }));
await scene('being installed with older samples and not installed: 安装中…, no line under the tiles', { default: pview([mach(SESS, { installed: false, installing: true, samples: series(3) })]), awork1234: pview([]) }, N({ tag: '安装中…', kind: 'running', body: true, install: ['安装探针', true, `安装 ${SESS} 的探针`], stop: `停止监控 ${SESS}`, picker: 3 }));
check('…and the line is empty', (await updatedText()) === '');

// ---------- online, offline, the clock ----------
await setProbe(P1());
await setSel(null);
await until(`${g('mon-updated')}.textContent === '${SESS} · 最近上报 5 秒前 · 每 15 秒'`);
await setClock(T0 + 40000);
check('45 s of silence at 15 s: still 运行中, the line counts (45 秒前)', await until(`${g('mon-updated')}.textContent === '${SESS} · 最近上报 45 秒前 · 每 15 秒'`) && (await snap()).tag === '运行中');
await setClock(T0 + 40001);
check('a moment more: 离线 in red, the line says the probe may have stopped (a held machine is not forgotten)', await until(`${g('mon-state')}.textContent === '离线'`) && (await snap()).kind === 'err' && (await updatedText()) === `${SESS} · 45 秒前收到最后一次上报，探针可能已停止`, await updatedText());
check('its dot turns red with the title 已离线', JSON.stringify((await pickerOf())[0].slice(2, 4)) === JSON.stringify(['off', '已离线']));
await setClock(T0 + 3600000 * 2 + 5000);
check('hours later: 2 小时前', await until(`${g('mon-updated')}.textContent.includes('2 小时前收到最后一次上报')`));
await setClock(T0 + 600000);
check('minutes: 10 分钟前', await until(`${g('mon-updated')}.textContent.includes('10 分钟前收到最后一次上报')`));
await emit('probe', { account: 'default', session: SESS, sample: sampleAt(40, 41, { ts: T0 + 600000 - 2000 }) });
check('a report: back to 运行中, 2 秒前, the dot is green again', await until(`${g('mon-state')}.textContent === '运行中' && ${g('mon-updated')}.textContent === '${SESS} · 最近上报 2 秒前 · 每 15 秒'`) && (await pickerOf())[0][2] === 'on');
await setProbe({ default: pview([mach(SESS, { samples: series() })], { interval_secs: 60 }), awork1234: pview([]) });
await setClock(T0 + 170000);
check('with a 60 s interval the limit is 180 s: at 175 s of silence it still reports (2 分钟前 · 每 60 秒), the dot is green', await until(`${g('mon-updated')}.textContent === '${SESS} · 最近上报 2 分钟前 · 每 60 秒'`) && (await snap()).tag === '运行中' && (await pickerOf())[0][2] === 'on');
await setClock(T0 + 175001);
check('…a moment later it is offline', await until(`${g('mon-state')}.textContent === '离线'`) && (await pickerOf())[0][2] === 'off');
await setClock(T0);
await setProbe(P1());
// the external machine: it is forgotten after a while (the panel says how long); without that figure the line does not say it
await setSel(MON_KEYS.ext);
await until(`${g('mon-state')}.textContent === '离线'`);
await setProbe({ default: pview([mach('my-g4', { external: true, samples: extSamples })], { external_forget_secs: 0 }), awork1234: pview([]) });
check('no forgetting time from the panel: the line ends at 探针可能已停止', await until(`${g('mon-updated')}.textContent === 'my-g4（外部） · 3 分钟前收到最后一次上报，探针可能已停止'`), await updatedText());
await setClock(T0 - 190000);
await until(`${g('mon-state')}.textContent === '运行中'`);
check('a machine that is heard from lately: 运行中, its line says 外部 and the interval', (await updatedText()) === 'my-g4（外部） · 最近上报 10 秒前 · 每 15 秒', await updatedText());
await setClock(T0);
await setProbe(P1());
await setSel(null);

// ---------- the events ----------
await until(`${g('mon-updated')}.textContent === '${SESS} · 最近上报 5 秒前 · 每 15 秒'`);
await emit('probe', { account: 'default', session: SESS, sample: sampleAt(40, 41, { ts: T0 - 1000, cpu: 12.6 }) });
check('a probe event for the machine shown: the tile (13%), the line (1 秒前)', await until(`${q(tileSel('cpu') + ' [data-part=mon-v]')}.textContent === '13%' && ${g('mon-updated')}.textContent === '${SESS} · 最近上报 1 秒前 · 每 15 秒'`));
await emit('probe', { account: 'default', session: 'my-g4', sample: { ...extSamples[0], ts: T0 - 500 } });
check('one for another machine: the shown one stays, the dot of that one turns green', await until(`document.querySelector('#mon-machines [data-key="default/my-g4"] [data-part=machine-dot]').dataset.dot === 'on'`) && (await ev(`${q(tileSel('cpu') + ' [data-part=mon-v]')}.textContent`)) === '13%');
const panelReqs = () => ev(`window.__reqs.filter((r) => !r[0].startsWith('/mock/')).length`);
const reqsBefore = await panelReqs();
await emit('probe', { account: 'default', session: 'nobody', sample: sampleAt(40, 41) });
await emit('probe', { account: 'awork1234', session: SESS, sample: sampleAt(40, 41) });
await emit('probe', { account: 'default', session: SESS, sample: sampleAt(40, 41, { ts: T0 - 700, cpu: 20 }) });
check('a probe event for a machine or an account that is not known is ignored (the next one is drawn: 20%)', await until(`${q(tileSel('cpu') + ' [data-part=mon-v]')}.textContent === '20%'`) && (await ev(`${CG}.probe.default.machines.length`)) === 2);
check('a probe event asks the panel for nothing', (await panelReqs()) === reqsBefore);
// probe_state: a machine that stays keeps its samples, a new install starts empty
await emit('probe_state', { account: 'default', state: pview([{ session: SESS, external: false, installed: true, installing: true, error: null, installed_at: T0 - 3600000, samples: [] }, { session: 'my-g4', external: true, installed: true, installing: false, error: null, installed_at: T0 - 7200000, samples: [] }]) });
check('a probe_state event: the machines come from it, the ones that stay (same install) keep their samples: still reporting, now 安装中… over the tiles', await until(`${g('mon-state')}.textContent === '安装中…' && !${g('mon-body')}.hidden`) && (await ev(`${CG}.probe.default.machines[0].samples.length`)) > 30);
await emit('probe_state', { account: 'default', state: pview([{ session: SESS, external: false, installed: true, installing: false, error: null, installed_at: T0 - 1000, samples: [] }, { session: 'my-g4', external: true, installed: true, installing: false, error: null, installed_at: T0 - 7200000, samples: [] }]) });
check('a new install (another installed_at) starts without samples: 等待上报', await until(`${g('mon-state')}.textContent === '等待上报' && ${g('mon-empty')}.textContent === '等待第一次上报…' && ${g('mon-body')}.hidden`));
await emit('probe', { account: 'default', session: SESS, sample: sampleAt(0, 1, { ts: T0 - 3000 }) });
check('its first report: 运行中 with the tiles', await until(`${g('mon-state')}.textContent === '运行中' && !${g('mon-body')}.hidden && ${g('mon-updated')}.textContent === '${SESS} · 最近上报 3 秒前 · 每 15 秒'`));
await emit('probe_state', { account: 'default', state: pview([{ session: 'my-g4', external: true, installed: true, installing: false, error: null, installed_at: T0 - 7200000, samples: [] }]) });
check('the machine stopped (it leaves the probe\'s list): the held one is still listed, without a probe (未安装), the external one stays', await until(`${g('mon-state')}.textContent === '未安装'`) && (await ev(`document.querySelectorAll('#mon-machines [data-part=machine]').length`)) === 4);
await emit('probe_state', { account: 'default', state: pview([]) });
check('and the external one gone too: three machines', await until(`document.querySelectorAll('#mon-machines [data-part=machine]').length === 3`));

// ---------- a machine that is released, one that stopped reporting ----------
await setProbe(P1());
await setSel(null);
await until(`${g('mon-state')}.textContent === '运行中'`);
const defStat = await statusOf('default');
await setSel(A100);
await putStatus('default', { machines: defStat.machines.filter((m) => m.name !== SESS) });
check('the held machine is released while its probe still has samples: it is one the panel does not hold now (外部 on its button, in its line), no 安装探针 for it, 停止监控 stays',
  await until(`!!document.querySelector('#mon-machines [data-key="${A100}"] [data-part=machine-tag]') && document.querySelector('#mon-machines [data-key="${A100}"] [data-part=machine-tag]').textContent === '外部'`)
  && await until(`${g('btn-probe-install')}.hidden`) && (await snap()).stop === `停止监控 ${SESS}` && (await updatedText()).startsWith(`${SESS}（外部） · `), JSON.stringify([await snap(), await updatedText()]));
await setSel(null);
check('…it moved behind the machines that are held; the first held machine is shown now (未安装)', await until(`${g('mon-state')}.textContent === '未安装'`) && JSON.stringify((await pickerOf()).map((p) => p[0])) === JSON.stringify([G4, T4, A100, 'default/my-g4']), JSON.stringify(await pickerOf()));
await emit('status', { account: 'default', status: defStat });
check('held again: back with its account tag and its model', await until(`document.querySelector('#mon-machines [data-key="${A100}"] [data-part=machine-tag]').textContent === '默认账号'`) && (await ev(`document.querySelector('#mon-machines [data-key="${A100}"] [data-part=machine-sid]').textContent`)) === SESS);

// ---------- the settings ----------
const putsOf = () => reqs(/^PUT .*\/api\/probe\/settings/);
const getsOf = () => reqs(/^GET .*\/api\/probe\/settings/);
const p0 = (await putsOf()).length;
const gets0 = (await getsOf()).length;
await click('#probe-auto');
await until(`window.__reqs.filter((r) => r[1] === 'PUT' && /api\\/probe\\/settings/.test(r[0])).length === ${p0 + 1}`);
check('抢到后自动安装 off: the whole settings are sent with the change, a note, and the panel is asked again', (await putsOf()).pop()[2] === `{"auto_install":false,"interval_secs":15,"public_url":"${PU}"}` && await until(`document.getElementById('toast').textContent === '已保存'`) && await until(`window.__reqs.filter((r) => r[1] === 'GET' && /api\\/probe\\/settings/.test(r[0])).length === ${gets0 + 1}`), JSON.stringify(await putsOf()));
check('…the checkbox is off', await until(`!${g('probe-auto')}.checked`));
await click('#probe-auto');
await until(`window.__reqs.filter((r) => r[1] === 'PUT' && /api\\/probe\\/settings/.test(r[0])).length === ${p0 + 2}`);
check('and on again (the checkbox shows it, the body says so)', await until(`${g('probe-auto')}.checked`) && (await putsOf()).pop()[2] === `{"auto_install":true,"interval_secs":15,"public_url":"${PU}"}`);
const optsOf = async () => { await ev(`document.getElementById('probe-interval').click(); true`); await until(`!!document.getElementById('probe-interval').closest('[data-part=select]').querySelector('[data-part=select-list] li')`); const t = await ev(`Array.from(document.getElementById('probe-interval').closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).map((x) => x.textContent.replace(/^✓ /, ''))`); await ev(`document.getElementById('probe-interval').click(); true`); await until(`document.getElementById('probe-interval').getAttribute('aria-expanded') !== 'true'`); return t; };
check('the interval has 5, 15, 30 and 60 seconds', JSON.stringify(await optsOf()) === JSON.stringify(['5 秒', '15 秒', '30 秒', '60 秒']));
const p1n = (await putsOf()).length;
await choose('#probe-interval', '30 秒');
await until(`window.__reqs.filter((r) => r[1] === 'PUT' && /api\\/probe\\/settings/.test(r[0])).length === ${p1n + 1}`);
check('30 秒: sent whole, the dropdown shows it', (await putsOf()).pop()[2] === `{"auto_install":true,"interval_secs":30,"public_url":"${PU}"}` && await until(`document.querySelector('#probe-interval [data-part=select-label]').textContent === '30 秒'`));
await ev(`window.__fail = { re: 'PUT /api/probe/settings', status: 400, error: '上报间隔需在 5～300 秒之间（测试）' }; true`);
await choose('#probe-interval', '5 秒');
check('a refused change: the message in a toast, and the panel is asked: back to 30 秒', await until(`document.getElementById('toast').textContent === '上报间隔需在 5～300 秒之间（测试）'`) && await until(`document.querySelector('#probe-interval [data-part=select-label]').textContent === '30 秒'`));
await click('#probe-auto');
check('a refused checkbox goes back too', await until(`${g('probe-auto')}.checked`));
await ev(`window.__fail = null; true`);
await ev(`(window.__cg.store.setState({ probeCfg: { auto_install: true, interval_secs: 7, public_url: ${js(PU)} } }), true)`);
check('an interval that is none of the four gets an entry of its own at the end, and is the shown one', await until(`document.querySelector('#probe-interval [data-part=select-label]').textContent === '7 秒'`) && JSON.stringify(await optsOf()) === JSON.stringify(['5 秒', '15 秒', '30 秒', '60 秒', '7 秒']));
await choose('#probe-interval', '15 秒');
await until(`${CG}.probeCfg.interval_secs === 15`);
await until(`document.querySelector('#probe-interval [data-part=select-label]').textContent === '15 秒'`);

// ---------- 安装探针 ----------
await setProbe(P1());
await setSel(null);
await until(`${g('mon-state')}.textContent === '运行中'`);
await ev(`window.__slow = { re: 'POST .*/probe/install', ms: 600 }; true`);
await click('#btn-probe-install');
check('重装探针 is switched off while the request runs', await until(`${g('btn-probe-install')}.disabled`));
await ev(`window.__slow = null; true`);
await until(`!${g('btn-probe-install')}.disabled`);
const inst = (await reqs(/^POST .*\/probe\/install/)).pop();
check('it asks the panel to install on the machine shown (its account, its session in the address), and says what the panel answers', inst && /^\/api\/accounts\/default\/probe\/install\?session=grab-1765341021$/.test(inst[0]) && (await toastText()) === '探针已安装', JSON.stringify([inst, await toastText()]));
await ev(`window.__fail = { re: 'POST .*/probe/install', status: 500, error: '安装探针失败（测试）' }; true`);
await click('#btn-probe-install');
check('a failure: the message in a toast, the button is back', await until(`document.getElementById('toast').textContent === '安装探针失败（测试）'`) && await until(`!${g('btn-probe-install')}.disabled`));
await ev(`window.__fail = null; true`);
await setSel(G4);
await until(`${g('mon-state')}.textContent === '未安装'`);
await click('#btn-probe-install');
check('on a machine of the panel with no probe: the same request, for that machine', await until(`window.__reqs.some((r) => r[1] === 'POST' && r[0] === '/api/accounts/default/probe/install?session=${SESS_G4}')`));
await setSel(T4);
await until(`${g('mon-state')}.textContent === '未安装'`);
await click('#btn-probe-install');
check('the second account\'s machine goes to the second account', await until(`window.__reqs.some((r) => r[1] === 'POST' && r[0] === '/api/accounts/awork1234/probe/install?session=${T4.split('/')[1]}')`));
await setSel(MON_KEYS.ext);
await until(`${g('btn-probe-install')}.hidden`);
const installs0 = (await reqs(/^POST .*\/probe\/install/)).length;
await ev(`(${g('btn-probe-install')}.click(), true)`);
check('the external machine has no 安装探针: hidden and switched off, so a press sends nothing', await ev(`${g('btn-probe-install')}.hidden && ${g('btn-probe-install')}.disabled`) && (await reqs(/^POST .*\/probe\/install/)).length === installs0);
await setSel(null);

// ---------- 停止监控 ----------
await ev(`window.__stub = [{ re: 'POST .*/probe/stop', json: { stopped: true } }]; true`);
await click('#btn-probe-stop');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('停止监控 asks first: the machine, what the probe does, and that the history stays; the OK button says 停止监控 and is the grape one', (await modalMsg()) === `停止监控 ${SESS}？探针会在下一次上报时退出，已保存的历史数据不受影响。` && (await ev(`${top}.querySelector('button[type=submit]').textContent`)) === '停止监控' && await ev(`${top}.querySelector('button[type=submit]').className.includes('bg-grape')`), await modalMsg());
const stops0 = (await reqs(/^POST .*\/probe\/stop/)).length;
await confirmCancel();
await until(`document.querySelectorAll('[role=dialog]').length === 0`);
check('取消: nothing sent, the button is back', (await reqs(/^POST .*\/probe\/stop/)).length === stops0 && !(await ev(`${g('btn-probe-stop')}.disabled`)));
await ev(`window.__slow = { re: 'POST .*/probe/stop', ms: 600 }; true`);
await click('#btn-probe-stop');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
check('while it is sent 停止监控 is switched off', await until(`${g('btn-probe-stop')}.disabled`));
await ev(`window.__slow = null; true`);
await until(`!${g('btn-probe-stop')}.disabled`);
const stop1 = (await reqs(/^POST .*\/probe\/stop/)).pop();
check('OK: the session is sent to the machine\'s account, the toast says 已停止监控 with its name', stop1 && stop1[0] === '/api/accounts/default/probe/stop' && stop1[2] === `{"session":"${SESS}"}` && (await toastText()) === `已停止监控 ${SESS}`, JSON.stringify([stop1, await toastText()]));
await ev(`window.__stub = []; window.__fail = { re: 'POST .*/probe/stop', status: 500, error: '停止失败（测试）' }; true`);
await click('#btn-probe-stop');
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await confirmOk();
check('a failure: its message in a toast, the button is back', await until(`document.getElementById('toast').textContent === '停止失败（测试）'`) && await until(`!${g('btn-probe-stop')}.disabled`));
await ev(`window.__fail = null; true`);
await setSel(MON_KEYS.ext);
await until(`${g('btn-probe-stop')}.title === '停止监控 my-g4'`);
check('on the external machine the question names it', await (async () => { await click('#btn-probe-stop'); await until(`document.querySelectorAll('[role=dialog]').length === 1`); const m = await modalMsg(); await confirmCancel(); await until(`document.querySelectorAll('[role=dialog]').length === 0`); return m === '停止监控 my-g4？探针会在下一次上报时退出，已保存的历史数据不受影响。'; })());
await setSel(null);

// ---------- 监控其他机器 (the button is never shown; the code behind it is still there) ----------
await ev(`window.__stub = [{ re: 'POST .*/probe/external', json: { code: 'python3 - <<EOF\\nprint("probe my-box")\\nEOF' } }]; window.__copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }, configurable: true }); true`);
await ev(`(${g('btn-probe-external')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
check('the question: 监控其他机器, a field with its hint, at most 64 characters', await ev(`(() => { const d = ${top}; const i = d.querySelector('input'); return d.querySelector('h2').textContent === '监控其他机器' && i.placeholder === '名称，例如这台机器的会话名' && i.maxLength === 64; })()`));
await confirmCancel();
await until(`document.querySelectorAll('[role=dialog]').length === 0`);
check('取消: nothing sent', (await reqs(/^POST .*\/probe\/external/)).length === 0);
await ev(`window.__slow = { re: 'POST .*/probe/external', ms: 600 }; true`);
await ev(`(${g('btn-probe-external')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await ev(`(() => { const i = ${top}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '  my-box '); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await confirmOk();
check('while the request goes the button is switched off', await until(`${g('btn-probe-external')}.disabled`));
await ev(`window.__slow = null; true`);
await until(`document.querySelectorAll('[role=dialog]').length === 1 && ${top}.querySelector('h2').textContent === '监控 my-box'`);
const ext1 = (await reqs(/^POST .*\/probe\/external/)).pop();
check('the name (trimmed) goes to the default account; the machine is the one picked now; the dialog shows the code, with its words', ext1 && ext1[0] === '/api/accounts/default/probe/external' && ext1[2] === '{"name":"my-box"}' && (await ev(`${CG}.monSel`)) === 'default/my-box'
  && (await modalMsg()) === '在这台机器上运行下面的代码（Colab notebook 单元格，或 colab exec -s 会话名）。令牌只显示这一次。' && (await ev(`${top}.querySelector('[data-part=output-code]').textContent`)) === 'python3 - <<EOF\nprint("probe my-box")\nEOF', JSON.stringify(ext1));
check('the buttons: 复制代码 and 完成 (the coral one); the dialog is the wide one', JSON.stringify(await ev(`Array.from(${top}.querySelectorAll('[data-part=row] button')).map((b) => [b.textContent, b.type])`)) === JSON.stringify([['复制代码', 'button'], ['完成', 'submit']]) && await ev(`${top}.querySelector('button[type=submit]').className.includes('bg-coral') && ${top}.className.includes('max-w-[780px]')`));
await ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`);
check('复制代码 copies the code and says so; the dialog stays', await until(`window.__copied === 'python3 - <<EOF\\nprint("probe my-box")\\nEOF' && document.getElementById('toast').textContent === '已复制'`) && (await dialogs()) === 1);
await confirmOk();
check('完成 closes it', await until(`document.querySelectorAll('[role=dialog]').length === 0`));
// (the samples are left out: the panel's event carries none for a machine that stays, and a long address would not get through)
await emit('probe_state', { account: 'default', state: pview([mach(SESS), mach('my-box', { external: true, installed: true })]) });
check('the machine appears once the panel knows it: shown (it was picked), waiting for the external machine\'s first report', await until(`${g('mon-state')}.textContent === '等待上报' && ${g('mon-empty')}.textContent === '等待外部机器 my-box 第一次上报…'`) && (await pickerOf()).some((p) => p[0] === 'default/my-box' && p[1] === 'true' && p[4] === 'my-box 外部'), JSON.stringify([await snap(), await pickerOf(), await ev(`${CG}.monSel`)]));
await ev(`window.__stub = []; window.__fail = { re: 'POST .*/probe/external', status: 400, error: '名称已存在（测试）' }; true`);
await ev(`(${g('btn-probe-external')}.click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`);
await ev(`(() => { const i = ${top}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'dup'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await confirmOk();
check('a refused name: the message in a toast, no code dialog, the pick is kept, the button is back', await until(`document.getElementById('toast').textContent === '名称已存在（测试）'`) && await until(`!${g('btn-probe-external')}.disabled`) && (await dialogs()) === 0 && (await ev(`${CG}.monSel`)) === 'default/my-box');
await ev(`window.__fail = null; true`);
await setSel(null);

// ---------- 历史趋势 ----------
await click('#btn-mon-trend');
check('历史趋势 is on the page and says that it has not moved over (the next batch)', await until(`document.getElementById('toast').textContent === '这一部分还没有迁移'`) && (await dialogs()) === 0);

// ---------- the clock goes on, the page stays still ----------
await setProbe(P1());
await until(`${g('mon-state')}.textContent === '运行中'`);
const reqsMon0 = await ev(`window.__reqs.length`);
await setClock(T0 + 8000);
check('time passing moves the words (13 秒前) without a request', await until(`${g('mon-updated')}.textContent === '${SESS} · 最近上报 13 秒前 · 每 15 秒'`) && (await ev(`window.__reqs.length`)) === reqsMon0);
await setClock(T0);
if (phone) {
  const lay = await ev(`(() => { const r = (e) => e.getBoundingClientRect(); const c = r(document.querySelector('[data-part=monitor-card]')); const tiles = Array.from(document.querySelectorAll('#mon-grid [data-part=mon-tile]')).map(r);
    return { vw: innerWidth, card: [c.left, c.right], tiles: tiles.map((t) => [t.left, t.right]), buttons: Array.from(document.querySelectorAll('[data-part=card-head] button')).filter((b) => !b.hidden).map((b) => r(b).right), cols: new Set(tiles.map((t) => Math.round(t.left))).size, scroll: document.documentElement.scrollWidth }; })()`);
  check('phone: the card and its tiles stay in the window, the tiles are in one column, the buttons fit', lay.card[1] <= lay.vw && lay.tiles.every((t) => t[1] <= lay.vw && t[0] >= 0) && lay.cols === 1 && lay.buttons.every((x) => x <= lay.vw) && lay.scroll <= lay.vw, JSON.stringify(lay));
} else {
  const lay = await ev(`(() => { const r = (e) => e.getBoundingClientRect(); const tiles = Array.from(document.querySelectorAll('#mon-grid [data-part=mon-tile]')).map(r); return { n: tiles.length, rows: new Set(tiles.map((t) => Math.round(t.top))).size, min: Math.min(...tiles.map((t) => t.width)) }; })()`);
  check('desktop: the five tiles fill rows of columns at least 200 px wide', lay.n === 5 && lay.min >= 200, JSON.stringify(lay));
}
await shot(join(out, 'monitor.png'));
await noOverflow('机器监控');
// put the page back as the next parts expect it
await ev(`Date.now = window.__realNow; true`);
await ev(`Promise.all(['default', 'awork1234'].map((id) => fetch('/api/accounts/' + id + '/probe').then((r) => r.json()).then((v) => [id, v]))).then((all) => { window.__cg.store.setState({ probe: Object.fromEntries(all) }); return true; })`);
await emit('probe', sampleOf(Date.now(), 38000));
await setSel(null);

// ====================================================================================================================
// the buttons of a machine
// ====================================================================================================================
// ---------- 停止保活 / 恢复保活 ----------
await ev(`window.__slow = { re: 'POST .*/held/keepalive', ms: 600 }; true`);
await ev(`(${btnOf(blk(G4), '停止保活')}.click(), true)`);
check('停止保活 is switched off while it runs, the others are not', await until(`${btnOf(blk(G4), '停止保活')}.disabled && !${btnOf(blk(G4), '释放机器')}.disabled && !${btnOf(blk(A100), '停止保活')}.disabled`));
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
await until(`document.querySelectorAll('[role=dialog]').length === 0`);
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
await until(`document.querySelectorAll('[role=dialog]').length === 0`);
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
check('and before the first status: 加载中…', await until(`document.getElementById('held-empty').textContent === '加载中…'`));
await ev(`window.__cg.store.setState({ statusLoaded: true }); true`);
await shot(join(out, 'none-held.png'));
await ev(`window.__cg.store.setState({ accounts: [], statuses: {} }); true`);
await until(`document.querySelectorAll('[data-part=acct-item]').length === 0`);
check('no accounts at all: no block, no machine, the words under the accounts are still there', (await ev(`document.querySelectorAll('[data-part=acct-item]').length`)) === 0 && (await text(q('.acct-card'))).includes('开始和停止抢机在「抢机」页') && (await text(q('#held-empty'))) === '暂无');

// a fresh load for the last states: the first answers fail, the page says 加载中… and nothing else
await ev(`sessionStorage.setItem('cg-fail', JSON.stringify({ re: 'GET /api/(status|usage)$', status: 500, error: '读取失败（测试）', delay: 0 })); true`);
await send('Page.reload');
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.accounts && ${CG}.accounts.length > 0`, 25000);
// the failing answers come as soon as the requests are sent: once the page has asked for them, one more round trip to the page is enough
await until(`['/api/status', '/api/usage'].every((u) => window.__reqs.some((r) => r[1] === 'GET' && r[0].endsWith(u)))`);
const lo = await ev(`({ phases: Array.from(document.querySelectorAll('[data-part=acct-phase]')).map((x) => x.textContent), cu: Array.from(document.querySelectorAll('[data-part=acct-cu]')).map((x) => x.textContent), empty: document.getElementById('held-empty').textContent, held: document.querySelectorAll('[data-part=held-item]').length, meta: document.getElementById('u-meta').textContent, loaded: [${CG}.statusLoaded, ${CG}.usageLoaded] })`);
check('a first status and balance that cannot be read: the page stays at 加载中… (no machines are invented)', lo.phases.length > 0 && lo.phases.every((x) => x === '加载中…') && lo.cu.every((x) => x === '余额：加载中…') && lo.empty === '加载中…' && lo.held === 0 && lo.meta === '-', JSON.stringify(lo));
await ev(`sessionStorage.removeItem('cg-fail'); window.__fail = null; true`);

await fullShot(join(out, 'dashboard-end.png'));
check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
