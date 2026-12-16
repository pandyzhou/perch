// Browser check of the comfyui runner of the React front end (web/src/lib/comfy), in headless Chrome, against a mock panel.
//
//   cd web && npx vite build --config vite.comfyrunner.config.ts
//   cd e2e && node web/cdp_comfyrunner.mjs [out-dir]
//   cd e2e && RECORD=1 node web/cdp_comfyrunner.mjs out/web-comfyrunner   (renews golden/comfyrunner.json; then read `git diff` of it before committing)
//
// The check starts its own mock panel (MOCK_COMFY_STEP=60 and MOCK_COMFY_SYNC=100; port 18101, or the environment variable
// COMFYRUNNER_PORT_A) and stops it, and its browser, at the end. The mock serves a blank page (the check writes it under the
// out-dir): the runner is the bundle of web/vite.comfyrunner.config.ts, injected as `window.ComfyRunnerNew`, beside the page logic
// of web/src/lib/page (out/page-dist/pagecore.js, `window.PageCoreNew`; `cd web && npx vite build --config vite.page.config.ts`),
// whose normalizePage makes the spec of the page from the plugin's `page` as the mock serves it (GET /api/plugins). One script
// of steps runs with them. For every step the check records what the runner returned or threw (message, kind, auth, network, proxy), the
// requests it made (method, address, headers, body: a form is its fields with a file as {file, size, type}, credentials), every
// call it made on the `page` object (jobChanged with a copy of the job, jobFinished, queue, select, preview), the toasts, the timers
// it set and cleared (their delays and who set them), the timers still waiting, the sockets it opened (address, binaryType, state)
// and closed, the blob URLs it made and revoked, the number of logins asked for and the jobs as stored in sessionStorage (and the
// client id). Then the record of each step is compared value by value with golden/comfyrunner.json, the record of the old runner
// (the `PageRunners.comfyui` of static/runners.js, a file that is gone now). What is bound to differ is normalised first: the
// stamps of job file names and the client id (they come from the real clock and Math.random) and the blob URLs.
//
// Time: the runner's own timers (the save, the reconnecting of the socket, the 1.2 s wait of a `library` event, the 0.8 s wait of
// runText) and `Date.now()` are in the page's hands: `setTimeout` calls made by the runner are not run by the browser but kept, and the
// check fires them (`H.fire`), with a clock that only the check moves. Nothing waits for a real second. Everything else is the
// browser's. ComfyUI's answers are a stand-in for `fetch` in the page and its WebSocket a stand-in for `WebSocket`: a socket opens,
// speaks, drops when the step says so. Only the last step uses the mock's fake ComfyUI for real (its real WebSocket, queue, history,
// previews, upload and the panel's pending list); it is compared loosely (the number of polls and previews depends on how long the
// service takes). A check waits for the state it expects (`until`), never for a time.
//
// Not played: the page closing with a request on its way (the browser's own doing).
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from '../cdplib.mjs';
import { checks, untilFn } from './checklib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, '..');
const REPO = resolve(E2E, '..');
const NEW_JS = resolve(E2E, 'out', 'comfyrunner-dist', 'comfyrunner.js');
const PAGE_JS = resolve(E2E, 'out', 'page-dist', 'pagecore.js');
const OUT = resolve(process.argv[2] || join(E2E, 'out', 'comfyrunner-check'));
mkdirSync(OUT, { recursive: true });
if (!existsSync(NEW_JS)) {
  console.error('the new module is not built: cd web && npx vite build --config vite.comfyrunner.config.ts');
  process.exit(2);
}
if (!existsSync(PAGE_JS)) {
  console.error('the page logic is not built: cd web && npx vite build --config vite.page.config.ts');
  process.exit(2);
}
const PORT_A = Number(process.env.COMFYRUNNER_PORT_A) || 18101;
// A step that has not ended by then is a bug of the step or the runner: it is recorded as a harness error and the next one starts.
const STEP_TIMEOUT_MS = 90000;
const MOCK_NOW = String(Date.UTC(2026, 11, 15, 2, 0, 0)); // 2026-12-15 10:00 in Beijing

// ---------------------------------------------------------------- the mock panel

const mocks = []; // { proc, port }: only the ones started here
// The page the mock serves: nothing but a place for the bundle to run in (MOCK_WEB_DIST: its index.html is the page).
const PAGE_DIR = join(OUT, 'page');
mkdirSync(PAGE_DIR, { recursive: true });
writeFileSync(join(PAGE_DIR, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>comfy runner</title></head><body></body></html>');
// The folder argument of the mock only tells it where the repository is (its parent); the page comes from PAGE_DIR.
function startMock(port) {
  const log = [];
  const proc = spawn(process.execPath, ['mock/mock.js', join(REPO, 'static')], {
    cwd: E2E,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MOCK_PORT: String(port), MOCK_MACHINES: '2', MOCK_WORK_MACHINE: '1', MOCK_WEB_DIST: PAGE_DIR, MOCK_NOW, MOCK_LEGACY_COMFY: '1', MOCK_COMFY_STEP: '60', MOCK_COMFY_SYNC: '100' },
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
const HARNESS = String.raw`(() => {
  const M1 = 'default/grab-1765341021';
  const M2 = 'default/other-machine';
  const PLUGIN = 'moss-image';
  const KEY = 'cg-page:moss-image:jobs';
  const realSet = window.setTimeout.bind(window);
  const realClear = window.clearTimeout.bind(window);
  const origFetch = window.fetch.bind(window);
  const RealWS = window.WebSocket;
  const T0 = 1800000000000;
  let T = T0;
  let seq = 0;
  let sets = 0;
  let trace = [];
  const vt = new Map();
  let login = 0;
  let toasts = [];
  let blobs = [];
  const blobIds = new Map();
  window.showLogin = () => { login += 1; };
  // the toasts: the module's store is watched
  {
    let last = 0;
    window.ComfyRunnerNew.usePanel.subscribe((s) => { if (s.toast && s.toast.id !== last) { last = s.toast.id; toasts.push([s.toast.msg, s.toast.type]); } });
    window.ComfyRunnerNew.setUnauthorizedHandler(() => window.showLogin());
    window.ComfyRunnerNew.liveHello();
  }

  // ---- the clock and the runner's own timers
  Date.now = () => T;
  const OWN = /^(retry|saveSoon|libraryChanged)\d*$/;
  const callerOf = () => {
    const line = (new Error().stack || '').split('\n')[3] || '';
    const m = /at (?:async )?([\w$.]+)/.exec(line);
    return m ? m[1].replace(/^.*\./, '').replace(/\d+$/, '') : '';
  };
  window.setTimeout = function (fn, ms) {
    const rest = Array.prototype.slice.call(arguments, 2);
    // the wait of runText is an anonymous function: told by its 800 ms (nothing else of the page waits that long in a step)
    const c = typeof fn === 'function' ? (Number(ms) === 800 ? 'wait' : callerOf()) : '';
    if (c !== 'wait' && !OWN.test(c)) return realSet.apply(null, [fn, ms].concat(rest));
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

  // ---- blob URLs: the previews
  const realCreate = URL.createObjectURL.bind(URL);
  const realRevoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (b) => { const u = realCreate(b); blobIds.set(u, blobIds.size + 1); blobs.push(['create', b.type, b.size, blobIds.get(u)]); return u; };
  URL.revokeObjectURL = (u) => { blobs.push(['revoke', blobIds.get(u) || 0]); return realRevoke(u); };

  // ---- the WebSocket: a stand-in that opens, speaks and drops when a step says so (a real one with H.real)
  const sockets = [];
  let wslog = [];
  class FakeWS {
    constructor(url) {
      this.url = String(url);
      this.readyState = 0;
      this.binaryType = 'blob';
      this.onopen = null; this.onmessage = null; this.onclose = null;
      sockets.push(this);
      wslog.push(['new', this.url]);
    }
    close() { wslog.push(['close', this.url]); this.readyState = 3; }
    open() { this.readyState = 1; if (this.onopen) this.onopen({}); }
    msg(o) { if (this.onmessage) this.onmessage({ data: JSON.stringify(o) }); }
    raw(t) { if (this.onmessage) this.onmessage({ data: t }); }
    bin(buf) { if (this.onmessage) this.onmessage({ data: buf }); }
    drop() { this.readyState = 3; if (this.onclose) this.onclose({}); }
  }
  window.WebSocket = function (url, p) { return H.real ? new RealWS(url, p) : new FakeWS(url); };

  // ---- fetch: a record of what the runner asks, stand-ins for the service
  const reqs = [];
  const rules = [];
  let inflight = 0;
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
    if (/^\/(p\/|api\/library\/(pending|file|thumb))/.test(url)) {
      reqs.push({ method: init.method || 'GET', url, headers: Object.assign({}, init.headers || {}), cred: init.credentials, body: norm(init.body) });
    }
    const i = rules.findIndex((r) => r.test(url, init));
    let p;
    if (i >= 0) { const r = rules[i]; if (!r.keep) rules.splice(i, 1); p = r.make(url, init); } else if (!H.real && /^\/p\//.test(url)) p = answerOf({ s: 501, b: { error: 'no stand-in for ' + url } })(url); else p = origFetch(u, o);
    inflight += 1;
    const done = () => { inflight -= 1; };
    Promise.resolve(p).then(done, done);
    return p;
  };
  const on = (test, make, keep) => { rules.push({ test, make, keep: !!keep }); };
  const holds = new Map();
  /** A stand-in answer: {s, b, type} a response, {net} a failed request, {redir} a redirect to the panel's page, {hold} held back until release(name). */
  const answerOf = (a) => (url) => {
    if (a.net) return Promise.reject(new TypeError('Failed to fetch'));
    if (a.hold) return new Promise((resolve) => { if (!holds.has(a.hold)) holds.set(a.hold, []); holds.get(a.hold).push(() => resolve(answerOf(Object.assign({}, a, { hold: null }))(url))); });
    const body = a.b === undefined ? '' : (typeof a.b === 'string' ? a.b : JSON.stringify(a.b));
    const type = a.type === undefined ? (typeof a.b === 'object' ? 'application/json' : '') : a.type;
    const res = new Response(a.s === 204 ? null : body, { status: a.s || 200, headers: type ? { 'Content-Type': type } : {} });
    if (a.redir) { Object.defineProperty(res, 'redirected', { value: true }); Object.defineProperty(res, 'url', { value: location.origin + '/' }); }
    return Promise.resolve(res);
  };
  const asAnswer = (a) => (a && (a.s || a.net || a.hold || a.redir || a.b !== undefined) ? a : { b: a });
  const BASE_OF = (m) => '/p/' + m + '/' + PLUGIN + '/api';
  /** The next requests of the machine for the service's path get these answers, one each, in order. */
  const qm = (machine, method, path, ...answers) => answers.forEach((a) => on((u, o) => ((o && o.method) || 'GET') === method && u === BASE_OF(machine) + path, answerOf(asAnswer(a))));
  const q = (method, path, ...answers) => qm(M1, method, path, ...answers);
  /** The same answer to every request of any machine for the path (a string: the whole path with its query; a RegExp: tested on it). */
  const always = (method, path, a) => on((u, o) => {
    if (((o && o.method) || 'GET') !== method) return false;
    const i = u.indexOf('/' + PLUGIN + '/api');
    if (!u.startsWith('/p/') || i < 0) return false;
    const rest = u.slice(i + PLUGIN.length + 5);
    return path instanceof RegExp ? path.test(rest) : rest === path;
  }, answerOf(asAnswer(a)), true);
  const sleep = (ms) => new Promise((r) => realSet(r, ms));
  const until = async (fn, ms) => {
    const end = performance.now() + (ms || 15000);
    while (performance.now() < end) { if (await fn()) return true; await sleep(20); }
    return false;
  };
  /** Nothing of the stand-ins is on its way, and a few turns of the event loop went by. */
  const settle = async () => { await until(() => inflight === 0, 15000); for (let i = 0; i < 10; i++) await sleep(0); };
  const canonErr = (e) => ({ __error: true, isError: e instanceof Error, name: e && (e.name === 'ApiError' ? 'Error' : e.name), message: e && e.message, kind: e && e.kind, auth: e && e.auth, network: e && e.network, proxy: e && e.proxy, status: e && e.name === 'ApiError' ? undefined : e && e.status });
  const fail = async (p) => { try { return { resolved: await p }; } catch (e) { return canonErr(e); } };
  const snap = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // ---- the page object and the runner
  const spec0 = window.__SPEC0; // the normalised page spec of moss-image, made by the page logic before this harness runs
  const frame = (kind, fmt, bytes) => { const b = new ArrayBuffer(8 + bytes.length); const dv = new DataView(b); dv.setUint32(0, kind); dv.setUint32(4, fmt); new Uint8Array(b).set(bytes, 8); return b; };
  const H = {
    M1, M2, rules, reqs, fire, on, q, qm, always, until, settle, sleep, fail, snap, canonErr, holds, frame, sockets,
    machine: M1, isReady: true, isVisible: true, selectedPath: null, settings: {}, log: [], R: null, page: null, spec: null, real: false,
    pend: { items: [], decided: [], waiting: 0 },
    mine: () => reqs.slice(startIdx), sets: () => sets, logins: () => login, origin: location.origin,
    advance: (ms) => { T += ms; },
    now: () => T,
    timersNow: () => timers().map((x) => [x.c, x.d]),
    dropAll: () => { rules.length = 0; },
    release: (name) => { const f = holds.get(name); holds.delete(name); if (f) f.forEach((x) => x()); return !!f; },
    autoKeep: (on_) => {
      window.ComfyRunnerNew.usePanel.setState({ settings: on_ === null ? null : { auto_keep: !!on_ } });
    },
    /** The panel's pending list as a stand-in: GET and POST /api/library/pending read H.pend. */
    pendRules: () => {
      on((u, o) => ((o && o.method) || 'GET') === 'GET' && u.startsWith('/api/library/pending'), () => answerOf({ b: { items: H.pend.items, decided: H.pend.decided } })(''), true);
      on((u, o) => o && o.method === 'POST' && u === '/api/library/pending', (u, o) => {
        const b = JSON.parse(o.body);
        const kept = {};
        const waiting = H.pend.waiting;
        b.names.forEach((nm) => { const i = H.pend.items.findIndex((x) => x.path.split('/').pop() === nm); if (i < 0) return; if (b.keep) kept['' + nm] = 'generated/moss-image/gen/' + nm; H.pend.items.splice(i, 1); });
        return answerOf({ b: { kept, discarded: 0, waiting } })('');
      }, true);
    },
    /** The answers of a machine for every list of the page: the folders, KSampler and no LoadMoGeModel. */
    lists200: () => {
      always('GET', '/models/loras', { b: ['l1.safetensors', 'l2.safetensors'] });
      always('GET', '/models/diffusion_models', { b: ['u1.safetensors'] });
      always('GET', '/models/text_encoders', { b: ['c1.safetensors'] });
      always('GET', '/models/vae', { b: ['v1.safetensors'] });
      always('GET', '/object_info/KSampler', { b: { KSampler: { input: { required: { sampler_name: [['euler', 'ddim']], scheduler: [['simple']] } } } } });
      always('GET', '/object_info/LoadMoGeModel', { b: {} });
    },
    /** A workflow of a few nodes: a sampler of 4 steps, a decode, a save under the prefix and a text node. */
    marks: [],
    P: (prefix) => ({ '3': { class_type: 'KSampler', inputs: { steps: 4 } }, '5': { class_type: 'VAEDecode', inputs: {} }, '9': { class_type: 'SaveImage', inputs: { filename_prefix: prefix || 'gen/new/t2i_x', images: ['5', 0] } }, '12': { class_type: 'PreviewAny', inputs: {} } }),
    /** The history answer of one prompt. */
    hist: (id, over) => ({ [id]: Object.assign({ outputs: { '9': { images: [{ filename: 't2i_h_00001_.png', subfolder: 'gen/new', type: 'output' }] } }, status: { status_str: 'success', completed: true, messages: [] } }, over || {}) }),
    /** A new runner over a clean slate: spec (members to override), machine, ready, visible, settings, autoKeep, real. */
    reset: (o) => {
      o = o || {};
      if (H.R) { try { H.R.dispose(); } catch (e) { /* gone */ } }
      vt.clear(); trace = []; rules.length = 0; holds.clear(); inflight = 0; sockets.length = 0; wslog = []; blobs = [];
      sessionStorage.removeItem(KEY);
      H.real = !!o.real;
      H.pend = { items: [], decided: [], waiting: 0 };
      H.machine = o.machine === undefined ? M1 : o.machine;
      H.isReady = o.ready !== false;
      H.isVisible = o.visible !== false;
      H.selectedPath = null;
      H.settings = o.settings || {};
      H.autoKeep(o.autoKeep === undefined ? false : o.autoKeep);
      const sp = Object.assign({}, JSON.parse(JSON.stringify(spec0)), o.spec || {});
      if (!o.real) H.pendRules();
      H.spec = sp;
      H.log = [];
      const page = {
        plugin: PLUGIN, spec: sp, pluginName: () => 'MOSS 生图', machineKey: () => H.machine, ready: () => H.isReady, visible: o.visibleBool === undefined ? () => H.isVisible : o.visibleBool,
        setting: (id) => H.settings[id], selected: () => H.selectedPath,
        select: (p) => H.log.push(['select', p]),
        jobChanged: (j, full) => H.log.push(['jobChanged', j ? snap(j) : null, full]),
        jobFinished: (j) => H.log.push(['jobFinished', snap(j)]),
        queue: (m) => H.log.push(['queue', m]),
        preview: (a, b) => H.log.push(['preview', a, b]),
        onUnauthorized: () => window.showLogin(),
      };
      if (o.noOptional) { delete page.jobFinished; delete page.select; delete page.selected; delete page.setting; delete page.pluginName; delete page.visible; }
      H.page = page;
      H.R = window.ComfyRunnerNew.createComfyRunner(page);
      return H.R;
    },
    /** A new runner over the same storage and clock (a reload of the page): the old one is let go first. */
    reopen: (text) => {
      H.R.dispose();
      vt.clear();
      sockets.length = 0;
      if (text !== undefined) sessionStorage.setItem(KEY, text);
      H.R = window.ComfyRunnerNew.createComfyRunner(H.page);
      return H.R;
    },
    /** A job is submitted: POST /prompt answers with the id and the number; returns what submit resolved to. */
    sub: async (id, over) => {
      over = over || {};
      H.q('POST', '/prompt', over.answer || { b: { prompt_id: id, number: over.number === undefined ? 1 : over.number, node_errors: {} } });
      const jc = H.R.jobCtx('t2i', 0, 1);
      const built = Object.assign({ prompt: H.P(jc.prefix), labels: { '3': '采样' }, outputs: { image: '9' } }, over.built || {});
      return H.R.submit(built, Object.assign({ mode: 't2i', values: { prompt: ' a cat ' } }, over.job || {}));
    },
    /** The last socket the runner opened. */
    ws: () => sockets[sockets.length - 1],
    /** A message of ComfyUI about a prompt. */
    say: (type, data) => H.ws().msg({ type, data }),
    /** Waits for a timer of the runner of the kind, fires it and lets what it started finish. */
    tick: async (c) => { await until(() => timers().some((x) => x.c === c)); const r = fire(c); await settle(); return r; },
  };
  window.__H = H;
  window.__step = async (name, src) => {
    const fn = (0, eval)(src);
    const start = reqs.length;
    startIdx = start;
    login = 0;
    toasts = [];
    trace = [];
    wslog = [];
    blobs = [];
    H.log = [];
    let res;
    let threw;
    try { res = await fn(H); } catch (e) { threw = canonErr(e); }
    let storage = null;
    try { storage = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { storage = 'unreadable'; }
    const rec = {
      res, threw, login, toasts: toasts.slice(), log: snap(H.log), trace: trace.slice(), timers: timers().map((x) => [x.c, x.d]), storage,
      sockets: sockets.map((s) => [s.url, s.binaryType, s.readyState]), wslog: wslog.slice(), blobs: blobs.slice(), client: !!sessionStorage.getItem('cg-page-client'),
      reqs: reqs.slice(start),
    };
    // names made from the real clock and the dice, and the blob URLs: renamed in order of appearance
    const s = JSON.stringify(rec);
    const urls = new Map();
    const t = s.replace(/\d{8}-\d{6}-[a-z0-9]{3}/g, '<stamp>').replace(/cg[0-9a-z]{12,}/g, '<client>').split(location.host).join('<host>').replace(/blob:[^"\\]+/g, (u) => { if (!urls.has(u)) urls.set(u, urls.size + 1); return 'blob#' + urls.get(u); });
    return t;
  };
  return true;
})()`;

// ---------------------------------------------------------------- the steps (each function runs in the page)

// The steps are plain functions; their text is sent to the page (they must not use anything of this file).
const steps = [];
/** step(name, fn, { ex: [[what, (rec) => boolean]], loose }): `rec` is what the step recorded, parsed. */
const step = (name, fn, opts = {}) => steps.push({ name, fn, ex: opts.ex || [], loose: !!opts.loose });

step('the members of the runner', async (H) => {
  H.reset({});
  const keys = Object.keys(H.R).sort().map((k) => k + ':' + typeof H.R[k]);
  const url = Object.keys(H.R.url).join();
  return { keys, url, kind: H.R.kind, jobs: H.R.jobs.length, pending: JSON.stringify(H.R.pending), loaded: H.R.waitingLoaded(), isDecided: H.R.isDecided('x'), watch: H.R.watchLog([]), timers: H.timersNow() };
}, { ex: [['kind comfyui, every function of the interface', (r) => r.res.kind === 'comfyui' && ['lists', 'connect', 'close', 'prepareFile', 'submit', 'cancel', 'recover', 'fileUrl', 'list', 'listsNow', 'staleLists', 'watchLog', 'runText', 'machineJobs', 'jobCtx', 'removeJob', 'clearJobs', 'saveJobs', 'waiting', 'loadPending', 'libraryChanged', 'decide', 'stageError', 'waitingLoaded', 'isDecided', 'base', 'outPath', 'libPath', 'relPath', 'keptPath', 'isPending', 'dispose'].every((k) => r.res.keys.includes(`${k}:function`)) && r.res.keys.includes('jobs:object') && r.res.keys.includes('url:object')]] });

step('lists: fresh, cached by maxAge, stale, shared by two calls, the shapes of an answer, settings', async (H) => {
  H.reset({ settings: { models: [{ filename: 'a.safetensors', folder: 'loras' }, { filename: 'b.safetensors', folder: 'unet' }, { filename: 7 }, null, { filename: 'c.safetensors', folder: 'loras' }] } });
  H.always('GET', '/models/loras', { b: ['l1.safetensors', 'l2.safetensors', 5] });
  H.always('GET', '/models/diffusion_models', { b: ['u1.safetensors'] });
  H.always('GET', '/models/text_encoders', { s: 500, b: { error: 'x' } });
  H.always('GET', '/models/vae', { b: 'oops', type: 'text/plain' });
  H.always('GET', '/object_info/KSampler', { b: { KSampler: { input: { required: { sampler_name: [['euler', 'ddim']], scheduler: ['COMBO', { options: ['simple', 'karras', 4] }] } } } } });
  H.always('GET', '/object_info/LoadMoGeModel', { b: {} });
  const reads = () => H.mine().filter((x) => x.url.includes('/models/loras')).length;
  const out = {};
  const [a, b] = await Promise.all([H.R.lists(), H.R.lists()]);
  out.shared = [a, b];
  out.order = H.mine().map((x) => x.url.replace(/^.*\/api/, ''));
  out.frozen = ['loras', 'unets', 'samplers', 'schedulers', 'moge'].map((k) => Object.isFrozen(a[k]));
  out.reads1 = reads();
  out.age0 = await H.R.lists();
  out.reads2 = reads();
  out.cached = await H.R.lists(undefined, { maxAge: 60000 });
  out.reads3 = reads();
  H.advance(61000);
  out.expired = await H.R.lists(undefined, { maxAge: 60000 });
  out.reads4 = reads();
  H.R.staleLists();
  out.stale = await H.R.lists(undefined, { maxAge: 60000 });
  out.reads5 = reads();
  out.again = await H.R.lists(undefined, { maxAge: 60000 });
  out.reads6 = reads();
  out.now = H.R.listsNow();
  out.one = [H.R.list('loras'), H.R.list('moge'), H.R.list('nothing'), H.R.list('samplers')];
  out.own = await H.R.lists({ f: { models: 'loras' }, s: { setting: 'models', folder: 'loras' }, all: { setting: 'models' }, none: { setting: 'nope' }, odd: { models: '' }, e1: { enum: 'KSampler.scheduler' }, e2: { enum: 'bad' }, e3: { enum: '.x' }, str: 'x', num: 3 });
  out.reads7 = reads();
  out.settingsOnly = await H.R.lists({ s: { setting: 'models', folder: 'loras' } });
  out.empty = await H.R.lists({});
  out.reads8 = reads();
  out.sigChange = await H.R.lists({ f: { models: 'loras' } }, { maxAge: 60000 });
  out.reads9 = reads();
  out.noSpecLists = await H.reset({ spec: { lists: undefined } }).lists();
  return out;
}, { ex: [['six folders and nodes read once for two calls, in the folders-then-nodes order; maxAge and stale decide whether it is read again; a failure is null, no such node is known and empty; settings by folder', (r) => r.res.reads1 === 1 && r.res.reads2 === 2 && r.res.reads3 === 2 && r.res.reads4 === 3 && r.res.reads5 === 4 && r.res.reads6 === 4 && r.res.shared[0].loras.join() === 'l1.safetensors,l2.safetensors' && r.res.shared[0].clips === null && r.res.shared[0].vaes === null && r.res.shared[0].moge.length === 0 && r.res.shared[0].schedulers.join() === 'simple,karras,4' && r.res.own.s.join() === 'a.safetensors,c.safetensors' && r.res.own.all.length === 3 && r.res.own.none.length === 0 && !('odd' in r.res.own) && !('str' in r.res.own) && r.res.frozen.every(Boolean)]] });

step('lists: a machine that changes, no machine, every list failing keeps the old ones, a lapsed login', async (H) => {
  H.reset({});
  H.lists200();
  const out = {};
  const L = await H.R.lists(undefined, { maxAge: 60000 });
  out.first = L;
  // the machine changes while a read is on its way: the answer is for the old one and is not kept
  H.dropAll();
  H.pendRules();
  H.always('GET', '/models/loras', { hold: 'slow', b: ['late.safetensors'] });
  const p = H.R.lists({ f: { models: 'loras' } });
  await H.until(() => H.holds.has('slow'));
  H.machine = H.M2;
  H.release('slow');
  out.late = await p;
  out.afterSwitch = { loras: H.R.list('loras'), now: H.R.listsNow() };
  H.dropAll();
  H.pendRules();
  H.machine = H.M1;
  H.lists200();
  out.back = await H.R.lists(undefined, { maxAge: 60000 });
  // another machine, the cache is for the first: read again
  H.machine = H.M2;
  const reads = H.mine().length;
  out.other = await H.R.lists(undefined, { maxAge: 60000 });
  out.readsOther = H.mine().length - reads;
  H.machine = '';
  out.noMachine = await H.fail(H.R.lists());
  out.noMachineSettings = await H.R.lists({ s: { setting: 'x' } });
  out.noMachineList = H.R.list('loras');
  H.machine = H.M1;
  // every machine list fails: rejected, the cache (the other machine's) is kept
  H.dropAll();
  H.pendRules();
  H.always('GET', /^\/(models|object_info)\//, { s: 500, b: { error: 'x' } });
  out.allFail = await H.fail(H.R.lists());
  out.oneFails = await H.R.lists({ f: { models: 'loras' }, s: { setting: 'x' } }).then((x) => x, (e) => H.canonErr(e));
  H.dropAll();
  H.pendRules();
  // network errors, answers that are no JSON
  H.always('GET', /^\/(models|object_info)\//, { net: true });
  out.net = await H.fail(H.R.lists());
  H.dropAll();
  H.pendRules();
  // a lapsed login in a read is swallowed like any failure (the page is told)
  H.always('GET', /^\/(models|object_info)\//, { s: 401, b: { error: 'x' } });
  out.auth = await H.fail(H.R.lists());
  H.dropAll();
  H.pendRules();
  H.always('GET', /^\/models\//, { redir: true, s: 200, b: '<html>' });
  H.always('GET', /^\/object_info\//, { b: { KSampler: {} } });
  out.redirected = await H.fail(H.R.lists());
  return out;
}, { ex: [['the late answer of a machine no longer selected is not kept; no machine rejects; all failing rejects with the text; a lapsed login asks for the login', (r) => r.res.afterSwitch.loras === null && r.res.noMachine.message === '读不到机器上的模型列表' && r.res.allFail.message === '读不到机器上的模型列表' && r.res.auth.message === '读不到机器上的模型列表' && r.login >= 1  && r.res.readsOther > 0]] });

step('watchLog: the first look only sets the mark, a new 「已下载」 line makes the lists stale', async (H) => {
  H.reset({});
  H.always('GET', /^\/(models|object_info)\//, { b: ['x'] });
  const out = {};
  await H.R.lists(undefined, { maxAge: 60000 });
  const reads = () => H.mine().length;
  const r0 = reads();
  out.notList = [H.R.watchLog(null), H.R.watchLog('x'), H.R.watchLog([]), H.R.watchLog([null, 5]), H.R.watchLog([[]]), H.R.watchLog([['abc', '已下载 x']])];
  out.first = H.R.watchLog([[10, '已下载 a.safetensors']]);
  out.same = H.R.watchLog([[10, '已下载 a.safetensors']]);
  out.old = H.R.watchLog([[5, '已下载 old']]);
  out.other = H.R.watchLog([[10, 'x'], [11, '下载中 50%'], [12, '  已下载 not at the start']]);
  out.hit = H.R.watchLog([[10, 'x'], [13, '已下载 b.safetensors']]);
  await H.R.lists(undefined, { maxAge: 60000 });
  out.readAfterHit = reads() - r0;
  out.noMore = H.R.watchLog([[13, '已下载 b.safetensors'], [13, '已下载 c.safetensors']]);
  out.second = H.R.watchLog([[14, 1], [15, '已下载 c.safetensors']]);
  // another machine: the mark starts again
  H.machine = H.M2;
  out.switched = [H.R.watchLog([[3, '已下载 d']]), H.R.watchLog([[4, '已下载 d']])];
  H.machine = H.M1;
  out.back = H.R.watchLog([[20, '已下载 e']]);
  return out;
}, { ex: [['the first look sets the mark; a later 「已下载」 line is true once and the lists are read again; another machine starts over', (r) => r.res.first === false && r.res.same === false && r.res.hit === true && r.res.readAfterHit > 0 && r.res.noMore === false && r.res.second === true && r.res.switched[0] === false && r.res.switched[1] === true]] });

step('jobCtx, the addresses and fileUrl in every state of a file', async (H) => {
  H.reset({});
  const out = {};
  out.ctxPending = [H.R.jobCtx('t2i'), H.R.jobCtx('t2i', 2, 5), H.R.jobCtx('t2i', 0, 0)];
  H.autoKeep(true);
  out.ctxKeep = H.R.jobCtx('edit', 1, 2);
  H.autoKeep(null);
  out.ctxNull = H.R.jobCtx('t2i');
  H.autoKeep(false);
  out.ctxDirect = H.reset({ spec: { outputs: [{ id: 'image', type: 'image', pending: false }] } }).jobCtx('t2i');
  out.ctxText = H.reset({ spec: { outputs: [{ id: 'a', type: 'text' }] } }).jobCtx('t2i');
  out.ctxNone = H.reset({ spec: { outputs: [] } }).jobCtx('t2i');
  out.ctxMixed = H.reset({ spec: { outputs: [{ id: 'a', type: 'image', pending: false }, { id: 'b', type: 'audio' }] } }).jobCtx('t2i');
  const R = H.reset({});
  out.addr = [R.base(), R.base('a/b c'), R.base(''), R.libPath('gen/x.png'), R.relPath('generated/moss-image/gen/x.png'), R.relPath('uploads/a.png'), R.outPath({ subfolder: 'gen/new', filename: 'a.png' }), R.outPath({ filename: 'a.png' }), R.keptPath({ verdict: 'keep', kept: 'gen/a.png' }), R.keptPath({ verdict: 'keep', kept: 'uploads/a.png' }), R.keptPath({}), R.isPending({ subfolder: 'gen/new' }), R.isPending({ subfolder: 'gen' })];
  out.url = [R.url.libFile('a b', 5), R.url.libThumb('a', 5), R.url.libView('a', 5), R.url.inputThumb('x y.png'), R.url.inputView('x y.png'), R.url.fileView({ subfolder: 'gen/new', filename: 'a b.png' }), R.url.fileView('gen/new/a.png'), R.url.fileView({}), R.url.fileView({ filename: 'a.png', type: 'temp' }), R.url.keptThumb({ verdict: 'keep', kept: 'gen/a.png' }), R.url.keptFile({ verdict: 'keep', kept: 'gen/a.png' }), R.url.keptView({ verdict: 'keep', kept: 'gen/a.png' }), R.url.keptFile({})];
  const f = (o) => Object.assign({ kind: 'image', filename: 'a.png', subfolder: 'gen/new', type: 'output' }, o);
  const kept = f({ verdict: 'keep', kept: 'gen/a.png' });
  out.states = {
    none: [R.fileUrl(null), R.fileUrl(undefined), R.fileUrl('')],
    string: [R.fileUrl('gen/new/a.png'), R.fileUrl('gen/new/a.png', 'thumb')],
    machine: [R.fileUrl(f()), R.fileUrl(f(), 'thumb'), R.fileUrl(f(), 'view'), R.fileUrl(f(), '')],
    kept: [R.fileUrl(kept), R.fileUrl(kept, 'thumb'), R.fileUrl(kept, 'view'), R.fileUrl(kept, '')],
    keptWaiting: [R.fileUrl({ path: 'gen/new/a.png', file: kept, stored: false })],
    stored: [R.fileUrl({ path: 'gen/new/a.png', stored: true, mtime: 9 }), R.fileUrl({ path: 'gen/new/a.png', stored: true, mtime: 9 }, 'thumb'), R.fileUrl({ path: 'gen/new/a.png', stored: true, mtime: 0 }, 'view')],
    waitingMachine: [R.fileUrl({ path: 'gen/new/a.png', stored: false, file: f() })],
    discarded: [R.fileUrl(f({ verdict: 'discard' }))],
    gen: [R.fileUrl(f({ subfolder: 'gen' }))],
    noMachine: (H.machine = '', [R.fileUrl(f()), R.base()]),
  };
  H.machine = H.M1;
  return out;
}, { ex: [['files go to gen/new unless auto-keep or pending: false; the machine\'s /api/view until the panel has it, then the kept copy or the stored copy by mtime', (r) => /^gen\/new\/t2i_<stamp>$/.test(r.res.ctxPending[0].prefix) && /^gen\/edit_<stamp>$/.test(r.res.ctxKeep.prefix) && /^gen\/t2i_/.test(r.res.ctxDirect.prefix) && /^gen\/new\/t2i_/.test(r.res.ctxText.prefix) && r.res.ctxPending[2].count === 1 && /^\/p\/default\/grab-\d+\/moss-image\/api\/view\?filename=a\.png&subfolder=gen%2Fnew&type=output$/.test(r.res.states.machine[0]) && r.res.states.kept[0].startsWith('/api/library/file?path=generated%2Fmoss-image%2Fgen%2Fa.png') && r.res.states.stored[0].endsWith('&v=9')]] });

step('connect, close, a switch of machine, the queue count', async (H) => {
  H.reset({ ready: false });
  const out = {};
  H.R.connect();
  out.notReady = H.sockets.length;
  H.isReady = true;
  H.machine = '';
  H.R.connect();
  out.noMachine = H.sockets.length;
  H.machine = H.M1;
  H.R.connect();
  out.one = H.sockets.length;
  H.R.connect();
  out.twice = H.sockets.length;
  const s0 = H.ws();
  s0.open();
  await H.settle();
  out.opened = { reqs: H.mine().length, log: H.snap(H.log) };
  H.R.connect();
  out.afterOpen = H.sockets.length;
  H.say('status', { status: { exec_info: { queue_remaining: 2 } }, sid: 'x' });
  H.say('status', { status: { exec_info: { queue_remaining: 0 } } });
  H.say('status', { status: {} });
  H.say('status', { status: { exec_info: { queue_remaining: 'x' } } });
  H.say('status', { status: { exec_info: { queue_remaining: 3 } } });
  s0.raw('not json');
  s0.raw('"a string"');
  s0.raw('[1]');
  s0.msg({ type: 'whatever' });
  s0.msg({ type: 'executing' });
  out.queueLog = H.snap(H.log.filter((x) => x[0] === 'queue'));
  // another machine: the old socket closes, a new one opens for it
  H.machine = H.M2;
  H.R.connect();
  out.switched = { sockets: H.sockets.map((s) => [s.url, s.readyState]), log: H.snap(H.log.filter((x) => x[0] === 'queue')).length };
  // the old socket speaks after the switch: nothing
  const n = H.log.length;
  s0.msg({ type: 'status', data: { status: { exec_info: { queue_remaining: 9 } } } });
  out.stale = H.log.length - n;
  H.ws().open();
  H.say('status', { status: { exec_info: { queue_remaining: 4 } } });
  H.R.close();
  out.closed = { ws: H.ws().readyState, queue: H.snap(H.log.filter((x) => x[0] === 'queue').slice(-2)), timers: H.timersNow() };
  H.R.close();
  out.closedAgain = H.snap(H.log.filter((x) => x[0] === 'queue').length);
  // a socket that is closed does not come back by itself; connect() opens a new one
  H.machine = H.M1;
  H.R.connect();
  out.reopened = H.sockets.length;
  // a machine in the url that needs encoding
  H.machine = 'my acc/grab 1';
  H.R.connect();
  out.url = H.ws().url;
  out.binaryType = H.ws().binaryType;
  return out;
}, { ex: [['no socket while the service is not ready or no machine; one socket for a machine; the queue count goes to the page, null when unknown; close() reports null once', (r) => r.res.notReady === 0 && r.res.noMachine === 0 && r.res.one === 1 && r.res.twice === 1 && r.res.afterOpen === 1 && r.res.queueLog.map((x) => x[1]).join() === '2,0,,,3' && r.res.stale === 0 && r.res.binaryType === 'arraybuffer' && /^ws:\/\/<host>\/p\/my%20acc\/grab%201\/moss-image\/ws\?clientId=<client>$/.test(r.res.url)]] });

step('reconnecting: 1 s doubling up to 30 s, reset by an open, only while shown or jobs are open, and only while ready', async (H) => {
  H.reset({});
  const out = { delays: [] };
  H.R.connect();
  H.ws().open();
  for (let i = 0; i < 9; i++) {
    H.ws().drop();
    out.delays.push(H.timersNow().map((t) => t.join(':')).join());
    H.fire('retry');
  }
  out.sockets = H.sockets.length;
  // an open makes the next wait 1 s again
  H.ws().open();
  H.ws().drop();
  out.afterOpen = H.timersNow();
  H.fire('retry');
  // dropped twice quickly: one timer only
  H.ws().drop();
  out.single = H.timersNow().length;
  H.R.close();
  out.closed = H.timersNow();
  // not shown, no open job: it stays closed
  H.isVisible = false;
  H.R.connect();
  H.ws().drop();
  out.hidden = H.timersNow();
  // an open job of the machine: it comes back although the tab is hidden; a done one does not count
  H.q('POST', '/prompt', { b: { prompt_id: 'r1', number: 1 } });
  await H.R.submit({ prompt: H.P('gen/new/t2i_r'), outputs: { image: '9' } }, { mode: 't2i', values: {} });
  H.ws().drop();
  out.openJob = H.timersNow();
  H.R.close();
  H.R.jobs[0].status = 'done';
  H.R.connect();
  H.ws().drop();
  out.doneJob = H.timersNow();
  // not ready: no timer
  H.isVisible = true;
  H.R.jobs[0].status = 'running';
  H.R.connect();
  H.isReady = false;
  H.ws().drop();
  out.notReady = H.timersNow();
  // the timer fires after the service went: connect() does nothing
  H.isReady = true;
  H.R.connect();
  H.ws().drop();
  H.isReady = false;
  const n = H.sockets.length;
  H.fire('retry');
  out.firedNotReady = H.sockets.length - n;
  // a socket that opens runs recover() for the open jobs
  H.isReady = true;
  H.q('GET', '/queue', { b: { queue_running: [[1, 'r1']], queue_pending: [] } });
  H.R.connect();
  H.ws().open();
  await H.settle();
  out.recovered = H.mine().filter((x) => x.url.endsWith('/queue')).length;
  // a boolean `visible` of the page
  H.reset({ visibleBool: false });
  H.R.connect();
  H.ws().drop();
  out.boolHidden = H.timersNow();
  H.reset({ visibleBool: true });
  H.R.connect();
  H.ws().drop();
  out.boolShown = H.timersNow();
  return out;
}, { ex: [['1000, 2000, 4000, 8000, 16000, 30000, 30000; an open starts again at 1000; hidden without open jobs: none', (r) => r.res.delays.map((d) => d.split(':')[1]).join() === '1000,2000,4000,8000,16000,30000,30000,30000,30000' && r.res.afterOpen[0][1] === 1000 && r.res.closed.length === 0 && r.res.hidden.length === 0 && r.res.openJob.length === 1 && r.res.doneJob.length === 0 && r.res.notReady.length === 0 && r.res.recovered === 1]] });

step('a job from the submit to its end: previews, progress with the stages, the files, the stage on the new file', async (H) => {
  H.reset({});
  const out = {};
  H.q('POST', '/prompt', { b: { prompt_id: 'p1', number: 7, node_errors: {} } });
  const jc = H.R.jobCtx('t2i', 0, 1);
  const built = { prompt: H.P(jc.prefix), labels: { '3': '我的采样', '9': 7 }, outputs: { image: '9', note: 12 }, meta: { plugin: 'moss-image', mode: 't2i', extra: 1 } };
  const r = await H.R.submit(built, Object.assign({}, jc, { mode: 't2i', values: { prompt: ' a cat ' } }));
  out.submitted = { id: r.id, number: r.number, job: H.snap(r.job) };
  out.request = H.mine().filter((x) => x.method === 'POST')[0];
  out.sockets = H.sockets.length;
  H.q('GET', '/queue', { b: { queue_running: [[7, 'p1']], queue_pending: [] } });
  H.ws().open();
  await H.settle();
  out.recovered = r.job.status;
  H.say('status', { status: { exec_info: { queue_remaining: 1 } } });
  H.say('execution_start', { prompt_id: 'p1', timestamp: 1 });
  H.say('execution_cached', { nodes: ['5'], prompt_id: 'p1' });
  H.say('progress_state', { prompt_id: 'p1', nodes: {} });
  H.say('executing', { node: '5', display_node: '5', prompt_id: 'p1' });
  out.stage1 = r.job.stage;
  H.say('executing', { node: '3', display_node: '3', prompt_id: 'p1' });
  out.stage2 = r.job.stage;
  const png = (n) => H.frame(1, 2, new Uint8Array([137, 80, 78, 71, n]));
  H.say('progress', { value: 1, max: 4, prompt_id: 'p1', node: '3' });
  H.ws().bin(png(1));
  H.say('progress', { value: 2, max: 4, prompt_id: 'p1', node: '3' });
  H.ws().bin(H.frame(1, 1, new Uint8Array([255, 216, 9])));
  H.ws().bin(H.frame(3, 2, new Uint8Array([1, 2, 3, 4])));
  H.ws().bin(new ArrayBuffer(5));
  H.ws().bin(png(3));
  H.say('progress', { value: 4, max: 4, prompt_id: 'p1', node: '3' });
  out.progress = { value: r.job.value, max: r.job.max, stage: r.job.stage };
  H.say('executing', { node: '9', display_node: '9', prompt_id: 'p1' });
  out.stage3 = r.job.stage;
  H.say('executed', { node: '9', display_node: '9', output: { images: [{ filename: 't2i_a_00001_.png', subfolder: 'gen/new', type: 'output' }, { filename: 'ComfyUI_temp_x.png', subfolder: '', type: 'temp' }] }, prompt_id: 'p1' });
  H.say('executed', { node: '9', display_node: '9', output: { images: [{ filename: 't2i_a_00001_.png', subfolder: 'gen/new', type: 'output' }] }, prompt_id: 'p1' });
  H.say('executed', { node: '12', display_node: '12', output: { text: ['你好', '，世界'] }, prompt_id: 'p1' });
  H.say('executed', { node: '12', display_node: '12', output: 5, prompt_id: 'p1' });
  out.beforeEnd = { files: r.job.files.length, texts: r.job.texts, status: r.job.status, selects: H.log.filter((x) => x[0] === 'select').length };
  // the lazy save: the storage still has the older record until the 1.5 s timer (or a page hide) writes it
  out.storedBefore = (JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))[0] || {}).stage;
  out.saveTimers = H.timersNow().filter((t) => t[0] === 'saveSoon');
  H.say('executing', { node: null, prompt_id: 'p1' });
  out.done = H.snap(r.job);
  H.say('execution_success', { prompt_id: 'p1' });
  H.say('execution_error', { prompt_id: 'p1', node_type: 'X', exception_message: 'late' });
  H.say('executing', { node: '3', prompt_id: 'p1' });
  out.afterDone = { status: r.job.status, error: r.job.error, stage: r.job.stage };
  out.selects = H.log.filter((x) => x[0] === 'select');
  out.finished = H.log.filter((x) => x[0] === 'jobFinished').length;
  out.timersEnd = H.timersNow();
  out.fire = H.fire('saveSoon');
  out.stored = (JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))[0] || {}).status;
  out.url = H.R.fileUrl(r.job.files[0]);
  out.waiting = H.snap(H.R.waiting().map((w) => [w.path, w.name, w.stored, w.kind, w.src]));
  // a page hide saves at once
  H.say('progress', { value: 1, max: 4, prompt_id: 'p1' });
  r.job.stage = 'changed in memory';
  window.dispatchEvent(new Event('pagehide'));
  out.pagehide = JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))[0].stage;
  return out;
}, { ex: [
  ['queued with the number, then running with the stage from build\'s label, the page\'s stage or the node type; progress value and max; the files once, the text; select(null) on the submit and the first new file on the stage', (r) => r.res.submitted.number === 7 && r.res.submitted.job.status === 'queued' && r.res.stage1 === '解码图片' && r.res.stage2 === '我的采样' && r.res.progress.value === 4 && r.res.progress.max === 4 && r.res.beforeEnd.files === 1 && r.res.beforeEnd.texts.note === '你好，世界' && r.log[0][0] === 'select' && r.res.selects.map((s) => s[1]).join() === ',gen/new/t2i_a_00001_.png' && r.res.finished === 1],
  ['three preview pictures became blob URLs, each revoked by the next, the last by the end of the job; a frame of another type or too short is ignored', (r) => r.blobs.filter((b) => b[0] === 'create').length === 3 && r.blobs.filter((b) => b[0] === 'revoke').length === 3 && r.log.filter((x) => x[0] === 'preview').length === 4 && r.log.filter((x) => x[0] === 'preview').at(-1)[2] === null],
  ['the job is finished once (an error and an executing after it only change what they say); the save waits for the timer; a page hide saves at once', (r) => r.res.done.status === 'done' && r.res.afterDone.error === 'X：late' && r.res.finished === 1 && r.res.saveTimers.length === 1 && r.res.pagehide === 'changed in memory'],
] });

step('messages before the answer of the submit, other prompts, the limits of what is kept', async (H) => {
  H.reset({});
  const out = {};
  H.R.connect();
  H.ws().open();
  await H.settle();
  // the prompt starts, runs and ends before the answer to its request is here
  const p = H.sub('e1', { answer: { hold: 'ans', b: { prompt_id: 'e1', number: 3 } } });
  await H.until(() => H.holds.has('ans'));
  H.say('execution_start', { prompt_id: 'e1' });
  H.say('executing', { node: '3', prompt_id: 'e1' });
  H.say('progress', { value: 2, max: 4, node: '3', prompt_id: 'e1' });
  H.say('executed', { node: '9', output: { images: [{ filename: 'e_00001_.png', subfolder: 'gen/new', type: 'output' }] }, prompt_id: 'e1' });
  H.say('execution_success', { prompt_id: 'e1' });
  out.before = H.R.jobs.length;
  H.release('ans');
  const r = await p;
  out.job = H.snap(r.job);
  out.log = H.snap(H.log.map((x) => [x[0], x[1] && x[1].status, x[2]]));
  // a message of a prompt nobody knows is kept: 50 ids at most (the table starts over), 300 messages for one
  for (let i = 0; i < 60; i++) H.say('progress', { value: i, max: 60, node: '3', prompt_id: 'x' + i });
  for (let i = 0; i < 305; i++) H.say('progress', { value: i, max: 400, node: '3', prompt_id: 'big' });
  H.say('progress', { value: 1, max: 2 });
  H.say('progress', { value: 1, max: 2, prompt_id: '' });
  H.say('progress', { value: 1, max: 2, prompt_id: 5 });
  const log = H.log.length;
  const gone = await H.sub('x3');
  const kept = await H.sub('x55');
  const big = await H.sub('big');
  out.limits = { gone: gone.job.status, goneValue: gone.job.value, kept: kept.job.status, keptValue: kept.job.value, big: big.job.status, bigValue: big.job.value, logs: H.log.length - log };
  // a message of a job of another machine is not this job's
  H.machine = H.M2;
  H.R.connect();
  H.ws().open();
  await H.settle();
  const other = H.R.jobs.find((j) => j.id === 'e1');
  other.machine = H.M2;
  H.say('execution_error', { prompt_id: 'e1', node_type: 'K', exception_message: 'x' });
  out.other = other.status;
  return out;
}, { ex: [['a prompt that ended before the answer is done when the job is recorded, with its file; the table keeps 50 ids and 300 messages per id', (r) => r.res.job.status === 'done' && r.res.job.files.length === 1 && r.res.job.stage === '采样' && r.res.limits.gone === 'queued' && r.res.limits.kept === 'running' && r.res.limits.keptValue === 55 && r.res.limits.bigValue === 299]] });

step('several jobs: a queue, the queue count, progress of a job that is still queued, jobs of both machines', async (H) => {
  H.reset({});
  const out = {};
  const a = await H.sub('s1', { number: 1 });
  const b = await H.sub('s2', { number: 2 });
  const c = await H.sub('s3', { number: 3, job: { mode: undefined } });
  out.ids = H.R.jobs.map((j) => [j.id, j.status, j.mode, j.number]);
  H.q('GET', '/queue', { b: { queue_running: [[1, 's1']], queue_pending: [[2, 's2'], [3, 's3']] } });
  H.ws().open();
  await H.settle();
  out.recovered = H.R.jobs.map((j) => j.status);
  H.say('status', { status: { exec_info: { queue_remaining: 3 } } });
  H.say('execution_start', { prompt_id: 's1' });
  H.say('progress', { value: 1, max: 4, node: '3', prompt_id: 's2' }); // the service ran it, the page learns it by its progress
  out.s2 = [b.job.status, b.job.started, b.job.stage];
  H.say('execution_success', { prompt_id: 's1' });
  H.say('execution_interrupted', { prompt_id: 's3' });
  out.end = H.R.jobs.map((j) => [j.id, j.status, j.error]);
  out.machineJobs = [H.R.machineJobs().length];
  H.machine = H.M2;
  out.otherMachine = [H.R.machineJobs().length, H.R.jobs.length];
  H.machine = H.M1;
  out.stored = JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs')).map((j) => [j.id, j.status]);
  void a; void c;
  return out;
}, { ex: [['jobs newest first with their numbers; a job the service ran shows running with its progress; interrupted is cancelled', (r) => r.res.ids.map((x) => x[0]).join() === 's3,s2,s1' && r.res.ids[2][3] === 1 && r.res.s2[0] === 'running' && r.res.end.find((x) => x[0] === 's3')[1] === 'cancelled' && r.res.end.find((x) => x[0] === 's1')[1] === 'done']] });

step('cancel: a queued job is removed from the queue, a running one is interrupted, a refusal throws', async (H) => {
  H.reset({});
  const out = {};
  const a = await H.sub('c1');
  const b = await H.sub('c2');
  H.q('GET', '/queue', { b: { queue_running: [[1, 'c1']], queue_pending: [[2, 'c2']] } });
  H.ws().open();
  await H.settle();
  H.log.length = 0;
  H.q('POST', '/queue', { b: null });
  await H.R.cancel(b.job);
  out.queued = { status: b.job.status, ended: b.job.ended > 0, log: H.snap(H.log.map((x) => [x[0], x[1] && x[1].status, x[2]])), body: H.mine().filter((x) => x.url.endsWith('/queue') && x.method === 'POST').map((x) => x.body) };
  H.log.length = 0;
  H.q('POST', '/interrupt', { b: null });
  await H.R.cancel(a.job);
  out.running = { status: a.job.status, log: H.snap(H.log.map((x) => [x[0], x[1] && x[1].status, x[2]])), body: H.mine().filter((x) => x.url.endsWith('/interrupt')).map((x) => x.body) };
  H.say('execution_interrupted', { prompt_id: 'c1' });
  H.say('executing', { node: null, prompt_id: 'c1' });
  out.interrupted = { status: a.job.status, error: a.job.error };
  // nothing to cancel: a done job only saves and tells the page
  H.log.length = 0;
  const n = H.mine().length;
  await H.R.cancel(a.job);
  out.done = { requests: H.mine().length - n, log: H.snap(H.log.map((x) => [x[0], x[1] && x[1].status, x[2]])) };
  // a refusal
  const c = await H.sub('c3');
  c.job.status = 'running';
  H.q('POST', '/interrupt', { s: 500, b: { error: '机器忙' } });
  out.refused = await H.fail(H.R.cancel(c.job));
  c.job.status = 'queued';
  H.q('POST', '/queue', { s: 502, b: { error: { message: 'bad gateway' } } });
  out.refusedQueued = { error: await H.fail(H.R.cancel(c.job)), status: c.job.status };
  c.job.status = 'queued';
  H.q('POST', '/queue', { net: true });
  out.net = await H.fail(H.R.cancel(c.job));
  // a job of another machine is cancelled on its own machine
  const d = await H.sub('c4');
  d.job.machine = H.M2;
  d.job.status = 'running';
  H.qm(H.M2, 'POST', '/interrupt', { b: null });
  await H.R.cancel(d.job);
  out.otherMachine = H.mine().filter((x) => x.url.includes(H.M2)).map((x) => [x.method, x.url.replace(/^.*\/api/, ''), x.body]);
  return out;
}, { ex: [['queued: POST /queue {delete:[id]} and cancelled at once; running: POST /interrupt {prompt_id} and the status waits for the socket; refusals throw their text', (r) => r.res.queued.status === 'cancelled' && JSON.stringify(r.res.queued.body) === '[{"delete":["c2"]}]' && r.res.running.status === 'running' && JSON.stringify(r.res.running.body) === '[{"prompt_id":"c1"}]' && r.res.interrupted.status === 'cancelled' && r.res.refused.message === '机器忙' && r.res.refusedQueued.error.message === 'bad gateway' && r.res.refusedQueued.status === 'queued']] });

step('an error of the workflow, a prompt ComfyUI refuses, a bad build result', async (H) => {
  H.reset({});
  const out = {};
  const a = await H.sub('x1');
  H.ws().open();
  H.say('execution_start', { prompt_id: 'x1' });
  H.say('executing', { node: '3', prompt_id: 'x1' });
  H.say('progress', { value: 1, max: 4, node: '3', prompt_id: 'x1' });
  H.ws().bin(H.frame(1, 2, new Uint8Array([1, 2, 3])));
  H.say('execution_error', { prompt_id: 'x1', node_id: '3', node_type: 'KSampler', exception_message: 'CUDA out of memory' });
  H.say('executing', { node: null, prompt_id: 'x1' });
  H.say('execution_success', { prompt_id: 'x1' });
  out.job = H.snap(a.job);
  out.preview = H.log.filter((x) => x[0] === 'preview').map((x) => x[2] === null);
  out.finished = H.log.filter((x) => x[0] === 'jobFinished').length;
  const b = await H.sub('x2');
  H.say('execution_error', { prompt_id: 'x2' });
  out.noText = [b.job.status, b.job.error];
  // refusals
  const msg = async (answer) => (await H.fail(H.sub('xx', { answer }))).message;
  out.refusals = [
    await msg({ s: 400, b: { error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation' }, node_errors: { '3': { class_type: 'KSampler', errors: [{ message: 'm', details: 'steps: too small' }, { message: 'only message' }] } } } }),
    await msg({ s: 400, b: { error: { message: 'No prompt' } } }),
    await msg({ s: 503, b: { error: '这台机器上还没有部署「moss-image」' } }),
    await msg({ s: 500, b: 'plain text', type: 'text/plain' }),
    await msg({ s: 500, b: [] }),
    await msg({ s: 200, b: { number: 3 } }),
    await msg({ s: 200, b: { prompt_id: '' } }),
    await msg({ s: 200, b: 'x', type: 'text/plain' }),
    await msg({ s: 204 }),
    await msg({ net: true }),
  ];
  out.jobsAfter = H.R.jobs.length;
  // a bad build result is a bug of build.js and nothing is sent
  const n = H.mine().length;
  const bad = async (built) => H.fail(H.R.submit(built, { mode: 't2i', values: {} }));
  const P = H.P('p');
  out.bugs = [
    await bad(null), await bad({}), await bad({ prompt: {} }), await bad({ prompt: { '1': { inputs: {} } } }), await bad({ prompt: P, labels: [] }), await bad({ prompt: P, labels: { '99': 'x' } }),
    await bad({ prompt: P, outputs: 'x' }), await bad({ prompt: P, outputs: { image: 99 } }), await bad({ prompt: P, meta: 'x' }), await bad({ prompt: P, meta: { big: 'x'.repeat(70000) } }),
  ].map((e) => [e.message, e.kind]);
  out.sent = H.mine().length - n;
  H.machine = '';
  out.noMachine = await H.fail(H.R.submit({ prompt: P }, {}));
  return out;
}, { ex: [['the error text is the node and the exception; later messages do not turn it into done; ComfyUI\'s refusal is a one-line text; a bad build result is a bug of build.js and sends nothing', (r) => r.res.job.status === 'error' && r.res.job.error === 'KSampler：CUDA out of memory' && r.res.noText[1] === '出错了' && r.res.refusals[0] === 'Prompt outputs failed validation；KSampler：steps: too small；KSampler：only message' && r.res.refusals[4] === 'ComfyUI 返回 HTTP 500' && r.res.refusals[5] === 'ComfyUI 没有返回任务编号' && r.res.sent === 0 && r.res.bugs.every((b) => b[1] === 'bug') && r.res.noMachine.message === '先在上面选一台运行「MOSS 生图」的机器']] });

step('a machine that goes away: the socket drops, the service is gone, the history knows nothing of the job', async (H) => {
  H.reset({});
  const out = {};
  const a = await H.sub('g1');
  const b = await H.sub('g2');
  H.q('GET', '/queue', { b: { queue_running: [[1, 'g1']], queue_pending: [[2, 'g2']] } });
  H.ws().open();
  await H.settle();
  H.say('execution_start', { prompt_id: 'g1' });
  H.ws().bin(H.frame(1, 1, new Uint8Array([1, 2, 3, 4])));
  H.ws().drop();
  out.dropped = { timers: H.timersNow(), preview: H.log.filter((x) => x[0] === 'preview').length };
  // the machine is gone: the retry finds a socket and the queue answers with the proxy's 503
  H.fire('retry');
  H.q('GET', '/queue', { s: 503, b: { error: '机器 default/grab 不在了' } });
  H.ws().open();
  await H.settle();
  out.afterGone = { statuses: H.R.jobs.map((j) => j.status), reqs: H.mine().filter((x) => x.url.endsWith('/queue')).length };
  // back again: neither queued nor running: the history says nothing -> lost
  H.q('GET', '/queue', { b: { queue_running: [], queue_pending: [] } });
  H.q('GET', '/history/g1', { b: {} }, { b: {} });
  H.q('GET', '/history/g2', { s: 500, b: { error: 'x' } });
  H.log.length = 0;
  await H.R.recover();
  out.recovered = { statuses: H.R.jobs.map((j) => [j.id, j.status, j.ended > 0]), log: H.snap(H.log.map((x) => [x[0], x[1] && x[1].status, x[2]])), preview: H.log.filter((x) => x[0] === 'preview') };
  // close() with a preview and a queue count
  const c = await H.sub('g3');
  H.ws().open();
  H.say('status', { status: { exec_info: { queue_remaining: 2 } } });
  H.say('execution_start', { prompt_id: 'g3' });
  H.ws().bin(H.frame(1, 2, new Uint8Array([1, 2, 3, 4])));
  H.log.length = 0;
  H.R.close();
  out.closed = { log: H.snap(H.log), blobs: 'see the record' };
  out.status = c.job.status;
  // a socket of before the close that speaks later is ignored
  const n = H.log.length;
  H.say('execution_error', { prompt_id: 'g3', node_type: 'x', exception_message: 'y' });
  out.late = [H.log.length - n, c.job.status];
  void a; void b;
  return out;
}, { ex: [['a job the history does not know is lost (not one that is done); a failing queue changes nothing; close() drops the preview and reports the queue as unknown', (r) => r.res.recovered.statuses.find((x) => x[0] === 'g1')[1] === 'lost' && r.res.recovered.statuses.find((x) => x[0] === 'g2')[1] === 'queued' && r.res.afterGone.statuses.every((s) => s === 'queued' || s === 'running') && r.res.closed.log.some((x) => x[0] === 'preview' && x[2] === null) && r.res.closed.log.some((x) => x[0] === 'queue' && x[1] === null)]] });

step('recover after a reload: the stored jobs, the queue, the history of those that are gone, all at once', async (H) => {
  H.reset({});
  const out = {};
  const j = (id, status, extra) => Object.assign({ id, machine: H.M1, mode: 't2i', number: 1, at: 1000, status, meta: {}, labels: {}, outputs: { image: '9' }, files: [], texts: {} }, extra || {});
  const stored = [
    j('q1', 'queued'), j('q2', 'running'), j('q3', 'running'), j('q4', 'queued'), j('d1', 'done'), j('d2', 'done', { files: [{ kind: 'image', filename: 'k.png', subfolder: 'gen/new', type: 'output' }] }),
    j('e1', 'error', { error: 'x' }), j('o1', 'running', { machine: H.M2 }), j('c1', 'cancelled'), j('l1', 'lost'), { id: 'bad' }, null, 5, j('', 'running'),
  ];
  H.reopen(JSON.stringify(stored));
  out.loaded = H.R.jobs.map((x) => [x.id, x.status]);
  H.q('GET', '/queue', { b: { queue_running: [[1, 'q1']], queue_pending: [[2, 'q2'], [3]] } });
  H.q('GET', '/history/q3', { b: H.hist('q3') });
  H.q('GET', '/history/q4', { b: H.hist('q4', { status: { status_str: 'error', completed: false, messages: [['execution_error', { node_type: 'KSampler', exception_message: 'OOM' }]] } }) });
  H.q('GET', '/history/d1', { b: H.hist('d1', { outputs: { '12': { text: ['hi'] } } }) });
  H.log.length = 0;
  await H.R.recover();
  out.after = H.R.jobs.map((x) => [x.id, x.status, x.error, x.files.map((f) => f.filename), x.texts]);
  out.reqs = H.mine().map((x) => [x.method, x.url.replace(/^.*\/api/, '')]);
  out.log = H.snap(H.log.map((x) => [x[0], x[1] && x[1].id, x[2]]));
  out.stored = JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs')).map((x) => [x.id, x.status]);
  // given jobs only
  const n = H.mine().length;
  await H.R.recover([]);
  out.empty = H.mine().length - n;
  H.q('GET', '/queue', { b: { queue_running: [], queue_pending: [] } });
  H.q('GET', '/history/q1', { b: H.hist('q1') });
  await H.R.recover([H.R.jobs.find((x) => x.id === 'q1'), H.R.jobs.find((x) => x.id === 'c1')]);
  out.given = H.R.jobs.find((x) => x.id === 'q1').status;
  // no machine: nothing; the queue unreadable: nothing
  H.machine = '';
  const m = H.mine().length;
  await H.R.recover();
  out.noMachine = H.mine().length - m;
  H.machine = H.M1;
  H.R.jobs.find((x) => x.id === 'q2').status = 'running';
  H.q('GET', '/queue', { s: 500, b: { error: 'x' } });
  await H.R.recover();
  out.queueFails = H.R.jobs.find((x) => x.id === 'q2').status;
  H.q('GET', '/queue', { net: true });
  await H.R.recover();
  // a page without file outputs: done without texts needs the history
  const R = H.reset({ spec: { outputs: [{ id: 'caption', type: 'text' }] } });
  H.reopen(JSON.stringify([j('t1', 'done'), j('t2', 'done', { texts: { caption: 'x' } }), j('t3', 'done', { files: [{ kind: 'image', filename: 'k.png', subfolder: '', type: 'output' }] })]));
  H.q('GET', '/queue', { b: { queue_running: [], queue_pending: [] } });
  H.q('GET', '/history/t1', { b: { t1: { outputs: { '12': { text: 'hello' } }, status: { status_str: 'success', completed: true, messages: [] } } } });
  await R.recover();
  out.textOnly = [H.reqs.slice(-2).map((x) => x.url.replace(/^.*\/api/, '')), H.R.jobs.map((x) => [x.id, x.texts])];
  return out;
}, { ex: [['the stored records of this machine that are open (and done without files) are asked: /queue first, then each missing job\'s history; the open ones found in the queue keep going', (r) => r.res.reqs[0].join(' ') === 'GET /queue' && r.res.reqs.slice(1).map((x) => x[1]).sort().join() === '/history/d1,/history/q3,/history/q4' && r.res.after.find((x) => x[0] === 'q1')[1] === 'running' && r.res.after.find((x) => x[0] === 'q2')[1] === 'queued' && r.res.after.find((x) => x[0] === 'q3')[1] === 'done' && r.res.after.find((x) => x[0] === 'q4')[1] === 'error' && r.res.after.find((x) => x[0] === 'o1')[1] === 'running' && r.res.empty === 0 && r.res.noMachine === 0 && r.res.queueFails === 'running']] });

step('the history: files and text of a job, what this tab knew of a file stays, how it ended', async (H) => {
  H.reset({});
  const out = {};
  const a = await H.sub('h1');
  H.ws().open();
  // the socket was away: the job ends over the socket without files, the history has them
  H.say('execution_start', { prompt_id: 'h1' });
  a.job.files.push({ kind: 'image', filename: 'old.png', subfolder: 'gen/new', type: 'output', verdict: 'keep', kept: 'gen/old.png', seen: true });
  a.job.files.length = 0;
  H.q('GET', '/history/h1', { b: H.hist('h1', { outputs: { '9': { images: [{ filename: 'old.png', subfolder: 'gen/new', type: 'output' }, { filename: 'new.png', subfolder: 'gen/new', type: 'output' }, { filename: 't.png', subfolder: '', type: 'temp' }] }, '12': { text: ['a', 'b'] }, '14': { text: 'second' } } }) });
  H.say('execution_success', { prompt_id: 'h1' });
  await H.settle();
  out.noFiles = { status: a.job.status, files: H.snap(a.job.files), texts: a.job.texts, finished: H.log.filter((x) => x[0] === 'jobFinished').map((x) => x[1].files.length), changed: H.log.filter((x) => x[0] === 'jobChanged').length };
  // the entry says error, interrupted, status_str error with no message, nothing
  const kinds = [
    ['err', { status: { status_str: 'error', completed: false, messages: [['execution_start', {}], ['execution_error', { node_type: 'KSampler', exception_message: 'boom' }]] } }],
    ['errNoText', { status: { status_str: 'error', completed: false, messages: [['execution_error', {}]] } }],
    ['intr', { status: { status_str: 'error', completed: false, messages: [['execution_interrupted', {}]] } }],
    ['strErr', { status: { status_str: 'error', messages: [] } }],
    ['ok', { status: { status_str: 'success', completed: true, messages: [] } }],
    ['noStatus', { status: 'x' }],
    ['noOut', { outputs: null }],
  ];
  out.kinds = {};
  for (const [name, over] of kinds) {
    const sj = await H.sub('k_' + name);
    sj.job.status = 'running';
    H.q('GET', '/queue', { b: { queue_running: [], queue_pending: [] } });
    H.q('GET', '/history/k_' + name, { b: H.hist('k_' + name, over) });
    await H.R.recover([sj.job]);
    out.kinds[name] = [sj.job.status, sj.job.error, sj.job.files.length, sj.job.ended > 0];
  }
  // a history that fails keeps the job as it is; one with another shape too
  const f = await H.sub('k_fail');
  H.q('GET', '/queue', { b: { queue_running: [], queue_pending: [] } });
  H.q('GET', '/history/k_fail', { s: 500, b: { error: 'x' } });
  await H.R.recover([f.job]);
  out.fail = f.job.status;
  const w = await H.sub('k_weird');
  H.q('GET', '/queue', { b: { queue_running: [], queue_pending: [] } });
  H.q('GET', '/history/k_weird', { b: { k_weird: 'x' } });
  await H.R.recover([w.job]);
  out.weird = w.job.status;
  // a job already done is not turned into lost
  const d = await H.sub('k_done');
  d.job.status = 'done';
  H.q('GET', '/queue', { b: {} });
  H.q('GET', '/history/k_done', { b: {} });
  await H.R.recover([d.job]);
  out.doneStays = d.job.status;
  return out;
}, { ex: [['the history brings the files (the verdict of a file this tab knew stays) and the text, jobFinished again once they are there; error, interrupted and status_str error end the job as they say', (r) => r.res.noFiles.files.length === 2  && r.res.kinds.err[1] === 'KSampler：boom' && r.res.kinds.errNoText[1] === '生成失败' && r.res.kinds.intr[0] === 'cancelled' && r.res.kinds.strErr[1] === '生成失败' && r.res.kinds.ok[0] === 'done' && r.res.fail === 'queued' && r.res.doneStays === 'done']] });

step('prepareFile: a name, a file, a library upload (once per machine), a generated file, a link', async (H) => {
  H.reset({});
  const out = {};
  const png = new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4, 5])], 'cat.png', { type: 'image/png' });
  H.always('POST', '/upload/image', { b: { name: 'up.png', subfolder: '', type: 'input' } });
  H.always('HEAD', '/view?filename=x.png&subfolder=&type=input', { s: 200 });
  out.names = await Promise.all([H.R.prepareFile('b.png'), H.R.prepareFile({ name: 'a.png' }), H.R.prepareFile({ name: 'a.png', file: png }), H.R.prepareFile({ lib: 'uploads/x.png', name: 'n.png' })]);
  out.empty = [await H.fail(H.R.prepareFile('')), await H.fail(H.R.prepareFile()), await H.fail(H.R.prepareFile({})), await H.fail(H.R.prepareFile(['a']))];
  // a local file: uploaded under cg_<hash>.<ext>
  out.file = await H.R.prepareFile({ file: png });
  out.fileUpload = H.mine().filter((x) => x.url.endsWith('/upload/image')).map((x) => x.body);
  out.noType = await H.R.prepareFile({ file: new File([new Uint8Array([1, 2])], 'noext', { type: '' }) });
  out.ogg = await H.R.prepareFile({ file: new File([new Uint8Array([1, 2])], 'v.ogg', { type: 'audio/ogg' }) });
  out.bin = await H.R.prepareFile({ file: new File([new Uint8Array([1, 2])], 'v.zzz', { type: 'application/x-foo' }) });
  out.blob = await H.R.prepareFile({ file: new Blob([new Uint8Array([7])], { type: 'image/webp' }) });
  // a library upload: the machine has it (HEAD 200), once per machine
  H.always('HEAD', '/view?filename=have.png&subfolder=&type=input', { s: 200 });
  const n0 = H.mine().length;
  out.have = [await H.R.prepareFile({ lib: 'uploads/have.png' }), await H.R.prepareFile({ lib: 'uploads/have.png' }), await H.R.prepareFile({ path: 'uploads/have.png' })];
  out.haveReqs = H.mine().slice(n0).map((x) => [x.method, x.url.replace(/^.*\/api/, '')]);
  H.machine = H.M2;
  out.haveOther = await H.R.prepareFile({ lib: 'uploads/have.png' });
  H.machine = H.M1;
  // the machine has not got it yet: the panel's bytes under the same name
  H.always('HEAD', '/view?filename=new%20one.png&subfolder=sub&type=input', { s: 404 });
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fsub%2Fnew%20one.png'), () => Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'image/png' } })), true);
  H.always('POST', '/upload/image', { b: { name: 'new one.png', subfolder: 'sub', type: 'input' } });
  out.fetched = await H.R.prepareFile({ lib: 'uploads/sub/new one.png', mtime: 55 });
  out.fetchedReqs = H.mine().slice(-3).map((x) => [x.method, x.url.replace(/^.*\/api/, ''), x.body]);
  out.fetchedAgain = await H.R.prepareFile({ lib: 'uploads/sub/new one.png' });
  // the machine answers something else, the panel does not have the file, the upload gives no name
  H.always('HEAD', '/view?filename=err.png&subfolder=&type=input', { s: 500 });
  out.headErr = await H.fail(H.R.prepareFile({ lib: 'uploads/err.png' }));
  H.always('HEAD', '/view?filename=nofile.png&subfolder=&type=input', { s: 404 });
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fnofile.png'), () => Promise.resolve(new Response('gone', { status: 404 })), true);
  out.noPanel = await H.fail(H.R.prepareFile({ lib: 'uploads/nofile.png' }));
  H.always('HEAD', '/view?filename=nofile.zip&subfolder=&type=input', { s: 404 });
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fnofile.zip'), () => Promise.resolve(new Response('gone', { status: 500 })), true);
  out.noPanelZip = await H.fail(H.R.prepareFile({ lib: 'uploads/nofile.zip' }));
  H.always('HEAD', '/view?filename=noname.png&subfolder=&type=input', { s: 404 });
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fnoname.png'), () => Promise.resolve(new Response(new Uint8Array([1]), { status: 200 })), true);
  H.dropAll();
  H.pendRules();
  H.always('POST', '/upload/image', { b: { name: '' } });
  H.always('HEAD', '/view?filename=noname.png&subfolder=&type=input', { s: 404 });
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fnoname.png'), () => Promise.resolve(new Response(new Uint8Array([1]), { status: 200 })), true);
  out.noName = await H.fail(H.R.prepareFile({ lib: 'uploads/noname.png' }));
  H.dropAll();
  H.pendRules();
  // a file of the library (generated/...) or a link: fetched, then uploaded like a file
  H.always('POST', '/upload/image', { b: { name: 'g.png', subfolder: 'inputs', type: 'input' } });
  H.on((u) => u.startsWith('/api/library/file?path=generated%2Fmoss-image%2Fgen%2Fg.png'), () => Promise.resolve(new Response(new Uint8Array([9, 9]), { status: 200, headers: { 'Content-Type': 'application/octet-stream' } })), true);
  H.on((u) => u === '/some/where/pic.jpg?filename=real.jpg', () => Promise.resolve(new Response(new Uint8Array([8]), { status: 200, headers: { 'Content-Type': 'image/jpeg' } })), true);
  H.on((u) => u === '/some/where/clip.mp4', () => Promise.resolve(new Response(new Uint8Array([8, 8]), { status: 200 })), true);
  H.on((u) => u === '/some/where/401.png', () => Promise.resolve(new Response('', { status: 401 })), true);
  H.on((u) => u === '/some/where/404.wav', () => Promise.resolve(new Response('', { status: 404 })), true);
  out.generated = [await H.R.prepareFile({ lib: 'generated/moss-image/gen/g.png', mtime: 3 }), await H.R.prepareFile({ path: 'generated/moss-image/gen/g.png' })];
  out.src = [await H.R.prepareFile({ src: '/some/where/pic.jpg?filename=real.jpg' }), await H.R.prepareFile({ src: '/some/where/clip.mp4', filename: 'my.mp4' }), await H.R.prepareFile({ src: '/some/where/clip.mp4' })];
  out.srcErr = [await H.fail(H.R.prepareFile({ src: '/some/where/404.wav' })), await H.fail(H.R.prepareFile({ src: '/some/where/401.png' }))];
  out.uploads = H.mine().filter((x) => x.url.endsWith('/upload/image')).map((x) => x.body.form.filter((f) => f[0] === 'image' || f[0] === 'subfolder').map((f) => (typeof f[1] === 'string' ? f[1] : f[1].file + ':' + f[1].size + ':' + f[1].type)));
  // an upload that fails
  H.dropAll();
  H.pendRules();
  H.always('POST', '/upload/image', { s: 500, b: { error: '磁盘满了' } });
  out.uploadFails = await H.fail(H.R.prepareFile({ file: png }));
  H.always('POST', '/upload/image', { s: 200, b: [] });
  return out;
}, { ex: [['a name is used as it is; a local file is uploaded as cg_<hash>.<ext>; a library upload is asked for once per machine (HEAD) and only uploaded when the machine has not got it', (r) => r.res.names[0] === 'b.png' && r.res.names[1] === 'a.png' && /^cg_[0-9a-f]{16}\.png$/.test(r.res.fileUpload[0].form[0][1].file) && r.res.have.join() === 'have.png,have.png,have.png' && r.res.haveReqs.length === 1 && r.res.fetchedReqs.some((x) => x[2] && x[2].form && x[2].form.some((f) => f[0] === 'subfolder' && f[1] === 'sub')) && r.res.noPanel.message === '读取图片失败（HTTP 404）' && r.res.noPanelZip.message === '读取文件失败（HTTP 500）' && r.login >= 1]] });

step('the waiting files: the panel\'s list joined with the jobs\' files, the verdicts, a file decided elsewhere, the library event', async (H) => {
  H.reset({});
  const out = {};
  const item = (p, mtime, extra) => Object.assign({ path: 'generated/moss-image/' + p, mtime, size: 10, kind: 'image', params: { a: 1 } }, extra || {});
  H.pend.items = [item('gen/new/p1.png', 50), item('gen/new/p2.png', 30, { kind: undefined, width: 2, height: 3 }), item('gen/new/both.png', 40), { path: 7 }, null, item('gen/other/p3.png', 20)];
  out.before = { waiting: H.R.waiting(), loaded: H.R.waitingLoaded(), dirty: H.R.pending.dirty };
  await H.R.loadPending();
  const a = await H.sub('w1');
  H.ws().open();
  H.say('executed', { node: '9', output: { images: [{ filename: 'both.png', subfolder: 'gen/new', type: 'output' }, { filename: 'own.png', subfolder: 'gen/new', type: 'output' }, { filename: 'kept.png', subfolder: 'gen', type: 'output' }] }, prompt_id: 'w1' });
  H.say('execution_success', { prompt_id: 'w1' });
  out.job = H.snap(a.job);
  out.waiting = H.snap(H.R.waiting());
  out.loaded = H.R.waitingLoaded();
  H.log.length = 0;
  H.R.pending.dirty = true;
  await H.R.loadPending();
  out.same = H.snap(H.log);
  H.pend.items = H.pend.items.slice(0, 2);
  H.pend.decided = ['own.png', 'nobody.png'];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  out.elsewhere = { log: H.snap(H.log.slice(0, 1)), files: H.snap(a.job.files.map((f) => [f.filename, f.verdict, f.seen])), items: H.R.pending.items.length };
  // the verdicts
  H.pend.items = [item('gen/new/v1.png', 10), item('gen/new/v2.png', 11), item('gen/new/v3.png', 12), item('gen/new/v4.png', 13)];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  const w = H.R.waiting();
  out.order = w.map((x) => x.path);
  H.log.length = 0;
  await H.R.decide([w[0]], true);
  out.keepOne = { log: H.snap(H.log), waiting: H.R.waiting().map((x) => x.path), decided: [H.R.isDecided(w[0].path), H.R.isDecided(w[1].path)] };
  H.log.length = 0;
  H.pend.waiting = 1;
  await H.R.decide([w[1], w[2]], true);
  out.keepWaiting = H.snap(H.log);
  H.pend.waiting = 0;
  H.log.length = 0;
  await H.R.decide([w[3]], false);
  out.discardOne = H.snap(H.log);
  out.posts = H.mine().filter((x) => x.method === 'POST' && x.url === '/api/library/pending').map((x) => x.body);
  out.empty = [await H.fail(H.R.decide([], true)), await H.fail(H.R.decide([{ path: 'x' }, null, 'a'], true)), await H.fail(H.R.decide('x', true))];
  // 250 files in batches of 100; a refusal marks nothing
  const names = Array.from({ length: 250 }, (_, i) => 'f' + String(i).padStart(3, '0') + '.png');
  H.pend.items = names.map((nm) => item('gen/new/' + nm, 5));
  H.R.pending.dirty = true;
  await H.R.loadPending();
  const all = H.R.waiting();
  const b0 = H.reqs.length;
  await H.R.decide(all, true);
  out.batches = H.reqs.slice(b0).map((x) => [x.method, x.url, x.body.names.length, x.body.keep, x.body.plugin]);
  H.pend.items = [item('gen/new/z.png', 1)];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  H.dropAll();
  H.on((u, o) => o && o.method === 'POST', () => Promise.resolve(new Response('{"error":"没成功"}', { status: 500, headers: { 'Content-Type': 'application/json' } })));
  out.refused = await H.fail(H.R.decide(H.R.waiting(), true));
  out.afterRefusal = { decided: H.R.isDecided('gen/new/z.png'), waiting: H.R.waiting().length };
  H.dropAll();
  H.pendRules();
  // the library event: filters, not while hidden, one read 1.2 s after the last
  H.R.pending.dirty = false;
  const reads = () => H.mine().filter((x) => x.url.startsWith('/api/library/pending') && x.method === 'GET').length;
  const r0 = reads();
  H.R.libraryChanged({ section: 'uploads' });
  H.R.libraryChanged({ plugin: 'tts' });
  out.filtered = { dirty: H.R.pending.dirty, timers: H.timersNow().filter((t) => t[0] === 'libraryChanged') };
  H.isVisible = false;
  H.R.libraryChanged({ section: 'generated', plugin: 'moss-image' });
  out.hidden = { dirty: H.R.pending.dirty, timers: H.timersNow().filter((t) => t[0] === 'libraryChanged') };
  H.isVisible = true;
  H.R.libraryChanged();
  H.R.libraryChanged({ section: 'generated' });
  H.R.libraryChanged('x');
  out.shown = H.timersNow().filter((t) => t[0] === 'libraryChanged');
  H.fire('libraryChanged');
  await H.until(() => reads() === r0 + 1);
  await H.settle();
  out.fired = { reads: reads() - r0, dirty: H.R.pending.dirty };
  return out;
}, { ex: [
  ['the list is read for this plugin; a file of both is stored and carries its job; one only on the machine is played from it; one the panel lost or reported decided is elsewhere', (r) => r.reqs.find((x) => x.url.startsWith('/api/library/pending')).url === '/api/library/pending?plugin=moss-image' && r.res.waiting.map((x) => x.path).join() === 'gen/other/p3.png,gen/new/p2.png,gen/new/p1.png,gen/new/both.png,gen/new/own.png' && r.res.waiting[3].stored === true && r.res.waiting[3].job !== null && r.res.waiting[4].stored === false && r.res.elsewhere.files.find((f) => f[0] === 'own.png')[1] === 'elsewhere'],
  ['a verdict sends names in batches of 100, the toasts say discarded / in the library / waiting for the picture to arrive, the stage moves to the next waiting file', (r) => JSON.stringify(r.res.batches.map((b) => b[2])) === '[100,100,50]' && r.toasts.some((t) => t[0] === '已放入素材库' && t[1] === 'success') && r.toasts.some((t) => t[0] === '已丢弃' && t[1] === 'info') && r.toasts.some((t) => /^2 张已确认，图片传回面板后就出现在素材库里$/.test(t[0])) && r.res.refused.message === '没成功' && r.res.afterRefusal.decided === false],
  ['the library event: another section or plugin changes nothing; hidden: only marked; shown: one read 1200 ms after the last event', (r) => r.res.filtered.timers.length === 0 && r.res.filtered.dirty === false && r.res.hidden.dirty === true && r.res.hidden.timers.length === 0 && r.res.shown.length === 1 && r.res.shown[0][1] === 1200 && r.res.fired.reads === 1],
] });

step('stageError: the panel\'s copy, a file nobody has, read again', async (H) => {
  H.reset({});
  const out = {};
  H.pend.items = [{ path: 'generated/moss-image/gen/new/s.png', mtime: 5, size: 1 }];
  await H.R.loadPending();
  out.first = H.snap(H.R.waiting().map((x) => [x.path, x.src]));
  H.pend.items = [{ path: 'generated/moss-image/gen/new/s.png', mtime: 6, size: 2 }];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  H.log.length = 0;
  H.R.stageError('gen/new/s.png');
  out.panelCopy = { log: H.snap(H.log), src: H.R.waiting()[0].src };
  H.log.length = 0;
  H.pend.items = [];
  const reads = () => H.mine().filter((x) => x.url.startsWith('/api/library/pending')).length;
  const r0 = reads();
  H.R.stageError('gen/new/s.png');
  await H.until(() => reads() === r0 + 1);
  await H.settle();
  out.readAgain = { log: H.snap(H.log), waiting: H.R.waiting().length, dirty: H.R.pending.dirty };
  const a = await H.sub('st1');
  H.ws().open();
  H.say('executed', { node: '9', output: { images: [{ filename: 'm.png', subfolder: 'gen/new', type: 'output' }] }, prompt_id: 'st1' });
  H.say('execution_success', { prompt_id: 'st1' });
  H.log.length = 0;
  H.R.stageError('gen/new/m.png');
  out.gone = { files: H.snap(a.job.files), log: H.snap(H.log), waiting: H.R.waiting().map((x) => x.path), stored: JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))[0].files[0].gone };
  H.pend.items = [{ path: 'generated/moss-image/gen/new/m.png', mtime: 7, size: 3 }];
  H.R.pending.dirty = true;
  await H.R.loadPending();
  out.back = { files: H.snap(a.job.files), waiting: H.R.waiting().map((x) => [x.path, x.stored]) };
  H.log.length = 0;
  H.R.stageError('gen/new/unknown.png');
  out.unknown = H.snap(H.log);
  return out;
}, { ex: [['a changed file: the panel\'s copy replaces the address and the page redraws; a file nobody has is marked gone; the panel having it later clears that', (r) => r.res.panelCopy.log.length === 1 && r.res.panelCopy.src.endsWith('&v=6') && r.res.gone.stored === true && r.res.back.files[0].gone === undefined && r.res.unknown.length === 0]] });

step('runText: the history is polled every 0.8 s until the text is there; errors; the timeout interrupts', async (H) => {
  H.reset({});
  const out = {};
  const text = (id, node, t) => ({ b: { [id]: { outputs: { [node]: { text: t } }, status: { status_str: 'success', completed: true, messages: [] } } } });
  // the text comes at the third look
  H.q('POST', '/prompt', { b: { prompt_id: 't1', number: 1 } });
  H.q('GET', '/history/t1', { b: {} }, { s: 500, b: { error: 'x' } }, text('t1', '8', ['扩写', '的文字']));
  const p = H.R.runText({ '8': { class_type: 'TextGenerateV2', inputs: {} } }, 8);
  for (let i = 0; i < 3; i++) await H.tick('wait');
  H.marks.push('text done');
  out.text = await H.fail(p);
  out.reqs = H.mine().map((x) => [x.method, x.url.replace(/^.*\/api/, ''), x.body]);
  out.timers = H.timersNow();
  // errors
  const run = async (id, answers, node) => {
    H.q('POST', '/prompt', { b: { prompt_id: id } });
    H.q('GET', '/history/' + id, ...answers);
    const pp = H.R.runText({ '8': {} }, node || '8');
    for (let i = 0; i < answers.length; i++) { H.marks.push('tick ' + id + i); await H.tick('wait'); }
    H.marks.push('wait ' + id);
    return H.fail(pp);
  };
  out.err = await run('t2', [{ b: { t2: { outputs: {}, status: { status_str: 'error', messages: [['execution_start', {}], ['execution_error', { node_type: 'TextGenerateV2', exception_message: 'no model' }]] } } } }]);
  out.errNoText = await run('t3', [{ b: { t3: { outputs: {}, status: { status_str: 'error', messages: [['execution_error', {}]] } } } }]);
  out.strErr = await run('t4', [{ b: { t4: { outputs: {}, status: { status_str: 'error', messages: [] } } } }]);
  out.completed = await run('t5', [{ b: { t5: { outputs: { '1': {} }, status: { status_str: 'success', completed: true, messages: [] } } } }]);
  out.running = await run('t6', [{ b: { t6: { outputs: {}, status: { status_str: 'success', completed: false, messages: [] } } } }, { b: { t6: { outputs: { '8': { text: 'ok' } } } } }]);
  out.weird = await run('t7', [{ b: { t7: 'x' } }, { b: { t7: { outputs: { '8': { text: 'ok' } }, status: 5 } } }]);
  out.nodeNumber = await run('t8', [{ b: { t8: { outputs: { '8': { text: 'n' } } } } }], 8);
  // the other client id
  out.clients = H.mine().filter((x) => x.method === 'POST' && x.url.endsWith('/prompt')).map((x) => x.body.client_id);
  // no answer: a prompt id missing, no machine
  H.q('POST', '/prompt', { b: { number: 1 } });
  H.marks.push('noId');
  out.noId = await H.fail(H.R.runText({ '8': {} }, '8'));
  H.machine = '';
  out.noMachine = await H.fail(H.R.runText({ '8': {} }, '8'));
  H.machine = H.M1;
  H.q('POST', '/prompt', { s: 400, b: { error: { message: 'bad prompt' } } });
  H.marks.push('refused');
  out.refused = await H.fail(H.R.runText({}, '8'));
  H.marks.push('slow');
  // the timeout: interrupt, and a message with the minutes
  H.q('POST', '/prompt', { b: { prompt_id: 't9' } });
  H.q('GET', '/history/t9', { b: {} }, { b: {} });
  H.q('POST', '/interrupt', { s: 500, b: { error: 'x' } });
  const slow = H.R.runText({ '8': {} }, '8', { timeoutMs: 120000 });
  await H.tick('wait');
  H.marks.push('tick1');
  H.advance(130000);
  await H.tick('wait');
  H.marks.push('tick2');
  out.timeout = await H.fail(slow);
  await H.settle();
  out.interrupt = H.mine().filter((x) => x.url.endsWith('/interrupt')).map((x) => x.body);
  H.q('POST', '/prompt', { b: { prompt_id: 't10' } });
  H.q('GET', '/history/t10', { b: {} });
  H.q('POST', '/interrupt', { b: null });
  const slow2 = H.R.runText({ '8': {} }, '8', { timeoutMs: 30000 });
  await H.until(() => H.timersNow().some((x) => x[0] === 'wait'));
  H.advance(31000);
  await H.tick('wait');
  out.timeout2 = await H.fail(slow2);
  out.noJobs = H.R.jobs.length;
  return out;
}, { ex: [['the text is the joined pieces, found at the third look; errors say what the history says; the other client id; the timeout interrupts and says how many minutes', (r) => r.res.text.resolved === '扩写的文字' && r.res.err.message === 'TextGenerateV2：no model' && r.res.errNoText.message === '机器上的扩写出错了' && r.res.completed.message === '机器上的扩写没有返回文字' && r.res.running.resolved === 'ok' && r.res.timeout.message === '机器上的扩写 2 分钟还没有结束，已经停下' && r.res.timeout2.message === '机器上的扩写 1 分钟还没有结束，已经停下' && r.res.clients[0].endsWith('-text') && r.res.noJobs === 0]] });

step('the job list: removeJob, clearJobs, the limit of 60, the stored records read back, the storage of another version', async (H) => {
  H.reset({});
  const out = {};
  const a = await H.sub('l1');
  const b = await H.sub('l2');
  const c = await H.sub('l3');
  b.job.status = 'done';
  c.job.status = 'error';
  H.log.length = 0;
  H.R.removeJob(a.job);
  H.R.removeJob(a.job);
  H.R.removeJob({ id: 'nope' });
  out.removed = { left: H.R.jobs.map((j) => j.id), log: H.snap(H.log.map((x) => [x[0], x[1], x[2]])), stored: JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs')).length };
  const d = await H.sub('l4');
  d.job.machine = H.M2;
  d.job.status = 'done';
  const e = await H.sub('l5');
  e.job.status = 'running';
  H.log.length = 0;
  H.R.clearJobs();
  out.cleared = { left: H.R.jobs.map((j) => [j.id, j.status]), log: H.snap(H.log.map((x) => [x[0], x[1], x[2]])), stored: JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs')).length };
  // the limit: 70 stored, 3 more: 60
  const many = Array.from({ length: 70 }, (_, i) => ({ id: 'old' + i, machine: H.M1, status: 'done', files: [], at: i }));
  H.reopen(JSON.stringify(many));
  out.loaded = H.R.jobs.length;
  for (let i = 0; i < 3; i++) await H.sub('n' + i);
  out.limit = { n: H.R.jobs.length, stored: JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs')).length, first: H.R.jobs.slice(0, 4).map((j) => j.id), last: H.R.jobs[59].id };
  // what is read back: members made when missing, bad members dropped
  H.reopen(JSON.stringify([{ id: 'a', machine: 'm', files: [{ filename: 'x.png' }, { name: 1 }, 5, null], texts: 'x', labels: [], meta: 3 }, { id: 'b', machine: 'm', files: 'x' }, { id: 'c' }, { machine: 'm' }, 'x', []]));
  out.migrated = H.snap(H.R.jobs);
  H.reopen('not json');
  out.notJson = H.R.jobs.length;
  H.reopen('{"a":1}');
  out.notList = H.R.jobs.length;
  H.reopen('null');
  out.nullText = H.R.jobs.length;
  H.R.saveJobs();
  out.saved = sessionStorage.getItem('cg-page:moss-image:jobs');
  // a storage that refuses
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function () { throw new Error('quota'); };
  try { H.R.saveJobs(); await H.sub('q1'); out.quota = H.R.jobs.length; } finally { Storage.prototype.setItem = set; }
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function () { throw new Error('denied'); };
  try { out.denied = H.reopen().jobs.length; } finally { Storage.prototype.getItem = get; }
  return out;
}, { ex: [['removeJob takes one job out and saves; clearJobs keeps the open jobs of this machine and the jobs of the other machines; 60 jobs at most; a stored record without id or machine is dropped, its lists and objects are made', (r) => r.res.removed.left.join() === 'l3,l2' && r.res.cleared.left.map((x) => x[0]).sort().join() === 'l4,l5' && r.res.limit.n === 60 && r.res.limit.stored === 60 && r.res.limit.first.join() === 'n2,n1,n0,old0' && r.res.migrated.length === 2 && r.res.migrated[0].files.length === 1 && r.res.notJson === 0]] });

step('dispose: the socket, the timers and the listeners are let go, what is not saved is saved', async (H) => {
  H.reset({});
  const out = {};
  const a = await H.sub('z1');
  H.ws().open();
  H.say('execution_start', { prompt_id: 'z1' });
  H.say('progress', { value: 1, max: 4, node: '3', prompt_id: 'z1' });
  H.ws().bin(H.frame(1, 2, new Uint8Array([1, 2, 3])));
  H.say('status', { status: { exec_info: { queue_remaining: 1 } } });
  out.before = { timers: H.timersNow(), stored: JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))[0].status };
  H.log.length = 0;
  const s = H.ws();
  H.R.dispose();
  out.after = { timers: H.timersNow(), ws: s.readyState, log: H.snap(H.log.map((x) => [x[0], x[1], x[2]])), stored: JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))[0].value };
  // the old socket's late close or message does nothing
  s.msg({ type: 'execution_error', data: { prompt_id: 'z1', exception_message: 'x' } });
  s.drop();
  out.late = { status: a.job.status, timers: H.timersNow(), log: H.log.length };
  // the listeners are gone: a page hide saves nothing
  a.job.stage = 'after dispose';
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(new Event('beforeunload'));
  out.storedAfterHide = JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))[0].stage;
  // a library event timer is cancelled
  H.reset({});
  H.R.libraryChanged({});
  out.libTimer = H.timersNow();
  H.R.dispose();
  out.libTimerAfter = H.timersNow();
  H.R.dispose();
  // a runner that was never used does not write the storage
  sessionStorage.removeItem('cg-page:moss-image:jobs');
  H.reset({});
  H.R.dispose();
  out.untouched = sessionStorage.getItem('cg-page:moss-image:jobs');
  return out;
}, { ex: [['dispose closes the socket, drops the preview and the queue count, saves, and cancels the timers', (r) => r.res.after.ws === 3 && r.res.after.timers.length === 0 && r.res.after.log.some((x) => x[0] === 'preview') && r.res.after.log.some((x) => x[0] === 'queue' && x[1] === null) && r.res.after.stored === 1 && r.res.late.status === 'running' && r.res.untouched === null]] });

step('a lapsed login: a 401 on any request, a GET sent back to the panel\'s page', async (H) => {
  H.reset({});
  const out = {};
  out.submit = await H.fail(H.sub('a1', { answer: { s: 401, b: { error: 'x' } } }));
  out.afterSubmit = { login: H.logins(), jobs: H.R.jobs.length };
  const a = await H.sub('a2');
  H.q('POST', '/interrupt', { s: 401, b: {} });
  a.job.status = 'running';
  out.cancel = await H.fail(H.R.cancel(a.job));
  H.q('GET', '/queue', { redir: true, s: 200, b: '<html>' });
  out.recover = await H.fail(H.R.recover());
  H.q('GET', '/queue', { b: { queue_running: [], queue_pending: [] } });
  H.q('GET', '/history/a2', { s: 401, b: {} });
  await H.R.recover();
  out.history = a.job.status;
  H.q('HEAD', '/view?filename=u.png&subfolder=&type=input', { s: 401 });
  out.head = await H.fail(H.R.prepareFile({ lib: 'uploads/u.png' }));
  H.on((u) => u.startsWith('/api/library/file?path=uploads%2Fv.png'), () => Promise.resolve(new Response('', { status: 401 })), true);
  H.q('HEAD', '/view?filename=v.png&subfolder=&type=input', { s: 404 });
  out.fetch = await H.fail(H.R.prepareFile({ lib: 'uploads/v.png' }));
  H.q('POST', '/upload/image', { s: 401, b: {} });
  out.upload = await H.fail(H.R.prepareFile({ file: new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }) }));
  H.q('POST', '/prompt', { s: 401, b: {} });
  out.text = await H.fail(H.R.runText({ '8': {} }, '8'));
  H.pend.items = [];
  H.dropAll();
  H.on((u) => u.startsWith('/api/library/pending'), () => Promise.resolve(new Response('{"error":"登录已过期"}', { status: 401, headers: { 'Content-Type': 'application/json' } })), true);
  H.R.pending.dirty = true;
  await H.R.loadPending();
  out.pending = { dirty: H.R.pending.dirty };
  out.logins = H.logins();
  return out;
}, { ex: [['every request of the service asks for the login and rejects with 「登录已过期，请重新登录」', (r) => r.res.submit.message === '登录已过期，请重新登录' && r.res.cancel.message === '登录已过期，请重新登录' && r.res.head.message === '登录已过期，请重新登录' && r.res.fetch.message === '登录已过期，请重新登录' && r.res.upload.message === '登录已过期，请重新登录' && r.res.text.message === '登录已过期，请重新登录' && r.res.logins >= 7 && r.res.afterSubmit.jobs === 0]] });

step('a page without the optional members (no jobFinished, select, selected, setting, pluginName, visible)', async (H) => {
  H.reset({ noOptional: true });
  const out = {};
  out.settingList = H.R.listsNow().loras;
  out.setting = await H.R.lists({ s: { setting: 'models' } });
  const a = await H.sub('o1');
  H.ws().open();
  H.say('executed', { node: '9', output: { images: [{ filename: 'o.png', subfolder: 'gen/new', type: 'output' }] }, prompt_id: 'o1' });
  H.say('execution_success', { prompt_id: 'o1' });
  out.job = [a.job.status, a.job.files.length];
  out.err = (await H.fail(H.R.submit({ prompt: {} }, {}))).message;
  H.machine = '';
  out.noMachine = (await H.fail(H.R.submit({ prompt: H.P('x') }, {}))).message;
  H.machine = H.M1;
  H.ws().drop();
  out.timers = H.timersNow();
  out.libTimer = (H.R.libraryChanged({}), H.timersNow());
  return out;
}, { ex: [['it works without them: the name of the plugin in the messages, not shown means no reconnecting', (r) => r.res.job.join() === 'done,1' && r.res.noMachine === '先在上面选一台运行「moss-image」的机器' && r.res.err === '「moss-image」的 build.js 出错：build() 没有返回 prompt（ComfyUI 的工作流）']] });

step('the mock\'s ComfyUI for real: the lists, a job to its end over a real socket with previews, the file, the verdict', async (H) => {
  await fetch('/mock/comfy?reset=1&slow=60').then((r) => r.json());
  await fetch('/mock/pending?n=0');
  H.reset({ real: true });
  const out = {};
  H.marks.push('lists');
  out.lists = await H.R.lists();
  H.marks.push('listed');
  out.names = Object.keys(out.lists);
  out.loras = out.lists.loras && out.lists.loras.length > 0;
  out.samplers = out.lists.samplers && out.lists.samplers.includes('euler');
  const jc = H.R.jobCtx('t2i', 0, 1);
  const prompt = { '3': { class_type: 'KSampler', inputs: { steps: 4 } }, '9': { class_type: 'SaveImage', inputs: { filename_prefix: jc.prefix, images: ['3', 0] } }, '12': { class_type: 'PreviewAny', inputs: { source: ['3', 0] } } };
  const r = await H.R.submit({ prompt, labels: { '3': '采样' }, outputs: { image: '9' } }, Object.assign({}, jc, { mode: 't2i', values: { prompt: 'a cat' } }));
  const job = r.job;
  H.marks.push('submitted');
  out.first = { id: typeof r.id, number: r.number, status: job.status };
  await H.until(() => job.status === 'done' || job.status === 'error', 30000);
  H.marks.push('done ' + job.status);
  await H.settle();
  H.marks.push('settled');
  out.job = { status: job.status, error: job.error, files: job.files.map((f) => f.filename.replace(/t2i_<stamp>/, 't2i')).length, texts: Object.keys(job.texts), stage: job.stage };
  out.previews = H.log.filter((x) => x[0] === 'preview' && x[2]).length > 0;
  out.previewEnd = H.log.filter((x) => x[0] === 'preview').at(-1)[2];
  out.sawProgress = H.log.some((x) => x[0] === 'jobChanged' && x[1] && x[1].max === 4 && x[1].value > 0);
  out.fileUrl = H.R.fileUrl(job.files[0]);
  H.marks.push('url');
  out.played = await fetch(out.fileUrl).then((x) => x.status + ' ' + x.headers.get('content-type'));
  H.marks.push('played');
  let seen = null;
  for (let i = 0; i < 100 && !seen; i++) {
    await H.R.loadPending();
    seen = H.R.waiting().find((x) => x.path.startsWith('gen/new/t2i_') && x.stored);
    if (!seen) await H.sleep(100);
  }
  out.stored = !!seen;
  if (seen) {
    await H.R.decide([seen], true);
    out.kept = H.snap(job.files[0]).verdict;
    out.keptUrl = H.R.fileUrl(job.files[0]).replace(/&v=\d+/, '&v=<m>').replace(/t2i_<stamp>_\d+_/, 't2i_x');
  }
  out.waitingAfter = H.R.waiting().length;
  // upload to the machine and use it twice
  const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])], 'a.png', { type: 'image/png' });
  out.upload = await H.R.prepareFile({ file: png });
  out.again = await H.R.prepareFile({ file: png });
  out.same = out.upload === out.again;
  // a second job is cancelled while it runs
  const j2 = await H.R.submit({ prompt: { '3': { class_type: 'KSampler', inputs: { steps: 30, seed: 2 } }, '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'gen/new/t2i_c', images: ['3', 0] } } }, outputs: { image: '9' } }, { mode: 't2i', values: {} });
  await H.until(() => j2.job.status === 'running' && j2.job.value > 0, 30000);
  await H.R.cancel(j2.job);
  await H.until(() => j2.job.status !== 'running', 30000);
  out.cancelled = j2.job.status;
  H.R.close();
  return out;
}, { loose: true, ex: [['the mock\'s ComfyUI: lists, a job done with one file that plays and previews, progress, kept in the library, an upload sent once, a running job cancelled', (r) => r.res.loras === true && r.res.samplers === true && r.res.first.status === 'queued or running' && r.res.job.status === 'done' && r.res.job.files === 1 && r.res.previews === true && r.res.previewEnd === null && r.res.sawProgress === true && /^200 image\/png/.test(r.res.played) && r.res.stored === true && r.res.kept === 'keep' && r.res.waitingAfter === 0 && r.res.same === true && r.res.cancelled === 'cancelled']] });

// COMFYRUNNER_ONLY=<part of a step's name>: run only those steps (to find out what a step does)
if (process.env.COMFYRUNNER_ONLY) { const keep = steps.filter((s) => s.name.includes(process.env.COMFYRUNNER_ONLY)); steps.length = 0; steps.push(...keep); }

// ---------------------------------------------------------------- running the steps

const stepSrc = (s) => `(${s.fn.toString()})`;

async function runSteps(port) {
  const b = await browser(0, { width: 1200, height: 900 });
  try {
    const { send, ev } = b;
    const until = untilFn(ev);
    const MOCK = `http://127.0.0.1:${port}`;
    await send('Page.navigate', { url: `${MOCK}/` });
    const ready = await until('document.readyState === "complete"', 20000);
    if (!ready) throw new Error(`the page of ${MOCK} did not start`);
    const core = await ev(`${readFileSync(PAGE_JS, 'utf8')}\n;typeof PageCoreNew === 'object' && typeof PageCoreNew.normalizePage === 'function'\n//# sourceURL=pagecore.js`);
    if (!core) throw new Error('the page logic did not load');
    // the page of the plugin as the mock serves it, read before the harness takes `fetch` over (so it is no request of the record)
    await ev(`fetch('/api/plugins').then((r) => r.json()).then((j) => { const p = (j.plugins || []).find((x) => x.id === 'moss-image') || {}; window.__SPEC0 = PageCoreNew.normalizePage(p.page); return true; })`);
    const loaded = await ev(`${readFileSync(NEW_JS, 'utf8')}\n;typeof ComfyRunnerNew === 'object' && typeof ComfyRunnerNew.createComfyRunner === 'function'\n//# sourceURL=comfyrunner.js`);
    if (!loaded) throw new Error('the module did not load');
    await ev(HARNESS);
    const records = [];
    for (const s of steps) {
      let text;
      if (process.env.COMFYRUNNER_VERBOSE) console.log(new Date().toISOString().slice(14, 19), 'step:', s.name);
      try {
        text = await Promise.race([ev(`window.__step(${JSON.stringify(s.name)}, ${JSON.stringify(stepSrc(s))})`), sleep(STEP_TIMEOUT_MS).then(() => { throw new Error('the step did not end in time'); })]);
      } catch (e) {
        text = JSON.stringify({ harness: String(e && e.message).slice(0, 500) });
        if (process.env.COMFYRUNNER_VERBOSE) console.log('marks:', await ev('JSON.stringify(window.__H.marks)').catch(() => '?'));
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
    if (ka.join() !== kb.join() && new Set([...ka, ...kb]).size === ka.length && ka.length === kb.length) return `${path}: the members come in another order: recording ${ka.join()} | new ${kb.join()}`;
    for (const k of new Set([...ka, ...kb])) {
      const d = firstDiff(a[k], b[k], `${path}/${k}`);
      if (d) return d;
    }
  }
  return `${path}: recording ${JSON.stringify(a)?.slice(0, 300)} | new ${JSON.stringify(b)?.slice(0, 300)}`;
}

/** A step that depends on how long the real service takes (the number of polls and previews): what it ends with, not how it got there. */
function prep(s, rec) {
  if (!s.loose || !rec || rec.harness) return rec;
  // Reads that real time places (or leaves out): GET /queue is sent by recover() when the socket opens, and only if the
  // job is already recorded by then (the answer to POST /prompt against the socket's open: a race in both runners);
  // GET /history/<id> follows from it; the polls of /api/library/pending are as many as the service took time.
  // They are compared as the sorted distinct addresses of /api/library/pending (at least one), and /queue and /history
  // not at all (they may be absent). Every POST/PUT/DELETE and every other GET stays in its order: the lists before the
  // submit, the file's read after the job's end, the verdict's POST after it, the cancel's interrupt last.
  // The status of the job right after the submit is queued or running, as the service's first message came before the read or not.
  const timed = (q) => q.method === 'GET' && /\/api\/(queue$|history\/|library\/pending)/.test(q.url);
  const reqs = [];
  const polled = new Set();
  (rec.reqs || []).forEach((q) => {
    if (timed(q)) {
      if (/\/api\/library\/pending/.test(q.url)) polled.add(q.url);
      return;
    }
    const last = reqs[reqs.length - 1];
    if (!(last && q.method === 'GET' && JSON.stringify(last) === JSON.stringify(q))) reqs.push(q);
  });
  const res = rec.res ? { ...rec.res, fileUrl: undefined, keptUrl: undefined, first: { ...rec.res.first, number: undefined, status: ['queued', 'running'].includes(rec.res.first?.status) ? 'queued or running' : rec.res.first?.status } } : rec.res;
  return { ...rec, res, reqs: reqs.map((q) => ({ method: q.method, url: q.url.replace(/(filename_prefix|filename)=[^&]*/g, '$1=_').replace(/\d{8}-\d{6}-[a-z0-9]{3}|<stamp>/g, '_') })), polled: [...polled].sort(), log: null, trace: null, timers: null, storage: null, sockets: null, wslog: null, blobs: null };
}

const { check, summary } = checks();
let exit = 1;
try {
  // Recorded from the old front end at commit 4493bd1, just before it was deleted: for every step its record after prep(), and
  // the number of script errors its page had. A wanted change of behaviour is made by renewing the recording with RECORD=1 and
  // reading its diff.
  const golden = JSON.parse(readFileSync(join(HERE, 'golden', 'comfyrunner.json'), 'utf8'));
  startMock(PORT_A);
  await waitMock(PORT_A);
  const side = await runSteps(PORT_A);
  if (process.env.RECORD) {
    if (process.env.COMFYRUNNER_ONLY) throw new Error('RECORD=1 needs every step: unset COMFYRUNNER_ONLY');
    if (side.records.some((r) => r && r.harness)) throw new Error('a step ended in a harness error: nothing recorded');
    const recorded = {};
    steps.forEach((s, i) => { recorded[s.name] = prep(s, side.records[i]); });
    writeFileSync(join(HERE, 'golden', 'comfyrunner.json'), JSON.stringify({ errors: golden.errors, steps: recorded }, null, 1), 'utf8');
    console.log(`recorded ${steps.length} steps to web/golden/comfyrunner.json`);
    stopMocks();
    process.exit(0);
  }
  writeFileSync(join(OUT, 'new.json'), JSON.stringify(side.records, null, 1));
  let compared = 0;
  let requests = 0;
  steps.forEach((s, i) => {
    const o = golden.steps[s.name];
    const n = prep(s, side.records[i]);
    const harness = (n && n.harness) || (o && o.harness);
    const diff = harness ? `harness error: ${harness}` : (o === undefined ? 'the recording has no such step' : firstDiff(o, n));
    compared += harness || o === undefined ? 0 : leaves(o);
    requests += harness || o === undefined ? 0 : (o.reqs || []).length;
    check(`same as the recording: ${s.name}`, !diff, diff || '');
    if (!diff) {
      s.ex.forEach(([what, fn]) => {
        let ok = false;
        try { ok = !!fn(n); } catch (e) { ok = false; console.log('  expectation threw:', String(e && e.message).slice(0, 200)); }
        check(`${s.name}: ${what}`, ok, `${JSON.stringify(n).slice(0, 600)}`);
      });
    } else {
      s.ex.forEach(([what]) => check(`${s.name}: ${what}`, false, 'the records differ'));
    }
  });
  // the page must not have said more than the old one did
  check('no script errors in the page', side.errors.length === golden.errors, `recording ${golden.errors}, now ${side.errors.length} ${side.errors.slice(0, 2).join(' | ')}`);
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
