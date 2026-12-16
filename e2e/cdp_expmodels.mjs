// 获取模型 on the 设置 tab's 扩写提示词 card (POST /api/expand/models, src/expand.rs models): 模型名 sits under
// the key with the button beside it; the button asks for the service's models with the card as it is (nothing
// saved; a key left out is the saved one); the list, with a search, lies over the fields below; Enter or a
// click (a tap on a phone) fills 模型名; Esc, a click outside, the button again or another address close it;
// no address, no key, a service without a list and an empty list are said.
// usage: node cdp_expmodels.mjs <out-dir> [phone] [dark]   (fresh mock via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 400)); };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (_) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); };` });
const until = async (fn, ms = 10000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(fn); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const listReqs = () => reqs(`/POST .*\\/api\\/expand\\/models$/`);
const setVal = (sel, v) => ev(`(() => { const x = document.querySelector(${JSON.stringify(sel)}); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event('input', { bubbles: true })); x.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const click = (sel) => ev(`(document.querySelector(${JSON.stringify(sel)}).click(), true)`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const popOpen = () => ev(`!document.getElementById('exp-models-pop').hidden`);
const shown = () => ev(`Array.from(document.querySelectorAll('#exp-models-list li')).map((li) => li.dataset.id)`);
const search = (q) => ev(`(() => { const s = document.getElementById('exp-models-search'); s.value = ${JSON.stringify(q)}; s.dispatchEvent(new Event('input', { bubbles: true })); return Array.from(document.querySelectorAll('#exp-models-list li')).map((li) => li.dataset.id); })()`);
const key = (k) => ev(`(document.getElementById('exp-models-search').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })), true)`);
const model = () => ev(`document.getElementById('exp-model').value`);
const lastLog = async () => (await (await fetch(`${BASE}/mock/modelslog`)).json()).log.pop();
const centerOf = (expr) => ev(`(() => { const r = (${expr}).getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
// a real press: the mouse on a desktop, a finger on a phone
const press = async ([x, y]) => {
  if (phone) {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  await sleep(200);
};
const item = (id) => `Array.from(document.querySelectorAll('#exp-models-list li')).find((li) => li.dataset.id === ${JSON.stringify(id)})`;
const openList = async () => {
  const n = (await listReqs()).length;
  await click('#btn-exp-models');
  await until(`window.__reqs.filter((r) => /\\/api\\/expand\\/models$/.test(r[0])).length > ${n} && !document.getElementById('btn-exp-models').disabled`, 8000);
  await sleep(150);
};
const TYPED = 'sk-typed-0123456789abcd';

await send('Page.navigate', { url: `${BASE}/#settings` });
await until(`typeof state !== 'undefined' && !!state.settings && !!state.settings.expand && document.getElementById('exp-system').value.length > 100`, 20000);
await sleep(500);

// ---------- where things are ----------
const lay = await ev(`(() => { const r = (el) => el.getBoundingClientRect(); const $ = (s) => document.querySelector(s);
  const kind = r($('#exp-kind').closest('.mem-select')), base = r($('#exp-base')), key = r($('#exp-key')), m = r($('#exp-model')), btn = r($('#btn-exp-models')), card = r($('.exp-card'));
  return { order: Math.max(kind.top, base.top) < key.top && key.top < m.top, sameRow: Math.abs(m.bottom - btn.bottom) <= 2, heights: [Math.round(m.height), Math.round(btn.height)],
    gap: Math.round(btn.left - m.right), inCard: btn.right <= card.right - 8, kindBaseRow: Math.abs(kind.top - base.top) <= 2 }; })()`);
check('the card: 接口 and 接口地址, then 密钥, then 模型名 (in the order they are needed)', lay.order, JSON.stringify(lay));
check(phone ? 'phone: 接口 and 接口地址 one under the other' : '接口 and 接口地址 share a row', phone ? !lay.kindBaseRow : lay.kindBaseRow, JSON.stringify(lay));
check('获取模型 sits beside 模型名, as tall as the box, inside the card', lay.sameRow && Math.abs(lay.heights[0] - lay.heights[1]) <= 4 && lay.gap >= 8 && lay.inCard, JSON.stringify(lay));

// ---------- what is missing is said ----------
await click('#btn-exp-models');
await until(`document.getElementById('toast').textContent.includes('先填接口地址')`, 5000);
check('no address: 先填接口地址, no list', (await toastText()).includes('先填接口地址') && !(await popOpen()), await toastText());
await setVal('#exp-base', 'https://api.example.com/v1/');
await click('#btn-exp-models');
await until(`document.getElementById('toast').textContent.includes('先填密钥')`, 5000);
check('no key, none saved: 先填密钥', (await toastText()).includes('先填密钥') && !(await popOpen()), await toastText());

// ---------- the list, with the card as it is ----------
await setVal('#exp-key', TYPED);
const puts0 = (await reqs(`/PUT .*\\/api\\/settings$/`)).length;
const fieldTop = () => ev(`Math.round(document.getElementById('exp-system').getBoundingClientRect().top + scrollY)`);
const top0 = await fieldTop();
await openList();
const sent = (await listReqs()).pop();
const body = sent ? JSON.parse(sent[2]) : {};
check('获取模型 sends the interface, address and typed key of the card', body.kind === 'openai' && body.base_url === 'https://api.example.com/v1/' && body.api_key === TYPED, JSON.stringify(body));
const log1 = await lastLog();
check('…the panel asks with them', log1 && log1.key === TYPED && log1.base_url === 'https://api.example.com/v1', JSON.stringify(log1));
check('…and nothing is saved', (await reqs(`/PUT .*\\/api\\/settings$/`)).length === puts0 && (await ev(`state.settings.expand.key_set === false && state.settings.expand.base_url === ''`)));
const pop = await ev(`(() => { const p = document.getElementById('exp-models-pop'); const r = p.getBoundingClientRect(); const l = document.getElementById('exp-models-list');
  return { open: !p.hidden, n: l.children.length, title: document.getElementById('exp-models-title').textContent, expanded: document.getElementById('btn-exp-models').getAttribute('aria-expanded'),
    focus: document.activeElement === document.getElementById('exp-models-search'), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, bottom: Math.round(r.bottom), vh: innerHeight,
    wraps: l.scrollWidth <= l.clientWidth + 1, desc: (${item('qwen-plus')} || {}).textContent, ticked: l.querySelectorAll('[aria-selected=true]').length }; })()`);
check('the list: all 41 models, the title says how many and what to do', pop.open && pop.n === 41 && pop.title.includes('41 个模型') && pop.title.includes('保存') && pop.expanded === 'true', JSON.stringify(pop));
check('a model with a name besides its id shows both', pop.desc === 'qwen-plus通义千问 Plus', pop.desc);
check('模型名 is empty: nothing ticked', pop.ticked === 0, JSON.stringify(pop));
check(phone ? 'phone: the search box does not take the focus (no keyboard pops up)' : 'with a mouse the search box has the focus', phone ? !pop.focus : pop.focus, JSON.stringify(pop));
check('the list lies over the page: the fields below do not move; it stays inside the window', (await fieldTop()) === top0 && pop.left >= 0 && pop.right <= pop.vw && pop.bottom <= pop.vh, `${top0} -> ${await fieldTop()} ${JSON.stringify(pop)}`);
check('a long model name wraps inside the list', pop.wraps, JSON.stringify(pop));
await shot(join(out, 'list.png'));

// ---------- search, keys ----------
const s1 = await search('qwen');
check('搜索 qwen: the two', JSON.stringify(s1) === JSON.stringify(['qwen-plus', 'qwen-max']), JSON.stringify(s1));
const s2 = await search('千问');
check('搜索 by the name: 千问', JSON.stringify(s2) === JSON.stringify(['qwen-plus', 'qwen-max']), JSON.stringify(s2));
const s3 = await search('zzz');
check('搜索 with no match: says so', s3.length === 0 && (await ev(`!document.getElementById('exp-models-none').hidden && document.getElementById('exp-models-list').hidden`)), JSON.stringify(s3));
await search('deepseek');
await key('ArrowDown');
const act = await ev(`(() => { const a = document.querySelector('#exp-models-list li.active'); return a ? a.dataset.id : ''; })()`);
check('↓ moves to the next model', act === 'deepseek-reasoner', act);
await key('Enter');
await sleep(100);
check('Enter fills 模型名 and closes the list', (await model()) === 'deepseek-reasoner' && !(await popOpen()), await model());
check('…not saved: the card waits for 保存', (await ev(`expDirty && state.settings.expand.model === ''`)));

// ---------- open again: the model in the box is ticked; a press picks another ----------
await openList();
const again = await ev(`(() => { const t = document.querySelector('#exp-models-list [aria-selected=true]'); const l = document.getElementById('exp-models-list').getBoundingClientRect();
  const r = t ? t.getBoundingClientRect() : null; return { id: t ? t.dataset.id : '', active: !!t && t.classList.contains('active'), seen: !!r && r.top >= l.top - 1 && r.bottom <= l.bottom + 1, search: document.getElementById('exp-models-search').value }; })()`);
check('open again: a new search, deepseek-reasoner ticked, marked and in view', again.id === 'deepseek-reasoner' && again.active && again.seen && again.search === '', JSON.stringify(again));
await press(await centerOf(item('qwen-max')));
const picked = await ev(`({ v: document.getElementById('exp-model').value, open: !document.getElementById('exp-models-pop').hidden, focus: document.activeElement && document.activeElement.id, input: document.activeElement && document.activeElement.tagName })`);
check(phone ? 'a tap on qwen-max fills 模型名, closes the list' : 'a click on qwen-max fills 模型名, closes the list', picked.v === 'qwen-max' && !picked.open, JSON.stringify(picked));
check(phone ? 'phone: no box has the focus afterwards (no keyboard)' : '…and 模型名 has the focus', phone ? picked.input !== 'INPUT' : picked.focus === 'exp-model', JSON.stringify(picked));

// ---------- closing ----------
await openList();
await click('#btn-exp-models');
check('the button again closes the list (and asks nothing)', !(await popOpen()) && (await ev(`document.getElementById('btn-exp-models').getAttribute('aria-expanded')`)) === 'false');
await openList();
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
check('Esc closes it', !(await popOpen()));
await openList();
await ev(`(document.getElementById('exp-key-state').scrollIntoView({ block: 'nearest' }), true)`);
await press(await centerOf(`document.getElementById('exp-key-state')`));
check(phone ? 'a tap outside closes it' : 'a click outside closes it', !(await popOpen()));
await openList();
await setVal('#exp-base', 'https://api.example.com/v2');
check('another address closes it (the list may not be its)', !(await popOpen()));

// ---------- the saved key when none is typed ----------
await setVal('#exp-base', 'https://api.example.com/v1');
await click('#btn-exp-save');
// the panel's settings event lands before the PUT is answered (state set, form not drawn yet, key box still
// holding what was typed): wait for the end of the save (button free, key box cleared), not for the state
const saved = () => ev(`({ model: state.settings.expand.model, key_set: state.settings.expand.key_set, key: document.getElementById('exp-key').value,
  busy: document.getElementById('btn-exp-save').disabled, dirty: expDirty, boxModel: document.getElementById('exp-model').value })`);
await until(`state.settings.expand.key_set === true && state.settings.expand.model === 'qwen-max' && !document.getElementById('btn-exp-save').disabled && document.getElementById('exp-key').value === '' && !expDirty`, 20000);
const sv = await saved();
check('保存 keeps the picked model and the key', sv.model === 'qwen-max' && sv.key_set === true && sv.key === '' && !sv.busy && sv.boxModel === 'qwen-max', JSON.stringify(sv));
await ev(`(() => { const s = document.getElementById('exp-kind'); s.value = 'anthropic'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await setVal('#exp-base', 'https://api.anthropic.com');
await openList();
const body2 = JSON.parse((await listReqs()).pop()[2]);
const log2 = await lastLog();
check('no key typed: none sent, the panel uses the saved one', !('api_key' in body2) && body2.kind === 'anthropic' && log2.key === TYPED && log2.kind === 'anthropic', JSON.stringify([body2, log2]));
const names = await ev(`Array.from(document.querySelectorAll('#exp-models-list li')).map((li) => li.textContent)`);
check('Anthropic: the models with their names', JSON.stringify(names) === JSON.stringify(['claude-sonnet-4-5Claude Sonnet 4.5', 'claude-haiku-4-5Claude Haiku 4.5', 'claude-opus-4-1Claude Opus 4.1']), JSON.stringify(names));
check('the model in the box is not listed: nothing ticked, the first one marked', (await ev(`document.querySelectorAll('#exp-models-list [aria-selected=true]').length === 0 && document.querySelector('#exp-models-list li.active').dataset.id === 'claude-sonnet-4-5'`)));
await shot(join(out, 'anthropic.png'));
await key('ArrowUp');
await key('Enter');
check('↑ from the first goes round to the last; Enter takes it', (await model()) === 'claude-opus-4-1', await model());

// ---------- services without a list ----------
await setVal('#exp-base', 'https://nolist.example.com/v1');
await click('#btn-exp-models');
await until(`document.getElementById('toast').textContent.includes('不提供模型列表')`, 5000);
check('a service without a list: says so, type the name', (await toastText()).includes('请直接手填模型名') && !(await popOpen()), await toastText());
await setVal('#exp-base', 'https://empty.example.com/v1');
await click('#btn-exp-models');
await until(`document.getElementById('toast').textContent.includes('接口没有列出模型')`, 5000);
check('an empty list: says so', (await toastText()) === '接口没有列出模型，请直接手填模型名' && !(await popOpen()), await toastText());

if (phone) {
  const over = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: no overflow', over <= 1, String(over));
}
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
