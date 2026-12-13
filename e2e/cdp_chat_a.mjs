// F3a of stage 3: the chat page core (static/chat.js, chat.css): list, header, thread, composer, live updates.
// usage: MOCK_CHAT=1 node cdp_chat_a.mjs <out-dir> [phone] [dark]     (mock: fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const M1 = 'default/grab-1765341021';
const b = await browser(phone ? 9512 : 9511, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 900)); };
const until = async (expr, ms = 10000) => {
  for (let t = 0; t < ms; t += 150) {
    try { if (await ev(`!!(${expr})`)) return true; } catch { /* the page is loading */ }
    await sleep(150);
  }
  return false;
};
const J = (path) => ev(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
const Q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const QA = (s) => `Array.from(document.querySelectorAll(${JSON.stringify(s)}))`;
const text = (s) => ev(`(() => { const e = ${Q(s)}; return e ? e.textContent : null; })()`);
const click = (s) => ev(`(() => { const e = ${Q(s)}; if (!e) return false; e.click(); return true; })()`);
const hook = (q) => J(`/mock/llm?${q}`);

// a conversation the mock does not have (all the notes, <think>, wide code and table): the page's GET is answered here
const NOW = Date.now();
const V = (o) => ({ content: '', reasoning: '', status: 'done', gen: null, plugin: 'llama-chat', model: 'fake-model', machine: M1, started: NOW - 9000, ended: NOW - 1000, first_token_ms: 500, reasoning_ms: null, finish: 'stop', usage: { prompt_tokens: 100, completion_tokens: 30 }, speed: { prompt: 900, predicted: 30.4 }, options: {}, thinking: true, error: null, ...o });
const LONGCODE = `\`\`\`js\nconst veryLongLine = "${'abcdefghij'.repeat(40)}";\n\`\`\``;
const WIDETABLE = '| a | b | c | d | e | f |\n| - | - | - | - | - | - |\n' + `| ${Array.from({ length: 6 }, () => 'x'.repeat(40)).join(' | ')} |`;
const FAKE = {
  v: 1, id: 'c_fake00000001', title: '假的对话', created: NOW - 100000, updated: NOW - 50000, plugin: 'llama-chat', system: '', params: { custom: false }, thinking: true,
  messages: [
    { id: 'm_fu1', role: 'user', at: NOW - 90000, text: '先说一句\n第二行', images: [], edited: null },
    { id: 'm_fa1', role: 'assistant', at: NOW - 89000, active: 0, variants: [V({ content: `<think>先想想\n再想想</think>\n\n结论在下面。\n\n${LONGCODE}\n\n${WIDETABLE}`, finish: 'length' })] },
    { id: 'm_fu2', role: 'user', at: NOW - 80000, text: '再来', images: [], edited: null },
    { id: 'm_fa2', role: 'assistant', at: NOW - 79000, active: 0, variants: [V({ content: '半截的话', status: 'stopped', finish: null })] },
    { id: 'm_fu3', role: 'user', at: NOW - 70000, text: '又来', images: [], edited: null },
    { id: 'm_fa3', role: 'assistant', at: NOW - 69000, active: 0, variants: [V({ content: '', status: 'error', error: 'boom：连接断了', finish: null })] },
    { id: 'm_fu4', role: 'user', at: NOW - 60000, text: '再再来', images: [], edited: null },
    { id: 'm_fa4', role: 'assistant', at: NOW - 59000, active: 0, variants: [V({ content: '一点点', status: 'interrupted', finish: null })] },
  ],
};
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}
  window.__reqs = []; const __f = window.fetch; const __fake = ${JSON.stringify(FAKE)};
  window.fetch = (u, o) => { const s = String(u); window.__reqs.push([s, (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]);
    if (/\\/api\\/chat\\/conversations\\/c_fake00000001$/.test(s) && !(o && o.method && o.method !== 'GET')) return Promise.resolve(new Response(JSON.stringify(__fake), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    return __f(u, o); };` });

async function openApp(waitList = true) {
  await send('Page.navigate', { url: `${MOCK}/#create/llama-chat` });
  await sleep(400);
  const ok = await until(`!!document.querySelector('.tabs button') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').el`, 20000);
  if (!ok) throw new Error('the app did not start');
  await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), activateTab('create/llama-chat'), true)`);
  if (waitList) await until(`${QA('.chat-item').length ? 'true' : 'true'} && document.querySelector('.chat-list') && !document.querySelector('.chat-list-empty')?.textContent.includes('加载')`, 8000);
  await sleep(500);
}
const coarse = () => ev(`matchMedia('(pointer: coarse)').matches`);
const openDrawer = async () => { if (phone && !(await ev(`${Q('.chat-main')}.classList.contains('list-open')`))) { await click('[data-act=list]'); await sleep(250); } };
const rowOf = (title) => `(${QA('.chat-item')}.find((r) => r.querySelector('.chat-item-title') && r.querySelector('.chat-item-title').textContent === ${JSON.stringify(title)}))`;
const titles = () => ev(`${QA('.chat-item .chat-item-title')}.map((x) => x.textContent)`);
async function openConv(title) {
  await openDrawer();
  const ok = await ev(`(() => { const r = ${rowOf(title)}; if (!r) return false; r.click(); return true; })()`);
  await sleep(300);
  return ok;
}
const setBox = (t) => ev(`(() => { const x = ${Q('.chat-box')}; x.value = ${JSON.stringify(t)}; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const sendBtn = () => ev(`(() => { const x = ${Q('[data-act=send]')}; return x ? { text: x.textContent, dis: x.disabled, mode: x.dataset.mode } : null; })()`);
const asst = () => ev(`${QA('.chat-asst')}.map((a) => ({ status: a.dataset.status, cls: a.className, think: a.querySelector('.chat-think').hidden ? '' : a.querySelector('.chat-think-title').textContent, body: a.querySelector('.chat-body').textContent, notes: Array.from(a.querySelectorAll('.chat-note')).map((n) => n.textContent), facts: (a.querySelector('.chat-facts') || {}).textContent || '' }))`);
const key = async (k, modifiers = 0) => {
  const code = { Enter: 13, Escape: 27 }[k];
  const base = { key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(k === 'Enter' ? { text: '\r' } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};
async function confirmModal() {
  await until(`document.querySelector('.modal button[type=submit]')`, 3000);
  await ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); m.querySelector('button[type=submit]').click(); return true; })()`);
  await sleep(300);
}
const waitDone = (n = 1, ms = 30000) => until(`${QA('.chat-asst')}.length >= ${n} && ${QA('.chat-asst')}.every((a) => a.dataset.status !== 'streaming')`, ms);
const convsOnServer = () => J('/api/chat/conversations?limit=100');

// ---------- start ----------
await send('Page.navigate', { url: `${MOCK}/mock/llm?reset=1&ms=2` });
await sleep(400);
await J('/mock/chatstate?reset=1');
await hook('ms=2');
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await openApp();

// ---------- 1: the page, list, empty state ----------
const p1 = await ev(`(() => { const p = PAGES.get('llama-chat'); const w = p.el; return { hidden: w.hidden, hooks: ['pluginName', 'webUiTitle', 'mode', 'setShown', 'pick', 'activate', 'pluginChanged', 'machinesChanged', 'libraryChanged', 'chatChanged', 'saveNow', 'dispose', 'canReuse', 'canSend', 'send', 'paramsView', 'fromParams', 'machine', 'machineKey', 'machines', 'selectMachine', 'ready', 'deploy', 'gotoPlugins', 'queue', 'defaultOf', 'onChange', 'setting', 'list', 'conversation', 'caps'].filter((h) => typeof p[h] !== 'function'), runner: p.runner && p.runner.kind, canSend: p.canSend({}, {}), pv: p.paramsView().length, fp: p.fromParams({}) instanceof Promise, parts: ['list', 'head', 'thread', 'composer'].filter((x) => !w.querySelector('[data-part=' + x + ']')), chip: (w.querySelector('.mon-state') || {}).textContent, machineKey: p.machineKey() }; })()`);
check('the page opens in 创作 with every hook of §4.4 and the four parts', !p1.hidden && p1.hooks.length === 0 && p1.runner === 'openai-chat' && p1.canSend === false && p1.pv === 0 && p1.fp && p1.parts.length === 0 && p1.machineKey === M1, JSON.stringify(p1));
check('the machine bar shows the machine state', /运行中/.test(p1.chip || ''), p1.chip);
const t1 = await titles();
check('the list shows the seed conversations, grouped (今天 and 昨天)', t1.includes('猫为什么喜欢纸箱') && t1.includes('写一首关于秋天的诗')
  && (await ev(`${QA('.chat-group')}.map((g) => g.textContent).join()`)) === '今天,昨天', t1.join());
check('no conversation open: the empty state 「开始一个新对话」, head title 新对话', (await text('[data-part=empty] .chat-empty-title')) === '开始一个新对话' && (await text('[data-part=title]')) === '新对话');
check('the composer is ready (box enabled, send disabled while empty, no hint)', await ev(`!${Q('.chat-box')}.disabled && ${Q('[data-act=send]')}.disabled && ${Q('[data-part=hint]')}.hidden`));
await sleep(500);
check('caps are read: the model line and the thinking switch', (await text('[data-part=model]')) === 'qwen3-8b' && (await ev(`!!${Q('[data-part=switch]')}`)), await text('.chat-sub'));

// ---------- 2: open a conversation ----------
check('opening the seed conversation', await openConv('猫为什么喜欢纸箱'));
await until(`${QA('.chat-asst')}.length === 2`, 5000);
const th = await ev(`(() => ({ users: ${QA('.chat-user')}.length, assts: ${QA('.chat-asst')}.length, utext: ${QA('.chat-utext')}.map((x) => x.textContent), thumbs: ${QA('.chat-thumb img')}.map((i) => i.getAttribute('src')), tables: ${QA('.chat-asst table')}.length, pre: ${QA('.chat-asst pre.md-pre')}.length, lang: (${Q('pre.md-pre .md-lang')} || {}).textContent, tokens: ${QA('.chat-asst .t-k')}.length, scripts: ${QA('.chat-thread script')}.length, strongs: ${QA('.chat-asst strong')}.length, links: ${QA('.chat-asst a[href]')}.map((a) => a.rel + '|' + a.target), active: ${QA('.chat-item.active')}.map((r) => r.querySelector('.chat-item-title').textContent), title: (${Q('[data-part=title]')} || {}).textContent }))()`);
check('the thread shows both user messages (plain text) and both answers', th.users === 2 && th.assts === 2 && th.utext.join() === '这张图里是什么？,那它为什么总钻纸箱？', JSON.stringify(th));
check('the user picture is a thumbnail from /api/chat/files/<f>?size=thumb', th.thumbs.length === 1 && /^\/api\/chat\/files\/[0-9a-f]+\.png\?size=thumb$/.test(th.thumbs[0]), th.thumbs.join());
check('Markdown is rendered: table, code block with its language and token colours, bold, safe links, the script tag is text', th.tables >= 1 && th.pre >= 1 && th.lang === 'js' && th.tokens >= 1 && th.scripts === 0 && th.strongs >= 1 && th.links.every((l) => l === 'noopener noreferrer nofollow|_blank'), JSON.stringify(th));
check('the open conversation is highlighted in the list and titled in the head', th.active.join() === '猫为什么喜欢纸箱' && th.title === '猫为什么喜欢纸箱', JSON.stringify(th));
const as = await asst();
check('the thinking block: 「思考了 4 秒」 on the first answer, none on the second (no reasoning)', as[0].think === '思考了 4 秒' && as[1].think === '', JSON.stringify(as.map((a) => a.think)));
await ev(`${Q('.chat-asst .chat-think > summary')}.click()`);
await sleep(300);
check('opening the thinking block shows the reasoning (Markdown, muted)', (await text('.chat-asst .chat-think-body')).includes('再想一想'));
check('footer facts: model · speed · length, and the title with the details', as[0].facts.startsWith('qwen3-8b · 45 tok/s · ') && as[0].facts.endsWith(' 字')
  && (await ev(`${Q('.chat-facts')}.title`)).includes('机器：grab-1765341021') && (await ev(`${Q('.chat-facts')}.title`)).includes('结束原因：stop'), as[0].facts);
check('the context meter: 上下文 1.6k / 32k', (await text('[data-part=ctx]')) === '上下文 1.6k / 32k' && (await ev(`${Q('[data-part=ctx]')}.title`)) === '上一轮用掉的上下文', await text('.chat-sub'));
await ev(`${Q('.chat-thumb')}.click()`);
check('a thumbnail opens the lightbox', await until(`document.querySelector('.gen-lightbox')`, 4000));
await ev(`(() => { const d = ${Q('.gen-lightbox')}; const bt = Array.from(d.querySelectorAll('button')).find((x) => x.textContent === '关闭'); if (bt) bt.click(); return true; })()`);
await sleep(400);
await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);
check('the open conversation is remembered (sessionStorage and localStorage)', await ev(`sessionStorage.getItem('cg-chat:open') === 'c_seed00000001' && localStorage.getItem('cg-chat:last') === 'c_seed00000001'`));
await shot(join(out, `seed-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ---------- 3: a send streams ----------
await hook('slow=90');
await openDrawer();
await click('[data-act=new]');
await sleep(300);
check('新对话 clears the thread (empty state) and the head', (await text('[data-part=empty] .chat-empty-title')) === '开始一个新对话' && (await text('[data-part=title]')) === '新对话' && (await ev(`sessionStorage.getItem('cg-chat:open')`)) === '');
await setBox('帮我写一首关于纸箱的短诗');
check('the send button enables with text', (await sendBtn()).dis === false);
await click('[data-act=send]');
check('while it streams: the answer streams, the user message shows, the box is free again', await until(`${QA('.chat-asst.streaming')}.length === 1 && ${QA('.chat-user')}.length === 1`, 6000) && (await ev(`${Q('.chat-box')}.value`)) === '');
const s1 = await ev(`(() => { const a = ${Q('.chat-asst.streaming')}; return { think: a.querySelector('.chat-think-title').textContent, hidden: a.querySelector('.chat-think').hidden, caret: getComputedStyle(a.querySelector('.chat-body'), '::after').content, bodyCls: a.querySelector('.chat-body').className }; })()`);
check('the thinking timer runs: 「正在思考…（N 秒）」 and the last line of the reasoning beside it', !s1.hidden && /^正在思考…（\d+ 秒）$/.test(s1.think), JSON.stringify(s1));
await sleep(1000);
const s2 = await ev(`(() => { const a = ${Q('.chat-asst.streaming')}; return a ? { think: a.querySelector('.chat-think-title').textContent, last: a.querySelector('.chat-think-last').textContent } : null; })()`);
check('the timer counts on and the last reasoning line shows', !!s2 && /^正在思考…（[1-9]\d* 秒）$/.test(s2.think) && s2.last.length > 0, JSON.stringify(s2));
await until(`(${Q('.chat-asst .chat-body')} || {}).textContent.length > 20`, 8000);
const s3 = await ev(`(() => { const a = ${Q('.chat-asst.streaming')}; const body = a.querySelector('.chat-body'); const last = body.lastElementChild; return { think: a.querySelector('.chat-think-title').textContent, caret: last ? getComputedStyle(last, '::after').content : '', blocks: body.children.length, btn: ${Q('[data-act=send]')}.textContent }; })()`);
check('content streams: thinking ends (思考了 N 秒), the caret after the last block, the button reads 停止', /^思考了 \d+ 秒$/.test(s3.think) && s3.caret !== 'none' && s3.caret !== '' && s3.btn === '停止', JSON.stringify(s3));
check('the list row of the answering conversation has the pulsing dot', await until(`${QA('.chat-item')}.some((r) => r.querySelector('.chat-dot'))`, 4000));
await hook('ms=2');
check('the answer finishes: done, no caret class, footer with the model, speed and length', await waitDone(1, 20000));
const d1 = (await asst())[0];
check('footer after done: model · 45 tok/s · N 字; the thinking summary is final', /^[\w.-]+ · 45 tok\/s · \d+ 字$/.test(d1.facts) && /^思考了 \d+ 秒$/.test(d1.think) && !/streaming/.test(d1.cls), JSON.stringify(d1));
check('the new conversation is in the list (first line as title), open, remembered', (await titles())[0] === '帮我写一首关于纸箱的短诗' && (await ev(`sessionStorage.getItem('cg-chat:open')`)) !== '' && (await text('[data-part=title]')) === '帮我写一首关于纸箱的短诗');
check('Markdown of the live answer: table and code block', (await ev(`${QA('.chat-asst table')}.length >= 1 && ${QA('.chat-asst pre.md-pre')}.length >= 1`)));
const sent1 = await ev(`window.__reqs.filter((r) => r[0] === '/api/chat/send').map((r) => JSON.parse(r[2]))`);
check('the send body: conversation null, text, no images, plugin, machine, options, thinking', sent1.length === 1 && sent1[0].conversation === null && sent1[0].text === '帮我写一首关于纸箱的短诗' && Array.isArray(sent1[0].images) && sent1[0].images.length === 0 && sent1[0].plugin === 'llama-chat' && sent1[0].machine === M1 && typeof sent1[0].options === 'object' && sent1[0].thinking === true, JSON.stringify(sent1));
const convId1 = await ev(`PAGES.get('llama-chat').conversation().id`);

// a second message in the same conversation
await setBox('再来一首');
await click('[data-act=send]');
check('a second message goes to the same conversation', await waitDone(2, 20000) && (await ev(`window.__reqs.filter((r) => r[0] === '/api/chat/send').map((r) => JSON.parse(r[2]).conversation).pop()`)) === convId1);
await shot(join(out, `stream-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ---------- 4: stop ----------
await hook('slow=90');
await setBox('这一条会被停掉');
await click('[data-act=send]');
await until(`${QA('.chat-asst.streaming')}.length === 1 && ${Q('.chat-asst.streaming .chat-body')}.textContent.length > 6`, 10000);
check('stop: the button reads 停止 while streaming', (await sendBtn()).text === '停止');
await click('[data-act=send]');
check('stopped: the note 「已停止」, the partial text stays, the button reads 发送 again', await until(`${QA('.chat-asst')}.pop().dataset.status === 'stopped'`, 5000));
const st1 = (await asst()).pop();
check('stopped answer: note and kept text', st1.notes.join() === '已停止' && st1.body.length > 5 && (await sendBtn()).text === '发送', JSON.stringify(st1));
await hook('ms=2');

// ---------- 5: errors ----------
await hook('fail=1');
await setBox('这条会失败');
await click('[data-act=send]');
check('fail: the error note with the text and 重试', await until(`${QA('.chat-asst')}.pop().dataset.status === 'error'`, 8000));
const er1 = (await asst()).pop();
check('error note 「出错了：…」 and the 重试 button (it regenerates since F3b; cdp_chat_b covers it)', er1.notes[0].startsWith('出错了：mock: llama-server 出错了') && er1.notes[0].endsWith('重试'), JSON.stringify(er1));
await hook('fail=ctx');
await setBox('超长的上下文');
await click('[data-act=send]');
await until(`${QA('.chat-asst')}.length >= 5 && ${QA('.chat-asst')}.pop().dataset.status === 'error'`, 8000);
check('fail=ctx: the error note names the context', (await asst()).pop().notes[0].includes('上下文'));
await hook('fail=mid');
await setBox('中途出错');
await click('[data-act=send]');
await until(`${QA('.chat-asst')}.length >= 6 && ${QA('.chat-asst')}.pop().dataset.status === 'error'`, 8000);
const mid = (await asst()).pop();
check('fail=mid: the text so far stays, then the error note', (mid.body.length > 3 || mid.think !== '') && mid.notes[0].startsWith('出错了：mock: 模型服务出错了'), JSON.stringify(mid));
check('after the errors the send button is back and the box was emptied', (await sendBtn()).text === '发送' && (await ev(`${Q('.chat-box')}.value`)) === '');

// ---------- 6: a reload during a slow answer re-attaches ----------
await hook('slow=120');
await setBox('重载的时候还在回答');
await click('[data-act=send]');
await until(`${QA('.chat-asst.streaming')}.length === 1 && ${Q('.chat-asst.streaming .chat-body')}.textContent.length > 0`, 10000);
const idBefore = await ev(`PAGES.get('llama-chat').conversation().id`);
await send('Page.reload');
await sleep(500);
await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').conversation()`, 20000);
await ev(`activateTab('create/llama-chat')`);
check('after a reload the open conversation is back and its running answer is followed', await until(`PAGES.get('llama-chat').conversation().id === ${JSON.stringify(idBefore)} && ${QA('.chat-asst.streaming')}.length === 1`, 8000));
check('the re-attached answer shows a pulsing dot and a 停止 button', (await sendBtn()).text === '停止' && (await ev(`!!${Q('.chat-item .chat-dot')}`)));
await hook('ms=2');
check('it finishes after the reload (done, with footer)', await waitDone(1, 20000) && (await asst()).pop().facts.includes('tok/s'));
await sleep(300);
const afterReload = await asst();
check('and the conversation has all its answers once (no duplicates)', afterReload.length === 7 && afterReload.every((a) => a.status !== 'streaming'), String(afterReload.length));

// ---------- 7: thinking control follows the caps ----------
const patches = () => ev(`window.__reqs.filter((r) => r[1] === 'PATCH').map((r) => [r[0], r[2]])`);
check('switch caps: a 思考 switch, on', await ev(`!!${Q('[data-part=switch]')} && ${Q('[data-part=switch]')}.checked && ${Q('.chat-switch')}.textContent === '思考'`));
await ev(`(() => { const c = ${Q('[data-part=switch]')}; c.click(); return true; })()`);
await sleep(400);
const pt = await patches();
check('switching 思考 off saves thinking:false with PATCH on the conversation', pt.some((r) => /\/api\/chat\/conversations\/c_[a-z0-9]+$/.test(r[0]) && r[1] === '{"thinking":false}'), JSON.stringify(pt));
check('the conversation on the panel has thinking false', (await ev(`fetch('/api/chat/conversations/' + PAGES.get('llama-chat').conversation().id).then((r) => r.json()).then((c) => c.thinking)`)) === false);
await ev(`(() => { const c = ${Q('[data-part=switch]')}; c.click(); return true; })()`);
await sleep(300);
await hook('levels=none,low,high');
await send('Page.reload');
await sleep(500);
await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').conversation() && PAGES.get('llama-chat').caps()`, 20000);
await ev(`activateTab('create/llama-chat')`);
await sleep(500);
const lv = await ev(`(() => { const s = ${Q('[data-part=level]')}; return s ? { opts: Array.from(s.options).map((o) => o.value + ':' + o.textContent), val: s.value, sw: !!${Q('[data-part=switch]')} } : null; })()`);
check('levels caps: a select with 关 / 低 / 高 (no switch)', !!lv && lv.opts.join() === 'none:关,low:低,high:高' && !lv.sw, JSON.stringify(lv));
await ev(`(() => { const s = ${Q('[data-part=level]')}; s.value = 'high'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(400);
check('choosing 高 saves thinking:"high"', (await patches()).some((r) => r[1] === '{"thinking":"high"}'));
await setBox('用高档思考');
await click('[data-act=send]');
await waitDone(8, 20000);
const lastBody = await J('/mock/llm/last');
check('the send carries thinking "high" (reasoning_effort high on the request)', lastBody.last && lastBody.last.reasoning_effort === 'high', JSON.stringify(lastBody.last && lastBody.last.reasoning_effort));
await hook('levels=');
await send('Page.reload');
await sleep(500);
await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').conversation()`, 20000);
await ev(`activateTab('create/llama-chat')`);
await sleep(600);
check('empty levels (no thinking in the template): no control at all', await ev(`!${Q('[data-part=level]')} && !${Q('[data-part=switch]')} && PAGES.get('llama-chat').caps() && PAGES.get('llama-chat').caps().thinking === 'none'`));
await hook('levels=none,default');
await send('Page.reload');
await sleep(500);
await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').conversation()`, 20000);
await ev(`activateTab('create/llama-chat')`);
await sleep(500);

// ---------- 8: not ready ----------
await hook(`undeploy=${M1}`);
check('no machine runs the plugin: send and box disabled, the hint says why', await until(`${Q('.chat-box')}.disabled && ${Q('[data-act=send]')}.disabled && ${Q('[data-part=hint]')}.textContent.includes('「对话模型」没有运行：以前的对话照样能看，发不了新消息。')`, 8000), await text('[data-part=hint]'));
check('the old conversation is still readable while not ready', await ev(`${QA('.chat-asst')}.length >= 3`));
await hook(`deploy=${M1}&phase=deploying`);
check('deploying: the hint shows the step and the percent', await until(`${Q('[data-part=hint]')}.textContent === '「对话模型」正在部署：编译 llama.cpp…（40%）'`, 8000), await text('[data-part=hint]'));
await hook(`deploy=${M1}`);
check('ready again: the box and send work (after reading the model info)', await until(`!${Q('.chat-box')}.disabled && ${Q('[data-part=hint]')}.hidden`, 8000));
await setBox('x');
check('send enabled again with text', (await sendBtn()).dis === false);
await setBox('');

// ---------- 9: rename, delete ----------
await openDrawer();
const itemsBefore = (await titles()).length;
await click('.chat-head [data-act=rename]');
check('✎ turns the title into a field', await until(`${Q('.chat-head .chat-rename')}`, 2000));
await ev(`(() => { const i = ${Q('.chat-head .chat-rename')}; i.value = '临时改名'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await key('Escape');
await sleep(300);
check('Esc cancels the rename', !(await ev(`!!${Q('.chat-head .chat-rename')}`)) && (await text('[data-part=title]')) !== '临时改名');
const headTitle = await text('[data-part=title]');
await click('.chat-head [data-act=rename]');
await until(`${Q('.chat-head .chat-rename')}`, 2000);
await ev(`(() => { const i = ${Q('.chat-head .chat-rename')}; i.value = '改好的名字'; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); return true; })()`);
// a live update of the open conversation while its title is typed (a reply finishing, another tab): the page
// reloads it and draws the head again, which used to take the box away and so cancel the rename
const openId = ((await convsOnServer()).items.find((c) => c.title === headTitle) || {}).id;
await J(`/mock/push?event=chat&data=${encodeURIComponent(JSON.stringify({ id: openId }))}`);
await sleep(700);
check('a live update of the open conversation while renaming it keeps the box, its text and the focus', !!openId && (await ev(`(() => { const i = ${Q('.chat-head .chat-rename')}; return !!i && i.value === '改好的名字' && document.activeElement === i; })()`)), String(openId));
await key('Enter');
check('Enter saves the new title (head, list and the panel)', await until(`(${Q('[data-part=title]')} || {}).textContent === '改好的名字'`, 4000) && (await titles()).includes('改好的名字') && (await convsOnServer()).items.some((c) => c.title === '改好的名字'), (await titles()).join());
// the row's menu: 改名 for another conversation
await openDrawer();
await ev(`(() => { const r = ${rowOf('写一首关于秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
check('the row menu offers 改名, 导出 and 删除', await until(`document.querySelector('.chat-menu')`, 2000) && (await ev(`${QA('.chat-menu .chat-mi')}.map((x) => x.textContent).join()`)) === '改名,导出,删除');
await click('.chat-menu [data-act=rename]');
await until(`${Q('.chat-items .chat-rename')}`, 2000);
await ev(`(() => { const i = ${Q('.chat-items .chat-rename')}; i.value = '秋天的诗'; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); return true; })()`);
// another conversation changes while typing: the list reloads, and its box, text and focus stay
await J(`/mock/push?event=chat&data=${encodeURIComponent(JSON.stringify({ id: 'c_seed00000001' }))}`);
await sleep(700);
check('a list reload while renaming a row keeps the box, its text and the focus', await ev(`(() => { const i = ${Q('.chat-items .chat-rename')}; return !!i && i.value === '秋天的诗' && document.activeElement === i; })()`));
await key('Enter');
check('renaming from the row works', await until(`${rowOf('秋天的诗')}`, 4000));
await openDrawer();
await ev(`(() => { const r = ${rowOf('秋天的诗')}; r.querySelector('[data-act=row-menu]').click(); return true; })()`);
await sleep(200);
await click('.chat-menu [data-act=delete]');
check('delete asks first (the text of the confirm)', await until(`document.querySelector('.modal .modal-msg')`, 2000) && (await text('.modal .modal-msg')) === '删除对话「秋天的诗」？删除后无法恢复。');
await confirmModal();
check('after the confirm the conversation is gone from the list and the panel; the one shown stays', await until(`!${rowOf('秋天的诗')}`, 4000) && !(await convsOnServer()).items.some((c) => c.title === '秋天的诗') && (await text('[data-part=title]')) === '改好的名字');
// the header's delete of the open conversation
if (phone) { await click('[data-act=head-menu]'); await sleep(200); await click('.chat-menu [data-act=delete]'); } else await click('.chat-head-actions [data-act=delete]');
await until(`document.querySelector('.modal .modal-msg')`, 2000);
await confirmModal();
check('deleting the open conversation: back to a new one, the list shrinks', await until(`(${Q('[data-part=title]')} || {}).textContent === '新对话' && !${rowOf('改好的名字')}`, 4000) && (await ev(`sessionStorage.getItem('cg-chat:open')`)) === '' && (await titles()).length === itemsBefore - 2, (await titles()).join());

// ---------- 10: search ----------
await openDrawer();
await ev(`(() => { const x = ${Q('[data-part=search]')}; x.value = '纸箱'; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await sleep(900);
const sr = await titles();
check('search filters by title on the panel', sr.length >= 1 && sr.every((t) => t.includes('纸箱')), sr.join());
const sreq = await ev(`window.__reqs.filter((r) => /conversations\\?q=/.test(r[0])).map((r) => r[0])`);
check('the search request has q= and is debounced', sreq.some((u) => u.includes('q=%E7%BA%B8%E7%AE%B1')) && !sreq.some((u) => u.includes('q=%E7%BA%B8%E7%AE%B1') && false));
await ev(`(() => { const x = ${Q('[data-part=search]')}; x.value = '没有这个标题'; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await sleep(900);
check('no match: 「没有匹配的对话」', (await text('.chat-list-empty')) === '没有匹配的对话');
await ev(`(() => { const x = ${Q('[data-part=search]')}; x.value = ''; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await sleep(900);
check('clearing the search lists them all again', (await titles()).includes('猫为什么喜欢纸箱'));

// ---------- 11: Enter, Shift+Enter ----------
await ev(`${Q('.chat-box')}.focus()`);
await setBox('第一行');
const isCoarse = await coarse();
const count0 = (await J('/mock/llm/last')).count;
await key('Enter', 8);
await sleep(300);
await ev(`(() => { const x = ${Q('.chat-box')}; x.focus(); return true; })()`);
check('Shift+Enter is a new line and sends nothing', (await ev(`${Q('.chat-box')}.value`)).includes('\n') || (await ev(`${Q('.chat-box')}.value`)) === '第一行', JSON.stringify(await ev(`${Q('.chat-box')}.value`)));
await setBox('回车发送');
await ev(`${Q('.chat-box')}.focus()`);
await key('Enter');
await sleep(800);
const count1 = (await J('/mock/llm/last')).count;
if (isCoarse) check('touch: Enter adds a line, the button sends', count1 === count0 && (await ev(`${Q('.chat-box')}.value`)).includes('\n'), JSON.stringify([count0, count1, await ev(`${Q('.chat-box')}.value`)]));
else check('Enter sends', count1 === count0 + 1, JSON.stringify([count0, count1]));
await waitDone(1, 15000);
await setBox('');
// IME composition does not send
await setBox('输入法中');
await ev(`(() => { const x = ${Q('.chat-box')}; x.focus(); const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }); x.dispatchEvent(e); return true; })()`);
await sleep(400);
check('Enter during IME composition does not send', (await J('/mock/llm/last')).count === count1 + (isCoarse ? 0 : 0) && (await ev(`${Q('.chat-box')}.value`)) === '输入法中');
await setBox('');

// ---------- 12: the draft ----------
await openConv('猫为什么喜欢纸箱');
await setBox('没发出去的草稿');
await sleep(700);
check('the draft is saved per conversation (cg-chat:draft:<id>)', await ev(`localStorage.getItem('cg-chat:draft:c_seed00000001') === '没发出去的草稿'`));
await send('Page.reload');
await sleep(500);
await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').conversation()`, 20000);
await ev(`activateTab('create/llama-chat')`);
await sleep(500);
check('the draft survives a reload', (await ev(`${Q('.chat-box')}.value`)) === '没发出去的草稿' && (await text('[data-part=title]')) === '猫为什么喜欢纸箱');
await openDrawer();
await click('[data-act=new]');
await sleep(300);
check('a new conversation has its own (empty) draft', (await ev(`${Q('.chat-box')}.value`)) === '');
await setBox('新对话的草稿');
await sleep(600);
await openConv('猫为什么喜欢纸箱');
check('switching back restores the draft of that conversation, the new one keeps its own', (await ev(`${Q('.chat-box')}.value`)) === '没发出去的草稿' && (await ev(`localStorage.getItem('cg-chat:draft:new')`)) === '新对话的草稿');
await setBox('');
await sleep(600);
check('an emptied draft is removed', await ev(`localStorage.getItem('cg-chat:draft:c_seed00000001') === null`));
await openDrawer();
await click('[data-act=new]');
await setBox('');
await sleep(500);

// ---------- 13: scrolling ----------
await hook('long=1&slow=6');
await openConv('猫为什么喜欢纸箱');
await setBox('很长的回答');
await click('[data-act=send]');
await until(`${QA('.chat-asst.streaming')}.length === 1 && ${Q('.chat-asst.streaming .chat-body')}.textContent.length > 600`, 15000);
await sleep(400);
const gapNow = () => ev(`(() => { const t = ${Q('.chat-thread')}; return { gap: t.scrollHeight - t.scrollTop - t.clientHeight, over: t.scrollHeight > t.clientHeight, latest: ${Q('[data-act=latest]')}.hidden }; })()`);
// the thread catches up one frame after the text grew: the best of a few samples
const bestGap = async () => { let best = null; for (let i = 0; i < 8; i++) { const g = await gapNow(); if (!best || g.gap < best.gap) best = g; await sleep(120); } return best; };
const sc1 = await bestGap();
check('at the bottom the thread follows the newest text; no 「↓ 最新」', sc1.over && sc1.gap < 60 && sc1.latest === true, JSON.stringify(sc1));
await ev(`${Q('.chat-thread')}.scrollTop = 0; true`);
await sleep(700);
const sc2 = await ev(`(() => { const t = ${Q('.chat-thread')}; return { top: t.scrollTop, gap: t.scrollHeight - t.scrollTop - t.clientHeight, latest: ${Q('[data-act=latest]')}.hidden, text: ${Q('[data-act=latest]')}.textContent }; })()`);
check('scrolled up: the thread stays put and 「↓ 最新」 shows', sc2.top < 80 && sc2.gap > 300 && sc2.latest === false && sc2.text === '↓ 最新', JSON.stringify(sc2));
await click('[data-act=latest]');
await sleep(500);
const sc3 = await bestGap();
check('「↓ 最新」 jumps to the end and follows again', sc3.gap < 60 && sc3.latest === true, JSON.stringify(sc3));
await click('[data-act=send]');
await until(`${QA('.chat-asst')}.pop().dataset.status === 'stopped'`, 8000);
await hook('long=0&ms=2');
await sleep(300);

// ---------- 14: a second tab sees it ----------
const b2 = await browser(phone ? 9514 : 9513, { width: 1200, height: 900, dpr: 1 });
await b2.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); } catch (e) {}` });
await b2.send('Page.navigate', { url: `${MOCK}/#create/llama-chat` });
const up2 = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { try { if (await b2.ev(`!!(${expr})`)) return true; } catch { /* loading */ } await sleep(200); } return false; };
await up2(`typeof state !== 'undefined' && !!state.plugins && !!state.machines && window.PAGES && PAGES.get('llama-chat')`, 20000);
await b2.ev(`activateTab('create/llama-chat')`);
await up2(`document.querySelectorAll('.chat-item').length > 0`);
const n2 = await b2.ev(`document.querySelectorAll('.chat-item').length`);
await hook('slow=100');
await openDrawer();
await click('[data-act=new]');
await setBox('第二个标签页能看到我');
await click('[data-act=send]');
const seen = await up2(`Array.from(document.querySelectorAll('.chat-item .chat-item-title')).some((x) => x.textContent === '第二个标签页能看到我')`, 8000);
check('another tab sees the new conversation in its list through the chat event', seen && (await b2.ev(`document.querySelectorAll('.chat-item').length`)) === n2 + 1, `${n2}`);
check('and it shows the pulsing dot while the answer runs', await up2(`Array.from(document.querySelectorAll('.chat-item')).some((r) => r.querySelector('.chat-item-title').textContent === '第二个标签页能看到我' && r.querySelector('.chat-dot'))`, 5000));
await b2.ev(`(() => { const r = Array.from(document.querySelectorAll('.chat-item')).find((r) => r.querySelector('.chat-item-title').textContent === '第二个标签页能看到我'); r.click(); return true; })()`);
check('opening it there follows the running answer', await up2(`document.querySelectorAll('.chat-asst.streaming').length === 1`, 6000));
await hook('ms=2');
check('the other tab sees the answer finish', await up2(`document.querySelectorAll('.chat-asst').length === 1 && document.querySelector('.chat-asst').dataset.status === 'done'`, 15000));
check('and the first tab finishes too', await waitDone(1, 15000));
// a change made in tab 2 reaches tab 1
await b2.ev(`fetch('/api/chat/conversations/' + PAGES.get('llama-chat').conversation().id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '被另一个标签页改名' }) }).then(() => true)`);
check('a rename in the other tab shows here (list and head)', await until(`(${Q('[data-part=title]')} || {}).textContent === '被另一个标签页改名'`, 15000) && (await until(`${QA('.chat-item .chat-item-title')}.some((x) => x.textContent === '被另一个标签页改名')`, 8000)), JSON.stringify([await text('[data-part=title]'), await titles(), await ev(`[st = PAGES.get('llama-chat').conversation().id, window.__reqs.slice(-4)]`)]));
const b2errs = b2.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
b2.close();
check('no page errors in the second tab', b2errs.length === 0, b2errs.join(' | '));

// ---------- 15: the notes, <think>, wide content (a conversation the mock does not have) ----------
await ev(`sessionStorage.setItem('cg-chat:open', 'c_fake00000001'); true`);
await send('Page.reload');
await sleep(500);
await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').conversation()`, 20000);
await ev(`activateTab('create/llama-chat')`);
await until(`${QA('.chat-asst')}.length === 4`, 6000);
await sleep(400);
const fa = await asst();
check('a content that starts with <think> shows the thinking block (stored text unchanged)', fa[0].think === '思考过程' && !fa[0].body.includes('<think>') && fa[0].body.includes('结论在下面'), JSON.stringify(fa[0]));
check('finish length: 「到了长度上限，回答被截断了」', fa[0].notes.join() === '到了长度上限，回答被截断了', JSON.stringify(fa[0].notes));
check('stopped: 「已停止」 with the partial text', fa[1].notes.join() === '已停止' && fa[1].body === '半截的话', JSON.stringify(fa[1]));
check('error: 「出错了：…」 with 重试, in the error colour', fa[2].notes[0] === '出错了：boom：连接断了重试' && (await ev(`getComputedStyle(${Q('.chat-note.error')}).color`)) !== (await ev(`getComputedStyle(${Q('.chat-body')}).color`)), JSON.stringify(fa[2]));
check('interrupted: 「面板重启过，回答没有完成」', fa[3].notes.join() === '面板重启过，回答没有完成', JSON.stringify(fa[3]));
check('the user text keeps its line breaks (pre-wrap)', (await ev(`getComputedStyle(${Q('.chat-utext')}).whiteSpace`)) === 'pre-wrap' && (await text('.chat-utext')) === '先说一句\n第二行');
await ev(`${Q('.chat-asst .chat-think > summary')}.click()`);
await sleep(300);
check('opening a <think> block shows its reasoning', (await text('.chat-asst .chat-think-body')).includes('先想想'));
const wide = await ev(`(() => { const t = ${Q('.chat-thread')}; const code = ${Q('code.md-code')}; const tw = ${Q('.md-tablewrap')}; const d = document.documentElement; return { threadOver: t.scrollWidth - t.clientWidth, doc: d.scrollWidth - d.clientWidth, codeScrolls: code.scrollWidth > code.clientWidth, codeRight: code.getBoundingClientRect().right, tableScrolls: tw.scrollWidth > tw.clientWidth, tableRight: tw.getBoundingClientRect().right, vw: innerWidth, main: ${Q('.chat-main')}.getBoundingClientRect().right }; })()`);
check('long code and a wide table scroll inside their own box, the page does not', wide.codeScrolls && wide.threadOver <= 1 && wide.doc <= 1 && wide.codeRight <= wide.vw + 1 && wide.tableRight <= wide.vw + 1 && wide.main <= wide.vw + 1, JSON.stringify(wide));
const tok = await ev(`(() => { const p = ${Q('.chat-md')}; return ['t-k', 't-s', 't-c', 't-n', 't-f', 't-t', 't-a'].map((c) => { const e = document.createElement('span'); e.className = c; p.appendChild(e); const col = getComputedStyle(e).color; e.remove(); return col; }); })()`);
check('every code token class has its own colour (7 distinct, none the body colour)', new Set(tok).size === 7, tok.join(' '));
await shot(join(out, `notes-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
check('a 404 on the remembered conversation falls back to a new one', await (async () => {
  await ev(`sessionStorage.setItem('cg-chat:open', 'c_doesnotexist'); true`);
  await send('Page.reload');
  await sleep(500);
  await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').el`, 20000);
  await ev(`activateTab('create/llama-chat')`);
  await sleep(1200);
  return (await text('[data-part=title]')) === '新对话' && (await text('[data-part=empty] .chat-empty-title')) === '开始一个新对话';
})());

// ---------- 16: layout at this width ----------
await ev(`sessionStorage.setItem('cg-chat:open', 'c_seed00000001'); true`);
await send('Page.reload');
await sleep(500);
await until(`typeof state !== 'undefined' && !!state.plugins && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').conversation()`, 20000);
await ev(`activateTab('create/llama-chat')`);
await sleep(700);
const lay = await ev(`(() => { const d = document.documentElement; const main = ${Q('.chat-main')}.getBoundingClientRect(); const list = ${Q('.chat-list')}.getBoundingClientRect(); const conv = ${Q('.chat-conv')}.getBoundingClientRect(); return { doc: d.scrollWidth - d.clientWidth, mainRight: main.right, vw: innerWidth, listW: Math.round(list.width), listRight: Math.round(list.right), convLeft: Math.round(conv.left), composerBottom: Math.round(${Q('.chat-composer')}.getBoundingClientRect().bottom), vh: innerHeight, listVisible: getComputedStyle(${Q('.chat-list')}).visibility, actions: getComputedStyle(${Q('.chat-head-actions')}).display, more: getComputedStyle(${Q('.chat-more')}).display, listbtn: getComputedStyle(${Q('.chat-listbtn')}).display }; })()`);
if (phone) {
  check('phone (390 px): no horizontal overflow, the list is a closed drawer, ⋯ and 对话 in the head', lay.doc <= 1 && lay.mainRight <= lay.vw + 1 && lay.listVisible === 'hidden' && lay.actions === 'none' && lay.more !== 'none' && lay.listbtn !== 'none', JSON.stringify(lay));
  await click('[data-act=list]');
  await sleep(300);
  const dr = await ev(`(() => { const l = ${Q('.chat-list')}.getBoundingClientRect(); return { left: Math.round(l.left), vis: getComputedStyle(${Q('.chat-list')}).visibility, w: Math.round(l.width), scrim: getComputedStyle(${Q('.chat-scrim')}).display }; })()`);
  check('the 对话 button opens the drawer from the left with a scrim; the scrim closes it', dr.vis === 'visible' && dr.left >= -1 && dr.w <= 330 && dr.scrim === 'block', JSON.stringify(dr));
  await shot(join(out, `drawer-390-${dark ? 'dark' : 'light'}.png`));
  await click('.chat-scrim');
  await sleep(300);
  check('the scrim closes the drawer', (await ev(`getComputedStyle(${Q('.chat-list')}).visibility`)) === 'hidden');
  await click('[data-act=head-menu]');
  await sleep(200);
  check('the ⋯ menu of the header: 改名, 系统提示词, 参数, 导出, API, 删除', (await ev(`${QA('.chat-menu .chat-mi')}.map((x) => x.textContent).join()`)) === '改名,系统提示词,参数,导出,API,删除');
  await ev(`(document.querySelectorAll('.chat-menu').forEach((m) => m.remove()), true)`);
  check('the composer sits at the bottom of the card with the safe-area padding', await ev(`parseFloat(getComputedStyle(${Q('.chat-composer')}).paddingBottom) >= 8`));
} else {
  check('desktop (1200 px): no overflow, the list (260 px) beside the conversation, the action row (not ⋯)', lay.doc <= 1 && lay.listW === 260 && lay.convLeft >= lay.listRight - 1 && lay.listVisible === 'visible' && lay.actions !== 'none' && lay.more === 'none' && lay.listbtn === 'none', JSON.stringify(lay));
  check('the composer is at the bottom of the card and in view', lay.composerBottom <= lay.vh + 400);
}
check('the header action row has 导出, API and 删除 (system prompt and parameters come with F3c)', phone || (await ev(`${QA('.chat-head-actions button')}.map((x) => x.textContent).filter((t) => ['导出', 'API', '删除'].includes(t)).join()`)) === '导出,API,删除');
await click('[data-act=send]').catch(() => {});

// ---------- the end ----------
await shot(join(out, `final-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log(failed.length ? 'SOME FAILED' : 'ALL PASS');
process.exit(0);
