// The README's screenshots: seven pictures of the panel (light theme, 1280 px wide) taken from the mock in its
// showcase mode, written into docs/screenshots/. Not a check of the panel (run_all.sh does not run it); it fails
// only when a page shows something that does not belong in a picture (test data, an error) or a step did not happen.
// usage: bash readme_shots.sh [samples-folder]   (it starts the mock with MOCK_SHOWCASE=1 and the other flags)
//   or:  MOCK_SHOWCASE=1 MOCK_CHAT=1 MOCK_MACHINES=1 bash run_check.sh readme_shots.mjs <screenshots-folder>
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

// words that must not be on a page when it is photographed: test data, an error, an outdated state
const FORBIDDEN = ['grab-17', '没有分到机型', '插件已修改', '更新到内置版本', '代理程序有新版本', '未登录或凭证已失效', '语音实验', 'broken-demo'];

// The mock's auto-keep switch is off by default (the real panel has it on): the result of the create step then stays
// on the stage, waiting for the verdict, and that is the state photographed; afterwards it is kept (放入素材库).
const b = await browser(0, { width: W, height: 900, dpr: 1.5 });
const { send, ev, errors } = b;
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); localStorage.removeItem('cg-library'); localStorage.removeItem('cg-view-side');
  localStorage.removeItem('cg-page:moss-image:machine'); localStorage.removeItem('cg-gen-machine'); } catch (_) {}` });

const until = async (expr, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(`!!(${expr})`); } catch (_) { v = false; }
    if (v) return true;
    if (Date.now() > end) return false;
    await sleep(150);
  }
};
const Q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const viewport = async (height, dpr) => {
  await send('Emulation.setDeviceMetricsOverride', { width: W, height, deviceScaleFactor: dpr, mobile: false });
  await sleep(400);
};
const open = async (hash, ready) => {
  await send('Page.navigate', { url: `${BASE}/#${hash}` });
  // the same page again with another hash does not reload: make sure the tab switched
  await ev(`(typeof activateTab === 'function' && activateTab(${JSON.stringify(hash)}), true)`);
  await until(`!!document.querySelector('.tabs button') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && ${ready}`, 30000);
  await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);
  await sleep(600);
};
/** Fonts loaded, pictures decoded, focus out of the inputs, no hover: then nothing in the picture still changes. */
const settle = async () => {
  // the hatched square of the page background (.s5) sits at the bottom of the page: not part of any card, and it peeks under a cropped one
  await ev(`(document.querySelectorAll('.bg-shapes .s5').forEach((x) => { x.style.display = 'none'; }), true)`);
  await ev(`(document.activeElement && document.activeElement.blur && document.activeElement.blur(), true)`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }).catch(() => {});
  // a picture that cannot be decoded (hidden, or not started) must not hold the shot for ever
  await ev(`Promise.race([document.fonts.ready.then(() => Promise.all(Array.from(document.images).map((i) => (i.complete && i.naturalWidth ? true : i.decode().catch(() => false))))), new Promise((r) => setTimeout(r, 8000))]).then(() => true)`);
  await sleep(500);
};
/** The page's text must be free of the words above. */
const clean = async (name) => {
  const text = await ev(`document.body.innerText`);
  const found = FORBIDDEN.filter((w) => text.includes(w));
  check(`${name}: no test data on the page`, found.length === 0, found.join(' | '));
};
/** Hides everything that follows the element's card (also after its ancestors), so that no decoration of a later card is in the picture. */
const hideAfter = (sel) => ev(`(() => { let n = document.querySelector(${JSON.stringify(sel)}); const tab = n.closest('.tab') || document.body;
  while (n && n !== document.body) { let x = n.nextElementSibling; while (x) { x.dataset.shotHid = x.style.display || '-'; x.style.display = 'none'; x = x.nextElementSibling; } if (n === tab) break; n = n.parentElement; } return true; })()`);
/** Brings back what hideAfter hid (and the marker of the card). */
const unhide = () => ev(`(document.querySelectorAll('[data-shot-hid]').forEach((x) => { x.style.display = x.dataset.shotHid === '-' ? '' : x.dataset.shotHid; delete x.dataset.shotHid; }), document.querySelectorAll('.shot-card').forEach((x) => x.classList.remove('shot-card')), true)`);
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
await open('dashboard', `document.querySelectorAll('#acct-list .acct-item').length > 0 && document.querySelectorAll('#held-list .held-item').length > 0`);
await sleep(800);
await clean('overview');
await settle();
{
  const h = await ev(`Math.ceil(document.documentElement.scrollHeight)`);
  total += await shootTop('overview.png', h);
}

// ---------- 2. grab ----------
await open('config', `document.querySelectorAll('#cand-list tr').length > 0 && document.querySelectorAll('#grab-accounts .grab-acct').length > 0`);
await sleep(800);
await clean('grab');
await settle();
await ev(`(document.getElementById('cand-list').closest('.card').classList.add('shot-card'), true)`);
await hideAfter('.shot-card');
total += await shootTop('grab.png', (await bottomOf('.shot-card')) + 16);
await unhide();

// ---------- 3. create ----------
await viewport(900, 1);
const C = '[data-plugin=moss-image]';
await open('create/moss-image', `!!document.querySelector('${C} textarea[data-input=prompt]') && typeof PAGES !== 'undefined' && PAGES.has('moss-image') && PAGES.get('moss-image').ready()`);
await sleep(800);
// the ComfyUI hint comes a moment after the page: dismissed with its 知道了 button
await until(`document.querySelector('${C} [data-part=webui-tip]') && !document.querySelector('${C} [data-part=webui-tip]').hidden`, 5000);
await ev(`(() => { const x = document.querySelector('${C} [data-act=tip-ok]'); if (x) x.click(); return true; })()`);
await sleep(300);
check('the ComfyUI hint is dismissed', await ev(`(() => { const t = document.querySelector('${C} [data-part=webui-tip]'); return !t || t.hidden; })()`));
await ev(`(() => { const x = document.querySelector('${C} .gen-ratio[data-aspect="${ASPECT}"]'); if (x) x.click(); return true; })()`);
await sleep(300);
check(`the ratio ${ASPECT} is the selected one`, await ev(`(() => { const x = document.querySelector('${C} .gen-ratio[data-aspect="${ASPECT}"]'); return !!x && (x.getAttribute('aria-pressed') === 'true' || x.getAttribute('aria-checked') === 'true' || x.classList.contains('on') || x.classList.contains('active')); })()`));
await ev(`(() => { const t = document.querySelector('${C} textarea[data-input=prompt]'); t.value = ${JSON.stringify(PROMPT)}; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await sleep(300);
await ev(`(document.querySelector('${C} .gen-submit button').click(), true)`);
const gotJob = await until(`PAGES.get('moss-image').runner.jobs.length > 0 && PAGES.get('moss-image').runner.jobs[0].status === 'done'`, 60000);
check('the generation finished', gotJob);
const gotImg = await until(`(() => { const i = document.querySelector('${C} .gen-stage img'); return i && !i.hidden && !i.classList.contains('preview') && i.naturalWidth > 0; })()`, 30000);
check('the result picture is on the stage', gotImg);
await sleep(1500);
await clean('create');
await settle();
{
  // the whole page when it is not too tall, else down to the bottom of the page's card (the 生成 button and the stage are in it)
  const full = await ev(`Math.ceil(document.documentElement.scrollHeight)`);
  const card = await ev(`(() => { const w = document.querySelector('${C}'); const c = w.classList.contains('card') ? w : (w.closest('.card') || w.querySelector('.card')); return c.getBoundingClientRect().bottom + scrollY; })()`);
  const submit = await bottomOf(`${C} .gen-submit`);
  console.log('create page: full height', full, 'card bottom', Math.round(card), 'submit bottom', Math.round(submit));
  await ev(`(() => { const w = document.querySelector('${C}'); const c = w.classList.contains('card') ? w : (w.closest('.card') || w.querySelector('.card')); c.classList.add('shot-card'); return true; })()`);
  await hideAfter('.shot-card');
  total += await shootTop('create.png', Math.max(card, submit) + 16);
  await unhide();
}
// the waiting picture is kept now, so that the library has it (the switch is off, see the top)
await ev(`(Array.from(document.querySelectorAll('${C} .gen-review-actions button')).find((x) => x.textContent.includes('放入素材库')).click(), true)`);
await sleep(1500);

// ---------- 4. library ----------
await open('library', `document.querySelectorAll('#lib-grid .lib-item').length > 0`);
await until(`document.querySelectorAll('#lib-grid .lib-item').length >= 5`, 10000);
await sleep(1000);
const nItems = await ev(`document.querySelectorAll('#lib-grid .lib-item').length`);
// with the samples: the 4 others and the new one; the generated gradients are fewer
check(HAS_SAMPLES ? 'the library holds 5 pictures' : 'the library holds the pictures (gradients)', HAS_SAMPLES ? nItems === 5 : nItems >= 3, String(nItems));
const firstName = await ev(`(document.querySelector('#lib-grid .lib-item') || {}).dataset && document.querySelector('#lib-grid .lib-item').dataset.path`);
check('the picture just generated is the first', /^generated\/moss-image\/gen\/t2i_/.test(firstName || ''), firstName);
await clean('library');
await settle();
await hideAfter('#lib-card');
total += await shootTop('library.png', (await bottomOf('#lib-card')) + 16);
await unhide();

// ---------- 5. lightbox ----------
await viewport(800, 1);
await ev(`(window.scrollTo(0, 0), true)`);
await sleep(300);
const pick = await ev(`(() => {
  const thumbs = Array.from(document.querySelectorAll('#lib-grid .lib-item.image .lib-thumb'));
  let i = ${HAS_SAMPLES ? `thumbs.findIndex((t) => { const m = t.querySelector('img'); return m && m.alt.startsWith('日式版画风格'); })` : '2'};
  if (i < 0) i = 2;
  const t = thumbs[i]; if (!t) return null;
  t.scrollIntoView({ block: 'center' });
  const r = t.getBoundingClientRect();
  return { i, x: r.left + r.width / 2, y: r.top + r.height / 2, alt: (t.querySelector('img') || {}).alt || '' };
})()`);
console.log('lightbox picture:', JSON.stringify(pick));
check('the picture for the enlarged view was found', !!pick, JSON.stringify(pick));
await sleep(400);
const pt = await ev(`(() => { const t = document.querySelectorAll('#lib-grid .lib-item.image .lib-thumb')[${pick ? pick.i : 2}]; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
const lbOpen = await until(`!!document.querySelector('.gen-lightbox')`, 8000);
check('the enlarged view opened', lbOpen);
await until(`(() => { const i = document.querySelector('.gen-lb-media img'); return i && i.complete && i.naturalWidth > 0; })()`, 10000);
await sleep(1200);
const side = await ev(`(() => { const l = document.querySelector('.gen-lightbox'); const s = document.querySelector('.gen-lb-side'); return { open: !!l && !l.classList.contains('no-side'), shown: !!s && s.getBoundingClientRect().width > 100 }; })()`);
check('the side panel is open', side.open && side.shown, JSON.stringify(side));
check('the side panel shows the prompt', await ev(`(document.querySelector('.gen-lb-side') || { textContent: '' }).textContent.includes('日式版画风格') || ${!HAS_SAMPLES}`));
await clean('lightbox');
// the mouse away from the buttons: the lower left corner is the dark stage
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 790 });
await sleep(800);
await ev(`document.fonts.ready.then(() => true)`);
total += await shootView('lightbox.png');
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(400);

// ---------- 6. chat ----------
await viewport(1200, 1.5);
await open('create/llama-chat', `typeof PAGES !== 'undefined' && PAGES.has('llama-chat') && !!document.querySelector('.chat-item')`);
await sleep(500);
const TITLE = '用 Python 看显存占用';
await ev(`(() => { const r = Array.from(document.querySelectorAll('.chat-item')).find((x) => { const t = x.querySelector('.chat-item-title'); return t && t.textContent === ${JSON.stringify(TITLE)}; }); if (r) r.click(); return !!r; })()`);
const convOpen = await until(`(() => { const t = document.querySelector('.chat-title'); return t && t.textContent === ${JSON.stringify(TITLE)} && document.querySelectorAll('.chat-asst').length > 0 && document.querySelectorAll('.chat-asst pre').length > 0; })()`, 10000);
check('the conversation is shown', convOpen);
await sleep(1200);
await ev(`(() => { const t = document.querySelector('.chat-thread'); if (t) t.scrollTop = 0; window.scrollTo(0, 0); return true; })()`);
await clean('chat');
await settle();
await sleep(400);
await ev(`(document.querySelector('.chat-main').closest('.card').classList.add('shot-card'), true)`);
await hideAfter('.shot-card');
total += await shootTop('chat.png', (await bottomOf('.shot-card')) + 16);
await unhide();

// ---------- 7. plugins ----------
await viewport(900, 1.5);
await open('plugins', `document.querySelectorAll('#pl-list .pl-item').length > 0 && !!document.querySelector('#pm-list')`);
await sleep(1000);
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
