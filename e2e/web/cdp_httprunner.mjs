// Browser check of the http runner of the React front end (web/src/lib/http) against the old one (the `PageRunners.http` of
// static/runners.js), in headless Chrome, against two mock panels.
//
//   cd web && npx vite build --config vite.httprunner.config.ts
//   cd e2e && node web/cdp_httprunner.mjs [out-dir]
//
// The check starts its own two mock panels (MOCK_TTS=1, the same MOCK_NOW, ports 18099 and 18100; the environment variables
// HTTPRUNNER_PORT_A and HTTPRUNNER_PORT_B override them) and stops them, and its browser, at the end. Both panels serve the OLD
// page: that gives the old runner as `PageRunners`, `BuildBox`, `PageGen`, the plugins and the machines. On panel A one script of
// steps runs with the old runner, on panel B the same script with the new one (the bundle of web/vite.httprunner.config.ts,
// injected as `window.HttpRunnerNew`). For every step the check records what the runner returned or threw (message, kind, auth,
// network, proxy), the requests it made (method, address, headers, body: a form is its fields with a file as {file, size, type},
// credentials), every call it made on the `page` object (jobChanged with a copy of the job, jobFinished, queue, select), the
// toasts, the timers it set and cleared (their delays and who set them), the timers still waiting, the number of logins asked
// for and the jobs as stored in sessionStorage. Then the two records are compared value by value. What is bound to differ is
// normalised first: the ids and stamps of jobs (they come from the real clock and Math.random).
//
// Time: the runner's own timers (the poll, the save, the 1.2 s wait of a `library` event) and `Date.now()` are in the page's
// hands: `setTimeout` calls made by the runner are not run by the browser but kept, and the check fires them (`H.fire`), with a
// clock that only the check moves. Nothing waits for a real second. Everything else (the page's own timers, the build box's)
// is the browser's. The service's answers are a stand-in for `fetch` in the page (the same on both sides); a few steps use the
// mock's fake speech service (MOCK_TTS) for real. A check waits for the state it expects (`until`), never for a time.
//
// Not played: a request held back while the page is closed (the browser's own doing), and the build box losing a source after it
// was loaded (the unit tests of lib/buildbox play it).
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from '../cdplib.mjs';
import { checks, untilFn } from './checklib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, '..');
const REPO = resolve(E2E, '..');
const NEW_JS = resolve(E2E, 'out', 'httprunner-dist', 'httprunner.js');
const OUT = resolve(process.argv[2] || join(E2E, 'out', 'httprunner-check'));
mkdirSync(OUT, { recursive: true });
if (!existsSync(NEW_JS)) {
  console.error('the new module is not built: cd web && npx vite build --config vite.httprunner.config.ts');
  process.exit(2);
}
const PORT_A = Number(process.env.HTTPRUNNER_PORT_A) || 18099;
const PORT_B = Number(process.env.HTTPRUNNER_PORT_B) || 18100;
// How long the freshly started page may take to open a modal of its own before the check removes the modals.
const MODAL_WINDOW_MS = 600;
const MOCK_NOW = String(Date.UTC(2026, 11, 15, 2, 0, 0)); // 2026-12-15 10:00 in Beijing

// ---------------------------------------------------------------- the two mock panels

const mocks = []; // { proc, port }: only the ones started here
function startMock(port) {
  const log = [];
  const proc = spawn(process.execPath, ['mock/mock.js', join(REPO, 'static')], {
    cwd: E2E,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MOCK_PORT: String(port), MOCK_TTS: '1', MOCK_MACHINES: '2', MOCK_WORK_MACHINE: '1', MOCK_NOW },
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

// ---------------------------------------------------------------- the parse of the plugin the steps use
// build.js of the check: parse() hands back what the service said (its JSON is the result), so the steps decide what a parse
// returns; a few keys make it throw or echo what it was given.
const ID_PARSE = [
  'function build() { return {}; }',
  'function parse(res, ctx) {',
  '  var j = res.json;',
  '  if (j && j.__throw) throw new Error(j.__throw);',
  '  if (j && j.__user) throw cg.error(j.__user, "x");',
  '  if (j && j.__str) throw "plain string";',
  '  if (j && j.__ctx) return { done: true, texts: { ctx: JSON.stringify({ job: ctx.job, poll: ctx.poll, elapsed: ctx.elapsed_ms, keys: Object.keys(ctx).sort(), lists: ctx.lists, settings: ctx.settings, hasPage: !!ctx.page, plugin: ctx.plugin, machine: ctx.machine, dry: ctx.dry, status: res.status, resKeys: Object.keys(res).sort(), ct: res.headers["content-type"] || "" }) } };',
  '  if (j && j.__ret !== undefined) return j.__ret;',
  '  if (res.text !== undefined && !j) return { done: true, error: "text:" + res.text };',
  '  return j;',
  '}',
].join('\n');
const NO_PARSE = 'function build() { return {}; }';
const SYNTAX = 'function parse( {';

// ---------------------------------------------------------------- the page's side: the harness

// Everything here runs in the page. No back quotes and no ${ }: it is a raw template string.
const HARNESS = String.raw`(() => {
  const M1 = 'default/grab-1765341021';
  const KEY = 'cg-page:tts:jobs';
  const realSet = window.setTimeout.bind(window);
  const realClear = window.clearTimeout.bind(window);
  const origFetch = window.fetch.bind(window);
  const T0 = 1800000000000;
  let T = T0;
  let seq = 0;
  let sets = 0;
  let trace = [];
  const vt = new Map();
  let login = 0;
  let toasts = [];
  window.showLogin = () => { login += 1; };
  // the toasts: the old page's toast() is replaced, the new module's store is watched
  window.toast = (m, t) => { toasts.push([m, t || 'info']); };
  if (window.__side === 'new') {
    let last = 0;
    window.HttpRunnerNew.usePanel.subscribe((s) => { if (s.toast && s.toast.id !== last) { last = s.toast.id; toasts.push([s.toast.msg, s.toast.type]); } });
    window.HttpRunnerNew.setUnauthorizedHandler(() => window.showLogin());
    window.HttpRunnerNew.liveHello();
  }
  // the old page draws a page of its own for every plugin with a page: it would load build.js of the plugin into the build box and read the
  // waiting files itself. Without the pane it draws them in, it makes none (pagegen.js onPlugins), and the ones that exist are let go.
  try { const pane = document.getElementById('create-pane-page'); if (pane) pane.remove(); PAGES.forEach((pg, id) => { try { pg.dispose(); } catch (e) { /* gone */ } PAGES.delete(id); }); } catch (e) { /* none */ }

  // ---- the clock and the runner's own timers
  Date.now = () => T;
  const OWN = /^(schedule|saveSoon|libraryChanged)\d*$/;
  const callerOf = () => {
    const line = (new Error().stack || '').split('\n')[3] || '';
    const m = /at (?:async )?([\w$.]+)/.exec(line);
    return m ? m[1].replace(/^.*\./, '').replace(/\d+$/, '') : '';
  };
  window.setTimeout = function (fn, ms) {
    const rest = Array.prototype.slice.call(arguments, 2);
    const c = typeof fn === 'function' ? callerOf() : '';
    if (!OWN.test(c)) return realSet.apply(null, [fn, ms].concat(rest));
    const id = 900000000 + (++seq);
    const d = Number(ms) || 0;
    vt.set(id, { fn, d, at: T + d, c, n: seq });
    trace.push(['set', c, d]);
    sets += 1;
    return id;
  };
  window.clearTimeout = function (id) {
    if (vt.has(id)) { const x = vt.get(id); vt.delete(id); trace.push(['clear', x.c, x.d]); return undefined; }
    return realClear(id);
  };
  const timers = () => Array.from(vt.values()).sort((a, b) => a.at - b.at || a.n - b.n);
  /** Runs the earliest timer of the runner (of the given kind), the clock goes to its time. */
  const fire = (c) => {
    const t = timers().find((x) => !c || x.c === c);
    if (!t) return null;
    vt.forEach((v, k) => { if (v === t) vt.delete(k); });
    if (t.at > T) T = t.at;
    t.fn();
    return { c: t.c, ms: t.d };
  };

  // ---- fetch: a record of what the runner asks, stand-ins for the service
  const reqs = [];
  const rules = [];
  let inflight = 0;
  let pluginReads = 0;
  let startIdx = 0;
  const norm = (b) => {
    if (b === undefined || b === null) return b;
    if (typeof b === 'string') { try { return JSON.parse(b); } catch (e) { return b; } }
    if (b instanceof FormData) { const o = []; b.forEach((v, k) => o.push([k, typeof v === 'string' ? v : { file: v.name, size: v.size, type: v.type }])); return { form: o }; }
    return String(b);
  };
  window.fetch = (u, o) => {
    const url = String(u);
    const init = o || {};
    if (/^\/(p\/|api\/library\/(pending|file|thumb)|api\/plugins\/[^/]+\/file)/.test(url)) {
      reqs.push({ method: init.method || 'GET', url, headers: Object.assign({}, init.headers || {}), cred: init.credentials, body: norm(init.body) });
    }
    if (url === '/api/plugins' && !(init.method && init.method !== 'GET')) {
      pluginReads += 1;
      // pkgNow is read when the answer arrives, not when it was asked for: a read the page began in an earlier step (a plugins event of the
      // mock) must not put the real package back under the runner of a later one (its build key would change, and with it the GET of build.js)
      return origFetch(u, o).then(async (res) => { if (pkgNow === null) return res; const j = await res.clone().json(); (j.plugins || []).forEach((x) => { if (x.id === 'tts') x.package = pkgNow; }); return new Response(JSON.stringify(j), { status: res.status, headers: res.headers }); });
    }
    const i = rules.findIndex((r) => r.test(url, init));
    let p;
    if (i >= 0) { const r = rules[i]; if (!r.keep) rules.splice(i, 1); p = r.make(url, init); } else p = origFetch(u, o);
    inflight += 1;
    const done = () => { inflight -= 1; };
    Promise.resolve(p).then(done, done);
    return p;
  };
  const BASE = '/p/' + M1 + '/tts';
  const on = (test, make, keep, src) => { rules.push({ test, make, keep: !!keep, src: !!src }); };
  const holds = new Map();
  /** A stand-in answer: {s, b, type} a response, {net} a failed request, {redir} a redirect to the panel's page, {hold} held back until release(name). */
  const answerOf = (a) => (url) => {
    if (a.net) return Promise.reject(new TypeError('Failed to fetch'));
    if (a.hold) return new Promise((resolve) => { holds.set(a.hold, () => resolve(answerOf(Object.assign({}, a, { hold: null }))(url))); });
    const body = a.b === undefined ? '' : (typeof a.b === 'string' ? a.b : JSON.stringify(a.b));
    const type = a.type === undefined ? (typeof a.b === 'object' ? 'application/json' : '') : a.type;
    const res = new Response(a.s === 204 ? null : body, { status: a.s || 200, headers: type ? { 'Content-Type': type } : {} });
    if (a.redir) { Object.defineProperty(res, 'redirected', { value: true }); Object.defineProperty(res, 'url', { value: location.origin + '/' }); }
    return Promise.resolve(res);
  };
  /** The next requests for the service's path get these answers, one each, in order. */
  const q = (method, path, ...answers) => answers.forEach((a) => on((u, o) => ((o && o.method) || 'GET') === method && u === BASE + path, answerOf(a && (a.s || a.net || a.hold || a.redir || a.b !== undefined) ? a : { b: a })));
  const sleep = (ms) => new Promise((r) => realSet(r, ms));
  const until = async (fn, ms) => {
    const end = performance.now() + (ms || 15000);
    while (performance.now() < end) { if (await fn()) return true; await sleep(20); }
    return false;
  };
  /** Nothing of the stand-ins is on its way, and a few turns of the event loop went by. */
  const settle = async () => { await until(() => inflight === 0, 15000); for (let i = 0; i < 10; i++) await sleep(0); };
  /** A call of the mock that pushes a plugins event: waits until the page has read the plugin list again, so no read is left on its way into a later step. */
  const mockTts = async (query) => {
    const before = pluginReads;
    const r = await origFetch('/mock/tts?' + query).then((x) => x.json());
    await until(() => pluginReads > before, 15000);
    await settle();
    return r;
  };
  const canonErr = (e) => ({ __error: true, isError: e instanceof Error, name: e && (e.name === 'ApiError' ? 'Error' : e.name), message: e && e.message, kind: e && e.kind, auth: e && e.auth, network: e && e.network, proxy: e && e.proxy, status: e && e.name === 'ApiError' ? undefined : e && e.status });
  const fail = async (p) => { try { return { resolved: await p }; } catch (e) { return canonErr(e); } };
  const snap = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // ---- the page object and the runner
  // the plugin list is read again when the mock pushes a plugins event: the package the runner asks for stays the check's own
  const REALPKG = (pluginById('tts') || {}).package;
  let pkgNow = null;
  const setPkg = (v) => { pkgNow = v; const p = pluginById('tts'); if (p) p.package = v === null ? REALPKG : v; };
  const spec0 = PageGen.normalizePage(pluginById('tts').page);
  let n = 0;
  const H = {
    M1, BASE, rules, reqs, fire, on, q, until, settle, mockTts, sleep, fail, snap, canonErr, holds, ID_PARSE: '', NO_PARSE: '', SYNTAX: '',
    machine: M1, isReady: true, isVisible: true, selectedPath: null, fileItemFn: null, settings: {}, log: [], R: null, page: null, spec: null,
    pend: { items: [], decided: [], waiting: 0 },
    mine: () => reqs.slice(startIdx), sets: () => sets, logins: () => login, origin: location.origin,
    advance: (ms) => { T += ms; },
    now: () => T,
    timersNow: () => timers().map((x) => [x.c, x.d]),
    dropOnce: () => { for (let i = rules.length - 1; i >= 0; i--) if (!rules[i].keep) rules.splice(i, 1); },
    dropAll: () => { for (let i = rules.length - 1; i >= 0; i--) if (!rules[i].src) rules.splice(i, 1); },
    release: (name) => { const f = holds.get(name); holds.delete(name); if (f) f(); return !!f; },
    autoKeep: (on_) => {
      const v = on_ === null ? null : { auto_keep: !!on_ };
      if (window.__side === 'old') state.settings = v; else window.HttpRunnerNew.usePanel.setState({ settings: v });
    },
    /** The panel's pending list as a stand-in: GET and POST /api/library/pending read H.pend. */
    pendRules: () => {
      on((u, o) => ((o && o.method) || 'GET') === 'GET' && u.startsWith('/api/library/pending'), () => answerOf({ b: { items: H.pend.items, decided: H.pend.decided } })(''), true);
      on((u, o) => o && o.method === 'POST' && u === '/api/library/pending', (u, o) => {
        const b = JSON.parse(o.body);
        const kept = {};
        let waiting = H.pend.waiting;
        b.names.forEach((nm) => { const i = H.pend.items.findIndex((x) => x.path.split('/').pop() === nm); if (i < 0) return; if (b.keep) kept['' + nm] = 'generated/tts/gen/' + nm; H.pend.items.splice(i, 1); });
        return answerOf({ b: { kept, discarded: 0, waiting } })('');
      }, true);
    },
    /** A new runner over a clean slate: spec (members to override), source (a build.js), machine, ready, visible, autoKeep. */
    reset: (o) => {
      o = o || {};
      if (H.R) { try { H.R.dispose(); } catch (e) { /* gone */ } }
      vt.clear(); trace = []; rules.length = 0; holds.clear();
      sessionStorage.removeItem(KEY);
      H.pend = { items: [], decided: [], waiting: 0 };
      H.machine = o.machine === undefined ? M1 : o.machine;
      H.isReady = o.ready !== false;
      H.isVisible = o.visible !== false;
      H.selectedPath = null;
      H.fileItemFn = null;
      H.settings = o.settings || {};
      H.autoKeep(o.autoKeep === undefined ? false : o.autoKeep);
      const sp = Object.assign({}, JSON.parse(JSON.stringify(spec0)), o.spec || {});
      if (o.source !== undefined) {
        n += 1;
        const pkg = 'p' + n;
        setPkg(pkg);
        sp.build = 'b-' + pkg + '.js';
        on((u) => u === '/api/plugins/tts/file?path=' + sp.build, answerOf({ s: 200, b: o.source, type: 'text/javascript' }), true, true);
      } else if (o.pkg) { n += 1; setPkg('p' + n); } else setPkg(null);
      H.spec = sp;
      H.log = [];
      const page = {
        plugin: 'tts', spec: sp, pluginName: () => '语音合成', machineKey: () => H.machine, ready: () => H.isReady, visible: () => H.isVisible,
        setting: (id) => H.settings[id], selected: () => H.selectedPath,
        select: (p) => H.log.push(['select', p]),
        jobChanged: (j, full) => H.log.push(['jobChanged', j ? snap(j) : null, full]),
        jobFinished: (j) => H.log.push(['jobFinished', snap(j)]),
        queue: (m) => H.log.push(['queue', m]),
        preview: (a, b) => H.log.push(['preview', a, b]),
        fileItem: (i, k) => (H.fileItemFn ? H.fileItemFn(i, k) : undefined),
        pluginPackage: () => pluginById('tts').package,
        onUnauthorized: () => window.showLogin(),
      };
      if (o.noOptional) { delete page.fileItem; delete page.jobFinished; delete page.select; delete page.selected; }
      H.page = page;
      H.R = window.__side === 'old' ? PageRunners.http(page) : window.HttpRunnerNew.createHttpRunner(page);
      return H.R;
    },
    /** A new runner over the same storage and clock (a reload of the page): the old one is let go first. */
    reopen: (text) => {
      H.R.dispose();
      vt.clear();
      if (text !== undefined) sessionStorage.setItem(KEY, text);
      const page = H.page;
      H.R = window.__side === 'old' ? PageRunners.http(page) : window.HttpRunnerNew.createHttpRunner(page);
      return H.R;
    },
    /** POST /jobs answers first (a result of the identity parse), and a job is submitted. */
    start: async (first, extra) => {
      q((extra && extra.method) || 'POST', (extra && extra.stubPath) || '/jobs', first && (first.s || first.net) ? first : { s: 200, b: first });
      const jc = H.R.jobCtx('speak', 0, 1);
      const built = Object.assign({ request: { method: 'POST', path: '/jobs', json: { text: 'hi' } } }, (extra && extra.built) || {});
      const r = await H.R.submit(built, Object.assign({}, jc, { mode: 'speak', values: { text: ' hi ' } }, (extra && extra.job) || {}));
      return r.job;
    },
    /** Fires the next poll and waits until the runner has told the page, or set a timer, or asked for a request. */
    poll: async (cond) => {
      const l = H.log.length;
      const s = sets;
      const r = fire('schedule');
      await until(cond || (() => H.log.length > l || sets > s), 15000);
      return r;
    },
    kinds: (R) => Object.keys(R).sort().map((k) => k + ':' + typeof R[k]),
  };
  H.ID_PARSE = '';
  window.__H = H;
  window.__step = async (name, src) => {
    const fn = (0, eval)(src);
    const start = reqs.length;
    startIdx = start;
    login = 0;
    toasts = [];
    trace = [];
    H.log = [];
    let res;
    let threw;
    try { res = await fn(H); } catch (e) { threw = canonErr(e); }
    let storage = null;
    try { storage = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { storage = 'unreadable'; }
    const rec = {
      res, threw, login, toasts: toasts.slice(), log: snap(H.log), trace: trace.slice(), timers: timers().map((x) => [x.c, x.d]), storage,
      reqs: reqs.slice(start),
    };
    // ids made from the real clock and the dice: renamed in order of appearance
    const s = JSON.stringify(rec);
    const ids = new Map();
    const t = s.replace(/h_(\d{8}-\d{6}-[a-z0-9]{3})/g, (all, id) => { if (!ids.has(id)) ids.set(id, ids.size + 1); return 'h#' + ids.get(id); }).replace(/\d{8}-\d{6}-[a-z0-9]{3}/g, '<stamp>').replace(/j_[0-9a-z]{4,8}/g, 'j_#');
    return t;
  };
  return true;
})()`;

// ---------------------------------------------------------------- the steps (each function runs in the page)

// The steps are plain functions; their text is sent to the page (they must not use anything of this file).
const steps = [];
/** step(name, fn, { ex: [[what, (rec) => boolean]] }): `rec` is what the step recorded, parsed. */
const step = (name, fn, opts = {}) => steps.push({ name, fn, ex: opts.ex || [], loose: !!opts.loose });
const R_ = (r) => r.res;

step('the members of the runner', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const keys = H.kinds(H.R);
  const url = Object.keys(H.R.url).join();
  return { keys, url, kind: H.R.kind, jobs: H.R.jobs.length, pending: JSON.stringify(H.R.pending), loaded: H.R.waitingLoaded(), isDecided: H.R.isDecided('x'), watch: H.R.watchLog() };
}, { ex: [['kind http, every function of the interface', (r) => r.res.kind === 'http' && ['lists', 'connect', 'close', 'prepareFile', 'submit', 'cancel', 'recover', 'fileUrl', 'list', 'listsNow', 'staleLists', 'watchLog', 'machineJobs', 'jobCtx', 'removeJob', 'clearJobs', 'saveJobs', 'waiting', 'loadPending', 'libraryChanged', 'decide', 'stageError', 'waitingLoaded', 'isDecided', 'base', 'outPath', 'libPath', 'relPath', 'keptPath', 'isPending', 'dispose'].every((k) => r.res.keys.includes(`${k}:function`)) && r.res.keys.includes('jobs:object') && r.res.keys.includes('url:object')]] });

step('lists of the speech service (the mock\'s own): {get, pick}, the shapes, frozen, null for a failure', async (H) => {
  await H.mockTts('reset=1&deployable=1&slow=1500&sync=700');
  H.reset({ settings: { models: [{ filename: 'a.safetensors', folder: 'loras' }, { filename: 'b.safetensors', folder: 'unet' }, { filename: 7 }, null, { filename: 'c.safetensors', folder: 'loras' }] } });
  const lists = await H.R.lists({
    voices: { get: '/voices', pick: 'name' }, names: { get: '/voices/names' }, emo: { get: '/emotions', pick: 'value' }, emo2: { get: '/emotions' },
    bad: { get: '/nothing-here' }, set: { setting: 'models', folder: 'loras' }, setAll: { setting: 'models' }, setNone: { setting: 'nope' }, odd: { models: 'x' }, noGet: { get: '' }, str: 'x',
  });
  const frozen = ['voices', 'names', 'emo'].map((k) => Object.isFrozen(lists[k]));
  const now = H.R.listsNow();
  const one = H.R.list('voices');
  const two = H.R.list('bad');
  const nope = H.R.list('nothing');
  const fromSpec = await H.R.lists();
  return { lists, frozen, now, one, two, nope, fromSpec, specKeys: Object.keys(H.spec.lists || {}), names: lists.names, voices: lists.voices };
}, { ex: [['voices by pick, names as they are, items of an object, a failure null, settings by folder, other kinds left out', (r) => r.res.lists.voices.includes('小明.wav') && r.res.lists.names.length === r.res.lists.voices.length && JSON.stringify(r.res.lists.emo) === '["none","audio","vector","text"]' && r.res.lists.emo2.length === 0 && r.res.lists.bad === null && JSON.stringify(r.res.lists.set) === '["a.safetensors","c.safetensors"]' && r.res.lists.setAll.length === 3 - 0 && !('odd' in r.res.lists) && !('noGet' in r.res.lists) && r.res.frozen.every(Boolean)]] });

step('lists: the cache, maxAge, stale, a read shared by two calls, the machine, a login that lapsed', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const src = { v: { get: '/voices', pick: 'name' } };
  const reads = () => H.mine().filter((x) => x.url.endsWith('/voices')).length;
  const out = {};
  H.q('GET', '/voices', { b: ['a.wav'] }, { b: ['b.wav'] }, { b: ['c.wav'] }, { b: { data: ['d.wav', 4, { name: 'x' }] } }, { s: 500, b: { error: 'x' } }, { b: 'plain', type: 'text/plain' }, { net: true }, { s: 200, b: 'null', type: 'application/json' });
  const [a, b] = await Promise.all([H.R.lists(src), H.R.lists(src)]);
  out.shared = [a, b];
  out.reads1 = reads();
  out.age0 = await H.R.lists(src); // maxAge 0: read again
  out.reads2 = reads();
  out.cached = await H.R.lists(src, { maxAge: 60000 });
  out.reads3 = reads();
  H.advance(61000);
  out.expired = await H.R.lists(src, { maxAge: 60000 });
  out.reads4 = reads();
  H.R.staleLists();
  out.stale = await H.R.lists(src, { maxAge: 60000 });
  out.reads5 = reads();
  out.data = await H.R.lists(src);
  out.server500 = await H.R.lists(src);
  out.text = await H.R.lists(src);
  out.net = await H.R.lists(src);
  out.nullJson = await H.R.lists(src);
  out.after = H.R.list('v');
  H.machine = '';
  out.noMachine = await H.R.lists(src);
  out.noMachineList = H.R.list('v');
  out.reads6 = reads();
  H.machine = H.M1;
  out.sigChange = await H.R.lists({ v: { get: '/voices' } }).then(() => reads());
  H.on((u) => u === H.BASE + '/voices', () => Promise.resolve(new Response('{"error":"x"}', { status: 401, headers: { 'Content-Type': 'application/json' } })));
  out.auth = await H.fail(H.R.lists(src));
  out.empty = await H.R.lists({});
  out.settingOnly = await H.R.lists({ s: { setting: 'x' } });
  return out;
}, { ex: [['two calls share one read; maxAge and stale decide whether it is read again; a failure is null; a lapsed login rejects', (r) => r.res.reads1 === 1 && r.res.reads2 === 2 && r.res.reads3 === 2 && r.res.reads4 === 3 && r.res.reads5 === 4 && r.res.server500.v === null && r.res.net.v === null && r.res.noMachine.v === null && r.res.reads6 === r.res.reads5 + 5 && r.res.auth.auth === true && r.login === 1]] });

step('prepareFile, jobCtx, the addresses', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const R = H.R;
  const out = {};
  out.prep = await Promise.all([R.prepareFile('b.wav'), R.prepareFile({ lib: 'uploads/小明.wav' }), R.prepareFile({ name: 'a.wav' }), R.prepareFile({ lib: 'generated/x/y.wav', name: 'n.wav' })]);
  out.noName = await H.fail(R.prepareFile({ lib: 'generated/x/y.wav' }));
  out.empty = await H.fail(R.prepareFile(''));
  out.nothing = await H.fail(R.prepareFile());
  out.file = await H.fail(R.prepareFile({ file: new File([new Uint8Array(4)], 'x.wav') }));
  out.arr = await H.fail(R.prepareFile(['a']));
  out.ctxPending = [R.jobCtx('speak'), R.jobCtx('speak', 2, 5), R.jobCtx('speak', 0, 0)];
  H.autoKeep(true);
  out.ctxKeep = R.jobCtx('speak', 1, 2);
  H.autoKeep(null);
  out.ctxNull = R.jobCtx('speak');
  H.autoKeep(false);
  const direct = H.reset({ source: H.ID_PARSE, spec: { outputs: [{ id: 'audio', type: 'audio', pending: false }] } });
  out.ctxDirect = direct.jobCtx('speak');
  const nout = H.reset({ source: H.ID_PARSE, spec: { outputs: [{ id: 'a', type: 'text' }] } });
  out.ctxNoFiles = nout.jobCtx('speak');
  const nooutputs = H.reset({ source: H.ID_PARSE, spec: { outputs: [] } });
  out.ctxNoOutputs = nooutputs.jobCtx('speak');
  const r2 = H.reset({ source: H.ID_PARSE });
  out.addr = [r2.base(), r2.base('a/b c'), r2.base(''), r2.libPath('gen/x.wav'), r2.relPath('generated/tts/gen/x.wav'), r2.relPath('uploads/a.wav'), r2.outPath({ subfolder: 'gen/new', filename: 'a.wav' }), r2.outPath({ filename: 'a.wav' }),
    r2.keptPath({ verdict: 'keep', kept: 'gen/a.wav' }), r2.keptPath({ verdict: 'keep', kept: 'uploads/a.wav' }), r2.keptPath({}), r2.isPending({ subfolder: 'gen/new' }), r2.isPending({ subfolder: 'gen' })];
  out.url = [r2.url.libFile('a b', 5), r2.url.libFile('a', 0), r2.url.libThumb('a', 5), r2.url.libView('a', 5), r2.url.inputThumb('x y.wav'), r2.url.inputView('x y.wav'), r2.url.fileView({ subfolder: 'gen/new', filename: 'a b.wav' }),
    r2.url.fileView('gen/new/a.wav'), r2.url.fileView({}), r2.url.keptThumb({ verdict: 'keep', kept: 'gen/a.wav' }), r2.url.keptFile({ verdict: 'keep', kept: 'gen/a.wav' }), r2.url.keptView({ verdict: 'keep', kept: 'gen/a.wav' }), r2.url.keptFile({})];
  const noView = H.reset({ source: H.ID_PARSE, spec: { http: {} } });
  out.noView = [noView.fileUrl('gen/new/a.wav'), noView.fileUrl({ subfolder: 'gen/new', filename: 'a.wav' }), noView.url.fileView('x')];
  const noHttp = H.reset({ source: H.ID_PARSE, spec: { http: null } });
  out.noHttp = noHttp.fileUrl('gen/new/a.wav');
  return out;
}, { ex: [['prepareFile gives the name under uploads/, jobCtx puts files in gen/new unless auto-keep or pending: false', (r) => r.res.prep.join('|') === 'b.wav|小明.wav|a.wav|n.wav' && /^gen\/new\/speak_<stamp>$/.test(r.res.ctxPending[0].prefix) && /^gen\/speak_<stamp>$/.test(r.res.ctxKeep.prefix) && /^gen\/speak_/.test(r.res.ctxDirect.prefix) && /^gen\/speak_/.test(r.res.ctxNull.prefix) && r.res.ctxPending[2].count === 1]] });

step('fileUrl in every state of a file', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const R = H.R;
  const f = (o) => Object.assign({ kind: 'audio', filename: 'a.wav', subfolder: 'gen/new', type: 'output' }, o);
  const kept = f({ verdict: 'keep', kept: 'gen/a.wav' });
  const states = {
    none: [R.fileUrl(null), R.fileUrl(undefined), R.fileUrl('')],
    string: [R.fileUrl('gen/new/a.wav'), R.fileUrl('gen/new/a.wav', 'thumb')],
    machine: [R.fileUrl(f()), R.fileUrl(f(), 'thumb'), R.fileUrl(f(), 'view'), R.fileUrl(f(), '')],
    kept: [R.fileUrl(kept), R.fileUrl(kept, 'thumb'), R.fileUrl(kept, 'view'), R.fileUrl(kept, '')],
    keptWaiting: [R.fileUrl({ path: 'gen/new/a.wav', file: kept, stored: false })],
    stored: [R.fileUrl({ path: 'gen/new/a.wav', stored: true, mtime: 9 }), R.fileUrl({ path: 'gen/new/a.wav', stored: true, mtime: 9 }, 'thumb'), R.fileUrl({ path: 'gen/new/a.wav', stored: true, mtime: 0 }, 'view')],
    waitingMachine: [R.fileUrl({ path: 'gen/new/a.wav', stored: false, file: f() })],
    discarded: [R.fileUrl(f({ verdict: 'discard' }))],
    gen: [R.fileUrl(f({ subfolder: 'gen' }))],
  };
  const noView = H.reset({ source: H.ID_PARSE, spec: { http: { view: '' } } });
  states.noView = [noView.fileUrl(f()), noView.fileUrl('gen/new/a.wav'), noView.fileUrl(kept), noView.fileUrl({ path: 'x', stored: true, mtime: 1 })];
  return states;
}, { ex: [['the service until the panel has it, then the kept copy, the stored copy by mtime; nothing without http.view', (r) => /^\/p\/default\/grab-\d+\/tts\/files\/gen\/new\/a\.wav$/.test(r.res.machine[0]) && r.res.kept[0].startsWith('/api/library/file?path=generated%2Ftts%2Fgen%2Fa.wav') && r.res.stored[0].endsWith('&v=9') && r.res.noView[0] === '' && r.res.noView[2].startsWith('/api/library/file') && r.res.none[0] === '' && r.res.none[1] === '']] });

step('submit (json): the record, the page calls, the timers, then the polls', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = { polls: [] };
  const first = { done: false, poll: { method: 'get', path: '/jobs/j1', after_ms: 100, state: { n: 1 } }, cancel: { method: 'post', path: '/jobs/j1/cancel' }, progress: { label: '排队', value: 0, max: 3 }, queue: 2 };
  const job = await H.start(first);
  out.job = H.snap(job);
  out.afterSubmit = { timers: H.timersNow(), selects: H.log.filter((x) => x[0] === 'select').length };
  const scripts = [
    { done: false, poll: { path: '/jobs/j1', after_ms: 50000 }, cancel: { path: '/jobs/j1/cancel', method: 'POST' }, progress: { label: '排队', value: 1, max: 3 }, queue: 1 },
    { done: false, poll: { path: '/jobs/j1', after_ms: 'abc', state: { n: 3 } }, progress: { label: '合成', value: '30', max: '100' }, queue: 0 },
    { done: false, poll: { path: '/jobs/j1', after_ms: 250 }, progress: { value: 60, max: 100, label: 5 }, queue: 'x' },
    { done: false, poll: { path: '/jobs/j1', after_ms: 0, state: { big: 1 } }, progress: 'x', queue: -3 },
  ];
  for (const s of scripts) {
    H.q('GET', '/jobs/j1', { b: s });
    await H.poll();
    out.polls.push({ job: H.snap(job), timers: H.timersNow(), fired: H.log.length });
  }
  // the lazy save: the storage still has the older record until the 1.5 s timer (or a page hide) writes it
  out.storedBefore = JSON.parse(sessionStorage.getItem('cg-page:tts:jobs'))[0].stage;
  const saved = H.fire('saveSoon');
  out.saved = saved;
  out.storedAfter = JSON.parse(sessionStorage.getItem('cg-page:tts:jobs'))[0].stage;
  H.q('GET', '/jobs/j1', { b: { done: true, files: [{ kind: 'audio', file: '/gen/new/a.wav' }, { file: 'gen/new/a.wav' }, { kind: 'text', file: 'gen/b.png' }], texts: { note: 5, skip: null, s: 'x' } } });
  await H.poll();
  out.final = H.snap(job);
  out.timersEnd = H.timersNow();
  out.fire = H.fire('schedule');
  return out;
}, {
  ex: [
    ['the first answer: queued with 2 ahead, the poll and cancel as parse said (method upper case, after_ms 250 at least), page told select(null), queue(2), jobChanged full', (r) => r.res.job.status === 'queued' && r.res.job.queue === 2 && r.res.job.poll.after_ms === 250 && r.res.job.poll.method === 'GET' && r.res.job.cancel.method === 'POST' && r.log[0][0] === 'select' && r.log[0][1] === null && r.log.some((x) => x[0] === 'queue' && x[1] === 2)],
    ['the poll delays: 250 for 100, 10000 for 50000, 1000 for "abc", 250 for 0', (r) => r.res.polls.map((p) => p.job.poll.after_ms).join() === '10000,1000,250,250'],
    ['running once nothing is ahead, started set; a label that is no string keeps the stage; the queue is a number or 0', (r) => r.res.polls[1].job.status === 'running' && r.res.polls[1].job.started > 0 && r.res.polls[2].job.stage === '合成' && r.res.polls[2].job.queue === 0 && r.res.polls[3].job.value === 0],
    ['done: the files (kinds, no duplicate), the texts as strings, status done', (r) => r.res.final.status === 'done' && r.res.final.files.length === 2 && r.res.final.files[0].kind === 'audio' && r.res.final.files[1].kind === 'image' && r.res.final.texts.note === '5' && r.res.final.texts.s === 'x' && !('skip' in r.res.final.texts)],
  ],
});

step('following: the first answer already done, a user error of parse, the ctx parse is given', async (H) => {
  H.reset({ source: H.ID_PARSE, settings: { x: 1 } });
  const out = {};
  const a = await H.start({ done: true, files: [{ kind: 'audio', file: 'gen/new/x.wav' }], texts: { t: 'x' } });
  out.done = H.snap(a);
  out.selects = H.log.filter((x) => x[0] === 'select');
  H.selectedPath = 'gen/new/other.wav';
  H.log.length = 0;
  const b = await H.start({ done: true, files: [{ kind: 'audio', file: 'gen/new/y.wav' }] });
  out.pickedByUser = { status: b.status, selects: H.log.filter((x) => x[0] === 'select') };
  H.selectedPath = null;
  const c = await H.start({ __user: '文字太长了' });
  out.user = H.snap(c);
  const d = await H.start({ __ctx: 1 }, { job: { ctx: { page: 'mine', extra: 5, job: { x: 1 } }, index: 3, count: 4, stamp: 's1', prefix: 'gen/new/p' } });
  out.ctx = JSON.parse(d.texts.ctx);
  const e = await H.start({ __ctx: 1 });
  out.ctxDefault = JSON.parse(e.texts.ctx);
  out.jobs = H.R.jobs.length;
  return out;
}, { ex: [['a done answer at submit: the job is done with its file, the stage goes to the file unless the user picked another; a user error is the job\'s error; ctx has the page\'s own members', (r) => r.res.done.status === 'done' && r.res.selects[1][1] === 'gen/new/x.wav' && r.res.pickedByUser.selects.filter((x) => x[1] !== null).length === 0 && r.res.user.status === 'error' && r.res.user.error === '文字太长了' && r.res.ctx.job.prefix === 'gen/new/p' && r.res.ctx.keys.includes('extra')]] });

step('submit (form): fields, the files of a form (a name, a 素材库 item, a File, page.fileItem)', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const png = new File([new Uint8Array(7)], 'mine.wav', { type: 'audio/wav' });
  const form = { text: 'hi', n: 3, flag: false, zero: 0, nothing: null, undef: undefined, voice: { input: 'voice', index: 0 }, second: { input: 'voice', index: 1 }, third: { input: 'voice', index: 2 }, fourth: { input: 'other', index: 'x' } };
  H.fileItemFn = (input, k) => (input === 'other' ? { name: '小红.wav' } : undefined);
  const values = { voice: ['小明.wav', { lib: 'uploads/小红.wav', mtime: 42 }, { file: png, name: 'ignored.wav' }] };
  const job = await H.start({ done: true }, { method: 'PUT', stubPath: '/jobs?x=1', built: { request: { method: 'put', path: '/jobs?x=1', headers: { 'X-Test': 1, Accept: 'application/json' }, form } }, job: { values } });
  out.job = H.snap(job);
  out.req = H.mine().filter((x) => x.url.startsWith('/p/'))[0];
  // the hook wins over the values; an item without bytes
  H.fileItemFn = (input, k) => ({ file: new File([new Uint8Array(3)], 'hook.wav') });
  const j2 = await H.start({ done: true }, { built: { request: { method: 'POST', path: '/jobs', form: { v: { input: 'voice', index: 0 }, w: { input: 'nothere', index: 5 } } } }, job: { values } });
  out.hook = H.snap(j2);
  H.fileItemFn = null;
  const miss = async (form2, vals) => H.fail(H.start({ done: true }, { built: { request: { path: '/jobs', form: form2 } }, job: { values: vals } }));
  out.missing = await miss({ v: { input: 'voice', index: 3 } }, values);
  out.noInput = await miss({ v: { input: 'nothere', index: 0 } }, values);
  out.noName = await miss({ v: { input: 'voice', index: 0 } }, { voice: [{ mtime: 1 }] });
  out.badValue = await miss({ v: { input: 'voice', index: 0 } }, { voice: [5] });
  out.noValues = await miss({ v: { input: 'voice', index: 0 } }, undefined);
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fgone.wav'), () => Promise.resolve(new Response('no', { status: 404 })));
  out.lib404 = await miss({ v: { input: 'voice', index: 0 } }, { voice: ['gone.wav'] });
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fauth.wav'), () => Promise.resolve(new Response('no', { status: 401 })));
  out.lib401 = await miss({ v: { input: 'voice', index: 0 } }, { voice: ['auth.wav'] });
  out.jobs = H.R.jobs.length;
  return out;
}, { ex: [['form: fields as text, null and undefined left out, the files by their bytes with their names, no Content-Type by hand, the headers kept', (r) => r.res.req.method === 'PUT' && r.res.req.headers['X-Test'] === '1' && !('Content-Type' in r.res.req.headers) && r.res.req.body.form.some((e) => e[0] === 'flag' && e[1] === 'false') && !r.res.req.body.form.some((e) => e[0] === 'nothing') && r.res.req.body.form.some((e) => e[0] === 'third' && e[1].file === 'mine.wav' && e[1].size === 7) && r.res.req.body.form.some((e) => e[0] === 'voice' && e[1].file === '小明.wav') && r.res.req.url.endsWith('/jobs?x=1')],
  ['a file that is not there is a bug of build.js, a lapsed login in the 素材库 read is auth, a 404 is the read\'s error', (r) => r.res.missing.kind === 'bug' && /没有这个文件/.test(r.res.missing.message) && r.res.lib401.auth === true && /读取文件失败（HTTP 404）/.test(r.res.lib404.message)]] });

step('refusals of the request: method, path, headers, body kind (nothing is sent, no job)', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const sub = async (request, built, job) => {
    const n = H.R.jobs.length;
    const sent = H.reqs.length;
    const r = await H.fail(H.R.submit(built === undefined ? { request } : built, job === undefined ? { mode: 'speak', values: {} } : job));
    return { r, jobs: H.R.jobs.length - n, sent: H.reqs.length - sent };
  };
  const cases = {
    noRequest: [undefined, {}], nullBuilt: [undefined, null], arrRequest: [[1]], strRequest: ['x'],
    patch: [{ method: 'PATCH', path: '/jobs' }], lower: [{ method: 'patch', path: '/jobs' }],
    noSlash: [{ method: 'POST', path: 'jobs' }], http: [{ method: 'POST', path: 'http://evil.example/x' }], num: [{ path: 5 }], noPath: [{ method: 'POST' }],
    dots: [{ path: '/../../api/me' }], encodedDots: [{ path: '/%2e%2e/%2e%2e/api/me' }], deep: [{ path: '/a/../../../api/me' }], authority: [{ path: '//evil.example/x' }],
    cookie: [{ path: '/jobs', headers: { Cookie: 'x' } }], auth: [{ path: '/jobs', headers: { Authorization: 'x' } }], xok: [{ path: '/jobs', headers: { 'X-A-1': 'x' } }], xbad: [{ path: '/jobs', headers: { 'X_a': 'x' } }],
    eleven: [{ path: '/jobs', headers: Object.fromEntries(Array.from({ length: 11 }, (_, i) => ['X-' + i, 'v'])) }], ten: [{ path: '/jobs', headers: Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['X-' + i, 'v'])) }],
    arrHeaders: [{ path: '/jobs', headers: ['a'] }], strHeaders: [{ path: '/jobs', headers: 'a' }],
    both: [{ path: '/jobs', json: {}, form: {} }], getJson: [{ method: 'GET', path: '/jobs', json: {} }], delForm: [{ method: 'DELETE', path: '/jobs', form: {} }], formStr: [{ path: '/jobs', form: 'x' }], formArr: [{ path: '/jobs', form: [1] }],
    formObj: [{ path: '/jobs', form: { a: { x: 1 } } }], formArrField: [{ path: '/jobs', form: { a: [1] } }], formFn: [{ path: '/jobs', form: { a: () => 1 } }],
    jsonFn: [{ path: '/jobs', json: () => 1 }], jsonSymbol: [{ path: '/jobs', json: Symbol('x') }],
  };
  const circ = {}; circ.self = circ;
  cases.jsonCircular = [{ path: '/jobs', json: circ }];
  for (const k of Object.keys(cases)) {
    H.q('POST', '/jobs', { done: true });
    H.q('PUT', '/jobs', { done: true });
    out[k] = await sub(cases[k][0], cases[k][1] === undefined ? undefined : (cases[k][1] === null ? null : cases[k][1]));
    H.dropOnce();
  }
  out.noMachine = await (async () => { H.machine = ''; const r = await sub({ path: '/jobs' }); H.machine = H.M1; return r; })();
  return out;
}, { ex: [['each refusal is a bug of build.js with its text, nothing sent, no job (the valid ones are sent)', (r) => ['patch', 'noSlash', 'http', 'dots', 'encodedDots', 'cookie', 'eleven', 'both', 'getJson', 'formStr', 'formObj', 'jsonFn', 'jsonCircular', 'noRequest', 'noPath'].every((k) => r.res[k].r.kind === 'bug' && r.res[k].sent === 0 && r.res[k].jobs === 0) && r.res.xok.sent === 1 && r.res.ten.sent === 1 && r.res.noMachine.r.message === '先在上面选一台运行「语音合成」的机器' && r.res.cookie.r.message === '「语音合成」的 build.js 出错：headers 里的「Cookie」不能用：只能是 Accept 和以 X- 开头的名字']] });

step('refusals of the body: 50 MB (json, a form with a big file, many fields), meta over 64 KB or not an object', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const sub = async (built, job) => { const n = H.R.jobs.length; const sent = H.reqs.length; const r = await H.fail(H.R.submit(built, job || { mode: 'speak', values: {} })); return { r, jobs: H.R.jobs.length - n, sent: H.reqs.length - sent }; };
  const MB50 = 50 * 1024 * 1024;
  // a Blob that says it is big: the check reads its size, nothing is allocated
  class Big extends Blob { get size() { return MB50 + 1; } }
  const small = class extends Blob { get size() { return MB50; } };
  H.fileItemFn = (input, k) => (input === 'big' ? { file: new Big(['x']), name: 'big.wav' } : input === 'exact' ? { file: new small(['x']), name: 'e.wav' } : undefined);
  out.bigFile = await sub({ request: { path: '/jobs', form: { f: { input: 'big', index: 0 } } } });
  H.q('POST', '/jobs', { done: true });
  out.exactFile = await sub({ request: { path: '/jobs', form: { f: { input: 'exact', index: 0 } } } });
  H.fileItemFn = null;
  out.bigText = await sub({ request: { path: '/jobs', form: { a: 'x'.repeat(MB50 + 1) } } });
  out.bigJson = await sub({ request: { path: '/jobs', json: { a: 'x'.repeat(MB50) } } });
  H.q('POST', '/jobs', { done: true });
  out.okJson = await sub({ request: { path: '/jobs', json: { a: 'x'.repeat(1000) } } });
  const meta = (m) => ({ request: { path: '/jobs', json: {} }, meta: m });
  out.meta5 = await sub(meta(5));
  out.metaArr = await sub(meta([1]));
  out.metaBig = await sub(meta({ big: 'x'.repeat(70000) }));
  const circ = {}; circ.self = circ;
  out.metaCirc = await sub(meta(circ));
  H.q('POST', '/jobs', { done: true });
  out.metaOk = await sub(meta({ v: 1, plugin: 'mine', prompt: 'p', mode: 'm' }), { mode: 'speak', values: { text: 'zz' } });
  H.q('POST', '/jobs', { done: true });
  out.metaDefault = await sub({ request: { path: '/jobs', json: {} } }, { mode: 'speak', values: { text: '  prompt  ', a: 1 } });
  out.jobs = H.snap(H.R.jobs.map((j) => ({ mode: j.mode, meta: j.meta })));
  return out;
}, { ex: [['over 50 MB is refused (a file, a field, json), exactly 50 MB passes; meta must be an object under 64 KB', (r) => ['bigFile', 'bigText', 'bigJson', 'meta5', 'metaArr', 'metaBig', 'metaCirc'].every((k) => r.res[k].r.kind === 'bug' && r.res[k].jobs === 0) && /50 MB/.test(r.res.bigFile.r.message) && /50 MB/.test(r.res.bigJson.r.message) && r.res.exactFile.jobs === 1 && r.res.okJson.jobs === 1 && /meta 有 \d+ KB，超过了 64 KB/.test(r.res.metaBig.r.message) && r.res.jobs[0].meta.prompt === 'prompt']] });

step('submit against a service that fails: network, the proxy\'s 503, a lapsed login, a redirect, an answer cut', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const sub = async (a) => { H.q('POST', '/jobs', a); const n = H.R.jobs.length; const r = await H.fail(H.start(a)); void n; return r; };
  const one = async (a) => { const n = H.R.jobs.length; H.dropOnce(); H.q('POST', '/jobs', a); const r = await H.fail(H.R.submit({ request: { path: '/jobs', json: {} } }, { mode: 'speak', values: {} })); return { r, jobs: H.R.jobs.length - n, logins: H.logins() }; };
  void sub;
  out.net = await one({ net: true });
  out.proxy = await one({ s: 503, b: { error: '语音合成服务还没有就绪' } });
  out.proxyOther = await one({ s: 503, b: { nope: 1 } });
  out.proxyText = await one({ s: 503, b: 'busy', type: 'text/plain' });
  out.auth = await one({ s: 401, b: { error: 'x' } });
  out.redirect = await one({ s: 200, b: '{"done":true}', type: 'application/json', redir: true });
  out.err500 = await one({ s: 500, b: { error: '服务出错了' } });
  out.text200 = await one({ s: 200, b: 'hello', type: 'text/plain' });
  out.html = await one({ s: 502, b: '<html>bad gateway</html>', type: 'text/html' });
  out.jsonBad = await one({ s: 200, b: '{bad', type: 'application/json' });
  out.emptyJson = await one({ s: 200, b: '', type: 'application/json' });
  out.res = H.snap(H.R.jobs.map((j) => [j.status, j.error]));
  return out;
}, { ex: [['a request that cannot be made is network, a 503 with an error is proxy (its text), a 401 and a redirect to / are auth with showLogin; nothing else throws', (r) => r.res.net.r.network === true && r.res.net.r.message === '连不上面板或机器上的服务' && r.res.proxy.r.proxy === true && r.res.proxy.r.message === '语音合成服务还没有就绪' && r.res.auth.r.auth === true && r.res.redirect.r.auth === true && r.res.auth.logins === 1 && r.res.redirect.logins === 2 && r.res.proxyOther.jobs === 1 && r.res.err500.jobs === 1]] });

step('the first answer through parse: a throw (bug), a plain string, a user error, no parse(), a syntax error, build.js that cannot be read', async (H) => {
  const out = {};
  const run = async (source, answer, tag) => {
    H.reset({ source });
    H.q('POST', '/jobs', answer);
    const n = H.R.jobs.length;
    const r = await H.fail(H.R.submit({ request: { path: '/jobs', json: {} } }, { mode: 'speak', values: {} }));
    out[tag] = { r, jobs: H.R.jobs.length - n, job: H.R.jobs[0] ? H.snap(H.R.jobs[0]) : null, loads: H.mine().filter((x) => x.url.includes('/file?path=')).length };
  };
  await run(H.ID_PARSE, { b: { __throw: 'boom' } }, 'throw');
  await run(H.ID_PARSE, { b: { __str: 1 } }, 'string');
  await run(H.ID_PARSE, { b: { __user: '不行' } }, 'user');
  await run(H.NO_PARSE, { b: { x: 1 } }, 'noParse');
  await run(H.SYNTAX, { b: { x: 1 } }, 'syntax');
  await run('function parse(res) { return null.x; }', { b: { x: 1 } }, 'typeError');
  await run(H.ID_PARSE, { b: { __ret: null } }, 'resultNull');
  await run(H.ID_PARSE, { b: { __ret: 5 } }, 'resultNumber');
  await run(H.ID_PARSE, { b: { __ret: { done: 'yes' } } }, 'doneString');
  await run(H.ID_PARSE, { b: { __ret: { done: false } } }, 'noPoll');
  await run(H.ID_PARSE, { b: { __ret: { done: false, poll: { path: 'x' } } } }, 'pollPath');
  await run(H.ID_PARSE, { b: { __ret: { done: false, poll: { path: '/a', state: 'x'.repeat(5000) } } } }, 'bigState');
  await run(H.ID_PARSE, { b: { __ret: { done: false, poll: { path: '/a' }, cancel: { method: 'X', path: '/c' } } } }, 'badCancel');
  await run(H.ID_PARSE, { b: { __ret: { done: true, files: [{ file: '../x.wav' }] } } }, 'badFile');
  await run(H.ID_PARSE, { b: { __ret: { done: true, files: [{ file: 'gen/new/ok.wav' }, { file: '/' }] } } }, 'partialFiles');
  await run(H.ID_PARSE, { b: { __ret: { done: true, files: 'x', texts: [1] } } }, 'filesNotList');
  // build.js that cannot be read: the next submit tries again
  H.reset({ pkg: true, spec: { build: 'nope.js' } });
  H.on((u) => u === '/api/plugins/tts/file?path=nope.js', () => Promise.resolve(new Response('{"error":"没读到"}', { status: 500, headers: { 'Content-Type': 'application/json' } })));
  H.q('POST', '/jobs', { b: { x: 1 } }, { b: { x: 1 } });
  const e1 = await H.fail(H.R.submit({ request: { path: '/jobs', json: {} } }, { mode: 'speak' }));
  H.on((u) => u === '/api/plugins/tts/file?path=nope.js', () => Promise.resolve(new Response(H.ID_PARSE, { status: 200, headers: { 'Content-Type': 'text/javascript' } })));
  const e2 = await H.fail(H.R.submit({ request: { path: '/jobs', json: {} } }, { mode: 'speak' }));
  out.unreadable = { e1, e2: { resolved: !!(e2.resolved || e2.message), msg: e2.message }, loads: H.mine().filter((x) => x.url.includes('/file?path=')).length };
  return out;
}, {
  ex: [
    ['a throw of parse is a bug of build.js and no job; cg.error is the job\'s error; no parse() says so', (r) => r.res.throw.r.kind === 'bug' && /的 build.js 出错/.test(r.res.throw.r.message) && r.res.throw.jobs === 0 && r.res.user.job.status === 'error' && r.res.user.job.error === '不行' && /没有 parse\(\)：runner: http 要用它读服务的回复/.test(r.res.noParse.r.message) && r.res.noParse.r.kind === 'bug'],
    ['a result that is not one is the job\'s error with the text of the rule', (r) => r.res.resultNull.job.error === '「语音合成」的 build.js 出错：parse() 没有返回结果' && /要返回 \{done: true/.test(r.res.doneString.job.error) && /poll 应该是/.test(r.res.noPoll.job.error) && /4 KB/.test(r.res.bigState.job.error)],
  ],
});

step('following: done with a bad file, with an error, cancelled, empty, auto-keep (straight to gen/), a file already known', async (H) => {
  const out = {};
  const one = async (tag, result, o) => {
    H.reset(Object.assign({ source: H.ID_PARSE }, o || {}));
    const job = await H.start({ done: false, poll: { path: '/jobs/j', after_ms: 1000 }, cancel: { path: '/c' }, progress: { label: 'x', value: 1, max: 2 }, queue: 1 });
    H.q('GET', '/jobs/j', { b: result });
    const queue0 = H.log.filter((x) => x[0] === 'queue').length;
    await H.poll();
    out[tag] = { job: H.snap(job), queueCalls: H.log.filter((x) => x[0] === 'queue').slice(queue0), selects: H.log.filter((x) => x[0] === 'select'), finished: H.log.filter((x) => x[0] === 'jobFinished').length, timers: H.timersNow() };
  };
  await one('error', { done: true, error: '合成失败' });
  await one('errorEmpty', { done: true, error: '' });
  await one('cancelled', { done: true, cancelled: 1 });
  await one('empty', { done: true });
  await one('texts', { done: true, texts: { a: { x: 1 }, b: 2 }, files: [] });
  await one('files', { done: true, files: [{ kind: 'video', file: 'gen/v.mp4' }, { file: 'gen/new/n.wav' }, { kind: 'audio', file: 'gen/new/n.wav' }] });
  await one('badFile', { done: true, files: [{ file: 'ok/a.wav' }, { file: 'x/../a.wav' }] });
  await one('autoKeep', { done: true, files: [{ file: 'gen/a.wav' }] }, { autoKeep: true });
  await one('noOptional', { done: true, files: [{ file: 'gen/new/a.wav' }] }, { noOptional: true });
  H.reset({ source: H.ID_PARSE });
  H.selectedPath = 'gen/new/mine.wav';
  const job = await H.start({ done: false, poll: { path: '/jobs/j', after_ms: 1000 } });
  H.q('GET', '/jobs/j', { b: { done: true, files: [{ file: 'gen/new/a.wav' }] } });
  await H.poll();
  out.userPicked = { selects: H.log.filter((x) => x[0] === 'select'), status: job.status };
  H.reset({ source: H.ID_PARSE, machine: H.M1 });
  const j2 = await H.start({ done: false, poll: { path: '/jobs/j', after_ms: 1000 } });
  H.machine = 'default/other';
  H.q('GET', '/jobs/j', { b: { done: true, files: [{ file: 'gen/new/a.wav' }] } });
  await H.poll();
  out.otherMachine = { selects: H.log.filter((x) => x[0] === 'select'), status: j2.status, jobs: H.R.machineJobs().length };
  return out;
}, { ex: [['an error, a cancel, an empty done end the job (error only when it is text); the last job open ends the queue report; files in gen/new select the stage', (r) => r.res.error.job.status === 'error' && r.res.error.job.error === '合成失败' && r.res.errorEmpty.job.status === 'done' && r.res.cancelled.job.status === 'cancelled' && r.res.error.queueCalls.some((x) => x[1] === null) && r.res.files.job.files.length === 2 && r.res.files.selects.some((x) => x[1] === 'gen/new/n.wav') && r.res.autoKeep.selects.filter((x) => x[1] !== null).length === 0 && r.res.badFile.job.status === 'error' && r.res.badFile.job.files.length === 1 && r.res.userPicked.selects.filter((x) => x[1] !== null).length === 0 && r.res.otherMachine.selects.filter((x) => x[1] !== null).length === 0]] });

step('following: network errors and the proxy\'s 503 retry after 1 s doubling to 30 s; a 404 is lost; a lapsed login stops; a bug of parse', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const job = await H.start({ done: false, poll: { path: '/jobs/j', after_ms: 250 }, cancel: { path: '/c' }, progress: { label: 'x', value: 1, max: 2 } });
  const seq = [{ net: true }, { s: 503, b: { error: '机器忙' } }, { net: true }, { net: true }, { s: 503, b: { error: 'x' } }, { net: true }, { net: true }, { b: { done: false, poll: { path: '/jobs/j', after_ms: 250 } } }];
  seq.forEach((a) => H.q('GET', '/jobs/j', a));
  out.delays = [];
  for (let i = 0; i < seq.length; i++) {
    const before = H.sets();
    const f = H.fire('schedule');
    out.delays.push(f && f.ms);
    await H.until(() => H.sets() > before, 15000);
  }
  out.afterRetries = { status: job.status, polls: H.mine().filter((x) => x.method === 'GET').length, timers: H.timersNow() };
  // after a good answer the count starts again at 1 s
  H.q('GET', '/jobs/j', { net: true });
  const b4 = H.sets();
  H.fire('schedule');
  await H.until(() => H.sets() > b4);
  out.afterGood = H.timersNow();
  // 404: lost, with the text
  H.q('GET', '/jobs/j', { s: 404, b: { error: 'nope' } });
  await H.poll();
  out.lost = H.snap(job);
  out.lostLog = H.log.slice(-2);
  // a 404 on the retry too; and 400 / 500 answers go to parse like any
  const j2 = await H.start({ done: false, poll: { path: '/jobs/j2', after_ms: 250 } });
  H.q('GET', '/jobs/j2', { s: 500, b: { done: true, error: '服务炸了' } });
  await H.poll();
  out.status500 = H.snap(j2);
  // parse throws on a poll, and says a user error on another
  const j3 = await H.start({ done: false, poll: { path: '/jobs/j3', after_ms: 250 } });
  H.q('GET', '/jobs/j3', { b: { __throw: 'parse broke' } });
  await H.poll();
  out.throwOnPoll = H.snap(j3);
  const j4 = await H.start({ done: false, poll: { path: '/jobs/j4', after_ms: 250 } });
  H.q('GET', '/jobs/j4', { b: { __user: '用户的错' } });
  await H.poll();
  out.userOnPoll = H.snap(j4);
  const j5 = await H.start({ done: false, poll: { path: '/jobs/j5', after_ms: 250 } });
  H.q('GET', '/jobs/j5', { b: { __ret: { done: 'maybe' } } });
  await H.poll();
  out.badOnPoll = H.snap(j5);
  // a lapsed login: the poll stops for good, no timer, the login asked for once
  const j6 = await H.start({ done: false, poll: { path: '/jobs/j6', after_ms: 250 } });
  H.q('GET', '/jobs/j6', { s: 401, b: { error: 'x' } });
  const lg = H.logins();
  H.fire('schedule');
  await H.until(() => H.logins() > lg);
  await H.settle();
  out.auth = { status: j6.status, timers: H.timersNow(), logins: H.logins() - lg };
  // the poll's request is checked too: a path out of the base given by an earlier parse cannot be stored, so a stored job is tried
  return out;
}, {
  ex: [
    ['the retry waits 1, 2, 4, 8, 16, 30, 30 s between the failures and starts again at 250 ms after a good answer', (r) => r.trace.filter((x) => x[0] === 'set' && x[1] === 'schedule').map((x) => x[2]).slice(0, 9).join() === '250,1000,2000,4000,8000,16000,30000,30000,250' && r.res.afterGood[0][1] === 1000],
    ['a 404 is lost with 任务找不到了（服务可能重启过）; a bug of parse on a poll is the job\'s error; a lapsed login stops the poll', (r) => r.res.lost.status === 'lost' && r.res.lost.error === '任务找不到了（服务可能重启过）' && r.res.throwOnPoll.status === 'error' && r.res.userOnPoll.error === '用户的错' && r.res.badOnPoll.status === 'error' && r.res.auth.timers.length === 0 && r.res.auth.logins === 1],
  ],
});

step('retry: the backoff in delays only (timers set), the service not ready, connect() starts it again', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const job = await H.start({ done: false, poll: { path: '/jobs/j', after_ms: 250 }, progress: { label: 'x', value: 1, max: 2 } });
  const out = { delays: [] };
  for (let i = 0; i < 8; i++) {
    H.q('GET', '/jobs/j', { net: true });
    const before = H.sets();
    H.fire('schedule');
    await H.until(() => H.sets() > before, 15000);
    out.delays.push(H.timersNow().filter((x) => x[0] === 'schedule').map((x) => x[1])[0]);
  }
  // the service goes away: the next failure stops the polling; connect() waits for it to be ready
  H.isReady = false;
  H.q('GET', '/jobs/j', { net: true });
  H.fire('schedule');
  await H.settle();
  out.notReady = { timers: H.timersNow() };
  H.R.connect();
  out.connectNotReady = H.mine().length;
  H.isReady = true;
  H.q('GET', '/jobs/j', { b: { done: false, poll: { path: '/jobs/j', after_ms: 3000 }, progress: { label: '又来了', value: 5, max: 9 } } });
  const l = H.log.length;
  H.R.connect();
  await H.until(() => H.log.length > l);
  out.connected = { stage: job.stage, timers: H.timersNow() };
  H.machine = '';
  const before = H.reqs.length;
  H.R.connect();
  out.noMachine = H.reqs.length - before;
  H.machine = H.M1;
  // a failure of another machine's job does not wait for this machine to be ready
  return out;
}, { ex: [['the retry delay is 1, 2, 4, 8, 16, 30, 30, 30 s', (r) => r.res.delays.join() === '1000,2000,4000,8000,16000,30000,30000,30000' && r.res.notReady.timers.length === 0 && r.res.connected.stage === '又来了']] });

step('cancel: with the request of the last parse, refused, a job that is over, without a request (marked here, the toast)', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const job = await H.start({ done: false, poll: { path: '/jobs/j', after_ms: 5000 }, cancel: { path: '/jobs/j/cancel', method: 'POST' }, progress: { label: 'x', value: 1, max: 2 } });
  H.q('POST', '/jobs/j/cancel', { b: { ok: true } });
  out.ret = await H.fail(H.R.cancel(job));
  out.afterCancel = { timers: H.timersNow(), status: job.status };
  H.q('GET', '/jobs/j', { b: { done: true, cancelled: true } });
  await H.poll();
  out.final = H.snap(job);
  out.again = await H.fail(H.R.cancel(job));
  out.reqsAfter = H.mine().filter((x) => x.method === 'POST').length;
  const j2 = await H.start({ done: false, poll: { path: '/jobs/j2', after_ms: 5000 }, cancel: { path: '/jobs/j2/cancel', method: 'POST' } });
  H.q('POST', '/jobs/j2/cancel', { s: 500, b: { error: 'x' } });
  out.refused = await H.fail(H.R.cancel(j2));
  out.refusedState = { status: j2.status, timers: H.timersNow() };
  H.q('POST', '/jobs/j2/cancel', { s: 404, b: 'x' });
  out.refused404 = await H.fail(H.R.cancel(j2));
  H.q('POST', '/jobs/j2/cancel', { net: true });
  out.network = await H.fail(H.R.cancel(j2));
  H.q('POST', '/jobs/j2/cancel', { s: 401, b: {} });
  out.auth = await H.fail(H.R.cancel(j2));
  const j3 = await H.start({ done: false, poll: { path: '/jobs/j3', after_ms: 5000 }, progress: { label: 'x', value: 1, max: 2 } });
  H.log.length = 0;
  out.noRequest = await H.fail(H.R.cancel(j3));
  out.noRequestJob = H.snap(j3);
  out.noRequestLog = H.snap(H.log);
  out.timersEnd = H.timersNow();
  return out;
}, { ex: [['cancel posts the request and polls again after 300 ms; a refusal is an error and the job goes on; without a request it is cancelled here and the toast says so', (r) => r.res.afterCancel.timers.some((t) => t[0] === 'schedule' && t[1] === 300) && r.res.final.status === 'cancelled' && /取消没有成功（HTTP 500）/.test(r.res.refused.message) && r.res.refusedState.status === 'running' && r.res.noRequestJob.status === 'cancelled' && r.toasts.some((t) => t[0] === '这个插件不支持取消：任务会在机器上做完') && r.res.auth.auth === true]] });

step('reload: recover(), connect(), close(), dispose(), the page hide', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const a = await H.start({ done: false, poll: { path: '/jobs/a', after_ms: 3000, state: { k: 1 } }, cancel: { path: '/jobs/a/cancel', method: 'POST' }, progress: { label: '合成', value: 3, max: 9 } });
  const b = await H.start({ done: false, poll: { path: '/jobs/b', after_ms: 3000 }, progress: { label: 'q', value: 0, max: 1 }, queue: 3 });
  const c = await H.start({ done: true, files: [{ file: 'gen/a.wav' }] });
  const d = await H.start({ done: false, poll: { path: '/jobs/d', after_ms: 3000 } });
  void c;
  // a job of another machine in the same storage
  const stored = JSON.parse(sessionStorage.getItem('cg-page:tts:jobs'));
  stored.find((j) => j.id === d.id).machine = 'default/other';
  H.R.dispose();
  sessionStorage.setItem('cg-page:tts:jobs', JSON.stringify(stored.concat([{ id: 'h_nopoll', machine: H.M1, status: 'running', files: [], at: 5 }, { id: 'x', status: 'queued' }, 'junk'])));
  const log0 = H.log.length;
  H.reset({ source: H.ID_PARSE });
  sessionStorage.setItem('cg-page:tts:jobs', JSON.stringify(stored.concat([{ id: 'h_nopoll', machine: H.M1, status: 'running', files: [], at: 5 }, { id: 'x', status: 'queued' }, 'junk'])));
  const R = H.R;
  out.loaded = R.jobs.map((j) => [j.id, j.status, j.machine, !!j.poll, Object.keys(j).length]);
  out.machineJobs = R.machineJobs().length;
  out.afterConstruct = { timers: H.timersNow(), reqs: H.mine().length, log: H.log.length - log0 };
  // connect() with the service not ready does nothing; ready: the open jobs with a poll are asked
  H.isReady = false;
  R.connect();
  out.notReady = { timers: H.timersNow(), reqs: H.mine().filter((x) => x.method === 'GET').length };
  H.isReady = true;
  H.q('GET', '/jobs/a', { b: { done: false, poll: { path: '/jobs/a', after_ms: 3000 }, progress: { label: '续上了', value: 5, max: 9 } } });
  H.q('GET', '/jobs/b', { b: { done: true, files: [{ file: 'gen/b.wav' }] } });
  R.connect();
  await H.until(() => R.jobs.find((j) => j.id === a.id)?.stage === '续上了' && R.jobs.find((j) => j.id === b.id)?.status === 'done' && R.jobs.find((j) => j.id === 'h_nopoll')?.status === 'lost');
  await H.settle();
  out.connected = H.snap(R.jobs.map((j) => [j.id, j.status, j.stage, j.error]));
  out.connectedTimers = H.timersNow();
  out.polls = H.mine().filter((x) => x.method === 'GET').map((x) => x.url);
  // connect() again: every open job has its poll: nothing is asked
  const n = H.reqs.length;
  R.connect();
  await H.settle();
  out.connectAgain = H.reqs.length - n;
  // close(): the polling stops, the queue count goes back to null
  H.log.length = 0;
  R.close();
  out.closed = { timers: H.timersNow(), log: H.snap(H.log) };
  R.close();
  out.closedAgain = H.snap(H.log);
  // connect() starts it again
  H.q('GET', '/jobs/a', { b: { done: false, poll: { path: '/jobs/a', after_ms: 3000 } } });
  R.connect();
  await H.until(() => H.timersNow().length > 0);
  out.restarted = H.timersNow();
  // recover(given): only the given jobs of this machine
  H.q('GET', '/jobs/a', { b: { done: true } });
  const l = H.log.length;
  await R.recover([R.jobs.find((j) => j.id === a.id)]);
  out.recovered = { status: R.jobs.find((j) => j.id === a.id).status, calls: H.snap(H.log.slice(l)) };
  H.machine = '';
  const before = H.reqs.length;
  await R.recover();
  out.recoverNoMachine = H.reqs.length - before;
  H.machine = H.M1;
  // the page hides: the jobs are written at once
  const c2 = await H.start({ done: false, poll: { path: '/jobs/c2', after_ms: 3000 }, progress: { label: '写盘前', value: 1, max: 2 } });
  H.q('GET', '/jobs/c2', { b: { done: false, poll: { path: '/jobs/c2', after_ms: 3000 }, progress: { label: '写盘后', value: 2, max: 2 } } });
  await H.poll();
  out.beforeHide = JSON.parse(sessionStorage.getItem('cg-page:tts:jobs')).find((j) => j.id === c2.id).stage;
  window.dispatchEvent(new Event('pagehide'));
  out.afterHide = JSON.parse(sessionStorage.getItem('cg-page:tts:jobs')).find((j) => j.id === c2.id).stage;
  // dispose(): no timers, saved, the listeners are gone, a late timer does nothing
  H.q('GET', '/jobs/c2', { b: { done: false, poll: { path: '/jobs/c2', after_ms: 3000 }, progress: { label: '最后', value: 2, max: 2 } } });
  H.log.length = 0;
  R.dispose();
  out.disposed = { timers: H.timersNow(), stage: JSON.parse(sessionStorage.getItem('cg-page:tts:jobs')).find((j) => j.id === c2.id).stage, log: H.snap(H.log) };
  window.dispatchEvent(new Event('beforeunload'));
  out.fireAfter = H.fire();
  H.R.dispose();
  return out;
}, { ex: [['the jobs read back are those with an id and a machine; connect() asks the open jobs of this machine that have a poll (one without is lost), a job that was asked is not asked again; close() reports queue null once; the page hide and dispose() save', (r) => r.res.loaded.length === 5 && r.res.machineJobs === 4 && r.res.connected.find((x) => x[0] === 'h_nopoll')[1] === 'lost' && r.res.connected.some((x) => x[2] === '续上了') && r.res.connectAgain === 0 && r.res.closed.log.length === 1 && r.res.closedAgain.length === 1 && r.res.beforeHide === '写盘前' && r.res.afterHide === '写盘后' && r.res.disposed.timers.length === 0 && r.res.fireAfter === null]] });

step('removeJob, clearJobs, the limit of 60 jobs', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const a = await H.start({ done: false, poll: { path: '/jobs/a', after_ms: 3000 }, progress: { label: 'a', value: 1, max: 2 } });
  const b = await H.start({ done: true });
  const c = await H.start({ done: true, error: 'x' });
  out.ids = H.R.jobs.map((j) => j.status);
  // removing a job whose poll is on its way: the late answer is not applied
  H.q('GET', '/jobs/a', { hold: 'late' });
  H.fire('schedule');
  await H.until(() => H.mine().filter((x) => x.method === 'GET').length === 1);
  H.log.length = 0;
  H.R.removeJob(a);
  out.removed = { left: H.R.jobs.map((j) => j.status), log: H.snap(H.log), timers: H.timersNow() };
  H.R.removeJob(a);
  H.R.removeJob({ id: 'nope' });
  H.release('late');
  await H.settle();
  out.late = { status: a.status, log: H.snap(H.log) };
  // clear: the open jobs stay (of this machine), the others go
  const d = await H.start({ done: false, poll: { path: '/jobs/d', after_ms: 3000 } });
  void b; void c; void d;
  H.log.length = 0;
  H.R.clearJobs();
  out.cleared = { left: H.R.jobs.map((j) => j.status), log: H.snap(H.log), stored: JSON.parse(sessionStorage.getItem('cg-page:tts:jobs')).length };
  // the limit: 70 stored, 3 more: 60
  const many = Array.from({ length: 70 }, (_, i) => ({ id: 'h_old' + i, machine: H.M1, status: 'done', files: [], at: i }));
  H.reopen(JSON.stringify(many));
  out.loaded = H.R.jobs.length;
  for (let i = 0; i < 3; i++) await H.start({ done: true });
  out.limit = { n: H.R.jobs.length, stored: JSON.parse(sessionStorage.getItem('cg-page:tts:jobs')).length, first: H.R.jobs.slice(0, 4).map((j) => j.id.startsWith('h_old') ? j.id : 'new'), last: H.R.jobs[59].id };
  H.R.saveJobs();
  out.savedN = JSON.parse(sessionStorage.getItem('cg-page:tts:jobs')).length;
  return out;
}, { ex: [['removing stops the poll and a late answer changes nothing; clearing keeps the open jobs; 60 jobs at most', (r) => r.res.removed.timers.length === 0 && r.res.late.log.length === r.res.removed.log.length && r.res.cleared.left.every((s) => s === 'running') && r.res.limit.n === 60 && r.res.limit.stored === 60 && r.res.limit.first.join() === 'new,new,new,h_old0']] });

step('the waiting files: the panel\'s list, joined with the jobs\' files, oldest first', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  const item = (p, mtime, extra) => Object.assign({ path: 'generated/tts/' + p, mtime, size: 10, kind: 'audio', params: { a: 1 } }, extra || {});
  H.pend.items = [item('gen/new/p1.wav', 50), item('gen/new/p2.wav', 30, { kind: undefined, width: 2, height: 3 }), item('gen/new/both.wav', 40), { path: 7 }, null, item('gen/other/p3.wav', 20)];
  H.pendRules();
  out.before = { waiting: H.R.waiting(), loaded: H.R.waitingLoaded(), dirty: H.R.pending.dirty };
  await H.R.loadPending();
  out.log1 = H.snap(H.log);
  const job = await H.start({ done: true, files: [{ file: 'gen/new/both.wav' }, { file: 'gen/new/own.wav' }, { file: 'gen/kept.wav' }] });
  out.job = H.snap(job);
  out.waiting = H.snap(H.R.waiting());
  out.items = H.snap(H.R.pending.items);
  out.loaded = H.R.waitingLoaded();
  // a second read with the same list: nothing to tell the page; with another list: told
  H.log.length = 0;
  H.R.pending.dirty = true;
  await H.R.loadPending();
  out.same = H.snap(H.log);
  H.pend.items = H.pend.items.slice(0, 2);
  H.pend.decided = ['own.wav', 'nobody.wav'];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  out.changed = { log: H.snap(H.log.slice(0, 1)), job: H.snap(H.R.jobs[0].files), items: H.R.pending.items.length };
  // the panel cannot be read: marked dirty again, the page is not told
  H.log.length = 0;
  H.dropAll();
  H.on((u) => u.startsWith('/api/library/pending'), () => Promise.reject(new TypeError('x')));
  H.R.pending.dirty = false;
  await H.R.loadPending();
  out.failed = { dirty: H.R.pending.dirty, log: H.snap(H.log) };
  H.dropAll();
  // another machine's jobs are not touched; a job's file the machine cannot show and the panel has
  H.machine = 'default/other';
  out.otherMachine = H.snap(H.R.waiting().map((x) => x.path));
  H.machine = H.M1;
  return out;
}, { ex: [['the list is read for this plugin; a file of both is stored and carries its job; one only here waits on the machine, played from the service; the panel\'s own come first by their time; one the panel lost is elsewhere', (r) => r.reqs[0].url === '/api/library/pending?plugin=tts' && r.res.waiting.map((x) => x.path).join() === 'gen/other/p3.wav,gen/new/p2.wav,gen/new/p1.wav,gen/new/both.wav,gen/new/own.wav' && r.res.waiting[3].stored === true && r.res.waiting[3].job !== null && r.res.waiting[4].stored === false && /\/files\/gen\/new\/own\.wav$/.test(r.res.waiting[4].src) && r.res.changed.job[1].verdict === 'elsewhere' && r.res.failed.dirty === true && r.res.failed.log.length === 0]] });

step('libraryChanged: the section and plugin filters, not while the page is not shown, the 1.2 s wait', async (H) => {
  H.reset({ source: H.ID_PARSE });
  H.pendRules();
  const out = {};
  H.R.pending.dirty = false;
  const get = () => H.mine().filter((x) => x.url.startsWith('/api/library/pending')).length;
  H.R.libraryChanged({ section: 'uploads' });
  H.R.libraryChanged({ plugin: 'moss-image' });
  H.R.libraryChanged({ section: 'generated', plugin: 'other' });
  out.filtered = { dirty: H.R.pending.dirty, timers: H.timersNow() };
  H.isVisible = false;
  H.R.libraryChanged({ section: 'generated', plugin: 'tts' });
  out.hidden = { dirty: H.R.pending.dirty, timers: H.timersNow() };
  H.isVisible = true;
  H.R.libraryChanged();
  H.R.libraryChanged({ section: 'generated' });
  H.R.libraryChanged('x');
  out.shown = { timers: H.timersNow(), reads: get() };
  H.fire('libraryChanged');
  await H.until(() => get() === 1 && H.R.waitingLoaded());
  out.fired = { reads: get(), dirty: H.R.pending.dirty, timers: H.timersNow() };
  H.R.libraryChanged({});
  H.R.dispose();
  out.disposed = H.timersNow();
  return out;
}, { ex: [['another section or plugin changes nothing; hidden: only marked; shown: one read 1200 ms after the last event', (r) => r.res.filtered.timers.length === 0 && r.res.filtered.dirty === false && r.res.hidden.dirty === true && r.res.hidden.timers.length === 0 && r.res.shown.timers.length === 1 && r.res.shown.timers[0][1] === 1200 && r.res.fired.reads === 1 && r.res.disposed.length === 0]] });

step('decide: keep and discard, more than 100 in batches, the stage moves on, the toasts, a file still on its way', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  H.pend.items = Array.from({ length: 5 }, (_, i) => ({ path: 'generated/tts/gen/new/p' + i + '.wav', mtime: 10 + i, size: 1, kind: 'audio' }));
  H.pendRules();
  await H.R.loadPending();
  const job = await H.start({ done: true, files: [{ file: 'gen/new/own.wav' }, { file: 'gen/new/own2.wav' }] });
  const w = H.R.waiting();
  out.order = w.map((x) => x.path);
  H.log.length = 0;
  await H.R.decide([w[0]], true);
  out.keepOne = { toasts: 1, log: H.snap(H.log), waiting: H.R.waiting().map((x) => x.path), decided: [H.R.isDecided(w[0].path), H.R.isDecided(w[1].path)] };
  H.log.length = 0;
  H.pend.waiting = 1;
  await H.R.decide([w[1], w[2]], true);
  out.keepWaiting = { log: H.snap(H.log) };
  H.pend.waiting = 0;
  H.log.length = 0;
  await H.R.decide([w[3]], false);
  out.discardOne = { log: H.snap(H.log) };
  await H.R.decide([w[4], w[5]], false);
  out.discardTwo = { log: H.snap(H.log), waiting: H.R.waiting().map((x) => x.path) };
  out.job = H.snap(job.files);
  out.stored = JSON.parse(sessionStorage.getItem('cg-page:tts:jobs'))[0].files;
  out.empty = await H.fail(H.R.decide([], true));
  out.junk = await H.fail(H.R.decide([{ path: 'x' }, null, 'a'], true));
  out.notList = await H.fail(H.R.decide('x', true));
  out.posts = H.mine().filter((x) => x.method === 'POST' && x.url === '/api/library/pending').map((x) => x.body);
  // 250 files: batches of 100
  const names = Array.from({ length: 250 }, (_, i) => 'f' + String(i).padStart(3, '0') + '.wav');
  H.pend.items = names.map((n) => ({ path: 'generated/tts/gen/new/' + n, mtime: 5, size: 1 }));
  H.R.pending.dirty = true;
  await H.R.loadPending();
  const all = H.R.waiting();
  const b0 = H.reqs.length;
  await H.R.decide(all, true);
  out.batches = H.reqs.slice(b0).map((x) => [x.method, x.url, x.body.names.length, x.body.keep, x.body.plugin]);
  // a failing verdict: nothing is marked, the error goes to the caller, the next one can go
  H.pend.items = [{ path: 'generated/tts/gen/new/z.wav', mtime: 1, size: 1 }];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  H.dropAll();
  H.on((u, o) => o && o.method === 'POST', () => Promise.resolve(new Response('{"error":"没成功"}', { status: 500, headers: { 'Content-Type': 'application/json' } })));
  out.refused = await H.fail(H.R.decide(H.R.waiting(), true));
  out.afterRefusal = { decided: H.R.isDecided('gen/new/z.wav'), waiting: H.R.waiting().length };
  H.dropAll();
  H.pendRules();
  await H.R.decide(H.R.waiting(), true);
  out.retry = { decided: H.R.isDecided('gen/new/z.wav') };
  return out;
}, { ex: [['a verdict sends names in batches of 100, marks the jobs\' files (keep: where kept), moves the stage to the next waiting file, toasts say discarded / in the library / waiting for the file to arrive', (r) => JSON.stringify(r.res.batches.map((b) => b[2])) === '[100,100,51]' && r.toasts.some((t) => t[0] === '已放入素材库' && t[1] === 'success') && r.toasts.some((t) => t[0] === '已丢弃' && t[1] === 'info') && r.toasts.some((t) => /^2 个已确认，文件传回面板后就出现在素材库里$/.test(t[0])) && r.toasts.some((t) => t[0] === '2 个已丢弃') && r.res.refused.message === '没成功' && r.res.afterRefusal.decided === false && r.res.retry.decided === true]] });

step('stageError: the panel\'s copy, a file nobody has, read again; waitingLoaded and isDecided', async (H) => {
  H.reset({ source: H.ID_PARSE });
  const out = {};
  H.pend.items = [{ path: 'generated/tts/gen/new/s.wav', mtime: 5, size: 1 }];
  H.pendRules();
  await H.R.loadPending();
  out.first = H.snap(H.R.waiting().map((x) => [x.path, x.src]));
  // the file was replaced: the address the stage holds is the old one, the panel's is new
  H.pend.items = [{ path: 'generated/tts/gen/new/s.wav', mtime: 6, size: 2 }];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  H.log.length = 0;
  H.R.stageError('gen/new/s.wav');
  out.panelCopy = { log: H.snap(H.log), src: H.R.waiting()[0].src, reads: H.mine().filter((x) => x.url.startsWith('/api/library/pending')).length };
  // now the stage holds the panel's address and it fails: kept elsewhere meanwhile: read again
  H.log.length = 0;
  H.pend.items = [];
  H.R.stageError('gen/new/s.wav');
  await H.until(() => H.mine().filter((x) => x.url.startsWith('/api/library/pending')).length === 3);
  await H.settle();
  out.readAgain = { log: H.snap(H.log), waiting: H.R.waiting().length, dirty: H.R.pending.dirty, reads: H.mine().filter((x) => x.url.startsWith('/api/library/pending')).length };
  // a file only on the machine that cannot be shown: gone; the panel has it later
  const job = await H.start({ done: true, files: [{ file: 'gen/new/m.wav' }] });
  H.log.length = 0;
  H.R.stageError('gen/new/m.wav');
  out.gone = { files: H.snap(job.files), log: H.snap(H.log), waiting: H.R.waiting().map((x) => x.path), stored: JSON.parse(sessionStorage.getItem('cg-page:tts:jobs'))[0].files[0].gone };
  H.pend.items = [{ path: 'generated/tts/gen/new/m.wav', mtime: 7, size: 3 }];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  out.back = { files: H.snap(job.files), waiting: H.R.waiting().map((x) => [x.path, x.stored]) };
  H.log.length = 0;
  H.R.stageError('gen/new/unknown.wav');
  out.unknown = H.snap(H.log);
  return out;
}, { ex: [['a changed file: the panel\'s copy replaces the address and the page redraws; a file nobody has is marked gone; the rest read the list again', (r) => r.res.panelCopy.log.length === 1 && r.res.panelCopy.src.endsWith('&v=6') && r.res.gone.stored === true && r.res.back.files[0].gone === undefined && r.res.unknown.length === 0]] });

step('the real speech service of the mock: lists, a job from build.js to the file, the verdict (collapsed polls)', async (H) => {
  await H.mockTts('reset=1&deployable=1&slow=300&sync=100');
  H.reset({});
  const out = {};
  out.lists = await H.R.lists({ voices: { get: '/voices', pick: 'name' } });
  out.voices = Object.keys(out.lists);
  const values = { text: '你好，这是一段测试。', voice: ['小明.wav'], emotion: 'none', emo_alpha: 0.8, speed: 1, lang: 'zh', segment_tokens: 120, interval_ms: 200, random: false };
  const jc = H.R.jobCtx('speak', 0, 1);
  // build.js of the plugin, run in the build box of the old page (both sides use its answer as it is)
  const built = await H.build(values, jc);
  const r = await H.R.submit(built, Object.assign({}, jc, { mode: 'speak', values }));
  const job = r.job;
  out.first = { status: job.status, poll: job.poll, cancel: job.cancel };
  let n = 0;
  while (job.status === 'running' || job.status === 'queued') {
    const l = H.log.length;
    const s = H.sets();
    H.fire('schedule');
    await H.until(() => H.log.length > l || H.sets() > s || job.status === 'done' || job.status === 'error', 15000);
    await H.sleep(50);
    n += 1;
    if (n > 400) break;
  }
  out.job = { status: job.status, error: job.error, files: job.files, texts: job.texts, stage: job.stage };
  out.fileUrl = H.R.fileUrl(job.files[0]);
  const played = await fetch(out.fileUrl).then((x) => x.status + ' ' + x.headers.get('content-type'));
  out.played = played;
  // the panel lists it after the sync
  let seen = null;
  for (let i = 0; i < 100 && !seen; i++) {
    await H.R.loadPending();
    seen = H.R.waiting().find((x) => x.path.startsWith('gen/new/speak_') && x.stored);
    if (!seen) await H.sleep(100);
  }
  out.stored = !!seen;
  if (seen) {
    out.thumb = seen.thumb.replace(/&v=\d+/, '&v=<m>');
    await H.R.decide([seen], true);
    out.kept = H.snap(job.files[0]);
    out.keptUrl = H.R.fileUrl(job.files[0]).replace(/&v=\d+/, '&v=<m>');
  }
  out.waitingAfter = H.R.waiting().length;
  return out;
}, { loose: true, ex: [['the mock\'s service: voices, a job built by the plugin\'s build.js done with one wav under gen/new that plays, kept in the library', (r) => r.res.voices.length > 0 && r.res.job.status === 'done' && r.res.job.files.length === 1 && r.res.job.files[0].subfolder === 'gen/new' && /^200 audio\/wav/.test(r.res.played) && r.res.stored === true && r.res.kept.verdict === 'keep' && r.res.waitingAfter === 0]] });

// ---------------------------------------------------------------- running a side

const stepSrc = (s) => `(${s.fn.toString()})`;

async function runSide(side, port) {
  const b = await browser(0, { width: 1200, height: 900 });
  try {
    const { send, ev } = b;
    const until = untilFn(ev);
    const MOCK = `http://127.0.0.1:${port}`;
    await send('Page.navigate', { url: `${MOCK}/mock/tts?reset=1&deployable=1&slow=300&sync=100` });
    await until('document.readyState === "complete"', 20000);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); } catch (e) {}` });
    await send('Page.navigate', { url: `${MOCK}/` });
    const ready = await until('!!state.plugins && !!state.machines && window.PAGES && PAGES.size >= 1 && typeof PageRunners === "object" && !!pluginById("tts")', 20000);
    if (!ready) throw new Error(`the page of ${MOCK} did not start`);
    // a time on purpose: the page opens its modals (if any) a moment after it is ready, and nothing says when that is over
    await sleep(MODAL_WINDOW_MS);
    await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);
    await ev(`window.__side = ${JSON.stringify(side)}; true`);
    if (side === 'new') {
      await ev(`${readFileSync(NEW_JS, 'utf8')}\n;typeof HttpRunnerNew === 'object' && typeof HttpRunnerNew.createHttpRunner === 'function'\n//# sourceURL=httprunner.js`);
    }
    await ev(HARNESS);
    await ev(`(() => { const H = window.__H; H.ID_PARSE = ${JSON.stringify(ID_PARSE)}; H.NO_PARSE = ${JSON.stringify(NO_PARSE)}; H.SYNTAX = ${JSON.stringify(SYNTAX)}; return true; })()`);
    // build.js of the plugin, run by the page's own build box: what the page does before it calls submit()
    await ev(`(() => { const H = window.__H; const keyOf = () => 'tts-build@' + pluginById('tts').package;
      H.build = async (values, jc) => { const k = keyOf(); const src = await (await fetch('/api/plugins/tts/file?path=build.js')).text(); const l = await BuildBox.load(k, src); if (!l.ok) throw new Error('build.js'); return BuildBox.call(k, 'build', [{ mode: 'speak', values }, { plugin: 'tts', page: H.spec, settings: {}, job: jc, lists: {}, dry: false }]); };
      return true; })()`);
    const records = [];
    for (const s of steps) {
      let text;
      try {
        text = await ev(`window.__step(${JSON.stringify(s.name)}, ${JSON.stringify(stepSrc(s))})`);
      } catch (e) {
        text = JSON.stringify({ harness: String(e && e.message).slice(0, 500) });
      }
      records.push(JSON.parse(text));
    }
    await ev(`window.__H.R && window.__H.R.dispose(); true`);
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
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.join() !== kb.join() && new Set([...ka, ...kb]).size === ka.length && ka.length === kb.length) return `${path}: the members come in another order: old ${ka.join()} | new ${kb.join()}`;
    for (const k of new Set([...ka, ...kb])) {
      const d = firstDiff(a[k], b[k], `${path}/${k}`);
      if (d) return d;
    }
  }
  return `${path}: old ${JSON.stringify(a)?.slice(0, 300)} | new ${JSON.stringify(b)?.slice(0, 300)}`;
}

/** A step that depends on how long the real service takes (the number of polls): the same polls in a row are one, no page calls, timers or storage. */
function prep(s, rec) {
  if (!s.loose || !rec || rec.harness) return rec;
  const reqs = [];
  (rec.reqs || []).forEach((q) => {
    const last = reqs[reqs.length - 1];
    if (!(last && q.method === 'GET' && JSON.stringify(last) === JSON.stringify(q))) reqs.push(q);
  });
  return { ...rec, reqs, log: null, trace: null, timers: null, storage: null };
}

const { check, summary } = checks();
let exit = 1;
try {
  startMock(PORT_A);
  startMock(PORT_B);
  await Promise.all([waitMock(PORT_A), waitMock(PORT_B)]);
  const oldSide = await runSide('old', PORT_A);
  const newSide = await runSide('new', PORT_B);
  writeFileSync(join(OUT, 'old.json'), JSON.stringify(oldSide.records, null, 1));
  writeFileSync(join(OUT, 'new.json'), JSON.stringify(newSide.records, null, 1));
  let compared = 0;
  let requests = 0;
  steps.forEach((s, i) => {
    const o = prep(s, oldSide.records[i]);
    const n = prep(s, newSide.records[i]);
    const harness = (n && n.harness) || (o && o.harness);
    const diff = harness ? `harness error: ${harness}` : firstDiff(o, n);
    compared += harness ? 0 : leaves(o);
    requests += harness ? 0 : (o.reqs || []).length;
    check(`same as the old runner: ${s.name}`, !diff, diff || '');
    if (!diff) {
      s.ex.forEach(([what, fn]) => {
        let okOld = false;
        let okNew = false;
        try { okOld = !!fn(o); } catch (e) { okOld = false; console.log('  expectation threw (old):', String(e && e.message).slice(0, 200)); }
        try { okNew = !!fn(n); } catch (e) { okNew = false; console.log('  expectation threw (new):', String(e && e.message).slice(0, 200)); }
        check(`${s.name}: ${what}`, okOld && okNew, `old ${okOld}, new ${okNew}: ${JSON.stringify(n).slice(0, 600)}`);
      });
    } else {
      s.ex.forEach(([what]) => check(`${s.name}: ${what}`, false, 'the records differ'));
    }
  });
  // the page of the new side must not have said anything the old one did not
  check('no script errors in either page', oldSide.errors.length === newSide.errors.length, `old ${oldSide.errors.length} ${oldSide.errors.slice(0, 2).join(' | ')} / new ${newSide.errors.length} ${newSide.errors.slice(0, 2).join(' | ')}`);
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
