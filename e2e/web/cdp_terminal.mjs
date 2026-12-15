// The 终端 tab of the React front end (web/src/pages/terminal). Part one is what the old checks said about this page
// (e2e/cdp_overview.mjs: the machine picker lists the three machines with their accounts, and picking the second
// account's machine puts its account in the target line). Part two is the rest of the tab: no machine at all, the
// picker and the output each machine keeps, 执行 of Python and Shell (what the request holds), Ctrl+Enter, the buttons
// and the state tag while a run goes, the output that the events lengthen, a failed, timed out and stopped run, 停止等待,
// 重启内核 (asked first, cancel, done, refused), 清空输出, the history (written, kept once, taken back, still there after a
// reload), the output staying at its end, a run another place started (MCP), a machine given back, and the phone's layout.
// The mock runs a run to its end at once, so the checks play the machine's side with a stand-in for `fetch` in the page
// (window.__sim: what GET /exec lists, what POST /exec answers, the cancel and the kernel restart, which the mock lacks)
// and send the exec_* events through the mock's /mock/push.
// usage: node web/cdp_terminal.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh; it needs
// MOCK_MACHINES=2 and MOCK_WORK_MACHINE=1, which run_check.sh sets: the default account holds two machines, 工作号 one)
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
const text = (sel) => ev(`${q(sel)}.textContent`);
const A100 = 'grab-1765341021';
const G4 = 'grab-1765344444';
const T4 = 'grab-1765362222';
const NL = '\n';

// ---------- the stand-in for the machine's side, in the page ----------
async function install() {
  await ev(`(() => {
    const inner = window.fetch;
    window.__sim = { execs: { default: [], awork1234: [] }, kernel: { ok: true, summary: '' }, nextRun: 100 };
    const note = (u, m, body) => window.__reqs.push([String(u), m, body]);
    const answer = (obj, status = 200) => Promise.resolve(new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } }));
    window.fetch = (u, o) => {
      const method = (o && o.method) || 'GET';
      const url = String(u);
      let m = /^\\/api\\/accounts\\/([^/]+)\\/exec$/.exec(url);
      if (m && method === 'GET') { note(url, method, null); return answer({ execs: window.__sim.execs[m[1]] || [] }); }
      if (m && method === 'POST') {
        const body = JSON.parse(o.body);
        note(url, method, o.body);
        const run = { run_id: window.__sim.nextRun++, lang: body.lang, code: body.code, source: 'web', session: body.session, started_at: Date.now(), timeout_secs: body.timeout_secs, running: true, output: '', result: null };
        window.__sim.execs[m[1]] = [run];
        return answer({ run_id: run.run_id, exec: run });
      }
      m = /^\\/api\\/accounts\\/([^/]+)\\/exec\\/cancel\\?session=(.+)$/.exec(url);
      if (m && method === 'POST') { note(url, method, null); return answer({ ok: true }); }
      m = /^\\/api\\/accounts\\/([^/]+)\\/kernel\\/restart\\?session=(.+)$/.exec(url);
      if (m && method === 'POST') { note(url, method, null); return answer(window.__sim.kernel); }
      return inner(u, o);
    };
    return true;
  })()`);
}
/** What GET /exec lists for an account from now on. */
const simSet = (account, list) => ev(`(window.__sim.execs[${js(account)}] = ${JSON.stringify(list)}, true)`);
const emit = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then(() => true)`);
const snap = (session, run_id, extra = {}) => ({ run_id, lang: 'python', code: 'x', source: 'web', session, started_at: Date.now(), timeout_secs: 300, running: true, output: '', result: null, ...extra });
const OK = (ms = 1234) => ({ ok: true, exit_code: 0, timed_out: false, cancelled: false, duration_ms: ms });
/** A run from its start to its end, as the machine's events bring it: the list the page asks for afterwards holds it whole. */
async function play(account, session, run_id, chunks, result, extra = {}) {
  await emit('exec_start', { account, exec: snap(session, run_id, extra) });
  for (const t of chunks) await emit('exec_output', { account, run_id, text: t });
  await simSet(account, [snap(session, run_id, { ...extra, running: false, output: chunks.join(''), result })]);
  await emit('exec_done', { account, run_id, result });
}

// ---------- reading the page ----------
const target = () => text('#term-target');
const out_ = () => ev(`document.getElementById('term-output').textContent`);
const state = () => ev(`(() => { const s = document.getElementById('term-state'); return { text: s.textContent, kind: s.dataset.kind || '', shown: s.getClientRects().length > 0 }; })()`);
const btns = () => ev(`({ run: !document.getElementById('btn-term-run').disabled, cancel: !document.getElementById('btn-term-cancel').disabled, restart: !document.getElementById('btn-term-restart').disabled, clear: !document.getElementById('btn-term-clear').disabled })`);
const picker = () => ev(`(() => { const box = document.getElementById('term-machines'); return { shown: box.getClientRects().length > 0, items: Array.from(box.querySelectorAll('[data-part=machine]')).map((x) => ({ key: x.dataset.key, label: x.getAttribute('aria-label'), pressed: x.getAttribute('aria-pressed') === 'true', dot: x.querySelector('[data-part=machine-dot]').dataset.dot, title: x.title, tag: (x.querySelector('[data-part=machine-tag]') || {}).textContent || '' })) }; })()`);
const pick = (i) => ev(`(document.querySelectorAll('#term-machines [data-part=machine]')[${i}].click(), true)`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const label = (id) => ev(`document.querySelector('#${id} [data-part=select-label]').textContent`);
const toastNow = () => ev(`(() => { const t = document.getElementById('toast'); return { text: t.textContent, error: t.classList.contains('error'), success: t.classList.contains('success'), shown: !t.classList.contains('hidden') }; })()`);
const setCode = (v) => ev(`(() => { const t = document.getElementById('term-code'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${js(v)}); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const codeValue = () => ev(`document.getElementById('term-code').value`);
const click = (sel) => ev(`(${q(sel)}.click(), true)`);
const dialog = () => ev(`(() => { const d = Array.from(document.querySelectorAll('[role=dialog]')).pop(); return d ? d.textContent : null; })()`);
const dialogOk = () => ev(`(() => { const d = Array.from(document.querySelectorAll('[role=dialog]')).pop(); d.querySelector('button[type=submit]').click(); return true; })()`);
const dialogNo = () => ev(`(() => { const d = Array.from(document.querySelectorAll('[role=dialog]')).pop(); Array.from(d.querySelectorAll('button')).find((x) => x.textContent === '取消').click(); return true; })()`);
const held = () => ev(`Object.fromEntries(Object.entries(${CG}.statuses).map(([id, s]) => [id, s.machines.map((m) => m.name)]))`);
const posts = () => reqs(/^POST \/api\/accounts\/[^/]+\/exec$/);
const lastBody = async () => { const r = await posts(); const x = r[r.length - 1]; return x ? { url: x[0], ...JSON.parse(x[2]) } : null; };
/** Open a themed dropdown (by its button) and take its entry: the list is drawn after the click, so the entry is taken in a second step. */
async function choose(btnSel, exact) {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await sleep(100);
  const ok = await ev(`(() => { const w = ${q(btnSel)}.closest('[data-part=select]'); const li = Array.from(w.querySelectorAll('[data-part=select-list] li')).find((x) => x.textContent.replace(/^✓ /, '') === ${js(exact)});
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await sleep(100);
  return ok;
}
const options = async (btnSel) => {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await sleep(100);
  const list = await ev(`Array.from(${q(btnSel)}.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).map((x) => x.textContent.replace(/^✓ /, ''))`);
  await ev(`${q(btnSel)}.click(); true`);
  await sleep(100);
  return list;
};
/** Ctrl+Enter in the code box, as keys. */
async function ctrlEnter() {
  await ev(`document.getElementById('term-code').focus(); true`);
  const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 2 };
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  await sleep(200);
}
async function open(hash = 'terminal') {
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${BASE}/#${hash}` });
  await sleep(300);
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.statusLoaded && !!${CG}.accounts && document.querySelectorAll('#term-machines [data-part=machine]').length === 3 && !!${CG}.execs.default`, 20000, 200);
  await sleep(300);
  await install();
}

await open();

// ---------- the tab, the old assertions ----------
const tabs = await ev(`Array.from(document.querySelectorAll('nav.tabs button[data-tab]')).map((x) => [x.dataset.tab, x.textContent])`);
check('the tab is 终端, shown for #terminal, and no longer a placeholder', tabs.some((t) => t[0] === 'terminal' && t[1] === '终端') && (await ev(`!document.getElementById('tab-terminal').classList.contains('hidden')`)) && (await ev(`!document.getElementById('tab-terminal').textContent.includes('这一页还没有迁移')`)));
check('the card is titled 在机器上执行', (await ev(`document.querySelector('#tab-terminal h2').textContent`)) === '在机器上执行');
// (from the old e2e/cdp_overview.mjs)
const term = await ev(`({ buttons: document.querySelectorAll('#term-machines [data-part=machine]').length, tags: Array.from(document.querySelectorAll('#term-machines [data-part=machine-tag]')).map((t) => t.textContent), target: document.getElementById('term-target').textContent })`);
check('terminal lists the three machines with accounts', term.buttons === 3 && term.tags.length === 3, JSON.stringify(term));
await pick(2);
await sleep(200);
check('terminal picks the second account machine', (await target()).includes('工作号'));
await pick(0);
await sleep(200);

// ---------- the first look ----------
const p0 = await picker();
check('the picker has a button per machine: model, session name, account tag; the first is pressed; the labels are spoken with spaces', p0.shown && p0.items.length === 3
  && JSON.stringify(p0.items.map((x) => x.label)) === JSON.stringify([`GPU A100（高内存） ${A100} 默认账号`, `GPU G4 ${G4} 默认账号`, `GPU T4（高内存） ${T4} 工作号`])
  && JSON.stringify(p0.items.map((x) => x.pressed)) === '[true,false,false]' && p0.items.every((x) => x.dot === 'idle' && x.title === ''), JSON.stringify(p0));
check('the target line: model · session · account; mint', (await target()) === `GPU A100（高内存） · ${A100} · 默认账号` && (await ev(`document.getElementById('term-target').dataset.none === undefined`)));
const st0 = await state();
check('the seeded run (started by MCP) shows: its output and a done tag naming MCP', (await out_()) === `name, memory.total [MiB], memory.used [MiB]${NL}NVIDIA A100-SXM4-40GB, 40960 MiB, 0 MiB${NL}done${NL}` && st0.shown && st0.text === '✓ MCP 完成，用时 18.4 秒' && st0.kind === 'ok', JSON.stringify(st0));
check('buttons at rest: 执行 on, 停止等待 off, 重启内核 on, 清空输出 on', JSON.stringify(await btns()) === '{"run":true,"cancel":false,"restart":true,"clear":true}', JSON.stringify(await btns()));
check('the words: 执行（Ctrl+Enter）, 停止等待, 重启内核, 清空输出', JSON.stringify(await ev(`['btn-term-run', 'btn-term-cancel', 'btn-term-restart', 'btn-term-clear'].map((i) => document.getElementById(i).textContent)`)) === JSON.stringify(['执行（Ctrl+Enter）', '停止等待', '重启内核', '清空输出']));
check('kind Python, limit 5 分钟, history 暂无; the code box is empty with its placeholder, 8 rows', (await label('term-lang')) === 'Python' && (await label('term-timeout')) === '5 分钟' && (await label('term-history')) === '暂无'
  && (await ev(`(() => { const t = document.getElementById('term-code'); return t.value === '' && t.placeholder === "print('hello')" && t.rows === 8 && t.spellcheck === false; })()`)));
check('the kind offers Python and Shell, the limit 1, 5, 30 and 60 minutes', JSON.stringify(await options('#term-lang')) === JSON.stringify(['Python', 'Shell']) && JSON.stringify(await options('#term-timeout')) === JSON.stringify(['1 分钟', '5 分钟', '30 分钟', '60 分钟']));
check('the history says 暂无 when there is none', JSON.stringify(await options('#term-history')) === JSON.stringify(['暂无']));
check('the ids of the old page are there', await ev(`['term-target', 'term-machines', 'term-lang', 'term-timeout', 'term-history', 'term-code', 'btn-term-run', 'btn-term-cancel', 'btn-term-restart', 'btn-term-clear', 'term-state', 'term-output'].every((i) => !!document.getElementById(i))`));
await shot(join(out, 'terminal-first.png'));

// ---------- the machines, each with its own output ----------
await pick(1);
await sleep(200);
check('another machine: its own target line, and nothing run on it (no output, no tag; the placeholder shows)', (await target()) === `GPU G4 · ${G4} · 默认账号` && (await out_()) === '' && !(await state()).shown
  && (await ev(`getComputedStyle(document.getElementById('term-output'), '::before').content`)).includes('输出会显示在这里'), JSON.stringify([await target(), await out_(), await state()]));
check('…the picker follows the pick', JSON.stringify((await picker()).items.map((x) => x.pressed)) === '[false,true,false]');
await play('awork1234', T4, 21, ['T4 line 1' + NL, 'T4 line 2' + NL], OK(2500));
await sleep(300);
check('a run on a machine that is not shown does not touch what is shown, and its picker button is not busy once it is done', (await out_()) === '' && (await picker()).items.every((x) => x.dot === 'idle'));
await pick(2);
await sleep(200);
check('the third machine shows its own run: output and tag', (await target()) === `GPU T4（高内存） · ${T4} · 工作号` && (await out_()) === `T4 line 1${NL}T4 line 2${NL}` && (await state()).text === '✓ 完成，用时 2.5 秒', JSON.stringify([await target(), await out_(), await state()]));
await pick(0);
await sleep(200);
check('back on the first: the seeded output is there again', (await out_()).startsWith('name, memory.total') && (await state()).text.startsWith('✓ MCP 完成'));
// a run goes on a machine that is not shown: its button turns busy
await emit('exec_start', { account: 'awork1234', exec: snap(T4, 22) });
await sleep(300);
const pb = await picker();
check('a machine that runs code has a lit dot and the title 正在执行代码 on its button; the shown state is the shown machine\'s', pb.items[2].dot === 'on' && pb.items[2].title === '正在执行代码' && pb.items[0].dot === 'idle' && (await state()).text.startsWith('✓ MCP 完成'), JSON.stringify(pb));
await simSet('awork1234', [snap(T4, 22, { running: false, result: OK() })]);
await emit('exec_done', { account: 'awork1234', run_id: 22, result: OK() });
await sleep(300);

// ---------- 执行: Python ----------
await click('#btn-term-run');
await sleep(500);
const t1 = await toastNow();
check('执行 with no code: the toast says 请输入代码, nothing is sent', t1.error && t1.text === '请输入代码' && (await posts()).length === 0, JSON.stringify(t1));
await setCode(`print('one')${NL}print('two')`);
await click('#btn-term-run');
await until(`document.getElementById('btn-term-run').disabled`, 3000, 50);
await sleep(300);
const b1 = await lastBody();
check('执行: POST /exec of the shown machine\'s account, with the code, the kind, the limit in seconds and the session', b1 && b1.url === '/api/accounts/default/exec' && b1.code === `print('one')${NL}print('two')` && b1.lang === 'python' && b1.timeout_secs === 300 && b1.session === A100 && (await posts()).length === 1, JSON.stringify(b1));
const s1 = await state();
check('while it runs: 执行 is off, 停止等待 on, 重启内核 on; the tag says 执行中…; the output is empty', JSON.stringify(await btns()) === '{"run":false,"cancel":true,"restart":true,"clear":true}' && s1.text === '执行中…' && s1.kind === 'running' && (await out_()) === '', JSON.stringify([await btns(), s1]));
check('…the machine\'s button has the lit dot', (await picker()).items[0].dot === 'on' && (await picker()).items[0].title === '正在执行代码');
await shot(join(out, 'terminal-running.png'));
await emit('exec_output', { account: 'default', run_id: 100, text: 'one' + NL });
await until(`document.getElementById('term-output').textContent === ${js('one' + NL)}`, 3000, 50);
await emit('exec_output', { account: 'default', run_id: 100, text: 'two' });
await emit('exec_output', { account: 'default', run_id: 100, text: NL + '3rd' + NL });
await sleep(400);
check('the output grows with the events, in order', (await out_()) === `one${NL}two${NL}3rd${NL}`, JSON.stringify(await out_()));
check('…the store holds the same run', await ev(`${CG}.execs.default[${js(A100)}].output === ${js(`one${NL}two${NL}3rd${NL}`)} && ${CG}.execs.default[${js(A100)}].running === true`));
await simSet('default', [snap(A100, 100, { running: false, code: `print('one')${NL}print('two')`, output: `one${NL}two${NL}3rd${NL}`, result: OK(3456) })]);
await emit('exec_done', { account: 'default', run_id: 100, result: OK(3456) });
await sleep(500);
const s2 = await state();
check('done: ✓ 完成，用时 3.5 秒, in mint; 执行 is on again, 停止等待 off; the output stays whole after the list was asked again', s2.text === '✓ 完成，用时 3.5 秒' && s2.kind === 'ok' && JSON.stringify(await btns()) === '{"run":true,"cancel":false,"restart":true,"clear":true}' && (await out_()) === `one${NL}two${NL}3rd${NL}`, JSON.stringify([s2, await btns(), await out_()]));
check('…the page asked the account for its runs after the end (and the seeded start of the page)', (await reqs(/^GET \/api\/accounts\/default\/exec$/)).length >= 2);
check('…the dot is off again', (await picker()).items[0].dot === 'idle');
check('the code stays in the box after a run (it is not cleared)', (await codeValue()) === `print('one')${NL}print('two')`);

// ---------- 执行: Shell with another limit, and Ctrl+Enter ----------
check('the kind dropdown takes Shell', await choose('#term-lang', 'Shell') && (await label('term-lang')) === 'Shell');
check('the limit dropdown takes 30 分钟', await choose('#term-timeout', '30 分钟') && (await label('term-timeout')) === '30 分钟');
await setCode('nvidia-smi');
await ctrlEnter();
await until(`document.getElementById('btn-term-run').disabled`, 3000, 50);
const b2 = await lastBody();
check('Ctrl+Enter in the code box runs it: lang shell, 1800 seconds, the code', (await posts()).length === 2 && b2 && b2.lang === 'shell' && b2.timeout_secs === 1800 && b2.code === 'nvidia-smi' && b2.session === A100, JSON.stringify(b2));
await ctrlEnter();
check('Ctrl+Enter while a run goes sends nothing (the button is off)', (await posts()).length === 2);
// plain Enter only types a new line
await ev(`document.getElementById('term-code').focus(); true`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
await sleep(150);
check('plain Enter makes a new line and runs nothing', (await posts()).length === 2 && (await codeValue()) === `nvidia-smi${NL}`, JSON.stringify(await codeValue()));
await setCode('nvidia-smi');

// ---------- 停止等待 ----------
check('the run goes on: 停止等待 is on', (await btns()).cancel && (await state()).text === '执行中…');
await click('#btn-term-cancel');
await sleep(400);
const cr = await reqs(/^POST \/api\/accounts\/[^/]+\/exec\/cancel/);
check('停止等待: POST /exec/cancel?session= of this machine, once', cr.length === 1 && cr[0][0] === `/api/accounts/default/exec/cancel?session=${A100}`, JSON.stringify(cr));
check('…the button does not end the run itself: it waits for the event (still 执行中…)', (await state()).text === '执行中…');
const CANCELLED = { ok: false, exit_code: null, timed_out: false, cancelled: true, duration_ms: 800 };
await emit('exec_output', { account: 'default', run_id: 101, text: 'partial' + NL });
await simSet('default', [snap(A100, 101, { lang: 'shell', code: 'nvidia-smi', running: false, output: 'partial' + NL, result: CANCELLED })]);
await emit('exec_done', { account: 'default', run_id: 101, result: CANCELLED });
await sleep(500);
const s3 = await state();
check('stopped: 已停止等待，远端可能仍在运行, in coral; 执行 is on again; the partial output is kept', s3.text === '已停止等待，远端可能仍在运行' && s3.kind === 'err' && (await btns()).run && !(await btns()).cancel && (await out_()) === `partial${NL}`, JSON.stringify([s3, await out_()]));
check('the err tag is coral with white letters', await ev(`(() => { const c = getComputedStyle(document.getElementById('term-state')); const coral = getComputedStyle(document.documentElement).getPropertyValue('--coral').trim(); const probe = document.createElement('i'); probe.style.color = coral; document.body.appendChild(probe); const want = getComputedStyle(probe).color; probe.remove(); return c.backgroundColor === want && c.color === 'rgb(255, 255, 255)'; })()`));

// ---------- the other endings, stderr, failure ----------
const TRACE = `Traceback (most recent call last):${NL}  File "x.py", line 1${NL}ZeroDivisionError: division by zero${NL}`;
await play('default', A100, 102, ['loading' + NL, TRACE], { ok: false, exit_code: 1, timed_out: false, cancelled: false, duration_ms: 900 });
await sleep(500);
const s4 = await state();
check('a failed run: ✗ 失败，退出码 1, coral; its text (stdout and stderr in one stream) is all there', s4.text === '✗ 失败，退出码 1' && s4.kind === 'err' && (await out_()) === `loading${NL}${TRACE}`, JSON.stringify([s4, await out_()]));
const outStyle = await ev(`(() => { const c = getComputedStyle(document.getElementById('term-output')); return { bg: c.backgroundColor, color: c.color, font: c.fontFamily.split(',')[0], size: c.fontSize, white: c.whiteSpace }; })()`);
check('the output is dark in both themes, light letters, monospace 12.5 px, wrapping lines', outStyle.bg === 'rgb(18, 18, 18)' && outStyle.color === 'rgb(242, 242, 242)' && outStyle.size === '12.5px' && outStyle.white === 'pre-wrap' && /ui-monospace|mono|Menlo|Consolas/i.test(outStyle.font), JSON.stringify(outStyle));
await play('default', A100, 103, ['slow' + NL], { ok: false, exit_code: null, timed_out: true, cancelled: false, duration_ms: 60000 });
await sleep(400);
check('a timed out run: 超时，远端可能仍在运行', (await state()).text === '超时，远端可能仍在运行' && (await state()).kind === 'err');
await play('default', A100, 104, ['gone' + NL], { ok: false, exit_code: null, timed_out: false, cancelled: false, duration_ms: 100 });
await sleep(400);
check('a failure with no exit code: 退出码 -', (await state()).text === '✗ 失败，退出码 -');
await play('default', A100, 105, ['fine' + NL], OK(18400), { source: 'mcp' });
await sleep(400);
check('a run of MCP: the tag names MCP, done or running', (await state()).text === '✓ MCP 完成，用时 18.4 秒');
await emit('exec_start', { account: 'default', exec: snap(A100, 106, { source: 'mcp', lang: 'shell' }) });
await sleep(300);
check('…started elsewhere it shows here at once: MCP 执行中…, 执行 off, 停止等待 on, the output starts over', (await state()).text === 'MCP 执行中…' && (await state()).kind === 'running' && (await out_()) === '' && JSON.stringify(await btns()) === '{"run":false,"cancel":true,"restart":true,"clear":true}', JSON.stringify([await state(), await out_(), await btns()]));
await emit('exec_output', { account: 'default', run_id: 106, text: 'from MCP' + NL });
await sleep(300);
check('…and its output follows', (await out_()) === `from MCP${NL}`);
check('a run elsewhere stops a second 执行 here: the button is off while it runs', !(await btns()).run);
await shot(join(out, 'terminal-elsewhere.png'));
await simSet('default', [snap(A100, 106, { source: 'mcp', lang: 'shell', running: false, output: 'from MCP' + NL, result: OK(500) })]);
await emit('exec_done', { account: 'default', run_id: 106, result: OK(500) });
await sleep(400);
check('…and its end: ✓ MCP 完成，用时 0.5 秒', (await state()).text === '✓ MCP 完成，用时 0.5 秒' && (await btns()).run);

// ---------- 清空输出 ----------
await play('default', A100, 107, ['alpha' + NL, 'beta' + NL], OK(100));
await sleep(400);
check('before 清空输出 the output is there', (await out_()) === `alpha${NL}beta${NL}`);
await click('#btn-term-clear');
await sleep(200);
check('清空输出 empties what is on the screen (the placeholder shows), the state tag stays', (await out_()) === '' && (await state()).text === '✓ 完成，用时 0.1 秒'
  && (await ev(`getComputedStyle(document.getElementById('term-output'), '::before').content`)).includes('输出会显示在这里'));
check('…and the run is still in the store', await ev(`${CG}.execs.default[${js(A100)}].output === ${js(`alpha${NL}beta${NL}`)}`));
await emit('exec_start', { account: 'default', exec: snap(A100, 108) });
await emit('exec_output', { account: 'default', run_id: 108, text: 'new run' + NL });
await sleep(300);
check('the next run writes into the cleared box from its start', (await out_()) === `new run${NL}`);
await click('#btn-term-clear');
await emit('exec_output', { account: 'default', run_id: 108, text: 'more' + NL });
await sleep(300);
check('output that comes after a 清空输出 shows alone (what came before does not come back with it)', (await out_()) === `more${NL}`, JSON.stringify(await out_()));
await pick(1);
await sleep(100);
await pick(0);
await sleep(200);
check('another machine and back draws the run\'s whole output again', (await out_()) === `new run${NL}more${NL}`, JSON.stringify(await out_()));
await simSet('default', [snap(A100, 108, { running: false, output: `new run${NL}more${NL}`, result: OK(300) })]);
await emit('exec_done', { account: 'default', run_id: 108, result: OK(300) });
await sleep(400);

// ---------- the output stays at its end ----------
const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`);
await emit('exec_start', { account: 'default', exec: snap(A100, 109) });
await emit('exec_output', { account: 'default', run_id: 109, text: lines.join(NL) + NL });
await sleep(500);
const atEnd = () => ev(`(() => { const e = document.getElementById('term-output'); return { top: e.scrollTop, room: e.scrollHeight - e.clientHeight, gap: e.scrollHeight - e.clientHeight - e.scrollTop }; })()`);
const sc1 = await atEnd();
check('a long output scrolls to its end (the box is 560 px at most)', sc1.room > 100 && sc1.gap <= 1 && sc1.top > 0, JSON.stringify(sc1));
await ev(`document.getElementById('term-output').scrollTop = 0; true`);
await emit('exec_output', { account: 'default', run_id: 109, text: 'last line' + NL });
await sleep(400);
const sc2 = await atEnd();
// the old page's scrollTerm() ran after every chunk, whatever the user had scrolled to
check('a chunk of output moves the box to its end again (as the old page: it does not wait for the user)', sc2.gap <= 1 && sc2.top > 0, JSON.stringify(sc2));
await shot(join(out, 'terminal-long.png'));
await simSet('default', [snap(A100, 109, { running: false, output: lines.join(NL) + NL + 'last line' + NL, result: OK(10) })]);
await emit('exec_done', { account: 'default', run_id: 109, result: OK(10) });
await sleep(400);

// ---------- 重启内核 ----------
await click('#btn-term-restart');
await sleep(300);
const d1 = await dialog();
check('重启内核 asks first: the session name, the interruption and the lost variables', d1 !== null && d1.includes(`重启 ${A100} 的内核会中断正在运行的代码，内核里的变量也会丢失。确定？`), String(d1));
check('…the button is off while the question is open', !(await ev(`!document.getElementById('btn-term-restart').disabled`)));
await dialogNo();
await sleep(300);
check('取消: nothing is sent, the button is back, no dialog', (await reqs(/\/kernel\/restart/)).length === 0 && (await btns()).restart && (await dialog()) === null);
await click('#btn-term-restart');
await sleep(300);
await dialogOk();
await sleep(500);
const kr = await reqs(/\/kernel\/restart/);
const t2 = await toastNow();
check('确定: POST /kernel/restart?session= of this machine; the toast says 内核已重启', kr.length === 1 && kr[0][1] === 'POST' && kr[0][0] === `/api/accounts/default/kernel/restart?session=${A100}` && t2.success && t2.text === '内核已重启', JSON.stringify([kr, t2]));
await ev(`window.__sim.kernel = { ok: false, summary: '没有找到内核' }; true`);
await click('#btn-term-restart');
await sleep(300);
await dialogOk();
await sleep(500);
const t3 = await toastNow();
check('a restart that failed: 重启失败：and the reason, as an error', t3.error && t3.text === '重启失败：没有找到内核', JSON.stringify(t3));

// ---------- the history ----------
const hist = () => ev(`JSON.parse(localStorage.getItem('cg-term-history') || 'null')`);
const h1 = await hist();
check('the runs were written to the history, newest first, each once, under the old key', Array.isArray(h1) && h1.length === 2 && h1[0].lang === 'shell' && h1[0].code === 'nvidia-smi' && h1[1].lang === 'python' && h1[1].code === `print('one')${NL}print('two')`, JSON.stringify(h1));
check('…the dropdown lists them: 选择一条 first, then [Shell] / [Py] and the code\'s first line', JSON.stringify(await options('#term-history')) === JSON.stringify(['选择一条', '[Shell] nvidia-smi', "[Py] print('one')"]) && (await label('term-history')) === '选择一条');
// the same run again: kept once, moved to the front
await choose('#term-lang', 'Python');
await ev(`window.__sim.nextRun = 110; true`);
await setCode(`print('one')${NL}print('two')`);
await click('#btn-term-run');
await until(`document.getElementById('btn-term-run').disabled`, 3000, 50);
await simSet('default', [snap(A100, 110, { running: false, result: OK(10) })]);
await emit('exec_done', { account: 'default', run_id: 110, result: OK(10) });
await sleep(400);
const h2 = await hist();
check('the same code in the same language again is not kept twice, it goes to the front', h2.length === 2 && h2[0].lang === 'python' && h2[0].code === `print('one')${NL}print('two')` && h2[1].code === 'nvidia-smi', JSON.stringify(h2));
// a long first line is cut at 40 characters
await ev(`window.__sim.nextRun = 111; true`);
await setCode(`# ${'x'.repeat(60)}${NL}print(1)`);
await click('#btn-term-run');
await until(`document.getElementById('btn-term-run').disabled`, 3000, 50);
await simSet('default', [snap(A100, 111, { running: false, result: OK(10) })]);
await emit('exec_done', { account: 'default', run_id: 111, result: OK(10) });
await sleep(400);
const l3 = await options('#term-history');
check('a long first line is cut at 40 characters and ends in …', l3[1] === `[Py] # ${'x'.repeat(38)}…`, JSON.stringify(l3));
// taking one back
await setCode('something else');
await choose('#term-lang', 'Python');
check('choosing an entry puts its code and kind back, and the cursor is in the code box', await choose('#term-history', '[Shell] nvidia-smi') && (await codeValue()) === 'nvidia-smi' && (await label('term-lang')) === 'Shell' && (await ev(`document.activeElement === document.getElementById('term-code')`)));
check('…and the history box reads 选择一条 again', (await label('term-history')) === '选择一条');
// after a reload
await open();
check('after a reload the history is still there', JSON.stringify(await options('#term-history')) === JSON.stringify(['选择一条', `[Py] # ${'x'.repeat(38)}…`, "[Py] print('one')", '[Shell] nvidia-smi']), JSON.stringify(await options('#term-history')));
check('…and the output of the machine\'s last run is asked for anew', (await target()).includes(A100) && (await ev(`!!${CG}.execs.default[${js(A100)}]`)));

// ---------- a machine given back ----------
await pick(1);
await sleep(200);
check('before: the second machine is the shown one', (await target()).includes(G4));
await ev(`fetch('/api/accounts/default/held/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ${js(G4)} }) }).then(() => true)`);
await until(`document.querySelectorAll('#term-machines [data-part=machine]').length === 2`, 5000, 100);
await sleep(300);
check('the shown machine is given back: the first one is shown, the picker lost its button', (await target()).includes(A100) && (await picker()).items.length === 2 && (await picker()).items[0].pressed, JSON.stringify([await target(), await picker()]));
// a run on the machine that goes is dropped with it
await emit('exec_start', { account: 'awork1234', exec: snap(T4, 31) });
await sleep(200);
check('a run is in the store for the work machine', await ev(`!!${CG}.execs.awork1234 && !!${CG}.execs.awork1234[${js(T4)}]`));
await ev(`fetch('/api/accounts/awork1234/held/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ${js(T4)} }) }).then(() => true)`);
await until(`${CG}.statuses.awork1234.machines.length === 0`, 5000, 100);
await sleep(300);
check('a machine given back takes its run with it (the store keeps none of it)', await ev(`!${CG}.execs.awork1234[${js(T4)}]`) && JSON.stringify(await held()) === JSON.stringify({ default: [A100], awork1234: [] }), JSON.stringify(await held()));
check('one machine left: the picker is hidden, the target is that machine', !(await picker()).shown && (await target()) === `GPU A100（高内存） · ${A100} · 默认账号`);
await ev(`fetch('/api/accounts/default/held/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ${js(A100)} }) }).then(() => true)`);
await until(`${CG}.statuses.default.machines.length === 0`, 5000, 100);
await sleep(400);
check('no machine: 没有持有的机器, plain; no picker; no state tag; an empty output', (await target()) === '没有持有的机器' && (await ev(`document.getElementById('term-target').dataset.none`)) === 'true' && !(await picker()).shown && !(await state()).shown && (await out_()) === '', JSON.stringify([await target(), await picker(), await state(), await out_()]));
check('…执行 off, 停止等待 off, 重启内核 off, 清空输出 still on', JSON.stringify(await btns()) === '{"run":false,"cancel":false,"restart":false,"clear":true}', JSON.stringify(await btns()));
check('…the target is not mint but the card\'s ground, in the quiet colour', await ev(`(() => { const t = getComputedStyle(document.getElementById('term-target')); const card = getComputedStyle(document.querySelector('#tab-terminal [data-part=card]')); return t.backgroundColor === card.backgroundColor && t.color !== 'rgb(0, 0, 0)'; })()`));
await shot(join(out, 'terminal-none.png'));
const before = (await posts()).length;
await setCode('print(1)');
await ev(`document.getElementById('term-code').focus(); true`);
await ctrlEnter();
check('Ctrl+Enter with no machine sends nothing', (await posts()).length === before);
// a machine comes back: the page lives again
await ev(`fetch('/mock/grab?account=default&name=grab-new-1&label=${encodeURIComponent('GPU L4')}').then(() => true)`);
await until(`document.getElementById('btn-term-run').disabled === false`, 5000, 100);
check('a machine is grabbed: it is the target (with its account, there are two), 执行 and 重启内核 are on again', (await target()) === 'GPU L4 · grab-new-1 · 默认账号' && JSON.stringify(await btns()) === '{"run":true,"cancel":false,"restart":true,"clear":true}', JSON.stringify([await target(), await btns()]));

// ---------- the phone and the end ----------
if (phone) {
  const over = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: no sideways overflow', over <= 1, String(over));
  const r = await ev(`(() => { const e = document.getElementById('term-output').getBoundingClientRect(); const c = document.getElementById('term-code').getBoundingClientRect(); return [e.left, e.right, c.left, c.right, window.innerWidth]; })()`);
  check('phone: the code box and the output are inside the window', r[0] >= 0 && r[1] <= r[4] && r[2] >= 0 && r[3] <= r[4], JSON.stringify(r));
}
await fullShot(join(out, 'terminal-end.png'));
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
process.exit(summary() ? 0 : 1);
