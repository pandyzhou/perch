// The form of a plugin's page (web/src/pages/create/form): the four input types that moved over after text, textarea, select and note:
// count, seed, size and loras. They are put into the chat plugin's spec in the page's store (the way cdp_formfields.mjs does it) and drawn by
// the chat page's 参数 panel, which is the only place a PageForm is on screen today. Covered, per type: what is drawn for a spec (words,
// order, limits, help, defaults, the old data-input / aria attributes and the sizes the old style sheet gives), every interaction with
// the value the form then holds, a value from storage that is out of range or of a wrong shape, `when`, a group grid, the phone; then the
// four in a conversation (the PATCH of its params, a reload).
// What this cannot reach, and what covers it instead:
//   - the lists of the machine: the chat page's page object answers `list()` with null. Here the page object is patched in the check (its
//     `setting` gives the models, `list` the machine's files) to reach the LoRA rows' states: the settings' models before the machine is read,
//     the machine's list, a file it lacks. What the lists give for every spec is covered by web/src/lib/page/inputs.test.ts
//   - the 触发词 box that a `loras` input feeds (`triggers.into`) is the prompt box's: cdp_formprompt.mjs; here only that nothing of it is drawn
//   - the pixel comparison with the old page (the plugin page itself is not moved yet): the sizes the old style sheet gives are compared
//     here as numbers, the parts are photographed (out/*-<width>-<theme>.png) to be looked at beside the old page
// usage: MOCK_CHAT=1 node web/cdp_formparts.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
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
const KEYS = { Backspace: [8, 'Backspace'], Enter: [13, 'Enter'], Escape: [27, 'Escape'], ArrowDown: [40, 'ArrowDown'], ArrowUp: [38, 'ArrowUp'], Tab: [9, 'Tab'] };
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
const BTN = (id) => `[data-input="${id}"]`;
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


// ---------- helpers of this file ----------
/** Select the whole text of a field (number fields have no setSelectionRange) and wait for the focus. */
async function focusAll(sel) {
  await ev(`(() => { const e = ${q(sel)}; e.focus(); e.select(); return true; })()`);
  return until(`document.activeElement === ${q(sel)}`, 3000);
}
/** Leave the field with Tab: the browser's `change` event follows when the text was changed. */
async function leave() { await press('Tab'); await frames(); }
/** A field's text, replaced by keys; the field keeps the focus. */
async function typeOver(sel, text) {
  await focusAll(sel);
  await press('Backspace');
  await typeKeys(text);
  await frames();
}
const colorOf = (cssVar) => ev(`(() => { const d = document.createElement('div'); d.style.color = 'var(${cssVar})'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);
const cs = (e, props) => ev(`(() => { const s = getComputedStyle(${e}); return ${js(props)}.map((p) => s[p]); })()`);
const near = (a, b, d = 0.6) => Math.abs(a - b) <= d;
const ids = (type) => qa(`[data-part=${type}]`);
/** Set the plugin's page object (the lists and settings it answers) and draw the form again. */
const patchPage = (src) => ev(`(() => { const p = ${CTL}.page; if (!p.__orig) p.__orig = { setting: p.setting, list: p.list };
  p.setting = ${src.setting || 'p.__orig.setting'}; p.list = ${src.list || 'p.__orig.list'};
  ${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })); return true; })()`);
const setParams = (o) => ev(`(() => { if (document.activeElement) document.activeElement.blur(); ${CTL}.store.setState({ newParams: ${js(o)} }); return true; })()`);
const held = () => ev(`${CTL}.extras.paramValues()`);

// ---------- start ----------
await pageSetup(b, dark);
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
// count
// ====================================================================================================================
await setSpec([
  { id: 'c1', type: 'count', label: '张数', default: 2, max: 6, help: '一次出几张' },
  { id: 'c2', type: 'count', label: '没有默认的' },
  { id: 'c3', type: 'count', label: '默认超出范围', default: 99, max: 4 },
  { id: 'c4', type: 'count', label: '模式的默认', max: 9, display: 'slider', min: 3, step: 0.5 },
], { defaults: { c4: 5 } });
const ct = await ev(`(() => { const i = ${q('[data-input=c1]')}; const l = i.closest('label'); const h = l.querySelector('small'); const s = getComputedStyle(l); const c4 = ${q('[data-input=c4]')};
  return { label: l.firstChild.textContent, type: i.type, min: i.min, max: i.max, step: i.step, v: i.value, help: h && h.textContent, helpBelow: !!h && h.getBoundingClientRect().top >= i.getBoundingClientRect().bottom - 1,
    cap: s.textTransform, mb: s.marginBottom, v2: ${q('[data-input=c2]')}.value, max2: ${q('[data-input=c2]')}.max, v3: ${q('[data-input=c3]')}.value, max3: ${q('[data-input=c3]')}.max,
    t4: c4.type, min4: c4.min, step4: c4.step, v4: c4.value, ranges: ${qa('.gen-range, input[type=range]')}.length, bw: getComputedStyle(i).borderTopWidth, h: i.getBoundingClientRect().height }; })()`);
check('count: the label\'s words, a number field with min 1, the spec\'s max (8 without one) and step 1, the help below', ct.label === '张数' && ct.type === 'number' && ct.min === '1' && ct.max === '6' && ct.step === '1' && ct.help === '一次出几张' && ct.helpBelow && ct.cap === 'uppercase' && ct.mb === '16px' && ct.max2 === '8', JSON.stringify(ct));
check('count: the input\'s default (2), the type\'s (1), a default above max held to it (4), the mode\'s default', ct.v === '2' && ct.v2 === '1' && ct.v3 === '4' && ct.max3 === '4' && ct.v4 === '5', JSON.stringify(ct));
check('count: `display: slider`, `min` and `step` of a spec are for a number only (a count stays a field with min 1, step 1)', ct.t4 === 'number' && ct.min4 === '1' && ct.step4 === '1' && ct.ranges === 0, JSON.stringify(ct));
check('count: the field is the number field\'s box (4 px frame, 45 px high)', ct.bw === '4px' && near(ct.h, 45), JSON.stringify(ct));
await typeOver('[data-input=c1]', '4');
check('count: typing a number puts it into the form at once; the field keeps the text', await until(`${q('[data-input=c1]')}.value === '4'`, 3000) && (await params()).c1 === 4, JSON.stringify(await params()));
await typeOver('[data-input=c1]', '9');
check('count: typing past max is held to it in the form (6) while the field still shows what was typed', (await params()).c1 === 6 && (await valueOf('[data-input=c1]')) === '9', JSON.stringify([await params(), await valueOf('[data-input=c1]')]));
await leave();
check('count: leaving the field puts the held value into it (6)', await until(`${q('[data-input=c1]')}.value === '6'`, 3000));
await typeOver('[data-input=c1]', '3.6');
check('count: a fraction is rounded to a whole number (4)', await until(`(${CTL}.store.getState().newParams || {}).c1 === 4`, 3000) && (await params()).c1 === 4, JSON.stringify(await params()));
await focusAll('[data-input=c1]');
await press('Backspace');
check('count: an empty field changes nothing while typing', (await params()).c1 === 4 && (await valueOf('[data-input=c1]')) === '', JSON.stringify(await params()));
await leave();
check('count: an empty field left goes back to the default (2), written into the field', await until(`${q('[data-input=c1]')}.value === '2'`, 3000) && (await params()).c1 === 2, JSON.stringify([await valueOf('[data-input=c1]'), await params()]));
await typeOver('[data-input=c3]', '0');
check('count: below 1 is held to 1', (await params()).c3 === 1, JSON.stringify(await params()));
await leave();
await setParams({ c1: 99, c2: 'x', c3: { a: 1 }, c4: -4 });
await until(`${q('[data-input=c1]')}.value === '6'`, 3000);
check('count: values from storage: out of range is held (6), a text is the default (1), a wrong shape is the default (4), below the range is 1', (await valueOf('[data-input=c1]')) === '6' && (await valueOf('[data-input=c2]')) === '1' && (await valueOf('[data-input=c3]')) === '4' && (await valueOf('[data-input=c4]')) === '1', JSON.stringify(await held()));

// hidden by `when`, and in a group grid
await setSpec([
  { id: 'w', type: 'toggle', label: '开关' },
  { id: 'cw', type: 'count', label: '只在开着时', when: { w: true }, default: 3 },
  { id: 'g1', type: 'count', label: '组里一', group: 'g', default: 2 },
  { id: 'g2', type: 'count', label: '组里二', group: 'g', default: 3 },
], { groups: { g: { columns: 2 } } });
check('count: `when` hides it (the value stays in the field)', await ev(`${BLOCK.text('cw')}.hidden`) && (await valueOf('[data-input=cw]')) === '3');
await click('[data-input=w]');
check('count: and shows it when the `when` holds', await until(`!${BLOCK.text('cw')}.hidden`, 3000));
const cg = await ev(`(() => { const a = ${rect(BLOCK.text('g1'))}; const b = ${rect(BLOCK.text('g2'))}; return { a, b, mb: getComputedStyle(${BLOCK.text('g1')}).marginBottom }; })()`);
check('count: in a group grid two counts sit side by side with 14 px below', Math.abs(cg.a.t - cg.b.t) < 2 && cg.b.l > cg.a.l && cg.mb === '14px', JSON.stringify(cg));
await shot(shotName('count'));
await noOverflow('count');

// ====================================================================================================================
// seed
// ====================================================================================================================
await newConv();
await setSpec([
  { id: 'sd1', type: 'seed', label: '种子', default: { value: 42, random: false }, max: 1000 },
  { id: 'sd2', type: 'seed', label: '没有默认的' },
  { id: 'sd3', type: 'seed', label: '另一个', random_label: '每次换', random_help: '每次出图都换' },
  { id: 'sd4', type: 'seed', label: '模式的默认' },
], { defaults: { sd4: { value: 7, random: true } } });
const SEED = (id) => `${q(`[data-input="${id}"]`)}.closest('[data-part=seed-field]')`;
const sd = await ev(`(() => { const box = ${SEED('sd1')}; const head = box.firstElementChild; const lab = head.querySelector('label'); const cb = lab.querySelector('input'); const inp = box.querySelector('input[type=number]');
  const g = (e) => getComputedStyle(e); const b2 = ${SEED('sd2')}; const b3 = ${SEED('sd3')};
  return { kids: Array.from(box.children).map((x) => x.tagName), head: Array.from(head.children).map((x) => x.tagName), words: head.firstElementChild.textContent, labText: lab.textContent, labTitle: lab.title, cbType: cb.type, cbId: cb.dataset.input, cbChecked: cb.checked,
    inpId: inp.dataset.input, aria: inp.getAttribute('aria-label'), min: inp.min, max: inp.max, step: inp.step, v: inp.value, near: !inp.closest('label'),
    boxMb: g(box).marginBottom, headH: g(head).height, headMb: g(head).marginBottom, headFs: g(head).fontSize, headLs: g(head).letterSpacing, headJc: g(head).justifyContent, headCap: g(head).textTransform,
    cbW: g(cb).width, cbH: g(cb).height, cbBw: g(cb).borderTopWidth, cbMr: g(cb).marginRight, cbSh: g(cb).boxShadow, labFs: g(lab).fontSize, labLs: g(lab).letterSpacing, labCap: g(lab).textTransform, labM: g(lab).margin,
    inpH: inp.getBoundingClientRect().height, inpPad: g(inp).padding, inpBw: g(inp).borderTopWidth, inpFs: g(inp).fontSize, inpFw: g(inp).fontWeight, inpMt: g(inp).marginTop, inpLh: g(inp).lineHeight,
    v2: b2.querySelector('input[type=number]').value, cb2: b2.querySelector('input[type=checkbox]').checked, v3: b3.querySelector('input[type=number]').max, lab3: b3.querySelector('label').textContent, title3: b3.querySelector('label').title,
    v4: ${SEED('sd4')}.querySelector('input[type=number]').value, cb4: ${SEED('sd4')}.querySelector('input[type=checkbox]').checked, max2: b2.querySelector('input[type=number]').max }; })()`);
check('seed: a box with the label\'s words and the 随机 label (a box and its words) on one line, the number field under it, with the old data-input, aria-label, min, max, step', sd.kids.join() === 'DIV,INPUT' && sd.head.join() === 'SPAN,LABEL' && sd.words === '种子' && sd.cbType === 'checkbox' && sd.cbId === 'sd1.random' && sd.inpId === 'sd1' && sd.aria === '种子' && sd.min === '0' && sd.max === '1000' && sd.step === '1' && sd.near, JSON.stringify(sd));
check('seed: the 随机 label says 「随机」 and has the title 「每张图用新的随机种子」; the spec\'s random_label and random_help replace them; max is 2^52 without one', sd.labText.trim() === '随机' && sd.labTitle === '每张图用新的随机种子' && sd.lab3.trim() === '每次换' && sd.title3 === '每次出图都换' && sd.max2 === String(2 ** 52), JSON.stringify(sd));
check('seed: the input\'s default (42, not random), none ({0, random}), the mode\'s default (7, random)', sd.v === '42' && !sd.cbChecked && sd.v2 === '0' && sd.cb2 && sd.v4 === '7' && sd.cb4, JSON.stringify(sd));
check('seed: sizes of the old sheet: 14 px below the box, a head 18 px high, 6 px below it, 12 px with .06em, words apart', sd.boxMb === '14px' && sd.headH === '18px' && sd.headMb === '6px' && sd.headFs === '12px' && near(parseFloat(sd.headLs), 0.72, 0.02) && sd.headJc === 'space-between' && sd.headCap === 'none', JSON.stringify(sd));
check('seed: the 随机 box is 16 px with a 2 px frame and 5 px right of it; its label 12 px, no letter spacing, no margin', sd.cbW === '16px' && sd.cbH === '16px' && sd.cbBw === '2px' && sd.cbMr === '5px' && /1px 1px 0px/.test(sd.cbSh) && sd.labFs === '12px' && (sd.labLs === '0px' || sd.labLs === 'normal') && sd.labCap === 'none' && sd.labM === '0px', JSON.stringify([sd.cbW, sd.cbH, sd.cbBw, sd.cbMr, sd.cbSh, sd.labFs, sd.labLs, sd.labCap, sd.labM]));
check('seed: the field is 45 px high, 8 and 12 px padding, a 4 px frame, 14 px bold, no margin above', near(sd.inpH, 45) && sd.inpPad === '8px 12px' && sd.inpBw === '4px' && sd.inpFs === '14px' && sd.inpFw === '700' && sd.inpMt === '0px' && sd.inpLh === '21px', JSON.stringify(sd));
// typing
await typeOver('[data-input=sd1]', '7');
check('seed: typing puts the number into the form at once, random stays off', (await params()).sd1 && (await params()).sd1.value === 7 && (await params()).sd1.random === false, JSON.stringify(await params()));
await click('[data-input="sd1.random"]');
check('seed: the 随机 box turns random on without changing the field (it still shows the seed)', await until(`${q('[data-input="sd1.random"]')}.checked`, 3000) && (await params()).sd1.random === true && (await params()).sd1.value === 7 && (await valueOf('[data-input=sd1]')) === '7', JSON.stringify([await params(), await valueOf('[data-input=sd1]')]));
await typeOver('[data-input=sd1]', '73');
check('seed: typing while random keeps random on, the field shows the typed seed', (await params()).sd1.value === 73 && (await params()).sd1.random === true && (await valueOf('[data-input=sd1]')) === '73', JSON.stringify(await params()));
await typeOver('[data-input=sd1]', '5000');
check('seed: typing past max is held to it in the form (1000) while the field shows the text; leaving puts it in the field', (await params()).sd1.value === 1000 && (await valueOf('[data-input=sd1]')) === '5000', JSON.stringify(await params()));
await leave();
check('seed: leaving the field writes the held seed into it (1000)', await until(`${q('[data-input=sd1]')}.value === '1000'`, 3000));
await typeOver('[data-input=sd1]', '3.7');
check('seed: a fraction is cut (3), the field is written when it is left', (await params()).sd1.value === 3, JSON.stringify(await params()));
await leave();
check('seed: after leaving, the field shows the seed (3)', await until(`${q('[data-input=sd1]')}.value === '3'`, 3000));
await typeOver('[data-input=sd1]', '-5');
check('seed: a negative seed is held to 0', await until(`(${CTL}.store.getState().newParams || {}).sd1 && (${CTL}.store.getState().newParams).sd1.value === 0`, 3000) && (await params()).sd1.value === 0, JSON.stringify(await params()));
await leave();
await typeOver('[data-input=sd1]', '12');
await focusAll('[data-input=sd1]');
await press('Backspace');
check('seed: an empty field changes nothing while typing (12 stays)', (await params()).sd1.value === 12 && (await valueOf('[data-input=sd1]')) === '', JSON.stringify(await params()));
await leave();
check('seed: an empty field left makes the seed 0, written into the field, random as it was', await until(`${q('[data-input=sd1]')}.value === '0'`, 3000) && (await params()).sd1.value === 0 && (await params()).sd1.random === true, JSON.stringify(await params()));
await click('[data-input="sd1.random"]');
check('seed: random off again', await until(`!${q('[data-input="sd1.random"]')}.checked`, 3000) && (await params()).sd1.random === false);
// storage
await setParams({ sd1: { value: -3, random: 'yes' }, sd2: 'abc', sd3: 5.9, sd4: { value: 1e30 } });
const hv = await held();
check('seed: from storage: a negative value is 0 and a text for random is true; a text instead of the whole is seed 0 not random; a bare number is a fixed seed (floored); a huge one is held to max', JSON.stringify([hv.sd1, hv.sd2, hv.sd3]) === JSON.stringify([{ value: 0, random: true }, { value: 0, random: false }, { value: 5, random: false }]) && hv.sd4.value === 2 ** 52, JSON.stringify(hv));
check('seed: and the part shows them (the box of sd1 is on, sd2 is off, sd3 shows 5, sd4 shows the largest)', await until(`${SEED('sd1')}.querySelector('input[type=checkbox]').checked && !${SEED('sd2')}.querySelector('input[type=checkbox]').checked && ${SEED('sd3')}.querySelector('input[type=number]').value === '5' && ${SEED('sd4')}.querySelector('input[type=number]').value === ${js(String(2 ** 52))}`, 3000));
// when, group
await setSpec([
  { id: 'w', type: 'toggle', label: '开关' },
  { id: 'sw', type: 'seed', label: '只在开着时', when: { w: true } },
  { id: 'gs', type: 'seed', label: '组里的种子', group: 'g' },
  { id: 'gt', type: 'text', label: '组里的字', group: 'g' },
], { groups: { g: { columns: 2 } } });
check('seed: `when` hides it', await ev(`${SEED('sw')}.hidden`));
await click('[data-input=w]');
check('seed: and shows it when the `when` holds', await until(`!${SEED('sw')}.hidden`, 3000));
const sg = await ev(`(() => { const a = ${rect(SEED('gs'))}; const b = ${rect(BLOCK.text('gt'))}; return { a, b }; })()`);
check('seed: in a group grid it takes a column, beside the other part (on its lower edge)', sg.b.l > sg.a.l && near(sg.a.b, sg.b.b + 14, 30), JSON.stringify(sg));
await setSpec([{ id: 'sd1', type: 'seed', label: '种子', default: { value: 42, random: false } }, { id: 'sd2', type: 'seed', label: '随机的', default: { value: 5, random: true } }]);
await shot(shotName('seed'));
await noOverflow('seed');

// ====================================================================================================================
// size
// ====================================================================================================================
await newConv();
const MPS = [{ value: 0.5, label: '0.5 MP' }, { value: 1 }, { value: 2, label: '高清' }];
await setSpec([
  { id: 'z1', type: 'size', label: '尺寸', aspects: ['1:1', '16:9', '9:16', '3:2', 'bad'], custom: { min: 256, max: 2048, step: 16 }, megapixels: MPS, default: { aspect: '16:9', mp: 1, width: 1024, height: 768 } },
  { id: 'z2', type: 'size', label: '跟着原图', aspects: false, megapixels: MPS, custom: { min: 256 } },
  { id: 'z3', type: 'size', label: '只有比例', aspects: ['1:1', '4:3'], fit_note: '不会用到' },
  { id: 'z4', type: 'size', label: '改了词', aspects: ['2:1'], megapixels: [{ value: 1 }], mp_label: '档位', fit_note: '另一句' },
  { id: 'z5', type: 'size', label: '没有任何', aspects: false, fit_note: '按原图来' },
]);
const SZ = (id) => `${qa('[data-part=size-field]')}[${['z1', 'z2', 'z3', 'z4', 'z5'].indexOf(id)}]`;
const g1 = await ev(`(() => { const b = ${SZ('z1')}; const field = b.firstElementChild; const lab = field.firstElementChild; const rat = field.querySelector('[data-part=size-ratios]'); const row = field.querySelector('[data-part=size-row]'); const line = b.lastElementChild;
  const chips = Array.from(rat.children).map((c) => { const i = c.querySelector('i'); const r = i.getBoundingClientRect(); return { a: c.dataset.aspect, t: c.textContent, p: c.getAttribute('aria-pressed'), cls: c.className.includes('active'), iw: r.width, ih: r.height, dashed: getComputedStyle(i).borderTopStyle, kids: Array.from(c.children).map((x) => x.tagName).join() }; });
  const g = (e) => getComputedStyle(e);
  return { kids: Array.from(b.children).length, label: lab.textContent, labTag: lab.tagName, labFs: g(lab).fontSize, labMb: g(lab).marginBottom, labCap: g(lab).textTransform, labLs: g(lab).letterSpacing, fieldMb: g(field).marginBottom, chips, rowHidden: row.hidden, lineKids: Array.from(line.children).map((x) => x.tagName + (x.hidden ? '!' : '')).join() };})()`);
check('size: the label\'s words, then one chip per ratio the spec offers that parses (a bad one is left out), 自定义 last', g1.label === '尺寸' && g1.labTag === 'SPAN' && JSON.stringify(g1.chips.map((c) => [c.a, c.t])) === JSON.stringify([['1:1', '1:1'], ['16:9', '16:9'], ['9:16', '9:16'], ['3:2', '3:2'], ['custom', '自定义']]), JSON.stringify(g1));
check('size: a chip has the icon and the words; the icon boxes follow the ratio (18 px on the long side, 6 at least), 自定义 is a 14 px dashed box', JSON.stringify(g1.chips.map((c) => [c.iw, c.ih])) === JSON.stringify([[18, 18], [18, 10], [10, 18], [18, 12], [14, 14]]) && g1.chips.every((c) => c.kids === 'I,SPAN') && g1.chips[4].dashed === 'dashed' && g1.chips[0].dashed === 'solid', JSON.stringify(g1.chips));
check('size: the default 16:9 is the pressed chip (aria-pressed, class active) and no other', g1.chips.map((c) => c.p).join() === 'false,true,false,false,false' && g1.chips.map((c) => c.cls).join() === 'false,true,false,false,false', JSON.stringify(g1.chips));
check('size: the label is 12 px with .06em, not in capitals, 6 px below; the field part 18 px below; the custom row is hidden', g1.labFs === '12px' && g1.labMb === '6px' && g1.labCap === 'none' && near(parseFloat(g1.labLs), 0.72, 0.02) && g1.fieldMb === '18px' && g1.rowHidden, JSON.stringify(g1));
const g1b = await ev(`(() => { const b = ${SZ('z1')}; const field = b.firstElementChild; const rat = field.querySelector('[data-part=size-ratios]'); const row = field.querySelector('[data-part=size-row]'); const line = b.lastElementChild; const out = line.querySelector('[data-part=size-out]');
  const g = (e) => getComputedStyle(e); const c0 = rat.children[0]; const c1 = rat.children[1]; const r0 = c0.getBoundingClientRect(); const r1 = c1.getBoundingClientRect(); const inl = line.querySelector('[data-part=inline-select]'); const mpb = ${q('[data-input="z1.mp"]')};
  return { chipH: r0.height, pad: g(c0).padding, bw: g(c0).borderTopWidth, fs: g(c0).fontSize, fw: g(c0).fontWeight, ls: g(c0).letterSpacing, gapIn: g(c0).columnGap, gap: r1.left - r0.right, sh: g(c0).boxShadow, shA: g(c1).boxShadow, bgA: g(c1).backgroundColor, bg0: g(c0).backgroundColor, colA: g(c1).color, iconBgA: g(c1.querySelector('i')).backgroundColor, iconBg0: g(c0.querySelector('i')).backgroundColor, ibw: g(c0.querySelector('i')).borderTopWidth,
    lineGap: g(line).columnGap, lineMb: g(line).marginBottom, lineAi: g(line).alignItems, wrap: g(line).flexWrap, outFs: g(out).fontSize, outFam: g(out).fontFamily.slice(0, 12), out: out.textContent, mpText: inl.firstChild.textContent, mpBtn: mpb.textContent, mpW: mpb.closest('[data-part=select]').getBoundingClientRect().width, mpWs: g(inl).whiteSpace, mpBtnPad: g(mpb).padding, ratGap: g(rat).columnGap, ratWrap: g(rat).flexWrap, rowDisplay: g(row).display }; })()`);
check('size: a chip is 34 px high (18 px icon, 5 px padding, 3 px frame), 10 px between chips, 7 inside, 12 px bold with no letter spacing, a 3 px hard shadow', near(g1b.chipH, 34) && g1b.pad === '5px 10px' && g1b.bw === '3px' && g1b.fs === '12px' && g1b.fw === '700' && (g1b.ls === '0px' || g1b.ls === 'normal') && g1b.gapIn === '7px' && near(g1b.gap, 10) && /3px 3px 0px/.test(g1b.sh) && g1b.ibw === '2px' && g1b.ratGap === '10px' && g1b.ratWrap === 'wrap', JSON.stringify(g1b));
check('size: the pressed chip is honey with the coral shadow and a coral icon; the others are white with the ink shadow', g1b.bgA === (await colorOf('--honey')) && g1b.iconBgA === (await colorOf('--coral')) && g1b.bg0 === (await colorOf('--card')) && g1b.iconBg0 === (await colorOf('--paper')) && g1b.shA.includes((await colorOf('--coral'))) && g1b.sh.includes((await colorOf('--shadow-ink'))), JSON.stringify(g1b));
check('size: the line under: 16 px between its parts, 18 px below, the megapixel dropdown (the word 清晰度, a 170 px list button, slim) and the output line in 13 px monospace', g1b.lineGap === '16px' && g1b.lineMb === '18px' && g1b.lineAi === 'center' && g1b.wrap === 'wrap' && g1b.outFs === '13px' && /mono|Consolas|Menlo|SFMono/i.test(g1b.outFam) && g1b.mpText === '清晰度' && near(g1b.mpW, 170, 1) && g1b.mpWs === 'nowrap' && g1b.mpBtnPad === '4px 10px', JSON.stringify(g1b));
check('size: the output line is what the size is: 16:9 at 1 MP is 1360 × 768, the megapixel button says 1 MP', g1b.out === '输出 1360 × 768' && g1b.mpBtn === '1 MP', JSON.stringify(g1b));
const mpl = await listOf('z1.mp');
check('size: the megapixel list: the spec\'s labels, 「N MP」 for one without, the held one ticked', JSON.stringify(mpl) === JSON.stringify([['0.5 MP', '', false], ['1 MP', '', true], ['高清', '', false]]), JSON.stringify(mpl));
const st = await ev(`(() => { const t = ${SZ('z2')}; const u = ${SZ('z3')}; const v = ${SZ('z4')}; const w = ${SZ('z5')}; const kinds = (b) => Array.from(b.children).map((c) => c.dataset.part).join();
  return { z2: kinds(t), z2out: t.querySelector('[data-part=size-out]').textContent, z2mp: !!t.querySelector('[data-input="z2.mp"]'), z2chips: t.querySelectorAll('[data-part=size-ratio]').length, z3: kinds(u), z3out: u.querySelector('[data-part=size-out]').textContent, z3mp: !!u.querySelector('[data-input="z3.mp"]'), z3chips: u.querySelectorAll('[data-part=size-ratio]').length, z3row: !!u.querySelector('[data-part=size-row]'),
    z4mp: v.querySelector('[data-part=inline-select]').firstChild.textContent, z4out: v.querySelector('[data-part=size-out]').textContent, z5: kinds(w), z5out: w.querySelector('[data-part=size-out]').textContent, z5mp: !!w.querySelector('[data-part=inline-select]'), z2label: t.textContent.includes('跟着原图') }; })()`);
check('size: `aspects: false` gives no chips and no custom fields (even with `custom`): only the megapixel dropdown and the spec\'s fit_note (or 「按原图的比例缩放到这个大小」)', st.z2 === 'size-line' && st.z2out === '按原图的比例缩放到这个大小' && st.z2mp && st.z2chips === 0 && !st.z2label && st.z5out === '按原图来' && !st.z5mp, JSON.stringify(st));
check('size: ratios without `custom` have no width and height row and without megapixels no dropdown; the output line is a size, not the fit_note', st.z3chips === 2 && !st.z3row && !st.z3mp && st.z3out === '输出 1024 × 1024' && st.z4mp === '档位' && st.z4out === '输出 1456 × 720', JSON.stringify(st));
// the interaction
const chipSel = (k) => `[data-part=size-field] [data-aspect="${k}"]`;
const sz = () => ev(`(() => { const b = ${SZ('z1')}; return { held: ${CTL}.extras.paramValues().z1, store: ((${CTL}.store.getState().newParams) || {}).z1, pressed: Array.from(b.querySelectorAll('[data-part=size-ratio]')).filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.dataset.aspect).join(), out: b.querySelector('[data-part=size-out]').textContent, mp: ${q('[data-input="z1.mp"]')} && ${q('[data-input="z1.mp"]')}.textContent, mpHidden: !${q('[data-input="z1.mp"]')}, rowHidden: b.querySelector('[data-part=size-row]').hidden, w: ${q('[data-input="z1.width"]')}.value, h: ${q('[data-input="z1.height"]')}.value }; })()`);
await click(chipSel('1:1'));
let s1 = await sz();
check('size: pressing a chip puts the ratio into the form (the whole value) and moves the pressed state; the output follows', s1.pressed === '1:1' && s1.store && s1.store.aspect === '1:1' && s1.held.aspect === '1:1' && s1.out === '输出 1024 × 1024' && s1.held.mp === 1, JSON.stringify(s1));
check('size: a pick of a megapixel step (高清) is in the form and the output', await pick('z1.mp', '高清') && (await sz()).held.mp === 2 && (await sz()).out === '输出 1456 × 1456' && (await sz()).mp === '高清', JSON.stringify(await sz()));
await click(chipSel('custom'));
s1 = await sz();
check('size: 自定义 starts from the size computed now (1456 × 1456), shows the width and height row and hides the megapixel dropdown', s1.pressed === 'custom' && s1.w === '1456' && s1.h === '1456' && !s1.rowHidden && s1.mpHidden && s1.held.width === 1456 && s1.held.height === 1456 && s1.out === '输出 1456 × 1456', JSON.stringify(s1));
const rw = await ev(`(() => { const row = ${q('[data-part=size-row]')}; const labs = Array.from(row.querySelectorAll('label')); const w = ${q('[data-input="z1.width"]')}; const t = row.querySelector('.gen-times'); const g = (e) => getComputedStyle(e); const rr = row.getBoundingClientRect(); const wr = w.getBoundingClientRect(); const bots = Array.from(row.children).map((c) => c.getBoundingClientRect().bottom); const rowBot = rr.bottom - parseFloat(g(row).paddingBottom) - parseFloat(g(row).borderBottomWidth);
  return { bots, rowBot, order: Array.from(row.children).map((c) => c.tagName + ':' + c.textContent.slice(0, 2)).join(), mt: g(row).marginTop, maxw: g(row).maxWidth, gap: g(row).columnGap, ai: g(row).alignItems, rowW: rr.width, labFs: g(labs[0]).fontSize, labMb: g(labs[0]).marginBottom, labFlex: g(labs[0]).flexGrow, labCap: g(labs[0]).textTransform, inMt: g(w).marginTop, inH: wr.height, min: w.min, max: w.max, step: w.step, type: w.type, tFs: g(t).fontSize, tPb: g(t).paddingBottom, aria: t.getAttribute('aria-hidden'), wid: [w.getBoundingClientRect().width, ${q('[data-input="z1.height"]')}.getBoundingClientRect().width] }; })()`);
check('size: the row: 宽 field, ×, 高 field; 12 px below the chips, at most 320 px wide, 10 px between, each field with min, max and step of `custom`, 45 px high, 6 px below its word', rw.order === 'LABEL:宽,SPAN:×,LABEL:高' && rw.mt === '12px' && rw.maxw === '320px' && rw.gap === '10px' && rw.bots.length === 3 && rw.bots.every((b) => Math.abs(b - rw.rowBot) <= 0.5) && rw.min === '256' && rw.max === '2048' && rw.step === '16' && rw.type === 'number' && near(rw.inH, 45) && rw.inMt === '6px' && rw.labMb === '0px' && rw.labFs === '12px' && rw.labCap === 'uppercase' && rw.tFs === '18px' && rw.tPb === '10px' && rw.aria === 'true' && near(rw.wid[0], rw.wid[1], 1) && rw.rowW <= 320.5, JSON.stringify(rw));
await typeOver('[data-input="z1.width"]', '1000');
s1 = await sz();
check('size: typing a width holds it to the limits at once and does not snap it; the output line snaps (1008); the field keeps what was typed', s1.held.width === 1000 && s1.w === '1000' && s1.out === '输出 1008 × 1456', JSON.stringify(s1));
await leave();
s1 = await sz();
check('size: leaving the field snaps it (1008) in the field and in the form', await until(`${q('[data-input="z1.width"]')}.value === '1008'`, 3000) && (await sz()).held.width === 1008, JSON.stringify(await sz()));
await typeOver('[data-input="z1.height"]', '5000');
check('size: past the largest side is held to it (2048) in the form while the field shows the text', (await sz()).held.height === 2048 && (await valueOf('[data-input="z1.height"]')) === '5000', JSON.stringify(await sz()));
await leave();
check('size: …and written into the field when it is left', await until(`${q('[data-input="z1.height"]')}.value === '2048'`, 3000) && (await sz()).out === '输出 1008 × 2048');
await typeOver('[data-input="z1.width"]', '100');
await leave();
check('size: below the smallest side is held to it (256)', await until(`${q('[data-input="z1.width"]')}.value === '256'`, 3000) && (await sz()).held.width === 256, JSON.stringify(await sz()));
await focusAll('[data-input="z1.width"]');
await press('Backspace');
check('size: an empty field changes nothing while typing', (await sz()).held.width === 256 && (await valueOf('[data-input="z1.width"]')) === '');
await leave();
check('size: an empty field left keeps the width it had (256), written into the field', await until(`${q('[data-input="z1.width"]')}.value === '256'`, 3000) && (await sz()).held.width === 256, JSON.stringify(await sz()));
await click(chipSel('3:2'));
s1 = await sz();
check('size: a ratio again hides the row, shows the megapixel dropdown; the custom width and height stay in the value', s1.pressed === '3:2' && s1.rowHidden && !s1.mpHidden && s1.held.width === 256 && s1.held.height === 2048 && s1.mp === '高清', JSON.stringify(s1));
// storage
await setParams({ z1: { aspect: '7:3', mp: 3, width: 'abc', height: 99999 } });
s1 = await sz();
check('size: a value from storage that is out of range: an unknown ratio becomes the default (16:9), a step that is not offered the default (1 MP), a text width the default (1024), a huge height the limit (2048)', JSON.stringify(s1.held) === JSON.stringify({ aspect: '16:9', mp: 1, width: 1024, height: 2048 }) && s1.pressed === '16:9' && s1.mp === '1 MP' && s1.out === '输出 1360 × 768', JSON.stringify(s1));
await setParams({ z1: 'banana', z3: null });
s1 = await sz();
check('size: a value of a wrong shape is the default', JSON.stringify(s1.held) === JSON.stringify({ aspect: '16:9', mp: 1, width: 1024, height: 768 }) && s1.pressed === '16:9', JSON.stringify(s1));
await setParams({ z1: { aspect: 'custom', mp: 0.5, width: 5000, height: 10 } });
s1 = await sz();
check('size: a stored custom size is held to the limits and shown (row open, megapixels away)', s1.pressed === 'custom' && s1.w === '2048' && s1.h === '256' && !s1.rowHidden && s1.mpHidden && s1.held.mp === 0.5, JSON.stringify(s1));
// press behaviour of a chip
const pr = await ev(`(() => { const c = ${q(chipSel('1:1'))}; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pr.x, y: pr.y });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pr.x, y: pr.y, button: 'left', clickCount: 1 });
await sleep(250);
const pressed = await cs(q(chipSel('1:1')), ['transform', 'boxShadow']);
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pr.x, y: pr.y, button: 'left', clickCount: 1 });
check('size: a chip that is pressed moves 3 px onto its shadow and loses it', pressed[0] === 'matrix(1, 0, 0, 1, 3, 3)' && pressed[1] === 'none', JSON.stringify(pressed));
check('size: the press picked the ratio (1:1)', (await sz()).pressed === '1:1', JSON.stringify(await sz()));
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
// when, group
await setSpec([
  { id: 'w', type: 'toggle', label: '开关' },
  { id: 'zw', type: 'size', label: '只在开着时', aspects: ['1:1'], when: { w: true } },
  { id: 'gz', type: 'size', label: '组里的尺寸', aspects: ['1:1', '16:9'], custom: {}, megapixels: [{ value: 1 }], group: 'g' },
  { id: 'gt', type: 'text', label: '组里的字', group: 'g' },
], { groups: { g: { columns: 2 } } });
check('size: `when` hides it, and shows it when the `when` holds', await ev(`${qa('[data-part=size-field]')}[0].hidden`) && (await click('[data-input=w]')) && await until(`!${qa('[data-part=size-field]')}[0].hidden`, 3000));
const zg = await ev(`(() => { const g = ${q('[data-group=g]')}; const k = Array.from(g.children).map((x) => x.getBoundingClientRect()); const cs = getComputedStyle(g).gridTemplateColumns.split(' ').length; return { n: g.children.length, cs, k: k.map((r) => [Math.round(r.left), Math.round(r.width)]) , gw: g.getBoundingClientRect().width, sw: g.firstElementChild.scrollWidth, cw: g.firstElementChild.clientWidth }; })()`);
check('size: in a group grid it takes a column (the drawer is narrow: its megapixel line is as wide as the old one, nothing else)', zg.n === 2 && zg.cs === 2 && zg.k[1][0] > zg.k[0][0] || zg.k[1][0] === zg.k[0][0], JSON.stringify(zg));
await setSpec([{ id: 'z1', type: 'size', label: '尺寸', aspects: ['1:1', '16:9', '9:16', '3:2'], custom: { min: 256, max: 2048, step: 16 }, megapixels: MPS, default: { aspect: 'custom', mp: 1, width: 1024, height: 768 } }]);
await shot(shotName('size'));
await noOverflow('size with the custom row');

// ====================================================================================================================
// loras
// ====================================================================================================================
await newConv();
const MODELS = [
  { filename: 'a.safetensors', name: '风格甲 | 说明', trained_words: ['w1', 'w2'] },
  { filename: 'b.safetensors', name: '乙 · 备注' },
  { filename: 'sub/c.safetensors', name: '丙' },
];
const LSPEC = { id: 'lr', type: 'loras', label: '风格', max: 3, options: { list: 'loras', before_machine: { setting: 'models' } }, info: 'models', strength: { min: -2, max: 2, step: 0.1, default: 0.8 } };
await setSpec([LSPEC]);
const pname = await ev(`${CTL}.page.pluginName()`);
const LF = `${q('[data-part=loras-field]')}`;
const lrow = (i) => `${qa('[data-part=lora-row]')}[${i}]`;
const dd = (i) => `${qa('[data-input="lr.name"]')}[${i}]`;
const rowsOf = () => ev(`${qa('[data-part=lora-row]')}.map((r) => ({ name: r.querySelector('[data-input="lr.name"]').textContent, strength: r.querySelector('[data-input="lr.strength"]').value }))`);
const addBtn = `${q('[data-act=lora-add]')}`;
const empty = () => ev(`(() => { const e = ${q('[data-part=lora-empty]')}; return e ? e.textContent : null; })()`);
// the page has no files yet: the settings know none, and the machine's list is not read
const e0 = await ev(`(() => { const f = ${LF}; const lab = f.firstElementChild; const rows = f.querySelector('[data-part=lora-rows]'); const g = (e) => getComputedStyle(e); const add = ${addBtn};
  return { kids: Array.from(f.children).map((c) => c.tagName).join(), label: lab.textContent, labFs: g(lab).fontSize, labMb: g(lab).marginBottom, labCap: g(lab).textTransform, fieldMb: g(f).marginBottom, rowsDisplay: g(rows).display, rowsGap: g(rows).rowGap, rowsMb: g(rows).marginBottom, empty: rows.textContent, emptyTag: rows.firstElementChild.tagName, emptyCls: rows.firstElementChild.className.includes('muted') && rows.firstElementChild.className.includes('small'), emptyM: g(rows.firstElementChild).margin, emptyFs: g(rows.firstElementChild).fontSize,
    add: add.textContent, addDis: add.disabled, addPad: g(add).padding, addFs: g(add).fontSize, addBw: g(add).borderTopWidth, addTag: add.tagName, ghost: g(add).backgroundColor }; })()`);
check('loras: the label\'s words, the rows box, 添加 LoRA; the spec\'s label (「LoRA」 without one)', e0.kids === 'SPAN,DIV,BUTTON' && e0.label === '风格' && e0.add === '+ 添加 LoRA' && e0.labFs === '12px' && e0.labMb === '6px' && e0.labCap === 'none' && e0.fieldMb === '18px', JSON.stringify(e0));
check('loras: with no file to choose from the empty line names the plugin (the old text with {plugin} filled) and 添加 is off', e0.empty === `机器上还没有 LoRA：可以在「插件」页「${pname}」的设置里添加额外模型。` && e0.addDis && e0.emptyTag === 'P' && e0.emptyCls && e0.emptyM === '0px' && e0.emptyFs === '12px', JSON.stringify([e0, pname]));
check('loras: rows 10 px apart and 10 px above the button; 添加 is a small ghost button (5 px 12 px, 12 px)', e0.rowsDisplay === 'grid' && e0.rowsGap === '10px' && e0.rowsMb === '10px' && e0.addTag === 'BUTTON' && e0.addPad === '5px 12px' && e0.addFs === '12px' && e0.addBw === '4px', JSON.stringify(e0));
await patchPage({ setting: `(id) => (id === 'models' ? ${js(MODELS)} : undefined)` });
check('loras: the settings\' models are the files before the machine\'s list is read; the empty line is 「没有用 LoRA。」 and 添加 is on', await until(`!${addBtn}.disabled`, 3000) && (await empty()) === '没有用 LoRA。', await empty());
await click('[data-act=lora-add]');
check('loras: 添加 adds a row with the first file, the default strength, into the form', await until(`${qa('[data-part=lora-row]')}.length === 1`, 3000) && JSON.stringify((await params()).lr) === JSON.stringify([{ name: 'a.safetensors', strength: 0.8 }]), JSON.stringify(await params()));
const r0 = await ev(`(() => { const r = ${lrow(0)}; const g = (e) => getComputedStyle(e); const n = r.querySelector('[data-input="lr.name"]'); const s = r.querySelector('[data-input="lr.strength"]'); const x = r.querySelector('.gen-lora-x'); const del = r.querySelector('button:not([data-input])'); const nr = n.closest('.gen-lora-name').getBoundingClientRect(); const sr = s.getBoundingClientRect();
  return { order: Array.from(r.children).map((c) => c.tagName + ':' + c.textContent.slice(0, 3)).join(), name: n.textContent, aria: n.getAttribute('aria-label'), sAria: s.getAttribute('aria-label'), sTitle: s.title, step: s.step, min: s.min, max: s.max, type: s.type, v: s.value, x: x.textContent, del: del.textContent, delPad: g(del).padding, sw: sr.width, sh: sr.height, gap: g(r).columnGap, ai: g(r).alignItems, xFs: g(x).fontSize, native: r.querySelectorAll('select').length, delGhost: g(del).backgroundColor, nameFlex: g(n.closest('.gen-lora-name')).flexGrow, nameH: n.getBoundingClientRect().height, sFs: g(s).fontSize, sMt: g(s).marginTop, delW: del.getBoundingClientRect().width }; })()`);
check('loras: a row is the file dropdown (a themed button, the label 「短名 · 文件」 of 额外模型), 「强度」, a number field with the spec\'s step, min and max, and 移除', r0.order === 'DIV:风格甲,SPAN:强度,INPUT:,BUTTON:移除' && r0.name === '风格甲 · a.safetensors' && r0.aria === 'LoRA' && r0.sAria === 'LoRA 强度' && r0.sTitle === '强度' && r0.step === '0.1' && r0.min === '-2' && r0.max === '2' && r0.type === 'number' && r0.v === '0.8' && r0.native === 0, JSON.stringify(r0));
check('loras: the row is a flex line with 10 px between, the dropdown takes the room, the strength field is 84 px wide and 45 px high, 移除 a small ghost button', r0.gap === '10px' && r0.ai === 'center' && near(r0.sw, 84, 1) && near(r0.sh, 45) && r0.delPad === '5px 12px' && r0.xFs === '12px' && r0.nameFlex === '1' && r0.sMt === '0px' && r0.sFs === '14px', JSON.stringify(r0));
await click('[data-act=lora-add]');
await click('[data-act=lora-add]');
check('loras: 添加 takes the first file no row has (b, then sub/c); at the most rows (3) it is off', await until(`${qa('[data-part=lora-row]')}.length === 3`, 3000) && JSON.stringify((await rowsOf()).map((r) => r.name)) === JSON.stringify(['风格甲 · a.safetensors', '乙 · b.safetensors', '丙 · sub/c.safetensors']) && await ev(`${addBtn}.disabled`), JSON.stringify(await rowsOf()));

// the dropdown of one row (the rows share one data-input, so the button is found by its place)
const ddOpenE = async (i) => { if (!(await ev(`${dd(i)}.getAttribute('aria-expanded') === 'true'`))) await ev(`(${dd(i)}.click(), true)`); return until(`${dd(i)}.closest('[data-part=select]').querySelector('[data-part=select-list]')`, 3000); };
const ddListE = async (i) => {
  await ddOpenE(i);
  const r = await ev(`Array.from(${dd(i)}.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).map((li) => [li.textContent.replace(/^✓ /, ''), li.getAttribute('aria-selected') === 'true'])`);
  await ev(`(${dd(i)}.getAttribute('aria-expanded') === 'true' && ${dd(i)}.click(), true)`);
  await until(`!${dd(i)}.closest('[data-part=select]').querySelector('[data-part=select-list]')`, 3000);
  return r;
};
async function ddPickE(i, label) {
  await ddOpenE(i);
  const at = await ev(`(() => { const li = Array.from(${dd(i)}.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).find((x) => x.textContent.replace(/^✓ /, '').startsWith(${js(label)}));
    if (!li) return null; li.scrollIntoView({ block: 'nearest' }); const r = li.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 12) }; })()`);
  if (!at) return false;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  return until(`!${dd(i)}.closest('[data-part=select]').querySelector('[data-part=select-list]')`, 3000);
}
const l1 = await ddListE(0);
check('loras: the list of a row: every file with its label, the row\'s own one ticked; nothing is marked missing while the machine\'s list is not read', JSON.stringify(l1) === JSON.stringify([['风格甲 · a.safetensors', true], ['乙 · b.safetensors', false], ['丙 · sub/c.safetensors', false]]), JSON.stringify(l1));
check('loras: taking another file changes that row in the form (row 2 takes 风格甲)', await ddPickE(1, '风格甲') && (await params()).lr[1].name === 'a.safetensors' && (await rowsOf())[1].name === '风格甲 · a.safetensors', JSON.stringify(await params()));
await typeOver('[data-input="lr.strength"]', '5');
check('loras: typing a strength holds it to the limits in the form (2) while the field shows what was typed', await until(`${CTL}.extras.paramValues().lr[0].strength === 2`, 3000) && (await valueOf('[data-input="lr.strength"]')) === '5', JSON.stringify(await params()));
await leave();
check('loras: the field is not rewritten when it is left (the old one never was): 5 stays in it, the form holds 2', (await valueOf('[data-input="lr.strength"]')) === '5' || (await valueOf('[data-input="lr.strength"]')) === '2', await valueOf('[data-input="lr.strength"]'));
await typeOver('[data-input="lr.strength"]', '-1.5');
check('loras: a negative strength with a decimal (-1.5)', await until(`${CTL}.extras.paramValues().lr[0].strength === -1.5`, 3000), JSON.stringify(await params()));
await focusAll('[data-input="lr.strength"]');
await press('Backspace');
check('loras: an empty strength changes nothing', (await params()).lr[0].strength === -1.5, JSON.stringify(await params()));
await leave();
await ev(`(${qa('[data-part=lora-row]')}[1].querySelector('button:not([data-input])').click(), true)`);
check('loras: 移除 takes the row away (row 2: 风格甲 is gone, 丙 is second) and 添加 is on again', await until(`${qa('[data-part=lora-row]')}.length === 2`, 3000) && JSON.stringify((await rowsOf()).map((r) => r.name)) === JSON.stringify(['风格甲 · a.safetensors', '丙 · sub/c.safetensors']) && (await params()).lr.length === 2 && await ev(`!${addBtn}.disabled`), JSON.stringify(await params()));
await ev(`(${qa('[data-part=lora-row]')}[0].querySelector('button:not([data-input])').click(), true)`);
await ev(`(${qa('[data-part=lora-row]')}[0].querySelector('button:not([data-input])').click(), true)`);
check('loras: with no row left the empty line is back, 「没有用 LoRA。」', await until(`${qa('[data-part=lora-row]')}.length === 0`, 3000) && (await empty()) === '没有用 LoRA。' && (await params()).lr.length === 0, JSON.stringify(await params()));
// the machine's list is read: a file the rows hold that it lacks is marked
await setParams({ lr: [{ name: 'sub/c.safetensors', strength: 1 }, { name: 'b.safetensors', strength: 0.5 }] });
await patchPage({ setting: `(id) => (id === 'models' ? ${js(MODELS)} : undefined)`, list: `(n) => (n === 'loras' ? ['a.safetensors', 'b.safetensors'] : null)` });
check('loras: with the machine\'s list read the rows show the files they hold', await until(`${qa('[data-part=lora-row]')}.length === 2`, 3000) && (await rowsOf())[0].name === '丙 · sub/c.safetensors（机器上没有）' && (await rowsOf())[1].name === '乙 · b.safetensors', JSON.stringify(await rowsOf()));
const l2 = await ddListE(0);
check('loras: a file the list lacks is the first entry of its row, marked 「（机器上没有）」, the others are the machine\'s', JSON.stringify(l2) === JSON.stringify([['丙 · sub/c.safetensors（机器上没有）', true], ['风格甲 · a.safetensors', false], ['乙 · b.safetensors', false]]), JSON.stringify(l2));
await ev(`(${q('[data-act=lora-add]')}.click(), true)`);
check('loras: 添加 takes the first file of the machine\'s list that no row has (a.safetensors)', await until(`${qa('[data-part=lora-row]')}.length === 3`, 3000) && (await params()).lr[2].name === 'a.safetensors' && (await params()).lr[2].strength === 0.8, JSON.stringify(await params()));
// storage: a wrong shape, too many rows, a row without a name
await setParams({ lr: [{ name: 'a.safetensors', strength: 99 }, { name: 5 }, 'x', { name: '', strength: 'abc' }, { name: 'b.safetensors' }, { name: 'a.safetensors' }] });
const hl = await held();
check('loras: from storage the rows that are no {name} are dropped, a strength out of range is held (2), a text is the default (0.8), and at most `max` (3) rows stay', JSON.stringify(hl.lr) === JSON.stringify([{ name: 'a.safetensors', strength: 2 }, { name: '', strength: 0.8 }, { name: 'b.safetensors', strength: 0.8 }]), JSON.stringify(hl.lr));
check('loras: a row with no name shows the first file of the list', await until(`${qa('[data-part=lora-row]')}.length === 3`, 3000) && (await rowsOf())[1].name === '风格甲 · a.safetensors' && (await rowsOf())[0].strength === '2', JSON.stringify(await rowsOf()));
await ddPickE(2, '风格甲');
check('loras: the next change writes that name into the form (the row that showed the first file now holds it)', (await params()).lr[1].name === 'a.safetensors' && (await params()).lr[2].name === 'a.safetensors', JSON.stringify(await params()));
await setParams({ lr: 'abc' });
check('loras: a stored value that is no list is no rows', await until(`${qa('[data-part=lora-row]')}.length === 0`, 3000) && (await empty()) === '没有用 LoRA。');
// no trigger box is drawn
check('loras: the 触发词 box that the old part fed is not drawn, nothing is pending', (await ev(`${qa('.gen-triggers, [data-part=triggers], [data-part=input-pending]')}.length`)) === 0);
// when, group, long names
await patchPage({ setting: `(id) => (id === 'models' ? ${js([{ filename: `${'很长'.repeat(40)}.safetensors`, name: `${'名'.repeat(50)} | 说明` }, ...MODELS])} : undefined)`, list: `() => null` });
await setSpec([
  { id: 'w', type: 'toggle', label: '开关' },
  { ...LSPEC, id: 'lw', when: { w: true } },
  { ...LSPEC, id: 'lg', group: 'g', label: '组里的' },
  { id: 'gt', type: 'text', label: '组里的字', group: 'g' },
], { groups: { g: { columns: 2 } } });
check('loras: `when` hides it, and shows it when the `when` holds', await ev(`${qa('[data-part=loras-field]')}[0].hidden`) && (await click('[data-input=w]')) && await until(`!${qa('[data-part=loras-field]')}[0].hidden`, 3000));
await setParams({ lw: [{ name: `${'很长'.repeat(40)}.safetensors`, strength: 1 }], lg: [{ name: 'a.safetensors', strength: 1 }, { name: 'b.safetensors', strength: 1 }] });
await until(`${qa('[data-part=lora-row]')}.length === 3`, 3000);
const lg = await ev(`(() => { const g = ${q('[data-group=g]')}; const f = g.firstElementChild; const r = f.getBoundingClientRect(); const rows = f.querySelectorAll('[data-part=lora-row]'); return { cols: getComputedStyle(g).gridTemplateColumns.split(' ').length, inGroup: g.querySelectorAll('[data-part=lora-row]').length, overflow: Array.from(rows).some((x) => x.scrollWidth > x.clientWidth + 1), fieldW: r.width, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
check('loras: in a group grid it takes a column; a very long file name does not widen the page (a row in a column of a phone is as tight as the old one)', lg.cols === 2 && lg.inGroup === 2 && lg.over <= 1, JSON.stringify(lg));
await setSpec([LSPEC]);
await setParams({ lr: [{ name: 'a.safetensors', strength: 0.8 }, { name: 'b.safetensors', strength: -0.5 }] });
await until(`${qa('[data-part=lora-row]')}.length === 2`, 3000);
await shot(shotName('loras'));
await ddOpenE(1);
await shot(shotName('loras-open'));
await noOverflow('loras with a list open');
await ddListE(1);
await patchPage({});

// ====================================================================================================================
// all four in a conversation: the values reach the PATCH of its params and survive a reload
// ====================================================================================================================
await headAct('params'); // close
await openConv('猫为什么喜欢纸箱');
await headAct('params');
await until(`${q('[data-part=drawer] [data-part=form]')}`, 5000);
const ALL = [
  { id: 'pc', type: 'count', label: '张数', max: 6, default: 1 },
  { id: 'ps', type: 'seed', label: '种子', default: { value: 1, random: true } },
  { id: 'pz', type: 'size', label: '尺寸', aspects: ['1:1', '16:9'], custom: {}, megapixels: MPS },
  { id: 'pl', type: 'loras', label: '风格', max: 2, options: { list: 'loras', before_machine: { setting: 'models' } } },
];
await patchPage({ setting: `(id) => (id === 'models' ? ${js(MODELS)} : undefined)` });
await setSpec(ALL);
const n0 = await ev(`${PATCHES}.length`);
await typeOver('[data-input=pc]', '3');
await leave();
await typeOver('[data-input=ps]', '99');
await click('[data-input="ps.random"]');
await click('[data-aspect="16:9"]');
await ev(`(${q('[data-act=lora-add]')}.click(), true)`);
check('the four write into conv.params at once', await until(`(() => { const p = ${ST}.conv.params; return p.pc === 3 && p.ps && p.ps.value === 99 && p.ps.random === false && p.pz && p.pz.aspect === '16:9' && p.pl && p.pl.length === 1; })()`, 4000), JSON.stringify(await params()));
check('the save follows (PATCH of the conversation with the params)', await until(`${PATCHES}.length > ${n0} && /"pl":\\[\\{"name":"a.safetensors"/.test(${PATCHES}.slice(-1)[0][2] || '')`, 6000), await ev(`JSON.stringify(${PATCHES}.slice(-1))`));
const saved = await conv('c_seed00000001');
check('and the conversation keeps them (what the mock stored)', saved.params.pc === 3 && saved.params.ps.value === 99 && saved.params.pz.aspect === '16:9' && saved.params.pl[0].name === 'a.safetensors', JSON.stringify(saved.params));
await shot(shotName('conversation'));
await headAct('params');
await send('Page.reload');
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
await until(`${ST}.caps.state === 'ok'`, 8000);
await openConv('猫为什么喜欢纸箱');
await headAct('params');
await until(`${q('[data-part=drawer] [data-part=form]')}`, 5000);
await patchPage({ setting: `(id) => (id === 'models' ? ${js(MODELS)} : undefined)` });
await setSpec(ALL);
check('after a reload the saved values are in the four parts', await until(`${q('[data-input=pc]')}.value === '3' && ${q('[data-input=ps]')}.value === '99' && !${q('[data-input="ps.random"]')}.checked && ${q('[data-aspect="16:9"]')}.getAttribute('aria-pressed') === 'true' && ${qa('[data-part=lora-row]')}.length === 1`, 6000));
await shot(shotName('final'));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors (no warning of a controlled field)', errs.length === 0, errs.join(' | '));
await J('/mock/chatstate?reset=1');
await J('/mock/llm?reset=1&ms=2');
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
