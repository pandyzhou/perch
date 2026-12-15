// Checks the 「API」 tab of the React front end (web/src/pages/api): tab order, models, tokens (create with the
// secret shown once, rename, revoke, delete), per-day usage, usage raised by a real /v1 call, the how-to, no
// horizontal overflow. It is e2e/cdp_apitab.mjs of the old front end moved over: the same assertions, found by
// id, role and data-part instead of the old classes and globals. What that script also checked on the 插件 page
// (the settings line, the OpenAI line, the pattern refusal, plugBlocker, enabledPlugins) stays there until that
// page moves over.
// usage: node web/cdp_apitab.mjs <out-dir> [phone] [dark]
//   (mock: MOCK_CHAT=1, fresh, with MOCK_WEB_DIST=../web/dist, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MOCK = BASE;
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot, fullShot } = b;
const { check, summary } = checks();
const until = untilFn(ev);
await pageSetup(b, dark);

const CG = 'window.__cg.store.getState()';
async function open(hash, ready) {
  // a real load each time (about:blank in between: a change of the hash alone would not reload the page)
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${MOCK}/${hash}` });
  await sleep(300);
  await until(`!!window.__cg && ${CG}.auth === 'app' && !!document.querySelector('nav.tabs button[data-tab]') && !!${CG}.plugins && !!${CG}.machines && (${ready})`, 20000, 250);
  await sleep(500);
}
const rowsJs = `Array.from(document.querySelectorAll('#api-tokens [data-part="api-tok"]'))`;
const nameOf = (r) => `${r}.querySelector('[data-part="api-name"]').textContent`;
const names = () => ev(`${rowsJs}.map((r) => ${nameOf('r')})`);
const rowOf = (name) => `(${rowsJs}.find((r) => ${nameOf('r')} === ${JSON.stringify(name)}))`;
const clickIn = (name, label) => ev(`(() => { const r = ${rowOf(name)}; const b = Array.from(r.querySelectorAll('[data-part="api-ops"] button')).find((x) => x.textContent === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`);
const topModal = `Array.from(document.querySelectorAll('[role="dialog"]')).pop()`;
const submitModal = () => ev(`(() => { ${topModal}.querySelector('button[type=submit]').click(); return true; })()`);
const cancelModal = () => ev(`(() => { ${topModal}.querySelector('[data-part="row"] button[type=button]').click(); return true; })()`);
const setInput = (sel, v) => ev(`(() => { const x = document.querySelector(${JSON.stringify(sel)}); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const noOverflow = () => ev(`(() => { const d = document.documentElement; const wide = Array.from(document.querySelectorAll('#tab-api [data-part="card"], [role="dialog"]')).filter((c) => c.getBoundingClientRect().right > innerWidth + 1).length; return d.scrollWidth <= d.clientWidth + 1 && wide === 0; })()`);
const rowInfo = (name) => ev(`(() => { const r = ${rowOf(name)}; if (!r) return null; return { state: r.querySelector('[data-part="mon-state"]').textContent, ops: Array.from(r.querySelectorAll('[data-part="api-ops"] button')).map((x) => x.textContent), cells: Array.from(r.querySelectorAll('td')).map((t) => t.textContent) }; })()`);
const dialogs = () => ev(`document.querySelectorAll('[data-part="modal-backdrop"]').length`);

// ---------- the tab ----------
await open('#api', `document.querySelectorAll('#api-tokens [data-part="api-tok"]').length > 0`);
await ev(`fetch('/mock/llm?reset=1&ms=2').then(() => true)`);
const order = await ev(`Array.from(document.querySelectorAll('nav.tabs button[data-tab]')).map((x) => x.dataset.tab)`);
check('tab 「API」 is right after MCP', order.indexOf('api') === order.indexOf('mcp') + 1 && order.indexOf('mcp') >= 0, order.join());
check('the tab opens (button active, section shown)', await ev(`document.querySelector('nav.tabs button[data-tab=api]').classList.contains('active') && getComputedStyle(document.getElementById('tab-api')).display !== 'none'`));
const base = await ev(`document.querySelector('#api-base input').value`);
check('base address = origin + /v1, with a copy button', base === `${MOCK}/v1` && (await ev(`document.querySelector('#api-base button').textContent`)) === '复制', base);
const models = await ev(`Array.from(document.querySelectorAll('#api-models [data-part="api-model"]')).map((m) => m.textContent)`);
check('models: one with machines, context, vision', models.length === 1 && models[0].includes('qwen3-8b') && /1 台机器/.test(models[0]) && /上下文 \d+k/.test(models[0]) && models[0].includes('能看图'), JSON.stringify(models));
check('seed tokens listed', JSON.stringify(await names()) === JSON.stringify(['Cherry Studio', '旧脚本']), JSON.stringify(await names()));
const seed1 = await rowInfo('Cherry Studio');
const seed2 = await rowInfo('旧脚本');
check('seed rows: status, prefix, usage', seed1.state === '使用中' && seed2.state === '已吊销' && /^cgk-MockSeed…$/.test(seed1.cells[1]) && /^\d+ \/ [\d.]+k? \/ [\d.]+k?/.test(seed1.cells[5]), JSON.stringify([seed1.cells, seed2.cells]));
check('delete only for revoked tokens (and revoke only for active)', seed1.ops.join() === '用量,改名,吊销' && seed2.ops.join() === '用量,改名,删除记录', JSON.stringify([seed1.ops, seed2.ops]));
check('no overflow (tab)', await noOverflow());
await fullShot(join(out, 'tab.png'));

// ---------- create: the secret shows once ----------
await ev(`(document.getElementById('api-new').click(), true)`);
await sleep(300);
check('create asks for a name', (await ev(`${topModal}.querySelector('h2').textContent`)) === '新建令牌' && (await ev(`${topModal}.querySelector('input').placeholder`)).includes('Cherry Studio'));
await setInput('[role="dialog"] input', 'Chatbox');
await submitModal();
await sleep(800);
const secret = await ev(`(() => { const i = document.querySelector('[data-part="api-secret"]'); return i ? i.value : null; })()`);
check('the secret is shown: cgk- + 40, copy button, the warning', secret && /^cgk-[A-Za-z0-9]{40}$/.test(secret)
  && (await ev(`document.querySelector('[role="dialog"] [data-part="api-copy"]').textContent`)) === '复制'
  && (await ev(`document.querySelector('[data-part="api-warn"]').textContent`)) === '这个令牌只显示这一次：关掉以后就看不到了，丢了可以再建一个', secret);
check('no overflow (secret dialog)', await noOverflow());
await shot(join(out, 'secret.png'));
await submitModal();
await sleep(500);
check('the dialog closes; the list has the new token with its prefix', (await dialogs()) === 0 && (await names()).includes('Chatbox')
  && (await rowInfo('Chatbox')).cells[1] === `${secret.slice(0, 12)}…` && (await rowInfo('Chatbox')).cells[3] === '从未', JSON.stringify(await rowInfo('Chatbox')));
check('the page text does not keep the secret', !(await ev(`document.body.innerText.includes(${JSON.stringify(secret)}) || document.body.innerHTML.includes(${JSON.stringify(secret)})`)));
check('a duplicate name is refused (toast, no second row)', await (async () => {
  await ev(`(document.getElementById('api-new').click(), true)`); await sleep(200);
  await setInput('[role="dialog"] input', 'Chatbox'); await submitModal(); await sleep(600);
  const t = await ev(`document.getElementById('toast').textContent`);
  return t.includes('已经有叫这个名字') && (await names()).filter((n) => n === 'Chatbox').length === 1;
})());
await open('#api', `document.querySelectorAll('#api-tokens [data-part="api-tok"]').length > 0`);
check('after a reload no secret is shown anywhere', (await ev(`!document.querySelector('[data-part="api-secret"]') && !document.body.innerHTML.includes(${JSON.stringify(secret)})`)) && (await names()).includes('Chatbox'));

// ---------- rename ----------
await clickIn('Chatbox', '改名');
await sleep(300);
check('rename starts with the current name', (await ev(`${topModal}.querySelector('input').value`)) === 'Chatbox');
await setInput('[role="dialog"] input', 'Chatbox 2');
await submitModal();
await sleep(800);
check('rename: PATCH sent, list shows the new name', (await names()).includes('Chatbox 2') && !(await names()).includes('Chatbox')
  && (await reqs(`/PATCH .*\\/api\\/openai\\/tokens\\/t_[^/]+$/`)).length === 1);

// ---------- revoke, with a confirm ----------
await clickIn('Chatbox 2', '吊销');
await sleep(300);
check('revoke asks first, with the warning text', (await ev(`${topModal}.querySelector('[data-part="modal-msg"]').textContent`)) === '吊销后用这个令牌的程序马上不能再用。确定？');
await cancelModal();
await sleep(300);
check('cancel: still in use', (await rowInfo('Chatbox 2')).state === '使用中' && (await reqs(`/POST .*\\/revoke$/`)).length === 0);
await clickIn('Chatbox 2', '吊销');
await sleep(300);
await submitModal();
await sleep(800);
const rv = await rowInfo('Chatbox 2');
check('revoke: status 已吊销, delete offered now', rv.state === '已吊销' && rv.ops.join() === '用量,改名,删除记录', JSON.stringify(rv));
// a revoked secret no longer works on /v1
const afterRevoke = await ev(`fetch('/v1/models', { headers: { Authorization: 'Bearer ' + ${JSON.stringify(secret)} } }).then((r) => r.status)`);
check('a revoked token is refused by /v1 (401)', afterRevoke === 401, String(afterRevoke));

// ---------- delete ----------
await clickIn('Chatbox 2', '删除记录');
await sleep(300);
check('delete asks first', (await ev(`${topModal}.querySelector('[data-part="modal-msg"]').textContent`)).includes('删除令牌「Chatbox 2」'));
await submitModal();
await sleep(800);
check('delete: the row is gone', !(await names()).includes('Chatbox 2') && JSON.stringify(await names()) === JSON.stringify(['Cherry Studio', '旧脚本']) && (await reqs(`/DELETE .*\\/api\\/openai\\/tokens\\/t_[^/]+$/`)).length === 1, JSON.stringify(await names()));

// ---------- per-day usage ----------
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
await ev(`(${rowOf('Cherry Studio')}.querySelector('[data-part="api-name"]').click(), true)`);
await sleep(800);
const us = await ev(`(() => { const box = document.getElementById('api-usage'); return { shown: !box.hidden, title: box.querySelector('h3').textContent, head: Array.from(box.querySelectorAll('th')).map((t) => t.textContent), rows: Array.from(box.querySelectorAll('tbody tr')).map((r) => Array.from(r.children).map((c) => c.textContent)) }; })()`);
const days = us.rows.map((r) => r[0]);
check('usage view: shown for the clicked row, 30 days, newest first, headers', us.shown && us.title.includes('Cherry Studio') && us.rows.length === 30 && days[0] === today && [...days].sort().reverse().join() === days.join() && us.head.join() === '日期,请求,失败,输入 token,输出 token', JSON.stringify([us.title, days.slice(0, 3), us.head]));
check('usage view: the seeded days have requests, the others zero', us.rows.filter((r) => r[1] !== '0').length === 4 && us.rows[0][1] === '10', JSON.stringify(us.rows.slice(0, 5)));
check('no overflow (usage open)', await noOverflow());
await fullShot(join(out, 'usage.png'));

// ---------- a real /v1 call raises the usage after the openai event ----------
// the old script wrapped window.apiOnEvent; here a second event stream of the page counts the `openai` events
await ev(`(() => { window.__ae = 0; const es = new EventSource('/api/events'); es.addEventListener('openai', () => { window.__ae += 1; }); window.__es = es; return true; })()`);
const useCell = `${rowOf('Cherry Studio')}.querySelector('[data-part="api-use"]').textContent`;
const before = JSON.parse((await ev(`(${useCell})`)).split(' / ')[0] || '0');
const seedSecret = await ev(`fetch('/mock/chatstate').then((r) => r.json()).then((j) => j.seed_token)`);
const call = await ev(`fetch('/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + ${JSON.stringify(seedSecret)}, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'qwen3-8b', messages: [{ role: 'user', content: 'hi' }] }) }).then((r) => r.status)`);
check('a /v1/chat/completions call with the seed token works', call === 200, String(call));
let after = before;
for (let i = 0; i < 30 && after === before; i++) {
  await sleep(500);
  after = parseInt(await ev(useCell), 10);
}
check('the openai event reached the tab and the usage rose (today)', (await ev(`window.__ae`)) >= 1 && after === before + 1, `before ${before} after ${after}`);
await sleep(600);
check('the open usage view refreshed too (today row)', (await ev(`document.querySelector('#api-usage tbody tr td:nth-child(2)').textContent`)) === String(before + 1));
await ev(`window.__es.close(); true`);

// ---------- how to use: three shapes; Claude Code without /v1, Codex on Responses ----------
const ht = await ev(`(() => { const d = document.getElementById('api-howto'); d.open = true; return { title: document.querySelector('#tab-api h2').textContent, summary: d.querySelector('summary').textContent, pres: Array.from(d.querySelectorAll('pre')).map((x) => x.textContent), text: d.textContent, snips: Array.from(d.querySelectorAll('[data-part="snip"]')).map((s) => !!s.querySelector('button')) }; })()`);
const claudeSnip = ht.pres.find((p) => p.includes('ANTHROPIC_BASE_URL')) || '';
const codexSnip = ht.pres.find((p) => p.includes('model_providers.colab')) || '';
check('how-to: the card says 对话接口, the three shapes with their addresses, x-api-key', ht.title === '对话接口' && ht.summary.includes('Claude Code') && ht.summary.includes('Codex') && ['/v1/chat/completions', '/v1/responses', '/v1/messages'].every((p) => ht.text.includes(MOCK + p)) && ht.text.includes('x-api-key'), JSON.stringify([ht.title, ht.summary]));
check('how-to: Claude Code points at the panel without /v1, with the token and the models', claudeSnip.includes(`ANTHROPIC_BASE_URL="${MOCK}"\n`) && claudeSnip.includes('ANTHROPIC_AUTH_TOKEN="cgk-') && claudeSnip.includes('ANTHROPIC_DEFAULT_HAIKU_MODEL=') && claudeSnip.trim().endsWith('claude'), claudeSnip);
check('how-to: Codex on the Responses shape at /v1, the token from COLAB_API_KEY', codexSnip.includes(`base_url = "${MOCK}/v1"`) && codexSnip.includes('wire_api = "responses"') && codexSnip.includes('env_key = "COLAB_API_KEY"') && ht.text.includes('export COLAB_API_KEY='), codexSnip);
check('how-to: four snippets (curl, Python, Claude Code, Codex), each with a copy button', ht.snips.length === 4 && ht.snips.every(Boolean), JSON.stringify(ht.snips));
check('no overflow (how-to open)', await noOverflow());
await fullShot(join(out, 'howto.png'));

// ---------- what the new page adds to those: the pieces of the old page that were only in its code ----------
check('the usage view closes with 关闭, and its row is no longer marked', await (async () => {
  await ev(`document.querySelector('[data-part="api-usage-close"]').click(); true`);
  await sleep(200);
  return (await ev(`document.getElementById('api-usage').hidden`)) && (await ev(`!document.querySelector('#api-tokens [data-open="true"]')`));
})());
check('the how-to stays open while the list is drawn again', await (async () => {
  await ev(`fetch('/mock/push?event=openai&data=%7B%7D').then(() => true)`);
  await sleep(1800);
  return await ev(`document.getElementById('api-howto').open === true`);
})());

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
