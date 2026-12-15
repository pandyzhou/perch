// Checks the MCP tab of the React front end (web/src/pages/mcp): the five switches (each is saved with a PUT and
// kept; a refusal is told and the box goes back), the token (made at once while there is none; asked about first
// when there is one, and a cancel makes none), the new token shown only this once, the three client settings
// with the address and the token (and the placeholder without one), the copy buttons, and a failed load.
// usage: node web/cdp_mcp.mjs <out-dir> [phone] [dark]   (mock: fresh, with MOCK_WEB_DIST=../web/dist, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot, fullShot } = b;
const { check, summary } = checks();
const until = untilFn(ev);
await pageSetup(b, dark);

const CG = 'window.__cg.store.getState()';
const TOKEN = 'cgm_9fK2xQ7LmP4vT8sR1wZ6yB3nD5hJ0cA2eG8uI4oM'; // what the mock's POST /api/mcp/token answers
async function open(ready = `${CG}.mcp !== null`) {
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${BASE}/#mcp` });
  await sleep(300);
  await until(`!!window.__cg && ${CG}.auth === 'app' && !!document.querySelector('nav.tabs button[data-tab]') && (${ready})`, 20000, 200);
  await sleep(400);
}
const IDS = { enabled: 'mcp-enabled', allow_query: 'mcp-allow-query', allow_control: 'mcp-allow-control', allow_exec: 'mcp-allow-exec', allow_config: 'mcp-allow-config' };
const boxes = () => ev(`Object.fromEntries(Object.entries(${JSON.stringify(IDS)}).map(([k, id]) => [k, document.getElementById(id).checked]))`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const dialogs = () => ev(`document.querySelectorAll('[role="dialog"]').length`);
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).textContent`);
const toastNow = () => ev(`(() => { const t = document.getElementById('toast'); return { text: t.textContent, error: t.classList.contains('error'), success: t.classList.contains('success'), shown: !t.classList.contains('hidden') }; })()`);
const serverMcp = () => ev(`fetch('/api/mcp').then((r) => r.json())`);
const noOverflow = () => ev(`(() => { const d = document.documentElement; return d.scrollWidth <= d.clientWidth + 1; })()`);
const origin = BASE;

// ---------- the page as it opens: no token, MCP off ----------
await open();
check('the tab opens (button active, section shown)', await ev(`document.querySelector('nav.tabs button[data-tab=mcp]').classList.contains('active') && getComputedStyle(document.getElementById('tab-mcp')).display !== 'none'`));
check('three cards: MCP 接入, 访问令牌, 客户端配置', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-mcp h2')).map((h) => h.textContent)`)) === JSON.stringify(['MCP 接入', '访问令牌', '客户端配置']));
const first = await boxes();
check('the switches show what the panel holds: MCP off, the four permissions on', JSON.stringify(first) === JSON.stringify({ enabled: false, allow_query: true, allow_control: true, allow_exec: true, allow_config: true }), JSON.stringify(first));
check('the words of the switches', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-mcp input[type=checkbox]')).map((c) => c.parentElement.textContent.trim())`)) === JSON.stringify(['启用 MCP 服务', '查询', '控制任务', '执行代码', '修改配置']) && (await ev(`document.querySelector('[data-part="mcp-perm-label"]').textContent`)) === '允许 AI');
check('no token yet: the note says so, no token box', (await text('#mcp-token-state')) === '还没有令牌，生成后即可启用。' && (await ev(`document.getElementById('mcp-token-box').hidden`)));
const ph = await ev(`({ cc: document.getElementById('mcp-snip-cc').textContent, json: document.getElementById('mcp-snip-json').textContent, url: document.getElementById('mcp-snip-url').textContent })`);
check('the settings carry the address and the placeholder 「<令牌>」 without a new token',
  ph.cc === `claude mcp add --transport http colab-grabber ${origin}/mcp --header "Authorization: Bearer <令牌>"`
  && JSON.stringify(JSON.parse(ph.json)) === JSON.stringify({ mcpServers: { 'colab-grabber': { url: `${origin}/mcp`, headers: { Authorization: 'Bearer <令牌>' } } } })
  && ph.json.startsWith('{\n  "mcpServers"')
  && ph.url === `${origin}/mcp/<令牌>`, JSON.stringify(ph));
check('the generate button is there, enabled', (await text('#btn-mcp-token')) === '生成新令牌' && (await ev(`!document.getElementById('btn-mcp-token').disabled`)));
check('no overflow', await noOverflow());
await fullShot(join(out, 'initial.png'));

// ---------- the token: none yet, so it is made at once ----------
await ev(`document.getElementById('btn-mcp-token').click(); true`);
await until(`${CG}.mcpToken !== null`, 5000, 100);
await sleep(300);
check('no token yet: no question, one POST', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/mcp\/token$/)).length === 1);
const t1 = await toastNow();
check('the toast says the token is made and MCP on', t1.success && t1.text === '已生成新令牌，MCP 已启用', JSON.stringify(t1));
check('the new token is shown (once): the box, the note, the value', !(await ev(`document.getElementById('mcp-token-box').hidden`)) && (await text('#mcp-token-state')) === '新令牌只显示这一次，请现在复制保存：' && (await ev(`document.getElementById('mcp-token').value`)) === TOKEN && (await ev(`document.getElementById('mcp-token').readOnly`)));
check('MCP is on now (the box follows the answer)', (await boxes()).enabled === true && (await serverMcp()).enabled === true);
check('the store has the settings and the token', await ev(`${CG}.mcp.has_token === true && ${CG}.mcpToken === ${JSON.stringify(TOKEN)}`));
const sn = await ev(`({ cc: document.getElementById('mcp-snip-cc').textContent, json: document.getElementById('mcp-snip-json').textContent, url: document.getElementById('mcp-snip-url').textContent })`);
check('the three settings carry the token',
  sn.cc === `claude mcp add --transport http colab-grabber ${origin}/mcp --header "Authorization: Bearer ${TOKEN}"`
  && JSON.stringify(JSON.parse(sn.json)) === JSON.stringify({ mcpServers: { 'colab-grabber': { url: `${origin}/mcp`, headers: { Authorization: `Bearer ${TOKEN}` } } } })
  && sn.url === `${origin}/mcp/${TOKEN}`, JSON.stringify(sn));
check('no overflow (token shown)', await noOverflow());
await fullShot(join(out, 'token.png'));

// ---------- the copy buttons ----------
await ev(`(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } }); return true; })()`);
const copyBtns = await ev(`Array.from(document.querySelectorAll('#tab-mcp [data-copy]')).map((x) => [x.dataset.copy, x.textContent])`);
check('four copy buttons, 复制, each for its own text', JSON.stringify(copyBtns) === JSON.stringify([['#mcp-token', '复制'], ['#mcp-snip-cc', '复制'], ['#mcp-snip-json', '复制'], ['#mcp-snip-url', '复制']]), JSON.stringify(copyBtns));
for (const [sel, expected] of [['#mcp-token', TOKEN], ['#mcp-snip-cc', sn.cc], ['#mcp-snip-json', sn.json], ['#mcp-snip-url', sn.url]]) {
  await ev(`window.__copied = []; document.querySelector('[data-copy="${sel}"]').click(); true`);
  await sleep(200);
  const got = await ev(`window.__copied`);
  const t = await toastNow();
  check(`copy ${sel}: the text goes to the clipboard, the toast says 已复制`, got.length === 1 && got[0] === expected && t.success && t.text === '已复制', JSON.stringify([got, t]));
}
// without permission to the clipboard the old way is tried, and a toast tells the outcome either way
await ev(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }); document.querySelector('[data-copy="#mcp-snip-url"]').click(); true`);
await sleep(300);
const tf = await toastNow();
check('a clipboard that refuses: a toast says whether the fallback worked', ['已复制', '复制失败，请手动选中复制'].includes(tf.text) && (tf.text === '已复制' ? tf.success : tf.error), JSON.stringify(tf));

// ---------- a token exists: a new one is asked about first ----------
const btnDisabled = () => ev(`document.getElementById('btn-mcp-token').disabled`);
await ev(`document.getElementById('btn-mcp-token').click(); true`);
await sleep(400);
check('an existing token: the question shows (请确认, the warning, 取消 and 确定 in grape)', await ev(`(() => { const d = document.querySelector('[role="dialog"]'); if (!d) return false; const bs = Array.from(d.querySelectorAll('button')).map((x) => x.textContent); return d.querySelector('h2').textContent === '请确认' && d.querySelector('[data-part="modal-msg"]').textContent === '生成新令牌后旧令牌立即失效，已配置的 AI 客户端需要换成新令牌。确定？' && bs.join() === '取消,确定' && getComputedStyle(d.querySelector('button[type=submit]')).backgroundColor === 'rgb(95, 39, 205)'; })()`));
check('the focus is on 确定, the generate button waits (disabled)', (await ev(`document.activeElement.textContent`)) === '确定' && (await btnDisabled()));
await shot(join(out, 'confirm.png'));
await ev(`Array.from(document.querySelectorAll('[role="dialog"] button')).find((x) => x.textContent === '取消').click(); true`);
await sleep(300);
check('取消: no second POST, the dialog is gone, the button works again, the token is as it was', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/mcp\/token$/)).length === 1 && !(await btnDisabled()) && (await ev(`document.getElementById('mcp-token').value`)) === TOKEN);
await ev(`document.getElementById('btn-mcp-token').click(); true`);
await sleep(300);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(300);
check('Escape asks nothing more and makes no token', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/mcp\/token$/)).length === 1 && !(await btnDisabled()));
await ev(`document.getElementById('btn-mcp-token').click(); true`);
await sleep(300);
await ev(`(() => { const d = document.querySelector('[data-part="modal-backdrop"]'); d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`);
await sleep(300);
check('a click on the veil is a 取消 too', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/mcp\/token$/)).length === 1);
await ev(`document.getElementById('btn-mcp-token').click(); true`);
await sleep(300);
await ev(`document.querySelector('[role="dialog"] button[type=submit]').click(); true`);
await until(`window.__reqs.filter((r) => /POST .*\\/api\\/mcp\\/token$/.test(r[1] + ' ' + r[0])).length === 2`, 5000, 100);
await sleep(400);
check('确定: a second POST, the dialog is gone, the button works again', (await dialogs()) === 0 && (await reqs(/POST .*\/api\/mcp\/token$/)).length === 2 && !(await btnDisabled()));
check('the token box still shows the (new) token', !(await ev(`document.getElementById('mcp-token-box').hidden`)) && (await ev(`document.getElementById('mcp-token').value`)) === TOKEN);

// ---------- the five switches ----------
const expected = { ...(await boxes()) };
const keys = Object.keys(IDS);
for (const k of keys) {
  expected[k] = !expected[k];
  await ev(`window.__reqs = []; document.getElementById(${JSON.stringify(IDS[k])}).click(); true`);
  await until(`window.__reqs.some((r) => r[1] === 'PUT')`, 5000, 100);
  await sleep(400);
  const put = await reqs(/PUT .*\/api\/mcp$/);
  const body = put.length ? JSON.parse(put[0][2]) : null;
  const t = await toastNow();
  check(`${IDS[k]}: one PUT with all five switches, this one changed`, put.length === 1 && body && JSON.stringify(body) === JSON.stringify(expected), JSON.stringify([put.length, body, expected]));
  check(`${IDS[k]}: the toast says 已保存, the box keeps its new value, the panel holds it`, t.success && t.text === '已保存' && JSON.stringify(await boxes()) === JSON.stringify(expected)
    && JSON.stringify((({ has_token, ...rest }) => rest)(await serverMcp())) === JSON.stringify(expected), JSON.stringify([t, await boxes()]));
}
check('the token note and the token are untouched by the switches', (await text('#mcp-token-state')) === '新令牌只显示这一次，请现在复制保存：' && (await ev(`document.getElementById('mcp-token').value`)) === TOKEN);

// ---------- a refused save: told, and the box goes back ----------
await ev(`window.__reqs = []; window.__fail = { re: '^PUT /api/mcp', status: 500, error: '保存失败：试一试', delay: 800 }; true`);
const beforeFail = await boxes();
await ev(`document.getElementById('mcp-allow-exec').click(); true`);
await sleep(150);
const during = await boxes();
await until(`document.getElementById('toast').classList.contains('error')`, 5000, 100);
await sleep(300);
const tfail = await toastNow();
check('a refused save: an error toast with the panel\'s words', tfail.error && tfail.text === '保存失败：试一试', JSON.stringify(tfail));
check('the box showed the change at once and went back after the refusal', during.allow_exec === !beforeFail.allow_exec && JSON.stringify(await boxes()) === JSON.stringify(beforeFail), JSON.stringify([beforeFail, during, await boxes()]));
check('the store was not changed by the refusal', JSON.stringify(await ev(`(({ has_token, ...r }) => r)(${CG}.mcp)`)) === JSON.stringify(beforeFail));
await ev(`window.__fail = null; true`);
await shot(join(out, 'refused.png'));

// ---------- a reload: the token is not shown again ----------
await open();
check('after a reload: the note says a token is set, no token box, no token in the page', (await text('#mcp-token-state')) === '已设置令牌。令牌只在生成时显示，忘记了可以重新生成（旧令牌会失效）。' && (await ev(`document.getElementById('mcp-token-box').hidden`)) && !(await ev(`document.body.innerHTML.includes(${JSON.stringify(TOKEN)})`)));
check('after a reload: the settings are the saved ones, with the placeholder', JSON.stringify(await boxes()) === JSON.stringify(beforeFail) && (await text('#mcp-snip-url')) === `${origin}/mcp/<令牌>`);
check('after a reload: the new token is asked about (a token exists)', await (async () => {
  await ev(`document.getElementById('btn-mcp-token').click(); true`);
  await sleep(300);
  const d = await dialogs();
  await ev(`Array.from(document.querySelectorAll('[role="dialog"] button')).find((x) => x.textContent === '取消').click(); true`);
  await sleep(200);
  return d === 1 && (await dialogs()) === 0;
})());

// ---------- the settings could not be read ----------
await ev(`sessionStorage.setItem('cg-fail', ${JSON.stringify(JSON.stringify({ re: '^GET /api/mcp$', status: 500, error: '读取失败：试一试' }))}); true`);
await open(`${CG}.stream === 'open'`);
await sleep(1200);
const tload = await toastNow();
check('a settings load that fails: an error toast, nothing written into the page', tload.error && tload.text === '读取失败：试一试'
  && (await text('#mcp-token-state')) === '-' && (await ev(`document.getElementById('mcp-snip-cc').textContent`)) === '' && Object.values(await boxes()).every((v) => v === false), JSON.stringify([tload, await boxes()]));
await ev(`sessionStorage.removeItem('cg-fail'); true`);

check('no page errors', b.errors.filter((e) => !/status of 500|Failed to load resource/.test(e)).length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
