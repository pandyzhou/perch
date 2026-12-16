// The form and the machine flows of the generated plugin page of 创作 (web/src/pages/create/gen with form/), on the MOSS 生图 page: what the old checks
// cdp_expand.mjs, cdp_triggers.mjs, cdp_sampler.mjs (also its `legacy` variant), cdp_models.mjs (also `missing`), cdp_machines.mjs (what it asserts on the page
// itself: the hint above the rows, their place, the paths, a machine grabbed, deployed from the page and let go), cdp_overview.mjs (the 创作 tab's sub-pages and
// the generated page: deep links, `#gen`, the panes), cdp_deployflow.mjs (the generated page's part: the picker with machines that have no deployment, a deploy
// with a changed 规格, progress, ready) and cdp_f1.mjs (the settings_changed note on a generated page, the order of the sub-pages) said of the old page.
// The old assertions are the specification; where one was about a class of the old DOM it is said here with `data-part`, `data-input`, `data-act` or the page
// object (`window.__cg.pages.get(id)`: the controller; `.page` is the old page object: form(), resolved(), dryBuild(), lists ...).
// Sections, in this order (the ones that change what the mock holds come last): 扩写 (cdp_expand), 触发词 (cdp_triggers), the sampler lists (cdp_sampler,
// then `legacy`: a sampler of the old long list in the old page's storage), the model lists (cdp_models, then `missing`: a VAE the machine lacks),
// the sub-pages of 创作 (cdp_overview), the note of a deployment with changed settings (cdp_f1), the sound input's upload that outlives a change of the
// mode (the page's own, not an old check), the machines of the page (cdp_machines) and the deploy flow (cdp_deployflow).
// Not here: the 设置 tab's 扩写 card (cdp_settings.mjs), the machine bar's rows of a plugin (cdp_machinebar.mjs), the live GPU memory (实际占用: it is on the
// 状态 and 插件 pages in the old check, not on the generated page: cdp_dashboard.mjs, cdp_plugins.mjs), the chat runner and the 素材库 picker of cdp_f1.mjs
// (cdp_chatrunner.mjs, cdp_library.mjs), and everything about the right-hand column and the enlarged view (cdp_genside.mjs, cdp_genview.mjs).
// usage: MOCK_CHAT=1 MOCK_EXTRA=1 MOCK_TTS=1 node web/cdp_genform.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, stillFn, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MOCK = BASE;
await fetch(`${MOCK}/mock/pending?n=0`);
await fetch(`${MOCK}/mock/comfy?reset=1&slow=40`);
await fetch(`${MOCK}/mock/tts?reset=1`);
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));
const still = stillFn((expr) => b.ev(expr));

const js = (s) => JSON.stringify(s);
const A100 = 'default/grab-1765341021';
const G4 = 'default/grab-1765344444';
const T4 = 'awork1234/grab-1765362222';
const M = 'moss-image';
const CG = 'window.__cg.store.getState()';
const CGS = 'window.__cg.store';
const ctl = (id) => `window.__cg.pages.get(${js(id)})`;
const PG = (id) => `${ctl(id)}.page`;
const ST = (id) => `${ctl(id)}.store.getState()`;
const PAGE = (id) => `[data-part=page][data-plugin=${id}]`;
const CARD = (id) => `${PAGE(id)} [data-part=card]`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
/** React tracks the value of a field: it is set through the native setter, and an `input` event tells the page. */
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; if (!x) return false; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => [r[0], r[1], r[2]])`);
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? t.msg : ''; })()`);
const toastIs = (msg, ms = 8000) => until(`(() => { const t = ${CG}.toast; return !!t && t.msg === ${js(msg)}; })()`, ms);
const toastHas = (part, ms = 8000) => until(`(() => { const t = ${CG}.toast; return !!t && t.msg.includes(${js(part)}); })()`, ms);
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};
const mockJson = async (path, init) => (await fetch(`${MOCK}${path}`, init)).json().catch(() => ({}));
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const colorOf = (v) => ev(`(() => { const d = document.createElement('div'); d.style.color = 'var(${v})'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);

// ---------- real presses and keys, as a user has them ----------
const KEYS = { Escape: [27, 'Escape'], Enter: [13, 'Enter'], Tab: [9, 'Tab'], Shift: [16, 'ShiftLeft'], Space: [32, 'Space'] };
async function press(k) {
  const [vk, code] = KEYS[k];
  const text = k === 'Enter' ? '\r' : k === 'Space' ? ' ' : undefined;
  const base = { key: k === 'Space' ? ' ' : k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
async function pressOn(expr) {
  const at = await ev(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + Math.min(r.height / 2, 12) }; })()`);
  if (!at) return false;
  if (phone) {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  }
  return true;
}

// the browser's storage: the first load is clean; `cg-seed` (sessionStorage, once) puts a state in before the page's own code runs
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try {
    const drop = () => [localStorage, sessionStorage].forEach((s) => Object.keys(s).filter((k) => /^cg-(page|gen|expand-model|webui-hint)/.test(k)).forEach((k) => s.removeItem(k)));
    if (!sessionStorage.getItem('cg-init')) { drop(); sessionStorage.setItem('cg-init', '1'); }
    const seed = sessionStorage.getItem('cg-seed');
    if (seed) { sessionStorage.removeItem('cg-seed'); const o = JSON.parse(seed); if (o.clear) drop();
      Object.entries(o.local || {}).forEach(([k, v]) => localStorage.setItem(k, v)); Object.entries(o.session || {}).forEach(([k, v]) => sessionStorage.setItem(k, v)); }
  } catch (e) {}
  // window.open is noted, not followed: the check stays on the panel's page
  window.__opened = []; window.open = (u, t, f) => { window.__opened.push([String(u), t === undefined ? null : t, f === undefined ? null : f]); return null; };
  // a request held back for window.__slow.ms (a list that is read late), and the library's upload held by window.__hold()
  const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };
  window.__slow = null; window.__gate = null;
  window.__hold = () => { window.__gate = new Promise((r) => { window.__open = () => { window.__gate = null; r(); }; }); };
  const __g = window.fetch;
  window.fetch = (u, o) => { const s = window.__slow; const g = window.__gate;
    if (g && /\\/api\\/library\\/upload/.test(String(u))) return g.then(() => __g(u, o));
    if (s && new RegExp(s.re).test(String(u))) return new Promise((r) => setTimeout(r, s.ms)).then(() => __g(u, o)); return __g(u, o); };`,
});
/** Leave the page the way a user would: its event stream is closed first (a browser holds six connections per host, and the panel's load would wait for one). */
async function nav(url) {
  await ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url });
}
/** Open a page of 创作 and wait for its controller, its machine and its build.js. */
async function open(id, hash = `#create/${id}`, seed, wait = true) {
  if (seed && !String(await b.ev(`location.origin`).catch(() => 'null')).startsWith('http')) {
    await send('Page.navigate', { url: `${MOCK}/#plugins` });
    await until(`!!window.__cg && !!window.__cg.store`, 30000, 150);
  }
  if (seed) await ev(`(sessionStorage.setItem('cg-seed', ${js(JSON.stringify(seed))}), true)`);
  await nav(`${MOCK}/${hash}`);
  const ok = await until(`!!window.__cg && !!window.__cg.pages && !!${ctl(id)} && !!${q(PAGE(id))}`, 30000, 150);
  await ev(`(window.__toasts = [], window.__cg.store.subscribe((st) => { if (st.toast && window.__toasts[window.__toasts.length - 1] !== st.toast.msg) window.__toasts.push(st.toast.msg); }), true)`).catch(() => false);
  if (ok && wait) await until(`${PG(id)}.ready() && ${ST(id)}.build.state === 'ok' && !!${PG(id)}.lists`, 30000, 150);
  return ok;
}
/** The MOSS page, the 高级设置 open. */
async function openM(seed) {
  const ok = await open(M, `#create/${M}`, seed);
  await ev(`(${q(`${CARD(M)} details[data-part=advanced]`)}.open = true, true)`);
  await frames();
  return ok;
}
const settle = (id) => until(`${ST(id)}.build.state === 'ok' && !${ST(id)}.busy && !${ST(id)}.submitting`, 15000);
const goSub = (to) => click(`#create-sub [data-sub="${to}"]`);

// ---------- the themed dropdowns (data-part=select): a button, a list that exists only while it is open ----------
const FORM = (id) => `${CARD(M)} [data-input="${id}"]`;
const wrapOf = (btn) => `${q(btn)}.closest('[data-part=select]')`;
const isOpen = (btn) => ev(`${q(btn)}.getAttribute('aria-expanded') === 'true'`);
async function openSel(btn) {
  if (!(await isOpen(btn))) await ev(`(${q(btn)}.click(), true)`);
  return until(`!!${wrapOf(btn)}.querySelector('[data-part=select-list]')`, 3000);
}
async function closeSel(btn) {
  if (await isOpen(btn)) await ev(`(${q(btn)}.click(), true)`);
  return until(`!${wrapOf(btn)}.querySelector('[data-part=select-list]')`, 3000);
}
/** [label, description, selected] of each entry of the open list. */
const entries = (btn) => ev(`Array.from(${wrapOf(btn)}.querySelectorAll('[data-part=select-list] li')).map((li) => { const s = li.querySelector('small'); const d = s ? s.textContent : ''; return [li.textContent.slice(0, li.textContent.length - d.length), d, li.getAttribute('aria-selected') === 'true']; })`);
const selLabel = (btn) => ev(`${q(btn)}.textContent`);
/** Take an entry by its label, the way a user does (a press on it). */
async function takeSel(btn, label) {
  await openSel(btn);
  const ok = await ev(`(() => { const li = Array.from(${wrapOf(btn)}.querySelectorAll('[data-part=select-list] li')).find((x) => { const s = x.querySelector('small'); const t = x.textContent; return t.slice(0, t.length - (s ? s.textContent.length : 0)) === ${js(label)}; });
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await until(`!${wrapOf(btn)}.querySelector('[data-part=select-list]')`, 3000);
  return ok;
}
/** The names of the entries of a form select, as a list read once and closed again. */
async function labelsOf(id) {
  const btn = FORM(id);
  await openSel(btn);
  const e = await entries(btn);
  await closeSel(btn);
  return e;
}

const PROMPT = `${CARD(M)} [data-input=prompt]`;
const EXP = (part) => `${CARD(M)} [data-part=expand] [data-part=${part}]`;
const GO = EXP('expand-go');
const UNDO = EXP('expand-undo');
const NOTE = EXP('expand-note');
const MODEL = `${EXP('expand-model')} [data-part=select-btn]`;
const modeBtn = (m) => `${CARD(M)} [data-mode=${m}]`;
const ORIGINAL = '雨夜的东京街头，少女回头看';
const SYSTEM = 'Rewrite the request as one vivid English sentence.';

// ====================================================================================================================
// 1. 扩写 (old cdp_expand.mjs: the MOSS page's row; its part about the 设置 tab's card is cdp_settings.mjs)
// ====================================================================================================================
check('the MOSS page opens', await openM({ clear: true }));
const bar = await ev(`(() => { const r = ${q(EXP('expand-go'))}; return { go: r.textContent, undo: ${q(UNDO)}.hidden, enhance: !!${q(`${CARD(M)} [data-input=enhance]`)}, advanced: ${q(`${CARD(M)} details[data-part=advanced]`)}.textContent.includes('提示词增强') }; })()`);
check('t2i: 扩写 under the prompt, no 还原 yet', bar.go === '扩写' && bar.undo, JSON.stringify(bar));
await openSel(MODEL);
const e0 = await entries(MODEL);
await closeSel(MODEL);
check('the machine\'s model is offered by its name (the text encoder\'s, as 高级设置 names it), 机器上的模型 under it', JSON.stringify(e0[0]) === JSON.stringify(['Qwen3.5 Heretic', '机器上的模型', true]), JSON.stringify(e0));
check('no outside model set up: 外部模型, and where to set it up', JSON.stringify(e0[1]) === JSON.stringify(['外部模型', '还没有配置：到「设置」里填', false]), JSON.stringify(e0));
check('no 提示词增强 switch any more', !bar.enhance && !bar.advanced, JSON.stringify(bar));
await setVal(PROMPT, ORIGINAL);

// 外部模型, not set up
await takeSel(MODEL, '外部模型');
await click(GO);
check('外部模型 without a key: says where to set it up; the prompt stays', await toastHas('还没有配置外部模型', 5000) && (await ev(`${q(PROMPT)}.value`)) === ORIGINAL, await toastNow());
// set up (the panel's API, as the 设置 tab's card does): the `settings` event follows
await mockJson('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expand: { kind: 'openai', base_url: 'https://api.example.com/v1', model: 'm-test-2', api_key: 'sk-test-0123456789abcd', system: SYSTEM } }) });
check('the settings come to the page', await until(`${CG}.settings && ${CG}.settings.expand && ${CG}.settings.expand.configured === true`, 8000));
await until(`${q(MODEL)}.textContent === 'm-test-2'`, 4000);
await openSel(MODEL);
const named = await entries(MODEL);
await closeSel(MODEL);
check('set up: the outside model is offered by its name, 外部模型 under it; the row shows the chosen one', JSON.stringify(named[1]) === JSON.stringify(['m-test-2', '外部模型', true]) && (await selLabel(MODEL)) === 'm-test-2', JSON.stringify(named));
await click(GO);
const busy = await until(`${q(GO)}.textContent === '扩写中…' && ${q(PROMPT)}.readOnly === true`, 3000);
await until(`${q(PROMPT)}.value.startsWith('A detailed picture of')`, 8000);
const expanded = await ev(`${q(PROMPT)}.value`);
const st1 = await ev(`({ undo: !${q(UNDO)}.hidden, note: ${q(NOTE)}.textContent, ro: ${q(PROMPT)}.readOnly })`);
check('外部模型: while it works the box is read-only and the button says so', busy);
check('外部模型: the result replaces the prompt, 还原 shows, a note says so', typeof expanded === 'string' && expanded.includes(ORIGINAL) && st1.undo && st1.note === '已用 m-test-2 扩写：看过、改好再生成' && !st1.ro, JSON.stringify([expanded, st1]));
check('the expansion asked the panel with the prompt', (await mockJson('/mock/expandlog')).log.pop().prompt === ORIGINAL);
check('…through POST /api/expand with that prompt', (await reqs(/POST .*\/api\/expand$/)).some((r) => JSON.parse(r[2]).prompt === ORIGINAL));
await shot(shotName('expanded-external'));
await click(UNDO);
check('还原: the prompt before the 扩写 is back, 还原 hides', (await ev(`${q(PROMPT)}.value`)) === ORIGINAL && (await ev(`${q(UNDO)}.hidden`)));

// 机器上的模型: a text-only workflow on the machine
const jobsBefore = await ev(`${PG(M)}.jobs().length`);
const promptsBefore = (await reqs(/POST .*\/api\/prompt$/)).length;
await takeSel(MODEL, 'Qwen3.5 Heretic');
await click(GO);
await until(`${q(PROMPT)}.value.startsWith('Anime-style')`, 20000, 200);
const mexp = await ev(`${q(PROMPT)}.value`);
const sent = (await reqs(/POST .*\/api\/prompt$/)).slice(promptsBefore);
const wf = sent.length ? JSON.parse(sent[0][2]) : null;
const tg = wf ? Object.values(wf.prompt).find((n) => n.class_type === 'TextGenerateV2') : null;
check('机器上的模型: the machine\'s text comes back into the prompt', typeof mexp === 'string' && (await ev(`${q(NOTE)}.textContent`)) === '已用 Qwen3.5 Heretic 扩写：看过、改好再生成', String(mexp).slice(0, 80));
check('…one workflow: the text encoder, TextGenerateV2 with the 设置 tab\'s instruction, PreviewAny; another client id', sent.length === 1 && !!tg && tg.inputs.prompt === ORIGINAL
  && tg.inputs.system_prompt === SYSTEM && Object.values(wf.prompt).some((n) => n.class_type === 'PreviewAny') && String(wf.client_id).endsWith('-text'),
JSON.stringify(wf && { client: wf.client_id, nodes: Object.values(wf.prompt).map((n) => n.class_type) }));
check('…and it is not a job of the list', (await ev(`${PG(M)}.jobs().length`)) === jobsBefore);
// the list, opened: both models by their names, what each is under the name
await openSel(MODEL);
const open1 = await ev(`(() => { const l = ${wrapOf(MODEL)}.querySelector('[data-part=select-list]'); const r = l.getBoundingClientRect(); return { items: Array.from(l.children).map((li) => li.textContent), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth }; })()`);
check('the open list: each model\'s name with what it is, inside the window', JSON.stringify(open1.items) === JSON.stringify(['Qwen3.5 Heretic机器上的模型', 'm-test-2外部模型']) && open1.left >= 0 && open1.right <= open1.vw, JSON.stringify(open1));
await shot(shotName('models-open'));
await closeSel(MODEL);
await click(UNDO);
// another text encoder in 高级设置: the row names that one (the mock's machines get a second one first)
await mockJson('/mock/comfy?encoders=2');
check('the page opens again, the machines have two text encoders', await openM());
await until(`(() => { const b = ${q(FORM('clip'))}; return !!b; })()`, 5000);
const clips = await labelsOf('clip');
const other = (clips.find((x) => !x[0].startsWith('跟随') && x[0] !== 'Qwen3.5 Heretic') || [''])[0];
check('the text encoder offers a second one', clips.length > 2 && other === 'Qwen3.5 9B int8', JSON.stringify(clips));
await takeSel(FORM('clip'), other);
await until(`${q(FORM('clip'))}.textContent === ${js(other)}`, 3000);
await openSel(MODEL);
const renamed = await entries(MODEL);
await closeSel(MODEL);
check('another text encoder in 高级设置: the 扩写 row offers the machine\'s model by that name', renamed[0][0] === other && renamed[0][1] === '机器上的模型', JSON.stringify([other, renamed]));
await takeSel(FORM('clip'), clips[0][0]);
await openSel(MODEL);
const renamed2 = await entries(MODEL);
await closeSel(MODEL);
check('…and back to following the deployment: its name again', renamed2[0][0] === 'Qwen3.5 Heretic', JSON.stringify(renamed2));
await mockJson('/mock/comfy?encoders=1');
// 一句话改图: no 扩写
await click(modeBtn('edit'));
check('一句话改图: no 扩写 (an instruction is not expanded)', await until(`${PG(M)}.mode() === 'edit' && !${q(`${CARD(M)} [data-part=expand]`)}`, 4000));
await click(modeBtn('t2i'));
check('back in 文生图 the row is there again', await until(`${PG(M)}.mode() === 't2i' && !!${q(`${CARD(M)} [data-part=expand]`)}`, 4000));
// a generation: no text model in the picture's workflow
await setVal(PROMPT, ORIGINAL);
const before2 = (await reqs(/POST .*\/api\/prompt$/)).length;
await click(`${PAGE(M)} [data-part=submit-button]`);
await until(`window.__reqs.filter((r) => r[1] === 'POST' && /\\/api\\/prompt$/.test(r[0])).length > ${before2}`, 10000);
const gen = JSON.parse((await reqs(/POST .*\/api\/prompt$/)).slice(before2)[0][2]);
const types = Object.values(gen.prompt).map((n) => n.class_type);
const enc = Object.values(gen.prompt).find((n) => n.class_type === 'CLIPTextEncode');
check('生成: the workflow has no TextGenerateV2 / PreviewAny; the prompt is encoded as it stands', !types.includes('TextGenerateV2') && !types.includes('PreviewAny') && enc && enc.inputs.text === ORIGINAL && !('enhance' in gen.extra_data.extra_pnginfo.colab_grabber), JSON.stringify(types));
await settle(M);
await noOverflow('the 扩写 row');
await shot(shotName('moss-expand'));

// ====================================================================================================================
// 2. 触发词 (old cdp_triggers.mjs: the MoeMoeMoss LoRA's own words, 画师 tags, 扩写 keeping them)
// ====================================================================================================================
const A = '<|artist|>ciloranko<|/artist|>';
const B = '<|artist|>wlop<|/artist|>';
const TEXT = ORIGINAL;
await mockJson('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expand: { kind: 'openai', base_url: 'https://api.example.com/v1', model: 'm-test', api_key: 'sk-test-0123456789abcd' } }) });
check('the page opens with 外部模型 chosen for 扩写 (the outside model is set up)', await openM({ clear: true, local: { 'cg-expand-model:moss-image': 'external' } })
  && await until(`${CG}.settings.expand.configured === true && ${q(MODEL)}.textContent === 'm-test'`, 8000));
const TRIG = `${CARD(M)} [data-part=expand] [data-part=trig]`;
const TB = `${TRIG} [data-part=trig-btn]`;
const POP = `${TRIG} [data-part=trig-pop]`;
const words = await ev(`${PG(M)}.setting('extra_models')[0].trained_words`);
const prompt = () => ev(`${q(PROMPT)}.value`);
const btnText = () => ev(`${q(TB)}.textContent`);
const popOpen = () => ev(`!${q(POP)}.hidden`);
const chipOf = (label) => `${qa(`${POP} [data-part=trig-word]`)}.find((c) => c.textContent === ${js(label)})`;
const clickChip = (label) => ev(`(${chipOf(label)}.click(), true)`);
const chipOn = (label) => ev(`(() => { const c = ${chipOf(label)}; return !!c && c.getAttribute('aria-pressed') === 'true'; })()`);
const shownChips = () => ev(`${qa(`${POP} [data-part=trig-word]`)}.filter((c) => !c.hidden && !c.closest('[hidden]')).map((c) => c.textContent)`);
const searchBox = (t) => ev(`(() => { const x = ${q(`${POP} [data-part=trig-search]`)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);

// ---------- no LoRA: no button ----------
check('no LoRA yet: no 触发词 button (the box is hidden) and no list under the prompt', await ev(`${q(TRIG)}.hidden && !${q(`${CARD(M)} [data-part=trig-row]`)}`));
await click(`${CARD(M)} [data-act=lora-add]`);
await until(`!${q(TRIG)}.hidden`, 5000);
const row = await ev(`(() => { const r = ${q(`${CARD(M)} [data-part=expand]`)}; const t = ${q(TRIG)}; const f = ${q(`${CARD(M)} [data-input=negative]`)}.closest('.gen-textfield');
  const noteEl = r.querySelector('[data-part=expand-note]');
  return { inRow: t.parentElement === r, last: r.lastElementChild === noteEl ? noteEl.previousElementSibling === t : r.lastElementChild === t, gap: Math.round(f.getBoundingClientRect().top - r.getBoundingClientRect().bottom) }; })()`);
check('a LoRA with trigger words: the 触发词 button sits in the 扩写 row, nothing else is added under it', row.inRow && row.last && row.gap < 40, JSON.stringify(row));
check('…and the next field clears the row (8 px at least)', row.gap >= 8, JSON.stringify(row));
check('the button counts the words', (await btnText()) === `触发词（${words.length}）`, `${await btnText()} / ${words.length}`);
// ---------- the panel ----------
// Measured from the top of the 扩写 row, not the page: a panel that pushes the fields changes it, a part above the card (a deploying machine) that changes height on its own does not.
const DIST_X = `Math.round(${q(`${CARD(M)} [data-input=negative]`)}.getBoundingClientRect().top - ${q(`${CARD(M)} [data-part=expand]`)}.getBoundingClientRect().top)`;
const PAGE_X = `Math.round(${q(`${CARD(M)} [data-input=negative]`)}.getBoundingClientRect().top + scrollY)`;
const dist0 = await still(DIST_X);
const page0 = await ev(PAGE_X);
await click(TB);
await until(`!${q(POP)}.hidden`, 2000);
await sleep(150);
const fine = await ev(`matchMedia('(pointer: fine)').matches`);
const pop = await ev(`(() => { const p = ${q(POP)}; const r = p.getBoundingClientRect();
  return { chips: p.querySelectorAll('[data-part=trig-word]').length, title: p.querySelector('[data-part=trig-title]').textContent, focus: document.activeElement === p.querySelector('[data-part=trig-search]'),
    expanded: ${q(TB)}.getAttribute('aria-expanded'), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, groups: p.querySelectorAll('[data-part=trig-group] .gen-label').length,
    artist: Array.from(p.querySelectorAll('[data-part=trig-word]')).some((c) => c.textContent === '画师 ciloranko' && c.title === ${js(A)}) }; })()`);
check('打开: every word, 画师 tags by their short name (the tag itself as the tooltip), the title says how tags work', pop.chips === words.length && pop.artist && pop.title.includes('画师标签') && pop.expanded === 'true' && pop.groups === 0, JSON.stringify(pop));
check(phone ? 'phone: the search box does not take the focus (no keyboard pops up)' : 'with a mouse the search box has the focus', fine ? pop.focus : !pop.focus, JSON.stringify(pop));
const dist1 = await ev(DIST_X);
check('the panel lies over the page: the fields below do not move, and it stays inside the window', Math.abs(dist1 - dist0) <= 0.5 && pop.left >= 0 && pop.right <= pop.vw, `row-to-field ${dist0} -> ${dist1}, page ${page0} -> ${await ev(PAGE_X)} ${JSON.stringify(pop)}`);
await shot(shotName('triggers-panel'));
// search
await searchBox('cilo');
const s1 = await shownChips();
check('搜索 cilo: only 画师 ciloranko', JSON.stringify(s1) === JSON.stringify(['画师 ciloranko']), JSON.stringify(s1));
await searchBox('zzz');
const s2 = await shownChips();
check('搜索 with no match: says so', s2.length === 0 && (await ev(`!${q(`${POP} [data-part=trig-none]`)}.hidden`)), JSON.stringify(s2));
await searchBox('');
// a 画师 tag goes to the start of the first line; a second one joins it with ", "
await setVal(PROMPT, TEXT);
await clickChip('画师 ciloranko');
check('画师 ciloranko: at the start, on a line of its own', await until(`${q(PROMPT)}.value === ${js(`${A}\n${TEXT}`)}`, 3000), JSON.stringify(await prompt()));
check('…its chip is marked and the button counts it', (await chipOn('画师 ciloranko')) && (await btnText()) === `触发词 1/${words.length}`, await btnText());
await clickChip('画师 wlop');
check('画师 wlop as well: both on the first line, comma between them (blending styles)', await until(`${q(PROMPT)}.value === ${js(`${A}, ${B}\n${TEXT}`)}`, 3000), JSON.stringify(await prompt()));
// a plain trigger word goes where the user was typing (here: no caret yet, so at the end)
await clickChip('deepseek-tan');
check('deepseek-tan: into the text, not the tags', await until(`${q(PROMPT)}.value === ${js(`${A}, ${B}\n${TEXT}, deepseek-tan`)}`, 3000), JSON.stringify(await prompt()));
check('the panel stays open while picking', await popOpen());
await clickChip('画师 ciloranko');
check('a second click takes 画师 ciloranko out again', await until(`${q(PROMPT)}.value === ${js(`${B}\n${TEXT}, deepseek-tan`)}`, 3000) && !(await chipOn('画师 ciloranko')), JSON.stringify(await prompt()));
await clickChip('deepseek-tan');
check('…and deepseek-tan with its comma', await until(`${q(PROMPT)}.value === ${js(`${B}\n${TEXT}`)}`, 3000), JSON.stringify(await prompt()));
// typing in the prompt updates the marks
await setVal(PROMPT, `${TEXT}, deepseek-tan`);
check('a word typed by hand is marked too', await until(`(() => { const c = ${chipOf('deepseek-tan')}; return c.getAttribute('aria-pressed') === 'true'; })()`, 3000) && !(await chipOn('画师 wlop')) && (await btnText()) === `触发词 1/${words.length}`, await btnText());
await setVal(PROMPT, `${B}\n${TEXT}`);
// closing: Esc, a click outside
await press('Escape');
check('Esc closes the panel', await until(`${q(POP)}.hidden`, 2000) && (await ev(`${q(TB)}.getAttribute('aria-expanded')`)) === 'false');
await click(TB);
await until(`!${q(POP)}.hidden`, 2000);
await pressOn(q(PROMPT));
check('a click outside closes it', await until(`${q(POP)}.hidden`, 2000));
// ---------- 扩写 keeps the tags ----------
const sent0 = (await reqs(/POST .*\/api\/expand$/)).length;
await setVal(PROMPT, `${A}, ${B}\n${TEXT}`);
await click(GO);
await until(`${q(PROMPT)}.value.includes('A detailed picture of')`, 8000);
const expandedT = await ev(`${q(PROMPT)}.value`);
const sentT = (await reqs(/POST .*\/api\/expand$/)).slice(sent0);
const bodyT = sentT.length ? JSON.parse(sentT[0][2]) : {};
check('扩写 sends only the text after the tags', sentT.length === 1 && bodyT.prompt === TEXT, JSON.stringify(bodyT));
check('…and puts the tags back on the first line', expandedT === `${A}, ${B}\nA detailed picture of: ${TEXT} (by m-test)`, JSON.stringify(expandedT));
await click(UNDO);
check('还原: the prompt as it was, tags included', (await prompt()) === `${A}, ${B}\n${TEXT}`, JSON.stringify(await prompt()));
await setVal(PROMPT, `${A}, ${B}`);
const sent1 = (await reqs(/POST .*\/api\/expand$/)).length;
await click(GO);
check('only tags: asks for a description first, sends nothing', await toastHas('开头的标签后面先写上描述') && (await reqs(/POST .*\/api\/expand$/)).length === sent1, await toastNow());
await shot(shotName('triggers-tags'));
// ---------- 一句话改图: no 扩写, the button in a row of its own ----------
await click(modeBtn('edit'));
await until(`${PG(M)}.mode() === 'edit'`, 4000);
const edit0 = await ev(`(() => { const r = ${q(`${CARD(M)} [data-part=trig-row]`)}; return { expand: !!${q(`${CARD(M)} [data-part=expand]`)}, rowHidden: !!r && r.hidden, loras: !!${q(`${CARD(M)} [data-act=lora-add]`)} }; })()`);
check('一句话改图: no 扩写 row, and no empty row for 触发词 while no LoRA is chosen', !edit0.expand && edit0.loras && edit0.rowHidden, JSON.stringify(edit0));
await click(`${CARD(M)} [data-act=lora-add]`);
await until(`!${q(`${CARD(M)} [data-part=trig-row]`)}.hidden`, 5000);
const edit = await ev(`(() => { const r = ${q(`${CARD(M)} [data-part=trig-row]`)}; const ta = ${q(PROMPT)};
  return { own: r.classList.contains('gen-tools') && !r.hidden && !!r.querySelector('[data-part=trig]') && !r.querySelector('[data-part=trig]').hidden, under: Math.round(r.getBoundingClientRect().top - ta.getBoundingClientRect().bottom) }; })()`);
check('…with a LoRA the 触发词 button has a row of its own under the instruction', edit.own && edit.under >= 0 && edit.under < 40, JSON.stringify(edit));
await click(modeBtn('t2i'));
await until(`${PG(M)}.mode() === 't2i'`, 4000);
await noOverflow('the 触发词 row');

// ====================================================================================================================
// 3. the sampler and scheduler lists (old cdp_sampler.mjs); `legacy` below
// ====================================================================================================================
const SAMPLERS = ['er_sde', 'euler', 'dpmpp_2m', 'dpmpp_2m_sde', 'euler_ancestral'];
const SCHEDULERS = ['simple', 'normal', 'beta'];
const lum = `const lum = (rgb) => { const m = rgb.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgOf = (el) => { while (el) { const c = getComputedStyle(el).backgroundColor; if (c && !c.startsWith('rgba(0, 0, 0, 0)') && c !== 'transparent') return c; el = el.parentElement; } return 'rgb(255,255,255)'; };`;
check('the MOSS page opens (the sampler section)', await openM({ clear: true }));
const machineLists = await ev(`[${PG(M)}.lists.samplers.length, ${PG(M)}.lists.schedulers.length]`);
check('the mock machine offers the long lists', machineLists[0] === 45 && machineLists[1] === 9, JSON.stringify(machineLists));
let s = await labelsOf('sampler');
let c = await labelsOf('scheduler');
const plain = (list) => list.map((x) => x[0].replace('（默认）', ''));
const marked = (list) => list.filter((x) => x[0].includes('（默认）')).map((x) => x[0].replace('（默认）', '')).join();
check('t2i: 5 samplers in order', JSON.stringify(plain(s)) === JSON.stringify(SAMPLERS), JSON.stringify(s.map((o) => o[0])));
check('t2i: every sampler has a description', s.every((o) => o[1].length > 3));
check('t2i: er_sde marked default, only it', marked(s) === 'er_sde');
check('t2i: 3 schedulers in order', JSON.stringify(plain(c)) === JSON.stringify(SCHEDULERS), JSON.stringify(c.map((o) => o[0])));
check('t2i: simple marked default', marked(c) === 'simple');
check('t2i: button shows er_sde（默认）', (await selLabel(FORM('sampler'))) === 'er_sde（默认）', await selLabel(FORM('sampler')));
check('the note is there', (await ev(`(() => { const n = ${qa(`${CARD(M)} p.gen-adv-note`)}[0]; return n && n.offsetHeight > 0 ? n.textContent : ''; })()`)).includes('默认'));
await shot(shotName('sampler-adv'));
await openSel(FORM('sampler'));
await sleep(150);
const lis = await entries(FORM('sampler'));
check('dropdown lists 5 items', lis.length === 5, String(lis.length));
check('each item shows its description', lis.every((l) => l[1].length > 3), JSON.stringify(lis.map((l) => l[1])));
// contrast of the description in each state
const contrast = await ev(`(() => { ${lum}
  const out = {};
  Array.from(${wrapOf(FORM('sampler'))}.querySelectorAll('[data-part=select-list] li')).forEach((li) => { const d = li.querySelector('small'); const k = (li.getAttribute('aria-selected') === 'true' ? 'selected' : 'plain') + (li.dataset.active === 'true' ? '+active' : ''); out[k] = Math.round(ratio(getComputedStyle(d).color, bgOf(li)) * 100) / 100; });
  return out; })()`);
check('description contrast >= 4.5 when not on the coral fill', Object.entries(contrast).every(([k, v]) => k === 'selected' || v >= 4.5), JSON.stringify(contrast));
// hover the third item: the active (honey) state
const hov = await ev(`(() => { const li = ${wrapOf(FORM('sampler'))}.querySelectorAll('[data-part=select-list] li')[2].getBoundingClientRect(); return { x: li.left + 40, y: li.top + li.height / 2 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hov.x, y: hov.y });
await until(`!!${wrapOf(FORM('sampler'))}.querySelector('[data-part=select-list] li[data-active=true]')`, 3000);
const contrast2 = await ev(`(() => { ${lum}
  const li = ${wrapOf(FORM('sampler'))}.querySelector('[data-part=select-list] li[data-active=true]'); const d = li.querySelector('small');
  return [Math.round(ratio(getComputedStyle(d).color, getComputedStyle(li).backgroundColor) * 100) / 100, getComputedStyle(li).backgroundColor, li.getAttribute('aria-selected')]; })()`);
check('description contrast on the hovered (honey) item >= 4.5', contrast2[0] >= 4.5, JSON.stringify(contrast2));
await shot(shotName('sampler-hover'));
await closeSel(FORM('sampler'));
// choosing one: saved in the form and used in the job
await takeSel(FORM('sampler'), 'dpmpp_2m');
const job = await until(`${PG(M)}.form('t2i').sampler === 'dpmpp_2m' && JSON.parse(localStorage.getItem('cg-page:moss-image')).forms.t2i.sampler === 'dpmpp_2m'`, 5000)
  && await ev(`(async () => { const P = ${PG(M)}; const g = (await P.dryBuild('t2i')).prompt; const k = Object.values(g).find((n) => n.class_type === 'KSampler'); return { form: P.form('t2i').sampler, ks: k && k.inputs.sampler_name, saved: JSON.parse(localStorage.getItem('cg-page:moss-image')).forms.t2i.sampler }; })()`);
check('picking dpmpp_2m: form, job and saved settings follow', !!job && job.form === 'dpmpp_2m' && job.ks === 'dpmpp_2m' && job.saved === 'dpmpp_2m', JSON.stringify(job));
check('button shows dpmpp_2m', (await selLabel(FORM('sampler'))) === 'dpmpp_2m', await selLabel(FORM('sampler')));
// another mode: its own default is marked
await click(modeBtn('edit'));
await until(`${PG(M)}.mode() === 'edit' && !!${q(FORM('sampler'))}`, 4000);
s = await labelsOf('sampler');
c = await labelsOf('scheduler');
check('edit: euler marked default', marked(s) === 'euler', JSON.stringify(s.map((o) => o[0])));
check('edit: normal marked default', marked(c) === 'normal');
check('edit: button shows euler（默认）', (await selLabel(FORM('sampler'))) === 'euler（默认）', await selLabel(FORM('sampler')));
await click(modeBtn('control'));
await until(`${PG(M)}.mode() === 'control' && !!${q(FORM('sampler'))}`, 4000);
check('control: er_sde marked default and shown', (await selLabel(FORM('sampler'))) === 'er_sde（默认）', await selLabel(FORM('sampler')));
const ctlTypes = await ev(`(async () => { const g = (await ${PG(M)}.dryBuild('control')).prompt; return Object.values(g).map((n) => n.class_type).filter((t) => /Sampler/.test(t)); })()`);
check('control: er_sde still uses the template\'s ER-SDE node', ctlTypes.includes('SamplerER_SDE'), JSON.stringify(ctlTypes));
await click(modeBtn('t2i'));
await until(`${PG(M)}.mode() === 't2i'`, 4000);
await takeSel(FORM('sampler'), 'er_sde（默认）');

// ---- legacy: the browser remembers a sampler from the old long list, in the old page's storage: the page takes it over (migration) and shows it the same way
const LEGACY = { clear: true, local: { 'cg-gen:default': JSON.stringify({ mode: 't2i', forms: { t2i: { sampler: 'deis', scheduler: 'karras' } } }) } };
check('the page opens in a browser that remembers a sampler of the old long list (legacy)', await openM(LEGACY));
s = await labelsOf('sampler');
c = await labelsOf('scheduler');
check('legacy: deis kept on top, marked', s[0][0] === 'deis（之前选的）' && s.length === 6, JSON.stringify(s.map((o) => o[0])));
check('legacy: karras kept on top, marked', c[0][0] === 'karras（之前选的）' && c.length === 4, JSON.stringify(c.map((o) => o[0])));
check('legacy: …with the words that say why (not in the list, gone after another is taken)', s[0][1] === '不在这个列表里，换成别的以后不再显示', JSON.stringify(s[0]));
check('legacy: button shows deis（之前选的）', (await selLabel(FORM('sampler'))) === 'deis（之前选的）');
check('legacy: the form holds what the old page had (sampler deis, scheduler karras)', await ev(`${PG(M)}.form('t2i').sampler === 'deis' && ${PG(M)}.form('t2i').scheduler === 'karras'`));
await shot(shotName('sampler-legacy'));
await takeSel(FORM('sampler'), 'euler');
await until(`${PG(M)}.form('t2i').sampler === 'euler'`, 3000);
s = await labelsOf('sampler');
check('legacy: after picking euler, deis is gone', !s.some((o) => o[0].startsWith('deis')) && s.length === 5, JSON.stringify(s.map((o) => o[0])));

// ====================================================================================================================
// 4. the model, text encoder and VAE lists (old cdp_models.mjs); `missing` below
// ====================================================================================================================
check('the MOSS page opens (the model lists)', await openM({ clear: true }));
const variant = await ev(`${CG}.machines.find((m) => m.session === 'grab-1765341021').instances.find((i) => i.plugin === 'moss-image').variant`);
const profName = variant === 'quality' ? '高画质' : '标准';
for (const [id, files] of [['unet', 2], ['clip', 1], ['vae', 2]]) {
  const o = await labelsOf(id);
  check(`${id}: follow + ${files} files`, o.length === files + 1, JSON.stringify(o.map((x) => x[0])));
  check(`${id}: follow option explains the setting (${profName})`, o[0][0].startsWith('跟随部署设置') && o[0][1].includes(`「${profName}」`), JSON.stringify(o[0]));
  check(`${id}: every file has a description and no file name in its label`, o.slice(1).every((x) => x[1].length > 3 && !x[0].includes('.safetensors')), JSON.stringify(o.slice(1)));
}
check('two notes in the advanced settings', (await ev(`${qa(`${CARD(M)} p.gen-adv-note`)}.length`)) === 2);
await shot(shotName('models'));
for (const id of ['unet', 'clip', 'vae']) {
  await openSel(FORM(id));
  await sleep(150);
  const items = await ev(`Array.from(${wrapOf(FORM(id))}.querySelectorAll('[data-part=select-list] li')).map((li) => [li.textContent.slice(0, 20), li.offsetHeight])`);
  check(`${id}: list items single-line names`, items.every((l) => l[1] < 70), JSON.stringify(items));
  await closeSel(FORM(id));
}
// choosing the small VAE: used in the job, saved
await takeSel(FORM('vae'), '小号 VAE');
const jobV = await until(`${PG(M)}.form('t2i').vae === 'flux2-vae_small.safetensors'`, 4000)
  && await ev(`(async () => { const P = ${PG(M)}; const g = (await P.dryBuild('t2i')).prompt; const v = Object.values(g).find((n) => n.class_type === 'VAELoader'); return { form: P.form('t2i').vae, job: v && v.inputs.vae_name, label: ${q(FORM('vae'))}.textContent }; })()`);
check('picking the small VAE: form, job and button follow', !!jobV && jobV.form === 'flux2-vae_small.safetensors' && jobV.job === 'flux2-vae_small.safetensors' && jobV.label === '小号 VAE', JSON.stringify(jobV));
await takeSel(FORM('vae'), (await labelsOf('vae'))[0][0]);
await until(`${PG(M)}.form('t2i').vae === ''`, 4000);
const back = await ev(`(async () => { const P = ${PG(M)}; const g = (await P.dryBuild('t2i')).prompt; return { job: Object.values(g).find((n) => n.class_type === 'VAELoader').inputs.vae_name, resolved: P.resolved('t2i').vae }; })()`);
const want = variant === 'quality' ? 'flux2-vae.safetensors' : 'flux2-vae_small.safetensors';
check('back to follow: the setting\'s VAE is used', back.job === want && back.resolved === want, JSON.stringify(back));
// ---- missing: the browser remembers a VAE the machine does not have; before the machine's lists are there it is not marked (the lists are held back to see that moment)
await ev(`(sessionStorage.setItem('cg-seed', ${js(JSON.stringify({ clear: true, local: { 'cg-gen:default': JSON.stringify({ mode: 't2i', forms: { t2i: { vae: 'ae.safetensors' } } }) } }))}), sessionStorage.setItem('cg-slowlists', '1'), true)`);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (sessionStorage.getItem('cg-slowlists')) { window.__slow = { re: '/api/models/', ms: 2500 }; sessionStorage.removeItem('cg-slowlists'); } } catch (e) {}` });
await nav(`${MOCK}/#create/moss-image`);
await until(`!!window.__cg && !!window.__cg.pages && !!${ctl(M)} && !!${q(PAGE(M))} && !!${q(FORM('vae'))}`, 30000, 80);
const early = await ev(`({ lists: ${PG(M)}.lists !== null, label: ${q(FORM('vae'))}.textContent })`);
check('missing: before the lists are there it is not marked', !early.lists && early.label === 'ae.safetensors', JSON.stringify(early));
await ev(`(window.__slow = null, true)`);
check('missing: the lists come', await until(`!!${PG(M)}.lists && ${ST(M)}.build.state === 'ok'`, 20000));
await ev(`(${q(`${CARD(M)} details[data-part=advanced]`)}.open = true, true)`);
const vaes = await labelsOf('vae');
const lastV = vaes[vaes.length - 1];
check('missing: the remembered file is listed and marked', lastV[0] === 'ae.safetensors（机器上没有）' && lastV[1] === '这台机器上没有这个文件', JSON.stringify(lastV));
check('missing: button shows it', (await selLabel(FORM('vae'))) === 'ae.safetensors（机器上没有）', await selLabel(FORM('vae')));
check('missing: the form holds it as it was', (await ev(`${PG(M)}.form('t2i').vae`)) === 'ae.safetensors');
await shot(shotName('models-missing'));

// ====================================================================================================================
// 5. the sub-pages of 创作 and the generated page in them (old cdp_overview.mjs)
// ====================================================================================================================
check('the MOSS page opens (the sub-pages)', await open(M, `#create/${M}`, { clear: true }));
check('the main tab is 创作, no 生图', await ev(`!!${q('[data-part=tabs] [data-tab=create]')} && !${q('[data-part=tabs] [data-tab=gen]')} && ${q('[data-part=tabs] [data-tab=create]')}.textContent === '创作'`));
const subNav = await ev(`({ role: ${q('#create-sub')}.getAttribute('role'), subs: ${qa('#create-sub [data-sub]')}.map((x) => [x.dataset.sub, x.textContent]) })`);
const subIds = subNav.subs.map((x) => x[0]);
const subName = (id) => (subNav.subs.find((x) => x[0] === id) || [])[1];
check('sub-nav: the enabled plugins (the image ones before the chat page, MOSS among them: with the extra plugins of this mock it is not the first), then 素材库 and 插件', subNav.role === 'tablist' && subIds.slice(-2).join() === 'library,plugins' && subName('create/moss-image') === 'MOSS 生图' && subName('library') === '素材库' && subName('plugins') === '插件'
  && ['create/voice-lab', 'create/hello-comfy', 'create/tts', 'create/llama-chat'].every((x) => subIds.includes(x)) && ['create/broken-build', 'create/hello-comfy', 'create/moss-image'].every((x) => subIds.indexOf(x) < subIds.indexOf('create/llama-chat')) && subIds.indexOf('create/moss-image') < subIds.indexOf('create/llama-chat'), JSON.stringify(subNav));
const rowsText = () => ev(`${qa(`${PAGE(M)} [data-part=machine-row]`)}.map((r) => [r.dataset.key, r.querySelector('[data-part=machine-name]').textContent, r.querySelector('[data-cell=state]').textContent])`);
const noteTextNow = () => ev(`(() => { const n = ${q(`${PAGE(M)} [data-part=machine-note]`)}; return n && !n.hidden ? n.textContent : ''; })()`);
await until(`${PG(M)}.ready()`, 8000);
const gpage = await ev(`({ value: ((${q(`${PAGE(M)} [data-part=machines] input:checked`)} || {}).value || ''), ready: ${PG(M)}.ready(), state: ${q(`${PAGE(M)} [data-part=state]`)}.textContent, title: ${q(`${CARD(M)} [data-part=card-head] h2`)}.textContent,
  open: ${q(`${PAGE(M)} [data-part=open]`)}.hidden ? '' : ${q(`${PAGE(M)} [data-part=open]`)}.textContent, hash: location.hash })`);
const gopts = await rowsText();
check('image page: its sub-page, titled by the plugin, hash', gpage.title === 'MOSS 生图' && gpage.hash === '#create/moss-image', JSON.stringify(gpage));
check('image page: picker lists every held machine, undeployed ones marked', gopts.length === 3 && gopts[0][0] === A100 && !gopts[0][2].includes('未部署') && gopts[1][2].endsWith('未部署') && gopts[2][2].includes('部署中'), JSON.stringify(gopts));
check('image page: that machine taken, ready, 打开 ComfyUI offered', gpage.value === A100 && gpage.ready && gpage.state.includes('运行中') && gpage.open === '打开 ComfyUI', JSON.stringify(gpage));
const paths = `(() => { const r = ${PG(M)}.runner; return [r.base(), r.url.libFile(r.libPath('gen/x.png')), r.url.inputThumb('cg_a.png')].join(' '); })()`;
check('image page: base, library and upload paths (the page\'s runner)', (await ev(paths))
  === '/p/default/grab-1765341021/moss-image /api/library/file?path=generated%2Fmoss-image%2Fgen%2Fx.png /api/library/thumb?path=uploads%2Fcg_a.png&v=0', await ev(paths));
check('image page: extra models (LoRA trigger words) come from the plugin\'s settings', (await ev(`${PG(M)}.setting('extra_models').map((m) => m.filename).join()`)) === 'style21-lokr-f8-step18500-comfy.safetensors');
await shot(shotName('gen'));
// the selected machine's deployment goes away: the page asks to pick again, no automatic switch
const setMachines = (fn) => ev(`(() => { const s = ${CGS}; s.setState({ machines: (${fn})(s.getState().machines) }); return true; })()`);
await ev(`(window.__keep = ${CG}.machines, true)`);
await setMachines(`(ms) => ms.map((m) => ({ ...m, instances: m.instances.filter((i) => !(m.session === 'grab-1765341021' && i.plugin === 'moss-image')) }))`);
await until(`!${PG(M)}.ready()`, 4000);
const gone = await ev(`({ value: ${ST(M)}.machine, label: ${q(`${PAGE(M)} [data-part=machine-row][data-on=true] [data-cell=state]`)}.textContent, ready: ${PG(M)}.ready() })`);
check('deployment gone: still selected, marked 未部署, page offers to deploy there', gone.value === A100 && gone.label.includes('未部署') && !gone.ready && (await until(`${q(`${PAGE(M)} [data-part=machine-note]`)}.textContent.includes('还没有部署')`, 4000)), JSON.stringify([gone, await noteTextNow()]));
await shot(shotName('gen-gone'));
// nothing runs anywhere: the note offers the deploy on the machine picked (no detour to the 插件 page)
await setMachines(`(ms) => ms.map((m) => ({ ...m, instances: [] }))`);
await ev(`(${PG(M)}.selectMachine(''), true)`);
await setMachines(`(ms) => ms.slice()`);
check('nothing deployed, several machines: 在这台上部署 on a machine picked, no 插件-page detour', await until(`${ST(M)}.machine !== '' && ${q(`${PAGE(M)} [data-part=machine-note] [data-part=deploy]`)}.textContent === '在这台上部署「MOSS 生图」' && !${q(`${PAGE(M)} [data-part=machine-note] [data-part=deploy]`)}.hidden`, 4000)
  && !(await noteTextNow()).includes('在「插件」页'), await noteTextNow());
await ev(`(${CGS}.setState({ machines: window.__keep }), true)`);
await until(`${PG(M)}.machineKey() !== '' && ${PG(M)}.machines().length === 3`, 4000);
await ev(`(${PG(M)}.selectMachine(${js(A100)}), true)`);
check('the machines are back, A100 ready again', await until(`${PG(M)}.ready() && ${PG(M)}.machineKey() === ${js(A100)}`, 6000));
// ---------- the sub-pages, the dots ----------
await goSub('library');
const paneOf = () => ev(`(() => { const vis = (e) => !!e && !e.hidden && e.getClientRects().length > 0;
  if (vis(document.getElementById('create-pane-placeholder'))) return 'placeholder';
  if (vis(document.querySelector('#create-pane-page [data-part=page][data-plugin]:not(#create-pane-placeholder)'))) return 'page';
  if (vis(document.getElementById('create-pane-library'))) return 'library';
  if (vis(document.getElementById('create-pane-plugins'))) return 'plugins';
  return ''; })()`);
await until(`!!document.getElementById('create-pane-library')`, 5000);
const lib = await ev(`({ hash: location.hash, sel: document.getElementById('create-sub-library').getAttribute('aria-selected'), main: ${q('[data-part=tabs] button.active')}.dataset.tab, visible: ${PG(M)}.visible(), shown: !${q(PAGE(M))}.hidden })`);
check('素材库 click: only its pane, hash, main stays 创作, jobs keep updating', lib.hash === '#library' && (await paneOf()) === 'library' && lib.sel === 'true' && lib.main === 'create' && lib.visible && !lib.shown, JSON.stringify([lib, await paneOf()]));
await goSub('create/voice-lab');
await until(`!!${q('#cp-name')} && !${q('#create-pane-placeholder')}.hidden`, 5000);
const ph = await ev(`({ name: ${q('#cp-name')}.textContent, note: ${q('#cp-note')}.textContent })`);
check('another plugin: the placeholder page, saying it has no page spec', (await paneOf()) === 'placeholder' && ph.name === '语音实验' && ph.note === '这个插件没有页面描述（plugin.yaml 里没有 page: 一段），这里只显示它部署在哪里。', JSON.stringify(ph));
const mintRgb = await ev(`(() => { const t = document.createElement('i'); t.style.background = 'var(--mint)'; document.body.append(t); const c = getComputedStyle(t).backgroundColor; t.remove(); return c; })()`);
const dotOf = (sub) => ev(`(() => { const b = ${q(`#create-sub [data-sub="${sub}"]`)}; const d = b.querySelector('[data-part=dot]'); return { hidden: d.hidden, kind: d.dataset.dot || '', bg: getComputedStyle(d).backgroundColor, title: b.title, anim: getComputedStyle(d).animationName }; })()`);
const dot = await dotOf('plugins');
const dotM = await dotOf('create/moss-image');
check('插件 dot: mint, "N 台运行中"; the plugin\'s own dot too', !dot.hidden && dot.kind === 'on' && dot.bg === mintRgb && /^\d+ 台运行中$/.test(dot.title) && !dotM.hidden && dotM.kind === 'on' && dotM.bg === mintRgb, JSON.stringify([dot, dotM]) + ' mint=' + mintRgb);
await setMachines(`(ms) => ms.map((m) => ({ ...m, instances: m.instances.map((i) => (i.phase === 'ready' ? { ...i, phase: 'failed' } : i)) }))`);
await until(`${q('#create-sub [data-sub=plugins] [data-part=dot]')}.dataset.dot === 'busy'`, 4000);
const dot2 = await dotOf('plugins');
check('dot: blue and pulsing when one deploys and none runs', !dot2.hidden && dot2.kind === 'busy' && dot2.title.includes('部署中'), JSON.stringify(dot2));
await setMachines(`(ms) => ms.map((m) => ({ ...m, instances: m.instances.map((i) => ({ ...i, phase: 'failed' })) }))`);
check('dot: coral when the only ones failed', await until(`${q('#create-sub [data-sub=plugins] [data-part=dot]')}.dataset.dot === 'err'`, 4000));
await setMachines(`(ms) => ms.map((m) => ({ ...m, instances: [] }))`);
check('dot: none when nothing is deployed', await until(`${q('#create-sub [data-sub=plugins] [data-part=dot]')}.hidden && !${q('#create-sub [data-sub=plugins]')}.title`, 4000));
await ev(`(${CGS}.setState({ machines: window.__keep }), true)`);
// ---------- the main button returns to the last sub-page ----------
await goSub('plugins');
await until(`!!document.getElementById('create-pane-plugins')`, 5000);
await click('[data-part=tabs] [data-tab=dashboard]');
await until(`${q('[data-part=tabs] button.active')}.dataset.tab === 'dashboard'`, 4000);
await click('[data-part=tabs] [data-tab=create]');
check('main button returns to the last sub-page (插件)', await until(`document.getElementById('create-sub-plugins').getAttribute('aria-selected') === 'true' && location.hash === '#plugins'`, 4000));
// ---------- deep links after a reload, the old ones too ----------
async function deepLink(h) {
  await nav(`${MOCK}/#${h}`);
  await until(`!!window.__cg && !!window.__cg.router && ${CG}.auth === 'app' && !!${CG}.plugins && !!${CG}.machines && ${ev_sel()}.length > 0`, 30000, 150);
}
function ev_sel() { return qa('#create-sub [role=tab][aria-selected=true]'); }
for (const [h, want, pane] of [['create/moss-image', 'create/moss-image', 'page'], ['library', 'library', 'library'], ['plugins', 'plugins', 'plugins'],
  ['gen', 'create/moss-image', 'page'], ['gallery', 'library', 'library'], ['comfy', 'plugins', 'plugins'], ['create/voice-lab', 'create/voice-lab', 'placeholder']]) {
  await deepLink(h);
  await until(`location.hash === ${js(`#${want}`)}`, 5000);
  await sleep(300);
  const dl = await ev(`({ sel: ${ev_sel()}.map((x) => x.dataset.sub), main: ${q('[data-part=tabs] button.active')}.dataset.tab, hash: location.hash })`);
  const pn = await until(`${paneNow(pane)}`, 8000);
  check(`deep link #${h} shows ${want}`, dl.sel.join() === want && pn && dl.main === 'create' && dl.hash === `#${want}`, JSON.stringify([dl, await paneOf()]));
}
function paneNow(p) {
  const vis = (s) => `(() => { const e = ${s}; return !!e && !e.hidden && e.getClientRects().length > 0; })()`;
  if (p === 'placeholder') return vis(`document.getElementById('create-pane-placeholder')`);
  if (p === 'page') return vis(`document.querySelector('#create-pane-page [data-part=page][data-plugin=moss-image]')`);
  return vis(`document.getElementById('create-pane-${p}')`);
}

// ====================================================================================================================
// 6. a generated page's note after a deployment's settings changed, and the order of the sub-pages (old cdp_f1.mjs)
// ====================================================================================================================
check('the MOSS page opens (the settings_changed note)', await open(M, `#create/${M}`, { clear: true }));
const setMossInst = (patch) => ev(`(() => { const s = ${CGS}; s.setState({ machines: s.getState().machines.map((m) => (m.session !== 'grab-1765341021' ? m : { ...m, instances: m.instances.map((i) => (i.plugin === 'moss-image' ? { ...i, ...${js(patch)} } : i)) })) }); return true; })()`);
const MNOTE = `${PAGE(M)} [data-part=machine-note]`;
const none = await ev(`({ hidden: ${q(MNOTE)}.hidden, text: ${q(MNOTE)}.textContent })`);
check('no settings_changed: the bar has no note', none.hidden === true && none.text === '', JSON.stringify(none));
await setMossInst({ settings_changed: true });
await until(`!${q(MNOTE)}.hidden`, 4000);
const sc = await ev(`({ hidden: ${q(MNOTE)}.hidden, text: ${q(MNOTE)}.textContent, btn: ${qa(`${MNOTE} button`)}.filter((x) => !x.hidden && x.textContent).map((x) => x.textContent), err: ${q(MNOTE)}.classList.contains('error') })`);
check('settings_changed: the note 「设置改过了，重新部署后才用上」 with 「重新部署」', sc.hidden === false && sc.text.includes('「MOSS 生图」的设置改过了，重新部署后才用上（现在用的还是部署时的设置）。') && sc.btn.join() === '重新部署' && !sc.err, JSON.stringify(sc));
// the redeploy asks first (a dialog with the variant); the request is made to fail so that the mock keeps its machines
await ev(`(window.__fail = { re: '^POST /api/plugins/deploy', status: 500, error: '部署不了（检查）', delay: 0 }, true)`);
await click(`${MNOTE} [data-part=deploy]`);
await until(`!!${q('[role=dialog] button[type=submit]')}`, 5000);
const topDlg = `Array.from(document.querySelectorAll('[role=dialog]')).pop()`;
check('the button redeploys this machine: a dialog asks (重新部署) first', (await ev(`${topDlg}.querySelector('h2').textContent`)) === '重新部署「MOSS 生图」' && (await ev(`${topDlg}.querySelector('button[type=submit]').textContent`)) === '重新部署', await ev(`document.querySelectorAll('[role=dialog]').length + ' ' + ${topDlg}.textContent`));
await ev(`(${topDlg}.querySelector('button[type=submit]').click(), true)`);
const dp = await until(`window.__reqs.some((x) => x[1] === 'POST' && /\\/api\\/plugins\\/deploy$/.test(x[0]))`, 5000) && JSON.parse((await reqs(/POST \/api\/plugins\/deploy$/)).pop()[2]);
check('…then POST /api/plugins/deploy for that machine and plugin', !!dp && dp.account === 'default' && dp.session === 'grab-1765341021' && dp.plugin === 'moss-image', JSON.stringify(dp));
check('…and a failure shows its words in a toast', await toastIs('部署不了（检查）'));
await ev(`(window.__fail = null, true)`);
await setMossInst({ settings_changed: false });
check('settings_changed back to false: the note is gone', await until(`${q(MNOTE)}.hidden`, 4000));
check('the page still works: its runner is the ComfyUI one and the machines are known', await ev(`typeof ${PG(M)}.runner.waiting === 'function' && ${PG(M)}.machines().length >= 1`));

// ====================================================================================================================
// 7. a sound input's upload that goes on while the mode is changed (the page's own: the file of a sound is stored while the user looks at another mode)
// ====================================================================================================================
await fetch(`${MOCK}/mock/tts?deployable=1`);
check('the speech page opens', await open('tts', '#create/tts', { clear: true }, false) && await until(`${PG('tts')}.ready()`, 20000));
const T = 'tts';
await ev(`(() => {
  window.wavFile = (name, sec, rate = 8000) => { const n = Math.round(sec * rate); const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    return new File([buf], name, { type: 'audio/wav' }); };
  const c = ${ctl(T)}; const s = c.store.getState(); const mode = (id, label) => ({ id, label, sub: '', color: 'coral', hint: '', defaults: {}, override: {} });
  c.store.setState({ spec: { ...s.spec, modes: [mode('a', '甲'), mode('b', '乙')], inputs: [{ id: 'ref', type: 'audio', label: '参考声音', section: 'basic', max: 1 }] }, mode: 'a', forms: { a: { ref: [] }, b: { ref: [] } } });
  c.store.setState((st) => ({ formRev: st.formRev + 1 })); return true; })()`);
const FIELD_T = `${CARD(T)} [data-part=audio-field]`;
check('a page with the same sound input in two modes', await until(`!!${q(FIELD_T)} && ${PG(T)}.mode() === 'a'`, 5000) && (await ev(`${qa(`${CARD(T)} [role=tablist] [data-mode]`)}.length`)) === 2);
const refOf = (mode) => ev(`(${ST(T)}.forms[${js(mode)}].ref || []).map((x) => ({ name: x.name, lib: x.lib, up: !!x.uploading, key: !!x.key }))`);
await ev(`(window.__hold(), true)`);
await ev(`(() => { const dt = new DataTransfer(); dt.items.add(window.wavFile('换模式.wav', 1)); ${q(FIELD_T)}.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); return true; })()`);
check('a sound dropped on the input: the row says 上传中… and the value of mode a holds it with `uploading`', await until(`${ST(T)}.forms.a.ref.length === 1 && ${ST(T)}.forms.a.ref[0].uploading === true && !!${q(`${FIELD_T} [data-part=audio-spin]`)}`, 5000), JSON.stringify(await refOf('a')));
await ev(`(${ctl(T)}.setMode('b'), true)`);
check('the mode is changed meanwhile: mode b shows its own (empty) sound input', await until(`${PG(T)}.mode() === 'b' && ${qa(`${FIELD_T} [data-part=audio-row]`)}.length === 0`, 4000));
await ev(`(window.__open(), true)`);
check('the upload ends: the sound is written back to mode a (a path in uploads/, no `uploading`, no file)', await until(`${ST(T)}.forms.a.ref.length === 1 && !${ST(T)}.forms.a.ref[0].uploading && ${ST(T)}.forms.a.ref[0].lib === 'uploads/换模式.wav'`, 8000), JSON.stringify(await refOf('a')));
check('…and mode b was not touched', (await refOf('b')).length === 0 && (await ev(`${PG(T)}.mode()`)) === 'b');
check('the stored form of mode a has the sound as stored (the row does not stay on 上传中… in the browser\'s copy)', await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:tts') || 'null'); const r = s && s.forms && s.forms.a && s.forms.a.ref; return !!r && r.length === 1 && r[0].lib === 'uploads/换模式.wav' && !r[0].uploading; })()`, 5000), await ev(`localStorage.getItem('cg-page:tts')`));
await ev(`(${ctl(T)}.setMode('a'), true)`);
check('back in mode a: the row is a stored sound (no 上传中…)', await until(`${qa(`${FIELD_T} [data-part=audio-row]`)}.length === 1 && ${q(`${FIELD_T} [data-part=audio-row]`)}.dataset.state !== 'uploading' && !${q(`${FIELD_T} [data-part=audio-spin]`)}`, 5000));
// the same upload with no change of mode still ends in the mode shown
await ev(`(window.__hold(), true)`);
await ev(`(() => { const dt = new DataTransfer(); dt.items.add(window.wavFile('原地.wav', 1)); ${q(FIELD_T)}.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); return true; })()`);
await until(`${ST(T)}.forms.a.ref.length === 1 && ${ST(T)}.forms.a.ref[0].uploading === true`, 5000);
await ev(`(window.__open(), true)`);
check('an upload that ends in the mode it began in: the value there is the stored sound', await until(`${ST(T)}.forms.a.ref.length === 1 && !${ST(T)}.forms.a.ref[0].uploading && ${ST(T)}.forms.a.ref[0].lib === 'uploads/原地.wav'`, 8000), JSON.stringify(await refOf('a')));
await fetch(`${MOCK}/mock/tts?reset=1`);

// ====================================================================================================================
// 8. the machines of the page (old cdp_machines.mjs: what it says of the MOSS page beyond the rows of cdp_machinebar.mjs)
// ====================================================================================================================
const L4 = 'default/l4-1213-1911';
const ROWS = `${PAGE(M)} [data-part=machines]`;
const ROW = (k) => `${ROWS} [data-part=machine-row][data-key=${js(k)}]`;
const TIP = `${PAGE(M)} [data-part=webui-tip]`;
const HINT_KEY = 'cg-webui-hint:moss-image';
const mrows = () => ev(`${qa(`${ROWS} [data-part=machine-row]`)}.map((r) => { const o = r.querySelector('[data-cell=open]'); return { key: r.dataset.key, on: r.dataset.on === 'true', gone: r.dataset.gone === 'true', checked: r.querySelector('input').checked,
  name: r.querySelector('[data-part=machine-name]').textContent, chip: r.querySelector('[data-cell=state]').textContent, chipClass: r.querySelector('[data-cell=state]').className, open: o.hidden ? '' : o.textContent }; })`);
const of = (list, k) => list.find((r) => r.key === k) || {};
const tipNow = () => ev(`(() => { const t = ${q(TIP)}; return { shown: !!t && !t.hidden, text: t ? t.querySelector('[data-part=tip-text]').textContent : '', buttons: t ? Array.from(t.querySelectorAll('button')).map((x) => x.textContent) : [] }; })()`);
const mnote = () => ev(`(() => { const n = ${q(`${PAGE(M)} [data-part=machine-note]`)}; return n && !n.hidden && n.getClientRects().length ? n.textContent : ''; })()`);
const pressAt = async (sel) => { await pressOn(q(sel)); await sleep(200); };
check('the MOSS page opens (the machines)', await open(M, `#create/${M}`, { clear: true }));
await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === 3`, 6000);
const m1 = await mrows();
const lay1 = await ev(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const title = r(${js(`${CARD(M)} [data-part=card-head] h2`)}), box = r(${js(`${PAGE(M)} [data-part=machine-bar]`)}), tip = r(${js(TIP)}), list = r(${js(ROWS)}), modes = r(${js(`${CARD(M)} [role=tablist]`)}), card = r(${js(CARD(M))});
  const lg = ${q(`${PAGE(M)} [data-part=machines-legend]`)};
  return { select: !!${q(`${PAGE(M)} [data-part=machine]`)}, under: box.top >= title.bottom - 1, tipFirst: tip.bottom <= list.top + 1, aboveModes: list.bottom <= modes.top + 1, wide: Math.round(box.width) >= Math.round(card.width) - 80, legend: lg.hidden ? '' : lg.textContent, group: ${q(ROWS)}.getAttribute('role') }; })()`);
check('every held machine is a row, in the panel\'s order', JSON.stringify(m1.map((r) => r.key)) === JSON.stringify([A100, G4, T4]), JSON.stringify(m1.map((r) => r.key)));
check('the machine with ComfyUI: picked, ComfyUI 运行中, its own 打开 ComfyUI', m1[0].on && m1[0].checked && m1[0].chip === 'ComfyUI 运行中' && m1[0].chipClass.includes('ok') && m1[0].open === '打开 ComfyUI'
  && m1[0].name === 'GPU A100（高内存） · grab-1765341021 · 默认账号', JSON.stringify(m1[0]));
check('one without the plugin: 未部署, nothing to open; one that deploys: its progress', m1[1].chip === '未部署' && m1[1].open === '' && !m1[1].on && m1[2].chip === 'ComfyUI 部署中（62%）' && m1[2].chipClass.includes('running') && m1[2].open === '', JSON.stringify(m1.slice(1)));
check('the rows replace the picker: under the title, as wide as the card, above the ways to generate', !lay1.select && lay1.under && lay1.wide && lay1.aboveModes && lay1.group === 'radiogroup', JSON.stringify(lay1));
check('several machines: a line says what picking does', lay1.legend.includes('选中的那台') && lay1.legend.includes('ComfyUI'), JSON.stringify(lay1));
const t1 = await tipNow();
check('the hint, once: the page\'s web_ui_hint above the rows, 打开 ComfyUI and 知道了', t1.shown && lay1.tipFirst && t1.text.includes('素材库') && t1.text.includes('ComfyUI') && JSON.stringify(t1.buttons) === JSON.stringify(['打开 ComfyUI', '知道了']), JSON.stringify([t1, lay1]));
check('the hint\'s words are the plugin\'s own (web_ui_hint of its page)', t1.text === (await ev(`${PG(M)}.spec.web_ui_hint`)), t1.text);
check('the picked machine answers to the picker\'s names (state, open)', await ev(`${q(`${PAGE(M)} [data-part=state]`)}.textContent === 'ComfyUI 运行中' && ${q(`${PAGE(M)} [data-part=open]`)}.textContent === '打开 ComfyUI' && ${qa(`${PAGE(M)} [data-part=state]`)}.length === 1`));
await shot(shotName('rows'));
// 打开 ComfyUI in the hint: the picked machine's UI, and the hint is not shown again
await pressAt(`${TIP} [data-act=tip-open]`);
const o1 = await ev(`({ opened: window.__opened.slice(), seen: localStorage.getItem(${js(HINT_KEY)}) })`);
check('打开 ComfyUI in the hint opens the picked machine\'s ComfyUI', JSON.stringify(o1.opened) === JSON.stringify([['/p/default/grab-1765341021/moss-image/', '_blank', 'noopener']]), JSON.stringify(o1));
check('…and the hint goes, remembered in this browser', !(await tipNow()).shown && o1.seen === '1', JSON.stringify(o1));
check('after a reload: no hint, the rows as before', await open(M, `#create/${M}`) && await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === 3`, 6000) && !(await tipNow()).shown);
// 知道了 does the same without opening anything
await ev(`(localStorage.removeItem(${js(HINT_KEY)}), window.__opened.length = 0, true)`);
check('a browser that has not seen it: the hint again', await open(M, `#create/${M}`) && await until(`!!${q(TIP)} && !${q(TIP)}.hidden`, 6000));
await pressAt(`${TIP} [data-act=tip-ok]`);
check('知道了: the hint goes, nothing opens', !(await tipNow()).shown && (await ev(`window.__opened.length === 0 && localStorage.getItem(${js(HINT_KEY)}) === '1'`)));
// ---------- a machine is grabbed while the page is open ----------
await mockJson(`/mock/grab?account=default&name=l4-1213-1911&label=${encodeURIComponent('GPU L4')}`);
check('a machine grabbed while the page is open: its row comes', await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === 4`, 8000));
const m2 = await mrows();
check('a machine grabbed: its row comes, 未部署; the pick stays', of(m2, L4).chip === '未部署' && of(m2, L4).open === '' && !of(m2, L4).on && of(m2, A100).on && of(m2, L4).name === 'GPU L4 · l4-1213-1911 · 默认账号', JSON.stringify(m2));
check('no hint for the new machine: it was seen', !(await tipNow()).shown);
// pick it with a press on its name
await pressAt(`${ROW(L4)} [data-part=machine-name]`);
await until(`${PG(M)}.machineKey() === ${js(L4)}`, 5000);
await sleep(300);
const m3 = await mrows();
const n3 = await mnote();
check('a press on a row picks its machine for the page (and it is remembered)', of(m3, L4).on && of(m3, L4).checked && m3.filter((r) => r.on || r.checked).length === 1 && (await ev(`localStorage.getItem('cg-page:moss-image:machine')`)) === L4, JSON.stringify(m3));
check('…not deployed there: the note offers to deploy on it', n3.includes('还没有部署在 l4-1213-1911 上') && n3.includes('在这台上部署「MOSS 生图」'), n3);
check('…the machine with ComfyUI keeps its own 打开 ComfyUI', of(m3, A100).open === '打开 ComfyUI' && of(m3, A100).chip === 'ComfyUI 运行中', JSON.stringify(m3));
await ev(`(window.__opened.length = 0, true)`);
await pressAt(`${ROW(A100)} [data-cell=open]`);
check('打开 ComfyUI of a row that is not picked: that machine\'s ComfyUI, the pick stays', JSON.stringify(await ev(`window.__opened`)) === JSON.stringify([['/p/default/grab-1765341021/moss-image/', '_blank', 'noopener']]) && (await ev(`${PG(M)}.machineKey()`)) === L4, JSON.stringify(await ev(`window.__opened`)));
// deploy on the new machine from the page
await click(`${PAGE(M)} [data-part=machine-note] [data-part=deploy]`);
await until(`${q(`${ROW(L4)} [data-cell=state]`)}.textContent.includes('部署中')`, 8000);
await mockJson(`/mock/instance?account=default&session=l4-1213-1911&plugin=moss-image&progress=40&step=${encodeURIComponent('下载模型')}`);
await until(`${q(`${ROW(L4)} [data-cell=state]`)}.textContent.includes('40%')`, 5000);
const m4 = await mrows();
check('while it deploys: the row says so with the progress', of(m4, L4).chip === 'ComfyUI 部署中（40%）' && of(m4, L4).chipClass.includes('running') && of(m4, L4).open === '', JSON.stringify(of(m4, L4)));
await shot(shotName('deploying'));
await mockJson('/mock/instance?account=default&session=l4-1213-1911&plugin=moss-image&phase=ready');
await until(`${PG(M)}.ready() && !${q(`${ROW(L4)} [data-cell=open]`)}.hidden`, 8000);
const m5 = await mrows();
check('ready: the row runs ComfyUI and has its own button; the note is gone', of(m5, L4).chip === 'ComfyUI 运行中' && of(m5, L4).open === '打开 ComfyUI' && (await mnote()) === '', JSON.stringify(m5));
await ev(`(window.__opened.length = 0, true)`);
await pressAt(`${ROW(L4)} [data-cell=open]`);
check('…and it opens that machine\'s ComfyUI', JSON.stringify(await ev(`window.__opened`)) === JSON.stringify([['/p/default/l4-1213-1911/moss-image/', '_blank', 'noopener']]), JSON.stringify(await ev(`window.__opened`)));
// the keyboard: the radio buttons are one group
const group = await ev(`(() => { const rs = ${qa(`${ROWS} input[type=radio]`)}; return { names: new Set(rs.map((r) => r.name)).size, n: rs.length }; })()`);
check('the radio buttons are one group (arrow keys move the pick)', group.n === 4 && group.names === 1, JSON.stringify(group));
// ---------- the picked machine is let go ----------
await mockJson('/api/accounts/default/held/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'l4-1213-1911', force: false }) });
await mockJson(`/mock/push?event=instance&data=${encodeURIComponent(JSON.stringify({ account: 'default', session: 'l4-1213-1911', plugin: 'moss-image', state: null }))}`);
await mockJson(`/mock/push?event=agent&data=${encodeURIComponent(JSON.stringify({ account: 'default', session: 'l4-1213-1911', agent: null }))}`);
await until(`!${PG(M)}.machines().some((m) => m.key === ${js(L4)})`, 8000);
await sleep(500);
const m6 = await mrows();
const n6 = await mnote();
const key6 = await ev(`${PG(M)}.machineKey()`);
check('the picked machine let go: its row says so and the note asks for another, or the page took one that runs', key6 === L4
  ? of(m6, L4).gone && of(m6, L4).chip === '机器已释放' && of(m6, L4).on && n6.includes('请在上面换一台机器') : !m6.some((r) => r.key === L4) && of(m6, key6).on, JSON.stringify([key6, m6, n6]));
await shot(shotName('released'));
// one machine only: no line about picking (the page's own list, cut down here)
await setMachines(`(ms) => ms.filter((m) => m.session === 'grab-1765341021')`);
check('one machine only: one row, no line about picking', await until(`${qa(`${ROWS} [data-part=machine-row]:not([data-gone=true])`)}.length === 1 && (${q(`${PAGE(M)} [data-part=machines-legend]`)}.hidden || ${qa(`${ROWS} [data-part=machine-row]`)}.length > 1)`, 4000));
if (phone) {
  const fit = await ev(`(() => { const card = ${q(CARD(M))}.getBoundingClientRect(); return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    inside: ${qa(`${ROWS} [data-part=machine-row], ${ROWS} button, ${ROWS} [data-cell=state]`)}.filter((e) => e.getClientRects().length).every((e) => { const r = e.getBoundingClientRect(); return r.left >= card.left - 1 && r.right <= card.right + 1; }) }; })()`);
  check('phone: no overflow, the rows and their buttons inside the card', fit.over <= 1 && fit.inside, JSON.stringify(fit));
  await shot(shotName('phone'));
}
await noOverflow('the rows');

// ====================================================================================================================
// 9. the deploy flow on the generated page (old cdp_deployflow.mjs: the picker with machines that have no deployment, a deploy from the page with a changed 规格, progress, ready)
// ====================================================================================================================
check('the MOSS page opens (the deploy flow)', await open(M, `#create/${M}`, { clear: true }));
await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === 3`, 8000);
await mockJson(`/mock/grab?account=default&name=grab-tpu-1&label=${encodeURIComponent('TPU v6e1')}`);
await mockJson(`/mock/grab?account=default&name=grab-gpu-2&label=${encodeURIComponent('GPU T4（高内存）')}`);
await mockJson(`/mock/grab?account=default&name=grab-gpu-3&label=${encodeURIComponent('GPU L4')}`);
check('machines grabbed while the page is open: a row each', await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === 6`, 10000));
const opts = await mrows();
check('picker lists every held machine (6), the undeployed marked 未部署', opts.length === 6 && opts.filter((o) => o.chip.endsWith('未部署')).length === 4 && !opts[0].chip.includes('未部署'), JSON.stringify(opts.map((o) => [o.key, o.chip])));
check('A100 still selected (a deployed machine, as before)', opts[0].on && (await ev(`${PG(M)}.machineKey() === ${js(A100)} && ${PG(M)}.ready()`)));
// pick the G4: its row's radio button
await click(`${ROW(G4)} input`);
await until(`${PG(M)}.machineKey() === ${js(G4)}`, 5000);
const NOTEB = `${PAGE(M)} [data-part=machine-note]`;
const VAR = `${NOTEB} [data-part=select-btn]`;
await until(`!${q(NOTEB)}.hidden && !!${q(VAR)}`, 5000);
const info = await ev(`(() => { const p = ${CG}.plugins.plugins.find((x) => x.id === 'moss-image'); const m = ${CG}.machines.find((x) => x.session === 'grab-1765344444'); return { variants: p.variants.map((v) => [v.id, v.name]), auto: m.auto_variants['moss-image'] }; })()`);
const g4 = await ev(`(() => { const n = ${q(NOTEB)}; const b = n.querySelector('[data-part=deploy]'); return { hidden: n.hidden, seen: n.getClientRects().length > 0, text: n.querySelector('span').textContent, btn: b.hidden ? '' : b.textContent, btnOff: b.disabled, variant: n.querySelector('[data-part=select-btn]').textContent, state: ${q(`${PAGE(M)} [data-part=state]`)}.textContent }; })()`);
const autoName = info.variants.find((v) => v[0] === info.auto)[1];
check('G4 selected: 在这台上部署「MOSS 生图」 with the automatic 规格 shown (the note can be seen)', !g4.hidden && g4.seen && g4.btn === '在这台上部署「MOSS 生图」' && !g4.btnOff && g4.variant.startsWith(autoName) && g4.text.includes('还没有部署'), JSON.stringify([g4, info]));
await openSel(VAR);
const vopts = await entries(VAR);
check('…the 规格 offers both variants, the automatic one picked', vopts.length === 2 && vopts.filter((x) => x[2]).length === 1 && vopts.find((x) => x[2])[0].startsWith(autoName), JSON.stringify(vopts));
await closeSel(VAR);
await shot(shotName('picker-undeployed'));
await noOverflow('page, undeployed machine');
const otherV = info.variants.find((v) => v[0] !== info.auto);
await takeSel(VAR, vopts.find((x) => x[0].startsWith(otherV[1]))[0]);
await click(`${NOTEB} [data-part=deploy]`);
const dpl = await (async () => { for (let i = 0; i < 25; i++) { const d = (await mockJson('/mock/deploys')).deploys.filter((x) => x.session === 'grab-1765344444'); if (d.length) return d; await sleep(200); } return []; })();
check('deploying: the API call carries the changed 规格', dpl.length === 1 && dpl[0].session === 'grab-1765344444' && dpl[0].plugin === 'moss-image' && dpl[0].variant === otherV[0], JSON.stringify(dpl));
check('while it deploys: the page shows the step, the bar; machine stays selected', await until(`${q(NOTEB)}.textContent.includes('正在部署') && !!${q(`${NOTEB} [data-part=meter]`)}`, 8000) && (await ev(`${PG(M)}.machineKey() === ${js(G4)}`)));
await mockJson('/mock/instance?account=default&session=grab-1765344444&plugin=moss-image&progress=40&step=' + encodeURIComponent('下载模型'));
check('progress follows', await until(`${q(NOTEB)}.textContent.includes('下载模型（40%）') && ${q(`${NOTEB} [data-part=meter-fill]`)}.style.width === '40%'`, 6000));
await shot(shotName('picker-deploying'));
await noOverflow('page, deploying');
check('the machine in the picker is marked 部署中', (await ev(`${q(`${PAGE(M)} [data-part=state]`)}.textContent`)).includes('部署中（40%）'));
await mockJson('/mock/instance?account=default&session=grab-1765344444&plugin=moss-image&phase=ready');
check('ready: the machine is still selected and the page is usable', await until(`${ST(M)}.machine === ${js(G4)} && ${PG(M)}.ready() && ${q(NOTEB)}.hidden`, 10000));
const rd = await ev(`({ state: ${q(`${PAGE(M)} [data-part=state]`)}.textContent, open: !${q(`${PAGE(M)} [data-part=open]`)}.hidden, label: ${q(`${ROW(G4)}`)}.textContent })`);
check('ready: 运行中 chip, 打开界面, no mark on the picker label', rd.state.includes('运行中') && rd.open && !rd.label.includes('部署'), JSON.stringify(rd));
await shot(shotName('page-ready'));
await noOverflow('page, ready');
// the 插件 page's deploy of an already deployed plugin keeps working: back to A100 as before
await ev(`(${PG(M)}.selectMachine(${js(A100)}), true)`);
check('A100 again: ready, bar quiet', await until(`${PG(M)}.ready() && ${q(NOTEB)}.hidden`, 5000));

//@@MORE@@

check('no page errors', b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR|WebSocket/.test(e)).length === 0, JSON.stringify(b.errors.slice(0, 3)));
await fetch(`${MOCK}/mock/comfy?reset=1`);
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
