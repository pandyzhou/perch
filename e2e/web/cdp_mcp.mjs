// The MCP tab shows only the three ready-to-copy client settings. It reads one stable token on entry.
// usage: node web/cdp_mcp.mjs <out-dir> [phone] [dark] (fresh mock via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, fullShot } = b;
const { check, summary } = checks();
const until = untilFn(ev);
await pageSetup(b, dark);

const tab = (id) => ev(`document.querySelector('nav.tabs button[data-tab=${id}]').click(); true`);
const rendered = `!!document.getElementById('mcp-snip-url')`;
const requests = () => ev(`window.__reqs.filter(([url]) => url.startsWith('/api/mcp')).map(([url, method]) => method + ' ' + url)`);
const snippets = () => ev(`Array.from(document.querySelectorAll('#tab-mcp pre'), (p) => p.textContent)`);
const noOverflow = () => ev(`document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`);

await send('Page.navigate', { url: `${BASE}/#dashboard` });
await until(`window.__cg?.store.getState().statusLoaded && !!document.querySelector('nav.tabs button[data-tab=mcp]')`);
check('the dashboard does not fetch or render the credential', (await requests()).length === 0 && !(await ev(rendered)));
await tab('mcp');
await until(rendered);
check('the MCP section is active', await ev(`document.querySelector('nav.tabs button[data-tab=mcp]').classList.contains('active') && getComputedStyle(document.getElementById('tab-mcp')).display !== 'none'`));
check('only 客户端配置, without switches or token controls', await ev(`Array.from(document.querySelectorAll('#tab-mcp h2'), (h) => h.textContent).join() === '客户端配置' && !document.querySelector('#tab-mcp input, #tab-mcp button:not([data-copy])')`));
check('opening the tab only reads the credential', (await requests()).join() === 'GET /api/mcp');
const token = await ev(`fetch('/api/mcp').then(r => r.json()).then(j => j.token)`);
const [command, json, url] = await snippets();
check('the three settings contain the same usable token and current address',
  /^cgm_[a-zA-Z0-9]{40}$/.test(token)
  && command === `claude mcp add --transport http colab-grabber ${BASE}/mcp --header "Authorization: Bearer ${token}"`
  && json === JSON.stringify({ mcpServers: { 'colab-grabber': { url: `${BASE}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
  && url === `${BASE}/mcp/${token}`);
check('no horizontal overflow', await noOverflow());
await fullShot(join(out, 'client-settings.png'));

await ev(`window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } }); true`);
const copyBtns = await ev(`Array.from(document.querySelectorAll('#tab-mcp [data-copy]')).map((x) => [x.dataset.copy, x.textContent])`);
check('one copy button for each setting', JSON.stringify(copyBtns) === JSON.stringify([['#mcp-snip-cc', '复制'], ['#mcp-snip-json', '复制'], ['#mcp-snip-url', '复制']]));
for (const [sel, expected] of [['#mcp-snip-cc', command], ['#mcp-snip-json', json], ['#mcp-snip-url', url]]) {
  await ev(`window.__copied = []; document.querySelector('[data-copy="${sel}"]').click(); true`);
  await until(`window.__copied.length && document.getElementById('toast').textContent === '已复制'`);
  const got = await ev(`window.__copied`);
  check(`copy ${sel} includes the actual token`, got.length === 1 && got[0] === expected);
}
await ev(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }); document.querySelector('[data-copy="#mcp-snip-url"]').click(); true`);
await until('window.__toastLog.length >= 4');
check('the clipboard fallback reports its outcome', await ev(`['已复制', '复制失败，请手动选中复制'].includes(window.__toastLog.at(-1)?.msg)`));

await tab('dashboard');
await until(`!${rendered}`);
check('leaving the tab clears the token from the page and it was not saved in browser storage',
  await ev(`![document.body.innerHTML, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(s => s.includes(${JSON.stringify(token)}))`));
await tab('mcp');
await until(rendered);
const same = async () => JSON.stringify(await snippets()) === JSON.stringify([command, json, url]);
check('returning to the tab keeps all three settings intact', await same() && (await requests()).every((r) => r === 'GET /api/mcp'));
await send('Page.navigate', { url: 'about:blank' });
await sleep(150);
await send('Page.navigate', { url: `${BASE}/#mcp` });
await until(rendered);
check('a fresh page gets the same token without a write', await same() && (await requests()).join() === 'GET /api/mcp');

await tab('dashboard');
await until(`!${rendered}`);
await ev(`window.__fail = { re: '^GET /api/mcp$', status: 500, error: '读取失败' }; true`);
await tab('mcp');
check('a failed read shows the error and no unusable copy buttons',
  await until(`document.getElementById('tab-mcp').textContent.includes('读取失败') && !document.querySelector('#tab-mcp [data-copy]')`));
await ev('window.__fail = null; true');
await tab('dashboard');
await until(`location.hash === '#dashboard'`);
await tab('mcp');
await until(rendered);
check('opening the tab again retries the read', await same());
check('no page errors', b.errors.filter((e) => !/status of 500|Failed to load resource/.test(e)).length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
