// Smoke check of the stage 3 mock (docs/chat-speech.md §10.1): the llama-chat plugin, the fake llama-server, the chat engine API, the API tab's admin routes.
// usage: MOCK_WEB_DIST=../web/dist MOCK_CHAT=1 bash run_check.sh web/cdp_chatmock.mjs <out-dir>
import { mkdirSync } from 'node:fs';
import { browser, sleep } from '../cdplib.mjs';

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 900)); };
const b = await browser(9491, { width: 900, height: 700 });
const { send, ev } = b;
await send('Page.navigate', { url: `${MOCK}/mock/llm?reset=1&ms=2` }); // a same-origin page to fetch from
await sleep(500);
await ev(`(() => {
  window.J = async (url, method = 'GET', body) => {
    const r = await fetch(url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
    return { status: r.status, json: j, text: t, type: r.headers.get('content-type'), cd: r.headers.get('content-disposition'), cc: r.headers.get('cache-control') };
  };
  // reads an SSE answer to its end (or until stopAfter(events) says so); resolves the list of {ev, data}
  window.SSE = async (url, method, body, onEvent) => {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status !== 200 || !(r.headers.get('content-type') || '').startsWith('text/event-stream')) return { status: r.status, json: await r.json().catch(() => null), events: [] };
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = ''; const events = [];
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\\n\\n')) >= 0) {
        const raw = buf.slice(0, i); buf = buf.slice(i + 2);
        if (raw.startsWith(':')) continue;
        const e = { ev: (/^event: (.*)$/m.exec(raw) || [])[1], data: JSON.parse((/^data: (.*)$/m.exec(raw) || [])[1] || 'null') };
        events.push(e);
        if (onEvent) await onEvent(e, events);
      }
    }
    return { status: 200, events, headers: { xab: r.headers.get('x-accel-buffering'), cc: r.headers.get('cache-control') } };
  };
  window.EVS = []; // /api/events: chat and openai
  const es = new EventSource('/api/events');
  ['chat', 'openai'].forEach((n) => es.addEventListener(n, (e) => EVS.push({ ev: n, data: JSON.parse(e.data), t: Date.now() })));
  return true;
})()`);
const J = (url, method, body) => ev(`J(${JSON.stringify(url)}, ${JSON.stringify(method || 'GET')}, ${body === undefined ? 'undefined' : JSON.stringify(body)})`);
const SSE = (url, method, body) => ev(`SSE(${JSON.stringify(url)}, ${JSON.stringify(method)}, ${JSON.stringify(body)})`);
const M1 = 'default/grab-1765341021';
const M2 = 'default/grab-1765344444';
const kinds = (r) => r.events.map((e) => e.ev);

// ---------- the plugin ----------
const pl = (await J('/api/plugins')).json;
const lc = pl.plugins.find((p) => p.id === 'llama-chat');
check('llama-chat is listed with api, placeholder, page (layout chat, chat.placeholder), settings', !!lc && lc.api && lc.api.kind === 'openai-chat' && lc.api.path === '/v1' && lc.api.caps === 'llamacpp' && lc.api.model_setting === 'model_name' && lc.api.expose === true && lc.api.image_max_px === 1536 && lc.placeholder === null
  && lc.page && lc.page.layout === 'chat' && lc.page.runner === 'openai-chat' && lc.page.chat && lc.page.chat.max_images === 8 && lc.settings.model_name === 'qwen3-8b' && lc.settings_schema.some((s) => s.id === 'model_name' && s.pattern) && lc.problems.length === 0, JSON.stringify(lc && { api: lc.api, ph: lc.placeholder, chat: lc.page && lc.page.chat, probs: lc.problems }));
check('every plugin has placeholder (null)', pl.plugins.every((p) => p.placeholder === null));
const fileTxt = await J('/api/plugins/llama-chat/file?path=build.js');
check('build.js is served', fileTxt.status === 200 && fileTxt.text.includes('function build'), fileTxt.text.slice(0, 80));
const mach = (await J('/api/plugins/machines')).json.machines;
const m1 = mach.find((x) => x.session === 'grab-1765341021');
const m2 = mach.find((x) => x.session === 'grab-1765344444');
const li = m1.instances.find((i) => i.plugin === 'llama-chat');
check('llama-chat ready on machine 1 (env tag), not deployed on machine 2', li && li.phase === 'ready' && li.env.LLAMA_CPP_TAG === 'b13171' && !m2.instances.some((i) => i.plugin === 'llama-chat'), JSON.stringify(li));

// ---------- the fake llama-server ----------
const S = `/p/${M1}/llama-chat`;
const h1 = await J(`${S}/health`);
const pr = (await J(`${S}/props`)).json;
const mo = (await J(`${S}/v1/models`)).json;
check('fake llama-server: /health, /props, /v1/models', h1.status === 200 && pr.default_generation_settings.n_ctx === 32768 && pr.modalities.vision === true && pr.reasoning_effort_levels.join() === 'none,default' && mo.data[0].id === 'qwen3-0.6b', JSON.stringify(pr));
check('not deployed there: 503', (await J(`/p/${M2}/llama-chat/health`)).status === 503);
await J('/mock/llm?loading=1');
check('/health 503 while loading', (await J(`${S}/health`)).status === 503);
await J('/mock/llm?loading=0');
const direct = await ev(`(async () => {
  const r = await fetch('${S}/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], stream: true, stream_options: { include_usage: true } }) });
  const t = await r.text(); const lines = t.split('\\n\\n').filter(Boolean).map((x) => x.replace(/^data: /, ''));
  const objs = lines.filter((x) => x !== '[DONE]').map((x) => JSON.parse(x));
  const ns = await (await fetch('${S}/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) })).json();
  return { n: lines.length, last: lines[lines.length - 1], usage: objs.find((o) => o.usage), r: objs.filter((o) => o.choices[0] && o.choices[0].delta.reasoning_content).length, fin: objs.find((o) => o.choices[0] && o.choices[0].finish_reason), ns };
})()`);
check('direct completion: reasoning deltas, finish + timings, usage chunk, [DONE]; non-stream JSON', direct.last === '[DONE]' && direct.usage.usage.completion_tokens > 0 && direct.r > 0 && direct.fin.choices[0].finish_reason === 'stop' && direct.fin.timings.predicted_per_second > 0 && direct.ns.choices[0].message.content.includes('## ') && direct.ns.usage.prompt_tokens > 0, JSON.stringify(direct).slice(0, 400));

// ---------- caps ----------
const caps = await J(`/api/chat/caps?plugin=llama-chat&machine=${M1}`);
check('caps shape', caps.status === 200 && caps.json.ok && caps.json.model === 'qwen3-8b' && caps.json.n_ctx === 32768 && caps.json.vision === true && caps.json.thinking === 'switch' && caps.json.levels.join() === 'none,default' && caps.json.machine === M1, JSON.stringify(caps.json));
const caps2 = await J(`/api/chat/caps?plugin=llama-chat&machine=${M2}`);
check('caps on a machine without it: 409 with the text', caps2.status === 409 && /对话模型/.test(caps2.json.error), caps2.text);

// ---------- send: new conversation, thinking on ----------
const before = (await J('/api/chat/conversations')).json;
check('list shape (seeded: 2 conversations), newest first', before.total === 2 && before.items.length === 2 && before.items[0].updated >= before.items[1].updated && ['id', 'title', 'created', 'updated', 'plugin', 'model', 'count', 'preview', 'gen'].every((k) => k in before.items[0]), JSON.stringify(before.items[0]));
const s1 = await SSE('/api/chat/send', 'POST', { conversation: null, plugin: 'llama-chat', machine: M1, text: '猫为什么喜欢纸箱\n第二行', images: [], options: { temperature: 0.6 }, thinking: true, system: '你是助手。', params: { custom: true, temperature: 0.6 } });
const st1 = s1.events[0]; const dn1 = s1.events[s1.events.length - 1];
const ks = kinds(s1);
check('send streams start, delta (reasoning first, then content), done', s1.status === 200 && ks[0] === 'start' && ks[ks.length - 1] === 'done' && ks.slice(1, -1).every((k) => k === 'delta')
  && s1.events[1].data.r && s1.events.some((e) => e.ev === 'delta' && e.data.c) && s1.headers.xab === 'no' && /no-cache/.test(s1.headers.cc), JSON.stringify(ks.slice(0, 4)) + JSON.stringify(s1.headers));
const conv1 = st1.data.conversation.id;
check('start event: conversation Summary, user message, assistant message, variant, gen', /^c_[a-z0-9]{12}$/.test(conv1) && st1.data.conversation.title === '猫为什么喜欢纸箱' && st1.data.user.role === 'user' && st1.data.user.text.startsWith('猫') && st1.data.user.edited === null && Array.isArray(st1.data.user.images)
  && st1.data.message.role === 'assistant' && st1.data.message.variants[0].status === 'streaming' && st1.data.message.variants[0].gen === st1.data.gen && st1.data.variant === 0 && /^g_/.test(st1.data.gen) && st1.data.conversation.gen === st1.data.gen, JSON.stringify(st1.data).slice(0, 500));
const v1 = dn1.data.message.variants[0];
const streamedC = s1.events.filter((e) => e.data && e.data.c).map((e) => e.data.c).join('');
const streamedR = s1.events.filter((e) => e.data && e.data.r).map((e) => e.data.r).join('');
check('done event: the final variant', dn1.data.gen === st1.data.gen && v1.status === 'done' && v1.gen === null && v1.content === streamedC && v1.reasoning === streamedR && v1.content.includes('猫为什么喜欢纸箱') && v1.content.includes('<script>') && v1.finish === 'stop'
  && v1.usage.completion_tokens > 0 && v1.speed.predicted === 45.2 && v1.plugin === 'llama-chat' && v1.model === 'qwen3-8b' && v1.machine === M1 && v1.first_token_ms >= 0 && v1.reasoning_ms >= 0 && v1.thinking === true && v1.options.temperature === 0.6 && v1.error === null, JSON.stringify(v1).slice(0, 600));
const g1 = (await J(`/api/chat/conversations/${conv1}`)).json;
check('conversation JSON (§2.2): v, id, title, plugin, system, params, thinking, messages', g1.v === 1 && g1.id === conv1 && g1.system === '你是助手。' && g1.params.temperature === 0.6 && g1.thinking === true && g1.plugin === 'llama-chat' && g1.messages.length === 2 && g1.messages[1].active === 0 && g1.messages[1].variants[0].content === v1.content, JSON.stringify(g1).slice(0, 300));
const last1 = (await J('/mock/llm/last')).json.last;
check('request to llama-server: system first, model, stream, usage, options; no reasoning_effort when thinking is on', last1.messages[0].role === 'system' && last1.messages[1].role === 'user' && last1.model === 'qwen3-8b' && last1.stream === true && last1.stream_options.include_usage === true && last1.temperature === 0.6 && !('reasoning_effort' in last1), JSON.stringify(last1));

// ---------- thinking off ----------
const s2 = await SSE('/api/chat/send', 'POST', { conversation: conv1, plugin: 'llama-chat', machine: M1, text: '第二个问题', options: {}, thinking: false });
const v2 = s2.events[s2.events.length - 1].data.message.variants[0];
const last2 = (await J('/mock/llm/last')).json.last;
check('thinking off: no reasoning deltas, reasoning_effort none + enable_thinking false', s2.events.every((e) => !(e.data && e.data.r)) && v2.reasoning === '' && v2.thinking === false && last2.reasoning_effort === 'none' && last2.chat_template_kwargs.enable_thinking === false && v2.options.reasoning_effort === 'none', JSON.stringify(last2));
check('history in the request: earlier answer is content only (no reasoning)', last2.messages.filter((m) => m.role === 'assistant').length === 1 && !last2.messages.some((m) => /嗯，用户问的是/.test(JSON.stringify(m))), JSON.stringify(last2.messages.map((m) => m.role)));
await J('/mock/llm?levels=none,low,medium,high');
const caps3 = (await J(`/api/chat/caps?machine=${M1}`)).json;
await SSE('/api/chat/send', 'POST', { conversation: conv1, machine: M1, text: 'level', thinking: 'high' });
const last3 = (await J('/mock/llm/last')).json.last;
check('thinking level: caps thinking "levels"; reasoning_effort high is sent', caps3.thinking === 'levels' && last3.reasoning_effort === 'high', JSON.stringify(caps3));
await J('/mock/llm?levels=none,default');

// ---------- image ----------
const s3 = await SSE('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '这张图里是什么？', images: [{ lib: 'uploads/cg_ref01.png' }], thinking: false });
const u3 = s3.events[0].data.user; const v3 = s3.events[s3.events.length - 1].data.message.variants[0];
check('image part acknowledged: 我看到了 1 张图片', v3.content.startsWith('我看到了 1 张图片（data URL，'), v3.content.slice(0, 80));
check('stored image shape: file, name, lib, w, h, size', u3.images.length === 1 && /^[0-9a-f]{32}\.png$/.test(u3.images[0].file) && u3.images[0].name === 'cg_ref01.png' && u3.images[0].lib === 'uploads/cg_ref01.png' && u3.images[0].w > 0 && u3.images[0].h > 0 && u3.images[0].size > 0, JSON.stringify(u3.images));
const last4 = (await J('/mock/llm/last')).json.last;
const um = last4.messages.find((m) => m.role === 'user');
check('request carries [{type:text},{type:image_url data:image/png;base64}]', Array.isArray(um.content) && um.content[0].type === 'text' && um.content[1].type === 'image_url' && um.content[1].image_url.url.startsWith('data:image/png;base64,'), JSON.stringify(um).slice(0, 200));
const fl = await ev(`fetch('/api/chat/files/${u3.images[0].file}?size=thumb').then(async (r) => ({ s: r.status, t: r.headers.get('content-type'), c: r.headers.get('cache-control'), n: (await r.arrayBuffer()).byteLength }))`);
check('GET /api/chat/files/:name serves the picture, cached forever', fl.s === 200 && fl.t === 'image/png' && /immutable/.test(fl.c) && fl.n > 100, JSON.stringify(fl));
const up = await ev(`(async () => { const png = await (await fetch('/api/chat/files/${u3.images[0].file}')).arrayBuffer(); const r = await fetch('/api/library/upload?name=chatmock.png', { method: 'POST', body: png }); return r.json(); })()`);
const s3b = await SSE('/api/chat/send', 'POST', { conversation: s3.events[0].data.conversation.id, machine: M1, text: '用上传的图', images: [{ lib: up.path }], thinking: false });
check('a library upload is used as an attachment', s3b.events[0].data.user.images[0].lib === up.path && s3b.events[0].data.user.images[0].file === u3.images[0].file, JSON.stringify(s3b.events[0].data.user.images));
check('refused: non-picture library item (400), unknown item (404)',
  (await J('/api/chat/send', 'POST', { conversation: null, machine: M1, text: 'x', images: [{ lib: 'uploads/notes.txt' }] })).status === 400
  && (await J('/api/chat/send', 'POST', { conversation: null, machine: M1, text: 'x', images: [{ lib: 'uploads/nope.png' }] })).status === 404);
await J('/mock/llm?vision=0');
const noVis = await J('/api/chat/send', 'POST', { conversation: null, machine: M1, text: 'x', images: [{ lib: 'uploads/cg_ref01.png' }] });
check('model without vision: 400 with the text', noVis.status === 400 && noVis.json.error.startsWith('这个模型不能看图'), noVis.text);
await J('/mock/llm?vision=1');

// ---------- refusals ----------
const r400 = await J('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '  ', images: [] });
const rOpt = await J('/api/chat/send', 'POST', { conversation: null, machine: M1, text: 'x', options: { model: 'gpt' } });
const rMach = await J('/api/chat/send', 'POST', { conversation: null, machine: M2, text: 'x' });
check('refusals: 先写点什么, 参数里不能有 model, machine not ready 409', r400.status === 400 && r400.json.error === '先写点什么' && rOpt.status === 400 && /不能有 model/.test(rOpt.json.error) && rMach.status === 409 && /对话模型/.test(rMach.json.error), JSON.stringify([r400.json, rOpt.json, rMach.json]));
const nConvs = (await J('/api/chat/conversations')).json.total;
check('refused sends created no conversation', nConvs === before.total + 2 /* conv1 + image conv */, `${nConvs} vs ${before.total}`);

// ---------- stop mid-stream, a running conversation, resume ----------
await J('/mock/llm?ms=25');
const stopRun = await ev(`(async () => {
  let gen = null, convId = null, seen = 0; let busy = null, stopped = null, resumed = null, listGen = null;
  const r = await SSE('/api/chat/send', 'POST', { conversation: null, machine: '${M1}', text: '停下来测试', thinking: false }, async (e) => {
    if (e.ev === 'start') { gen = e.data.gen; convId = e.data.conversation.id; }
    if (e.ev === 'delta' && ++seen === 6) {
      busy = await J('/api/chat/send', 'POST', { conversation: convId, machine: '${M1}', text: '又来一条', thinking: false });
      listGen = (await J('/api/chat/conversations')).json.items.find((x) => x.id === convId).gen;
      const rs = SSE('/api/chat/gens/' + gen, 'GET'); // a second subscriber: sync, then the rest
      stopped = await J('/api/chat/gens/' + gen + '/stop', 'POST');
      resumed = await rs;
    }
  });
  return { r, gen, convId, busy, stopped, resumed, listGen };
})()`);
const lastEv = stopRun.r.events[stopRun.r.events.length - 1];
check('stop mid-stream: variant stopped with its partial text; the stream ends with done', stopRun.stopped.status === 200 && stopRun.stopped.json.message.variants[0].status === 'stopped' && stopRun.stopped.json.message.variants[0].content.length > 0 && stopRun.stopped.json.message.variants[0].content.length < 60 && lastEv.ev === 'done' && lastEv.data.message.variants[0].status === 'stopped' && stopRun.stopped.json.message.variants[0].gen === null, JSON.stringify(stopRun.stopped.json).slice(0, 400));
check('a running conversation refuses another send with 409; the list shows its gen', stopRun.busy.status === 409 && stopRun.busy.json.error.startsWith('这个对话正在回答') && stopRun.listGen === stopRun.gen, JSON.stringify([stopRun.busy, stopRun.listGen]));
check('GET /api/chat/gens/:gen: sync first, then ends with done', stopRun.resumed.events[0].ev === 'sync' && stopRun.resumed.events[0].data.gen === stopRun.gen && typeof stopRun.resumed.events[0].data.content === 'string' && kinds(stopRun.resumed).pop() === 'done', JSON.stringify(kinds(stopRun.resumed)));
const lateGen = await SSE(`/api/chat/gens/${stopRun.gen}`, 'GET');
check('a finished gen can still be read for 60 s (sync + done); unknown gen 404', kinds(lateGen).join() === 'sync,done' && (await J('/api/chat/gens/g_nope')).status === 404, JSON.stringify(kinds(lateGen)));
const afterStop = (await J(`/api/chat/conversations/${stopRun.convId}`)).json;
check('after stop the stored variant is stopped, gen null, conversation not running', afterStop.messages[1].variants[0].status === 'stopped' && afterStop.messages[1].variants[0].gen === null && (await J('/api/chat/conversations')).json.items.find((x) => x.id === stopRun.convId).gen === null);
await J('/mock/llm?ms=2');

// ---------- regenerate ----------
const msgA = g1.messages[1];
const cur = (await J(`/api/chat/conversations/${conv1}`)).json;
const rg = await SSE('/api/chat/regenerate', 'POST', { conversation: conv1, message: cur.messages[cur.messages.length - 1].id, machine: M1, thinking: false, options: {} });
const rgs = rg.events[0].data; const rgd = rg.events[rg.events.length - 1].data;
const afterRg = (await J(`/api/chat/conversations/${conv1}`)).json;
const lastAsst = afterRg.messages[afterRg.messages.length - 1];
check('regenerate: start has user null, a second variant is active', rgs.user === null && rgs.variant === 1 && rgd.message.variants.length === 2 && rgd.message.active === 1 && lastAsst.variants.length === 2 && lastAsst.active === 1, JSON.stringify([rgs.user, rgs.variant, lastAsst.active]));
// regenerate an earlier answer: the messages after it are deleted
const nBefore = afterRg.messages.length;
const rg2 = await SSE('/api/chat/regenerate', 'POST', { conversation: conv1, message: msgA.id, machine: M1, thinking: true });
const afterRg2 = (await J(`/api/chat/conversations/${conv1}`)).json;
check('regenerate of an earlier answer truncates what follows', nBefore > 2 && afterRg2.messages.length === 2 && afterRg2.messages[1].variants.length === 2 && afterRg2.messages[1].active === 1, `${nBefore} -> ${afterRg2.messages.length}`);
const pa = await J(`/api/chat/conversations/${conv1}/messages/${msgA.id}`, 'PATCH', { active: 0 });
check('PATCH message {active} switches the version', pa.status === 200 && pa.json.active === 0 && (await J(`/api/chat/conversations/${conv1}/messages/${msgA.id}`, 'PATCH', { active: 5 })).status === 400);

// ---------- edit and resend ----------
await SSE('/api/chat/send', 'POST', { conversation: conv1, machine: M1, text: '再问一句', thinking: false });
const mid = (await J(`/api/chat/conversations/${conv1}`)).json;
const ed = await SSE('/api/chat/edit', 'POST', { conversation: conv1, message: mid.messages[0].id, text: '改过的第一句', images: [], machine: M1, thinking: false, options: {} });
const edConv = (await J(`/api/chat/conversations/${conv1}`)).json;
check('edit: the user message has the new text and edited set; later messages gone; a new answer', mid.messages.length === 4 && edConv.messages.length === 2 && edConv.messages[0].text === '改过的第一句' && edConv.messages[0].edited > 0 && ed.events[0].data.user.id === mid.messages[0].id && edConv.messages[1].variants[0].status === 'done' && edConv.messages[1].variants[0].content.includes('改过的第一句') && edConv.messages[1].id !== mid.messages[1].id, JSON.stringify([mid.messages.length, edConv.messages.length]));
const del = await J(`/api/chat/conversations/${conv1}/messages/${edConv.messages[0].id}`, 'DELETE');
check('DELETE a user message takes its answer with it', del.status === 200 && (await J(`/api/chat/conversations/${conv1}`)).json.messages.length === 0);

// ---------- errors from the model ----------
await J('/mock/llm?fail=start');
const e1 = await SSE('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '会出错', thinking: false });
const e1v = e1.events[e1.events.length - 1];
check('fail=start: an error event with the message; variant error', e1v.ev === 'error' && e1v.data.error === 'mock: llama-server 出错了' && e1v.data.message.variants[0].status === 'error' && e1v.data.message.variants[0].error === e1v.data.error, JSON.stringify(e1v.data).slice(0, 300));
await J('/mock/llm?fail=mid');
const e2 = await SSE('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '中途出错', thinking: false });
const e2v = e2.events[e2.events.length - 1];
check('fail=mid: error after some deltas; the partial text is kept', e2v.ev === 'error' && e2v.data.message.variants[0].content.length > 0 && e2v.data.message.variants[0].status === 'error' && /出错/.test(e2v.data.error), JSON.stringify(e2v.data.error));
await J('/mock/llm?fail=ctx');
const e3 = await SSE('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '太长', thinking: false });
check('fail=ctx: the context-length text with the numbers', e3.events[e3.events.length - 1].data.error.includes('40000') && e3.events[e3.events.length - 1].data.error.includes('32768'), e3.events[e3.events.length - 1].data.error);
await J('/mock/llm?cut=1');
const e4 = await SSE('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '断开', thinking: false });
const e4v = e4.events[e4.events.length - 1];
check('cut=1: 和机器的连接断开了，回答不完整; the text so far stays', e4v.ev === 'error' && e4v.data.error === '和机器的连接断开了，回答不完整' && e4v.data.message.variants[0].content.length > 0, JSON.stringify(e4v.data.error));
const e5 = await SSE('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '好了', thinking: false });
check('hooks are one-shot: the next request is fine again', kinds(e5).pop() === 'done');

// ---------- rename, search, export, delete, events ----------
const pt = await J(`/api/chat/conversations/${stopRun.convId}`, 'PATCH', { title: '改了名字', system: '新的系统提示词', thinking: false });
check('PATCH conversation returns Summary and changes title, system, thinking', pt.status === 200 && pt.json.title === '改了名字' && pt.json.id === stopRun.convId && (await J(`/api/chat/conversations/${stopRun.convId}`)).json.system === '新的系统提示词' && (await J(`/api/chat/conversations/${stopRun.convId}`, 'PATCH', { title: 'x'.repeat(81) })).status === 400);
check('list ?q= matches the title case-insensitively', (await J('/api/chat/conversations?q=%E6%94%B9%E4%BA%86')).json.total === 1 && (await J('/api/chat/conversations?limit=1')).json.items.length === 1);
const ex = await J(`/api/chat/conversations/${stopRun.convId}/export`);
check('export: Markdown file with title, 系统提示词, 我, model, a stop note', ex.status === 200 && ex.type.startsWith('text/markdown') && /filename\*=UTF-8''/.test(ex.cd) && ex.text.startsWith('# 改了名字') && ex.text.includes('## 系统提示词') && ex.text.includes('> 新的系统提示词') && ex.text.includes('## 我 · ') && ex.text.includes('## qwen3-8b · ') && ex.text.includes('（回答被停止了）'), ex.text.slice(0, 300));
const exSeed = await J('/api/chat/conversations/c_seed00000001/export');
check('export with a picture and thinking', exSeed.text.includes('![cat.png](images/1-cat.png)') && exSeed.text.includes('<details><summary>思考过程'), exSeed.text.slice(0, 400));
const evsBefore = await ev('EVS.length');
const d1 = await J(`/api/chat/conversations/${stopRun.convId}`, 'DELETE');
await sleep(300);
const evs = await ev('EVS');
check('DELETE the conversation: {ok}, gone (404), chat event {id, deleted: true}', d1.json.ok === true && (await J(`/api/chat/conversations/${stopRun.convId}`)).status === 404 && evs.some((e) => e.ev === 'chat' && e.data.id === stopRun.convId && e.data.deleted === true));
const chatEv = evs.filter((e) => e.ev === 'chat' && e.data.id === conv1);
check('chat events came for conversation create/change/gen end (id only, throttled)', chatEv.length > 0 && chatEv.every((e) => e.data.id === conv1 && !e.data.deleted), `${chatEv.length}`);
// at most one per conversation per 500 ms, measured on the mock's own log (the browser's clock shifts with late deliveries)
const gaps = []; const byId = {};
((await J('/mock/chatstate')).json.events).filter((e) => e.id && !e.deleted).forEach((e) => { const k = e.id; if (byId[k]) gaps.push(e.t - byId[k]); byId[k] = e.t; });
check('chat events: the mock never sends two for one conversation within 500 ms (its own log)', gaps.every((g) => g >= 495), JSON.stringify(gaps.filter((g) => g < 495)));
// a running gen's first event is at its start, the last at its end
await J('/mock/llm?ms=10');
const nEv0 = (await ev('EVS.length'));
const e6 = await SSE('/api/chat/send', 'POST', { conversation: null, machine: M1, text: '事件', thinking: false });
await sleep(700);
const evs6 = (await ev('EVS')).slice(nEv0).filter((e) => e.ev === 'chat' && e.data.id === e6.events[0].data.conversation.id);
check('a gen sends chat events at its start and (after the gap) its end', evs6.length >= 2, `${evs6.length}`);
await J('/mock/llm?ms=2');

// ---------- presets ----------
const pl0 = (await J('/api/chat/presets')).json.items.length;
const pc = await J('/api/chat/presets', 'POST', { name: '总结', system: '把内容总结成三句话。' });
check('preset create: {id p_, name, system, created}', pc.status === 200 && /^p_[a-z0-9]{8}$/.test(pc.json.id) && pc.json.name === '总结' && pc.json.system === '把内容总结成三句话。' && pc.json.created > 0, pc.text);
check('preset list includes it; duplicate name 409; empty name 400', (await J('/api/chat/presets')).json.items.length === pl0 + 1 && (await J('/api/chat/presets', 'POST', { name: '总结', system: 'x' })).status === 409 && (await J('/api/chat/presets', 'POST', { name: ' ', system: 'x' })).status === 400);
const pp = await J(`/api/chat/presets/${pc.json.id}`, 'PATCH', { name: '总结2', system: '短一点。' });
check('preset update', pp.status === 200 && pp.json.name === '总结2' && pp.json.system === '短一点。' && (await J('/api/chat/presets')).json.items.find((x) => x.id === pc.json.id).name === '总结2');
const pd = await J(`/api/chat/presets/${pc.json.id}`, 'DELETE');
check('preset delete', pd.json.ok === true && (await J('/api/chat/presets')).json.items.length === pl0 && (await J(`/api/chat/presets/${pc.json.id}`, 'DELETE')).status === 404);

// ---------- the API tab ----------
const ov0 = (await J('/api/openai')).json;
check('GET /api/openai: base_path, tokens (TokenView), models (ModelView)', ov0.base_path === '/v1' && ov0.tokens.length === 2 && ['id', 'name', 'prefix', 'created', 'revoked_at', 'last_used', 'usage'].every((k) => k in ov0.tokens[0]) && ['requests', 'errors', 'prompt_tokens', 'completion_tokens', 'today', 'last30'].every((k) => k in ov0.tokens[0].usage)
  && ov0.models.length === 1 && ov0.models[0].id === 'qwen3-8b' && ov0.models[0].plugin === 'llama-chat' && ov0.models[0].instances[0].session === 'grab-1765341021' && 'inflight' in ov0.models[0].instances[0] && ov0.models[0].n_ctx === 32768 && ov0.models[0].vision === true, JSON.stringify(ov0).slice(0, 500));
const nOa = await ev('EVS.length');
const tc = await J('/api/openai/tokens', 'POST', { name: 'smoke' });
check('create token: cgk- + 40 letters/digits, shown once, item = TokenView with prefix', tc.status === 200 && /^cgk-[A-Za-z0-9]{40}$/.test(tc.json.token) && tc.json.item.name === 'smoke' && tc.json.item.prefix === tc.json.token.slice(0, 12) && tc.json.item.revoked_at === null && tc.json.item.usage.requests === 0, tc.text);
const lst = (await J('/api/openai')).json.tokens;
check('list has it, without the secret', lst.length === 3 && lst.some((t) => t.id === tc.json.item.id) && !JSON.stringify(lst).includes(tc.json.token));
check('duplicate name 400, empty name 400 (the Rust)', (await J('/api/openai/tokens', 'POST', { name: 'smoke' })).status === 400 && (await J('/api/openai/tokens', 'POST', { name: '' })).status === 400);
const tok = tc.json.token; const tid = tc.json.item.id;
const oai = await ev(`(async () => {
  const H = { Authorization: 'Bearer ${tok}', 'Content-Type': 'application/json' };
  const noAuth = await fetch('/v1/models'); const bad = await fetch('/v1/models', { headers: { Authorization: 'Bearer cgk-nope' } });
  const models = await (await fetch('/v1/models', { headers: H })).json();
  const pre = await fetch('/v1/chat/completions', { method: 'OPTIONS', headers: { 'Access-Control-Request-Headers': 'authorization,content-type' } });
  const comp = await fetch('/v1/chat/completions', { method: 'POST', headers: H, body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: '你好' }], thinking: false }) });
  const cj = await comp.json();
  const st = await fetch('/v1/chat/completions', { method: 'POST', headers: H, body: JSON.stringify({ model: 'qwen3-8b', stream: true, messages: [{ role: 'user', content: '流式' }] }) });
  const stt = await st.text();
  const badBody = await fetch('/v1/chat/completions', { method: 'POST', headers: H, body: JSON.stringify({ nope: 1 }) });
  return { noAuth: noAuth.status, noAuthBody: await noAuth.json(), bad: bad.status, models, pre: pre.status, preH: pre.headers.get('access-control-allow-origin'), cors: comp.headers.get('access-control-allow-origin'), comp: comp.status, cj, stt, badBody: badBody.status };
})()`);
check('/v1: 401 without/with a wrong token, models list, CORS preflight, completion (model name resolved to the one that runs), stream ends [DONE] with no usage chunk, 400',
  oai.noAuth === 401 && oai.noAuthBody.error.code === 'invalid_api_key' && oai.bad === 401 && oai.models.data[0].id === 'qwen3-8b' && oai.models.data[0].meta.plugin === 'llama-chat' && oai.pre === 204 && oai.preH === '*' && oai.cors === '*' && oai.comp === 200 && oai.cj.model === 'qwen3-8b' && oai.cj.choices[0].message.content.includes('你问的是')
  && oai.stt.trim().endsWith('[DONE]') && !oai.stt.includes('"usage"') && oai.badBody === 400, JSON.stringify(v1).slice(0, 500));
await sleep(200);
const us = (await J(`/api/openai/tokens/${tid}/usage?days=30`)).json;
const tvAfter = (await J('/api/openai')).json.tokens.find((t) => t.id === tid);
check('usage per day: 30 days zero-filled; today has 3 requests (2 ok + the 400), 1 error, tokens counted; TokenView sums', us.days.length === 30 && us.days.filter((d) => d.requests > 0).length === 1 && us.days[0].day === new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) && us.days[0].requests === 3 && us.days[0].errors === 1 && us.days[0].prompt_tokens > 0 && us.days[0].completion_tokens > 0
  && tvAfter.usage.requests === 3 && tvAfter.usage.today.requests === 3 && tvAfter.usage.last30.requests === 3 && tvAfter.last_used > 0, JSON.stringify([us, tvAfter.usage]));
const seedUse = (await J('/api/openai/tokens/t_seed0001/usage?days=30')).json;
check('seeded token usage: days newest first, each {day, requests, errors, prompt_tokens, completion_tokens}', seedUse.days.length === 30 && seedUse.days.filter((d) => d.requests > 0).length === 4 && seedUse.days[0].day > seedUse.days[1].day && ['day', 'requests', 'errors', 'prompt_tokens', 'completion_tokens'].every((k) => k in seedUse.days[0]) && (await J('/api/openai/tokens/t_seed0001/usage?days=2')).json.days.length === 2);
const rn = await J(`/api/openai/tokens/${tid}`, 'PATCH', { name: 'smoke2' });
check('rename token', rn.status === 200 && rn.json.name === 'smoke2');
check('delete of a live token is refused (先吊销这个令牌)', (await J(`/api/openai/tokens/${tid}`, 'DELETE')).status === 409 && (await J(`/api/openai/tokens/${tid}`, 'DELETE')).json.error === '先吊销这个令牌');
const rv = await J(`/api/openai/tokens/${tid}/revoke`, 'POST');
const afterRev = await ev(`fetch('/v1/models', { headers: { Authorization: 'Bearer ${tok}' } }).then((r) => r.status)`);
check('revoke: revoked_at set, the token stops working at once, the record and its usage stay', rv.status === 200 && rv.json.revoked_at > 0 && afterRev === 401 && (await J(`/api/openai/tokens/${tid}/usage`)).json.days.filter((d) => d.requests > 0).length === 1);
check('delete a revoked token removes it and its usage', (await J(`/api/openai/tokens/${tid}`, 'DELETE')).json.ok === true && (await J(`/api/openai/tokens/${tid}/usage`)).status === 404 && (await J('/api/openai')).json.tokens.length === 2);
await sleep(300);
const oaEv = (await ev('EVS')).slice(nOa).filter((e) => e.ev === 'openai');
const oaLog = (await J('/mock/chatstate')).json.events.filter((e) => e.openai);
check('openai events came (token create, usage), and the mock sent them at most one per 5 s (its own log)', oaEv.length >= 1 && oaLog.every((e, i) => i === 0 || e.t - oaLog[i - 1].t >= 4995), `${oaEv.length}`);

// ---------- chatstate hook ----------
const cs = (await J('/mock/chatstate')).json;
check('/mock/chatstate: conversations, presets, tokens (with secret), usage, events, llm.last', cs.conversations.length >= 3 && cs.presets.length === 2 && cs.tokens.length === 2 && cs.tokens[0].secret.startsWith('cgk-') && cs.seed_token === cs.tokens[0].secret && cs.events.length > 0 && cs.llm.count > 0 && cs.llm.last.messages.length > 0, Object.keys(cs).join());
const rs = (await J('/mock/chatstate?reset=1')).json;
check('/mock/chatstate?reset=1 seeds again (2 conversations, 2 presets, 2 tokens); ?reset=1&seed=0 empties', rs.conversations.length === 2 && rs.presets.length === 2 && rs.tokens.length === 2 && (await J('/mock/chatstate?reset=1&seed=0')).json.conversations.length === 0);
// a machine can be deployed through the hook
await J(`/mock/llm?deploy=${M2}`);
check('/mock/llm?deploy=machine makes llama-chat ready there (caps work), undeploy removes it', (await J(`/api/chat/caps?machine=${M2}`)).status === 200 && (await J(`/mock/llm?undeploy=${M2}`)).status === 200 && (await J(`/api/chat/caps?machine=${M2}`)).status === 409);
await J('/mock/chatstate?reset=1');
const errs = b.errors.filter((x) => !/Failed to load resource/.test(x));
check('no script errors in the page', errs.length === 0, errs.slice(0, 3).join(' | '));
const fails = results.filter((r) => r[0] === 'FAIL');
console.log(fails.length ? `FAILED ${fails.length}/${results.length}` : `ALL PASS (${results.length})`);
b.close();
process.exit(0);
