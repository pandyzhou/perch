// The whole MCP credential flow, including an upgrade from the last hash-only config.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HERE, call, check, login, startPanel } from './lib.mjs';

const legacy = 'previous-full-access-token';
const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const byUrl = (base, token) => call(base, 'POST', `/mcp/${token}`, { body: list });
const settings = (base, cookie) => call(base, 'GET', '/api/mcp', { cookie });

export async function checkMcp() {
  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-mcp-'));
  cpSync(join(HERE, 'data-2026-12-17'), dir, { recursive: true });
  let panel = await startPanel(dir, 18197);
  try {
    const { base } = panel;
    const { cookie } = await login(base);
    const first = await settings(base, cookie);
    const token = first.json?.token;
    check('only the admin can read the MCP token, with caching disabled',
      (await settings(base, '')).status === 401 && first.headers.get('cache-control') === 'no-store'
      && /^cgm_[a-zA-Z0-9]{40}$/.test(token) && Object.keys(first.json).join() === 'token');
    const next = await settings(base, (await login(base)).cookie);
    check('a second login sees the same token and a settings PUT cannot change permissions',
      next.json?.token === token && (await call(base, 'PUT', '/api/mcp', { cookie, body: { allow_exec: false } })).status === 405);
    await panel.stop();
    panel = await startPanel(dir, 18197);
    const again = await settings(base, cookie);
    check('the shown token and the previous full-access client survive a restart',
      again.json?.token === token && (await byUrl(base, legacy)).status === 200);
    const response = await fetch(`${base}/mcp`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(list),
    });
    const tools = (await response.json()).result?.tools?.map((t) => t.name);
    check('Bearer has all four permissions and the URL token works too',
      ['get_status', 'start_grab', 'run_code', 'update_config'].every((name) => tools?.includes(name))
      && (await byUrl(base, token)).status === 200);
    const rotated = await call(base, 'POST', '/api/mcp/token', { cookie, body: {} });
    const current = rotated.json?.token;
    const [old, previous, missing] = await Promise.all([
      byUrl(base, token), byUrl(base, legacy), call(base, 'POST', '/mcp', { cookie, body: list }),
    ]);
    check('explicit rotation revokes both prior credentials and the panel cookie alone never grants access',
      current && current !== token && rotated.headers.get('cache-control') === 'no-store'
      && (await settings(base, cookie)).json?.token === current && (await byUrl(base, current)).status === 200
      && [old, previous, missing].every((r) => r.status === 401));
    const logs = await call(base, 'GET', '/api/logs', { cookie });
    check('no MCP token in panel logs', [token, legacy, current].every((value) => !logs.text.includes(value) && !panel.log().includes(value)));
  } finally {
    await panel.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}
