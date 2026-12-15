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
// that has not moved over (it says so and sends nothing).
// NOT here (the batch after this one): sending, the stream of an answer and 停止 (cdp_chat_a.mjs sections 3 to 6, the reload that follows
// a running answer, the thinking level that a send carries, Enter that sends, the thread that follows the stream, a second tab that follows
// a running answer); the messages' actions, the pictures, the system prompt, the presets and the parameters.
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
const NOT_MOVED = '这一部分还没有迁移';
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
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? { id: t.id, msg: t.msg, type: t.type } : { id: 0, msg: '', type: '' }; })()`);
/** Wait for a toast newer than `before` (its id) and return it. */
async function toastAfter(before, ms = 4000) {
  await until(`(${CG}.toast ? ${CG}.toast.id : 0) > ${before}`, ms);
  return toastNow();
}
const noMove = async (what, act) => {
  const t0 = (await toastNow()).id;
  const n0 = (await reqs(/(POST \/api\/chat\/send|\/export)/)).length;
  await act();
  const t = await toastAfter(t0);
  check(`${what}: it says the part has not moved over, and sends nothing`, t.msg === NOT_MOVED && t.type === 'info' && (await reqs(/(POST \/api\/chat\/send|\/export)/)).length === n0, JSON.stringify(t));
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
  source: `(() => { window.__stub = [{ re: '^GET /api/chat/conversations/c_fake00000001$', json: ${JSON.stringify(FAKE)} }]; window.__hold = null; window.__held = [];
  try { window.__hold = sessionStorage.getItem('cg-hold') || null; } catch (e) {}
  window.__release = () => { window.__hold = null; window.__held.splice(0).forEach((r) => r()); };
  const f = window.fetch;
  window.fetch = (u, o) => {
    const method = (o && o.method) || 'GET'; const k = method + ' ' + String(u);
    const st = window.__stub.find((x) => new RegExp(x.re).test(k));
    if (st) { if (window.__reqs) window.__reqs.push([String(u), method, o && typeof o.body === 'string' ? o.body : null]); const body = typeof st.json === 'function' ? st.json(String(u), o) : st.json; return new Promise((r) => setTimeout(r, st.delay || 0)).then(() => new Response(JSON.stringify(body), { status: st.status || 200, headers: { 'Content-Type': 'application/json' } })); }
    if (window.__hold && new RegExp(window.__hold).test(k)) return new Promise((r) => window.__held.push(r)).then(() => f(u, o));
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
check('the list shows the seed conversations, grouped (今天 and 昨天)', t1.includes('猫为什么喜欢纸箱') && t1.includes('写一首关于秋天的诗')
  && (await ev(`${qa('[data-part=group]')}.map((g) => g.textContent).join()`)) === '今天,昨天', t1.join());
check('no conversation open: the empty state 「开始一个新对话」, head title 新对话', (await text('[data-part=empty] .chat-empty-title')) === '开始一个新对话' && (await text('[data-part=title]')) === '新对话');
check('the composer is ready (box enabled, send disabled while empty, no hint)', await ev(`!${q('[data-part=box]')}.disabled && ${q('[data-act=send]')}.disabled && ${q('[data-part=hint]')}.hidden`));
check('caps are read: the model line and the thinking switch', await until(`(${q('[data-part=model]')} || {}).textContent === 'qwen3-8b' && !!${q('[data-part=switch]')}`, 8000), await text('.chat-sub'));
check('the empty state has the place for the presets, empty (F3c)', await ev(`${q('[data-part=empty] [data-slot=chips]')}.children.length === 0 && getComputedStyle(${q('[data-part=empty] [data-slot=chips]')}).display === 'none'`));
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
check('the places of the message actions are there and empty (F3b): under a user message, in the footer of an answer', await ev(`${qa('[data-slot=user-actions]')}.length === 2 && ${qa('[data-slot=actions]')}.length === 2 && ${qa('[data-slot=user-actions], [data-slot=actions]')}.every((e) => e.children.length === 0 && getComputedStyle(e).display === 'none')`));
await noMove('a picture of a user message (the enlarged view)', () => click('[data-part=thumb]'));
check('the open conversation is remembered (sessionStorage and localStorage)', await ev(`sessionStorage.getItem('cg-chat:open') === 'c_seed00000001' && localStorage.getItem('cg-chat:last') === 'c_seed00000001'`));
await shot(join(out, `seed-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ====================================================================================================================
// 3: a new conversation, the box, the send button (the part of old section 3 that is not sending)
// ====================================================================================================================
await openDrawer();
await click('[data-act=new]');
check('新对话 clears the thread (empty state) and the head, and forgets the open one', await until(`(${q('[data-part=empty] .chat-empty-title')} || {}).textContent === '开始一个新对话'`, 4000) && (await text('[data-part=title]')) === '新对话' && (await ev(`sessionStorage.getItem('cg-chat:open')`)) === '' && (await ev(`localStorage.getItem('cg-chat:last')`)) === 'c_seed00000001'
  && !(await exists('[data-part=head] [data-act=rename]')) && !(await exists('[data-part=head-actions] [data-act=delete]')));
check('the head of a new conversation has no 导出 and no 删除 (only 系统提示词, 参数, API)', await ev(`${qa('[data-part=head-actions] button')}.map((x) => x.textContent).join()`) === '系统提示词,参数,API');
if (phone) check('on a phone the drawer closed with 新对话', !(await listOpen()));
await setVal('[data-part=box]', '帮我写一首关于纸箱的短诗');
check('the send button enables with text, and reads 发送', await until(`!${q('[data-act=send]')}.disabled`, 3000) && (await text('[data-act=send]')) === '发送' && (await ev(`${q('[data-act=send]')}.dataset.mode`)) === 'send');
await noMove('发送 (sending is the next batch)', () => click('[data-act=send]'));
check('the text stays in the box after that, nothing was sent', (await ev(`${q('[data-part=box]')}.value`)) === '帮我写一首关于纸箱的短诗' && (await ev(`${ST}.sending === false && ${ST}.streaming.length === 0`)));
await setVal('[data-part=box]', '');
check('an empty box disables the send button again', await until(`${q('[data-act=send]')}.disabled`, 3000));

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
check('the conversation on the panel has thinking false, the switch is off', (await server('/api/chat/conversations/c_seed00000001')).thinking === false && (await ev(`!${q('[data-part=switch]')}.checked`)));
await click('[data-part=switch]');
await until(`window.__reqs.filter((r) => r[1] === 'PATCH').length >= 2`, 4000);
check('and on again', (await server('/api/chat/conversations/c_seed00000001')).thinking === true && (await ev(`${q('[data-part=switch]')}.checked`)));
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
check('choosing 低 saves thinking:"low"', (await patches()).some((r) => r[2] === '{"thinking":"low"}') && (await ev(`${q('[data-part=level]')}.value`)) === 'low' && (await server('/api/chat/conversations/c_seed00000001')).thinking === 'low');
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
await until(`${q('[data-part=head] [data-part=rename]')}`, 3000);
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
await noMove('导出 of the row menu', () => click('[data-part=menu] [data-act=export]'));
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
// 8: Enter and Shift+Enter, the draft (old sections 11 and 12, without the send)
// ====================================================================================================================
const isCoarse = await coarse();
await ev(`${q('[data-part=box]')}.focus(); true`);
await setVal('[data-part=box]', '第一行');
const t8 = (await toastNow()).id;
await key('Enter', 8);
await sleep(300);
check('Shift+Enter is a new line and does nothing else (no note, no send)', ((await ev(`${q('[data-part=box]')}.value`)).includes('\n') || (await ev(`${q('[data-part=box]')}.value`)) === '第一行') && (await toastNow()).id === t8, JSON.stringify(await ev(`${q('[data-part=box]')}.value`)));
await setVal('[data-part=box]', '回车发送');
await ev(`${q('[data-part=box]')}.focus(); true`);
await key('Enter');
if (isCoarse) {
  await sleep(400);
  check('touch: Enter adds a line, the button sends', (await toastNow()).id === t8 && (await ev(`${q('[data-part=box]')}.value`)).includes('\n'), JSON.stringify(await ev(`${q('[data-part=box]')}.value`)));
} else {
  const tn = await toastAfter(t8);
  check('Enter would send: sending is the next batch, so it says so and sends nothing (the text stays)', tn.msg === NOT_MOVED && (await reqs(/POST \/api\/chat\/send/)).length === 0 && (await ev(`${q('[data-part=box]')}.value`)) === '回车发送', JSON.stringify(tn));
}
await setVal('[data-part=box]', '');
await setVal('[data-part=box]', '输入法中');
const t8b = (await toastNow()).id;
await ev(`(() => { const x = ${q('[data-part=box]')}; x.focus(); x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true })); return true; })()`);
await sleep(400);
check('Enter during IME composition does nothing', (await toastNow()).id === t8b && (await ev(`${q('[data-part=box]')}.value`)) === '输入法中');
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
await noMove('重试 of an error note (regenerate)', () => click('[data-note=error] [data-act=retry]'));
check('the user text keeps its line breaks (pre-wrap)', (await ev(`getComputedStyle(${q('[data-part=utext]')}).whiteSpace`)) === 'pre-wrap' && (await text('[data-part=utext]')) === '先说一句\n第二行');
await click('[data-role=assistant] [data-part=think] > summary');
check('opening a <think> block shows its reasoning', await until(`(${q('[data-part=think-body]')} || {}).textContent.includes('先想想')`, 3000));
const wide = await ev(`(() => { const t = ${q('[data-part=thread]')}; const code = ${q('code.md-code')}; const tw = ${q('.md-tablewrap')}; const d = document.documentElement; return { threadOver: t.scrollWidth - t.clientWidth, doc: d.scrollWidth - d.clientWidth, codeScrolls: code.scrollWidth > code.clientWidth, codeRight: code.getBoundingClientRect().right, tableScrolls: tw.scrollWidth > tw.clientWidth, tableRight: tw.getBoundingClientRect().right, vw: innerWidth, main: ${q(MAIN)}.getBoundingClientRect().right }; })()`);
check('long code and a wide table scroll inside their own box, the page does not', wide.codeScrolls && wide.threadOver <= 1 && wide.doc <= 1 && wide.codeRight <= wide.vw + 1 && wide.tableRight <= wide.vw + 1 && wide.main <= wide.vw + 1, JSON.stringify(wide));
const tok = await ev(`(() => { const p = ${q('.chat-md')}; return ['t-k', 't-s', 't-c', 't-n', 't-f', 't-t', 't-a'].map((c) => { const e = document.createElement('span'); e.className = c; p.appendChild(e); const col = getComputedStyle(e).color; e.remove(); return col; }); })()`);
check('every code token class has its own colour (7 distinct, none the body colour)', new Set(tok).size === 7, tok.join(' '));
// the answer that was running when the panel was last read: drawn as it was stored, nothing follows it in this batch
const live = await ev(`(() => { const a = ${qa('[data-role=assistant]')}[4]; return { status: a.dataset.status, cls: a.classList.contains('streaming'), body: a.querySelector('[data-part=body]').classList.contains('streaming'), think: a.querySelector('[data-part=think-title]').textContent, last: a.querySelector('[data-part=think-last]').textContent, hidden: a.querySelector('[data-part=think]').hidden, foot: !!a.querySelector('[data-part=foot]'), notes: a.querySelectorAll('[data-note]').length, caret: getComputedStyle(a.querySelector('[data-part=body]'), '::after').content }; })()`);
check('an answer stored as streaming is drawn as the old page first drew it: 正在思考…（N 秒） with the last line of the reasoning, the caret, no footer, no note', live.status === 'streaming' && live.cls && live.body && /^正在思考…（\d+ 秒）$/.test(live.think) && live.last === '最后一行想法' && !live.hidden && !live.foot && live.notes === 0 && live.caret !== 'none', JSON.stringify(live));
check('and nothing follows it (no request for the stream of that answer), the box is still a box', (await reqs(/GET \/api\/chat\/gens\//)).length === 0 && !(await ev(`${q('[data-act=send]')}.dataset.mode === 'stop'`)));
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
check('the header action row has 系统提示词, 参数, 导出, API and 删除 for an open conversation (the first three are parts that have not moved over)', phone || (await ev(`${qa('[data-part=head-actions] button')}.map((x) => x.textContent).join()`)) === '系统提示词,参数,导出,API,删除');
// the API button goes to the API tab
if (!phone) {
  await click('[data-part=head-actions] [data-act=api]');
  check('API goes to the API tab (the address too)', await until(`location.hash === '#api' && !document.getElementById('tab-api').hidden`, 3000));
  await ev(`location.hash = '#create/llama-chat'; true`);
  await until(`!document.getElementById('tab-create').hidden && !!${q(PAGE)} && !${q(PAGE)}.hidden`, 3000);
}

// ====================================================================================================================
// 11: the parts that have not moved over say so (and send nothing)
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
await noMove('图片 (F3c)', () => click('[data-act=pic-add]'));
await noMove('从素材库选 (F3c)', () => click('[data-act=pic-lib]'));
if (!phone) {
  await noMove('系统提示词 of the header (F3c)', () => click('[data-part=head-actions] [data-act=system]'));
  await noMove('参数 of the header (F3c)', () => click('[data-part=head-actions] [data-act=params]'));
  await noMove('导出 of the header (F3b)', () => click('[data-part=head-actions] [data-act=export]'));
} else {
  for (const [act, what] of [['system', '系统提示词 of the header\'s menu (F3c)'], ['params', '参数 of the header\'s menu (F3c)'], ['export', '导出 of the header\'s menu (F3b)']]) {
    await click('[data-act=head-menu]');
    await until(`document.querySelector('[data-part=menu]')`, 2000);
    await noMove(what, () => click(`[data-part=menu] [data-act=${act}]`));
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
// the 创作 sub-page of another plugin and back: not a placeholder in the chat page's place
await ev(`location.hash = '#create/moss-image'; true`);
await until(`${q(PAGE)}.hidden && !!document.querySelector('[data-part=page][data-plugin=moss-image]') && !document.querySelector('[data-part=page][data-plugin=moss-image]').hidden`, 3000);
check('the page of a plugin that is not a chat one stays the placeholder (not moved over), the chat page is hidden beside it', (await text('[data-part=page][data-plugin=moss-image]')).includes('这一页还没有迁移') && (await ev(`document.querySelectorAll('#create-pane-page > [data-part=page]').length`)) === 2);
await ev(`location.hash = '#create/llama-chat'; true`);
await until(`!${q(PAGE)}.hidden`, 3000);

// ====================================================================================================================
// 13: another tab: a new conversation, a rename, a message deleted, the open one deleted (old section 14, without the stream)
// ====================================================================================================================
const b2 = await browser(0, { width: 1200, height: 900, dpr: 1 });
const up2 = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { try { if (await b2.ev(`!!(${expr})`)) return true; } catch { /* loading */ } await sleep(200); } return false; };
await b2.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); } catch (e) {}` });
await b2.send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
await up2(`!!window.__cg && window.__cg.chat.controller('llama-chat') && window.__cg.chat.controller('llama-chat').store.getState().list.loaded`, 25000);
const n2 = await b2.ev(`document.querySelectorAll('[data-part=item]').length`);
const n1 = await ev(`${qa('[data-part=item]')}.length`);
// a conversation made in the other tab (through the API: sending from the page is the next batch)
await b2.ev(`fetch('/api/chat/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversation: null, text: '第二个标签页能看到我', images: [], plugin: 'llama-chat', machine: ${js(M1)}, options: {}, thinking: false }) }).then((r) => r.text()).then(() => true)`);
check('another tab sees the new conversation in its list through the chat event', await until(`${qa('[data-part=item-title]')}.some((x) => x.textContent === '第二个标签页能看到我')`, 8000) && (await ev(`${qa('[data-part=item]')}.length`)) === n1 + 1 && (await up2(`document.querySelectorAll('[data-part=item]').length === ${n2 + 1}`, 4000)), `${n1} ${n2}`);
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
// an answer in a conversation that this tab has open: it reads the new messages (the sync of old reloadOpen)
await b2.ev(`fetch('/api/chat/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversation: ${js(cidN)}, text: '再问一句', images: [], plugin: 'llama-chat', machine: ${js(M1)}, options: {}, thinking: false }) }).then((r) => r.text()).then(() => true)`);
check('a message sent in the other tab to this conversation shows here when it is over', await until(`${qa('[data-role=user]')}.length === 1 && ${q('[data-part=utext]')}.textContent === '再问一句' && ${qa('[data-role=assistant]')}.length === 1 && ${q('[data-role=assistant]')}.dataset.status === 'done'`, 15000));
// the open conversation deleted in the other tab
await b2.ev(`fetch('/api/chat/conversations/${cidN}', { method: 'DELETE' }).then(() => true)`);
const tDel = (await toastNow()).id;
check('the open conversation deleted in the other tab: 这个对话已被删除, a new conversation, gone from the list', await until(`(${q('[data-part=title]')} || {}).textContent === '新对话' && !${rowOf('被另一个标签页改名')} && sessionStorage.getItem('cg-chat:open') === ''`, 8000) && (await toastAfter(tDel - 1)).msg.length > 0, await text('[data-part=title]'));
check('that toast said so', await (async () => { const t = await ev(`(() => { const s = ${CG}.toast; return s ? s.msg : ''; })()`); return t === '这个对话已被删除' || t === '已删除'; })());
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
// 14: nothing polls
// ====================================================================================================================
await sleep(300);
const idle0 = await ev(`window.__reqs.length`);
await sleep(3500);
const idle = await ev(`window.__reqs.slice(${idle0}).filter((r) => /\\/api\\/(chat|plugins)/.test(r[0])).map((r) => r[1] + ' ' + r[0])`);
check('at rest the page asks for nothing: no polling (the events say what changed)', idle.length === 0, idle.join(' | '));

// ---------- the end ----------
await server('/mock/chatstate?reset=1');
await hook('reset=1&ms=2');
await shot(join(out, `final-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
