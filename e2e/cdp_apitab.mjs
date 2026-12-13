// Checks the 「API」 tab (static/apitab.js) and the small glue of F4 on the mock: tab order, models, tokens
// (create with the secret shown once, rename, revoke, delete), per-day usage, usage raised by a real /v1 call,
// no horizontal overflow; on the 插件 page: the settings line, the OpenAI line, the pattern refusal, plugBlocker.
// usage: node cdp_apitab.mjs <out-dir> [phone] [dark]   (mock: MOCK_CHAT=1, fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const b = await browser(phone ? 9383 : 9384, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot, fullShot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); if (!ok) console.log('FAIL', name, String(detail).slice(0, 400)); };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); };` });

async function open(hash, ready) {
  await send('Page.navigate', { url: `${MOCK}/${hash}` });
  await sleep(300);
  for (let i = 0; i < 80; i++) {
    try { if (await ev(`!!document.querySelector('.tabs button') && !document.getElementById('app-view').classList.contains('hidden') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && (${ready})`)) break; } catch { /* loading */ }
    await sleep(250);
  }
  await sleep(500);
}
const rowsJs = `Array.from(document.querySelectorAll('#api-tokens .api-tok'))`;
const names = () => ev(`${rowsJs}.map((r) => r.querySelector('.api-name').textContent)`);
const rowOf = (name) => `(${rowsJs}.find((r) => r.querySelector('.api-name').textContent === ${JSON.stringify(name)}))`;
const clickIn = (name, label) => ev(`(() => { const r = ${rowOf(name)}; const b = Array.from(r.querySelectorAll('.api-ops button')).find((x) => x.textContent === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`);
const topModal = `Array.from(document.querySelectorAll('.modal')).pop()`;
const submitModal = () => ev(`(() => { ${topModal}.querySelector('button[type=submit]').click(); return true; })()`);
const cancelModal = () => ev(`(() => { ${topModal}.querySelector('.row.end button[type=button]').click(); return true; })()`);
const setInput = (sel, v) => ev(`(() => { const x = document.querySelector(${JSON.stringify(sel)}); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const noOverflow = () => ev(`(() => { const d = document.documentElement; const wide = Array.from(document.querySelectorAll('#tab-api .card, .modal')).filter((c) => c.getBoundingClientRect().right > innerWidth + 1).length; return d.scrollWidth <= d.clientWidth + 1 && wide === 0; })()`);
const rowInfo = (name) => ev(`(() => { const r = ${rowOf(name)}; if (!r) return null; return { state: r.querySelector('.mon-state').textContent, ops: Array.from(r.querySelectorAll('.api-ops button')).map((x) => x.textContent), cells: Array.from(r.querySelectorAll('td')).map((t) => t.textContent) }; })()`);

// ---------- the tab ----------
await open('#api', `document.querySelectorAll('#api-tokens .api-tok').length > 0`);
await ev(`fetch('/mock/llm?reset=1&ms=2').then(() => true)`);
const order = await ev(`Array.from(document.querySelectorAll('.tabs button')).map((x) => x.dataset.tab)`);
check('tab 「API」 is right after MCP', order.indexOf('api') === order.indexOf('mcp') + 1 && order.indexOf('mcp') >= 0, order.join());
check('the tab opens (button active, section shown)', await ev(`document.querySelector('.tabs button[data-tab=api]').classList.contains('active') && !document.getElementById('tab-api').classList.contains('hidden')`));
const base = await ev(`document.querySelector('#api-base input').value`);
check('base address = origin + /v1, with a copy button', base === `${MOCK}/v1` && (await ev(`document.querySelector('#api-base button').textContent`)) === '复制', base);
const models = await ev(`Array.from(document.querySelectorAll('#api-models .api-model')).map((m) => m.textContent)`);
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
await setInput('.modal input', 'Chatbox');
await submitModal();
await sleep(800);
const secret = await ev(`(() => { const i = document.querySelector('.api-secret'); return i ? i.value : null; })()`);
check('the secret is shown: cgk- + 40, copy button, the warning', secret && /^cgk-[A-Za-z0-9]{40}$/.test(secret)
  && (await ev(`document.querySelector('.api-secret-modal .api-copy').textContent`)) === '复制'
  && (await ev(`document.querySelector('.api-warn').textContent`)) === '这个令牌只显示这一次：关掉以后就看不到了，丢了可以再建一个', secret);
check('no overflow (secret dialog)', await noOverflow());
await shot(join(out, 'secret.png'));
await submitModal();
await sleep(500);
check('the dialog closes; the list has the new token with its prefix', (await ev(`document.querySelectorAll('.modal-backdrop').length`)) === 0 && (await names()).includes('Chatbox')
  && (await rowInfo('Chatbox')).cells[1] === `${secret.slice(0, 12)}…` && (await rowInfo('Chatbox')).cells[3] === '从未', JSON.stringify(await rowInfo('Chatbox')));
check('the page text does not keep the secret', !(await ev(`document.body.innerText.includes(${JSON.stringify(secret)}) || document.body.innerHTML.includes(${JSON.stringify(secret)})`)));
check('a duplicate name is refused (toast, no second row)', await (async () => {
  await ev(`(document.getElementById('api-new').click(), true)`); await sleep(200);
  await setInput('.modal input', 'Chatbox'); await submitModal(); await sleep(600);
  const t = await ev(`document.getElementById('toast').textContent`);
  return t.includes('已经有叫这个名字') && (await names()).filter((n) => n === 'Chatbox').length === 1;
})());
await open('#api', `document.querySelectorAll('#api-tokens .api-tok').length > 0`);
check('after a reload no secret is shown anywhere', (await ev(`!document.querySelector('.api-secret') && !document.body.innerHTML.includes(${JSON.stringify(secret)})`)) && (await names()).includes('Chatbox'));

// ---------- rename ----------
await clickIn('Chatbox', '改名');
await sleep(300);
check('rename starts with the current name', (await ev(`${topModal}.querySelector('input').value`)) === 'Chatbox');
await setInput('.modal input', 'Chatbox 2');
await submitModal();
await sleep(800);
check('rename: PATCH sent, list shows the new name', (await names()).includes('Chatbox 2') && !(await names()).includes('Chatbox')
  && (await reqs(`/PATCH .*\\/api\\/openai\\/tokens\\/t_[^/]+$/`)).length === 1);

// ---------- revoke, with a confirm ----------
await clickIn('Chatbox 2', '吊销');
await sleep(300);
check('revoke asks first, with the warning text', (await ev(`${topModal}.querySelector('.modal-msg').textContent`)) === '吊销后用这个令牌的程序马上不能再用。确定？');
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
check('delete asks first', (await ev(`${topModal}.querySelector('.modal-msg').textContent`)).includes('删除令牌「Chatbox 2」'));
await submitModal();
await sleep(800);
check('delete: the row is gone', !(await names()).includes('Chatbox 2') && JSON.stringify(await names()) === JSON.stringify(['Cherry Studio', '旧脚本']) && (await reqs(`/DELETE .*\\/api\\/openai\\/tokens\\/t_[^/]+$/`)).length === 1, JSON.stringify(await names()));

// ---------- per-day usage ----------
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
await ev(`(${rowOf('Cherry Studio')}.querySelector('.api-name').click(), true)`);
await sleep(800);
const us = await ev(`(() => { const box = document.getElementById('api-usage'); return { shown: !box.classList.contains('hidden'), title: box.querySelector('h3').textContent, head: Array.from(box.querySelectorAll('th')).map((t) => t.textContent), rows: Array.from(box.querySelectorAll('tbody tr')).map((r) => Array.from(r.children).map((c) => c.textContent)) }; })()`);
const days = us.rows.map((r) => r[0]);
check('usage view: shown for the clicked row, 30 days, newest first, headers', us.shown && us.title.includes('Cherry Studio') && us.rows.length === 30 && days[0] === today && [...days].sort().reverse().join() === days.join() && us.head.join() === '日期,请求,失败,输入 token,输出 token', JSON.stringify([us.title, days.slice(0, 3), us.head]));
check('usage view: the seeded days have requests, the others zero', us.rows.filter((r) => r[1] !== '0').length === 4 && us.rows[0][1] === '10', JSON.stringify(us.rows.slice(0, 5)));
check('no overflow (usage open)', await noOverflow());
await fullShot(join(out, 'usage.png'));

// ---------- a real /v1 call raises the usage after the openai event ----------
await ev(`(() => { window.__ae = 0; const o = window.apiOnEvent; window.apiOnEvent = (d) => { window.__ae += 1; return o(d); }; return true; })()`);
const before = JSON.parse((await ev(`(${rowOf('Cherry Studio')}.querySelector('.api-use').textContent)`)).split(' / ')[0] || '0');
const seedSecret = await ev(`fetch('/mock/chatstate').then((r) => r.json()).then((j) => j.seed_token)`);
const call = await ev(`fetch('/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + ${JSON.stringify(seedSecret)}, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'qwen3-8b', messages: [{ role: 'user', content: 'hi' }] }) }).then((r) => r.status)`);
check('a /v1/chat/completions call with the seed token works', call === 200, String(call));
let after = before;
for (let i = 0; i < 30 && after === before; i++) {
  await sleep(500);
  after = parseInt(await ev(`${rowOf('Cherry Studio')}.querySelector('.api-use').textContent`), 10);
}
check('the openai event reached the tab and the usage rose (today)', (await ev(`window.__ae`)) >= 1 && after === before + 1, `before ${before} after ${after}`);
await sleep(600);
check('the open usage view refreshed too (today row)', (await ev(`document.querySelector('#api-usage tbody tr td:nth-child(2)').textContent`)) === String(before + 1));

// ---------- how to use: three shapes; Claude Code without /v1, Codex on Responses ----------
const ht = await ev(`(() => { const d = document.getElementById('api-howto'); d.open = true; return { title: document.querySelector('#tab-api h2').textContent, summary: d.querySelector('summary').textContent, pres: Array.from(d.querySelectorAll('pre')).map((x) => x.textContent), text: d.textContent, snips: Array.from(d.querySelectorAll('.snip')).map((s) => !!s.querySelector('button')) }; })()`);
const claudeSnip = ht.pres.find((p) => p.includes('ANTHROPIC_BASE_URL')) || '';
const codexSnip = ht.pres.find((p) => p.includes('model_providers.colab')) || '';
check('how-to: the card says 对话接口, the three shapes with their addresses, x-api-key', ht.title === '对话接口' && ht.summary.includes('Claude Code') && ht.summary.includes('Codex') && ['/v1/chat/completions', '/v1/responses', '/v1/messages'].every((p) => ht.text.includes(MOCK + p)) && ht.text.includes('x-api-key'), JSON.stringify([ht.title, ht.summary]));
check('how-to: Claude Code points at the panel without /v1, with the token and the models', claudeSnip.includes(`ANTHROPIC_BASE_URL="${MOCK}"\n`) && claudeSnip.includes('ANTHROPIC_AUTH_TOKEN="cgk-') && claudeSnip.includes('ANTHROPIC_DEFAULT_HAIKU_MODEL=') && claudeSnip.trim().endsWith('claude'), claudeSnip);
check('how-to: Codex on the Responses shape at /v1, the token from COLAB_API_KEY', codexSnip.includes(`base_url = "${MOCK}/v1"`) && codexSnip.includes('wire_api = "responses"') && codexSnip.includes('env_key = "COLAB_API_KEY"') && ht.text.includes('export COLAB_API_KEY='), codexSnip);
check('how-to: four snippets (curl, Python, Claude Code, Codex), each with a copy button', ht.snips.length === 4 && ht.snips.every(Boolean), JSON.stringify(ht.snips));
check('no overflow (how-to open)', await noOverflow());
await fullShot(join(out, 'howto.png'));

// ---------- the 插件 page ----------
await open('#plugins', `document.querySelectorAll('#pl-list .pl-item').length > 0 && document.querySelectorAll('#pm-list .pm-inst').length > 0`);
check('settings line hidden at first', (await ev(`Array.from(document.querySelectorAll('.pm-settings-changed')).every((x) => x.hidden)`)));
await ev(`fetch('/mock/llm?settings_changed=1').then(() => true)`);
await sleep(1500);
const sl = await ev(`Array.from(document.querySelectorAll('.pm-settings-changed')).filter((x) => !x.hidden).map((x) => x.textContent)`);
check('settings line 「设置改过了，重新部署后生效」 after settings_changed', sl.length === 1 && sl[0] === '设置改过了，重新部署后生效', JSON.stringify(sl));
check('the plugin line is still its own', (await ev(`Array.from(document.querySelectorAll('.pm-changed:not(.pm-settings-changed)')).filter((x) => !x.hidden).map((x) => x.textContent)`)).every((t) => t === '插件已修改，重新部署后生效'));
await shot(join(out, 'plugins-settings-line.png'));
await ev(`fetch('/mock/llm?settings_changed=0').then(() => true)`);
await sleep(1200);
check('the settings line goes away again', await ev(`Array.from(document.querySelectorAll('.pm-settings-changed')).every((x) => x.hidden)`));
const line = await ev(`(document.querySelector('#pl-list .pl-item[data-id="llama-chat"] .pl-api') || {}).textContent`);
check('llama-chat card: 「OpenAI 接口：<model id>」', line === 'OpenAI 接口：qwen3-8b', String(line));
check('cards without api have no such line', (await ev(`Array.from(document.querySelectorAll('#pl-list .pl-item')).filter((c) => c.dataset.id !== 'llama-chat' && c.querySelector('.pl-api')).length`)) === 0);
const eo = await ev(`enabledPlugins().map((p) => [p.id, p.kind])`);
const rank = (k) => ['image', 'chat', 'speech'].indexOf(k) < 0 ? 3 : ['image', 'chat', 'speech'].indexOf(k);
check('enabledPlugins: by kind (image, chat, speech, other), MOSS first', eo.length >= 2 && eo[0][0] === 'moss-image' && eo.every((x, i) => i === 0 || rank(eo[i - 1][1]) <= rank(x[1])), JSON.stringify(eo));
const bl = await ev(`[plugBlocker({ name: '语音', placeholder: '还没有接模型', problems: [], settings_schema: [], settings: {}, gpu: 'none' }, { label: 'GPU' }), plugBlocker({ name: '语音', placeholder: null, problems: [], settings_schema: [], settings: {}, gpu: 'none' }, { label: 'GPU' })]`);
check('plugBlocker refuses a placeholder plugin with its text', bl[0] === '「语音」还不能部署：还没有接模型' && bl[1] === '', JSON.stringify(bl));

// pattern: refused before saving
await ev(`(document.querySelector('#pl-list .pl-item[data-id="llama-chat"] .pl-buttons button.primary').click(), true)`);
await sleep(600);
const msg = await ev(`(() => { const s = pluginById('llama-chat').settings_schema.find((x) => x.id === 'model_name'); return s && s.pattern_message; })()`);
await setInput('.ps-modal .ps-field[data-setting="model_name"] input', 'a b');
await submitModal();
await sleep(400);
const pe = await ev(`(() => { const e = document.querySelector('.ps-modal .ps-field[data-setting="model_name"] .ps-error'); return e && { hidden: e.hidden, text: e.textContent }; })()`);
check('pattern: 「a b」 shows the message next to the field, the dialog stays', pe && !pe.hidden && pe.text === msg && !!msg && (await ev(`document.querySelectorAll('.ps-modal').length`)) === 1, JSON.stringify([pe, msg]));
check('pattern: no PUT was sent', (await reqs(`/PUT .*\\/settings$/`)).length === 0);
check('no overflow (settings dialog)', await noOverflow());
await shot(join(out, 'settings-pattern.png'));
await setInput('.ps-modal .ps-field[data-setting="model_name"] input', 'qwen3-8b-x');
check('typing clears the message', await ev(`document.querySelector('.ps-modal .ps-field[data-setting="model_name"] .ps-error').hidden`));
await submitModal();
await sleep(800);
const put = await reqs(`/PUT .*\\/api\\/plugins\\/llama-chat\\/settings$/`);
check('a valid name is saved', put.length === 1 && JSON.parse(put[0][2]).values.model_name === 'qwen3-8b-x' && (await ev(`document.querySelectorAll('.ps-modal').length`)) === 0, JSON.stringify(put));

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) console.log(r[0], '-', r[1], r[2] && r[0] === 'FAIL' ? `| ${String(r[2]).slice(0, 400)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
