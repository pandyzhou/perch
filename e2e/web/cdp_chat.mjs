// The chat page of the React front end (web/src/pages/create/chat), first batch: the page, the machine bar, the conversation list, the
// header, the messages, the box, opening / creating / deleting / renaming conversations, and the live updates.
// Part one is what the old check (e2e/cdp_chat_a.mjs, F3a: list, header, thread, composer, live updates) said about those, assertion for
// assertion; and the part about the page's machine picker of e2e/cdp_machines.mjs ("one picker as before, no rows, no hint"). Part two is
// what it did not say: the list while it loads, empty, without a match and paged (the day groups and the times at a fixed clock), the
// rename (Enter, Escape, leaving the box, an empty title, a failure), the delete (the question, 取消, a failure, a conversation that was
// gone already), a conversation deleted or changed in another tab while it is open, the machine bar and the box in every state (not
// running, deploying, failed, disconnected, settings changed, released, no machines, machines not known, another machine picked, a deploy
// from the bar), the model information that is read, failed or late, the phone's list drawer, what the page keeps when it is left and
// come back to (the text in the box, the scroll, a title being typed, the elements themselves), no polling, and every button of a part
// that opens something (the enlarged view of a picture of a user message, the 素材库 picker of 从素材库选: only that the parts are there, nothing sent).
// Second batch (sending): the rest of the old check, assertion for assertion: sending and the stream of an answer (sections 3 to 6 of
// cdp_chat_a.mjs), 停止, the errors a send can end in, the reload that follows a running answer, the thinking level that a send carries,
// Enter that sends, the thread that follows the stream and 「↓ 最新」, a second tab that follows a running answer; then what it did not
// say: the box and the button between the click and the `start`, a failing options() (build.js) and a failing request, a stream that
// breaks, a gen that is gone, a stop that comes too late or fails, `sync`, reasoning and text taking turns, the thinking timer, the usage
// and speed line, the first message of a new conversation (system prompt, parameters), pictures in the composer (the state is set in the
// page: the picture part is another batch), an answer that goes on while the reader is in another conversation, the 新对话 button or
// another page, two answers at once, one redraw per frame and only of the answer that grew, the timers, the login going away.
// Third batch (F3c, cdp_chatextras.mjs): the picture buttons, the system prompt, the presets and the parameters are checked there; here only that the
// buttons are wired (the chips of the empty state, 图片 clicks the file input, 系统提示词 and 参数 open the drawer, from the phone's menu too).
// The messages' actions (F3b: versions, 复制, 重新生成, 重试, 编辑, 删除, 导出) are in cdp_chatactions.mjs; here only that 重试 and the three places of 导出 are wired.
// Only that they are there, here: 从素材库选 (the picker, cdp_chatextras.mjs) and the enlarged view of a picture (cdp_chatactions.mjs).
// The mock has no way to hold a request, to fail a chosen one or to make a conversation with every note: the check puts a stand-in for
// `fetch` in front of the page (window.__stub: answers made up; window.__hold / window.__release: requests held back; window.__fail of
// checklib.mjs).
// usage: MOCK_CHAT=1 node web/cdp_chat.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh)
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
// an expression that finds an element is as good as one that says true; one that does not hold is not a failure of the check
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const M1 = 'default/grab-1765341021';
const M2 = 'default/grab-1765344444';
const js = (s) => JSON.stringify(s);
const CG = 'window.__cg.store.getState()';
const CTL = `window.__cg.chat.controller('llama-chat')`;
const ST = `${CTL}.store.getState()`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const text = (s) => ev(`(() => { const e = ${q(s)}; return e ? e.textContent : null; })()`);
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const exists = (s) => ev(`!!${q(s)}`);
const hiddenOf = (s) => ev(`(() => { const e = ${q(s)}; return e ? e.hidden : null; })()`);
/** Set a field the way typing does (React tracks the value: the page's own setter would hide the change from it). */
const setVal = (s, t, event = 'input') => ev(`(() => { const x = ${q(s)}; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : x instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event(${js(event)}, { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => [r[1], r[0], r[2]])`);
const emit = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then(() => true)`);
const hook = (query) => fetch(`${BASE}/mock/llm?${query}`).then((r) => r.json());
const server = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? { id: t.id, msg: t.msg, type: t.type } : { id: window.__toastLog.length ? window.__toastLog[window.__toastLog.length - 1].id : 0, msg: '', type: '' }; })()`); // none now: the id is the last one raised, so a toast that has gone is not taken for a new one
/** Wait for a toast newer than `before` (its id) and return it. */
async function toastAfter(before, ms = 4000) {
  // from the record of every toast (checklib's window.__toastLog), so a toast that came and went before this looked is found too
  const got = await until(`window.__toastLog.some((t) => t.id > ${before})`, ms);
  return got ? ev(`window.__toastLog.find((t) => t.id > ${before})`) : { id: 0, msg: '(no new toast)', type: '' };
}
/** 导出: the click makes a link with the address of the export of conversation `cid` and clicks it (recorded, nothing downloaded); no notice, no request of the page. */
const downloads = async (what, act, cid) => {
  const t0 = (await toastNow()).id;
  const n0 = (await reqs(/(POST \/api\/chat\/send|\/export)/)).length;
  await ev(`window.__dl.length = 0; true`);
  await act();
  const got = await until(`window.__dl.length === 1`, 3000);
  const dl = got ? await ev(`window.__dl[0]`) : null;
  check(`${what}: a link with the address of that conversation's export is clicked (download="", nothing else), no 「还没有迁移」 notice, nothing sent by the page`, got && dl[0] === `/api/chat/conversations/${cid}/export` && dl[1] === '' && (await toastNow()).id === t0 && (await reqs(/(POST \/api\/chat\/send|\/export)/)).length === n0, JSON.stringify(dl));
};
/** A button that opens the file chooser: the click on the hidden file input is recorded (and the chooser is not opened); no notice, no request. */
const opensChooser = async (what, act) => {
  const t0 = (await toastNow()).id;
  const n0 = (await reqs(/(POST \/api\/chat\/send|\/export)/)).length;
  await ev(`(() => { window.__fileClicks = 0; window.__origClick = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file') window.__fileClicks++; else window.__origClick.call(this); }; return true; })()`);
  await act();
  const n = await until(`window.__fileClicks === 1`, 3000);
  await ev(`(() => { HTMLInputElement.prototype.click = window.__origClick; return true; })()`);
  check(`${what}: the hidden file input is clicked once, no 「还没有迁移」 notice, nothing sent`, n && (await toastNow()).id === t0 && (await reqs(/(POST \/api\/chat\/send|\/export)/)).length === n0);
};
/** A button that opens a panel (the drawer with the part of `part`); the × shuts it again; nothing is sent. */
const opensPanel = async (what, part, act) => {
  const t0 = (await toastNow()).id;
  const n0 = (await reqs(/(POST \/api\/chat\/send|\/export)/)).length;
  await act();
  const o = await until(`${q('[data-part=drawer]')} && !${q('[data-part=drawer]')}.hidden && !!${q('[data-part=drawer] [data-part=' + part + ']')}`, 3000);
  check(`${what}: the drawer opens with the ${part} panel, no 「还没有迁移」 notice, nothing sent`, o && (await toastNow()).id === t0 && (await reqs(/(POST \/api\/chat\/send|\/export)/)).length === n0);
  await click('[data-part=drawer] [data-act=panel-close]');
  check(`${what}: × shuts the drawer`, await until(`${q('[data-part=drawer]')}.hidden`, 3000));
};
const top = `Array.from(document.querySelectorAll('[role=dialog]')).pop()`;
const dialogs = () => ev(`document.querySelectorAll('[role=dialog]').length`);
const modalMsg = () => ev(`${top}.querySelector('[data-part=modal-msg]').textContent`);
const confirmOk = async () => { await until(`${top} && ${top}.querySelector('button[type=submit]')`, 4000); await ev(`(${top}.querySelector('button[type=submit]').click(), true)`); };
const confirmCancel = async () => { await until(`${top} && ${top}.querySelector('[data-part=row] button[type=button]')`, 4000); await ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`); };
const rowOf = (title) => `(${qa('[data-part=item]')}.find((r) => r.querySelector('[data-part=item-title]') && r.querySelector('[data-part=item-title]').textContent === ${js(title)}))`;
const titles = () => ev(`${qa('[data-part=item] [data-part=item-title]')}.map((x) => x.textContent)`);
const asst = () => ev(`${qa('[data-role=assistant]')}.map((a) => ({ status: a.dataset.status, think: a.querySelector('[data-part=think]').hidden ? '' : a.querySelector('[data-part=think-title]').textContent, body: a.querySelector('[data-part=body]').textContent, notes: Array.from(a.querySelectorAll('[data-note]')).map((n) => n.textContent), facts: (a.querySelector('[data-part=facts]') || {}).textContent || '' }))`);
const key = async (k, modifiers = 0) => {
  const code = { Enter: 13, Escape: 27 }[k];
  const base = { key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(k === 'Enter' ? { text: '\r' } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};
/** Open a themed dropdown (by its button) and take its entry by the number of its place. */
async function chooseAt(btnSel, at) {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await until(`${q(btnSel)}.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li').length > ${at}`);
  const ok = await ev(`(() => { const w = ${q(btnSel)}.closest('[data-part=select]'); const li = w.querySelectorAll('[data-part=select-list] li')[${at}];
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await until(`${q(btnSel)}.getAttribute('aria-expanded') !== 'true'`);
  return ok;
}
const PAGE = '[data-part=page][data-plugin=llama-chat]';
const MAIN = `${PAGE} [data-part=main]`;
const MACHINE_BTN = '[data-part=machine] [data-part=select-btn]';
const coarse = () => ev(`matchMedia('(pointer: coarse)').matches`);
const listOpen = () => ev(`${q(MAIN)}.classList.contains('list-open')`);
const openDrawer = async () => { if (phone && !(await listOpen())) { await click('[data-act=list]'); await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`); await sleep(250); } };
async function openConv(title) {
  await openDrawer();
  const ok = await ev(`(() => { const r = ${rowOf(title)}; if (!r) return false; r.click(); return true; })()`);
  await until(`(${q('[data-part=title]')} || {}).textContent === ${js(title)} && ${ST}.conv && ${ST}.conv.title === ${js(title)}`, 6000);
  return ok;
}
/** Two frames: a scroll that a drawing caused has been reported by then (a menu closes on a scroll). */
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};

await pageSetup(b, dark);
// the page's stand-in for fetch (see the header): answers made up, requests held back (also from the start of the page: sessionStorage
// 'cg-hold'), and a conversation the mock does not have, with every note, a <think> block and wide content
const NOW0 = Date.now();
const V = (o) => ({ content: '', reasoning: '', status: 'done', gen: null, plugin: 'llama-chat', model: 'fake-model', machine: M1, started: NOW0 - 9000, ended: NOW0 - 1000, first_token_ms: 500, reasoning_ms: null, finish: 'stop', usage: { prompt_tokens: 100, completion_tokens: 30 }, speed: { prompt: 900, predicted: 30.4 }, options: {}, thinking: true, error: null, ...o });
const LONGCODE = `\`\`\`js\nconst veryLongLine = "${'abcdefghij'.repeat(40)}";\n\`\`\``;
const WIDETABLE = '| a | b | c | d | e | f |\n| - | - | - | - | - | - |\n' + `| ${Array.from({ length: 6 }, () => 'x'.repeat(40)).join(' | ')} |`;
const FAKE = {
  v: 1, id: 'c_fake00000001', title: '假的对话', created: NOW0 - 100000, updated: NOW0 - 50000, plugin: 'llama-chat', system: '', params: { custom: false }, thinking: true,
  messages: [
    { id: 'm_fu1', role: 'user', at: NOW0 - 90000, text: '先说一句\n第二行', images: [], edited: null },
    { id: 'm_fa1', role: 'assistant', at: NOW0 - 89000, active: 0, variants: [V({ content: `<think>先想想\n再想想</think>\n\n结论在下面。\n\n${LONGCODE}\n\n${WIDETABLE}`, finish: 'length' })] },
    { id: 'm_fu2', role: 'user', at: NOW0 - 80000, text: '再来', images: [], edited: null },
    { id: 'm_fa2', role: 'assistant', at: NOW0 - 79000, active: 0, variants: [V({ content: '半截的话', status: 'stopped', finish: null })] },
    { id: 'm_fu3', role: 'user', at: NOW0 - 70000, text: '又来', images: [], edited: null },
    { id: 'm_fa3', role: 'assistant', at: NOW0 - 69000, active: 0, variants: [V({ content: '', status: 'error', error: 'boom：连接断了', finish: null })] },
    { id: 'm_fu4', role: 'user', at: NOW0 - 60000, text: '再再来', images: [], edited: null },
    { id: 'm_fa4', role: 'assistant', at: NOW0 - 59000, active: 0, variants: [V({ content: '一点点', status: 'interrupted', finish: null })] },
    { id: 'm_fu5', role: 'user', at: NOW0 - 50000, text: '一个没有结束的回答', images: [], edited: null },
    { id: 'm_fa5', role: 'assistant', at: NOW0 - 49000, active: 0, variants: [V({ content: '', reasoning: '第一行想法\n最后一行想法', status: 'streaming', gen: 'g_none', finish: null, usage: null, speed: null })] },
  ],
};
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => { window.__stub = [{ re: '^GET /api/chat/conversations/c_fake00000001$', json: ${JSON.stringify(FAKE)} }, { re: '^GET /api/chat/gens/g_none$', sse: true }]; window.__hold = null; window.__held = [];
  try { window.__hold = sessionStorage.getItem('cg-hold') || null; } catch (e) {}
  window.__release = () => { window.__hold = null; window.__held.splice(0).forEach((r) => r()); };
  // an event stream the check drives: a stub with sse: true answers with one; window.__live has each, with emit(name, data), raw(text), end() and fail()
  window.__live = [];
  // a click on a link that downloads is recorded and goes nowhere (导出: no file is written)
  window.__dl = [];
  const click0 = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute('download')) { window.__dl.push([this.getAttribute('href'), this.getAttribute('download')]); return; } return click0.call(this); };
  // the running intervals (id -> ms): a check looks at which timers a page leaves behind
  window.__iv = {};
  const si = window.setInterval; const ci = window.clearInterval;
  window.setInterval = function (fn, ms) { const id = si.apply(window, arguments); window.__iv[id] = ms; return id; };
  window.clearInterval = function (id) { delete window.__iv[id]; return ci.call(window, id); };
  const enc = new TextEncoder();
  const liveStream = (u, o, st) => {
    let ctrl; const live = { url: String(u), method: (o && o.method) || 'GET', body: o && typeof o.body === 'string' ? o.body : null, ended: false };
    const body = new ReadableStream({ start(c) { ctrl = c; } });
    live.emit = (name, data) => ctrl.enqueue(enc.encode('event: ' + name + '\\ndata: ' + JSON.stringify(data) + '\\n\\n'));
    live.raw = (text) => ctrl.enqueue(enc.encode(text));
    live.end = () => { live.ended = true; try { ctrl.close(); } catch (e) {} };
    live.fail = () => { live.ended = true; try { ctrl.error(new TypeError('network error')); } catch (e) {} };
    window.__live.push(live);
    if (typeof st.open === 'function') st.open(live);
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  const f = window.fetch;
  window.fetch = (u, o) => {
    const method = (o && o.method) || 'GET'; const k = method + ' ' + String(u);
    if (window.__hold && new RegExp(window.__hold).test(k)) return new Promise((r) => window.__held.push(r)).then(() => window.fetch(u, o));
    const st = window.__stub.find((x) => new RegExp(x.re).test(k));
    if (st && st.sse) {
      if (st.once) window.__stub.splice(window.__stub.indexOf(st), 1);
      if (window.__reqs) window.__reqs.push([String(u), method, o && typeof o.body === 'string' ? o.body : null]);
      return Promise.resolve(liveStream(u, o, st));
    }
    if (st) { if (window.__reqs) window.__reqs.push([String(u), method, o && typeof o.body === 'string' ? o.body : null]); const body = typeof st.json === 'function' ? st.json(String(u), o) : st.json; return new Promise((r) => setTimeout(r, st.delay || 0)).then(() => new Response(JSON.stringify(body), { status: st.status || 200, headers: { 'Content-Type': 'application/json' } })); }
    return f(u, o);
  }; })();`,
});

async function open(hash = '#create/llama-chat', { reload = false } = {}) {
  if (reload) await send('Page.reload');
  else await send('Page.navigate', { url: `${BASE}/${hash}` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
  if (location_is_chat(hash)) await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
  await sleep(150);
}
const location_is_chat = (hash) => hash === '#create/llama-chat';
const reload = () => open('#create/llama-chat', { reload: true });
const resetMock = async () => { await hook('reset=1&ms=2'); await server('/mock/chatstate?reset=1'); };

// ---------- start ----------
await resetMock();
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await open();

// ====================================================================================================================
// 1: the page, the machine bar, the list, the empty state (old cdp_chat_a.mjs section 1, cdp_machines.mjs)
// ====================================================================================================================
const p1 = await ev(`(() => { const w = ${q(PAGE)}; const c = ${CTL}; return { hidden: w.hidden, parts: ['list', 'head', 'thread', 'composer', 'main'].filter((x) => !w.querySelector('[data-part=' + x + ']')), runner: c.runner.kind, machine: ${ST}.machine,
  conv: c.page.conversation(), canSend: typeof c.page.canSend, chip: (w.querySelector('[data-part=state]') || {}).textContent, pane: !!document.getElementById('create-pane-page') && !document.getElementById('create-pane-page').hidden, h2: w.querySelector('h2').textContent }; })()`);
check('the page opens in 创作 with its four parts, the openai-chat runner and the machine that runs the plugin', !p1.hidden && p1.parts.length === 0 && p1.runner === 'openai-chat' && p1.machine === M1 && p1.pane, JSON.stringify(p1));
check('the card is titled 对话 and the controller is at window.__cg.chat (conversation() and caps() of the page)', p1.h2 === '对话' && p1.conv === null && (await ev(`typeof ${CTL}.page.conversation === 'function' && typeof ${CTL}.page.caps === 'function' && ${CTL}.page.plugin === 'llama-chat'`)));
check('the machine bar shows the machine state', /运行中/.test(p1.chip || ''), p1.chip);
const bar = await ev(`(() => { const w = ${q(PAGE)}; return { select: !!w.querySelector('[data-part=machine] [data-part=select-btn]'), rows: w.querySelectorAll('.gen-mrow').length, tip: !!w.querySelector('[data-part=webui-tip]'), label: w.querySelector('[data-part=machine] [data-part=select-label]').textContent, chip: w.querySelector('[data-part=state]').textContent, open: w.querySelector('[data-part=open]').hidden, queue: w.querySelector('[data-part=queue]').textContent }; })()`);
check('对话模型: one picker as before (old cdp_machines.mjs), no rows, no hint, the state in words, no interface to open', bar.select && bar.rows === 0 && !bar.tip && /grab-1765341021/.test(bar.label) && bar.chip === '对话模型 运行中' && bar.queue === '', JSON.stringify(bar));
const t1 = await titles();
// The seeds were updated about 1 hour and about 23.97 hours before the mock started, so which of 今天 / 昨天 each sits under
// follows the clock. Mirrors groupOf of web/src/lib/chatview.ts: calendar days (Beijing time, cdplib's TIME_ZONE) between
// `updated` and now; the list is newest first, so the headers are those words with repeats dropped.
const dayNum = (t) => Date.parse(new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }) + 'T00:00:00Z') / 86400000;
const seedItems = (await server('/api/chat/conversations')).items;
const seedWords = seedItems.map((c) => { const d = dayNum(Date.now()) - dayNum(c.updated); return d <= 0 ? '今天' : d === 1 ? '昨天' : '更早'; });
const seedGroups = seedWords.filter((w, i) => w !== seedWords[i - 1]).join();
check('the list shows the seed conversations, grouped (今天 and 昨天, as the clock says)', t1.includes('猫为什么喜欢纸箱') && t1.includes('写一首关于秋天的诗')
  && seedItems.length === 2 && !seedWords.includes('更早') && seedGroups !== ''
  && (await ev(`${qa('[data-part=group]')}.map((g) => g.textContent).join()`)) === seedGroups, `${t1.join()} | updated ${seedItems.map((c) => new Date(c.updated).toISOString()).join()} -> ${seedGroups}`);
check('no conversation open: the empty state 「开始一个新对话」, head title 新对话', (await text('[data-part=empty] .chat-empty-title')) === '开始一个新对话' && (await text('[data-part=title]')) === '新对话');
check('the composer is ready (box enabled, send disabled while empty, no hint)', await ev(`!${q('[data-part=box]')}.disabled && ${q('[data-act=send]')}.disabled && ${q('[data-part=hint]')}.hidden`));
check('caps are read: the model line and the thinking switch', await until(`(${q('[data-part=model]')} || {}).textContent === 'qwen3-8b' && !!${q('[data-part=switch]')}`, 8000), await text('.chat-sub'));
check('the empty state shows the presets as chips in its slot: the two seed presets, titled with their system prompt, none on (F3c, static/chat.js fillChips)', await until(`${qa('[data-part=empty] [data-slot=chips] [data-act=chip]')}.length === 2`, 5000) && (await ev(`(() => { const c = ${qa('[data-part=empty] [data-slot=chips] [data-act=chip]')}; const box = ${q('[data-part=empty] [data-slot=chips]')}; return getComputedStyle(box).display !== 'none' && c.map((x) => x.textContent).join() === '翻译成英文,耐心的助手' && c.every((x) => x.type === 'button' && x.title.length > 0 && x.dataset.on === 'false'); })()`)));
await noOverflow('the page at first');

// ====================================================================================================================
// 2: open a conversation (old section 2)
// ====================================================================================================================
check('opening the seed conversation', await openConv('猫为什么喜欢纸箱'));
await until(`${qa('[data-role=assistant]')}.length === 2`, 5000);
const th = await ev(`(() => ({ users: ${qa('[data-role=user]')}.length, assts: ${qa('[data-role=assistant]')}.length, utext: ${qa('[data-part=utext]')}.map((x) => x.textContent), thumbs: ${qa('[data-part=thumb] img')}.map((i) => i.getAttribute('src')), tables: ${qa('[data-role=assistant] table')}.length, pre: ${qa('[data-role=assistant] pre.md-pre')}.length, lang: (${q('pre.md-pre .md-lang')} || {}).textContent, tokens: ${qa('[data-role=assistant] .t-k')}.length, scripts: ${qa('[data-part=thread] script')}.length, strongs: ${qa('[data-role=assistant] strong')}.length, links: ${qa('[data-role=assistant] a[href]')}.map((a) => a.rel + '|' + a.target), active: ${qa('[data-part=item].active')}.map((r) => r.querySelector('[data-part=item-title]').textContent), title: (${q('[data-part=title]')} || {}).textContent }))()`);
check('the thread shows both user messages (plain text) and both answers', th.users === 2 && th.assts === 2 && th.utext.join() === '这张图里是什么？,那它为什么总钻纸箱？', JSON.stringify(th));
check('the user picture is a thumbnail from /api/chat/files/<f>?size=thumb', th.thumbs.length === 1 && /^\/api\/chat\/files\/[0-9a-f]+\.png\?size=thumb$/.test(th.thumbs[0]), th.thumbs.join());
check('Markdown is rendered: table, code block with its language and token colours, bold, safe links, the script tag is text', th.tables >= 1 && th.pre >= 1 && th.lang === 'js' && th.tokens >= 1 && th.scripts === 0 && th.strongs >= 1 && th.links.every((l) => l === 'noopener noreferrer nofollow|_blank'), JSON.stringify(th));
check('the open conversation is highlighted in the list and titled in the head', th.active.join() === '猫为什么喜欢纸箱' && th.title === '猫为什么喜欢纸箱', JSON.stringify(th));
const as = await asst();
check('the thinking block: 「思考了 4 秒」 on the first answer, none on the second (no reasoning)', as[0].think === '思考了 4 秒' && as[1].think === '', JSON.stringify(as.map((a) => a.think)));
check('the thinking block is closed, and its last line is not shown for a finished answer', await ev(`!${q('[data-part=think]')}.open && ${q('[data-part=think-last]')}.textContent === ''`));
await click('[data-role=assistant] [data-part=think] > summary');
check('opening the thinking block shows the reasoning (Markdown, muted)', await until(`(${q('[data-part=think-body]')} || {}).textContent.includes('再想一想')`, 4000));
check('footer facts: model · speed · length, and the title with the details', as[0].facts.startsWith('qwen3-8b · 45 tok/s · ') && as[0].facts.endsWith(' 字')
  && (await ev(`${q('[data-part=facts]')}.title`)).includes('机器：grab-1765341021') && (await ev(`${q('[data-part=facts]')}.title`)).includes('结束原因：stop'), as[0].facts);
check('the context meter: 上下文 1.6k / 32k', (await text('[data-part=ctx]')) === '上下文 1.6k / 32k' && (await ev(`${q('[data-part=ctx]')}.title`)) === '上一轮用掉的上下文', await text('.chat-sub'));
check('the places of the message actions are there (F3b, cdp_chatactions.mjs): 复制, 编辑, 删除 under a user message, in the footer of an answer the switcher (two versions), 复制, 重新生成', await ev(`${qa('[data-slot=user-actions]')}.length === 2 && ${qa('[data-slot=actions]')}.length === 2 && ${qa('[data-slot=user-actions]')}.every((e) => e.textContent === '复制编辑删除') && ${qa('[data-slot=actions]')}.map((e) => Array.from(e.querySelectorAll('[data-act]')).map((x) => x.dataset.act).join()).join('|') === 'variant-prev,variant-next,copy,regen|copy,regen'`));
{
  const t0 = (await toastNow()).id;
  const n0 = (await reqs(/(POST \/api\/chat\/send|\/export)/)).length;
  await click('[data-part=thumb]');
  const o = await until(`!!${q('[data-part=lb]')}`, 3000);
  check('a picture of a user message opens the enlarged view (cdp_chatactions.mjs has the details), nothing sent', o && (await toastNow()).id === t0 && (await reqs(/(POST \/api\/chat\/send|\/export)/)).length === n0);
  await click('[data-part=lb-close]');
  await until(`!${q('[data-part=lb]')}`, 3000);
}
check('the open conversation is remembered (sessionStorage and localStorage)', await ev(`sessionStorage.getItem('cg-chat:open') === 'c_seed00000001' && localStorage.getItem('cg-chat:last') === 'c_seed00000001'`));
await shot(join(out, `seed-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ====================================================================================================================
// 3: a new conversation, the box, the send button, sending, the stream, 停止, the errors, the reload that follows an answer (old sections 3 to 6)
// ====================================================================================================================
await openDrawer();
await click('[data-act=new]');
check('新对话 clears the thread (empty state) and the head, and forgets the open one', await until(`(${q('[data-part=empty] .chat-empty-title')} || {}).textContent === '开始一个新对话'`, 4000) && (await text('[data-part=title]')) === '新对话' && (await ev(`sessionStorage.getItem('cg-chat:open')`)) === '' && (await ev(`localStorage.getItem('cg-chat:last')`)) === 'c_seed00000001'
  && !(await exists('[data-part=head] [data-act=rename]')) && !(await exists('[data-part=head-actions] [data-act=delete]')));
check('the head of a new conversation has no 导出 and no 删除 (only 系统提示词, 参数, API)', await ev(`${qa('[data-part=head-actions] button')}.map((x) => x.textContent).join()`) === '系统提示词,参数,API');
if (phone) check('on a phone the drawer closed with 新对话', !(await listOpen()));
await setVal('[data-part=box]', '帮我写一首关于纸箱的短诗');
check('the send button enables with text, and reads 发送', await until(`!${q('[data-act=send]')}.disabled`, 3000) && (await text('[data-act=send]')) === '发送' && (await ev(`${q('[data-act=send]')}.dataset.mode`)) === 'send');
await setVal('[data-part=box]', '');
check('an empty box disables the send button again', await until(`${q('[data-act=send]')}.disabled`, 3000));
await setVal('[data-part=box]', '帮我写一首关于纸箱的短诗');
await until(`!${q('[data-act=send]')}.disabled`, 3000);
const isCoarse = await coarse();
const sendBtn = () => ev(`(() => { const x = ${q('[data-act=send]')}; return x ? { text: x.textContent, dis: x.disabled, mode: x.dataset.mode } : null; })()`);
const waitDone = (n = 1, ms = 60000) => until(`${qa('[data-role=assistant]')}.length >= ${n} && ${qa('[data-role=assistant]')}.every((a) => a.dataset.status !== 'streaming') && ${ST}.streaming.length === 0`, ms);
const nAsst = () => ev(`${qa('[data-role=assistant]')}.length`);
/** The button, once it can be pressed (a press that goes busy must not come before). */
const pressSend = async () => { await until(`!${q('[data-act=send]')}.disabled && ${q('[data-act=send]')}.dataset.mode === 'send'`, 10000); await click('[data-act=send]'); };
/** Type a message and send it; waits for its answer to be there and over (an answer that fails counts: it is there). */
const threadNow = () => ev(`(() => { try { const rows = ${qa('[data-role=assistant]')}; const s = ${ST} || {}; const cv = s.conv; const rq = window.__reqs || []; const sb = ${q('[data-act=send]')}; const idr = cv && cv.id ? new RegExp('/api/chat/conversations/' + cv.id + '$') : null; return JSON.stringify({ n: rows.length, rows: rows.slice(-4).map((a) => ({ status: a.dataset?.status, note: (a.querySelector('[data-note]')?.textContent || '').slice(0, 40), body: (a.querySelector('[data-part=body]')?.textContent || '').slice(0, 16) })), conv: cv ? (cv.messages || []).filter((m) => m.role === 'assistant').length : null, msgs: cv?.messages?.length, convId: s.convId, sending: s.sending, streaming: s.streaming, epoch: s.epoch, box: ${q('[data-part=box]')}?.value, mode: sb?.dataset?.mode, disabled: sb?.disabled, sends: rq.filter((r) => r[1] === 'POST' && /\\/api\\/chat\\/send$/.test(r[0])).length, reads: rq.filter((r) => r[1] === 'GET' && idr && idr.test(r[0])).length, last: rq.slice(-10).map((r) => r[1] + ' ' + String(r[0]).slice(-40)) }); } catch (e) { return 'threadNow failed: ' + e; } })()`);
const say = async (t, n) => { const want = n === undefined ? (await nAsst()) + 1 : n; await setVal('[data-part=box]', t); await pressSend(); const t0 = Date.now(); const ok = await waitDone(want); if (!ok) check(`say 「${t}」: its answer is there and over`, false, `waited ${Date.now() - t0} ms, wanted ${want} answers: ` + await threadNow()); };
const lastStatus = () => ev(`${qa('[data-role=assistant]')}.pop().dataset.status`);
const llmCount = () => server('/mock/llm/last').then((r) => r.count);
const untilNode = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { try { if (await fn()) return true; } catch { /* not yet */ } if (Date.now() > end) return false; await sleep(100); } };

// options() cannot read build.js: nothing is sent, the reason is told, the text stays
await ev(`window.__stub.push({ re: '^GET /api/plugins/llama-chat/file', status: 500, json: { error: '读文件失败（测试）' } }); true`);
const tOpt = (await toastNow()).id;
await click('[data-act=send]');
const tOptA = await toastAfter(tOpt);
await ev(`window.__stub.pop(); true`);
check('options() fails (build.js cannot be read): an error toast with the reason, nothing sent, the text stays, 发送 can be pressed again',
  tOptA.type === 'error' && tOptA.msg.startsWith('读不到「对话模型」的 build.js') && tOptA.msg.includes('读文件失败（测试）') && (await reqs(/POST \/api\/chat\/send/)).length === 0
  && (await ev(`${q('[data-part=box]')}.value`)) === '帮我写一首关于纸箱的短诗' && await until(`${ST}.sending === false && !${q('[data-act=send]')}.disabled`, 4000) && (await ev(`${ST}.streaming.length === 0 && ${ST}.conv === null`)), JSON.stringify(tOptA));
// the request itself refused: the same, and the panel's words
await ev(`window.__fail = { re: 'POST /api/chat/send', status: 500, error: '发不出去（测试）' }; true`);
const tReq = (await toastNow()).id;
await click('[data-act=send]');
const tReqA = await toastAfter(tReq);
await ev(`window.__fail = null; true`);
check('a send the panel refused: an error toast with its words, the text stays, no conversation, the button is back',
  tReqA.type === 'error' && tReqA.msg === '发不出去（测试）' && (await ev(`${q('[data-part=box]')}.value`)) === '帮我写一首关于纸箱的短诗'
  && await until(`${ST}.sending === false && !${q('[data-act=send]')}.disabled && ${q('[data-act=send]')}.textContent === '发送'`, 4000) && (await ev(`${ST}.conv === null && ${ST}.streaming.length === 0 && ${qa('[data-role=user]')}.length === 0`)), JSON.stringify(tReqA));

// between the click and the `start`
await hook('slow=250');
await ev(`window.__hold = '^POST /api/chat/send$'; true`);
await click('[data-act=send]');
check('the click is taken: the panel has not answered yet', await until(`${ST}.sending === true && window.__held.length === 1`, 15000));
const mid1 = await ev(`({ dis: ${q('[data-act=send]')}.disabled, txt: ${q('[data-act=send]')}.textContent, mode: ${q('[data-act=send]')}.dataset.mode, boxDis: ${q('[data-part=box]')}.disabled, val: ${q('[data-part=box]')}.value, streaming: ${ST}.streaming.length, users: ${qa('[data-role=user]')}.length })`);
check('between the click and the start: 发送 is off (it still says 发送), the box keeps its text and is not off, nothing shows yet', mid1.dis && mid1.txt === '发送' && mid1.mode === 'send' && !mid1.boxDis && mid1.val === '帮我写一首关于纸箱的短诗' && mid1.streaming === 0 && mid1.users === 0, JSON.stringify(mid1));
if (!isCoarse) {
  await ev(`${q('[data-part=box]')}.focus(); true`);
  await key('Enter');
}
await click('[data-act=send]');
check('a second Enter and a press on the disabled button send nothing more', (await ev(`window.__held.length`)) === 1 && (await ev(`${ST}.sending`)) === true);
await ev(`window.__release(); true`);
check('while it streams: the answer streams, the user message shows, the box is free again', await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${qa('[data-role=user]')}.length === 1`, 15000) && await until(`${q('[data-part=box]')}.value === ''`, 3000));
check('the start ended the sending: the button reads 停止 (dangerous colour), the box is empty and its draft is gone', await until(`${ST}.sending === false && ${q('[data-act=send]')}.dataset.mode === 'stop' && ${q('[data-act=send]')}.textContent === '停止' && !${q('[data-act=send]')}.disabled`, 4000) && (await ev(`localStorage.getItem('cg-chat:draft:new') === null`)));
check('the thinking timer runs: 「正在思考…（N 秒）」 and the last line of the reasoning beside it', await until(`!${q('[data-role=assistant].streaming [data-part=think]')}.hidden && /^正在思考…（\\d+ 秒）$/.test(${q('[data-role=assistant].streaming [data-part=think-title]')}.textContent) && ${q('[data-role=assistant].streaming [data-part=think-last]')}.textContent.length > 0`, 15000), await ev(`${q('[data-role=assistant].streaming')}.outerHTML.slice(0, 400)`));
check('the timer counts on (2 秒 and more) while the reasoning goes on', await until(`/^正在思考…（[2-9] 秒）$/.test((${q('[data-role=assistant].streaming [data-part=think-title]')} || {}).textContent)`, 20000), await text('[data-part=think-title]'));
await hook('slow=40');
await until(`(${q('[data-role=assistant] [data-part=body]')} || {}).textContent.length > 20`, 20000);
const s3 = await ev(`(() => { const a = ${q('[data-role=assistant].streaming')}; const body = a.querySelector('[data-part=body]'); const last = body.lastElementChild; return { think: a.querySelector('[data-part=think-title]').textContent, caret: last ? getComputedStyle(last, '::after').content : '', blocks: body.children.length, btn: ${q('[data-act=send]')}.textContent }; })()`);
check('content streams: thinking ends (思考了 N 秒), the caret after the last block, the button reads 停止', /^思考了 \d+ 秒$/.test(s3.think) && s3.caret !== 'none' && s3.caret !== '' && s3.btn === '停止', JSON.stringify(s3));
check('the list row of the answering conversation has the pulsing dot', await until(`${qa('[data-part=item]')}.some((r) => r.querySelector('[data-part=dot]'))`, 4000));
// only the answer that grows is drawn again: the other messages, the list, the header and the box are not touched
await hook('slow=60');
await ev(`(() => { const rec = { list: 0, head: 0, composer: 0, outside: 0, inside: 0 }; const opt = { subtree: true, childList: true, attributes: true, characterData: true };
  const a = document.querySelector('[data-role=assistant].streaming'); window.__mark = { user: document.querySelector('[data-role=user]'), asst: a, row: document.querySelector('[data-part=item]'), box: document.querySelector('[data-part=box]'), rec,
    len0: a.querySelector('[data-part=body]').textContent.length };
  const w = (el, k, f) => { const o = new MutationObserver((l) => l.forEach((r) => { rec[f ? f(r) : k] += 1; })); o.observe(el, opt); return o; };
  window.__mark.obs = [w(document.querySelector('[data-part=list]'), 'list'), w(document.querySelector('[data-part=head]'), 'head'), w(document.querySelector('[data-part=composer]'), 'composer'),
    w(document.querySelector('[data-part=thread] > div'), 'x', (r) => (a.contains(r.target) ? 'inside' : 'outside'))]; return true; })()`);
await until(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > window.__mark.len0 + 60`, 20000);
const mut = await ev(`(() => { window.__mark.obs.forEach((o) => o.disconnect()); const m = window.__mark; return { ...m.rec, sameUser: m.user === document.querySelector('[data-role=user]') && m.user.isConnected, sameAsst: m.asst === document.querySelector('[data-role=assistant]') && m.asst.isConnected, sameRow: m.row === document.querySelector('[data-part=item]'), sameBox: m.box === document.querySelector('[data-part=box]') }; })()`);
check('60 more characters arrived: they are drawn into the answer being written (and only there); the user message, the list, the header and the box were not touched, the nodes are the same ones',
  mut.inside > 0 && mut.outside === 0 && mut.list === 0 && mut.head === 0 && mut.composer === 0 && mut.sameUser && mut.sameAsst && mut.sameRow && mut.sameBox, JSON.stringify(mut));
await hook('ms=2');
check('the answer finishes: done, no caret class, footer with the model, speed and length', await waitDone(1, 60000));
const d1 = (await asst())[0];
check('footer after done: model · 45 tok/s · N 字; the thinking summary is final', /^[\w.-]+ · 45 tok\/s · \d+ 字$/.test(d1.facts) && /^思考了 \d+ 秒$/.test(d1.think) && !(await ev(`${q('[data-role=assistant]')}.classList.contains('streaming') || ${q('[data-part=body]')}.classList.contains('streaming')`)), JSON.stringify(d1));
check('the new conversation is in the list (first line as title), open, remembered', await until(`${qa('[data-part=item-title]')}[0] && ${qa('[data-part=item-title]')}[0].textContent === '帮我写一首关于纸箱的短诗'`, 6000) && (await ev(`sessionStorage.getItem('cg-chat:open')`)) !== '' && (await text('[data-part=title]')) === '帮我写一首关于纸箱的短诗');
check('Markdown of the live answer: table and code block', (await ev(`${qa('[data-role=assistant] table')}.length >= 1 && ${qa('[data-role=assistant] pre.md-pre')}.length >= 1`)));
check('the answer\'s facts, header and list after the end: the usage is there (上下文 N / 32k), the dot is gone, 发送 again', await until(`/^上下文 .+ \\/ 32k$/.test((${q('[data-part=ctx]')} || {}).textContent) && !${qa('[data-part=item]')}.some((r) => r.querySelector('[data-part=dot]')) && ${q('[data-act=send]')}.dataset.mode === 'send'`, 6000), await text('.chat-sub'));
const sent1 = (await reqs(/POST \/api\/chat\/send/)).map((r) => JSON.parse(r[2]));
// the first of them is the one the check made fail on purpose
check('the send body: conversation null, text, no images, plugin, machine, options, thinking, and the system prompt and parameters of the new conversation', sent1.length === 2 && sent1[1].conversation === null && sent1[1].text === '帮我写一首关于纸箱的短诗' && Array.isArray(sent1[1].images) && sent1[1].images.length === 0 && sent1[1].plugin === 'llama-chat' && sent1[1].machine === M1 && typeof sent1[1].options === 'object' && sent1[1].thinking === true
  && sent1[1].system === '' && !!sent1[1].params && typeof sent1[1].params === 'object' && sent1[1].params.custom === false && JSON.stringify(sent1[0]) === JSON.stringify(sent1[1]), JSON.stringify(sent1));
const convId1 = await ev(`${ST}.convId`);
check('the panel has it: one user message and one answer, done', (await server(`/api/chat/conversations/${convId1}`)).messages.map((m) => m.role).join() === 'user,assistant');

// a second message in the same conversation
await setVal('[data-part=box]', '再来一首');
await pressSend();
check('a second message goes to the same conversation', await waitDone(2, 60000) && (await reqs(/POST \/api\/chat\/send/)).map((r) => JSON.parse(r[2]).conversation).pop() === convId1);
check('and its body carries no system prompt and no parameters (the conversation keeps what it has)', !('system' in (await reqs(/POST \/api\/chat\/send/)).map((r) => JSON.parse(r[2])).pop()) && !('params' in (await reqs(/POST \/api\/chat\/send/)).map((r) => JSON.parse(r[2])).pop()));
await shot(join(out, `stream-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ---------- stop (old section 4) ----------
await hook('slow=90');
await setVal('[data-part=box]', '这一条会被停掉');
await pressSend();
await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 6`, 30000);
check('stop: the button reads 停止 while streaming', (await sendBtn()).text === '停止');
// a stop the panel refuses: told, the answer goes on, 停止 can be pressed again
await ev(`window.__stub.push({ re: '^POST /api/chat/gens/[^/]+/stop$', status: 500, json: { error: '停不下来（测试）' } }); true`);
const tStop = (await toastNow()).id;
await click('[data-act=send]');
const tStopA = await toastAfter(tStop);
check('a stop the panel refuses: an error toast with its words, the answer goes on, the button still reads 停止', tStopA.type === 'error' && tStopA.msg === '停不下来（测试）' && (await ev(`${ST}.streaming.length === 1`)) && (await sendBtn()).text === '停止' && (await lastStatus()) === 'streaming', JSON.stringify(tStopA));
await ev(`window.__stub.pop(); true`);
await click('[data-act=send]');
check('stopped: the note 「已停止」, the partial text stays, the button reads 发送 again', await until(`${qa('[data-role=assistant]')}.pop().dataset.status === 'stopped'`, 8000));
const st1 = (await asst()).pop();
check('stopped answer: note and kept text', st1.notes.join() === '已停止' && st1.body.length > 5 && await until(`${q('[data-act=send]')}.textContent === '发送'`, 3000), JSON.stringify(st1));
check('the stop went to the gen of that answer (POST /api/chat/gens/<gen>/stop, twice: the refused one and the one that worked), the stream is gone, no dot', (await reqs(/POST \/api\/chat\/gens\/g_[a-z0-9]+\/stop/)).length === 2 && await until(`${ST}.streaming.length === 0 && !${qa('[data-part=item]')}.some((r) => r.querySelector('[data-part=dot]'))`, 6000));
// a stop that comes too late (the answer has ended on the panel: 404): no error, the conversation is read again, the answer is as the panel has it
await setVal('[data-part=box]', '停的时候它刚好答完');
await pressSend();
await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 6`, 30000);
await ev(`window.__stub.push({ re: '^POST /api/chat/gens/[^/]+/stop$', status: 404, json: { error: '这个回答已经结束了' } }); true`);
const tLate = (await toastNow()).id;
const readsBefore = (await reqs(new RegExp(`GET /api/chat/conversations/${convId1}$`))).length;
await click('[data-act=send]');
check('a stop that comes too late (404): the conversation is read again, no error is told', await until(`window.__reqs.filter((r) => r[1] === 'GET' && r[0].endsWith('/api/chat/conversations/${convId1}')).length > ${readsBefore}`, 6000) && (await toastNow()).id === tLate);
await ev(`window.__stub.pop(); true`);
await hook('ms=2');
check('the page follows what the panel really has (here the answer still runs, in the mock) and shows it to its end', await waitDone(4, 60000) && (await lastStatus()) === 'done' && (await ev(`${ST}.streaming.length === 0`)));

// ---------- errors (old section 5) ----------
await hook('fail=1');
await say('这条会失败');
check('fail: the error note with the text and 重试', (await lastStatus()) === 'error');
const er1 = (await asst()).pop();
check('error note 「出错了：…」 and the 重试 button', er1.notes[0].startsWith('出错了：mock: llama-server 出错了') && er1.notes[0].endsWith('重试'), JSON.stringify(er1));
await hook('fail=ctx');
await say('超长的上下文');
const ctxA = (await asst()).pop();
check('fail=ctx: the error note names the context', !!ctxA && typeof ctxA.notes[0] === 'string' && ctxA.notes[0].includes('上下文'), await threadNow());
await hook('fail=mid');
await say('中途出错');
const mid = (await asst()).pop();
check('fail=mid: the text so far stays, then the error note', (mid.body.length > 3 || mid.think !== '') && mid.notes[0].startsWith('出错了：mock: 模型服务出错了'), JSON.stringify(mid));
check('after the errors the send button is back and the box was emptied', (await sendBtn()).text === '发送' && (await ev(`${q('[data-part=box]')}.value`)) === '');
await hook('cut=1');
await say('连接中途断开');
const cut1 = (await asst()).pop();
check('cut: the panel lost the connection to the model in the middle: the text so far stays, the note says the answer is not complete', (await lastStatus()) === 'error' && cut1.notes[0].startsWith('出错了：和机器的连接断开了，回答不完整'), JSON.stringify(cut1));
check('every one of those errors left the stream, the dot and the box as they should be (no stream, 发送, no dot, empty box)', await until(`${ST}.streaming.length === 0 && ${ST}.sending === false && ${q('[data-act=send]')}.dataset.mode === 'send' && ${q('[data-part=box]')}.value === '' && !${qa('[data-part=item]')}.some((r) => r.querySelector('[data-part=dot]'))`), await ev(`JSON.stringify([${ST}.streaming, ${ST}.sending, ${q('[data-act=send]')}.dataset.mode, ${q('[data-part=box]')}.value, ${qa('[data-part=item]')}.map((r) => !!r.querySelector('[data-part=dot]'))])`));
const nBeforeReload = await nAsst();
const stateBeforeReload = await threadNow();

// ---------- a reload during a slow answer re-attaches (old section 6) ----------
await hook('slow=120');
await setVal('[data-part=box]', '重载的时候还在回答');
await pressSend();
await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 0`, 30000);
const idBefore = await ev(`${ST}.convId`);
await reload();
check('after a reload the open conversation is back and its running answer is followed', await until(`${ST}.convId === ${js(idBefore)} && ${qa('[data-role=assistant].streaming')}.length === 1 && ${ST}.streaming.includes(${js(idBefore)})`, 15000));
check('the re-attached answer shows a pulsing dot and a 停止 button, with what it had (the text is not empty)', (await sendBtn()).text === '停止' && (await ev(`!!${q('[data-part=item] [data-part=dot]')}`)) && (await ev(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 0`)));
check('it asked the panel for that gen only (GET /api/chat/gens/<gen>), once, and sent nothing', (await reqs(/GET \/api\/chat\/gens\/g_[a-z0-9]+$/)).length === 1 && (await reqs(/POST \/api\/chat\/(send|regenerate|edit)/)).length === 0);
await hook('ms=2');
check('it finishes after the reload (done, with footer)', await waitDone(1, 60000) && (await asst()).pop().facts.includes('tok/s'));
check('and the conversation has all its answers once (no duplicates)', await until(`${qa('[data-role=assistant]')}.length === ${nBeforeReload + 1} && ${qa('[data-role=assistant]')}.every((a) => a.dataset.status !== 'streaming')`, 6000), `wanted ${nBeforeReload + 1}: ` + await threadNow() + ' | before the reload: ' + stateBeforeReload);

// ====================================================================================================================
// 4: the thinking control follows what the model can do (old section 7, without the send)
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
const patches = () => reqs(/^PATCH /);
check('switch caps: a 思考 switch, on', await ev(`!!${q('[data-part=switch]')} && ${q('[data-part=switch]')}.checked && ${q('.chat-switch')}.textContent === '思考'`));
await click('[data-part=switch]');
await until(`window.__reqs.some((r) => r[1] === 'PATCH')`, 4000);
const pt = await patches();
check('switching 思考 off saves thinking:false with PATCH on the conversation', pt.some((r) => /\/api\/chat\/conversations\/c_seed00000001$/.test(r[1]) && r[2] === '{"thinking":false}'), JSON.stringify(pt));
check('the conversation on the panel has thinking false, the switch is off', await untilNode(async () => (await server('/api/chat/conversations/c_seed00000001')).thinking === false) && await until(`!${q('[data-part=switch]')}.checked`, 6000));
await click('[data-part=switch]');
await until(`window.__reqs.filter((r) => r[1] === 'PATCH').length >= 2`, 4000);
check('and on again', await untilNode(async () => (await server('/api/chat/conversations/c_seed00000001')).thinking === true) && await until(`${q('[data-part=switch]')}.checked`, 6000));
// a new conversation keeps the setting for itself (nothing to save yet)
await openDrawer();
await click('[data-act=new]');
await until(`${ST}.convId === ''`, 3000);
const nPatch = (await patches()).length;
await click('[data-part=switch]');
check('in a new conversation the switch changes only what the next one starts with (no request)', await until(`${ST}.newThinking === false && !${q('[data-part=switch]')}.checked`, 3000) && (await patches()).length === nPatch);
await click('[data-part=switch]');
await hook('levels=none,low,high');
await reload();
await openConv('猫为什么喜欢纸箱');
await until(`${ST}.caps.state === 'ok' && ${ST}.caps.data.thinking === 'levels'`, 8000);
const lv = await ev(`(() => { const s = ${q('[data-part=level]')}; return s ? { opts: Array.from(s.options).map((o) => o.value + ':' + o.textContent), val: s.value, sw: !!${q('[data-part=switch]')}, label: s.closest('label').textContent.slice(0, 2) } : null; })()`);
check('levels caps: a select with 关 / 低 / 高 (no switch), the one the conversation has chosen', !!lv && lv.opts.join() === 'none:关,low:低,high:高' && !lv.sw && lv.val === 'high' && lv.label === '思考', JSON.stringify(lv));
await setVal('[data-part=level]', 'low', 'change');
await until(`window.__reqs.some((r) => r[1] === 'PATCH' && r[2] === '{"thinking":"low"}')`, 4000);
// the request is recorded when it is sent: the panel has it saved only when it has answered (a slow link: later)
const savedLow = await untilNode(async () => (await server('/api/chat/conversations/c_seed00000001')).thinking === 'low');
check('choosing 低 saves thinking:"low"', (await patches()).some((r) => r[2] === '{"thinking":"low"}') && (await ev(`${q('[data-part=level]')}.value`)) === 'low' && savedLow, JSON.stringify({ patches: await patches(), select: await ev(`${q('[data-part=level]')}.value`), saved: (await server('/api/chat/conversations/c_seed00000001')).thinking }));
// the send carries the level (old section 7: reasoning_effort on the request to the model)
await setVal('[data-part=level]', 'high', 'change');
await until(`window.__reqs.some((r) => r[1] === 'PATCH' && r[2] === '{"thinking":"high"}')`, 4000);
check('choosing 高 saves thinking:"high"', (await patches()).some((r) => r[2] === '{"thinking":"high"}'));
await say('用高档思考');
const lastBody = await server('/mock/llm/last');
check('the send carries thinking "high" (reasoning_effort high on the request)', lastBody.last && lastBody.last.reasoning_effort === 'high', JSON.stringify(lastBody.last && lastBody.last.reasoning_effort));
check('and the body of the send says "high" too', (await reqs(/POST \/api\/chat\/send/)).map((r) => JSON.parse(r[2])).pop().thinking === 'high');
await hook('levels=');
await reload();
await openConv('猫为什么喜欢纸箱');
await until(`${ST}.caps.state === 'ok'`, 8000);
check('empty levels (no thinking in the template): no control at all', await ev(`!${q('[data-part=level]')} && !${q('[data-part=switch]')} && ${CTL}.page.caps() && ${CTL}.page.caps().thinking === 'none'`));
await hook('levels=none,default');
await server('/mock/chatstate?reset=1');
await reload();

// ====================================================================================================================
// 5: the machine bar and the box when the plugin does not run (old section 8, and the states the old check did not play)
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
await hook(`undeploy=${M1}`);
check('no machine runs the plugin: send and box disabled, the hint says why', await until(`${q('[data-part=box]')}.disabled && ${q('[data-act=send]')}.disabled && ${q('[data-part=hint]')}.textContent.includes('「对话模型」没有运行：以前的对话照样能看，发不了新消息。')`, 8000), await text('[data-part=hint]'));
check('the old conversation is still readable while not ready', await ev(`${qa('[data-role=assistant]')}.length >= 2`));
check('the bar: no deployment (a dash), the note says it is not deployed here and offers to deploy', await until(`${q('[data-part=state]')}.textContent === '-' && ${q('[data-part=machine-note]')}.textContent.startsWith('「对话模型」还没有部署在 grab-1765341021 上') && !${q('[data-part=deploy]')}.hidden && ${q('[data-part=deploy]')}.textContent === '在这台上部署「对话模型」'`, 6000), await text('[data-part=machine-note]'));
check('the composer is dimmed (the paper ground), the box has the placeholder still', await ev(`getComputedStyle(${q('[data-part=composer]')}).backgroundColor !== getComputedStyle(${q('[data-part=head]')}).backgroundColor && ${q('[data-part=box]')}.placeholder.length > 0`));
await hook(`deploy=${M1}&phase=deploying`);
check('deploying: the hint shows the step and the percent', await until(`${q('[data-part=hint]')}.textContent === '「对话模型」正在部署：编译 llama.cpp…（40%）'`, 8000), await text('[data-part=hint]'));
check('deploying: the bar says 部署中, the note the same with a bar of 40 %, no deploy button', await until(`${q('[data-part=state]')}.textContent === '对话模型 部署中' && ${q('[data-part=state]')}.classList.contains('running') && ${q('[data-part=machine-note]')}.textContent.startsWith('「对话模型」正在部署：编译 llama.cpp…（40%）') && ${q('[data-part=machine-note] [data-part=meter-fill]')}.style.width === '40%' && ${q('[data-part=deploy]')}.hidden`, 6000), await text('[data-part=machine-note]'));
await hook(`deploy=${M1}`);
check('ready again: the box and send work (after reading the model info), no hint, no note', await until(`!${q('[data-part=box]')}.disabled && ${q('[data-part=hint]')}.hidden && ${q('[data-part=machine-note]')}.hidden && ${q('[data-part=state]')}.textContent === '对话模型 运行中' && ${q('[data-part=state]')}.classList.contains('ok')`, 8000));
await setVal('[data-part=box]', 'x');
check('send enabled again with text', await until(`!${q('[data-act=send]')}.disabled`, 3000));
await setVal('[data-part=box]', '');
// the deployment of the plugin in other states: the panel's `instance` event
const inst = async (patch) => {
  const cur = await ev(`JSON.stringify(${CG}.machines.find((m) => m.account + '/' + m.session === ${js(M1)}).instances.find((i) => i.plugin === 'llama-chat'))`);
  await emit('instance', { account: 'default', session: 'grab-1765341021', plugin: 'llama-chat', state: { ...JSON.parse(cur), ...patch } });
};
await inst({ phase: 'failed', error: 'Traceback\nboom 最后一行', connected: true });
check('failed: the hint says it does not run, the state is 部署失败 (coral), the note names the last line of the error with 重新部署', await until(`${q('[data-part=hint]')}.textContent.includes('没有运行') && ${q('[data-part=state]')}.textContent === '对话模型 部署失败' && ${q('[data-part=state]')}.classList.contains('err') && ${q('[data-part=machine-note]')}.textContent.startsWith('「对话模型」部署失败：boom 最后一行') && ${q('[data-part=machine-note]')}.classList.contains('error') && ${q('[data-part=deploy]')}.textContent === '重新部署' && !${q('[data-part=deploy]')}.hidden`, 6000), await text('[data-part=machine-note]'));
await click('[data-part=deploy]');
check('重新部署 asks which variant (the dialog of the 插件 page) and 取消 leaves it', await until(`document.querySelector('[role=dialog]')`, 4000));
await ev(`(() => { const d = ${top}; const bt = Array.from(d.querySelectorAll('button')).find((x) => x.textContent === '取消'); if (bt) bt.click(); return true; })()`);
await until(`document.querySelectorAll('[role=dialog]').length === 0`, 3000);
check('after 取消 nothing was deployed', (await reqs(/POST \/api\/plugins\/deploy/)).length === 0);
await inst({ phase: 'ready', error: null, connected: false });
check('the agent is away: the hint says it does not run, the state 连接中断, the note says it waits to be connected again', await until(`${q('[data-part=hint]')}.textContent.includes('没有运行') && ${q('[data-part=state]')}.textContent === '对话模型 连接中断' && ${q('[data-part=machine-note]')}.textContent === '「对话模型」和面板的连接断开了，正在等它重新连上。' && ${q('[data-part=deploy]')}.hidden`, 6000), await text('[data-part=machine-note]'));
await inst({ connected: true, settings_changed: true });
check('settings changed since the deployment: the plugin still runs, the note says so and offers 重新部署', await until(`${q('[data-part=machine-note] > span')}.textContent === '「对话模型」的设置改过了，重新部署后才用上（现在用的还是部署时的设置）。' && ${q('[data-part=deploy]')}.textContent === '重新部署' && !${q('[data-part=box]')}.disabled`, 6000), await text('[data-part=machine-note]'));
await inst({ settings_changed: false });
check('and back to nothing to say', await until(`${q('[data-part=machine-note]')}.hidden && ${q('[data-part=hint]')}.hidden`, 6000));
// the machines as the panel holds them
const keepMachines = await ev(`JSON.stringify(${CG}.machines)`);
await ev(`window.__cg.store.setState({ machines: ${CG}.machines.filter((m) => m.session !== 'grab-1765341021') }); true`);
check('the machine picked was given back: the picker keeps it with 机器已释放, the note says to pick another, the hint says it does not run', await until(`${q('[data-part=machine-note]')}.textContent === '选中的机器 grab-1765341021 已经释放了：请在右上角换一台机器。' && ${q('[data-part=state]')}.textContent === '-' && ${q('[data-part=hint]')}.textContent.includes('没有运行')`, 6000), await text('[data-part=machine-note]'));
await ev(`${q(MACHINE_BTN)}.click(); true`);
await until(`${qa('[data-part=machine] [data-part=select-list] li')}.length > 0`);
check('the first entry of the picker is that machine, marked as released', (await ev(`${qa('[data-part=machine] [data-part=select-list] li')}.map((x) => x.textContent.replace(/^✓ /, ''))[0]`)) === 'grab-1765341021（机器已释放）');
await ev(`${q(MACHINE_BTN)}.click(); true`);
await ev(`window.__cg.store.setState({ machines: [] }); ${CTL}.page.selectMachine(''); true`);
check('no machine at all: the note says to grab one first, the picker says 没有持有的机器, the hint says it does not run', await until(`${q('[data-part=machine-note]')}.textContent === '没有持有的机器：先抢到机器，再来使用「对话模型」。' && ${q('[data-part=machine] [data-part=select-label]')}.textContent === '没有持有的机器' && ${q('[data-part=hint]')}.textContent.includes('没有运行') && ${q('[data-part=box]')}.disabled`, 6000), await text('[data-part=machine-note]'));
await ev(`window.__cg.store.setState({ machines: null }); true`);
check('the machines are not known yet: no note, no hint, a dash for the state', await until(`${q('[data-part=machine-note]')}.hidden && ${q('[data-part=hint]')}.hidden && ${q('[data-part=state]')}.textContent === '-'`, 6000));
await ev(`window.__cg.store.setState({ machines: JSON.parse(${js(keepMachines)}) }); true`);
check('the machines are back: a machine is picked again (the one that runs the plugin) and the box works', await until(`${ST}.machine === ${js(M1)} && !${q('[data-part=box]')}.disabled && ${q('[data-part=machine-note]')}.hidden`, 8000), await text('[data-part=machine-note]'));
// picking another machine with the picker
await ev(`${q(MACHINE_BTN)}.click(); true`);
await until(`${qa('[data-part=machine] [data-part=select-list] li')}.length >= 2`);
const opts = await ev(`${qa('[data-part=machine] [data-part=select-list] li')}.map((x) => x.textContent.replace(/^✓ /, ''))`);
check('the picker lists every held machine, a machine without the plugin marked 未部署', opts.length >= 2 && !/·\s*(未部署|部署中|部署失败|连接中断)$/.test(opts[0]) && /grab-1765341021/.test(opts[0]) && opts.slice(1).some((o) => /未部署$/.test(o)), JSON.stringify(opts));
await ev(`${q(MACHINE_BTN)}.click(); true`);
const secondAt = opts.findIndex((o, i) => i > 0 && /grab-1765344444/.test(o));
check('take the second machine (it does not have the plugin)', await chooseAt(MACHINE_BTN, secondAt) && await until(`${ST}.machine === ${js(M2)}`, 4000));
check('the choice is remembered in this browser (cg-page:llama-chat:machine)', await ev(`localStorage.getItem('cg-page:llama-chat:machine') === ${js(M2)}`));
check('there the note says the plugin is not deployed (with the plugin\'s hint), the box is off, the hint says it does not run, no model line from before', await until(`${q('[data-part=machine-note]')}.textContent.startsWith('「对话模型」还没有部署在 grab-1765344444 上（每种显卡第一次部署要在机器上编译 llama.cpp') && ${q('[data-part=box]')}.disabled && ${q('[data-part=hint]')}.textContent.includes('没有运行') && ${ST}.caps.state === 'none'`, 6000), await text('[data-part=machine-note]'));
const dep = await ev(`({ hidden: ${q('[data-part=deploy]')}.hidden, text: ${q('[data-part=deploy]')}.textContent, disabled: ${q('[data-part=deploy]')}.disabled, note: ${q('[data-part=machine-note]')}.textContent })`);
check('the button 在这台上部署「对话模型」 is there; when the plugin cannot be deployed (settings missing) it is off and the note says why', !dep.hidden && dep.text === '在这台上部署「对话模型」' && (dep.disabled === /现在不能部署：/.test(dep.note)), JSON.stringify(dep));
if (!dep.disabled) {
  await click('[data-part=deploy]');
  await until(`window.__reqs.some((r) => r[1] === 'POST' && /\\/api\\/plugins\\/deploy$/.test(r[0]))`, 5000);
  const dp = (await reqs(/POST \/api\/plugins\/deploy/))[0];
  const body = dp ? JSON.parse(dp[2]) : {};
  check('it deploys the plugin on that machine (account, session, plugin; no variant: the plugin has none)', body.account === 'default' && body.session === 'grab-1765344444' && body.plugin === 'llama-chat' && body.variant === undefined, JSON.stringify(dp));
  await until(`!${q('[data-part=deploy]')}.disabled || ${q('[data-part=deploy]')}.hidden`, 6000);
  await hook(`undeploy=${M2}`);
}
await chooseAt(MACHINE_BTN, 0);
check('the first machine again: the model line comes back, the box works', await until(`${ST}.machine === ${js(M1)} && ${ST}.caps.state === 'ok' && !${q('[data-part=box]')}.disabled && ${q('[data-part=machine-note]')}.hidden`, 8000));
// the model information: late, failed, tried again
await ev(`sessionStorage.setItem('cg-hold', 'GET .*/api/chat/caps'); true`);
await reload();
check('the model information is being read: the hint says so (the box works)', await until(`${q('[data-part=hint]')}.textContent === '正在读取模型信息…' && !${q('[data-part=box]')}.disabled`, 6000), await text('[data-part=hint]'));
await ev(`sessionStorage.removeItem('cg-hold'); window.__release(); true`);
check('it came: no hint, the model line', await until(`${q('[data-part=hint]')}.hidden && (${q('[data-part=model]')} || {}).textContent === 'qwen3-8b'`, 8000));
await ev(`sessionStorage.setItem('cg-fail', ${js(JSON.stringify({ re: 'GET /api/chat/caps', status: 500, error: '模型服务没有回答' }))}); true`);
await reload();
check('the model information cannot be read: the hint says why, the box still works, no model line from the model', await until(`${q('[data-part=hint]')}.textContent === '读不到模型信息：模型服务没有回答' && !${q('[data-part=box]')}.disabled`, 8000), await text('[data-part=hint]'));
check('and the thinking control is gone for want of it', await ev(`!${q('[data-part=switch]')} && !${q('[data-part=level]')}`));
const capsReqs = (await reqs(/GET \/api\/chat\/caps/)).length;
await ev(`sessionStorage.removeItem('cg-fail'); window.__fail = null; true`);
await ev(`${CTL}.activate(); true`);
await sleep(400);
check('looked at again within 10 s it is not asked again (no request)', (await reqs(/GET \/api\/chat\/caps/)).length === capsReqs && (await text('[data-part=hint]')) === '读不到模型信息：模型服务没有回答');
await ev(`(() => { const real = Date.now.bind(Date); Date.now = () => real() + 11000; return true; })()`);
await ev(`${CTL}.activate(); true`);
check('after 10 s it is asked again (the page looks again every 30 s), and the model information is read', await until(`${q('[data-part=hint]')}.hidden && ${ST}.caps.state === 'ok' && (${q('[data-part=model]')} || {}).textContent === 'qwen3-8b'`, 8000), await text('[data-part=hint]'));
await reload();

// ====================================================================================================================
// 6: rename and delete (old section 9, and the cases it did not play)
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
await openDrawer();
const itemsBefore = (await titles()).length;
await click('[data-part=head] [data-act=rename]');
check('✎ turns the title into a field, filled with the title and selected', await until(`${q('[data-part=head] [data-part=rename]')} && document.activeElement === ${q('[data-part=head] [data-part=rename]')}`, 3000)
  && (await ev(`${q('[data-part=head] [data-part=rename]')}.value`)) === '猫为什么喜欢纸箱' && (await ev(`${q('[data-part=head] [data-part=rename]')}.maxLength`)) === 80
  && (await ev(`(() => { const i = ${q('[data-part=head] [data-part=rename]')}; return i.selectionStart === 0 && i.selectionEnd === i.value.length; })()`)));
await setVal('[data-part=head] [data-part=rename]', '临时改名');
await key('Escape');
check('Esc cancels the rename', await until(`!${q('[data-part=head] [data-part=rename]')} && ${q('[data-part=title]')}.textContent === '猫为什么喜欢纸箱'`, 3000) && (await patches()).filter((r) => /"title"/.test(r[2] || '')).length === 0);
await click('[data-part=head] [data-act=rename]');
await until(`document.activeElement === ${q('[data-part=head] [data-part=rename]')}`, 3000);
await setVal('[data-part=head] [data-part=rename]', '   ');
const tBeforeEmpty = (await toastNow()).id;
await key('Enter');
const te = await toastAfter(tBeforeEmpty);
check('Enter on an empty title says so and keeps the field', te.msg === '标题不能为空' && te.type === 'error' && (await exists('[data-part=head] [data-part=rename]')) && (await patches()).filter((r) => /"title"/.test(r[2] || '')).length === 0, JSON.stringify(te));
await ev(`(() => { ${q('[data-part=box]')}.focus(); return true; })()`);
check('leaving the field cancels the rename', await until(`!${q('[data-part=head] [data-part=rename]')}`, 3000));
const headTitle = await text('[data-part=title]');
await click('[data-part=head] [data-act=rename]');
await until(`${q('[data-part=head] [data-part=rename]')}`, 3000);
await setVal('[data-part=head] [data-part=rename]', '改好的名字');
await ev(`${q('[data-part=head] [data-part=rename]')}.focus(); true`);
// a live update of the open conversation while its title is typed (a reply finishing, another tab): the page reloads it and
// draws the head again, which used to take the box away and so cancel the rename
const openId = ((await server('/api/chat/conversations?limit=100')).items.find((c) => c.title === headTitle) || {}).id;
const reloadsBefore = (await reqs(new RegExp(`GET /api/chat/conversations/${openId}$`))).length;
await server(`/mock/push?event=chat&data=${encodeURIComponent(JSON.stringify({ id: openId }))}`);
await until(`window.__reqs.filter((r) => r[1] === 'GET' && r[0].endsWith(${js(`/api/chat/conversations/${openId}`)})).length > ${reloadsBefore}`, 4000);
await sleep(300);
check('a live update of the open conversation while renaming it keeps the box, its text and the focus', !!openId && (await ev(`(() => { const i = ${q('[data-part=head] [data-part=rename]')}; return !!i && i.value === '改好的名字' && document.activeElement === i; })()`)), String(openId));
await key('Enter');
check('Enter saves the new title (head, list and the panel), with PATCH {title}', await until(`(${q('[data-part=title]')} || {}).textContent === '改好的名字'`, 4000) && (await until(`${qa('[data-part=item-title]')}.some((x) => x.textContent === '改好的名字')`, 4000)) && (await server('/api/chat/conversations?limit=100')).items.some((c) => c.title === '改好的名字')
  && (await patches()).some((r) => r[2] === '{"title":"改好的名字"}'), (await titles()).join());
check('the field is gone once the title is saved', !(await exists('[data-part=rename]')));
// a failure: the title stays as it was, and the field closes
await click('[data-part=head] [data-act=rename]');
// the field gets its focus a moment after it appears (RenameInput: setTimeout 0): Enter before that goes to nobody
await until(`document.activeElement === ${q('[data-part=head] [data-part=rename]')}`, 3000);
await setVal('[data-part=head] [data-part=rename]', '改不成');
await ev(`window.__fail = { re: 'PATCH /api/chat/conversations/', status: 500, error: '改名失败（测试）' }; true`);
const tf = (await toastNow()).id;
await key('Enter');
const tfa = await toastAfter(tf);
await ev(`window.__fail = null; true`);
check('a rename the panel refused: an error toast with its words, the title is as it was, the field closed', tfa.msg === '改名失败（测试）' && tfa.type === 'error' && await until(`!${q('[data-part=rename]')} && ${q('[data-part=title]')}.textContent === '改好的名字'`, 3000), JSON.stringify(tfa));
// the row's menu: 改名 for another conversation
await openDrawer();
await ev(`(() => { const r = ${rowOf('写一首关于秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
check('the row menu offers 改名, 导出 and 删除', await until(`document.querySelector('[data-part=menu]')`, 2000) && (await ev(`${qa('[data-part=menu] [data-part=menu-item]')}.map((x) => x.textContent).join()`)) === '改名,导出,删除');
const idAutumn = await ev(`${rowOf('写一首关于秋天的诗')}.dataset.id`);
await downloads('导出 of the row menu', () => click('[data-part=menu] [data-act=export]'), idAutumn);
check('taking an entry closed the menu', await until(`!document.querySelector('[data-part=menu]')`, 2000));
await ev(`(() => { const r = ${rowOf('写一首关于秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
await until(`document.querySelector('[data-part=menu]')`, 2000);
await click('[data-part=menu] [data-act=rename]');
await until(`${q('[data-part=items] [data-part=rename]')}`, 3000);
await setVal('[data-part=items] [data-part=rename]', '秋天的诗');
await ev(`${q('[data-part=items] [data-part=rename]')}.focus(); true`);
// another conversation changes while typing: the list reloads, and its box, text and focus stay
const lreq = (await reqs(/GET \/api\/chat\/conversations\?/)).length;
await server(`/mock/push?event=chat&data=${encodeURIComponent(JSON.stringify({ id: 'c_seed00000001' }))}`);
await until(`window.__reqs.filter((r) => /GET \\/api\\/chat\\/conversations\\?/.test(r[1] + ' ' + r[0])).length > ${lreq}`, 4000);
await sleep(300);
check('a list reload while renaming a row keeps the box, its text and the focus', await ev(`(() => { const i = ${q('[data-part=items] [data-part=rename]')}; return !!i && i.value === '秋天的诗' && document.activeElement === i; })()`), await ev(`JSON.stringify({ rename: ${ST}.rename, input: !!${q('[data-part=items] [data-part=rename]')}, active: document.activeElement && (document.activeElement.dataset.part || document.activeElement.tagName), open: ${ST}.listOpen, vis: getComputedStyle(${q('[data-part=list]')}).visibility, reqs: window.__reqs.slice(-4) })`));
await key('Enter');
check('renaming from the row works', await until(`${rowOf('秋天的诗')}`, 4000));
// delete: the question, 取消, a failure, a conversation that was gone already
await openDrawer();
await ev(`(() => { const r = ${rowOf('秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
await sleep(200);
await click('[data-part=menu] [data-act=delete]');
check('delete asks first (the text of the confirm)', await until(`document.querySelector('[role=dialog] [data-part=modal-msg]')`, 2000) && (await modalMsg()) === '删除对话「秋天的诗」？删除后无法恢复。');
await confirmCancel();
await until(`document.querySelectorAll('[role=dialog]').length === 0`, 3000);
check('取消 deletes nothing', !!(await ev(`!!${rowOf('秋天的诗')}`)) && (await reqs(/DELETE /)).length === 0 && (await server('/api/chat/conversations?limit=100')).items.some((c) => c.title === '秋天的诗'));
await ev(`(() => { const r = ${rowOf('秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
await sleep(200);
await click('[data-part=menu] [data-act=delete]');
await ev(`window.__fail = { re: 'DELETE /api/chat/conversations/', status: 500, error: '删不掉（测试）' }; true`);
const td = (await toastNow()).id;
await confirmOk();
const tda = await toastAfter(td);
await ev(`window.__fail = null; true`);
check('a delete the panel refused: an error toast with its words, the conversation stays (list and panel)', tda.msg === '删不掉（测试）' && tda.type === 'error' && !!(await ev(`!!${rowOf('秋天的诗')}`)) && (await server('/api/chat/conversations?limit=100')).items.some((c) => c.title === '秋天的诗'), JSON.stringify(tda));
await ev(`(() => { const r = ${rowOf('秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
await sleep(200);
await click('[data-part=menu] [data-act=delete]');
await confirmOk();
check('after the confirm the conversation is gone from the list and the panel, with 已删除; the one shown stays', await until(`!${rowOf('秋天的诗')}`, 4000) && !(await server('/api/chat/conversations?limit=100')).items.some((c) => c.title === '秋天的诗') && (await text('[data-part=title]')) === '改好的名字' && (await toastNow()).msg === '已删除');
check('the requests are DELETE on that conversation: the one that was refused, then the one that went through', (await reqs(/DELETE \/api\/chat\/conversations\/c_seed00000002$/)).length === 2);
// the header's delete of the open conversation
await ev(`sessionStorage.setItem('x', '1'); true`);
if (phone) { await click('[data-act=head-menu]'); await sleep(200); await click('[data-part=menu] [data-act=delete]'); } else await click('[data-part=head-actions] [data-act=delete]');
check('deleting the open one asks with its title', await until(`document.querySelector('[role=dialog] [data-part=modal-msg]')`, 2000) && (await modalMsg()) === '删除对话「改好的名字」？删除后无法恢复。');
await ev(`localStorage.setItem('cg-chat:draft:${openId}', 'x'); true`);
await confirmOk();
check('deleting the open conversation: back to a new one, the list shrinks, its draft is gone', await until(`(${q('[data-part=title]')} || {}).textContent === '新对话' && !${rowOf('改好的名字')}`, 4000) && (await ev(`sessionStorage.getItem('cg-chat:open')`)) === '' && (await titles()).length === itemsBefore - 2 && (await ev(`localStorage.getItem('cg-chat:draft:${openId}')`)) === null, (await titles()).join());
// a delete of a conversation that is gone already (404): nothing to be told but that it is gone
await hook('reset=1&ms=2');
await server('/mock/chatstate?reset=1');
await reload();
await ev(`window.__stub.push({ re: '^DELETE /api/chat/conversations/c_seed00000002$', status: 404, json: { error: '找不到这个对话' } }); true`);
await openDrawer();
await ev(`(() => { const r = ${rowOf('写一首关于秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
await sleep(200);
await click('[data-part=menu] [data-act=delete]');
const t404 = (await toastNow()).id;
await confirmOk();
const t404a = await toastAfter(t404);
check('a conversation that is gone already (404) is no error: 已删除, and the list is asked again', t404a.msg === '已删除' && t404a.type === 'info' && (await reqs(/DELETE \/api\/chat\/conversations\/c_seed00000002$/)).length === 1, JSON.stringify(t404a));
await ev(`window.__stub.pop(); true`);
await server('/mock/chatstate?reset=1');
await reload();

// ====================================================================================================================
// 7: the list: loading, empty, search, paging, the days and the times (a clock held still)
// ====================================================================================================================
await ev(`sessionStorage.setItem('cg-hold', 'GET /api/chat/conversations\\\\?'); true`);
await send('Page.reload');
await until(`!!window.__cg && ${CG}.auth === 'app' && !!${CTL}`, 25000);
check('the list while it loads says 加载中… (no list yet) and has no 加载更多', await until(`(${q('[data-part=list-empty]')} || {}).textContent === '加载中…' && ${q('[data-act=more]')}.hidden`, 8000));
await ev(`sessionStorage.removeItem('cg-hold'); window.__release(); true`);
check('then the rows', await until(`${qa('[data-part=item]')}.length === 2 && !${q('[data-part=list-empty]')}`, 6000));
await server('/mock/chatstate?reset=1&seed=0');
await reload();
check('no conversations: 还没有对话, no 加载更多', (await text('[data-part=list-empty]')) === '还没有对话' && (await hiddenOf('[data-act=more]')) === true && (await ev(`${qa('[data-part=group]')}.length`)) === 0);
await server('/mock/chatstate?reset=1');
await reload();
// the days and the times, at a held clock
const CLOCK = Date.parse('2026-12-15T10:00:00+08:00');
const AT = (s) => Date.parse(s);
const fakeItem = (id, title, updated, extra = {}) => ({ id, title, created: updated - 1000, updated, plugin: 'llama-chat', model: null, count: 2, preview: `预览 ${title}`, gen: null, ...extra });
await ev(`(() => { window.__t = ${CLOCK}; Date.now = () => window.__t; return true; })()`);
const DAYS = [
  fakeItem('c_d7', '正在回答', AT('2026-12-15T09:59:00+08:00'), { gen: 'g_x', model: 'qwen3-8b', preview: '' }),
  fakeItem('c_d1', '今天早些', AT('2026-12-15T09:30:00+08:00')), fakeItem('c_d2', '昨天晚上', AT('2026-12-14T21:05:00+08:00')),
  fakeItem('c_d3', '四天前', AT('2026-12-11T12:00:00+08:00')), fakeItem('c_d4', '七天前', AT('2026-12-08T12:00:00+08:00')),
  fakeItem('c_d5', '八天前', AT('2026-12-07T12:00:00+08:00')), fakeItem('c_d6', '上个月', AT('2026-11-20T12:00:00+08:00')),
];
await ev(`window.__stub.push({ re: '^GET /api/chat/conversations\\\\?', json: { total: ${DAYS.length}, items: ${JSON.stringify(DAYS)} } }); true`);
await server(`/mock/push?event=chat&data=${encodeURIComponent(JSON.stringify({ id: 'c_nothing' }))}`);
await until(`${qa('[data-part=item]')}.length === ${DAYS.length}`, 5000);
const days = await ev(`(() => ({ groups: ${qa('[data-part=group]')}.map((g) => g.textContent), rows: ${qa('[data-part=item]')}.map((r) => [r.querySelector('[data-part=item-title]').textContent, r.querySelector('[data-part=item-time]').textContent, r.querySelector('[data-part=item-preview]').textContent, !!r.querySelector('[data-part=dot]'), r.title]) }))()`);
check('the rows are grouped by day: 今天, 昨天, 7 天内, 更早 (the clock held at 15 Dec 10:00)', days.groups.join() === '今天,昨天,7 天内,更早', days.groups.join());
check('the time of a row: the clock for today, month/day for the rest', JSON.stringify(days.rows.map((r) => r[1])) === JSON.stringify(['09:59', '09:30', '12/14', '12/11', '12/8', '12/7', '11/20']), JSON.stringify(days.rows.map((r) => r[1])));
check('a conversation that is answering has the pulsing dot (and no one else); the model is the row\'s hover text; an empty preview keeps the line', JSON.stringify(days.rows.map((r) => r[3])) === JSON.stringify([true, false, false, false, false, false, false]) && days.rows[0][4] === 'qwen3-8b' && days.rows[1][4] === '' && days.rows[0][2] === ' ' && (await ev(`${q('[data-part=items] [data-part=dot]')}.title`)) === '正在回答', JSON.stringify(days.rows));
// the list is tried with 230 conversations: paging, 加载更多, the search
const BIG = Array.from({ length: 230 }, (_, i) => fakeItem(`c_p${String(i).padStart(3, '0')}`, `第 ${i} 个对话`, CLOCK - i * 60000));
await ev(`window.__stub.pop(); window.__stub.push({ re: '^GET /api/chat/conversations\\\\?', json: (u) => { const p = new URL(u, location.href).searchParams; const all = ${JSON.stringify(BIG)}.filter((x) => !p.get('q') || x.title.includes(p.get('q'))); const off = Number(p.get('offset')); const lim = Number(p.get('limit')); return { total: all.length, items: all.slice(off, off + lim) }; } }); true`);
await server(`/mock/push?event=chat&data=${encodeURIComponent(JSON.stringify({ id: 'c_nothing' }))}`);
await until(`${qa('[data-part=item]')}.length === 100`, 5000);
check('a page of 100 rows, 加载更多 shows (230 in all)', (await ev(`${qa('[data-part=item]')}.length`)) === 100 && (await hiddenOf('[data-act=more]')) === false && (await text('[data-act=more]')) === '加载更多');
await click('[data-act=more]');
await until(`${qa('[data-part=item]')}.length === 200`, 5000);
check('加载更多 asks for the next 100 (offset 100), the rows are 200 and the button stays', (await reqs(/GET \/api\/chat\/conversations\?q=&offset=100&limit=100/)).length === 1 && (await hiddenOf('[data-act=more]')) === false, JSON.stringify(await reqs(/GET \/api\/chat\/conversations\?/)));
await click('[data-act=more]');
await until(`${qa('[data-part=item]')}.length === 230`, 5000);
check('the last 30: all 230 rows, the button is gone, in order', (await hiddenOf('[data-act=more]')) === true && (await titles())[229] === '第 229 个对话' && (await titles())[0] === '第 0 个对话');
await server(`/mock/push?event=chat&data=${encodeURIComponent(JSON.stringify({ id: 'c_nothing' }))}`);
await until(`(window.__reqs.filter((r) => /offset=0&limit=230/.test(r[0])).length) >= 1`, 5000);
check('a reload of the list asks for as many rows as are shown (limit 230, offset 0), so none disappear', (await ev(`${qa('[data-part=item]')}.length`)) === 230);
const sBefore = (await reqs(/GET \/api\/chat\/conversations\?q=/)).length;
await setVal('[data-part=search]', '第 17');
await setVal('[data-part=search]', '第 177');
await sleep(150);
check('the search waits for the typing to stop (300 ms): no request yet', (await reqs(/GET \/api\/chat\/conversations\?q=/)).length === sBefore);
check('then one request with q (asking for as many rows as were shown), and the rows are the matches', await until(`${qa('[data-part=item]')}.length === 1 && ${q('[data-part=item-title]')}.textContent === '第 177 个对话'`, 4000) && (await reqs(/GET \/api\/chat\/conversations\?q=%E7%AC%AC%20177&offset=0&limit=230/)).length === 1 && (await reqs(/GET \/api\/chat\/conversations\?q=%E7%AC%AC%2017&/)).length === 0, JSON.stringify([await titles(), await reqs(/GET \/api\/chat\/conversations\?q=/)]));
await setVal('[data-part=search]', '没有这个标题');
check('no match: 「没有匹配的对话」', await until(`(${q('[data-part=list-empty]')} || {}).textContent === '没有匹配的对话'`, 4000) && (await hiddenOf('[data-act=more]')) === true);
await setVal('[data-part=search]', '  ');
check('an empty search lists them all again (the first page)', await until(`${qa('[data-part=item]')}.length === 100 && !${q('[data-part=list-empty]')}`, 4000));
await ev(`window.__stub.pop(); true`);
await setVal('[data-part=search]', '');
await server('/mock/chatstate?reset=1');
await reload();
// old section 10: the search against the mock itself
await ev(`window.__reqs.length = 0; true`);
await openDrawer();
await setVal('[data-part=search]', '纸箱');
await until(`${qa('[data-part=item]')}.length === 1`, 4000);
const sr = await titles();
check('search filters by title on the panel', sr.length >= 1 && sr.every((t) => t.includes('纸箱')), sr.join());
const sreq = await reqs(/conversations\?q=/);
check('the search request has q= and is debounced', sreq.some((r) => r[1].includes('q=%E7%BA%B8%E7%AE%B1')) && sreq.length === 1, JSON.stringify(sreq));
await setVal('[data-part=search]', '没有这个标题');
check('no match on the panel: 「没有匹配的对话」', await until(`(${q('[data-part=list-empty]')} || {}).textContent === '没有匹配的对话'`, 4000));
await setVal('[data-part=search]', '');
check('clearing the search lists them all again', await until(`${qa('[data-part=item]')}.length === 2`, 4000) && (await titles()).includes('猫为什么喜欢纸箱'));

// ====================================================================================================================
// 8: Enter and Shift+Enter, the draft (old sections 11 and 12)
// ====================================================================================================================
await ev(`${q('[data-part=box]')}.focus(); true`);
await setVal('[data-part=box]', '第一行');
const t8 = (await toastNow()).id;
await key('Enter', 8);
await sleep(300);
check('Shift+Enter is a new line and does nothing else (no note, no send)', ((await ev(`${q('[data-part=box]')}.value`)).includes('\n') || (await ev(`${q('[data-part=box]')}.value`)) === '第一行') && (await toastNow()).id === t8, JSON.stringify(await ev(`${q('[data-part=box]')}.value`)));
await setVal('[data-part=box]', '回车发送');
await ev(`${q('[data-part=box]')}.focus(); true`);
const c8 = await llmCount();
await key('Enter');
if (isCoarse) {
  await sleep(400);
  check('touch: Enter adds a line, the button sends', (await toastNow()).id === t8 && (await llmCount()) === c8 && (await ev(`${q('[data-part=box]')}.value`)).includes('\n'), JSON.stringify(await ev(`${q('[data-part=box]')}.value`)));
  await setVal('[data-part=box]', '回车发送');
  await pressSend();
  check('and the button sends it', await untilNode(async () => (await llmCount()) === c8 + 1));
} else {
  check('Enter sends: one request to the model, the box is emptied, the answer is there', await untilNode(async () => (await llmCount()) === c8 + 1) && await until(`${q('[data-part=box]')}.value === ''`, 4000) && (await reqs(/POST \/api\/chat\/send/)).length === 1 && JSON.parse((await reqs(/POST \/api\/chat\/send/))[0][2]).text === '回车发送');
}
await waitDone(1, 60000);
await setVal('[data-part=box]', '');
await setVal('[data-part=box]', '输入法中');
const t8b = (await toastNow()).id;
await ev(`(() => { const x = ${q('[data-part=box]')}; x.focus(); x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true })); return true; })()`);
await sleep(400);
check('Enter during IME composition does nothing (nothing sent, the text stays)', (await toastNow()).id === t8b && (await ev(`${q('[data-part=box]')}.value`)) === '输入法中' && (await llmCount()) === c8 + 1);
await setVal('[data-part=box]', '');
await setVal('[data-part=box]', '第一行\n第二行\n第三行\n第四行\n第五行\n第六行');
check('the box grows with its text (up to 40 % of the window)', await until(`${q('[data-part=box]')}.offsetHeight > 100 && ${q('[data-part=box]')}.offsetHeight <= Math.round(innerHeight * 0.4) + 6`, 3000), String(await ev(`${q('[data-part=box]')}.offsetHeight`)));
await setVal('[data-part=box]', '');
// the draft
await openConv('猫为什么喜欢纸箱');
await setVal('[data-part=box]', '没发出去的草稿');
check('the draft is saved per conversation (cg-chat:draft:<id>), after a moment', await until(`localStorage.getItem('cg-chat:draft:c_seed00000001') === '没发出去的草稿'`, 3000) && (await ev(`JSON.parse(localStorage.getItem('cg-chat:drafts')).includes('cg-chat:draft:c_seed00000001')`)));
await reload();
check('the draft survives a reload, in the conversation that was open', await until(`${q('[data-part=box]')}.value === '没发出去的草稿' && (${q('[data-part=title]')} || {}).textContent === '猫为什么喜欢纸箱'`, 6000));
await openDrawer();
await click('[data-act=new]');
check('a new conversation has its own (empty) draft', await until(`${q('[data-part=box]')}.value === ''`, 3000));
await setVal('[data-part=box]', '新对话的草稿');
await sleep(600);
await openConv('猫为什么喜欢纸箱');
check('switching back restores the draft of that conversation, the new one keeps its own', (await ev(`${q('[data-part=box]')}.value`)) === '没发出去的草稿' && (await ev(`localStorage.getItem('cg-chat:draft:new')`)) === '新对话的草稿');
await setVal('[data-part=box]', '');
check('an emptied draft is removed (and from the index)', await until(`localStorage.getItem('cg-chat:draft:c_seed00000001') === null`, 3000) && (await ev(`!JSON.parse(localStorage.getItem('cg-chat:drafts')).includes('cg-chat:draft:c_seed00000001')`)));
await openDrawer();
await click('[data-act=new]');
await setVal('[data-part=box]', '');
await sleep(500);
// the drafts are kept for 50 conversations at most
await ev(`(() => { for (let i = 0; i < 52; i++) { localStorage.setItem('cg-chat:draft:old' + i, 'x'); } localStorage.setItem('cg-chat:drafts', JSON.stringify(Array.from({ length: 52 }, (_, i) => 'cg-chat:draft:old' + i))); return true; })()`);
await setVal('[data-part=box]', '又一个草稿');
await until(`localStorage.getItem('cg-chat:draft:new') === '又一个草稿'`, 3000);
check('only 50 drafts are kept: the oldest go with their text', (await ev(`JSON.parse(localStorage.getItem('cg-chat:drafts')).length`)) === 50 && (await ev(`localStorage.getItem('cg-chat:draft:old0') === null && localStorage.getItem('cg-chat:draft:old1') === null && localStorage.getItem('cg-chat:draft:old3') !== null`)));
await ev(`(() => { for (let i = 0; i < 52; i++) localStorage.removeItem('cg-chat:draft:old' + i); return true; })()`);
await setVal('[data-part=box]', '');
await sleep(500);

// ====================================================================================================================
// 9: the notes, <think>, wide content, an answer that did not end (a conversation the mock does not have: old section 15)
// ====================================================================================================================
await ev(`sessionStorage.setItem('cg-chat:open', 'c_fake00000001'); true`);
await reload();
await until(`${qa('[data-role=assistant]')}.length === 5`, 6000);
await sleep(300);
const fa = await asst();
check('a content that starts with <think> shows the thinking block (stored text unchanged)', fa[0].think === '思考过程' && !fa[0].body.includes('<think>') && fa[0].body.includes('结论在下面'), JSON.stringify(fa[0]));
check('finish length: 「到了长度上限，回答被截断了」', fa[0].notes.join() === '到了长度上限，回答被截断了', JSON.stringify(fa[0].notes));
check('stopped: 「已停止」 with the partial text', fa[1].notes.join() === '已停止' && fa[1].body === '半截的话', JSON.stringify(fa[1]));
check('error: 「出错了：…」 with 重试, in the error colour', fa[2].notes[0] === '出错了：boom：连接断了重试' && (await ev(`getComputedStyle(${q('[data-note=error]')}).color`)) !== (await ev(`getComputedStyle(${q('[data-part=body]')}).color`)), JSON.stringify(fa[2]));
check('interrupted: 「面板重启过，回答没有完成」', fa[3].notes.join() === '面板重启过，回答没有完成', JSON.stringify(fa[3]));
check('the notes have their own grounds (error red, the others yellow)', await ev(`(() => { const g = (n) => getComputedStyle(document.querySelector('[data-note=' + n + ']')).backgroundColor; return new Set([g('error'), g('stopped'), g('interrupted'), g('length')]).size === 2 && g('error') !== g('stopped') && g('stopped') === g('length') && g('stopped') === g('interrupted'); })()`));
{
  // the answer after it runs (a stream the check holds open), so the regenerate says so at once: no question, no request (the real regenerate is in cdp_chatactions.mjs)
  const t0 = (await toastNow()).id;
  const n0 = (await reqs(/POST \/api\/chat\/(send|regenerate|edit)/)).length;
  await until(`${ST}.streaming.includes('c_fake00000001')`, 6000);
  await click('[data-note=error] [data-act=retry]');
  const t = await toastAfter(t0);
  check('重试 of an error note (regenerate): the conversation has an answer that runs, so it says 「正在回答：先停止，或者等它答完」 and asks nothing, sends nothing', t.msg === '正在回答：先停止，或者等它答完' && t.type === 'info' && (await dialogs()) === 0 && (await reqs(/POST \/api\/chat\/(send|regenerate|edit)/)).length === n0, JSON.stringify(t));
}
check('the user text keeps its line breaks (pre-wrap)', (await ev(`getComputedStyle(${q('[data-part=utext]')}).whiteSpace`)) === 'pre-wrap' && (await text('[data-part=utext]')) === '先说一句\n第二行');
await click('[data-role=assistant] [data-part=think] > summary');
check('opening a <think> block shows its reasoning', await until(`(${q('[data-part=think-body]')} || {}).textContent.includes('先想想')`, 3000));
const wide = await ev(`(() => { const t = ${q('[data-part=thread]')}; const code = ${q('code.md-code')}; const tw = ${q('.md-tablewrap')}; const d = document.documentElement; return { threadOver: t.scrollWidth - t.clientWidth, doc: d.scrollWidth - d.clientWidth, codeScrolls: code.scrollWidth > code.clientWidth, codeRight: code.getBoundingClientRect().right, tableScrolls: tw.scrollWidth > tw.clientWidth, tableRight: tw.getBoundingClientRect().right, vw: innerWidth, main: ${q(MAIN)}.getBoundingClientRect().right }; })()`);
check('long code and a wide table scroll inside their own box, the page does not', wide.codeScrolls && wide.threadOver <= 1 && wide.doc <= 1 && wide.codeRight <= wide.vw + 1 && wide.tableRight <= wide.vw + 1 && wide.main <= wide.vw + 1, JSON.stringify(wide));
const tok = await ev(`(() => { const p = ${q('.chat-md')}; return ['t-k', 't-s', 't-c', 't-n', 't-f', 't-t', 't-a'].map((c) => { const e = document.createElement('span'); e.className = c; p.appendChild(e); const col = getComputedStyle(e).color; e.remove(); return col; }); })()`);
check('every code token class has its own colour (7 distinct, none the body colour)', new Set(tok).size === 7, tok.join(' '));
// the answer that was running when the panel was last read: drawn as it was stored, and followed (a stream the check holds open: window.__live)
const live = await ev(`(() => { const a = ${qa('[data-role=assistant]')}[4]; return { status: a.dataset.status, cls: a.classList.contains('streaming'), body: a.querySelector('[data-part=body]').classList.contains('streaming'), think: a.querySelector('[data-part=think-title]').textContent, last: a.querySelector('[data-part=think-last]').textContent, hidden: a.querySelector('[data-part=think]').hidden, foot: !!a.querySelector('[data-part=foot]'), notes: a.querySelectorAll('[data-note]').length, caret: getComputedStyle(a.querySelector('[data-part=body]'), '::after').content }; })()`);
check('an answer stored as streaming is drawn as the old page first drew it: 正在思考…（N 秒） with the last line of the reasoning, the caret, no footer, no note', live.status === 'streaming' && live.cls && live.body && /^正在思考…（\d+ 秒）$/.test(live.think) && live.last === '最后一行想法' && !live.hidden && !live.foot && live.notes === 0 && live.caret !== 'none', JSON.stringify(live));
check('and it is followed, as the old page did: one request for the stream of that gen, nothing sent, the box is a 停止 button', await until(`window.__live.length === 1 && ${ST}.streaming.includes('c_fake00000001') && ${q('[data-act=send]')}.dataset.mode === 'stop'`, 6000) && (await reqs(/GET \/api\/chat\/gens\/g_none$/)).length === 1 && (await reqs(/POST \/api\/chat\/(send|regenerate|edit)/)).length === 0);
await shot(join(out, `notes-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
check('a 404 on the remembered conversation falls back to a new one', await (async () => {
  await ev(`sessionStorage.setItem('cg-chat:open', 'c_doesnotexist'); true`);
  await reload();
  return await until(`(${q('[data-part=title]')} || {}).textContent === '新对话' && ${q('[data-part=empty]')} && sessionStorage.getItem('cg-chat:open') === ''`, 6000);
})());
check('the last conversation (cg-chat:last) is opened when this browser tab has none of its own', await (async () => {
  await ev(`sessionStorage.removeItem('cg-chat:open'); localStorage.setItem('cg-chat:last', 'c_seed00000001'); true`);
  await reload();
  return await until(`(${q('[data-part=title]')} || {}).textContent === '猫为什么喜欢纸箱'`, 6000);
})());

// ====================================================================================================================
// 10: layout at this width (old section 16), the phone's drawer
// ====================================================================================================================
await ev(`sessionStorage.setItem('cg-chat:open', 'c_seed00000001'); true`);
await reload();
await until(`${qa('[data-role=assistant]')}.length === 2`, 6000);
await sleep(300);
const lay = await ev(`(() => { const d = document.documentElement; const main = ${q(MAIN)}.getBoundingClientRect(); const list = ${q('[data-part=list]')}.getBoundingClientRect(); const conv = ${q('[data-part=head]')}.parentElement.getBoundingClientRect(); return { doc: d.scrollWidth - d.clientWidth, mainRight: main.right, vw: innerWidth, listW: Math.round(list.width), listRight: Math.round(list.right), convLeft: Math.round(conv.left), composerBottom: Math.round(${q('[data-part=composer]')}.getBoundingClientRect().bottom), vh: innerHeight, listVisible: getComputedStyle(${q('[data-part=list]')}).visibility, actions: getComputedStyle(${q('[data-part=head-actions]')}).display, more: getComputedStyle(${q('[data-act=head-menu]')}).display, listbtn: getComputedStyle(${q('[data-act=list]')}).display, mainH: Math.round(main.height) }; })()`);
if (phone) {
  check('phone (390 px): no horizontal overflow, the list is a closed drawer, ⋯ and 对话 in the head', lay.doc <= 1 && lay.mainRight <= lay.vw + 1 && lay.listVisible === 'hidden' && lay.actions === 'none' && lay.more !== 'none' && lay.listbtn !== 'none', JSON.stringify(lay));
  await click('[data-act=list]');
  await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`, 2000);
  await sleep(300);
  const dr = await ev(`(() => { const l = ${q('[data-part=list]')}.getBoundingClientRect(); return { left: Math.round(l.left), vis: getComputedStyle(${q('[data-part=list]')}).visibility, w: Math.round(l.width), scrim: getComputedStyle(${q('.chat-scrim')}).display, open: ${q(MAIN)}.classList.contains('list-open') }; })()`);
  check('the 对话 button opens the drawer from the left with a scrim', dr.vis === 'visible' && dr.left >= -1 && dr.w <= 330 && dr.scrim === 'block' && dr.open, JSON.stringify(dr));
  await shot(join(out, `drawer-390-${dark ? 'dark' : 'light'}.png`));
  await click('.chat-scrim');
  await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'hidden'`, 2000);
  check('the scrim closes the drawer', !(await listOpen()) && (await ev(`getComputedStyle(${q('.chat-scrim')}).display`)) === 'none');
  await click('[data-act=list]');
  await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`, 2000);
  await click('[data-act=list]');
  check('the 对话 button again closes it', await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'hidden'`, 2000));
  await openDrawer();
  await ev(`(() => { const r = ${rowOf('写一首关于秋天的诗')}; r.click(); return true; })()`);
  check('taking a conversation closes the drawer and opens it', await until(`(${q('[data-part=title]')} || {}).textContent === '写一首关于秋天的诗' && !${q(MAIN)}.classList.contains('list-open')`, 4000));
  await openDrawer();
  await ev(`${q('[data-part=list]')}.querySelector('[data-part=item]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); true`);
  check('a row opens with Enter on the keyboard too (and the drawer closes)', await until(`!${q(MAIN)}.classList.contains('list-open')`, 3000));
  await frames();
  await click('[data-act=head-menu]');
  await until(`document.querySelector('[data-part=menu]')`, 2000);
  check('the ⋯ menu of the header: 改名, 系统提示词, 参数, 导出, API, 删除', (await ev(`${qa('[data-part=menu] [data-part=menu-item]')}.map((x) => x.textContent).join()`)) === '改名,系统提示词,参数,导出,API,删除');
  check('the menu stays inside the window', await ev(`(() => { const r = ${q('[data-part=menu]')}.getBoundingClientRect(); return r.left >= 8 - 1 && r.right <= innerWidth - 8 + 1 && r.top >= 0 && r.bottom <= innerHeight; })()`));
  await key('Escape');
  check('Escape closes the menu', await until(`!document.querySelector('[data-part=menu]')`, 2000));
  await click('[data-act=head-menu]');
  await until(`document.querySelector('[data-part=menu]')`, 2000);
  await click('[data-act=head-menu]');
  check('the ⋯ button again closes it', await until(`!document.querySelector('[data-part=menu]')`, 2000));
  check('the composer sits at the bottom of the card with the safe-area padding', await ev(`parseFloat(getComputedStyle(${q('[data-part=composer]')}).paddingBottom) >= 8`));
  check('the machine bar is one line: the picker, the state, no title', await ev(`(() => { const a = ${q('[data-part=machine] [data-part=select-btn]')}.getBoundingClientRect(); const c = ${q('[data-part=state]')}.getBoundingClientRect(); return getComputedStyle(${q(`${PAGE} [data-part=card-head] h2`)}).display === 'none' && Math.abs((a.top + a.bottom) / 2 - (c.top + c.bottom) / 2) < 12; })()`));
} else {
  check('desktop (1200 px): no overflow, the list (260 px) beside the conversation, the action row (not ⋯)', lay.doc <= 1 && lay.listW === 260 && lay.convLeft >= lay.listRight - 1 && lay.listVisible === 'visible' && lay.actions !== 'none' && lay.more === 'none' && lay.listbtn === 'none', JSON.stringify(lay));
  check('the composer is at the bottom of the card and in view', lay.composerBottom <= lay.vh + 400);
  check('the frame is as high as the window allows (480 to 920 px)', lay.mainH >= 480 && lay.mainH <= 920, String(lay.mainH));
  // the row's ⋯ shows on hover only; a menu opened from it
  await ev(`(() => { const r = ${rowOf('猫为什么喜欢纸箱')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
  await until(`document.querySelector('[data-part=menu]')`, 2000);
  check('a menu is a box of its own over the page, inside the window', await ev(`(() => { const r = ${q('[data-part=menu]')}.getBoundingClientRect(); return getComputedStyle(${q('[data-part=menu]')}).position === 'fixed' && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`));
  await ev(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); true`);
  check('a press outside closes the menu', await until(`!document.querySelector('[data-part=menu]')`, 2000));
  await ev(`(() => { const r = ${rowOf('猫为什么喜欢纸箱')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
  await until(`document.querySelector('[data-part=menu]')`, 2000);
  await ev(`(() => { const r = ${rowOf('写一首关于秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
  check('opening the menu of another row replaces the one that was open (one at a time)', await ev(`document.querySelectorAll('[data-part=menu]').length === 1`));
  await key('Escape');
  check('Escape closes the menu', await until(`!document.querySelector('[data-part=menu]')`, 2000));
}
check('the header action row has 系统提示词, 参数, 导出, API and 删除 for an open conversation (the panels of the first two are in the drawer, 导出 downloads)', phone || (await ev(`${qa('[data-part=head-actions] button')}.map((x) => x.textContent).join()`)) === '系统提示词,参数,导出,API,删除');
// the API button goes to the API tab
if (!phone) {
  await click('[data-part=head-actions] [data-act=api]');
  check('API goes to the API tab (the address too)', await until(`location.hash === '#api' && !document.getElementById('tab-api').hidden`, 3000));
  await ev(`location.hash = '#create/llama-chat'; true`);
  await until(`!document.getElementById('tab-create').hidden && !!${q(PAGE)} && !${q(PAGE)}.hidden`, 3000);
}

// ====================================================================================================================
// 11: the parts that open something are wired (and send nothing)
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
await opensChooser('图片 (F3c)', () => click('[data-act=pic-add]'));
{
  const t0 = (await toastNow()).id;
  const n0 = (await reqs(/(POST \/api\/chat\/send|\/export)/)).length;
  await click('[data-act=pic-lib]');
  const o = await until(`!!${q('[data-part=picker]')}`, 3000);
  check('从素材库选 (F3c) opens the 素材库 picker (cdp_chatextras.mjs has the details), no 「还没有迁移」 notice, nothing sent', o && (await toastNow()).id === t0 && (await reqs(/(POST \/api\/chat\/send|\/export)/)).length === n0);
  await click('[data-part=picker-cancel]');
  await until(`!${q('[data-part=picker]')}`, 3000);
}
if (!phone) {
  await opensPanel('系统提示词 of the header (F3c)', 'system', () => click('[data-part=head-actions] [data-act=system]'));
  await opensPanel('参数 of the header (F3c)', 'params', () => click('[data-part=head-actions] [data-act=params]'));
  await downloads('导出 of the header (F3b)', () => click('[data-part=head-actions] [data-act=export]'), await ev(`${ST}.convId`));
} else {
  for (const [act, what] of [['system', '系统提示词 of the header\'s menu (F3c)'], ['params', '参数 of the header\'s menu (F3c)'], ['export', '导出 of the header\'s menu (F3b)']]) {
    await click('[data-act=head-menu]');
    await until(`document.querySelector('[data-part=menu]')`, 2000);
    if (act === 'export') await downloads(what, () => click(`[data-part=menu] [data-act=${act}]`), await ev(`${ST}.convId`));
    else await opensPanel(what, act, () => click(`[data-part=menu] [data-act=${act}]`));
  }
}
check('the buttons of the picture tools are plain ones: 图片, 从素材库选, enabled while the model can see (caps)', await ev(`!${q('[data-act=pic-add]')}.disabled && !${q('[data-act=pic-lib]')}.disabled`));
await server('/mock/chatstate?reset=1');
await hook('vision=0');
await reload();
await openConv('猫为什么喜欢纸箱');
await until(`${ST}.caps.state === 'ok' && ${ST}.caps.data.vision === false`, 8000);
check('a model that cannot see: the two picture buttons are off with 「这个模型不能看图」', await until(`${q('[data-act=pic-add]')}.disabled && ${q('[data-act=pic-lib]')}.disabled && ${q('[data-act=pic-add]')}.title === '这个模型不能看图' && ${q('[data-act=pic-lib]')}.title === '这个模型不能看图'`, 4000), JSON.stringify(await ev(`({ caps: ${ST}.caps, dis: ${q('[data-act=pic-add]')}.disabled, title: ${q('[data-act=pic-add]')}.title })`)));
await hook('vision=1');
await reload();

// ====================================================================================================================
// 12: what the page keeps when it is left and come back to (the old page hid its elements and kept them)
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
await setVal('[data-part=box]', '离开的时候还没写完');
await ev(`window.__keep = { page: ${q(PAGE)}, thread: ${q('[data-part=thread]')}, box: ${q('[data-part=box]')} }; true`);
await ev(`${q('[data-part=thread]')}.scrollTop = 0; true`);
await sleep(300);
await ev(`${q('[data-part=thread]')}.scrollTop = 120; true`);
await until(`${CTL}.scroll.lastTop === 120`, 2000);
await openDrawer();
await click('[data-part=item] [data-act=row-menu]');
await until(`document.querySelector('[data-part=menu]')`, 2000);
await ev(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); true`);
// to another sub-page of 创作
await ev(`location.hash = '#plugins'; true`);
check('to another sub-page: the chat page is hidden, not gone (the same element)', await until(`${q(PAGE)}.hidden && !!window.__keep.page.isConnected && window.__keep.page === ${q(PAGE)}`, 3000));
await ev(`location.hash = '#create/llama-chat'; true`);
await until(`!${q(PAGE)}.hidden`, 3000);
check('back: the text in the box, the conversation, the scroll and the elements themselves are as they were', await until(`${q('[data-part=box]')}.value === '离开的时候还没写完' && window.__keep.box === ${q('[data-part=box]')} && window.__keep.thread === ${q('[data-part=thread]')} && ${ST}.conv.id === 'c_seed00000001'`, 3000)
  && await until(`Math.abs(${q('[data-part=thread]')}.scrollTop - 120) <= 1`, 3000), String(await ev(`${q('[data-part=thread]')}.scrollTop`)));
// to another tab
await ev(`location.hash = '#dashboard'; true`);
await until(`document.getElementById('tab-create').hidden`, 3000);
await sleep(300);
await ev(`location.hash = '#create/llama-chat'; true`);
await until(`!document.getElementById('tab-create').hidden`, 3000);
check('to another tab and back: the same', await until(`${q('[data-part=box]')}.value === '离开的时候还没写完' && window.__keep.page === ${q(PAGE)} && ${q(PAGE)}.hidden === false`, 3000) && await until(`Math.abs(${q('[data-part=thread]')}.scrollTop - 120) <= 1`, 3000), String(await ev(`${q('[data-part=thread]')}.scrollTop`)));
const nRead = (await reqs(/GET \/api\/chat\/conversations/)).length;
await ev(`location.hash = '#dashboard'; true`);
await sleep(200);
await ev(`location.hash = '#create/llama-chat'; true`);
await sleep(500);
check('and it asked for nothing again (the conversation and the list were not read again)', (await reqs(/GET \/api\/chat\/conversations/)).length === nRead);
// a title being typed
await click('[data-part=head] [data-act=rename]');
await until(`${q('[data-part=head] [data-part=rename]')}`, 3000);
await setVal('[data-part=head] [data-part=rename]', '还在改的名字');
await ev(`${q('[data-part=head] [data-part=rename]')}.focus(); true`);
await ev(`location.hash = '#plugins'; true`);
await until(`${q(PAGE)}.hidden`, 3000);
await sleep(500);
await ev(`location.hash = '#create/llama-chat'; true`);
await until(`!${q(PAGE)}.hidden`, 3000);
check('a title being typed is still typed after the page was left for another one', await ev(`(() => { const i = ${q('[data-part=head] [data-part=rename]')}; return !!i && i.value === '还在改的名字'; })()`));
await key('Escape');
await until(`!${q('[data-part=rename]')}`, 2000);
// the 创作 sub-page of another plugin and back: its own page element (a placeholder or a real page), the chat page hidden beside it
await ev(`location.hash = '#create/moss-image'; true`);
await until(`${q(PAGE)}.hidden && !!document.querySelector('[data-part=page][data-plugin=moss-image]') && !document.querySelector('[data-part=page][data-plugin=moss-image]').hidden`, 3000);
check('the page of a plugin that is not a chat one is shown in its own page element, the chat page is hidden beside it', await ev(`(() => { const o = document.querySelector('[data-part=page][data-plugin=moss-image]'); const c = ${q(PAGE)}; return !!o && !o.hidden && c.hidden && o.parentElement.id === 'create-pane-page' && c.parentElement.id === 'create-pane-page' && document.querySelectorAll('#create-pane-page > [data-part=page]').length >= 2; })()`));
await ev(`location.hash = '#create/llama-chat'; true`);
await until(`!${q(PAGE)}.hidden`, 3000);

// ====================================================================================================================
// 13: another tab: a new conversation, its stream followed, a rename, a message deleted, the open one deleted (old section 14)
// ====================================================================================================================
const b2 = await browser(0, { width: 1200, height: 900, dpr: 1 });
const up2 = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { try { if (await b2.ev(`!!(${expr})`)) return true; } catch { /* loading */ } await sleep(200); } return false; };
await b2.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); } catch (e) {}` });
await b2.send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
await up2(`!!window.__cg && window.__cg.chat.controller('llama-chat') && window.__cg.chat.controller('llama-chat').store.getState().list.loaded`, 25000);
const n2 = await b2.ev(`document.querySelectorAll('[data-part=item]').length`);
const n1 = await ev(`${qa('[data-part=item]')}.length`);
// the conversation is made by this tab's own page (old section 14): the other tab sees it, its dot, follows it, and both finish
await hook('slow=100');
await openDrawer();
await click('[data-act=new]');
await setVal('[data-part=box]', '第二个标签页能看到我');
await pressSend();
check('another tab sees the new conversation in its list through the chat event', await up2(`Array.from(document.querySelectorAll('[data-part=item-title]')).some((x) => x.textContent === '第二个标签页能看到我')`, 10000) && (await up2(`document.querySelectorAll('[data-part=item]').length === ${n2 + 1}`, 4000)) && (await until(`${qa('[data-part=item]')}.length === ${n1 + 1}`, 4000)), `${n1} ${n2}`);
check('and it shows the pulsing dot while the answer runs', await up2(`Array.from(document.querySelectorAll('[data-part=item]')).some((r) => r.querySelector('[data-part=item-title]').textContent === '第二个标签页能看到我' && r.querySelector('[data-part=dot]'))`, 8000));
await b2.ev(`(() => { const r = Array.from(document.querySelectorAll('[data-part=item]')).find((r) => r.querySelector('[data-part=item-title]').textContent === '第二个标签页能看到我'); r.click(); return true; })()`);
check('opening it there follows the running answer (a 停止 button, the answer streaming)', await up2(`document.querySelectorAll('[data-role=assistant].streaming').length === 1 && document.querySelector('[data-act=send]').dataset.mode === 'stop'`, 10000));
await hook('ms=2');
check('the other tab sees the answer finish', await up2(`document.querySelectorAll('[data-role=assistant]').length === 1 && document.querySelector('[data-role=assistant]').dataset.status === 'done' && document.querySelector('[data-act=send]').dataset.mode === 'send'`, 30000));
check('and this tab finishes too', await waitDone(1, 30000));
check('and it is at the top of the list, under 今天, with no dot once the answer is over', await until(`${qa('[data-part=item-title]')}[0].textContent === '第二个标签页能看到我' && !${qa('[data-part=item]')}[0].querySelector('[data-part=dot]') && ${q('[data-part=group]')}.textContent === '今天'`, 6000));
await openConv('第二个标签页能看到我');
const cidN = await ev(`${ST}.convId`);
await until(`${qa('[data-role=assistant]')}.length === 1 && ${q('[data-role=assistant]')}.dataset.status === 'done'`, 6000);
// a rename made in the other tab reaches this one (list and head)
await b2.ev(`fetch('/api/chat/conversations/${cidN}', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '被另一个标签页改名' }) }).then(() => true)`);
check('a rename in the other tab shows here (list and head)', await until(`(${q('[data-part=title]')} || {}).textContent === '被另一个标签页改名'`, 8000) && (await until(`${qa('[data-part=item-title]')}.some((x) => x.textContent === '被另一个标签页改名')`, 8000)), JSON.stringify([await text('[data-part=title]'), await titles()]));
// a message deleted in the other tab: the thread is drawn again, where it was read
await b2.ev(`fetch('/api/chat/conversations/${cidN}').then((r) => r.json()).then((c) => fetch('/api/chat/conversations/${cidN}/messages/' + c.messages[0].id, { method: 'DELETE' })).then(() => true)`);
check('a message deleted in the other tab: this tab reads the conversation again and the thread follows (no message left)', await until(`${qa('[data-role=user]')}.length === 0 && ${qa('[data-role=assistant]')}.length === 0 && !!${q('[data-part=empty]')}`, 8000));
// an answer made in the other tab, in the conversation this tab has open: this tab reads the conversation, follows the running answer and shows it to its end
await hook('slow=100');
await b2.ev(`(() => { const x = document.querySelector('[data-part=box]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(x, '再问一句'); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await up2(`!document.querySelector('[data-act=send]').disabled`, 6000);
await b2.ev(`document.querySelector('[data-act=send]').click(); true`);
check('a message sent in the other tab to this conversation shows here, and this tab follows its running answer', await until(`${qa('[data-role=user]')}.length === 1 && ${q('[data-part=utext]')}.textContent === '再问一句' && ${qa('[data-role=assistant].streaming')}.length === 1 && ${ST}.streaming.includes(${js(cidN)}) && ${q('[data-act=send]')}.dataset.mode === 'stop'`, 20000));
await hook('ms=2');
check('and shows it to its end (done, the button is 发送 again)', await until(`${qa('[data-role=assistant]')}.length === 1 && ${q('[data-role=assistant]')}.dataset.status === 'done' && ${ST}.streaming.length === 0 && ${q('[data-act=send]')}.dataset.mode === 'send'`, 30000));
// the open conversation deleted in the other tab
const tPreDel = (await toastNow()).id;
await b2.ev(`fetch('/api/chat/conversations/${cidN}', { method: 'DELETE' }).then(() => true)`);
const tDel = (await toastNow()).id;
check('the open conversation deleted in the other tab: 这个对话已被删除, a new conversation, gone from the list', await until(`(${q('[data-part=title]')} || {}).textContent === '新对话' && !${rowOf('被另一个标签页改名')} && sessionStorage.getItem('cg-chat:open') === ''`, 8000) && (await toastAfter(tDel - 1)).msg.length > 0, await text('[data-part=title]'));
check('that toast said so', await until(`window.__toastLog.some((t) => t.id > ${tPreDel} && (t.msg === '这个对话已被删除' || t.msg === '已删除'))`, 2000));
const b2errs = b2.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
await b2.close();
check('no page errors in the second tab', b2errs.length === 0, b2errs.join(' | '));
// a conversation that is deleted while another is open does not disturb the open one
await server('/mock/chatstate?reset=1');
await reload();
await openConv('猫为什么喜欢纸箱');
const before = await ev(`${ST}.conv.id`);
await fetch(`${BASE}/api/chat/conversations/c_seed00000002`, { method: 'DELETE' });
check('another conversation deleted elsewhere: the list follows, the open one stays', await until(`!${rowOf('写一首关于秋天的诗')}`, 6000) && (await ev(`${ST}.conv.id`)) === before && (await text('[data-part=title]')) === '猫为什么喜欢纸箱');

// ====================================================================================================================
// 14: the thread follows the stream, 「↓ 最新」 (old section 13)
// ====================================================================================================================
await hook('long=1&slow=6');
await openConv('猫为什么喜欢纸箱');
await setVal('[data-part=box]', '很长的回答');
await pressSend();
await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 600`, 30000);
const gapNow = () => ev(`(() => { const t = ${q('[data-part=thread]')}; return { gap: t.scrollHeight - t.scrollTop - t.clientHeight, over: t.scrollHeight > t.clientHeight, latest: ${q('[data-act=latest]')}.hidden, top: t.scrollTop }; })()`);
// the thread catches up one frame after the text grew: wait for the gap to close
const gapIs = async (ok, ms = 6000) => { let g = null; const end = Date.now() + ms; for (;;) { g = await gapNow(); if (ok(g)) return g; if (Date.now() > end) return { ...g, timeout: true }; await sleep(100); } };
const sc1 = await gapIs((g) => g.over && g.gap < 60 && g.latest === true);
check('at the bottom the thread follows the newest text; no 「↓ 最新」', sc1.over && sc1.gap < 60 && sc1.latest === true && !sc1.timeout, JSON.stringify(sc1));
const len1 = await ev(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length`);
await ev(`${q('[data-part=thread]')}.scrollTop = 0; true`);
const sc2 = await gapIs((g) => g.latest === false);
check('scrolled up: 「↓ 最新」 shows', sc2.latest === false && sc2.top < 80 && (await text('[data-act=latest]')) === '↓ 最新', JSON.stringify(sc2));
await until(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > ${len1 + 150}`, 30000);
const sc2b = await gapNow();
check('the text kept coming and the thread stayed where it was (the scroll upwards stopped the following)', sc2b.top < 80 && sc2b.gap > 300 && sc2b.latest === false, JSON.stringify(sc2b));
await click('[data-act=latest]');
const sc3 = await gapIs((g) => g.gap < 60 && g.latest === true);
check('「↓ 最新」 jumps to the end and follows again', sc3.gap < 60 && sc3.latest === true && !sc3.timeout, JSON.stringify(sc3));
await ev(`${q('[data-part=thread]')}.scrollTop = 0; true`);
await gapIs((g) => g.latest === false);
await click('[data-act=send]');
check('stopping the answer takes 「↓ 最新」 away (nothing runs any more)', await until(`${qa('[data-role=assistant]')}.pop().dataset.status === 'stopped' && ${q('[data-act=latest]')}.hidden`, 10000));
await hook('long=0&ms=2');

// ====================================================================================================================
// 15: an answer the check drives (window.__live): the first event, reasoning and text taking turns, the timer, one redraw per frame, the end
// ====================================================================================================================
const LIVE = (n) => `c_live0000000${n}`;
const liveV = (o) => V({ status: 'streaming', gen: 'g_live1', started: NOW0 - 2000, ended: null, first_token_ms: null, finish: null, usage: null, speed: null, ...o });
const liveConv = (n, msgs) => ({ v: 1, id: LIVE(n), title: `驱动的对话 ${n}`, created: NOW0 - 5000, updated: NOW0, plugin: 'llama-chat', system: '', params: { custom: false }, thinking: true, messages: msgs });
const liveU = (id, t) => ({ id, role: 'user', at: NOW0 - 4000, text: t, images: [], edited: null });
const liveA = (id, variant) => ({ id, role: 'assistant', at: NOW0 - 3900, active: 0, variants: [variant] });
const stubs = (list) => ev(`window.__stub.push(...${JSON.stringify(list)}); true`);
const openLive = (n) => ev(`${CTL}.openConversation(${js(LIVE(n))}, { force: true }).then(() => true)`);
const liveEmit = (i, name, data) => ev(`window.__live[${i}].emit(${js(name)}, ${js(data)}); true`);
await server('/mock/chatstate?reset=1');
await reload();
await ev(`(() => { window.__skew = 0; const real = Date.now.bind(Date); Date.now = () => real() + window.__skew; return true; })()`);
await stubs([
  { re: `^GET /api/chat/conversations/${LIVE(1)}$`, json: liveConv(1, [liveU('m_lu1', '讲个故事'), liveA('m_la1', liveV({}))]) },
]);
await ev(`window.__stub.push({ re: '^GET /api/chat/gens/g_live1$', sse: true, once: true, open: (l) => l.emit('sync', { gen: 'g_live1', content: '', reasoning: '先想想' }) }); true`);
await openLive(1);
check('a conversation whose answer runs on the panel is followed when it is opened: one request for the gen, the button reads 停止, no send', await until(`window.__live.length === 1 && ${ST}.streaming.includes(${js(LIVE(1))}) && ${q('[data-act=send]')}.dataset.mode === 'stop'`, 8000) && (await reqs(/GET \/api\/chat\/gens\/g_live1$/)).length === 1 && (await reqs(/POST \/api\/chat\/send/)).length === 0);
check('the first event (sync) brings what the answer has: only reasoning, so it is thinking: 「正在思考…（N 秒）」 and the last line beside it, no text yet', await until(`/^正在思考…（\\d+ 秒）$/.test((${q('[data-role=assistant] [data-part=think-title]')} || {}).textContent) && ${q('[data-role=assistant] [data-part=think-last]')}.textContent === '先想想' && ${q('[data-role=assistant] [data-part=body]')}.textContent === ''`, 6000), await ev(`${q('[data-role=assistant]')}.outerHTML.slice(0, 300)`));
await liveEmit(0, 'delta', { gen: 'g_live1', r: '\n再想想' });
check('more reasoning: the last line follows', await until(`${q('[data-role=assistant] [data-part=think-last]')}.textContent === '再想想'`, 4000));
await ev(`window.__skew = 3000; true`);
check('the seconds are counted by the page\'s timer (every 500 ms), also when nothing arrives: 3 seconds later it says so', await until(`/^正在思考…（[34] 秒）$/.test(${q('[data-role=assistant] [data-part=think-title]')}.textContent)`, 4000), await text('[data-part=think-title]'));
await liveEmit(0, 'delta', { gen: 'g_live1', c: '正文一' });
check('the first text ends the thinking: 「思考了 N 秒」, the text is drawn, the last line is gone', await until(`/^思考了 [3-4] 秒$/.test(${q('[data-role=assistant] [data-part=think-title]')}.textContent) && ${q('[data-role=assistant] [data-part=body]')}.textContent === '正文一' && ${q('[data-role=assistant] [data-part=think-last]')}.textContent === ''`, 4000), await text('[data-part=think-title]'));
await liveEmit(0, 'delta', { gen: 'g_live1', r: '又想了一下' });
await liveEmit(0, 'delta', { gen: 'g_live1', c: '正文二' });
check('reasoning and text take turns: the text goes on, the title stays 思考了, the reasoning is in its box', await until(`${q('[data-role=assistant] [data-part=body]')}.textContent === '正文一正文二' && /^思考了 /.test(${q('[data-role=assistant] [data-part=think-title]')}.textContent)`, 4000));
await click('[data-role=assistant] [data-part=think] > summary');
check('opening the thinking block of the running answer shows all the reasoning, in the order it came', await until(`${q('[data-role=assistant] [data-part=think-body]')}.textContent.replace(/\\s+/g, '') === '先想想再想想又想了一下'`, 4000), await text('[data-part=think-body]'));
await liveEmit(0, 'delta', { gen: 'g_live1', r: '，还有一点' });
check('and the open block grows with the reasoning that arrives while it is open', await until(`${q('[data-role=assistant] [data-part=think-body]')}.textContent.endsWith('，还有一点')`, 4000));
// 40 pieces in one go: one redraw of that answer, and only of that one
await ev(`(() => { const c = ${CTL}; const orig = c.views.get.bind(c.views); window.__vget = 0; c.views.get = (k) => { if (k === 'm_la1') window.__vget += 1; return orig(k); }; return true; })()`);
await ev(`(() => { const l = window.__live[0]; for (let i = 0; i < 40; i++) l.emit('delta', { gen: 'g_live1', c: ' x' + i }); return true; })()`);
check('40 pieces that arrive together are drawn at once (a single redraw of that answer, in one frame) and none is lost', await until(`${q('[data-role=assistant] [data-part=body]')}.textContent.endsWith(' x39')`, 4000) && (await ev(`window.__vget`)) === 1, String(await ev(`window.__vget`)));
// sync again: what the panel says replaces what the page holds
await liveEmit(0, 'sync', { gen: 'g_live1', content: '整段重写', reasoning: '新的想法' });
check('a sync that comes again (a reconnection) puts the panel\'s text in place of the page\'s', await until(`${q('[data-role=assistant] [data-part=body]')}.textContent === '整段重写'`, 4000));
// the end: the final message with its usage and speed
const finalA = liveA('m_la1', liveV({ content: '整段重写，到此为止。', reasoning: '新的想法', status: 'done', gen: null, ended: NOW0, first_token_ms: 400, reasoning_ms: 4000, finish: 'stop', usage: { prompt_tokens: 1000, completion_tokens: 200 }, speed: { prompt: 900, predicted: 30.4 } }));
await liveEmit(0, 'done', { gen: 'g_live1', message: finalA });
check('done: the final message is in, the status is done, the caret is gone, the thinking line reads what the panel measured (思考了 4 秒)', await until(`${q('[data-role=assistant]')}.dataset.status === 'done' && !${q('[data-role=assistant]')}.classList.contains('streaming') && ${q('[data-role=assistant] [data-part=think-title]')}.textContent === '思考了 4 秒' && ${q('[data-role=assistant] [data-part=body]')}.textContent === '整段重写，到此为止。'`, 6000));
check('the line under it: model · speed · length (fake-model · 30 tok/s · 10 字), its title the details (tokens 1000 + 200)', await until(`${q('[data-role=assistant] [data-part=facts]')}.textContent === 'fake-model · 30 tok/s · 10 字'`, 4000) && (await ev(`${q('[data-role=assistant] [data-part=facts]')}.title`)).includes('词元：提示 1000 + 回答 200') && (await ev(`${q('[data-role=assistant] [data-part=facts]')}.title`)).includes('生成：30 tok/s'));
check('the header counts the context of that round (上下文 1.2k / 32k), the button is 发送 again, nothing streams', await until(`(${q('[data-part=ctx]')} || {}).textContent === '上下文 1.2k / 32k' && ${q('[data-act=send]')}.dataset.mode === 'send' && ${ST}.streaming.length === 0`, 4000));
await ev(`window.__live[0].end(); window.__skew = 0; true`);

// a stream that is cut: the page asks for it again (after a second) and goes on
await stubs([{ re: `^GET /api/chat/conversations/${LIVE(2)}$`, json: liveConv(2, [liveU('m_lu1', '再讲一个'), liveA('m_la1', liveV({ gen: 'g_live2' }))]) }]);
await ev(`window.__stub.push({ re: '^GET /api/chat/gens/g_live2$', sse: true, once: true, open: (l) => l.emit('sync', { gen: 'g_live2', content: '前半', reasoning: '' }) }); true`);
await openLive(2);
await until(`window.__live.length === 2 && ${q('[data-role=assistant] [data-part=body]')}.textContent === '前半'`, 6000);
const tCut = (await toastNow()).id;
await ev(`window.__stub.push({ re: '^GET /api/chat/gens/g_live2$', sse: true, once: true, open: (l) => l.emit('sync', { gen: 'g_live2', content: '前半后半', reasoning: '' }) }); window.__live[1].end(); true`);
check('a stream that ends without done or error is opened again after a moment (GET of the same gen), the answer shows what the second one says, no error', await until(`window.__live.length === 3 && ${q('[data-role=assistant] [data-part=body]')}.textContent === '前半后半'`, 15000) && (await reqs(/GET \/api\/chat\/gens\/g_live2$/)).length === 2 && (await toastNow()).id === tCut && (await lastStatus()) === 'streaming');
await liveEmit(2, 'done', { gen: 'g_live2', message: liveA('m_la1', liveV({ content: '前半后半，完。', status: 'done', gen: null, ended: NOW0, usage: { prompt_tokens: 10, completion_tokens: 5 }, speed: null, finish: 'stop' })) });
check('and it ends as any answer does', await until(`${q('[data-role=assistant]')}.dataset.status === 'done' && ${ST}.streaming.length === 0`, 4000));
await ev(`window.__live[2].end(); true`);

// an error event: the answer is the one the panel sends, with its error text
await stubs([{ re: `^GET /api/chat/conversations/${LIVE(3)}$`, json: liveConv(3, [liveU('m_lu1', '会出错'), liveA('m_la1', liveV({ gen: 'g_live3', content: '开头' }))]) }]);
await ev(`window.__stub.push({ re: '^GET /api/chat/gens/g_live3$', sse: true, once: true, open: (l) => l.emit('sync', { gen: 'g_live3', content: '开头', reasoning: '' }) }); true`);
await openLive(3);
await until(`window.__live.length === 4 && ${q('[data-role=assistant] [data-part=body]')}.textContent === '开头'`, 6000);
await liveEmit(3, 'error', { gen: 'g_live3', error: '模型服务出错了（测试）', message: liveA('m_la1', liveV({ content: '开头', status: 'error', gen: null, error: '模型服务出错了（测试）', ended: NOW0, finish: null })) });
check('an error event with the answer: the text stays, the note 「出错了：…」 names the error, the button is 发送', await until(`${q('[data-role=assistant]')}.dataset.status === 'error' && ${q('[data-note=error] span')}.textContent === '出错了：模型服务出错了（测试）' && ${q('[data-role=assistant] [data-part=body]')}.textContent === '开头' && ${q('[data-act=send]')}.dataset.mode === 'send'`, 4000));
await ev(`window.__live[3].end(); true`);

// the gen is gone (404): the conversation is read again and shows how the answer ended
const doneA = liveA('m_la1', liveV({ content: '最终的回答', status: 'done', gen: null, ended: NOW0, usage: { prompt_tokens: 10, completion_tokens: 5 }, finish: 'stop' }));
await ev(`window.__stub.push({ re: '^GET /api/chat/conversations/${LIVE(4)}$', json: (() => { let n = 0; const first = ${JSON.stringify(liveConv(4, [liveU('m_lu1', '走了的回答'), liveA('m_la1', liveV({ gen: 'g_live4' }))]))}; const last = ${JSON.stringify(liveConv(4, [liveU('m_lu1', '走了的回答'), doneA]))}; return () => (++n === 1 ? first : last); })() }, { re: '^GET /api/chat/gens/g_live4$', status: 404, json: { error: '这个回答已经结束了' } }); true`);
const tGone = (await toastNow()).id;
await openLive(4);
check('a gen that is gone (404 on the follow): the conversation is read again (twice in all), the answer is as the panel has it, no error toast, nothing keeps being asked', await until(`${q('[data-role=assistant]')}.dataset.status === 'done' && ${q('[data-role=assistant] [data-part=body]')}.textContent === '最终的回答' && ${ST}.streaming.length === 0 && ${q('[data-act=send]')}.dataset.mode === 'send'`, 8000)
  && (await reqs(new RegExp(`GET /api/chat/conversations/${LIVE(4)}$`))).length === 2 && (await reqs(/GET \/api\/chat\/gens\/g_live4$/)).length === 1 && (await toastNow()).id === tGone);

// ====================================================================================================================
// 16: a send that is cut, the box meanwhile, the pictures of the composer, the first message of a conversation
// ====================================================================================================================
const sentU = liveU('m_lu2', '这句会发出去');
const storedBroken = liveConv(5, [liveU('m_lu1', '前一句'), liveA('m_la1', liveV({ gen: null, content: '前一句的回答', status: 'done', ended: NOW0, usage: { prompt_tokens: 10, completion_tokens: 5 }, finish: 'stop' })), sentU,
  liveA('m_la2', liveV({ gen: null, content: '半句', status: 'error', error: '和面板的连接断开了，回答不完整', ended: NOW0, finish: null }))]);
const stored5 = liveConv(5, storedBroken.messages.slice(0, 2));
await ev(`window.__conv5 = ${JSON.stringify(stored5)}; window.__stub.push({ re: '^GET /api/chat/conversations/${LIVE(5)}$', json: () => window.__conv5 }); true`);
await openLive(5);
await until(`${ST}.convId === ${js(LIVE(5))} && ${qa('[data-role=assistant]')}.length === 1`, 6000);
// the stream of the send begins and ends without a gen: it cannot be followed
const startEv = { conversation: { id: LIVE(5), title: '驱动的对话 5', created: NOW0 - 5000, updated: NOW0, plugin: 'llama-chat', model: null, count: 4, preview: '', gen: 'g_x' }, user: sentU, message: liveA('m_la2', liveV({ gen: 'g_x' })), variant: 0 };
await ev(`window.__stub.push({ re: '^POST /api/chat/send$', sse: true, once: true, open: (l) => { l.emit('start', ${JSON.stringify(startEv)}); l.emit('delta', { c: '半句' }); setTimeout(() => l.end(), 50); } }); true`);
await setVal('[data-part=box]', '这句会发出去');
await ev(`window.__hold = '^POST /api/chat/send$'; true`);
await pressSend();
await until(`window.__held.length === 1`, 15000);
await setVal('[data-part=box]', '这句会发出去，还在写');
await ev(`window.__conv5 = ${JSON.stringify(storedBroken)}; true`);
const tBrk = (await toastNow()).id;
await ev(`window.__release(); true`);
const tBrkA = await toastAfter(tBrk, 15000);
check('a stream that ends at once, without a gen: the answer is an error with the text so far, the panel is asked what it has, the error is told, the button is 发送',
  tBrkA.type === 'error' && tBrkA.msg === '和面板的连接断开了，回答不完整' && await until(`${qa('[data-role=assistant]')}.length === 2 && ${qa('[data-role=assistant]')}.pop().dataset.status === 'error' && ${qa('[data-role=assistant]')}.pop().textContent.includes('半句') && ${ST}.streaming.length === 0 && ${ST}.sending === false && ${q('[data-act=send]')}.dataset.mode === 'send'`, 8000), JSON.stringify(tBrkA));
check('the box was typed in while the request was away: the text typed since stays (the message that went out is not the one in the box), and the draft of that conversation is kept', (await ev(`${q('[data-part=box]')}.value`)) === '这句会发出去，还在写');
await setVal('[data-part=box]', '');

// the pictures of the composer: what the state says decides whether 发送 can be pressed (the picture part itself is another batch)
const pic = (o) => ({ id: 1, name: 'a.png', lib: 'uploads/a.png', mtime: 1, url: '', uploading: false, ...o });
const setPics = (list) => ev(`${CTL}.store.setState({ attach: ${JSON.stringify(list)} }); true`);
await setVal('[data-part=box]', '带图的消息');
await setPics([pic({ uploading: true, lib: '' })]);
check('a picture that is still uploading: 发送 is off (the text is there)', await until(`${q('[data-act=send]')}.disabled`, 3000) && (await ev(`${CTL}.canSendNow().why`)) === 'uploading');
await setPics([pic({})]);
check('the picture is up: 发送 can be pressed', await until(`!${q('[data-act=send]')}.disabled`, 3000));
await ev(`(() => { const c = ${ST}.caps; ${CTL}.store.setState({ caps: { ...c, data: { ...c.data, vision: false } } }); return true; })()`);
check('the model cannot see: with a picture in the composer 发送 is off (「no vision」)', await until(`${q('[data-act=send]')}.disabled`, 3000) && (await ev(`${CTL}.canSendNow().why`)) === 'no vision');
await setPics([]);
check('without the picture the same model can be written to', await until(`!${q('[data-act=send]')}.disabled`, 3000));
await setPics([]);
await setVal('[data-part=box]', '');
check('a picture alone is a message too (an empty box does not switch 发送 off)', await (async () => { await setPics([pic({})]); await ev(`(() => { const c = ${ST}.caps; ${CTL}.store.setState({ caps: { ...c, data: { ...c.data, vision: true } } }); return true; })()`); return until(`!${q('[data-act=send]')}.disabled`, 3000); })());
// a picture of the 素材库 goes with the message and leaves the composer, its object URL is let go
const blobUrl = await ev(`URL.createObjectURL(new Blob(['x'], { type: 'text/plain' }))`);
await setPics([pic({ url: blobUrl })]);
const startEv2 = { ...startEv, user: liveU('m_lu3', ''), message: liveA('m_la3', liveV({ gen: 'g_y' })) };
const finalSent = liveA('m_la3', liveV({ gen: null, content: '看到图了', status: 'done', ended: NOW0, usage: { prompt_tokens: 10, completion_tokens: 5 }, finish: 'stop' }));
await ev(`window.__stub.push({ re: '^POST /api/chat/send$', sse: true, once: true, open: (l) => { l.emit('start', ${JSON.stringify(startEv2)}); l.emit('done', { gen: 'g_y', message: ${JSON.stringify(finalSent)} }); } }); true`);
await pressSend();
check('the picture is sent as {lib}, and once the panel has taken the message it leaves the composer and its object URL is let go', await until(`${ST}.attach.length === 0 && ${ST}.streaming.length === 0`, 15000)
  && JSON.parse((await reqs(/POST \/api\/chat\/send/)).pop()[2]).images.map((i) => i.lib).join() === 'uploads/a.png' && await ev(`fetch(${js(blobUrl)}).then(() => false, () => true)`));
check('a picture that has no path in the 素材库 (no lib) is left out of the message and stays in the composer', await (async () => {
  await setVal('[data-part=box]', '又一条');
  await setPics([pic({ id: 2, lib: '', uploading: false, name: 'b.png' })]);
  await ev(`window.__stub.push({ re: '^POST /api/chat/send$', sse: true, once: true, open: (l) => { l.emit('start', ${JSON.stringify({ ...startEv2, user: liveU('m_lu4', '又一条'), message: liveA('m_la4', liveV({ gen: 'g_z' })) })}); l.emit('done', { gen: 'g_z', message: ${JSON.stringify(liveA('m_la4', liveV({ gen: null, status: 'done', content: '好', ended: NOW0, finish: 'stop' })))} }); } }); true`);
  await pressSend();
  await until(`${ST}.streaming.length === 0 && ${q('[data-part=box]')}.value === ''`, 15000);
  return (await ev(`${ST}.attach.length`)) === 1 && JSON.parse((await reqs(/POST \/api\/chat\/send/)).pop()[2]).images.length === 0;
})());
await setPics([]);

// the first message of a new conversation carries the system prompt and the parameters (the real mock keeps them)
await openDrawer();
await click('[data-act=new]');
await ev(`${CTL}.store.setState({ newSystem: '你是一只猫', newParams: { custom: true, temperature: 0.3 } }); true`);
await say('第一句');
const idNew = await ev(`${ST}.convId`);
const bodyNew = JSON.parse((await reqs(/POST \/api\/chat\/send/)).pop()[2]);
const convNew = await server(`/api/chat/conversations/${idNew}`);
check('the body has the system prompt and the parameters (as the form makes them: every input), and the build.js turned them into options', bodyNew.system === '你是一只猫' && bodyNew.params.custom === true && bodyNew.params.temperature === 0.3 && bodyNew.options.temperature === 0.3 && bodyNew.conversation === null, JSON.stringify(bodyNew));
check('the panel kept them with the conversation, and the request to the model had the temperature', convNew.system === '你是一只猫' && convNew.params.temperature === 0.3 && (await server('/mock/llm/last')).last.temperature === 0.3, JSON.stringify([convNew.system, convNew.params]));
await say('第二句');
const body2 = JSON.parse((await reqs(/POST \/api\/chat\/send/)).pop()[2]);
check('the second message of that conversation has neither (it keeps what it was made with); its options come from the parameters it has', !('system' in body2) && !('params' in body2) && body2.conversation === idNew, JSON.stringify(Object.keys(body2)));
await openDrawer();
await click('[data-act=new]');
check('新对话 puts the system prompt and the parameters of a new conversation back to nothing', await until(`${ST}.newSystem === '' && ${ST}.newParams === null`, 3000));
check('and values() is the form\'s defaults then (ctl.values(): custom off, the temperature 0.7)', await ev(`${CTL}.values().custom === false && ${CTL}.values().temperature === 0.7`));

// ====================================================================================================================
// 17: two answers at once, an answer while the reader is elsewhere (another conversation, 新对话, another page)
// ====================================================================================================================
await server('/mock/chatstate?reset=1');
await hook('reset=1&slow=100');
await reload();
await openConv('猫为什么喜欢纸箱');
await setVal('[data-part=box]', 'A问题');
await pressSend();
await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 0`, 30000);
const idA = await ev(`${ST}.convId`);
const lenLeft = await ev(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length`);
// to another conversation while it runs: the answer goes on in its own conversation
await openConv('写一首关于秋天的诗');
check('another conversation opened while an answer runs: it shows itself, the button is 发送 (the answer is of the other one), the other row has the dot', (await text('[data-part=title]')) === '写一首关于秋天的诗' && (await sendBtn()).text === '发送' && await until(`${qa('[data-part=item]')}.some((r) => r.querySelector('[data-part=dot]') && r.querySelector('[data-part=item-title]').textContent === '猫为什么喜欢纸箱')`, 4000));
await setVal('[data-part=box]', 'B问题');
await pressSend();
check('a second answer starts in this one: two answers at once (two streams, two dots, the answer drawn here is this one\'s)', await until(`${ST}.streaming.length === 2 && ${qa('[data-part=item]')}.filter((r) => r.querySelector('[data-part=dot]')).length === 2 && ${qa('[data-role=assistant].streaming')}.length === 1`, 20000));
const idB = await ev(`${ST}.convId`);
check('the box says 停止 here, and the thread has the question of B and not of A', (await sendBtn()).text === '停止' && (await ev(`${qa('[data-part=utext]')}.map((x) => x.textContent).join()`)).includes('B问题') && !(await ev(`${qa('[data-part=utext]')}.map((x) => x.textContent).join()`)).includes('A问题'));
// back to the first one: its answer has grown meanwhile and is read on
const readsA = (await reqs(new RegExp(`GET /api/chat/conversations/${idA}$`))).length;
await openConv('猫为什么喜欢纸箱');
check('back in the conversation that went on meanwhile: its answer is there with more text than when it was left, still running (a 停止 button), and the conversation was not read again', await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > ${lenLeft}`, 10000) && (await sendBtn()).text === '停止'
  && (await reqs(new RegExp(`GET /api/chat/conversations/${idA}$`))).length === readsA);
check('and it goes on growing here (drawn into the thread that was drawn again)', await (async () => { const n0 = await ev(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length`); return until(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > ${n0 + 20}`, 15000); })());
await hook('ms=2');
check('both answers end: nothing streams, no dot, A has its answer done with the facts line, no answer twice', await until(`${ST}.streaming.length === 0 && !${qa('[data-part=item]')}.some((r) => r.querySelector('[data-part=dot]'))`, 40000) && await waitDone(3, 40000) && (await asst()).pop().facts.includes('tok/s'), JSON.stringify(await asst()));
await openConv('写一首关于秋天的诗');
check('and B\'s answer, which ended while nobody looked at it, is complete when it is opened (read from the panel)', await until(`${qa('[data-role=assistant]')}.length === 2 && ${qa('[data-role=assistant]')}.every((a) => a.dataset.status === 'done') && ${qa('[data-part=utext]')}.pop().textContent === 'B问题'`, 8000));

// 新对话 between the click and the start: the answer belongs to the conversation it makes, which the reader has left
await hook('slow=100');
await openDrawer();
await click('[data-act=new]');
await setVal('[data-part=box]', 'C问题');
await ev(`window.__hold = '^POST /api/chat/send$'; true`);
await pressSend();
await until(`${ST}.sending === true && window.__held.length === 1`, 15000);
await openDrawer();
await click('[data-act=new]');
const nowNew = await ev(`${ST}.convId === '' && ${ST}.conv === null`);
await ev(`window.__release(); true`);
check('a new conversation is opened (新对话) between the click and the start: the page stays on the new one, empty; the answer is of the conversation the message made', await until(`${ST}.streaming.length === 1 && ${ST}.sending === false`, 20000) && nowNew && await ev(`${ST}.convId === '' && ${ST}.conv === null && !!${q('[data-part=empty]')} && ${qa('[data-role=user]')}.length === 0`));
check('the conversation it made is in the list with its dot; the box of the page that was left for is empty and ready (发送 stays off for lack of text)', await until(`${qa('[data-part=item]')}.some((r) => r.querySelector('[data-part=item-title]').textContent === 'C问题' && r.querySelector('[data-part=dot]'))`, 8000) && (await ev(`${q('[data-part=box]')}.value`)) === '' && (await sendBtn()).dis === true && (await sendBtn()).text === '发送');
await openConv('C问题');
check('opening it shows the running answer, with its question (the stream was kept for it)', await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-part=utext]')}.textContent === 'C问题' && ${q('[data-act=send]')}.dataset.mode === 'stop'`, 10000));
await hook('ms=2');
check('and it ends there', await waitDone(1, 40000));

// the reader goes to another page of 创作, then to another tab, and comes back: the answer went on and the thread is current
await hook('slow=100');
await openConv('猫为什么喜欢纸箱');
await setVal('[data-part=box]', 'D问题');
await pressSend();
await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 0`, 30000);
const lenD0 = await ev(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length`);
const contentLen = () => ev(`(() => { const m = ${ST}.conv.messages[${ST}.conv.messages.length - 1]; return m.variants[m.active].content.length; })()`);
const c0 = await contentLen();
await ev(`location.hash = '#plugins'; true`);
await until(`${q(PAGE)}.hidden`, 4000);
check('on another page of 创作 the answer goes on being read (the conversation of the controller grows), nothing else is asked', await until(`${ST}.streaming.length === 1`, 2000) && await untilNode(async () => (await contentLen()) > c0 + 20, 30000) && (await reqs(/GET \/api\/chat\/gens\//)).length === 0);
await ev(`location.hash = '#dashboard'; true`);
await until(`document.getElementById('tab-create').hidden`, 3000);
const c1 = await contentLen();
check('and in another tab too', await untilNode(async () => (await contentLen()) > c1 + 20, 30000) && (await ev(`${ST}.streaming.length === 1`)));
await ev(`location.hash = '#create/llama-chat'; true`);
await until(`!${q(PAGE)}.hidden && !document.getElementById('tab-create').hidden`, 4000);
check('back: the answer on the page has what it had grown to meanwhile (more than when it was left), is still running, and goes on', await until(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > ${lenD0 + 20} && ${q('[data-act=send]')}.dataset.mode === 'stop'`, 10000) && await (async () => { const n0 = await ev(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length`); return until(`${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > ${n0 + 10}`, 15000); })());
await hook('ms=2');
check('and it ends', await waitDone(4, 40000));

// ====================================================================================================================
// 18: nothing polls
// ====================================================================================================================
// the reads that the end of the last answer makes (its `chat` event, 200 ms debounce, then the requests) come late on a slow page: let them end first
const chatReqs = () => ev(`window.__reqs.filter((r) => /\\/api\\/(chat|plugins)/.test(r[0])).length`);
for (let n = await chatReqs(), i = 0; i < 10; i++) { await sleep(1200); const m = await chatReqs(); if (m === n) break; n = m; }
const idle0 = await ev(`window.__reqs.length`);
await sleep(3500);
const idle = await ev(`window.__reqs.slice(${idle0}).filter((r) => /\\/api\\/(chat|plugins)/.test(r[0])).map((r) => r[1] + ' ' + r[0])`);
check('at rest the page asks for nothing: no polling (the events say what changed)', idle.length === 0, idle.join(' | '));

// ====================================================================================================================
// 19: the login goes away (logging out, or a login that ran out): the streams stop and the timers go
// ====================================================================================================================
await server('/mock/chatstate?reset=1');
await hook('reset=1&slow=100');
await reload();
await openConv('猫为什么喜欢纸箱');
await setVal('[data-part=box]', '登出的时候还在回答');
await pressSend();
await until(`${qa('[data-role=assistant].streaming')}.length === 1 && ${q('[data-role=assistant].streaming [data-part=body]')}.textContent.length > 0`, 30000);
const ivCount = (ms) => ev(`Object.values(window.__iv).filter((m) => m === ${ms}).length`);
const iv500 = await ivCount(500);
const iv30 = await ivCount(30000);
check('while the page is on, its timers are there: the 500 ms one of the thinking line (the controller\'s) and the 30 s one of the page that looks at the machine again', iv500 >= 1 && iv30 >= 1, JSON.stringify([iv500, iv30]));
await ev(`window.__cg.store.setState({ auth: 'login' }); true`);
check('the login form is shown: the page is gone with its controller, its 500 ms timer is cleared (and the 30 s one of the page), the stream is let go', await until(`!${CTL} && document.getElementById('login-form')`, 6000) && (await ivCount(500)) === 0 && (await ivCount(30000)) < iv30);
const nAfter = await ev(`window.__reqs.length`);
await sleep(1500);
check('nothing is asked for any more after that (no timer, no list reload, no follow)', (await ev(`window.__reqs.slice(${nAfter}).filter((r) => /\\/api\\/chat/.test(r[0])).length`)) === 0);
await hook('reset=1&ms=2');
await reload();

// ====================================================================================================================
// 20: an answer with a list line that starts with a tab (the old Markdown renderer threw for it: the message was not drawn)
// ====================================================================================================================
{
  const errs0 = b.errors.length;
  const TABLIST = '回答如下：\n\n\t- 第一项\n\t- 第二项\n\n完。';
  const tabConv = { ...FAKE, messages: [{ id: 'm_tu1', role: 'user', at: NOW0 - 90000, text: '列出来', images: [], edited: null }, { id: 'm_ta1', role: 'assistant', at: NOW0 - 89000, active: 0, variants: [V({ content: TABLIST })] }] };
  await ev(`window.__stub.unshift({ re: '^GET /api/chat/conversations/c_fake00000001$', json: ${js(tabConv)} }); ${CTL}.openConversation('c_fake00000001', { force: true }); true`);
  const drawnTab = await until(`${qa('[data-role=assistant] [data-part=body] ul > li')}.length === 2`, 6000);
  const bodyTab = q('[data-role=assistant] [data-part=body]');
  check('an answer with list lines that start with a tab is drawn: the list is in the message (ul > li), the text around it too',
    drawnTab && (await ev(`Array.from(${bodyTab}.querySelectorAll('ul > li')).map((e) => e.textContent).join() === '第一项,第二项' && ${bodyTab}.textContent.includes('回答如下') && ${bodyTab}.textContent.includes('完。')`)));
  check('and the page reports no error for it', b.errors.length === errs0, b.errors.slice(errs0).join(' | '));
  await ev(`window.__stub.shift(); true`);
}

// ---------- the end ----------
await server('/mock/chatstate?reset=1');
await hook('reset=1&ms=2');
await shot(join(out, `final-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
