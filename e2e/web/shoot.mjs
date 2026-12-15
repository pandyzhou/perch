// Not a check: photograph one page of the panel, the old front end (static/) or the new one (web/dist),
// with the same command. Run it through run_check.sh, which starts the mock:
//   bash run_check.sh web/shoot.mjs <out.png> <hash> [options]
//   MOCK_WEB_DIST=../web/dist bash run_check.sh web/shoot.mjs out/new.png config --theme dark
// <hash> is the page's address without "#": dashboard, config, create/plugins, create/moss-image ...
//   --theme light|dark   the theme (default light)
//   --width N            the window's width (default 1280); --height N its height (default 900)
//   --full [true|false]  the whole page (default true), or only the window's part of it
//   --wait <selector>    wait until this element is there (and not hidden) before photographing
//   --eval <expression>  run in the page before the photograph (it may return a promise): to open a state
//   --hide <sel,sel,..>  set these elements to visibility:hidden (what differs on each run)
//   --logged-out         the login form: every /api/ request answers 401 (the mock has no login)
// MOCK_NOW (the mock's own clock, see mock/mock.js) is also the page's: Date.now() and new Date() stay at that moment.
// compare.sh does the old and the new one and compares them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { browser, sleep, BASE } from '../cdplib.mjs';

const argv = process.argv.slice(2);
const pos = [];
const opt = { theme: 'light', width: 1280, height: 900, full: true, wait: null, eval: null, hide: null, loggedOut: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--theme') opt.theme = argv[++i];
  else if (a === '--width') opt.width = Number(argv[++i]);
  else if (a === '--height') opt.height = Number(argv[++i]);
  else if (a === '--full') { opt.full = argv[i + 1] === 'false' ? (i++, false) : (argv[i + 1] === 'true' && i++, true); }
  else if (a === '--wait') opt.wait = argv[++i];
  else if (a === '--eval') opt.eval = argv[++i];
  else if (a === '--hide') opt.hide = argv[++i];
  else if (a === '--logged-out') opt.loggedOut = true;
  else if (a.startsWith('--')) { console.error(`shoot: unknown option ${a}`); process.exit(2); }
  else pos.push(a);
}
const [file, hashArg = ''] = pos;
if (!file || !['light', 'dark'].includes(opt.theme) || !(opt.width > 0) || !(opt.height > 0)) {
  console.error('usage: bash run_check.sh web/shoot.mjs <out.png> <hash> [--theme light|dark] [--width N] [--height N] [--full [true|false]] [--wait sel] [--eval expr] [--hide sel,..] [--logged-out]');
  process.exit(2);
}
// the old front end takes "create/plugins" as a plugin's page: its own address for the two fixed sub-pages is the short one
const hash = hashArg.replace(/^#/, '').replace(/^create\/(library|plugins)$/, '$1');
const tab = /^(library|plugins)$|^create(\/|$)/.test(hash) ? 'create' : hash.split('/')[0] || 'dashboard';
mkdirSync(dirname(file), { recursive: true });

// one raster thread and no partial raster: the edges of rotated shapes were drawn two ways from run to run
const b = await browser(0, { width: opt.width, height: opt.height, dpr: 1, extraArgs: ['--num-raster-threads=1', '--disable-partial-raster'] });
const { send, ev } = b;
const fail = (msg) => { console.error(`shoot: ${msg}`); b.close(); process.exit(1); };
const until = async (expr, ms = 30000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(expr); } catch { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(100);
  }
};

const now = process.env.MOCK_NOW ? Number(process.env.MOCK_NOW) : null;
// Date stays at the mock's moment; timers are untouched (no virtual time), so the page runs as usual
const freeze = now === null ? '' : `(() => {
  const Real = Date, NOW = ${now};
  function FakeDate(...a) { if (!new.target) return new Real(NOW).toString(); return a.length ? new Real(...a) : new Real(NOW); }
  FakeDate.prototype = Real.prototype;
  FakeDate.now = () => NOW;
  FakeDate.parse = Real.parse;
  FakeDate.UTC = Real.UTC;
  window.Date = FakeDate;
})();`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: `${freeze}
try { localStorage.setItem('cg-theme', ${JSON.stringify(opt.theme)}); sessionStorage.removeItem('colab-create-sub'); } catch (e) {}
${opt.loggedOut ? `(() => { const orig = window.fetch.bind(window); window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; return url.startsWith('/api/') ? Promise.resolve(new Response('{"error":"x"}', { status: 401 })) : orig(input, init); }; })();` : ''}` });
await send('Page.navigate', { url: `${BASE}/${hash ? `#${hash}` : ''}` });

if (opt.loggedOut) {
  if (!(await until(`!!document.getElementById('login-form') && !document.getElementById('login-view').classList.contains('hidden')`))) fail('the login form did not show');
} else {
  // old: state (static/app.js); new: window.__cg (web/src/main.tsx)
  const ready = `(() => {
    const app = document.getElementById('app-view');
    if (!app || app.classList.contains('hidden') || !document.querySelector('.tabs button')) return false;
    const sec = document.getElementById('tab-${tab}');
    if (!sec || sec.classList.contains('hidden') || getComputedStyle(sec).display === 'none') return false;
    if (window.__cg) { const s = window.__cg.store.getState(); return s.stream === 'open' && !!s.accounts && !!s.plugins && !!s.machines && !!s.meta; }
    return typeof state !== 'undefined' && !!state.plugins && !!state.machines && !!state.loaded && state.loaded.status && state.loaded.usage && state.loaded.probe && state.loaded.logs && !!document.getElementById('cli-version').textContent;
  })()`;
  if (!(await until(ready))) fail(`the page did not get ready on #${hash} (the ${tab} tab did not show, or its data did not come)`);
}
if (opt.wait && !(await until(`(() => { const e = document.querySelector(${JSON.stringify(opt.wait)}); return !!e && e.getClientRects().length > 0; })()`))) fail(`--wait ${opt.wait}: never showed`);
if (opt.eval) {
  try { await ev(opt.eval); } catch (e) { fail(`--eval failed: ${e.message}`); }
  await sleep(300);
}
// fonts, pictures, a moment to settle
await ev(`document.fonts.ready.then(() => true)`);
await until(`Array.from(document.images).every((i) => i.complete)`, 15000);
await sleep(800);
if (opt.hide) await ev(`document.querySelectorAll(${JSON.stringify(opt.hide)}).forEach((e) => { e.style.visibility = 'hidden'; }); true`);
// no focus ring, no hover: focus out of the fields, the pointer in a corner
await ev(`document.activeElement && document.activeElement.blur && document.activeElement.blur(); window.scrollTo(0, 0); true`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: opt.width - 1, y: opt.height - 1 });
await sleep(200);
if (opt.full) await b.fullShot(file); else await b.shot(file);
const version = await ev(`window.__cg ? 'new (web/dist)' : 'old (static/)'`);
console.log(`shot ${file}: ${version}, #${hash || '(none)'}, ${opt.theme}, ${opt.width}x${opt.height}${opt.full ? ' full page' : ''}${now === null ? '' : `, clock ${new Date(now).toISOString()}`}`);
if (b.errors.length) console.log(`page errors: ${b.errors.join(' | ').slice(0, 300)}`);
await b.close();
process.exit(0);
