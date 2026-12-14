// The machines of a page whose plugin has its own UI (MOSS 生图 and ComfyUI; static/components.js machineBar):
// every held machine is a row under the title, a radio button picks the one the page uses, each row has its
// own 打开 ComfyUI; above the rows, once per browser, the page's web_ui_hint with 打开 ComfyUI and 知道了.
// A page of a plugin without a UI of its own (对话模型) keeps the one picker.
// usage: MOCK_CHAT=1 node cdp_machines.mjs <out-dir> [phone] [dark]   (fresh mock via run_check.sh)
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
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 500)); };
// window.open is noted, not followed: the check stays on the panel's page
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (_) {}
  window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; };` });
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
const mock = async (path, init) => (await fetch(`${BASE}${path}`, init)).json().catch(() => ({}));
const C = '[data-plugin=moss-image]';
const P = `PAGES.get('moss-image')`;
const A100 = 'default/grab-1765341021';
const L4 = 'default/l4-1213-1911';
const HINT_KEY = 'cg-webui-hint:moss-image';
const rows = () => ev(`Array.from(document.querySelectorAll('${C} .gen-mrow')).map((r) => ({ key: r.dataset.key, on: r.classList.contains('on'), checked: r.querySelector('input').checked,
  name: r.querySelector('.gen-mname').textContent, chip: r.querySelector('.mon-state').textContent, chipClass: r.querySelector('.mon-state').className,
  open: r.querySelector('.gen-mopen').hidden ? '' : r.querySelector('.gen-mopen').textContent, gone: r.classList.contains('gone') }))`);
const tip = () => ev(`(() => { const t = document.querySelector('${C} [data-part=webui-tip]'); return { shown: !!t && !t.hidden, text: t ? t.querySelector('.gen-tip-text').textContent : '',
  buttons: t ? Array.from(t.querySelectorAll('button')).map((x) => x.textContent) : [] }; })()`);
// the bar's note, when it can be seen
const note = () => ev(`(() => { const n = document.querySelector('${C} .gen-note:not([data-part])'); return n && n.getClientRects().length ? n.textContent : ''; })()`);
const centerOf = (expr) => ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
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
  await sleep(300);
};
const G4 = 'default/grab-1765344444';
const T4 = 'awork1234/grab-1765362222';
const ready = async () => {
  await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${P}.ready() && document.querySelectorAll('${C} .gen-mrow').length > 0`, 30000, 250);
  await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);
  await sleep(500);
};
const reload = async () => { await send('Page.reload'); await ready(); };
const of = (list, key) => list.find((r) => r.key === key) || {};

await send('Page.navigate', { url: `${BASE}/#create/moss-image` });
await ready();

// ---------- the mock's three machines: a row each, the hint above them ----------
const r1 = await rows();
const lay1 = await ev(`(() => { const q = (s) => document.querySelector('${C} ' + s); const rc = (e) => e.getBoundingClientRect();
  const title = rc(q('h2')), box = rc(q('.gen-machine-box')), tipR = rc(q('[data-part=webui-tip]')), list = rc(q('[data-part=machines]')), modes = rc(q('.gen-modes')), card = rc(q('.gen-card'));
  return { select: !!q('select[data-part=machine]'), under: box.top >= title.bottom - 1, tipFirst: tipR.bottom <= list.top + 1, aboveModes: list.bottom <= modes.top + 1,
    wide: Math.round(box.width) >= Math.round(card.width) - 80, legend: q('.gen-machines-legend').hidden ? '' : q('.gen-machines-legend').textContent, group: q('[data-part=machines]').getAttribute('role') }; })()`);
check('every held machine is a row, in the panel\'s order', JSON.stringify(r1.map((r) => r.key)) === JSON.stringify([A100, G4, T4]), JSON.stringify(r1.map((r) => r.key)));
check('the machine with ComfyUI: picked, ComfyUI 运行中, its own 打开 ComfyUI', r1[0].on && r1[0].checked && r1[0].chip === 'ComfyUI 运行中' && r1[0].chipClass.includes('ok') && r1[0].open === '打开 ComfyUI'
  && r1[0].name === 'GPU A100（高内存） · grab-1765341021 · 默认账号', JSON.stringify(r1[0]));
check('one without the plugin: 未部署, nothing to open; one that deploys: its progress', r1[1].chip === '未部署' && r1[1].open === '' && !r1[1].on && r1[2].chip === 'ComfyUI 部署中（62%）' && r1[2].chipClass.includes('running') && r1[2].open === '', JSON.stringify(r1.slice(1)));
check('the rows replace the picker: under the title, as wide as the card, above the ways to generate', !lay1.select && lay1.under && lay1.wide && lay1.aboveModes && lay1.group === 'radiogroup', JSON.stringify(lay1));
check('several machines: a line says what picking does', lay1.legend.includes('选中的那台') && lay1.legend.includes('ComfyUI'), JSON.stringify(lay1));
const t1 = await tip();
check('the hint, once: the page\'s web_ui_hint above the rows, 打开 ComfyUI and 知道了', t1.shown && lay1.tipFirst && t1.text.includes('素材库') && t1.text.includes('ComfyUI') && JSON.stringify(t1.buttons) === JSON.stringify(['打开 ComfyUI', '知道了']), JSON.stringify([t1, lay1]));
check('the picked machine answers to the picker\'s names (state, open)', (await ev(`document.querySelector('${C} [data-part=state]').textContent === 'ComfyUI 运行中' && document.querySelector('${C} [data-part=open]').textContent === '打开 ComfyUI' && document.querySelectorAll('${C} [data-part=state]').length === 1`)));
await shot(join(out, 'rows.png'));

// 打开 ComfyUI in the hint: the picked machine's UI, and the hint is not shown again
await press(await centerOf(`document.querySelector('${C} [data-act=tip-open]')`));
const o1 = await ev(`({ opened: window.__opened.slice(), seen: localStorage.getItem(${JSON.stringify(HINT_KEY)}) })`);
check('打开 ComfyUI in the hint opens the picked machine\'s ComfyUI', JSON.stringify(o1.opened) === JSON.stringify(['/p/default/grab-1765341021/moss-image/']), JSON.stringify(o1));
check('…and the hint goes, remembered in this browser', !(await tip()).shown && o1.seen === '1', JSON.stringify(o1));
await reload();
check('after a reload: no hint, the rows as before', !(await tip()).shown && (await rows()).length === 3);
// 知道了 does the same without opening anything
await ev(`(localStorage.removeItem(${JSON.stringify(HINT_KEY)}), true)`);
await reload();
check('a browser that has not seen it: the hint again', (await tip()).shown);
await press(await centerOf(`document.querySelector('${C} [data-act=tip-ok]')`));
check('知道了: the hint goes, nothing opens', !(await tip()).shown && (await ev(`window.__opened.length === 0 && localStorage.getItem(${JSON.stringify(HINT_KEY)}) === '1'`)));

// ---------- a machine is grabbed while the page is open ----------
await mock(`/mock/grab?account=default&name=l4-1213-1911&label=${encodeURIComponent('GPU L4')}`);
await until(`document.querySelectorAll('${C} .gen-mrow').length === 4`, 8000);
await sleep(300);
const r2 = await rows();
check('a machine grabbed: its row comes, 未部署; the pick stays', of(r2, L4).chip === '未部署' && of(r2, L4).open === '' && !of(r2, L4).on && of(r2, A100).on
  && of(r2, L4).name === 'GPU L4 · l4-1213-1911 · 默认账号', JSON.stringify(r2));
check('no hint for the new machine: it was seen', !(await tip()).shown);
// pick it with a press on its name
await press(await centerOf(`document.querySelector('${C} .gen-mrow[data-key="${L4}"] .gen-mname')`));
await until(`${P}.machineKey() === ${JSON.stringify(L4)}`, 5000);
await sleep(400);
const r3 = await rows();
const n3 = await note();
check('a press on a row picks its machine for the page (and it is remembered)', of(r3, L4).on && of(r3, L4).checked && r3.filter((r) => r.on || r.checked).length === 1 && (await ev(`localStorage.getItem('cg-page:moss-image:machine')`)) === L4, JSON.stringify(r3));
check('…not deployed there: the note offers to deploy on it', n3.includes('还没有部署在 l4-1213-1911 上') && n3.includes('在这台上部署「MOSS 生图」'), n3);
check('…the machine with ComfyUI keeps its own 打开 ComfyUI', of(r3, A100).open === '打开 ComfyUI' && of(r3, A100).chip === 'ComfyUI 运行中', JSON.stringify(r3));
await press(await centerOf(`document.querySelector('${C} .gen-mrow[data-key="${A100}"] .gen-mopen')`));
check('打开 ComfyUI of a row that is not picked: that machine\'s ComfyUI, the pick stays', JSON.stringify(await ev(`window.__opened`)) === JSON.stringify(['/p/default/grab-1765341021/moss-image/']) && (await ev(`${P}.machineKey()`)) === L4, JSON.stringify(await ev(`window.__opened`)));

// deploy on the new machine from the page
await ev(`(document.querySelector('${C} .gen-note:not([data-part]) > button').click(), true)`);
await until(`(document.querySelector('${C} .gen-mrow[data-key="${L4}"] .mon-state') || {}).textContent.includes('部署中')`, 8000);
await mock(`/mock/instance?account=default&session=l4-1213-1911&plugin=moss-image&progress=40&step=${encodeURIComponent('下载模型')}`);
await until(`document.querySelector('${C} .gen-mrow[data-key="${L4}"] .mon-state').textContent.includes('40%')`, 5000);
const r4 = await rows();
check('while it deploys: the row says so with the progress', of(r4, L4).chip === 'ComfyUI 部署中（40%）' && of(r4, L4).chipClass.includes('running') && of(r4, L4).open === '', JSON.stringify(of(r4, L4)));
await shot(join(out, 'deploying.png'));
await mock('/mock/instance?account=default&session=l4-1213-1911&plugin=moss-image&phase=ready');
await until(`${P}.ready() && !document.querySelector('${C} .gen-mrow[data-key="${L4}"] .gen-mopen').hidden`, 8000);
const r5 = await rows();
check('ready: the row runs ComfyUI and has its own button; the note is gone', of(r5, L4).chip === 'ComfyUI 运行中' && of(r5, L4).open === '打开 ComfyUI' && (await note()) === '', JSON.stringify(r5));
await ev(`(window.__opened.length = 0, true)`);
await press(await centerOf(`document.querySelector('${C} .gen-mrow[data-key="${L4}"] .gen-mopen')`));
check('…and it opens that machine\'s ComfyUI', JSON.stringify(await ev(`window.__opened`)) === JSON.stringify(['/p/default/l4-1213-1911/moss-image/']), JSON.stringify(await ev(`window.__opened`)));
// the keyboard: the radio buttons are one group
const group = await ev(`(() => { const rs = Array.from(document.querySelectorAll('${C} .gen-mrow input[type=radio]')); return { names: new Set(rs.map((r) => r.name)).size, n: rs.length }; })()`);
check('the radio buttons are one group (arrow keys move the pick)', group.n === 4 && group.names === 1, JSON.stringify(group));

// ---------- the picked machine is let go ----------
await mock('/api/accounts/default/held/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'l4-1213-1911', force: false }) });
await mock(`/mock/push?event=instance&data=${encodeURIComponent(JSON.stringify({ account: 'default', session: 'l4-1213-1911', plugin: 'moss-image', state: null }))}`);
await mock(`/mock/push?event=agent&data=${encodeURIComponent(JSON.stringify({ account: 'default', session: 'l4-1213-1911', agent: null }))}`);
await until(`!${P}.machines().some((m) => m.key === ${JSON.stringify(L4)})`, 8000);
await sleep(600);
const r6 = await rows();
const n6 = await note();
const key6 = await ev(`${P}.machineKey()`);
check('the picked machine let go: its row says so and the note asks for another, or the page took one that runs', key6 === L4
  ? of(r6, L4).gone && of(r6, L4).chip === '机器已释放' && of(r6, L4).on && n6.includes('请在上面换一台机器') : !r6.some((r) => r.key === L4) && of(r6, key6).on, JSON.stringify([key6, r6, n6]));
await shot(join(out, 'released.png'));

// one machine only: no line about picking (the page's own list, cut down here)
await ev(`(() => { state.machines = state.machines.filter((m) => m.session === 'grab-1765341021'); pageOnMachines(); return true; })()`);
await sleep(300);
check('one machine only: one row, no line about picking', await ev(`document.querySelectorAll('${C} .gen-mrow:not(.gone)').length === 1 && (document.querySelector('${C} .gen-machines-legend').hidden || document.querySelectorAll('${C} .gen-mrow').length > 1)`));

// ---------- a plugin without a UI of its own keeps the one picker ----------
await ev(`(activateTab('create/llama-chat'), true)`);
await until(`!!document.querySelector('[data-plugin=llama-chat] select[data-part=machine]')`, 8000);
const chat = await ev(`({ select: !!document.querySelector('[data-plugin=llama-chat] select[data-part=machine]'), rows: document.querySelectorAll('[data-plugin=llama-chat] .gen-mrow').length, tip: !!document.querySelector('[data-plugin=llama-chat] [data-part=webui-tip]') })`);
check('对话模型: one picker as before, no rows, no hint', chat.select && chat.rows === 0 && !chat.tip, JSON.stringify(chat));

if (phone) {
  await ev(`(activateTab('create/moss-image'), true)`);
  await sleep(400);
  const fit = await ev(`(() => { const card = document.querySelector('${C} .gen-card').getBoundingClientRect(); return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    inside: Array.from(document.querySelectorAll('${C} .gen-mrow, ${C} .gen-mrow button, ${C} .gen-mrow .mon-state')).filter((e) => e.getClientRects().length).every((e) => { const r = e.getBoundingClientRect(); return r.left >= card.left - 1 && r.right <= card.right + 1; }) }; })()`);
  check('phone: no overflow, the rows and their buttons inside the card', fit.over <= 1 && fit.inside, JSON.stringify(fit));
  await shot(join(out, 'phone.png'));
}
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
