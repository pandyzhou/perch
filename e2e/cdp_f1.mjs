// F1 of stage 3: the openai-chat runner, pagegen's chat glue, PageParts.libraryPicker and the settings_changed note.
// usage: MOCK_CHAT=1 node cdp_f1.mjs <out-dir>     (mock: fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { browser, sleep } from './cdplib.mjs';

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const M1 = 'default/grab-1765341021';
const M2 = 'default/grab-1765344444';
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 1200)); };
const b = await browser(9493, { width: 1200, height: 900 });
const { send, ev } = b;
const until = async (expr, ms = 10000) => {
  for (let t = 0; t < ms; t += 200) {
    try { if (await ev(`!!(${expr})`)) return true; } catch { /* the page is still loading */ }
    await sleep(200);
  }
  return false;
};
const J = (path) => ev(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);

// a same-origin page to reset the mock from, then the app
await send('Page.navigate', { url: `${MOCK}/mock/llm?reset=1&ms=2` });
await sleep(400);
await J('/mock/chatstate?reset=1');
await J('/mock/llm?ms=2');
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); localStorage.removeItem('cg-page:llama-chat:machine'); } catch (e) {}` });
await send('Page.navigate', { url: `${MOCK}/` });
await until(`!!state.plugins && !!state.machines && window.PAGES && PAGES.size >= 1`, 15000);
await sleep(600);
await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);

// ---------- 1: the order of the 创作 sub-pages ----------
await ev(`activateTab('create')`);
await sleep(300);
const subs = await ev(`Array.from(document.querySelectorAll('#create-sub [data-sub]')).map((b) => b.dataset.sub)`);
console.log('sub-pages:', subs.join(', '));
check('创作: MOSS is the first sub-page, the chat plugin comes after it', subs[0] === 'create/moss-image' && subs.indexOf('create/llama-chat') > 0, subs.join());

// ---------- 2: the chat page (stub until chat.js is written) ----------
await ev(`activateTab('create/llama-chat')`);
await sleep(500);
const hasLayout = await ev(`typeof PageLayouts === 'object' && !!PageLayouts && typeof PageLayouts.chat === 'function'`);
const pg = await ev(`(() => { const p = PAGES.get('llama-chat'); return p ? { has: true, text: p.el ? p.el.textContent : null, hidden: p.el ? p.el.hidden : null, hooks: ['pluginName', 'webUiTitle', 'mode', 'setShown', 'pick', 'activate', 'pluginChanged', 'machinesChanged', 'libraryChanged', 'chatChanged', 'saveNow', 'dispose'].filter((h) => typeof p[h] !== 'function'), plugin: p.plugin } : { has: false }; })()`);
console.log('PageLayouts.chat exists:', hasLayout);
if (hasLayout) {
  check('chat page exists with every hook (chat.js has landed)', pg.has && pg.hooks.length === 0 && pg.plugin === 'llama-chat', JSON.stringify(pg));
} else {
  check('chat page shows the stub note, every hook is there', pg.has && pg.text.includes('对话页还没有装好') && pg.hidden === false && pg.hooks.length === 0, JSON.stringify(pg));
}
check('pageOnChat is a global and does not throw', await ev(`(() => { try { pageOnChat({ id: 'c_x' }); pageOnChat({ id: 'c_x', deleted: true }); return typeof pageOnChat === 'function'; } catch (e) { return String(e); } })()`) === true);
// normalizePage
const norm = await ev(`(() => {
  const chat = PageGen.normalizePage({ runner: 'openai-chat', layout: null, modes: null, outputs: null, build: null, inputs: [] });
  const chat2 = PageGen.normalizePage({ runner: 'openai-chat', layout: 'chat', build: 'build.js', outputs: [{ id: 'x', type: 'text' }] });
  const comfy = PageGen.normalizePage({ runner: 'comfyui', layout: null, modes: null, build: null, outputs: [{ id: 'o', type: 'image' }] });
  const moss = PageGen.normalizePage(pluginById('moss-image').page);
  return { chat: { layout: chat.layout, modes: chat.modes.map((m) => m.id), outputs: chat.outputs.length, build: 'build' in chat }, chat2: { build: chat2.build, outputs: chat2.outputs.length }, comfy: { layout: comfy.layout, modes: comfy.modes.length, build: comfy.build, pending: comfy.outputs[0].pending }, moss: { build: moss.build, modes: moss.modes.length } };
})()`);
check('normalizePage: chat defaults (mode chat, no outputs, no build unless written); comfyui as before', norm.chat.layout === 'chat' && norm.chat.modes.join() === 'chat' && norm.chat.outputs === 0 && norm.chat.build === false
  && norm.chat2.build === 'build.js' && norm.chat2.outputs === 0 && norm.comfy.layout === 'studio' && norm.comfy.modes === 0 && norm.comfy.build === 'build.js' && norm.comfy.pending === true && norm.moss.build === 'build.js' && norm.moss.modes > 0, JSON.stringify(norm));

// ---------- 3: the runner ----------
await ev(`(() => {
  const spec = PageGen.normalizePage(pluginById('llama-chat').page);
  const mk = (sp) => ({ plugin: 'llama-chat', spec: sp, pluginName: () => '对话模型', machineKey: () => ${JSON.stringify(M1)}, machines: () => PageGen.machineList('llama-chat'),
    machine: () => null, list: () => null, setting: () => undefined, defaultOf: () => undefined });
  window.T = { spec, mk, page: mk(spec), runner: null, log: [] };
  T.runner = PageRunners['openai-chat'](T.page);
  // handlers that record what came, and the text as a page would assemble it
  T.rec = () => { const r = { ev: [], text: '', reasoning: '', gen: null };
    const on = (n) => (d) => { r.ev.push(n); if (d.gen) r.gen = d.gen; if (n === 'sync') { r.text = d.content; r.reasoning = d.reasoning; } if (n === 'delta') { r.text += d.c || ''; r.reasoning += d.r || ''; } if (n === 'start') { r.start = d; } if (n === 'done' || n === 'error') r.end = d; };
    r.h = { start: on('start'), sync: on('sync'), delta: on('delta'), done: on('done'), error: on('error') };
    return r; };
  window.J = async (u, m, b) => { const r = await fetch(u, { method: m || 'GET', headers: b === undefined ? {} : { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) }); return r.json(); };
  return true;
})()`);
const T = (expr) => ev(`(async () => { ${expr} })()`);

check('runner object has the §4.4 interface', await T(`const r = T.runner; return r.kind === 'openai-chat' && ['caps', 'list', 'load', 'patch', 'remove', 'send', 'regenerate', 'edit', 'follow', 'stop', 'setActive', 'removeMessage', 'options', 'exportUrl', 'fileUrl', 'dispose'].every((k) => typeof r[k] === 'function') && ['list', 'add', 'patch', 'remove'].every((k) => typeof r.presets[k] === 'function');`));

// caps
const caps = await T(`const a = T.runner.caps(${JSON.stringify(M1)}); const b = T.runner.caps(${JSON.stringify(M1)}); const c = await a;
  let err = null; try { await T.runner.caps(${JSON.stringify(M2)}); } catch (e) { err = { m: e.message, s: e.status }; }
  return { c, same: a === b, err, machines: PageGen.machineList('llama-chat').map((m) => [m.key, m.instance && m.instance.deploy]) };`);
check('caps: the machine\'s caps, cached (same promise); a machine without the plugin rejects with the text', caps.c.ok && caps.c.model === 'qwen3-8b' && caps.c.n_ctx === 32768 && caps.c.vision === true && caps.c.thinking === 'switch' && caps.same && caps.err && caps.err.s === 409 && /对话模型/.test(caps.err.m), JSON.stringify(caps));

// list and load
const ll = await T(`const l = await T.runner.list({}); const q = await T.runner.list({ q: '纸箱', offset: 0 }); const o = await T.runner.list({ offset: 1, limit: 1 }); const c = await T.runner.load(l.items[0].id);
  return { total: l.total, n: l.items.length, first: l.items[0].id, q: q.items.map((i) => i.title), o: o.items.length, ot: o.total, c: { id: c.id, msgs: c.messages.length, roles: c.messages.map((m) => m.role).join() } };`);
check('list (all, q, offset+limit) and load', ll.total === 2 && ll.n === 2 && ll.q.length === 1 && ll.q[0].includes('纸箱') && ll.o === 1 && ll.ot === 2 && ll.c.id === ll.first && ll.c.msgs >= 2, JSON.stringify(ll));

// send
const s1 = await T(`const r = T.rec(); const p = T.runner.send({ conversation: null, text: '你好，猫', images: [], options: { temperature: 0.5 }, thinking: true, system: '用中文', params: {} }, r.h); await p;
  const conv = await T.runner.load(r.start.conversation.id); const last = await J('/mock/llm/last');
  window.__c1 = { id: conv.id, user: conv.messages[0].id, asst: conv.messages[1].id };
  return { ev: r.ev.slice(0, 2).join() + '..' + r.ev[r.ev.length - 1], deltas: r.ev.filter((e) => e === 'delta').length, firstStart: r.ev[0] === 'start', gen: r.start.gen, done: r.end && r.end.message.variants[0].status, text: r.text === conv.messages[1].variants[0].content, reasoning: r.reasoning === conv.messages[1].variants[0].reasoning, sys: conv.system, machine: conv.messages[1].variants[0].machine, temp: last.last.temperature, title: conv.title, user: r.start.user && r.start.user.text };`);
check('send: start, deltas, done; the text assembled equals the stored one; plugin/machine defaulted, options and system carried', s1.firstStart && s1.deltas > 20 && s1.ev.endsWith('done') && s1.done === 'done' && s1.text && s1.reasoning && s1.sys === '用中文' && s1.machine === M1 && s1.temp === 0.5 && s1.user === '你好，猫' && /^g_/.test(s1.gen), JSON.stringify(s1));

// regenerate and edit
const re = await T(`const c = window.__c1; const r = T.rec(); await T.runner.regenerate({ conversation: c.id, message: c.asst, options: {}, thinking: true }, r.h);
  const conv = await T.runner.load(c.id); const a = conv.messages[1];
  return { variant: r.start.variant, user: r.start.user, variants: a.variants.length, active: a.active, last: r.ev[r.ev.length - 1], status: a.variants[1].status };`);
check('regenerate: a second variant, active', re.variant === 1 && re.user === null && re.variants === 2 && re.active === 1 && re.last === 'done' && re.status === 'done', JSON.stringify(re));
const ed = await T(`const c = window.__c1; const r = T.rec(); await T.runner.edit({ conversation: c.id, message: c.user, text: '改过的问题', images: [], options: {}, thinking: true }, r.h);
  const conv = await T.runner.load(c.id);
  window.__c1.asst = conv.messages[1].id;
  return { n: conv.messages.length, text: conv.messages[0].text, edited: !!conv.messages[0].edited, variants: conv.messages[1].variants.length, ans: conv.messages[1].variants[0].content.includes('改过的问题'), last: r.ev[r.ev.length - 1] };`);
check('edit: the user message changed, the variants of the old answer are gone (truncated), a new answer', ed.n === 2 && ed.text === '改过的问题' && ed.edited && ed.variants === 1 && ed.ans && ed.last === 'done', JSON.stringify(ed));

// setActive, removeMessage
const sa = await T(`const c = window.__c1; const r = T.rec(); await T.runner.regenerate({ conversation: c.id, message: c.asst }, r.h);
  const m = await T.runner.setActive(c.id, c.asst, 0); const conv = await T.runner.load(c.id);
  const gone = await T.runner.removeMessage(c.id, c.asst); const after = await T.runner.load(c.id);
  const gone2 = await T.runner.removeMessage(c.id, c.user); const after2 = await T.runner.load(c.id);
  let err = null; try { await T.runner.setActive(c.id, c.asst, 5); } catch (e) { err = e.message; }
  return { act: m.active, stored: conv.messages[1].active, n1: after.messages.length, n2: after2.messages.length, g: gone === undefined && gone2 === undefined, err };`);
check('setActive and removeMessage (an answer goes alone; errors surface)', sa.act === 0 && sa.stored === 0 && sa.n1 === 1 && sa.n2 === 0 && sa.g && !!sa.err, JSON.stringify(sa));

// patch, remove
const pr = await T(`const c = window.__c1; const s = await T.runner.patch(c.id, { title: '新标题', system: '改了' }); const conv = await T.runner.load(c.id);
  let e1 = null; try { await T.runner.patch(c.id, { title: '' }); } catch (e) { e1 = e.message; }
  const rm = await T.runner.remove(c.id); let e2 = null; try { await T.runner.load(c.id); } catch (e) { e2 = e.status; }
  return { s: s.title, conv: conv.system, e1, rm: rm === undefined, e2 };`);
check('patch (summary back, refusal text), remove (gone, 404 after)', pr.s === '新标题' && pr.conv === '改了' && pr.e1 === '标题不能为空' && pr.rm && pr.e2 === 404, JSON.stringify(pr));

// presets
const ps = await T(`const l0 = await T.runner.presets.list(); const a = await T.runner.presets.add('测试预设', '你是测试');
  let dup = null; try { await T.runner.presets.add('测试预设', 'x'); } catch (e) { dup = { m: e.message, s: e.status }; }
  const p = await T.runner.presets.patch(a.id, { name: '测试预设2', system: '改过' }); const l1 = await T.runner.presets.list(); const rm = await T.runner.presets.remove(a.id); const l2 = await T.runner.presets.list();
  return { n0: l0.length, a: a.name, dup, p: [p.name, p.system], n1: l1.length, has: l1.some((x) => x.name === '测试预设2'), rm: rm === undefined, n2: l2.length };`);
check('presets: list, add, duplicate refused with its text, patch, remove', ps.n0 === 2 && ps.a === '测试预设' && ps.dup && ps.dup.s === 409 && ps.dup.m === '已经有同名的预设了' && ps.p.join() === '测试预设2,改过' && ps.n1 === 3 && ps.has && ps.rm && ps.n2 === 2, JSON.stringify(ps));

// export and file urls
const ex = await T(`const l = await T.runner.list({}); const id = l.items[0].id; const r = await fetch(T.runner.exportUrl(id)); const t = await r.text();
  const f = await J('/api/chat/conversations/' + id); const img = f.messages.flatMap((m) => m.images || [])[0];
  const fu = img ? T.runner.fileUrl(img.file, 'thumb') : ''; const fr = fu ? await fetch(fu) : null;
  return { url: T.runner.exportUrl(id), ok: r.status, type: r.headers.get('content-type'), md: t.startsWith('# ') && t.includes('## 我'), fu, fs: fr && fr.status, plain: T.runner.fileUrl('a b.png') };`);
check('exportUrl fetched gives Markdown; fileUrl builds /api/chat/files/<name>[?size=]', ex.ok === 200 && /markdown/.test(ex.type) && ex.md && ex.url.startsWith('/api/chat/conversations/') && ex.plain === '/api/chat/files/a%20b.png' && (!ex.fu || (ex.fu.includes('?size=thumb') && ex.fs === 200)), JSON.stringify(ex));

// stop mid-stream
await J('/mock/llm?slow=200');
const st = await T(`const r = T.rec(); let stopped = null; const t0 = Date.now();
  const h = { ...r.h, delta: (d) => { r.h.delta(d); if (!stopped && r.ev.filter((e) => e === 'delta').length >= 3) stopped = T.runner.stop(r.gen); } };
  await T.runner.send({ conversation: null, text: '讲个长故事' }, h); const m = await stopped; const conv = await T.runner.load(r.start.conversation.id);
  window.__c2 = conv.id;
  const v = conv.messages[1].variants[0];
  return { ms: Date.now() - t0, end: r.ev[r.ev.length - 1], endStatus: r.end.message.variants[0].status, m: m.variants[0].status, stored: v.status, partial: v.content.length + v.reasoning.length > 0 && v.content.length < 200, deltas: r.ev.filter((e) => e === 'delta').length };`);
check('stop mid-stream: the message comes back stopped, the stream ends with done, the partial text is kept', st.m === 'stopped' && st.stored === 'stopped' && st.end === 'done' && st.endStatus === 'stopped' && st.partial && st.ms < 8000, JSON.stringify(st));

// refusals before the stream: 409 busy, 400 empty
const rf = await T(`const r1 = T.rec(); const run = T.runner.send({ conversation: window.__c2, text: '再来一个' }, r1.h);
  await new Promise((r) => setTimeout(r, 400));
  let busy = null; try { await T.runner.send({ conversation: window.__c2, text: '又来一个' }, T.rec().h); } catch (e) { busy = { m: e.message, s: e.status }; }
  await T.runner.stop(r1.gen); await run;
  let empty = null; try { await T.runner.send({ conversation: null, text: '   ' }, T.rec().h); } catch (e) { empty = { m: e.message, s: e.status }; }
  let opt = null; try { await T.runner.send({ conversation: null, text: 'x', options: { model: 'a' } }, T.rec().h); } catch (e) { opt = e.message; }
  return { busy, empty, opt };`);
check('refusals before the stream: 409 busy, 400 empty, 400 bad options: the panel\'s text is the Error message', rf.busy && rf.busy.s === 409 && rf.busy.m === '这个对话正在回答：先停止，或者等它答完' && rf.empty && rf.empty.s === 400 && rf.empty.m === '先写点什么' && /不能有 model/.test(rf.opt), JSON.stringify(rf));
const nr = await T(`await J('/mock/llm?ms=2'); const r = T.rec(); let e = null;
  await J('/mock/llm?undeploy=${M1}'); try { await T.runner.send({ conversation: null, text: 'hi' }, r.h); } catch (x) { e = { m: x.message, s: x.status }; }
  await J('/mock/llm?deploy=${M1}'); return e;`);
check('refusal: no machine runs the plugin (409 with the text)', nr && nr.s === 409 && nr.m.length > 4, JSON.stringify(nr));

// follow
await J('/mock/llm?slow=60');
const fo = await T(`const r1 = T.rec(); const run = T.runner.send({ conversation: null, text: '跟随测试' }, r1.h);
  await new Promise((r) => setTimeout(r, 500)); const r2 = T.rec(); const fol = T.runner.follow(r1.gen, r2.h); await Promise.all([run, fol]);
  const conv = await T.runner.load(r1.start.conversation.id); const full = conv.messages[1].variants[0].content;
  const r3 = T.rec(); await T.runner.follow(r1.gen, r3.h);
  const r4 = T.rec(); await T.runner.follow('g_nothere000000', r4.h);
  return { r2: r2.ev[0] + ',' + r2.ev[r2.ev.length - 1], r2sync: r2.ev.filter((e) => e === 'sync').length, text: r2.text === full && r1.text === full, r3: r3.ev.join(), r4: r4.ev.join(), gone: r4.end && r4.end.gone === true && !!r4.end.error };`);
check('follow(): a running gen gives sync, the rest and done, the text equals; an ended one sync+done; an unknown one error {gone}', fo.r2 === 'sync,done' && fo.r2sync === 1 && fo.text && fo.r3 === 'sync,done' && fo.r4 === 'error' && fo.gone, JSON.stringify(fo));

// a stream that ends without done: followed again after 1 s
await J('/mock/llm?slow=25');
const cut = await T(`const orig = window.fetch; let done = false;
  window.fetch = async (u, o) => { const res = await orig(u, o); if (done || u !== '/api/chat/send') return res; done = true;
    const rd = res.body.getReader(); let n = 0;
    return new Response(new ReadableStream({ async pull(c) { const x = await rd.read(); if (x.done || n >= 4) { rd.cancel(); c.close(); return; } n += 1; c.enqueue(x.value); } }), { status: res.status, headers: res.headers }); };
  const r = T.rec(); const t0 = Date.now(); try { await T.runner.send({ conversation: null, text: '断线测试' }, r.h); } finally { window.fetch = orig; }
  const conv = await T.runner.load(r.start.conversation.id); const full = conv.messages[1].variants[0].content;
  return { ms: Date.now() - t0, seq: r.ev.slice(0, 3).join() + '|' + r.ev.filter((e) => e === 'sync').length + '|' + r.ev[r.ev.length - 1], same: r.text === full, len: full.length };`);
check('a stream cut before done is followed again (sync, then the rest, done); the text is whole', cut.seq.endsWith('|1|done') && cut.same && cut.len > 100 && cut.ms >= 900, JSON.stringify(cut));

// 401 → showLogin, dispose aborts
const au = await T(`const orig = window.fetch; const sl = window.showLogin; let called = 0; window.showLogin = () => { called += 1; };
  window.fetch = async (u, o) => (String(u).startsWith('/api/chat/conversations') ? new Response('{"error":"x"}', { status: 401 }) : orig(u, o));
  let e = null; try { await T.runner.list({}); } catch (x) { e = x.message; } window.fetch = orig; window.showLogin = sl; return { called, e };`);
check('401 calls showLogin() and rejects', au.called === 1 && /登录/.test(au.e), JSON.stringify(au));
await J('/mock/llm?slow=100');
const di = await T(`const rn = PageRunners['openai-chat'](T.page); const r = T.rec(); const p = rn.send({ conversation: null, text: '会被中断' }, r.h);
  await new Promise((x) => setTimeout(x, 600)); rn.dispose(); const t0 = Date.now(); await p; return { ms: Date.now() - t0, ev: r.ev[r.ev.length - 1], gen: r.gen };`);
check('dispose() aborts the open stream (the promise ends at once, no done)', di.ms < 1500 && di.ev === 'delta', JSON.stringify(di));
await sleep(300);
await J('/mock/llm?ms=2');
await sleep(2500); // let the aborted gen finish on the mock

// options
const op = await T(`const ctx = { chat: { thinking: true, vision: true, model: 'qwen3-8b' }, settings: {}, machine: null };
  const withBuild = await T.runner.options({ mode: 'chat', values: { custom: false } }, ctx);
  const custom = await T.runner.options({ mode: 'chat', values: { custom: true, temperature: 0.6, top_p: 0.9, top_k: 40, min_p: 0.05, repeat_penalty: 1, presence_penalty: 0, max_tokens: 0 } }, ctx);
  const max = await T.runner.options({ mode: 'chat', values: { custom: true, temperature: 0.6, top_p: 0.9, top_k: 40, min_p: 0.05, repeat_penalty: 1, presence_penalty: 0, max_tokens: 256 } }, ctx);
  const sp2 = { ...T.spec }; delete sp2.build; const r2 = PageRunners['openai-chat'](T.mk(sp2));
  const plain = await r2.options({ mode: 'chat', values: { custom: true, temperature: 0.6, top_p: 0.9 } }, ctx);
  return { withBuild, custom: custom.options, max: max.options.max_tokens, plainKeys: Object.keys(plain.options), t: plain.options.temperature, c: plain.options.custom, hasBuild: !!T.spec.build };`);
check('options() with a build file: build.js in the build box → {options}', op.hasBuild && JSON.stringify(op.withBuild) === '{"options":{}}' && op.custom.temperature === 0.6 && op.custom.top_p === 0.9 && !('max_tokens' in op.custom) && op.max === 256, JSON.stringify(op));
check('options() without a build file: every input of the mode under its id, resolved', op.plainKeys.join() === 'custom,temperature,top_p,top_k,min_p,repeat_penalty,presence_penalty,max_tokens' && op.t === 0.6 && op.c === true, JSON.stringify(op));

// ---------- 4: PageParts.libraryPicker ----------
await ev(`window.__picked = null; PageParts.libraryPicker({ kind: 'image', room: 1, sections: ['uploads'], onPick: (items) => { window.__picked = items; } }); true`);
const gotGrid = await until(`document.querySelectorAll('.gen-picker .lib-item').length > 0`, 6000);
const n1 = await ev(`document.querySelectorAll('.gen-picker .lib-item').length`);
check('libraryPicker opens with the uploads', gotGrid && n1 > 0, `items ${n1}`);
await ev(`document.querySelector('.gen-picker .lib-item button').click(); true`);
await sleep(300);
const pk = await ev(`({ n: window.__picked && window.__picked.length, path: window.__picked && window.__picked[0] && window.__picked[0].path, open: document.querySelectorAll('.gen-picker').length })`);
check('picking an item calls onPick with it and closes (room 1)', pk.n === 1 && /^uploads\//.test(pk.path) && pk.open === 0, JSON.stringify(pk));
await ev(`window.__picked = null; PageParts.libraryPicker({ kind: 'image', room: 2, sections: ['uploads', 'generated'], onPick: (items) => { window.__picked = items; } }); true`);
await until(`document.querySelectorAll('.gen-picker .lib-item').length > 1`, 6000);
const tabs = await ev(`Array.from(document.querySelectorAll('.gen-picker [data-section]')).map((b) => b.dataset.section + ':' + b.getAttribute('aria-pressed'))`);
await ev(`(() => { const bs = document.querySelectorAll('.gen-picker .lib-item button'); bs[0].click(); bs[1].click(); return true; })()`);
const okTxt = await ev(`document.querySelector('.gen-picker button[type=submit]').textContent`);
await ev(`document.querySelector('.gen-picker button[type=submit]').click(); true`);
await sleep(300);
const pk2 = await ev(`({ n: window.__picked && window.__picked.length, open: document.querySelectorAll('.gen-picker').length })`);
check('libraryPicker with two sections and room 2: section buttons, 用这 2 张 calls onPick with 2', tabs.join() === 'uploads:true,generated:false' && okTxt === '用这 2 张' && pk2.n === 2 && pk2.open === 0, JSON.stringify({ tabs, okTxt, pk2 }));
// the old caller still works: an images input's 从素材库选 button
const old = await ev(`typeof PageParts.libraryPicker === 'function' && PageParts.images && typeof PageParts.images.create === 'function'`);
check('the images input keeps its picker (internal openLibraryPicker calls libraryPicker)', old === true);

// ---------- 5: the settings_changed note ----------
await ev(`(() => {
  const pg = { plugin: 'llama-chat', spec: { deploy_hint: '' }, pluginName: () => '对话模型', machines: () => PageGen.machineList('llama-chat'), machineKey: () => ${JSON.stringify(M1)}, webUiTitle: () => '',
    queue: () => null, selectMachine() {}, deploy: (k, again) => { window.__redeploy = [k, again]; }, deployOn() {}, variants: () => [], autoVariant: () => '', blocker: () => '' };
  window.__bar = PageParts.machineBar(pg); const box = document.createElement('div'); box.id = 'f1-bar'; box.append(window.__bar.el, window.__bar.note); document.body.prepend(box); window.__bar.update(); return true;
})()`);
const none = await ev(`({ hidden: __bar.note.hidden, text: __bar.note.textContent })`);
check('no settings_changed: the bar has no note', none.hidden === true, JSON.stringify(none));
await J('/mock/llm?settings_changed=1');
await until(`(state.machines.find((m) => m.session === 'grab-1765341021').instances.find((i) => i.plugin === 'llama-chat') || {}).settings_changed === true`, 6000);
await ev(`__bar.update(); true`);
const sc = await ev(`({ hidden: __bar.note.hidden, text: __bar.note.textContent, btn: Array.from(__bar.note.querySelectorAll('button')).filter((b) => !b.hidden && b.textContent).map((b) => b.textContent), err: __bar.note.classList.contains('error') })`);
check('settings_changed: the note 「设置改过了，重新部署后才用上」 with 「重新部署」', sc.hidden === false && sc.text.includes('「对话模型」的设置改过了，重新部署后才用上（现在用的还是部署时的设置）。') && sc.btn.join() === '重新部署' && !sc.err, JSON.stringify(sc));
await ev(`Array.from(__bar.note.querySelectorAll('button')).find((b) => !b.hidden && b.textContent === '重新部署').click(); true`);
await sleep(300);
check('the button redeploys this machine (page.deploy(key, true))', JSON.stringify(await ev(`window.__redeploy`)) === JSON.stringify([M1, true]));
await J('/mock/llm?settings_changed=0');
await until(`(state.machines.find((m) => m.session === 'grab-1765341021').instances.find((i) => i.plugin === 'llama-chat') || {}).settings_changed === false`, 6000);
await ev(`__bar.update(); true`);
check('settings_changed back to false: the note is gone', await ev(`__bar.note.hidden`) === true);

// the page's own bar, when chat.js has a page
if (hasLayout) {
  await J('/mock/llm?settings_changed=1');
  await until(`(state.machines.find((m) => m.session === 'grab-1765341021').instances.find((i) => i.plugin === 'llama-chat') || {}).settings_changed === true`, 6000);
  await sleep(500);
  const own = await ev(`(() => { const e = PAGES.get('llama-chat').el; return e ? e.textContent.includes('设置改过了') : null; })()`);
  check('the chat page\'s machine bar shows the note too', own === true);
  await J('/mock/llm?settings_changed=0');
}

// the other pages are untouched
const moss = await ev(`(() => { const p = PAGES.get('moss-image'); return { has: !!p, ok: !!p && typeof p.runner.waiting === 'function', mach: p ? p.machines().length : 0 }; })()`);
check('the MOSS page still works (comfyui runner, machines())', moss.has && moss.ok && moss.mach >= 1, JSON.stringify(moss));

const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log(failed.length ? 'SOME FAILED' : 'ALL PASS');
process.exit(0);
