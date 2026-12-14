// The real panel, started from the release binary with a stand-in for the Colab CLI (tests/smoke/colab):
// it starts on an empty data folder, serves its page, lets nobody in without the login (every route the
// source declares is tried), answers every GET of its API without an error, keeps its settings over a
// restart, and reads the files an older version left in the data folder (data-2026-12-12).
// usage: node tests/smoke/smoke.mjs <the colab-grabber binary>      (Node 22+, no packages)
import { cpSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HERE, REPO, call, check, finish, login, sleep, startPanel } from './lib.mjs';

// ---------------------------------------------------------------- the routes the source declares
/** Every path of a `.route("…", …)` in the panel's source, with sample values for its parameters. */
function declaredRoutes() {
  const paths = new Set();
  for (const file of ['src/web.rs', 'src/chat.rs', 'src/openai.rs']) {
    const src = readFileSync(join(REPO, file), 'utf8');
    for (const m of src.matchAll(/\.route\(\s*"([^"]+)"/g)) paths.add(m[1]);
  }
  const sample = (path) => path
    .replace(/^\/api\/plugins\/:id/, '/api/plugins/moss-image')
    .replace(/^\/api\/plugins\/builtin\/:id/, '/api/plugins/builtin/moss-image')
    .replace(/^\/api\/accounts\/:id/, '/api/accounts/default')
    .replace(/\*rest$/, 'default/none/moss-image/x')
    .replace(/:[A-Za-z0-9_]+/g, 'none');
  return Array.from(paths).sort().map((path) => ({ path, url: sample(path) }));
}

// Who answers without the panel's login, and why. Everything else the source declares must say 401.
const OPEN = [
  // the page and its files: the page itself asks for the login
  /^\/$/, /^\/[a-z-]+\.(js|css|html)$/, /^\/vendor\//, /^\/fonts\//,
  // ends a login; without one there is nothing to end
  /^\/api\/logout$/,
];
const OWN_CHECK = [
  /^\/api\/login$/, /^\/api\/me$/,
  // a token of their own, looked at in the handler: a machine's agent or probe, an AI client, an API user
  /^\/api\/agent\//, /^\/api\/probe$/, /^\/mcp(\/|$)/, /^\/v1(\/|$)/,
  // a plugin's own pages: the panel's login, looked at in the handler (a page is sent to the login page)
  /^\/p\//, /^\/assets\//, /^\/favicon\.ico$/,
];
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

async function nobodyGetsInWithoutTheLogin(base) {
  const routes = declaredRoutes();
  const wrong = [];
  let tried = 0, guarded = 0;
  for (const r of routes) {
    if (OPEN.some((re) => re.test(r.path))) continue;
    const own = OWN_CHECK.some((re) => re.test(r.path));
    if (r.path === '/api/login') continue; // tried by itself below: a wrong password takes a second
    for (const method of METHODS) {
      const res = await call(base, method, r.url, method === 'GET' ? {} : { body: {} });
      tried++;
      if (own) {
        // never an answer with content: refused, sent to the login page, or not there
        if (res.status === 0 || (res.status >= 200 && res.status < 300)) wrong.push(`${method} ${r.path} -> ${res.status}`);
      } else {
        guarded++;
        if (res.status !== 401) wrong.push(`${method} ${r.path} -> ${res.status} (wanted 401)`);
      }
    }
  }
  check(`without the login: ${guarded} requests to the panel's own routes all say 401, the routes with a check of their own give nothing away (${tried} requests, ${routes.length} routes)`,
    wrong.length === 0 && guarded > 300, wrong.join('\n     '));
  return routes;
}

// ---------------------------------------------------------------- run 1: an empty data folder
const data1 = mkdtempSync(join(tmpdir(), 'cg-smoke-'));
let panel = await startPanel(data1, 18181);
check('the panel starts on an empty data folder and answers', true);
try {
  const base = panel.base;
  check('GET /api/me without a login: 401', (await call(base, 'GET', '/api/me')).status === 401);

  // ---- the page and its files
  const page = await call(base, 'GET', '/');
  const assets = Array.from(page.text.matchAll(/(?:src|href)="(\/[^"]+\?v=[^"]+)"/g)).map((m) => m[1]);
  check('the page is served and names its files with a version', page.status === 200 && page.type.startsWith('text/html') && assets.length >= 8 && !page.text.includes('__ASSET_VERSION__'), `${page.status} ${assets.length} files`);
  const badAssets = [];
  for (const a of assets) {
    const withV = await call(base, 'GET', a);
    const without = await call(base, 'GET', a.split('?')[0]);
    if (withV.status !== 200 || !(withV.headers.get('cache-control') || '').includes('immutable')) badAssets.push(`${a}: ${withV.status} ${withV.headers.get('cache-control')}`);
    if (without.status !== 200 || !(without.headers.get('cache-control') || '').includes('no-cache')) badAssets.push(`${a.split('?')[0]}: ${without.status} ${without.headers.get('cache-control')}`);
  }
  check('every file of the page: kept for good at its version, asked for again without one', badAssets.length === 0, badAssets.join('\n     '));
  const guide = await call(base, 'GET', '/guide.html');
  check('the plugin guide is served', guide.status === 200 && guide.text.includes('plugin.yaml'));

  // ---- nobody gets in without the login
  const routes = await nobodyGetsInWithoutTheLogin(base);

  // ---- the login
  const wrongPass = await call(base, 'POST', '/api/login', { body: { username: 'admin', password: 'not the password' } });
  check('a wrong password is refused', wrongPass.status === 401 && !wrongPass.headers.get('set-cookie'), `${wrongPass.status}`);
  const session = await login(base);
  check('the right one gets a cookie that scripts cannot read', session.status === 200 && session.cookie.includes('=') && /httponly/i.test(session.attributes) && /samesite/i.test(session.attributes), `${session.status} ${session.attributes.replace(/=[^;]*/, '=…')}`);
  const cookie = session.cookie;
  const me = await call(base, 'GET', '/api/me', { cookie });
  check('with it: /api/me names the user', me.status === 200 && me.json && me.json.user === 'admin', me.text);

  // ---- every GET answers
  const broken = [];
  let gets = 0;
  for (const r of routes) {
    if (OPEN.some((re) => re.test(r.path)) || /^\/(p|assets|v1|mcp)(\/|$)|^\/favicon\.ico$|^\/api\/(agent|probe$|login$|logout$)/.test(r.path)) continue;
    const res = await call(base, 'GET', r.url, { cookie });
    gets++;
    if (res.status === 0 || res.status >= 500 || res.status === 401) broken.push(`GET ${r.path} -> ${res.status} ${res.text.slice(0, 120)}`);
    else if (res.status === 200 && res.type.includes('application/json') && res.json === undefined) broken.push(`GET ${r.path} -> 200 but not JSON`);
  }
  check(`logged in: every GET of the API answers without an error (${gets} routes)`, broken.length === 0 && gets > 60, broken.join('\n     '));

  // ---- the bundled plugins
  const plugins = await call(base, 'GET', '/api/plugins', { cookie });
  const list = Array.isArray(plugins.json) ? plugins.json : (plugins.json && plugins.json.plugins) || [];
  const bundled = readdirSync(join(REPO, 'plugins')).filter((d) => statSync(join(REPO, 'plugins', d)).isDirectory()).sort();
  const withProblems = list.filter((p) => (p.problems || []).length).map((p) => `${p.id}: ${JSON.stringify(p.problems[0])}`);
  check(`the bundled plugins are installed without a problem (${bundled.join(', ')})`,
    JSON.stringify(list.map((p) => p.id).sort()) === JSON.stringify(bundled) && withProblems.length === 0 && list.every((p) => p.enabled && p.builtin),
    `${list.map((p) => p.id)} ${withProblems.join(' | ')}`);
  check('their pages read', list.filter((p) => p.page && typeof p.page === 'object' && !!p.page.runner).length === bundled.length, list.map((p) => `${p.id}:${p.page ? p.page.runner : 'no page'}`).join(' '));

  // ---- settings: saved, the key never shown, kept over a restart
  const KEY = 'sk-smoke-0123456789';
  const saved = await call(base, 'PUT', '/api/settings', { cookie, body: { auto_keep: false, expand: { kind: 'anthropic', base_url: 'https://api.example.com/', model: 'a-model', api_key: KEY } } });
  const shown = await call(base, 'GET', '/api/settings', { cookie });
  const e = (shown.json && shown.json.expand) || {};
  check('settings are saved; the outside model\'s key is never sent back, only its end',
    saved.status === 200 && shown.json.auto_keep === false && e.kind === 'anthropic' && e.base_url === 'https://api.example.com' && e.key_set === true && e.key_tail === '6789' && !shown.text.includes(KEY) && !saved.text.includes(KEY),
    shown.text.replace(KEY, '<the key>'));
  const cfgFile = join(data1, 'config.json');
  const mode = statSync(cfgFile).mode & 0o777;
  check('config.json holds them, readable by its owner only', readFileSync(cfgFile, 'utf8').includes(KEY) && (process.platform === 'win32' || mode === 0o600), mode.toString(8));
  const task = await call(base, 'GET', '/api/config', { cookie });
  const oldBody = { ...task.json, session_prefix: 'grab' };
  const put = await call(base, 'PUT', '/api/config', { cookie, body: oldBody });
  check('the task settings read and save; a field of an older page (session_prefix) is passed over', task.status === 200 && Array.isArray(task.json.candidates) && put.status === 200 && !('session_prefix' in put.json), `${task.status} ${put.status} ${put.text.slice(0, 200)}`);

  await panel.stop();
  check('the panel stops when asked', !panel.alive());
  check('nothing panicked', !/panicked at/.test(panel.log()), panel.log().slice(-1500));
  panel = await startPanel(data1, 18181);
  const again = await call(panel.base, 'GET', '/api/settings', { cookie });
  check('after a restart: the settings and the login are still there', again.status === 200 && again.json.auto_keep === false && again.json.expand.key_set === true && again.json.expand.model === 'a-model', `${again.status} ${again.text.slice(0, 300)}`);
  const out = await call(panel.base, 'POST', '/api/logout', { cookie, body: {} });
  const after = await call(panel.base, 'GET', '/api/me', { cookie });
  check('退出登录 ends the session', out.status === 200 && after.status === 401, `${out.status} ${after.status}`);
} finally {
  await panel.stop();
}

// ---------------------------------------------------------------- run 2: the files of an older version
// config.json and runtime.json as the first version with plugins wrote them (2026-12-12): a task with
// session_prefix, rows without accounts, a webhook, no settings; a held machine with a deployment
// recorded without a machine signature. The times are moved to now, as if that panel had just stopped.
const data2 = mkdtempSync(join(tmpdir(), 'cg-smoke-old-'));
cpSync(join(HERE, 'data-2026-12-12'), data2, { recursive: true });
{
  const file = join(data2, 'runtime.json');
  const rt = JSON.parse(readFileSync(file, 'utf8'));
  const now = Date.now();
  const move = (m) => Object.assign(m, { since: now - 3600e3, last_keepalive: now - 120e3, next_keepalive_at: now + 180e3 });
  rt.default.machines.forEach(move);
  move(rt.default.held);
  rt.default.agents.forEach((a) => a.instances.forEach((i) => Object.assign(i, { started_at: now - 3500e3, ready_at: now - 3300e3 })));
  writeFileSync(file, JSON.stringify(rt, null, 2));
}
panel = await startPanel(data2, 18182, { FAKE_COLAB_SESSIONS: 'grab-1765500000' });
check('the panel starts on the data folder of an older version', true);
try {
  const base = panel.base;
  const { cookie } = await login(base);
  const status = await call(base, 'GET', '/api/status', { cookie });
  const def = ((status.json && status.json.accounts) || []).find((a) => a.account === 'default');
  const machine = def && def.status.machines[0];
  check('its held machine is back, kept alive', !!machine && machine.name === 'grab-1765500000' && machine.label === 'GPU L4' && def.status.phase === 'holding' && machine.keepalive_active === true
    && status.json.accounts.length === 2, status.text.slice(0, 600));
  const machines = await call(base, 'GET', '/api/plugins/machines', { cookie });
  const m = ((machines.json && machines.json.machines) || []).find((x) => x.session === 'grab-1765500000');
  const inst = m && (m.instances || [])[0];
  check('…with its deployment (recorded before deployments had a machine signature)', !!inst && inst.plugin === 'moss-image' && inst.phase === 'ready' && inst.connected === false && inst.variant === 'quality', machines.text.slice(0, 600));
  const task = await call(base, 'GET', '/api/config', { cookie });
  const rows = (task.json && task.json.candidates) || [];
  check('its task settings: the row without an account is the default account\'s, session_prefix is gone', rows.length === 1 && rows[0].model === 'L4' && rows[0].account === 'default' && !('session_prefix' in task.json) && task.json.keepalive_interval_secs === 300, task.text.slice(0, 400));
  const settings = await call(base, 'GET', '/api/settings', { cookie });
  check('what it did not have yet takes its default (results go straight into the 素材库, no outside model)', settings.status === 200 && settings.json.auto_keep === true && settings.json.expand.configured === false, settings.text.slice(0, 300));
  const plugins = await call(base, 'GET', '/api/plugins', { cookie });
  const moss = (Array.isArray(plugins.json) ? plugins.json : (plugins.json && plugins.json.plugins) || []).find((p) => p.id === 'moss-image');
  check('its plugin settings are kept (an extra model with its trigger words)', !!moss && Array.isArray(moss.settings.extra_models) && moss.settings.extra_models.length === 1 && moss.settings.extra_models[0].trained_words[0] === 'word', JSON.stringify(moss && moss.settings).slice(0, 300));
  const page = await call(base, 'GET', '/p/default/grab-1765500000/moss-image/', { cookie });
  check('the machine\'s ComfyUI page says the plugin is not connected, without an error of the panel', page.status === 503 || page.status === 502 || page.status === 404 || page.status === 200, `${page.status} ${page.text.slice(0, 200)}`);
  await sleep(1500);
  check('the panel is still running; nothing panicked', panel.alive() && !/panicked at/.test(panel.log()), panel.log().slice(-1500));
} finally {
  await panel.stop();
}

finish();
