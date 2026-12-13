// The 抢机 tab: each candidate row is one account's (no 所有账号; an old row without one is the default
// account's); one 开始抢机 starts every account that has rows and is not grabbing (each tries only its rows), one 停止抢机 stops them all;
// under the list each account shows what it grabs, its state, progress and compute units; the live log
// is at the bottom; 状态 keeps only each account's state. Starting saves a setting still being edited first.
// usage: node cdp_grab.mjs <out-dir> [phone] [dark]   (fresh mock; the mock's 工作号 grabs at first)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot, fullShot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 400)); };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (_) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); };` });
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(fn); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(100);
  }
};
await send('Page.navigate', { url: `${BASE}/#config` });
await until(`typeof state !== 'undefined' && state.loaded && state.loaded.status && document.querySelectorAll('#grab-accounts .grab-acct').length === 2 && document.querySelectorAll('#cand-list tr .cand-acct').length > 0`, 20000);
await sleep(600);

const blocks = () => ev(`Array.from(document.querySelectorAll('#grab-accounts .grab-acct')).map((x) => ({ id: x.dataset.id, name: x.querySelector('.acct-name').textContent,
  plan: x.querySelector('.grab-plan').textContent, none: x.querySelector('.grab-plan').classList.contains('none'), line: x.querySelector('.grab-line').hidden ? '' : x.querySelector('.grab-line').textContent,
  phase: x.querySelector('.acct-phase').textContent, cu: x.querySelector('.grab-cu').textContent }))`);
const buttons = () => ev(`({ start: !document.getElementById('btn-grab-start').disabled, stop: !document.getElementById('btn-grab-stop').disabled })`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const lastPut = () => ev(`(() => { const r = window.__reqs.filter((x) => x[1] === 'PUT' && x[0].endsWith('/api/config')).pop(); return r ? JSON.parse(r[2]) : null; })()`);
const rowAccounts = () => ev(`Array.from(document.querySelectorAll('#cand-list tr .cand-acct .mem-select-label')).map((x) => x.textContent)`);
/** Give candidate row i to an account (by its name in the row's dropdown). */
const give = (i, name) => ev(`(() => { const td = document.querySelectorAll('#cand-list tr')[${i}].querySelector('.cand-acct'); td.querySelector('.mem-select-btn').click();
  const li = Array.from(td.querySelectorAll('.mem-select-list li')).find((x) => x.textContent === ${JSON.stringify(name)}); li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`);
const confirmOk = () => ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); m.querySelector('button[type=submit]').click(); return true; })()`);
const holds = (id) => ev(`machinesOf(${JSON.stringify(id)}).length`);
const BOTH = 'GPU A100（高内存） → GPU L4';

// ---------- the tab, the 账号 column ----------
const tabs = await ev(`Array.from(document.querySelectorAll('.tabs button')).map((x) => x.textContent)`);
check('the tab is 抢机, shown for #config', tabs.includes('抢机') && !tabs.includes('任务配置') && (await ev(`!document.getElementById('tab-config').classList.contains('hidden')`)), JSON.stringify(tabs));
const head = await ev(`Array.from(document.querySelectorAll('.cand-table thead th')).map((x) => x.textContent)`);
check('the candidate list has a 账号 column after #', JSON.stringify(head) === JSON.stringify(['#', '账号', '类型', '型号', '启用', '']), JSON.stringify(head));
check('old rows without an account are the default account\'s', JSON.stringify(await rowAccounts()) === JSON.stringify(['默认账号', '默认账号']), JSON.stringify(await rowAccounts()));
check('a row offers the accounts, no 所有账号', JSON.stringify(await ev(`Array.from(document.querySelector('#cand-list tr .cand-acct select').options).map((o) => o.textContent)`)) === JSON.stringify(['默认账号', '工作号']));
check('no account dropdown beside the buttons any more', await ev(`!document.getElementById('grab-account') && document.querySelectorAll('.grab-run button').length === 2`));

// ---------- each account's part ----------
const b1 = await blocks();
check('a block per account: 默认账号 grabs A100 then L4, 工作号 has no rows (said so)', b1.length === 2 && b1[0].name === '默认账号' && b1[1].name === '工作号' && b1[0].plan === `会抢：${BOTH}` && b1[1].none && b1[1].plan.includes('没有分到机型'), JSON.stringify(b1));
check('工作号 grabs (the mock): its progress; 默认账号 its compute units', b1[1].line.includes('第 6 轮') && b1[1].phase.includes('抢机中') && b1[0].cu.includes('余额 2,114.18'), JSON.stringify(b1));
const k1 = await buttons();
check('开始抢机 on (默认账号 is not grabbing), 停止抢机 on (工作号 is)', k1.start && k1.stop, JSON.stringify(k1));
await shot(join(out, 'grab-all.png'));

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
await ev(`(document.querySelectorAll('#cand-list tr')[2].querySelector('.ops button:last-child').click(), true)`);
await sleep(500);
check('…and ✕ takes it away again', (await lastPut()).candidates.length === 2 && (await rowAccounts()).length === 2);
await shot(join(out, 'grab-split.png'));

// ---------- 停止抢机: every account that grabs ----------
await ev(`(document.getElementById('btn-grab-stop').click(), true)`);
await sleep(300);
if (await ev(`!!document.querySelector('.modal')`)) await confirmOk();
await until(`document.getElementById('btn-grab-stop').disabled`);
check('停止抢机 stops 工作号 (the one grabbing): one stop request, then nothing grabs', (await reqs(`/POST .*\\/task\\/stop$/`)).length === 1 && (await reqs(`/POST .*\\/accounts\\/awork1234\\/task\\/stop$/`)).length === 1
  && !(await buttons()).stop && (await buttons()).start);

// ---------- 开始抢机: all at once, a setting typed just before saved first ----------
const heldA = await holds('default');
const heldB = await holds('awork1234');
await ev(`(() => { const i = document.getElementById('cfg-interval'); i.value = '45'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.getElementById('btn-grab-start').click(), true)`);
let ask = '';
if (heldA || heldB) {
  await until(`!!document.querySelector('.modal')`);
  ask = await ev(`document.querySelector('.modal').textContent`);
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
if (await ev(`!!document.querySelector('.modal')`)) await confirmOk();
await until(`document.getElementById('btn-grab-stop').disabled`);
check('停止抢机 stops both', (await reqs(`/POST .*\\/task\\/stop$/`)).length === 3);

// ---------- an account without rows is left out ----------
await give(1, '默认账号');
await sleep(500);
bl = await blocks();
check('both rows to 默认账号: 工作号 has none (said so)', bl[0].plan === `会抢：${BOTH}` && bl[1].none && bl[1].plan.includes('没有分到机型'), JSON.stringify(bl.map((x) => x.plan)));
const startsBefore = (await reqs(`/POST .*\\/task\\/start/`)).length;
await ev(`(document.getElementById('btn-grab-start').click(), true)`);
if (heldA) { await until(`!!document.querySelector('.modal')`); await confirmOk(); }
await until(`document.getElementById('btn-grab-start').disabled || !document.getElementById('btn-grab-stop').disabled`);
await sleep(400);
const starts = (await reqs(`/POST .*\\/task\\/start/`)).slice(startsBefore);
check('开始抢机 starts 默认账号 only', starts.length === 1 && starts[0][0].includes('/api/accounts/default/task/start'), JSON.stringify(starts));
await ev(`(document.getElementById('btn-grab-stop').click(), true)`);
await sleep(300);
if (await ev(`!!document.querySelector('.modal')`)) await confirmOk();
await until(`document.getElementById('btn-grab-stop').disabled`);

// ---------- a row of a deleted account ----------
await ev(`(state.config.candidates[1].account = 'gone1', renderCandidates(), true)`);
await sleep(200);
bl = await blocks();
check('a row of a deleted account says so and is nobody\'s', (await rowAccounts())[1] === '已删除的账号' && bl[0].plan === '会抢：GPU A100（高内存）' && bl[1].none, JSON.stringify([await rowAccounts(), bl.map((x) => x.plan)]));
// back to the default account
await give(1, '默认账号');
await sleep(500);
check('back to 默认账号: saved with its id', (await lastPut()).candidates.every((c) => c.account === 'default'));

// ---------- the log, 状态 ----------
const log = await ev(`({ here: !!document.querySelector('#tab-config #log-box'), lines: document.querySelectorAll('#tab-config #log-box > *').length, dash: !!document.querySelector('#tab-dashboard #log-box') })`);
check('the live log is on 抢机 with lines, not on 状态', log.here && log.lines > 0 && !log.dash, JSON.stringify(log));
await ev(`(activateTab('dashboard'), true)`);
await sleep(400);
const dash = await ev(`Array.from(document.querySelectorAll('#acct-list .acct-item')).map((x) => Array.from(x.querySelectorAll('button')).map((y) => y.textContent).join('|'))`);
check('状态: each account 登录与凭证 only, and a word on where grabbing starts', dash.length === 2 && dash.every((x) => x === '登录与凭证') && (await ev(`document.querySelector('#tab-dashboard .acct-card').textContent`)).includes('「抢机」页'), JSON.stringify(dash));
await ev(`(activateTab('config'), true)`);
await sleep(400);

if (phone) {
  const over = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: 抢机 does not overflow', over <= 1, String(over));
}
await fullShot(join(out, 'grab-tab.png'));
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
