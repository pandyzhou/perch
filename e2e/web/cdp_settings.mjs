// Checks the 设置 tab of the React front end (web/src/pages/settings): the 生成结果 card (the switch saves at once, goes
// back after a refusal, follows the settings event) and the 扩写提示词 card (the fields as the settings show them, the
// dirty flag against a settings event, 保存, 删掉密钥 with its question, 恢复默认要求, 测试外部模型, and 获取模型 with its
// list: search, keys, mouse, closing, ARIA). Part one is what the old e2e/cdp_settings.mjs (the switch), e2e/cdp_expand.mjs
// (the card) and e2e/cdp_expmodels.mjs (the list) said about this tab, assertion for assertion; part two is what they did
// not play: a refused save, the busy buttons, the dirty flag, the test's three texts, an empty list, a search with no
// match, every key, the mouse, a press outside, the phone.
// usage: node web/cdp_settings.mjs <out-dir> [phone] [dark]   (mock: fresh, with MOCK_WEB_DIST=../web/dist, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, stillFn, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot, fullShot } = b;
const { check, summary } = checks();
const until = untilFn(ev);
const still = stillFn(ev);
await pageSetup(b, dark);
// every event stream the page opens is kept in window.__es, so that open() can close them before it leaves the page
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };`,
});

const CG = 'window.__cg.store.getState()';
const js = JSON.stringify;
const TYPED = 'sk-typed-0123456789abcd';
const PROMPT = '一只橘猫趴在窗台上晒太阳';
// the card draws what the store holds: the saved instruction (the default when none is saved), the address and the model
const SHOWS_STORE = `(() => { const e = ${CG}.settings.expand, v = (id) => document.getElementById(id) && document.getElementById(id).value;
  return v('exp-system') === (e.system || e.system_default || '') && v('exp-base') === (e.base_url || '') && v('exp-model') === (e.model || ''); })()`;
async function open() {
  // the event streams of the page we leave are closed first: a browser holds six connections per host, and quick reopens pile them up
  await ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${BASE}/#settings` });
  await sleep(300);
  // ready: the card shows what the store holds, with the event stream connected
  const ready = await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.settings && !!${CG}.settings.expand && document.getElementById('exp-system') && ${SHOWS_STORE}`, 20000, 100);
  if (!ready) {
    const info = await ev(`(() => { try { const es = window.__es || [], st = window.__cg.store.getState(); return { streams: es.length, open: es.filter((e) => e.readyState !== 2).length, stream: st.stream, shows: !!(${SHOWS_STORE}) }; } catch (e) { return { error: String(e) }; } })()`).catch((e) => ({ error: String(e) }));
    console.log(`open(): not ready after 20 s ${js(info)}`);
  }
  await sleep(400);
}
const q = (s) => `document.querySelector(${js(s)})`;
/** Set a field the way typing does (React tracks the value: the page's own setter would hide the change from it). */
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const click = (s) => ev(`(${q(s)}.click(), true)`);
const val = (s) => ev(`${q(s)}.value`);
const text = (s) => ev(`${q(s)}.textContent`);
const attr = (s, a) => ev(`${q(s)}.getAttribute(${js(a)})`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => [r[1], r[0], r[2]])`);
const noReqs = () => ev(`window.__reqs = []; true`);
const lastBody = async (re) => { const r = await reqs(re); return r.length ? JSON.parse(r[r.length - 1][2]) : null; };
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? { id: t.id, msg: t.msg, type: t.type } : { id: 0, msg: '', type: '' }; })()`);
async function toastAfter(before, ms = 5000) {
  const got = await until(`(${CG}.toast ? ${CG}.toast.id : 0) > ${before}`, ms);
  return got ? toastNow() : { id: 0, msg: '(no new toast)', type: '' };
}
const emit = (event, data) => fetch(`${BASE}/mock/push?event=${event}&data=${encodeURIComponent(js(data))}`).then(() => true);
/** A settings event as the panel sends it, with `expand` changed. */
const pushExpand = async (over) => {
  const s = await ev(`JSON.parse(JSON.stringify(${CG}.settings))`);
  return emit('settings', { ...s, expand: { ...s.expand, ...over } });
};
const server = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const failNext = (re, error, delay = 0, status = 500) => ev(`window.__fail = { re: ${js(re)}, status: ${status}, error: ${js(error)}, delay: ${delay} }; true`);
const noFail = () => ev(`window.__fail = null; true`);
const modals = () => ev(`document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)').length`);
const noOverflow = () => ev(`(() => { const d = document.documentElement; return d.scrollWidth <= d.clientWidth + 1; })()`);
const disabled = (s) => ev(`${q(s)}.disabled`);
// The settings event reaches the store before the PUT is answered; the card draws its fields and frees 保存 only after the
// answer. Wait for that end (`cond` is the store's state), not for the store alone.
const saveEnd = (cond, ms = 20000) => until(`(${cond}) && !document.getElementById('btn-exp-save').disabled`, ms, 100);
const clearEnd = (cond, ms = 20000) => until(`(${cond}) && !document.getElementById('btn-exp-clear-key').disabled`, ms, 100);
const key = async (k, code) => {
  const base = { key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(k === 'Enter' ? { text: '\r' } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};
const ENTER = () => key('Enter', 13);
const ESC = () => key('Escape', 27);
const DOWN = () => key('ArrowDown', 40);
const UP = () => key('ArrowUp', 38);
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
/** Take a themed dropdown's entry by its place (a press on the entry, as the Dropdown takes it). */
async function choose(btnSel, at) {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await until(`${q(btnSel)}.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li').length > ${at}`);
  await ev(`(() => { const li = ${q(btnSel)}.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')[${at}]; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await until(`${q(btnSel)}.getAttribute('aria-expanded') !== 'true'`);
}
const confirmTop = `Array.from(document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)')).pop()`;
const confirmButton = (label) => ev(`(${confirmTop}.querySelector('[data-part=row]').querySelectorAll('button').forEach((x) => { if (x.textContent === ${js(label)}) x.click(); }), true)`);

// ---------- the pieces of the 扩写 card ----------
const popOpen = () => ev(`!document.getElementById('exp-models-pop').hidden`);
const shownIds = () => ev(`Array.from(document.querySelectorAll('#exp-models-list li')).map((li) => li.dataset.id)`);
const activeId = () => ev(`(() => { const a = document.querySelector('#exp-models-list li[data-active=true]'); return a ? a.dataset.id : ''; })()`);
const search = (t) => setVal('#exp-models-search', t);
const item = (id) => `Array.from(document.querySelectorAll('#exp-models-list li')).find((li) => li.dataset.id === ${js(id)})`;
const cardZ = () => ev(`getComputedStyle(document.getElementById('exp-models-pop').closest('[data-part=card]')).zIndex`);
const listReqs = () => reqs(/POST .*\/api\/expand\/models$/);
const modelsLog = async () => (await server('/mock/modelslog')).log;
const dirtyHolds = async (over) => { // a settings event that changes 模型名: it must not reach the fields of a card with edits
  await pushExpand({ model: over });
  await sleep(250);
  return (await val('#exp-model')) !== over;
};
async function openList() {
  const n = (await listReqs()).length;
  await click('#btn-exp-models');
  await until(`window.__reqs.filter((r) => /\\/api\\/expand\\/models$/.test(r[0])).length > ${n} && !document.getElementById('btn-exp-models').disabled`, 8000);
  await until(`!document.getElementById('exp-models-pop').hidden`, 3000, 50);
  await sleep(150);
}
const FIELD_TOP_X = `Math.round(document.getElementById('exp-system').getBoundingClientRect().top + scrollY)`;
const fieldTop = () => ev(FIELD_TOP_X);

// ====================================================================================================
// Part one: what the old checks said
// ====================================================================================================
await open();
check('nothing has the dialog role while nothing is open (the other pages\' checks count the dialogs)', await ev(`document.querySelectorAll('[role=dialog]').length === 0`));
check('the tab opens (button active, section shown)', await ev(`document.querySelector('nav.tabs button[data-tab=settings]').classList.contains('active') && getComputedStyle(document.getElementById('tab-settings')).display !== 'none'`));
check('two cards: 生成结果 and 扩写提示词', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#tab-settings h2')).map((h) => h.textContent)`)) === js(['生成结果', '扩写提示词']));
check('the hello brought the setting (the mock: the switch is off)', await ev(`${CG}.settings.auto_keep === false && document.getElementById('set-auto-keep').checked === false`));
check('the switch has its words, the note says what it does', (await ev(`document.getElementById('set-auto-keep').parentElement.textContent.trim()`)) === '生成的图片和声音直接放入素材库'
  && (await ev(`document.querySelector('#tab-settings [data-part=card] p').textContent`)) === '打开时，新结果直接进「素材库」，不想要的在素材库里删。关掉以后，新结果先在生成页等你点「放入素材库」或「丢弃」。所有设备用同一个设置。');

// the card as it opens: no key yet, the default instruction (the official template), OpenAI 兼容
const s0 = await ev(`({ key: document.getElementById('exp-key-state').textContent, sys: document.getElementById('exp-system').value.slice(0, 40), kind: document.querySelector('#exp-kind [data-part=select-label]').textContent,
  clear: document.getElementById('btn-exp-clear-key').hidden, base: document.getElementById('exp-base').value, model: document.getElementById('exp-model').value, keyIn: document.getElementById('exp-key').value })`);
check('the card: no key yet, the default instruction (the official template), OpenAI 兼容', s0.key === '还没有填密钥。' && s0.sys.startsWith('You are a prompt engineer') && s0.kind === 'OpenAI 兼容' && s0.clear && s0.base === '' && s0.model === '' && s0.keyIn === '', js(s0));
check('the words: the headings, the labels, the two notes, the buttons', js(await ev(`(() => { const c = document.querySelectorAll('#tab-settings [data-part=card]')[1];
  return [Array.from(c.querySelectorAll('[data-part=sub]')).map((x) => x.textContent), Array.from(c.querySelectorAll('[data-part=field]')).map((x) => x.firstChild.textContent.trim()),
    Array.from(c.querySelectorAll('p')).filter((p) => !p.closest('#exp-models-pop') && p.id !== 'exp-key-state').map((p) => p.textContent), Array.from(c.querySelectorAll('button[id^=btn-exp]')).map((x) => x.textContent)]; })()`))
  === js([['外部模型', '扩写要求'], ['接口', '接口地址', '密钥', '模型名'],
    ['生图页提示词下面的「扩写」：先把一句话扩写成详细的描述，看过、改好再生成。扩写时可以选机器上的模型（机器上的 ComfyUI 要在运行），也可以选这里配的外部模型。', '两种模型都按这段要求扩写。默认是 ComfyUI 官方 MOSS-Image 模板的要求：扩写成详细的英文描述。密钥只存在面板上，页面上看不到。'],
    ['删掉密钥', '获取模型', '恢复默认要求', '测试外部模型', '保存']]));
const attrs = await ev(`({ key: [document.getElementById('exp-key').type, document.getElementById('exp-key').placeholder, document.getElementById('exp-key').autocomplete], system: [document.getElementById('exp-system').rows, getComputedStyle(document.getElementById('exp-system')).fontFamily.includes('Mono') || getComputedStyle(document.getElementById('exp-system')).fontFamily.toLowerCase().includes('mono')],
  base: document.getElementById('exp-base').placeholder, model: document.getElementById('exp-model').placeholder, out: document.getElementById('exp-output').hidden, pop: document.getElementById('exp-models-pop').hidden })`);
check('密钥 is a password field with its placeholder; 扩写要求 has 10 rows in the monospace face', js(attrs.key) === js(['password', '留空保持不变', 'new-password']) && attrs.system[0] === 10 && attrs.system[1], js(attrs));
check('OpenAI: the placeholders of 接口地址 and 模型名; the output and the list are hidden', attrs.base === '例如 https://api.deepseek.com/v1' && attrs.model === '例如 deepseek-chat' && attrs.out && attrs.pop, js(attrs));
const aria = await ev(`({ btn: ['aria-haspopup', 'aria-expanded', 'aria-controls'].map((a) => document.getElementById('btn-exp-models').getAttribute(a)), pop: ['role', 'aria-label'].map((a) => document.getElementById('exp-models-pop').getAttribute(a)),
  search: ['role', 'aria-expanded', 'aria-controls', 'aria-autocomplete', 'aria-label', 'placeholder'].map((a) => document.getElementById('exp-models-search').getAttribute(a)), list: ['role', 'aria-label'].map((a) => document.getElementById('exp-models-list').getAttribute(a)),
  kind: document.getElementById('exp-kind').getAttribute('aria-haspopup') })`);
check('the ARIA of the list: dialog, combobox, listbox, the button that opens it', js(aria) === js({ btn: ['dialog', 'false', 'exp-models-pop'], pop: [null, '接口列出的模型'], search: ['combobox', 'true', 'exp-models-list', 'list', '搜索模型', '搜索模型'], list: ['listbox', '模型'], kind: 'listbox' }), js(aria));
check('no overflow', await noOverflow());
await fullShot(join(out, 'initial.png'));

// ---------- the switch (old cdp_settings.mjs): saves, and the settings event turns it ----------
await noReqs();
let t0 = (await toastNow()).id;
await click('#set-auto-keep');
const saved = await until(`${CG}.settings.auto_keep === true && document.getElementById('set-auto-keep').checked && !document.getElementById('set-auto-keep').disabled`, 6000, 50);
const t1 = await toastAfter(t0);
const putA = await lastBody(/PUT .*\/api\/settings$/);
check('switching it on saves it on the panel (one PUT with auto_keep), the store and the box follow', !!saved && js(putA) === js({ auto_keep: true }) && (await server('/api/settings')).auto_keep === true && (await reqs(/PUT .*\/api\/settings$/)).length === 1, js(putA));
check('the toast says 已保存 (success)', t1.msg === '已保存' && t1.type === 'success', js(t1));
await fetch(`${BASE}/mock/settings?auto_keep=0`);
check('a change elsewhere (settings event) turns the switch off here', !!(await until(`!document.getElementById('set-auto-keep').checked && ${CG}.settings.auto_keep === false`, 5000, 50)));
await fetch(`${BASE}/mock/settings?auto_keep=1`);
check('…and on again', !!(await until(`document.getElementById('set-auto-keep').checked && ${CG}.settings.auto_keep === true`, 5000, 50)));
await fetch(`${BASE}/mock/settings?auto_keep=0`);
await until(`!document.getElementById('set-auto-keep').checked`, 5000, 50);
// a refusal: the box shows the change and is off while it waits, then goes back, with the panel's words
await failNext('^PUT /api/settings$', '保存不了：试一试', 700);
t0 = (await toastNow()).id;
await click('#set-auto-keep');
await until(`document.getElementById('set-auto-keep').disabled`, 3000, 30);
const during = await ev(`({ checked: document.getElementById('set-auto-keep').checked, disabled: document.getElementById('set-auto-keep').disabled })`);
let tf = await toastAfter(t0);
await until(`!document.getElementById('set-auto-keep').disabled`, 3000, 50);
check('a refused save: the box shows the change at once and is disabled meanwhile', during.checked === true && during.disabled === true, js(during));
check('…then an error toast with the panel\'s words, the box back to what the settings say, enabled again', tf.type === 'error' && tf.msg === '保存不了：试一试' && (await ev(`document.getElementById('set-auto-keep').checked === false && ${CG}.settings.auto_keep === false`)), js(tf));
await noFail();

// ---------- 保存 (old cdp_expand.mjs): the key goes once, the page keeps only its end ----------
await noReqs();
await setVal('#exp-base', 'https://api.example.com/v1/');
await setVal('#exp-model', 'm-test');
await setVal('#exp-key', 'sk-test-0123456789abcd');
t0 = (await toastNow()).id;
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.configured === true && document.getElementById('exp-key').value === ''`);
const t2 = await toastAfter(t0);
const body1 = await lastBody(/PUT .*\/api\/settings$/);
const s1 = await ev(`({ key: document.getElementById('exp-key-state').textContent, keyInput: document.getElementById('exp-key').value, base: document.getElementById('exp-base').value, state: JSON.stringify(${CG}.settings), clear: document.getElementById('btn-exp-clear-key').hidden })`);
check('保存: the key goes to the panel once; the page then shows only its end, the input is empty', body1 && body1.expand && body1.expand.api_key === 'sk-test-0123456789abcd' && s1.key === '已保存密钥（…abcd）。要换就在上面填新的，留空保持不变。' && s1.keyInput === '' && !s1.state.includes('sk-test') && !s1.clear, js([body1, s1]));
check('保存: the toast says 已保存 (success)', t2.msg === '已保存' && t2.type === 'success', js(t2));
check('the address is kept without its trailing /', s1.base === 'https://api.example.com/v1', s1.base);
// a later save without a key keeps it
await setVal('#exp-model', 'm-test-2');
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.model === 'm-test-2'`);
const put2 = await lastBody(/PUT .*\/api\/settings$/);
check('a save with the key field empty sends no key (it stays)', put2 && !('api_key' in put2.expand) && (await ev(`${CG}.settings.expand.key_set`)), js(put2));
// the instruction: own text, then the default again
await setVal('#exp-system', 'Rewrite the request as one vivid English sentence.');
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.system === 'Rewrite the request as one vivid English sentence.'`);
check('an own instruction is saved', (await ev(`${CG}.settings.expand.system`)) === 'Rewrite the request as one vivid English sentence.');
await click('#btn-exp-default');
check('恢复默认要求 puts the template back in the box', (await val('#exp-system')).startsWith('You are a prompt engineer'));
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.system === ''`);
check('…saved, the default is stored as "the default"', (await ev(`${CG}.settings.expand.system`)) === '' && (await val('#exp-system')).startsWith('You are a prompt engineer'));
await setVal('#exp-system', 'Rewrite the request as one vivid English sentence.');
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.system !== ''`);
// 测试
await click('#btn-exp-test');
const tested = await until(`(() => { const o = document.getElementById('exp-output'); return !o.hidden && o.textContent.startsWith('A detailed picture of') && o.textContent; })()`, 8000);
check('测试外部模型: the answer shows', typeof tested === 'string' && tested.includes(PROMPT) && tested.includes('m-test-2'), String(tested));
await shot(join(out, 'expand-tested.png'));
// 删掉密钥
await click('#btn-exp-clear-key');
await until(`document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)').length === 1`, 3000, 50);
await confirmButton('删掉');
await clearEnd(`${CG}.settings.expand.key_set === false`);
check('删掉密钥: no key, not configured', await ev(`!${CG}.settings.expand.configured && document.getElementById('exp-key-state').textContent === '还没有填密钥。'`));

// ---------- the list (old cdp_expmodels.mjs): from a panel with nothing set up ----------
await fetch(`${BASE}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: js({ expand: { kind: 'openai', base_url: '', model: '', api_key: '' } }) });
await open();
const lay = await ev(`(() => { const r = (el) => el.getBoundingClientRect(); const $ = (s) => document.querySelector(s);
  const kind = r($('#exp-kind').closest('[data-part=select]')), base = r($('#exp-base')), key = r($('#exp-key')), m = r($('#exp-model')), btn = r($('#btn-exp-models')), card = r($('#exp-model').closest('[data-part=card]'));
  return { order: Math.max(kind.top, base.top) < key.top && key.top < m.top, sameRow: Math.abs(m.bottom - btn.bottom) <= 2, heights: [Math.round(m.height), Math.round(btn.height)],
    gap: Math.round(btn.left - m.right), inCard: btn.right <= card.right - 8, kindBaseRow: Math.abs(kind.top - base.top) <= 2 }; })()`);
check('the card: 接口 and 接口地址, then 密钥, then 模型名 (in the order they are needed)', lay.order, js(lay));
check(phone ? 'phone: 接口 and 接口地址 one under the other' : '接口 and 接口地址 share a row', phone ? !lay.kindBaseRow : lay.kindBaseRow, js(lay));
check('获取模型 sits beside 模型名, as tall as the box, inside the card', lay.sameRow && Math.abs(lay.heights[0] - lay.heights[1]) <= 4 && lay.gap >= 8 && lay.inCard, js(lay));
// what is missing is said
await noReqs();
t0 = (await toastNow()).id;
await click('#btn-exp-models');
let tm = await toastAfter(t0);
check('no address: 先填接口地址 (an error toast), no list', tm.msg.includes('先填接口地址') && tm.type === 'error' && !(await popOpen()) && !(await disabled('#btn-exp-models')), js(tm));
await setVal('#exp-base', 'https://api.example.com/v1/');
t0 = (await toastNow()).id;
await click('#btn-exp-models');
tm = await toastAfter(t0);
check('no key, none saved: 先填密钥', tm.msg.includes('先填密钥') && !(await popOpen()), js(tm));
// the list, with the card as it is
await setVal('#exp-key', TYPED);
await noReqs();
const top0 = await still(FIELD_TOP_X);
await openList();
check('the open popover is a dialog', await ev(`document.getElementById('exp-models-pop').getAttribute('role') === 'dialog'`));
const sent =(await lastBody(/POST .*\/api\/expand\/models$/));
check('获取模型 sends the interface, address and typed key of the card', sent && sent.kind === 'openai' && sent.base_url === 'https://api.example.com/v1/' && sent.api_key === TYPED, js(sent));
const log1 = (await modelsLog()).pop();
check('…the panel asks with them', log1 && log1.key === TYPED && log1.base_url === 'https://api.example.com/v1', js(log1));
check('…and nothing is saved', (await reqs(/PUT .*\/api\/settings$/)).length === 0 && (await ev(`${CG}.settings.expand.key_set === false && ${CG}.settings.expand.base_url === ''`)));
const pop = await ev(`(() => { const p = document.getElementById('exp-models-pop'); const r = p.getBoundingClientRect(); const l = document.getElementById('exp-models-list');
  return { open: !p.hidden, n: l.children.length, title: document.getElementById('exp-models-title').textContent, expanded: document.getElementById('btn-exp-models').getAttribute('aria-expanded'),
    focus: document.activeElement === document.getElementById('exp-models-search'), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, bottom: Math.round(r.bottom), vh: innerHeight,
    wraps: l.scrollWidth <= l.clientWidth + 1, desc: (${item('qwen-plus')} || {}).textContent, ticked: l.querySelectorAll('[aria-selected=true]').length, search: document.getElementById('exp-models-search').value }; })()`);
check('the list: all 41 models, the title says how many and what to do', pop.open && pop.n === 41 && pop.title === '接口列出了 41 个模型，点一个填进模型名，再点「保存」。' && pop.expanded === 'true', js(pop));
check('a model with a name besides its id shows both', pop.desc === 'qwen-plus通义千问 Plus', pop.desc);
check('模型名 is empty: nothing ticked, an empty search', pop.ticked === 0 && pop.search === '', js(pop));
check(phone ? 'phone: the search box does not take the focus (no keyboard pops up)' : 'with a mouse the search box has the focus', phone ? !pop.focus : pop.focus, js(pop));
check('the list lies over the page: the fields below do not move; it stays inside the window', (await fieldTop()) === top0 && pop.left >= 0 && pop.right <= pop.vw && pop.bottom <= pop.vh, `${top0} -> ${await fieldTop()} ${js(pop)}`);
check('a long model name wraps inside the list', pop.wraps, js(pop));
check('the card is raised over the next ones while the list is open', (await cardZ()) === '15', await cardZ());
await shot(join(out, 'list.png'));
// search, keys
const s1a = await (async () => { await search('qwen'); return shownIds(); })();
check('搜索 qwen: the two', js(s1a) === js(['qwen-plus', 'qwen-max']), js(s1a));
await search('千问');
check('搜索 by the name: 千问', js(await shownIds()) === js(['qwen-plus', 'qwen-max']));
await search('zzz');
check('搜索 with no match: says so, the list is hidden', (await shownIds()).length === 0 && (await ev(`!document.getElementById('exp-models-none').hidden && document.getElementById('exp-models-list').hidden && document.getElementById('exp-models-none').textContent === '没有匹配的模型'`)));
await search('deepseek');
check('a search that matches again: the list is back, the first marked', (await ev(`document.getElementById('exp-models-none').hidden && !document.getElementById('exp-models-list').hidden`)) && (await activeId()) === 'deepseek-chat');
await ev(`document.getElementById('exp-models-search').focus(); true`);
await DOWN();
check('↓ moves to the next model', (await activeId()) === 'deepseek-reasoner', await activeId());
await ENTER();
await sleep(150);
check('Enter fills 模型名 and closes the list', (await val('#exp-model')) === 'deepseek-reasoner' && !(await popOpen()) && (await attr('#btn-exp-models', 'aria-expanded')) === 'false', await val('#exp-model'));
check('…not saved: the card waits for 保存 (a settings event does not reach 模型名)', (await ev(`${CG}.settings.expand.model === ''`)) && (await dirtyHolds('pushed-1')) && (await val('#exp-model')) === 'deepseek-reasoner');
// open again: the model in the box is ticked; a press picks another
await openList();
const again = await ev(`(() => { const t = document.querySelector('#exp-models-list [aria-selected=true]'); const l = document.getElementById('exp-models-list').getBoundingClientRect();
  const r = t ? t.getBoundingClientRect() : null; return { id: t ? t.dataset.id : '', active: !!t && t.dataset.active === 'true', seen: !!r && r.top >= l.top - 1 && r.bottom <= l.bottom + 1, search: document.getElementById('exp-models-search').value }; })()`);
check('open again: a new search, deepseek-reasoner ticked, marked and in view', again.id === 'deepseek-reasoner' && again.active && again.seen && again.search === '', js(again));
await press(await centerOf(item('qwen-max')));
const picked = await ev(`({ v: document.getElementById('exp-model').value, open: !document.getElementById('exp-models-pop').hidden, focus: document.activeElement && document.activeElement.id, tag: document.activeElement && document.activeElement.tagName })`);
check(phone ? 'a tap on qwen-max fills 模型名, closes the list' : 'a click on qwen-max fills 模型名, closes the list', picked.v === 'qwen-max' && !picked.open, js(picked));
check(phone ? 'phone: no box has the focus afterwards (no keyboard)' : '…and 模型名 has the focus', phone ? picked.tag !== 'INPUT' : picked.focus === 'exp-model', js(picked));
// closing
await openList();
await click('#btn-exp-models');
check('the button again closes the list (and asks nothing)', !(await popOpen()) && (await attr('#btn-exp-models', 'aria-expanded')) === 'false' && (await cardZ()) !== '15');
await openList();
await ev(`document.getElementById('exp-models-search').focus(); true`);
await ESC();
check('Esc closes it and gives the focus to the button', !(await popOpen()) && (await ev(`document.activeElement === document.getElementById('btn-exp-models')`)));
await openList();
await ev(`(document.getElementById('exp-key-state').scrollIntoView({ block: 'nearest' }), true)`);
await press(await centerOf(`document.getElementById('exp-key-state')`));
check(phone ? 'a tap outside closes it' : 'a click outside closes it', !(await popOpen()));
await openList();
await press(await centerOf(`document.getElementById('exp-models-title')`));
check('a press inside the list (its title) keeps it open', await popOpen());
await setVal('#exp-base', 'https://api.example.com/v2');
check('another address closes it (the list may not be its)', !(await popOpen()));
await openList();
await setVal('#exp-key', `${TYPED}x`);
check('another key closes it', !(await popOpen()));
await openList();
await setVal('#exp-model', 'qwen-plus');
check('typing in 模型名 keeps the list open', await popOpen());
await choose('#exp-kind', 1);
check('another interface closes it, and the placeholders follow (Anthropic)', !(await popOpen()) && (await ev(`document.getElementById('exp-base').placeholder === '例如 https://api.anthropic.com' && document.getElementById('exp-model').placeholder === '例如 claude-sonnet-4-5' && document.querySelector('#exp-kind [data-part=select-label]').textContent === 'Anthropic'`)));
await choose('#exp-kind', 0);
check('…and back (OpenAI 兼容)', await ev(`document.getElementById('exp-base').placeholder === '例如 https://api.deepseek.com/v1' && document.querySelector('#exp-kind [data-part=select-label]').textContent === 'OpenAI 兼容'`));
// the saved key when none is typed
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-key', TYPED);
await setVal('#exp-model', 'qwen-max');
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.key_set === true && ${CG}.settings.expand.model === 'qwen-max' && document.getElementById('exp-key').value === ''`);
const sv = await ev(`({ model: ${CG}.settings.expand.model, key_set: ${CG}.settings.expand.key_set, key: document.getElementById('exp-key').value, busy: document.getElementById('btn-exp-save').disabled, boxModel: document.getElementById('exp-model').value })`);
check('保存 keeps the picked model and the key', sv.model === 'qwen-max' && sv.key_set === true && sv.key === '' && !sv.busy && sv.boxModel === 'qwen-max', js(sv));
await choose('#exp-kind', 1);
await setVal('#exp-base', 'https://api.anthropic.com');
await noReqs();
await openList();
const body2 = await lastBody(/POST .*\/api\/expand\/models$/);
const log2 = (await modelsLog()).pop();
check('no key typed: none sent, the panel uses the saved one', body2 && !('api_key' in body2) && body2.kind === 'anthropic' && log2.key === TYPED && log2.kind === 'anthropic', js([body2, log2]));
const names = await ev(`Array.from(document.querySelectorAll('#exp-models-list li')).map((li) => li.textContent)`);
check('Anthropic: the models with their names', js(names) === js(['claude-sonnet-4-5Claude Sonnet 4.5', 'claude-haiku-4-5Claude Haiku 4.5', 'claude-opus-4-1Claude Opus 4.1']), js(names));
check('the model in the box is not listed: nothing ticked, the first one marked', await ev(`document.querySelectorAll('#exp-models-list [aria-selected=true]').length === 0`) && (await activeId()) === 'claude-sonnet-4-5');
await shot(join(out, 'anthropic.png'));
await ev(`document.getElementById('exp-models-search').focus(); true`);
await UP();
await ENTER();
check('↑ from the first goes round to the last; Enter takes it', (await val('#exp-model')) === 'claude-opus-4-1', await val('#exp-model'));
// services without a list
await setVal('#exp-base', 'https://nolist.example.com/v1');
t0 = (await toastNow()).id;
await click('#btn-exp-models');
tm = await toastAfter(t0);
check('a service without a list: says so, type the name', tm.msg.includes('不提供模型列表') && tm.msg.includes('请直接手填模型名') && !(await popOpen()), js(tm));
await setVal('#exp-base', 'https://empty.example.com/v1');
t0 = (await toastNow()).id;
await click('#btn-exp-models');
tm = await toastAfter(t0);
check('an empty list: says so (an info toast)', tm.msg === '接口没有列出模型，请直接手填模型名' && tm.type === 'info' && !(await popOpen()) && !(await disabled('#btn-exp-models')), js(tm));

// ====================================================================================================
// Part two: the states the old checks did not play
// ====================================================================================================
await open();
await noReqs();

// ---------- the switch while a request is on its way is not pressed twice ----------
check('the switch is enabled when idle', !(await disabled('#set-auto-keep')));

// ---------- the dirty flag against a settings event ----------
await setVal('#exp-base', 'https://typed.example.com/v1');
await setVal('#exp-model', 'typed-model');
await setVal('#exp-system', 'typed instruction');
await setVal('#exp-key', 'typed-secret');
await pushExpand({ kind: 'anthropic', base_url: 'https://pushed.example.com', model: 'pushed-model', system: 'pushed instruction', key_set: true, key_tail: 'wxyz', configured: true });
await until(`document.getElementById('exp-key-state').textContent.includes('wxyz')`, 4000, 50);
const kept = await ev(`({ base: document.getElementById('exp-base').value, model: document.getElementById('exp-model').value, system: document.getElementById('exp-system').value, key: document.getElementById('exp-key').value, kind: document.querySelector('#exp-kind [data-part=select-label]').textContent })`);
check('edits in the card: a settings event leaves every field alone', js(kept) === js({ base: 'https://typed.example.com/v1', model: 'typed-model', system: 'typed instruction', key: 'typed-secret', kind: 'OpenAI 兼容' }), js(kept));
check('…but the key state line and 删掉密钥 follow it', (await text('#exp-key-state')) === '已保存密钥（…wxyz）。要换就在上面填新的，留空保持不变。' && !(await ev(`document.getElementById('btn-exp-clear-key').hidden`)));
await pushExpand({ key_set: true, key_tail: '' });
await until(`document.getElementById('exp-key-state').textContent === '已保存密钥。要换就在上面填新的，留空保持不变。'`, 4000, 50);
check('a saved key without a tail: no 「（…）」', (await text('#exp-key-state')) === '已保存密钥。要换就在上面填新的，留空保持不变。');
await pushExpand({ key_set: false, key_tail: '' });
await until(`document.getElementById('exp-key-state').textContent === '还没有填密钥。'`, 4000, 50);
check('no key: the line says so, 删掉密钥 is hidden', await ev(`document.getElementById('btn-exp-clear-key').hidden`));
// the search box of the list is not an edit
await open();
check('a fresh page: the fields show the saved settings (nothing dirty)', (await val('#exp-base')) === 'https://api.example.com/v1' && (await val('#exp-model')) === 'qwen-max' && (await val('#exp-key')) === '');
await openList();
await search('qwen');
await pushExpand({ model: 'pushed-search' });
check('typing in the list\'s search box is not an edit: a settings event still reaches the fields', !!(await until(`document.getElementById('exp-model').value === 'pushed-search'`, 3000, 50)));
await click('#btn-exp-models');
await open();
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-key', TYPED);
check('an edit of 接口地址 and 密钥 makes the card dirty (the event does not reach 模型名)', await dirtyHolds('pushed-a'));
await open();
await setVal('#exp-model', 'x');
await setVal('#exp-model', '');
check('an edit made and undone is still an edit (the flag stays)', await dirtyHolds('pushed-b'));
await open();
await choose('#exp-kind', 1);
check('another 接口 is an edit', await dirtyHolds('pushed-c'));
await open();
await setVal('#exp-system', 'own');
await click('#btn-exp-default');
check('恢复默认要求: the box gets the default, the card is dirty', (await val('#exp-system')).startsWith('You are a prompt engineer') && (await dirtyHolds('pushed-d')));
await open();
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-key', TYPED);
await setVal('#exp-model', 'saved-model');
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.model === 'saved-model' && document.getElementById('exp-key').value === ''`);
await pushExpand({ model: 'after-save', base_url: 'https://pushed.example.com' });
await until(`document.getElementById('exp-model').value === 'after-save'`, 4000, 50);
check('after a save the flag is cleared: the next settings event draws the fields again', (await val('#exp-base')) === 'https://pushed.example.com' && (await val('#exp-model')) === 'after-save' && (await val('#exp-key')) === '');

// ---------- a refused save: told, the edits stay, the busy button ----------
await open();
await noReqs();
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-model', 'm-refused');
await failNext('^PUT /api/settings$', '地址不对：试一试', 700);
t0 = (await toastNow()).id;
await click('#btn-exp-save');
await until(`document.getElementById('btn-exp-save').disabled`, 3000, 30);
const busySave = await ev(`({ save: document.getElementById('btn-exp-save').disabled, test: document.getElementById('btn-exp-test').disabled, clear: document.getElementById('btn-exp-clear-key').disabled })`);
tf = await toastAfter(t0);
await until(`!document.getElementById('btn-exp-save').disabled`, 3000, 50);
check('保存 is disabled while the request waits (the other buttons are not)', busySave.save && !busySave.test, js(busySave));
check('a refused save: an error toast with the panel\'s words; the edits stay; enabled again; nothing changed on the panel', tf.type === 'error' && tf.msg === '地址不对：试一试' && (await val('#exp-base')) === 'https://api.example.com/v1' && (await val('#exp-model')) === 'm-refused' && (await ev(`${CG}.settings.expand.model === 'saved-model'`)), js(tf));
await pushExpand({ model: 'pushed-e' });
await sleep(250);
check('…and the card is still dirty after the refusal', (await val('#exp-model')) === 'm-refused');
await noFail();
// the panel's own refusal (a bad address)
await setVal('#exp-base', 'ftp://nope');
t0 = (await toastNow()).id;
await click('#btn-exp-save');
tf = await toastAfter(t0);
check('the panel\'s own refusal of an address is shown as it is', tf.type === 'error' && tf.msg === '接口地址要以 http:// 或 https:// 开头', js(tf));
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-key', TYPED);
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.configured === true && document.getElementById('exp-key').value === ''`);
check('a save with a trimmed address and model goes through', (await server('/api/settings')).expand.model === 'm-refused');
await noReqs();
await setVal('#exp-base', '  https://spaced.example.com/v1  ');
await setVal('#exp-model', '  spaced  ');
await setVal('#exp-key', '   ');
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.model === 'spaced'`);
const spaced = await lastBody(/PUT .*\/api\/settings$/);
check('what 保存 sends: kind, address and model trimmed, the instruction as it is, no key (a blank one is none)', spaced && js(spaced) === js({ expand: { kind: 'openai', base_url: 'https://spaced.example.com/v1', model: 'spaced', system: await val('#exp-system') } }), js(spaced));

// ---------- 删掉密钥: the question, 取消, Escape, then yes ----------
await noReqs();
await setVal('#exp-model', 'edited-before-clear');
await click('#btn-exp-clear-key');
await until(`document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)').length === 1`, 3000, 50);
const dlg = await ev(`(() => { const d = ${confirmTop}; return { title: d.querySelector('h2').textContent, msg: d.querySelector('[data-part=modal-msg]').textContent, buttons: Array.from(d.querySelectorAll('button')).map((x) => x.textContent), ok: getComputedStyle(d.querySelector('button[type=submit]')).backgroundColor }; })()`);
check('the question: 请确认, the words, 取消 and 删掉 (the grape button)', dlg.title === '请确认' && dlg.msg === '删掉保存的密钥？之后要重新填才能用外部模型扩写。' && js(dlg.buttons) === js(['取消', '删掉']) && dlg.ok === 'rgb(95, 39, 205)', js(dlg));
check('the button waits (disabled) while the question is open', await disabled('#btn-exp-clear-key'));
await shot(join(out, 'clear-question.png'));
await confirmButton('取消');
await sleep(300);
check('取消: nothing sent, the dialog is gone, the button works again, the key and the edit are as they were', (await modals()) === 0 && (await reqs(/PUT .*\/api\/settings$/)).length === 0 && !(await disabled('#btn-exp-clear-key')) && (await ev(`${CG}.settings.expand.key_set === true`)) && (await val('#exp-model')) === 'edited-before-clear');
await click('#btn-exp-clear-key');
await until(`document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)').length === 1`, 3000, 50);
await ESC();
await sleep(300);
check('Escape is a 取消 too', (await modals()) === 0 && (await reqs(/PUT .*\/api\/settings$/)).length === 0 && !(await disabled('#btn-exp-clear-key')));
await click('#btn-exp-clear-key');
await until(`document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)').length === 1`, 3000, 50);
await ev(`(() => { const d = document.querySelector('[data-part=modal-backdrop]'); d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true; })()`);
await sleep(300);
check('a click on the veil is a 取消 too', (await modals()) === 0 && (await reqs(/PUT .*\/api\/settings$/)).length === 0);
await failNext('^PUT /api/settings$', '删不掉：试一试', 0);
await click('#btn-exp-clear-key');
await until(`document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)').length === 1`, 3000, 50);
t0 = (await toastNow()).id;
await confirmButton('删掉');
tf = await toastAfter(t0);
check('a refused delete: an error toast, the key stays, the line still says so', tf.type === 'error' && tf.msg === '删不掉：试一试' && (await ev(`${CG}.settings.expand.key_set === true`)) && !(await ev(`document.getElementById('btn-exp-clear-key').hidden`)), js(tf));
await noFail();
await noReqs();
await click('#btn-exp-clear-key');
await until(`document.querySelectorAll('[role="dialog"]:not(#exp-models-pop)').length === 1`, 3000, 50);
t0 = (await toastNow()).id;
await confirmButton('删掉');
tf = await toastAfter(t0);
await clearEnd(`${CG}.settings.expand.key_set === false`);
const delBody = await lastBody(/PUT .*\/api\/settings$/);
check('删掉: PUT { expand: { api_key: "" } } and the toast 密钥已删掉 (an info toast)', js(delBody) === js({ expand: { api_key: '' } }) && tf.msg === '密钥已删掉' && tf.type === 'info', js([delBody, tf]));
check('…the line says no key, the button is hidden and works again, the fields are drawn from the answer (the edit is gone)', (await text('#exp-key-state')) === '还没有填密钥。' && (await ev(`document.getElementById('btn-exp-clear-key').hidden && !document.getElementById('btn-exp-clear-key').disabled`)) && (await val('#exp-model')) === 'spaced');

// ---------- 测试外部模型: not set up, the waiting text, a failure, a save first, the answer ----------
await open();
await noReqs();
check('the output box is hidden until a test', await ev(`document.getElementById('exp-output').hidden`));
await failNext('^POST /api/expand$', '外部模型没有回答：试一试', 700);
await click('#btn-exp-test');
await until(`!document.getElementById('exp-output').hidden`, 3000, 30);
const waiting = await ev(`({ out: document.getElementById('exp-output').textContent, test: document.getElementById('btn-exp-test').disabled, save: document.getElementById('btn-exp-save').disabled })`);
check('the test says what it does while it waits, and the button is disabled (the others are not)', waiting.out === `外部模型在扩写「${PROMPT}」…` && waiting.test && !waiting.save, js(waiting));
await until(`document.getElementById('exp-output').textContent.startsWith('没有成功')`, 4000, 50);
check('a failing test: 「没有成功：」 and the panel\'s words in the box; nothing was saved first (not dirty)', (await text('#exp-output')) === '没有成功：外部模型没有回答：试一试' && (await reqs(/PUT .*\/api\/settings$/)).length === 0, await text('#exp-output'));
check('…the button works again', !(await disabled('#btn-exp-test')));
await noFail();
await click('#btn-exp-test');
await until(`document.getElementById('exp-output').textContent.startsWith('没有成功：还没有配置')`, 4000, 50);
check('not set up: the panel\'s words say where to set it up', (await text('#exp-output')) === '没有成功：还没有配置外部模型：到「设置」里填好接口地址、模型名和密钥', await text('#exp-output'));
const post0 = await lastBody(/POST .*\/api\/expand$/);
check('the test asks for the sentence about the cat', js(post0) === js({ prompt: PROMPT }), js(post0));
await shot(join(out, 'test-failed.png'));
// dirty: the test saves first, then asks
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-model', 'm-tested');
await setVal('#exp-key', TYPED);
await noReqs();
await click('#btn-exp-test');
const answered = await until(`document.getElementById('exp-output').textContent.startsWith('A detailed picture of')`, 8000, 50);
const order = (await reqs(/(PUT|POST) .*\/api\/(settings|expand)$/)).map((r) => `${r[0]} ${r[1]}`);
check('a dirty card: 测试 saves it first (PUT, then POST /api/expand)', js(order) === js(['PUT /api/settings', 'POST /api/expand']), js(order));
check('…the answer\'s text is in the box (with the model just saved)', !!answered && (await text('#exp-output')) === `A detailed picture of: ${PROMPT} (by m-tested)`, await text('#exp-output'));
check('…the card is drawn from the saved answer (the key is not in the box any more), no longer dirty', (await val('#exp-key')) === '' && (await dirtyHolds('pushed-f') === false));
await open();
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-model', 'm-tested-2');
await failNext('^PUT /api/settings$', '先存不了：试一试', 0);
await noReqs();
t0 = (await toastNow()).id;
await click('#btn-exp-test');
tf = await toastAfter(t0);
check('a failed save before the test: an error toast, no request for the test, no output', tf.type === 'error' && tf.msg === '先存不了：试一试' && (await reqs(/POST .*\/api\/expand$/)).length === 0 && (await ev(`document.getElementById('exp-output').hidden`)), js(tf));
await noFail();

// ---------- the list: more states ----------
await open();
await setVal('#exp-base', 'https://api.example.com/v1');
await setVal('#exp-key', TYPED);
// busy: the button waits while the models are asked for
await failNext('^POST /api/expand/models$', '拿不到列表：试一试', 700);
t0 = (await toastNow()).id;
await click('#btn-exp-models');
await until(`document.getElementById('btn-exp-models').disabled`, 3000, 30);
check('获取模型 is disabled while the request waits', await ev(`document.getElementById('btn-exp-models').disabled`));
tm = await toastAfter(t0);
check('a refused request: an error toast with the panel\'s words, no list, the button works again', tm.type === 'error' && tm.msg === '拿不到列表：试一试' && !(await popOpen()) && !(await disabled('#btn-exp-models')), js(tm));
await noFail();
await openList();
// every key
await ev(`document.getElementById('exp-models-search').focus(); true`);
check('the marked entry at first is the first (nothing in 模型名)', (await activeId()) === 'deepseek-chat' && (await attr('#exp-models-search', 'aria-activedescendant')) === 'exp-model-opt-0');
const modelBefore = await val('#exp-model');
await UP();
check('↑ from the first goes round to the last (the long name), which is scrolled into view', (await activeId()).startsWith('vendor/a-very-long') && await ev(`(() => { const a = document.querySelector('#exp-models-list li[data-active=true]').getBoundingClientRect(); const l = document.getElementById('exp-models-list').getBoundingClientRect(); return a.top >= l.top - 1 && a.bottom <= l.bottom + 1; })()`));
await DOWN();
check('↓ from the last goes round to the first, scrolled back into view', (await activeId()) === 'deepseek-chat' && (await ev(`document.getElementById('exp-models-list').scrollTop === 0`)));
for (let i = 0; i < 12; i += 1) await DOWN();
check('↓ twelve times: the thirteenth entry, always inside the list\'s view', (await activeId()) === 'demo-model-09' && await ev(`(() => { const a = document.querySelector('#exp-models-list li[data-active=true]').getBoundingClientRect(); const l = document.getElementById('exp-models-list').getBoundingClientRect(); return a.top >= l.top - 1 && a.bottom <= l.bottom + 1; })()`), await activeId());
check('the arrow keys do not move the caret or scroll the page (the default is prevented)', await ev(`(() => { const e = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }); document.getElementById('exp-models-search').dispatchEvent(e); return e.defaultPrevented; })()`));
await search('zzz');
await DOWN();
await UP();
check('no match: the arrows do nothing, no marked entry (no aria-activedescendant)', (await activeId()) === '' && (await attr('#exp-models-search', 'aria-activedescendant')) === null);
await ENTER();
check('no match: Enter picks nothing, the list stays open, 模型名 as it was', (await popOpen()) && (await val('#exp-model')) === modelBefore);
await search('');
check('the search emptied: all of them are back', (await shownIds()).length === 41);
await search('  QWEN  ');
check('the search is trimmed and ignores case', js(await shownIds()) === js(['qwen-plus', 'qwen-max']));
await search('通义千问 max');
check('a name with a space matches as one text', js(await shownIds()) === js(['qwen-max']));
await search('');
// the mouse (a desktop only: a phone has no pointer to move)
if (!phone) {
  const [cx, cy] = await centerOf(item('demo-model-02'));
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy });
  await until(`${item('demo-model-02')}.dataset.active === 'true'`, 2000, 50);
  check('the mouse moving over an entry marks it (aria-activedescendant follows)', (await activeId()) === 'demo-model-02' && (await attr('#exp-models-search', 'aria-activedescendant')) === await ev(`${item('demo-model-02')}.id`));
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
  check('pressing an entry does not take the focus from the search box', await ev(`document.activeElement === document.getElementById('exp-models-search')`));
  check('…and does not pick yet (the click does)', (await popOpen()) && (await val('#exp-model')) === modelBefore);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
  await sleep(200);
  check('the click picks it: 模型名, closed, 模型名 focused', (await val('#exp-model')) === 'demo-model-02' && !(await popOpen()) && (await ev(`document.activeElement === document.getElementById('exp-model')`)));
  await ev(`document.activeElement.blur(); true`);
} else {
  await press(await centerOf(item('demo-model-02')));
  check('phone: a tap picks it, closes the list', (await val('#exp-model')) === 'demo-model-02' && !(await popOpen()));
}
// open with the model in the box ticked, even with a search; typing in 模型名 afterwards does not redraw the ticks
await openList();
check('open again: demo-model-02 is ticked and marked, in view', (await ev(`document.querySelector('#exp-models-list [aria-selected=true]').dataset.id`)) === 'demo-model-02' && (await activeId()) === 'demo-model-02');
await setVal('#exp-model', 'demo-model-05');
check('typing in 模型名 while the list is open: the ticks are as drawn (they follow at the next search)', (await ev(`document.querySelector('#exp-models-list [aria-selected=true]').dataset.id`)) === 'demo-model-02');
await search('demo-model-0');
check('a new search draws again: the model in the box (demo-model-05) is ticked and marked', (await ev(`document.querySelector('#exp-models-list [aria-selected=true]').dataset.id`)) === 'demo-model-05' && (await activeId()) === 'demo-model-05');
await ev(`document.getElementById('exp-models-search').focus(); true`);
await ENTER();
check('Enter on the marked entry that is already in 模型名: closes, nothing changes', !(await popOpen()) && (await val('#exp-model')) === 'demo-model-05');
await click('#btn-exp-save');
await saveEnd(`${CG}.settings.expand.model === 'demo-model-05'`);
await openList();
await ev(`document.getElementById('exp-models-search').focus(); true`);
await ENTER();
check('picking the model that is saved already leaves the card clean: a settings event reaches 模型名', !(await popOpen()) && (await pushExpand({ model: 'pushed-g' }), await until(`document.getElementById('exp-model').value === 'pushed-g'`, 3000, 50)));
await openList();
check('the card is raised while the list is open; closed, it is not', (await cardZ()) === '15');
await ESC();
check('…closed by Escape: back to its own level, the focus on the button, aria-expanded false', (await cardZ()) !== '15' && (await attr('#btn-exp-models', 'aria-expanded')) === 'false' && (await ev(`document.activeElement === document.getElementById('btn-exp-models')`)));
await ESC();
check('Escape with the list closed does nothing (no error, still closed)', !(await popOpen()));
await openList();
await shot(join(out, 'list-again.png'));
await click('#btn-exp-models');

check('no overflow', await noOverflow());
if (phone) {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: no overflow at the end either', o <= 1, String(o));
}
await fullShot(join(out, 'final.png'));
check('no page errors', b.errors.filter((e) => !/status of 4\d\d|status of 500|Failed to load resource/.test(e)).length === 0, b.errors.join(' | ').slice(0, 400));
// leave the mock as the other checks expect it
await fetch(`${BASE}/mock/settings?auto_keep=0`);
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
