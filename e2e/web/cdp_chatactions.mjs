// The chat page of the React front end (web/src/pages/create/chat), F3b: the actions on the messages: the versions of an answer (‹ 2 / 3 ›),
// 复制, 重新生成 (and the 重试 of an error note), 编辑 / 删除 of a user message, 导出 of a conversation.
// Part one is what the old check (e2e/cdp_chat_b.mjs) said, assertion for assertion (45 of them). The enlarged view of a message's pictures
// (the old e2e/cdp_chat_a.mjs: a thumbnail opens the lightbox, 关闭 closes it) is section 10, with the states that one did not play. The old one found elements by their classes; this one finds them by `data-part` / `data-act` / `data-role`.
// Part two is what it did not say, for every state of these actions: the busy states (a request on its way, an answer that runs: every button says
// 「正在回答」 and sends nothing; 复制 and 导出 are not asked), the ends of the versions' arrows, a switch that fails or comes while an answer runs,
// 复制 that works and fails, a regenerate that succeeds, is refused, is cut, is stopped, fails with the model's error; the edit (the form, the focus,
// the box's height, Escape, Ctrl+Enter, empty, unchanged, the question and its 取消, the buttons while it works, a refused request that keeps the
// form, what stays when the page is left and what goes when the conversation changes); 删除 (the question, 取消, a failure, a 404, the message and
// its answer gone); 导出 (the link that is clicked, its address and file name, from the header, from ⋯ and from the row's menu, nothing downloaded here);
// the phone (no overflow, the actions shown without a hover).
// Nothing is written to disk: the check puts a recorder in front of the clipboard (window.__clip, __clipMode) and of the click on a link with
// `download` (window.__dl: [href, download, rel, in the page]); a request is held back with window.__hold (checks that need `sending`).
// usage: MOCK_CHAT=1 node web/cdp_chatactions.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh)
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
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const SEED = 'c_seed00000001';
const BUSY = '正在回答：先停止，或者等它答完';
const js = (s) => JSON.stringify(s);
const CG = 'window.__cg.store.getState()';
const CTL = `window.__cg.chat.controller('llama-chat')`;
const ST = `${CTL}.store.getState()`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const text = (s) => ev(`(() => { const e = ${q(s)}; return e ? e.textContent : null; })()`);
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const exists = (s) => ev(`!!${q(s)}`);
const setVal = (s, t, event = 'input') => ev(`(() => { const x = ${q(s)}; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event(${js(event)}, { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => [r[1], r[0], r[2]])`);
const hook = (query) => fetch(`${BASE}/mock/llm?${query}`).then((r) => r.json());
const server = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const conv = () => server(`/api/chat/conversations/${SEED}`);
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? { id: t.id, msg: t.msg, type: t.type } : { id: window.__toastLog.length ? window.__toastLog[window.__toastLog.length - 1].id : 0, msg: '', type: '' }; })()`); // none now: the id is the last one raised, so a toast that has gone is not taken for a new one
/** Wait for a toast newer than `before` (its id) and return it. */
async function toastAfter(before, ms = 6000) {
  // from the record of every toast (checklib's window.__toastLog), so a toast that came and went before this looked is found too
  const got = await until(`window.__toastLog.some((t) => t.id > ${before})`, ms);
  return got ? ev(`window.__toastLog.find((t) => t.id > ${before})`) : { id: 0, msg: '(no new toast)', type: '' };
}
/** Run `act`, then wait for the toast it raises. */
async function toastOf(act) {
  const t0 = (await toastNow()).id;
  await act();
  return toastAfter(t0);
}
const top = `Array.from(document.querySelectorAll('[role=dialog]')).pop()`;
const dialogs = () => ev(`document.querySelectorAll('[role=dialog]').length`);
const modalMsg = () => ev(`${top}.querySelector('[data-part=modal-msg]').textContent`);
const confirmOk = async () => { await until(`${top} && ${top}.querySelector('button[type=submit]')`, 4000); await ev(`(${top}.querySelector('button[type=submit]').click(), true)`); };
const confirmCancel = async () => { await until(`${top} && ${top}.querySelector('[data-part=row] button[type=button]')`, 4000); await ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`); };
/** The question that comes up, answered (true = the OK button, false = 取消); returns its words and waits for the dialog to go. */
async function modal(ok) {
  await until(`${top} && ${top}.querySelector('button[type=submit]')`, 4000);
  const t = await modalMsg();
  await (ok ? confirmOk() : confirmCancel());
  await until(`document.querySelectorAll('[role=dialog]').length === 0`, 4000);
  return t;
}
const key = async (k, modifiers = 0) => {
  const code = { Enter: 13, Escape: 27 }[k];
  const base = { key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(k === 'Enter' && !modifiers ? { text: '\r' } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};
const PAGE = '[data-part=page][data-plugin=llama-chat]';
const MAIN = `${PAGE} [data-part=main]`;
const listOpen = () => ev(`${q(MAIN)}.classList.contains('list-open')`);
const openDrawer = async () => { if (phone && !(await listOpen())) { await click('[data-act=list]'); await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`); await sleep(250); } };
const rowOf = (title) => `(${qa('[data-part=item]')}.find((r) => r.querySelector('[data-part=item-title]') && r.querySelector('[data-part=item-title]').textContent === ${js(title)}))`;
async function openConv(title) {
  await openDrawer();
  const ok = await ev(`(() => { const r = ${rowOf(title)}; if (!r) return false; r.click(); return true; })()`);
  await until(`(${q('[data-part=title]')} || {}).textContent === ${js(title)} && ${ST}.conv && ${ST}.conv.title === ${js(title)}`, 6000);
  return ok;
}
const noOverflow = () => ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
const asstOf = (i) => `${qa('[data-role=assistant]')}[${i}]`;
const userOf = (i) => `${qa('[data-role=user]')}[${i}]`;
const variantN = (i) => ev(`(() => { const n = ${asstOf(i)}.querySelector('[data-part=variant-n]'); return n ? n.textContent : null; })()`);
const bodyOf = (i) => ev(`${asstOf(i)}.querySelector('[data-part=body]').textContent`);
const nAsst = () => ev(`${qa('[data-role=assistant]')}.length`);
const waitDone = (n = 1, ms = 30000) => until(`${qa('[data-role=assistant]')}.length >= ${n} && ${qa('[data-role=assistant]')}.every((a) => a.dataset.status !== 'streaming') && ${ST}.streaming.length === 0 && !${ST}.sending`, ms);
/** The button of an answer / a user message, found by its place and its act. */
const aBtn = (i, act) => `${asstOf(i)}.querySelector('[data-act=${act}]')`;
const uBtn = (i, act) => `${userOf(i)}.querySelector('[data-act=${act}]')`;
const pressSend = async () => { await until(`!${q('[data-act=send]')}.disabled && ${q('[data-act=send]')}.dataset.mode === 'send'`, 10000); await click('[data-act=send]'); };
const say = async (t, n) => { const want = n === undefined ? (await nAsst()) + 1 : n; await setVal('[data-part=box]', t); await pressSend(); await waitDone(want); };
const edit = () => ev(`(() => { const f = ${q('[data-part=edit]')}; return f ? { val: f.querySelector('[data-part=edit-box]').value, thumbs: f.querySelectorAll('[data-part=thumb]').length, xs: f.querySelectorAll('[data-act=edit-remove-image]').length, btns: Array.from(f.querySelectorAll('[data-act=edit-save],[data-act=edit-cancel]')).map((x) => x.textContent).join(), save: f.querySelector('[data-act=edit-save]').disabled, cancel: f.querySelector('[data-act=edit-cancel]').disabled } : null; })()`);
const lastDownload = () => ev(`window.__dl.pop()`);
const noRequest = async (re, what, act) => {
  const n0 = (await reqs(re)).length;
  const r = await act();
  check(`${what}: nothing is sent`, (await reqs(re)).length === n0);
  return r;
};
const SENDS = /(POST \/api\/chat\/(send|regenerate|edit)|DELETE \/api\/chat\/conversations\/[^/]+\/messages|PATCH \/api\/chat\/conversations\/[^/]+\/messages)/;

// ---------- the page's set-up: the theme, the recorder of requests (checklib), a clipboard and downloads that write nothing ----------
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
  window.__clip = []; window.__dl = []; window.__clipMode = 'ok'; window.__execOk = true; window.__exec = [];
  try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => (window.__clipMode === 'reject' ? Promise.reject(new Error('denied')) : (window.__clip.push(String(t)), Promise.resolve())) }, configurable: true }); } catch (e) {}
  document.execCommand = (c) => { window.__exec.push([c, document.activeElement && document.activeElement.value]); return window.__execOk; };
  // a click on a link that downloads is recorded and goes nowhere (no file is written)
  const click0 = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download')) { window.__dl.push([this.getAttribute('href'), this.getAttribute('download'), this.getAttribute('rel'), this.isConnected, this.style.display]); return; }
    return click0.call(this);
  };
  // a request held back (window.__hold: a regexp of "METHOD url"), let go with window.__release()
  window.__hold = null; window.__held = [];
  window.__release = () => { window.__hold = null; window.__held.splice(0).forEach((r) => r()); };
  const f = window.fetch;
  window.fetch = (u, o) => {
    const k = ((o && o.method) || 'GET') + ' ' + String(u);
    if (window.__hold && new RegExp(window.__hold).test(k)) return new Promise((r) => window.__held.push(r)).then(() => f(u, o));
    return f(u, o);
  };
  // an event stream the check drives: a stub for one request with sse: true (window.__live[i].emit(name, data), .end())
  window.__stub = [];
  window.__live = [];
  const enc = new TextEncoder();
  const g = window.fetch;
  window.fetch = (u, o) => {
    const k = ((o && o.method) || 'GET') + ' ' + String(u);
    const i = window.__stub.findIndex((x) => new RegExp(x.re).test(k));
    if (i < 0) return g(u, o);
    const st = window.__stub[i];
    if (st.once) window.__stub.splice(i, 1);
    if (window.__reqs) window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]);
    if (!st.sse) return Promise.resolve(new Response(JSON.stringify(st.json), { status: st.status || 200, headers: { 'Content-Type': 'application/json' } }));
    let ctrl;
    const live = { url: String(u), body: o && typeof o.body === 'string' ? o.body : null, ended: false };
    const body = new ReadableStream({ start(c) { ctrl = c; } });
    live.emit = (name, data) => ctrl.enqueue(enc.encode('event: ' + name + '\\ndata: ' + JSON.stringify(data) + '\\n\\n'));
    live.end = () => { live.ended = true; try { ctrl.close(); } catch (e) {} };
    window.__live.push(live);
    if (typeof st.open === 'function') st.open(live);
    return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
  };
  })();`,
});

async function open(hash = '#create/llama-chat', { reload = false } = {}) {
  if (reload) await send('Page.reload');
  else await send('Page.navigate', { url: `${BASE}/${hash}` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
  await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
}
const reload = () => open('#create/llama-chat', { reload: true });
const openSeed = async () => (await openConv('猫为什么喜欢纸箱')) && (await until(`${qa('[data-role=assistant]')}.length >= 1`, 6000));

// ---------- start ----------
await hook('reset=1&ms=2');
await server('/mock/chatstate?reset=1');
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await open();
check('opening the seed conversation', await openSeed());

// ====================================================================================================================
// 1: variants (old section 1)
// ====================================================================================================================
const v0 = await ev(`(() => { const a = ${asstOf(0)}; return { n: a.querySelector('[data-part=variant-n]').textContent, prev: a.querySelector('[data-act=variant-prev]').disabled, next: a.querySelector('[data-act=variant-next]').disabled, acts: Array.from(a.querySelectorAll('[data-slot=actions] [data-act]')).map((x) => x.dataset.act).join() }; })()`);
check('a message with 2 variants shows ‹ 2 / 2 ›, next disabled, then 复制 and 重新生成', v0.n === '2 / 2' && !v0.prev && v0.next && v0.acts === 'variant-prev,variant-next,copy,regen', JSON.stringify(v0));
check('a message with one variant has no switcher', (await ev(`!${asstOf(1)}.querySelector('[data-part=variants]')`)) && (await variantN(1)) === null);
const second0 = await bodyOf(0);
await ev(`${aBtn(0, 'variant-prev')}.click()`);
check('‹ switches to variant 1: the label and the text change', await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '1 / 2'`, 5000) && (await until(`${asstOf(0)}.querySelector('[data-part=body]').textContent === '图里是一只橘猫。'`, 4000)) && second0 !== '图里是一只橘猫。');
check('the panel keeps it: active 0', (await conv()).messages[1].active === 0);
await reload();
check('after a reload the choice is still shown', (await openSeed()) && (await variantN(0)) === '1 / 2' && (await bodyOf(0)) === '图里是一只橘猫。');
await ev(`${aBtn(0, 'variant-next')}.click()`);
check('› goes back to 2 / 2 (and the panel agrees)', (await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '2 / 2'`, 5000)) && (await conv()).messages[1].active === 1);

// ---- (new) the arrows at the ends, the request, the header, a switch that fails ----
const ends = async (i) => ev(`(() => { const a = ${asstOf(i)}; return [a.querySelector('[data-act=variant-prev]').disabled, a.querySelector('[data-act=variant-next]').disabled]; })()`);
check('2 / 2: › is disabled (the last version), ‹ is not', JSON.stringify(await ends(0)) === '[false,true]');
check('the arrows have their titles', await ev(`${aBtn(0, 'variant-prev')}.title === '上一个版本' && ${aBtn(0, 'variant-next')}.title === '下一个版本' && ${aBtn(0, 'variant-prev')}.getAttribute('aria-label') === '上一个版本'`));
await noRequest(SENDS, 'a press on the disabled › (the last version)', async () => { await ev(`${aBtn(0, 'variant-next')}.click()`); await frames(); });
const sw0 = await reqs(/PATCH \/api\/chat\/conversations\/[^/]+\/messages/);
check('the switch since the reload sent PATCH {active: 1} for the message (the page was reloaded after the first one)', sw0.length === 1 && JSON.parse(sw0[0][2]).active === 1 && sw0[0][1].includes(SEED), JSON.stringify(sw0));
// a switch the panel refuses: the label and the text stay, an error toast, the arrows work again
await ev(`window.__fail = { re: '^PATCH /api/chat/conversations/', status: 500, error: '换不了（测试）' }; true`);
const tSw = await toastOf(() => ev(`${aBtn(0, 'variant-prev')}.click()`));
await ev(`window.__fail = null; true`);
check('a switch the panel refused: an error toast with its words, the label and the text are as they were', tSw.type === 'error' && tSw.msg === '换不了（测试）' && (await variantN(0)) === '2 / 2' && (await bodyOf(0)) === second0 && (await conv()).messages[1].active === 1, JSON.stringify(tSw));
await ev(`${aBtn(0, 'variant-prev')}.click()`);
check('after the failure the arrow works again', await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '1 / 2'`, 5000));
check('the header\'s context line follows the version shown (the model line is still there)', (await text('[data-part=model]')) === 'qwen3-8b');
await ev(`${aBtn(0, 'variant-next')}.click()`);
await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '2 / 2'`, 5000);
// a switch while the page holds the answer's thinking block open: the new version's boxes start empty (the old page made a new view)
await ev(`(() => { ${asstOf(0)}.querySelector('[data-part=think] > summary').click(); return true; })()`);
await ev(`${aBtn(0, 'variant-prev')}.click()`);
await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '1 / 2'`, 5000);
check('switching to a version without thinking hides the block and leaves no text of the other version', await ev(`${asstOf(0)}.querySelector('[data-part=think]').hidden === true || ${asstOf(0)}.querySelector('[data-part=think-body]').textContent === ''`) && (await bodyOf(0)) === '图里是一只橘猫。');
await ev(`${aBtn(0, 'variant-next')}.click()`);
check('and back: the text of the second version, the block as it belongs to it, closed', await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '2 / 2' && ${asstOf(0)}.querySelector('[data-part=body]').textContent === ${js(second0)}`, 5000) && (await ev(`!${asstOf(0)}.querySelector('[data-part=think]').open`)));

// ====================================================================================================================
// 2: copy (old section 2)
// ====================================================================================================================
async function frames() { await ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`); }
const nCopy0 = (await reqs(SENDS)).length;
const want = (await conv()).messages[1].variants[1].content;
const tCopy = await toastOf(() => ev(`${aBtn(0, 'copy')}.click()`));
check('复制 on an answer puts its Markdown on the clipboard and toasts 已复制', (await ev(`window.__clip.pop()`)) === want && tCopy.msg === '已复制' && tCopy.type === 'success', want.slice(0, 50));
const tCopyU = await toastOf(() => ev(`${userOf(1)}.querySelector('[data-act=copy]').click()`));
check('复制 on a user message puts its text on the clipboard', (await ev(`window.__clip.pop()`)) === '那它为什么总钻纸箱？' && tCopyU.msg === '已复制');
// the fallback: no clipboard API, document.execCommand('copy') with the text selected
await ev(`(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); window.__exec = []; return true; })()`);
const tFb = await toastOf(() => ev(`${userOf(1)}.querySelector('[data-act=copy]').click()`));
check('without the clipboard API the fallback copies the same text', JSON.stringify(await ev(`window.__exec`)) === JSON.stringify([['copy', '那它为什么总钻纸箱？']]) && tFb.msg === '已复制');
// (new) the fallback fails too: the words that tell what to do
await ev(`window.__execOk = false; true`);
const tFail = await toastOf(() => ev(`${userOf(1)}.querySelector('[data-act=copy]').click()`));
await ev(`window.__execOk = true; true`);
check('copy that fails everywhere: an error toast 「复制失败，请手动选中复制」 (the page works on)', tFail.msg === '复制失败，请手动选中复制' && tFail.type === 'error' && (await ev(`!${q('[data-part=edit]')} && ${ST}.sending === false`)));
await ev(`Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => (window.__clipMode === 'reject' ? Promise.reject(new Error('denied')) : (window.__clip.push(String(t)), Promise.resolve())) }, configurable: true }); window.__clip.length = 0; true`);
// (new) the clipboard API refuses (no permission): the fallback runs
await ev(`window.__clipMode = 'reject'; window.__exec = []; true`);
const tDenied = await toastOf(() => ev(`${aBtn(0, 'copy')}.click()`));
await ev(`window.__clipMode = 'ok'; true`);
check('a clipboard that says no: the fallback copies the answer and says 已复制', tDenied.msg === '已复制' && (await ev(`window.__exec.length === 1 && window.__exec[0][1] === ${js(want)}`)) && (await ev(`window.__clip.length === 0`)));
check('复制 sends nothing and changes nothing (no later question, no busy state)', (await reqs(SENDS)).length === nCopy0 && (await dialogs()) === 0);
// an answer without text has no 复制 button: made in the page's data (a message the mock has no way to make)
await ev(`(() => { const m = ${ST}.conv.messages[3]; const v = m.variants[m.active]; window.__keepContent = v.content; v.content = '<think>只有思考</think>'; ${CTL}.paintMessage(m.id); return true; })()`);
check('an answer whose content is only thinking has no 复制 (the text is what is copied), 重新生成 stays', (await until(`!${asstOf(1)}.querySelector('[data-act=copy]') && !!${asstOf(1)}.querySelector('[data-act=regen]')`, 3000)));
await ev(`(() => { const m = ${ST}.conv.messages[3]; m.variants[m.active].content = window.__keepContent; ${CTL}.paintMessage(m.id); return true; })()`);
await until(`!!${asstOf(1)}.querySelector('[data-act=copy]')`, 3000);

// ====================================================================================================================
// 2b: (new) every button while the page is busy: a request on its way (sending), an answer that runs
// ====================================================================================================================
// (a) 发送 / a regenerate has been pressed and the request is not answered: `sending`
await ev(`window.__hold = '^POST /api/chat/regenerate$'; true`);
const nSends0 = (await reqs(SENDS)).length;
await ev(`(${aBtn(1, 'regen')}.click(), true)`);
check('a regenerate on its way: sending is set, the button of the box is off, the request is held back (not at the panel yet)', await until(`${ST}.sending === true && ${q('[data-act=send]')}.disabled && window.__held.length === 1`, 8000) && (await reqs(SENDS)).length === nSends0);
const busySending = [];
for (const [label, sel] of [['‹', aBtn(0, 'variant-prev')], ['重新生成 of the first answer', aBtn(0, 'regen')], ['编辑', uBtn(0, 'edit')], ['删除', uBtn(1, 'delete')], ['重新生成 of the last answer', aBtn(1, 'regen')]]) {
  const t0 = (await toastNow()).id;
  await ev(`(${sel}.click(), true)`);
  const t = await toastAfter(t0, 3000);
  busySending.push([label, t.id > t0 ? t.msg : null, t.type]);
}
check('while a request is on its way every button of a message says 「正在回答：先停止，或者等它答完」 (an info toast), and none asks a question or opens a form', busySending.every((x) => x[1] === BUSY && x[2] === 'info') && (await dialogs()) === 0 && !(await exists('[data-part=edit]')), JSON.stringify(busySending));
check('and sends nothing more (the one regenerate is on hold), the version is as it was', (await reqs(SENDS)).length === nSends0 && (await variantN(0)) === '2 / 2');
const tCopyBusy = await toastOf(() => ev(`${aBtn(0, 'copy')}.click()`));
check('复制 is not stopped by it (it only reads)', tCopyBusy.msg === '已复制');
await ev(`(() => { window.__release(); return true; })()`);
check('the request goes on when it is let go: the answer comes and ends, a variant is added to the last answer', (await waitDone(2, 20000)) && (await conv()).messages[3].variants.length === 2);
check('then nothing is busy: 发送 follows the box (off while it is empty), the arrows work', await until(`${ST}.sending === false && ${ST}.streaming.length === 0`, 4000) && (await variantN(1)) === '2 / 2');
// (b) an answer that runs (slow stream)
await hook('slow=120');
await ev(`(${aBtn(1, 'regen')}.click(), true)`);
check('an answer that runs: the box shows 停止 and the answer streams', await until(`${q('[data-act=send]')}.dataset.mode === 'stop' && ${qa('[data-role=assistant].streaming')}.length === 1`, 8000));
const busyRun = [];
for (const [label, sel] of [['‹', aBtn(0, 'variant-prev')], ['重新生成 of the first answer', aBtn(0, 'regen')], ['编辑', uBtn(0, 'edit')], ['删除', uBtn(1, 'delete')]]) {
  const t0 = (await toastNow()).id;
  await ev(`(${sel}.click(), true)`);
  const t = await toastAfter(t0, 3000);
  busyRun.push([label, t.id > t0 ? t.msg : null]);
}
check('while an answer runs: the same words from every button, no question, no form', busyRun.every((x) => x[1] === BUSY) && (await dialogs()) === 0 && !(await exists('[data-part=edit]')), JSON.stringify(busyRun));
check('the answer that runs has no footer yet (no 重新生成 on it), the others keep theirs', await ev(`!${qa('[data-role=assistant].streaming')}[0].querySelector('[data-slot=actions]') && !!${asstOf(0)}.querySelector('[data-slot=actions]')`));
check('the 重试 / 删除 requests were not sent', (await reqs(/DELETE \/api\/chat\/conversations\/[^/]+\/messages/)).length === 0);
// the arrows say so too while another answer runs: the first answer is not the one that runs
const nPatch = (await reqs(/PATCH \/api\/chat\/conversations\/[^/]+\/messages/)).length;
await ev(`(${aBtn(0, 'variant-prev')}.click(), true)`);
check('a switch of versions while another answer runs is not sent, the label stays', (await reqs(/PATCH \/api\/chat\/conversations\/[^/]+\/messages/)).length === nPatch && (await variantN(0)) === '2 / 2');
// 导出 is not stopped by the busy state: it only asks for a file
// the streaming thread scrolls and a scroll closes the menu (as in the old page): open it and take the entry in one step, again if it closed
let expTries = 0;
if (phone) {
  for (; expTries < 5 && !(await ev(`window.__dl.length > 0`)); expTries++) {
    await ev(`(async () => { if (!${q('[data-part=menu]')}) ${q('[data-act=head-menu]')}.click(); for (let i = 0; i < 40; i++) { const e = ${q('[data-part=menu] [data-act=export]')}; if (e) { e.click(); return true; } await new Promise((r) => setTimeout(r, 0)); } return false; })()`);
    await until(`window.__dl.length > 0`, 1500);
  }
} else await click('[data-part=head-actions] [data-act=export]');
const expDl = await until(`window.__dl.length === 1`, 3000);
const expList = await ev(`window.__dl.slice()`);
check('导出 works while an answer runs (it is not a part of the conversation)', expDl && (await lastDownload())[0] === `/api/chat/conversations/${SEED}/export`, JSON.stringify({ tries: expTries, dl: expList, menu: await exists('[data-part=menu]'), mode: await ev(`${q('[data-act=send]')}.dataset.mode`) }));
await click('[data-act=send]');
check('停止 ends it: 「已停止」, the answer stays with what it had', await until(`${ST}.streaming.length === 0 && ${asstOf(1)}.dataset.status === 'stopped' && !!${asstOf(1)}.querySelector('[data-note=stopped]')`, 10000));
await hook('ms=2');
check('after the stop the stopped answer offers 重新生成 again (and its version is shown)', await until(`!!${aBtn(1, 'regen')} && ${asstOf(1)}.querySelector('[data-part=variant-n]').textContent === '3 / 3'`, 5000) && (await conv()).messages[3].variants[2].status === 'stopped');

// ====================================================================================================================
// 3: regenerate (old section 3)
// ====================================================================================================================
const labelRegen = await ev(`${aBtn(0, 'regen')}.textContent`);
check('the footer button reads 重新生成', labelRegen === '重新生成');
const nRegen0 = (await reqs(/POST \/api\/chat\/regenerate$/)).length;
await ev(`${aBtn(0, 'regen')}.click()`);
const m1 = await modal(false);
check('regenerating a message with later messages asks first (2 later), cancel changes nothing', m1 === '重新生成会删掉这条回答后面的 2 条消息。继续吗？' && (await conv()).messages.length === 4 && (await variantN(0)) === '2 / 2', m1);
check('cancel sent nothing and the box is free', (await reqs(/POST \/api\/chat\/regenerate$/)).length === nRegen0 && (await ev(`${ST}.sending === false`)));
await ev(`${aBtn(0, 'regen')}.click()`);
await modal(true);
check('confirmed: a third variant is generated and shown', (await waitDone(1, 20000)) && (await until(`${qa('[data-role=assistant]')}.length === 1 && ${asstOf(0)}.querySelector('[data-part=variant-n]') && ${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '3 / 3'`, 8000)));
const c3 = await conv();
check('the panel: later messages deleted, 3 variants, the new one active', c3.messages.length === 2 && c3.messages[1].variants.length === 3 && c3.messages[1].active === 2 && c3.messages[1].variants[2].status === 'done', JSON.stringify([c3.messages.length, c3.messages[1].variants.length, c3.messages[1].active]));
const rb = (await reqs(/POST \/api\/chat\/regenerate$/)).map((r) => JSON.parse(r[2])).filter((x) => x.message === c3.messages[1].id);
check('the regenerate body: conversation, message, options, thinking, plugin, machine', rb.length >= 1 && rb.every((x) => x.conversation === SEED && !!x.options && 'thinking' in x && x.plugin === 'llama-chat' && /\//.test(x.machine)), JSON.stringify(rb));
await ev(`${aBtn(0, 'regen')}.click()`);
check('the last message regenerates without a question (a fourth variant)', (await until(`${asstOf(0)}.querySelector('[data-part=variant-n]') && ${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '4 / 4'`, 15000)) && (await dialogs()) === 0 && (await waitDone(1, 15000)));
// (new) a regenerate the panel refuses: an error toast with its words, nothing changes, the answer is not marked failed
await ev(`window.__fail = { re: 'POST /api/chat/regenerate', status: 409, error: '这个对话正在回答（测试）' }; true`);
const tRef = await toastOf(() => ev(`${aBtn(0, 'regen')}.click()`));
await ev(`window.__fail = null; true`);
check('a regenerate the panel refused: an error toast with its words, the answer and its 4 / 4 are as they were, no error note, the box is free', tRef.type === 'error' && tRef.msg === '这个对话正在回答（测试）' && (await until(`${ST}.sending === false`, 3000)) && (await variantN(0)) === '4 / 4' && (await ev(`!${asstOf(0)}.querySelector('[data-note=error]')`)) && (await conv()).messages[1].variants.length === 4, JSON.stringify(tRef));
check('and 重新生成 can be pressed again (the button is not stuck)', await ev(`!${aBtn(0, 'regen')}.disabled && ${q('[data-act=send]')}.dataset.mode === 'send'`));
// (new) a stream that is cut after a few pieces (no end): the page ends the answer, whatever way the panel's record goes
await hook('cut=1');
await ev(`${aBtn(0, 'regen')}.click()`);
check('a stream that is cut: the answer ends (not stuck), the box is back to 发送, no regenerate is sent twice', (await until(`${ST}.sending === false && ${ST}.streaming.length === 0 && ${asstOf(0)}.dataset.status !== 'streaming'`, 30000)) && (await reqs(/POST \/api\/chat\/regenerate$/)).length >= 1 && (await ev(`!${qa('[data-role=assistant].streaming')}.length`)));
const cutVariants = (await conv()).messages[1].variants.length;
check('the version that was cut is the shown one and has what came of it (or the error that says it broke)', cutVariants === 5 && (await variantN(0)) === '5 / 5' && ((await bodyOf(0)).length > 0 || (await ev(`!!${asstOf(0)}.querySelector('[data-note]')`))), `${cutVariants} ${await variantN(0)}`);
await hook('reset=1&ms=2');
// (new) an answer that is stopped while it runs: a regenerate that is stopped
await hook('slow=120');
await ev(`${aBtn(0, 'regen')}.click()`);
await until(`${q('[data-act=send]')}.dataset.mode === 'stop' && ${asstOf(0)}.dataset.status === 'streaming'`, 8000);
await until(`${asstOf(0)}.querySelector('[data-part=body]').textContent.length > 4`, 8000);
const vBefore = (await variantN(0));
await click('[data-act=send]');
await until(`${ST}.streaming.length === 0 && ${asstOf(0)}.dataset.status === 'stopped'`, 10000);
await hook('ms=2');
check('a regenerate that is stopped: 「已停止」, the partial text is kept as a new version (the label counts it), 重新生成 is there again', (await ev(`!!${asstOf(0)}.querySelector('[data-note=stopped]') && !!${aBtn(0, 'regen')}`)) && vBefore !== (await variantN(0)) && (await bodyOf(0)).length > 0 && (await ev(`${ST}.sending === false`)));
// an error, then 重试
await hook('fail=1');
await ev(`${aBtn(0, 'regen')}.click()`);
check('a failing regenerate leaves an error note with 重试', await until(`${asstOf(0)}.dataset.status === 'error' && ${aBtn(0, 'retry')}`, 15000), await ev(`${asstOf(0)}.textContent`));
check('the error note says 「出错了：…」 and has the button 重试 (small, ghost)', await ev(`${asstOf(0)}.querySelector('[data-note=error]').textContent.startsWith('出错了：') && ${aBtn(0, 'retry')}.textContent === '重试'`));
check('an answer in error has no 复制 (no text) and still offers 重新生成 in its footer', await ev(`!${aBtn(0, 'copy')} && !!${aBtn(0, 'regen')}`));
await hook('reset=1&ms=2');
await ev(`${aBtn(0, 'retry')}.click()`);
check('重试 generates a new variant that finishes', await until(`${asstOf(0)}.dataset.status === 'done' && ${asstOf(0)}.querySelector('[data-part=variant-n]') && !${aBtn(0, 'retry')}`, 15000));
const c4 = await conv();
check('the panel has the variants of those regenerates (8), the last is done', c4.messages[1].variants.length === 8 && c4.messages[1].variants[7].status === 'done' && c4.messages[1].active === 7, JSON.stringify([c4.messages[1].variants.length, c4.messages[1].active]));
await shot(join(out, `actions-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ====================================================================================================================
// 4: edit (old section 4)
// ====================================================================================================================
await setVal('[data-part=box]', '第二个问题');
await pressSend();
check('a second question is answered (4 messages)', (await waitDone(2, 20000)) && (await conv()).messages.length === 4);
const idUser1 = (await conv()).messages[0].id;
await ev(`${uBtn(0, 'edit')}.click()`);
const ed = await (async () => { await until(`!!${q('[data-part=edit]')}`, 4000); return edit(); })();
check('编辑: a text box with the text, the picture with ×, 保存并重新发送 and 取消', !!ed && ed.val === '这张图里是什么？' && ed.thumbs === 1 && ed.xs === 1 && ed.btns === '保存并重新发送,取消', JSON.stringify(ed));
if (phone) check('the edit form fits at 390 px', await noOverflow());
await shot(join(out, `edit-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
// (new) the form's details: the user message is its form (no bubble, no buttons), the box has the focus with the cursor at the end, its label
check('the form takes the place of the message: no bubble and no 复制 / 编辑 / 删除 while it is open, the label of the box is 编辑消息', await ev(`(() => { const r = ${userOf(0)}; return !r.querySelector('[data-part=bubble]') && !r.querySelector('[data-slot=user-actions]') && r.classList.contains('editing') && r.querySelector('[data-part=edit-box]').getAttribute('aria-label') === '编辑消息'; })()`));
check('the box has the focus, the cursor at the end of the text', await ev(`(() => { const t = ${q('[data-part=edit-box]')}; return document.activeElement === t && t.selectionStart === t.value.length && t.selectionEnd === t.value.length; })()`));
check('the state holds the form (the controller keeps it): the message, the text, the pictures, not busy', await ev(`(() => { const e = ${ST}.editing; return !!e && e.mid === ${js(idUser1)} && e.text === '这张图里是什么？' && e.keep.length === 1 && e.busy === false; })()`));
await setVal('[data-part=edit-box]', Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行`).join('\n'));
check('the box grows with its text, at most 40 % of the window', await until(`parseFloat(${q('[data-part=edit-box]')}.style.height) > 100`, 3000) && (await ev(`parseFloat(${q('[data-part=edit-box]')}.style.height) <= Math.round(innerHeight * 0.4) + 0.5`)));
await setVal('[data-part=edit-box]', '改了一半');
// 取消 (the button)
await click('[data-act=edit-cancel]');
check('取消 restores the bubble and changes nothing', (await until(`!${q('[data-part=edit]')}`, 3000)) && (await text(`[data-role=user] [data-part=utext]`)) === '这张图里是什么？' && (await ev(`${qa('[data-role=user] [data-part=thumb]')}.length`)) === 1 && (await conv()).messages[0].text === '这张图里是什么？' && (await conv()).messages.length === 4 && (await ev(`${ST}.editing === null`)));
// (new) Escape cancels too
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')} && document.activeElement === ${q('[data-part=edit-box]')}`, 3000);
await setVal('[data-part=edit-box]', '用 Esc 放弃');
await key('Escape');
check('Escape in the box cancels the edit (the text is not kept, nothing is sent)', (await until(`!${q('[data-part=edit]')}`, 3000)) && (await text(`[data-role=user] [data-part=utext]`)) === '这张图里是什么？' && (await reqs(/POST \/api\/chat\/edit$/)).length === 0);
// (new) a second 编辑 while one is open: the first is dropped, the second shows its own text
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
await setVal('[data-part=edit-box]', '第一条改到一半');
await ev(`${uBtn(1, 'edit')}.click()`);
check('编辑 on another message while a form is open: the first goes back to its bubble, the second shows its text', await until(`${qa('[data-part=edit]')}.length === 1 && ${userOf(1)}.querySelector('[data-part=edit-box]')`, 3000) && (await ev(`${userOf(1)}.querySelector('[data-part=edit-box]').value`)) === '第二个问题' && (await text(`[data-role=user] [data-part=utext]`)) === '这张图里是什么？', await ev(`JSON.stringify([${qa('[data-part=edit]')}.length, ${ST}.editing && ${ST}.editing.mid, ${qa('[data-role=user]')}.map((u) => u.dataset.id + ':' + !!u.querySelector('[data-part=edit]'))])`));
await until(`document.activeElement === ${q('[data-part=edit-box]')}`, 3000);
await key('Escape');
await until(`!${q('[data-part=edit]')}`, 3000);
// (new) empty
await ev(`${uBtn(1, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
await setVal('[data-part=edit-box]', '  \n ');
const tEmpty = await toastOf(() => click('[data-act=edit-save]'));
check('an edit with no text and no picture: 「先写点什么」 (error), nothing is sent, the form stays and its buttons are on', tEmpty.msg === '先写点什么' && tEmpty.type === 'error' && (await reqs(/POST \/api\/chat\/edit$/)).length === 0 && (await ev(`(() => { const e = ${q('[data-part=edit]')}; return !!e && !e.querySelector('[data-act=edit-save]').disabled && !e.querySelector('[data-act=edit-cancel]').disabled; })()`)) && (await dialogs()) === 0);
await until(`document.activeElement === ${q('[data-part=edit-box]')}`, 3000);
await key('Escape');
await until(`!${q('[data-part=edit]')}`, 3000);
// an edit with a picture and no text goes (a picture is something)
// the real edit of the old check
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
await setVal('[data-part=edit-box]', '改过的问题');
await ev(`(${q('[data-act=edit-remove-image]')}.click(), true)`);
check('× removes the picture from the form', await until(`${qa('[data-part=edit] [data-part=thumb]')}.length === 0`, 3000) && (await ev(`${q('[data-part=edit-thumbs]')}.hidden === true`)) && (await ev(`${ST}.editing.keep.length === 0`)));
// (new) the empty text is allowed with a picture; here it is the text that stays, so test the refusal of the button first with the keys
await click('[data-act=edit-save]');
const m2 = await modal(false);
check('saving asks first: 「编辑后会删掉这条后面的 3 条消息，重新回答。继续吗？」; cancel keeps the form and the data', m2 === '编辑后会删掉这条后面的 3 条消息，重新回答。继续吗？' && (await exists('[data-part=edit]')) && (await conv()).messages[0].text === '这张图里是什么？' && (await ev(`!${q('[data-act=edit-save]')}.disabled`)), m2);
check('after 取消 of the question both buttons of the form are on again and the text is what was typed', (await edit()).save === false && (await edit()).cancel === false && (await edit()).val === '改过的问题' && (await ev(`${ST}.editing.busy === false && ${ST}.sending === false`)));
// (new) while the question is up the two buttons are off
await click('[data-act=edit-save]');
await until(`document.querySelectorAll('[role=dialog]').length === 1`, 4000);
const offWhileAsking = await edit();
await modal(false);
check('while the question is up 保存并重新发送 and 取消 are off', offWhileAsking.save === true && offWhileAsking.cancel === true, JSON.stringify(offWhileAsking));
// (new) a refused edit keeps the form with what was typed; nothing was deleted
await ev(`window.__fail = { re: 'POST /api/chat/edit', status: 500, error: '改不了（测试）' }; true`);
const t0EdFail = (await toastNow()).id;
const r0EdFail = (await reqs(/POST \/api\/chat\/edit/)).length;
await click('[data-act=edit-save]');
await modal(true);
const tEdFail = await toastAfter(t0EdFail, 6000);
await ev(`window.__fail = null; true`);
check('an edit the panel refused: an error toast with its words, the form stays with the text typed, the buttons are on, the messages are all there', tEdFail.type === 'error' && tEdFail.msg === '改不了（测试）' && (await until(`!!${q('[data-part=edit]')} && !${q('[data-act=edit-save]')}.disabled && ${ST}.sending === false`, 4000)) && (await edit()).val === '改过的问题' && (await edit()).thumbs === 0 && (await conv()).messages.length === 4 && (await ev(`${qa('[data-role=user]')}.length`)) === 2, JSON.stringify({ toast: tEdFail, toasts: await ev(`window.__toastLog.filter((t) => t.id > ${t0EdFail})`), edits: (await reqs(/POST \/api\/chat\/edit/)).length - r0EdFail, dialogs: await dialogs() }));
// (new) leaving the page and coming back: the form and its text are still there
await setVal('[data-part=edit-box]', '改过的问题（再改一点）');
await ev(`location.hash = '#dashboard'; true`);
await until(`document.getElementById('tab-create').hidden`, 4000);
await ev(`location.hash = '#create/llama-chat'; true`);
await until(`!document.getElementById('tab-create').hidden && !${q(PAGE)}.hidden`, 4000);
check('leaving the page and coming back: the form is still open with the text and the controller state', (await edit()) !== null && (await edit()).val === '改过的问题（再改一点）' && (await ev(`${ST}.editing.text === '改过的问题（再改一点）'`)));
// (new) the conversation changes: the form goes (as the old page's did, with the thread that was drawn again)
await openConv('写一首关于秋天的诗');
check('another conversation opened: no form there', !(await exists('[data-part=edit]')) && (await ev(`${ST}.editing === null`)));
await openSeed();
check('back in the first one: the form is not there, the messages are as the panel has them', !(await exists('[data-part=edit]')) && (await text(`[data-role=user] [data-part=utext]`)) === '这张图里是什么？');
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
await setVal('[data-part=edit-box]', '新对话会放弃它');
await openDrawer();
await click('[data-act=new]');
await until(`${ST}.conv === null`, 3000);
check('新对话 drops the form too', (await ev(`${ST}.editing === null`)) && !(await exists('[data-part=edit]')));
await openSeed();
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
await setVal('[data-part=edit-box]', '改过的问题');
await ev(`(${q('[data-act=edit-remove-image]')}.click(), true)`);
// Ctrl+Enter saves (the old key)
await key('Enter', 2);
const mk = await modal(true);
check('Ctrl+Enter in the box is 保存并重新发送 (it asks the same question)', mk === '编辑后会删掉这条后面的 3 条消息，重新回答。继续吗？', mk);
check('confirmed: it answers again', (await until(`${qa('[data-role=assistant]')}.length === 1 && ${qa('[data-role=user]')}.length === 1`, 10000)) && (await waitDone(1, 20000)) && (await text('[data-role=user] [data-part=utext]')) === '改过的问题');
check('the form is gone when the answer starts, the message shows its new text (and no form state is left)', !(await exists('[data-part=edit]')) && (await ev(`${ST}.editing === null`)));
const c5 = await conv();
check('the panel: text and pictures changed, edited set, the rest deleted, a new answer', c5.messages.length === 2 && c5.messages[0].id === idUser1 && c5.messages[0].text === '改过的问题' && c5.messages[0].images.length === 0 && !!c5.messages[0].edited && c5.messages[1].variants.length === 1 && c5.messages[1].variants[0].status === 'done', JSON.stringify(c5.messages.map((m) => [m.role, m.text])));
const eb = (await reqs(/POST \/api\/chat\/edit$/)).map((r) => JSON.parse(r[2]));
check('the edit body: message, text, images [], options, thinking (the two refused ones carried the same)', eb.length >= 1 && eb.every((x) => x.message === idUser1 && x.text.startsWith('改过的问题') && Array.isArray(x.images) && x.images.length === 0 && !!x.options && 'thinking' in x && x.conversation === SEED && x.plugin === 'llama-chat'), JSON.stringify(eb));
// an edit with no later message asks nothing and keeps a picture: use 编辑 with no change on the only pair
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
const nEdits = (await reqs(/POST \/api\/chat\/edit$/)).length;
await click('[data-act=edit-save]');
const noAsk = await until(`${ST}.sending === true || ${ST}.streaming.length === 1 || (window.__reqs.filter((r) => r[0] === '/api/chat/edit').length > ${nEdits})`, 4000);
check('an edit with no later messages asks nothing', noAsk && (await dialogs()) === 0 && (await waitDone(1, 20000)), `${noAsk} ${await ev(`${qa('[data-role=user]')}.length`)}`);
check('an edit without a change sends the same text again (the answer is a new one)', (await reqs(/POST \/api\/chat\/edit$/)).length === nEdits + 1 && JSON.parse((await reqs(/POST \/api\/chat\/edit$/)).pop()[2]).text === '改过的问题' && (await ev(`${qa('[data-role=user]')}.length === 1 && ${qa('[data-role=assistant]')}.length === 1`)));
// (new) a stream of an edit that is stopped: the form is gone, the answer is the edited one's
await hook('slow=120');
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
await setVal('[data-part=edit-box]', '这一次会被停下');
await click('[data-act=edit-save]');
await until(`${q('[data-act=send]')}.dataset.mode === 'stop' && ${asstOf(0)}.dataset.status === 'streaming'`, 10000);
check('an edit that is being answered: the form is gone, the message shows the new text, the box says 停止', !(await exists('[data-part=edit]')) && (await text('[data-role=user] [data-part=utext]')) === '这一次会被停下' && (await ev(`${ST}.sending === false`)));
await until(`${asstOf(0)}.querySelector('[data-part=body]').textContent.length > 2`, 8000);
await click('[data-act=send]');
check('停止 on it: 「已停止」, the panel has the edited text', await until(`${ST}.streaming.length === 0 && ${asstOf(0)}.dataset.status === 'stopped'`, 10000) && (await conv()).messages[0].text === '这一次会被停下');
await hook('ms=2');

// ====================================================================================================================
// 5: delete a user message (old section 5)
// ====================================================================================================================
await setVal('[data-part=box]', '这个会被删掉');
await pressSend();
check('another question is answered', (await waitDone(2, 20000)) && (await conv()).messages.length === 4);
const idDel = (await conv()).messages[2].id;
await ev(`${uBtn(1, 'delete')}.click()`);
const m3 = await modal(false);
check('删除 asks first; cancel keeps everything', m3 === '删除这条消息和它的回答？删除后无法恢复。' && (await conv()).messages.length === 4 && (await ev(`${qa('[data-role=user]')}.length`)) === 2, m3);
check('cancel sent no DELETE and showed no toast', (await reqs(/DELETE \/api\/chat\/conversations\/[^/]+\/messages/)).length === 0);
// (new) a refused delete: the words, nothing removed
await ev(`window.__fail = { re: '^DELETE /api/chat/conversations/', status: 500, error: '删不掉（测试）' }; true`);
await ev(`${uBtn(1, 'delete')}.click()`);
await until(`document.querySelectorAll('[role=dialog]').length === 1`, 4000);
const t0Del = (await toastNow()).id;
await confirmOk();
const tDelFail = await toastAfter(t0Del);
await ev(`window.__fail = null; true`);
check('a delete the panel refused: an error toast with its words, both messages are still there (on the page and at the panel)', tDelFail.type === 'error' && tDelFail.msg === '删不掉（测试）' && (await ev(`${qa('[data-role=user]')}.length === 2 && ${qa('[data-role=assistant]')}.length === 2`)) && (await conv()).messages.length === 4, JSON.stringify(tDelFail));
await ev(`${uBtn(1, 'delete')}.click()`);
const t1Del = (await toastNow()).id;
await modal(true);
check('confirmed: the message and its answer are gone, 已删除', (await until(`${qa('[data-role=user]')}.length === 1 && ${qa('[data-role=assistant]')}.length === 1`, 5000)) && (await toastAfter(t1Del)).msg === '已删除');
const c6 = await conv();
check('the panel: 2 messages left, the deleted id is gone', c6.messages.length === 2 && !c6.messages.some((m) => m.id === idDel));
check('the delete went to DELETE /api/chat/conversations/<id>/messages/<message>', (await reqs(/DELETE \/api\/chat\/conversations\/[^/]+\/messages\//)).some((r) => r[1] === `/api/chat/conversations/${SEED}/messages/${idDel}`));
// (new) a message that is gone at the panel already (404): it goes from the page too
await say('这个先被别处删掉');
const idGone = (await conv()).messages[2].id;
await fetch(`${BASE}/api/chat/conversations/${SEED}/messages/${idGone}`, { method: 'DELETE' });
await ev(`${uBtn(1, 'delete')}.click()`);
const t2Del = (await toastNow()).id;
await modal(true);
check('a message the panel does not have any more (404): it goes from the page as well, 已删除', (await until(`${qa('[data-role=user]')}.length === 1`, 5000)) && (await toastAfter(t2Del)).msg === '已删除' && (await ev(`${qa('[data-role=assistant]')}.length`)) === 1);
// (new) a message without an answer after it goes alone (the list's last user message whose answer was removed): made at the panel
await say('只剩我自己');
const idLast = (await conv()).messages[2].id;
// the page's copy loses the answer: the user message is then the last one
await ev(`(() => { const c = ${ST}.conv; c.messages.pop(); ${CTL}.store.setState({ epoch: ${ST}.epoch + 1 }); return true; })()`);
await until(`${qa('[data-role=assistant]')}.length === 1 && ${qa('[data-role=user]')}.length === 2`, 3000);
await ev(`${uBtn(1, 'delete')}.click()`);
await modal(true);
check('a user message that has no answer after it goes alone (the first pair stays)', (await until(`${qa('[data-role=user]')}.length === 1 && ${qa('[data-role=assistant]')}.length === 1`, 5000)) && (await ev(`${ST}.conv.messages.length`)) === 2);
await reload();
await openSeed();
check('the thread\'s scroll is kept by a delete (it is drawn anew at the place it was)', await ev(`(() => { const t = ${q('[data-part=thread]')}; return t.scrollHeight >= t.clientHeight; })()`));

// ====================================================================================================================
// 6: export (old section 6)
// ====================================================================================================================
const hasHeadBtn = !phone && (await exists('[data-part=head-actions] [data-act=export]'));
if (phone) {
  await click('[data-act=head-menu]');
  await until(`document.querySelector('[data-part=menu]')`, 3000);
  check('the header ⋯ menu has 导出', await ev(`${qa('[data-part=menu] [data-part=menu-item]')}.some((x) => x.dataset.act === 'export' && x.textContent === '导出')`));
  await click('[data-part=menu] [data-act=export]');
} else {
  check('the header has 导出 before API', hasHeadBtn && (await ev(`${qa('[data-part=head-actions] button')}.map((x) => x.dataset.act).filter((a) => a === 'export' || a === 'api').join()`)) === 'export,api');
  await click('[data-part=head-actions] [data-act=export]');
}
await until(`window.__dl.length >= 1`, 3000);
const dl = await lastDownload();
check('导出 downloads /api/chat/conversations/<id>/export', !!dl && dl[0] === `/api/chat/conversations/${SEED}/export`, JSON.stringify(dl));
// (new) the link: a download with no name of its own (the panel names the file), no opener, out of sight, already gone from the page
check('the link that is clicked: download="" (the panel sends the file name), rel=noopener, display none, in the page while clicked, removed after', !!dl && dl[1] === '' && dl[2] === 'noopener' && dl[4] === 'none' && dl[3] === true && (await ev(`document.querySelectorAll('a[download]').length`)) === 0, JSON.stringify(dl));
check('the click on 导出 is a navigation to the address, not a request of the page (no fetch, no toast of the old kind)', (await reqs(/\/export/)).length === 0 && (await ev(`window.__dl.length`)) === 0 && (await toastNow()).msg !== '这一部分还没有迁移');
const md = await ev(`fetch(${js(dl ? dl[0] : '/x')}).then(async (r) => ({ s: r.status, ct: r.headers.get('content-type'), cd: r.headers.get('content-disposition'), t: await r.text() }))`);
check('the file is Markdown with the title, the user text and the answer', md.s === 200 && /markdown/.test(md.ct) && /\.md/.test(md.cd) && md.t.startsWith('# 猫为什么喜欢纸箱') && md.t.includes('这一次会被停下') && md.t.includes('## 我'), JSON.stringify(md).slice(0, 300));
check('the file name the panel gives (the page sends none) is the title with .md', decodeURIComponent((md.cd || '').replace(/^.*filename\*=UTF-8''/, '')) === '猫为什么喜欢纸箱.md', md.cd);
check('the header\'s menu is closed after 导出 (phone) and no second download was made', (await ev(`!document.querySelector('[data-part=menu]') && window.__dl.length === 0`)));
await openDrawer();
await ev(`${rowOf('猫为什么喜欢纸箱')}.querySelector('[data-act=row-menu]').click()`);
await until(`document.querySelector('[data-part=menu]')`, 3000);
check('the list row menu has 导出 between 改名 and 删除', (await ev(`${qa('[data-part=menu] [data-part=menu-item]')}.map((x) => x.textContent).join()`)) === '改名,导出,删除');
await click('[data-part=menu] [data-act=export]');
await until(`window.__dl.length === 1`, 3000);
const dl2 = await lastDownload();
check('the row menu export downloads the same url', !!dl2 && dl2[0] === `/api/chat/conversations/${SEED}/export`, JSON.stringify(dl2));
check('taking the entry closed the menu', await until(`!document.querySelector('[data-part=menu]')`, 2000));
// (new) the row of another conversation exports that one (not the open one)
const idAutumn = await ev(`${rowOf('写一首关于秋天的诗')}.dataset.id`);
await openDrawer();
await ev(`${rowOf('写一首关于秋天的诗')}.querySelector('[data-act=row-menu]').click()`);
await until(`document.querySelector('[data-part=menu]')`, 3000);
await click('[data-part=menu] [data-act=export]');
await until(`window.__dl.length === 1`, 3000);
const dl3 = await lastDownload();
check('the row of another conversation exports that conversation (its id), the open one is not touched', !!dl3 && dl3[0] === `/api/chat/conversations/${idAutumn}/export` && idAutumn !== SEED && (await ev(`${ST}.convId === ${js(SEED)}`)));
const md2 = await ev(`fetch(${js(dl3 ? dl3[0] : '/x')}).then(async (r) => ({ s: r.status, t: await r.text() }))`);
check('and its file is that conversation\'s Markdown', md2.s === 200 && md2.t.startsWith('# 写一首关于秋天的诗'), md2.t.slice(0, 80));
await ev(`${CTL}.toggleDrawer(false); true`);

// ====================================================================================================================
// 7: hover / touch (old section 7)
// ====================================================================================================================
const op = () => ev(`getComputedStyle(${userOf(0)}.querySelector('[data-slot=user-actions]')).opacity`);
if (phone) {
  check('touch: the user actions are shown without hover', (await ev(`matchMedia('(pointer: coarse)').matches`)) && (await op()) === '1');
  check('touch: the buttons are larger (6 px 10 px)', await ev(`(() => { const s = getComputedStyle(${uBtn(0, 'edit')}); return s.paddingTop === '6px' && s.paddingLeft === '10px'; })()`));
} else {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await until(`getComputedStyle(${userOf(0)}.querySelector('[data-slot=user-actions]')).opacity === '0'`, 3000);
  const off = await op();
  await ev(`${userOf(0)}.scrollIntoView({ block: 'center' })`);
  const r = await ev(`(() => { const r = ${userOf(0)}.querySelector('[data-part=bubble]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1] });
  const on = await until(`getComputedStyle(${userOf(0)}.querySelector('[data-slot=user-actions]')).opacity === '1'`, 3000);
  check('mouse: the user actions appear on hover only', off === '0' && on, `${off} ${on}`);
  // (new) the keyboard: a button of the row has the focus, the row shows
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await until(`getComputedStyle(${userOf(0)}.querySelector('[data-slot=user-actions]')).opacity === '0'`, 3000);
  await ev(`${uBtn(0, 'copy')}.focus()`);
  check('keyboard: a focused button shows the row (focus-within)', await until(`getComputedStyle(${userOf(0)}.querySelector('[data-slot=user-actions]')).opacity === '1'`, 3000));
  await ev(`document.activeElement.blur()`);
  check('the actions of an answer are always there (no hover needed)', await ev(`getComputedStyle(${asstOf(0)}.querySelector('[data-slot=actions]')).opacity === '1'`));
}
check('the user actions are 复制, 编辑, 删除', (await text('[data-role=user] [data-slot=user-actions]')) === '复制编辑删除');
const plainLook = await ev(`(() => { const s = getComputedStyle(${uBtn(0, 'edit')}); const a = getComputedStyle(${asstOf(0)}.querySelector('[data-act=regen]')); return { fs: s.fontSize, bw: s.borderTopWidth, sh: s.boxShadow, afs: a.fontSize, col: s.color, acol: a.color, muted: getComputedStyle(${asstOf(0)}.querySelector('[data-part=facts]')).color }; })()`);
check('the buttons are plain ones: no frame, no shadow, muted words (12 px)', plainLook.fs === '12px' && plainLook.bw === '0px' && /^(none|(rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?)+)$/.test(plainLook.sh) && plainLook.afs === '12px' && plainLook.col === plainLook.muted && plainLook.acol === plainLook.muted, JSON.stringify(plainLook));

// ====================================================================================================================
// 8: the header buttons are readable (contrast) (old section 8)
// ====================================================================================================================
if (!phone) {
  const cs = await ev(`(() => {
    const parse = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return m.slice(0, 3); };
    const lum = (rgb) => { const f = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    return ${qa('[data-part=head-actions] button')}.map((bt) => { const s = getComputedStyle(bt); return [bt.dataset.act, Math.round(ratio(parse(s.color), parse(s.backgroundColor)) * 10) / 10, s.color, s.backgroundColor]; });
  })()`);
  check('the header buttons (API, 删除, 导出) have a contrast of at least 4.5', cs.length >= 3 && cs.every((x) => x[1] >= 4.5), JSON.stringify(cs));
  await shot(join(out, `head-${dark ? 'dark' : 'light'}.png`));
}

// ====================================================================================================================
// 9: layout and errors (old section 9), and the phone with an edit form open
// ====================================================================================================================
await ev(`${uBtn(0, 'edit')}.click()`);
await until(`!!${q('[data-part=edit]')}`, 3000);
await setVal('[data-part=edit-box]', '在窄窗口里也不会溢出 '.repeat(12));
check('no horizontal overflow with the edit form open (and 40 % at most for the box)', (await noOverflow()) && (await ev(`(() => { const f = ${q('[data-part=edit]')}.getBoundingClientRect(); const t = ${q('[data-part=thread]')}.getBoundingClientRect(); return f.right <= t.right + 1 && f.left >= t.left - 1; })()`)));
await shot(join(out, `edit2-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
await until(`document.activeElement === ${q('[data-part=edit-box]')}`, 3000);
await key('Escape');
await until(`!${q('[data-part=edit]')}`, 3000);
check('no horizontal overflow', await noOverflow());
await shot(join(out, `end-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
// ====================================================================================================================
// 10: the enlarged view of a message's pictures (static/chat.js: openImages), and what the old check said of it (e2e/cdp_chat_a.mjs: a thumbnail
//     opens the lightbox, 关闭 closes it) with every state it did not play. Last, because it makes a conversation of its own (two pictures
//     of the 素材库 in one message), which the sections above did not want in the list.
// ====================================================================================================================
{
  const LB = '[data-part=lb]';
  const lb = () => ev(`(() => { const d = ${q(LB)}; if (!d) return null; const h = d.querySelector('[data-part=lb-head] h2'); const nm = d.querySelector('[data-part=lb-name]'); const c = d.querySelector('[data-part=lb-count]');
    const imgs = Array.from(d.querySelectorAll('img.pswp__img:not(.pswp__img--placeholder)')).filter((i) => i.complete && i.naturalWidth > 0).map((i) => i.getAttribute('src'));
    const acts = Array.from(d.querySelectorAll('[data-part=lb-actions] > *')).map((a) => [a.textContent, a.tagName, a.getAttribute('href'), a.getAttribute('download')]);
    const r = d.getBoundingClientRect();
    return { head: h ? h.textContent : null, name: nm ? nm.textContent : null, count: c.hidden ? '' : c.textContent, meta: d.querySelector('[data-part=lb-meta]').textContent, imgs, acts, prev: d.querySelector('[data-part=lb-prev]').disabled, next: d.querySelector('[data-part=lb-next]').disabled,
      rect: [r.left, r.top, r.width, r.height], win: [innerWidth, innerHeight] }; })()`);
  const lbReady = (ms = 8000) => until(`!!${q(LB)} && ${qa('img.pswp__img:not(.pswp__img--placeholder)')}.some((i) => i.complete && i.naturalWidth > 0)`, ms);
  const lbGone = (ms = 4000) => until(`!${q(LB)}`, ms);
  const thumb = (i) => `${qa('[data-role=user] [data-part=thumb]')}[${i}]`;
  const nOpen = (re) => reqs(re).then((r) => r.length);
  const OPENS = /(POST|PATCH|DELETE|PUT) /;

  await openDrawer();
  await click('[data-act=new]');
  await until(`${ST}.convId === ''`, 4000);
  await ev(`(${CTL}.extras.addLibrary([{ path: 'uploads/cg_ref01.png', name: 'cg_ref01.png', mtime: 1 }, { path: 'uploads/cg_mq1x2.png', name: 'cg_mq1x2.png', mtime: 1 }]), true)`);
  await setVal('[data-part=box]', '这两张有什么不同？');
  await pressSend();
  check('a message with two pictures of the 素材库 is answered', await waitDone(1, 20000) && (await ev(`${qa('[data-role=user] [data-part=thumb]')}.length`)) === 2);
  const cid = await ev(`${ST}.convId`);
  const mine = (await server(`/api/chat/conversations/${cid}`)).messages[0].images;
  check('the panel stored both pictures with their sizes', mine.length === 2 && mine.every((m) => m.file && m.w > 0 && m.h > 0), JSON.stringify(mine));
  const tb = await ev(`${qa('[data-role=user] [data-part=thumb]')}.map((t) => ({ role: t.getAttribute('role'), tab: t.tabIndex, label: t.getAttribute('aria-label'), src: t.querySelector('img').getAttribute('src') }))`);
  check('the thumbnails are buttons with 「查看图片 <name>」 and the pictures\' thumbnail addresses', tb.length === 2 && tb.every((t, i) => t.role === 'button' && t.tab === 0 && t.label === `查看图片 ${mine[i].name}` && t.src === `/api/chat/files/${mine[i].file}?size=thumb`), JSON.stringify(tb));
  const n0 = await nOpen(OPENS);
  const t0 = (await toastNow()).id;
  await ev(`(${thumb(0)}.click(), true)`);
  check('a click on a thumbnail opens the enlarged view with the picture', await lbReady());
  const v1 = await lb();
  check('the view shows the first of the two: 「1 / 2」, the name as heading and as the name line, the picture\'s size in the line under it', v1.count === '1 / 2' && v1.head === mine[0].name && v1.name === mine[0].name && v1.meta.startsWith(`${mine[0].w} × ${mine[0].h}`) && v1.prev && !v1.next, JSON.stringify(v1));
  check('it is shown by the lighter picture (?size=view; the next one is already read as well)', v1.imgs.includes(`/api/chat/files/${mine[0].file}?size=view`) && v1.imgs.every((s) => s.endsWith('?size=view')), JSON.stringify(v1.imgs));
  check('the only button is 下载, a link to the picture that saves it under its name (no 删除, no 拿去…)', JSON.stringify(v1.acts) === JSON.stringify([['下载', 'A', `/api/chat/files/${mine[0].file}`, mine[0].name]]), JSON.stringify(v1.acts));
  check('opening it asks nothing of the panel (no write request) and says nothing (no toast)', (await nOpen(OPENS)) === n0 && (await toastNow()).id === t0);
  if (phone) check('the phone: the view fills the window and nothing overflows', v1.rect[0] === 0 && v1.rect[1] === 0 && Math.abs(v1.rect[2] - v1.win[0]) <= 1 && Math.abs(v1.rect[3] - v1.win[1]) <= 1 && (await noOverflow()));
  await shot(join(out, `lightbox-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
  await ev(`(${q('[data-part=lb-next]')}.click(), true)`);
  check('› shows the second picture: 「2 / 2」, its name, its size; › is off at the end', await until(`${q('[data-part=lb-count]')}.textContent === '2 / 2' && ${q('[data-part=lb-head] h2')}.textContent === ${js(mine[1].name)}`, 4000) && (await lbReady()) && (await lb()).next && (await lb()).meta.startsWith(`${mine[1].w} × ${mine[1].h}`) && (await lb()).acts[0][2] === `/api/chat/files/${mine[1].file}`);
  await ev(`(${q('[data-part=lb-close]')}.click(), true)`);
  check('关闭 closes it (the old check\'s assertion)', await lbGone());
  await ev(`(${thumb(1)}.click(), true)`);
  await lbReady();
  const v2 = await lb();
  check('the second thumbnail opens it at the second picture (the first is before it)', v2.count === '2 / 2' && v2.head === mine[1].name && !v2.prev && v2.next === true, JSON.stringify(v2));
  await ev(`(${q('[data-part=lb-prev]')}.click(), true)`);
  check('‹ goes back to the first', await until(`${q('[data-part=lb-count]')}.textContent === '1 / 2' && ${q('[data-part=lb-head] h2')}.textContent === ${js(mine[0].name)}`, 4000));
  await key('Escape');
  check('Escape closes it too', await lbGone());
  // the keys on a thumbnail: Enter and Space open it, other keys do not
  await ev(`(${thumb(0)}.focus(), true)`);
  await key('Enter');
  check('Enter on a focused thumbnail opens the view', (await lbReady()) && (await lb()).count === '1 / 2');
  await key('Escape');
  await lbGone();
  const sp = await ev(`(() => { const t = ${thumb(1)}; const e = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }); t.dispatchEvent(e); return e.defaultPrevented; })()`);
  check('Space opens it (the page does not scroll: the key is cancelled), at the second picture', sp === true && (await lbReady()) && (await lb()).count === '2 / 2');
  await key('Escape');
  await lbGone();
  const other = await ev(`(() => { const t = ${thumb(0)}; const e = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }); t.dispatchEvent(e); return e.defaultPrevented; })()`);
  await frames();
  check('another key does nothing', other === false && !(await exists(LB)));
  await ev(`(${qa('[data-role=user] [data-part=utext]')}[0].click(), true)`);
  await frames();
  check('a click on the message\'s text opens nothing', !(await exists(LB)));
  check('no request of the page was a write while the view was used, and no toast of the old 「还没有迁移」 kind', (await nOpen(OPENS)) === n0 + 0 && (await toastNow()).id === t0);
}

const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
