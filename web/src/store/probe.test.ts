import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { forgetProbeSettings, loadProbeSettings, loadProbeSettingsOnce, saveProbeSettings } from './probe';
import { initialState, usePanel } from './panel';

interface Req { method: string; url: string; body: unknown }
let reqs: Req[] = [];
let reply: (r: Req) => { status: number; json: unknown };
const cfg = { auto_install: true, interval_secs: 15, public_url: 'https://p.example' };

beforeEach(() => {
  vi.useFakeTimers();
  usePanel.setState(initialState());
  forgetProbeSettings();
  reqs = [];
  reply = (r) => ({ status: 200, json: r.method === 'PUT' ? r.body : cfg });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const r: Req = { method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : null };
    reqs.push(r);
    const a = reply(r);
    return new Response(JSON.stringify(a.json), { status: a.status });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the settings are asked for once per login', async () => {
  await loadProbeSettingsOnce();
  await loadProbeSettingsOnce();
  expect(reqs).toHaveLength(1);
  expect(usePanel.getState().probeCfg).toEqual(cfg);
  forgetProbeSettings();
  await loadProbeSettingsOnce();
  expect(reqs).toHaveLength(2);
});

test('a failed first request is asked again', async () => {
  reply = () => ({ status: 500, json: { error: 'x' } });
  await expect(loadProbeSettingsOnce()).rejects.toThrow();
  reply = () => ({ status: 200, json: cfg });
  await loadProbeSettingsOnce();
  expect(usePanel.getState().probeCfg).toEqual(cfg);
});

test('a change shows at once, is saved whole, told, and the settings are asked again', async () => {
  usePanel.setState({ probeCfg: cfg });
  const p = saveProbeSettings({ interval_secs: 30 });
  expect(usePanel.getState().probeCfg?.interval_secs).toBe(30);
  await p;
  expect(reqs[0]).toEqual({ method: 'PUT', url: '/api/probe/settings', body: { ...cfg, interval_secs: 30 } });
  expect(usePanel.getState().toast).toMatchObject({ msg: '已保存', type: 'success' });
  await vi.waitFor(() => { expect(reqs.at(-1)).toMatchObject({ method: 'GET' }); });
  // the panel's answer to the last question stands
  await vi.waitFor(() => { expect(usePanel.getState().probeCfg).toEqual(cfg); });
});

test('a refused change is told and taken back by the next question', async () => {
  usePanel.setState({ probeCfg: cfg });
  reply = (r) => (r.method === 'PUT' ? { status: 400, json: { error: '上报间隔需在 5～300 秒之间' } } : { status: 200, json: cfg });
  await saveProbeSettings({ interval_secs: 1 });
  expect(usePanel.getState().toast).toMatchObject({ msg: '上报间隔需在 5～300 秒之间', type: 'error' });
  await vi.waitFor(() => { expect(usePanel.getState().probeCfg).toEqual(cfg); });
});

test('settings without an address on a page that is not https stay as they are', async () => {
  reply = () => ({ status: 200, json: { ...cfg, public_url: '' } });
  await loadProbeSettings();
  expect(reqs.filter((r) => r.method === 'PUT')).toHaveLength(0);
});
