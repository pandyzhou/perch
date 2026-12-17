// The page against the real panel. The browser checks of e2e/ run the React front end against a mock of the
// panel; this opens it in a browser against the release binary (a fresh data folder, the stand-in Colab CLI),
// logs in through the form, visits every tab and every page of 创作 that exists without a machine, and then
// says whether the page threw, whether the panel answered every request the page made, and whether the
// event stream opened. It finds what a mock cannot: an address the panel does not have, an answer of another
// shape, a file that is not served.
// usage: node tests/smoke/page.mjs <the colab-grabber binary>      (Node 24 and Chrome; e2e/node_modules is not read)
//        node tests/smoke/page.mjs --base <url|mock> --user <name> --password <password>
//          a panel that already runs ("mock": the mock of e2e/, at the port MOCK_PORT of run_check.sh)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE as MOCK_BASE, browser } from '../../e2e/cdplib.mjs';
import { untilFn } from '../../e2e/web/checklib.mjs';
import { PASS, check, finish, startPanel } from './lib.mjs';

const PORT = 18183;
const WAIT = 15000;

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };
const external = opt('base');
const user = external ? opt('user') : 'admin';
const password = external ? opt('password') : PASS;
if (external && (!user || !password)) { console.error('--base needs --user and --password'); process.exit(2); }

// Answers of 400 or more the panel gives on purpose after the login: [ "METHOD path" pattern, status, reason ].
// Nothing the page asks for on a panel without a machine is known to be refused, so none yet; add one only
// with the handler in src/web/ that says so. (Before the login the 401 of GET /api/me is expected, and is
// left out by time: only requests that start after the login answer count.)
const EXPECTED = [
  // The MiSans style sheet and its chunks are fetched when the image is built (the fonts stage of the
  // Dockerfile); the checkout this job runs the binary from holds only the u_DIN font, so these answer 404.
  // /fonts/uDIN1451Mittelschrift.ttf is in the repository and is not listed: it must answer 200.
  [/^GET \/fonts\/(misans\.css|MiSans-[^/]*\.woff2)$/, 404, 'fetched at image build, not in the checkout'],
];

// Recorded in the page from its first moment: every fetch (method, path, status), every file that failed to
// load, and the time of the login's answer, so that the requests before it can be told apart.
const RECORDER = `
  window.__net = [];
  window.__loggedAt = null;
  try { performance.setResourceTimingBufferSize(5000); } catch (e) {}
  const __f = window.fetch;
  window.fetch = async (u, o) => {
    const url = new URL(String(u instanceof Request ? u.url : u), location.href);
    const rec = { method: String((o && o.method) || (u instanceof Request && u.method) || 'GET').toUpperCase(), origin: url.origin, path: url.pathname, t: performance.now(), status: 0, failed: '' };
    window.__net.push(rec);
    try {
      const r = await __f(u, o);
      rec.status = r.status;
      if (rec.method === 'POST' && rec.path === '/api/login' && r.ok) window.__loggedAt = performance.now();
      return r;
    } catch (e) {
      rec.failed = e && e.name === 'AbortError' ? '' : String(e);
      throw e;
    }
  };
  window.addEventListener('error', (e) => {
    const t = e.target;
    const src = t && t !== window && (t.src || t.href);
    if (src) { const u = new URL(src, location.href); window.__net.push({ method: 'GET', origin: u.origin, path: u.pathname, t: performance.now(), status: 0, failed: 'did not load' }); }
  }, true);
`;

const TABS = [
  // [tab, element that is always in its section]
  ['dashboard', '#acct-list'], ['create', '#create-sub'], ['terminal', '#term-target'], ['config', '#grab-accounts'],
  ['credentials', '#btn-oauth-start'], ['mcp', '#mcp-snip-cc'], ['api', '#api-base'], ['settings', '#set-auto-keep'],
];
const q = JSON.stringify;

let dataDir = '';
let panel = null;
let b = null;
try {
  let base;
  if (external) {
    base = external === 'mock' ? MOCK_BASE : external.replace(/\/+$/, '');
  } else {
    dataDir = mkdtempSync(join(tmpdir(), 'cg-smoke-page-'));
    panel = await startPanel(dataDir, PORT);
    base = panel.base;
  }
  b = await browser(0);
  const { send, ev } = b;
  const until = untilFn(ev);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER });

  // ------------------------------------------------ the login
  await send('Page.navigate', { url: `${base}/` });
  const form = await until(`!!document.getElementById('login-form') && !document.getElementById('login-view').classList.contains('hidden')`, WAIT);
  check('the page opens at / and shows the login form (nobody is logged in)', form,
    `login-view: ${await ev(`document.getElementById('login-view')?.className ?? 'missing'`).catch(() => '?')}; app-view: ${await ev(`document.getElementById('app-view')?.className ?? 'missing'`).catch(() => '?')}`);

  if (form) {
    await ev(`(() => {
      const set = (name, value) => { const i = document.querySelector('#login-form input[name="' + name + '"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, value); i.dispatchEvent(new Event('input', { bubbles: true })); };
      set('username', ${q(user)});
      set('password', ${q(password)});
      document.getElementById('login-form').requestSubmit();
      return true;
    })()`);
  }
  const topbar = await until(`!document.getElementById('login-form') && !!document.querySelector('[data-part=tabs] button[data-tab]') && !document.getElementById('app-view').classList.contains('hidden')`, WAIT);
  const seen = await ev(`({ error: document.getElementById('login-error')?.textContent ?? null, tabs: document.querySelectorAll('[data-part=tabs] button[data-tab]').length, auth: window.__cg?.store.getState().auth })`).catch(() => null);
  check('after the form is sent: the top bar and the eight tabs are there, the login form is gone',
    topbar && seen && seen.tabs === 8, JSON.stringify(seen));

  // ------------------------------------------------ the walk
  const tabShown = (tab) => `(() => { const s = document.getElementById('tab-${tab}'); const t = document.querySelector('[data-part=tabs] button[data-tab=${tab}]');
    return !!s && !!t && !s.classList.contains('hidden') && getComputedStyle(s).display !== 'none' && t.classList.contains('active'); })()`;
  for (const [tab, main] of TABS) {
    await ev(`document.querySelector('[data-part=tabs] button[data-tab=${tab}]')?.click(); true`).catch(() => false);
    const ok = await until(`${tabShown(tab)} && !!document.querySelector(${q(`#tab-${tab} ${main}`)})`, WAIT);
    check(`tab ${tab}: its section is shown and holds ${main}`, ok, `${await ev(tabShown(tab)).catch(() => '?')} shown; ${main} ${await ev(`!!document.querySelector(${q(`#tab-${tab} ${main}`)})`).catch(() => '?')}`);
  }

  // 创作: the pages every panel has, then a page for each plugin the panel offers
  await ev(`document.querySelector('[data-part=tabs] button[data-tab=create]').click(); true`);
  const loaded = await until(`window.__cg.store.getState().plugins !== null`, WAIT);
  const listed = await ev(`(window.__cg.store.getState().plugins?.plugins ?? []).map((p) => p.id + (p.enabled ? '' : ' (off)'))`).catch(() => []);
  const subShown = (sub, inner) => `(() => { const t = document.getElementById('tab-create'); const btn = document.querySelector('#create-sub button[data-sub=${q(sub)}]');
    return !!t && !t.classList.contains('hidden') && !!btn && btn.getAttribute('aria-selected') === 'true' && (${inner}); })()`;
  const goSub = async (sub, label, inner) => {
    await ev(`document.querySelector('#create-sub button[data-sub=${q(sub)}]')?.click(); true`).catch(() => false);
    const ok = await until(subShown(sub, inner), WAIT);
    check(`创作 › ${label}: the page is shown and holds its main element`, ok, `button ${await ev(`document.querySelector('#create-sub button[data-sub=${q(sub)}]')?.getAttribute('aria-selected') ?? 'missing'`).catch(() => '?')}`);
  };
  await goSub('plugins', '插件', `!!document.querySelector('#create-pane-plugins')`);
  await goSub('library', '素材库', `!!document.querySelector('#create-pane-library #lib-card')`);
  check('the panel lists plugins (GET /api/plugins reached the page)', loaded && listed.length > 0, JSON.stringify(listed));
  const offered = await ev(`Array.from(document.querySelectorAll('#create-sub button[data-sub^="create/"]')).map((x) => x.dataset.sub)`);
  for (const sub of offered) {
    const id = sub.slice(7);
    // a chat page is the one with a message area; a generated page and the note of a plugin without a page are one element each
    const page = `document.querySelector('#create-pane-page [data-part=page][data-plugin=${q(id)}]')`;
    const inner = `(() => { const p = ${page}; return !!p && !p.hidden && (!p.classList.contains('chat-page') || !!p.querySelector('[data-part=main]')); })()`;
    const kind = await ev(`window.__cg.store.getState().plugins.plugins.find((p) => p.id === ${q(id)})?.kind ?? '?'`).catch(() => '?');
    await goSub(sub, `${id} (${kind}${kind === 'chat' ? ', the chat page' : ''})`, inner);
  }
  if (!offered.length) check('no plugin is enabled: nothing to open besides 插件 and 素材库', true);

  // ------------------------------------------------ over the whole visit
  const exceptions = b.errors.slice();
  check('no error in the page: nothing thrown and not caught, no console.error', exceptions.length === 0, exceptions.map((e) => String(e).slice(0, 300)).join('\n     '));

  const net = await ev(`(() => {
    const own = location.origin;
    const rows = window.__net.filter((r) => r.origin === own).map((r) => ({ method: r.method, path: r.path, t: r.t, status: r.status, failed: r.failed }));
    // scripts, style sheets, fonts, the page itself: not fetches, so from the timing entries
    for (const e of performance.getEntriesByType('resource')) {
      if (e.initiatorType === 'fetch' || !e.name.startsWith(own)) continue;
      rows.push({ method: 'GET', path: new URL(e.name).pathname, t: e.startTime, status: e.responseStatus, failed: e.responseStatus === 0 ? 'no answer' : '' });
    }
    const nav = performance.getEntriesByType('navigation')[0];
    if (nav) rows.push({ method: 'GET', path: new URL(nav.name).pathname, t: 0, status: nav.responseStatus, failed: nav.responseStatus === 0 ? 'no answer' : '' });
    return { rows, from: window.__loggedAt ?? 0 };
  })()`);
  const after = net.rows.filter((r) => r.t >= net.from || r.t === 0);
  const wrong = after.filter((r) => (r.failed || r.status >= 400)
    // a file that did not load (error listener) carries no status: the pattern alone covers it
    && !EXPECTED.some(([re, status]) => re.test(`${r.method} ${r.path}`) && (status === r.status || (r.status === 0 && r.failed))));
  const lines = Array.from(new Set(wrong.map((r) => `${r.method} ${r.path} → ${r.failed ? `failed (${r.failed})` : r.status}`)));
  check(`the panel answered every request of the page after the login (${after.length} requests of its own origin)`, wrong.length === 0, lines.join('\n     '));

  const stream = await until(`window.__cg.store.getState().stream === 'open'`, WAIT);
  check('the event stream is open: /api/events sent its first event', stream, `stream: ${await ev(`window.__cg.store.getState().stream`).catch(() => '?')}`);

  await ev(`document.querySelector('[data-part=tabs] button[data-tab=mcp]').click(); true`);
  const hasToken = `/cgm_[A-Za-z0-9]{40}/.test(document.body.innerHTML)`;
  const shown = await until(hasToken, WAIT);
  await ev(`document.getElementById('btn-logout').click(); true`);
  check('logging out from MCP clears the token from the page',
    shown && await until(`!!document.getElementById('login-form') && !${hasToken}`, WAIT));
} catch (e) {
  check('the script ran to its end', false, e && e.stack ? e.stack : String(e));
} finally {
  if (b) b.close();
  if (panel) await panel.stop();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}
finish();
