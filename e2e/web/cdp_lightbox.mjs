// The enlarged view of pictures (web/src/pages/create/lightbox), over the whole window: its layout, what the mouse does on the picture and
// beside it, the panel, the 拿去… menu, the keys, a confirm dialog on top of it, what an item that is dropped does, and a picture without a
// size or that does not load. It is what e2e/cdp_lightbox.mjs and cdp_press.mjs checked of the old view (static/library.js), with real mouse
// events and scrollbars shown; at phone width the layout and touch (double tap, swipe, a tap beside the picture).
// The 素材库 page is not what opens it here: the check reads the library (GET /api/library) and makes the items as `libViewItem` of
// static/library.js does, with fake page hooks (window.__cg.pageHooks) for the settings and the 拿去…. The confirm dialog of 删除 is the
// page's own one (the MCP tab's 「生成新令牌」, which asks before it replaces a token; its button is clicked while its tab is hidden).
// What it does not reach: the settings block of a plugin page, its 展开 and 复制, and the buttons the plugin pages offer (their real hooks are set once the
// panel is up, and `__hooks` here puts fake ones in their place; web/cdp_genview.mjs checks the real ones, from a page and from the 素材库), and the animations of the moves
// and zooms (the browser here asks for reduced motion, as the other checks do).
// usage: node web/cdp_lightbox.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1687, height: 931, dpr: 1, scrollbars: true });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => untilRaw(expr, ms, step);
const near = (a, c, tol = 1.5) => typeof a === 'number' && typeof c === 'number' && Math.abs(a - c) <= tol;
const js = (s) => JSON.stringify(s);

// ---------- the page: the library's items, fake page hooks, the page's own confirm dialog ----------
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__sent = []; window.__views = []; window.__ctxs = {}; window.__items = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
  // what the confirm dialog was answered with: a click on 确定 (or Enter) is yes, anything else no
  window.__last = '';
  document.addEventListener('click', (e) => { const t = e.target; if (t && t.closest && t.closest('[role=dialog]') && /请确认/.test(t.closest('[data-part=modal-backdrop]').textContent)) window.__last = t.textContent === '确定' ? 'ok' : 'no'; }, true);
  document.addEventListener('keydown', (e) => { if (document.querySelector('[data-part=modal-backdrop]:not([data-lb-backdrop])')) window.__last = e.key === 'Enter' ? 'ok' : e.key === 'Escape' ? 'no' : window.__last; }, true);
  // the page's confirm dialog: the MCP tab asks before it replaces a token
  window.__ask = async () => {
    window.__last = '';
    const dlg = () => Array.from(document.querySelectorAll('[data-part=modal-backdrop]')).find((x) => x.textContent.includes('请确认'));
    document.getElementById('btn-mcp-token').click();
    for (let i = 0; i < 200 && !dlg(); i++) await new Promise((r) => setTimeout(r, 25));
    while (dlg()) await new Promise((r) => setTimeout(r, 25));
    return window.__last === 'ok';
  };
  window.__hooks = (on) => window.__cg.pageHooks.set(on ? {
    imageActions: (item, ctx) => [
      ctx.button('复用参数', 'small primary', () => { window.__sent.push('reuse'); ctx.close(); }),
      ctx.send('拿去改图', () => { window.__sent.push('edit'); window.scrollTo(0, 0); ctx.close(); }),
      ctx.send('按它的构图重画', () => { window.__sent.push('control'); }),
      ctx.send('拿去图生图', () => { window.__sent.push('img2img'); }),
    ],
    paramsView: (item, view) => { window.__views.push(view); return item.params ? '提示词：' + item.params.prompt : null; },
  } : {});
  // the library's pictures as libViewItem of static/library.js makes them
  window.__mk = async (o = {}) => {
    const j = await (await fetch('/api/library?section=generated&offset=0&limit=60')).json();
    const enc = encodeURIComponent;
    window.__ctxs = {};
    const items = j.items.filter((x) => x.kind === 'image').map((it) => {
      const v = it.mtime;
      const item = {
        src: '/api/library/file?path=' + enc(it.path) + '&v=' + v, view: '/api/library/thumb?path=' + enc(it.path) + '&v=' + v + '&size=view',
        thumb: '/api/library/thumb?path=' + enc(it.path) + '&v=' + v, name: it.name, path: it.path, width: it.width, height: it.height, mtime: it.mtime,
        size: it.size, params: it.params || null, plugin: it.plugin || null, section: it.section, kind: it.kind,
        title: it.params ? '文生图' : '', where: it.plugin, paramsNote: it.params ? undefined : '这张图没有生成参数',
      };
      if (!o.bare) {
        item.actions = (ctx) => {
          window.__ctxs[it.name] = ctx;
          const row = [ctx.link('下载', item.src, it.name)];
          row.push(...window.__cg.pageHooks.get().imageActions(item, ctx));
          if (o.drop) row.push(ctx.button('丢弃', 'small', () => ctx.drop()));
          if (o.fail) row.push(ctx.button('出错', 'small', async () => { throw new Error('这一步没做成'); }));
          row.push(ctx.button('删除', 'small danger', async () => {
            if (!(await window.__ask())) return;
            ctx.drop();
          }));
          return row;
        };
      }
      return item;
    });
    window.__items = items;
    return items;
  };
  window.__open = async (i, o) => { const items = await window.__mk(o); window.__cg.lightbox.open(items, i); return items.length; };
` });

const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
async function click(x, y) {
  await mouse('mouseMoved', x, y);
  await mouse('mousePressed', x, y, { clickCount: 1 });
  await mouse('mouseReleased', x, y, { clickCount: 1 });
}
async function dblclick(x, y) {
  await click(x, y);
  await mouse('mousePressed', x, y, { clickCount: 2 });
  await mouse('mouseReleased', x, y, { clickCount: 2 });
}
async function drag(x1, y1, x2, y2, { steps = 8 } = {}) {
  await mouse('mouseMoved', x1, y1);
  await mouse('mousePressed', x1, y1, { clickCount: 1 });
  for (let i = 1; i <= steps; i++) await mouse('mouseMoved', x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, { buttons: 1 });
  await mouse('mouseReleased', x2, y2, { clickCount: 1 });
}
const wheel = (x, y, deltaY) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
const KEYS = {
  Escape: ['Escape', 'Escape', 27], ArrowRight: ['ArrowRight', 'ArrowRight', 39], ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37],
  ArrowDown: ['ArrowDown', 'ArrowDown', 40], ArrowUp: ['ArrowUp', 'ArrowUp', 38], Tab: ['Tab', 'Tab', 9], i: ['i', 'KeyI', 73], 0: ['0', 'Digit0', 48],
  '+': ['+', 'Equal', 187], '-': ['-', 'Minus', 189],
};
async function press(name, modifiers = 0) {
  const [k, code, vk] = KEYS[name];
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
}
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const q = (s) => `document.querySelector(${js(s)})`;
const P = (name) => `[data-part=${name}]`;
const rect = (sel) => ev(`(() => { const x = document.querySelector(${js(sel)}); if (!x) return null; const r = x.getBoundingClientRect(); const f = (v) => Math.round(v * 10) / 10;
  return { left: f(r.left), top: f(r.top), right: f(r.right), bottom: f(r.bottom), width: f(r.width), height: f(r.height) }; })()`);
/** The picture in the stage's middle: its box, the zoom button's text and the counter. */
const pic = () => ev(`(() => { const m = ${q(P('lb-media'))}; if (!m) return null; const mr = m.getBoundingClientRect(); let best = null;
  for (const im of m.querySelectorAll('img.pswp__img')) { const r = im.getBoundingClientRect(); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
    if (cx < mr.left || cx > mr.right || cy < mr.top || cy > mr.bottom) continue;
    if (!best || r.width * r.height > best.width * best.height) best = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; }
  if (!best) return null;
  const f = (v) => Math.round(v * 10) / 10; for (const k of Object.keys(best)) best[k] = f(best[k]);
  best.zoom = (${q(P('lb-zoom'))} || {}).textContent; best.count = ${q(P('lb-count'))}.hidden ? '' : ${q(P('lb-count'))}.textContent; return best; })()`);
/** Poll the picture until `pred` is true of it; the last answer. */
async function picUntil(pred, ms = 6000) {
  const end = Date.now() + ms;
  let p = await pic();
  while (!(p && pred(p)) && Date.now() < end) { await sleep(50); p = await pic(); }
  return p;
}
const viewOpen = () => ev(`!!${q(P('lb'))}`);
const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const same = (p, r, tol = 1.5) => !!p && !!r && ['left', 'top', 'width', 'height'].every((k) => near(p[k], r[k], tol));
const num = (t) => Number(String(t).replace('%', ''));
const win = () => ev(`({ w: innerWidth, h: innerHeight, bar: innerWidth - document.documentElement.clientWidth })`);
const texts = (sel) => ev(`Array.from(document.querySelectorAll(${js(sel)})).map((x) => x.textContent)`);
const BD = '[data-part=modal-backdrop][data-lb-backdrop]';
const ACTS = `${P('lb-actions')} > *`;
/** Whether the full picture of the stage is there (not the small one standing in) and the note «大图加载中…» is gone. */
const ready = () => until(`(() => { const m = ${q(P('lb-media'))}; if (!m || ${q(P('lb-loading'))}.hidden === false) return false;
  return Array.from(m.querySelectorAll('img.pswp__img:not(.pswp__img--placeholder)')).some((im) => im.complete && im.naturalWidth > 0); })()`, 8000);
async function openView(i = 0, o = {}) {
  await ev(`window.__open(${i}, ${js(o)})`);
  await until(`!!${q(P('lb'))} && !!${q('img.pswp__img')}`, 8000);
  await ready();
  await frames();
}
const closeViaStore = async () => { await ev(`window.__cg.lightbox.close()`); await until(`!${q(P('lb'))}`); };
const lbCount = () => ev(`${q(P('lb-count'))}.hidden ? '' : ${q(P('lb-count'))}.textContent`);
const toastState = () => ev(`(() => { const t = document.getElementById('toast'); const r = t.getBoundingClientRect(); return { hidden: t.classList.contains('hidden'), text: t.textContent, top: Math.round(r.top), bottom: Math.round(r.bottom), z: getComputedStyle(t).zIndex, pe: getComputedStyle(t).pointerEvents }; })()`);
/** Whether the toast is what the pointer finds at its middle (hit testing is let on for the look only). */
const toastSeen = () => ev(`((x) => { const pe = getComputedStyle(x).pointerEvents; x.style.pointerEvents = 'auto'; const r = x.getBoundingClientRect();
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); x.style.pointerEvents = ''; return !!top && x.contains(top); })(document.getElementById('toast'))`);
const say = (msg, type = 'info') => ev(`(window.__cg.store.setState({ toast: { id: Date.now(), msg: ${js(msg)}, type: ${js(type)} } }), true)`);

// ---------- the panel's page: a token to be asked about, a page that can scroll, a button to give the focus back to ----------
await fetch(`${BASE}/api/mcp/token`, { method: 'POST' });
await send('Page.navigate', { url: `${BASE}/#dashboard` });
const loaded = await until(`window.__cg && window.__cg.store.getState().auth === 'app' && window.__cg.store.getState().mcp && window.__cg.store.getState().mcp.has_token`, 20000);
check('the panel is up, with a token (so that the page asks before it makes another)', loaded);
await ev(`(() => { const s = document.createElement('div'); s.id = 'spacer'; s.style.cssText = 'height:3000px;position:relative';
  const o = document.createElement('button'); o.id = 'opener'; o.textContent = 'opener'; o.style.cssText = 'position:fixed;top:4px;left:4px;z-index:5'; s.appendChild(o); document.body.appendChild(s); return true; })()`);
await ev(`window.__hooks(true)`);

if (!phone) {
  // ---------- desktop ----------
  await ev(`(window.scrollTo(0, 60), document.getElementById('opener').focus(), true)`);
  await until(`window.scrollY === 60`);
  const { y0, bar0 } = await ev(`({ y0: window.scrollY, bar0: innerWidth - document.documentElement.clientWidth })`);
  check('the page under it can scroll and shows its scrollbar (so that the next checks mean something)', y0 > 0 && bar0 > 0, JSON.stringify({ y0, bar0 }));
  await ev(`localStorage.removeItem('cg-view-side')`);
  await openView(0);
  await ev(`window.__first = window.__views[window.__views.length - 1]`);

  const W0 = await win();
  const bd = await rect(BD);
  check('the view covers the whole window; the page loses its scrollbar', !!bd && near(bd.left, 0) && near(bd.top, 0) && near(bd.right, W0.w) && near(bd.bottom, W0.h) && W0.bar === 0, JSON.stringify({ bd, W0 }));
  const st = await ev(`({ bg: getComputedStyle(${q(BD)}).backgroundColor, cls: ${q(P('lb'))}.className, flow: document.documentElement.style.overflow })`);
  check('the stage is dark in this theme too; the view is no card', st.bg === 'rgb(18, 18, 18)' && !/\b(card|modal)\b/.test(st.cls) && st.flow === 'hidden', JSON.stringify(st));
  const aria = await ev(`(() => { const d = ${q(P('lb'))}; const p = ${q('.pswp')}; return { role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), label: d.getAttribute('aria-label'), tab: d.getAttribute('tabindex'),
    focus: document.activeElement === d, prev: ${q(P('lb-prev'))}.getAttribute('aria-label') + '|' + ${q(P('lb-prev'))}.title, next: ${q(P('lb-next'))}.getAttribute('aria-label') + '|' + ${q(P('lb-next'))}.title,
    info: ${q(P('lb-info'))}.title, close: ${q(P('lb-close'))}.title, group: p && p.getAttribute('role') + '|' + p.getAttribute('aria-label') }; })()`);
  check('the dialog: role, aria-modal, name, focusable, has the focus; the buttons have their names and keys',
    aria.role === 'dialog' && aria.modal === 'true' && aria.label === '图片详情' && aria.tab === '-1' && aria.focus && aria.prev === '上一张|上一张（←）' && aria.next === '下一张|下一张（→）'
      && aria.info === '显示或收起图片的详情（I）' && aria.close === '关闭（Esc）' && aria.group === 'group|图片', JSON.stringify(aria));
  const media = await rect(P('lb-media'));
  const side = await rect(P('lb-side'));
  check('the stage and the panel share the window: the panel 360 to 420 px wide on the right',
    !!media && !!side && near(media.left, 0) && near(media.top, 0) && near(media.height, W0.h) && near(side.right, W0.w) && side.width >= 360 && side.width <= 420 && near(media.width + side.width, W0.w),
    JSON.stringify({ media, side, W0 }));
  const metaText = await ev(`${q(P('lb-meta'))}.textContent`);
  const wh = /^(\d+) × (\d+)/.exec(metaText || '');
  const W = wh ? Number(wh[1]) : 0;
  const H = wh ? Number(wh[2]) : 0;
  const fit = Math.min(1, (media.width - 24) / W, (media.height - 24) / H);
  const p5 = await pic();
  check('the picture fills the stage but for 12px; the counter and the zoom button say where it is',
    !!p5 && !!wh && near(p5.width, W * fit) && near(p5.height, H * fit) && near(p5.left + p5.width / 2, media.left + media.width / 2) && near(p5.top + p5.height / 2, media.top + media.height / 2)
      && p5.count === '1 / 8' && p5.zoom === Math.round(fit * 100) + '%',
    JSON.stringify({ metaText, W, H, fit, p5, media }));
  const zb = await ev(`(() => { const z = ${q(P('lb-zoom'))}; return { title: z.title, label: z.getAttribute('aria-label'), hidden: z.hidden }; })()`);
  const lvl0 = fit <= 0.8 ? 1 : 2;
  check('the zoom button says what a click does', !zb.hidden && zb.title === `点一下放大到 ${lvl0 * 100}%；双击图片、滚轮或双指也能缩放` && zb.label === `缩放 ${p5.zoom}，点一下放大到 ${lvl0 * 100}%`, JSON.stringify(zb));
  await shot(join(out, 'open.png'));
  const level = lvl0;

  // the panel's text
  const lines = await ev(`({ w: window.__items[0].width, h: window.__items[0].height, h2: ${q(`${P('lb-head')} h2`)}.textContent, name: ${q(P('lb-name'))}.textContent, meta: ${q(P('lb-meta'))}.textContent, body: ${q(P('lb-body'))}.textContent })`);
  const t0 = await ev(`window.__items[0].mtime`);
  check('the panel: the mode as the heading, 「where · name」, the line of size, date and bytes, then the settings the page gives',
    lines.h2 === '文生图' && lines.name === 'moss-image · t2i_00012_.png' && lines.meta === `${lines.w} × ${lines.h} · ${new Date(t0 * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} · 1.3 MB` && lines.body.endsWith('提示词：雨夜的东京街头，穿黄色雨衣的少女回头看，霓虹灯倒映在积水里，电影感'),
    JSON.stringify(lines));

  // single click
  let c = centre(p5);
  await click(c.x, c.y);
  await frames();
  let p = await pic();
  check('a single click on the picture does nothing', same(p, p5) && p.zoom === p5.zoom && (await viewOpen()), JSON.stringify({ p, p5 }));

  // double click at 60% / 40%
  const Pt = { x: p5.left + p5.width * 0.6, y: p5.top + p5.height * 0.4 };
  await dblclick(Pt.x, Pt.y);
  const q1 = await picUntil((r) => r.zoom === level * 100 + '%');
  check('a double click enlarges it at the pointer',
    !!q1 && q1.zoom === level * 100 + '%' && near(q1.width, W * level) && near((Pt.x - q1.left) / q1.width, 0.6, 0.01) && near((Pt.y - q1.top) / q1.height, 0.4, 0.01),
    JSON.stringify({ q1, Pt, level, ratio: q1 && [(Pt.x - q1.left) / q1.width, (Pt.y - q1.top) / q1.height] }));
  const z2 = await ev(`${q(P('lb-zoom'))}.title`);
  check('… and the zoom button now brings it back', z2 === '点一下缩回到适应大小；按住图片可以拖动', z2);
  await shot(join(out, 'zoomed.png'));

  // drag the enlarged picture
  c = centre(media);
  await drag(c.x, c.y, c.x - 150, c.y - 100, { steps: 15 });
  const d = await picUntil((r) => r.left < q1.left - 100);
  // PhotoSwipe starts a drag after 10px of movement, so the picture moves a little less than the pointer
  check('pressed and dragged, the enlarged picture moves with the pointer',
    !!d && near(d.left - q1.left, -150, 25) && near(d.top - q1.top, -100, 20) && near(d.width, q1.width) && near(d.height, q1.height) && d.count === q1.count && (await viewOpen()),
    JSON.stringify({ q1, d, dx: d && d.left - q1.left, dy: d && d.top - q1.top }));
  await shot(join(out, 'dragged.png'));

  // back to fit
  await dblclick(c.x, c.y);
  p = await picUntil((r) => r.zoom === p5.zoom);
  check('a second double click brings it back to fit', !!p && p.zoom === p5.zoom && same(p, p5), JSON.stringify({ p, p5 }));

  // the wheel
  const Q = { x: p5.left + p5.width * 0.55, y: p5.top + p5.height * 0.45 };
  const zooms = [p5.zoom];
  let a = null;
  for (let i = 0; i < 3; i++) {
    if (i === 2) a = await pic();
    await wheel(Q.x, Q.y, -200);
    const before = zooms[zooms.length - 1];
    zooms.push((await picUntil((r) => r.zoom !== before)).zoom);
  }
  const bb = await pic();
  check('the wheel zooms at the pointer',
    zooms.every((z, i) => i === 0 || num(z) > num(zooms[i - 1])) && near((Q.x - bb.left) / bb.width, (Q.x - a.left) / a.width, 0.02) && near((Q.y - bb.top) / bb.height, (Q.y - a.top) / a.height, 0.02),
    JSON.stringify({ zooms, a, b: bb, Q }));
  for (let i = 0; i < 10; i++) await wheel(Q.x, Q.y, 200);
  p = await picUntil((r) => r.zoom === p5.zoom);
  check('… and not below fit', !!p && p.zoom === p5.zoom && same(p, p5), JSON.stringify({ p, p5 }));
  const wheelPage = await ev(`window.scrollY`);
  check('the wheel on the picture does not scroll the page under it', wheelPage === 60, wheelPage);

  // keys
  await press('+');
  const k1 = await picUntil((r) => num(r.zoom) > num(p5.zoom));
  await press('0');
  const k2 = await picUntil((r) => r.zoom === p5.zoom);
  await press('+');
  await picUntil((r) => num(r.zoom) > num(p5.zoom));
  await press('-');
  const k3 = await picUntil((r) => r.zoom === p5.zoom);
  check('the keys + and − zoom, 0 returns to fit', num(k1.zoom) > num(p5.zoom) && k2.zoom === p5.zoom && k3.zoom === p5.zoom, JSON.stringify({ k1: k1.zoom, k2: k2.zoom, k3: k3.zoom, fit: p5.zoom }));
  // the zoom button
  c = centre(await rect(P('lb-zoom')));
  await click(c.x, c.y);
  p = await picUntil((r) => r.zoom === level * 100 + '%');
  check('the zoom button switches to full size, and back', !!p && p.zoom === level * 100 + '%', JSON.stringify(p));
  c = centre(await rect(P('lb-zoom')));
  await click(c.x, c.y);
  p = await picUntil((r) => r.zoom === p5.zoom);
  check('… and back', !!p && p.zoom === p5.zoom && same(p, p5), JSON.stringify({ p, p5 }));

  // dragging a picture that fits
  c = centre(p5);
  await drag(c.x, c.y, c.x - 300, c.y);
  await frames();
  p = await pic();
  check('dragging a picture that fits moves nothing and does not change the picture', !!p && p.count === '1 / 8' && same(p, p5) && (await viewOpen()), JSON.stringify({ p, p5 }));

  // arrows
  const counts = [];
  await press('ArrowRight'); counts.push((await picUntil((r) => r.count === '2 / 8')).count);
  await press('ArrowLeft'); counts.push((await picUntil((r) => r.count === '1 / 8')).count);
  c = centre(await rect(P('lb-next')));
  await click(c.x, c.y); counts.push((await picUntil((r) => r.count === '2 / 8')).count);
  c = centre(await rect(P('lb-prev')));
  await click(c.x, c.y); counts.push((await picUntil((r) => r.count === '1 / 8')).count);
  check('the arrow keys and the arrows change the picture', JSON.stringify(counts) === JSON.stringify(['2 / 8', '1 / 8', '2 / 8', '1 / 8']), JSON.stringify(counts));
  const ends = await ev(`({ prev: ${q(P('lb-prev'))}.disabled, next: ${q(P('lb-next'))}.disabled, h2: ${q(`${P('lb-head')} h2`)}.textContent })`);
  check('at the first picture 上一张 is off, 下一张 is on', ends.prev === true && ends.next === false, JSON.stringify(ends));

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
  await drag(D.x, D.y, D.x, D.y + 60);
  await frames();
  check('a press beside the picture that moves is no click: the view stays', await viewOpen(), JSON.stringify({ D, under }));

  // a click beside it
  await click(D.x, D.y);
  await until(`!${q(P('lb'))}`);
  const after = await ev(`({ open: !!${q(P('lb'))}, bar: innerWidth - document.documentElement.clientWidth, y: window.scrollY, focus: document.activeElement && document.activeElement.id, flow: document.documentElement.style.overflow,
    up: document.documentElement.style.getPropertyValue('--toast-up') })`);
  check('a click beside the picture closes the view, gives the page its scrollbar and its place back, and the focus to what had it',
    !after.open && after.bar === bar0 && after.y === y0 && after.focus === 'opener' && after.flow === '' && after.up === '', JSON.stringify({ after, bar0, y0 }));
  check('PhotoSwipe is put into the page once', (await ev(`document.querySelectorAll('script[src*="photoswipe"]').length`)) === 1);

  // ---------- the panel ----------
  await ev(`(document.getElementById('opener').focus(), true)`);
  await openView(0);
  c = centre(await rect(P('lb-info')));
  await click(c.x, c.y);
  await until(`!!${q('.no-side')}`);
  await frames();
  const ns = await ev(`({ cls: ${q(P('lb'))}.className, sideW: ${q(P('lb-side'))}.getBoundingClientRect().width, hidden: ${q(P('lb-side'))}.hidden, pressed: ${q(P('lb-info'))}.getAttribute('aria-pressed'), store: localStorage.getItem('cg-view-side') })`);
  const mr = await rect(P('lb-media'));
  const xr = await rect(P('lb-close'));
  const pn = await picUntil((r) => near(r.left + r.width / 2, (mr.left + mr.right) / 2, 2));
  const Wn = await win();
  check('详情 hides the panel: the stage has the whole window, with a 关闭 of its own; the choice is stored',
    /\bno-side\b/.test(ns.cls) && ns.sideW === 0 && ns.hidden && near(mr.width, Wn.w) && ns.pressed === 'false' && ns.store === '0' && !!xr && xr.width > 0 && Wn.w - xr.right <= 16 && xr.top <= 16 && xr.top >= 0
      && !!pn && near(pn.left + pn.width / 2, Wn.w / 2) && near(pn.top + pn.height / 2, Wn.h / 2),
    JSON.stringify({ ns, mr, xr, pn, Wn }));
  await shot(join(out, 'no-side.png'));
  const noToast = await ev(`document.documentElement.style.getPropertyValue('--toast-up')`);
  check('without the panel a toast needs no room for its buttons (--toast-up is 0)', noToast === '0px', noToast);

  await press('Escape');
  await until(`!${q(P('lb'))}`);
  const back1 = await ev(`document.activeElement && document.activeElement.id`);
  check('Esc closes the view; the focus goes back to what had it', back1 === 'opener', back1);
  await openView(0);
  check('the choice is remembered at the next opening', await ev(`!!${q('.no-side')} && ${q(P('lb-info'))}.getAttribute('aria-pressed') === 'false'`));

  await press('i');
  await until(`!${q('.no-side')}`);
  const back = await ev(`(() => { const h = ${q(`${P('lb-head')} button`)}; const hr = h && h.getBoundingClientRect(); const x = ${q(P('lb-close'))}.getBoundingClientRect();
    return { no: !!${q('.no-side')}, pressed: ${q(P('lb-info'))}.getAttribute('aria-pressed'), store: localStorage.getItem('cg-view-side'), xw: x.width, xh: x.height, hw: hr ? hr.width : 0 }; })()`);
  check('the key I brings the panel back', !back.no && back.pressed === 'true' && back.store === '1' && back.xw === 0 && back.xh === 0 && back.hw > 0, JSON.stringify(back));

  // layout of the panel
  const W1 = await win();
  const sd = await rect(P('lb-side'));
  const hd = await rect(P('lb-head'));
  const ac = await rect(P('lb-actions'));
  const acts = await texts(ACTS);
  const del = await ev(`(() => { const x = Array.from(document.querySelectorAll(${js(ACTS)})); const r = x[x.length - 1].getBoundingClientRect(); const f = x[0].getBoundingClientRect(); return { delRight: r.right, firstLeft: f.left, border: parseFloat(getComputedStyle(${q(P('lb-side'))}).borderLeftWidth) || 0 }; })()`);
  check('the panel: head and buttons stay at the window\'s edges; 复用参数 first, 删除 apart at the right',
    near(hd.top, 0) && near(ac.bottom, W1.h) && JSON.stringify(acts) === JSON.stringify(['复用参数', '下载', '拿去…', '删除']) && near(del.delRight, sd.right - 20) && near(del.firstLeft, sd.left + 20 + del.border),
    JSON.stringify({ hd, ac, acts, sd, del }));
  const kinds = await ev(`Array.from(document.querySelectorAll(${js(ACTS)})).map((x) => x.tagName + ':' + (x.getAttribute('aria-haspopup') || '') + ':' + x.getAttribute('aria-expanded'))`);
  check('the 下载 is a link that saves under the file\'s name; 拿去… is a menu button',
    JSON.stringify(kinds) === JSON.stringify(['BUTTON::null', 'A::null', 'BUTTON:menu:false', 'BUTTON::null']) && (await ev(`(() => { const a = document.querySelector(${js(`${P('lb-actions')} a`)}); return a.getAttribute('download') === 't2i_00012_.png' && a.getAttribute('href').startsWith('/api/library/file?path=') })()`)),
    JSON.stringify(kinds));
  // the settings come from the page, once for an opening; what was unfolded stays for the opening
  const vs = await ev(`(() => { const v = window.__views[window.__views.length - 1]; window.__v0 = v; window.__views = []; v.open.add('提示词'); return { set: v.open instanceof Set, older: window.__first !== v }; })()`);
  await press('ArrowRight');
  await picUntil((r) => r.count === '2 / 8');
  const vs2 = await ev(`({ n: window.__views.length, same: window.__views.every((v) => v === window.__v0), kept: window.__views[window.__views.length - 1].open.has('提示词'), body: ${q(P('lb-body'))}.textContent })`);
  check('the page is given one set for the opening (not the one of an earlier opening), the same for every picture; what was unfolded stays', vs.set && vs.older && vs2.n > 0 && vs2.same && vs2.kept && vs2.body.endsWith('提示词：把她的外套换成黑色羊毛大衣，其他保持不变'), JSON.stringify({ vs, vs2 }));
  await press('ArrowLeft');
  await picUntil((r) => r.count === '1 / 8');

  // a toast above the panel's buttons, and above the view
  await say('看得见');
  await until(`!document.getElementById('toast').classList.contains('hidden')`);
  const ts = await toastState();
  const upv = await ev(`document.documentElement.style.getPropertyValue('--toast-up')`);
  const acRect = await rect(P('lb-actions'));
  check('a toast sits above the panel\'s buttons, not on them (--toast-up is the height of their row), is seen above the view and takes no click',
    ts.bottom <= acRect.top + 1 && ts.top >= 0 && upv === `${Math.round(acRect.height)}px` && ts.pe === 'none' && num(ts.z) > 200 && (await toastSeen()), JSON.stringify({ ts, upv, acRect }));
  await shot(join(out, 'toast.png'));

  // the menu
  const openMenu = async () => {
    const m = centre(await rect(P('lb-more')));
    await click(m.x, m.y);
    // a miss is a named FAIL line (the callers read the menu's box and its items, and need it)
    if (!(await until(`!!${q(P('lb-menu'))}`))) check('the menu came after the press of 「拿去…」', false, JSON.stringify(await ev(`({ view: !!${q(P('lb'))}, more: !!${q(P('lb-more'))} })`)));
    await frames();
  };
  await openMenu();
  const mn = await ev(`(() => { const m = ${q(`${P('lb-menu')}[role=menu]`)}; if (!m) return null; const r = m.getBoundingClientRect(); const more = ${q(P('lb-more'))}; const mr = more.getBoundingClientRect();
    const bs = Array.from(m.querySelectorAll('button')); return { texts: bs.map((x) => x.textContent), roles: bs.map((x) => x.getAttribute('role')), r: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, moreTop: mr.top,
      exp: more.getAttribute('aria-expanded'), first: document.activeElement === bs[0], iw: innerWidth, ih: innerHeight, label: m.getAttribute('aria-label') }; })()`);
  check('「拿去…」 opens a menu above its button, the first item focused',
    !!mn && JSON.stringify(mn.texts) === JSON.stringify(['拿去改图', '按它的构图重画', '拿去图生图']) && mn.roles.every((r) => r === 'menuitem') && mn.label === '拿去别处用'
      && mn.r.left >= 0 && mn.r.top >= 0 && mn.r.right <= mn.iw && mn.r.bottom <= mn.ih && mn.r.bottom <= mn.moreTop + 1 && mn.exp === 'true' && mn.first,
    JSON.stringify(mn));
  await shot(join(out, 'menu.png'));

  await press('ArrowDown');
  await until(`document.activeElement === document.querySelectorAll(${js(`${P('lb-menu')} button`)})[1]`);
  await press('ArrowUp');
  await press('ArrowUp');
  const wrapped = await ev(`document.activeElement === document.querySelectorAll(${js(`${P('lb-menu')} button`)})[2]`);
  await press('ArrowRight');
  await frames();
  const cnt = await lbCount();
  check('in the menu the arrows move in it (around its ends), not the picture', wrapped && cnt === '1 / 8', JSON.stringify({ wrapped, cnt }));
  // a step to another picture (the button's own click, as no key passes the open menu) takes the menu away with the panel it belonged to
  await ev(`${q(P('lb-next'))}.click(); true`);
  await until(`${q(P('lb-count'))}.textContent === '2 / 8' && !${q(P('lb-menu'))}`);
  const stepped = await ev(`({ count: ${q(P('lb-count'))}.textContent, menu: !!${q(P('lb-menu'))}, exp: ${q(P('lb-more'))}.getAttribute('aria-expanded') })`);
  check('a change of the picture closes the open menu', stepped.count === '2 / 8' && !stepped.menu && stepped.exp === 'false', JSON.stringify(stepped));
  await ev(`${q(P('lb-prev'))}.click(); true`);
  await until(`${q(P('lb-count'))}.textContent === '1 / 8'`);
  await openMenu();
  await press('Tab');
  const tabIn = await ev(`${q(P('lb'))}.contains(document.activeElement)`);
  check('Tab keeps the focus in the view while the menu is open', tabIn);

  await press('Escape');
  await until(`!${q(P('lb-menu'))}`);
  const esc = await ev(`({ menu: !!${q(P('lb-menu'))}, view: !!${q(P('lb'))}, more: document.activeElement === ${q(P('lb-more'))}, exp: ${q(P('lb-more'))}.getAttribute('aria-expanded') })`);
  check('Esc closes the menu first, the view stays and the focus goes back to the button', !esc.menu && esc.view && esc.more && esc.exp === 'false', JSON.stringify(esc));

  await openMenu();
  c = centre(await rect(`${P('lb-head')} h2`));
  await click(c.x, c.y);
  await until(`!${q(P('lb-menu'))}`);
  check('a click elsewhere closes the menu', await viewOpen());

  await openMenu();
  c = centre(await rect(P('lb-more')));
  await click(c.x, c.y);
  await until(`!${q(P('lb-menu'))}`);
  check('a click on 拿去… again closes it', await viewOpen());

  await openMenu();
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  await until(`!${q(P('lb-menu'))}`);
  check('a change of the window closes the menu (it is no longer at its button); the picture is laid out anew', !(await ev(`!!${q(P('lb-menu'))}`)) && (await viewOpen()));
  const mw = await rect(P('lb-media'));
  const pw = await picUntil((r) => near(r.left + r.width / 2, (mw.left + mw.right) / 2, 2) && near(r.top + r.height / 2, (mw.top + mw.bottom) / 2, 2));
  check('the picture follows the stage into the smaller window', !!pw && pw.width <= mw.width - 24 + 1.5 && pw.height <= mw.height - 24 + 1.5, JSON.stringify({ pw, mw }));
  await send('Emulation.setDeviceMetricsOverride', { width: 1687, height: 931, deviceScaleFactor: 1, mobile: false });
  // the stage is the window less the side panel (about 1270 px here): wait for it to be wider than at 1500 px
  await until(`${q(P('lb-media'))}.getBoundingClientRect().width > ${mw.width + 1}`);

  await openMenu();
  const item = await rect(`${P('lb-menu')} button:nth-child(1)`);
  c = centre(item);
  await click(c.x, c.y);
  await until(`!${q(P('lb'))}`);
  const fin = await ev(`({ open: !!${q(P('lb'))}, sent: window.__sent.slice(), y: window.scrollY, flow: document.documentElement.style.overflow, up: document.documentElement.style.getPropertyValue('--toast-up') })`);
  check('picking one runs it; its close() closes the view without putting the page back where it was; nothing is left on the page',
    !fin.open && JSON.stringify(fin.sent) === JSON.stringify(['edit']) && fin.y === 0 && fin.flow === '' && fin.up === '', JSON.stringify(fin));

  // ---------- the buttons: a press, a failure ----------
  await ev(`(window.scrollTo(0, 60), document.getElementById('opener').focus(), true)`);
  await openView(0, { fail: true });
  const btnRect = await ev(`(() => { const x = Array.from(document.querySelectorAll(${js(ACTS)})).find((y) => y.textContent === '出错'); const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await click(btnRect.x, btnRect.y);
  await until(`document.getElementById('toast').textContent === '这一步没做成' && document.getElementById('toast').classList.contains('error')`);
  check('a button whose work fails: an error toast with the reason, the button is on again, the view stays',
    (await viewOpen()) && (await ev(`!Array.from(document.querySelectorAll(${js(ACTS)})).find((y) => y.textContent === '出错').disabled`)) && (await toastSeen()), JSON.stringify(await toastState()));
  const copied = await ev(`(() => { const x = Array.from(document.querySelectorAll(${js(ACTS)})); return { cls: x.map((y) => y.className.includes('danger')), last: x[x.length - 1].textContent }; })()`);
  check('the danger button is the last of the row', copied.last === '删除' && copied.cls[copied.cls.length - 1] === true, JSON.stringify(copied));

  // ---------- the press on 删除 and the confirm dialog on top of the view ----------
  const delRect = async () => ev(`(() => { const x = Array.from(document.querySelectorAll(${js(ACTS)})).find((y) => y.textContent === '删除'); const r = x.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const r = await delRect();
  const look = () => ev(`(() => { const s = ${q(P('lb-side'))}; const u = document.elementFromPoint(${r.x}, ${r.y});
    return { width: s.clientWidth, overflow: s.scrollHeight - s.clientHeight, under: u ? u.textContent.trim() : '' }; })()`);
  await mouse('mouseMoved', r.x, r.y);
  await until(`document.elementFromPoint(${r.x}, ${r.y}).textContent.trim() === '删除'`);
  const before = await look();
  await mouse('mousePressed', r.x, r.y, { clickCount: 1 });
  await until(`${q(P('lb-actions'))}.querySelector(':active') !== null || true`);
  await frames();
  const held = await look();
  await mouse('mouseReleased', r.x, r.y, { clickCount: 1 });
  const dlg = `(Array.from(document.querySelectorAll('[data-part=modal-backdrop]:not([data-lb-backdrop])')).find((m) => m.textContent.includes('请确认')))`;
  await until(`!!${dlg}`);
  check('held: the side panel keeps its width and 删除 stays under the pointer (the press moves nothing)', held.width === before.width && held.under === '删除' && held.overflow <= Math.max(0, before.overflow), JSON.stringify({ before, held }));
  check('released on 删除: the confirm dialog opens, over the view', await ev(`(() => { const d = ${dlg}; const v = ${q(BD)}; return !!d && !!(v.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING); })()`));
  await shot(join(out, 'confirm.png'));
  // the view does not take the keys while the dialog is on top
  await press('ArrowRight');
  await press('i');
  await press('Tab');
  await frames();
  const keys = await ev(`({ count: ${q(P('lb-count'))}.textContent, side: !${q(P('lb-side'))}.hidden, view: !!${q(P('lb'))}, inDialog: ${dlg}.contains(document.activeElement) })`);
  check('the dialog on top has the keys: the view does not change picture, hide its panel, or take the Tab key', keys.count === '1 / 8' && keys.side && keys.view && keys.inDialog, JSON.stringify(keys));
  await say('看得见', 'info');
  await until(`!document.getElementById('toast').classList.contains('hidden') && document.getElementById('toast').textContent === '看得见'`);
  check('a toast is seen above the confirm dialog too', await toastSeen());
  await press('Escape');
  await until(`!${dlg}`);
  check('Esc answers the dialog, the view stays; nothing was deleted', (await viewOpen()) && (await lbCount()) === '1 / 8' && (await ev(`window.__last === 'no'`)));
  check('the focus goes back into the view (to the button that opened the dialog)', await until(`${q(P('lb'))}.contains(document.activeElement)`, 3000));
  // yes: the item leaves the list
  const r2 = await delRect();
  await click(r2.x, r2.y);
  await until(`!!${dlg}`);
  const yes = await rect('[data-part=modal-backdrop]:not([data-lb-backdrop]) button[type=submit]');
  await click(yes.left + yes.width / 2, yes.top + yes.height / 2);
  await until(`!${dlg} && ${q(P('lb-count'))}.textContent === '1 / 7'`);
  const gone = await ev(`({ count: ${q(P('lb-count'))}.textContent, name: ${q(P('lb-name'))}.textContent, items: window.__items.length })`);
  check('deleting (the dialog answered 确定): the picture leaves the list, the view goes on with the next one (「1 / 7」, edit_00004_)', gone.count === '1 / 7' && gone.name.endsWith('edit_00004_.png') && gone.items === 7, JSON.stringify(gone));
  await closeViaStore();

  // ---------- drop() in the middle, at the end, of an item that is not shown, of the last one ----------
  await ev(`(document.getElementById('opener').focus(), true)`);
  await openView(2, { drop: true });
  const dropBtn = async () => { const x = await ev(`(() => { const y = Array.from(document.querySelectorAll(${js(ACTS)})).find((z) => z.textContent === '丢弃'); const r = y.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); await click(x.x, x.y); };
  const nm = () => ev(`${q(P('lb-name'))}.textContent`);
  const n3 = await nm();
  await dropBtn();
  await until(`${q(P('lb-count'))}.textContent === '3 / 7'`);
  const n3b = await nm();
  const pm = await picUntil((r) => r.count === '3 / 7');
  check('drop() of the shown picture in the middle: the next one takes its place (3 / 7), the picture and the panel are laid out for it', n3 !== n3b && !!pm && pm.count === '3 / 7' && (await ev(`window.__items.length`)) === 7, JSON.stringify({ n3, n3b, pm }));
  // an item that is not shown leaves: the shown one stays, the count moves
  await press('ArrowLeft'); await picUntil((r) => r.count === '2 / 7');
  await press('ArrowRight'); await picUntil((r) => r.count === '3 / 7');
  const shown3 = await nm();
  await ev(`window.__ctxs[window.__items[1].name].drop()`);
  await until(`${q(P('lb-count'))}.textContent === '2 / 6'`);
  const pk = await picUntil((r) => r.count === '2 / 6');
  check('drop() of a picture that is not shown: the shown one stays, the count moves (3 / 7 → 2 / 6)', !!pk && (await nm()) === shown3 && (await ev(`window.__items.length`)) === 6, JSON.stringify({ pk, shown3 }));
  // to the end, and drop it: the one before takes its place
  await press('ArrowRight'); await picUntil((r) => r.count === '3 / 6');
  await press('ArrowRight'); await picUntil((r) => r.count === '4 / 6');
  await press('ArrowRight'); await picUntil((r) => r.count === '5 / 6');
  await press('ArrowRight'); await picUntil((r) => r.count === '6 / 6');
  const endState = await ev(`({ prev: ${q(P('lb-prev'))}.disabled, next: ${q(P('lb-next'))}.disabled })`);
  await dropBtn();
  await until(`${q(P('lb-count'))}.textContent === '5 / 5'`);
  const pe = await picUntil((r) => r.count === '5 / 5');
  const endState2 = await ev(`({ prev: ${q(P('lb-prev'))}.disabled, next: ${q(P('lb-next'))}.disabled })`);
  check('at the last picture 下一张 is off; drop() of the last one: the one before it is shown (5 / 5), the picture is there',
    endState.next === true && endState.prev === false && !!pe && pe.width > 0 && endState2.next === true && endState2.prev === false, JSON.stringify({ endState, pe, endState2 }));
  // down to one picture: no arrows, no counter
  for (let i = 0; i < 4; i++) {
    await dropBtn();
    await until(`window.__items.length === ${4 - i}`);
    await frames();
  }
  await until(`${q(P('lb-prev'))}.hidden`);
  const one = await ev(`({ prev: ${q(P('lb-prev'))}.hidden, next: ${q(P('lb-next'))}.hidden, count: ${q(P('lb-count'))}.hidden, items: window.__items.length })`);
  check('one picture left: no arrows and no counter', one.prev && one.next && one.count && one.items === 1, JSON.stringify(one));
  await dropBtn();
  await until(`!${q(P('lb'))}`);
  const lastGone = await ev(`({ flow: document.documentElement.style.overflow, focus: document.activeElement && document.activeElement.id, y: window.scrollY })`);
  check('drop() of the last picture closes the view; the page is as it was, the focus is back', lastGone.flow === '' && lastGone.focus === 'opener' && lastGone.y === 60, JSON.stringify(lastGone));

  // ---------- a picture without a size, and one that does not load ----------
  await ev(`window.__cg.pageHooks.set({})`);
  const nodims = await ev(`window.__mk({ bare: true }).then((x) => x.findIndex((y) => !y.width))`);
  await ev(`window.__mk({ bare: true }).then((items) => window.__cg.lightbox.open(items, ${nodims}))`);
  await until(`!!${q(P('lb'))}`);
  const early = await ev(`${q(P('lb-body'))}.textContent`);
  await until(`/×/.test(${q(P('lb-meta'))}.textContent)`, 8000);
  await ready();
  const nd = await ev(`({ meta: ${q(P('lb-meta'))}.textContent, note: !!${q('.gen-lb-note')}, h2: ${q(`${P('lb-head')} h2`)}.textContent, acts: Array.from(document.querySelectorAll(${js(ACTS)})).map((x) => x.textContent),
    wh: window.__items[${nodims}].width + ' × ' + window.__items[${nodims}].height })`);
  const ndp = await picUntil((r) => r.width > 100);
  check('a picture the panel gave no size for: its size is read from the picture and the panel shows it; the item is given the size; without page hooks 下载 is the only button',
    nd.meta.startsWith(nd.wh) && /^\d+ × \d+/.test(nd.meta) && !nd.note && JSON.stringify(nd.acts) === JSON.stringify(['下载']) && !!ndp, JSON.stringify({ nd, early, ndp }));
  await closeViaStore();
  // items made by hand: a picture that is 404, with a size and without
  await ev(`window.__cg.lightbox.open([
    { src: '/api/library/file?path=generated/moss-image/gen/broken_00001_.png', width: 400, height: 300, name: 'broken-with-size.png' },
    { src: '/api/library/file?path=generated/moss-image/gen/broken_00001_.png', name: 'broken-no-size.png', paramsNote: '这张图没有生成参数' },
  ], 0)`);
  await until(`!!${q(P('lb'))}`);
  await until(`!!${q('.pswp__error-msg')}`, 8000);
  const bk1 = await ev(`({ msg: ${q('.pswp__error-msg')}.textContent, h2: ${q(`${P('lb-head')} h2`)}.textContent, acts: Array.from(document.querySelectorAll(${js(ACTS)})).map((x) => x.textContent), note: ${q(P('lb-body'))}.textContent, name: ${q(P('lb-name'))}.textContent, meta: ${q(P('lb-meta'))}.textContent })`);
  check('a picture with a size that does not load says so in the stage; no hooks and no actions: the heading 「图片」 and 下载 alone; the name has no 「where」',
    bk1.msg === '图片没能加载。' && bk1.h2 === '图片' && JSON.stringify(bk1.acts) === JSON.stringify(['下载']) && bk1.name === 'broken-with-size.png' && bk1.meta === '400 × 300', JSON.stringify(bk1));
  await press('ArrowRight');
  await until(`${q(P('lb-count'))}.textContent === '2 / 2'`);
  await until(`!!${q('.gen-lb-note')} && ${q('.gen-lb-note')}.textContent === '图片没能加载。'`, 8000);
  const bk2 = await ev(`({ note: ${q('.gen-lb-note')}.textContent, paramsNote: ${q(P('lb-body'))}.textContent.includes('这张图没有生成参数'), meta: ${q(P('lb-meta'))}.textContent })`);
  check('a picture without a size that does not load: 「图片没能加载。」 in the stage, the note of the item in the panel', bk2.note === '图片没能加载。' && bk2.paramsNote && bk2.meta === '', JSON.stringify(bk2));
  await ev(`window.__cg.lightbox.close()`);
  await until(`!${q(P('lb'))}`);

  // ---------- one picture, and the keys that are not the view's ----------
  await ev(`window.__cg.pageHooks.set({}); window.__mk({ bare: true }).then((items) => window.__cg.lightbox.open(items.slice(0, 1), 0))`);
  await until(`!!${q(P('lb'))}`);
  await ready();
  const one2 = await ev(`({ prev: ${q(P('lb-prev'))}.hidden, next: ${q(P('lb-next'))}.hidden, count: ${q(P('lb-count'))}.hidden, acts: Array.from(document.querySelectorAll(${js(ACTS)})).map((x) => x.textContent) })`);
  check('one picture: no arrows, no counter; an item without actions has 下载', one2.prev && one2.next && one2.count && JSON.stringify(one2.acts) === JSON.stringify(['下载']), JSON.stringify(one2));
  await press('ArrowRight');
  await press('ArrowLeft');
  await frames();
  check('the arrow keys on a single picture do nothing', await viewOpen());
  // Tab stays in the view
  const stops = [];
  for (let i = 0; i < 9; i++) { await press('Tab'); stops.push(await ev(`${q(P('lb'))}.contains(document.activeElement) ? document.activeElement.textContent || document.activeElement.getAttribute('aria-label') : 'OUT'`)); }
  for (let i = 0; i < 5; i++) { await press('Tab', 8); stops.push(await ev(`${q(P('lb'))}.contains(document.activeElement) ? document.activeElement.textContent || document.activeElement.getAttribute('aria-label') : 'OUT'`)); }
  check('Tab and Shift+Tab move through the buttons of the view and stay in it', stops.every((s) => s !== 'OUT') && new Set(stops).size >= 3, JSON.stringify(stops));
  await closeViaStore();
  check('closed from outside (window.__cg.lightbox.close()): the page is as it was', (await ev(`document.documentElement.style.overflow`)) === '');
  // a new opening while one is open replaces it
  await ev(`window.__mk({ bare: true }).then((items) => { window.__cg.lightbox.open(items, 0); window.__cg.lightbox.open(items, 3); })`);
  await until(`!!${q(P('lb'))}`);
  await ready();
  check('an opening while a view is open replaces it (one view, at the new index)', (await ev(`document.querySelectorAll(${js(P('lb'))}).length`)) === 1 && (await lbCount()) === '4 / 8');
  await closeViaStore();
  const bad = await ev(`window.__cg.lightbox.open([], 0), window.__cg.lightbox.open([{ src: 'x' }], 5), !document.querySelector(${js(P('lb'))})`);
  check('an opening with no pictures or at an index out of the list does nothing', bad);

  // ---------- without the PhotoSwipe script ----------
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*photoswipe.umd*'] });
  await send('Page.reload');
  await until(`window.__cg && window.__cg.store.getState().auth === 'app'`, 20000);
  check('(the script is blocked)', await ev(`typeof window.PhotoSwipe === 'undefined'`));
  await ev(`window.__mk({ bare: true }).then((items) => window.__cg.lightbox.open(items, 0))`);
  await until(`document.getElementById('toast').textContent === '看图用的组件没有加载出来，刷新页面再试'`, 10000);
  const nopswp = await ev(`({ view: !!${q(P('lb'))}, error: document.getElementById('toast').classList.contains('error'), state: window.__cg ? true : false })`);
  await frames();
  check('without the PhotoSwipe script: the toast says so (as an error) and no view opens', !nopswp.view && nopswp.error, JSON.stringify(nopswp));
  await send('Network.setBlockedURLs', { urls: [] });
} else {
  // ---------- phone ----------
  await ev(`localStorage.removeItem('cg-view-side')`);
  await openView(0);
  const Wp = await win();
  const media = await rect(P('lb-media'));
  const side = await rect(P('lb-side'));
  check('narrow window: the panel is below the stage, at most 44% of the window high',
    near(media.left, 0) && near(media.width, Wp.w) && near(side.top, media.bottom) && near(side.bottom, Wp.h) && side.height <= Wp.h * 0.44 + 2 && media.height > side.height,
    JSON.stringify({ media, side, Wp }));
  await shot(join(out, 'phone.png'));
  const xr = await rect(P('lb-close'));
  const hb = await rect(`${P('lb-head')} button`);
  check('关闭 is the stage\'s, in the window\'s top right corner', !!xr && xr.width > 0 && Wp.w - xr.right <= 16 && xr.top <= 16 && xr.top >= 0 && (!hb || hb.width === 0), JSON.stringify({ xr, hb }));
  const pv = await rect(P('lb-prev'));
  const nx = await rect(P('lb-next'));
  check('the arrows are in the stage\'s bottom corners', near(pv.left, 12) && near(nx.right, Wp.w - 12) && near(pv.bottom, media.bottom - 12, 2) && near(nx.bottom, media.bottom - 12, 2), JSON.stringify({ pv, nx, media }));
  const bg = await ev(`getComputedStyle(${q(BD)}).backgroundColor`);
  check('the stage is dark in this theme too', bg === 'rgb(18, 18, 18)', bg);
  const tool = await ev(`getComputedStyle(${q(P('lb-info'))}).height`);
  check('with a touch screen the buttons over the stage are 44 px high', tool === '44px', tool);

  await say('看得见');
  await until(`!document.getElementById('toast').classList.contains('hidden')`);
  const ts = await toastState();
  const acRect = await rect(P('lb-actions'));
  check('a toast sits above the panel\'s buttons', ts.top >= 0 && ts.bottom <= acRect.top + 1 && (await toastSeen()), JSON.stringify({ ts, acRect }));

  const metaText = await ev(`${q(P('lb-meta'))}.textContent`);
  const wh = /^(\d+) × (\d+)/.exec(metaText || '');
  const W = wh ? Number(wh[1]) : 0;
  const H = wh ? Number(wh[2]) : 0;
  const fit = Math.min(1, (media.width - 24) / W, (media.height - 24) / H);
  const level = fit <= 0.8 ? 1 : 2;
  const p0 = await pic();
  const touch = async (x, y) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const tc = centre(p0);
  await touch(tc.x, tc.y);
  await touch(tc.x, tc.y);
  const z1 = await picUntil((r) => r.zoom === level * 100 + '%');
  await touch(tc.x, tc.y);
  await touch(tc.x, tc.y);
  const z2 = await picUntil((r) => r.zoom === p0.zoom);
  check('a double tap enlarges the picture, another one brings it back', z1.zoom === level * 100 + '%' && z2.zoom === p0.zoom, JSON.stringify({ fit, level, start: p0.zoom, z1: z1.zoom, z2: z2.zoom }));

  const T = { x: Wp.w / 2, y: (p0.bottom + media.bottom) / 2 };
  const under = await ev(`(() => { const e = document.elementFromPoint(${T.x}, ${T.y}); return e ? e.className : null; })()`);
  await touch(T.x, T.y);
  await frames();
  check('a tap beside the picture does not close the view', await viewOpen(), JSON.stringify({ T, under }));

  const sy = tc.y;
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Wp.w * 0.8, y: sy }] });
  for (let i = 1; i <= 8; i++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Wp.w * 0.8 + ((Wp.w * 0.15 - Wp.w * 0.8) * i) / 8, y: sy }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const pc = await picUntil((r) => r.count === '2 / 8');
  check('a swipe goes to the next picture', !!pc && pc.count === '2 / 8', JSON.stringify(pc));
  await ev(`${q(P('lb-prev'))}.click(); true`);
  const pb = await picUntil((r) => r.count === '1 / 8');
  check('the arrow at the bottom corner goes back', !!pb && pb.count === '1 / 8', JSON.stringify(pb));

  // the panel of the other picture may change the stage's height; the view's ResizeObserver then closes an open menu (as the old view's did):
  // press 「更多」 once the stage and the panel have kept their boxes for three frames
  const still = await ev(`new Promise((done) => { const box = () => ['lb-media', 'lb-side'].map((n) => { const e = document.querySelector('[data-part=' + n + ']'); const r = e && e.getBoundingClientRect(); return r ? [r.top, r.height].join() : ''; }).join('|');
    let last = box(); let n = 0; let frames = 0; const tick = () => { const b = box(); n = b === last ? n + 1 : 0; last = b; if (n >= 3 || ++frames > 600) done(n >= 3); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`);
  check('the stage has settled after the step back (before the menu is pressed)', still === true);
  await ev(`(${q(P('lb-more'))}.click(), true)`);
  const menuCame = await until(`!!${q(P('lb-menu'))}`);
  check('「更多」 opens its menu', menuCame, JSON.stringify(await ev(`({ view: !!${q(P('lb'))}, more: !!${q(P('lb-more'))}, count: (${q(P('lb-count'))} || {}).textContent, expanded: (${q(P('lb-more'))} || { getAttribute() {} }).getAttribute('aria-expanded') })`)));
  const mn = await ev(`(() => { const m = ${q(P('lb-menu'))}; if (!m) return { left: -1, top: -1, right: 1e9, bottom: 1e9, iw: innerWidth, ih: innerHeight }; const r = m.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, iw: innerWidth, ih: innerHeight }; })()`);
  check('the menu is inside the window', mn.left >= 0 && mn.top >= 0 && mn.right <= mn.iw && mn.bottom <= mn.ih, JSON.stringify(mn));
  await shot(join(out, 'phone-menu.png'));
  await ev(`(${q(P('lb-info'))}.click(), true)`);
  await until(`!!${q('.no-side')}`);
  const ns = await ev(`({ no: !!${q('.no-side')}, h: ${q(P('lb-media'))}.getBoundingClientRect().height, ih: innerHeight, menu: !!${q(P('lb-menu'))} })`);
  check('详情 gives the stage the whole window (and the menu goes)', ns.no && near(ns.h, ns.ih) && !ns.menu, JSON.stringify(ns));
  await shot(join(out, 'phone-no-side.png'));
  await ev(`(${q(P('lb-close'))}.click(), true)`);
  await until(`!${q(P('lb'))}`);
  check('关闭 closes it', !(await viewOpen()));
}

check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
process.exit(summary() ? 0 : 1);
