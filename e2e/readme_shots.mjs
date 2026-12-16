// The README's screenshots: seven pictures of the panel (light theme, 1280 px wide) taken from the mock in its
// showcase mode, written into docs/screenshots/. Not a check of the panel (run_all.sh does not run it); it fails
// only when a page shows something that does not belong in a picture (test data, an error) or a step did not happen.
// It drives the React front end (web/dist, served by the mock through MOCK_WEB_DIST): tabs by the address's hash, elements by
// their data-part / data-act attributes, readiness from the page's own store (window.__cg).
// usage: bash readme_shots.sh [samples-folder] [target-folder]   (it starts the mock with MOCK_SHOWCASE=1 and the other flags)
//   or:  MOCK_WEB_DIST=../web/dist MOCK_SHOWCASE=1 MOCK_CHAT=1 MOCK_MACHINES=1 bash run_check.sh readme_shots.mjs <screenshots-folder>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const OUT = resolve(process.argv[2] || '../docs/screenshots');
mkdirSync(OUT, { recursive: true });

const W = 1280;
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL:', name, ok ? '' : String(detail).slice(0, 500)); };

// the prompt of the first sample (the one the 生成 step uses), else a built-in one
let PROMPT = '绘本风格的水彩插画：草地上，一只穿蓝色马甲和白围裙的小兔子，对面系着红领巾的乌龟笑着递给它一朵橙色的花，周围开着雏菊';
let ASPECT = '1:1';
let HAS_SAMPLES = false;
if (process.env.MOCK_SAMPLES_DIR) {
  try {
    const j = JSON.parse(readFileSync(join(process.env.MOCK_SAMPLES_DIR, 'samples.json'), 'utf8'));
    if (j.pictures && j.pictures[0] && j.pictures[0].prompt) { PROMPT = j.pictures[0].prompt; HAS_SAMPLES = true; ASPECT = j.pictures[0].aspect || '1:1'; }
  } catch (e) { console.log('samples.json not read:', e.message); }
}

// words that must not be on a page when it is photographed: test data, an error, an outdated state, a loading state
const FORBIDDEN = ['grab-17', '没有分到机型', '插件已修改', '更新到内置版本', '代理程序有新版本', '未登录或凭证已失效', '语音实验', 'broken-demo', '加载中…'];

// The mock's auto-keep switch is off by default (the real panel has it on): the result of the create step then stays
// on the stage, waiting for the verdict, and that is the state photographed; afterwards it is kept (放入素材库).
const b = await browser(0, { width: W, height: 900, dpr: 1.5 });
const { send, ev, errors } = b;
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); localStorage.removeItem('cg-library'); localStorage.removeItem('cg-view-side');
  localStorage.removeItem('cg-page:moss-image:machine'); localStorage.removeItem('cg-gen-machine'); } catch (_) {}` });

const js = (s) => JSON.stringify(s);
const until = async (expr, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(`!!(${expr})`); } catch (_) { v = false; }
    if (v) return true;
    if (Date.now() > end) return false;
    await sleep(100);
  }
};
const Q = (s) => `document.querySelector(${js(s)})`;
const CG = 'window.__cg.store.getState()';
/** Two frames: what a drawing caused has been laid out by then. */
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const viewport = async (height, dpr) => {
  await send('Emulation.setDeviceMetricsOverride', { width: W, height, deviceScaleFactor: dpr, mobile: false });
  await until(`innerWidth === ${W} && innerHeight === ${height}`, 5000);
  await frames();
};
// the tab (section) an address belongs to: 创作 holds its plugin pages, 素材库 and 插件
const tabOf = (hash) => (/^(library|plugins)$|^create(\/|$)/.test(hash) ? 'create' : hash.split('/')[0]);
/** The page's address is set (the router follows the hash), and the page is ready: its store is loaded, its tab shown, `ready` true. */
const open = async (hash, ready) => {
  await send('Page.navigate', { url: `${BASE}/#${hash}` });
  const ok = await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines && ${CG}.statusLoaded && ${CG}.usageLoaded && ${CG}.probeLoaded
    && !!document.getElementById('tab-${tabOf(hash)}') && !document.getElementById('tab-${tabOf(hash)}').classList.contains('hidden') && ${ready}`, 30000);
  check(`${hash}: the page is ready`, ok);
  await frames();
};
/** Fonts loaded, pictures decoded, focus out of the inputs, no hover: then nothing in the picture still changes. */
const settle = async () => {
  // the hatched square of the page background (.s5, ui/BgShapes.tsx) sits at the bottom of the page: not part of any card, and it peeks under a cropped one
  await ev(`(document.querySelectorAll('.bg-shapes .s5').forEach((x) => { x.style.display = 'none'; }), true)`);
  await ev(`(document.activeElement && document.activeElement.blur && document.activeElement.blur(), true)`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }).catch(() => {});
  // a picture that cannot be decoded (hidden, or not started) must not hold the shot for ever
  await ev(`Promise.race([document.fonts.ready.then(() => Promise.all(Array.from(document.images).map((i) => (i.complete && i.naturalWidth ? true : i.decode().catch(() => false))))), new Promise((r) => setTimeout(r, 8000))]).then(() => true)`);
  await frames();
};
/** The page's text must be free of the words above, and no dialog may stand in front of it (the old script removed them; none is expected). */
const clean = async (name) => {
  const text = await ev(`document.body.innerText`);
  const found = FORBIDDEN.filter((w) => text.includes(w));
  check(`${name}: no test data on the page`, found.length === 0, found.join(' | '));
  const dialogs = await ev(`document.querySelectorAll('[data-part=modal-backdrop]:not([data-lb-backdrop])').length`);
  check(`${name}: no dialog in front of the page`, dialogs === 0, String(dialogs));
};
/** Marks the card around an element (a data attribute: the page's own rendering leaves it alone). */
const markCard = (sel) => ev(`(() => { const e = ${Q(sel)}; const c = e.closest('[data-part=card]'); c.dataset.shotCard = '1'; return true; })()`);
/** Hides everything that follows the element (also after its ancestors, up to the tab), so that no decoration of a later card is in the picture. */
const hideAfter = (sel) => ev(`(() => { let n = ${Q(sel)}; const tab = n.closest('[id^=tab-]') || document.body;
  while (n && n !== document.body) { let x = n.nextElementSibling; while (x) { x.dataset.shotHid = x.style.display || '-'; x.style.display = 'none'; x = x.nextElementSibling; } if (n === tab) break; n = n.parentElement; } return true; })()`);
/** Brings back what hideAfter hid (and the marker of the card). */
const unhide = () => ev(`(document.querySelectorAll('[data-shot-hid]').forEach((x) => { x.style.display = x.dataset.shotHid === '-' ? '' : x.dataset.shotHid; delete x.dataset.shotHid; }), document.querySelectorAll('[data-shot-card]').forEach((x) => { delete x.dataset.shotCard; }), true)`);
const bottomOf = (sel) => ev(`(() => { const e = ${Q(sel)}; const r = e.getBoundingClientRect(); return r.bottom + scrollY; })()`);
const png = (file) => {
  const buf = readFileSync(file);
  console.log(`${file.split(/[\\/]/).pop()}: ${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)} px, ${buf.length} bytes`);
  return buf.length;
};
/** From the top of the page down to `bottom` (CSS px), the whole width. */
const shootTop = async (name, bottom) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: W, height: Math.ceil(bottom), scale: 1 } });
  const file = join(OUT, name);
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  return png(file);
};
const shootView = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = join(OUT, name);
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  return png(file);
};
let total = 0;

// ---------- 1. overview ----------
await viewport(900, 1.5);
await open('dashboard', `document.querySelectorAll('[data-part=acct-item]').length > 0 && document.querySelectorAll('[data-part=held-item]').length > 0`);
await clean('overview');
await settle();
{
  const h = await ev(`Math.ceil(document.documentElement.scrollHeight)`);
  total += await shootTop('overview.png', h);
}

// ---------- 2. grab ----------
await open('config', `${CG}.logsLoaded && !!${CG}.config && document.querySelectorAll('#cand-list tr [data-part=cand-acct]').length > 0 && document.querySelectorAll('#grab-accounts [data-part=grab-acct]').length > 0`);
await clean('grab');
await settle();
await markCard('#cand-list');
await hideAfter('[data-shot-card]');
total += await shootTop('grab.png', (await bottomOf('[data-shot-card]')) + 16);
await unhide();

// ---------- 3. create ----------
await viewport(900, 1);
const M = 'moss-image';
const C = `[data-part=page][data-plugin=${M}]`;
const CARD = `${C} [data-part=card]`;
const PAGE = `window.__cg.pages.get('${M}')`;
await open(`create/${M}`, `!!${PAGE} && ${PAGE}.page.ready() && ${PAGE}.store.getState().build.state === 'ok' && !!${PAGE}.page.lists && !!${Q(`${CARD} [data-input=prompt]`)}`);
// the ComfyUI hint comes a moment after the page: dismissed with its 知道了 button
await until(`${Q(`${C} [data-part=webui-tip]`)} && !${Q(`${C} [data-part=webui-tip]`)}.hidden`, 5000);
await ev(`(() => { const x = ${Q(`${C} [data-act=tip-ok]`)}; if (x) x.click(); return true; })()`);
check('the ComfyUI hint is dismissed', await until(`(() => { const t = ${Q(`${C} [data-part=webui-tip]`)}; return !t || t.hidden; })()`, 3000));
const RATIO = `${CARD} [data-part=size-ratio][data-aspect="${ASPECT}"]`;
await ev(`(() => { const x = ${Q(RATIO)}; if (x) x.click(); return true; })()`);
check(`the ratio ${ASPECT} is the selected one`, await until(`(() => { const x = ${Q(RATIO)}; return !!x && x.getAttribute('aria-pressed') === 'true'; })()`, 3000));
// typed the way the form's tests do it: the native setter, then an input event
await ev(`(() => { const t = ${Q(`${CARD} [data-input=prompt]`)}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${js(PROMPT)}); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
check('the prompt is in the form', await until(`${PAGE}.page.form(${PAGE}.page.mode()).prompt === ${js(PROMPT)}`, 5000));
const SUBMIT = `${C} [data-part=submit-button]`;
await until(`!${Q(SUBMIT)}.disabled`, 10000);
await ev(`(${Q(SUBMIT)}.click(), true)`);
const gotJob = await until(`${PAGE}.page.jobs().length > 0 && ${PAGE}.page.jobs()[0].status === 'done'`, 60000);
check('the generation finished', gotJob);
const gotImg = await until(`(() => { const i = ${Q(`${C} [data-part=stage] img[data-part=stage-media]`)}; return !!i && !i.hidden && i.complete && i.naturalWidth > 0 && ${PAGE}.store.getState().preview == null; })()`, 30000);
check('the result picture is on the stage', gotImg);
// stored: the panel has the file (the agent's sync arrives a moment after the picture shows), so that a verdict finds it
check('the picture waits for the verdict (the review bar is shown, the panel has the file)', await until(`${PAGE}.page.waitingItems().length > 0 && ${PAGE}.page.waitingItems().every((w) => w.stored) && !${Q(`${C} [data-part=review]`)}.hidden && ${Q(`${C} [data-part=stage-bar]`)}.hidden`, 15000));
await clean('create');
await settle();
{
  // the whole page when it is not too tall, else down to the bottom of the page's card (the 生成 button and the stage are in it)
  const full = await ev(`Math.ceil(document.documentElement.scrollHeight)`);
  const card = await bottomOf(CARD);
  const submit = await bottomOf(`${C} [data-part=submit]`);
  console.log('create page: full height', full, 'card bottom', Math.round(card), 'submit bottom', Math.round(submit));
  await markCard(CARD + ' [data-part=submit-button]');
  await hideAfter('[data-shot-card]');
  total += await shootTop('create.png', Math.max(card, submit) + 16);
  await unhide();
}
// the waiting picture is kept now, so that the library has it (the switch is off, see the top)
await ev(`(${Q(`${C} [data-part=review] [data-act=keep]`)}.click(), true)`);
check('the waiting picture was kept', await until(`${PAGE}.page.waitingItems().length === 0 && ${PAGE}.page.jobs()[0].files.length > 0 && ${PAGE}.page.jobs()[0].files.every((f) => f.verdict === 'keep')`, 15000),
  await ev(`JSON.stringify(${PAGE}.page.jobs()[0].files)`));
// the toast of the verdict (已放入素材库) shows for a few seconds: it must be gone before any later picture
check('the toast of the verdict is gone', await until(`!${CG}.toast && document.getElementById('toast').classList.contains('hidden')`, 15000));

// ---------- 4. library ----------
const ITEMS = '#lib-grid [data-part=lib-item]';
await open('library', `document.querySelectorAll('${ITEMS}').length > 0 && ${Q('#lib-grid')}.dataset.loading !== 'true'`);
// with the samples: the 4 others and the new one; the generated gradients are fewer
await until(`document.querySelectorAll('${ITEMS}').length >= 5`, 10000);
await frames();
const nItems = await ev(`document.querySelectorAll('${ITEMS}').length`);
check(HAS_SAMPLES ? 'the library holds 5 pictures' : 'the library holds the pictures (gradients)', HAS_SAMPLES ? nItems === 5 : nItems >= 3, String(nItems));
const firstName = await ev(`(${Q(ITEMS)} || { dataset: {} }).dataset.path`);
check('the picture just generated is the first', /^generated\/moss-image\/gen\/t2i_/.test(firstName || ''), firstName);
await clean('library');
await settle();
await hideAfter('#lib-card');
total += await shootTop('library.png', (await bottomOf('#lib-card')) + 16);
await unhide();

// ---------- 5. lightbox ----------
await viewport(800, 1);
await ev(`(window.scrollTo(0, 0), true)`);
const THUMBS = '#lib-grid [data-part=lib-item][data-kind=image] [data-part=lib-thumb]';
const pick = await ev(`(() => {
  const thumbs = Array.from(document.querySelectorAll(${js(THUMBS)}));
  let i = ${HAS_SAMPLES ? `thumbs.findIndex((t) => { const m = t.querySelector('img'); return m && m.alt.startsWith('日式版画风格'); })` : '2'};
  if (i < 0) i = 2;
  const t = thumbs[i]; if (!t) return null;
  t.scrollIntoView({ block: 'center' });
  return { i, alt: (t.querySelector('img') || {}).alt || '' };
})()`);
console.log('lightbox picture:', JSON.stringify(pick));
check('the picture for the enlarged view was found', !!pick, JSON.stringify(pick));
await frames();
const pt = await ev(`(() => { const t = document.querySelectorAll(${js(THUMBS)})[${pick ? pick.i : 2}]; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
const LB = '[data-part=lb]';
const lbOpen = await until(`!!${Q(LB)}`, 8000);
check('the enlarged view opened', lbOpen);
// the big picture is in (not the thumbnail standing in for it), and the "loading" chip is gone
await until(`Array.from(document.querySelectorAll('img.pswp__img:not(.pswp__img--placeholder)')).some((i) => i.complete && i.naturalWidth > 0) && ${Q('[data-part=lb-loading]')} && ${Q('[data-part=lb-loading]')}.hidden`, 10000);
await ev(`document.fonts.ready.then(() => true)`);
await frames();
const side = await ev(`(() => { const l = ${Q(LB)}; const s = ${Q('[data-part=lb-side]')}; return { open: !!l && !l.classList.contains('no-side'), shown: !!s && !s.hidden && s.getBoundingClientRect().width > 100 }; })()`);
check('the side panel is open', side.open && side.shown, JSON.stringify(side));
check('the side panel shows the prompt', await until(`(${Q('[data-part=lb-side]')} || { textContent: '' }).textContent.includes('日式版画风格') || ${!HAS_SAMPLES}`, 5000));
await clean('lightbox');
// the mouse away from the buttons: the lower left corner is the dark stage
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 790 });
await frames();
total += await shootView('lightbox.png');
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
check('the enlarged view closed', await until(`!${Q(LB)}`, 5000));

// ---------- 6. chat ----------
await viewport(1200, 1.5);
const CHAT = '[data-part=page][data-plugin=llama-chat]';
const CTL = `window.__cg.chat.controller('llama-chat')`;
await open('create/llama-chat', `!!${CTL} && ${CTL}.store.getState().started && ${CTL}.store.getState().list.loaded && !${CTL}.store.getState().list.loading && document.querySelectorAll('${CHAT} [data-part=item]').length > 0`);
const TITLE = '用 Python 看显存占用';
await ev(`(() => { const r = Array.from(document.querySelectorAll('${CHAT} [data-part=item]')).find((x) => { const t = x.querySelector('[data-part=item-title]'); return t && t.textContent === ${js(TITLE)}; }); if (r) r.click(); return !!r; })()`);
const convOpen = await until(`(() => { const t = ${Q(`${CHAT} [data-part=title]`)}; return t && t.textContent === ${js(TITLE)} && ${CTL}.store.getState().conv && ${CTL}.store.getState().conv.title === ${js(TITLE)} && document.querySelectorAll('${CHAT} [data-role=assistant]').length > 0 && document.querySelectorAll('${CHAT} [data-role=assistant] pre').length > 0; })()`, 10000);
check('the conversation is shown', convOpen);
await until(`${CTL}.store.getState().streaming.length === 0 && Array.from(document.querySelectorAll('${CHAT} [data-role=assistant]')).every((a) => a.dataset.status !== 'streaming')`, 10000);
await ev(`(() => { const t = ${Q(`${CHAT} [data-part=thread]`)}; if (t) t.scrollTop = 0; window.scrollTo(0, 0); return true; })()`);
await frames();
await clean('chat');
await settle();
await markCard(`${CHAT} [data-part=main]`);
await hideAfter('[data-shot-card]');
total += await shootTop('chat.png', (await bottomOf('[data-shot-card]')) + 16);
await unhide();

// ---------- 7. plugins ----------
await viewport(900, 1.5);
await open('plugins', `document.querySelectorAll('#pl-list [data-part=pl-item]').length > 0 && !!${Q('#pm-list')}`);
await clean('plugins');
await settle();
await hideAfter('.pm-card');
total += await shootTop('plugins.png', (await bottomOf('.pm-card')) + 16);
await unhide();

// ---------- end ----------
check('no page errors', errors.length === 0, errors.join(' | '));
console.log(`total: ${total} bytes`);
b.close();
const bad = results.filter((x) => !x).length;
console.log(bad ? `SOME FAILED (${bad}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(bad ? 1 : 0);
