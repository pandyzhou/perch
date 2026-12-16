// The browser checks (e2e/) run against a mock of the panel written by hand, so they prove the pages
// only as far as the mock answers like the panel. This compares the two: the real panel (the release
// binary on the data folder of data-2026-12-12, which holds a machine with a deployment) and the mock
// are asked the same GETs, and what they answer must have the same shape: the same keys, the same kinds
// of values. The pages of the bundled plugins (plugin.yaml's `page:` as each side sends it) must be equal.
// Differences that are meant are listed in contract-known.json with their reason.
// usage: node tests/smoke/contract.mjs <the colab-grabber binary>     (needs e2e/node_modules for the mock)
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HERE, REPO, call, check, finish, login, sleep, startPanel } from './lib.mjs';

const MOCK_PORT = 18190;
const KNOWN = JSON.parse(readFileSync(join(HERE, 'contract-known.json'), 'utf8'));

// ---------------------------------------------------------------- shapes
const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** Where the keys of an object are data (ids, names), not fields: its values are compared as one kind. */
const MAPS = [
  /\.settings$/, /\.env$/, /\.auto_variants$/, /\.lists$/, /\.groups$/, /\.defaults$/, /\.override$/, /\.headers$/,
  /\.files$/, /\.usage\.tokens$/, /\.by_plugin$/, /\.counts$/,
];

/** The shape of a value: for an object its keys, for a list the merged shape of its items. */
function shape(v, path) {
  const k = kind(v);
  if (k === 'array') return { list: v.map((x) => shape(x, `${path}[]`)).reduce(merge, undefined) };
  if (k === 'object') {
    if (MAPS.some((re) => re.test(path))) return { map: Object.values(v).map((x) => shape(x, `${path}{}`)).reduce(merge, undefined) };
    return { keys: Object.fromEntries(Object.entries(v).map(([key, x]) => [key, shape(x, `${path}.${key}`)])) };
  }
  return { is: [k] };
}

/** Two shapes of the same place as one (items of a list differ: a field one has, a null another). */
function merge(a, b) {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (a.is && b.is) return { is: Array.from(new Set([...a.is, ...b.is])) };
  if (a.is) return { ...b, also: Array.from(new Set([...(b.also || []), ...a.is])) };
  if (b.is) return { ...a, also: Array.from(new Set([...(a.also || []), ...b.is])) };
  if (a.keys && b.keys) {
    const keys = {};
    for (const key of new Set([...Object.keys(a.keys), ...Object.keys(b.keys)])) {
      keys[key] = merge(a.keys[key], b.keys[key]);
      if (!(key in a.keys) || !(key in b.keys)) keys[key].sometimes = true;
    }
    return { keys };
  }
  if ('list' in a && 'list' in b) return { list: merge(a.list, b.list) };
  if ('map' in a && 'map' in b) return { map: merge(a.map, b.map) };
  return { is: ['mixed'] };
}

const kindsOf = (s) => (s === undefined ? [] : s.is ? s.is : [s.keys ? 'object' : 'list' in s ? 'array' : 'map' in s ? 'object' : 'mixed', ...(s.also || [])]);

/** What differs between the panel's shape and the mock's, as lines "path: what". */
function differences(panel, mock, path, out) {
  if (panel === undefined || mock === undefined) return out; // an empty list on one side: nothing to compare
  const pk = kindsOf(panel).filter((k) => k !== 'null');
  const mk = kindsOf(mock).filter((k) => k !== 'null');
  if (pk.length && mk.length && !pk.some((k) => mk.includes(k))) {
    out.push(`${path}: the panel sends ${pk.join('|')}, the mock ${mk.join('|')}`);
    return out;
  }
  if (panel.keys && mock.keys) {
    for (const key of Object.keys(panel.keys)) {
      if (!(key in mock.keys)) out.push(`${path}.${key}: the panel sends it, the mock does not`);
      else differences(panel.keys[key], mock.keys[key], `${path}.${key}`, out);
    }
    for (const key of Object.keys(mock.keys)) {
      if (!(key in panel.keys)) out.push(`${path}.${key}: the mock sends it, the panel does not`);
    }
  } else if ('list' in panel && 'list' in mock) {
    differences(panel.list, mock.list, `${path}[]`, out);
  } else if ('map' in panel && 'map' in mock) {
    differences(panel.map, mock.map, `${path}{}`, out);
  }
  return out;
}

/** Where two values differ (the pages: every key and value). */
function unequal(a, b, path, out) {
  if (out.length >= 40) return out;
  const ka = kind(a), kb = kind(b);
  if (ka !== kb) out.push(`${path}: the panel has ${ka === 'object' || ka === 'array' ? ka : JSON.stringify(a)}, the mock ${kb === 'object' || kb === 'array' ? kb : JSON.stringify(b)}`);
  else if (ka === 'array') {
    if (a.length !== b.length) out.push(`${path}: ${a.length} items in the panel, ${b.length} in the mock`);
    a.slice(0, b.length).forEach((x, i) => unequal(x, b[i], `${path}[${i}]`, out));
  } else if (ka === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(key in a)) out.push(`${path}.${key}: only in the mock`);
      else if (!(key in b)) out.push(`${path}.${key}: only in the panel`);
      else unequal(a[key], b[key], `${path}.${key}`, out);
    }
  } else if (a !== b) out.push(`${path}: the panel has ${JSON.stringify(a)}, the mock ${JSON.stringify(b)}`);
  return out;
}

// ---------------------------------------------------------------- the two sides
const data = mkdtempSync(join(tmpdir(), 'cg-contract-'));
cpSync(join(HERE, 'data-2026-12-12'), data, { recursive: true });
{
  const file = join(data, 'runtime.json');
  const rt = JSON.parse(readFileSync(file, 'utf8'));
  const now = Date.now();
  const move = (m) => Object.assign(m, { since: now - 3600e3, last_keepalive: now - 120e3, next_keepalive_at: now + 180e3 });
  rt.default.machines.forEach(move);
  move(rt.default.held);
  writeFileSync(file, JSON.stringify(rt));
}
const panel = await startPanel(data, 18183, { FAKE_COLAB_SESSIONS: 'grab-1765500000' });
let mockLog = '';
const mock = spawn(process.execPath, [join(REPO, 'e2e', 'mock', 'mock.js'), join(REPO, 'static')], {
  // Match the frozen MOSS deployment in data-2026-12-12, not a fresh shared deployment.
  env: { ...process.env, MOCK_PORT: String(MOCK_PORT), MOCK_CHAT: '1', MOCK_BASALT: '1', MOCK_TTS: '1', MOCK_MACHINES: '2', MOCK_WORK_MACHINE: '1', MOCK_LEGACY_COMFY: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
mock.stdout.on('data', (d) => { mockLog += d; });
mock.stderr.on('data', (d) => { mockLog += d; });
const mockBase = `http://127.0.0.1:${MOCK_PORT}`;
let mockUp = false;
for (let i = 0; i < 100 && !mockUp; i++) {
  try { const r = await fetch(`${mockBase}/api/me`); await r.arrayBuffer(); mockUp = r.status === 200; } catch (_) { await sleep(200); }
}

try {
  check('the panel and the mock both answer', mockUp, mockLog.slice(-800));
  const { cookie } = await login(panel.base);
  // something of every kind on the panel's side, so that there is a shape to compare
  await call(panel.base, 'POST', '/api/openai/tokens', { cookie, body: { name: 'contract' } });
  await call(panel.base, 'POST', '/api/chat/presets', { cookie, body: { name: 'contract', text: 'You are terse.' } });

  // ---- the pages of the bundled plugins: equal
  const pluginsOf = (r) => (Array.isArray(r.json) ? r.json : (r.json && r.json.plugins) || []);
  const real = pluginsOf(await call(panel.base, 'GET', '/api/plugins', { cookie }));
  const fake = pluginsOf(await call(mockBase, 'GET', '/api/plugins'));
  for (const id of ['moss-image', 'llama-chat', 'basalt-chat', 'tts']) {
    const a = real.find((p) => p.id === id), b = fake.find((p) => p.id === id);
    const diff = a && b ? unequal(a.page, b.page, 'page', []) : [`${id}: ${a ? '' : 'not on the panel '}${b ? '' : 'not in the mock'}`];
    check(`${id}: the mock sends the page as the panel reads it from plugin.yaml`, diff.length === 0, diff.join('\n     '));
    if (id === 'basalt-chat' && a && b) {
      const settings = ['settings', 'settings_schema', 'variants', 'web_ui', 'api'].flatMap((key) => unequal(a[key], b[key], key, []));
      check('basalt-chat: one-click defaults, settings, variants, web UI and API agree', settings.length === 0, settings.join('\n     '));
    }
  }

  // ---- the same GETs, the same shapes
  const GETS = [
    '/api/me', '/api/meta', '/api/status', '/api/config', '/api/settings', '/api/accounts', '/api/usage',
    '/api/probe/settings', '/api/mcp', '/api/tokens', '/api/plugins', '/api/plugins/machines', '/api/logs',
    '/api/library', '/api/library/pending?plugin=moss-image', '/api/openai', '/api/chat/conversations',
    '/api/chat/presets', '/api/accounts/default/exec', '/api/accounts/default/probe',
    '/api/accounts/default/credentials', '/api/accounts/default/oauth', '/api/plugins/moss-image/files',
  ];
  let unknown = 0;
  const seen = new Set();
  for (const path of GETS) {
    const a = await call(panel.base, 'GET', path, { cookie });
    const b = await call(mockBase, 'GET', path);
    const name = path.split('?')[0];
    let lines;
    if (a.status !== 200 || a.json === undefined) lines = [`${name}: the panel answers ${a.status}`];
    else if (b.status !== 200 || b.json === undefined) lines = [`${name}: the panel answers, the mock says ${b.status}`];
    else {
      // the pages were compared above, value by value
      const strip = (v) => JSON.parse(JSON.stringify(v, (key, x) => (key === 'page' && x && typeof x === 'object' ? null : x)));
      lines = differences(shape(strip(a.json), name), shape(strip(b.json), name), name, []);
    }
    const meant = lines.filter((l) => KNOWN.some((k) => l.startsWith(k.where)));
    meant.forEach((l) => seen.add(KNOWN.find((k) => l.startsWith(k.where)).where));
    const rest = lines.filter((l) => !meant.includes(l));
    unknown += rest.length;
    check(`GET ${name}: the mock answers in the panel's shape${meant.length ? ` (${meant.length} known difference${meant.length > 1 ? 's' : ''})` : ''}`, rest.length === 0, rest.join('\n     '));
  }
  const stale = KNOWN.filter((k) => !seen.has(k.where)).map((k) => k.where);
  check('every known difference is still there (contract-known.json lists nothing that is gone)', stale.length === 0, stale.join('\n     '));
  console.log(unknown ? `${unknown} difference(s): make the mock answer like the panel (e2e/mock/mock.js), or list what is meant in tests/smoke/contract-known.json with the reason.` : 'the mock answers like the panel');
} finally {
  mock.kill('SIGKILL');
  await panel.stop();
}
finish();
