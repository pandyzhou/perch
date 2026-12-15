// The pictures input of a plugin's form (web/src/pages/create/form/ImagesField.tsx, the old P.images of static/components.js). The plugin page
// that will hold it is not moved yet, so it is checked in the chat page's 参数 panel, the only place a PageForm is on screen today: four
// `images` inputs are put into the chat plugin's spec in the page's store (max 1; max 3 with `slots`; `library` with max 2; `accept` and a
// tiny `max_mb`), and the page object's `url` and `ready` are stood in for (the real plugin page has them; the chat page has not).
// Covered: what is drawn per state (empty, one, full), the words (drop zone, slot tags, titles, aria-labels, the file chooser's `accept`),
// files given to the hidden input with the browser's own means (DOM.setFileInputFiles), a wrong kind, a file too large, several at once,
// more than fit, 换一张 on a slot (the chooser's `multiple` and the slot it replaces), ×, the drop zone and the tools hidden when full, the
// thumbnail's address for a local file, a named picture and a 素材库 picture, the one retry after an error with ready() true and false, the
// 素材库 picker (the room it is given, the picks added), the object URLs (made and released: counted by wrapping URL.createObjectURL and
// URL.revokeObjectURL in the page; also what a change from outside releases, and that an item still in the value is never released), the
// value the form holds after each step, the sizes of the old style sheet as computed styles, the phone and the dark theme.
// What this does not reach, and what covers it instead:
//   - saving: the chat page keeps its 参数 per conversation as JSON, which a `File` cannot be; the checks stay on a new conversation and
//     assert on the form's value (ctl.extras.paramValues()). The real saving belongs to the plugin page
//   - the card's drop (a file dropped or pasted on the plugin page's card goes through addImageFiles): the part has no drop of its own, so a
//     synthetic drop on the zone is only checked to add nothing by itself and to reach the card; addImageFiles is tested in imagesInput.test.ts
//   - 换一张's chooser is not opened (a headless browser has no dialog): the click on the input is recorded instead (window.__clicks) and the
//     files are then given with DOM.setFileInputFiles; a full list that a 素材库 pick fills is in imagesInput.test.ts (the button is hidden then)
// usage: MOCK_CHAT=1 node web/cdp_formimages.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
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
async function setSpec(inputs, { defaults = {} } = {}) {
  await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s,
    modes: [{ id: 'chat', hint: '', defaults: ${js(defaults)}, override: {} }], groups: {}, advanced_label: '更多设置',
    inputs: ${js(inputs)}, reset: { label: '回到默认' } } }); return true; })()`);
  await until(`${q('[data-part=drawer] [data-part=form]')}`, 3000);
}
const held = () => ev(`${CTL}.extras.paramValues()`);
/** The form's value of one input, as names: a name, or `file:<name>` for a local one (the chat page keeps its values through a JSON copy, which empties a `File`: the name is looked up by the object URL). */
const valueOf = (id) => ev(`(${CTL}.extras.paramValues()[${js(id)}] || []).map((i) => i.file ? 'file:' + (window.__names[i.url] || '?') : i.name + (i.lib ? '@' + i.lib : ''))`);
const setParams = (o) => ev(`(() => { if (document.activeElement) document.activeElement.blur(); ${CTL}.store.setState({ newParams: ${js(o)} }); return true; })()`);
const colorOf = (cssVar) => ev(`(() => { const d = document.createElement('div'); d.style.color = 'var(${cssVar})'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);
const near = (a, c, d = 0.6) => Math.abs(a - c) <= d;
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? { id: t.id, msg: t.msg, type: t.type } : { id: 0, msg: '', type: '' }; })()`);

// ---------- the picture files: small and real, written into the out folder ----------
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64');
const FILES = {
  'a.png': PNG, 'b.png': PNG, 'c.png': PNG, 'd.png': PNG, 'e.webp': Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(30)]), 'f.jpg': Buffer.alloc(40, 1),
  'g.gif': GIF, 'note.txt': Buffer.from('not a picture'), 'pic.bmp': Buffer.alloc(40, 2), 'big.png': Buffer.concat([PNG, Buffer.alloc(4000)]),
};
for (const [n, d] of Object.entries(FILES)) writeFileSync(resolve(out, n), d);
const path = (n) => resolve(out, n);
/** Give files to a part's hidden input, the way a person's choice in the chooser does (the browser fires `change`). */
async function setFiles(id, names) {
  // a browser takes several files only for an input that is `multiple` (the part sets it when it opens the chooser; no chooser is opened here)
  if (names.length > 1) await ev(`(() => { ${q(`[data-input="${id}"]`)}.multiple = true; return true; })()`);
  const doc = await send('DOM.getDocument', { depth: 1 });
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: `[data-input="${id}"]` });
  await send('DOM.setFileInputFiles', { files: names.map(path), nodeId: node.nodeId });
}

// ---------- what the part draws ----------
const R = (id) => `${q(`[data-input="${id}"]`)}.closest('[data-part=inputs]')`;
const view = (id) => ev(`(() => { const r = ${R(id)}; const one = (s) => r.querySelector(s);
  const tiles = Array.from(r.querySelectorAll('[data-part=input-item]')).map((t) => ({ tag: t.querySelector('[data-part=input-slot]').textContent, src: t.querySelector('img').getAttribute('src'),
    retried: t.querySelector('img').dataset.retried || '', pick: t.querySelector('[data-part=input-pick]').title, x: t.querySelector('[data-part=input-remove]').textContent,
    xTitle: t.querySelector('[data-part=input-remove]').title, xAria: t.querySelector('[data-part=input-remove]').getAttribute('aria-label') }));
  const drop = one('[data-part=drop]'); const tools = one('[data-part=input-tools]'); const lib = one('[data-act=library]'); const f = one('input[type=file]');
  return { tiles, dropHidden: drop.hidden, dropText: drop.querySelector('span:not([aria-hidden])').textContent, role: drop.getAttribute('role'), tab: drop.tabIndex, icon: drop.querySelector('[aria-hidden=true]').textContent,
    tools: !!tools, toolsHidden: tools ? tools.hidden : null, lib: lib ? lib.textContent : null, libHidden: lib ? lib.hidden : null, accept: f.accept, fileHidden: f.hidden, fileType: f.type, multiple: f.multiple }; })()`);
const srcs = (id) => ev(`Array.from(${R(id)}.querySelectorAll('img')).map((i) => i.getAttribute('src'))`);
const counts = () => ev(`({ made: window.__made.length, revoked: window.__revoked.length })`);
const revokedUrls = () => ev(`window.__revoked.slice()`);
/** The tile button by a real mouse press (a file chooser needs a user's click; the page records it instead of opening one). */
async function mouseClick(sel) {
  const at = await ev(`(() => { const e = ${q(sel)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
}
const clicks = () => ev(`window.__clicks.slice()`);
const cs = (e, props) => ev(`(() => { const s = getComputedStyle(${e}); return ${js(props)}.map((p) => s[p]); })()`);

// ---------- start ----------
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `window.__made = []; window.__revoked = []; window.__clicks = []; window.__names = {};
  const mk = URL.createObjectURL.bind(URL); const rv = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (o) => { const u = mk(o); window.__made.push(u); window.__names[u] = o.name; return u; };
  URL.revokeObjectURL = (u) => { window.__revoked.push(u); return rv(u); };
  // no chooser in a headless browser: a click on a file input is recorded (which input, whether it takes several files)
  const ck = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__clicks.push([this.dataset.input, this.multiple]); return; } return ck.call(this); };`,
});
await fetch(`${BASE}/mock/llm?reset=1&ms=2`).then((r) => r.json());
await fetch(`${BASE}/mock/chatstate?reset=1`).then((r) => r.json());
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
await until(`${ST}.caps.state === 'ok'`, 8000);
await newConv();
await openParams();

// the page object's members the plugin page has: `url` (addresses: the named picture's thumbnail does not exist, its view does) and `ready()`
const VIEW = `data:image/png;base64,${PNG.toString('base64')}`;
await ev(`(() => { window.__ready = true; window.__urlLog = []; const p = ${CTL}.page;
  p.url = { libThumb: (path, m) => { window.__urlLog.push(['lib', path, m]); return '/api/library/thumb?path=' + encodeURIComponent(path) + '&v=' + (m || 0); },
    inputThumb: (n) => { window.__urlLog.push(['thumb', n]); return '/mock-none/thumb/' + n; }, inputView: (n) => { window.__urlLog.push(['view', n]); return ${js(VIEW)}; } };
  p.ready = () => window.__ready; return true; })()`);
const SPEC = [
  { id: 'one', type: 'images', label: '一张', max: 1 },
  { id: 'three', type: 'images', label: '三张', max: 3, slots: ['底图', '参考 {n}'] },
  { id: 'lib', type: 'images', label: '素材库', max: 2, library: true },
  { id: 'acc', type: 'images', label: '限制', max: 3, accept: ['gif', 'png'], max_mb: 0.001 },
];
await setSpec(SPEC);

// ====================================================================================================================
// empty
// ====================================================================================================================
const e1 = await view('one');
const e3 = await view('three');
const el = await view('lib');
const ea = await view('acc');
check('empty: no tile, the drop zone with its words, a plus, role button and tab stop; the file input is hidden with the kinds in `accept`',
  e1.tiles.length === 0 && !e1.dropHidden && e1.dropText === '点击选择图片、拖进来，或直接 Ctrl+V 粘贴' && e1.icon === '+' && e1.role === 'button' && e1.tab === 0
  && e1.fileHidden && e1.fileType === 'file' && e1.accept === 'image/png,image/jpeg,image/webp', JSON.stringify(e1));
check('empty: `accept` of a spec is its kinds (gif, png); no tools without `library`, the button with it', ea.accept === 'image/gif,image/png' && !e1.tools && !e3.tools && el.tools && el.lib === '从素材库选' && !el.libHidden && !el.toolsHidden, JSON.stringify([ea.accept, el]));
check('empty: nothing is held (the form\'s value is empty for each)', (await valueOf('one')).length === 0 && (await valueOf('three')).length === 0, JSON.stringify(await held()));
const dataInputs = await ev(`${qa('[data-part=inputs] input[type=file]')}.map((i) => i.dataset.input).join()`);
check('empty: the input\'s id is `data-input` of the file input (one each, in the order of the spec)', dataInputs === 'one,three,lib,acc', dataInputs);
// sizes
const sz = await ev(`(() => { const r = ${R('one')}; const d = r.querySelector('[data-part=drop]'); const i = d.querySelector('[aria-hidden=true]'); const g = (e) => getComputedStyle(e);
  return { rootMb: g(r).marginBottom, dMin: g(d).minHeight, dPad: g(d).padding, dBorder: g(d).borderTopWidth + ' ' + g(d).borderTopStyle, dGap: g(d).columnGap, dJc: g(d).justifyContent, dTa: g(d).textAlign, dCur: g(d).cursor, dBg: g(d).backgroundImage.slice(0, 22),
    iW: i.getBoundingClientRect().width, iH: i.getBoundingClientRect().height, iBr: g(i).borderTopWidth, iRad: g(i).borderTopLeftRadius, iFs: g(i).fontSize, iFw: g(i).fontWeight, listMb: g(r.querySelector('[data-part=input-list]')).marginBottom,
    dH: d.getBoundingClientRect().height }; })()`);
check('the sizes of the old sheet, empty: 18 px under the part, the zone 108 px high with a 4 px dashed frame, 18 px padding, 14 px between the plus and the words, the plus 40 px round with a 3 px frame',
  sz.rootMb === '18px' && sz.dMin === '108px' && sz.dBorder === '4px dashed' && sz.dPad === '18px' && sz.dGap === '14px' && sz.dJc === 'center' && sz.dTa === 'center' && sz.dCur === 'pointer' && sz.dBg.startsWith('repeating-linear') && sz.iW === 40 && sz.iH === 40
  && sz.iBr === '3px' && sz.iFs === '26px' && sz.iFw === '900' && sz.listMb === '0px' && sz.dH >= 108, JSON.stringify(sz));
await shot(shotName('empty'));
await noOverflow('empty');

// ====================================================================================================================
// one picture: a file given to the input
// ====================================================================================================================
let before = await counts();
await setFiles('one', ['a.png']);
check('one picture: a file chosen becomes a tile (the object URL of the file), the form holds it', await until(`${R('one')}.querySelectorAll('[data-part=input-item]').length === 1`, 4000) && JSON.stringify(await valueOf('one')) === '["file:a.png"]', JSON.stringify(await valueOf('one')));
let v = await view('one');
const made = await ev(`window.__made.slice(-1)[0]`);
check('one picture: the tile shows the object URL, the tag says 图片 1, the buttons have their titles and the × its aria-label', v.tiles[0].src === made && v.tiles[0].tag === '图片 1' && v.tiles[0].pick === '换一张' && v.tiles[0].x === '×' && v.tiles[0].xTitle === '移除' && v.tiles[0].xAria === '移除这张图', JSON.stringify(v));
check('one picture: max 1 is full: the drop zone is hidden', v.dropHidden === true && (await counts()).made === before.made + 1, JSON.stringify([v.dropHidden, await counts()]));
const t1 = await ev(`(() => { const r = ${R('one')}; const t = r.querySelector('[data-part=input-item]'); const p = t.querySelector('[data-part=input-pick]'); const tag = t.querySelector('[data-part=input-slot]'); const x = t.querySelector('[data-part=input-remove]');
  const g = (e) => getComputedStyle(e); const tr = t.getBoundingClientRect(); const xr = x.getBoundingClientRect(); const pr = p.getBoundingClientRect(); const gr = tag.getBoundingClientRect(); const img = p.querySelector('img');
  return { w: tr.width, h: tr.height, pos: g(t).position, pw: pr.width, ph: pr.height, pBorder: g(p).borderTopWidth, pShadow: g(p).boxShadow, pBg: g(p).backgroundColor, pPad: g(p).padding, pOver: g(p).overflow, fit: g(img).objectFit, imgW: img.getBoundingClientRect().width,
    tagPos: g(tag).position, tagFs: g(tag).fontSize, tagPad: g(tag).padding, tagBg: g(tag).backgroundColor, tagCol: g(tag).color, tagRot: g(tag).rotate, tagPe: g(tag).pointerEvents, tagLeft: tag.offsetLeft, tagTop: tag.offsetTop,
    xW: xr.width, xH: xr.height, xRad: g(x).borderTopLeftRadius, xBorder: g(x).borderTopWidth, xBg: g(x).backgroundColor, xCol: g(x).color, xFs: g(x).fontSize, xShadow: g(x).boxShadow, xR: tr.right - xr.right, xT: xr.top - tr.top,
    listGap: g(r.querySelector('[data-part=input-list]')).columnGap, listMb: g(r.querySelector('[data-part=input-list]')).marginBottom }; })()`);
const INK = await colorOf('--ink'); const PAPER = await colorOf('--paper'); const CORAL = await colorOf('--coral'); const CARD = await colorOf('--card'); const ONSTRONG = await colorOf('--on-strong');
check('the sizes of the old sheet, a tile: 132 px square, the button fills it with a 3 px frame, paper ground and a 4 px shadow, the picture covers it',
  t1.w === 132 && t1.h === 132 && t1.pos === 'relative' && t1.pw === 132 && t1.ph === 132 && t1.pBorder === '3px' && /4px 4px 0px/.test(t1.pShadow) && t1.pBg === PAPER && t1.pPad === '0px' && t1.pOver === 'hidden' && t1.fit === 'cover' && t1.imgW === 126, JSON.stringify(t1));
check('the sizes of the old sheet, the tag: 11 px, 1px 7px, ink on card, turned 3 degrees, 4 px left of and 10 px above the tile, it does not take the pointer',
  t1.tagPos === 'absolute' && t1.tagFs === '11px' && t1.tagPad === '1px 7px' && t1.tagBg === INK && t1.tagCol === CARD && t1.tagRot === '-3deg' && t1.tagPe === 'none' && t1.tagLeft === -4 && t1.tagTop === -10, JSON.stringify(t1));
check('the sizes of the old sheet, the ×: 28 px round, a 3 px frame, coral with white, 16 px, 2 px shadow, 11 px out of the tile\'s corner',
  t1.xW === 28 && t1.xH === 28 && t1.xRad === '999px' && t1.xBorder === '3px' && t1.xBg === CORAL && t1.xCol === ONSTRONG && t1.xFs === '16px' && /2px 2px 0px/.test(t1.xShadow) && near(t1.xR, -11) && near(t1.xT, -11), JSON.stringify(t1));
check('the sizes of the old sheet, the list: 16 px between tiles, 14 px under it while it has tiles', t1.listGap === '16px' && t1.listMb === '14px', JSON.stringify(t1));
await shot(shotName('one'));
await noOverflow('one picture');

// × releases the object URL and empties the value
before = await counts();
await ev(`(${R('one')}.querySelector('[data-part=input-remove]').click(), true)`);
check('×: the tile goes, the drop zone is back, the form holds nothing, the object URL was released once', await until(`${R('one')}.querySelectorAll('[data-part=input-item]').length === 0 && !${R('one')}.querySelector('[data-part=drop]').hidden`, 3000)
  && (await valueOf('one')).length === 0 && (await counts()).revoked === before.revoked + 1 && (await revokedUrls()).slice(-1)[0] === made, JSON.stringify([await counts(), made]));

// the drop zone: click and keys ask the chooser (once each), a drop on it is the card's
await mouseClick('[data-part=inputs]:has([data-input=one]) [data-part=drop]');
await ev(`(() => { ${R('three')}.querySelector('[data-part=drop]').focus(); return true; })()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', text: 'a' });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA' });
let ck = await clicks();
check('the drop zone: the first one of the page ("one") by a click, then Enter and Space on "three"; another key does nothing; `multiple` only where max > 1', JSON.stringify(ck) === '[["one",false],["three",true],["three",true]]', JSON.stringify(ck));
// a drop is the page's: the part adds nothing and the event reaches the card
const dropped = await ev(`(() => { const z = ${R('three')}.querySelector('[data-part=drop]'); let reached = false; const card = z.closest('[data-part=drawer]'); const h = () => { reached = true; }; card.addEventListener('drop', h);
  const dt = new DataTransfer(); dt.items.add(new File(['x'], 'z.png', { type: 'image/png' })); z.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); card.removeEventListener('drop', h); return reached; })()`);
check('a file dropped on the zone: the part adds nothing by itself (the card\'s drop does) and the event reaches the card', dropped && (await valueOf('three')).length === 0 && (await counts()).made === before.made, JSON.stringify([dropped, await valueOf('three')]));
// the drag over the card draws the zone as hovered (the page sets .drag-over on its card)
const HONEY = await colorOf('--honey');
const plain = await cs(`${R('three')}.querySelector('[data-part=drop]')`, ['backgroundColor', 'boxShadow']);
await ev(`(${R('three')}.closest('[data-part=drawer]').classList.add('drag-over'), true)`);
await sleep(250);
const over = await cs(`${R('three')}.querySelector('[data-part=drop]')`, ['backgroundColor', 'boxShadow', 'backgroundImage']);
await ev(`(${R('three')}.closest('[data-part=drawer]').classList.remove('drag-over'), true)`);
check('a drag over the card: the zone turns honey with a 4 px shadow (and goes back)', over[0] === HONEY && /4px 4px 0px/.test(over[1]) && plain[0] !== HONEY && plain[1] === 'none', JSON.stringify([plain, over]));
// the pointer over it
const dz = await ev(`(() => { const r = ${R('three')}.querySelector('[data-part=drop]').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 20 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dz.x, y: dz.y });
await sleep(250);
const hov = await cs(`${R('three')}.querySelector('[data-part=drop]')`, ['backgroundColor', 'boxShadow']);
check('the pointer over the zone: honey and a 4 px shadow', hov[0] === HONEY && /4px 4px 0px/.test(hov[1]), JSON.stringify(hov));
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });

// ====================================================================================================================
// several pictures, slots
// ====================================================================================================================
before = await counts();
await setFiles('three', ['a.png', 'b.png']);
check('several at once: both go in, in order (multiple files in one choice)', await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 2`, 4000) && JSON.stringify(await valueOf('three')) === '["file:a.png","file:b.png"]', JSON.stringify(await valueOf('three')));
v = await view('three');
check('slots: the first tag is 底图, the second 参考 2 (the last slot\'s words serve the rest)', v.tiles.map((t) => t.tag).join('|') === '底图|参考 2', JSON.stringify(v.tiles.map((t) => t.tag)));
check('with room left: the zone says 再加一张参考图（可选）：点击、拖进来或 Ctrl+V and stays', !v.dropHidden && v.dropText === '再加一张参考图（可选）：点击、拖进来或 Ctrl+V', JSON.stringify([v.dropHidden, v.dropText]));
await shot(shotName('slots'));
await setFiles('three', ['c.png']);
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 3`, 4000);
v = await view('three');
check('full (3 of 3): the third tag says 参考 3, the drop zone is hidden', v.tiles.length === 3 && v.tiles[2].tag === '参考 3' && v.dropHidden === true && JSON.stringify(await valueOf('three')) === '["file:a.png","file:b.png","file:c.png"]', JSON.stringify(v));
// more than fit: the new one takes the last place, the old one's URL is released
before = await counts();
const urlsBefore = await srcs('three');
await setFiles('three', ['d.png']);
await until(`${R('three')}.querySelectorAll('img')[2].getAttribute('src') !== ${js(urlsBefore[2])}`, 4000);
const afterFull = await counts();
check('a file given to a full list takes the last place; the object URL of the one it replaced is released', JSON.stringify(await valueOf('three')) === '["file:a.png","file:b.png","file:d.png"]' && afterFull.made === before.made + 1 && afterFull.revoked === before.revoked + 1 && (await revokedUrls()).slice(-1)[0] === urlsBefore[2], JSON.stringify([await valueOf('three'), before, afterFull]));
// several at once, more than fit
await ev(`(${R('three')}.querySelectorAll('[data-part=input-remove]')[2].click(), true)`);
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 2`, 3000);
before = await counts();
await setFiles('three', ['c.png', 'd.png']);
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 3`, 4000);
await until(`window.__made.length === ${before.made + 2}`, 3000);
const afterMore = await counts();
check('two files for one free place: the first fills it, the second takes the last place (the first one\'s URL is released), 3 tiles', JSON.stringify(await valueOf('three')) === '["file:a.png","file:b.png","file:d.png"]' && afterMore.revoked === before.revoked + 1, JSON.stringify([await valueOf('three'), before, afterMore]));

// 换一张
before = await counts();
const old1 = (await srcs('three'))[1];
await mouseClick(`[data-part=inputs]:has([data-input=three]) [data-part=input-item]:nth-child(2) [data-part=input-pick]`);
ck = await clicks();
check('换一张 on a slot asks the chooser for one file (not `multiple`) of that input', JSON.stringify(ck.slice(-1)[0]) === '["three",false]', JSON.stringify(ck.slice(-1)));
await setFiles('three', ['e.webp']);
await until(`${R('three')}.querySelectorAll('img')[1].getAttribute('src') !== ${js(old1)}`, 4000);
const afterRep = await counts();
check('the file replaces that slot only (the others stay), the old URL is released once', JSON.stringify(await valueOf('three')) === '["file:a.png","file:e.webp","file:d.png"]' && afterRep.revoked === before.revoked + 1 && (await revokedUrls()).slice(-1)[0] === old1, JSON.stringify([await valueOf('three'), before, afterRep]));
// the click on the drop zone clears the slot (a later add is not a replace)
await setFiles('three', ['b.png']);
await sleep(200);
check('a choice made for a replaced slot does not stay for the next choice (a full list: it takes the last place)', JSON.stringify(await valueOf('three')) === '["file:a.png","file:e.webp","file:b.png"]', JSON.stringify(await valueOf('three')));
// × in the middle
before = await counts();
const mid = (await srcs('three'))[1];
await ev(`(${R('three')}.querySelectorAll('[data-part=input-remove]')[1].click(), true)`);
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 2`, 3000);
v = await view('three');
check('×: the second goes and the tags move up (底图, 参考 2); the drop zone is back; its URL was released', JSON.stringify(await valueOf('three')) === '["file:a.png","file:b.png"]' && v.tiles.map((t) => t.tag).join('|') === '底图|参考 2' && !v.dropHidden && (await counts()).revoked === before.revoked + 1 && (await revokedUrls()).slice(-1)[0] === mid, JSON.stringify([await valueOf('three'), await counts()]));
await noOverflow('slots');

// ====================================================================================================================
// the kinds and the size
// ====================================================================================================================
let t0 = await toastNow();
before = await counts();
await setFiles('one', ['note.txt']);
await until(`(${CG}.toast ? ${CG}.toast.id : 0) > ${t0.id}`, 4000);
let tn = await toastNow();
check('a wrong kind: the toast says which are taken (PNG、JPG、WebP) as an error; nothing is added or made', tn.msg === '只支持 PNG、JPG、WebP 图片' && tn.type === 'error' && (await valueOf('one')).length === 0 && (await counts()).made === before.made, JSON.stringify(tn));
t0 = tn;
await setFiles('one', ['pic.bmp']);
await until(`(${CG}.toast ? ${CG}.toast.id : 0) > ${t0.id}`, 4000);
check('a bmp is no kind either', (await toastNow()).msg === '只支持 PNG、JPG、WebP 图片');
t0 = await toastNow();
await setFiles('acc', ['a.png', 'e.webp']);
await until(`${R('acc')}.querySelectorAll('[data-part=input-item]').length === 1`, 4000);
check('`accept` of the spec: the webp is left out, the png goes in (no toast: one of them was accepted)', JSON.stringify(await valueOf('acc')) === '["file:a.png"]' && (await toastNow()).id === t0.id, JSON.stringify([await valueOf('acc'), await toastNow()]));
t0 = await toastNow();
await setFiles('acc', ['e.webp']);
await until(`(${CG}.toast ? ${CG}.toast.id : 0) > ${t0.id}`, 4000);
check('only kinds the spec lists in the toast (GIF、PNG)', (await toastNow()).msg === '只支持 GIF、PNG 图片', JSON.stringify(await toastNow()));
t0 = await toastNow();
before = await counts();
await setFiles('acc', ['big.png']);
await until(`(${CG}.toast ? ${CG}.toast.id : 0) > ${t0.id}`, 4000);
tn = await toastNow();
check('a file over `max_mb` (0.001): the toast says 图片太大了（超过 0.001 MB）, as an error; nothing is added, no URL is made', tn.msg === '图片太大了（超过 0.001 MB）' && tn.type === 'error' && (await valueOf('acc')).length === 1 && (await counts()).made === before.made, JSON.stringify([tn, await counts()]));
await setFiles('acc', ['big.png', 'g.gif']);
await until(`${R('acc')}.querySelectorAll('[data-part=input-item]').length === 2`, 4000);
check('a large file and a good one in one choice: the large one is said, the good one goes in', JSON.stringify(await valueOf('acc')) === '["file:a.png","file:g.gif"]', JSON.stringify(await valueOf('acc')));
// the default size: 40 MB (the limit of a spec without max_mb is a number only a huge file reaches; the unit test has it)
await shot(shotName('limits'));

// ====================================================================================================================
// the thumbnails: named, 素材库, local; the retry
// ====================================================================================================================
await ev(`(() => { window.__urlLog = []; return true; })()`);
await setParams({ one: [{ name: 'cat.png' }], three: [{ name: 'u/x.png', lib: 'uploads/x.png', mtime: 7 }, { name: 'dog.png' }] });
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 2`, 4000);
await until(`${R('one')}.querySelector('img').dataset.retried === '1'`, 4000);
const th = await srcs('three');
const th1 = await srcs('one');
const log = await ev(`window.__urlLog`);
check('a named picture asks the page for its thumbnail; a 素材库 one for the library\'s (path and mtime)', th[0] === '/api/library/thumb?path=uploads%2Fx.png&v=7' && log.some((l) => l[0] === 'thumb' && l[1] === 'cat.png') && log.some((l) => l[0] === 'lib' && l[1] === 'uploads/x.png' && l[2] === 7), JSON.stringify([th, log]));
check('the thumbnail failed (no such file) and the page is ready: the view is tried once, `data-retried` says so', th1[0] === VIEW && log.filter((l) => l[0] === 'view' && l[1] === 'cat.png').length === 1, JSON.stringify([th1, log]));
check('a named picture holds its name in the form (no `file`, `lib` where it has one)', JSON.stringify(await valueOf('three')) === '["u/x.png@uploads/x.png","dog.png"]' && JSON.stringify(await valueOf('one')) === '["cat.png"]', JSON.stringify(await held()));
// not ready: no retry
await ev(`(() => { window.__ready = false; window.__urlLog = []; return true; })()`);
await setParams({ one: [{ name: 'cat2.png' }] });
await until(`${R('one')}.querySelector('img') && ${R('one')}.querySelector('img').getAttribute('src') === '/mock-none/thumb/cat2.png'`, 4000);
await sleep(600);
let nr = await ev(`({ src: ${R('one')}.querySelector('img').getAttribute('src'), retried: ${R('one')}.querySelector('img').dataset.retried || '', views: window.__urlLog.filter((l) => l[0] === 'view').length })`);
check('the same with the page not ready: no retry (the view is not asked for, `data-retried` is not set)', nr.src === '/mock-none/thumb/cat2.png' && nr.retried === '' && nr.views === 0, JSON.stringify(nr));
await ev(`(() => { window.__ready = true; return true; })()`);
await setParams({});
await until(`${R('one')}.querySelectorAll('[data-part=input-item]').length === 0`, 3000);
// a local file has no retry either (its URL works; a broken one is not retried)
await setFiles('one', ['f.jpg']);
await until(`${R('one')}.querySelectorAll('[data-part=input-item]').length === 1`, 4000);
await sleep(400);
nr = await ev(`({ retried: ${R('one')}.querySelector('img').dataset.retried || '', views: window.__urlLog.filter((l) => l[0] === 'view').length })`);
check('a local file whose picture cannot be read is not retried (it has no name)', nr.retried === '' && nr.views === 0, JSON.stringify(nr));
await ev(`(${R('one')}.querySelector('[data-part=input-remove]').click(), true)`);

// ====================================================================================================================
// object URLs: a change from outside
// ====================================================================================================================
await setParams({});
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 0`, 3000);
await setFiles('three', ['a.png', 'b.png', 'c.png']);
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 3`, 4000);
const three = await srcs('three');
before = await counts();
// the form's value set from outside with the first and third item kept (the same objects): only the second is released
await ev(`(() => { const cur = ${CTL}.extras.paramValues().three; ${CTL}.store.setState({ newParams: { three: [cur[0], cur[2]] } }); return true; })()`);
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 2`, 3000);
await sleep(200);
let rv = await revokedUrls();
check('a value set from outside that keeps two of three: only the one that left is released (never one that is still in the value)', rv.length === before.revoked + 1 && rv.slice(-1)[0] === three[1] && !rv.includes(three[0]) && !rv.includes(three[2]), JSON.stringify([rv.slice(before.revoked), three]));
check('and the tiles are the two that stayed, in order', JSON.stringify(await srcs('three')) === JSON.stringify([three[0], three[2]]), JSON.stringify(await srcs('three')));
before = await counts();
await setParams({});
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 0`, 3000);
await sleep(200);
rv = await revokedUrls();
check('a reset from outside (an empty value) releases what was left, once each', rv.length === before.revoked + 2 && rv.slice(-2).includes(three[0]) && rv.slice(-2).includes(three[2]), JSON.stringify([rv.slice(before.revoked), three]));
// a form that is drawn again with the same value releases nothing
await setFiles('three', ['a.png']);
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 1`, 4000);
before = await counts();
await ev(`(${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })), true)`);
await frames(); await frames();
check('drawing the form again with the same value releases nothing', (await counts()).revoked === before.revoked && (await srcs('three')).length === 1, JSON.stringify(await counts()));
await ev(`(${R('three')}.querySelector('[data-part=input-remove]').click(), true)`);

// ====================================================================================================================
// 素材库
// ====================================================================================================================
await ev(`(${R('lib')}.scrollIntoView({ block: 'center' }), true)`);
await click('[data-act=library]');
check('从素材库选 opens the picker; with room for 2 it says 最多再选 2 张 and has a submit button', await until(`${q('[data-part=picker]')}`, 5000) && await until(`${q('[data-part=picker-item]')}`, 5000)
  && /最多再选 2 张/.test(await ev(`${q('[data-part=picker]')}.textContent`)) && !!(await ev(`!!${q('[data-part=picker-ok]')}`)), await ev(`(${q('[data-part=picker]')} || {}).textContent`));
const paths = await ev(`${qa('[data-part=picker-item]')}.slice(0, 2).map((e) => [e.dataset.path])`);
await ev(`(${qa('[data-part=picker-item]')}.slice(0, 2).forEach((e) => e.querySelector('[data-part=picker-pick]').click()), true)`);
await ev(`(${q('[data-part=picker-ok]')}.click(), true)`);
check('two picks added as 素材库 pictures (name without uploads/, the path in `lib`), the picker closes', await until(`!${q('[data-part=picker]')} && ${R('lib')}.querySelectorAll('[data-part=input-item]').length === 2`, 4000)
  && JSON.stringify(await valueOf('lib')) === JSON.stringify(paths.map(([p]) => `${p.replace(/^uploads\//, '')}@${p}`)), JSON.stringify([await valueOf('lib'), paths]));
v = await view('lib');
const libSrc = await srcs('lib');
check('their thumbnails are the library\'s (…/api/library/thumb?path=…), the tags 图片 1 and 图片 2; full: the zone, the tools and the button are hidden', libSrc.every((s) => /^\/api\/library\/thumb\?path=uploads%2F/.test(s)) && v.tiles.map((t) => t.tag).join('|') === '图片 1|图片 2' && v.dropHidden && v.toolsHidden && v.libHidden, JSON.stringify(v));
check('the thumbnails load (the mock has the pictures)', await until(`${R('lib')}.querySelectorAll('img')[0].complete && ${R('lib')}.querySelectorAll('img')[0].naturalWidth > 0`, 5000));
await shot(shotName('library'));
await ev(`(${R('lib')}.querySelectorAll('[data-part=input-remove]')[0].click(), true)`);
await until(`${R('lib')}.querySelectorAll('[data-part=input-item]').length === 1 && !${R('lib')}.querySelector('[data-part=input-tools]').hidden`, 3000);
check('a place free again: the zone, the tools and the button are back; a 素材库 picture released no URL', !(await view('lib')).libHidden && (await counts()).revoked === (await ev(`window.__revoked.length`)), JSON.stringify(await view('lib')));
await click('[data-act=library]');
await until(`${q('[data-part=picker-item]')}`, 5000);
check('with one place left the picker is given room 1: no submit button, the hint is the single pick\'s', !(await ev(`!!${q('[data-part=picker-ok]')}`)) && /点一下选中这张图/.test(await ev(`${q('[data-part=picker]')}.textContent`)), await ev(`${q('[data-part=picker]')}.textContent`));
await ev(`(${qa('[data-part=picker-item]')}.find((e) => !${js(paths.map((p) => p[0]))}.slice(0, 1).includes(e.dataset.path)).querySelector('[data-part=picker-pick]').click(), true)`);
check('one click picks and closes; the picture is added after the other', await until(`!${q('[data-part=picker]')} && ${R('lib')}.querySelectorAll('[data-part=input-item]').length === 2`, 4000) && (await valueOf('lib')).length === 2, JSON.stringify(await valueOf('lib')));
for (let i = 0; i < 2 && (await ev(`${R('lib')}.querySelectorAll('[data-part=input-remove]').length`)); i += 1) {
  await ev(`(${R('lib')}.querySelector('[data-part=input-remove]').click(), true)`);
  await until(`${R('lib')}.querySelectorAll('[data-part=input-item]').length === ${1 - i}`, 3000);
}
// the cancel leaves the list alone
await click('[data-act=library]');
await until(`${q('[data-part=picker-cancel]')}`, 5000);
await click('[data-part=picker-cancel]');
check('取消 in the picker adds nothing', await until(`!${q('[data-part=picker]')}`, 3000) && (await valueOf('lib')).length === 0, JSON.stringify(await valueOf('lib')));

// ====================================================================================================================
// the tools' sizes, hidden by `when`, dark
// ====================================================================================================================
const tl = await ev(`(() => { const t = ${R('lib')}.querySelector('[data-part=input-tools]'); const g = getComputedStyle(t); const bt = t.querySelector('button'); const drop = ${R('lib')}.querySelector('[data-part=drop]');
  return { mt: g.marginTop, gap: g.columnGap, wrap: g.flexWrap, disp: g.display, below: t.getBoundingClientRect().top >= drop.getBoundingClientRect().bottom, btnFs: getComputedStyle(bt).fontSize, btnBg: getComputedStyle(bt).backgroundColor, btnPad: getComputedStyle(bt).padding, btnBorder: getComputedStyle(bt).borderTopWidth }; })()`);
check('the sizes of the old sheet, the tools: under the zone, 12 px above, 10 px between, wrapping; the button is the small ghost one (12 px, paper, 5px 12px, 4 px frame)',
  tl.mt === '12px' && tl.gap === '10px' && tl.wrap === 'wrap' && tl.disp === 'flex' && tl.below && tl.btnFs === '12px' && tl.btnBg === PAPER && tl.btnPad === '5px 12px' && tl.btnBorder === '4px', JSON.stringify(tl));
await setSpec([{ id: 'sw', type: 'toggle', label: '开关' }, { id: 'w', type: 'images', label: '只在开着时', max: 2, when: { sw: true } }]);
const hid = await ev(`${q('[data-input=w]')}.closest('[data-part=inputs]').hidden`);
await click('[data-input=sw]');
check('`when` hides the whole part (and shows it when it holds)', hid === true && await until(`!${q('[data-input=w]')}.closest('[data-part=inputs]').hidden`, 3000), String(hid));
await setSpec(SPEC);
await setParams({ one: [{ name: 'cat.png' }], three: [{ name: 'a.png' }, { name: 'b.png' }, { name: 'c.png' }], lib: [{ name: 'x.png', lib: 'uploads/x.png', mtime: 1 }] });
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 3`, 4000);
await frames();
await shot(shotName('states'));
await noOverflow('states');
const bad = await ev(`${qa('[data-part=inputs]')}.map((e) => e.scrollWidth - e.clientWidth).filter((d) => d > 1).length`);
check('no part is wider than its box', bad === 0, String(bad));
// a value of a wrong shape from storage
await setParams({ one: 'x', three: [null, 5, { a: 1 }, { name: 'ok.png' }, { name: 'ok2.png' }, { name: 'ok3.png' }, { name: 'ok4.png' }], lib: { a: 1 } });
await until(`${R('three')}.querySelectorAll('[data-part=input-item]').length === 3`, 4000);
check('a value of a wrong shape from storage: only objects with a name or a file count, cut to `max`', (await ev(`${R('one')}.querySelectorAll('[data-part=input-item]').length`)) === 0 && JSON.stringify(await valueOf('three')) === '["ok.png","ok2.png","ok3.png"]' && (await ev(`${R('lib')}.querySelectorAll('[data-part=input-item]').length`)) === 0, JSON.stringify(await valueOf('three')));

const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors (no warning of a controlled field or a key)', errs.length === 0, errs.join(' | '));
await fetch(`${BASE}/mock/chatstate?reset=1`).then((r) => r.json());
await fetch(`${BASE}/mock/llm?reset=1&ms=2`).then((r) => r.json());
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
