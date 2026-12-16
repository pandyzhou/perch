// A real mouse press on the enlarged view's 删除 (the lost click of 2026-12-13: pressing pushed the button 4px out of the side panel,
// the scrollbar came, the buttons rewrapped and the release landed on 拿去对话), on the React page, opened from the 素材库.
// Real mouse events (Input.dispatchMouseEvent) in a window with scrollbars shown, at the size given (cdp_lightbox.mjs does the same
// at one size, 1687x931). Also: a toast is seen above the enlarged view and takes no click; a delete on its way closes the view
// at once, says 正在删除… and then 已删除 (a second delete of the same file: cdp_library.mjs).
// usage: node web/cdp_press.mjs <out-dir> <width> <height>   (mock: fresh, MOCK_WEB_DIST=<the built page>, MOCK_CHAT=1, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, w = '1200', h = '900'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await browser(0, { width: Number(w), height: Number(h), dpr: 1, scrollbars: true });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => untilRaw(expr, ms, step);
const js = (s) => JSON.stringify(s);
const P = (name) => `[data-part=${name}]`;

await pageSetup(b, false);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-library', ${js(JSON.stringify({ section: 'generated', kind: '', plugin: '', mine: false }))}); } catch (e) {}
  const __d = window.fetch; window.fetch = async (u, o) => {
    if (String(u).includes('/api/library/delete') && window.__delayDelete) await new Promise((r) => setTimeout(r, window.__delayDelete));
    return __d(u, o); };` });

const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
const ACTS = `${P('lb')} ${P('lb-actions')} > *`;
const del = `Array.from(document.querySelectorAll(${js(ACTS)})).find((x) => x.textContent === '删除')`;
const confirmBox = `Array.from(document.querySelectorAll('[data-part=modal-backdrop]:not([data-lb-backdrop])')).find((m) => m.textContent.includes('从面板上删除'))`;
const deletes = () => ev(`window.__reqs.filter((r) => r[1] === 'POST' && r[0].includes('/api/library/delete')).length`);

async function openFirst() {
  await send('Page.navigate', { url: `${BASE}/#library` });
  await until(`!!window.__cg && window.__cg.store.getState().auth === 'app' && document.querySelectorAll('[data-part=lib-item][data-kind=image] [data-part=lib-thumb]').length > 0`, 30000, 150);
  await sleep(800);
  const path = await ev(`document.querySelector('[data-part=lib-item][data-kind=image]').dataset.path`);
  await ev(`(document.querySelector('[data-part=lib-item][data-kind=image] [data-part=lib-thumb]').click(), true)`);
  await until(`!!document.querySelector(${js(P('lb'))}) && !!document.querySelector('img.pswp__img') && !!(${del})`, 10000);
  await sleep(1200);
  return path;
}

/** Press 删除 with the mouse, look while it is held, release. */
async function pressDelete() {
  const r = await ev(`(() => { const r = ${del}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const look = () => ev(`(() => { const s = document.querySelector('[data-part=lb-side]') || ${del}.closest('aside') || ${del}.parentElement; const u = document.elementFromPoint(${r.x}, ${r.y});
    return { width: s.clientWidth, overflow: s.scrollHeight - s.clientHeight, under: u ? u.textContent.trim() : '' }; })()`);
  await mouse('mouseMoved', r.x, r.y);
  await sleep(150);
  const before = await look();
  await mouse('mousePressed', r.x, r.y, { clickCount: 1 });
  await sleep(250);
  const held = await look();
  await mouse('mouseReleased', r.x, r.y, { clickCount: 1 });
  await sleep(450);
  return { before, held };
}

// ---------- the press ----------
const path = await openFirst();
const acts = await ev(`Array.from(document.querySelectorAll(${js(ACTS)})).map((x) => x.textContent)`);
await ev(`(document.querySelector(${js(`${P('lb')} ${P('lb-more')}`)}).click(), true)`);
await sleep(200);
const menu = await ev(`Array.from(document.querySelectorAll(${js(`${P('lb-menu')} button`)})).map((x) => x.textContent)`);
await ev(`(document.querySelector(${js(`${P('lb')} ${P('lb-more')}`)}).click(), true)`);
await sleep(150);
check('the view has 拿去对话 and 删除 (as on the panel with the chat plugin)', acts.includes('拿去…') && menu.includes('拿去对话') && acts[acts.length - 1] === '删除', JSON.stringify({ acts, menu }));
const p1 = await pressDelete();
check('held: the side panel keeps its width and 删除 stays under the pointer', p1.held.width === p1.before.width && p1.held.under === '删除', JSON.stringify(p1));
check('held: the pressed button stays inside the panel (no overflow from the press)', p1.held.overflow <= Math.max(0, p1.before.overflow), JSON.stringify(p1));
check('released on 删除: the confirm dialog opens', await ev(`!!${confirmBox}`));
await shot(join(out, `confirm-${w}x${h}.png`));
await ev(`(Array.from(${confirmBox}.querySelectorAll('button')).find((x) => x.textContent === '取消').click(), true)`);
await sleep(300);
check('取消: nothing sent, the picture stays', (await deletes()) === 0 && !(await ev(`!!${confirmBox}`)) && (await ev(`!!${del}`)));

// ---------- the toast, above the view ----------
// elementFromPoint skips what takes no pointer: hit testing is let on for the look only
const onTop = `((x) => { const pe = getComputedStyle(x).pointerEvents; x.style.pointerEvents = 'auto'; const r = x.getBoundingClientRect();
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); x.style.pointerEvents = ''; return { seen: !!top && x.contains(top), pe }; })(document.getElementById('toast'))`;
const say = (msg) => ev(`(window.__cg.store.setState({ toast: { id: Date.now(), msg: ${js(msg)}, type: 'info' } }), true)`);
await say('看得见');
await until(`document.getElementById('toast').textContent === '看得见' && !document.getElementById('toast').classList.contains('hidden')`, 3000);
const t = await ev(`(() => ({ ...${onTop}, z: getComputedStyle(document.getElementById('toast')).zIndex }))()`);
check('a toast is seen above the enlarged view', t.seen, JSON.stringify(t));
check('a toast takes no click (what is under it still can be pressed)', t.pe === 'none', JSON.stringify(t));

// ---------- a delete on its way ----------
await ev(`window.__delayDelete = 1500; true`);
await pressDelete();
await ev(`(Array.from(${confirmBox}.querySelectorAll('button')).find((x) => x.textContent === '删除').click(), true)`);
await sleep(200);
const gone = await ev(`!document.querySelector('[data-part=lib-item][data-path=${js(path)}]') && !document.querySelector(${js(P('lb'))})`);
const again = await ev(`document.getElementById('toast').textContent`);
// the request leaves after the delay of 1500 ms (window.__delayDelete): wait for it, then count
await until(`window.__reqs.filter((r) => r[1] === 'POST' && r[0].includes('/api/library/delete')).length >= 1`, 6000);
check('a delete on its way: out of the grid and the view closed at once, 正在删除…, sent once', gone && again === '正在删除…' && (await deletes()) === 1, JSON.stringify([gone, again, await deletes()]));
await until(`document.getElementById('toast').textContent === '已删除'`, 6000);
const done = await ev(`(() => { const x = document.getElementById('toast');
  return { text: x.classList.contains('hidden') ? '' : x.textContent, seen: ${onTop}.seen, open: !!document.querySelector(${js(P('lb'))}) }; })()`);
check('done: 已删除 is seen; the view is closed; one request in all', done.text === '已删除' && done.seen && !done.open && (await deletes()) === 1, JSON.stringify(done));
await shot(join(out, `deleted-${w}x${h}.png`));

check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
process.exit(summary() ? 0 : 1);
