// The chat page of the React front end (web/src/pages/create/chat), the part for the box's pictures, the system prompt with its presets, and
// the parameters (the old F3c: e2e/cdp_chat_c.mjs sections 1 to 9 moved over, then what that did not say). Section 12 is the 素材库 picker of
// 从素材库选 (old section 2's picker: its title, tabs, grid, selecting, the room, 加载更多, the empty texts, a failing list, a section change that
// leaves a request behind, cancelling three ways, the phone) and 「拿去对话」 (old section 8, by calling the page's canSend / send as pagegen.js
// would, since the 素材库 page and its enlarged view are another check's), and the picker as the plugin pages open it
// (`window.__cg.library.openPicker`: sounds with their ▶, one section, other kinds). The stand-alone upload of files from disk is not here
// (the pictures are made in the page, from a canvas and from bytes).
// Not covered: the mock has no sounds with a title except under MOCK_TTS, so the check serves its own lists (`window.__libList`, below) for
// the sounds' titles and for the many pictures of 加载更多; the real mock answers the plain case and the sound files themselves.
// The mock cannot fail a chosen request or hold one back: the check puts a recorder and a hold in front of `fetch` (window.__ups, __slowUp,
// __hold / __release) and uses window.__fail of checklib.mjs.
// usage: MOCK_CHAT=1 node web/cdp_chatextras.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const ARGS = ['--autoplay-policy=no-user-gesture-required'];
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: ARGS } : { width: 1200, height: 900, dpr: 1, extraArgs: ARGS });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const M1 = 'default/grab-1765341021';
const NO_VISION = '这个模型不能看图';
const js = (s) => JSON.stringify(s);
const CG = 'window.__cg.store.getState()';
const CTL = `window.__cg.chat.controller('llama-chat')`;
const ST = `${CTL}.store.getState()`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const text = (s) => ev(`(() => { const e = ${q(s)}; return e ? e.textContent : null; })()`);
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const exists = (s) => ev(`!!${q(s)}`);
const J = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const hook = (query) => J(`/mock/llm?${query}`);
const last = async () => (await J('/mock/llm/last')).last;
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => [r[1], r[0], r[2]])`);
const setVal = (s, t, event = 'input') => ev(`(() => { const x = ${q(s)}; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event(${js(event)}, { bubbles: true })); return true; })()`);
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? { id: t.id, msg: t.msg, type: t.type } : { id: window.__toastLog.length ? window.__toastLog[window.__toastLog.length - 1].id : 0, msg: '', type: '' }; })()`); // none now: the id is the last one raised, so a toast that has gone is not taken for a new one
async function toastAfter(before, ms = 4000) {
  // from the record of every toast (checklib's window.__toastLog), so a toast that came and went before this looked is found too
  const got = await until(`window.__toastLog.some((t) => t.id > ${before})`, ms);
  return got ? ev(`window.__toastLog.find((t) => t.id > ${before})`) : { id: 0, msg: '(no new toast)', type: '' };
}
/** Run `act`, wait for the toast it makes and return it. */
const toastOf = async (act) => { const t0 = (await toastNow()).id; await act(); return toastAfter(t0); };
const top = `Array.from(document.querySelectorAll('[role=dialog]')).pop()`;
const confirmOk = async () => { await until(`${top} && ${top}.querySelector('button[type=submit]')`, 4000); await ev(`(${top}.querySelector('button[type=submit]').click(), true)`); await until(`document.querySelectorAll('[role=dialog]').length === 0`, 4000); };
const confirmCancel = async () => { await until(`${top} && ${top}.querySelector('[data-part=row] button[type=button]')`, 4000); await ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`); await until(`document.querySelectorAll('[role=dialog]').length === 0`, 4000); };
const promptWith = async (value) => {
  await until(`${top} && ${top}.querySelector('input')`, 4000);
  if (value !== undefined) await ev(`(() => { const i = ${top}.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${js(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
  await until(`document.querySelectorAll('[role=dialog]').length === 0`, 4000);
};
const PAGE = '[data-part=page][data-plugin=llama-chat]';
const MAIN = `${PAGE} [data-part=main]`;
const listOpen = () => ev(`${q(MAIN)}.classList.contains('list-open')`);
const openDrawer = async () => { if (phone && !(await listOpen())) { await click('[data-act=list]'); await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`); await sleep(250); } };
const rowOf = (title) => `(${qa('[data-part=item]')}.find((r) => r.querySelector('[data-part=item-title]') && r.querySelector('[data-part=item-title]').textContent === ${js(title)}))`;
async function openConv(title) {
  await openDrawer();
  const ok = await ev(`(() => { const r = ${rowOf(title)}; if (!r) return false; r.click(); return true; })()`);
  await until(`(${q('[data-part=title]')} || {}).textContent === ${js(title)} && ${ST}.conv && ${ST}.conv.title === ${js(title)}`, 6000);
  return ok;
}
const newConv = async () => { await openDrawer(); await click('[data-act=new]'); await until(`${ST}.convId === ''`, 4000); };
const setBox = (t) => setVal('[data-part=box]', t);
const waitDone = (n = 1, ms = 30000) => until(`${qa('[data-role=assistant]')}.length >= ${n} && ${qa('[data-role=assistant]')}.every((a) => a.dataset.status !== 'streaming')`, ms);
const sendBtn = () => ev(`(() => { const x = ${q('[data-act=send]')}; return x ? { dis: x.disabled, mode: x.dataset.mode } : null; })()`);
/** Press 发送 once it can be pressed. */
const pressSend = async () => { await until(`!${q('[data-act=send]')}.disabled`, 8000); await click('[data-act=send]'); };
/** The header's two buttons: a row on a desktop, the ⋯ menu on a phone. */
async function headAct(act) {
  if (!phone) return click(`[data-part=head-actions] [data-act=${act}]`);
  // a menu closes on a scroll (a drawing may cause one): open it again until the entry can be taken
  for (let i = 0; i < 4; i += 1) {
    if (!(await exists('[data-part=menu]'))) await click('[data-act=head-menu]');
    await frames();
    if (await click(`[data-part=menu] [data-act=${act}]`)) return true;
  }
  return false;
}
/** Two frames: a scroll that a drawing caused has been reported by then (a menu closes on a scroll). */
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const headActs = async () => {
  if (!phone) return ev(`${qa('[data-part=head-actions] button')}.map((x) => x.textContent)`);
  await click('[data-act=head-menu]');
  await until(`${q('[data-part=menu]')}`, 3000);
  const r = await ev(`${qa('[data-part=menu] [data-part=menu-item]')}.map((x) => x.textContent)`);
  await ev(`(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)`);
  await until(`!${q('[data-part=menu]')}`, 3000);
  return r;
};
/** What the drawer and the conversation of the page hold now, and the reads of that conversation the page made. */
const shown = (cid) => ev(`(() => { const s = ${ST}; const sb = ${q('[data-part=system-box]')}; const tb = ${q('[data-input=temperature]')}; return { convId: s.convId, conv: s.conv ? { system: s.conv.system, params: s.conv.params } : null, sending: s.sending, streaming: s.streaming.length, box: sb ? sb.value : null, temp: tb ? tb.value : null, reads: window.__reqs.filter((r) => r[1] === 'GET' && r[0].includes(${js(cid)})).length, drawer: !!${q('[data-part=drawer]')} && !${q('[data-part=drawer]')}.hidden }; })()`);
const panel = () => ev(`(() => { const d = ${q('[data-part=drawer]')}; return d && !d.hidden ? { title: d.querySelector('[data-part=drawer-title]').textContent, part: d.querySelector('.chat-drawer-body').dataset.part } : null; })()`);
const sysBox = () => ev(`(${q('[data-part=system-box]')} || {}).value`);
const pics = () => ev(`${qa('[data-part=pic]')}.map((p) => ({ name: p.dataset.name, lib: p.dataset.lib || '', busy: p.dataset.uploading === 'true', spin: !!p.querySelector('[data-part=pic-spin]'), loaded: p.querySelector('img').complete && p.querySelector('img').naturalWidth > 0 }))`);
const idle = (n) => until(`${qa('[data-part=pic]')}.length === ${n} && ${qa('[data-part=pic][data-uploading=true]')}.length === 0`, 8000);
const patches = () => reqs(/^PATCH \/api\/chat\/conversations/);
const key = async (k) => {
  const code = { Enter: 13, Escape: 27 }[k];
  const base = { key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};
/** Files made in the page (a canvas, or bytes): given to the file input (or a paste, a drop) as a chooser would. */
const FILES = `window.__mk = async (s) => {
  const type = s.type === undefined ? 'image/png' : s.type;
  if (s.bytes) return new File([new Uint8Array(s.bytes)], s.name, { type });
  if (s.text) return new File([s.text], s.name, { type });
  const c = document.createElement('canvas'); c.width = 40; c.height = 30; const g = c.getContext('2d'); g.fillStyle = s.color || '#c33'; g.fillRect(0, 0, 40, 30); g.fillStyle = '#fff'; g.fillRect(6, 6, 14, 9);
  const blob = await new Promise((r) => c.toBlob(r, type === 'image/jpeg' ? 'image/jpeg' : 'image/png'));
  return new File([blob], s.name, { type });
}; window.__dt = async (specs) => { const dt = new DataTransfer(); for (const s of specs) dt.items.add(await window.__mk(s)); return dt; };`;
const colors = ['#c33', '#36c', '#3a3', '#fa0', '#a3c', '#0aa', '#555', '#e6a', '#8a2', '#27a'];
const mk = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ name: `p${from + i}.png`, color: colors[(from + i) % colors.length] }));
const chooser = (specs) => ev(`(async () => { const input = ${q('[data-part=file]')}; const dt = await window.__dt(${js(specs)}); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return dt.files.length; })()`);
/** A paste (on the box) or a drop (on the box, or `where`) of files; false when the page took no notice (the event was not cancelled). */
const synth = (kind, specs, where) => ev(`(async () => { const dt = await window.__dt(${js(specs)});
  const t = ${kind === 'paste' ? q('[data-part=box]') : where ? q(where) : q('[data-part=thread]')};
  const e = ${kind === 'paste' ? `new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })` : `new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })`};
  t.dispatchEvent(e); return e.defaultPrevented; })()`);
/** Take all the pictures out with their ×. */
const clearPics = async () => { await ev(`(${qa('[data-part=pic] [data-act=pic-remove]')}.forEach((x) => x.click()), true)`); await until(`${ST}.attach.length === 0`, 3000); };
const ups = () => ev(`window.__ups.map((u) => ({ url: u.url, method: u.method, ct: u.ct, size: u.size, file: u.isFile }))`);

await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => { ${FILES}
  const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };
  window.__ups = []; window.__slowUp = 0; window.__hold = null; window.__held = [];
  try { window.__hold = sessionStorage.getItem('cg-hold') || null; } catch (e) {}
  window.__release = () => { window.__hold = null; window.__held.splice(0).forEach((r) => r()); };
  const f = window.fetch;
  window.fetch = async (u, o) => {
    const s = String(u); const method = (o && o.method) || 'GET';
    if (s.includes('/api/library/upload')) {
      window.__ups.push({ url: s, method, ct: o && o.headers && o.headers['Content-Type'], size: o && o.body && o.body.size, isFile: !!o && o.body instanceof File });
      if (window.__slowUp) await new Promise((r) => setTimeout(r, window.__slowUp));
    }
    if (window.__hold && new RegExp(window.__hold).test(method + ' ' + s)) await new Promise((r) => window.__held.push(r));
    // a list of the 素材库 the check serves itself (window.__libList = { uploads: [...], generated: [...] }): recorded like any request
    if (window.__libList && method === 'GET' && s.startsWith('/api/library?')) {
      window.__reqs.push([s, method, null]);
      const sp = new URL(s, location.href).searchParams; const all = window.__libList[sp.get('section')] || []; const off = Number(sp.get('offset') || 0); const lim = Number(sp.get('limit') || 60);
      window.__libDone = (window.__libDone || 0) + 1;
      return new Response(JSON.stringify({ total: all.length, items: all.slice(off, off + lim) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return f(u, o);
  }; })();`,
});
async function open(hash = '#create/llama-chat', { reload = false } = {}) {
  if (reload) await send('Page.reload');
  else await send('Page.navigate', { url: `${BASE}/${hash}` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
  await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
  await until(`${ST}.caps.state === 'ok'`, 8000);
  await sleep(150);
}
const reload = () => open('#create/llama-chat', { reload: true });
const resetMock = async () => { await hook('reset=1&ms=2'); await J('/mock/chatstate?reset=1'); };
const conv = (id) => J(`/api/chat/conversations/${id}`);
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);

// ---------- start ----------
await resetMock();
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await open();

// ====================================================================================================================
// 1: the buttons and the row (old section 1)
// ====================================================================================================================
const hdr = await headActs();
check('the header has 系统提示词 and 参数 (before API), the picture buttons are in the composer', hdr.includes('系统提示词') && hdr.includes('参数') && hdr.indexOf('参数') < hdr.indexOf('API') && (await ev(`!!${q('[data-act=pic-add]')} && !!${q('[data-act=pic-lib]')}`)), JSON.stringify(hdr));
check('the picture row is hidden while empty; the buttons are enabled with vision', await ev(`${q('[data-slot=attach]')}.hidden && ${q('[data-slot=attach]')}.children.length === 0 && !${q('[data-act=pic-add]')}.disabled && !${q('[data-act=pic-lib]')}.disabled`));
check('the file chooser takes several PNG, JPEG, WebP and GIF files and is not shown; 图片 and 从素材库选 are in the tools slot', await ev(`(() => { const f = ${q('[data-part=file]')}; return f.multiple && f.accept === 'image/png,image/jpeg,image/webp,image/gif' && f.style.display === 'none' && f.parentElement === ${q('[data-slot=tools]')}; })()`));
check('the state holds the three fields empty: attach [], newSystem "", newParams null', await ev(`${ST}.attach.length === 0 && ${ST}.newSystem === '' && ${ST}.newParams === null`));
{
  await click('[data-act=pic-lib]');
  check('从素材库选 opens the picker (a dialog 「从素材库选」; section 12 has the rest of it) and adds nothing', (await until(`${q('[data-part=picker]')}`, 4000)) && (await text('[role=dialog] h2')) === '从素材库选' && (await pics()).length === 0);
  await click('[data-part=picker-cancel]');
  await until(`!${q('[data-part=picker]')}`, 3000);
}
await click('[data-act=pic-add]');
check('图片 opens the chooser (a click on the hidden input) and adds nothing by itself', (await pics()).length === 0);

// ====================================================================================================================
// 2: a picked file: shown at once with a spinner, uploaded in the background
// ====================================================================================================================
await ev(`(window.__slowUp = 900, true)`);
await setBox('这是什么？');
await chooser([{ name: 'pic-red.png', color: '#c33' }]);
await until(`${qa('[data-part=pic]')}.length === 1`, 3000);
const busy = await pics();
const sb1 = await sendBtn();
check('a picked file shows at once with a spinner; send waits for the upload', busy.length === 1 && busy[0].busy && busy[0].spin && busy[0].loaded && sb1.dis === true, JSON.stringify([busy, sb1]));
check('the state holds the picture (id, name, lib "", mtime 0, a local url, uploading) and nothing else: the File stays out of it', await ev(`(() => { const a = ${ST}.attach; return a.length === 1 && Object.keys(a[0]).sort().join() === 'id,lib,mtime,name,uploading,url' && a[0].uploading === true && a[0].lib === '' && a[0].mtime === 0 && /^blob:/.test(a[0].url) && a[0].name === 'pic-red.png'; })()`));
check('the thumbnail shows the local picture, with its name as alt and title, and a × with its words', await ev(`(() => { const p = ${q('[data-part=pic]')}; const i = p.querySelector('img'); const x = p.querySelector('[data-act=pic-remove]'); return i.alt === 'pic-red.png' && i.title === 'pic-red.png' && /^blob:/.test(i.src) && x.title === '去掉这张图片' && x.getAttribute('aria-label') === '去掉图片 pic-red.png' && x.textContent === '×' && p.querySelector('[data-part=pic-spin]').title === '正在上传…' && ${q('[data-slot=attach]')}.hidden === false; })()`));
await shot(shotName('uploading'));
await until(`!${q('[data-part=pic]')}.dataset.uploading`, 6000);
const done1 = await pics();
const sb2 = await until(`!${q('[data-act=send]')}.disabled`, 4000);
check('the upload ends: the picture has its 素材库 path (uploads/…), no spinner, send is possible', done1[0] && done1[0].lib === 'uploads/pic-red.png' && !done1[0].busy && !done1[0].spin && done1[0].loaded && sb2, JSON.stringify([done1, sb2]));
check('the state follows: uploading false, lib set, mtime a number', await ev(`(() => { const a = ${ST}.attach[0]; return a.uploading === false && a.lib === 'uploads/pic-red.png' && typeof a.mtime === 'number' && a.mtime > 0; })()`));
const upReq = await ups();
check('the local file went to POST /api/library/upload?name= as itself, with its type', upReq.length === 1 && upReq[0].url === '/api/library/upload?name=pic-red.png' && upReq[0].method === 'POST' && upReq[0].ct === 'image/png' && upReq[0].file && upReq[0].size > 0, JSON.stringify(upReq));
await ev(`(window.__slowUp = 0, true)`);
await setBox('');

// ====================================================================================================================
// 3: paste, drop, ×, the drop frame
// ====================================================================================================================
const pasted = await synth('paste', [{ name: 'image.png', color: '#3a3' }]);
await idle(2);
const p3 = await pics();
check('a pasted picture is a thumbnail too (named pasted-…), uploaded', pasted === true && p3.length === 2 && /^pasted-\d+-\d+\.png$/.test(p3[1].name) && p3[1].lib.startsWith('uploads/pasted-'), JSON.stringify([pasted, p3]));
const dropped = await synth('drop', [{ name: 'dropped.png', color: '#fa0' }]);
await idle(3);
const p4 = await pics();
check('a picture dropped on the thread too, with its own name', dropped === true && p4.length === 3 && p4[2].name === 'dropped.png' && p4[2].lib === 'uploads/dropped.png', JSON.stringify([dropped, p4]));
check('a picture dropped on the box too', (await synth('drop', [{ name: 'dropped2.png', color: '#36c' }], '[data-part=composer]')) === true && (await idle(4)) && (await pics())[3].name === 'dropped2.png');
const named = await synth('paste', [{ name: 'holiday.png', color: '#555' }]);
await idle(5);
check('a pasted picture that has a name of its own keeps it', named === true && (await pics())[4].name === 'holiday.png');
check('a paste of text only is left to the box (not cancelled, nothing added)', await ev(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'hello'); const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); ${q('[data-part=box]')}.dispatchEvent(e); return !e.defaultPrevented && ${ST}.attach.length === 5; })()`));
await click('[data-part=pic]:nth-child(4) [data-act=pic-remove]');
await until(`${ST}.attach.length === 4`, 3000);
const p5 = await pics();
check('× takes one picture away (and only that one)', p5.length === 4 && !p5.some((x) => x.name === 'dropped2.png') && p5[3].name === 'holiday.png', JSON.stringify(p5));
// the dashed frame while a file is dragged over
check('dragging a file over the box draws the dashed frame and allows the drop; leaving takes it away', await ev(`(async () => { const dt = await window.__dt([{ name: 'z.png' }]); const c = ${q('[data-part=composer]')};
  const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }); c.dispatchEvent(over);
  await new Promise((r) => setTimeout(r, 80));
  const on = over.defaultPrevented && getComputedStyle(c).outlineStyle === 'dashed' && c.dataset.drop === 'true';
  c.dispatchEvent(new DragEvent('dragleave', { relatedTarget: document.body, bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  return on && getComputedStyle(c).outlineStyle !== 'dashed' && !c.dataset.drop; })()`));
check('a drag over the thread draws the frame round the box, and a drag without files does nothing', await ev(`(async () => { const dt = await window.__dt([{ name: 'z.png' }]); const c = ${q('[data-part=composer]')}; const t = ${q('[data-part=thread]')};
  const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }); t.dispatchEvent(over);
  await new Promise((r) => setTimeout(r, 80));
  const on = over.defaultPrevented && c.dataset.drop === 'true';
  t.dispatchEvent(new DragEvent('dragleave', { relatedTarget: document.body, bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  const none = new DataTransfer(); none.setData('text/plain', 'x'); const e2 = new DragEvent('dragover', { dataTransfer: none, bubbles: true, cancelable: true }); c.dispatchEvent(e2);
  const dr = new DragEvent('drop', { dataTransfer: none, bubbles: true, cancelable: true }); c.dispatchEvent(dr);
  return on && !c.dataset.drop && !e2.defaultPrevented && !dr.defaultPrevented && ${ST}.attach.length === 4; })()`));
await shot(shotName('pictures'));
await noOverflow('four pictures in the box');
await clearPics();
check('the row hides again without pictures', await ev(`${q('[data-slot=attach]')}.hidden`));

// the other kinds of file: a JPEG, a WebP, a GIF, and a file without a type but a picture's name
await chooser([{ name: 'a.jpg', type: 'image/jpeg' }, { name: 'b.webp', type: 'image/webp', bytes: 10 }, { name: 'c.gif', type: 'image/gif', bytes: 10 }, { name: 'd.PNG', type: '', bytes: 10 }]);
await idle(4);
const kinds = await ups();
check('JPEG, WebP, GIF and a file with no type but a picture\'s name are all taken; the one with no type is sent as octet-stream', (await pics()).length === 4 && kinds.slice(-4).map((u) => u.ct).join() === 'image/jpeg,image/webp,image/gif,application/octet-stream', JSON.stringify(kinds));
await clearPics();

// ====================================================================================================================
// 4: send carries them (the images of the request, then the thread)
// ====================================================================================================================
await newConv();
await setBox('这是什么？');
await chooser(mk(3));
await idle(3);
await pressSend();
await waitDone(1);
const sent = await ev(`(() => { const r = window.__reqs.filter((x) => x[0] === '/api/chat/send' && x[2]).pop(); return r ? JSON.parse(r[2]) : null; })()`);
check('send: images are [{lib}] of the three pictures, in the order they were added', sent && sent.images.length === 3 && sent.images.every((i) => Object.keys(i).join() === 'lib' && /^uploads\//.test(i.lib)) && sent.images.map((i) => i.lib).join() === 'uploads/p0.png,uploads/p1.png,uploads/p2.png', JSON.stringify(sent));
check('the answer acknowledges 3 pictures', /我看到了 3 张图片/.test((await ev(`${qa('[data-role=assistant] [data-part=body]')}.map((x) => x.textContent)`))[0] || ''));
check('the composer is free again: no pictures, the user message has 3 thumbnails', await until(`${q('[data-slot=attach]')}.hidden && ${ST}.attach.length === 0 && ${qa('[data-role=user] [data-part=thumb]')}.length === 3`, 6000));

// ====================================================================================================================
// 5: limits, refusals, an upload that fails, a picture taken out while it uploads
// ====================================================================================================================
await newConv();
const lim = await ev(`${ST}.spec.chat.max_images`);
{
  const t0 = (await toastNow()).id;
  await chooser(mk(10));
  await idle(lim || 8);
  const pl = await pics();
  const t = await toastAfter(t0);
  check(`at most chat.max_images (${lim}) pictures, and a toast says so`, pl.length === (lim || 8) && t.msg === `一条消息最多 ${lim || 8} 张图片` && t.type === 'error', `${pl.length} ${JSON.stringify(t)}`);
  const t1 = await toastOf(() => chooser(mk(1, 20)));
  check('with the row full another picture is refused with the same toast', (await pics()).length === (lim || 8) && t1.msg === `一条消息最多 ${lim || 8} 张图片`, JSON.stringify(t1));
  const t2 = await toastOf(() => synth('paste', [{ name: 'image.png' }]));
  check('a paste into a full row too', (await pics()).length === (lim || 8) && t2.msg === `一条消息最多 ${lim || 8} 张图片`);
}
await clearPics();
await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s, chat: { ...s.chat, max_image_mb: 1 } } }); return true; })()`);
{
  const t = await toastOf(() => chooser([{ name: 'pic-big.png', bytes: 1300 * 1024 }]));
  check('a picture over chat.max_image_mb is refused with a toast naming it', (await pics()).length === 0 && t.msg === '「pic-big.png」超过 1 MB，没有加进来' && t.type === 'error', JSON.stringify(t));
  const t0 = (await toastNow()).id;
  await chooser([{ name: 'pic-big.png', bytes: 1300 * 1024 }, { name: 'small.png' }]);
  await idle(1);
  check('the big one is passed over, the small one taken', (await pics())[0].name === 'small.png' && (await toastAfter(t0)).msg.includes('超过 1 MB'));
  await clearPics();
  await chooser([{ name: 'edge.png', bytes: 1024 * 1024 }]);
  check('a picture of exactly the limit is taken', await until(`${ST}.attach.length === 1`, 3000));
  await idle(1);
  await clearPics();
}
await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s, chat: { ...s.chat, max_image_mb: 20 } } }); return true; })()`);
{
  const t = await toastOf(() => chooser([{ name: 'notes.txt', type: 'text/plain', text: 'hello' }]));
  check('a file that is not a picture is refused with a toast', (await pics()).length === 0 && t.msg === '只能发 PNG、JPG、WebP、GIF 图片' && t.type === 'error', JSON.stringify(t));
  const t0 = (await toastNow()).id;
  await chooser([{ name: 'notes.txt', type: 'text/plain', text: 'hello' }, { name: 'ok.png' }]);
  await idle(1);
  check('a file that is not a picture beside a picture: the picture is taken, nothing is said', (await pics())[0].name === 'ok.png' && (await toastNow()).id === t0);
  await clearPics();
}
await setBox('');
check('without text or pictures send stays off; pictures alone are enough', (await sendBtn()).dis === true && (await (async () => { await chooser([{ name: 'one.png' }]); await idle(1); return until(`!${q('[data-act=send]')}.disabled`, 3000); })()));
await clearPics();
check('and off again without them', await until(`${q('[data-act=send]')}.disabled`, 3000));
// an upload that fails: the picture goes again, the toast says why
await ev(`(window.__fail = { re: '^POST /api/library/upload', status: 500, error: '磁盘满了', delay: 150 }, true)`);
{
  const t0 = (await toastNow()).id;
  await chooser([{ name: 'bad.png' }]);
  check('an upload that fails: the thumbnail shows, then goes', (await until(`${ST}.attach.length === 1`, 3000)) && (await until(`${ST}.attach.length === 0`, 5000)));
  const t = await toastAfter(t0);
  check('the toast names the picture and says why', t.msg === '「bad.png」没传上：磁盘满了' && t.type === 'error', JSON.stringify(t));
  check('nothing is left of it: no thumbnail, the row hidden', await ev(`${qa('[data-part=pic]')}.length === 0 && ${q('[data-slot=attach]')}.hidden`));
}
await ev(`(window.__fail = null, true)`);
// one of two uploads fails, the other stays
await ev(`(window.__fail = { re: '^POST /api/library/upload\\\\?name=bad2', status: 500, error: '不行' }, true)`);
await chooser([{ name: 'good.png' }, { name: 'bad2.png' }]);
await until(`${ST}.attach.length === 1 && !${ST}.attach[0].uploading`, 6000);
check('of two uploads one fails: the other stays, uploaded', (await pics()).map((x) => x.name).join() === 'good.png' && (await pics())[0].lib === 'uploads/good.png');
await ev(`(window.__fail = null, true)`);
await clearPics();
// taken out while it uploads
await ev(`(window.__slowUp = 700, true)`);
{
  const nUp = (await ups()).length;
  const t0 = (await toastNow()).id;
  await chooser([{ name: 'gone.png' }]);
  await until(`${ST}.attach.length === 1`, 3000);
  await click('[data-part=pic] [data-act=pic-remove]');
  await until(`${ST}.attach.length === 0`, 3000);
  await until(`window.__ups.length === ${nUp + 1}`, 3000);
  await sleep(1100);
  check('a picture taken out while it uploads stays out when the upload ends, and nothing is said', (await pics()).length === 0 && (await ev(`${ST}.attach.length`)) === 0 && (await toastNow()).id === t0);
}
await ev(`(window.__slowUp = 0, true)`);

// ====================================================================================================================
// 6: no vision
// ====================================================================================================================
await chooser([{ name: 'before.png' }]);
await idle(1);
await hook('vision=0');
await reload();
const nv = await ev(`(() => ({ vision: ${CTL}.page.caps().vision, add: ${q('[data-act=pic-add]')}.disabled, lib: ${q('[data-act=pic-lib]')}.disabled, t1: ${q('[data-act=pic-add]')}.title, t2: ${q('[data-act=pic-lib]')}.title }))()`);
check('vision=false: both buttons disabled, title 「这个模型不能看图」', nv.vision === false && nv.add && nv.lib && nv.t1 === NO_VISION && nv.t2 === NO_VISION, JSON.stringify(nv));
{
  const t = await toastOf(() => synth('paste', [{ name: 'image.png', color: '#999' }]));
  check('a pasted picture without vision gets that toast, nothing is added', t.msg === NO_VISION && t.type === 'error' && (await pics()).length === 0, JSON.stringify(t));
  const t2 = await toastOf(() => chooser([{ name: 'x.png' }]));
  check('a chosen one too', t2.msg === NO_VISION && (await pics()).length === 0);
  const t3 = await toastOf(() => synth('drop', [{ name: 'y.png' }]));
  check('and a dropped one', t3.msg === NO_VISION && (await pics()).length === 0);
}
await shot(shotName('novision'));
// pictures that are there when the model turns out not to see: a line says so, and send is off
await hook('vision=1');
await reload();
await chooser([{ name: 'late.png' }]);
await idle(1);
await setBox('看看');
check('vision is on again: the buttons are enabled and send is possible', await until(`!${q('[data-act=send]')}.disabled && !${q('[data-act=pic-add]')}.disabled`, 4000));
await ev(`(() => { const c = ${CTL}; const s = c.store.getState(); c.store.setState({ caps: { ...s.caps, data: { ...s.caps.data, vision: false } } }); return true; })()`);
check('a picture in the box while the model cannot see: the line 「这个模型不能看图：去掉图片再发」 under the pictures, send off, the buttons disabled', await until(`${q('[data-part=attach-note]')} && ${q('[data-part=attach-note]')}.textContent === '${NO_VISION}：去掉图片再发' && ${q('[data-act=send]')}.disabled && ${q('[data-act=pic-add]')}.disabled`, 4000));
await shot(shotName('novision-with-pic'));
await click('[data-part=pic] [data-act=pic-remove]');
check('taking the picture out takes the line away and send is possible with text', await until(`!${q('[data-part=attach-note]')} && !${q('[data-act=send]')}.disabled`, 3000));
await setBox('');
await hook('vision=unknown');
await reload();
check('vision unknown counts as yes: the buttons are enabled', await ev(`${CTL}.page.caps().vision === null && !${q('[data-act=pic-add]')}.disabled && !${q('[data-act=pic-lib]')}.disabled && ${q('[data-act=pic-add]')}.title === ''`));
await hook('vision=1');
await reload();

// ====================================================================================================================
// 7: what stays: pictures over a change of conversation, of tab; the system box and the panel
// ====================================================================================================================
await chooser([{ name: 'stay1.png' }, { name: 'stay2.png' }]);
await idle(2);
await openConv('猫为什么喜欢纸箱');
check('another conversation opened: the pictures of the box stay (as the old page kept them)', (await pics()).map((x) => x.name).join() === 'stay1.png,stay2.png');
await ev(`(location.hash = '#dashboard', true)`);
await until(`!${q(PAGE)} || ${q(PAGE)}.hidden`, 4000);
await ev(`(location.hash = '#create/llama-chat', true)`);
await until(`${q(PAGE)} && !${q(PAGE)}.hidden`, 4000);
check('the 创作 tab left and come back: the pictures stay, their thumbnails still load', (await pics()).map((x) => x.name).join() === 'stay1.png,stay2.png' && (await pics()).every((x) => x.loaded && x.lib));
await clearPics();

// ====================================================================================================================
// 8: the system prompt (old section 6)
// ====================================================================================================================
await newConv();
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 4000);
const sp = await panel();
check('系统提示词 opens a panel with an 8-row box and the note', sp && sp.title === '系统提示词' && sp.part === 'system' && (await ev(`${q('[data-part=system-box]')}.rows`)) === 8 && /只对这个对话有效/.test(await text('[data-part=drawer-note]')), JSON.stringify(sp));
await until(`${qa('[data-part=preset] [data-act=preset-apply]')}.length === 2`, 4000);
const seeds = await ev(`${qa('[data-part=preset] [data-act=preset-apply]')}.map((x) => x.textContent)`);
check('the presets list shows the two seed presets', seeds.join() === '翻译成英文,耐心的助手', seeds.join());
check('the box has its limit, its placeholder and its label', await ev(`(() => { const t = ${q('[data-part=system-box]')}; return t.maxLength === 20000 && t.placeholder === '给模型的背景和要求，比如：你是一个耐心的助手。' && t.getAttribute('aria-label') === '系统提示词' && t.spellcheck === false; })()`));
await ev(`(${q('[data-part=system-box]')}.focus(), true)`);
await setVal('[data-part=system-box]', '你是一只海盗，说话带「啊哈」。');
check('a new conversation: what is typed goes into newSystem, nothing is sent to the panel', await ev(`${ST}.newSystem === '你是一只海盗，说话带「啊哈」。' && ${ST}.conv === null`) && (await patches()).length === 0);
await setBox('你好');
await pressSend();
await waitDone(1);
let l1 = await last();
check('a new conversation: the first request begins with the system prompt', l1 && l1.messages[0].role === 'system' && l1.messages[0].content === '你是一只海盗，说话带「啊哈」。' && l1.messages[1].role === 'user', JSON.stringify(l1 && l1.messages));
const sentReq = await ev(`(() => { const r = window.__reqs.filter((x) => x[0] === '/api/chat/send' && x[2]).pop(); return r ? JSON.parse(r[2]) : null; })()`);
check('the send request carries the system prompt and the parameters of the new conversation', sentReq && sentReq.system === '你是一只海盗，说话带「啊哈」。' && sentReq.params && typeof sentReq.params === 'object', JSON.stringify(sentReq));
const c1 = (await J('/api/chat/conversations?limit=5')).items[0];
check('the conversation stored it (sent with the first message)', (await conv(c1.id)).system === '你是一只海盗，说话带「啊哈」。');
check('the panel stays open on the new conversation with the same text', await until(`(() => { const d = ${q('[data-part=drawer]')}; const s = ${q('[data-part=system-box]')}; return !!d && !d.hidden && !!s && s.value === '你是一只海盗，说话带「啊哈」。' && ${ST}.convId === ${js(c1.id)}; })()`, 6000), JSON.stringify(await shown(c1.id)));
// editing saves after 800 ms
await ev(`(${q('[data-part=system-box]')}.focus(), true)`);
const t800 = Date.now();
await setVal('[data-part=system-box]', '你是一位诗');
await sleep(300);
await setVal('[data-part=system-box]', '你是一位诗人。');
check('the conversation shown has the text at once (conv.system), nothing was saved yet', await ev(`${ST}.conv.system === '你是一位诗人。'`) && (await patches()).length === 0);
await until(`window.__reqs.some((r) => r[1] === 'PATCH' && /system/.test(r[2] || ''))`, 4000);
const sysPatch = (await patches()).filter((r) => /system/.test(r[2] || ''));
check('editing saves once, 800 ms after the last edit (PATCH system, only that field)', sysPatch.length === 1 && sysPatch[0][2] === '{"system":"你是一位诗人。"}' && Date.now() - t800 >= 1050, JSON.stringify([sysPatch, Date.now() - t800]));
check('the panel has it stored', (await conv(c1.id)).system === '你是一位诗人。');
await setBox('再说一句');
await pressSend();
await waitDone(2);
l1 = await last();
check('the next message uses the new system prompt', l1.messages[0].role === 'system' && l1.messages[0].content === '你是一位诗人。', JSON.stringify(l1.messages[0]));
await shot(shotName('system'));

// saving at once: closing the panel, another conversation, the page going
await setVal('[data-part=system-box]', '你是一位严肃的诗人。');
const nP = (await patches()).length;
await headAct('system');
check('closing the panel saves at once (no wait for the 800 ms)', await until(`window.__reqs.filter((r) => r[1] === 'PATCH').length === ${nP + 1}`, 500) && !(await panel()) && (await conv(c1.id)).system === '你是一位严肃的诗人。');
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 3000);
check('opening it again shows the saved text', (await sysBox()) === '你是一位严肃的诗人。');
await setVal('[data-part=system-box]', '换一个对话前的字');
await openConv('猫为什么喜欢纸箱');
check('changing the conversation saves what was typed at once, into the conversation it was typed in', await until(`window.__reqs.some((r) => r[1] === 'PATCH' && r[0].endsWith('${c1.id}') && /换一个对话前的字/.test(r[2] || ''))`, 1500));
check('the panel stays open on the other conversation with its own text', (await panel()) && (await sysBox()) === '你是一个耐心的助手，回答用中文。', await sysBox());
await setVal('[data-part=system-box]', '页面离开前的字');
await ev(`(window.dispatchEvent(new Event('beforeunload')), true)`);
check('the page going (beforeunload) saves at once', await until(`window.__reqs.some((r) => r[1] === 'PATCH' && r[0].endsWith('c_seed00000001') && /页面离开前的字/.test(r[2] || ''))`, 1500));
await ev(`(${q('[data-part=system-box]')}.blur(), true)`);
// the text is not disturbed by a reload of the same conversation while it is being typed
await ev(`(${q('[data-part=system-box]')}.focus(), true)`);
await setVal('[data-part=system-box]', '正在打的字');
await fetch(`${BASE}/api/chat/conversations/c_seed00000001`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '改名触发重读' }) });
await until(`${ST}.conv.title === '改名触发重读'`, 6000);
check('a reload of the open conversation does not touch the box that has the focus', (await sysBox()) === '正在打的字' && (await ev(`document.activeElement === ${q('[data-part=system-box]')}`)));
await ev(`(${q('[data-part=system-box]')}.blur(), true)`);
await until(`window.__reqs.some((r) => r[1] === 'PATCH' && /正在打的字/.test(r[2] || ''))`, 3000);
await sleep(2700); // a reading that was asked for before the save must not take it back: that is held for 2.5 s; after it the panel's word is the word
await fetch(`${BASE}/api/chat/conversations/c_seed00000001`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ system: '别的标签页改的' }) });
check('but one that has not the focus follows what the panel says (once what was typed is saved)', await until(`${q('[data-part=system-box]')}.value === '别的标签页改的'`, 6000), await sysBox());
await fetch(`${BASE}/api/chat/conversations/c_seed00000001`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '猫为什么喜欢纸箱' }) });
await until(`${ST}.conv.title === '猫为什么喜欢纸箱'`, 6000);

// Escape and ×
await ev(`(${q('[data-part=system-box]')}.focus(), true)`);
await key('Escape');
check('Escape inside the panel closes it', await until(`!${q('[data-part=drawer]')} || ${q('[data-part=drawer]')}.hidden`, 3000));
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 3000);
await click('[data-act=panel-close]');
check('× closes it (it has the words 关闭)', (await panel()) === null && (await exists('[data-act=panel-close]')) === false);
await headAct('params');
check('another panel replaces the one that is open (系统提示词 then 参数 then 系统提示词)', (await until(`${q('[data-part=drawer] [data-part=params]')}`, 3000)) && (await panel()).title === '参数');
await headAct('system');
check('a click on the other button switches without closing', await until(`${q('[data-part=drawer] [data-part=system]')}`, 3000) && (await panel()).title === '系统提示词');
await headAct('system');
check('a click on the same button closes', (await panel()) === null);

// failures of saving: told, except a conversation that is gone or a login that ran out
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 3000);
await ev(`(window.__fail = { re: '^PATCH /api/chat/conversations/c_seed00000001', status: 500, error: '存不下' }, true)`);
{
  const t0 = (await toastNow()).id;
  await setVal('[data-part=system-box]', '存不下的字');
  const t = await toastAfter(t0, 5000);
  check('a save that fails says so, with the panel\'s words', t.msg === '存不下' && t.type === 'error', JSON.stringify(t));
  await ev(`(window.__fail = { re: '^PATCH /api/chat/conversations/c_seed00000001', status: 404, error: '找不到这个对话' }, true)`);
  const t1 = (await toastNow()).id;
  await setVal('[data-part=system-box]', '没有这个对话了');
  await until(`window.__reqs.filter((r) => r[1] === 'PATCH' && /没有这个对话了/.test(r[2] || '')).length === 1`, 3000);
  await sleep(300);
  check('a save for a conversation that is gone says nothing (404)', (await toastNow()).id === t1);
}
await ev(`(window.__fail = null, true)`);
await setVal('[data-part=system-box]', '你是一个耐心的助手，回答用中文。');
await headAct('system');

// presets
await newConv();
await headAct('system');
await until(`${qa('[data-part=preset]')}.length === 2`, 4000);
check('a new conversation starts with an empty system prompt again', (await sysBox()) === '' && await ev(`${ST}.newSystem === ''`));
{
  const t = await toastOf(() => click('[data-act=preset-save]'));
  check('存为预设 with an empty box asks for text first', t.msg === '先写一段系统提示词' && t.type === 'error' && (await ev(`document.querySelectorAll('[role=dialog]').length`)) === 0, JSON.stringify(t));
}
await setVal('[data-part=system-box]', '你是一位诗人。');
check('the box has the focus-free text; no preset is the one in use yet', await ev(`${qa('[data-act=preset-apply][data-on=true]')}.length === 0`));
await click('[data-act=preset-save]');
await until(`${top}`, 3000);
check('存为预设 asks for a name (title, placeholder, limit, 保存)', await ev(`(() => { const d = ${top}; const i = d.querySelector('input'); return d.textContent.includes('存为预设') && i.placeholder === '预设的名字' && i.maxLength === 40 && d.querySelector('button[type=submit]').textContent === '保存'; })()`));
await promptWith(undefined);
check('an empty name keeps the dialog open', (await ev(`document.querySelectorAll('[role=dialog]').length`)) === 1);
await ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`);
await until(`document.querySelectorAll('[role=dialog]').length === 0`, 3000);
check('取消 adds nothing', (await J('/api/chat/presets')).items.length === 2);
await click('[data-act=preset-save]');
await promptWith('诗人');
await until(`${qa('[data-part=preset]')}.length === 3`, 3000);
let pr = (await J('/api/chat/presets')).items;
check('存为预设 adds a preset with the current text, and says so', pr.length === 3 && pr.some((x) => x.name === '诗人' && x.system === '你是一位诗人。') && (await toastNow()).msg === '已存为预设「诗人」', JSON.stringify(pr));
check('the new preset is marked as the one in use', await ev(`${qa('[data-act=preset-apply][data-on=true]')}.map((x) => x.textContent).join()`) === '诗人');
{
  await click('[data-act=preset-save]');
  const t = await toastOf(() => promptWith('诗人'));
  check('a duplicate name is refused with the panel\'s text', /同名/.test(t.msg) && (await J('/api/chat/presets')).items.length === 3 && t.type === 'error', JSON.stringify(t));
}
const menuOf = async (name) => {
  await ev(`(${qa('[data-part=preset]')}.find((r) => r.textContent.includes(${js(name)})).querySelector('[data-act=preset-menu]').click(), true)`);
  await until(`${q('[data-part=menu]')}`, 3000);
};
await menuOf('诗人');
check('the preset menu: 改名, 用现在的内容覆盖, 删除', (await ev(`${qa('[data-part=menu] [data-part=menu-item]')}.map((x) => x.textContent).join()`)) === '改名,用现在的内容覆盖,删除' && (await ev(`${q('[data-part=menu] [data-act=preset-delete]')}.classList.contains('danger')`)));
await click('[data-part=menu] [data-act=preset-rename]');
await until(`${top} && ${top}.querySelector('input')`, 3000);
check('改名 asks with the name in the box', await ev(`${top}.querySelector('input').value === '诗人' && ${top}.textContent.includes('改名')`));
await promptWith('写诗的人');
await until(`${qa('[data-act=preset-apply]')}.some((x) => x.textContent === '写诗的人')`, 3000);
pr = (await J('/api/chat/presets')).items;
check('改名 renames it', pr.some((x) => x.name === '写诗的人') && !pr.some((x) => x.name === '诗人'), JSON.stringify(pr.map((x) => x.name)));
await menuOf('写诗的人');
await click('[data-part=menu] [data-act=preset-rename]');
await promptWith('写诗的人');
check('the same name asks nothing of the panel', (await patches()).length >= 0 && (await reqs(/^PATCH \/api\/chat\/presets/)).length === 1);
await setVal('[data-part=system-box]', '你是一位严格的诗人。');
check('after the text changed the preset is no longer the one in use', await ev(`${qa('[data-act=preset-apply][data-on=true]')}.length === 0`));
await menuOf('写诗的人');
const tOver = (await toastNow()).id;
await click('[data-part=menu] [data-act=preset-overwrite]');
await until(`window.__reqs.filter((r) => r[1] === 'PATCH' && /presets/.test(r[0])).length === 2`, 3000);
pr = (await J('/api/chat/presets')).items;
check('用现在的内容覆盖 replaces its text and says so', pr.find((x) => x.name === '写诗的人').system === '你是一位严格的诗人。' && (await until(`window.__toastLog.some((t) => t.id > ${tOver} && t.msg === '已用现在的内容覆盖「写诗的人」')`, 3000)), JSON.stringify(pr));
check('the preset is the one in use again', await ev(`${qa('[data-act=preset-apply][data-on=true]')}.map((x) => x.textContent).join()`) === '写诗的人');
await ev(`(${qa('[data-part=preset]')}.find((r) => r.textContent.includes('翻译成英文')).querySelector('[data-act=preset-apply]').click(), true)`);
await until(`${q('[data-part=system-box]')}.value === '把用户发来的内容翻译成地道的英文，只输出译文。'`, 3000);
check('a click applies a preset: the box shows it, a toast says so, newSystem has it', (await toastNow()).msg === '已用预设「翻译成英文」' && await ev(`${ST}.newSystem === '把用户发来的内容翻译成地道的英文，只输出译文。'`));
check('the preset is marked, the preset button has its text as title', await ev(`${qa('[data-act=preset-apply][data-on=true]')}.map((x) => x.textContent).join()`) === '翻译成英文' && await ev(`${qa('[data-act=preset-apply]')}.find((x) => x.textContent === '翻译成英文').title === '把用户发来的内容翻译成地道的英文，只输出译文。'`));
// the box that has the focus takes a preset too
await ev(`(${q('[data-part=system-box]')}.focus(), true)`);
await ev(`(${qa('[data-act=preset-apply]')}.find((x) => x.textContent === '耐心的助手').click(), true)`);
check('a preset taken puts its text in the box also when the box had the focus', await until(`${q('[data-part=system-box]')}.value === '你是一个耐心的助手，回答用中文。'`, 3000));
// overwrite with an empty box
await setVal('[data-part=system-box]', '');
await menuOf('写诗的人');
{
  const t = await toastOf(() => click('[data-part=menu] [data-act=preset-overwrite]'));
  check('用现在的内容覆盖 with an empty box asks for text first', t.msg === '先写一段系统提示词' && (await J('/api/chat/presets')).items.find((x) => x.name === '写诗的人').system === '你是一位严格的诗人。');
}
await setVal('[data-part=system-box]', '你是一位严格的诗人。');
// delete: asked, 取消 keeps, 删除 removes
await menuOf('写诗的人');
await click('[data-part=menu] [data-act=preset-delete]');
await until(`${top}`, 3000);
check('删除 asks 删除预设「写诗的人」？ with 删除 and 取消', await ev(`${top}.textContent.includes('删除预设「写诗的人」？') && ${top}.querySelector('button[type=submit]').textContent === '删除'`));
await confirmCancel();
check('取消 keeps it', (await J('/api/chat/presets')).items.some((x) => x.name === '写诗的人'));
await menuOf('写诗的人');
await click('[data-part=menu] [data-act=preset-delete]');
await confirmOk();
await until(`${qa('[data-part=preset]')}.length === 2`, 3000);
pr = (await J('/api/chat/presets')).items;
check('删除 asks, then removes it', pr.length === 2 && !pr.some((x) => x.name === '写诗的人') && (await ev(`${qa('[data-part=preset]')}.length`)) === 2, JSON.stringify(pr.map((x) => x.name)));
// the list says it loads, and that it is empty
await headAct('system');
await ev(`(sessionStorage.setItem('cg-hold', '^GET /api/chat/presets'), true)`);
await reload();
await headAct('system');
check('while the presets are asked for the list says 加载中…', await until(`(${q('[data-part=presets-empty]')} || {}).textContent === '加载中…'`, 4000), String(await text('[data-part=presets-empty]')));
await ev(`(sessionStorage.removeItem('cg-hold'), window.__release(), true)`);
check('then it shows the presets again', await until(`${qa('[data-part=preset]')}.length === 2`, 4000));
for (const name of ['翻译成英文', '耐心的助手']) {
  await menuOf(name);
  await click('[data-part=menu] [data-act=preset-delete]');
  await confirmOk();
  await until(`!${qa('[data-act=preset-apply]')}.some((x) => x.textContent === ${js(name)})`, 3000);
}
check('without presets the list says how to make one', (await text('[data-part=presets-empty]')) === '还没有预设：写好系统提示词，点「存为预设」。');
await headAct('system');
await J('/mock/chatstate?reset=1');
// the presets list that fails to load
await ev(`(window.__fail = { re: '^GET /api/chat/presets', status: 500, error: '读不了预设' }, true)`);
{
  const t0 = (await toastNow()).id;
  await headAct('system');
  const t = await toastAfter(t0, 4000);
  check('a presets list that fails to load is told, and the list is empty (not 加载中…)', t.msg === '读不了预设' && await until(`(${q('[data-part=presets-empty]')} || {}).textContent === '还没有预设：写好系统提示词，点「存为预设」。'`, 3000), JSON.stringify(t));
  await headAct('system');
}
await ev(`(window.__fail = null, true)`);
// a failing add
await headAct('system');
await until(`${qa('[data-part=preset]')}.length === 2`, 4000);
await setVal('[data-part=system-box]', '一段话');
await ev(`(window.__fail = { re: '^POST /api/chat/presets', status: 500, error: '预设存不了' }, true)`);
await click('[data-act=preset-save]');
{
  const t = await toastOf(() => promptWith('新的'));
  check('a preset that cannot be saved is told, and not added', t.msg === '预设存不了' && (await ev(`${qa('[data-part=preset]')}.length`)) === 2, JSON.stringify(t));
}
await ev(`(window.__fail = null, true)`);
await setVal('[data-part=system-box]', '');
await headAct('system');

// chips in the empty state
await newConv();
await until(`${qa('[data-part=empty] [data-act=chip]')}.length === 2`, 4000);
const chips = await ev(`${qa('[data-part=empty] [data-act=chip]')}.map((x) => x.textContent)`);
check('the empty state shows the presets as chips', chips.join() === '翻译成英文,耐心的助手', chips.join());
await shot(shotName('chips'));
await ev(`(${qa('[data-act=chip]')}.find((x) => x.textContent === '耐心的助手').click(), true)`);
await until(`${ST}.newSystem === '你是一个耐心的助手，回答用中文。'`, 3000);
check('a chip click sets the system prompt of the conversation to come (toast, chip marked)', (await toastNow()).msg === '已用预设「耐心的助手」' && (await ev(`${qa('[data-act=chip].on, [data-act=chip][data-on=true]')}.map((x) => x.textContent).join()`)) === '耐心的助手');
await setBox('介绍一下你自己');
await pressSend();
await waitDone(1);
l1 = await last();
check('the request of that new conversation starts with the preset', l1.messages[0].role === 'system' && l1.messages[0].content === '你是一个耐心的助手，回答用中文。', JSON.stringify(l1.messages[0]));
await newConv();
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 3000);
check('+ 新对话 starts with an empty system prompt again (state and box)', (await sysBox()) === '' && await ev(`${ST}.newSystem === ''`));
check('and the chips are unmarked', await ev(`${qa('[data-act=chip][data-on=true]')}.length === 0`));
await headAct('system');

// ====================================================================================================================
// 9: the parameters (old section 7)
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
await headAct('params');
await until(`${q('[data-part=drawer] [data-part=form]')}`, 4000);
const pp = await panel();
const f0 = await ev(`(() => ({ custom: ${q('[data-input=custom]')}.checked, tempHidden: ${q('[data-input=temperature]')}.closest('label').hidden, reset: !!${q('[data-part=drawer] [data-act=reset]')}, adv: ${q('[data-part=advanced]')}.open, sum: ${q('[data-part=advanced] > summary')}.textContent, resetText: ${q('[data-act=reset]')}.textContent, note: ${q('[data-part=drawer-note]')}.textContent }))()`);
check('参数 opens the page\'s inputs and 恢复默认参数; 「自己设定」 off hides the sampling inputs', pp && pp.title === '参数' && pp.part === 'params' && f0.custom === false && f0.reset && f0.tempHidden && f0.resetText === '恢复默认参数', JSON.stringify([pp, f0]));
check('the 高级设置 details are open, with their label, and the note says the parameters follow the conversation', f0.adv === true && f0.sum === '高级设置' && /参数跟着这个对话保存/.test(f0.note), JSON.stringify(f0));
check('the toggle has its words, the checkbox is the themed one', await ev(`(() => { const l = ${q('[data-input=custom]')}.closest('label'); return l.textContent.trim() === '自己设定采样参数（不勾时用模型和 llama.cpp 的默认值）' && getComputedStyle(${q('[data-input=custom]')}).appearance === 'none'; })()`));
await click('[data-input=custom]');
await until(`!${q('[data-input=temperature]')}.closest('label').hidden`, 3000);
check('turning 「自己设定」 on shows the sampling inputs (when) and writes conv.params at once', await ev(`${ST}.conv.params.custom === true && ${qa('[data-input]')}.filter((x) => !x.closest('label').hidden).length === 8`));
// the conversation is read again (another tab changed its title) while the edit waits to be saved: the edit is not taken back
await fetch(`${BASE}/api/chat/conversations/c_seed00000001`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '读了又读的对话' }) });
await until(`${ST}.conv.title === '读了又读的对话'`, 6000);
check('the open conversation read again while an edit waits to be saved: the form and conv.params keep the edit (「自己设定」 on, the inputs shown)', await ev(`${ST}.conv.params.custom === true && ${q('[data-input=custom]')}.checked && !${q('[data-input=temperature]')}.closest('label').hidden`));
await fetch(`${BASE}/api/chat/conversations/c_seed00000001`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '猫为什么喜欢纸箱' }) });
await until(`${ST}.conv.title === '猫为什么喜欢纸箱'`, 6000);
const sl = await ev(`(() => { const t = ${q('[data-input=temperature]')}; const l = t.closest('label'); return { type: t.type, min: t.min, max: t.max, step: t.step, out: l.querySelector('output').textContent, ends: Array.from(l.querySelectorAll('.gen-range-ends span')).map((x) => x.textContent), label: l.firstChild.textContent.trim(), val: t.value }; })()`);
check('the temperature is a slider with its range, its output 0.70 and the words at its ends', sl.type === 'range' && sl.min === '0' && sl.max === '2' && sl.step === '0.05' && sl.out === '0.70' && sl.ends.join() === '稳定,多变' && sl.label === '温度' && sl.val === '0.7', JSON.stringify(sl));
const grp = await ev(`(() => { const g = ${q('[data-group=samp]')}; const cs = getComputedStyle(g); return { ids: Array.from(g.querySelectorAll('input')).map((x) => x.dataset.input).join(), cols: cs.gridTemplateColumns.split(' ').length, types: Array.from(g.querySelectorAll('input')).map((x) => x.type).join() }; })()`);
check('the sampling group is a grid of two columns with its five number fields', grp.ids === 'top_p,top_k,min_p,repeat_penalty,presence_penalty' && grp.cols === 2 && grp.types === 'number,number,number,number,number', JSON.stringify(grp));
check('max_tokens has its help line below the field', await ev(`(() => { const l = ${q('[data-input=max_tokens]')}.closest('label'); const h = l.querySelector('small'); return !!h && h.textContent === '0 = 不限：到模型自己停下或上下文用完' && h.getBoundingClientRect().top >= ${q('[data-input=max_tokens]')}.getBoundingClientRect().bottom - 1; })()`));
// typing
await ev(`(${q('[data-input=temperature]')}.focus(), true)`);
await setVal('[data-input=temperature]', '0.3');
check('a slider moved: the output follows, conv.params has the value at once', await ev(`${q('[data-input=temperature]')}.closest('label').querySelector('output').textContent === '0.30' && Math.abs(${ST}.conv.params.temperature - 0.3) < 1e-9`));
await ev(`(${q('[data-input=temperature]')}.blur(), true)`);
// wait for the request that carries the new value itself, not for a time (a slow run took longer than 4 s)
await until(`window.__reqs.some((r) => r[1] === 'PATCH' && /"temperature":0\\.3[,}]/.test(r[2] || ''))`, 30000);
const k1 = await conv('c_seed00000001');
check('the values are saved to the conversation (PATCH params after 800 ms)', k1.params.custom === true && Math.abs(k1.params.temperature - 0.3) < 1e-9, JSON.stringify(k1.params));
check('the saved params hold every input of the form (cleaned) and nothing else', Object.keys(k1.params).sort().join() === 'custom,max_tokens,min_p,presence_penalty,repeat_penalty,temperature,top_k,top_p', Object.keys(k1.params).join());
// a number field: typed text stays while it has the focus; out of range is held when it is left; not a number goes to the default
const tk = '[data-input=top_k]';
await ev(`(${q(tk)}.focus(), true)`);
check('the page has the focus for the field (focus works in the test browser)', await ev(`document.activeElement === ${q(tk)}`), await ev(`(document.activeElement || {}).outerHTML.slice(0, 160) + ' ' + document.hasFocus()`));
await setVal(tk, '5.5');
check('typing 5.5 into an integer field: the stored value is 6, the field shows what was typed', await ev(`${ST}.conv.params.top_k === 6 && ${q(tk)}.value === '5.5'`));
await ev(`(${q(tk)}.dispatchEvent(new Event('change', { bubbles: true })), true)`);
check('leaving it shows the value that was stored', await until(`${q(tk)}.value === '6'`, 2000));
await setVal(tk, '500');
check('typing 500 into a field up to 200: 200 is stored at once, the field still shows 500', await ev(`${ST}.conv.params.top_k === 200 && ${q(tk)}.value === '500'`));
await ev(`(${q(tk)}.dispatchEvent(new Event('change', { bubbles: true })), true)`);
check('leaving it holds the field in the range (200)', await until(`${q(tk)}.value === '200'`, 2000));
await setVal(tk, '');
check('an empty field changes nothing while typing', await ev(`${ST}.conv.params.top_k === 200 && ${q(tk)}.value === ''`));
await ev(`(${q(tk)}.dispatchEvent(new Event('change', { bubbles: true })), true)`);
check('and when it is left the default (40) comes back', await until(`${q(tk)}.value === '40'`, 2000) && await ev(`${ST}.conv.params.top_k === 40`));
await setVal('[data-input=min_p]', '-1');
await ev(`(${q('[data-input=min_p]')}.dispatchEvent(new Event('change', { bubbles: true })), true)`);
check('below the range is held at the lower end (0)', await until(`${q('[data-input=min_p]')}.value === '0'`, 2000) && await ev(`${ST}.conv.params.min_p === 0`));
await ev(`(${q(tk)}.blur(), true)`);
await click('[data-input=custom]');
check('turning 「自己设定」 off hides them again, the values stay in the conversation', await until(`${q('[data-input=temperature]')}.closest('label').hidden && ${q('[data-group=samp]')}.hidden`, 3000) && await ev(`${ST}.conv.params.custom === false && Math.abs(${ST}.conv.params.temperature - 0.3) < 1e-9`));
await click('[data-input=custom]');
await until(`!${q('[data-group=samp]')}.hidden`, 3000);
await sleep(100);
await shot(shotName('params'));
await noOverflow('the parameters panel');
// the request carries what build.js made of them
await setBox('用一句话回答');
await pressSend();
await waitDone(3);
l1 = await last();
check('the request carries what build.js made of them (temperature 0.3)', Math.abs(l1.temperature - 0.3) < 1e-9, JSON.stringify(Object.keys(l1)) + l1.temperature);
// per conversation
await openConv('写一首关于秋天的诗');
await until(`${q('[data-input=custom]')}`, 3000);
check('another conversation has its own values (the panel stays open, the form is made again)', (await ev(`${q('[data-input=custom]')}.checked`)) === false && (await panel()) !== null && (await panel()).title === '参数');
await ev(`(${q('[data-input=custom]')}.focus(), true)`);
await click('[data-input=custom]');
await until(`${ST}.conv.params.custom === true`, 2000);
// kept after a reload
await headAct('params');
await reload();
await openConv('猫为什么喜欢纸箱');
check('after a reload the other conversation kept its change (the save came at once with the panel closed)', (await conv('c_seed00000002')).params.custom === true);
await headAct('params');
await until(`${q('[data-input=temperature]')}`, 3000);
check('and the first one has custom on and temperature 0.3', await ev(`${q('[data-input=custom]')}.checked && Math.abs(parseFloat(${q('[data-input=temperature]')}.value) - 0.3) < 1e-9`));
await click('[data-part=drawer] [data-act=reset]');
check('恢复默认参数 resets the form and says so', await until(`!${q('[data-input=custom]')}.checked`, 3000) && (await toastNow()).msg === '参数已恢复默认');
await until(`window.__reqs.filter((r) => r[1] === 'PATCH' && /"custom":false/.test(r[2] || '')).length >= 1`, 4000);
const k2 = await conv('c_seed00000001');
check('and saved the default values (custom off, temperature 0.7, top_k 40)', k2.params.custom === false && Math.abs(k2.params.temperature - 0.7) < 1e-9 && k2.params.top_k === 40, JSON.stringify(k2.params));
await setBox('再来一句');
await pressSend();
await waitDone(4);
l1 = await last();
check('after the reset the request has no temperature of its own', l1.temperature === undefined, String(l1.temperature));
// parameters of a new conversation travel with the first message
await newConv();
check('the panel follows the conversation (a new one: defaults)', (await panel()) !== null && (await ev(`!${q('[data-input=custom]')}.checked`)) && await ev(`${ST}.newParams === null`));
await click('[data-input=custom]');
await until(`${ST}.newParams && ${ST}.newParams.custom === true`, 3000);
await ev(`(${q('[data-input=temperature]')}.focus(), true)`);
await setVal('[data-input=temperature]', '1.25');
check('a new conversation: the values go into newParams (nothing is sent to the panel)', await ev(`Math.abs(${ST}.newParams.temperature - 1.25) < 1e-9 && ${ST}.conv === null`));
await ev(`(${q('[data-input=temperature]')}.blur(), true)`);
await setBox('新对话带参数');
await pressSend();
await waitDone(1);
l1 = await last();
const c2 = (await J('/api/chat/conversations?limit=1')).items[0];
const c2full = await conv(c2.id);
check('a new conversation: the first request uses them and the conversation stores them', Math.abs(l1.temperature - 1.25) < 1e-9 && c2full.params.custom === true && Math.abs(c2full.params.temperature - 1.25) < 1e-9, JSON.stringify([l1.temperature, c2full.params]));
check('the panel stays open on the new conversation with the same values', await until(`${ST}.convId === ${js(c2.id)} && !!${q('[data-input=temperature]')} && Math.abs(parseFloat(${q('[data-input=temperature]')}.value) - 1.25) < 1e-9`, 20000), JSON.stringify(await shown(c2.id)));
// the panel's `chat` event can come while the answer still streams (and before its `done`): the page keeps it and reads the conversation when the answer ended,
// so the drawer of the new conversation has what was typed. The page's event streams are closed after that event, so the panel's own event after the end cannot help.
await newConv();
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 4000);
const SYS3 = '只用一个字回答。';
await setVal('[data-part=system-box]', SYS3);
await headAct('params');
await until(`${q('[data-input=custom]')}`, 4000);
await click('[data-input=custom]');
await until(`${ST}.newParams && ${ST}.newParams.custom === true`, 3000);
await ev(`(${q('[data-input=temperature]')}.focus(), true)`);
await setVal('[data-input=temperature]', '0.75');
await ev(`(${q('[data-input=temperature]')}.blur(), true)`);
await hook('slow=300');
await setBox('慢慢来');
await pressSend();
await until(`${ST}.convId !== '' && ${ST}.streaming.length === 1`, 8000);
const cid3 = await ev(`${ST}.convId`);
const listReads = () => ev(`window.__reqs.filter((r) => r[1] === 'GET' && /\\/api\\/chat\\/conversations\\?/.test(r[0])).length`);
const n3 = await listReads();
await ev(`fetch('/mock/push?event=chat&data=' + encodeURIComponent(${js(JSON.stringify({ id: cid3 }))})).then(() => true)`);
const got3 = await until(`window.__reqs.filter((r) => r[1] === 'GET' && /\\/api\\/chat\\/conversations\\?/.test(r[0])).length > ${n3}`, 8000);
const stillRuns = await ev(`${ST}.streaming.length === 1`);
await ev(`(window.__es || []).forEach((x) => x.close()); true`);
await hook('ms=2');
check('an event of the panel that came while the answer streamed is not lost: the drawer of the new conversation has what was typed after the end', got3 && stillRuns && await waitDone(1, 90000) && await until(`!!${ST}.conv && ${ST}.conv.system === ${js(SYS3)} && !!${q('[data-input=temperature]')} && Math.abs(parseFloat(${q('[data-input=temperature]')}.value) - 0.75) < 1e-9`, 20000), JSON.stringify({ got3, stillRuns, ...(await shown(cid3)) }));
await reload(); // the event streams are open again; the panel was open on the parameters before this step
await newConv();
await headAct('params');
await until(`${q('[data-input=custom]')}`, 4000);
check('+ 新对话 starts with the default values again (the form shows them)', await until(`${ST}.newParams === null && !${q('[data-input=custom]')}.checked`, 3000));
await headAct('params');

// the form of other specs: what the plugin may write (groups of toggles, four columns, the advanced section, other types)
await headAct('params');
await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s,
  modes: [{ id: 'chat', hint: '这一行是方式的提示', defaults: {}, override: {} }],
  groups: { samp: { columns: 4 }, tog: {}, three: { columns: 3 } },
  advanced_label: '更多设置',
  inputs: [
    { id: 'custom', type: 'toggle', label: '自己设定' },
    { id: 'a', type: 'toggle', label: '甲', group: 'tog', default: true, help: '甲的说明' },
    { id: 'b', type: 'toggle', label: '乙', group: 'tog' },
    { id: 'n1', type: 'number', label: '一', group: 'samp', min: 0, max: 9, default: 1 },
    { id: 'n2', type: 'number', label: '二', group: 'samp', min: 0, max: 9, default: 2 },
    { id: 'n3', type: 'number', label: '三', group: 'samp', min: 0, max: 9, default: 3 },
    { id: 'n4', type: 'number', label: '四', group: 'samp', min: 0, max: 9, default: 4 },
    { id: 'sel', type: 'hologram', label: '选一个' },
    { id: 'hid', type: 'number', label: '只在甲开着时', when: { a: true }, default: 7 },
    { id: 'hid2', type: 'number', label: '甲关着时', when: { a: [false] }, default: 8 },
    { id: 'l1', type: 'number', label: '松一', section: 'advanced', default: 1, digits: 1, display: 'slider', min: 0, max: 5, step: 1 },
    { id: 'l2', type: 'number', label: '松二', section: 'advanced', default: 2 },
    { id: 't1', type: 'toggle', label: '丙', section: 'advanced', group: 'three' },
  ], reset: { label: '回到默认' } } }); return true; })()`);
await until(`${q('[data-input=n4]')}`, 3000);
const lay = await ev(`(() => { const cols = (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length;
  return { hint: ${q('[data-part=mode-hint]')}.textContent, hintHidden: ${q('[data-part=mode-hint]')}.hidden, checks: getComputedStyle(${q('[data-group=tog]')}).flexDirection, togTitle: ${q('[data-input=a]')}.closest('label').title, nums: cols(${q('[data-group=samp]')}),
    pending: ${qa('[data-part=input-pending]')}.map((x) => [x.dataset.input, x.textContent, x.hidden]), hid: ${q('[data-input=hid]')}.closest('label').hidden, hid2: ${q('[data-input=hid2]')}.closest('label').hidden,
    adv: ${q('[data-part=advanced] > summary')}.textContent, loose: ${qa('[data-part=advanced] .gen-adv-grid')}.length, looseCols: cols(${q('[data-part=advanced] .gen-adv-grid')}), advGroup: !!${q('[data-part=advanced] [data-group=three]')},
    reset: ${q('[data-act=reset]')}.textContent, digits: ${q('[data-input=l1]')}.closest('label').querySelector('output').textContent, aChecked: ${q('[data-input=a]')}.checked }; })()`);
check('the mode\'s hint is shown above the inputs', lay.hint === '这一行是方式的提示' && lay.hintHidden === false, JSON.stringify(lay));
check('a group of toggles is a checklist (a column), with the help as the title', lay.checks === 'column' && lay.togTitle === '甲的说明' && lay.aChecked === true, JSON.stringify(lay));
check(`a group with four columns is the compact grid of four (two on a phone)`, lay.nums === (phone ? 2 : 4), JSON.stringify(lay));
check('an input of another type says it has not moved over (a grey line, hidden when its `when` does not hold)', lay.pending.length === 1 && lay.pending[0][0] === 'sel' && lay.pending[0][1] === '这一种输入还没有迁移' && lay.pending[0][2] === false, JSON.stringify(lay.pending));
check('`when` shows the input whose value holds, hides the other (a list of values too)', lay.hid === false && lay.hid2 === true, JSON.stringify(lay));
check('the advanced section has the plugin\'s label, its loose inputs share one grid, a group in it is a box of its own, the reset button has its words', lay.adv === '更多设置' && lay.loose === 1 && lay.advGroup && lay.reset === '回到默认' && lay.digits === '1.0', JSON.stringify(lay));
await click('[data-input=a]');
check('turning 甲 off swaps the two inputs that depend on it', await until(`${q('[data-input=hid]')}.closest('label').hidden && !${q('[data-input=hid2]')}.closest('label').hidden`, 3000));
check('a toggle writes its value (false) into the params', await ev(`${ST}.newParams.a === false && ${ST}.newParams.b === false`));
await click('[data-part=advanced] > summary');
check('the 高级设置 details can be closed (and opened) by the reader', await until(`!${q('[data-part=advanced]')}.open`, 2000));
await click('[data-part=advanced] > summary');
await until(`${q('[data-part=advanced]')}.open`, 2000);
// no inputs: the panel has nothing to show and the header has no 参数
await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s, inputs: [], reset: undefined } }); return true; })()`);
check('a plugin without inputs: the 参数 button is gone and the open panel with it', await until(`!${qa('[data-part=head-actions] button')}.some((x) => x.textContent === '参数') && !${q('[data-part=drawer]')} || ${q('[data-part=drawer]')}.hidden`, 3000) && (await panel()) === null);
await reload();

// ====================================================================================================================
// 12: 从素材库选 (the old section 2's picker, with every state it did not play) and 「拿去对话」 (old section 8, through the page's hooks),
//     and the picker as the plugin pages will open it (sounds, one section, other kinds: nothing but `openLibraryPicker`)
// ====================================================================================================================
{
const PK = '[data-part=picker]';
const pk = () => ev(`(() => { const f = ${q(PK)}; if (!f) return null; const d = f.closest('[role=dialog]');
  const ok = f.querySelector('[data-part=picker-ok]'); const more = f.querySelector('[data-part=picker-more]'); const grid = f.querySelector('[data-part=picker-grid]');
  return { title: d.querySelector('h2').textContent, hint: f.querySelector('[data-part=modal-msg]').textContent, kind: f.dataset.kind, current: f.dataset.current,
    tabs: Array.from(f.querySelectorAll('[data-part=picker-tabs] button')).map((t) => [t.textContent, t.dataset.section, t.getAttribute('aria-pressed')]),
    items: Array.from(f.querySelectorAll('[data-part=picker-item]')).map((e) => ({ path: e.dataset.path, kind: e.dataset.kind, sel: e.dataset.selected === 'true' })),
    empty: (f.querySelector('[data-part=picker-empty]') || {}).textContent || null, more: more ? { hidden: more.hidden, dis: more.disabled, text: more.textContent } : null,
    ok: ok ? { text: ok.textContent, dis: ok.disabled, type: ok.type } : null, focusCancel: document.activeElement === f.querySelector('[data-part=picker-cancel]'),
    loading: grid.dataset.loading === 'true', dialogs: document.querySelectorAll('[role=dialog]').length }; })()`);
const pkSettled = (ms = 6000) => until(`${q(PK)} && ${q('[data-part=picker-grid]')}.dataset.loading !== 'true'`, ms);
const pkOpen = async () => { await ev(`(${q('[data-act=pic-lib]')}.focus(), true)`); await click('[data-act=pic-lib]'); await until(`${q(PK)}`, 4000); await pkSettled(); };
const pkGone = (ms = 3000) => until(`!${q(PK)}`, ms);
const pkClose = async () => { await click('[data-part=picker-cancel]'); await pkGone(); };
const pkPick = (i) => ev(`(${qa('[data-part=picker-pick]')}[${i}].click(), true)`);
const pkTab = async (sec) => { await click(`[data-part=picker-tabs] [data-section=${sec}]`); await until(`${q(`[data-part=picker-tabs] [data-section=${sec}]`)}.getAttribute('aria-pressed') === 'true'`, 3000); await pkSettled(); };
const nreq = () => ev(`window.__reqs.length`);
const libReqs = (n0) => ev(`window.__reqs.slice(${n0}).filter((r) => r[1] === 'GET' && r[0].startsWith('/api/library?')).map((r) => r[0])`);
const noLib = () => ev(`(window.__libList = null, true)`);
/** A list the page serves instead of the mock's: `{ uploads: 95, generated: [items...] }` (a number is that many pictures). */
const setLib = (spec) => ev(`(() => { const s = ${js(spec)}; window.__libList = {}; window.__libDone = 0;
  for (const sec of Object.keys(s)) window.__libList[sec] = Array.isArray(s[sec]) ? s[sec] : Array.from({ length: s[sec] }, (_, i) => { const nm = sec + '_' + String(i).padStart(3, '0') + '.png'; return { path: sec + '/' + nm, name: nm, section: sec, kind: 'image', mtime: 1765000000 - i * 60, size: 1000 }; });
  return true; })()`);
const wav = (path, extra) => ({ path, name: path.split('/').pop(), section: path.split('/')[0], kind: 'audio', mtime: 1765000000, size: 1000, ...extra });
const attachLibs = () => ev(`${ST}.attach.map((a) => a.lib)`);
const fill = (n) => ev(`${CTL}.extras.addLibrary(${js(Array.from({ length: n }, (_, i) => ({ path: `uploads/fill${i}.png`, name: `fill${i}.png` })))})`);

await openConv('猫为什么喜欢纸箱');
await clearPics();
// the library as the mock seeded it: the earlier sections uploaded pictures of their own (no thumbnails for those), so the lists are the seeded files only
const seeded = async (sec) => (await J(`/api/library?section=${sec}&kind=image&offset=0&limit=100`)).items.filter((it) => sec === 'generated' || it.name.startsWith('cg_'));
await setLib({ uploads: await seeded('uploads'), generated: await seeded('generated') });
check('the seeded library has pictures in both sections', (await ev(`window.__libList.uploads.length`)) >= 2 && (await ev(`window.__libList.generated.length`)) >= 5);

// ---------- the picker of the chat box ----------
const nA = await nreq();
await pkOpen();
const k1 = await pk();
check('从素材库选 opens the picker: 「从素材库选」, the line for 8 pictures, the tabs 上传的 (pressed) and 生成的, the pictures of the uploads, 用这几张 off, 加载更多 hidden, the focus on 取消', k1.title === '从素材库选' && k1.hint === '点一下选中，最多再选 8 张。' && k1.kind === 'image' && k1.current === 'uploads'
  && JSON.stringify(k1.tabs) === JSON.stringify([['上传的', 'uploads', 'true'], ['生成的', 'generated', 'false']]) && k1.items.length > 0 && k1.items.every((i) => i.kind === 'image' && /^uploads\//.test(i.path) && !i.sel)
  && k1.ok && k1.ok.text === '用这几张' && k1.ok.dis && k1.ok.type === 'submit' && k1.more && k1.more.hidden && k1.empty === null && k1.focusCancel && k1.dialogs === 1, JSON.stringify(k1));
check('the list is asked for the uploads, pictures, 40 at a time', JSON.stringify(await libReqs(nA)) === JSON.stringify(['/api/library?section=uploads&kind=image&offset=0&limit=40']), JSON.stringify(await libReqs(nA)));
await until(`${qa('[data-part=picker-item] img')}.every((i) => i.complete)`, 6000);
check('the thumbnails are the library\'s (the thumbnail address with the mtime) and are shown', await ev(`${qa('[data-part=picker-item] img')}.every((i) => i.src.includes('/api/library/thumb?path=uploads%2F') && /&v=\\d+$/.test(i.src) && i.complete && i.naturalWidth > 0 && i.loading === 'lazy' && i.alt.length > 0)`));
await shot(shotName('picker'));
const first = k1.items[0].path;
await pkPick(0);
const k2 = await pk();
check('a click selects (several may be picked, up to the room): data-selected, the button says 用这 1 张 and is on, the dialog stays', k2.items[0].sel && k2.items.filter((i) => i.sel).length === 1 && k2.ok.text === '用这 1 张' && !k2.ok.dis && k2.dialogs === 1 && (await attachLibs()).length === 0, JSON.stringify(k2));
await pkPick(0);
const k3 = await pk();
check('a second click takes it out again: nothing selected, 用这几张 off', k3.items.every((i) => !i.sel) && k3.ok.text === '用这几张' && k3.ok.dis);
await pkPick(0);
await click('[data-part=picker-ok]');
await pkGone();
await until(`${qa('[data-part=pic] img')}.every((i) => i.complete && i.naturalWidth > 0)`, 6000);
const p1 = await pics();
check('用这 1 张: the picture is in the box by its path (a thumbnail of the library, no upload), the dialog is closed and gave the focus back to 从素材库选', p1.length === 1 && p1[0].lib === first && p1[0].loaded && !p1[0].busy && (await ev(`document.activeElement === ${q('[data-act=pic-lib]')}`))
  && (await ups()).filter((u) => u.url.includes('cg_')).length === 0, JSON.stringify(p1));
check('the state holds it as the old page did: lib, name, mtime, no local url, not uploading', await ev(`(() => { const a = ${ST}.attach[0]; return Object.keys(a).sort().join() === 'id,lib,mtime,name,uploading,url' && a.lib === ${js(first)} && a.url === '' && a.uploading === false && a.name === ${js(first.split('/').pop())} && a.mtime > 0; })()`));
check('and its thumbnail is the library\'s', await ev(`${q('[data-part=pic] img')}.getAttribute('src').startsWith('/api/library/thumb?path=uploads%2F')`));
// a second time: the room is 7, and the picture that is there can be picked again but is not added twice
await pkOpen();
const k4 = await pk();
check('opened again with one picture in the box the line says 7', k4.hint === '点一下选中，最多再选 7 张。', k4.hint);
{
  const t0 = (await toastNow()).id;
  await pkPick(0);
  await click('[data-part=picker-ok]');
  await pkGone();
  check('a picture that is already in the box is not added twice, and nothing is said', (await attachLibs()).length === 1 && (await toastNow()).id === t0, JSON.stringify(await attachLibs()));
}
await clearPics();

// the tabs
await pkOpen();
const nB = await nreq();
await pkTab('generated');
const k5 = await pk();
check('生成的: pressed, the old list is gone and the generated pictures are asked for and shown', JSON.stringify(k5.tabs.map((t) => t[2])) === '["false","true"]' && k5.current === 'generated' && k5.items.length >= 5 && k5.items.every((i) => /^generated\//.test(i.path))
  && JSON.stringify(await libReqs(nB)) === JSON.stringify(['/api/library?section=generated&kind=image&offset=0&limit=40']), JSON.stringify([k5.tabs, k5.items.length, await libReqs(nB)]));
await pkTab('uploads');
const k6 = await pk();
check('and 上传的 again: asked again, the uploads', k6.items.length > 0 && k6.items.every((i) => /^uploads\//.test(i.path)) && JSON.stringify(k6.tabs.map((t) => t[2])) === '["true","false"]');
{
  const n1 = await nreq();
  await click('[data-part=picker-tabs] [data-section=uploads]');
  await frames();
  check('a click on the tab that is pressed asks for nothing', (await libReqs(n1)).length === 0 && (await pk()).items.length === k6.items.length);
}
await pkClose();
check('the picker gave the focus back when it was cancelled, and added nothing', (await attachLibs()).length === 0 && (await ev(`document.activeElement === ${q('[data-act=pic-lib]')}`)));
// the limit: room 2
check('addLibrary gives back how many it took', (await fill(6)) === 6 && (await attachLibs()).length === 6);
await pkOpen();
await pkTab('generated');
const k7 = await pk();
check('with 6 pictures in the box the room is 2: the line says so', k7.hint === '点一下选中，最多再选 2 张。', k7.hint);
await pkPick(0);
await pkPick(1);
await pkPick(2);
const k8 = await pk();
check('a third click does not select (the room is used up): two selected, 用这 2 张', k8.items.filter((i) => i.sel).length === 2 && !k8.items[2].sel && k8.ok.text === '用这 2 张', JSON.stringify(k8.items.slice(0, 3)));
await pkPick(0);
const k9 = await pk();
await pkPick(2);
check('taking one out makes room again: 用这 1 张, and the third can be selected now', k9.ok.text === '用这 1 张' && (await pk()).items.filter((i) => i.sel).length === 2);
await click('[data-part=picker-ok]');
await pkGone();
const l1 = await attachLibs();
check('用这 2 张: both are in the box after the six, in the order they were taken (the second and the third)', l1.length === 8 && l1.slice(6).every((x) => /^generated\//.test(x)) && l1[6] !== l1[7], JSON.stringify(l1));
{
  const t = await toastOf(() => click('[data-act=pic-lib]'));
  check('with 8 pictures in the box the button says so and opens nothing', t.msg === '一条消息最多 8 张图片' && t.type === 'error' && !(await exists(PK)), JSON.stringify(t));
}
await clearPics();
await fill(6);
{
  const t = await toastOf(() => ev(`${CTL}.extras.addLibrary([{ path: 'uploads/n1.png' }, { path: 'uploads/n2.png' }, { path: 'uploads/n3.png' }])`));
  check('three pictures offered for a room of 2: two are taken, the third is left, and the limit is said once', (await attachLibs()).length === 8 && t.msg === '一条消息最多 8 张图片' && t.type === 'error', JSON.stringify(t));
}
await clearPics();
check('an item without a path is passed over', (await ev(`${CTL}.extras.addLibrary([{ name: 'x.png' }, null, {}])`)) === 0 && (await attachLibs()).length === 0);

// cancelling in the three ways
await pkOpen();
await pkPick(0);
await key('Escape');
check('Escape closes the picker and adds nothing', (await pkGone()) && (await attachLibs()).length === 0);
await pkOpen();
await ev(`(${q('[data-part=modal-backdrop]')}.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), true)`);
check('a click on the veil closes it too', (await pkGone()) && (await attachLibs()).length === 0);
await pkOpen();
await ev(`(${q(PK)}.closest('[role=dialog]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), true)`);
await frames();
check('a click inside the dialog does not', await exists(PK));
await pkClose();

// an empty section, and a list that fails
await setLib({ uploads: [], generated: [] });
await pkOpen();
const e1 = await pk();
check('the uploads empty: 「还没有上传过图片：在「素材库」的「上传的」里上传。」, nothing to load more', e1.empty === '还没有上传过图片：在「素材库」的「上传的」里上传。' && e1.items.length === 0 && e1.more.hidden && !e1.loading, JSON.stringify(e1));
await pkTab('generated');
check('the generated empty: 「还没有生成过图片。」', (await pk()).empty === '还没有生成过图片。');
await pkTab('uploads');
check('and the first text again when the tab is changed back (one text, not two)', (await pk()).empty === '还没有上传过图片：在「素材库」的「上传的」里上传。' && (await ev(`${qa('[data-part=picker-empty]')}.length`)) === 1);
await shot(shotName('picker-empty'));
await pkClose();
await noLib();
await ev(`(window.__fail = { re: '^GET /api/library\\\\?', status: 500, error: '素材库暂时用不了' }, true)`);
{
  const t = await toastOf(() => click('[data-act=pic-lib]'));
  await pkSettled();
  const f1 = await pk();
  check('a list that fails: an error toast with the panel\'s words; the dialog stays, with no pictures, no empty text and no 加载更多', t.msg === '素材库暂时用不了' && t.type === 'error' && f1 && f1.items.length === 0 && f1.empty === null && f1.more.hidden && !f1.loading, JSON.stringify([t, f1]));
  await ev(`(window.__fail = null, true)`);
  await pkTab('generated');
  check('changing the tab asks again, and the list comes', (await pk()).items.length >= 5);
}
await pkClose();

// 加载更多, 40 at a time
await setLib({ uploads: 95 });
const nC = await nreq();
await pkOpen();
const m1 = await pk();
check('95 pictures: 40 are shown, 加载更多 is there and on', m1.items.length === 40 && m1.more && !m1.more.hidden && !m1.more.dis && m1.more.text === '加载更多', JSON.stringify([m1.items.length, m1.more]));
await ev(`(window.__hold = '^GET /api/library\\\\?section=uploads&kind=image&offset=40', true)`);
await click('[data-part=picker-more]');
await until(`window.__held.length === 1`, 3000);
const m2 = await pk();
check('while the next 40 are on their way 加载更多 is off and the grid says it is loading', m2.more.dis && m2.loading && m2.items.length === 40);
await ev(`(window.__release(), true)`);
await until(`${qa('[data-part=picker-item]')}.length === 80`, 4000);
const m3 = await pk();
check('then 80, 加载更多 still there', m3.items.length === 80 && !m3.more.hidden && !m3.more.dis);
await click('[data-part=picker-more]');
await until(`${qa('[data-part=picker-item]')}.length === 95`, 4000);
const m4 = await pk();
check('then all 95, in the order of the list, none twice; 加载更多 is hidden', m4.items.length === 95 && m4.more.hidden && new Set(m4.items.map((i) => i.path)).size === 95 && m4.items[0].path === 'uploads/uploads_000.png' && m4.items[94].path === 'uploads/uploads_094.png', JSON.stringify(m4.more));
check('the three requests were offsets 0, 40 and 80, 40 at a time', JSON.stringify(await libReqs(nC)) === JSON.stringify([0, 40, 80].map((o) => `/api/library?section=uploads&kind=image&offset=${o}&limit=40`)), JSON.stringify(await libReqs(nC)));
const geo = await ev(`(() => { const d = ${q(PK)}.closest('[role=dialog]'); const r = d.getBoundingClientRect(); const lefts = new Set(${qa('[data-part=picker-item]')}.slice(0, 40).map((e) => Math.round(e.getBoundingClientRect().left))); return { left: r.left, right: r.right, top: r.top, height: r.height, win: innerWidth, winH: innerHeight, scrolls: d.scrollHeight > d.clientHeight, cols: lefts.size, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
check(phone ? 'the phone: the dialog fits the window, scrolls inside, the grid has columns, no sideways overflow' : 'the dialog is at most 760 px wide, no taller than the window less 48 px, and scrolls inside', geo.left >= 0 && geo.right <= geo.win && geo.height <= geo.winH - 47 && geo.scrolls && geo.cols >= 2 && geo.over <= 1 && (phone || geo.right - geo.left <= 761), JSON.stringify(geo));
await shot(shotName('picker-many'));
// a pick on the second page works as on the first
await pkPick(90);
check('the picture of the second page is selected as well', (await pk()).items[90].sel);
await pkClose();

// a section change while a request is on its way: the old answer is dropped
await setLib({ uploads: 3, generated: 5 });
await ev(`(window.__hold = '^GET /api/library\\\\?section=uploads', true)`);
await click('[data-act=pic-lib]');
await until(`window.__held.length === 1`, 4000);
const w1 = await pk();
check('the first request is on its way: nothing shown yet, the grid is loading', w1.items.length === 0 && w1.loading && w1.empty === null);
await click('[data-part=picker-tabs] [data-section=generated]');
await until(`${qa('[data-part=picker-item]')}.length === 5`, 4000);
await ev(`(window.__release(), true)`);
await until(`window.__libDone >= 2`, 3000);
await frames();
await frames();
const w2 = await pk();
check('the answer of the section that was left comes late and is dropped: the generated five stay, the tab is generated, nothing is loading', w2.items.length === 5 && w2.items.every((i) => /^generated\//.test(i.path)) && w2.current === 'generated' && !w2.loading && w2.more.hidden && w2.empty === null, JSON.stringify(w2));
await pkClose();
await noLib();

// 拿去对话: what pagegen.js asks of a page
const hk = await ev(`(() => { const p = ${CTL}.page; return [p.canSend({ path: 'uploads/a.png', name: 'a.png', kind: 'image' }, {}), p.canSend({ path: 'uploads/a.wav', name: 'a.wav', kind: 'audio' }, {}), p.canSend({}, {}), p.canSend({ name: 'x.JPG' }, {}), p.canSend({ path: 'generated/x/y.webp' }, {}), p.canSend(null, {}), p.canReuse({ params: { mode: 'chat' } })].join(); })()`);
check('canSend is true for pictures only (by kind, else by the name), canReuse is false', hk === 'true,false,false,true,true,false,false', hk);
check('paramsView gives nothing, fromParams gives null', await ev(`(async () => { const p = ${CTL}.page; return JSON.stringify(p.paramsView({ params: {} }, { open: new Set() })) === '[]' && (await p.fromParams({})) === null; })()`));
await ev(`(location.hash = '#dashboard', true)`);
await until(`${q(PAGE)}.hidden`, 4000);
const item = { src: '/api/library/file?path=uploads%2Fcg_ref01.png', path: 'uploads/cg_ref01.png', name: 'cg_ref01.png', mtime: 1765000000, kind: 'image' };
await ev(`${CTL}.page.send(${js(item)}).then(() => true)`);
await until(`document.activeElement === ${q('[data-part=box]')}`, 3000);
const s1 = await ev(`({ hash: location.hash, shown: !${q(PAGE)}.hidden, focus: document.activeElement === ${q('[data-part=box]')} })`);
await until(`${qa('[data-part=pic] img')}.every((i) => i.complete && i.naturalWidth > 0)`, 6000);
const sp = await pics();
check('拿去对话: the chat page is shown (the address is its own), the picture is in the box by its path, the box has the focus', s1.hash === '#create/llama-chat' && s1.shown && s1.focus && sp.length === 1 && sp[0].lib === 'uploads/cg_ref01.png' && sp[0].loaded, JSON.stringify([s1, sp]));
check('send is possible with that picture and no text', await until(`!${q('[data-act=send]')}.disabled`, 3000));
{
  const t = await toastOf(() => ev(`${CTL}.page.send(${js(item)}).then(() => true)`));
  check('the same picture again says it is there already, and is not added twice', t.msg === '这张图已经在输入框里了' && t.type === 'info' && (await pics()).length === 1, JSON.stringify(t));
}
// a picture that is not in the library: fetched, then taken as a pasted file
await ev(`${CTL}.page.send({ src: '/api/library/file?path=uploads%2Fcg_mq1x2.png', name: 'from-page.png' }).then(() => true)`);
await idle(2);
const sp2 = await pics();
check('a picture with an address but no path is fetched and uploaded under its name', sp2.length === 2 && sp2[1].name === 'from-page.png' && sp2[1].lib === 'uploads/from-page.png' && (await ups()).some((u) => u.url === '/api/library/upload?name=from-page.png' && u.method === 'POST'), JSON.stringify(sp2));
await ev(`${CTL}.page.send({ src: '/api/library/file?path=uploads%2Fcg_mq1x2.png' }).then(() => true)`);
await idle(3);
check('one without a name is named by the moment it came (image.png, as pasted)', /^pasted-\d+-\d+\.png$/.test((await pics())[2].name), JSON.stringify(await pics()));
await ev(`(window.__fail = { re: '^GET /api/library/file', status: 404, error: 'gone' }, true)`);
const sErr = await ev(`${CTL}.page.send({ src: '/api/library/file?path=nope.png', name: 'nope.png' }).then(() => 'resolved', (e) => e.message)`);
check('an address that cannot be read: send rejects with 「读取图片失败（HTTP 404）」 (the button around it shows it) and adds nothing', sErr === '读取图片失败（HTTP 404）' && (await pics()).length === 3, sErr);
await ev(`(window.__fail = null, true)`);
await fill(5);
check('the box is full (8)', (await attachLibs()).length === 8);
{
  const t = await toastOf(() => ev(`${CTL}.page.send({ path: 'uploads/one-more.png', name: 'one-more.png', kind: 'image' }).then(() => true)`));
  check('a picture for a full box: the limit is told, nothing is added', t.msg === '一条消息最多 8 张图片' && t.type === 'error' && (await ev(`${ST}.attach.length`)) === 8, JSON.stringify(t));
}
await clearPics();

// the model that cannot see
await hook('vision=0');
await reload();
{
  const t = await toastOf(() => ev(`(${CTL}.extras.pickFromLibrary(), true)`));
  check('without vision the button is off, pickFromLibrary says 「这个模型不能看图」 and opens nothing', t.msg === NO_VISION && t.type === 'error' && !(await exists(PK)) && (await ev(`${q('[data-act=pic-lib]')}.disabled`)), JSON.stringify(t));
  const t2 = await toastOf(() => ev(`${CTL}.page.send({ path: 'uploads/cg_ref01.png', name: 'cg_ref01.png', kind: 'image' }).then(() => true)`));
  check('拿去对话 without vision: the page is shown, the same toast, nothing in the box', t2.msg === NO_VISION && t2.type === 'error' && (await pics()).length === 0 && (await ev(`location.hash`)) === '#create/llama-chat', JSON.stringify(t2));
  const t3 = await toastOf(() => ev(`(${CTL}.extras.addLibrary([{ path: 'uploads/x.png' }]), true)`));
  check('addLibrary without vision: the toast, 0 added', t3.msg === NO_VISION && (await attachLibs()).length === 0);
}
await hook('vision=1');
await reload();
check('vision again: the button is on', await ev(`!${q('[data-act=pic-lib]')}.disabled`));

// ---------- the picker as the plugin pages open it ----------
await ev(`(() => { window.__auds = []; const p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__auds.push(this); return p.call(this); }; window.__picked = null; return true; })()`);
const openOther = async (o) => {
  await ev(`(window.__picked = null, window.__cg.library.openPicker(Object.assign({ onPick: (l) => { window.__picked = l.map((x) => x.path); } }, ${js(o)})), true)`);
  await until(`${q(PK)}`, 4000);
  await pkSettled();
};
const sounds = [wav('uploads/ref_voice.wav'), wav('generated/voice-lab/tts_0001.wav', { title: '第二段', mtime: 0 })];
await setLib({ uploads: sounds, generated: [] });
await openOther({ kind: 'audio', room: 1, sections: ['uploads', 'generated'] });
const a1 = await pk();
check('kind audio, room 1: 「点一下选中这段声音。」, the tabs, a row per sound, no submit button, 取消 has the focus', a1.title === '从素材库选' && a1.hint === '点一下选中这段声音。' && a1.kind === 'audio' && a1.tabs.length === 2 && a1.items.length === 2 && a1.items.every((i) => i.kind === 'audio') && a1.ok === null && a1.focusCancel && a1.dialogs === 1, JSON.stringify(a1));
await until(`${qa('[data-part=picker-dur]')}.every((e) => /^\\d:\\d\\d$/.test(e.textContent))`, 6000);
const row = await ev(`${qa('[data-part=picker-item]')}.map((r) => ({ title: r.querySelector('[data-part=picker-title]').textContent, dur: r.querySelector('[data-part=picker-dur]').textContent, date: r.querySelector('[data-part=picker-date]').textContent, play: r.querySelector('[data-part=audio-play]').textContent, label: r.querySelector('[data-part=audio-play]').getAttribute('aria-label'), tip: r.querySelector('[data-part=picker-pick]').title, w: r.getBoundingClientRect().width, gw: r.parentElement.getBoundingClientRect().width }))`);
check('each row: ▶, the title (else the name), its length once the sound is read, its date (none without a time); the rows fill the list (one column)', row[0].title === 'ref_voice.wav' && row[1].title === '第二段' && row.every((r) => /^\d:\d\d$/.test(r.dur) && r.play === '▶' && r.w > r.gw - 20) && /^(\d+\/\d+ |昨天 )?\d\d:\d\d$/.test(row[0].date) && row[1].date === ''
  && row[0].label === '播放 ref_voice.wav' && row[1].label === '播放 第二段' && row[0].tip === 'ref_voice.wav' && row[1].tip === 'tts_0001.wav', JSON.stringify(row));
await shot(shotName('picker-audio'));
await ev(`(${qa('[data-part=picker-item] [data-part=audio-play]')}[0].click(), true)`);
check('▶ plays the sound: the button turns to ❚❚ and says 暂停', await until(`window.__auds.length === 1 && !window.__auds[0].paused && ${qa('[data-part=audio-play]')}[0].dataset.on === 'true' && ${qa('[data-part=audio-play]')}[0].title === '暂停' && ${qa('[data-part=audio-play]')}[0].textContent === '❚❚'`, 4000));
check('and does not pick it', (await pk()).dialogs === 1 && (await ev(`window.__picked`)) === null);
await ev(`(${qa('[data-part=picker-item] [data-part=audio-play]')}[1].click(), true)`);
check('playing the second pauses the first (one sound at a time)', await until(`window.__auds.length === 2 && !window.__auds[1].paused && window.__auds[0].paused && ${qa('[data-part=audio-play]')}[0].dataset.on !== 'true'`, 4000));
await pkPick(1);
await pkGone();
const a2 = await ev(`({ picked: window.__picked, paused: window.__auds.every((a) => a.paused) })`);
check('a click on a sound picks it (one, at once), closes the dialog and stops every sound', JSON.stringify(a2.picked) === '["generated/voice-lab/tts_0001.wav"]' && a2.paused, JSON.stringify(a2));
// room 2
await openOther({ kind: 'audio', room: 2, sections: ['uploads'] });
const a3 = await pk();
check('room 2: 「点一下选中，最多再选 2 段。」, no tabs for one section, the submit button 用这几段 (off)', a3.hint === '点一下选中，最多再选 2 段。' && a3.tabs.length === 0 && a3.ok && a3.ok.text === '用这几段' && a3.ok.dis, JSON.stringify(a3));
await ev(`(${qa('[data-part=picker-item] [data-part=audio-play]')}[0].click(), true)`);
await until(`!window.__auds[window.__auds.length - 1].paused`, 4000);
await pkPick(1);
await pkPick(0);
const a4 = await pk();
check('both selected: 用这 2 段; the sound that plays goes on', a4.items.every((i) => i.sel) && a4.ok.text === '用这 2 段' && !a4.ok.dis && (await ev(`!window.__auds[window.__auds.length - 1].paused`)));
await click('[data-part=picker-ok]');
await pkGone();
const a5 = await ev(`({ picked: window.__picked, paused: window.__auds.every((a) => a.paused) })`);
check('用这 2 段 hands them over in the order they were taken, closes and stops the sound', JSON.stringify(a5.picked) === '["generated/voice-lab/tts_0001.wav","uploads/ref_voice.wav"]' && a5.paused, JSON.stringify(a5));
// Escape and 取消 stop the sound too
await openOther({ kind: 'audio', room: 1, sections: ['uploads'] });
await ev(`(${qa('[data-part=picker-item] [data-part=audio-play]')}[0].click(), true)`);
await until(`!window.__auds[window.__auds.length - 1].paused`, 4000);
await key('Escape');
await pkGone();
check('Escape closes the dialog, stops the sound and picks nothing', await ev(`window.__auds.every((a) => a.paused) && window.__picked === null`));
await openOther({ kind: 'audio', room: 1, sections: ['uploads'] });
await ev(`(${qa('[data-part=picker-item] [data-part=audio-play]')}[0].click(), true)`);
await until(`!window.__auds[window.__auds.length - 1].paused`, 4000);
await pkClose();
check('取消 stops the sound too', await ev(`window.__auds.every((a) => a.paused) && window.__picked === null`));
// empty sounds, and the words of other kinds
await setLib({ uploads: [], generated: [] });
await openOther({ kind: 'audio', room: 1, sections: ['uploads', 'generated'] });
const a6 = await pk();
await pkTab('generated');
const a7 = await pk();
check('no sounds: 「还没有上传过声音：…」 and 「还没有生成过声音。」', a6.empty === '还没有上传过声音：在「素材库」的「上传的」里上传。' && a7.empty === '还没有生成过声音。', JSON.stringify([a6.empty, a7.empty]));
await pkClose();
await setLib({ uploads: [{ path: 'uploads/notes.txt', name: 'notes.txt', section: 'uploads', kind: 'text', mtime: 1765000000, size: 20 }] });
await openOther({ kind: 'text', room: 1, sections: ['uploads'] });
const a8 = await pk();
check('another kind: 「点一下选中这个文件。」, the file shown by its name', a8.hint === '点一下选中这个文件。' && a8.items.length === 1 && a8.items[0].kind === 'text' && (await ev(`${q('[data-part=picker-pick]')}.textContent`)) === 'notes.txt', JSON.stringify(a8));
await pkPick(0);
await pkGone();
check('and a click on it picks it', JSON.stringify(await ev(`window.__picked`)) === '["uploads/notes.txt"]');
await setLib({ uploads: 2, generated: 2 });
await openOther({ kind: 'image', room: 1, sections: ['generated'] });
const a9 = await pk();
check('one section: no tabs, that section is asked for, 「点一下选中这张图。」, no submit button', a9.tabs.length === 0 && a9.current === 'generated' && a9.hint === '点一下选中这张图。' && a9.items.length === 2 && a9.ok === null, JSON.stringify(a9));
await pkPick(1);
await pkGone();
check('a click picks the picture at once, with the item the list gave', JSON.stringify(await ev(`window.__picked`)) === '["generated/generated_001.png"]');
await openOther({ kind: 'image', room: 3, sections: ['bogus'] });
check('a section the panel does not have is left out: the uploads are shown', (await pk()).current === 'uploads');
await openOther({ kind: 'image', room: 3, sections: ['generated'] });
check('opening a picker over an open one leaves one dialog, the new one', (await pk()).dialogs === 1 && (await pk()).current === 'generated');
await pkClose();
await noLib();
await clearPics();
}

// ====================================================================================================================
// 10: layout and what stays
// ====================================================================================================================
await openConv('猫为什么喜欢纸箱');
await chooser([{ name: 'lay1.png' }, { name: 'lay2.png' }]);
await idle(2);
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 3000);
await sleep(200);
const lay1 = await ev(`(() => { const d = document.documentElement; const dr = ${q('[data-part=drawer]')}.getBoundingClientRect(); const cv = ${q(`${PAGE} .chat-conv`)}.getBoundingClientRect(); const cp = ${q('[data-part=composer]')}.getBoundingClientRect(); const th = ${q('[data-part=thread]')}.getBoundingClientRect(); return { doc: d.scrollWidth - d.clientWidth, drRight: Math.round(dr.right), drW: Math.round(dr.width), drTop: Math.round(dr.top - th.top), drBottom: Math.round(dr.bottom - th.bottom), convRight: Math.round(cv.right), vw: innerWidth, cpRight: Math.round(cp.right) }; })()`);
check(phone ? 'phone (390 px): no horizontal overflow, the panel fills the conversation, pictures fit' : 'desktop: no overflow, the panel is 420 px wide inside the conversation, over the thread from top to bottom', lay1.doc <= 1 && lay1.drRight <= lay1.convRight + 1 && lay1.cpRight <= lay1.vw + 1 && (phone ? lay1.drW >= lay1.convRight - 400 : lay1.drW === 420) && lay1.drTop === 0 && lay1.drBottom === 0, JSON.stringify(lay1));
await shot(shotName('layout'));
// the panel and the page leaving
await setVal('[data-part=system-box]', '离开页面时的字');
await ev(`(location.hash = '#dashboard', true)`);
await until(`${q(PAGE)}.hidden`, 4000);
await ev(`(location.hash = '#create/llama-chat', true)`);
await until(`!${q(PAGE)}.hidden`, 4000);
check('the tab left and come back: the panel is still open with the text, the pictures are still there', (await panel()) !== null && (await sysBox()) === '离开页面时的字' && (await pics()).length === 2);
await headAct('system');
await headAct('params');
await until(`${q('[data-part=form]')}`, 3000);
const lay2 = await ev(`(() => { const d = document.documentElement; const body = ${q('.chat-drawer-body')}; return { doc: d.scrollWidth - d.clientWidth, bodyOver: body.scrollWidth - body.clientWidth }; })()`);
check('the parameters panel has no sideways overflow', lay2.doc <= 1 && lay2.bodyOver <= 1, JSON.stringify(lay2));
await shot(shotName('layout-params'));
await headAct('params');
await clearPics();

// ====================================================================================================================
// 11: timers, a login that goes, no polling
// ====================================================================================================================
await headAct('system');
await until(`${q('[data-part=system-box]')}`, 3000);
const nBefore = (await patches()).length;
await setVal('[data-part=system-box]', '不会存下来的字');
await ev(`(${CG.replace('.getState()', '')}.setState({ auth: 'login' }), true)`);
await sleep(1300);
check('when the login goes the save that was waiting is dropped (nothing is sent after it)', (await patches()).length === nBefore && await ev(`${CG}.auth === 'login'`), JSON.stringify(await patches()));
await ev(`(${CG.replace('.getState()', '')}.setState({ auth: 'app' }), true)`);
await reload();
await sleep(300);
const idle0 = await ev(`window.__reqs.length`);
await sleep(3500);
const idleReqs = await ev(`window.__reqs.slice(${idle0}).filter((r) => /\\/api\\/(chat|plugins|library)/.test(r[0])).map((r) => r[1] + ' ' + r[0])`);
check('at rest the page asks for nothing: no polling, no timer of the box sends anything', idleReqs.length === 0, idleReqs.join(' | '));

// ---------- the end ----------
await J('/mock/chatstate?reset=1');
await hook('reset=1&ms=2');
await shot(shotName('final'));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
