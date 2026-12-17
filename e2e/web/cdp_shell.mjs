// The shell of the React front end (web/): login form, top bar, the eight tabs and their hashes, the theme,
// logout, the event stream and the store behind it. It runs against the mock with the built front end:
//   cd e2e && MOCK_WEB_DIST=../web/dist bash run_check.sh web/cdp_shell.mjs out/web-shell
// The mock has no login: a stand-in for fetch (below) answers 401 to /api/* while the "logged out" flag is
// set in sessionStorage, and takes /api/login and /api/logout, so the form can be tried.
// usage: node web/cdp_shell.mjs <out-dir>   (run_check.sh gives the mock and MOCK_PORT)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from '../cdplib.mjs';

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await browser(0, { width: 1280, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 400)); };
const until = async (expr, ms = 15000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(expr); } catch { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};

// the stand-in: logged out while sessionStorage 'cg-out' is "1"; the login fails while 'cg-bad' is "1"
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
  const orig = window.fetch.bind(window);
  const reply = (status, body) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === '/api/login') {
      if (sessionStorage.getItem('cg-bad') === '1') return reply(401, { error: '用户名或密码错误' });
      sessionStorage.setItem('cg-out', '0');
      return reply(200, { ok: true });
    }
    if (url === '/api/logout') { sessionStorage.setItem('cg-out', '1'); return reply(200, { ok: true }); }
    if (sessionStorage.getItem('cg-out') === '1' && url.startsWith('/api/')) return reply(401, { error: '未登录' });
    return orig(input, init);
  };
  // the light theme, once (a reload must keep what the page's switch stored)
  try { if (!sessionStorage.getItem('cg-init')) { sessionStorage.setItem('cg-init', '1'); localStorage.setItem('cg-theme', 'light'); } } catch (e) {}
})()` });

const visible = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`);
const open = async (hash = '') => {
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${BASE}/${hash}` });
  await sleep(300);
};
const appReady = `!!window.__cg && window.__cg.store.getState().auth === 'app' && !!document.querySelector('nav.tabs button[data-tab]') && document.getElementById('app-view') && !document.getElementById('app-view').classList.contains('hidden')`;
const setFlag = (k, v) => ev(`sessionStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)}); true`);
const fill = (name, value) => ev(`(() => { const i = document.querySelector('#login-form [name=${name}]'); i.value = ${JSON.stringify(value)}; return true; })()`);

// ---------- the login form ----------
await open('');
await until(appReady);
await setFlag('cg-out', '1');
await setFlag('cg-bad', '1');
await send('Page.reload');
await until(`!!document.getElementById('login-form')`);
await sleep(300);
check('logged out: the login form shows, the panel does not', (await visible('#login-view')) && (await visible('#login-form')) && !(await visible('#app-view')));
check('the form: title, two fields, the button', await ev(`(() => { const f = document.getElementById('login-form'); return f.querySelector('h1').textContent === 'Perch' && f.querySelector('[name=username]').required && f.querySelector('[name=password]').type === 'password' && f.querySelector('button[type=submit]').textContent === '登录' && f.textContent.includes('用户名') && f.textContent.includes('密码'); })()`));
check('the login view has a theme switch', (await ev(`document.querySelectorAll('#login-view .theme-toggle').length`)) === 1);
check('no error text at first', (await ev(`document.getElementById('login-error').textContent`)) === '');
check('the store says login', (await ev(`window.__cg.store.getState().auth`)) === 'login');
await ev(`document.documentElement.setAttribute('data-theme', 'light'); true`);
await b.shot(join(out, 'login-light.png'));
// refused
await fill('username', 'admin');
await fill('password', 'wrong');
await ev(`document.getElementById('login-form').requestSubmit(); true`);
await until(`document.getElementById('login-error').textContent !== ''`);
check('a refused login shows the panel\'s message', (await ev(`document.getElementById('login-error').textContent`)) === '用户名或密码错误');
check('still the form', await visible('#login-form'));
// accepted
await setFlag('cg-bad', '0');
await ev(`document.getElementById('login-form').requestSubmit(); true`);
check('a login enters the panel', await until(appReady));
check('the form is gone and the 状态 page shows', !(await visible('#login-view')) && (await visible('#tab-dashboard')));

// ---------- the top bar ----------
await until(`window.__cg.store.getState().meta !== null && document.getElementById('cli-version').textContent !== ''`);
const cli = await ev(`document.getElementById('cli-version').textContent`);
check('the top bar shows the CLI version', /^· colab /.test(cli) && cli.includes('0.8.1'), cli);
check('logo, brand, save-state, theme switch and logout are in the bar', await ev(`(() => { const t = document.querySelector('header.topbar'); return !!t && t.querySelector('.logo').textContent === 'Perch' && !!t.querySelector('img.logo-light') && t.querySelector('img.logo-light').src.includes('perch-icon') && !!t.querySelector('img.logo-dark') && !!t.querySelector('#save-state') && !!t.querySelector('.theme-toggle') && t.querySelector('#btn-logout').textContent === '退出登录'; })()`));
check('a zigzag under the bar', await visible('.cg-zigzag'));
check('the background shapes are there', (await ev(`document.querySelectorAll('.bg-shapes i').length`)) === 5);
await ev(`window.__cg.store.setState({ saveState: { kind: 'ok', text: '已保存' } }); true`);
check('the autosave note shows in the bar', (await ev(`document.getElementById('save-state').textContent`)) === '已保存' && (await ev(`document.getElementById('save-state').classList.contains('ok')`)));
await ev(`window.__cg.store.setState({ saveState: null }); true`);
check('and goes away', !(await visible('#save-state')));

// ---------- the tabs ----------
const tabs = await ev(`Array.from(document.querySelectorAll('nav.tabs button[data-tab]')).map((b) => [b.dataset.tab, b.textContent])`);
check('eight tabs, in the old order and words', JSON.stringify(tabs) === JSON.stringify([['dashboard', '状态'], ['create', '创作'], ['terminal', '终端'], ['config', '抢机'], ['credentials', '账号'], ['mcp', 'MCP'], ['api', 'API'], ['settings', '设置']]), JSON.stringify(tabs));
for (const [id, label] of tabs) {
  await ev(`document.querySelector('nav.tabs button[data-tab="${id}"]').click(); true`);
  await sleep(120);
  const st = await ev(`(() => ({ hash: location.hash, active: Array.from(document.querySelectorAll('nav.tabs button.active')).map((b) => b.dataset.tab), shown: Array.from(document.querySelectorAll('main > section')).filter((s) => getComputedStyle(s).display !== 'none').map((s) => s.id) }))()`);
  check(`click ${label}: the hash, the one active tab, the one section`,
    st.active.length === 1 && st.active[0] === id && st.shown.length === 1 && st.shown[0] === `tab-${id}` && /^#/.test(st.hash) && (id === 'create' ? st.hash.startsWith('#create') || st.hash === '#plugins' || st.hash === '#library' : st.hash === `#${id}`),
    JSON.stringify(st));
}
// every tab is a real page now (their own checks look at each one); none of them says it has not moved over
check('no page says it has not moved over', await ev(`Array.from(document.querySelectorAll('main > section')).every((s) => !s.textContent.includes('这一页还没有迁移'))`));
check('终端, 抢机, 账号, MCP and API are the real pages', await ev(`!document.getElementById('tab-terminal').textContent.includes('这一页还没有迁移') && !!document.getElementById('btn-term-run') && !document.getElementById('tab-config').textContent.includes('这一页还没有迁移') && !!document.getElementById('btn-add-cand') && !document.getElementById('tab-credentials').textContent.includes('这一页还没有迁移') && !!document.getElementById('btn-save-mode') && !document.getElementById('tab-mcp').textContent.includes('这一页还没有迁移') && !document.getElementById('tab-api').textContent.includes('这一页还没有迁移') && document.querySelector('#tab-mcp h2')?.textContent === '客户端配置' && !!document.getElementById('api-new')`));
check('设置 is the real page (生成结果 and 扩写提示词)', await ev(`!document.getElementById('tab-settings').textContent.includes('这一页还没有迁移') && !!document.getElementById('set-auto-keep') && !!document.getElementById('exp-kind') && !!document.getElementById('btn-exp-save')`));
check('状态 is the real page (the accounts, the held machines and 机器监控 with its 历史趋势 button)', await ev(`!!document.getElementById('acct-list') && !!document.getElementById('held-list') && !document.getElementById('tab-dashboard').textContent.includes('这一页还没有迁移') && !!document.querySelector('#tab-dashboard [data-part=monitor-card]') && !!document.getElementById('mon-state') && !!document.getElementById('btn-mon-trend') && !document.querySelector('#tab-dashboard [data-part=monitor-card]').textContent.includes('还没有迁移')`));

// ---------- 创作 and its sub-pages ----------
await open('#create/plugins');
await until(`${appReady} && !!window.__cg.store.getState().plugins`);
await sleep(300);
const sub = await ev(`(() => ({ hash: location.hash, entries: Array.from(document.querySelectorAll('#create-sub [data-sub]')).map((b) => b.dataset.sub), sel: Array.from(document.querySelectorAll('#create-sub [aria-selected=true]')).map((b) => b.dataset.sub), pane: !!document.getElementById('create-pane-plugins') }))()`);
check('#create/plugins opens 创作 on the 插件 page (the hash becomes #plugins)', sub.sel.length === 1 && sub.sel[0] === 'plugins' && sub.pane && sub.hash === '#plugins' && (await visible('#tab-create')), JSON.stringify(sub));
check('the 插件 page is the real page (machines, installed plugins, tokens), not a placeholder', await ev(`!document.getElementById('create-pane-plugins').textContent.includes('这一页还没有迁移') && !!document.getElementById('pm-list') && !!document.getElementById('pl-list') && !!document.getElementById('btn-pt-save')`));
check('the sub-pages: the plugins, then 素材库 and 插件', sub.entries.length >= 3 && sub.entries.at(-2) === 'library' && sub.entries.at(-1) === 'plugins' && sub.entries.slice(0, -2).every((e) => e.startsWith('create/')), JSON.stringify(sub.entries));
await ev(`document.querySelector('#create-sub [data-sub=library]').click(); true`);
await sleep(150);
check('素材库 holds the route, its pane is shown and the real page is in it', (await ev(`location.hash`)) === '#library' && (await visible('#create-pane-library')) && (await ev(`!!document.querySelector('#create-pane-library #lib-grid')`)));
const first = sub.entries[0];
await ev(`document.querySelector('#create-sub [data-sub="${first}"]').click(); true`);
await sleep(150);
check('a plugin\'s page: its address and its page', (await ev(`location.hash`)) === `#${first}` && (await visible('#create-pane-page')));
await ev(`document.querySelector('nav.tabs button[data-tab=config]').click(); true`);
await sleep(100);
await ev(`document.querySelector('nav.tabs button[data-tab=create]').click(); true`);
await sleep(150);
check('back to 创作: the sub-page shown last', (await ev(`location.hash`)) === `#${first}`);

// ---------- addresses ----------
await open('#config');
await until(appReady);
await sleep(200);
check('/#config opens 抢机', (await visible('#tab-config')) && !(await visible('#tab-dashboard')) && (await ev(`document.querySelector('nav.tabs button.active').dataset.tab`)) === 'config');
await ev(`location.hash = '#mcp'; true`);
await sleep(200);
check('an edited address is followed', (await visible('#tab-mcp')) && !(await visible('#tab-config')));
await ev(`location.hash = '#nonsense'; true`);
await sleep(200);
check('an unknown address changes nothing', await visible('#tab-mcp'));
await open('#nonsense');
await until(appReady);
check('an unknown address on opening shows 状态', await visible('#tab-dashboard'));

// ---------- the store and the event stream ----------
await open('');
await until(`${appReady} && window.__cg.store.getState().stream === 'open' && window.__cg.store.getState().accounts !== null && window.__cg.store.getState().plugins !== null`);
const st = await ev(`(() => { const s = window.__cg.store.getState(); return { stream: s.stream, accounts: (s.accounts || []).map((a) => a.id), current: s.current, statuses: Object.keys(s.statuses), usage: Object.keys(s.usage), settings: !!s.settings, boot: s.boot, plugins: !!s.plugins, machines: Array.isArray(s.machines), user: s.user }; })()`);
check('the stream is open and the store has the accounts', st.stream === 'open' && st.accounts.length >= 1 && st.current === st.accounts[0], JSON.stringify(st));
check('status, usage, settings (hello), plugins and machines are in the store', st.statuses.length >= 1 && st.usage.length >= 1 && st.settings && st.boot === 'mockboot' && st.plugins && st.machines, JSON.stringify(st));
check('the user of /api/me is known', st.user === 'admin', JSON.stringify(st));
await fetch(`${BASE}/mock/push?event=usage&data=${encodeURIComponent(JSON.stringify({ account: 'default', usage: { probe: 7 } }))}`);
check('a usage event updates the store', await until(`(window.__cg.store.getState().usage.default || {}).probe === 7`, 5000));
await fetch(`${BASE}/mock/push?event=status&data=${encodeURIComponent(JSON.stringify({ account: 'default', status: { phase: 'idle', grabbing: 0, machines: [] } }))}`);
check('a status event updates the store', await until(`window.__cg.store.getState().statuses.default.phase === 'idle'`, 5000));
await fetch(`${BASE}/mock/settings?auto_keep=0`);
check('a settings event updates the store', await until(`window.__cg.store.getState().settings.auto_keep === false`, 5000));
check('the router is on window.__cg', await ev(`window.__cg.router.getRoute().tab === 'dashboard' && window.__cg.router.parseHash('#create/tts').sub === 'create/tts'`));

// ---------- the theme ----------
const theme = () => ev(`({ attr: document.documentElement.getAttribute('data-theme'), stored: localStorage.getItem('cg-theme'), pressed: Array.from(document.querySelectorAll('.theme-toggle')).map((b) => b.getAttribute('aria-pressed')) })`);
let t = await theme();
check('light at first', t.attr === null && t.pressed.every((p) => p === 'false'), JSON.stringify(t));
await shot(join(out, 'shell-light.png'));
await ev(`document.querySelector('header .theme-toggle').click(); true`);
await sleep(200);
t = await theme();
check('the switch sets data-theme and cg-theme', t.attr === 'dark' && t.stored === 'dark' && t.pressed.every((p) => p === 'true'), JSON.stringify(t));
const bg = await ev(`getComputedStyle(document.body).backgroundColor`);
check('and the colours follow (the page ground is the night one)', bg === 'rgb(22, 20, 28)', bg);
await shot(join(out, 'shell-dark.png'));
await send('Page.reload');
await until(appReady);
t = await theme();
check('a reload keeps the dark theme (the switch is pressed)', t.attr === 'dark' && t.stored === 'dark' && t.pressed.every((p) => p === 'true'), JSON.stringify(t));
await ev(`document.querySelector('header .theme-toggle').click(); true`);
await sleep(150);
t = await theme();
check('the switch back to light', t.attr === null && t.stored === 'light' && t.pressed.every((p) => p === 'false'), JSON.stringify(t));

// ---------- logout ----------
await ev(`document.getElementById('btn-logout').click(); true`);
check('退出登录 returns to the login form', await until(`!document.getElementById('login-view').classList.contains('hidden') && !!document.getElementById('login-form')`));
check('the panel is hidden and the stream closed', !(await visible('#app-view')) && (await ev(`window.__cg.store.getState().stream`)) === 'idle');

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) if (r[0] === 'FAIL') console.log('FAIL -', r[1], String(r[2]).slice(0, 400));
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'FAIL', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(results.every((r) => r[0] === 'PASS') ? 0 : 1);
