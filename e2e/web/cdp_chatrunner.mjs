// Browser check of the chat runner of the React front end (web/src/lib/chat), in headless Chrome, against a mock panel.
//
//   cd web && npx vite build --config vite.chatrunner.config.ts
//   cd e2e && node web/cdp_chatrunner.mjs [out-dir]
//
// The check starts its own mock panel (MOCK_CHAT=1, MOCK_NOW, port 18096; the environment variable CHATRUNNER_PORT_A
// overrides it) and stops it, and its browser, at the end. The runner (the bundle of web/vite.chatrunner.config.ts,
// injected as `window.ChatRunnerNew`) runs in a bare page of the mock, with what the panel's page gives a runner: the plugin's
// page spec (normalizePage of the plugin's `page` as the mock serves it), the inputs of a mode and their resolving come from
// the page logic of web/src/lib/page (out/page-dist/pagecore.js, `window.PageCoreNew`; `cd web && npx vite build --config
// vite.page.config.ts`), passed as web/src/pages/create/chat/controller.ts passes them; the machine list is a reduced one,
// kept fresh by a poll of the harness.
// For every step the check records what the runner returned or threw (message, status, auth, kind), the requests
// the runner made (method, address, headers, body, credentials, whether it had an abort signal) and what its
// handlers were given, in what order. What is bound to differ is taken out first: ids made by the panel (renamed in
// order of appearance), the times it stamps, how the network cut up a stream (deltas of one kind next to each other
// are one), and the text of an answer that was stopped half way (only whether there is some). Then the record is
// compared value by value with the recording of the old runner (golden/chatrunner.json). Besides, every step has
// expectations of its own (what the old checks e2e/cdp_f1.mjs and e2e/cdp_chatmock.mjs asserted of the runner and the
// chat API), so that a wrong recording cannot pass alone.
//
// The recording was made from the old front end (the `openai-chat` runner of static/runners.js, gone now) at commit
// 4493bd1, just before it was deleted, in the form in which it was compared (after the normalising above). A wanted
// change of behaviour (or of the steps, of the page logic, or of the plugin's page) is made by renewing the recording with
// the new runner, on purpose: from e2e/, `RECORD=1 node web/cdp_chatrunner.mjs out/web-chatrunner`, then read `git diff` of
// web/golden/chatrunner.json before committing it. With RECORD=1 nothing is compared, and a step that ended in a harness
// error writes nothing.
//
// Not moved over from those two checks (they are about the page, the mock or the HTTP API itself, not the runner):
// cdp_f1: the order of the 创作 sub-pages, the chat page's hooks and stub, pageOnChat, PageGen.normalizePage, the
// libraryPicker, the settings_changed note; cdp_chatmock: the plugin's listing, the fake llama-server, the raw API
// (the answers of the engine read with fetch, the pictures, the chat events and their throttling), the API tab (tokens,
// usage, /v1), and the /mock hooks themselves.
// Not made by the mock, so not played here: a 413 or a 401 of the panel (a stand-in for `fetch` in the page plays
// them), a gen that ends while it is followed (the stand-in answers 404), and a build box that lost a source (the
// unit tests of the module play it).
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from '../cdplib.mjs';
import { checks, untilFn } from './checklib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, '..');
const REPO = resolve(E2E, '..');
const NEW_JS = resolve(E2E, 'out', 'chatrunner-dist', 'chatrunner.js');
const PAGE_JS = resolve(E2E, 'out', 'page-dist', 'pagecore.js');
const GOLDEN = resolve(HERE, 'golden', 'chatrunner.json');
const OUT = resolve(process.argv[2] || join(E2E, 'out', 'chatrunner-check'));
mkdirSync(OUT, { recursive: true });
if (!existsSync(NEW_JS)) {
  console.error('the new module is not built: cd web && npx vite build --config vite.chatrunner.config.ts');
  process.exit(2);
}
if (!existsSync(PAGE_JS)) {
  console.error('the page logic is not built: cd web && npx vite build --config vite.page.config.ts');
  process.exit(2);
}
const PORT_A = Number(process.env.CHATRUNNER_PORT_A) || 18096;
const MOCK_NOW = String(Date.UTC(2026, 11, 15, 2, 0, 0)); // 2026-12-15 10:00 in Beijing

// ---------------------------------------------------------------- the mock panel

const mocks = []; // { proc, port }: only the ones started here
// The mock takes the folder of static/ only to find the repository (plugins) and buildbox.html; it serves no page of it here.
function startMock(port) {
  const log = [];
  const proc = spawn(process.execPath, ['mock/mock.js', join(REPO, 'static')], {
    cwd: E2E,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MOCK_PORT: String(port), MOCK_CHAT: '1', MOCK_MACHINES: '2', MOCK_WORK_MACHINE: '1', MOCK_NOW },
  });
  proc.stdout.on('data', (d) => log.push(String(d)));
  proc.stderr.on('data', (d) => log.push(String(d)));
  mocks.push({ proc, port, log });
  return proc;
}
function stopMocks() {
  for (const m of mocks) {
    const pid = m.proc.pid;
    if (!pid || m.proc.exitCode !== null) continue;
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      else m.proc.kill('SIGKILL');
    } catch { /* gone already */ }
  }
}
async function waitMock(port) {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/me`); if (r.ok) return; } catch { /* starting */ }
    await sleep(200);
  }
  throw new Error(`the mock on ${port} did not start`);
}

// ---------------------------------------------------------------- the page's side: the harness

// Everything here runs in the page. No back quotes and no ${ }: it is a raw template string.
const HARNESS = String.raw`(async () => {
  const M1 = 'default/grab-1765341021';
  const M2 = 'default/grab-1765344444';
  const origFetch = window.fetch.bind(window);
  const reqs = [];
  const stubs = [];
  let loginCalls = 0;
  window.showLogin = () => { loginCalls += 1; };
  // a record of the requests of the runner, and stand-ins for single requests
  window.fetch = (u, o) => {
    const url = String(u);
    const init = o || {};
    if (url.startsWith('/api/chat') || /^\/api\/plugins\/[^/]+\/file/.test(url)) {
      let body;
      try { body = init.body ? JSON.parse(init.body) : undefined; } catch (e) { body = String(init.body); }
      reqs.push({ t: performance.now(), method: init.method || 'GET', url, headers: Object.assign({}, init.headers || {}), cred: init.credentials, signal: !!init.signal, body });
    }
    const i = stubs.findIndex((s) => s.test(url, init));
    if (i >= 0) {
      const s = stubs[i];
      stubs.splice(i, 1);
      return s.make(origFetch, u, init);
    }
    return origFetch(u, o);
  };
  const stub = (test, make) => { stubs.push({ test, make }); };
  const respond = (status, body, type) => () => Promise.resolve(new Response(body, { status, headers: type ? { 'Content-Type': type } : {} }));
  const te = new TextEncoder();
  /** A made-up SSE answer: the text split at the given places. */
  const synth = (text, cuts) => {
    const bytes = te.encode(text);
    const parts = [];
    let at = 0;
    cuts.concat([bytes.length]).forEach((c) => { parts.push(bytes.slice(at, c)); at = c; });
    return () => Promise.resolve(new Response(new ReadableStream({ start(c) { parts.forEach((p) => c.enqueue(p)); c.close(); } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
  };
  /** The real answer, cut after n delta events (a lost connection). */
  const truncating = (n) => async (orig, u, init) => {
    const res = await orig(u, init);
    const rd = res.body.getReader();
    const dec = new TextDecoder();
    let acc = '';
    return new Response(new ReadableStream({
      async pull(c) {
        const x = await rd.read();
        if (x.done) { c.close(); return; }
        c.enqueue(x.value);
        acc += dec.decode(x.value, { stream: true });
        if ((acc.match(/event: delta/g) || []).length >= n) { rd.cancel(); c.close(); }
      },
    }), { status: res.status, headers: res.headers });
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms) => {
    const end = Date.now() + (ms || 10000);
    while (Date.now() < end) { if (await fn()) return true; await sleep(100); }
    return false;
  };
  const J = async (u, m, b) => {
    const r = await origFetch(u, { method: m || 'GET', headers: b === undefined ? {} : { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { return t; }
  };
  // ---- what the panel's page gives a runner: the plugin, the machines (kept fresh by a poll); the spec, the inputs of a mode
  // and their resolving are the page logic of web/src/lib/page (PageCoreNew), as the chat page's controller passes them
  const getJson = async (u) => (await origFetch(u)).json();
  const plugin = ((await getJson('/api/plugins')).plugins || []).find((p) => p.id === 'llama-chat');
  let machines = (await getJson('/api/plugins/machines')).machines;
  setInterval(async () => { try { machines = (await getJson('/api/plugins/machines')).machines; } catch (e) { /* the next poll */ } }, 100);
  /** The machines with this plugin's instance; deploy identifies the deployment (the panel's nonce, else when it became ready). */
  const machineList = () => (machines ? machines.map((m) => {
    const i = (m.instances || []).find((x) => x.plugin === 'llama-chat') || null;
    return {
      key: m.account + '/' + m.session, session: m.session, label: m.label,
      instance: i && { phase: i.phase, connected: !!i.connected, nonce: i.nonce || '', started_at: i.started_at || 0, ready_at: i.ready_at || 0, deploy: i.nonce || ((i.started_at || 0) + ':' + (i.ready_at || 0)) },
    };
  }) : null);
  /** The deployment id of the llama-chat instance on a machine as the page holds it now: null while there is none. */
  const deployOf = (key) => { const m = (machineList() || []).find((x) => x.key === key); return m && m.instance ? m.instance.deploy : null; };
  /**
   * Waits until a NEW deployment (an id that is not prev) is in the page's machine list, ready and connected, and
   * has been seen so on two polls in a row. A change of the id is not enough: the page gets "the instance is gone"
   * (null) and "the new instance" as two events, and the first one alone already differs from prev.
   */
  const deployed = async (key, prev, ms) => {
    let seen = null;
    let n = 0;
    return until(() => {
      const m = (machineList() || []).find((x) => x.key === key);
      const i = m && m.instance;
      const id = i && i.deploy && i.deploy !== prev && i.phase === 'ready' && i.connected ? i.deploy : null;
      n = id && id === seen ? n + 1 : (id ? 1 : 0);
      seen = id;
      return n >= 2;
    }, ms || 10000);
  };
  const settle = async (id) =>until(async () => { const l = await J('/api/chat/conversations?limit=100'); const c = l.items.find((x) => x.id === id); return !c || !c.gen; }, 15000);
  const canonErr = (e) => ({ __error: true, isError: e instanceof Error, name: e && e.name, message: e && e.message, status: e && e.status, auth: e && e.auth, kind: e && e.kind, input: e && e.input });
  const fail = async (p) => { try { return { resolved: await p }; } catch (e) { return canonErr(e); } };
  const collapse = (names) => names.filter((n, i) => i === 0 || n !== names[i - 1]);
  /** Deltas of one kind next to each other are one: how the network cut the stream is not the runner's business. */
  const merge = (ev) => {
    const out = [];
    ev.forEach(([n, d]) => {
      const last = out[out.length - 1];
      if (n === 'delta' && last && last[0] === 'delta' && (('c' in last[1]) === ('c' in d))) {
        last[1] = Object.assign({}, last[1], { c: 'c' in d ? last[1].c + d.c : undefined, r: 'r' in d ? last[1].r + d.r : undefined });
        if (last[1].c === undefined) delete last[1].c;
        if (last[1].r === undefined) delete last[1].r;
      } else out.push([n, JSON.parse(JSON.stringify(d))]);
    });
    return out;
  };
  const recorder = () => {
    const r = { ev: [], text: '', reasoning: '', gen: null, start: null, end: null };
    const on = (n) => (d) => {
      r.ev.push([n, d]);
      if (d && d.gen) r.gen = d.gen;
      if (n === 'sync') { r.text = d.content; r.reasoning = d.reasoning; }
      if (n === 'delta') { r.text += d.c || ''; r.reasoning += d.r || ''; }
      if (n === 'start') r.start = d;
      if (n === 'done' || n === 'error') r.end = d;
    };
    r.h = { start: on('start'), sync: on('sync'), delta: on('delta'), done: on('done'), error: on('error') };
    r.names = () => r.ev.map((e) => e[0]);
    r.deltas = () => r.ev.filter((e) => e[0] === 'delta').length;
    r.strict = () => ({ events: merge(r.ev), text: r.text, reasoning: r.reasoning });
    /** Only what does not depend on when the stream was cut or stopped. */
    r.loose = () => ({ names: collapse(r.names()), start: r.start, end: r.end, hasText: !!r.text, hasReasoning: !!r.reasoning });
    return r;
  };

  // ---- what the two sides differ in: how a runner is made
  const spec0 = window.PageCoreNew.normalizePage(plugin.page);
  const basePage = (sp) => ({ plugin: 'llama-chat', spec: sp, pluginName: () => '对话模型', machineKey: () => M1, machines: () => machineList(), machine: () => null, list: () => null, setting: () => undefined, defaultOf: () => undefined });
  const newRunner = (sp) => {
    const page = basePage(sp || spec0);
    return window.ChatRunnerNew.createChatRunner(Object.assign(page, {
      onUnauthorized: () => window.showLogin(),
      pluginPackage: () => plugin && plugin.package,
      modeInputs: (s, m) => window.PageCoreNew.modeInputs(s, m),
      resolve: (i, v, p) => window.PageCoreNew.resolve(i, v, p),
    }));
  };

  // ---- the record of a step
  const TIME_KEYS = { created: 1, updated: 1, at: 1, started: 1, ended: 1, first_token_ms: 1, reasoning_ms: 1, edited: 1 };
  const maps = { c: new Map(), m: new Map(), g: new Map(), p: new Map() };
  const maskIds = (s) => s.replace(/\b([cmgp])_(?!seed)([a-z0-9]{8,12})\b/g, (all, k, id) => {
    const map = maps[k];
    if (!map.has(id)) map.set(id, map.size + 1);
    return k + '#' + map.get(id);
  });
  const norm = (v, key) => {
    if (v === undefined) return undefined;
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v === 'number') return key in TIME_KEYS ? '<n>' : v;
    if (Array.isArray(v)) return v.map((x) => norm(x));
    if (typeof v === 'object') { const o = {}; Object.keys(v).forEach((k) => { o[k] = norm(v[k], k); }); return o; }
    return String(v);
  };
  const finalize = (v) => (v === undefined ? undefined : JSON.parse(maskIds(JSON.stringify(norm(v)))));
  const H = { M1, M2, S: {}, J, stub, respond, synth, truncating, sleep, until, settle, fail, collapse, recorder, newRunner, spec0, deployOf, deployed, loginCalls: () => loginCalls, R: null, origin: location.origin };
  H.R = newRunner(spec0);
  window.__H = H;
  window.__step = async (name, src, opts) => {
    const fn = (0, eval)(src);
    const start = reqs.length;
    let res;
    let threw;
    try { res = await fn(H); } catch (e) { threw = canonErr(e); }
    const slice = reqs.slice(start);
    const t0 = slice.length ? slice[0].t : 0;
    const x = res && res.__x;
    if (res) { res = Object.assign({}, res); delete res.__x; }
    const rec = {
      res, threw, login: loginCalls,
      reqs: slice.map((q) => ({ method: q.method, url: q.url, headers: q.headers, cred: q.cred, signal: q.signal, body: q.body, after: opts.timing && (q.url.startsWith('/api/chat/gens/') || q.url === '/api/chat/send') ? Math.round((q.t - t0) / 1000) : undefined })),
    };
    return JSON.stringify({ rec: finalize(rec), x: finalize(x) });
  };
  return true;
})()`;

// ---------------------------------------------------------------- the steps (each function runs in the page)

// The steps are plain functions; their text is sent to the page (they must not use anything of this file).
const steps = [];
/** step(name, fn, { timing, ex: [[what, (rec, x) => boolean]] }) */
const step = (name, fn, opts = {}) => steps.push({ name, fn, timing: !!opts.timing, ex: opts.ex || [] });

step('the members of the runner', async ({ R }) => {
  const k = Object.keys(R).sort();
  return { keys: k, types: k.map((x) => typeof R[x]), preset: Object.keys(R.presets).sort(), presetTypes: Object.keys(R.presets).sort().map((x) => typeof R.presets[x]), kind: R.kind };
}, {
  ex: [['the interface of §4.4: kind openai-chat and every function', (r) => r.res.kind === 'openai-chat' && ['caps', 'list', 'load', 'patch', 'remove', 'send', 'regenerate', 'edit', 'follow', 'stop', 'setActive', 'removeMessage', 'options', 'exportUrl', 'fileUrl', 'dispose'].every((k) => r.res.keys.includes(k) && r.res.types[r.res.keys.indexOf(k)] === 'function') && ['list', 'add', 'patch', 'remove'].every((k) => r.res.presetTypes[r.res.preset.indexOf(k)] === 'function')]],
});

step('caps: the machine, cached; another machine; the default machine', async ({ R, M1, M2, fail }) => {
  const a = R.caps(M1);
  const b = R.caps(M1);
  const c = R.caps();
  const d = R.caps(null);
  const v = await a;
  const e1 = await fail(R.caps(M2));
  const e2 = await fail(R.caps(M2));
  return { v, same: [a === b, a === c, a === d], e1, e2, again: await R.caps(M1) };
}, {
  ex: [
    ['caps: the machine\'s caps (model, context, vision, thinking switch), the same promise for the same machine', (r) => r.res.v.ok && r.res.v.model === 'qwen3-8b' && r.res.v.n_ctx === 32768 && r.res.v.vision === true && r.res.v.thinking === 'switch' && r.res.same.every(Boolean)],
    ['caps: a machine without the plugin rejects with the text (409), and is asked again after a failure', (r) => r.res.e1.status === 409 && /对话模型/.test(r.res.e1.message) && r.res.e2.status === 409 && r.reqs.filter((q) => q.url.includes('machine=default%2Fgrab-1765344444')).length === 2 && r.reqs.filter((q) => q.url.includes('grab-1765341021')).length === 1],
  ],
});

step('list: all, search, offset and limit, defaults', async ({ R, fail }) => {
  const all = await R.list({});
  const none = await R.list();
  const q = await R.list({ q: '纸箱', offset: 0 });
  const nomatch = await R.list({ q: 'Z-不会有这个标题' });
  const o = await R.list({ offset: 1, limit: 1 });
  const far = await R.list({ offset: 5 });
  const junk = await R.list({ limit: 'abc', offset: 'x' });
  const lim = await R.list({ limit: 1 });
  return { all, same: JSON.stringify(none) === JSON.stringify(all), q: q.items.map((i) => i.title), qt: q.total, nomatch, o, far, junk: junk.items.length, lim: lim.items.length, err: await fail(R.list({ q: 'x', offset: -1 })) };
}, {
  ex: [['list: all (2 seeded), q, offset+limit', (r) => r.res.all.total === 2 && r.res.all.items.length === 2 && r.res.q.length === 1 && r.res.q[0].includes('纸箱') && r.res.o.items.length === 1 && r.res.o.total === 2 && r.res.same && r.res.nomatch.total === 0 && r.res.far.items.length === 0 && r.res.lim === 1 && r.res.junk === 2]],
});

step('load: a seeded conversation, a missing one', async ({ R, fail }) => {
  const c = await R.load('c_seed00000001');
  return { c, missing: await fail(R.load('c_nothere00000')) };
}, { ex: [['load: the conversation, and 404 with the text for a missing one', (r) => r.res.c.id === 'c_seed00000001' && r.res.c.messages.length >= 2 && r.res.missing.status === 404 && r.res.missing.message === '找不到这个对话']] });

step('send: a new conversation with system prompt, parameters, options and thinking', async ({ R, S, J, recorder }) => {
  await J('/mock/llm?reset=1&ms=2');
  const r = recorder();
  const p = R.send({ conversation: null, text: '你好，猫', images: [], options: { temperature: 0.5 }, thinking: true, system: '用中文', params: { custom: true } }, r.h);
  const ret = await p;
  S.c1 = r.start.conversation.id;
  S.u1 = r.start.user.id;
  S.a1 = r.start.message.id;
  const conv = await R.load(S.c1);
  const last = await J('/mock/llm/last');
  return { ret: ret === undefined, run: r.strict(), conv, last: last.last, __x: { deltas: r.deltas(), names: r.names(), gen: r.start.gen, textSame: r.text === conv.messages[1].variants[0].content, reasonSame: r.reasoning === conv.messages[1].variants[0].reasoning } };
}, {
  ex: [
    ['send: start, deltas (reasoning first, then content), done; the text assembled equals the stored one', (r, x) => x.names[0] === 'start' && x.names.at(-1) === 'done' && x.deltas > 20 && x.textSame && x.reasonSame && r.res.run.events.map((e) => e[0]).join() === 'start,delta,delta,done' && 'r' in r.res.run.events[1][1] && 'c' in r.res.run.events[2][1] && /^g#\d+$/.test(r.res.run.events[0][1].gen)],
    ['send: plugin and machine defaulted, options and system carried, the title is the first line', (r) => r.reqs[0].body.plugin === 'llama-chat' && r.reqs[0].body.machine === 'default/grab-1765341021' && r.res.conv.system === '用中文' && r.res.conv.messages[1].variants[0].machine === 'default/grab-1765341021' && r.res.last.temperature === 0.5 && r.res.run.events[0][1].user.text === '你好，猫' && r.res.conv.params.custom === true && r.res.conv.title === '你好，猫'],
    ['send: thinking on sends no reasoning_effort; the system prompt is the first message of the request', (r) => !('reasoning_effort' in r.res.last) && r.res.last.messages[0].role === 'system' && r.res.last.messages[1].role === 'user' && r.res.last.stream === true],
  ],
});

step('send: a second message in the conversation, thinking off, max tokens', async ({ R, S, J, recorder }) => {
  const r = recorder();
  await R.send({ conversation: S.c1, text: '再问一句', thinking: false, options: { max_tokens: 40 } }, r.h);
  const conv = await R.load(S.c1);
  S.a2 = conv.messages[3].id;
  S.u2 = conv.messages[2].id;
  const last = await J('/mock/llm/last');
  return { run: r.strict(), conv, last: last.last };
}, {
  ex: [['send: no reasoning deltas with thinking off, reasoning_effort none and enable_thinking false; earlier answer is content only; max_tokens finish length', (r) => r.res.run.events.every((e) => e[0] !== 'delta' || !('r' in e[1])) && r.res.conv.messages[3].variants[0].reasoning === '' && r.res.conv.messages[3].variants[0].thinking === false && r.res.last.reasoning_effort === 'none' && r.res.last.chat_template_kwargs.enable_thinking === false && r.res.last.max_tokens === 40 && r.res.conv.messages.length === 4 && r.res.last.messages.filter((m) => m.role === 'assistant').length === 1 && r.res.conv.messages[3].variants[0].finish === 'length']],
});

step('patch: rename, system prompt, thinking, params; refusals', async ({ R, S, fail }) => {
  const s = await R.patch(S.c1, { title: '新标题', system: '改了', thinking: true, params: { custom: false } });
  const conv = await R.load(S.c1);
  return { s, conv: { title: conv.title, system: conv.system, thinking: conv.thinking, params: conv.params }, empty: await fail(R.patch(S.c1, { title: '' })), long: await fail(R.patch(S.c1, { title: 'x'.repeat(100) })), bad: await fail(R.patch(S.c1, { params: 5 })), missing: await fail(R.patch('c_nothere00000', { title: 'x' })) };
}, { ex: [['patch: the summary comes back, the stored conversation changed, the refusal\'s text is the Error message', (r) => r.res.s.title === '新标题' && r.res.conv.system === '改了' && r.res.empty.message === '标题不能为空' && r.res.empty.status === 400 && r.res.missing.status === 404]] });

step('regenerate: a second version; setActive; refusals', async ({ R, S, recorder, fail }) => {
  const r = recorder();
  await R.regenerate({ conversation: S.c1, message: S.a2, options: {}, thinking: true }, r.h);
  const conv = await R.load(S.c1);
  const a = conv.messages[3];
  const m0 = await R.setActive(S.c1, S.a2, 0);
  const m1 = await R.setActive(S.c1, S.a2, 1);
  return {
    run: r.strict(), variants: a.variants.length, active: a.active, status: a.variants[1].status, m0: m0.active, m1: m1.active,
    bad: await fail(R.setActive(S.c1, S.a2, 5)), onUser: await fail(R.setActive(S.c1, S.u2, 0)), missing: await fail(R.setActive(S.c1, 'm_nothere0000', 0)),
    regenUser: await fail(R.regenerate({ conversation: S.c1, message: S.u2 }, recorder().h)),
    regenMissing: await fail(R.regenerate({ conversation: S.c1, message: 'm_nothere0000' }, recorder().h)),
    noConv: await fail(R.regenerate({ message: S.a2 }, recorder().h)),
  };
}, { ex: [['regenerate: start has user null and variant 1, two versions, the new one active; setActive switches; errors surface with the text', (r) => r.res.run.events[0][1].user === null && r.res.run.events[0][1].variant === 1 && r.res.variants === 2 && r.res.active === 1 && r.res.status === 'done' && r.res.m0 === 0 && r.res.m1 === 1 && r.res.bad.status === 400 && r.res.bad.message === '没有这个版本' && r.res.regenUser.message === '只能重新生成回答' && r.res.regenMissing.status === 404 && r.res.noConv.message === '缺少对话']] });

step('regenerate: an earlier answer cuts what follows it', async ({ R, S, recorder }) => {
  const r = recorder();
  await R.regenerate({ conversation: S.c1, message: S.a1 }, r.h);
  const conv = await R.load(S.c1);
  S.a1 = conv.messages[1].id;
  return { run: r.strict(), n: conv.messages.length, variants: conv.messages[1].variants.length, active: conv.messages[1].active };
}, { ex: [['regenerate of an earlier answer truncates what follows', (r) => r.res.n === 2 && r.res.variants === 2 && r.res.active === 1]] });

step('edit: a new text, the later messages go, a new answer; refusals', async ({ R, S, recorder, fail }) => {
  const r = recorder();
  await R.edit({ conversation: S.c1, message: S.u1, text: '改过的问题', images: [], options: {}, thinking: true }, r.h);
  const conv = await R.load(S.c1);
  S.a1 = conv.messages[1].id;
  return {
    run: r.strict(), n: conv.messages.length, text: conv.messages[0].text, edited: !!conv.messages[0].edited, variants: conv.messages[1].variants.length, ans: conv.messages[1].variants[0].content.includes('改过的问题'),
    onAsst: await fail(R.edit({ conversation: S.c1, message: S.a1, text: 'x' }, recorder().h)), empty: await fail(R.edit({ conversation: S.c1, message: S.u1, text: '' }, recorder().h)),
    missing: await fail(R.edit({ conversation: S.c1, message: 'm_nothere0000', text: 'x' }, recorder().h)),
  };
}, { ex: [['edit: the user message changed, the old answer\'s versions are gone, a new answer; refusals', (r) => r.res.n === 2 && r.res.text === '改过的问题' && r.res.edited && r.res.variants === 1 && r.res.ans && r.res.run.events.at(-1)[0] === 'done' && r.res.onAsst.message === '只能修改自己发的消息' && r.res.empty.message === '先写点什么' && r.res.missing.status === 404]] });

step('removeMessage: an answer alone, a user message with its answer; remove the conversation', async ({ R, S, fail }) => {
  const a = await R.removeMessage(S.c1, S.a1);
  const after = await R.load(S.c1);
  const u = await R.removeMessage(S.c1, S.u1);
  const after2 = await R.load(S.c1);
  const missing = await fail(R.removeMessage(S.c1, S.u1));
  const rm = await R.remove(S.c1);
  return { a: a === undefined, n1: after.messages.length, u: u === undefined, n2: after2.messages.length, missing, rm: rm === undefined, gone: await fail(R.load(S.c1)), again: await fail(R.remove(S.c1)) };
}, { ex: [['removeMessage (an answer goes alone, a user message takes its answer), remove: 404 afterwards', (r) => r.res.a && r.res.n1 === 1 && r.res.u && r.res.n2 === 0 && r.res.missing.status === 404 && r.res.rm && r.res.gone.status === 404 && r.res.again.status === 404]] });

step('stop: in the middle of an answer; stopping an unknown gen', async ({ R, S, J, recorder, fail, collapse }) => {
  await J('/mock/llm?ms=40');
  const r = recorder();
  let stopped = null;
  const h = Object.assign({}, r.h, { delta: (d) => { r.h.delta(d); if (!stopped && r.deltas() >= 3) stopped = R.stop(r.gen); } });
  await R.send({ conversation: null, text: '讲个长故事' }, h);
  const m = await stopped;
  S.c2 = r.start.conversation.id;
  const conv = await R.load(S.c2);
  const v = conv.messages[1].variants[0];
  const again = await R.stop(r.gen);
  const unknown = await fail(R.stop('g_nothere00000'));
  const loose = r.loose();
  return { names: collapse(r.names()), endStatus: r.end.message.variants[0].status, m: m.variants[0].status, stored: v.status, gen: v.gen, again: again.variants[0].status, unknown, hasText: loose.hasText || loose.hasReasoning, __x: { partial: v.content.length + v.reasoning.length > 0 && v.content.length < 200 } };
}, { ex: [['stop mid-stream: the message comes back stopped, the stream ends with done, the partial text is kept; an unknown gen is a 404 with the text', (r, x) => r.res.m === 'stopped' && r.res.stored === 'stopped' && r.res.names.at(-1) === 'done' && r.res.endStatus === 'stopped' && x.partial && r.res.gen === null && r.res.unknown.status === 404 && r.res.unknown.message === '这个回答已经结束了']] });

step('a running conversation refuses; the other refusals before the stream; no machine', async ({ R, S, J, recorder, fail, until, M1, deployOf, deployed }) => {
  await J('/mock/llm?ms=60');
  const r1 = recorder();
  const run = R.send({ conversation: S.c2, text: '再来一个' }, r1.h);
  // the stream is really running (the panel has the gen, the first delta came) before the second send is tried
  await until(() => r1.gen && r1.deltas() >= 1, 20000);
  const busy = await fail(R.send({ conversation: S.c2, text: '又来一个' }, recorder().h));
  const listed = (await J('/api/chat/conversations?limit=100')).items.find((i) => i.id === S.c2).gen === r1.gen;
  const stopped = await R.stop(r1.gen);
  await run;
  await J('/mock/llm?ms=2');
  // how much of the answer had come when the stop arrived is real time (60 ms a piece): only whether there was text is compared
  const partless = (o) => JSON.parse(JSON.stringify(o, (k, v) => ((k === 'content' || k === 'reasoning') && typeof v === 'string' ? (v ? '<text>' : '') : v)));
  const rec = {
    busy, listed, stopped: stopped.variants[stopped.variants.length - 1].status, run: Object.assign(r1.loose(), { end: partless(r1.loose().end) }),
    empty: await fail(R.send({ conversation: null, text: '   ' }, recorder().h)),
    opt: await fail(R.send({ conversation: null, text: 'x', options: { model: 'a' } }, recorder().h)),
    optArr: await fail(R.send({ conversation: null, text: 'x', options: [1] }, recorder().h)),
    big: await fail(R.send({ conversation: null, text: 'x', options: { blob: 'x'.repeat(17000) } }, recorder().h)),
    longSys: await fail(R.send({ conversation: null, text: 'x', system: 'x'.repeat(20001) }, recorder().h)),
    noConv: await fail(R.send({ conversation: 'c_nothere00000', text: 'x' }, recorder().h)),
    otherPlugin: await fail(R.send({ plugin: 'moss-image', conversation: null, text: 'x' }, recorder().h)),
    otherMachine: await fail(R.send({ machine: 'default/grab-1765344444', conversation: null, text: 'x' }, recorder().h)),
    noBody: await fail(R.send(undefined, recorder().h)),
    nullBody: await fail(R.send(null, recorder().h)),
  };
  const before = JSON.stringify((await J('/mock/chatstate')).conversations.length);
  const was = deployOf(M1);
  await J('/mock/llm?undeploy=' + M1);
  rec.noMachine = await fail(R.send({ conversation: null, text: 'hi' }, recorder().h));
  await J('/mock/llm?deploy=' + M1);
  await deployed(M1, was, 10000);
  rec.created = before === JSON.stringify((await J('/mock/chatstate')).conversations.length);
  return rec;
}, {
  ex: [
    ['refusals before the stream: 409 busy, 400 empty, 400 bad options: the panel\'s text is the Error message and .status is the code', (r) => r.res.busy.status === 409 && r.res.busy.message === '这个对话正在回答：先停止，或者等它答完' && r.res.empty.status === 400 && r.res.empty.message === '先写点什么' && /不能有 model/.test(r.res.opt.message) && r.res.listed && r.res.stopped === 'stopped' && r.res.big.status === 400 && r.res.longSys.status === 400 && r.res.noConv.status === 404 && r.res.created],
    ['refusal: no machine runs the plugin (409 with the text); another plugin 400', (r) => r.res.noMachine.status === 409 && r.res.noMachine.message.length > 4 && r.res.otherPlugin.status === 400 && r.res.otherMachine.status === 409],
  ],
});

step('caps follow the deployment of the machine', async ({ R, J, M1, deployOf, deployed }) => {
  const a = await R.caps(M1);
  const before = deployOf(M1);
  await J('/mock/llm?undeploy=' + M1);
  await J('/mock/llm?deploy=' + M1);
  const changed = await deployed(M1, before, 10000);
  const b = await R.caps(M1);
  const c = await R.caps(M1);
  return { a, b, changed, same: b === c };
}, { ex: [['a new deployment of the machine (the previous step made one) asks for the caps again, the same deployment does not', (r) => r.res.changed && r.res.same && r.reqs.filter((q) => q.url.startsWith('/api/chat/caps')).length === 2]] });

step('errors of the model: fail=1, fail=mid, fail=ctx, cut=1 (each once)', async ({ R, J, recorder, fail }) => {
  const out = {};
  for (const hook of ['fail=1', 'fail=mid', 'fail=ctx', 'cut=1']) {
    await J('/mock/llm?' + hook);
    const r = recorder();
    const err = await fail(R.send({ conversation: null, text: '钩子 ' + hook }, r.h));
    out[hook] = { err, run: r.strict(), end: r.end };
  }
  await J('/mock/llm?ms=2');
  const r = recorder();
  await R.send({ conversation: null, text: '一切正常' }, r.h);
  out.after = { names: r.names().at(-1) };
  return out;
}, {
  ex: [
    ['fail=start: an error event with the message; the variant is error', (r) => r.res['fail=1'].run.events.at(-1)[0] === 'error' && r.res['fail=1'].run.events.at(-1)[1].error === 'mock: llama-server 出错了' && r.res['fail=1'].end.message.variants[0].status === 'error'],
    ['fail=mid: error after some deltas, the partial text is kept; fail=ctx: the context-length text with the numbers', (r) => r.res['fail=mid'].run.events.at(-1)[0] === 'error' && r.res['fail=mid'].end.message.variants[0].content.length + r.res['fail=mid'].end.message.variants[0].reasoning.length > 0 && r.res['fail=ctx'].end.error.includes('40000') && r.res['fail=ctx'].end.error.includes('32768')],
    ['cut=1: 和机器的连接断开了，回答不完整, the text so far stays; the hooks are one-shot', (r) => r.res['cut=1'].end.error === '和机器的连接断开了，回答不完整' && r.res.after.names === 'done' && Object.values(r.res).slice(0, 4).every((x) => x.err.resolved === undefined)],
  ],
});

step('follow: a running gen, an ended one, an unknown one', async ({ R, J, recorder, until, collapse, fail }) => {
  await J('/mock/llm?ms=15');
  const r1 = recorder();
  const run = R.send({ conversation: null, text: '跟随测试' }, r1.h);
  // follow a stream that is running: its gen is known and some deltas came (many more are to come at 15 ms each)
  await until(() => r1.gen && r1.deltas() >= 2, 20000);
  const r2 = recorder();
  const fol = R.follow(r1.gen, r2.h);
  await Promise.all([run, fol]);
  const conv = await R.load(r1.start.conversation.id);
  const full = conv.messages[1].variants[0].content;
  const r3 = recorder();
  await R.follow(r1.gen, r3.h);
  const r4 = recorder();
  const ret = await R.follow('g_nothere000000', r4.h);
  const quiet = await R.follow('g_nothere000000');
  const refused = await fail(R.follow('g_nothere000000', { error: () => { throw new Error('handler bug'); } }));
  await J('/mock/llm?ms=2');
  return { r1: collapse(r1.names()), r2: collapse(r2.names()), same: r2.text === full && r1.text === full, r3: r3.strict(), r4: r4.strict(), ret: ret === undefined, quiet: quiet === undefined, refused: refused.resolved === undefined, __x: { syncs: r2.names().filter((n) => n === 'sync').length } };
}, { ex: [['follow(): a running gen gives sync, the rest and done, the text equals; an ended one sync+done; an unknown one error {gone}', (r, x) => r.res.r2.join() === 'sync,delta,done' && x.syncs === 1 && r.res.same && r.res.r3.events.map((e) => e[0]).join() === 'sync,done' && r.res.r4.events.map((e) => e[0]).join() === 'error' && r.res.r4.events[0][1].gone === true && !!r.res.r4.events[0][1].error && r.res.r4.events[0][1].message === null && r.res.ret && r.res.quiet]] });

step('a stream cut before done is followed again after 1 s', async ({ R, J, stub, truncating, recorder, collapse, settle }) => {
  await J('/mock/llm?ms=15');
  stub((u, o) => u === '/api/chat/send' && o.method === 'POST', truncating(3));
  const r = recorder();
  await R.send({ conversation: null, text: '断线测试' }, r.h);
  const conv = await R.load(r.start.conversation.id);
  const full = conv.messages[1].variants[0].content;
  await settle(conv.id);
  await J('/mock/llm?ms=2');
  return { names: collapse(r.names()), same: r.text === full, end: r.end, __x: { len: full.length } };
}, { timing: true, ex: [['a stream cut before done is followed again (sync, then the rest, done); the text is whole; the follow came a second later', (r, x) => r.res.names.join() === 'start,delta,sync,delta,done' && r.res.same && x.len > 100 && r.reqs.length === 3 && r.reqs[0].method === 'POST' && r.reqs[1].url.startsWith('/api/chat/gens/') && r.reqs[1].after === 1]] });

step('following after a cut: a network error, then a 503, then the stream', async ({ R, J, stub, truncating, respond, recorder, collapse, settle }) => {
  await J('/mock/llm?ms=15');
  stub((u, o) => u === '/api/chat/send' && o.method === 'POST', truncating(3));
  stub((u) => u.startsWith('/api/chat/gens/'), () => Promise.reject(new TypeError('Failed to fetch')));
  stub((u) => u.startsWith('/api/chat/gens/'), respond(503, JSON.stringify({ error: '机器忙' }), 'application/json'));
  const r = recorder();
  await R.send({ conversation: null, text: '重试测试' }, r.h);
  const conv = await R.load(r.start.conversation.id);
  await settle(conv.id);
  await J('/mock/llm?ms=2');
  return { names: collapse(r.names()), same: r.text === conv.messages[1].variants[0].content };
}, { timing: true, ex: [['the retries wait 1 s, then 2 s (requests at 0, 1, 3, 7 s); the answer ends whole', (r) => r.res.names.join() === 'start,delta,sync,done' && r.res.same && r.reqs.filter((q) => q.url.startsWith('/api/chat/gens/')).map((q) => q.after).join() === '1,3,7']] });

step('following after a cut: the gen is gone (404)', async ({ R, J, stub, truncating, respond, recorder, collapse, settle }) => {
  await J('/mock/llm?ms=15');
  stub((u, o) => u === '/api/chat/send' && o.method === 'POST', truncating(3));
  stub((u) => u.startsWith('/api/chat/gens/'), respond(404, JSON.stringify({ error: '这个回答已经结束了' }), 'application/json'));
  const r = recorder();
  const ret = await R.send({ conversation: null, text: '消失测试' }, r.h);
  await settle(r.start.conversation.id);
  await J('/mock/llm?ms=2');
  return { names: collapse(r.names()), end: r.end, ret: ret === undefined };
}, { timing: true, ex: [['a gen that is gone ends the stream with error {gone: true, message: null, error}', (r) => r.res.names.join() === 'start,delta,error' && r.res.end.gone === true && r.res.end.message === null && r.res.end.error === '这个回答已经结束了，正在重新读取对话' && r.res.ret]] });

step('the lines of a stream as the SSE rules read them (made-up answer)', async ({ R, stub, synth, recorder }) => {
  const g = 'g_synth0000001';
  const text = ': hello\r\n\r\n'
    + 'event: start\r\ndata: ' + JSON.stringify({ gen: g, conversation: { id: 'c_synth0000001' }, user: null, message: { id: 'm_synth000001' }, variant: 0 }) + '\r\n\r\n'
    + 'event: delta\ndata: {"gen":"' + g + '","c":"猫喜欢纸箱"}\n\n'
    + 'event:delta\ndata:{"gen":"' + g + '",\ndata:"r":"想一想"}\n\n'
    + ': a comment between\nevent: delta\ndata: not json\n\n'
    + 'event: weird\ndata: {"a":1}\n\n'
    + 'event: delta\ndata: [1,2]\n\n'
    + 'data: {"gen":"' + g + '","plain":1}\n\n'
    + 'event: sync\n\n'
    + 'event: done\ndata: {"gen":"' + g + '","message":null}';
  // cut inside a multi-byte character, in the middle of a line and between CR and LF
  const bytes = new TextEncoder().encode(text);
  const cuts = [30, 61, 62, 150, 151, 152, 200, bytes.length - 3];
  stub((u, o) => u === '/api/chat/send' && o.method === 'POST', synth(text, cuts));
  stub((u) => u === '/api/chat/gens/' + g, synth('event: done\ndata: {"gen":"' + g + '","message":{"id":"m_synth000001"}}\n\n', [5]));
  const r = recorder();
  const msg = [];
  await R.send({ conversation: null, text: 'x' }, Object.assign({}, r.h, { message: (d) => msg.push(d), weird: (d) => msg.push(['weird', d]) }));
  return { run: r.strict(), msg };
}, { timing: true, ex: [['the stream is read by the SSE rules; an event without its blank line is not dispatched, so the gen is followed', (r) => r.res.run.events.map((e) => e[0]).join() === 'start,delta,delta,done' && r.res.msg.length === 2 && r.reqs[1].url.startsWith('/api/chat/gens/g#') && r.reqs[1].after === 1]] });

step('a lapsed login: 401 and the redirect to the panel page', async ({ R, stub, respond, fail, loginCalls, origin }) => {
  const out = { start: loginCalls() };
  stub((u) => u.includes('q=stub401'), respond(401, '{"error":"x"}', 'application/json'));
  out.list = await fail(R.list({ q: 'stub401' }));
  out.afterList = loginCalls();
  stub((u, o) => u === '/api/chat/send' && o.method === 'POST', respond(401, '', ''));
  out.send = await fail(R.send({ conversation: null, text: 'x' }, {}));
  out.afterSend = loginCalls();
  stub((u) => u.startsWith('/api/chat/caps') && u.includes('stub'), () => { const res = new Response('{"ok":true}', { status: 200 }); Object.defineProperty(res, 'redirected', { value: true }); Object.defineProperty(res, 'url', { value: origin + '/' }); return Promise.resolve(res); });
  out.redirect = await fail(R.caps('stub/redirect'));
  out.afterRedirect = loginCalls();
  stub((u) => u.includes('q=stubredir'), () => { const res = new Response('{"total":0,"items":[]}', { status: 200 }); Object.defineProperty(res, 'redirected', { value: true }); Object.defineProperty(res, 'url', { value: origin + '/api/chat/conversations' }); return Promise.resolve(res); });
  out.otherRedirect = await fail(R.list({ q: 'stubredir' }));
  out.afterOther = loginCalls();
  return out;
}, { ex: [['401 calls showLogin() and rejects with the login message and .auth; a redirect to / the same; another redirect is no login problem', (r) => r.res.list.auth === true && /登录/.test(r.res.list.message) && r.res.afterList === r.res.start + 1 && r.res.send.auth === true && r.res.afterSend === r.res.start + 2 && r.res.redirect.auth === true && r.res.afterRedirect === r.res.start + 3 && r.res.otherRedirect.resolved.total === 0 && r.res.afterOther === r.res.start + 3]] });

step('what else the panel can answer: 413, 500, bad JSON, an empty body', async ({ R, stub, respond, fail }) => {
  const out = {};
  stub((u, o) => u === '/api/chat/send' && o.method === 'POST', respond(413, '<html>Request Entity Too Large</html>', 'text/html'));
  out.e413 = await fail(R.send({ conversation: null, text: 'x' }, {}));
  stub((u) => u.includes('c_stub50000000'), respond(500, 'oops', 'text/plain'));
  out.e500 = await fail(R.load('c_stub50000000'));
  stub((u) => u.includes('c_stubjson0000'), respond(200, '{not json', 'application/json'));
  out.badJson = await fail(R.load('c_stubjson0000'));
  stub((u) => u.includes('c_stubempty000'), respond(200, '', ''));
  out.empty = await fail(R.load('c_stubempty000'));
  stub((u) => u.includes('c_stubjson5000'), respond(502, '{"error":""}', 'application/json'));
  out.e502 = await fail(R.load('c_stubjson5000'));
  stub((u) => u.includes('c_stubobj00000'), respond(409, '{"error":{"a":1}}', 'application/json'));
  out.eObj = await fail(R.load('c_stubobj00000'));
  stub((u) => u.includes('presets'), respond(200, '{"items":5}', 'application/json'));
  out.presetsBad = await fail(R.presets.list());
  stub((u) => u.includes('presets'), respond(200, 'null', 'application/json'));
  out.presetsNull = await fail(R.presets.list());
  stub((u) => u.includes('/stop'), respond(200, 'null', 'application/json'));
  out.stopNull = await fail(R.stop('g_stub00000000'));
  stub((u) => u.includes('/stop'), respond(200, '{"ok":true}', 'application/json'));
  out.stopNoMessage = await fail(R.stop('g_stub00000000'));
  return out;
}, { ex: [['a refusal without the panel\'s own text says 面板返回 HTTP <status>; a body that is not JSON is null', (r) => r.res.e413.message === '面板返回 HTTP 413' && r.res.e413.status === 413 && r.res.e500.message === '面板返回 HTTP 500' && r.res.badJson.resolved === null && r.res.empty.resolved === null && r.res.e502.message === '面板返回 HTTP 502' && Array.isArray(r.res.presetsBad.resolved) && r.res.stopNull.resolved === null]] });

step('dispose: aborts the open stream, empties the caps cache', async ({ S, J, M1, newRunner, recorder, until, settle }) => {
  await J('/mock/llm?ms=100');
  const rn = newRunner();
  await rn.caps(M1);
  await rn.caps(M1);
  const r = recorder();
  const p = rn.send({ conversation: null, text: '会被中断' }, r.h);
  // the stream is open and has delivered deltas (100 ms apart) before it is disposed
  await until(() => r.deltas() >= 2, 20000);
  const t0 = performance.now();
  const ret = rn.dispose();
  await p;
  const ms = performance.now() - t0;
  await J('/mock/llm?ms=2');
  S.cDisposed = r.start.conversation.id;
  await settle(S.cDisposed);
  await rn.caps(M1);
  const r2 = recorder();
  await rn.send({ conversation: null, text: 'dispose 之后' }, r2.h);
  return { ret: ret === undefined, last: r.names().at(-1), first: r.names()[0], fast: ms < 1500, after: r2.loose().names, __x: { ms } };
}, { ex: [['dispose() aborts the open stream (the promise ends at once, no done), asks for caps afresh, and a later send still works', (r) => r.res.fast && r.res.last === 'delta' && r.res.first === 'start' && r.res.ret && r.res.after.join() === 'start,delta,done' && r.reqs.filter((q) => q.url.startsWith('/api/chat/caps')).length === 2]] });

step('presets: list, add, duplicate, empty, patch, remove', async ({ R, fail }) => {
  const l0 = await R.presets.list();
  const a = await R.presets.add('测试预设', '你是测试');
  const dup = await fail(R.presets.add('测试预设', 'x'));
  const empty = await fail(R.presets.add('  ', 'x'));
  const long = await fail(R.presets.add('x'.repeat(41), 'x'));
  const p = await R.presets.patch(a.id, { name: '测试预设2', system: '改过' });
  const missing = await fail(R.presets.patch('p_nothere', { name: 'x' }));
  const dupPatch = await fail(R.presets.patch(a.id, { name: l0[0].name }));
  const l1 = await R.presets.list();
  const rm = await R.presets.remove(a.id);
  const l2 = await R.presets.list();
  const rm2 = await fail(R.presets.remove(a.id));
  return { l0: l0.length, a, dup, empty, long, p, missing, dupPatch, l1: l1.map((x) => x.name), rm: rm === undefined, l2: l2.length, rm2 };
}, { ex: [['presets: list, add, duplicate refused with its text, patch, remove', (r) => r.res.l0 === 2 && r.res.a.name === '测试预设' && r.res.dup.status === 409 && r.res.dup.message === '已经有同名的预设了' && r.res.p.name === '测试预设2' && r.res.p.system === '改过' && r.res.l1.length === 3 && r.res.l1.includes('测试预设2') && r.res.rm && r.res.l2 === 2 && r.res.rm2.status === 404 && /^p#\d+$/.test(r.res.a.id)]] });

step('exportUrl and fileUrl; an export fetched', async ({ R }) => {
  const urls = [R.exportUrl('c_seed00000001'), R.exportUrl('c 1/x'), R.fileUrl('a b.png'), R.fileUrl('a.png', 'thumb'), R.fileUrl('a.png', 'view'), R.fileUrl('a.png', ''), R.fileUrl('a.png', undefined)];
  const r = await fetch(urls[0]);
  const t = await r.text();
  return { urls, status: r.status, type: r.headers.get('content-type'), md: t.startsWith('# ') && t.includes('## 我'), head: t.split('\n')[0] };
}, { ex: [['exportUrl fetched gives Markdown; fileUrl builds /api/chat/files/<name>[?size=]', (r) => r.res.status === 200 && /markdown/.test(r.res.type) && r.res.md && r.res.urls[0].startsWith('/api/chat/conversations/') && r.res.urls[2] === '/api/chat/files/a%20b.png' && r.res.urls[3] === '/api/chat/files/a.png?size=thumb' && r.res.urls[5] === '/api/chat/files/a.png']] });

step('options with a build file: build.js in the build box', async ({ R, fail }) => {
  const ctx = { chat: { thinking: true, vision: true, model: 'qwen3-8b' }, settings: {}, machine: null };
  const off = await R.options({ mode: 'chat', values: { custom: false } }, ctx);
  const on = await R.options({ mode: 'chat', values: { custom: true, temperature: 0.6, top_p: 0.9, top_k: 40, min_p: 0.05, repeat_penalty: 1, presence_penalty: 0, max_tokens: 0 } }, ctx);
  const max = await R.options({ mode: 'chat', values: { custom: true, temperature: 0.6, top_p: 0.9, top_k: 40, min_p: 0.05, repeat_penalty: 1, presence_penalty: 0, max_tokens: 256 } }, ctx);
  const nomode = await R.options({ values: { custom: false } });
  const noform = await R.options();
  const nullform = await R.options(null, null);
  const nullval = await R.options({ mode: 'chat', values: { custom: true, temperature: null } });
  return { off, on, max, nomode, noform, nullform, nullval };
}, { ex: [['options() with a build file: build.js in the build box -> {options}', (r) => JSON.stringify(r.res.off) === '{"options":{}}' && r.res.on.options.temperature === 0.6 && r.res.on.options.top_p === 0.9 && !('max_tokens' in r.res.on.options) && r.res.max.options.max_tokens === 256 && r.reqs.filter((q) => q.url.includes('/file?path=build.js')).length === 1]] });

step('options: build.js that refuses, breaks, returns nothing, has a syntax error, is missing', async ({ stub, respond, newRunner, spec0, fail }) => {
  const src = {
    user: 'function build(form, ctx) { throw cg.error("温度太高了", "temperature"); }',
    bug: 'function build(form, ctx) { return null.x; }',
    nothing: 'function build(form, ctx) { return {}; }',
    arr: 'function build(form, ctx) { return { options: [1] }; }',
    syntax: 'function build( {',
    throwStr: 'function build() { throw "plain string"; }',
    echo: 'function build(form, ctx) { return { options: { form: form, ctx: ctx } }; }',
  };
  const out = {};
  for (const k of Object.keys(src)) {
    stub((u) => u.includes('/file?path=b-' + k + '.js'), respond(200, src[k], 'text/javascript'));
    const rn = newRunner(Object.assign({}, spec0, { build: 'b-' + k + '.js' }));
    out[k] = await fail(rn.options({ mode: 'chat', values: { custom: true, x: 1 } }, { chat: { model: 'm' }, plugin: 'other' }));
    rn.dispose();
  }
  const rn = newRunner(Object.assign({}, spec0, { build: 'nope.js' }));
  out.missing = await fail(rn.options({ mode: 'chat', values: {} }));
  const rn2 = newRunner(Object.assign({}, spec0, { build: 'b-retry.js' }));
  stub((u) => u.includes('/file?path=b-retry.js'), respond(500, '{"error":"没读到"}', 'application/json'));
  stub((u) => u.includes('/file?path=b-retry.js'), respond(200, src.nothing, 'text/javascript'));
  out.retry1 = await fail(rn2.options({ mode: 'chat', values: {} }));
  out.retry2 = await fail(rn2.options({ mode: 'chat', values: {} }));
  rn2.dispose();
  return out;
}, { ex: [['a user error of build.js rejects with kind user and its input; a bug has kind bug and the plugin\'s name; a failed load is tried again next time', (r) => r.res.user.kind === 'user' && r.res.user.input === 'temperature' && r.res.user.message === '温度太高了' && r.res.bug.kind === 'bug' && /对话模型/.test(r.res.nothing.message) && r.res.syntax.kind === 'bug' && /build\.js/.test(r.res.syntax.message) && r.res.retry1.kind === 'bug' && r.res.retry2.kind === 'bug' && r.res.echo.resolved.options.ctx.plugin === 'other' && r.res.echo.resolved.options.ctx.page.build === 'b-echo.js']] });

step('options without a build file: every input of the mode, resolved', async ({ newRunner, spec0, fail }) => {
  const sp2 = Object.assign({}, spec0);
  delete sp2.build;
  const rn = newRunner(sp2);
  const ctx = { chat: { thinking: true, vision: true, model: 'qwen3-8b' }, settings: {}, machine: null };
  const plain = await rn.options({ mode: 'chat', values: { custom: true, temperature: 0.6, top_p: 0.9 } }, ctx);
  const empty = await rn.options({ mode: 'chat', values: {} }, ctx);
  const nulls = await rn.options({ mode: 'chat', values: { custom: null, temperature: null, top_k: '33', max_tokens: 'abc' } }, ctx);
  const nomode = await rn.options({ values: { temperature: 1.5 } });
  const other = await rn.options({ mode: 'nomode', values: { temperature: 1.5 } });
  const none = await rn.options();
  const sp3 = Object.assign({}, sp2, { inputs: [{ id: 'a', type: 'text' }, { id: 'n', type: 'note' }, { type: 'text' }, 'junk', null, { id: 'b', type: 'toggle' }], modes: undefined });
  delete sp3.modes;
  const rn3 = newRunner(sp3);
  const raw = await fail(rn3.options({ values: { a: '  hi  ', b: true } }));
  const sp4 = Object.assign({}, sp2, { inputs: undefined });
  delete sp4.inputs;
  const rn4 = newRunner(sp4);
  const noinputs = await fail(rn4.options({ mode: 'chat', values: {} }));
  return { plain, keys: Object.keys(plain.options), empty, nulls, nomode, other, none, raw, noinputs };
}, { ex: [['options() without a build file: every input of the mode under its id, resolved, notes left out', (r) => r.res.keys.join() === 'custom,temperature,top_p,top_k,min_p,repeat_penalty,presence_penalty,max_tokens' && r.res.plain.options.temperature === 0.6 && r.res.plain.options.custom === true && !r.reqs.some((q) => q.url.includes('/file'))]] });

// ---------------------------------------------------------------- running the steps

const stepSrc = (s) => `(${s.fn.toString()})`;

async function runSteps(port) {
  const b = await browser(0, { width: 1200, height: 900 });
  try {
    const { send, ev } = b;
    const until = untilFn(ev);
    const MOCK = `http://127.0.0.1:${port}`;
    // a bare document of the mock (its origin is all the runner needs): the reset is done by the request itself
    await send('Page.navigate', { url: `${MOCK}/mock/llm?reset=1&ms=2` });
    await until('document.readyState === "complete"', 20000);
    await ev(`fetch('/mock/chatstate?reset=1').then((r) => r.json()).then(() => true)`);
    await ev(`${readFileSync(PAGE_JS, 'utf8')}\n;typeof PageCoreNew === 'object' && typeof PageCoreNew.normalizePage === 'function'\n//# sourceURL=pagecore.js`);
    await ev(`${readFileSync(NEW_JS, 'utf8')}\n;typeof ChatRunnerNew === 'object' && typeof ChatRunnerNew.createChatRunner === 'function'`);
    await ev(HARNESS);
    const records = [];
    for (const s of steps) {
      let text;
      try {
        text = await ev(`window.__step(${JSON.stringify(s.name)}, ${JSON.stringify(stepSrc(s))}, ${JSON.stringify({ timing: s.timing })})`);
      } catch (e) {
        text = JSON.stringify({ rec: { harness: String(e && e.message).slice(0, 500) }, x: null });
      }
      records.push(JSON.parse(text));
    }
    await ev(`window.__H.R.dispose(); true`);
    return { records, errors: b.errors.slice() };
  } finally {
    b.close();
  }
}

// ---------------------------------------------------------------- comparing

function leaves(v) {
  if (v === null || typeof v !== 'object') return 1;
  return Object.values(v).reduce((n, x) => n + leaves(x), 0) || 1;
}
/** The first place two values differ, as a path and the two values. */
function firstDiff(a, b, path = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff(a[k], b[k], `${path}/${k}`);
      if (d) return d;
    }
  }
  return `${path}: recording ${JSON.stringify(a)?.slice(0, 300)} | new ${JSON.stringify(b)?.slice(0, 300)}`;
}

const { check, summary } = checks();
let exit = 1;
try {
  startMock(PORT_A);
  await waitMock(PORT_A);
  const side = await runSteps(PORT_A);
  writeFileSync(join(OUT, 'new.json'), JSON.stringify(side.records, null, 1));
  if (process.env.RECORD) {
    const bad = side.records.findIndex((r) => r && r.rec && r.rec.harness);
    if (bad >= 0) throw new Error(`harness error in "${steps[bad].name}": ${side.records[bad].rec.harness}`);
    const g = {};
    steps.forEach((s, i) => { g[s.name] = side.records[i].rec; });
    writeFileSync(GOLDEN, JSON.stringify(g, null, 2) + '\n', 'utf8');
    console.log(`recorded ${steps.length} steps to web/golden/chatrunner.json`);
    exit = 0;
    process.exitCode = 0;
    stopMocks();
    process.exit(0);
  }
  // the recording of the old runner, one record per step, as they were compared (see the comment at the top)
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  let compared = 0;
  let requests = 0;
  steps.forEach((s, i) => {
    const o = golden[s.name];
    const n = side.records[i];
    const harness = n.rec && n.rec.harness;
    const diff = harness ? `harness error: ${harness}` : !o ? 'no recording of this step' : firstDiff(o, n.rec);
    compared += harness || !o ? 0 : leaves(o);
    requests += harness || !o ? 0 : (o.reqs || []).length;
    check(`same as the recording of the old runner: ${s.name}`, !diff, diff || '');
    if (!diff) {
      // a step that threw in the harness itself, or whose result is a throw nobody expected, is caught by the expectations
      s.ex.forEach(([what, fn]) => {
        let ok = false;
        try { ok = !!fn(n.rec, n.x); } catch (e) { ok = false; console.log('  expectation threw:', String(e && e.message).slice(0, 200)); }
        check(`${s.name}: ${what}`, ok, `${JSON.stringify(n.rec).slice(0, 600)}`);
      });
    } else {
      s.ex.forEach(([what]) => check(`${s.name}: ${what}`, false, 'the record differs from the recording'));
    }
  });
  check('no script errors in the page (apart from the handler that threw on purpose)', side.errors.length === 0, `${side.errors.length} ${side.errors.slice(0, 3).join(' | ')}`);
  console.log(`steps: ${steps.length}; compared values: ${compared}; requests compared: ${requests}`);
  const ok = summary();
  exit = ok ? 0 : 1;
} catch (e) {
  console.error('the check itself failed:', e && e.stack ? e.stack : e);
  exit = 1;
} finally {
  stopMocks();
}
process.exit(exit);
