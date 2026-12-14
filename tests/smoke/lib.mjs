// What the checks of the real panel share: the panel as a process, requests, the login, the tally.
// The binary is the first argument of the script that imports this.
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '..', '..');
export const BIN = resolve(process.argv[2] || '');
export const PASS = `smoke-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
export function check(name, ok, detail = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === '' ? '' : `\n     ${String(detail).slice(0, 3000)}`}`);
}
/** The last line and the exit status. */
export function finish() {
  const failed = results.filter((ok) => !ok).length;
  console.log(failed ? `SOME FAILED (${results.length - failed}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------- the panel as a process
export async function startPanel(dataDir, port, env = {}) {
  let log = '';
  const child = spawn(BIN, [], {
    env: {
      PATH: process.env.PATH, HOME: dataDir, DATA_DIR: dataDir, BIND: `127.0.0.1:${port}`,
      ADMIN_USER: 'admin', ADMIN_PASSWORD: PASS, BUILTIN_PLUGINS_DIR: join(REPO, 'plugins'),
      COLAB_BIN: join(HERE, 'colab'), COLAB_PYTHON: join(HERE, 'cli-python'), TZ_OFFSET_HOURS: '8', ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const panel = {
    base, child, log: () => log,
    alive: () => child.exitCode === null && child.signalCode === null,
    async stop() {
      if (!panel.alive()) return;
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      await Promise.race([gone, sleep(5000)]);
      if (panel.alive()) child.kill('SIGKILL');
    },
  };
  for (let i = 0; i < 150; i++) {
    if (!panel.alive()) throw new Error(`the panel exited at once (code ${child.exitCode}):\n${log}`);
    try {
      const r = await fetch(`${base}/api/me`);
      await r.arrayBuffer();
      if (r.status === 401 || r.status === 200) return panel;
    } catch (_) { /* not listening yet */ }
    await sleep(200);
  }
  await panel.stop();
  throw new Error(`the panel did not answer within 30 s:\n${log}`);
}

/** One request: {status, type, text, json, headers}. An event stream is left once its head is here. */
export async function call(base, method, path, { cookie = '', body } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: ctl.signal });
    const type = res.headers.get('content-type') || '';
    let text = '';
    if (type.startsWith('text/event-stream')) ctl.abort();
    else text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (_) { json = undefined; }
    return { status: res.status, type, text, json, headers: res.headers };
  } catch (e) {
    return { status: 0, type: '', text: String(e), json: undefined, headers: new Headers() };
  } finally {
    clearTimeout(timer);
  }
}

export async function login(base) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: PASS }) });
  await r.arrayBuffer();
  const set = r.headers.get('set-cookie') || '';
  return { status: r.status, cookie: set.split(';')[0], attributes: set };
}

