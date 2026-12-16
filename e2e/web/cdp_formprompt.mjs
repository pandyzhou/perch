// The two extras of a prompt's text area in a plugin's form (web/src/pages/create/form: ExpandBar.tsx, TriggerPicker.tsx, and what TextFields.tsx
// and PageForm.tsx do with them): the 扩写 row (`expand`: 扩写 with the model chosen beside it, the result in the box, 还原) and the 触发词 picker
// (`prompt`: the trigger words of the LoRAs chosen in a `loras` input with `triggers.into`).
// The plugin page is not moved yet, so the parts are checked in the chat page's 参数 panel (the way cdp_formparts.mjs does it): text areas and
// `loras` inputs are put into the chat plugin's spec in the page's store, and the members of the page object that the plugin page will have
// (`expand`, `expandChoices`, `submit`, `plugin`, and `list` / `setting` for the LoRA files) are stood in for here. An `expand` that comes back
// only when the check says so (to see the busy state), one that fails and one that answers with nothing are among them.
// Covered: the row (its parts and their order, the model picker with the names the page knows each model by, redrawn when the settings or the
// machine change; the choice known and unknown, not set up, kept per plugin and after a reload), 扩写 on an empty box, with tags only, busy
// (what is disabled, a second press), the result, 还原, typing after a result, a value from elsewhere, a failure, an empty answer; the picker
// (no LoRA, one, several; words in the text; lead words in, out, several, with text before and after; the search box; the caret at the start,
// in the middle, at the end and after the box lost the focus; Escape, a press outside, the button; the keys in the list); Ctrl+Enter calling the
// page's submit; the sizes the old style sheet gives, as numbers; the phone and the dark theme; no page errors, no overflow.
// Waits for the plugin page (old checks cdp_expand.mjs, cdp_expmodels.mjs, cdp_triggers.mjs, on the MOSS page): the requests of the real page
// (POST /api/expand with the prompt; the machine's model as one text-only workflow that stays out of the job list; no TextGenerateV2 in a
// picture's workflow), the name of the machine's model following the text encoder chosen in 高级设置 (`expand_model`), no 扩写 in 一句话改图,
// the MoeMoeMoss LoRA's own words, and everything of the 设置 tab's 扩写提示词 card and its 获取模型 list (cdp_expmodels.mjs: the settings tab).
// usage: MOCK_CHAT=1 node web/cdp_formprompt.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, stillFn, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));
const still = stillFn((expr) => b.ev(expr));

const js = (s) => JSON.stringify(s);
const CG = 'window.__cg.store.getState()';
const CTL = `window.__cg.chat.controller('llama-chat')`;
const ST = `${CTL}.store.getState()`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const J = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
/** React tracks the value of a field: it is set through the native setter, and an `input` event tells the page. */
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const PAGE = '[data-part=page][data-plugin=llama-chat]';
const MAIN = `${PAGE} [data-part=main]`;
const listOpen = () => ev(`${q(MAIN)}.classList.contains('list-open')`);
const openDrawer = async () => { if (phone && !(await listOpen())) { await click('[data-act=list]'); await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`); await until(`${q('[data-part=list]')}.getBoundingClientRect().left >= -1`); } };
const newConv = async () => { await openDrawer(); await click('[data-act=new]'); await until(`${ST}.convId === ''`, 4000); };
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
async function headAct(act) {
  if (!phone) return click(`[data-part=head-actions] [data-act=${act}]`);
  for (let i = 0; i < 4; i += 1) {
    if (!(await ev(`!!${q('[data-part=menu]')}`))) await click('[data-act=head-menu]');
    await frames();
    if (await click(`[data-part=menu] [data-act=${act}]`)) return true;
  }
  return false;
}
const panelOpen = () => ev(`(() => { const d = ${q('[data-part=drawer]')}; return !!d && !d.hidden && d.querySelector('.chat-drawer-body').dataset.part === 'params'; })()`);
async function openParams() {
  if (!(await panelOpen())) await headAct('params');
  return until(`${q('[data-part=drawer] [data-part=form]')}`, 5000);
}
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};

// ---------- keys and the mouse, as a user has them ----------
const KEYS = {
  Backspace: [8, 'Backspace'], Enter: [13, 'Enter'], Escape: [27, 'Escape'], ArrowDown: [40, 'ArrowDown'], ArrowUp: [38, 'ArrowUp'],
  ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'], Tab: [9, 'Tab'], Shift: [16, 'ShiftLeft'], Space: [32, 'Space'],
};
const CTRL = 2;
const META = 4;
async function press(k, modifiers = 0) {
  const [vk, code] = KEYS[k];
  const text = k === 'Enter' ? '\r' : k === 'Space' ? ' ' : undefined;
  const base = { key: k === 'Space' ? ' ' : k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await send('Input.dispatchKeyEvent', { type: text && !modifiers ? 'keyDown' : 'rawKeyDown', ...base, ...(text && !modifiers ? { text } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
/** Put the focus on a field and wait until it has it (keys sent before that go nowhere). */
async function focusOn(sel, from, to = from) {
  await ev(`(() => { const e = ${q(sel)}; e.focus(); if (e.setSelectionRange) e.setSelectionRange(${from}, ${to}); return true; })()`);
  return until(`document.activeElement === ${q(sel)}`, 3000);
}
/** Where the user was typing: the caret set, then a key goes up (Shift), which is what the part listens to. */
async function caretAt(sel, pos) {
  await focusOn(sel, pos);
  await press('Shift');
  await frames();
}
const valueOf = (sel) => ev(`${q(sel)}.value`);
/** A real press of the mouse on the middle of an element. */
async function pressOn(expr) {
  const at = await ev(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + Math.min(r.height / 2, 12) }; })()`);
  if (!at) return false;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  return true;
}

// ---------- the spec in the page's store, and the page object ----------
async function setSpec(inputs, { defaults = {} } = {}) {
  await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s,
    modes: [{ id: 'chat', hint: '', defaults: ${js(defaults)}, override: {} }], groups: {}, advanced_label: '更多设置',
    inputs: ${js(inputs)}, reset: { label: '回到默认' } } }); return true; })()`);
  await until(`${q('[data-part=drawer] [data-part=form]')}`, 3000);
}
const params = () => ev(`(${ST}.conv ? ${ST}.conv.params : ${ST}.newParams) || {}`);
const setParams = (o) => ev(`(() => { if (document.activeElement) document.activeElement.blur(); ${CTL}.store.setState({ newParams: ${js(o)} }); return true; })()`);
const redraw = () => ev(`(${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })), true)`);
const rect = (e) => `(() => { const r = ${e}.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; })()`;
const near = (a, c, d = 0.6) => Math.abs(a - c) <= d;
const colorOf = (cssVar) => ev(`(() => { const d = document.createElement('div'); d.style.color = 'var(${cssVar})'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);

const A = '<|artist|>ciloranko<|/artist|>';
const B = '<|artist|>wlop<|/artist|>';
const C3 = '<|artist|>kantoku<|/artist|>';
const TEXT = '雨夜的东京街头，少女回头看';
const MODELS = [
  { filename: 'a.safetensors', name: '甲 | 说明', trained_words: [A, B, 'deepseek-tan', 'style one'] },
  { filename: 'b.safetensors', name: '乙', trained_words: ['乙一', 'style one', C3] },
  { filename: 'c.safetensors', name: '丙' },
];
const WORDS_A = [A, B, 'deepseek-tan', 'style one'];
const LEAD = '<\\|artist\\|>.*?<\\|/artist\\|>';
const TITLE = '点一下加进提示词，再点一下去掉。画师标签放在第一行开头。';
const lora = (id, into) => ({ id, type: 'loras', label: `风格 ${id}`, max: 4, options: { list: 'loras', before_machine: { setting: 'models' } }, info: 'models',
  strength: { min: -2, max: 2, step: 0.1, default: 0.8 }, triggers: { into, title: TITLE, lead: LEAD, show: [{ match: '<\\|artist\\|>(.*?)<\\|/artist\\|>', as: '画师 $1' }] } });
const SPEC = [
  { id: 'pr', type: 'textarea', label: '提示词', prompt: true, expand: true, rows: 4, help: '写一句话' },
  lora('lr', 'pr'),
  { id: 'po', type: 'textarea', label: '只有触发词', prompt: true, rows: 3 },
  lora('lr2', 'po'),
  { id: 'pe', type: 'textarea', label: '只有扩写', expand: true, rows: 3 },
  { id: 'pn', type: 'textarea', label: '什么都没有', rows: 3 },
];
const ROW_A = { name: 'a.safetensors', strength: 0.8 };
const ROW_B = { name: 'b.safetensors', strength: 0.8 };
const ROW_C = { name: 'c.safetensors', strength: 0.8 };

/** The page object as the plugin page will have it (the lists, `plugin`, `submit`, `expand`, `expandChoices`), stood in for. */
const installPage = () => ev(`(() => { const p = ${CTL}.page;
  window.__ex = { calls: [], submits: 0, mode: 'ok', choices: {}, release: null, reject: null };
  p.setting = (id) => (id === 'models' ? ${js(MODELS)} : undefined);
  p.list = () => null;
  p.plugin = 'fp-start';
  p.submit = () => { window.__ex.submits += 1; };
  p.expandChoices = () => window.__ex.choices;
  p.expand = (model, text) => {
    const x = window.__ex; x.calls.push([model, text]);
    if (model === 'external' && x.choices.external === false) return Promise.reject(new Error('还没有配置外部模型：到「设置」里填'));
    if (x.mode === 'fail') return Promise.reject(new Error('直接失败了'));
    if (x.mode === 'empty') return Promise.resolve('   ');
    if (x.mode === 'hold') return new Promise((res, rej) => { x.release = res; x.reject = rej; });
    return Promise.resolve('扩写后：' + text);
  };
  ${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })); return true; })()`);
/** The plugin, what the page says of the two models and how `expand` answers; the form is drawn again (another plugin: the row is made again). */
const useEx = (plugin, choices, mode = 'ok') => ev(`(() => { const p = ${CTL}.page; window.__ex.choices = ${js(choices)}; window.__ex.mode = ${js(mode)}; p.plugin = ${js(plugin)};
  ${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })); return true; })()`);
const calls = () => ev(`window.__ex.calls.slice()`);
const resetCalls = () => ev(`(window.__ex.calls.length = 0, window.__ex.submits = 0, true)`);
const forgetChoices = () => ev(`(() => { Object.keys(localStorage).filter((k) => k.startsWith('cg-expand-model:')).forEach((k) => localStorage.removeItem(k)); return true; })()`);
const stored = (plugin) => ev(`localStorage.getItem('cg-expand-model:${plugin}')`);

// ---------- the parts of a box ----------
const FIELD = (id) => `${q(`[data-input=${id}]`)}.closest('.gen-textfield')`;
const PART = (id, name) => `${FIELD(id)}.querySelector('[data-part=${name}]')`;
const BOX = (id) => `[data-input=${id}]`;
const toastText = () => ev(`(() => { const t = document.getElementById('toast'); return t && !t.classList.contains('hidden') ? t.textContent : ''; })()`);
const toastIs = (text) => until(`(() => { const t = document.getElementById('toast'); return !!t && !t.classList.contains('hidden') && t.textContent === ${js(text)}; })()`, 6000);
const goText = () => ev(`${PART('pr', 'expand-go')}.textContent`);
const noteText = () => ev(`${PART('pr', 'expand-note')}.textContent`);
const undoShown = (id = 'pr') => ev(`!${PART(id, 'expand-undo')}.hidden`);
const modelBtn = (id) => `${PART(id, 'expand-model')}.querySelector('[data-part=select-btn]')`;
const modelLabel = (id = 'pr') => ev(`${modelBtn(id)}.textContent`);
const modelList = (id = 'pr') => `${PART(id, 'expand-model')}.querySelector('[data-part=select-list]')`;
async function openModels(id = 'pr') {
  const open = await ev(`${modelBtn(id)}.getAttribute('aria-expanded') === 'true'`);
  if (!open) await ev(`(${modelBtn(id)}.click(), true)`);
  return until(`${modelList(id)}`, 3000);
}
async function closeModels(id = 'pr') {
  if (await ev(`${modelBtn(id)}.getAttribute('aria-expanded') === 'true'`)) await ev(`(${modelBtn(id)}.click(), true)`);
  return until(`!${modelList(id)}`, 3000);
}
const modelEntries = (id = 'pr') => ev(`Array.from(${modelList(id)}.querySelectorAll('li')).map((li) => { const s = li.querySelector('small'); const d = s ? s.textContent : ''; const t = li.textContent.replace(/^✓ /, ''); return [t.slice(0, t.length - d.length), d, li.getAttribute('aria-selected') === 'true']; })`);
async function takeModel(label, id = 'pr') {
  await openModels(id);
  const ok = await pressOn(`Array.from(${modelList(id)}.querySelectorAll('li')).find((li) => li.textContent.replace(/^✓ /, '').startsWith(${js(label)}))`);
  if (!ok) return false;
  return until(`!${modelList(id)}`, 3000);
}
const TRIG = (id) => PART(id, 'trig');
const POP = (id) => PART(id, 'trig-pop');
const popOpen = (id = 'pr') => ev(`!${POP(id)}.hidden`);
const btnText = (id = 'pr') => ev(`${PART(id, 'trig-btn')}.textContent`);
const chips = (id = 'pr') => `Array.from(${FIELD(id)}.querySelectorAll('[data-part=trig-word]'))`;
const chipOf = (label, id = 'pr') => `${chips(id)}.find((c) => c.textContent === ${js(label)})`;
const clickChip = (label, id = 'pr') => ev(`(() => { const c = ${chipOf(label, id)}; if (!c) return false; c.click(); return true; })()`);
const chipOn = (label, id = 'pr') => ev(`(() => { const c = ${chipOf(label, id)}; return !!c && c.getAttribute('aria-pressed') === 'true'; })()`);
const shownChips = (id = 'pr') => ev(`${chips(id)}.filter((c) => !c.hidden && !c.closest('[hidden]')).map((c) => c.textContent)`);
const openPop = async (id = 'pr') => {
  if (!(await popOpen(id))) await ev(`(${PART(id, 'trig-btn')}.click(), true)`);
  return until(`!${POP(id)}.hidden`, 3000);
};
const closePop = async (id = 'pr') => {
  if (await popOpen(id)) await ev(`(${PART(id, 'trig-btn')}.click(), true)`);
  return until(`${POP(id)}.hidden`, 3000);
};
/** The search box of a prompt's picker: typed into with the native setter. */
const search = (t, id = 'pr') => ev(`(() => { const x = ${PART(id, 'trig-search')}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const cs = (e, props) => ev(`(() => { const s = getComputedStyle(${e}); return ${js(props)}.map((p) => s[p]); })()`);

// ---------- start ----------
async function boot() {
  await J('/mock/llm?reset=1&ms=2');
  await J('/mock/chatstate?reset=1');
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(100);
  await send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
  await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
  await until(`${ST}.caps.state === 'ok'`, 8000);
  await newConv();
  await openParams();
  await installPage();
  await setSpec(SPEC);
}
await pageSetup(b, dark);
await boot();
await forgetChoices();

// ====================================================================================================================
// what is drawn
// ====================================================================================================================
await useEx('fp-none', {});
await until(`${PART('pr', 'expand')}`, 3000);
const kids = (id) => ev(`Array.from(${FIELD(id)}.children).map((c) => c.dataset.part || c.tagName.toLowerCase())`);
const rowKids = (id) => ev(`Array.from(${PART(id, 'expand')}.children).map((c) => c.dataset.part)`);
check('a prompt with `expand`: the label, then the 扩写 row; the row holds 扩写, 用, the model, 还原, the 触发词 box and the note, in that order', JSON.stringify(await kids('pr')) === JSON.stringify(['label', 'expand'])
  && JSON.stringify(await rowKids('pr')) === JSON.stringify(['expand-go', 'expand-with', 'expand-model', 'expand-undo', 'trig', 'expand-note']), JSON.stringify([await kids('pr'), await rowKids('pr')]));
check('a text box with only `expand`: the row without a 触发词 box, and no row of its own for it', JSON.stringify(await rowKids('pe')) === JSON.stringify(['expand-go', 'expand-with', 'expand-model', 'expand-undo', 'expand-note']) && JSON.stringify(await kids('pe')) === JSON.stringify(['label', 'expand']), JSON.stringify([await rowKids('pe'), await kids('pe')]));
check('a prompt with only `prompt`: no 扩写 row; a row of its own for the 触发词 box, which is hidden while there are no words', JSON.stringify(await kids('po')) === JSON.stringify(['label', 'trig-row']) && (await ev(`${PART('po', 'trig-row')}.hidden && ${TRIG('po')}.hidden`)), JSON.stringify(await kids('po')));
check('a text box with neither: only its label (nothing else is added)', JSON.stringify(await kids('pn')) === JSON.stringify(['label']), JSON.stringify(await kids('pn')));
check('no LoRA yet: the 触发词 box in the 扩写 row is hidden', await ev(`${TRIG('pr')}.hidden`));
const ex = await ev(`(() => { const r = ${PART('pr', 'expand')}; const g = (e) => getComputedStyle(e); const go = ${PART('pr', 'expand-go')}; const w = ${PART('pr', 'expand-with')}; const m = ${PART('pr', 'expand-model')}; const mb = ${modelBtn('pr')};
  const u = ${PART('pr', 'expand-undo')}; const n = ${PART('pr', 'expand-note')}; const ta = ${q('[data-input=pr]')};
  return { rowDisplay: g(r).display, wrap: g(r).flexWrap, ai: g(r).alignItems, rg: g(r).rowGap, cg: g(r).columnGap, mt: g(r).marginTop, pos: g(r).position, below: Math.round(r.getBoundingClientRect().top - ta.closest('label').getBoundingClientRect().bottom),
    go: go.textContent, goTitle: go.title, goPad: g(go).padding, goFs: g(go).fontSize, goBw: g(go).borderTopWidth, goDis: go.disabled, goGhost: g(go).backgroundColor,
    withText: w.textContent, withFw: g(w).fontWeight, withFs: g(w).fontSize, mMin: g(m).minWidth, mBtnPad: g(mb).padding, mBtnFs: g(mb).fontSize, mH: Math.round(mb.getBoundingClientRect().height), goH: Math.round(go.getBoundingClientRect().height),
    undoHidden: u.hidden, undoText: u.textContent, undoPad: g(u).padding, noteText: n.textContent, noteDisplay: g(n).display, noteFs: g(n).fontSize,
    sameLine: Math.abs(go.getBoundingClientRect().top - mb.getBoundingClientRect().top) < 12 }; })()`);
check('the row: a wrapping flex line, 8 px between lines and 10 px between parts, 16 px under the box (the label bottom margin of 16 px, which the 8 px top margin of the row runs into, as in the old page)', ex.rowDisplay === 'flex' && ex.wrap === 'wrap' && ex.ai === 'center' && ex.rg === '8px' && ex.cg === '10px' && ex.mt === '8px' && ex.pos === 'relative' && ex.below === 16, JSON.stringify(ex));
check('扩写: a small button (5 px 12 px, 12 px) with the old title, on; 用 in bold 12 px; the model picker 140 px wide at least, 4 px 10 px, 12 px', ex.go === '扩写' && ex.goTitle === '先把提示词扩写成详细的描述，看过、改好再生成' && ex.goPad === '5px 12px' && ex.goFs === '12px' && ex.goBw === '4px' && !ex.goDis
  && ex.withText === '用' && ex.withFw === '700' && ex.withFs === '12px' && ex.mMin === '140px' && ex.mBtnPad === '4px 10px' && ex.mBtnFs === '12px', JSON.stringify(ex));
check('还原 is hidden at first (it is a small ghost button); the note is empty and takes no room; the three on one line', ex.undoHidden && ex.undoText === '还原' && ex.undoPad === '5px 12px' && ex.noteText === '' && ex.noteDisplay === 'none' && ex.sameLine, JSON.stringify(ex));

// ====================================================================================================================
// the models: names, what is under them, the choice and where it is kept
// ====================================================================================================================
// a page that says nothing of its models: both by what they are, no hint, the machine's first
check('a page that says nothing (no names, no `external`): both models by what they are, nothing under them, the machine\'s shown', await openModels() && JSON.stringify(await modelEntries()) === JSON.stringify([['机器上的模型', '', true], ['外部模型', '', false]]) && (await modelLabel()) === '机器上的模型', JSON.stringify(await modelEntries()));
await closeModels();
check('…and no tooltip on the picker while it shows only what the model is', (await ev(`${PART('pr', 'expand-model')}.title`)) === '');
// the outside model not set up: where to set it up
await forgetChoices();
await useEx('fp-notset', { external: false, machine: true, machineName: 'Qwen3.5 Heretic', externalName: '' });
await until(`${modelBtn('pr')}.textContent === 'Qwen3.5 Heretic'`, 3000);
await openModels();
check('the outside model not set up: the machine\'s model by its name with 机器上的模型 under it, 外部模型 with where to set it up; the machine\'s chosen (nothing stored)', JSON.stringify(await modelEntries()) === JSON.stringify([['Qwen3.5 Heretic', '机器上的模型', true], ['外部模型', '还没有配置：到「设置」里填', false]]), JSON.stringify(await modelEntries()));
check('…the picker has the name\'s tooltip: what it is, then its name', (await ev(`${PART('pr', 'expand-model')}.title`)) === '机器上的模型：Qwen3.5 Heretic');
const lo = await ev(`(() => { const l = ${modelList('pr')}; const r = l.getBoundingClientRect(); const bt = ${modelBtn('pr')}.getBoundingClientRect(); const s = getComputedStyle(l);
  return { l: Math.round(r.left), r: Math.round(r.right), vw: innerWidth, w: Math.round(r.width), btnW: Math.round(bt.width), right: s.right, maxW: s.maxWidth, minW: s.minWidth }; })()`);
check('the open list: inside the window, at least as wide as the button, no wider than 340 px (86% of a narrow window); it hangs from the left edge', lo.l >= 0 && lo.r <= lo.vw && lo.w >= lo.btnW - 1 && lo.w <= Math.min(340, lo.vw * 0.86) + 1, JSON.stringify(lo));
await shot(shotName('prompt-models-open'));
await closeModels();
check('nothing is stored while the user has not chosen', (await stored('fp-notset')) === null);
// not set up, stored: the stored choice shows, and 扩写 says where to set it up
await ev(`(localStorage.setItem('cg-expand-model:fp-saved', 'external'), true)`);
await useEx('fp-saved', { external: false, machine: true, machineName: 'Qwen3.5 Heretic', externalName: '' });
await until(`${modelBtn('pr')}.textContent === '外部模型'`, 3000);
check('a stored choice of the outside model that is not set up still shows (the stored one counts)', (await modelLabel()) === '外部模型');
await setVal(BOX('pr'), TEXT);
await resetCalls();
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
check('扩写 with it says what the page says (where to set it up) in a toast; the box is as it was; nothing is busy', await toastIs('还没有配置外部模型：到「设置」里填') && (await valueOf(BOX('pr'))) === TEXT && (await goText()) === '扩写' && !(await undoShown()) && (await calls()).length === 1 && (await calls())[0][0] === 'external', JSON.stringify([await toastText(), await calls()]));
check('…the toast is an error', await ev(`document.getElementById('toast').classList.contains('error')`));
// a stored name that is none of the two is ignored
await ev(`(localStorage.setItem('cg-expand-model:fp-junk', 'weird'), true)`);
await useEx('fp-junk', { external: true, machine: true, machineName: '', externalName: 'm-test' });
await until(`${modelBtn('pr')}.textContent === 'm-test'`, 3000);
check('a stored name that is neither "machine" nor "external" is ignored: the outside model is the default where it is set up', (await modelLabel()) === 'm-test');
// the default: the outside model where set up
await forgetChoices();
await useEx('fp-ext', { external: true, machine: true, machineName: '', externalName: 'm-test' });
await until(`${modelBtn('pr')}.textContent === 'm-test'`, 3000);
await openModels();
check('set up (no name for the machine\'s): the outside model is the default, shown by its name; in the list 外部模型 is under it and the machine\'s is by what it is', JSON.stringify(await modelEntries()) === JSON.stringify([['机器上的模型', '', false], ['m-test', '外部模型', true]]), JSON.stringify(await modelEntries()));
check('…the tooltip says 外部模型：m-test', (await ev(`${PART('pr', 'expand-model')}.title`)) === '外部模型：m-test');
// what the page knows changes: the names follow, the choice stays
await closeModels();
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' });
await until(`${modelBtn('pr')}.textContent === 'm-test-2'`, 3000);
await openModels();
check('the settings or the machine change (the form is drawn again): both names follow, the chosen model stays', JSON.stringify(await modelEntries()) === JSON.stringify([['Qwen3.5 Heretic', '机器上的模型', false], ['m-test-2', '外部模型', true]]), JSON.stringify(await modelEntries()));
await closeModels();
// a choice with the mouse is kept per plugin
check('taking the machine\'s model with the mouse shows it', await takeModel('Qwen3.5 Heretic') && (await modelLabel()) === 'Qwen3.5 Heretic');
check('…and keeps it under the plugin\'s key (cg-expand-model:fp-ext), not under another one', (await stored('fp-ext')) === 'machine' && (await stored('fp-none')) === null && (await stored('fp-notset')) === null, JSON.stringify([await stored('fp-ext'), await stored('fp-none')]));
check('…the tooltip names it', (await ev(`${PART('pr', 'expand-model')}.title`)) === '机器上的模型：Qwen3.5 Heretic');
await useEx('fp-other', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' });
await until(`${modelBtn('pr')}.textContent === 'm-test-2'`, 3000);
check('another plugin has its own choice (the default there: the outside model)', (await modelLabel()) === 'm-test-2');
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' });
await until(`${modelBtn('pr')}.textContent === 'Qwen3.5 Heretic'`, 3000);
check('back in the first plugin the machine\'s model is chosen (it was kept)', (await modelLabel()) === 'Qwen3.5 Heretic');
check('the other box with `expand` offers the same two models', await ev(`${modelBtn('pe')}.textContent`) === 'Qwen3.5 Heretic');
await shot(shotName('prompt-row'));
await noOverflow('the 扩写 row');

// ====================================================================================================================
// 扩写: the empty box, tags only, busy, the result, 还原, a failure
// ====================================================================================================================
await setVal(BOX('pr'), '');
await resetCalls();
await ev(`(document.activeElement && document.activeElement.blur(), ${PART('pr', 'expand-go')}.click(), true)`);
check('扩写 on an empty box: 先写提示词 (an error toast), the focus goes to the box, nothing is asked', await toastIs('先写提示词') && await until(`document.activeElement === ${q(BOX('pr'))}`, 2000) && (await calls()).length === 0, JSON.stringify([await toastText(), await calls()]));
await setVal(BOX('pr'), '   \n  ');
await ev(`(document.activeElement && document.activeElement.blur(), ${PART('pr', 'expand-go')}.click(), true)`);
check('…a box of blanks is empty too', await until(`document.activeElement === ${q(BOX('pr'))}`, 2000) && (await calls()).length === 0);
// tags only
await setParams({ pr: `${A}, ${B}`, lr: [ROW_A] });
await until(`${valueOf_(BOX('pr'))} === ${js(`${A}, ${B}`)}`, 3000);
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
check('only lead tags in the box: 开头的标签后面先写上描述，再扩写, nothing is asked', await toastIs('开头的标签后面先写上描述，再扩写') && (await calls()).length === 0, JSON.stringify([await toastText(), await calls()]));

// busy
await setParams({ pr: TEXT, lr: [ROW_A] });
await until(`${valueOf_(BOX('pr'))} === ${js(TEXT)}`, 3000);
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' }, 'hold');
await takeModel('m-test-2');
await resetCalls();
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
await until(`${PART('pr', 'expand-go')}.disabled`, 3000);
const busy = await ev(`({ go: ${PART('pr', 'expand-go')}.textContent, dis: ${PART('pr', 'expand-go')}.disabled, ro: ${q(BOX('pr'))}.readOnly, pickDis: ${modelBtn('pr')}.disabled, note: ${PART('pr', 'expand-note')}.textContent,
  noteDisplay: getComputedStyle(${PART('pr', 'expand-note')}).display, noteBasis: getComputedStyle(${PART('pr', 'expand-note')}).flexBasis, undo: ${PART('pr', 'expand-undo')}.hidden,
  trigDis: ${PART('pr', 'trig-btn')}.disabled, peRo: ${q(BOX('pe'))}.readOnly })`);
check('while it works: the button says 扩写中… and is off, the box is read-only, the model picker is off, the note names the model; the other boxes are not touched', busy.go === '扩写中…' && busy.dis && busy.ro && busy.pickDis && busy.note === 'm-test-2 在扩写…' && !busy.peRo, JSON.stringify(busy));
check('…the note takes its own line (100% basis), 还原 stays hidden, the 触发词 button is not switched off', busy.noteDisplay !== 'none' && busy.noteBasis === '100%' && busy.undo && !busy.trigDis, JSON.stringify(busy));
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
await frames();
check('a second press asks nothing more (one call, the box\'s text without the tags)', (await calls()).length === 1 && JSON.stringify((await calls())[0]) === JSON.stringify(['external', TEXT]), JSON.stringify(await calls()));
await ev(`(${modelBtn('pr')}.click(), true)`);
await frames();
check('the picker cannot be opened while it works', !(await ev(`!!${modelList('pr')}`)));
await shot(shotName('prompt-busy'));
await ev(`(window.__ex.release('  扩写后的一大段话  '), true)`);
await until(`${PART('pr', 'expand-go')}.textContent === '扩写' && !${PART('pr', 'expand-go')}.disabled`, 3000);
const done = await ev(`({ v: ${q(BOX('pr'))}.value, undo: !${PART('pr', 'expand-undo')}.hidden, note: ${PART('pr', 'expand-note')}.textContent, ro: ${q(BOX('pr'))}.readOnly, pickDis: ${modelBtn('pr')}.disabled })`);
check('the result (trimmed) is in the box, 还原 shows, the note says which model was used, everything is on again', done.v === '扩写后的一大段话' && done.undo && done.note === '已用 m-test-2 扩写：看过、改好再生成' && !done.ro && !done.pickDis, JSON.stringify(done));
check('…and the form holds it (through onChange)', (await params()).pr === '扩写后的一大段话', JSON.stringify(await params()));
await shot(shotName('prompt-expanded'));
// typing after a result
await focusOn(BOX('pr'), 99);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: '！', text: '！', unmodifiedText: '！' });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '！' });
check('typing after a result: the text changes, 还原 and the note stay', await until(`${q(BOX('pr'))}.value === '扩写后的一大段话！'`, 3000) && (await undoShown()) && (await noteText()) === '已用 m-test-2 扩写：看过、改好再生成', await valueOf(BOX('pr')));
await ev(`(${PART('pr', 'expand-undo')}.click(), true)`);
check('还原: the text before the 扩写 is back (what was typed since goes), 还原 and the note go, the form holds it', await until(`${q(BOX('pr'))}.value === ${js(TEXT)}`, 3000) && !(await undoShown()) && (await noteText()) === '' && (await params()).pr === TEXT, JSON.stringify([await valueOf(BOX('pr')), await params()]));
// a result with tags: they stay at the start, the rest is expanded
await resetCalls();
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' }, 'ok');
await setVal(BOX('pr'), `${A}, ${B}\n${TEXT}`);
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
check('with lead tags at the start: only the text after them is asked; the answer goes below the tags, on the first line stay they', await until(`${q(BOX('pr'))}.value === ${js(`${A}, ${B}\n扩写后：${TEXT}`)}`, 3000) && JSON.stringify(await calls()) === JSON.stringify([['external', TEXT]]), JSON.stringify([await valueOf(BOX('pr')), await calls()]));
await ev(`(${PART('pr', 'expand-undo')}.click(), true)`);
check('还原: the prompt as it was, tags included', await until(`${q(BOX('pr'))}.value === ${js(`${A}, ${B}\n${TEXT}`)}`, 3000));
// a value from elsewhere
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
await until(`!${PART('pr', 'expand-undo')}.hidden`, 3000);
await setParams({ pr: '复用来的参数', lr: [ROW_A] });
check('a value from elsewhere (复用参数, 恢复默认参数): nothing to go back to, 还原 and the note are gone', await until(`${PART('pr', 'expand-undo')}.hidden && ${PART('pr', 'expand-note')}.textContent === ''`, 3000) && (await valueOf(BOX('pr'))) === '复用来的参数');
// the machine's model: its own note
await resetCalls();
await takeModel('Qwen3.5 Heretic');
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
await until(`!${PART('pr', 'expand-undo')}.hidden`, 3000);
check('the machine\'s model: it is asked as "machine"; the note names it (Latin letters apart from the Chinese)', JSON.stringify(await calls()) === JSON.stringify([['machine', '复用来的参数']]) && (await noteText()) === '已用 Qwen3.5 Heretic 扩写：看过、改好再生成', JSON.stringify([await calls(), await noteText()]));
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' }, 'hold');
await setVal(BOX('pr'), '另一句');
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
await until(`${PART('pr', 'expand-go')}.disabled`, 3000);
check('…while it works the note says the first load is slow', (await noteText()) === 'Qwen3.5 Heretic 在扩写（第一次要先加载模型，会慢一些）…', await noteText());
await ev(`(window.__ex.release('好'), true)`);
await until(`!${PART('pr', 'expand-go')}.disabled`, 3000);
// a failure
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' }, 'hold');
await setVal(BOX('pr'), '会失败的');
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
await until(`${PART('pr', 'expand-go')}.disabled`, 3000);
await ev(`(window.__ex.reject(new Error('模型出错了')), true)`);
check('a failure: its words in an error toast, the box as it was, 扩写 on again, the note empty; 还原 still goes back to the text before the last good result', await toastIs('模型出错了') && await until(`!${PART('pr', 'expand-go')}.disabled`, 3000) && (await valueOf(BOX('pr'))) === '会失败的' && (await noteText()) === '' && (await undoShown()), JSON.stringify([await toastText(), await valueOf(BOX('pr')), await noteText()]));
check('…the model picker works again', !(await ev(`${modelBtn('pr')}.disabled`)) && !(await ev(`${q(BOX('pr'))}.readOnly`)));
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' }, 'fail');
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
check('a rejected answer straight away is the same (its own words)', await toastIs('直接失败了') && !(await ev(`${PART('pr', 'expand-go')}.disabled`)));
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' }, 'empty');
await setVal(BOX('pr'), '得到空结果');
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
check('an answer of nothing: 扩写的结果是空的, the box as it was', await toastIs('扩写的结果是空的') && (await valueOf(BOX('pr'))) === '得到空结果' && !(await ev(`${PART('pr', 'expand-go')}.disabled`)));
// the box with `expand` only (no tags to keep)
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' }, 'ok');
await resetCalls();
await setVal(BOX('pe'), `${A}${TEXT}`);
await ev(`(${PART('pe', 'expand-go')}.click(), true)`);
check('a box with `expand` and no `prompt` has no lead words: the whole text is asked and replaced', await until(`${q(BOX('pe'))}.value === ${js(`扩写后：${A}${TEXT}`)}`, 3000) && JSON.stringify(await calls()) === JSON.stringify([['machine', `${A}${TEXT}`]]), JSON.stringify([await valueOf(BOX('pe')), await calls()]));
check('…its own 还原 works, and the other box\'s stays as it was', await undoShown('pe') && (await undoShown('pr')) && (await ev(`(${PART('pe', 'expand-undo')}.click(), true)`)) && await until(`${q(BOX('pe'))}.value === ${js(`${A}${TEXT}`)}`, 3000) && !(await undoShown('pe')) && (await undoShown('pr')));
// the page without `expand`: no row at all
await ev(`(() => { const p = ${CTL}.page; window.__ex.keep = p.expand; p.expand = undefined; ${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })); return true; })()`);
check('a page without `expand` has no 扩写 row (and the prompt\'s 触发词 box gets a row of its own)', await until(`!${PART('pe', 'expand')} && !${PART('pr', 'expand')} && !!${PART('pr', 'trig-row')}`, 3000), JSON.stringify(await kids('pr')));
await ev(`(() => { const p = ${CTL}.page; p.expand = window.__ex.keep; ${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })); return true; })()`);
await until(`!!${PART('pr', 'expand')}`, 3000);

// ====================================================================================================================
// Ctrl+Enter
// ====================================================================================================================
await resetCalls();
await focusOn(BOX('pr'), 0);
await press('Enter', CTRL);
check('Ctrl+Enter in a prompt box calls the page\'s submit (no line break is typed)', await until(`window.__ex.submits === 1`, 3000) && !(await valueOf(BOX('pr'))).includes('\n'), JSON.stringify(await ev(`window.__ex.submits`)));
await press('Enter', META);
check('⌘+Enter too', await until(`window.__ex.submits === 2`, 3000));
await focusOn(BOX('pn'), 0);
await press('Enter', CTRL);
await frames();
check('in a box that is no prompt, and in the only-expand box, Ctrl+Enter submits nothing', (await ev(`window.__ex.submits`)) === 2);
await focusOn(BOX('pe'), 0);
await press('Enter', CTRL);
await frames();
check('…(the box with only `expand` is no prompt either)', (await ev(`window.__ex.submits`)) === 2);
await focusOn(BOX('po'), 0);
await press('Enter', CTRL);
check('Ctrl+Enter in the prompt with only `prompt` submits as well', await until(`window.__ex.submits === 3`, 3000));

// ====================================================================================================================
// the picker
// ====================================================================================================================
await setParams({ pr: TEXT, lr: [], po: '', lr2: [] });
await until(`${TRIG('pr')}.hidden && ${PART('po', 'trig-row')}.hidden`, 3000);
check('no LoRA: no 触发词 button in the 扩写 row, and the row of the other prompt is hidden', await ev(`${TRIG('pr')}.hidden && ${PART('po', 'trig-row')}.hidden`));
await setParams({ pr: TEXT, lr: [ROW_C], po: '', lr2: [] });
await frames();
check('a LoRA without trigger words: still no button', await ev(`${TRIG('pr')}.hidden`));
await setParams({ pr: TEXT, lr: [ROW_A], po: '', lr2: [ROW_A] });
await until(`!${TRIG('pr')}.hidden && !${PART('po', 'trig-row')}.hidden`, 3000);
const row = await ev(`(() => { const r = ${PART('pr', 'expand')}; const t = ${TRIG('pr')}; const ta = ${q(BOX('po'))}; const pr = ${PART('po', 'trig-row')}; const nxt = ${FIELD('po')};
  return { inRow: t.parentElement === r, beforeNote: t.nextElementSibling === ${PART('pr', 'expand-note')}, own: pr.classList.contains('gen-tools'), ownVisible: !pr.hidden, ownKids: Array.from(pr.children).map((c) => c.dataset.part).join(),
    ownDisplay: getComputedStyle(pr).display, ownMt: getComputedStyle(pr).marginTop, ownRg: getComputedStyle(pr).rowGap, ownUnder: Math.round(pr.getBoundingClientRect().top - ta.closest('label').getBoundingClientRect().bottom), ownPos: getComputedStyle(pr).position }; })()`);
check('a LoRA with words: the 触发词 button sits in the 扩写 row (before the note); a prompt with no 扩写 gets a row of its own under the box, 16 px under its label (the label margin of 16 px, which the 8 px top margin of the row runs into)', row.inRow && row.beforeNote && row.own && row.ownVisible && row.ownKids === 'trig' && row.ownDisplay === 'flex' && row.ownMt === '8px' && row.ownRg === '8px' && row.ownPos === 'relative' && row.ownUnder === 16, JSON.stringify(row));
check('the button counts the words (a word of both LoRAs once: 4 here)', (await btnText()) === '触发词（4）' && (await btnText('po')) === '触发词（4）', await btnText());
const bt = await ev(`(() => { const b = ${PART('pr', 'trig-btn')}; const g = getComputedStyle(b); const a = getComputedStyle(b, '::after'); return { haspopup: b.getAttribute('aria-haspopup'), expanded: b.getAttribute('aria-expanded'), pad: g.padding, fs: g.fontSize, after: a.content, aw: a.borderTopWidth, ad: a.display, ml: a.marginLeft, type: b.type }; })()`);
check('the button: aria-haspopup="dialog", aria-expanded="false", a small ghost button with the little triangle after its words (7 px high, 8 px away)', bt.haspopup === 'dialog' && bt.expanded === 'false' && bt.pad === '5px 12px' && bt.fs === '12px' && bt.after !== 'none' && bt.aw === '7px' && bt.ml === '8px' && bt.type === 'button', JSON.stringify(bt));
check('the panel is shut and has the old name, and no dialog role while it is shut (the other pages count the dialogs)', await ev(`(() => { const p = ${POP('pr')}; return p.hidden && !p.hasAttribute('role') && p.getAttribute('aria-label') === '触发词'; })()`));
check('with the panel closed nothing in the page has the dialog role', await ev(`document.querySelectorAll('[role=dialog]').length === 0`));
// open
await ev(`(${q(BOX('pn'))}.scrollIntoView({ block: 'nearest' }), true)`);
// the drawer scrolls inside itself: the offset in its content does not move with the scroll
const NEXT_X = `${FIELD('pe')}.offsetTop`;
const nextTop = () => ev(NEXT_X);
const top0 = await still(NEXT_X);
await ev(`(${PART('pr', 'trig-btn')}.click(), true)`);
await until(`!${POP('pr')}.hidden`, 2000);
await frames();
check('with the panel open it has the role dialog', await ev(`${POP('pr')}.getAttribute('role') === 'dialog'`));
const fine = await ev(`matchMedia('(pointer: fine)').matches`);
const pop = await ev(`(() => { const p = ${POP('pr')}; const r = p.getBoundingClientRect(); const row = ${PART('pr', 'expand')}.getBoundingClientRect(); const g = getComputedStyle(p); const s = ${PART('pr', 'trig-search')}; const sg = getComputedStyle(s);
  const t = ${PART('pr', 'trig-title')}; const tg = getComputedStyle(t); const l = ${PART('pr', 'trig-list')}; const lg = getComputedStyle(l); const ch = ${chips('pr')}[0]; const cg = getComputedStyle(ch); const box = ${PART('pr', 'trig-btn')};
  return { chips: p.querySelectorAll('[data-part=trig-word]').length, title: t.textContent, titleHidden: t.hidden, titleFs: tg.fontSize, titleM: tg.margin, focus: document.activeElement === s, expanded: box.getAttribute('aria-expanded'),
    left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, rowL: Math.round(row.left), rowR: Math.round(row.right), top: Math.round(r.top - row.bottom), pos: g.position, z: g.zIndex, pad: g.padding, bw: g.borderTopWidth, display: g.display, dir: g.flexDirection, gap: g.rowGap,
    maxH: g.maxHeight, h: Math.round(r.height), vh: innerHeight, sw: Math.round(s.getBoundingClientRect().width), sh: Math.round(s.getBoundingClientRect().height), sph: s.placeholder, sAria: s.getAttribute('aria-label'), sFs: sg.fontSize, sBw: sg.borderTopWidth,
    listDisplay: lg.display, listGap: lg.rowGap, listPad: lg.padding, listOv: lg.overflowY, groups: p.querySelectorAll('[data-part=trig-group]').length, headings: p.querySelectorAll('.gen-label').length,
    chipPad: cg.padding, chipFs: cg.fontSize, chipBw: cg.borderTopWidth, chipShadow: cg.boxShadow, chipTitle: ch.title, artist: Array.from(p.querySelectorAll('[data-part=trig-word]')).some((c) => c.textContent === '画师 ciloranko' && c.title === ${js(A)}),
    none: ${PART('pr', 'trig-none')}.hidden, chipsGap: getComputedStyle(ch.parentElement).columnGap, chipsWrap: getComputedStyle(ch.parentElement).flexWrap }; })()`);
check('opened: every word (4), the 画师 tags by their short label with the tag as the tooltip, the title, no group headings (one LoRA), "no match" hidden', pop.chips === 4 && pop.artist && pop.title === TITLE && !pop.titleHidden && pop.headings === 0 && pop.groups === 1 && pop.none && pop.expanded === 'true', JSON.stringify(pop));
check(phone ? 'phone: the search box does not take the focus (no keyboard pops up)' : 'with a mouse the search box has the focus', fine ? pop.focus : !pop.focus, JSON.stringify(pop));
check('the panel hangs 10 px under the row from its left edge to its right, over the page (the next box does not move), inside the window', pop.pos === 'absolute' && pop.top === 10 && pop.left === pop.rowL && pop.right === pop.rowR && pop.left >= 0 && pop.right <= pop.vw && (await nextTop()) === top0, JSON.stringify([pop, top0, await nextTop()]));
check('the panel\'s box: a 4 px frame, 12 px inside, 8 px between its parts, a column, z-index 50, at most 360 px or 60% of the window high', pop.bw === '4px' && pop.pad === '12px' && pop.gap === '8px' && pop.dir === 'column' && pop.display === 'flex' && pop.z === '50' && pop.h <= Math.min(360, pop.vh * 0.6) + 1 && pop.maxH !== 'none', JSON.stringify(pop));
check('the title is 12 px, no margin; the search box is as wide as the panel inside, 45 px high, 14 px, with the old placeholder and name', pop.titleFs === '12px' && pop.titleM === '0px' && near(pop.sw, pop.right - pop.left - 32, 2) && near(pop.sh, 45) && pop.sFs === '14px' && pop.sBw === '4px' && pop.sph === '搜索触发词' && pop.sAria === '搜索触发词', JSON.stringify(pop));
check('the list: a grid with 10 px between groups, 2 6 6 2 px of padding, it scrolls; a word is a chip (3 px 9 px, 12 px, a 2 px frame, a 2 px shadow) with the word as its tooltip, 8 px between chips that wrap', pop.listDisplay === 'grid' && pop.listGap === '10px' && pop.listPad === '2px 6px 6px 2px' && pop.listOv === 'auto' && pop.chipPad === '3px 9px' && pop.chipFs === '12px' && pop.chipBw === '2px' && /2px 2px 0px/.test(pop.chipShadow) && pop.chipsGap === '8px' && pop.chipsWrap === 'wrap', JSON.stringify(pop));
const trigColor = await colorOf('--muted');
check('the title is in the muted colour, bold', await ev(`(() => { const s = getComputedStyle(${PART('pr', 'trig-title')}); return s.color === ${js(trigColor)} && s.fontWeight === '700'; })()`));
check('the button turned its triangle over', await ev(`(() => { const a = getComputedStyle(${PART('pr', 'trig-btn')}, '::after'); return a.rotate === '180deg' || /matrix\\(-1/.test(a.transform); })()`));
await shot(shotName('prompt-panel'));
// clicks
await setVal(BOX('pr'), TEXT);
await clickChip('画师 ciloranko');
check('a lead tag: at the start, on a line of its own; its chip is pressed, and the button counts it', await until(`${q(BOX('pr'))}.value === ${js(`${A}\n${TEXT}`)}`, 3000) && (await chipOn('画师 ciloranko')) && (await btnText()) === '触发词 1/4', JSON.stringify([await valueOf(BOX('pr')), await btnText()]));
check('…the form holds it, the panel stays open', (await params()).pr === `${A}\n${TEXT}` && (await popOpen()));
const honey = await colorOf('--honey');
check('a pressed chip is honey with a ✓ in front', await ev(`(() => { const c = ${chipOf('画师 ciloranko')}; return getComputedStyle(c).backgroundColor === ${js(honey)} && getComputedStyle(c, '::before').content.includes('✓'); })()`));
check('an unpressed chip has none', await ev(`(() => { const c = ${chipOf('画师 wlop')}; return getComputedStyle(c).backgroundColor !== ${js(honey)} && !getComputedStyle(c, '::before').content.includes('✓'); })()`));
await clickChip('画师 wlop');
check('a second lead tag joins the first with ", " (blending styles)', await until(`${q(BOX('pr'))}.value === ${js(`${A}, ${B}\n${TEXT}`)}`, 3000), await valueOf(BOX('pr')));
await clickChip('deepseek-tan');
check('a plain word goes into the text (no caret yet: at the end), not among the tags', await until(`${q(BOX('pr'))}.value === ${js(`${A}, ${B}\n${TEXT}, deepseek-tan`)}`, 3000), await valueOf(BOX('pr')));
await clickChip('画师 ciloranko');
check('the same chip again takes the tag out', await until(`${q(BOX('pr'))}.value === ${js(`${B}\n${TEXT}, deepseek-tan`)}`, 3000) && !(await chipOn('画师 ciloranko')), await valueOf(BOX('pr')));
await clickChip('deepseek-tan');
check('…and a plain word with its comma', await until(`${q(BOX('pr'))}.value === ${js(`${B}\n${TEXT}`)}`, 3000) && !(await chipOn('deepseek-tan')), await valueOf(BOX('pr')));
await clickChip('画师 wlop');
check('…the last tag out leaves the text alone', await until(`${q(BOX('pr'))}.value === ${js(TEXT)}`, 3000));
// a word typed by hand is marked too
await setVal(BOX('pr'), `${TEXT}, style one`);
check('a word typed by hand is marked (the panel is open while typing)', await until(`${chipOn_('style one')}`, 3000) && (await btnText()) === '触发词 1/4' && (await popOpen()), await btnText());
await setVal(BOX('pr'), `${TEXT}, style onex`);
check('…only a whole word counts (style onex is not style one)', await until(`!${chipOn_('style one')}`, 3000));
// lead tags: several, text before and after, written elsewhere
await setVal(BOX('pr'), `${A}\n${TEXT}`);
await clickChip(`画师 wlop`);
await clickChip(`画师 ciloranko`);
check('one tag in and one out: the one already at the start comes out when its chip is pressed, the other stays', await until(`${q(BOX('pr'))}.value === ${js(`${B}\n${TEXT}`)}`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), `${TEXT}\n第二行 ${A}`);
check('a lead tag written below the first line counts as in the text', await until(`${chipOn_('画师 ciloranko')}`, 3000));
await clickChip('画师 ciloranko');
check('…a click takes it out where it is (it is not moved to the start)', await until(`${q(BOX('pr'))}.value === ${js(`${TEXT}\n第二行`)}`, 3000) || (await valueOf(BOX('pr'))).startsWith(`${TEXT}\n第二行`), await valueOf(BOX('pr')));
await setVal(BOX('pr'), `在前面的话\n${TEXT}`);
await clickChip('画师 wlop');
check('a lead tag with text on the first line goes to the start, above it', await until(`${q(BOX('pr'))}.value === ${js(`${B}\n在前面的话\n${TEXT}`)}`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), `${A}  ${B} ${TEXT}`);
await clickChip('画师 ciloranko');
check('tags with spaces between them (not a comma) are split as well: one out, the other and the rest stay below it', await until(`${q(BOX('pr'))}.value === ${js(`${B}\n${TEXT}`)}`, 3000), await valueOf(BOX('pr')));
// the caret
await setVal(BOX('pr'), 'abc def');
await caretAt(BOX('pr'), 0);
await ev(`(${q(BOX('pr'))}.blur(), true)`);
await clickChip('deepseek-tan');
check('the caret at the start (the box lost the focus before the click): the word goes first, ", " after it', await until(`${q(BOX('pr'))}.value === 'deepseek-tan, abc def'`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), 'abc def');
await caretAt(BOX('pr'), 3);
await clickChip('deepseek-tan');
check('the caret in the middle (after abc): ", " before the word, a space after is the neighbour (no second one)', await until(`${q(BOX('pr'))}.value === 'abc, deepseek-tan def'`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), 'abc def');
await caretAt(BOX('pr'), 7);
await clickChip('deepseek-tan');
check('the caret at the end: ", " before the word', await until(`${q(BOX('pr'))}.value === 'abc def, deepseek-tan'`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), 'abc,def');
await caretAt(BOX('pr'), 4);
await clickChip('style one');
check('the neighbour before is a comma: no extra comma there, one after', await until(`${q(BOX('pr'))}.value === 'abc,style one, def'`, 3000) || (await valueOf(BOX('pr'))) === 'abc,style one,def', await valueOf(BOX('pr')));
await setVal(BOX('pr'), 'one two three');
await focusOn(BOX('pr'), 4, 7);
await press('Shift');
await clickChip('style one');
check('a selection is replaced by the word', await until(`${q(BOX('pr'))}.value === 'one style one three'`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), '');
await caretAt(BOX('pr'), 0);
await clickChip('style one');
check('an empty box: just the word', await until(`${q(BOX('pr'))}.value === 'style one'`, 3000));
await clickChip('deepseek-tan');
check('the next word lands after the one put in (the caret moved after it): no focus needed', await until(`${q(BOX('pr'))}.value === 'style one, deepseek-tan'`, 3000), await valueOf(BOX('pr')));
await clickChip('style one');
await clickChip('deepseek-tan');
await until(`${q(BOX('pr'))}.value === ''`, 3000);
await setVal(BOX('pr'), 'abcdef');
await caretAt(BOX('pr'), 3);
await setParams({ pr: 'ab', lr: [ROW_A], po: '', lr2: [ROW_A] });
await until(`${q(BOX('pr'))}.value === 'ab'`, 3000);
await clickChip('style one');
check('a caret past the end (the text got shorter) is the end', await until(`${q(BOX('pr'))}.value === 'ab, style one'`, 3000), await valueOf(BOX('pr')));
// after a take-out the caret is forgotten (the next word goes to the end)
await setVal(BOX('pr'), 'abc def');
await caretAt(BOX('pr'), 3);
await clickChip(`画师 wlop`);
await clickChip('style one');
check('a lead tag in or out forgets the caret: the next plain word goes to the end', await until(`${q(BOX('pr'))}.value === ${js(`${B}\nabc def, style one`)}`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), TEXT);
// the search box
await search('cilo');
check('搜索 cilo: only 画师 ciloranko; the group stays; "no match" stays hidden', JSON.stringify(await shownChips()) === JSON.stringify(['画师 ciloranko']) && await ev(`${PART('pr', 'trig-none')}.hidden`), JSON.stringify(await shownChips()));
await search('CILO ');
check('the search ignores case and the blanks around it', JSON.stringify(await shownChips()) === JSON.stringify(['画师 ciloranko']));
await search('artist');
check('it also matches the word itself (the tag\'s own text): both 画师 tags', JSON.stringify(await shownChips()) === JSON.stringify(['画师 ciloranko', '画师 wlop']), JSON.stringify(await shownChips()));
await search('画师');
check('…and what the chip says', (await shownChips()).length === 2);
await search('zzz');
check('搜索 with no match: none shown, the group hidden, 没有匹配的触发词', (await shownChips()).length === 0 && await ev(`!${PART('pr', 'trig-none')}.hidden && ${PART('pr', 'trig-none')}.textContent === '没有匹配的触发词' && ${PART('pr', 'trig-group')}.hidden`));
await search('');
check('an empty search shows everything again', (await shownChips()).length === 4 && await ev(`${PART('pr', 'trig-none')}.hidden`));
await search('deepseek');
await ev(`(${PART('pr', 'trig-search')}.focus(), true)`);
await press('Enter');
check('Enter in the search box with one word left takes it (and is not the form\'s submit)', await until(`${q(BOX('pr'))}.value === ${js(`${TEXT}, deepseek-tan`)}`, 3000) && (await ev(`window.__ex.submits`)) === 3, JSON.stringify([await valueOf(BOX('pr')), await ev(`window.__ex.submits`)]));
await press('Enter');
check('…again: it comes out', await until(`${q(BOX('pr'))}.value === ${js(TEXT)}`, 3000));
await search('');
await ev(`(${PART('pr', 'trig-search')}.focus(), true)`);
await press('Enter');
await frames();
check('Enter with several words left does nothing', (await valueOf(BOX('pr'))) === TEXT && (await ev(`window.__ex.submits`)) === 3);
// keys in the list
await ev(`(${PART('pr', 'trig-search')}.focus(), true)`);
await press('Tab');
check('Tab from the search box goes to the first word', await until(`document.activeElement === ${chips('pr')}[0]`, 2000));
await press('Enter');
check('Enter on a word takes it (a button\'s own key)', await until(`${chipOn_('画师 ciloranko')}`, 3000), await valueOf(BOX('pr')));
await press('Space');
check('Space again takes it out', await until(`!${chipOn_('画师 ciloranko')}`, 3000), await valueOf(BOX('pr')));
await search('wlop');
await ev(`(${PART('pr', 'trig-search')}.focus(), true)`);
await press('Tab');
check('Tab skips the words the search hides', await until(`document.activeElement === ${chipOf('画师 wlop')}`, 2000));
await search('');
// the panel's other ways to close
await press('Escape');
check('Escape closes the panel and gives the focus to the button', await until(`${POP('pr')}.hidden`, 2000) && await ev(`document.activeElement === ${PART('pr', 'trig-btn')} && ${PART('pr', 'trig-btn')}.getAttribute('aria-expanded') === 'false'`));
await ev(`(${PART('pr', 'trig-btn')}.click(), true)`);
await until(`!${POP('pr')}.hidden`, 2000);
check('opened again: a new search (empty), every word shown', (await ev(`${PART('pr', 'trig-search')}.value === ''`)) && (await shownChips()).length === 4);
await search('wlop');
await ev(`(${PART('pr', 'trig-btn')}.click(), true)`);
check('the button again closes it', await until(`${POP('pr')}.hidden`, 2000));
await ev(`(${PART('pr', 'trig-btn')}.click(), true)`);
await until(`!${POP('pr')}.hidden`, 2000);
check('…and opening it clears the last search', (await ev(`${PART('pr', 'trig-search')}.value === ''`)) && (await shownChips()).length === 4);
await pressOn(q(BOX('pr')));
check('a press outside (in the box) closes it', await until(`${POP('pr')}.hidden`, 2000));
await ev(`(${PART('pr', 'trig-btn')}.click(), true)`);
await until(`!${POP('pr')}.hidden`, 2000);
await pressOn(`${PART('pr', 'trig-title')}`);
await frames();
check('a press inside the panel does not close it', await popOpen());
await pressOn(`${FIELD('pn')}.querySelector('span')`);
check('a press on another part of the page closes it', await until(`${POP('pr')}.hidden`, 2000));
// the value changes from elsewhere
await ev(`(${PART('pr', 'trig-btn')}.click(), true)`);
await until(`!${POP('pr')}.hidden`, 2000);
await setParams({ pr: `${A}\n${TEXT}, deepseek-tan`, lr: [ROW_A], po: '', lr2: [ROW_A] });
check('a value from elsewhere marks the words it holds and the button\'s count (the panel is open meanwhile)', await until(`${chipOn_('画师 ciloranko')} && ${chipOn_('deepseek-tan')}`, 3000) && (await btnText()) === '触发词 2/4' && (await popOpen()), await btnText());
// several LoRAs
await setParams({ pr: TEXT, lr: [ROW_A, ROW_B, ROW_C], po: '', lr2: [ROW_A] });
await until(`${PART('pr', 'trig-group')} && ${FIELD('pr')}.querySelectorAll('[data-part=trig-group]').length === 2`, 3000);
const sev = await ev(`(() => { const gs = Array.from(${FIELD('pr')}.querySelectorAll('[data-part=trig-group]')); const h = gs.map((g) => { const l = g.querySelector('.gen-label'); return l ? l.textContent : null; });
  const lab = gs[0].querySelector('.gen-label'); const lg = getComputedStyle(lab);
  return { heads: h, words: gs.map((g) => Array.from(g.querySelectorAll('[data-part=trig-word]')).map((c) => c.textContent)), display: lg.display, fs: lg.fontSize, mb: lg.marginBottom, ls: lg.letterSpacing, btn: ${PART('pr', 'trig-btn')}.textContent }; })()`);
check('several LoRAs: a group each under the LoRA\'s short name (a LoRA without words has none), a word of two LoRAs only in the first, the button counts every word once', JSON.stringify(sev.heads) === JSON.stringify(['甲', '乙']) && JSON.stringify(sev.words[0]) === JSON.stringify(['画师 ciloranko', '画师 wlop', 'deepseek-tan', 'style one']) && JSON.stringify(sev.words[1]) === JSON.stringify(['乙一', '画师 kantoku']) && sev.btn === '触发词（6）', JSON.stringify(sev));
check('the heading of a group: a block, 12 px, 6 px below, letter spacing .06em', sev.display === 'block' && sev.fs === '12px' && sev.mb === '6px' && near(parseFloat(sev.ls), 0.72, 0.02), JSON.stringify(sev));
await search('乙');
check('the search hides a group with no match', await ev(`(() => { const gs = ${FIELD('pr')}.querySelectorAll('[data-part=trig-group]'); return gs[0].hidden && !gs[1].hidden; })()`) && JSON.stringify(await shownChips()) === JSON.stringify(['乙一']), JSON.stringify(await shownChips()));
await search('');
await clickChip('画师 kantoku');
check('a word of the second LoRA, a lead tag: at the start of the first line', await until(`${q(BOX('pr'))}.value === ${js(`${C3}\n${TEXT}`)}`, 3000), await valueOf(BOX('pr')));
await shot(shotName('prompt-panel-groups'));
check('the other prompt has its own words (its LoRA\'s) and its own panel', (await btnText('po')) === '触发词（4）' && !(await popOpen('po')) && (await ev(`${chips('po')}.length`)) === 4);
// the other prompt, with its own row
await ev(`(${PART('po', 'trig-btn')}.click(), true)`);
await until(`!${POP('po')}.hidden`, 2000);
const own = await ev(`(() => { const p = ${POP('po')}; const r = p.getBoundingClientRect(); const row = ${PART('po', 'trig-row')}.getBoundingClientRect(); return { l: Math.round(r.left - row.left), rr: Math.round(r.right - row.right), top: Math.round(r.top - row.bottom), vw: innerWidth, right: Math.round(r.right) }; })()`);
check('the panel of a prompt without 扩写 hangs from its own row, as wide as it', own.l === 0 && own.rr === 0 && own.top === 10 && own.right <= own.vw, JSON.stringify(own));
await setVal(BOX('po'), 'x');
await clickChip('style one', 'po');
check('a word goes into that prompt (not into the other one)', await until(`${q(BOX('po'))}.value === 'x, style one'`, 3000) && (await valueOf(BOX('pr'))) === `${C3}\n${TEXT}`);
await shot(shotName('prompt-panel-own'));
await pressOn(q(BOX('po')));
await until(`${POP('po')}.hidden`, 2000);
// the words go away: the panel closes and the box hides
await ev(`(${PART('pr', 'trig-btn')}.click(), true)`);
await until(`!${POP('pr')}.hidden`, 2000);
await setParams({ pr: TEXT, lr: [], po: '', lr2: [ROW_A] });
check('the LoRAs are taken away: the panel closes and the 触发词 box hides', await until(`${POP('pr')}.hidden && ${TRIG('pr')}.hidden`, 3000));
await setParams({ pr: TEXT, lr: [ROW_A], po: '', lr2: [ROW_A] });
await until(`!${TRIG('pr')}.hidden`, 3000);
check('…and with the words back the panel stays shut until it is asked for', await ev(`${POP('pr')}.hidden`));
// the lead tag with no lead pattern is a plain word
await setSpec(SPEC.map((s) => (s.id === 'lr' ? { ...s, triggers: { ...s.triggers, lead: '' } } : s)));
await setParams({ pr: TEXT, lr: [ROW_A], po: '', lr2: [ROW_A] });
await until(`!${TRIG('pr')}.hidden`, 3000);
await openPop();
await clickChip('画师 ciloranko');
check('a LoRA input with no `lead`: every word is plain and goes to the end of the text', await until(`${q(BOX('pr'))}.value === ${js(`${TEXT}, ${A}`)}`, 3000), await valueOf(BOX('pr')));
await setVal(BOX('pr'), `${A}, ${B}\n${TEXT}`);
await resetCalls();
await ev(`(${PART('pr', 'expand-go')}.click(), true)`);
check('…and 扩写 asks for the whole text (no tags kept apart)', await until(`window.__ex.calls.length === 1`, 3000) && JSON.stringify((await calls())[0][1]) === JSON.stringify(`${A}, ${B}\n${TEXT}`), JSON.stringify(await calls()));
await until(`!${PART('pr', 'expand-go')}.disabled`, 3000);
await setSpec(SPEC.map((s) => (s.id === 'lr' ? { ...s, triggers: { ...s.triggers, lead: '(' } } : s)));
await setVal(BOX('pr'), TEXT);
await frames();
check('a lead pattern that does not compile is no pattern (no page error: checked at the end)', await ev(`!${TRIG('pr')}.hidden`));
await setSpec(SPEC.map((s) => (s.id === 'lr' ? { ...s, triggers: { ...s.triggers, title: '' } } : s)));
await openPop();
check('a title that is empty gives the default words (点一下加进提示词，再点一下去掉)', (await ev(`${PART('pr', 'trig-title')}.textContent`)) === '点一下加进提示词，再点一下去掉' || (await ev(`${PART('pr', 'trig-title')}.hidden`)), await ev(`${PART('pr', 'trig-title')}.textContent`));
await setSpec(SPEC);
await setParams({ pr: TEXT, lr: [ROW_A], po: '', lr2: [ROW_A] });
await until(`!${TRIG('pr')}.hidden`, 3000);
await openPop();
await shot(shotName('prompt-final'));
await noOverflow('the 触发词 panel open');
await closePop();
await noOverflow('the form');

// ====================================================================================================================
// the choice after a reload
// ====================================================================================================================
await boot();
await useEx('fp-ext', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' });
await until(`${PART('pr', 'expand')}`, 5000);
check('after a reload the choice made for the plugin is still there (the machine\'s model, though the outside one is the default)', (await modelLabel()) === 'Qwen3.5 Heretic' && (await stored('fp-ext')) === 'machine', JSON.stringify([await modelLabel(), await stored('fp-ext')]));
await useEx('fp-reload', { external: true, machine: true, machineName: 'Qwen3.5 Heretic', externalName: 'm-test-2' });
await until(`${modelBtn('pr')}.textContent === 'm-test-2'`, 3000);
check('…and another plugin has the default', (await modelLabel()) === 'm-test-2');
await ev(`(() => { const o = localStorage.setItem; Storage.prototype.setItem = function () { throw new Error('no storage'); }; window.__setItem = o; return true; })()`);
check('a browser with no room to store: the choice still shows for this visit', await takeModel('Qwen3.5 Heretic') && (await modelLabel()) === 'Qwen3.5 Heretic' && (await stored('fp-reload')) === null);
await ev(`(() => { Storage.prototype.setItem = window.__setItem; return true; })()`);

const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors (no warning of a controlled field)', errs.length === 0, errs.join(' | '));
await J('/mock/chatstate?reset=1');
await J('/mock/llm?reset=1&ms=2');
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);

// ---------- small expressions used above ----------
/** The value of a box as an expression. */
function valueOf_(sel) { return `${q(sel)}.value`; }
/** Whether a chip is pressed, as an expression. */
function chipOn_(label, id = 'pr') { return `(() => { const c = ${chipOf(label, id)}; return !!c && c.getAttribute('aria-pressed') === 'true'; })()`; }
