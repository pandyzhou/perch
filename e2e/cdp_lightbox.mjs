// The enlarged picture view over the whole window: its layout, what the mouse does on the picture and beside it,
// the panel with its long text, and the 拿去… menu; with real mouse events and scrollbars shown.
// At phone width: the layout and touch (double tap, swipe, a tap beside the picture).
// usage: node cdp_lightbox.mjs <out-dir> [phone] [dark]   (mock: fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1687, height: 931, dpr: 1, scrollbars: true });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 600)); };
const near = (a, c, tol = 1.5) => typeof a === 'number' && typeof c === 'number' && Math.abs(a - c) <= tol;

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.removeItem('cg-library'); } catch (_) {}
  window.__long = '雨夜的东京街头，穿黄色雨衣的少女回头看，霓虹灯倒映在积水里，电影感。'.repeat(12);
  const __f = window.fetch;
  window.fetch = async (u, o) => {
    const url = String((u && u.url) || u);
    const r = await __f(u, o);
    if (!url.includes('/api/library?')) return r;
    try {
      const j = await r.clone().json();
      const it = (j.items || []).find((x) => x.kind === 'image' && x.params && typeof x.params === 'object' && typeof x.params.prompt === 'string');
      if (it) it.params.prompt = window.__long;
      return new Response(JSON.stringify(j), { status: r.status, headers: { 'Content-Type': 'application/json' } });
    } catch (_) { return r; }
  };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });` });

// ---------- helpers ----------
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
async function click(x, y) {
  await mouse('mouseMoved', x, y);
  await mouse('mousePressed', x, y, { clickCount: 1 });
  await mouse('mouseReleased', x, y, { clickCount: 1 });
}
async function dblclick(x, y) {
  await click(x, y);
  await sleep(30);
  await mouse('mousePressed', x, y, { clickCount: 2 });
  await mouse('mouseReleased', x, y, { clickCount: 2 });
}
async function drag(x1, y1, x2, y2, { steps = 8, hold = 0 } = {}) {
  await mouse('mouseMoved', x1, y1);
  await mouse('mousePressed', x1, y1, { clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    await mouse('mouseMoved', x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, { buttons: 1 });
    await sleep(20);
  }
  if (hold) await sleep(hold); // still pointer at the release: no momentum
  await mouse('mouseReleased', x2, y2, { clickCount: 1 });
}
const wheel = (x, y, deltaY) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
async function key(k, code, vk) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
}
const KEYS = {
  Escape: ['Escape', 'Escape', 27], ArrowRight: ['ArrowRight', 'ArrowRight', 39], ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37],
  ArrowDown: ['ArrowDown', 'ArrowDown', 40], i: ['i', 'KeyI', 73], 0: ['0', 'Digit0', 48], '+': ['+', 'Equal', 187], '-': ['-', 'Minus', 189],
};
const press = (name) => key(...KEYS[name]);
const rect = (sel) => ev(`(() => { const x = document.querySelector(${JSON.stringify(sel)}); if (!x) return null; const r = x.getBoundingClientRect(); const f = (v) => Math.round(v * 10) / 10;
  return { left: f(r.left), top: f(r.top), right: f(r.right), bottom: f(r.bottom), width: f(r.width), height: f(r.height) }; })()`);
const pic = () => ev(`(() => { const m = document.querySelector('.gen-lb-media'); if (!m) return null; const mr = m.getBoundingClientRect(); let best = null;
  for (const im of m.querySelectorAll('img.pswp__img')) { const r = im.getBoundingClientRect(); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
    if (cx < mr.left || cx > mr.right || cy < mr.top || cy > mr.bottom) continue;
    if (!best || r.width * r.height > best.width * best.height) best = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; }
  if (!best) return null;
  const f = (v) => Math.round(v * 10) / 10; for (const k of Object.keys(best)) best[k] = f(best[k]);
  best.zoom = (document.querySelector('.gen-lb-zoom') || {}).textContent; best.count = (document.querySelector('.gen-lb-count') || {}).textContent; return best; })()`);
const until = async (expr, ms = 4000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await ev(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const viewOpen = () => ev(`!!document.querySelector('.gen-lightbox')`);
const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const same = (p, q, tol = 1.5) => !!p && !!q && ['left', 'top', 'width', 'height'].every((k) => near(p[k], q[k], tol));
const num = (t) => Number(String(t).replace('%', ''));
const win = () => ev(`({ w: innerWidth, h: innerHeight, bar: innerWidth - document.documentElement.clientWidth })`);
const textsOf = (sel) => ev(`Array.from(document.querySelectorAll(${JSON.stringify(sel)})).map((x) => x.textContent)`);

async function open() {
  if (phone) {
    await ev(`(document.querySelector('#lib-grid .lib-item.image .lib-thumb').click(), true)`);
  } else {
    const r = await rect('#lib-grid .lib-item.image .lib-thumb');
    const c = centre(r);
    await click(c.x, c.y);
  }
  await until(`!!document.querySelector('.gen-lightbox')`, 5000);
  await sleep(1200);
}

// ---------- the library page ----------
await send('Page.navigate', { url: `${BASE}/#library` });
await until(`document.querySelectorAll('#lib-grid .lib-item.image .lib-thumb').length > 0`, 15000);
await sleep(800);

if (!phone) {
  // ---------- desktop ----------
  await ev(`(window.scrollTo(0, 60), true)`);
  await sleep(200);
  const { y0, bar0 } = await ev(`({ y0: window.scrollY, bar0: innerWidth - document.documentElement.clientWidth })`);
  check('the page under it can scroll and shows its scrollbar (so that the next checks mean something)', y0 > 0 && bar0 > 0, JSON.stringify({ y0, bar0 }));
  await open();

  const W0 = await win();
  const bd = await rect('.gen-lb-backdrop');
  check('the view covers the whole window; the page loses its scrollbar', !!bd && near(bd.left, 0) && near(bd.top, 0) && near(bd.right, W0.w) && near(bd.bottom, W0.h) && W0.bar === 0, JSON.stringify({ bd, W0 }));
  const st = await ev(`({ bg: getComputedStyle(document.querySelector('.gen-lb-backdrop')).backgroundColor, cls: document.querySelector('.gen-lightbox').className })`);
  check('the stage is dark in this theme too; the view is no card', st.bg === 'rgb(18, 18, 18)' && !/\b(card|modal)\b/.test(st.cls), JSON.stringify(st));
  const media = await rect('.gen-lb-media');
  const side = await rect('.gen-lb-side');
  check('the stage and the panel share the window: the panel 360 to 420 px wide on the right',
    !!media && !!side && near(media.left, 0) && near(media.top, 0) && near(media.height, W0.h) && near(side.right, W0.w) && side.width >= 360 && side.width <= 420 && near(media.width + side.width, W0.w),
    JSON.stringify({ media, side, W0 }));

  const metaText = await ev(`(document.querySelector('.gen-lb-meta') || {}).textContent`);
  const wh = /^(\d+) × (\d+)/.exec(metaText || '');
  const W = wh ? Number(wh[1]) : 0;
  const H = wh ? Number(wh[2]) : 0;
  const fit = Math.min(1, (media.width - 24) / W, (media.height - 24) / H);
  const p5 = await pic();
  check('the picture fills the stage but for 12px',
    !!p5 && !!wh && near(p5.width, W * fit) && near(p5.height, H * fit) && near(p5.left + p5.width / 2, media.left + media.width / 2) && near(p5.top + p5.height / 2, media.top + media.height / 2)
      && p5.count === '1 / 8' && p5.zoom === Math.round(fit * 100) + '%',
    JSON.stringify({ metaText, W, H, fit, p5, media }));
  await shot(join(out, 'open.png'));
  const level = fit <= 0.8 ? 1 : 2;

  // single click
  let c = centre(p5);
  await click(c.x, c.y);
  await sleep(500);
  let p = await pic();
  check('a single click on the picture does nothing', same(p, p5) && p.zoom === p5.zoom && (await viewOpen()), JSON.stringify({ p, p5 }));

  // double click at 60% / 40%
  const P = { x: p5.left + p5.width * 0.6, y: p5.top + p5.height * 0.4 };
  await dblclick(P.x, P.y);
  await sleep(500);
  const q = await pic();
  check('a double click enlarges it at the pointer',
    !!q && q.zoom === level * 100 + '%' && near(q.width, W * level) && near((P.x - q.left) / q.width, 0.6, 0.01) && near((P.y - q.top) / q.height, 0.4, 0.01),
    JSON.stringify({ q, P, level, ratio: q && [(P.x - q.left) / q.width, (P.y - q.top) / q.height] }));
  await shot(join(out, 'zoomed.png'));

  // drag the enlarged picture
  c = centre(media);
  await drag(c.x, c.y, c.x - 150, c.y - 100, { steps: 15, hold: 250 });
  await sleep(400);
  const d = await pic();
  // PhotoSwipe starts a drag after 10px of movement, so the picture moves a little less than the pointer
  check('pressed and dragged, the enlarged picture moves with the pointer',
    !!d && near(d.left - q.left, -150, 25) && near(d.top - q.top, -100, 20) && near(d.width, q.width) && near(d.height, q.height) && d.count === q.count && (await viewOpen()),
    JSON.stringify({ q, d, dx: d && d.left - q.left, dy: d && d.top - q.top }));

  // back to fit
  await dblclick(c.x, c.y);
  await sleep(500);
  p = await pic();
  check('a second double click brings it back to fit', !!p && p.zoom === p5.zoom && same(p, p5), JSON.stringify({ p, p5 }));

  // the wheel
  const Q = { x: p5.left + p5.width * 0.55, y: p5.top + p5.height * 0.45 };
  const zooms = [p5.zoom];
  let a = null;
  for (let i = 0; i < 3; i++) {
    if (i === 2) a = await pic();
    await wheel(Q.x, Q.y, -200);
    await sleep(200);
    zooms.push((await pic()).zoom);
  }
  const bb = await pic();
  check('the wheel zooms at the pointer',
    zooms.every((z, i) => i === 0 || num(z) > num(zooms[i - 1])) && near((Q.x - bb.left) / bb.width, (Q.x - a.left) / a.width, 0.02) && near((Q.y - bb.top) / bb.height, (Q.y - a.top) / a.height, 0.02),
    JSON.stringify({ zooms, a, b: bb, Q }));
  for (let i = 0; i < 10; i++) {
    await wheel(Q.x, Q.y, 200);
    await sleep(80);
  }
  await sleep(300);
  p = await pic();
  check('… and not below fit', !!p && p.zoom === p5.zoom && same(p, p5), JSON.stringify({ p, p5 }));

  // keys
  await press('+');
  await sleep(300);
  const k1 = await pic();
  await press('0');
  await sleep(300);
  const k2 = await pic();
  await press('+');
  await sleep(300);
  await press('-');
  await sleep(300);
  const k3 = await pic();
  check('the keys + and − zoom, 0 returns to fit', num(k1.zoom) > num(p5.zoom) && k2.zoom === p5.zoom && k3.zoom === p5.zoom, JSON.stringify({ k1: k1.zoom, k2: k2.zoom, k3: k3.zoom, fit: p5.zoom }));

  // dragging a picture that fits
  c = centre(p5);
  await drag(c.x, c.y, c.x - 300, c.y);
  await sleep(500);
  p = await pic();
  check('dragging a picture that fits moves nothing and does not change the picture', !!p && p.count === '1 / 8' && same(p, p5) && (await viewOpen()), JSON.stringify({ p, p5 }));

  // arrows
  const counts = [];
  await press('ArrowRight'); await sleep(500); counts.push((await pic()).count);
  await press('ArrowLeft'); await sleep(500); counts.push((await pic()).count);
  c = centre(await rect('.gen-lb-nav.next'));
  await click(c.x, c.y); await sleep(500); counts.push((await pic()).count);
  c = centre(await rect('.gen-lb-nav.prev'));
  await click(c.x, c.y); await sleep(500); counts.push((await pic()).count);
  check('the arrow keys and the arrows change the picture', JSON.stringify(counts) === JSON.stringify(['2 / 8', '1 / 8', '2 / 8', '1 / 8']), JSON.stringify(counts));

  // a press beside the picture that moves
  const gl = p5.left - media.left;
  const gr = media.right - p5.right;
  const gt = p5.top - media.top;
  const gb = media.bottom - p5.bottom;
  let D;
  if (gl >= 80) D = { x: media.left + gl / 2, y: media.top + media.height * 0.75 };
  else if (gr >= 80) D = { x: p5.right + gr / 2, y: media.top + media.height * 0.75 };
  else if (gt >= 80) D = { x: media.left + media.width / 2, y: media.top + gt / 2 };
  else D = { x: media.left + media.width / 2, y: p5.bottom + gb / 2 };
  const under = await ev(`(() => { const e = document.elementFromPoint(${D.x}, ${D.y}); return e ? e.className : null; })()`);
  console.log('D', JSON.stringify(D), 'under', JSON.stringify(under));
  if (!/pswp__item|pswp__zoom-wrap/.test(String(under))) console.log('NOTE: the point D is on', JSON.stringify(under), 'and not on pswp__item or pswp__zoom-wrap');
  await drag(D.x, D.y, D.x, D.y + 60);
  await sleep(400);
  check('a press beside the picture that moves is no click: the view stays', await viewOpen(), JSON.stringify({ D, under }));

  // a click beside it
  await click(D.x, D.y);
  await sleep(400);
  const after = await ev(`({ open: !!document.querySelector('.gen-lightbox'), bar: innerWidth - document.documentElement.clientWidth, y: window.scrollY, focus: document.activeElement && document.activeElement.className })`);
  check('a click beside the picture closes the view, gives the page its scrollbar and its place back, and the focus to the thumbnail',
    !after.open && after.bar === bar0 && after.y === y0 && /\blib-thumb\b/.test(String(after.focus)), JSON.stringify({ after, bar0, y0 }));

  // ---------- the panel ----------
  await open();
  c = centre(await rect('.gen-lb-info'));
  await click(c.x, c.y);
  await sleep(400);
  const ns = await ev(`(() => { const s = document.querySelector('.gen-lb-side'); const sr = s.getBoundingClientRect(); return { cls: document.querySelector('.gen-lightbox').className, sideW: sr.width, pressed: document.querySelector('.gen-lb-info').getAttribute('aria-pressed'), store: localStorage.getItem('cg-view-side') }; })()`);
  const mr = await rect('.gen-lb-media');
  const xr = await rect('.gen-lb-x');
  const pn = await pic();
  const Wn = await win();
  check('详情 hides the panel: the stage has the whole window, with a 关闭 of its own; the choice is stored',
    /\bno-side\b/.test(ns.cls) && ns.sideW === 0 && near(mr.width, Wn.w) && ns.pressed === 'false' && ns.store === '0' && !!xr && xr.width > 0 && Wn.w - xr.right <= 16 && xr.top <= 16 && xr.top >= 0
      && !!pn && near(pn.left + pn.width / 2, Wn.w / 2) && near(pn.top + pn.height / 2, Wn.h / 2),
    JSON.stringify({ ns, mr, xr, pn, Wn }));
  await shot(join(out, 'no-side.png'));

  await press('Escape');
  await sleep(400);
  await open();
  check('the choice is remembered at the next opening', await ev(`!!document.querySelector('.gen-lightbox.no-side')`));

  await press('i');
  await sleep(400);
  const back = await ev(`(() => { const h = document.querySelector('.gen-lb-head button'); const hr = h && h.getBoundingClientRect(); const x = document.querySelector('.gen-lb-x').getBoundingClientRect();
    return { no: document.querySelector('.gen-lightbox').classList.contains('no-side'), pressed: document.querySelector('.gen-lb-info').getAttribute('aria-pressed'), store: localStorage.getItem('cg-view-side'), xw: x.width, xh: x.height, hw: hr ? hr.width : 0 }; })()`);
  check('the key I brings the panel back', !back.no && back.pressed === 'true' && back.store === '1' && back.xw === 0 && back.xh === 0 && back.hw > 0, JSON.stringify(back));

  // layout of the panel
  const W1 = await win();
  const sd = await rect('.gen-lb-side');
  const hd = await rect('.gen-lb-head');
  const ac = await rect('.gen-lb-actions');
  const acts = await textsOf('.gen-lb-actions > *');
  const del = await ev(`(() => { const x = Array.from(document.querySelectorAll('.gen-lb-actions > *')); const r = x[x.length - 1].getBoundingClientRect(); const f = x[0].getBoundingClientRect(); return { delRight: r.right, firstLeft: f.left, border: parseFloat(getComputedStyle(document.querySelector('.gen-lb-side')).borderLeftWidth) || 0 }; })()`);
  check('the panel: head and buttons stay at the window\'s edges; 复用参数 first, 删除 apart at the right',
    near(hd.top, 0) && near(ac.bottom, W1.h) && JSON.stringify(acts) === JSON.stringify(['复用参数', '下载', '拿去…', '删除']) && near(del.delRight, sd.right - 20) && near(del.firstLeft, sd.left + 20 + del.border),
    JSON.stringify({ hd, ac, acts, sd, del }));

  const rows = await ev(`Array.from(document.querySelectorAll('.gen-lb-params > .gen-lb-fact')).map((d) => { const r = d.getBoundingClientRect(); return { cls: d.className.replace('gen-lb-fact', '').trim(), label: d.querySelector('dt').textContent, left: r.left, top: r.top, right: r.right }; })`);
  const labels = rows.map((r) => `${r.cls}:${r.label}`);
  const shorts = rows.filter((r) => !/\b(text|wide)\b/.test(r.cls));
  check('the settings: the texts first in blocks of their own, short values two to a line',
    rows.length >= 2 && rows[0].label.startsWith('提示词') && rows[1].label.startsWith('反向提示词') && /\btext\b/.test(rows[0].cls) && /\btext\b/.test(rows[1].cls)
      && shorts.length >= 4 && near(shorts[0].top, shorts[1].top) && Math.abs(shorts[0].left - shorts[1].left) > 5,
    JSON.stringify(labels));

  const fold = () => ev(`(() => { const row = document.querySelector('.gen-lb-fact.text'); const t = row.querySelector('.gen-lb-text'); const m = row.querySelector('.gen-lb-mini');
    return { folded: t.classList.contains('folded'), sh: t.scrollHeight, ch: t.clientHeight, hidden: m.hidden, label: m.textContent, exp: m.getAttribute('aria-expanded') }; })()`);
  const f1 = await fold();
  const f2 = await ev(`(() => { const row = document.querySelectorAll('.gen-lb-fact.text')[1]; if (!row) return null; const m = row.querySelector('.gen-lb-mini'); return { hidden: m.hidden }; })()`);
  check('a long text is folded, with 展开; a short one has none', f1.folded && f1.sh > f1.ch + 1 && !f1.hidden && f1.label === '展开' && !!f2 && f2.hidden === true, JSON.stringify({ f1, f2 }));

  const tr = await rect('.gen-lb-fact.text');
  check('the text block ends where the buttons do (the scrollbar has its own room)', near(tr.right, del.delRight) && near(tr.left, del.firstLeft), JSON.stringify({ tr, del }));

  // unfold
  const hd0 = await rect('.gen-lb-head');
  const ac0 = await rect('.gen-lb-actions');
  c = centre(await rect('.gen-lb-fact.text .gen-lb-mini'));
  await click(c.x, c.y);
  await sleep(300);
  const f3 = await fold();
  const hd1 = await rect('.gen-lb-head');
  const ac1 = await rect('.gen-lb-actions');
  const bodyH = await ev(`(() => { const x = document.querySelector('.gen-lb-body'); return { sh: x.scrollHeight, ch: x.clientHeight }; })()`);
  console.log('NOTE body scrollHeight / clientHeight with the long text unfolded:', JSON.stringify(bodyH));
  check('展开 shows the whole text; the head and the buttons stay where they are',
    !f3.folded && f3.label === '收起' && f3.exp === 'true' && same(hd0, hd1) && same(ac0, ac1) && bodyH.sh > bodyH.ch,
    JSON.stringify({ f3, hd0, hd1, ac0, ac1, bodyH }));
  await shot(join(out, 'long-unfolded.png'));

  // unfolded stays unfolded
  await press('ArrowRight'); await sleep(500);
  await press('ArrowLeft'); await sleep(600);
  const f4 = await fold();
  check('unfolded stays unfolded for this opening', !f4.folded && f4.label === '收起', JSON.stringify(f4));

  // 复制
  await ev(`(document.querySelector('.gen-lb-body').scrollTop = 0, true)`);
  await sleep(200);
  const cp = await ev(`(() => { const m = Array.from(document.querySelectorAll('.gen-lb-fact.text')[0].querySelectorAll('.gen-lb-mini')).find((x) => x.textContent === '复制'); const r = m.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await click(cp.x, cp.y);
  await sleep(300);
  const cb = await ev(`({ copied: window.__copied === window.__long, len: (window.__copied || '').length, want: window.__long.length, hidden: document.getElementById('toast').classList.contains('hidden'), text: document.getElementById('toast').textContent })`);
  check('复制 copies the whole text', cb.copied && !cb.hidden && cb.text === '已复制', JSON.stringify(cb));
  const tz = await ev(`(() => { const t = document.getElementById('toast').getBoundingClientRect(); const a = document.querySelector('.gen-lb-actions').getBoundingClientRect();
    return { toastTop: Math.round(t.top), toastBottom: Math.round(t.bottom), actsTop: Math.round(a.top), up: getComputedStyle(document.documentElement).getPropertyValue('--toast-up').trim() }; })()`);
  console.log('NOTE tz', JSON.stringify(tz));
  check('the note 已复制 sits above the panel\'s buttons, not on them', tz.toastTop >= 0 && tz.toastBottom <= tz.actsTop + 1, JSON.stringify(tz));
  await shot(join(out, 'copied.png'));

  // 收起
  c = centre(await rect('.gen-lb-fact.text .gen-lb-mini'));
  await click(c.x, c.y);
  await sleep(300);
  const f5 = await fold();
  check('收起 folds it again', f5.folded && f5.label === '展开', JSON.stringify(f5));

  // the menu
  const openMenu = async () => {
    const m = centre(await rect('.gen-lb-more'));
    await click(m.x, m.y);
    await sleep(300);
  };
  await openMenu();
  const mn = await ev(`(() => { const m = document.querySelector('.gen-lb-menu[role=menu]'); if (!m) return null; const r = m.getBoundingClientRect(); const more = document.querySelector('.gen-lb-more'); const mr = more.getBoundingClientRect();
    const bs = Array.from(m.querySelectorAll('button')); return { texts: bs.map((x) => x.textContent), roles: bs.map((x) => x.getAttribute('role')), r: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, moreTop: mr.top,
      exp: more.getAttribute('aria-expanded'), first: document.activeElement === bs[0], iw: innerWidth, ih: innerHeight }; })()`);
  check('「拿去…」 opens a menu above its button, the first item focused',
    !!mn && JSON.stringify(mn.texts) === JSON.stringify(['拿去改图', '按它的构图重画', '拿去图生图']) && mn.roles.every((r) => r === 'menuitem')
      && mn.r.left >= 0 && mn.r.top >= 0 && mn.r.right <= mn.iw && mn.r.bottom <= mn.ih && mn.r.bottom <= mn.moreTop + 1 && mn.exp === 'true' && mn.first,
    JSON.stringify(mn));
  await shot(join(out, 'menu.png'));

  await press('ArrowDown');
  await sleep(150);
  const second = await ev(`document.activeElement === document.querySelectorAll('.gen-lb-menu button')[1]`);
  await press('ArrowRight');
  await sleep(400);
  const cnt = (await pic()).count;
  check('in the menu the arrows move in it, not the picture', second && cnt === '1 / 8', JSON.stringify({ second, cnt }));

  await press('Escape');
  await sleep(300);
  const esc = await ev(`({ menu: !!document.querySelector('.gen-lb-menu'), view: !!document.querySelector('.gen-lightbox'), more: document.activeElement === document.querySelector('.gen-lb-more'), exp: document.querySelector('.gen-lb-more').getAttribute('aria-expanded') })`);
  check('Esc closes the menu first, and the view stays', !esc.menu && esc.view && esc.more && esc.exp === 'false', JSON.stringify(esc));

  await openMenu();
  c = centre(await rect('.gen-lb-head h2'));
  await click(c.x, c.y);
  await sleep(300);
  check('a click elsewhere closes the menu', !(await ev(`!!document.querySelector('.gen-lb-menu')`)) && (await viewOpen()));

  await openMenu();
  const item = await ev(`(() => { const x = Array.from(document.querySelectorAll('.gen-lb-menu button')).find((y) => y.textContent === '拿去改图'); if (!x) return null; const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (item) await click(item.x, item.y);
  const gone = await until(`!document.querySelector('.gen-lightbox') && location.hash === '#create/moss-image'`, 6000);
  const fin = await ev(`({ open: !!document.querySelector('.gen-lightbox'), hash: location.hash, mode: (() => { try { return PAGES.get('moss-image').mode(); } catch (e) { return String(e); } })() })`);
  check('picking one closes the view and opens that page', gone && !fin.open && fin.hash === '#create/moss-image' && fin.mode === 'edit', JSON.stringify({ item, fin }));

  // the page the view opened is at its form, not at the place the library had
  const ys = [];
  for (let i = 0; i < 40; i++) {
    ys.push(await ev(`window.scrollY`));
    if (ys.length >= 4 && ys.slice(-4).every((v) => v === ys[ys.length - 1])) break;
    await sleep(100);
  }
  const land = await ev(`(() => { const card = Array.from(document.querySelectorAll('.gen-card')).find((x) => x.offsetParent); if (!card) return null;
    const y1 = window.scrollY; card.scrollIntoView({ block: 'start', behavior: 'instant' }); const y2 = window.scrollY;
    return { y1, y2, flow: document.documentElement.style.overflow, up: getComputedStyle(document.documentElement).getPropertyValue('--toast-up').trim() }; })()`);
  console.log('NOTE land', JSON.stringify({ land, y0, ys }));
  check('… and that page is at its form, not at the place the library had; the view leaves nothing behind on the page', !!land && near(land.y1, land.y2, 2) && land.flow === '' && land.up === '', JSON.stringify({ land, y0, ys }));
} else {
  // ---------- phone ----------
  await open();
  const Wp = await win();
  const media = await rect('.gen-lb-media');
  const side = await rect('.gen-lb-side');
  check('narrow window: the panel is below the stage, at most 44% of the window high',
    near(media.left, 0) && near(media.width, Wp.w) && near(side.top, media.bottom) && near(side.bottom, Wp.h) && side.height <= Wp.h * 0.44 + 2 && media.height > side.height,
    JSON.stringify({ media, side, Wp }));
  await shot(join(out, 'phone.png'));
  const xr = await rect('.gen-lb-x');
  const hb = await rect('.gen-lb-head button');
  check('关闭 is the stage\'s, in the window\'s top right corner', !!xr && xr.width > 0 && Wp.w - xr.right <= 16 && xr.top <= 16 && xr.top >= 0 && (!hb || hb.width === 0), JSON.stringify({ xr, hb }));
  const pv = await rect('.gen-lb-nav.prev');
  const nx = await rect('.gen-lb-nav.next');
  check('the arrows are in the stage\'s bottom corners', near(pv.left, 12) && near(nx.right, Wp.w - 12) && near(pv.bottom, media.bottom - 12, 2) && near(nx.bottom, media.bottom - 12, 2), JSON.stringify({ pv, nx, media }));
  const bg = await ev(`getComputedStyle(document.querySelector('.gen-lb-backdrop')).backgroundColor`);
  check('the stage is dark in the dark theme too', bg === 'rgb(18, 18, 18)', bg);

  await ev(`(Array.from(document.querySelector('.gen-lb-fact.text').querySelectorAll('.gen-lb-mini')).find((x) => x.textContent === '复制').click(), true)`);
  await sleep(300);
  const tzp = await ev(`(() => { const t = document.getElementById('toast').getBoundingClientRect(); const a = document.querySelector('.gen-lb-actions').getBoundingClientRect();
    return { copied: window.__copied === window.__long, toastTop: Math.round(t.top), toastBottom: Math.round(t.bottom), actsTop: Math.round(a.top), up: getComputedStyle(document.documentElement).getPropertyValue('--toast-up').trim() }; })()`);
  console.log('NOTE tzp', JSON.stringify(tzp));
  check('the note 已复制 sits above the panel\'s buttons', tzp.copied && tzp.toastTop >= 0 && tzp.toastBottom <= tzp.actsTop + 1, JSON.stringify(tzp));

  const metaText = await ev(`(document.querySelector('.gen-lb-meta') || {}).textContent`);
  const wh = /^(\d+) × (\d+)/.exec(metaText || '');
  const W = wh ? Number(wh[1]) : 0;
  const H = wh ? Number(wh[2]) : 0;
  const fit = Math.min(1, (media.width - 24) / W, (media.height - 24) / H);
  const level = fit <= 0.8 ? 1 : 2;
  const p0 = await pic();
  const touch = async (x, y) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await sleep(40);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const tc = centre(p0);
  await touch(tc.x, tc.y);
  await sleep(100);
  await touch(tc.x, tc.y);
  await sleep(600);
  const z1 = await pic();
  await touch(tc.x, tc.y);
  await sleep(100);
  await touch(tc.x, tc.y);
  await sleep(600);
  const z2 = await pic();
  check('a double tap enlarges the picture, another one brings it back', z1.zoom === level * 100 + '%' && z2.zoom === p0.zoom, JSON.stringify({ fit, level, start: p0.zoom, z1: z1.zoom, z2: z2.zoom }));

  const T = { x: Wp.w / 2, y: (p0.bottom + media.bottom) / 2 };
  const under = await ev(`(() => { const e = document.elementFromPoint(${T.x}, ${T.y}); return e ? e.className : null; })()`);
  console.log('T', JSON.stringify(T), 'under', JSON.stringify(under));
  if (!/pswp__item|pswp__zoom-wrap/.test(String(under))) console.log('NOTE: the point T is on', JSON.stringify(under), 'and not on pswp__item or pswp__zoom-wrap');
  await touch(T.x, T.y);
  await sleep(600);
  check('a tap beside the picture does not close the view', await viewOpen(), JSON.stringify({ T, under }));

  const sy = tc.y;
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Wp.w * 0.8, y: sy }] });
  for (let i = 1; i <= 8; i++) {
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Wp.w * 0.8 + ((Wp.w * 0.15 - Wp.w * 0.8) * i) / 8, y: sy }] });
    await sleep(20);
  }
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(800);
  const pc = await pic();
  check('a swipe goes to the next picture', !!pc && pc.count === '2 / 8', JSON.stringify(pc));

  await ev(`(document.querySelector('.gen-lb-info').click(), true)`);
  await sleep(400);
  const ns = await ev(`({ no: !!document.querySelector('.gen-lightbox.no-side'), h: document.querySelector('.gen-lb-media').getBoundingClientRect().height, ih: innerHeight })`);
  check('详情 gives the stage the whole window', ns.no && near(ns.h, ns.ih), JSON.stringify(ns));

  await ev(`(document.querySelector('.gen-lb-x').click(), true)`);
  await sleep(400);
  check('关闭 closes it', !(await viewOpen()));
}

check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
