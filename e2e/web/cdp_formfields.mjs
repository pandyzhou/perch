// The form of a plugin's page (web/src/pages/create/form): the four input types that moved over after `number` and `toggle`:
// text, textarea, select and note. They are put into the chat plugin's spec in the page's store (the way cdp_chatextras.mjs does it) and
// drawn by the chat page's 参数 panel, which is the only place a PageForm is on screen today.
// The parts of count, seed, size and loras are checked in cdp_formparts.mjs.
// What this cannot reach, and what covers it instead:
//   - a select whose list is read from the machine (`options: {list: ...}`, `follow`, `exclude`, `match`, `names`, `before_machine`,
//     `available`): the chat page has no machine list; web/src/lib/page/fields.test.ts and e2e/web/cdp_pagecore.mjs (old and new
//     compared over seeded specs, in a browser) cover the options and the value it holds
//   - the `required` / `pattern` check (validateInput): the chat page does not call it; the same two checks
//   - a text area inside the plugin page's own form (`inForm`: proportional font, a taller prompt) and Ctrl+Enter that submits
//     (`onSubmit`): the chat page passes neither; the speech page's check (a later batch) does
//   - the 扩写 row and the 触发词 box, which are not moved: here only that nothing of them is drawn
// usage: MOCK_CHAT=1 node web/cdp_formfields.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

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

const js = (s) => JSON.stringify(s);
const CG = 'window.__cg.store.getState()';
const CTL = `window.__cg.chat.controller('llama-chat')`;
const ST = `${CTL}.store.getState()`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const J = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const conv = (id) => J(`/api/chat/conversations/${id}`);
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
/** React tracks the value of a field: it is set through the native setter, and an `input` event tells the page. */
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const PAGE = '[data-part=page][data-plugin=llama-chat]';
const MAIN = `${PAGE} [data-part=main]`;
const listOpen = () => ev(`${q(MAIN)}.classList.contains('list-open')`);
const openDrawer = async () => { if (phone && !(await listOpen())) { await click('[data-act=list]'); await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`); await until(`${q('[data-part=list]')}.getBoundingClientRect().left >= -1`); } };
const rowOf = (title) => `(${qa('[data-part=item]')}.find((r) => r.querySelector('[data-part=item-title]') && r.querySelector('[data-part=item-title]').textContent === ${js(title)}))`;
async function openConv(title) {
  await openDrawer();
  const ok = await ev(`(() => { const r = ${rowOf(title)}; if (!r) return false; r.click(); return true; })()`);
  await until(`(${q('[data-part=title]')} || {}).textContent === ${js(title)} && ${ST}.conv && ${ST}.conv.title === ${js(title)}`, 6000);
  return ok;
}
const newConv = async () => { await openDrawer(); await click('[data-act=new]'); await until(`${ST}.convId === ''`, 4000); };
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
/** The header's 参数 button: a row on a desktop, the ⋯ menu on a phone (a menu closes on a scroll: open it again until the entry is taken). */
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
const PATCHES = `window.__reqs.filter((r) => r[1] === 'PATCH' && /\\/api\\/chat\\/conversations\\//.test(r[0]))`;

// ---------- keys and the mouse, as a user has them ----------
const KEYS = { Enter: [13, 'Enter'], Escape: [27, 'Escape'], ArrowDown: [40, 'ArrowDown'], ArrowUp: [38, 'ArrowUp'], Tab: [9, 'Tab'] };
async function press(k, modifiers = 0) {
  const [vk, code] = KEYS[k];
  const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
/** Type text as keys, one key at a time (each is a keydown with its text): what a person typing does to a controlled field. */
async function typeKeys(text) {
  for (const ch of text) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
  }
}
/** Put the focus on a field and wait until it has it (keys sent before that go nowhere). */
async function focusOn(sel, from, to = from) {
  await ev(`(() => { const e = ${q(sel)}; e.focus(); if (e.setSelectionRange) e.setSelectionRange(${from}, ${to}); return true; })()`);
  return until(`document.activeElement === ${q(sel)}`, 3000);
}
const valueOf = (sel) => ev(`${q(sel)}.value`);

// ---------- the dropdown ----------
const BTN = (id) => `[data-input=${id}]`;
const expanded = (id) => ev(`${q(BTN(id))}.getAttribute('aria-expanded') === 'true'`);
const wrapOf = (id) => `${q(BTN(id))}.closest('[data-part=select]')`;
const labelOf = (id) => ev(`${q(BTN(id))}.textContent`);
/** Open it with a click and wait for the list. */
async function openList(id) {
  if (!(await expanded(id))) await click(BTN(id));
  return until(`${wrapOf(id)}.querySelector('[data-part=select-list]')`, 3000);
}
/** The entries of the open list: [label, description] (a ✓ in front of the chosen one is not part of the label). */
const entries = (id) => ev(`Array.from(${wrapOf(id)}.querySelectorAll('[data-part=select-list] li')).map((li) => { const s = li.querySelector('small'); const d = s ? s.textContent : ''; return [li.textContent.replace(/^✓ /, '').slice(0, li.textContent.replace(/^✓ /, '').length - d.length), d, li.getAttribute('aria-selected') === 'true']; })`);
async function closeList(id) {
  if (await expanded(id)) await click(BTN(id));
  return until(`!${wrapOf(id)}.querySelector('[data-part=select-list]')`, 3000);
}
/** The entries of the list, then closed again. */
async function listOf(id) {
  await openList(id);
  const r = await entries(id);
  await closeList(id);
  return r;
}
/** Take an entry with the mouse: open with a click, then (the list is drawn after the click) press on the entry. */
async function pick(id, label) {
  await openList(id);
  const at = await ev(`(() => { const li = Array.from(${wrapOf(id)}.querySelectorAll('[data-part=select-list] li')).find((x) => x.textContent.replace(/^✓ /, '').startsWith(${js(label)}));
    if (!li) return null; li.scrollIntoView({ block: 'nearest' }); const r = li.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 12) }; })()`);
  if (!at) return false;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  return until(`!${wrapOf(id)}.querySelector('[data-part=select-list]')`, 3000);
}

// ---------- the spec in the page's store ----------
/** Put these inputs (and the mode's defaults, groups) into the chat plugin's spec; the open panel draws them. */
async function setSpec(inputs, { defaults = {}, groups = {}, reset = { label: '回到默认' } } = {}) {
  await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s,
    modes: [{ id: 'chat', hint: '', defaults: ${js(defaults)}, override: {} }], groups: ${js(groups)}, advanced_label: '更多设置',
    inputs: ${js(inputs)}, reset: ${js(reset)} } }); return true; })()`);
  await until(`${q('[data-part=drawer] [data-part=form]')}`, 3000);
}
const params = () => ev(`(${ST}.conv ? ${ST}.conv.params : ${ST}.newParams) || {}`);
/** The block of an input as the page has it (what `hidden` is on). */
const BLOCK = {
  text: (id) => `${q(`[data-input=${id}]`)}.closest('label')`,
  textarea: (id) => `${q(`[data-input=${id}]`)}.closest('.gen-textfield')`,
  select: (id) => `${q(`[data-input=${id}]`)}.closest('[data-part=select-field]')`,
  toggle: (id) => `${q(`[data-input=${id}]`)}.closest('label')`,
};
const rect = (e) => `(() => { const r = ${e}.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; })()`;

// ---------- start ----------
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.__keys = []; document.addEventListener('keydown', (e) => { window.__keys.push([e.key, e.ctrlKey, e.metaKey, e.defaultPrevented, e.target && e.target.dataset ? e.target.dataset.input || '' : '']); });`,
});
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

// ====================================================================================================================
// text
// ====================================================================================================================
await setSpec([
  { id: 't1', type: 'text', label: '名字', placeholder: '写个名字', maxlength: 5, help: '最多五个字', default: '小明' },
  { id: 't2', type: 'text', label: '没有默认的' },
  { id: 't3', type: 'text', label: '模式的默认' },
], { defaults: { t3: '来自模式' } });
const tx = await ev(`(() => { const i = ${q('[data-input=t1]')}; const l = i.closest('label'); const h = l.querySelector('small');
  return { label: l.firstChild.textContent, type: i.type, ph: i.placeholder, max: i.getAttribute('maxlength'), help: h && h.textContent, helpBelow: !!h && h.getBoundingClientRect().top >= i.getBoundingClientRect().bottom - 1,
    v1: i.value, v2: ${q('[data-input=t2]')}.value, v3: ${q('[data-input=t3]')}.value, ph2: ${q('[data-input=t2]')}.hasAttribute('placeholder'), max2: ${q('[data-input=t2]')}.hasAttribute('maxlength'), help2: !!${q('[data-input=t2]')}.closest('label').querySelector('small'),
    cap: getComputedStyle(l).textTransform, inCap: getComputedStyle(i).textTransform, bw: getComputedStyle(i).borderTopWidth }; })()`);
check('text: the label\'s words, then a one-line field with its placeholder, maxlength and the help below it', tx.label === '名字' && tx.type === 'text' && tx.ph === '写个名字' && tx.max === '5' && tx.help === '最多五个字' && tx.helpBelow && tx.cap === 'uppercase' && tx.inCap === 'none' && tx.bw === '4px', JSON.stringify(tx));
check('text: no placeholder, no maxlength and no help line when the spec has none', !tx.ph2 && !tx.max2 && !tx.help2, JSON.stringify(tx));
check('text: the input\'s default, none (empty), and the mode\'s default', tx.v1 === '小明' && tx.v2 === '' && tx.v3 === '来自模式', JSON.stringify(tx));
await focusOn('[data-input=t1]', 0, 2);
await typeKeys('abcdefgh');
check('text: typing past maxlength (5) stops at five characters, and the form holds them', await until(`${q('[data-input=t1]')}.value === 'abcde'`, 3000) && (await params()).t1 === 'abcde', JSON.stringify([await valueOf('[data-input=t1]'), await params()]));
// keys typed into the middle of a field: the caret stays where it was and no key is lost (the page draws again at every key)
await setVal('[data-input=t2]', 'ac');
await focusOn('[data-input=t2]', 1);
await typeKeys('XYZ');
check('text: keys typed in the middle go in at the caret and none is lost (aXYZc)', await until(`${q('[data-input=t2]')}.value === 'aXYZc'`, 3000) && await ev(`${q('[data-input=t2]')}.selectionStart === 4`) && (await params()).t2 === 'aXYZc', JSON.stringify([await valueOf('[data-input=t2]'), await params()]));
await ev(`(${q('[data-input=t2]')}.blur(), true)`);

// ====================================================================================================================
// textarea
// ====================================================================================================================
await newConv();
await setSpec([
  { id: 'p1', type: 'textarea', label: '提示词', prompt: true, rows: 5, placeholder: '写点什么', maxlength: 12, help: '一句话就够', default: '一只猫', expand: { label: '扩写' } },
  { id: 'p2', type: 'textarea', label: '备注' },
  { id: 'p3', type: 'textarea', label: '模式的默认', rows: '2' },
  { id: 'l1', type: 'hologram', label: '参考图' },
], { defaults: { p3: '来自模式\n第二行' } });
const ta = await ev(`(() => { const t = ${q('[data-input=p1]')}; const w = t.closest('.gen-textfield'); const l = t.closest('label'); const h = l.querySelector('small'); const t2 = ${q('[data-input=p2]')};
  return { tag: t.tagName, wrapKids: w.children.length, lab: l.parentElement === w, words: l.querySelector('span') && l.querySelector('span').textContent, firstIsSpan: l.firstElementChild.tagName === 'SPAN',
    rows: t.rows, spell: t.spellcheck, max: t.getAttribute('maxlength'), ph: t.placeholder, help: h && h.textContent, helpBelow: !!h && h.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 1,
    v1: t.value, v2: t2.value, v3: ${q('[data-input=p3]')}.value, rows2: t2.rows, rows3: ${q('[data-input=p3]')}.rows, spell2: t2.spellcheck, resize: getComputedStyle(t).resize, family: getComputedStyle(t).fontFamily.slice(0, 20),
    expand: ${qa('.gen-expand, [data-part=expand]')}.length, pending: ${qa('[data-part=input-pending]')}.map((x) => x.dataset.input).join(), triggers: ${qa('.gen-triggers, [data-part=triggers]')}.length }; })()`);
check('textarea: div.gen-textfield > label > the words in a span, the box and the help line (and, for a prompt, the hidden row of its 触发词: cdp_formprompt.mjs)', ta.tag === 'TEXTAREA' && ta.wrapKids === 2 && ta.lab && ta.words === '提示词' && ta.firstIsSpan && ta.help === '一句话就够' && ta.helpBelow, JSON.stringify(ta));
check('textarea: rows (5, 3 without one, "2" as a string), spellcheck off, placeholder and maxlength', ta.rows === 5 && ta.rows2 === 3 && ta.rows3 === 2 && ta.spell === false && ta.spell2 === false && ta.ph === '写点什么' && ta.max === '12', JSON.stringify(ta));
check('textarea: the input\'s default, none, and the mode\'s default with its line break', ta.v1 === '一只猫' && ta.v2 === '' && ta.v3 === '来自模式\n第二行', JSON.stringify(ta));
check('textarea: it can be resized up and down (the reset took that away)', ta.resize === 'vertical', JSON.stringify(ta));
check('textarea: no 扩写 row (the page has no `expand`) and no 触发词 box shown (no words) (and a made-up type says it has not moved)', ta.expand === 0 && ta.triggers === 0 && ta.pending === 'l1', JSON.stringify(ta));
const heights = await ev(`(() => { const h = (id) => document.querySelector('[data-input=' + id + ']').getBoundingClientRect().height; return [h('p1'), h('p2'), h('p3')]; })()`);
check('textarea: the box is taller with more rows (5 > 3 > 2)', heights[0] > heights[1] && heights[1] > heights[2], JSON.stringify(heights));
await focusOn('[data-input=p1]', 0, 3);
await typeKeys('abcdefghijklmnop');
check('textarea: typing past maxlength (12) stops there', await until(`${q('[data-input=p1]')}.value === 'abcdefghijkl'`, 3000) && (await params()).p1 === 'abcdefghijkl', JSON.stringify([await valueOf('[data-input=p1]'), await params()]));
// a line break and the middle of the text
await setVal('[data-input=p2]', 'ab\ncd');
await focusOn('[data-input=p2]', 3);
await typeKeys('123');
check('textarea: keys in the middle of a line go in at the caret, none lost (ab\\n123cd), the form holds it', await until(`${q('[data-input=p2]')}.value === 'ab\\n123cd'`, 3000) && await ev(`${q('[data-input=p2]')}.selectionStart === 6`) && (await params()).p2 === 'ab\n123cd', JSON.stringify([await valueOf('[data-input=p2]'), await params()]));
// Ctrl+Enter in a prompt: the page gives the form no onSubmit, so nothing is sent; the key is taken (no line break)
await focusOn('[data-input=p1]', 12);
const reqsBefore = await ev(`window.__reqs.length`);
await ev(`(window.__keys.length = 0, true)`);
await press('Enter', 2);
await until(`window.__keys.some((k) => k[0] === 'Enter')`, 3000);
const ce = await ev(`window.__keys.filter((k) => k[0] === 'Enter').map((k) => ({ ctrl: k[1], prevented: k[3], target: k[4] }))`);
check('textarea: Ctrl+Enter in a prompt is taken (no line break) and, with no onSubmit, sends nothing', ce.length === 1 && ce[0].ctrl && ce[0].prevented === true && ce[0].target === 'p1' && (await valueOf('[data-input=p1]')) === 'abcdefghijkl' && (await ev(`window.__reqs.slice(${reqsBefore}).filter((r) => r[1] !== 'GET').length`)) === 0, JSON.stringify([ce, await valueOf('[data-input=p1]')]));
await ev(`(window.__keys.length = 0, true)`);
await focusOn('[data-input=p2]', 0);
await press('Enter', 2);
await until(`window.__keys.some((k) => k[0] === 'Enter')`, 3000);
check('textarea: Ctrl+Enter in a box that is no prompt is left to the browser', await ev(`window.__keys.filter((k) => k[0] === 'Enter').every((k) => k[3] === false)`));
await ev(`(${q('[data-input=p2]')}.blur(), true)`);
await shot(shotName('textarea'));
await noOverflow('text and textarea');

// ====================================================================================================================
// note
// ====================================================================================================================
await newConv();
await setSpec([
  { id: 'a', type: 'toggle', label: '开着' },
  { id: 'n1', type: 'note', text: '这是一行说明，不是输入', label: '不会用到的标签' },
  { id: 'n2', type: 'note', label: '只有标签的说明' },
  { id: 'n3', type: 'note', text: '只在甲开着时看得到', when: { a: true } },
  { id: 't1', type: 'text', label: '一', group: 'g' },
  { id: 'n4', type: 'note', text: '跨整行的说明', group: 'g' },
  { id: 't2', type: 'text', label: '二', group: 'g' },
], { groups: { g: { columns: 2 } } });
const nt = await ev(`(() => { const n = ${qa('p.gen-adv-note')}; return { texts: n.map((x) => x.textContent), hidden: n.map((x) => x.hidden), dataInput: n.map((x) => x.hasAttribute('data-input')), cs: getComputedStyle(n[0]).fontSize, mb: getComputedStyle(n[0]).marginBottom, mt: getComputedStyle(n[0]).marginTop, color: getComputedStyle(n[0]).color }; })()`);
check('note: the paragraph is the spec\'s text, else its label; nothing to type into', nt.texts.slice(0, 2).join('|') === '这是一行说明，不是输入|只有标签的说明' && nt.dataInput.every((x) => !x) && nt.cs === '12px' && nt.mb === '16px' && nt.mt === '-4px', JSON.stringify(nt));
check('note: `when` hides it (甲 is off)', nt.hidden.join() === 'false,false,true,false', JSON.stringify(nt.hidden));
await click('[data-input=a]');
check('note: it shows when its `when` holds (甲 on)', await until(`!${qa('p.gen-adv-note')}[2].hidden`, 3000));
check('note: a note stores nothing', await ev(`!('n1' in (${ST}.newParams || {})) || (${ST}.newParams || {}).n1 === undefined`));
const row = await ev(`(() => { const g = ${q('[data-group=g]')}; const k = Array.from(g.children); const r = k.map((x) => x.getBoundingClientRect()); return { n: k.length, firstRowTop: r[0].top, noteLeft: r[1].left, noteW: r[1].width, gridW: g.getBoundingClientRect().width, secondTop: r[2].top, firstTop: r[0].top }; })()`);
check('note: in a group grid the note is on a row of its own across both columns, the inputs around it', row.n === 3 && row.noteW >= row.gridW - 2 && row.secondTop > row.firstTop, JSON.stringify(row));

// ====================================================================================================================
// select
// ====================================================================================================================
await newConv();
await setSpec([
  { id: 's1', type: 'select', label: '挑一个', options: ['x', 'y', 'z'], default: 'y', help: '选了就记住' },
  { id: 's2', type: 'select', label: '带说明', options: [{ value: 'a', label: '甲', help: '甲的说明' }, { value: 'b', label: '乙' }, { value: 'c', label: '丙', help: '丙的说明' }], default: 'b', mark_default: false },
  { id: 's3', type: 'select', label: '以前选过的', options: ['p', 'q'] },
  { id: 's4', type: 'select', label: '不留旧值', options: ['p', 'q'], keep_unknown: false },
  { id: 's5', type: 'select', label: '跟着部署', options: ['m', 'n'], follow: '${NO_SUCH_ENV}' },
  { id: 's7', type: 'select', label: '跟着部署且标默认', options: ['m', 'n'], follow: '${NO_SUCH_ENV}', mark_default: true, default: 'n' },
  { id: 's6', type: 'select', label: '没有默认', options: ['u', 'v'] },
]);
await ev(`(() => { const c = ${CTL}; c.store.setState({ newParams: { s3: 'old', s4: 'old' } }); return true; })()`);
await until(`${q('[data-input=s3]')}.textContent.includes('之前选的')`, 3000);
const sel = await ev(`(() => { const b = ${q('[data-input=s1]')}; const f = ${BLOCK.select('s1')}; const h = f.querySelector('small');
  return { tag: b.tagName, label: f.firstChild.textContent, btn: b.textContent, help: h && h.textContent, helpBelow: !!h && h.getBoundingClientRect().top >= b.getBoundingClientRect().bottom - 1, natives: ${qa('[data-part=drawer] select')}.length,
    b2: ${q('[data-input=s2]')}.textContent, b3: ${q('[data-input=s3]')}.textContent, b4: ${q('[data-input=s4]')}.textContent, b5: ${q('[data-input=s5]')}.textContent, b6: ${q('[data-input=s6]')}.textContent,
    help2: !!${BLOCK.select('s2')}.querySelector('small'), cap: getComputedStyle(f).textTransform, btnCap: getComputedStyle(b).textTransform }; })()`);
check('select: the label\'s words, the themed dropdown (its button has data-input) and the help below it; no native select', sel.tag === 'BUTTON' && sel.label === '挑一个' && sel.help === '选了就记住' && sel.helpBelow && sel.natives === 0 && !sel.help2 && sel.cap === 'uppercase' && sel.btnCap === 'none', JSON.stringify(sel));
check('select: the default shows (the input\'s: y（默认）), 「mark_default: false」 leaves the mark out (乙), the first entry shows when there is no default (u)', sel.btn === 'y（默认）' && sel.b2 === '乙' && sel.b6 === 'u', JSON.stringify(sel));
check('select: a saved value the list does not have shows as 「（之前选的）」; with keep_unknown: false the first entry shows instead', sel.b3 === 'old（之前选的）' && sel.b4 === 'p', JSON.stringify(sel));
check('select: 「follow」 with a name the deployment does not give has its entry 「跟随部署设置」 and keeps the value \'\' (the first entry\'s text)', sel.b5 === '跟随部署设置', JSON.stringify(sel));
const l1 = await listOf('s1');
check('select: the list has the static options with 「（默认）」 on the default, the chosen one ticked', JSON.stringify(l1) === JSON.stringify([['x', '', false], ['y（默认）', '', true], ['z', '', false]]), JSON.stringify(l1));
const l2 = await listOf('s2');
check('select: an option\'s help is the description under it in the list (and none where it has none)', JSON.stringify(l2) === JSON.stringify([['甲', '甲的说明', false], ['乙', '', true], ['丙', '丙的说明', false]]), JSON.stringify(l2));
const l3 = await listOf('s3');
check('select: the saved value that is not offered is the first entry, marked, with its description', JSON.stringify(l3) === JSON.stringify([['old（之前选的）', '不在这个列表里，换成别的以后不再显示', true], ['p', '', false], ['q', '', false]]), JSON.stringify(l3));
const l4 = await listOf('s4');
check('select: with keep_unknown: false that value is not in the list', JSON.stringify(l4.map((x) => x[0])) === JSON.stringify(['p', 'q']), JSON.stringify(l4));
const l5 = await listOf('s5');
check('select: the follow entry is first and chosen, the others follow', l5.map((x) => x[0]).join() === '跟随部署设置,m,n' && l5[0][2] === true, JSON.stringify(l5));
const l7 = await listOf('s7');
check('select: `mark_default: true` marks the default of a select that follows the deployment', l7.map((x) => x[0]).join() === '跟随部署设置,m,n（默认）' && l7[2][2] === true, JSON.stringify(l7));
// the mouse: a click opens, the entry is taken by a press on it
check('select: a click opens the list, a press on an entry takes it and closes the list', await pick('s1', 'z') && (await labelOf('s1')) === 'z' && (await params()).s1 === 'z' && !(await expanded('s1')), JSON.stringify([await labelOf('s1'), await params()]));
check('select: a value that is the default gets no 「（默认）」 once another is taken; the list marks the taken one', JSON.stringify((await listOf('s1')).map((x) => [x[0], x[2]])) === JSON.stringify([['x', false], ['y（默认）', false], ['z', true]]));
// the stored value leaves the list after another entry is taken
check('select: taking another entry replaces a value that was not offered (a stored 「old」)', await pick('s3', 'q') && (await labelOf('s3')) === 'q' && (await params()).s3 === 'q', JSON.stringify([await labelOf('s3'), await params()]));
check('select: and then the old value is no longer in the list', JSON.stringify((await listOf('s3')).map((x) => x[0])) === JSON.stringify(['p', 'q']));
// keys
await focusOn('[data-input=s2]', 0);
await press('ArrowDown');
check('select: ArrowDown on the button opens the list with the chosen entry highlighted', await until(`${wrapOf('s2')}.querySelector('[data-part=select-list]')`, 3000) && (await ev(`(${wrapOf('s2')}.querySelector('li[data-active=true]') || {}).textContent`)).includes('乙'));
await press('ArrowDown');
check('select: ArrowDown moves the highlight (丙)', await until(`(${wrapOf('s2')}.querySelector('li[data-active=true]') || {}).textContent.includes('丙')`, 3000));
await press('Enter');
check('select: Enter takes the highlighted entry and closes the list, the focus stays on the button', await until(`!${wrapOf('s2')}.querySelector('[data-part=select-list]') && ${q('[data-input=s2]')}.textContent === '丙'`, 3000) && (await params()).s2 === 'c' && await ev(`document.activeElement === ${q('[data-input=s2]')}`), JSON.stringify([await labelOf('s2'), await params()]));
await press('ArrowDown');
await until(`${wrapOf('s2')}.querySelector('[data-part=select-list]')`, 3000);
await press('ArrowUp');
await press('Escape');
check('select: Escape closes the list (not the panel) and takes nothing (丙 stays)', await until(`!${wrapOf('s2')}.querySelector('[data-part=select-list]')`, 3000) && (await labelOf('s2')) === '丙' && (await params()).s2 === 'c' && await panelOpen());
await ev(`(${q('[data-input=s2]')}.blur(), true)`);
await openList('s6');
await shot(shotName('select-open'));
await noOverflow('a select with its list open');
await closeList('s6');

// ====================================================================================================================
// when, groups, the advanced section, 恢复默认
// ====================================================================================================================
await newConv();
await setSpec([
  { id: 'w', type: 'toggle', label: '开关' },
  { id: 'tw', type: 'text', label: '文字（开关开着才有）', when: { w: true }, default: '默认字' },
  { id: 'aw', type: 'textarea', label: '文本框（开关开着才有）', when: { w: true } },
  { id: 'sw', type: 'select', label: '选择（开关关着才有）', options: ['x', 'y'], when: { w: [false] } },
  { id: 'g1', type: 'text', label: '组里的文字', group: 'grid', default: 'g1' },
  { id: 'g2', type: 'select', label: '组里的选择', group: 'grid', options: ['x', 'y'], default: 'y' },
  { id: 'g3', type: 'textarea', label: '组里的文本框', group: 'grid', default: 'g3', rows: 2 },
  { id: 'v1', type: 'text', label: '高级里的文字', section: 'advanced', default: 'v1' },
  { id: 'v2', type: 'select', label: '高级里的选择', section: 'advanced', options: ['x', 'y'], default: 'x' },
  { id: 'v3', type: 'textarea', label: '高级里的文本框', section: 'advanced', default: 'v3' },
  { id: 'v4', type: 'note', text: '高级里的说明', section: 'advanced' },
], { groups: { grid: { columns: 2 } }, defaults: {} });
const vis = () => ev(`(() => { const h = (e) => !!e.closest('[hidden]'); return { tw: h(${q('[data-input=tw]')}), aw: h(${q('[data-input=aw]')}), sw: h(${q('[data-input=sw]')}) }; })()`);
const v0 = await vis();
check('when: the text, the text box and the select are in the page, hidden or shown as their `when` says (开关 off)', v0.tw && v0.aw && !v0.sw, JSON.stringify(v0));
await click('[data-input=w]');
check('when: turning 开关 on swaps them', await until(`!${BLOCK.text('tw')}.hidden && !${BLOCK.textarea('aw')}.hidden && ${BLOCK.select('sw')}.hidden`, 3000));
check('when: a hidden input keeps its value (the default of the text)', (await params()).tw === '默认字' && (await valueOf('[data-input=tw]')) === '默认字');
await click('[data-input=w]');
check('when: and turning it off again hides them, the select shows', await until(`${BLOCK.text('tw')}.hidden && ${BLOCK.textarea('aw')}.hidden && !${BLOCK.select('sw')}.hidden`, 3000));
const gr = await ev(`(() => { const g = ${q('[data-group=grid]')}; const cs = getComputedStyle(g); const k = Array.from(g.children).map((x) => x.getBoundingClientRect()); const m = Array.from(g.children).map((x) => getComputedStyle(x).marginBottom);
  const under = Array.from(g.children).map((x, i) => { const n = x.querySelector('[data-input]'); const b = n.tagName === 'TEXTAREA' ? n.closest('label') : n; return Math.round(x.getBoundingClientRect().bottom + parseFloat(m[i]) - b.getBoundingClientRect().bottom); });
  return { under, cols: cs.gridTemplateColumns.split(' ').length, n: k.length, sameRow: Math.abs(k[0].top - k[1].top) < 40, side: k[1].left > k[0].left, third: k[2].top > k[0].top, mb: m, widths: k.map((r) => Math.round(r.width)), gridW: g.getBoundingClientRect().width }; })()`);
check('a group of text, select and text box is a grid of two columns: the first two side by side, the box on the next row; 14 px margin under each part (the old .gen-grid > label and .gen-textfield), and from the bottom edge of the box (of its label, for the text box) to its cell\'s bottom 14 for the text and select, 30 for the text box (its label keeps 16 inside the wrapper)', gr.cols === 2 && gr.n === 3 && gr.sameRow && gr.side && gr.third && gr.mb[0] === '14px' && gr.mb[1] === '14px' && gr.mb[2] === '14px' && gr.under[0] === 14 && gr.under[1] === 14 && gr.under[2] === 30, JSON.stringify(gr));
const ad = await ev(`(() => { const a = ${q('[data-part=advanced]')}; const body = a.querySelector('.gen-adv-body'); const loose = body.querySelector('.gen-adv-grid'); const ids = Array.from(loose.children).map((x) => x.querySelector('[data-input]') ? x.querySelector('[data-input]').dataset.input : x.tagName);
  return { open: a.open, ids: ids.join(), cols: getComputedStyle(loose).gridTemplateColumns.split(' ').length, note: loose.querySelector('p.gen-adv-note') && loose.querySelector('p.gen-adv-note').textContent, vals: [${q('[data-input=v1]')}.value, ${q('[data-input=v3]')}.value, ${q('[data-input=v2]')}.textContent] }; })()`);
check('the advanced section holds a text, a select, a text box and a note in its grid (the note across the row), with their defaults', ad.open && ad.ids === 'v1,v2,v3,P' && ad.note === '高级里的说明' && ad.vals.join() === 'v1,v3,x（默认）' && ad.cols >= 1, JSON.stringify(ad));
// change them all, then 恢复默认
await setVal('[data-input=g1]', '改过的');
await setVal('[data-input=v3]', '也改过');
await pick('g2', 'x');
await pick('v2', 'y');
check('the changes are in the form (text, text box, selects)', await until(`${q('[data-input=g1]')}.value === '改过的' && ${q('[data-input=v3]')}.value === '也改过' && ${q('[data-input=g2]')}.textContent === 'x' && ${q('[data-input=v2]')}.textContent === 'y'`, 3000));
await click('[data-part=drawer] [data-act=reset]');
check('恢复默认 puts every default back: the text, the text box, the select (the one marked 默认 shows again)', await until(`${q('[data-input=g1]')}.value === 'g1' && ${q('[data-input=v3]')}.value === 'v3' && ${q('[data-input=g2]')}.textContent === 'y（默认）' && ${q('[data-input=v2]')}.textContent === 'x（默认）'`, 4000) && (await params()).g1 === 'g1' && (await params()).g2 === 'y', JSON.stringify(await params()));
await shot(shotName('groups'));
await noOverflow('groups and the advanced section');
// long words must not widen the page
await setSpec([
  { id: 'lt', type: 'text', label: `一个很长很长很长很长很长很长很长很长很长很长很长很长很长的标签${'字'.repeat(30)}`, help: `说明${'很长'.repeat(40)}`, placeholder: '长长长长长长长长长长长长长长长长长长长长长长长长长长长长' },
  { id: 'ls', type: 'select', label: '长选项', options: [{ value: 'a', label: `甲${'乙'.repeat(60)}`, help: `说明${'丙'.repeat(60)}` }, 'b'], default: 'a' },
  { id: 'la', type: 'textarea', label: '长文本', default: `${'abcdefghij'.repeat(30)}` },
  { id: 'ln', type: 'note', text: `${'说明'.repeat(60)}` },
]);
await openList('ls');
await noOverflow('long labels, a long option and a long word');
await closeList('ls');
await shot(shotName('long'));

// ====================================================================================================================
// a conversation: the changes reach the PATCH of its params, as the number fields' do
// ====================================================================================================================
await headAct('params'); // close
await openConv('猫为什么喜欢纸箱');
await headAct('params');
await until(`${q('[data-part=drawer] [data-part=form]')}`, 5000);
await setSpec([
  { id: 'pt', type: 'text', label: '名字', default: '甲' },
  { id: 'pa', type: 'textarea', label: '备注', default: '' },
  { id: 'ps', type: 'select', label: '挑一个', options: ['x', 'y', 'z'], default: 'x' },
  { id: 'pn', type: 'note', text: '说明' },
]);
const n0 = await ev(`${PATCHES}.length`);
await setVal('[data-input=pt]', '乙');
check('the form writes a text into conv.params at once', await until(`${ST}.conv.params.pt === '乙'`, 3000));
await setVal('[data-input=pa]', '第一行\n第二行');
await pick('ps', 'z');
check('and the text box and the select too', await until(`${ST}.conv.params.pa === '第一行\\n第二行' && ${ST}.conv.params.ps === 'z'`, 3000), JSON.stringify(await params()));
check('the save follows (PATCH of the conversation with the params, after 800 ms)', await until(`${PATCHES}.length > ${n0} && /"ps":"z"/.test(${PATCHES}.slice(-1)[0][2] || '')`, 6000), await ev(`JSON.stringify(${PATCHES}.slice(-2))`));
const saved = await conv('c_seed00000001');
check('and the conversation keeps them (what the mock stored)', saved.params.pt === '乙' && saved.params.pa === '第一行\n第二行' && saved.params.ps === 'z' && !('pn' in saved.params && saved.params.pn !== undefined), JSON.stringify(saved.params));
await shot(shotName('conversation'));
// after a reload the saved values are in the fields
await headAct('params');
await send('Page.reload');
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
await until(`${ST}.caps.state === 'ok'`, 8000);
await openConv('猫为什么喜欢纸箱');
// the spec of the plugin is the real one again after a reload: put the same inputs back, the saved values must show
await headAct('params');
await until(`${q('[data-part=drawer] [data-part=form]')}`, 5000);
await setSpec([
  { id: 'pt', type: 'text', label: '名字', default: '甲' },
  { id: 'pa', type: 'textarea', label: '备注', default: '' },
  { id: 'ps', type: 'select', label: '挑一个', options: ['x', 'y', 'z'], default: 'x' },
]);
check('after a reload the saved values are in the text, the text box and the select', await until(`${q('[data-input=pt]')}.value === '乙' && ${q('[data-input=pa]')}.value === '第一行\\n第二行' && ${q('[data-input=ps]')}.textContent === 'z'`, 6000));
await shot(shotName('final'));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors (no warning of a controlled field)', errs.length === 0, errs.join(' | '));
await J('/mock/chatstate?reset=1');
await J('/mock/llm?reset=1&ms=2');
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
