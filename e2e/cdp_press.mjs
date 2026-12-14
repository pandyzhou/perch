// A real mouse press on the enlarged view's 删除 (the lost click of 2026-12-13: pressing pushed the button
// 4px out of the side panel, the scrollbar came, the buttons rewrapped and the release landed on 拿去对话).
// Scrollbars are shown (they take room, as on a desktop). Also: a toast is seen above the enlarged view and
// takes no click; a second delete of a picture whose delete is on its way says 正在删除… and sends nothing.
// usage: node cdp_press.mjs <out-dir> <width> <height>   (mock: MOCK_CHAT=1, fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, w = '1200', h = '900'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await browser(0, { width: Number(w), height: Number(h), dpr: 1, scrollbars: true });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 300)); };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); localStorage.removeItem('cg-library'); } catch (_) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = async (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET']);
    if (String(u).includes('/api/library/delete') && window.__delayDelete) await new Promise((r) => setTimeout(r, window.__delayDelete));
    return __f(u, o); };` });

const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
const del = `Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions button')).find((x) => x.textContent === '删除')`;
const confirmBox = `Array.from(document.querySelectorAll('.modal-backdrop .modal')).find((m) => m.textContent.includes('请确认'))`;
const deletes = () => ev(`window.__reqs.filter((r) => r[1] === 'POST' && r[0].includes('/api/library/delete')).length`);

async function openFirst() {
  await send('Page.navigate', { url: `${BASE}/#library` });
  for (let i = 0; i < 60; i++) {
    if (await ev(`document.querySelectorAll('#lib-grid .lib-item.image .lib-thumb').length > 0`).catch(() => false)) break;
    await sleep(250);
  }
  await sleep(800);
  const path = await ev(`document.querySelector('#lib-grid .lib-item.image').dataset.path`);
  await ev(`(document.querySelector('#lib-grid .lib-item.image .lib-thumb').click(), true)`);
  await sleep(1500);
  return path;
}

/** Press 删除 with the mouse, look while it is held, release. */
async function pressDelete() {
  const r = await ev(`(() => { const r = ${del}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const look = () => ev(`(() => { const s = document.querySelector('.gen-lb-side'); const u = document.elementFromPoint(${r.x}, ${r.y});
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
const acts = await ev(`Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions > *')).map((x) => x.textContent)`);
await ev(`(document.querySelector('.gen-lightbox .gen-lb-more').click(), true)`);
await sleep(200);
const menu = await ev(`Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-menu button')).map((x) => x.textContent)`);
await ev(`(document.querySelector('.gen-lightbox .gen-lb-more').click(), true)`);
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
const t = await ev(`(() => { toast('看得见'); return { ...${onTop}, z: getComputedStyle(document.getElementById('toast')).zIndex }; })()`);
check('a toast is seen above the enlarged view', t.seen, JSON.stringify(t));
check('a toast takes no click (what is under it still can be pressed)', t.pe === 'none', JSON.stringify(t));

// ---------- a delete on its way: a second one says so ----------
await ev(`window.__delayDelete = 1500; true`);
await pressDelete();
await ev(`(Array.from(${confirmBox}.querySelectorAll('button')).find((x) => x.textContent === '删除').click(), true)`);
await sleep(200);
const gone = await ev(`!document.querySelector('#lib-grid .lib-item[data-path="${path}"]')`);
await ev(`(toast('别的'), libDeleteNow([${JSON.stringify(path)}]), true)`);
await sleep(100);
const again = await ev(`document.getElementById('toast').textContent`);
check('a delete on its way: out of the grid at once; deleting it again says 正在删除… and sends nothing more', gone && again === '正在删除…' && (await deletes()) === 1, JSON.stringify([gone, again, await deletes()]));
await sleep(1900);
const done = await ev(`(() => { const x = document.getElementById('toast');
  return { text: x.classList.contains('hidden') ? '' : x.textContent, seen: ${onTop}.seen, open: !!document.querySelector('.gen-lightbox') }; })()`);
check('done: 已删除 is seen; the delete closed the view', done.text === '已删除' && done.seen && !done.open, JSON.stringify(done));
await shot(join(out, `deleted-${w}x${h}.png`));

check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
