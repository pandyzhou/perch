// Browser check of the build box's parent side of the React front end (web/src/lib/buildbox) against the old one
// (the `BuildBox` of static/runners.js), in headless Chrome. It needs no mock panel: it serves its own page and the
// real static/buildbox.html and static/buildbox-prelude.js with the headers the panel gives the frame (the CSP of
// src/web/assets.rs), the old BuildBox as `window.BuildBox` (static/runners.js loaded as a whole in a blank page: it leaves the
// global; the scenarios make fresh instances from the part of that file that starts at the build box's comment, cut
// out at run time) and the new module (web/vite.buildbox.config.ts -> e2e/out/buildbox-dist/buildbox.js)
// as `window.BuildBoxNew`.
//
//   cd web && npx vite build --config vite.buildbox.config.ts
//   cd e2e && node web/cdp_buildbox.mjs [out-dir]
//
// 1. Each scenario runs once with a fresh old instance and once with a fresh new instance, at the same time
//    (two frames side by side, so it also shows they do not disturb each other). Each scenario records labelled
//    values; the two records are compared label by label, value by value (errors with every field, the stack
//    included).
// 2. Some scenarios also have an expectation on what the record must say, so that two equal failures of the
//    harness itself cannot pass.
// 3. The sandbox: the frames' attributes, what the parent can reach in the frame, and what build.js can reach.
// 4. The assertions about BuildBox itself that the other checks made (e2e/cdp_http.mjs: the tts build.js loads
//    and builds, a build.js without parse loads).
import http from 'node:http';
import { readFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from '../cdplib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, '..');
const REPO = resolve(E2E, '..');
const STATIC = join(REPO, 'static');
const NEW_JS = resolve(E2E, 'out', 'buildbox-dist', 'buildbox.js');
const SRC_DIR = resolve(REPO, 'web', 'src', 'lib', 'buildbox');
const OUT = process.argv[2] || join(E2E, 'out', 'buildbox-check');
mkdirSync(OUT, { recursive: true });
if (!existsSync(NEW_JS)) {
  console.error('the new module is not built: cd web && npx vite build --config vite.buildbox.config.ts');
  process.exit(2);
}
const HTTP_PORT = 18393;
const CDP_PORT = 19333;

// ---------------------------------------------------------------- what the server serves

const MARKER = '// ---------- the build box, parent side (was buildbox.js) ----------';
const runnersText = readFileSync(join(STATIC, 'runners.js'), 'utf8');
const at = runnersText.indexOf(MARKER);
if (at < 0) { console.error('the marker comment is not in static/runners.js'); process.exit(2); }
const OLD_SRC = runnersText.slice(at);
// the policy of the frame, read from the source of the panel (never changed here): the check serves it byte for byte
const webRs = readFileSync(join(REPO, 'src', 'web', 'assets.rs'), 'utf8');
const CSP = (/const BUILDBOX_CSP: &str = "([^"]+)";/.exec(webRs) || [])[1];
if (!CSP) { console.error('BUILDBOX_CSP not found in src/web/assets.rs'); process.exit(2); }
const FRAME_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache',
};
const BOX_HTML = readFileSync(join(STATIC, 'buildbox.html'));
const PRELUDE = readFileSync(join(STATIC, 'buildbox-prelude.js'));
const PLUGINS = {};
for (const name of readdirSync(join(REPO, 'plugins'))) {
  const f = join(REPO, 'plugins', name, 'build.js');
  if (existsSync(f)) PLUGINS[name] = readFileSync(f, 'utf8');
}
// frame pages of the check's own, to see what the parent does with a frame that is not the real one
const OTHER_FRAMES = {
  '/silent.html': '<!doctype html><title>silent</title>',
  '/blank.html': '<!doctype html><title>blank</title>',
  '/noworker.html': '<!doctype html><script>parent.postMessage({ t: "ready", worker: false }, "*");</script>',
};

let boxHits = 0;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const send = (type, body, extra = {}) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...extra }); res.end(body); };
  if (p === '/') send('text/html; charset=utf-8', PAGE);
  else if (p === '/buildbox.html') { boxHits++; res.writeHead(200, FRAME_HEADERS); res.end(BOX_HTML); }
  else if (OTHER_FRAMES[p]) { res.writeHead(200, FRAME_HEADERS); res.end(OTHER_FRAMES[p]); }
  else if (p === '/buildbox-prelude.js') send('text/javascript; charset=utf-8', PRELUDE);
  else if (p === '/old-buildbox.js') send('text/javascript; charset=utf-8', OLD_SRC);
  else if (p === '/new-buildbox.js') send('text/javascript; charset=utf-8', readFileSync(NEW_JS));
  else if (p === '/runners.js') send('text/javascript; charset=utf-8', runnersText);
  else if (p === '/plugins.json') send('application/json', JSON.stringify(PLUGINS));
  // a module that would run if the frame's Worker were allowed to import it (it answers with CORS, so only the CSP stops it)
  else if (p === '/open-module.js') send('text/javascript; charset=utf-8', 'globalThis.__LEAK = 1; export default 1;', { 'Access-Control-Allow-Origin': '*' });
  else { res.writeHead(404); res.end('no'); }
});

// ---------------------------------------------------------------- the page

const PAGE_JS = String.raw`
// ---- canonical form of a value: sorted keys, marks for what JSON cannot say, long strings cut, no ports or blob ids
const ORIGIN = location.origin;
function canon(v) {
  if (v === undefined) return '«undefined»';
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? (Object.is(v, -0) ? '«-0»' : v) : '«' + String(v) + '»';
  if (typeof v === 'bigint') return '«bigint ' + v + '»';
  if (typeof v === 'string') {
    const s = v.split(ORIGIN).join('«origin»').replace(/blob:null\/[0-9a-f-]+/g, '«blob»');
    return s.length > 300 ? '«str ' + s.length + ' ' + s.slice(0, 40) + '»' : s;
  }
  if (typeof v === 'function') return '«function»';
  if (v instanceof DOMException) return { __DOMException: v.name, message: v.message };
  if (v instanceof Error) return { __Error: v.name, message: v.message };
  if (Array.isArray(v)) return v.map(canon);
  if (v instanceof Element) return '«' + v.tagName + '»';
  // Where a stack overflow is thrown depends on the stack left in that Worker, so for an error whose message says
  // so only the kind of position is compared (positive or not); a stack text is reduced to its first line and the
  // names of its frames (neighbours alike merged), as the frame count is the engine's.
  const overflow = typeof v.message === 'string' && v.message.includes('Maximum call stack size exceeded');
  const o = {};
  for (const k of Object.keys(v).sort()) {
    if (overflow && (k === 'line' || k === 'column') && typeof v[k] === 'number') o[k] = v[k] > 0 ? '«positive»' : v[k] === 0 ? '«zero»' : '«negative»';
    else if (k === 'stack' && typeof v[k] === 'string') o[k] = stackShape(v[k]);
    else o[k] = canon(v[k]);
  }
  return o;
}
function stackShape(text) {
  const lines = text.split('\n');
  const names = [];
  for (const l of lines.slice(1)) {
    const m = /^\s*at (\S+) \(/.exec(l) || /^\s*at (\S+)/.exec(l);
    const n = m ? m[1] : l.trim();
    if (names[names.length - 1] !== n) names.push(n);
  }
  return '«stack» ' + lines[0] + ' | ' + names.join(' < ');
}
async function settle(p) {
  try { return { resolved: canon(await p) }; } catch (e) { return { rejected: canon(e) }; }
}
const T = settle;

// ---- the two sides
const LIVE = [];
function maker(which) {
  return (cfg) => {
    const bb = which === 'old' ? new Function(OLD_SRC + '\nreturn BuildBox;')() : BuildBoxNew.createBuildBox();
    Object.assign(bb.config, cfg || {});
    LIVE.push(bb);
    return bb;
  };
}
const sleepP = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- build.js texts
const MAIN = [
  'function build(a, b) { return { sum: ((a && a.x) || 0) + (b || 0), echo: a, n: arguments.length }; }',
  'function validate() { return true; }',
  'function helper() { return 1; }',
  'var notFn = 5;',
  'function echo(x) { return x; }',
  'function big(n) { return "x".repeat(n); }',
  'function boom() { throw new Error("boom"); }',
  'function userErr() { throw cg.error("bad input", "field1"); }',
  'function userErr2() { throw cg.error("no input"); }',
  'function strThrow() { throw "plain string"; }',
  'function nullThrow() { throw null; }',
  'function objThrow() { throw { a: 1 }; }',
  'function typeErr() { return null.x; }',
  'function deep() { throw new RangeError("deep"); }',
  'function nested() { return deep(); }',
  'function recurse() { return recurse(); }',
  'function circ() { var o = {}; o.o = o; return o; }',
  'function bigint() { return 10n; }',
  'function undef() { return undefined; }',
  'function weird() { return [NaN, Infinity, -0, new Date(0), new Map([[1, 2]]), undefined, function () {}, "\\u2028"]; }',
  'function spin(n) { var t = Date.now(); while (Date.now() - t < n) {} return "done"; }',
  'function loop() { for (;;) {} }',
  'function forgeOne() { postMessage({ t: "result", id: 1, ok: false, error: null }); return "real"; }',
  'function forgeMessage() { postMessage({ t: "result", id: 1, ok: false, error: { kind: "weird", message: 5, frames: "zz" } }); return "real"; }',
  'function forgeStray() { postMessage({ t: "result", id: 99999, ok: true, value: "stray" }); postMessage(null); postMessage("x"); postMessage({ t: "loaded", fns: ["evil"] }); return "fine"; }',
  'function who() { return "main"; }',
].join('\n');
const MAIN_B = MAIN.replace('return "main"', 'return "second"');
const PROBE = [
  'function probe() {',
  '  var out = {};',
  '  var names = ["fetch","XMLHttpRequest","WebSocket","WebTransport","EventSource","importScripts","Worker","SharedWorker","BroadcastChannel","indexedDB","caches","Request","Response","Headers","RTCPeerConnection","navigator","MessageChannel","FileReaderSync","WebAssembly","localStorage","sessionStorage","document","window","parent","top","opener","open","alert","cookieStore","postMessage","close","setTimeout","cg","eval","Function"];',
  '  names.forEach(function (n) { out["typeof " + n] = typeof self[n]; });',
  '  function t(label, f) { try { out[label] = "RESULT " + String(f()); } catch (e) { out[label] = "blocked " + e.name; } }',
  '  t("document.cookie", function () { return document.cookie; });',
  '  t("fetch()", function () { return fetch("/"); });',
  '  t("new XMLHttpRequest", function () { return new XMLHttpRequest(); });',
  '  t("new WebSocket", function () { return new WebSocket("ws://127.0.0.1:1/"); });',
  '  t("importScripts", function () { return importScripts("/open-module.js"); });',
  '  t("new Worker", function () { return new Worker("/open-module.js"); });',
  '  t("localStorage", function () { return localStorage.getItem("k"); });',
  '  t("open()", function () { return open("/"); });',
  '  t("parent.document", function () { return parent.document; });',
  '  t("top.location", function () { return top.location; });',
  '  t("indexedDB.open", function () { return indexedDB.open("x"); });',
  '  t("eval", function () { return eval("1 + 1"); });',
  '  t("new Function", function () { return new Function("return 1")(); });',
  '  t("navigator.sendBeacon", function () { return navigator.sendBeacon("/"); });',
  '  out.protocol = location.protocol;',
  '  out.origin = String(self.origin);',
  '  out.secure = String(self.isSecureContext);',
  '  return out;',
  '}',
  'function startImport(u) { globalThis.__imp = "pending"; import(u).then(function () { globalThis.__imp = "LEAK loaded"; }, function (e) { globalThis.__imp = "blocked " + e.name; }); return 1; }',
  'function readImport() { return globalThis.__imp + "|" + String(globalThis.__LEAK); }',
].join('\n');

const SYN = {
  plain: 'function build( {',
  line5: ['// 1', '// 2', 'function a() { return 1; }', '', 'var x = ;'].join('\n'),
  line7: ['var a = 1;', 'var b = 2;', '', '', '', 'var c = 3;', 'var z = ;'].join('\n'),
  crlf: 'var a = 1;\r\nvar b = 2;\r\nvar c = ;\r\n',
  cr: 'var a = 1;\rvar b = ;',
  u2028: '// a' + String.fromCharCode(0x2028) + 'var b = ;',
  u2029: 'var a = 1;' + String.fromCharCode(0x2029) + 'var b = ;',
  eof: 'function build() {',
  eofLines: 'function build() {\n  var a = 1;\n',
  extra: 'function build() {}}',
  redecl: 'let a = 1;\nlet a = 2;',
  awaitFn: 'function build() { await x; }',
  longline: 'var s = "' + 'a'.repeat(5000) + '" +;',
  unicode: 'var 变量 = ;',
  tabs: '\t\tvar x = %;',
  html: '<!-- c -->\nvar a = ;',
  bom: String.fromCharCode(0xfeff) + 'var a = ;',
  regex: 'var r = /(/;',
  template: 'var t = ' + String.fromCharCode(96) + 'abc',
  invalidChar: 'var a = 1; #',
};
const THROW = {
  err3: 'var a = 1;\nvar b = 2;\nthrow new Error("top");',
  str: 'throw "just text";',
  ref: 'undefinedFunction();',
  obj: 'throw {message: "m", line: 3};',
  stack: 'function f(){ return f(); }\nf();',
  user: 'throw cg.error("user at load", "inp");',
  typeerr: 'null.prop;',
  indirect: 'function f(){ throw new Error("in f") }\nf();',
  rejection: 'Promise.reject(new Error("unhandled"));\nfunction build(){return 1}',
  later: 'setTimeout(function(){ throw new Error("later") }, 0);\nfunction build(){return 1}',
};

// ---- the scenarios: each fills a record of labelled values through rec(label, value)
const SCN = {};
const call = (bb, key, fn, args, opts) => T(bb.call(key, fn, args, opts));

function frameProps(bb) {
  const el = bb._frame();
  const o = {};
  o.isIframe = el instanceof HTMLIFrameElement;
  o.outerHTML = el.outerHTML.split(ORIGIN).join('«origin»');
  o.attributes = Array.from(el.attributes).map((a) => a.name + '=' + a.value.split(ORIGIN).join('«origin»'));
  o.sandboxTokens = Array.from(el.sandbox);
  o.sandboxValue = el.sandbox.value;
  o.referrerPolicy = el.referrerPolicy;
  o.ariaHidden = el.getAttribute('aria-hidden');
  o.tabIndex = el.tabIndex;
  o.cssText = el.style.cssText;
  o.src = el.src.split(ORIGIN).join('«origin»');
  o.parentIsBody = el.parentNode === document.body;
  o.contentDocumentNull = el.contentDocument === null;
  const tryF = (f) => { try { return 'LEAK ' + String(f()); } catch (e) { return 'blocked ' + e.name; } };
  o.windowDocument = tryF(() => el.contentWindow.document);
  o.windowLocation = tryF(() => el.contentWindow.location.href);
  o.windowCookie = tryF(() => el.contentWindow.document.cookie);
  o.windowLocalStorage = tryF(() => el.contentWindow.localStorage);
  o.windowGlobal = tryF(() => el.contentWindow.Worker);
  const r = el.getBoundingClientRect();
  o.box = [r.left, r.top, r.width, r.height];
  o.opacity = getComputedStyle(el).opacity;
  o.pointerEvents = getComputedStyle(el).pointerEvents;
  return o;
}

SCN['iface:shape'] = async (mk, rec) => {
  const bb = mk();
  const keys = Object.keys(bb).sort();
  rec('keys', keys);
  rec('types', Object.fromEntries(keys.map((k) => [k, typeof bb[k]])));
  rec('config', { ...bb.config });
  rec('config keys', Object.keys(bb.config));
  rec('mode before', bb.mode());
  rec('frame before', bb._frame());
  rec('tripped before', bb._tripped());
  rec('drop before any frame', await T((async () => { bb.drop('nothing'); return bb.mode(); })()));
  rec('frame after drop', bb._frame());
  rec('_ready resolves', await T(bb._ready()));
  rec('mode after _ready', bb.mode());
  rec('_ready again', await T(bb._ready()));
  rec('frame exists', bb._frame() instanceof HTMLIFrameElement);
  const f1 = bb._frame();
  await bb.load('k', MAIN);
  rec('same frame after load', bb._frame() === f1);
};
SCN['iface:global'] = async (mk, rec, which) => {
  // the shared instance: the old one is the script's global, the new one is made on first use
  const g = which === 'old' ? window.BuildBox : BuildBoxNew.getBuildBox();
  rec('is object', typeof g);
  rec('config', { ...g.config });
  rec('mode', g.mode());
  rec('same instance twice', which === 'old' ? true : BuildBoxNew.getBuildBox() === g);
  g.config.callMs = 1234;
  rec('config is live', which === 'old' ? window.BuildBox.config.callMs : BuildBoxNew.getBuildBox().config.callMs);
  g.config.callMs = 2000;
  const r = await g.load('global', MAIN);
  rec('load through the shared one', { resolved: r });
  rec('call', await call(g, 'global', 'who', []));
  g.drop('global');
  rec('after drop', await call(g, 'global', 'who', []));
  g._destroy('end');
};

SCN['load:ok'] = async (mk, rec) => {
  const bb = mk();
  rec('load', await T(bb.load('k', MAIN)));
  rec('mode', bb.mode());
  rec('load again same key', await T(bb.load('k', MAIN)));
  rec('load other key', await T(bb.load('k2', MAIN)));
  rec('empty source', await T(bb.load('e', '')));
  rec('call on empty source', await call(bb, 'e', 'build', []));
  rec('number as source', await T(bb.load('n', 12345)));
  rec('only declared functions are listed', await T(bb.load('only', 'function build(){} function other(){} var parse = 1; const describe = function(){}; function expand(){}')));
  rec('check ok', await T(bb.check(MAIN)));
  rec('check empty', await T(bb.check('')));
};
SCN['load:syntax'] = async (mk, rec) => {
  const bb = mk();
  for (const [name, src] of Object.entries(SYN)) {
    rec('load ' + name, await T(bb.load('s-' + name, src)));
    rec('call after failed load ' + name, await call(bb, 's-' + name, 'build', []));
  }
  rec('mode', bb.mode());
};
SCN['load:throw'] = async (mk, rec) => {
  const bb = mk();
  for (const [name, src] of Object.entries(THROW)) {
    rec('load ' + name, await T(bb.load('t-' + name, src)));
    rec('call ' + name, await call(bb, 't-' + name, 'build', []));
  }
  await sleepP(150);
  rec('a throw after the load does not matter', await call(bb, 't-later', 'build', []));
};
SCN['load:reload-same-key'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  rec('first', await call(bb, 'k', 'who', []));
  rec('reload with B', await T(bb.load('k', MAIN_B)));
  rec('second', await call(bb, 'k', 'who', []));
  rec('reload with a syntax error', await T(bb.load('k', SYN.plain)));
  rec('call', await call(bb, 'k', 'who', []));
  rec('reload with a good one', await T(bb.load('k', MAIN)));
  rec('call again', await call(bb, 'k', 'who', []));
  const [a, b] = await Promise.all([T(bb.load('c', MAIN)), T(bb.load('c', MAIN_B))]);
  rec('two loads at once: first', a);
  rec('two loads at once: second', b);
  rec('two loads at once: which is loaded', await call(bb, 'c', 'who', []));
  const three = await Promise.all([T(bb.load('d', MAIN)), T(bb.load('d', MAIN_B)), T(bb.load('d', MAIN))]);
  rec('three loads at once', three);
  rec('three loads at once: which is loaded', await call(bb, 'd', 'who', []));
};
SCN['load:limits'] = async (mk, rec) => {
  const bb = mk();
  const tail = '\nfunction build(){return 1}';
  const sized = (n) => '// ' + 'x'.repeat(n - 3 - tail.length) + tail;
  rec('exactly 512 KB loads', await T(bb.load('a', sized(512 * 1024))));
  rec('one byte more', await T(bb.load('a2', sized(512 * 1024 + 1))));
  rec('512 KB and one byte', await T(bb.load('b', 'a'.repeat(512 * 1024 + 1))));
  rec('multibyte over the limit', await T(bb.load('c', '//' + '好'.repeat(Math.floor(512 * 1024 / 3) + 1))));
  rec('multibyte within the limit', await T(bb.load('d', '//' + '好'.repeat(Math.floor(512 * 1024 / 3) - 12) + tail)));
  rec('call after a refused load', await call(bb, 'b', 'build', []));
  rec('check of a big source', await T(bb.check('a'.repeat(512 * 1024 + 1))));
  await bb.load('k', MAIN);
  rec('args over 4 MB (the JSON text is one over)', await call(bb, 'k', 'echo', ['a'.repeat(4 * 1024 * 1024 - 3)]));
  rec('args of exactly 4 MB of JSON', await call(bb, 'k', 'echo', ['a'.repeat(4 * 1024 * 1024 - 4)]));
  rec('result over 5 MB', await call(bb, 'k', 'big', [6 * 1024 * 1024]));
  rec('result 5 MB less two', await call(bb, 'k', 'big', [5 * 1024 * 1024 - 2]));
  rec('result 5 MB less one', await call(bb, 'k', 'big', [5 * 1024 * 1024 - 1]));
  rec('result 4 MB', await call(bb, 'k', 'big', [4000000]));
};

SCN['call:values'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  const values = [0, -1.5, 1e21, 1e-7, '', 'a\u0000b', '好😀', '\u2028\u2029', null, true, false, [], {}, [[], [[]]], { a: { b: { c: [1, { d: null }] } } },
    JSON.parse('{"__proto__":{"x":1},"constructor":2}'), 'x'.repeat(100000), Array.from({ length: 1000 }, (_, i) => i), { 'k é': 'v' }, [null, null]];
  for (let i = 0; i < values.length; i++) rec('echo #' + i, await call(bb, 'k', 'echo', [values[i]]));
  rec('build', await call(bb, 'k', 'build', [{ x: 2 }, 3]));
  rec('build no args', await call(bb, 'k', 'build', []));
  rec('args undefined', await call(bb, 'k', 'build'));
  rec('args null', await call(bb, 'k', 'build', null));
  rec('args a string', await call(bb, 'k', 'build', 'text'));
  rec('args a number', await call(bb, 'k', 'build', 5));
  rec('args an object', await call(bb, 'k', 'build', { x: 1 }));
  rec('validate', await call(bb, 'k', 'validate', [{}]));
  rec('a function that is not listed', await call(bb, 'k', 'helper', []));
  rec('undefined args with Map and Date inside (clonable, JSON-able)', await call(bb, 'k', 'echo', [{ m: new Map([[1, 2]]), d: new Date(0), u: undefined }]));
  rec('typed array argument', await call(bb, 'k', 'echo', [new Uint8Array([1, 2, 3])]));
  rec('ms 0 means the default', await call(bb, 'k', 'echo', [1], { ms: 0 }));
  rec('opts null', await call(bb, 'k', 'echo', [1], null));
};
SCN['call:results'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  for (const fn of ['undef', 'circ', 'bigint', 'weird', 'nothing']) rec('result of ' + fn, await call(bb, 'k', fn, []));
};
SCN['call:errors'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  for (const fn of ['boom', 'userErr', 'userErr2', 'strThrow', 'nullThrow', 'objThrow', 'typeErr', 'nested', 'recurse']) rec('throws: ' + fn, await call(bb, 'k', fn, []));
  for (const fn of ['nope', 'close', 'notFn', 'constructor', '__proto__', 'toString', 'a b', '', 'setTimeout', 'build ', 'postMessage', 'cg', 123, null, undefined, 'self', 'eval', 'importScripts']) {
    rec('missing: ' + String(fn), await call(bb, 'k', fn, []));
  }
  rec('a key never loaded', await call(bb, 'never', 'build', []));
  rec('works after all that', await call(bb, 'k', 'who', []));
};
SCN['call:forged-by-the-worker'] = async (mk, rec, which) => {
  const bb = mk();
  await bb.load('k', MAIN);
  rec('stray messages from the worker are ignored', await call(bb, 'k', 'forgeStray', []));
  rec('after', await call(bb, 'k', 'who', []));
  // a hostile build.js that answers its own call with a made-up error: the old code handed it on as it came
  const bb2 = mk({ callMs: 300 });
  await bb2.load('k', MAIN);
  rec('a forged null error (the frame throws on it: the call is given up)', await call(bb2, 'k', 'forgeOne', []));
  // labels that start with ~ are not compared: the difference is meant (the new code checks what the frame forwards)
  const bb3 = mk();
  await bb3.load('k', MAIN);
  const f3 = await call(bb3, 'k', 'forgeMessage', []);
  rec('~forged error with a number as message', { kind: f3.rejected.kind, line: f3.rejected.line, column: f3.rejected.column, messageType: typeof f3.rejected.message, which });
};
SCN['call:nonclonable'] = async (mk, rec) => {
  const bb = mk({ callMs: 300 });
  await bb.load('k', MAIN);
  const circ = {}; circ.c = circ;
  rec('circular', await call(bb, 'k', 'echo', [circ]));
  rec('bigint', await call(bb, 'k', 'echo', [[10n]]));
  rec('symbol in a list', await call(bb, 'k', 'echo', [[Symbol('s')]]));
  rec('function in an array', await call(bb, 'k', 'echo', [[function () {}]]));
  rec('toJSON that throws', await call(bb, 'k', 'echo', [{ toJSON() { throw new Error('nope'); } }]));
  rec('a getter that throws', await call(bb, 'k', 'echo', [{ get a() { throw new Error('get'); } }]));
  rec('undefined arg is fine', await call(bb, 'k', 'echo', [undefined]));
  rec('still works', await call(bb, 'k', 'who', []));
};
SCN['call:nonclonable-leak'] = async (mk, rec) => {
  // JSON.stringify accepts a function property (it drops it); the structured clone does not. The old code throws
  // inside the promise after it set its timers, and the left-over timer removes the frame ms + 2.5 s later.
  const bb = mk({ callMs: 300 });
  await bb.load('k', MAIN);
  const f1 = bb._frame();
  rec('a function property', await call(bb, 'k', 'echo', [{ f() {} }]));
  rec('a Symbol key is dropped by JSON and clones', await call(bb, 'k', 'echo', [{ [Symbol('s')]: 1, a: 1 }]));
  rec('a call that is running when the leftover timer fires', await call(bb, 'k', 'spin', [3500], { ms: 6000 }));
  rec('a new frame', bb._frame() !== f1);
  rec('and it works', await call(bb, 'k', 'who', []));
};

SCN['timeout:call'] = async (mk, rec) => {
  const bb = mk({ callMs: 400 });
  await bb.load('k', MAIN);
  rec('loop', await call(bb, 'k', 'loop', []));
  rec('same key works after the Worker was killed', await call(bb, 'k', 'who', []));
  rec('spin below the limit', await call(bb, 'k', 'spin', [100], { ms: 2500 }));
  rec('opts.ms below the work', await call(bb, 'k', 'spin', [900], { ms: 250 }));
  rec('opts.ms above the work', await call(bb, 'k', 'spin', [300], { ms: 3000 }));
  rec('works again', await call(bb, 'k', 'who', []));
  rec('same frame throughout', bb.mode());
};
SCN['timeout:queued-calls'] = async (mk, rec) => {
  const bb = mk({ callMs: 400 });
  await bb.load('k', MAIN);
  const r = await Promise.all([call(bb, 'k', 'loop', []), call(bb, 'k', 'who', []), call(bb, 'k', 'echo', [2])]);
  rec('loop and two calls queued behind it', r);
  rec('after', await call(bb, 'k', 'who', []));
};
SCN['timeout:other-key'] = async (mk, rec) => {
  const bb = mk({ callMs: 400 });
  await bb.load('a', MAIN);
  await bb.load('b', MAIN_B);
  const r = await Promise.all([call(bb, 'a', 'loop', []), call(bb, 'b', 'who', []), call(bb, 'b', 'spin', [100], { ms: 3000 })]);
  rec('loop in a, calls in b', r);
  rec('a after', await call(bb, 'a', 'who', []));
  rec('b after', await call(bb, 'b', 'who', []));
};
SCN['timeout:top-level-loop'] = async (mk, rec) => {
  const bb = mk();
  rec('load of a top-level loop (the frame answers at 5 s)', await T(bb.load('k', 'while (true) {}')));
  rec('call', await call(bb, 'k', 'build', []));
  rec('another key', await T(bb.load('o', MAIN)));
  rec('call there', await call(bb, 'o', 'who', []));
};
SCN['timeout:top-level-loop-parent'] = async (mk, rec) => {
  const bb = mk({ loadMs: 800 });
  const f1 = bb._frame();
  rec('load of a top-level loop (the parent gives up first)', await T(bb.load('k', 'while (true) {}')));
  rec('the frame is gone', bb._frame());
  rec('mode is reset', bb.mode());
  rec('call after the parent gave up', await call(bb, 'k', 'build', []));
  rec('another key', await T(bb.load('o', MAIN)));
  rec('call there', await call(bb, 'o', 'who', []));
  rec('the frame was made again', bb._frame() !== f1 && bb._frame() !== null);
};
SCN['timeout:check-of-a-loop'] = async (mk, rec) => {
  const bb = mk({ loadMs: 800 });
  rec('check of a top-level loop', await T(bb.check('for (;;) {}')));
  rec('check works after', await T(bb.check('var a = ;')));
};

SCN['rebuild:destroy'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  const f1 = bb._frame();
  rec('works', await call(bb, 'k', 'who', []));
  bb._destroy('test');
  rec('mode after destroy', bb.mode());
  rec('frame after destroy', bb._frame());
  rec('frame element left the page', f1.isConnected);
  rec('call reloads from the remembered source', await call(bb, 'k', 'who', []));
  rec('a new frame', bb._frame() !== f1 && bb._frame() !== null);
  rec('mode again', bb.mode());
  // a call that is running when the frame goes
  const running = call(bb, 'k', 'spin', [4000], { ms: 8000 });
  await sleepP(150);
  bb._destroy('why not');
  rec('running call', await running);
  rec('after', await call(bb, 'k', 'who', []));
  // a load that is running
  const loading = T(bb.load('z', 'var a = 1;\nwhile (true) {}'));
  await sleepP(150);
  bb._destroy('while loading');
  rec('running load', await loading);
  rec('after the load', await call(bb, 'k', 'who', []));
  // destroy with nothing there
  bb._destroy('once');
  bb._destroy('twice');
  rec('destroy twice', bb.mode());
  rec('and again', await call(bb, 'k', 'who', []));
};
SCN['rebuild:drop'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  rec('call', await call(bb, 'k', 'who', []));
  bb.drop('k');
  rec('call after drop', await call(bb, 'k', 'who', []));
  rec('drop of an unknown key', await T((async () => { bb.drop('unknown'); return 'ok'; })()));
  rec('load again', await T(bb.load('k', MAIN)));
  rec('call after the second load', await call(bb, 'k', 'who', []));
  bb.drop('k');
  bb.drop('k');
  rec('after two drops', await call(bb, 'k', 'who', []));
  // a drop of a key that failed to load: its failure is forgotten
  await bb.load('s', SYN.plain);
  rec('failed key: call', await call(bb, 's', 'build', []));
  bb.drop('s');
  rec('failed key after drop', await call(bb, 's', 'build', []));
  // a frame made again reloads what was loaded, and not what was dropped
  await bb.load('a', MAIN);
  await bb.load('b', MAIN_B);
  bb.drop('a');
  bb._destroy('x');
  rec('b survives a new frame', await call(bb, 'b', 'who', []));
  rec('a is gone', await call(bb, 'a', 'who', []));
};
SCN['rebuild:failed-load-and-new-frame'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('s', SYN.plain);
  rec('failed: call', await call(bb, 's', 'build', []));
  bb._destroy('x');
  rec('after a new frame the source is loaded again and fails again', await call(bb, 's', 'build', []));
  rec('then', await call(bb, 's', 'build', []));
};
SCN['rebuild:tripwire'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  const f1 = bb._frame();
  rec('tripped before', bb._tripped());
  const running = call(bb, 'k', 'spin', [4000], { ms: 8000 });
  await sleepP(100);
  f1.src = '/blank.html';
  rec('the running call', await running);
  rec('tripped', bb._tripped().map((u) => u.split(ORIGIN).join('«origin»')));
  rec('frame gone', bb._frame());
  rec('works again', await call(bb, 'k', 'who', []));
  rec('a new frame', bb._frame() !== f1);
  rec('tripped stays', bb._tripped().length);
};
SCN['rebuild:frame-removed'] = async (mk, rec) => {
  const bb = mk({ callMs: 300 });
  await bb.load('k', MAIN);
  const f1 = bb._frame();
  f1.remove();
  rec('call into a frame that is not in the page (the parent gives up at ms + 2.5 s)', await call(bb, 'k', 'who', []));
  rec('frame gone', bb._frame());
  rec('works again', await call(bb, 'k', 'who', []));
};
SCN['rebuild:frame-removed-load'] = async (mk, rec) => {
  const bb = mk({ loadMs: 300 });
  await bb.load('k', MAIN);
  bb._frame().remove();
  rec('load into a frame that is not in the page', await T(bb.load('k2', MAIN)));
  rec('works again', await call(bb, 'k2', 'who', []));
};

SCN['frame:missing-page'] = async (mk, rec) => {
  const bb = mk({ frameUrl: '/does-not-exist.html', startMs: 600 });
  rec('load', await T(bb.load('k', MAIN)));
  rec('mode', bb.mode());
  rec('frame after', bb._frame());
  rec('call', await call(bb, 'k', 'who', []));
  rec('check', await T(bb.check('var a = 1;')));
  rec('call without a source', await call(bb, 'other', 'who', []));
  bb.config.frameUrl = '/buildbox.html';
  rec('the address fixed: load', await T(bb.load('k', MAIN)));
  rec('call with the address fixed', await call(bb, 'k', 'who', []));
};
SCN['frame:silent-page'] = async (mk, rec) => {
  const bb = mk({ frameUrl: '/silent.html', startMs: 500 });
  const [a, b] = await Promise.all([T(bb.load('k', MAIN)), T(bb.load('j', MAIN))]);
  rec('two loads wait for the same start', [a, b]);
  rec('call with the address fixed (b)', await call(bb, 'k', 'who', []));
};
SCN['frame:no-worker'] = async (mk, rec) => {
  const bb = mk({ frameUrl: '/noworker.html' });
  rec('load', await T(bb.load('k', MAIN)));
  rec('mode', bb.mode());
  rec('call', await call(bb, 'k', 'who', []));
  rec('call of a key never loaded', await call(bb, 'x', 'who', []));
  rec('check ok source', await T(bb.check(MAIN)));
  rec('check syntax error', await T(bb.check(SYN.plain)));
  rec('drop', await T((async () => { bb.drop('k'); return 'ok'; })()));
  rec('too big still says size', await T(bb.load('big', 'a'.repeat(512 * 1024 + 1))));
};
SCN['frame:forged-ready'] = async (mk, rec) => {
  // messages that are not from the frame's window do not count: not from the page, not from a sibling frame
  const bb = mk({ frameUrl: '/silent.html', startMs: 900 });
  const first = T(bb.load('k', MAIN));
  window.postMessage({ t: 'ready', worker: true }, '*');
  const sib = document.createElement('iframe');
  sib.srcdoc = '<script>parent.postMessage({ t: "ready", worker: true }, "*"); parent.postMessage({ t: "loaded", key: "k", ok: true, fns: ["evil"] }, "*");<\/script>';
  document.body.appendChild(sib);
  await sleepP(400);
  rec('mode after forged ready from the page and a sibling frame', bb.mode());
  sib.remove();
  rec('the load', await first);
};
SCN['frame:prelude-address'] = async (mk, rec) => {
  const bb = mk({ preludeUrl: '/no-prelude.js' });
  rec('load with a wrong prelude address', await T(bb.load('k', MAIN)));
  rec('call (the source is remembered)', await call(bb, 'k', 'who', []));
  rec('check', await T(bb.check('var a = 1;')));
  bb.config.preludeUrl = '/buildbox-prelude.js';
  rec('the address fixed: load', await T(bb.load('k', MAIN)));
  rec('call after fixing the prelude address', await call(bb, 'k', 'who', []));
  bb.config.preludeUrl = '/no-prelude.js';
  rec('the text is kept once fetched', await T(bb.load('k2', MAIN)));
};
SCN['frame:prelude-address-then-call'] = async (mk, rec) => {
  const bb = mk({ preludeUrl: '/no-prelude.js' });
  await bb.load('k', MAIN);
  bb.config.preludeUrl = '/buildbox-prelude.js';
  rec('call after the address was fixed loads the remembered source', await call(bb, 'k', 'who', []));
};

SCN['check:results'] = async (mk, rec) => {
  const bb = mk();
  rec('ok', await T(bb.check(MAIN)));
  for (const [name, src] of Object.entries(SYN)) rec('syntax ' + name, await T(bb.check(src)));
  for (const [name, src] of Object.entries(THROW)) rec('throw ' + name, await T(bb.check(src)));
  rec('number', await T(bb.check(5)));
  rec('a check leaves no key: a call by its name', await call(bb, '@check-1', 'build', []));
  rec('mode', bb.mode());
  const all = await Promise.all([T(bb.check('var a = ;')), T(bb.check('var b = 1;')), T(bb.check('}'))]);
  rec('three checks at once', all);
};
SCN['check:page-like'] = async (mk, rec) => {
  // what the plugin editor does (static/plugins.js): the text of a function in the frame of a wrapper, a whole file
  const bb = mk();
  const pre = 'void function () {';
  rec('wrapped good', await T(bb.check(pre + 'var x = 1;' + '\n};')));
  rec('wrapped bad (the line is the text line)', await T(bb.check(pre + 'var x = ;' + '\n};')));
  rec('whole file with a syntax error on line 7', await T(bb.check(SYN.line7)));
};

SCN['concurrent:calls'] = async (mk, rec) => {
  const bb = mk();
  await Promise.all([bb.load('a', MAIN), bb.load('b', MAIN_B), bb.load('c', MAIN)]);
  const jobs = [];
  for (let i = 0; i < 30; i++) jobs.push(call(bb, ['a', 'b', 'c'][i % 3], i % 5 === 0 ? 'who' : 'echo', [{ i, s: 'v' + i }]));
  rec('30 calls at once on three keys', await Promise.all(jobs));
  const mixed = await Promise.all([call(bb, 'a', 'boom', []), call(bb, 'a', 'echo', [1]), call(bb, 'b', 'userErr', []), call(bb, 'c', 'nope', []), call(bb, 'a', 'spin', [100])]);
  rec('errors and results mixed', mixed);
};
SCN['concurrent:loads-and-calls'] = async (mk, rec) => {
  const bb = mk();
  const loads = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((k, i) => T(bb.load(k, i % 2 ? MAIN_B : MAIN))));
  rec('five loads', loads);
  const r = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((k) => call(bb, k, 'who', [])));
  rec('five calls', r);
  // calls made before anything is loaded, at once, start the frame together
  const bb2 = mk();
  bb2.load('x', MAIN);
  const early = await Promise.all([call(bb2, 'x', 'who', []), call(bb2, 'x', 'echo', [5]), call(bb2, 'y', 'who', [])]);
  rec('calls started with the load still running', early);
};

SCN['sandbox:frame'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', MAIN);
  rec('the frame', frameProps(bb));
};
SCN['sandbox:worker'] = async (mk, rec) => {
  const bb = mk();
  await bb.load('k', PROBE);
  rec('probe from build.js', await call(bb, 'k', 'probe', []));
  rec('start a dynamic import of a module that would run', await call(bb, 'k', 'startImport', [location.origin + '/open-module.js']));
  await sleepP(400);
  rec('the import', await call(bb, 'k', 'readImport', []));
  rec('start an import of a data: module', await call(bb, 'k', 'startImport', ['data:text/javascript,globalThis.__LEAK=1']));
  await sleepP(400);
  rec('the data: import', await call(bb, 'k', 'readImport', []));
};

SCN['plugins:real-build-js'] = async (mk, rec) => {
  const bb = mk();
  const plugins = await (await fetch('/plugins.json')).json();
  const shapes = [[], [{}], [{ mode: 'speak', values: { text: '你好' } }, { plugin: 'x', page: { inputs: [] }, settings: {}, job: {}, lists: {}, dry: false }], [{}, {}], ['text', {}]];
  for (const [name, src] of Object.entries(plugins)) {
    const r = await bb.load('p-' + name, src);
    rec(name + ': load', { resolved: r });
    rec(name + ': check', await T(bb.check(src)));
    if (!r.ok) continue;
    for (const fn of r.fns) {
      for (let i = 0; i < shapes.length; i++) rec(name + ': ' + fn + ' shape ' + i, await call(bb, 'p-' + name, fn, shapes[i]));
    }
    rec(name + ': a name build.js does not declare', await call(bb, 'p-' + name, 'noSuchFunction', []));
  }
};
SCN['plugins:patched-copies'] = async (mk, rec) => {
  // e2e/cdp_http.mjs: the tts build.js with a function renamed still loads
  const bb = mk();
  const plugins = await (await fetch('/plugins.json')).json();
  const tts = plugins.tts;
  rec('tts loads', await T(bb.load('tts', tts)));
  rec('tts without parse loads', await T(bb.load('tts2', tts.replace('function parse(', 'function parse_off('))));
  const values = { text: '你好，这是一段测试。', voice: ['小明.wav'], emotion: 'none', emo_alpha: 0.8, speed: 1, lang: 'zh', segment_tokens: 120, interval_ms: 200, random: false };
  const ctx = { plugin: 'tts', page: { inputs: [] }, settings: {}, job: { n: 1 }, lists: {}, dry: false };
  const built = await call(bb, 'tts', 'build', [{ mode: 'speak', values }, ctx]);
  rec('tts build', built);
  rec('tts build keys', built.resolved ? Object.keys(built.resolved).sort() : 'rejected');
  rec('tts parse of a reply', await call(bb, 'tts', 'parse', [{ status: 200, body: {} }, ctx]));
};
`;

// the scenarios make fresh old instances from the old source text: the page fetches it once (BOOT)
const PAGE = `<!doctype html><meta charset=utf-8><title>build box check</title>
<body>
<script src="/runners.js"></script>
<script src="/new-buildbox.js"></script>
<script>
var OLD_SRC = null;
var BOOT = fetch('/old-buildbox.js').then((r) => r.text()).then((t) => { OLD_SRC = t; });
</script>
<script>
${PAGE_JS}
// ---- the driver
const TAGS = { old: 'old', neu: 'new' };
async function runScenario(name) {
  await BOOT;
  const out = {};
  for (const which of ['old', 'new']) out[which] = { rec: {}, order: [], threw: null };
  const run = async (which) => {
    const o = out[which];
    const rec = (label, value) => { if (label in o.rec) throw new Error('label twice: ' + label); o.order.push(label); o.rec[label] = JSON.stringify(canon(value)); };
    try { await SCN[name](maker(which), rec, which); } catch (e) { o.threw = String(e && e.stack || e); }
  };
  await Promise.all([run('old'), run('new')]);
  LIVE.splice(0).forEach((bb) => { try { bb._destroy('end of scenario'); } catch (e) { /* none */ } });
  return out;
}
</script>
`;
// ---------------------------------------------------------------- the run

await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', r));
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', name, extra !== undefined ? extra : ''); } };
const report = {};
const note = (what, n) => { report[what] = (report[what] || 0) + n; };
const J = (s) => (s === undefined ? undefined : JSON.parse(s));

// what a scenario's record must say, on top of being the same as the old one's (rec: label -> value)
const has = (x, ...path) => path.reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), x);
const WANT = {
  'iface:shape': (r) => [
    ['the members', JSON.stringify(r.keys) === JSON.stringify(['_destroy', '_frame', '_ready', '_tripped', 'call', 'check', 'config', 'drop', 'load', 'mode'])],
    ['no mode, no frame at first', r['mode before'] === null && r['frame before'] === null],
    ['mode worker after start', r['mode after _ready'] === 'worker'],
    ['defaults', JSON.stringify(r.config) === JSON.stringify({ callMs: 2000, frameUrl: '/buildbox.html', loadMs: 5000, preludeUrl: '/buildbox-prelude.js', startMs: 6000 })],
    ['a frame stays the same frame', r['same frame after load'] === true],
  ],
  'iface:global': (r) => [
    ['an object with the defaults', r['is object'] === 'object' && r.config.callMs === 2000],
    ['config is live', r['config is live'] === 1234],
    ['load and call through it', has(r['load through the shared one'], 'resolved', 'ok') === true && r.call.resolved === 'main'],
    ['missing after drop', has(r['after drop'], 'rejected', 'kind') === 'missing'],
  ],
  'load:ok': (r) => [
    ['loaded, with its functions', has(r.load, 'resolved', 'ok') === true && JSON.stringify(r.load.resolved.fns) === '["build","validate"]'],
    ['mode worker', r.mode === 'worker'],
    ['the listed functions are the declared ones', JSON.stringify(has(r['only declared functions are listed'], 'resolved', 'fns')) === '["build","expand"]'],
    ['check is null for good code', r['check ok'].resolved === null && r['check empty'].resolved === null],
  ],
  'load:syntax': (r) => [
    ['position of a syntax error', has(r['load plain'], 'resolved', 'error', 'kind') === 'load' && r['load plain'].resolved.error.line === 1 && r['load plain'].resolved.error.column > 0],
    ['line 5', r['load line5'].resolved.error.line === 5],
    ['line 7', r['load line7'].resolved.error.line === 7],
    ['CRLF counts one break', r['load crlf'].resolved.error.line === 3],
    ['a call after a failed load says crash with the same position', r['call after failed load line5'].rejected.kind === 'crash' && r['call after failed load line5'].rejected.line === 5],
    ['an unexpected end is put on the last line', r['load eof'].resolved.error.line === 1],
  ],
  'load:throw': (r) => [
    ['throw at line 3', has(r['load err3'], 'resolved', 'error', 'line') === 3 && r['load err3'].resolved.error.message.includes('top')],
    ['a user error at load is a load error', r['load user'].resolved.error.kind === 'load'],
    ['a stack overflow at load: the message, and a position that is a line and a column', r['load stack'].resolved.error.message === 'RangeError: Maximum call stack size exceeded' && r['load stack'].resolved.error.line === '«positive»' && r['load stack'].resolved.error.column === '«positive»'],
  ],
  'load:reload-same-key': (r) => [
    ['first and second source', r.first.resolved === 'main' && r.second.resolved === 'second'],
    ['a failed reload makes calls fail, a good one fixes them', r.call.rejected.kind === 'crash' && r['call again'].resolved === 'main'],
    ['two loads at once: the first is replaced', has(r['two loads at once: first'], 'resolved', 'error', 'message') === '被新的加载取代' && r['two loads at once: second'].resolved.ok === true],
    ['the later one is the loaded one', r['two loads at once: which is loaded'].resolved === 'second'],
  ],
  'load:limits': (r) => [
    ['too big', has(r['512 KB and one byte'], 'resolved', 'error', 'kind') === 'size' && r['512 KB and one byte'].resolved.error.message === 'build.js 超过 512 KB'],
    ['at the limit loads', has(r['exactly 512 KB loads'], 'resolved', 'ok') === true],
    ['multibyte counted in bytes', has(r['multibyte over the limit'], 'resolved', 'error', 'kind') === 'size' && has(r['multibyte within the limit'], 'resolved', 'ok') === true],
    ['arguments', has(r['args over 4 MB (the JSON text is one over)'], 'rejected', 'message') === '参数超过 4 MB' && String(has(r['args of exactly 4 MB of JSON'], 'resolved')).startsWith('«str')],
    ['results', has(r['result over 5 MB'], 'rejected', 'kind') === 'size' && String(r['result 4 MB'].resolved).startsWith('«str 4000000')],
  ],
  'call:values': (r) => [
    ['build', JSON.stringify(r.build.resolved) === JSON.stringify({ echo: { x: 2 }, n: 2, sum: 5 })],
    ['values come back as they went', r['echo #0'].resolved === 0 && r['echo #7'].resolved === '\u2028\u2029' && Array.isArray(r['echo #11'].resolved) && r['echo #5'].resolved === 'a\u0000b'],
    ['args that are not a list are an error of the call', r['args a string'].rejected !== undefined],
    ['a function that is not listed is still callable', r['a function that is not listed'].resolved === 1],
  ],
  'call:results': (r) => [
    ['undefined', has(r['result of undef'], 'rejected', 'kind') === 'size'],
    ['circular and bigint', has(r['result of circ'], 'rejected', 'kind') === 'size' && has(r['result of bigint'], 'rejected', 'kind') === 'size'],
    ['not JSON, but fine in the end', has(r['result of weird'], 'resolved') !== undefined],
    ['no function', has(r['result of nothing'], 'rejected', 'kind') === 'missing'],
  ],
  'call:errors': (r) => [
    ['a thrown Error', has(r['throws: boom'], 'rejected', 'kind') === 'error' && r['throws: boom'].rejected.message === 'Error: boom' && r['throws: boom'].rejected.line > 0],
    ['cg.error is a user error with its input', r['throws: userErr'].rejected.kind === 'user' && r['throws: userErr'].rejected.input === 'field1'],
    ['an unknown function', r['missing: nope'].rejected.kind === 'missing' && r['missing: nope'].rejected.message === '没有这个函数：nope'],
    ['natives are not callable', r['missing: close'].rejected.kind === 'missing' && r['missing: setTimeout'].rejected.kind === 'missing'],
    ['a key never loaded', r['a key never loaded'].rejected.message === '还没有加载 build.js'],
    ['a stack overflow in a call: kind error and a position', r['throws: recurse'].rejected.kind === 'error' && r['throws: recurse'].rejected.message === 'RangeError: Maximum call stack size exceeded' && typeof r['throws: recurse'].rejected.line === 'string' && r['throws: recurse'].rejected.column === r['throws: recurse'].rejected.line],
    ['the box still works', r['works after all that'].resolved === 'main'],
  ],
  'call:forged-by-the-worker': (r) => [
    ['a null error from the worker ends in a given-up call', r['a forged null error (the frame throws on it: the call is given up)'].rejected.message === '隔离环境没有响应'],
    ['strays are ignored', r['stray messages from the worker are ignored'].resolved === 'fine' && r.after.resolved === 'main'],
  ],
  'call:nonclonable': (r) => [
    ['not JSON', r.circular.rejected.message === '参数不是 JSON 数据' && r.bigint.rejected.message === '参数不是 JSON 数据'],
    ['it goes on', r['still works'].resolved === 'main'],
  ],
  'call:nonclonable-leak': (r) => [
    ['the function property is refused by the clone', has(r['a function property'], 'rejected', '__DOMException') === 'DataCloneError'],
    ['the leftover timer removes the frame under a running call', has(r['a call that is running when the leftover timer fires'], 'rejected', 'message') === '隔离环境没有响应'],
    ['and the next call works in a new frame', r['a new frame'] === true && r['and it works'].resolved === 'main'],
  ],
  'timeout:call': (r) => [
    ['loop times out', r.loop.rejected.kind === 'timeout' && r.loop.rejected.message === '运行超时（超过 400 毫秒），已中止'],
    ['works after', r['same key works after the Worker was killed'].resolved === 'main' && r['works again'].resolved === 'main'],
    ['below the limit', r['spin below the limit'].resolved === 'done'],
    ['opts.ms', r['opts.ms below the work'].rejected.message === '运行超时（超过 250 毫秒），已中止' && r['opts.ms above the work'].resolved === 'done'],
  ],
  'timeout:queued-calls': (r) => [
    ['all three fail', r['loop and two calls queued behind it'].every((x) => x.rejected && x.rejected.kind === 'timeout')],
    ['after', r.after.resolved === 'main'],
  ],
  'timeout:other-key': (r) => [
    ['the loop times out, the others go on', r['loop in a, calls in b'][0].rejected.kind === 'timeout' && r['loop in a, calls in b'][1].resolved === 'second' && r['loop in a, calls in b'][2].resolved === 'done'],
  ],
  'timeout:top-level-loop': (r) => [
    ['the frame\'s own limit', has(r['load of a top-level loop (the frame answers at 5 s)'], 'resolved', 'error', 'kind') === 'load' && r['load of a top-level loop (the frame answers at 5 s)'].resolved.error.message.includes('5 秒')],
    ['another key loads', r['call there'].resolved === 'main'],
  ],
  'timeout:top-level-loop-parent': (r) => [
    ['the parent gives up', has(r['load of a top-level loop (the parent gives up first)'], 'resolved', 'error', 'message') === '隔离环境没有响应'],
    ['and rebuilds', r['the frame is gone'] === null && r['mode is reset'] === null && r['call there'].resolved === 'main' && r['the frame was made again'] === true],
  ],
  'timeout:check-of-a-loop': (r) => [
    ['a check of a loop is answered', r['check of a top-level loop'].resolved !== null],
    ['and the next check works', r['check works after'].resolved.line === 1],
  ],
  'rebuild:destroy': (r) => [
    ['state after destroy', r['mode after destroy'] === null && r['frame after destroy'] === null && r['frame element left the page'] === false],
    ['reloaded in a new frame', r['call reloads from the remembered source'].resolved === 'main' && r['a new frame'] === true && r['mode again'] === 'worker'],
    ['a running call fails as crash', r['running call'].rejected.kind === 'crash' && r['running call'].rejected.message === 'why not'],
    ['a running load fails as crash', r['running load'].resolved.error.kind === 'crash' && r['running load'].resolved.error.message === 'while loading'],
    ['after everything', r['and again'].resolved === 'main'],
  ],
  'rebuild:drop': (r) => [
    ['missing after a drop', r['call after drop'].rejected.kind === 'missing' && r['after two drops'].rejected.kind === 'missing'],
    ['loads again', r['call'].resolved === 'main'],
    ['a failed key is forgotten', r['failed key: call'].rejected.kind === 'crash' && r['failed key after drop'].rejected.kind === 'missing'],
    ['a new frame keeps what was not dropped', r['b survives a new frame'].resolved === 'second' && r['a is gone'].rejected.kind === 'missing'],
  ],
  'rebuild:failed-load-and-new-frame': (r) => [
    ['fails again', r['failed: call'].rejected.kind === 'crash' && r['after a new frame the source is loaded again and fails again'].rejected.kind === 'crash'],
  ],
  'rebuild:tripwire': (r) => [
    ['tripped', r['tripped before'].length === 0 && r.tripped.length === 1 && r.tripped[0].endsWith('/blank.html') && r['tripped stays'] === 1],
    ['the running call fails', r['the running call'].rejected.kind === 'crash' && r['the running call'].rejected.message === '隔离环境试图跳转，已关闭'],
    ['works in a new frame', r['frame gone'] === null && r['works again'].resolved === 'main' && r['a new frame'] === true],
  ],
  'rebuild:frame-removed': (r) => [
    ['given up after ms + 2.5 s', has(r['call into a frame that is not in the page (the parent gives up at ms + 2.5 s)'], 'rejected', 'message') === '隔离环境没有响应'],
    ['works again', r['works again'].resolved === 'main'],
  ],
  'rebuild:frame-removed-load': (r) => [
    ['given up', has(r['load into a frame that is not in the page'], 'resolved', 'error', 'message') === '隔离环境没有响应' && r['works again'].resolved === 'main'],
  ],
  'frame:missing-page': (r) => [
    ['could not start', has(r.load, 'resolved', 'error', 'message') === '隔离环境没有启动' && r.load.resolved.error.kind === 'crash'],
    ['call and check say the same', r.call.rejected.message === '隔离环境没有启动' && r.check.resolved.message === '隔离环境没有启动'],
    ['no source: still the start fails first', r['call without a source'].rejected.message === '隔离环境没有启动'],
    ['address fixed', r['the address fixed: load'].resolved.ok === true && r['call with the address fixed'].resolved === 'main'],
  ],
  'frame:silent-page': (r) => [
    ['both loads fail with the start error', r['two loads wait for the same start'].every((x) => x.resolved.error.message === '隔离环境没有启动')],
  ],
  'frame:no-worker': (r) => [
    ['mode frame, unsupported', r.mode === 'frame' && r.load.resolved.error.kind === 'unsupported' && r.load.resolved.error.message === '这个浏览器不能隔离运行插件脚本'],
    ['calls', r.call.rejected.kind === 'unsupported' && r['call of a key never loaded'].rejected.kind === 'unsupported'],
    ['checks', r['check ok source'].resolved.unsupported === true && r['check syntax error'].resolved.unsupported === true],
    ['size is checked first', r['too big still says size'].resolved.error.kind === 'size'],
  ],
  'frame:forged-ready': (r) => [
    ['no ready from the page or a sibling', r['mode after forged ready from the page and a sibling frame'] === null],
    ['the load fails at the start', r['the load'].resolved.error.message === '隔离环境没有启动'],
  ],
  'frame:prelude-address': (r) => [
    ['a wrong prelude address', r['load with a wrong prelude address'].resolved.error.message === '读取 /no-prelude.js 失败（404）'],
    ['fixed', r['the address fixed: load'].resolved.ok === true && r['call after fixing the prelude address'].resolved === 'main'],
    ['the text is kept once fetched', r['the text is kept once fetched'].resolved.ok === true],
  ],
  'frame:prelude-address-then-call': (r) => [
    ['loads on the call', r['call after the address was fixed loads the remembered source'].resolved === 'main'],
  ],
  'check:results': (r) => [
    ['ok is null, errors have positions', r.ok.resolved === null && r['syntax line5'].resolved.line === 5 && r['syntax plain'].resolved.column > 0],
    ['a thrown error is a check error too', r['throw err3'].resolved.line === 3],
    ['a stack overflow in check: the message, and a position that is a line and a column', r['throw stack'].resolved.message === 'RangeError: Maximum call stack size exceeded' && r['throw stack'].resolved.line === '«positive»' && r['throw stack'].resolved.column === '«positive»'],
    ['no leftover', r['a check leaves no key: a call by its name'].rejected.kind === 'missing'],
    ['three at once', r['three checks at once'].map((x) => x.resolved === null).join() === 'false,true,false'],
  ],
  'check:page-like': (r) => [
    ['wrapped', r['wrapped good'].resolved === null && r['wrapped bad (the line is the text line)'].resolved.line === 1 && r['whole file with a syntax error on line 7'].resolved.line === 7],
  ],
  'concurrent:calls': (r) => [
    ['30 answers in order', r['30 calls at once on three keys'].length === 30 && r['30 calls at once on three keys'].every((x, i) => x.resolved !== undefined && (i % 5 === 0 ? typeof x.resolved === 'string' : x.resolved.i === i))],
    ['mixed', r['errors and results mixed'][0].rejected.kind === 'error' && r['errors and results mixed'][1].resolved === 1 && r['errors and results mixed'][2].rejected.kind === 'user' && r['errors and results mixed'][3].rejected.kind === 'missing' && r['errors and results mixed'][4].resolved === 'done'],
  ],
  'concurrent:loads-and-calls': (r) => [
    ['five', r['five loads'].every((x) => x.resolved.ok) && r['five calls'].map((x) => x.resolved).join() === 'main,second,main,second,main'],
    ['a call that comes while the first load runs loads the source again and replaces that load (as before)', r['calls started with the load still running'].map((x) => (x.resolved !== undefined ? x.resolved : x.rejected.message)).join() === '被新的加载取代,5,还没有加载 build.js'],
  ],
  'sandbox:frame': (r) => {
    const f = r['the frame'];
    return [
      ['sandbox is allow-scripts and nothing else', JSON.stringify(f.sandboxTokens) === '["allow-scripts"]' && f.sandboxValue === 'allow-scripts'],
      ['attributes', f.attributes.join('|') === 'sandbox=allow-scripts|referrerpolicy=no-referrer|aria-hidden=true|tabindex=-1|src=/buildbox.html|style=' + f.cssText],
      ['the parent cannot reach into the frame', f.contentDocumentNull && f.windowDocument === 'blocked SecurityError' && f.windowLocation === 'blocked SecurityError' && f.windowCookie === 'blocked SecurityError' && f.windowLocalStorage === 'blocked SecurityError'],
      ['its place', f.parentIsBody && f.box.join() === '0,0,1,1' && f.opacity === '0' && f.pointerEvents === 'none'],
    ];
  },
  'sandbox:worker': (r) => {
    const p = r['probe from build.js'].resolved;
    const gone = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts', 'Worker', 'SharedWorker', 'BroadcastChannel', 'indexedDB', 'caches', 'Request', 'Response', 'Headers', 'RTCPeerConnection', 'navigator', 'MessageChannel', 'FileReaderSync', 'WebAssembly', 'localStorage', 'sessionStorage', 'document', 'window', 'parent', 'top', 'opener', 'open', 'alert', 'cookieStore'];
    return [
      ['everything the prelude removes is gone', gone.every((n) => p['typeof ' + n] === 'undefined'), gone.filter((n) => p['typeof ' + n] !== 'undefined').join()],
      ['no probe got a result', Object.entries(p).filter(([k, v]) => String(v).startsWith('RESULT ')).length === 0, JSON.stringify(Object.entries(p).filter(([k, v]) => String(v).startsWith('RESULT ')))],
      ['eval is refused by the policy', p.eval.startsWith('blocked') && p['new Function'].startsWith('blocked')],
      ['an opaque origin in a blob worker', p.protocol === 'blob:' && p.origin === 'null'],
      ['no dynamic import of a module that would run', String(r['the import'].resolved).startsWith('blocked') && String(r['the import'].resolved).endsWith('|undefined')],
      ['nor of a data: one', String(r['the data: import'].resolved).startsWith('blocked') && String(r['the data: import'].resolved).endsWith('|undefined')],
    ];
  },
  'plugins:real-build-js': (r) => {
    const names = Object.keys(PLUGINS);
    return [
      ['every bundled build.js loads and checks clean', names.every((n) => has(r[n + ': load'], 'resolved', 'ok') === true && r[n + ': check'].resolved === null), names.join()],
      ['each declares build', names.every((n) => r[n + ': load'].resolved.fns.includes('build'))],
      ['an undeclared name is missing', names.every((n) => r[n + ': a name build.js does not declare'].rejected.kind === 'missing')],
    ];
  },
  'plugins:patched-copies': (r) => [
    ['tts loads, and without parse', r['tts loads'].resolved.ok === true && r['tts without parse loads'].resolved.ok === true && !r['tts without parse loads'].resolved.fns.includes('parse') && r['tts loads'].resolved.fns.includes('parse')],
    ['tts builds a request', r['tts build'].resolved !== undefined && Array.isArray(r['tts build keys']), JSON.stringify(r['tts build']).slice(0, 300)],
  ],
};
// labels that are not compared (a meant difference), with what each side must say instead
const INTENDED = {
  'call:forged-by-the-worker': (o, n) => {
    const a = o['~forged error with a number as message'], c = n['~forged error with a number as message'];
    return [
      ['both: the weird kind and the position pass through; the message is a number in the old one and text in the new one', a.kind === 'weird' && c.kind === 'weird' && a.messageType === 'number' && c.messageType === 'string' && a.line === 0 && c.line === 0],
    ];
  },
};

const category = (name) => name.split(':')[0];
const firstDiff = (a, b) => {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `\n  old ${a.slice(Math.max(0, i - 80), i + 160)}\n  new ${b.slice(Math.max(0, i - 80), i + 160)}`;
};

const b = await browser(CDP_PORT, { width: 900, height: 700 });
try {
  await b.send('Page.navigate', { url: `http://127.0.0.1:${HTTP_PORT}/` });
  await sleep(800);
  ok('page has the old BuildBox (the whole runners.js, loaded as a script) and the new module', await b.ev(`typeof window.BuildBox==='object'&&typeof window.BuildBoxNew==='object'&&typeof BuildBoxNew.createBuildBox==='function'&&typeof BuildBoxNew.getBuildBox==='function'`));
  await b.ev('BOOT.then(()=>OLD_SRC.length)');

  console.log('  the old BuildBox: static/runners.js loaded whole as a script (window.BuildBox); fresh instances from its build box part, cut out at run time');

  // the policy the check serves is the one of the panel and the one of the mock
  const mock = readFileSync(join(E2E, 'mock', 'mock.js'), 'utf8');
  ok('the CSP in src/web/assets.rs and in the mock are the same string', (/const BUILDBOX_CSP = "([^"]+)";/.exec(mock) || [])[1] === CSP);
  const hdr = await b.ev(`fetch('/buildbox.html').then((r) => ({ csp: r.headers.get('content-security-policy'), ct: r.headers.get('content-type'), rp: r.headers.get('referrer-policy'), nosniff: r.headers.get('x-content-type-options') }))`);
  ok('the frame page is served with the panel\'s headers', hdr.csp === CSP && hdr.rp === 'no-referrer' && hdr.nosniff === 'nosniff' && hdr.ct.startsWith('text/html'), JSON.stringify(hdr));
  ok('the CSP keeps the frame in its own sandbox with no allow-same-origin and no eval', CSP.startsWith('sandbox allow-scripts;') && !CSP.includes('allow-same-origin') && !CSP.includes('unsafe-eval'));

  // a cold browser can take over the frame's 1.5 s to start its first Worker, and the frame then says it has none: warm up first
  await b.ev(`(async () => { await BOOT; for (const w of ['old', 'new']) { for (let t = 0; t < 4; t++) { const bb = maker(w)(); await bb.load('w', 'function build(){return 1}'); await bb.call('w', 'build', []); if (bb.mode() === 'worker') break; bb._destroy('warm up again'); await sleepP(500); } } LIVE.splice(0).forEach((x) => x._destroy('warm up')); return true; })()`);

  // the scenarios
  const names = await b.ev('Object.keys(SCN)');
  const missingWant = names.filter((n) => !WANT[n]);
  ok('every scenario has an expectation', missingWant.length === 0, missingWant.join());
  for (const name of names) {
    const out = await b.ev(`runScenario(${JSON.stringify(name)})`);
    const o = out.old, n = out.new;
    ok(`${name}: the old and the new ran to the end`, o.threw === null && n.threw === null, `old: ${o.threw}\nnew: ${n.threw}`);
    if (o.threw !== null || n.threw !== null) continue;
    ok(`${name}: the same labels in the same order`, JSON.stringify(o.order) === JSON.stringify(n.order), JSON.stringify([o.order, n.order]).slice(0, 600));
    const labels = [...new Set([...o.order, ...n.order])].filter((l) => !l.startsWith('~'));
    let bad = 0;
    const lines = [];
    for (const l of labels) {
      if (o.rec[l] !== n.rec[l]) { bad++; if (lines.length < 4) lines.push(`  [${l}]${firstDiff(String(o.rec[l]), String(n.rec[l]))}`); }
    }
    note(`compared values (${category(name)})`, labels.length);
    ok(`${name}: ${labels.length} values equal`, bad === 0, `${bad} differ\n${lines.join('\n')}`);
    const rn = {}, ro = {};
    for (const l of n.order) rn[l] = J(n.rec[l]);
    for (const l of o.order) ro[l] = J(o.rec[l]);
    note('scenarios', 1);
    if (process.env.DUMP === name) console.log(JSON.stringify(rn, null, 1));
    // the expectation holds for both sides: the new one is what is ported, the old one proves the expectation is right
    for (const [side, rr] of [['old', ro], ['new', rn]]) {
      let list;
      try { list = WANT[name](rr); } catch (e) { list = [['the expectation could not be read: ' + e.message, false]]; }
      for (const [what, cond, extra] of list) { note('expectations', 1); ok(`${name} [${side}]: ${what}`, cond === true, extra !== undefined ? extra : JSON.stringify(rr).slice(0, 500)); }
    }
    if (INTENDED[name]) for (const [what, cond] of INTENDED[name](ro, rn)) { note('meant differences', 1); ok(`${name}: ${what}`, cond === true, JSON.stringify([ro, rn]).slice(0, 600)); }
  }

  // nothing was left behind
  ok('no frame is left in the page after the scenarios', await b.ev(`document.querySelectorAll('iframe').length`) === 0);
  ok('the frame page was fetched (it ran in real frames)', boxHits > 20, String(boxHits));
  note('frame documents served', boxHits);

  // the two sides at the same time with the shared instances: they keep their own frames
  const both = await b.ev(`(async () => {
    const o = window.BuildBox, n = BuildBoxNew.getBuildBox();
    await Promise.all([o.load('x', MAIN), n.load('x', MAIN_B)]);
    const [a, c] = await Promise.all([o.call('x', 'who', []), n.call('x', 'who', [])]);
    const same = o._frame() !== n._frame() && o._frame() && n._frame();
    o._destroy('end'); n._destroy('end');
    return { a, c, same: !!same };
  })()`);
  ok('old and new shared instances at once keep their frames and sources apart', both.a === 'main' && both.c === 'second' && both.same, JSON.stringify(both));

  // source scan: nothing in the new module runs plugin code or loosens the frame
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const tsFiles = readdirSync(SRC_DIR).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const src = tsFiles.map((f) => stripComments(readFileSync(join(SRC_DIR, f), 'utf8'))).join('\n');
  ok('source scan: no eval, new Function, innerHTML, srcdoc, allow-same-origin, any, ts-ignore', !/\beval\s*\(|new Function|innerHTML|outerHTML|srcdoc|allow-same-origin|allow-popups|allow-top-navigation|allow-forms|:\s*any\b|as any|@ts-ignore|@ts-expect-error/.test(src));
  ok('source scan: the sandbox attribute is exactly allow-scripts', /setAttribute\('sandbox', 'allow-scripts'\)/.test(src) && (src.match(/sandbox/g) || []).length === 1);
  const built = stripComments(readFileSync(NEW_JS, 'utf8'));
  ok('source scan of the build: the same', !/\beval\s*\(|new Function|innerHTML|srcdoc|allow-same-origin/.test(built) && /setAttribute\(["']sandbox["'], ["']allow-scripts["']\)/.test(built));
  ok('the old one has the same sandbox attribute (the harness reads what it should)', /setAttribute\('sandbox', 'allow-scripts'\)/.test(OLD_SRC));

  ok('no page errors', b.errors.length === 0, b.errors.join('\n').slice(0, 1500));
  await b.shot(join(OUT, 'buildbox_page.png'));
} finally {
  b.close();
  server.close();
}
for (const [k, v] of Object.entries(report)) console.log(`  ${k}: ${v}`);
console.log(fail ? `FAILED ${fail}, passed ${pass}` : `ALL PASS (${pass}/${pass + fail})`);
process.exit(fail ? 1 : 0);
