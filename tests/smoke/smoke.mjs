// The real panel, started from the release binary with a stand-in for the Colab CLI (tests/smoke/colab):
// it starts on an empty data folder, serves its page (the React build it holds) and the page's files, lets
// nobody in without the login (every route the source declares is tried), answers every GET of its API without an error, keeps its settings over a
// restart, and reads the files an older version left in the data folder (data-2026-12-12). Then what it
// does about a machine and the CLI's record of it: a machine that is gone leaves the panel at once, a
// record the CLI dropped is put back or the machine released without it, a grab holds a machine only
// once it answers, and not at all when Colab took it back.
// usage: node tests/smoke/smoke.mjs <the colab-grabber binary>      (Node 22+, no packages)
import { cpSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HERE, REPO, call, check, finish, login, sleep, startPanel } from './lib.mjs';
import { checkedPaths } from './routes.test.mjs';
import { checkRuntime } from './runtime.mjs';
import { checkEvents } from './events.mjs';
import { checkLifecycle } from './lifecycle.mjs';
import { checkMcp } from './mcp.mjs';
import { checkInference } from './inference.mjs';

// ---------------------------------------------------------------- the routes the source declares
const sample = (path) => path
  .replace(/^\/api\/plugins\/:id/, '/api/plugins/moss-image')
  .replace(/^\/api\/plugins\/builtin\/:id/, '/api/plugins/builtin/moss-image')
  .replace(/^\/api\/accounts\/:id/, '/api/accounts/default')
  .replace(/^\/ui\/\*path$/, '/ui/nothing-here.js')
  .replace(/\*rest$/, 'default/none/moss-image/x')
  .replace(/:[A-Za-z0-9_]+/g, 'none');
const routes = checkedPaths.map((path) => ({ path, url: sample(path) }));

// Who answers without the panel's login, and why. Everything else the source declares must say 401.
const OPEN = [
  // the page and its files: the page itself asks for the login
  /^\/$/, /^\/[a-z-]+\.(js|css|html)$/, /^\/vendor\//, /^\/fonts\//,
  // the files of the React build (/ui/<name>-<hash>.js and .css): the page's own files, like the fonts
  /^\/ui\//,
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
}

// The sweeps alone would accept a 405 from a lost handler or a 404 from a catch-all.
async function representativeRequests(base, cookie) {
  const accounts = await call(base, 'GET', '/api/accounts', { cookie });
  check('GET /api/accounts lists the default account', accounts.status === 200 && Array.isArray(accounts.json)
    && accounts.json.some((a) => a.id === 'default' && a.is_default === true), `${accounts.status} ${accounts.text}`);
  const wrongMethod = await call(base, 'POST', '/api/status', { cookie, body: {} });
  check('POST /api/status is not a supported method', wrongMethod.status === 405, `${wrongMethod.status}`);

  // The login cookie is not an API token. Each protocol has its own error shape.
  const models = await call(base, 'GET', '/v1/models', { cookie });
  check('GET /v1/models without a token: 401 in OpenAI format', models.status === 401
    && models.json?.error?.type === 'invalid_request_error' && models.json.error.code === 'invalid_api_key', `${models.status} ${models.text}`);
  const messages = await call(base, 'POST', '/v1/messages', { cookie, body: {} });
  check('POST /v1/messages without a token: 401 in Anthropic format', messages.status === 401
    && messages.json?.type === 'error' && messages.json.error?.type === 'authentication_error', `${messages.status} ${messages.text}`);

  // A small write round trip, without a machine or a model service.
  const presets = '/api/chat/presets';
  const added = await call(base, 'POST', presets, { cookie, body: { name: 'smoke', system: 'first' } });
  const id = added.json?.id;
  check('POST /api/chat/presets creates a preset', added.status === 200 && typeof id === 'string' && id.length > 0
    && added.json.name === 'smoke' && added.json.system === 'first', `${added.status} ${added.text}`);
  if (!id) return;
  const path = `${presets}/${encodeURIComponent(id)}`;
  const edited = await call(base, 'PATCH', path, { cookie, body: { system: 'second' } });
  check('PATCH /api/chat/presets/:id changes only the given field', edited.status === 200 && edited.json?.id === id
    && edited.json.name === 'smoke' && edited.json.system === 'second', `${edited.status} ${edited.text}`);
  const before = await call(base, 'GET', presets, { cookie });
  check('GET /api/chat/presets returns the changed preset', before.status === 200 && Array.isArray(before.json?.items)
    && before.json.items.some((p) => p.id === id && p.system === 'second'), `${before.status} ${before.text}`);
  const removed = await call(base, 'DELETE', path, { cookie });
  const list = await call(base, 'GET', presets, { cookie });
  check('DELETE /api/chat/presets/:id removes it from the list', removed.status === 200 && removed.json?.ok === true
    && list.status === 200 && Array.isArray(list.json?.items) && !list.json.items.some((p) => p.id === id),
    `${removed.status} ${removed.text} ${list.status} ${list.text}`);
}

// The page is the React build the binary holds (web/dist, embedded by build.rs): / names its files under
// /ui/, whose names carry their hash. The build box, its prelude and PhotoSwipe stay files of static/, kept
// for good only at the version the panel tells.
const OLD_PAGE_FILES = ['/app.js', '/library.js', '/plugins.js', '/pagegen.js', '/components.js', '/runners.js', '/chat.js', '/markdown.js'];
const noCache = (res) => (res.headers.get('cache-control') || '').includes('no-cache');
const forGood = (res) => (res.headers.get('cache-control') || '').includes('immutable');
const CONTENT_TYPES = { js: 'javascript', css: 'text/css', svg: 'image/svg+xml' };

async function thePage(base, cookie) {
  const status = await call(base, 'GET', '/api/status', { cookie });
  const version = status.json && status.json.version;
  check('the panel tells the version of its files', status.status === 200 && typeof version === 'string' && version.length > 0, `${status.status} ${status.text.slice(0, 200)}`);
  const page = await call(base, 'GET', '/');
  const dataVersion = (page.text.match(/<html[^>]*\sdata-version="([^"]*)"/) || [])[1];
  check('the page is served as HTML, with its root element and without a placeholder left',
    page.status === 200 && page.type.startsWith('text/html') && page.text.includes('<div id="root">') && !page.text.includes('__ASSET_VERSION__')
      && (page.headers.get('cache-control') || '').includes('no-cache'),
    `${page.status} ${page.type} ${page.headers.get('cache-control')} ${page.text.slice(0, 300)}`);
  check('the page carries the version the panel tells (data-version of <html>)', !!version && dataVersion === version, `page: ${dataVersion}, panel: ${version}`);
  const files = Array.from(page.text.matchAll(/(?:src|href)="(\/ui\/[^"?]+)"/g)).map((m) => m[1]);
  const scripts = files.filter((f) => f.endsWith('.js'));
  const sheets = files.filter((f) => f.endsWith('.css'));
  check('the page names a script and a style sheet under /ui/', scripts.length >= 1 && sheets.length >= 1, `${scripts.length} scripts, ${sheets.length} style sheets: ${files.join(' ')}`);
  const bad = [];
  for (const f of files) {
    const res = await call(base, 'GET', f);
    const ext = f.split('.').pop();
    if (res.status !== 200) bad.push(`${f}: ${res.status}`);
    else if (!res.type.includes(CONTENT_TYPES[ext] || '\u0000')) bad.push(`${f}: content type ${res.type}`);
    else if (!forGood(res)) bad.push(`${f}: cache-control ${res.headers.get('cache-control')}`);
    else if (res.text.length === 0) bad.push(`${f}: empty body`);
  }
  check(`every file the page names (${files.length}): served with its type, kept for good, not empty`, files.length > 0 && bad.length === 0, bad.join('\n     '));
  const missing = await call(base, 'GET', '/ui/nothing-here.js');
  check('a name under /ui/ that is no file: 404', missing.status === 404, `${missing.status} ${missing.text.slice(0, 120)}`);
  const gone = [];
  for (const f of OLD_PAGE_FILES) {
    const res = await call(base, 'GET', f);
    if (res.status !== 404) gone.push(`${f}: ${res.status}`);
  }
  check(`the files of the old page are gone (${OLD_PAGE_FILES.join(', ')}): 404`, gone.length === 0, gone.join('\n     '));
  // the build box and PhotoSwipe: kept for good at the current version, asked again without one
  const bad2 = [];
  for (const f of ['/buildbox.html', '/buildbox-prelude.js', '/vendor/photoswipe.umd.min.js']) {
    const withV = await call(base, 'GET', `${f}?v=${version}`);
    const without = await call(base, 'GET', f);
    if (withV.status !== 200 || !forGood(withV)) bad2.push(`${f}?v=${version}: ${withV.status} ${withV.headers.get('cache-control')}`);
    if (without.status !== 200 || !noCache(without)) bad2.push(`${f}: ${without.status} ${without.headers.get('cache-control')}`);
  }
  check('the build box, its prelude and PhotoSwipe: kept for good at the current version, asked for again without one', bad2.length === 0, bad2.join('\n     '));
}

// ---------------------------------------------------------------- run 1: an empty data folder
const data1 = mkdtempSync(join(tmpdir(), 'cg-smoke-'));
let panel = await startPanel(data1, 18181);
check('the panel starts on an empty data folder and answers', true);
try {
  const base = panel.base;
  const anonymous = await call(base, 'GET', '/api/me');
  check('GET /api/me without a login: 401', anonymous.status === 401 && anonymous.json?.error === '未登录', `${anonymous.status} ${anonymous.text}`);

  // ---- the page and its files: checked after the login, which tells the version it must carry
  const guide = await call(base, 'GET', '/guide.html');
  check('the plugin guide is served', guide.status === 200 && guide.text.includes('plugin.yaml'));
  const styleSheet = await call(base, 'GET', '/style.css');
  check('the guide and its style sheet are asked for again every time (no-cache)', guide.status === 200 && noCache(guide) && styleSheet.status === 200 && noCache(styleSheet),
    `guide.html ${guide.status} ${guide.headers.get('cache-control')}; style.css ${styleSheet.status} ${styleSheet.headers.get('cache-control')}`);

  // ---- nobody gets in without the login
  await nobodyGetsInWithoutTheLogin(base);

  // ---- the login
  const wrongPass = await call(base, 'POST', '/api/login', { body: { username: 'admin', password: 'not the password' } });
  check('a wrong password is refused', wrongPass.status === 401 && !wrongPass.headers.get('set-cookie'), `${wrongPass.status}`);
  const session = await login(base);
  check('the right one gets a cookie that scripts cannot read', session.status === 200 && session.cookie.includes('=') && /httponly/i.test(session.attributes) && /samesite/i.test(session.attributes), `${session.status} ${session.attributes.replace(/=[^;]*/, '=…')}`);
  const cookie = session.cookie;
  const me = await call(base, 'GET', '/api/me', { cookie });
  check('with it: /api/me names the user', me.status === 200 && me.json && me.json.user === 'admin', me.text);
  await thePage(base, cookie);
  await representativeRequests(base, cookie);
  await checkEvents(base, cookie);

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
    saved.status === 200 && saved.json?.auto_keep === false && saved.json.expand?.key_tail === '6789'
    && shown.status === 200 && shown.json?.auto_keep === false && e.kind === 'anthropic' && e.base_url === 'https://api.example.com' && e.key_set === true && e.key_tail === '6789' && !shown.text.includes(KEY) && !saved.text.includes(KEY),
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
  check('its task settings: the row without an account is the default account\'s, session_prefix is gone', rows.length === 1 && rows[0].model === 'L4' && rows[0].account === 'default' && !('session_prefix' in task.json) && task.json.keepalive_interval_secs === 300 && task.json.gpu_warm === true, task.text.slice(0, 400));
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

// ---------------------------------------------------------------- runs 3 to 5: a held machine and the CLI's record of it
// The CLI drops its record of a session when the machine answers a command with 404 or 401, and from
// then on says that it knows no such session. The panel asks Colab's list at once what became of the
// machine. The data folder is the one of run 2, with the machine's link as `colab url` prints it.
const MACHINE = 'grab-1765500000';
const ENDPOINT = `gpu-l4-s-fake0-${MACHINE}`;
function heldMachineFolder() {
  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-held-'));
  cpSync(join(HERE, 'data-2026-12-12'), dir, { recursive: true });
  const file = join(dir, 'runtime.json');
  const rt = JSON.parse(readFileSync(file, 'utf8'));
  const now = Date.now();
  const host = 'https://colab.research.google.com';
  const link = `${host}/notebooks/empty.ipynb?dbu=%2Ftun%2Fm%2F${ENDPOINT}#datalabBackendUrl=${host}/tun/m/${ENDPOINT}`;
  const move = (m) => Object.assign(m, { url: link, since: now - 3600e3, last_keepalive: now - 120e3, next_keepalive_at: now + 180e3 });
  rt.default.machines.forEach(move);
  move(rt.default.held);
  writeFileSync(file, JSON.stringify(rt, null, 2));
  return dir;
}
/** The default account in /api/status. */
async function defaultAccount(base, cookie) {
  const status = await call(base, 'GET', '/api/status', { cookie });
  return ((status.json && status.json.accounts) || []).find((a) => a.account === 'default');
}
const held = async (base, cookie) => ((await defaultAccount(base, cookie)) || { status: { machines: [] } }).status.machines;
/** Ask again until `test` gives something, for at most `ms`. */
async function until(test, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await test();
    if (got || Date.now() > end) return got;
    await sleep(250);
  }
}
const logText = async (base, cookie) => (await call(base, 'GET', '/api/logs', { cookie })).text;
const restartKernel = (base, cookie) => call(base, 'POST', `/api/accounts/default/kernel/restart?session=${MACHINE}`, { cookie, body: {} });

// A second tab has changed A100 to L4. A stale save and start must not change the task or hit Colab.
{
  const dir = heldMachineFolder();
  const trace = join(dir, 'actions.log');
  writeFileSync(trace, '');
  panel = await startPanel(dir, 18207, { FAKE_COLAB_SESSIONS: MACHINE, FAKE_COLAB_NEW: 'refused', FAKE_COLAB_ACTIONS: trace });
  try {
    const base = panel.base;
    const { cookie } = await login(base);
    const path = '/api/accounts/default/task/start?another=true';
    const row = { account: 'default', kind: 'gpu', model: 'A100', high_mem: false, enabled: true };
    const old = (await call(base, 'GET', '/api/config', { cookie })).json;
    const a = await call(base, 'PUT', '/api/config', { cookie, body: { ...old, candidates: [row], max_rounds: 1 } });
    const b = await call(base, 'PUT', '/api/config', { cookie, body: { ...a.json, expected: a.json, candidates: [{ ...row, model: 'L4' }] } });
    const save = await call(base, 'PUT', '/api/config', { cookie, body: { ...a.json, expected: a.json, interval_secs: 90 } });
    const start = await call(base, 'POST', path, { cookie, body: { expected: a.json } });
    const current = await call(base, 'GET', '/api/config', { cookie });
    check('a stale A100 tab cannot overwrite or start the L4 task', a.status === 200 && b.status === 200
      && save.status === 409 && start.status === 409 && current.json.candidates[0].model === 'L4'
      && !('expected' in current.json) && !(await defaultAccount(base, cookie)).status.grabbing && !readFileSync(trace, 'utf8'));
    const valid = await call(base, 'POST', path, { cookie, body: { expected: b.json } });
    const error = await until(async () => (await defaultAccount(base, cookie)).status.last_error, 10000);
    check('a 412 names the GPU and the number held, without releasing the existing machine', valid.status === 200
      && error?.includes('GPU L4') && error.includes('HTTP 412') && error.includes('已持有 1 台')
      && (await held(base, cookie)).length === 1 && readFileSync(trace, 'utf8').trim() === 'new', error);
  } finally {
    await panel.stop();
  }
}

// ---- run 3: Colab does not have the machine any more
panel = await startPanel(heldMachineFolder(), 18184, { FAKE_COLAB_SESSIONS: '' });
try {
  const base = panel.base;
  const { cookie } = await login(base);
  const before = await held(base, cookie);
  const said = await restartKernel(base, cookie);
  const left = await until(async () => (await held(base, cookie)).length === 0, 15000);
  const log = await logText(base, cookie);
  check('a command to a machine that is gone: the CLI knows no such session, and the machine leaves the panel at once',
    before.length === 1 && said.status === 200 && said.json.ok === false && /not found/.test(said.json.output) && left === true && log.includes(`会话 ${MACHINE} 已丢失`),
    `${before.length} ${said.status} ${said.text.slice(0, 200)} left=${left}\n${log.slice(-600)}`);
  const machines = await call(base, 'GET', '/api/plugins/machines', { cookie });
  check('…and its deployment with it', machines.status === 200 && !((machines.json && machines.json.machines) || []).some((x) => x.session === MACHINE), machines.text.slice(0, 400));
  check('nothing panicked', panel.alive() && !/panicked at/.test(panel.log()), panel.log().slice(-1500));
} finally {
  await panel.stop();
}

// ---- run 4: the machine is still on Colab, under no name: its record is put back
panel = await startPanel(heldMachineFolder(), 18185, { FAKE_COLAB_SESSIONS: '', FAKE_COLAB_ORPHANS: MACHINE });
try {
  const base = panel.base;
  const { cookie } = await login(base);
  const said = await restartKernel(base, cookie);
  const back = await until(async () => (await logText(base, cookie)).includes('已重新接管'), 15000);
  const still = await held(base, cookie);
  check('a command to a machine whose record the CLI dropped while Colab still has it: the record is put back, the machine stays',
    said.status === 200 && said.json.ok === false && back === true && still.length === 1 && still[0].name === MACHINE && still[0].keepalive_active === true,
    `${said.text.slice(0, 200)} back=${back} ${JSON.stringify(still).slice(0, 300)}\n${(await logText(base, cookie)).slice(-600)}`);
  const again = await restartKernel(base, cookie);
  check('…and the next command reaches it', again.status === 200 && again.json.ok === true, again.text.slice(0, 300));
  check('nothing panicked', panel.alive() && !/panicked at/.test(panel.log()), panel.log().slice(-1500));
} finally {
  await panel.stop();
}

// ---- run 5: the same machine is released: stopped by its endpoint, as the CLI does not know its name
{
  const dir = heldMachineFolder();
  panel = await startPanel(dir, 18186, { FAKE_COLAB_SESSIONS: '', FAKE_COLAB_ORPHANS: MACHINE });
  try {
    const base = panel.base;
    const { cookie } = await login(base);
    const released = await call(base, 'POST', '/api/accounts/default/held/release', { cookie, body: { name: MACHINE } });
    const after = await held(base, cookie);
    let world = {};
    try { world = JSON.parse(readFileSync(join(dir, 'fake-colab.json'), 'utf8')); } catch (_) { /* nothing was stopped */ }
    const log = await logText(base, cookie);
    check('释放 of a machine whose record the CLI dropped: stopped on Colab by its endpoint, gone from the panel',
      released.status === 200 && released.json.ok === true && after.length === 0 && Array.isArray(world.machines) && world.machines.length === 0 && !log.includes('已丢失') && !log.includes('已重新接管'),
      `${released.status} ${released.text.slice(0, 300)} ${JSON.stringify(world)}\n${log.slice(-600)}`);
    check('nothing panicked', panel.alive() && !/panicked at/.test(panel.log()), panel.log().slice(-1500));
  } finally {
    await panel.stop();
  }
}

// ---------------------------------------------------------------- runs 6 and 7: a grab and the machine it gets
// `colab new` is done when Colab has assigned a machine. The panel holds it once it answers, and goes on
// grabbing when Colab took it back before that.
async function grabAnL4(base, cookie) {
  const task = await call(base, 'GET', '/api/config', { cookie });
  const row = { kind: 'gpu', model: 'L4', high_mem: false, enabled: true, account: 'default' };
  const put = await call(base, 'PUT', '/api/config', { cookie, body: { ...task.json, candidates: [row] } });
  const start = await call(base, 'POST', '/api/accounts/default/task/start', { cookie, body: {} });
  return `${put.status} ${start.status} ${start.text.slice(0, 200)}`;
}

// ---- run 6: the machine answers
panel = await startPanel(mkdtempSync(join(tmpdir(), 'cg-smoke-grab-')), 18187, { FAKE_COLAB_NEW: 'ready', FAKE_COLAB_SETUP_FAIL: '1' });
try {
  const base = panel.base;
  const { cookie } = await login(base);
  const started = await grabAnL4(base, cookie);
  const got = await until(async () => {
    const a = await defaultAccount(base, cookie);
    return !!a && a.status.phase === 'holding' && a.status.machines.length === 1 && a.status.machines[0].keepalive_active === true;
  }, 20000);
  const warning = await until(async () => (await logText(base, cookie)).includes('启动 ComfyUI 预装失败'), 5000);
  const account = await defaultAccount(base, cookie);
  const m = (account && account.status.machines[0]) || {};
  check('GPU warm-up without a public URL: a failed launch only warns, holding and keep-alive continue',
    warning && account.status.phase === 'holding' && !account.status.last_error && m.keepalive_active && m.keepalive_failures === 0,
    `${started} warning=${warning} ${JSON.stringify(m)}`);
  const log = await logText(base, cookie);
  check('a grab holds the machine once it answers: named after its model and the time, with its link, kept alive',
    got === true && /^l4-\d{4}-\d{4}$/.test(m.name) && m.label === 'GPU L4' && String(m.url).endsWith(`/tun/m/gpu-l4-s-fake0-${m.name}`) && m.keepalive_active === true
      && account.status.phase === 'holding' && log.includes('抢到 Colab 机器') && !log.includes('还没有连上'),
    `${started} got=${got} ${JSON.stringify(m)}\n${log.slice(-800)}`);
  check('nothing panicked', panel.alive() && !/panicked at/.test(panel.log()), panel.log().slice(-1500));
} finally {
  await panel.stop();
}

// ---- run 7: Colab takes the machine back before it answers (the panel asks Colab's list twice, from 15 s on)
panel = await startPanel(mkdtempSync(join(tmpdir(), 'cg-smoke-grab-')), 18188, { FAKE_COLAB_NEW: 'taken-back' });
try {
  const base = panel.base;
  const { cookie } = await login(base);
  const started = await grabAnL4(base, cookie);
  const waiting = await until(async () => (await logText(base, cookie)).includes('机器还没连上'), 15000);
  const during = await defaultAccount(base, cookie);
  const takenBack = await until(async () => (await logText(base, cookie)).includes('刚分配到就被 Colab 收回了'), 60000);
  const account = await defaultAccount(base, cookie);
  const log = await logText(base, cookie);
  check('a machine that Colab takes back before it answers is not held: while it is waited for nothing is held, then the attempt counts as failed and the grab goes on',
    waiting === true && during.status.machines.length === 0 && during.status.phase === 'grabbing' && takenBack === true
      && account.status.machines.length === 0 && account.status.phase === 'grabbing' && String(account.status.last_error).includes('收回') && !log.includes('抢到 Colab 机器'),
    `${started} waiting=${waiting} takenBack=${takenBack} ${JSON.stringify(account && account.status).slice(0, 500)}\n${log.slice(-800)}`);
  const stopped = await call(base, 'POST', '/api/accounts/default/task/stop', { cookie, body: {} });
  const idle = await until(async () => ((await defaultAccount(base, cookie)) || { status: {} }).status.phase === 'idle', 10000);
  check('…and stops when told to', stopped.status === 200 && idle === true, `${stopped.status} ${stopped.text.slice(0, 200)} idle=${idle}`);
  check('nothing panicked', panel.alive() && !/panicked at/.test(panel.log()), panel.log().slice(-1500));
} finally {
  await panel.stop();
}

await checkMcp();
await checkRuntime({ grabAnL4, defaultAccount, until });
await checkLifecycle({ heldMachineFolder, machine: MACHINE, defaultAccount, held, until, restartKernel, grabAnL4 });
await checkInference();
finish();
