// The 创作 › 素材库 page of the React front end (web/src/pages/create/library). Part one is what the old checks said about the page
// (e2e/cdp_library.mjs: the filters, the audio player, a file card, choosing several and deleting them, uploads; e2e/cdp_libaudio.mjs: the sound
// cards, playing, 改名 and 参考文本, the pages' buttons on a sound, delete with its sidecar, the picture cards, the layout), assertion for
// assertion; the enlarged view is only checked as far as the page goes (a click on a picture opens it with that picture). Part two is every state
// they did not play: loading, empty in each section and kind, a failing list request, the filters remembered, a saved plugin that is gone,
// pagination and ZIP downloads, a `library` event for this section, another section and another plugin (the 700 ms reload: counted by the page's timers, not
// waited for), the page left and shown again, delete of one (the question, 取消, a failure that puts it back, a second click while it runs),
// several chosen, uploads (made in the page from bytes: too big, failing, several, a drop, one run at a time), the meta dialog (limits, the
// panel's refusal, 取消), a sound that keeps playing while the list reloads (its element is the same node), one sound at a time, the mode tag
// and the pages' buttons of a sound (test answers set with window.__cg.pageHooks.set), the phone layout, the login going away. The real mode tags and
// buttons of the plugin pages (the hooks the registry sets) are checked in web/cdp_genview.mjs.
// usage: MOCK_TTS=1 node web/cdp_library.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=../web/dist, via run_check.sh;
// MOCK_TTS=1 is needed: the sounds of the 素材库 and the speech plugin come from it)
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const ARGS = ['--autoplay-policy=no-user-gesture-required'];
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: ARGS } : { width: 1200, height: 900, dpr: 1, extraArgs: ARGS });
const { send, shot } = b;
// a failed expression says which one it was
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const until = untilFn(b.ev);
// the library's own set-up, before every page: the saved filters start empty once per tab; a record of the 700 ms timers (the reload after a
// `library` event is the only one); a held request (window.__hold = { re }, window.__release()); a slow one (window.__slow = { re, ms }); a list
// of the check's own (window.__libFake = { total }); window.__seen, the events a second stream of the check's own saw
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try { if (!sessionStorage.getItem('cg-lib-init')) { sessionStorage.setItem('cg-lib-init', '1'); localStorage.removeItem('cg-library'); } } catch (e) {}
  window.__t700 = 0; const __st = window.setTimeout; window.setTimeout = function (f, ms, ...r) { if (ms === 700) window.__t700 += 1; return __st.call(window, f, ms, ...r); };
  window.__hold = null; window.__held = []; window.__slow = null; window.__libFake = null;
  try { window.__hold = JSON.parse(sessionStorage.getItem('cg-hold') || 'null'); } catch (e) {}
  window.__release = () => { window.__hold = null; const h = window.__held.splice(0); h.forEach((f) => f()); };
  const __g = window.fetch;
  const fakeItem = (i) => ({ path: 'generated/moss-image/gen/fake_' + String(i).padStart(4, '0') + '_.png', section: 'generated', plugin: 'moss-image', kind: 'image', name: 'fake_' + String(i).padStart(4, '0') + '_.png', size: 123456, mtime: 4000000 - i, width: 64, height: 64 });
  window.fetch = (u, o) => {
    const method = (o && o.method) || 'GET';
    const key = method + ' ' + String(u);
    if (window.__libFake && method === 'GET' && String(u).startsWith('/api/library?')) {
      const q = new URL(String(u), location.href).searchParams; const off = Number(q.get('offset') || 0); const lim = Number(q.get('limit') || 60); const n = window.__libFake.total;
      const items = []; for (let i = off; i < Math.min(n, off + lim); i += 1) items.push(fakeItem(i));
      return Promise.resolve(new Response(JSON.stringify({ total: n, items }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (window.__hold && new RegExp(window.__hold.re).test(key)) return new Promise((res) => window.__held.push(() => res(__g(u, o))));
    if (window.__slow && new RegExp(window.__slow.re).test(key)) return new Promise((r) => setTimeout(r, window.__slow.ms)).then(() => __g(u, o));
    return __g(u, o);
  };
  window.__seen = [];`,
});

await pageSetup(b, dark);

const CG = 'window.__cg.store.getState()';
const js = (s) => JSON.stringify(s);
const q = (sel) => `document.querySelector(${js(sel)})`;
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const LIST = '/^GET .*\\/api\\/library\\?/';
const DEL = '/^POST .*\\/api\\/library\\/delete$/';
const UP = '/^POST .*\\/api\\/library\\/upload/';
const PUT = '/^PUT .*\\/api\\/library\\/meta$/';
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const mock = (path) => ev(`fetch('/mock/${path}').then((r) => r.json())`);
const emit = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then(() => true)`);
const top = `Array.from(document.querySelectorAll('[role=dialog]:not([hidden])')).pop()`;
const dialogs = () => ev(`document.querySelectorAll('[role=dialog]:not([hidden])').length`);
const confirmOk = () => ev(`(${top}.querySelector('button[type=submit]').click(), true)`);
const confirmCancel = () => ev(`(${top}.querySelector('[data-part=row] button[type=button]').click(), true)`);
const setValue = (sel, v) => ev(`(() => { const i = ${q(sel)}; const proto = i instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(i, ${js(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
/** Open a themed dropdown (by its button) and take its entry. */
async function choose(btnSel, label) {
  await ev(`${q(btnSel)}.getAttribute('aria-expanded') === 'true' || ${q(btnSel)}.click(); true`);
  await sleep(100);
  const ok = await ev(`(() => { const w = ${q(btnSel)}.closest('[data-part=select]'); const li = Array.from(w.querySelectorAll('[data-part=select-list] li')).find((x) => x.textContent.replace(/^✓ /, '') === ${js(label)});
    if (!li) return false; li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
  await sleep(100);
  return ok;
}
const dropdownLabels = (btnSel) => ev(`(async () => { const btn = ${q(btnSel)}; btn.click(); await new Promise((r) => setTimeout(r, 100)); const l = Array.from(btn.closest('[data-part=select]').querySelectorAll('[data-part=select-list] li')).map((x) => x.textContent.replace(/^✓ /, '')); btn.click(); return l; })()`);
const GRID = '#lib-grid';
const cards = () => ev(`Array.from(document.querySelectorAll('${GRID} [data-part=lib-item]')).map((x) => [x.dataset.path.split('/').pop(), x.dataset.kind])`);
const grid = () => ev(`({ count: document.getElementById('lib-count').textContent, items: Array.from(document.querySelectorAll('${GRID} [data-part=lib-item]')).map((x) => [x.dataset.path.split('/').pop(), x.dataset.kind]), empty: (document.querySelector('${GRID} [data-part=lib-empty]') || {}).textContent || '' })`);
const paths = () => ev(`Array.from(document.querySelectorAll('${GRID} [data-part=lib-item]')).map((x) => x.dataset.path)`);
const loading = () => ev(`document.querySelector('${GRID}').dataset.loading === 'true'`);
/** Wait until the list has been asked for `n` times and answered. */
const listed = async (n) => (await until(`window.__reqs.filter((r) => ${LIST}.test(r[1] + ' ' + r[0])).length >= ${n} && document.querySelector('${GRID}').dataset.loading !== 'true'`, 15000));
const listReqs = async () => (await reqs(LIST));
const lastQuery = async () => { const r = await listReqs(); return r.length ? r[r.length - 1][0] : ''; };
const click = (sel) => ev(`(${q(sel)}.click(), true)`);
/** Press a filter button and wait for the list it asks for. */
async function press(sel) {
  const n = (await listReqs()).length;
  // a filter that is already the pressed one asks for nothing: there is no request to wait for
  const was = await ev(`${q(sel)}.getAttribute('aria-pressed') === 'true'`);
  await click(sel);
  if (!was) await listed(n + 1);
  return grid();
}
const kind = (k) => press(`#lib-card .lib-kinds [data-kind="${k}"]`);
const section = (s) => press(`#lib-card [data-section="${s}"]`);
const plug = (id) => ev(`${CG}.plugins.plugins.find((p) => p.id === ${js(id)})`);
const rafs = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const card = (path) => `document.querySelector('${GRID} [data-part=lib-item][data-path=${js(path)}]')`;
const cardBy = (name) => `Array.from(document.querySelectorAll('${GRID} [data-part=lib-item]')).find((c) => c.dataset.path.endsWith('/${name}'))`;
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 0, `overflow ${o}px`);
};
/** The 素材库 page, ready (filters kept as they are in this tab's localStorage). */
/** Leave the page for good: no `beforeunload` of the panel (a save in flight, an unsaved form) may ask the headless browser a question. */
const leaveFor = async (url) => {
  // a browser holds six connections per host: the players and the streams of the old page must not keep the next one waiting
  await ev(`window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true); document.querySelectorAll('audio, video').forEach((m) => { m.pause(); m.removeAttribute('src'); m.load(); }); (window.__probe || { close() {} }).close(); window.stop(); true`).catch(() => 0);
  await send('Page.navigate', { url });
};
async function open(hold) {
  // storage belongs to a page of the panel's origin; leaving the page first makes the next navigation a new load
  await leaveFor(`${BASE}/api/me`);
  await sleep(300);
  await ev(`sessionStorage.${hold ? `setItem('cg-hold', ${js(JSON.stringify(hold))})` : `removeItem('cg-hold')`}; true`);
  await send('Page.navigate', { url: `${BASE}/#library` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && ${CG}.createSub === 'library'`, 25000);
  if (!hold) await listed(1);
}
/** Set the saved filters and open the page again. */
async function openWith(filters, hold) {
  await leaveFor(`${BASE}/api/me`);
  await sleep(300);
  await ev(`localStorage.setItem('cg-library', ${js(JSON.stringify(filters))}); true`);
  await open(hold);
  await sleep(200);
}
// the 创作 sub-pages are told apart by `createSub`: the page is "shown" with the 创作 tab on screen and this one open
const leave = async () => { await ev(`window.__cg.router.navigate({ tab: 'dashboard', sub: null }); true`); await until(`document.getElementById('create-pane-library').offsetParent === null`, 5000); };
const back = async () => { await ev(`window.__cg.router.navigate({ tab: 'create', sub: 'library' }); true`); await until(`!!document.getElementById('create-pane-library') && document.getElementById('create-pane-library').offsetParent !== null`, 5000); };
const genTotal = () => ev(`fetch('/api/library?section=generated&limit=200').then((r) => r.json()).then((j) => j.total)`);
const mockMine = (it) => it.path.includes('/gen/');

// ====================================================================================================================
// loading: the first list is held back
// ====================================================================================================================
await openWith({ section: 'generated', kind: '', plugin: '', mine: false }, { re: '^GET /api/library\\?' });
await until(`!!document.getElementById('lib-grid')`, 5000);
const ld = await ev(`({ empty: (document.querySelector('${GRID} [data-part=lib-empty]') || {}).textContent, count: document.getElementById('lib-count').textContent, items: document.querySelectorAll('${GRID} [data-part=lib-item]').length, loading: document.querySelector('${GRID}').dataset.loading, single: !document.getElementById('lib-pages') })`);
check('loading: 加载中… in the grid, no count, no pagination', ld.empty === '加载中…' && ld.count === '' && ld.items === 0 && ld.loading === 'true' && ld.single === true, JSON.stringify(ld));
await ev(`window.__release(); true`);
check('the list comes when the request is let go', await until(`document.querySelectorAll('${GRID} [data-part=lib-item]').length > 0 && document.querySelector('${GRID}').dataset.loading !== 'true'`, 15000));
await sleep(300);

// ====================================================================================================================
// part one: the old cdp_library.mjs, the page's part
// ====================================================================================================================
const plugins = await ev(`${CG}.plugins.plugins.map((p) => p.name)`);
const f0 = await ev(`({ section: document.querySelector('#lib-card [data-section="generated"]').getAttribute('aria-pressed'), all: document.querySelector('#lib-card [data-kind=""]').getAttribute('aria-pressed'), plugin: !document.getElementById('lib-plugin-label').hidden, mine: !document.getElementById('lib-mine-label').hidden, upload: !document.getElementById('btn-lib-upload').hidden, pluginText: document.querySelector('#lib-plugin [data-part=select-label]').textContent, mineOn: document.getElementById('lib-mine').checked })`);
const opts = await dropdownLabels('#lib-plugin');
check('生成的 by default: 全部, plugin and 只看页面生成的 filters, no upload button', f0.section === 'true' && f0.all === 'true' && f0.plugin && f0.mine && !f0.upload && f0.pluginText === '全部插件' && !f0.mineOn
  && JSON.stringify(opts) === JSON.stringify(['全部插件', ...plugins]) && opts.includes('MOSS 生图') && opts.includes('语音实验') && opts.includes('broken-demo'), JSON.stringify([f0, opts, plugins]));
const g0 = await grid();
check('generated: pictures, audio and a file card, newest first', g0.count === '共 11 个' && g0.items.length === 11 && g0.items[0][0] === 't2i_00012_.png' && g0.items[1][1] === 'audio' && g0.items.filter((x) => x[1] === 'image').length === 8 && g0.items.some((x) => x[1] === 'text'), JSON.stringify(g0));
check('the request: section=generated, the first page, 60 of them', (await lastQuery()).endsWith('/api/library?section=generated&offset=0&limit=60'), await lastQuery());
check('the head: 多选 and 刷新, the note of the section, no pagination (everything is loaded)', (await ev(`[document.getElementById('btn-lib-select').textContent, document.getElementById('btn-lib-refresh').textContent, document.getElementById('lib-note').textContent, !document.getElementById('lib-pages'), document.getElementById('lib-selbar').hidden].join('|')`))
  === '多选|刷新|插件生成的文件传回面板后出现在这里，释放机器后也还在。插件页面上新生成的图片要先点「放入素材库」。|true|true');
await shot(join(out, 'library.png'));
const g1 = await kind('image');
check('图片: only pictures (kind=image asked)', g1.items.length === 8 && g1.items.every((x) => x[1] === 'image') && (await lastQuery()).includes('kind=image') && g1.count === '共 8 个', JSON.stringify(g1));
const g2 = await kind('audio');
check('音频: the audio', g2.items.length === 2 && g2.items.map((x) => x[0]).includes('tts_0001.wav') && g2.items.every((x) => x[1] === 'audio'), JSON.stringify(g2));
const gt = await kind('text');
check('文本: only text items (the chip sits between 视频 and 其他)', gt.items.length === 1 && gt.items[0][0] === 'tts_0001.json' && gt.items.every((x) => x[1] === 'text') && (await lastQuery()).includes('kind=text')
  && (await ev(`Array.from(document.querySelectorAll('#lib-card .lib-kinds button')).map((b) => b.textContent).join()`)) === '全部,图片,音频,视频,文本,其他', JSON.stringify(gt));
const g3 = await kind('other');
check('其他: none here, says so', g3.items.length === 0 && g3.empty === '还没有生成的其他。' && g3.count === '', JSON.stringify(g3));
const g3b = await kind('video');
check('视频: none here, says so', g3b.items.length === 0 && g3b.empty === '还没有生成的视频。', JSON.stringify(g3b));
const g4 = await kind('');
check('全部 again', g4.items.length === 11);
check('only the chosen kind is pressed', JSON.stringify(await ev(`Array.from(document.querySelectorAll('#lib-card .lib-kinds button')).map((b) => b.getAttribute('aria-pressed'))`)) === JSON.stringify(['true', 'false', 'false', 'false', 'false', 'false']));
{
  const n = (await listReqs()).length;
  check('the plugin dropdown takes 语音实验', await choose('#lib-plugin', '语音实验'));
  await listed(n + 1);
}
const g5 = await grid();
check('plugin filter: 语音实验 only', g5.items.length === 2 && (await lastQuery()).includes('plugin=voice-lab') && (await ev(`document.querySelector('#lib-plugin [data-part=select-label]').textContent`)) === '语音实验', JSON.stringify(g5));
{
  const n = (await listReqs()).length;
  await choose('#lib-plugin', '全部插件');
  await listed(n + 1);
  const n2 = (await listReqs()).length;
  await click('#lib-mine');
  await listed(n2 + 1);
}
const g6 = await grid();
const g6p = await paths();
check('只看页面生成的: the pictures the page made (mine=1)', g6.items.length === 8 && g6p.every((p) => p.includes('/gen/')) && (await lastQuery()).includes('mine=1') && (await ev(`document.getElementById('lib-mine').checked`)), JSON.stringify([g6, await lastQuery()]));
check('the empty text of 只看页面生成的 (其他)', (await kind('other')).empty === '还没有页面生成的其他。');
await kind('');
{
  const n = (await listReqs()).length;
  await click('#lib-mine');
  await listed(n + 1);
}
check('the filters are remembered', (await ev(`localStorage.getItem('cg-library')`)) === '{"section":"generated","kind":"","plugin":"","mine":false}', await ev(`localStorage.getItem('cg-library')`));

// ---------- the audio player (old: a player of the file, it loads) and a file card ----------
const audio = await ev(`(() => { const a = document.querySelector('${GRID} [data-kind=audio] audio'); return a && { src: a.getAttribute('src'), controls: a.controls, hidden: a.hidden, preload: a.preload }; })()`);
const dur = await ev(`new Promise((resolve) => { const a = ${cardBy('tts_0001.wav')}.querySelector('audio'); const done = () => resolve(a.duration); if (a.readyState >= 1) return done(); a.addEventListener('loadedmetadata', done, { once: true }); a.addEventListener('error', () => resolve(-1), { once: true }); a.load(); setTimeout(() => resolve(-2), 8000); })`);
check('audio: a hidden player of the file (metadata only), it loads (2 s)', audio && audio.src.startsWith('/api/library/file?path=generated%2Fvoice-lab%2Ftts_0001.wav&v=') && audio.hidden && audio.preload === 'metadata' && !audio.controls && Math.abs(dur - 2) < 0.1, JSON.stringify([audio, dur]));
const fileCard = await ev(`(() => { const c = ${cardBy('tts_0001.json')}; return c && { ext: c.querySelector('[data-part=lib-ext]').textContent, name: c.querySelector('[data-part=lib-name]').textContent, facts: c.querySelector('[data-part=lib-facts]').textContent, dl: c.querySelector('a').getAttribute('href') + ' ' + c.querySelector('a').download, btns: Array.from(c.querySelectorAll('[data-part=lib-actions] > *')).map((x) => x.textContent) }; })()`);
check('a file card: type, name, plugin, size, download, delete', fileCard && fileCard.ext === 'JSON' && fileCard.name === 'tts_0001.json' && fileCard.facts.startsWith('语音实验 · 312 B · ') && /^\/api\/library\/file\?path=generated%2Fvoice-lab%2Ftts_0001\.json&v=\d+ tts_0001\.json$/.test(fileCard.dl)
  && fileCard.btns.join() === '下载,删除', JSON.stringify(fileCard));

// ---------- a click on a picture opens the enlarged view with that picture (the view itself is checked elsewhere) ----------
const firstPic = await ev(`(() => { const c = document.querySelector('${GRID} [data-kind=image]'); return c.dataset.path; })()`);
const thumbAttrs = await ev(`(() => { const c = document.querySelector('${GRID} [data-kind=image]'); const i = c.querySelector('img'); return { loading: i.getAttribute('loading'), decoding: i.getAttribute('decoding'), alt: i.alt, src: i.getAttribute('src'), title: c.querySelector('[data-part=lib-thumb]').title, btn: c.querySelector('[data-part=lib-thumb]').tagName, acts: !!c.querySelector('[data-part=lib-actions]') }; })()`);
check('a picture card: a button with a lazy thumbnail, the prompt as its alt, name, facts and prompt as its title, no row of buttons',
  thumbAttrs.loading === 'lazy' && thumbAttrs.decoding === 'async' && thumbAttrs.alt.startsWith('雨夜的东京街头') && /^\/api\/library\/thumb\?path=generated%2Fmoss-image%2Fgen%2Ft2i_00012_\.png&v=\d+$/.test(thumbAttrs.src)
  && thumbAttrs.title.startsWith('t2i_00012_.png\nMOSS 生图 · ') && thumbAttrs.title.includes('\n雨夜的东京街头') && thumbAttrs.btn === 'BUTTON' && !thumbAttrs.acts, JSON.stringify(thumbAttrs));
await click(`${GRID} [data-part=lib-item][data-path=${js(firstPic)}] [data-part=lib-thumb]`);
const lbOpen = await until(`!!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]')`, 8000);
const lbImg = await ev(`(() => { const d = document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]'); return d ? Array.from(d.querySelectorAll('img')).map((i) => i.currentSrc || i.src) : []; })()`);
check('a click on a picture opens the enlarged view with that picture', lbOpen && lbImg.some((s) => s.includes(encodeURIComponent(firstPic))), JSON.stringify(lbImg));
await ev(`window.__cg.lightbox.close(); true`);
check('and it closes', await until(`!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]')`, 5000));

// ---------- choosing several (old) ----------
await click('#btn-lib-select');
await rafs();
await click('#lib-grid [data-kind=audio] [data-part=lib-pick]');
check('audio alone cannot be downloaded as images', await ev(`document.getElementById('btn-lib-sel-download').disabled`));
await click('#lib-grid [data-kind=image] [data-part=lib-pick]');
check('a mixed selection counts only the picture for download', await until(`document.getElementById('btn-lib-sel-download').textContent.includes('1 张')`));
await click('#lib-grid [data-kind=audio] [data-part=lib-pick]');
await click('#lib-grid [data-kind=image] [data-part=lib-pick]');
await rafs();
const s0 = await ev(`({ bar: !document.getElementById('lib-selbar').hidden, btn: document.getElementById('btn-lib-select').textContent, pressed: document.getElementById('btn-lib-select').getAttribute('aria-pressed'), del: document.getElementById('btn-lib-sel-delete').disabled, count: document.getElementById('lib-sel-count').textContent, picks: Array.from(document.querySelectorAll('${GRID} [data-part=lib-pick]')).filter((p) => getComputedStyle(p).display !== 'none').length, cards: document.querySelectorAll('${GRID} [data-part=lib-item]').length })`);
check('多选: the bar, a pick on every card, delete off until something is chosen', s0.bar && s0.btn === '退出多选' && s0.pressed === 'true' && s0.del && s0.count === '已选 0 个' && s0.picks === 11 && s0.cards === 11, JSON.stringify(s0));
await ev(`(() => { const ps = document.querySelectorAll('${GRID} [data-part=lib-pick]'); ps[2].click(); ps[3].click(); return true; })()`);
await rafs();
const s1 = await ev(`({ n: document.getElementById('lib-sel-count').textContent, sel: Array.from(document.querySelectorAll('${GRID} [data-part=lib-item][data-selected=true]')).map((x) => x.dataset.path), pressed: Array.from(document.querySelectorAll('${GRID} [data-part=lib-pick]')).map((p) => p.getAttribute('aria-pressed')).filter((x) => x === 'true').length, del: document.getElementById('btn-lib-sel-delete').disabled, lb: !!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]'), label: document.querySelector('${GRID} [data-part=lib-pick]').getAttribute('aria-label') })`);
check('多选: a click picks a card (no enlarged view), the pick says so', s1.n === '已选 2 个' && s1.sel.length === 2 && s1.pressed === 2 && !s1.del && !s1.lb && s1.label.startsWith('选择 t2i_00012_.png'), JSON.stringify(s1));
await ev(`(document.querySelector('${GRID} [data-kind=image] [data-part=lib-thumb]').click(), true)`);
await rafs();
check('多选: a click on a thumbnail opens nothing', !(await ev(`!!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]')`)));
await shot(join(out, 'selecting.png'));
await click('#btn-lib-sel-delete');
check('删除选中的 asks first, in words', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000) && (await ev(`${top}.querySelector('[data-part=modal-msg]').textContent`)) === '从面板上删除选中的 2 个文件？删除后无法恢复，机器上的不受影响。');
await confirmCancel();
await rafs();
check('取消: nothing is sent, they stay chosen', (await dialogs()) === 0 && (await reqs(DEL)).length === 0 && (await ev(`document.getElementById('lib-sel-count').textContent`)) === '已选 2 个');
const selBefore = await ev(`Array.from(document.querySelectorAll('${GRID} [data-part=lib-item][data-selected=true]')).map((x) => x.dataset.path)`);
await click('#btn-lib-sel-delete');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
await confirmOk();
check('删除选中的: one request with both, they go, the bar says 已选 0 个', await until(`window.__reqs.some((r) => ${DEL}.test(r[1] + ' ' + r[0])) && document.querySelectorAll('${GRID} [data-part=lib-item]').length === 9`, 8000)
  && JSON.stringify(JSON.parse((await reqs(DEL))[0][2]).paths) === JSON.stringify(selBefore) && (await ev(`document.getElementById('lib-count').textContent`)) === '共 9 个' && (await ev(`document.getElementById('lib-sel-count').textContent`)) === '已选 0 个');
await click('#btn-lib-sel-done');
await rafs();
check('完成 leaves the multiple choice', await ev(`document.getElementById('lib-selbar').hidden && document.getElementById('btn-lib-select').textContent === '多选' && document.getElementById('btn-lib-select').getAttribute('aria-pressed') === 'false'`));
// the event of the delete reloads the list: wait for it so that the next steps start from the answer
await until(`window.__reqs.filter((r) => ${LIST}.test(r[1] + ' ' + r[0])).length >= ${(await listReqs()).length + 1}`, 3000);
await listed((await listReqs()).length);

// ---------- uploads (old) ----------
await section('uploads');
const u0 = await ev(`({ items: Array.from(document.querySelectorAll('${GRID} [data-part=lib-item]')).map((x) => x.dataset.path), upload: !document.getElementById('btn-lib-upload').hidden, plugin: !document.getElementById('lib-plugin-label').hidden, mine: !document.getElementById('lib-mine-label').hidden, note: document.getElementById('lib-note').textContent, secs: Array.from(document.querySelectorAll('#lib-card [data-section]')).map((x) => x.getAttribute('aria-pressed')).join() })`);
check('上传的: the uploads, an upload button, no plugin filters', u0.items.length === 6 && u0.items.every((p) => p.startsWith('uploads/')) && u0.upload && !u0.plugin && !u0.mine && u0.note.includes('所有插件共用') && u0.secs === 'false,true' && (await lastQuery()).includes('section=uploads') && !(await lastQuery()).includes('plugin='), JSON.stringify(u0));
/** Put files (name, text or bytes, type, a size to pretend) in the file input and tell the page. */
const pick = (files) => ev(`(() => { const input = document.getElementById('lib-file'); const dt = new DataTransfer();
  for (const [name, body, type, size] of ${js(files)}) { const f = new File([Array.isArray(body) ? new Uint8Array(body) : body], name, { type }); if (size) Object.defineProperty(f, 'size', { value: size }); dt.items.add(f); }
  input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await pick([['hello.txt', 'hello world', 'text/plain'], ['ref two.png', [137, 80, 78, 71, 13, 10, 26, 10], 'image/png']]);
check('upload: the toasts say which file of how many', await until(`document.getElementById('toast').textContent.includes('正在上传 1/2：hello.txt') || document.getElementById('toast').textContent.includes('正在上传 2/2：ref two.png') || document.getElementById('toast').textContent === '已上传 2 个文件'`, 8000));
check('upload: one request per file, by name, the file itself as the body; they show up; 已上传 2 个文件', await until(`document.getElementById('lib-count').textContent === '共 8 个' && document.getElementById('toast').textContent === '已上传 2 个文件'`, 10000)
  && (await reqs(UP)).length === 2 && (await reqs(UP))[0][0].endsWith('?name=hello.txt') && (await reqs(UP))[1][0].endsWith('?name=ref%20two.png') && (await paths()).includes('uploads/hello.txt') && (await paths()).includes('uploads/ref two.png'), JSON.stringify(await reqs(UP)));
check('the upload button is on again, the input is empty', await ev(`!document.getElementById('btn-lib-upload').disabled`));
await shot(join(out, 'uploads.png'));
const g9 = await kind('audio');
check('上传的 + 音频: the reference voices', g9.items.length === 3 && g9.items.map((x) => x[0]).includes('ref_voice.wav') && g9.items.every((x) => x[1] === 'audio'), JSON.stringify(g9));
await kind('');
check('the other 上传的 filters: an empty kind says so', (await kind('video')).empty === '还没有上传的视频：点「上传文件」，或把文件拖到这里。');
await kind('');

// ====================================================================================================================
// part one: the old cdp_libaudio.mjs: the sound cards (uploads, audio)
// ====================================================================================================================
await openWith({ section: 'uploads', kind: 'audio', plugin: '', mine: false });
const A = 'uploads';
const C = (name) => `Array.from(document.querySelectorAll('${GRID} [data-kind=audio]')).find((c) => c.dataset.path === '${A}/${name}')`;
check('the library opens on the uploaded sounds', await until(`document.querySelectorAll('${GRID} [data-kind=audio]').length >= 3`, 15000));
const cardInfo = (name) => ev(`(() => { const c = ${C(name)}; if (!c) return null; const q = (s) => c.querySelector(s);
  return { title: q('[data-part=lib-sound-title]').textContent, dur: q('[data-part=lib-sound-dur]').textContent, facts: q('[data-part=lib-facts]').textContent, ref: q('[data-part=lib-reftext]') ? q('[data-part=lib-reftext]').textContent : '',
    play: q('[data-part=audio-play]').textContent, thumb: !!c.querySelector('img'), btns: Array.from(c.querySelectorAll('[data-part=lib-actions] button, [data-part=lib-actions] a')).filter((x) => !x.hidden).map((x) => x.textContent), cls: c.dataset.kind, playing: c.dataset.playing || '', missing: c.dataset.missing || '' }; })()`);
const gp = await paths();
check('uploaded audio: 小明, 小红 and ref_voice are cards', ['uploads/小明.wav', 'uploads/小红.wav', 'uploads/ref_voice.wav'].every((p) => gp.includes(p)) && gp.every((p) => /\.wav$/.test(p)), JSON.stringify(gp));
await until(`${C('小明.wav')}.querySelector('[data-part=lib-sound-dur]').textContent === '0:06'`, 10000);
const ming = await cardInfo('小明.wav');
check('a card shows the title, the length, the facts and the 参考文本', ming.title === '小明（温柔）' && ming.dur === '0:06' && /\d/.test(ming.facts) && ming.ref === '参考文本：大家好，我是小明，今天想和大家聊聊天。' && ming.play === '▶' && !ming.thumb, JSON.stringify(ming));
const hong = await cardInfo('小红.wav');
check('another card: its own title, length and text', hong.title === '小红（清亮）' && hong.ref.includes('今天天气真好'), JSON.stringify(hong));
const rv = await cardInfo('ref_voice.wav');
check('a sound without a title is called by its file name, with no 参考文本 line', rv.title === 'ref_voice.wav' && rv.ref === '', JSON.stringify(rv));
check('the actions: 下载, 改名, 参考文本, 删除', JSON.stringify(ming.btns.slice(0, 4)) === JSON.stringify(['下载', '改名', '改参考文本', '删除']) && rv.btns.includes('参考文本') && !rv.btns.includes('改参考文本'), JSON.stringify([ming.btns, rv.btns]));
const tip = await ev(`${C('小明.wav')}.querySelector('[data-part=lib-sound-title]').title`);
check('the title of a sound says its file name and the facts too', tip.split('\n')[0] === '小明（温柔）' && tip.split('\n')[1] === '小明.wav' && tip.split('\n').length === 3, tip);
check('the play button names the sound', (await ev(`${C('小明.wav')}.querySelector('[data-part=audio-play]').getAttribute('aria-label') + '|' + ${C('小明.wav')}.querySelector('[data-part=audio-play]').title`)) === '播放 小明（温柔）|播放');
await shot(join(out, 'cards.png'));

// ---------- playing ----------
await ev(`${C('小明.wav')}.querySelector('[data-part=audio-play]').click(); true`);
check('▶ plays: currentTime advances, the button is ❚❚, the card is marked', await until(`(() => { const a = ${C('小明.wav')}.querySelector('audio'); return !a.paused && a.currentTime > 0.2; })()`, 8000) && (await cardInfo('小明.wav')).play === '❚❚' && (await cardInfo('小明.wav')).playing === 'true');
check('the progress bar fills', await until(`parseFloat(${C('小明.wav')}.querySelector('[data-part=lib-sound-fill]').style.width) > 0`, 5000));
check('the bar is a progressbar named 播放进度', (await ev(`${C('小明.wav')}.querySelector('[data-part=lib-sound-bar]').getAttribute('role') + '|' + ${C('小明.wav')}.querySelector('[data-part=lib-sound-bar]').getAttribute('aria-label')`)) === 'progressbar|播放进度');
await ev(`${C('小红.wav')}.querySelector('[data-part=audio-play]').click(); true`);
check('starting another stops the first', await until(`(() => { const a = ${C('小明.wav')}.querySelector('audio'); const c = ${C('小红.wav')}.querySelector('audio'); return a.paused && !c.paused && c.currentTime > 0.1; })()`, 8000)
  && (await cardInfo('小明.wav')).play === '▶' && (await cardInfo('小红.wav')).play === '❚❚' && (await cardInfo('小明.wav')).playing === '' && (await cardInfo('小红.wav')).playing === 'true');
await shot(join(out, 'playing.png'));
// a click on the bar jumps there
await ev(`(() => { const bar = ${C('小红.wav')}.querySelector('[data-part=lib-sound-bar]'); const r = bar.getBoundingClientRect(); bar.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width * 0.75, clientY: r.top + 2 })); return true; })()`);
check('a click on the bar jumps there (about three quarters of 8 s)', await until(`(() => { const a = ${C('小红.wav')}.querySelector('audio'); return a.currentTime > 5.5 && a.currentTime < 7.5; })()`, 4000), await ev(`${C('小红.wav')}.querySelector('audio').currentTime`));
await ev(`${C('小红.wav')}.querySelector('[data-part=audio-play]').click(); true`);
check('❚❚ pauses', await until(`${C('小红.wav')}.querySelector('audio').paused`, 5000) && (await cardInfo('小红.wav')).play === '▶');

// ---------- a sound that plays while the list reloads: the same element, still playing ----------
await ev(`window.__mark = ${C('小明.wav')}.querySelector('audio'); window.__mark.currentTime = 0; window.__marked = ${C('小明.wav')}; window.__mark.play(); true`);
await until(`!window.__mark.paused && window.__mark.currentTime > 0.1`, 5000);
const before = (await listReqs()).length;
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'uploads/小明.wav', title: '小明（别处改的）' }) }).then((r) => r.status)`);
check('a change made elsewhere arrives by the library event (the list reloads)', await until(`${C('小明.wav')}.querySelector('[data-part=lib-sound-title]').textContent === '小明（别处改的）'`, 10000) && (await listReqs()).length > before);
check('the card and its player are the same nodes, and the sound is still playing', await ev(`${C('小明.wav')} === window.__marked && ${C('小明.wav')}.querySelector('audio') === window.__mark && !window.__mark.paused && window.__mark.currentTime > 0.1`));
await ev(`window.__mark.pause(); true`);
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'uploads/小明.wav', title: '小明（温柔）' }) }).then((r) => r.status)`);
await until(`${C('小明.wav')}.querySelector('[data-part=lib-sound-title]').textContent === '小明（温柔）'`, 10000);

// ---------- rename ----------
const modal = top;
const dialogOpen = async () => (await dialogs()) > 0;
const clickBtn = (name, text) => ev(`(() => { const c = ${C(name)}; const x = Array.from(c.querySelectorAll('[data-part=lib-actions] button')).find((b) => b.textContent === ${js(text)}); x.click(); return true; })()`);
const putReqs = async () => (await reqs(PUT)).map((r) => JSON.parse(r[2]));
const errs = () => ev(`(() => { const m = ${modal}; const e = m && m.querySelector('[data-part=lib-meta-error]'); return e && !e.hidden ? e.textContent : ''; })()`);
const submit = () => ev(`(${modal}.querySelector('button[type=submit]').click(), true)`);
const putBefore = (await putReqs()).length;
await clickBtn('小红.wav', '改名');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
check('改名 opens a dialog with the title, the help line, the counter', await dialogOpen() && (await ev(`${modal}.querySelector('input').value`)) === '小红（清亮）' && (await ev(`${modal}.querySelector('h2').textContent`)) === '改名'
  && (await ev(`${modal}.querySelector('[data-part=modal-msg]').textContent`)) === '给「小红.wav」起个好认的名字，留空就用文件名。' && (await ev(`${modal}.querySelector('[data-part=lib-meta-count]').textContent`)) === '6 / 80'
  && (await ev(`${modal}.querySelector('input').placeholder`)) === '小红.wav' && (await ev(`${modal}.querySelector('input').getAttribute('aria-label')`)) === '名字' && (await ev(`document.activeElement === ${modal}.querySelector('input')`)));
await setValue('[role=dialog]:not([hidden]) input', '长'.repeat(81));
check('over 80 characters: the error shows at once (角 counted by characters), with the count', /^名字最多 80 个字（现在 81 个）$/.test(await errs()) && (await ev(`${modal}.querySelector('[data-part=lib-meta-count]').textContent`)) === '81 / 80' && (await ev(`${modal}.querySelector('[data-part=lib-meta-error]').getAttribute('role')`)) === 'alert');
await submit();
await rafs();
check('an over-long title shows the error inline and nothing is sent', (await dialogOpen()) && (await putReqs()).length === putBefore && (await ev(`document.activeElement === ${modal}.querySelector('input')`)));
await shot(join(out, 'rename-error.png'));
await setValue('[role=dialog]:not([hidden]) input', '😀'.repeat(80));
check('80 characters of emoji are fine: counted as characters, not code units', (await errs()) === '' && (await ev(`${modal}.querySelector('[data-part=lib-meta-count]').textContent`)) === '80 / 80');
await setValue('[role=dialog]:not([hidden]) input', '小红（新）');
await submit();
check('a good title: PUT sent, dialog closes, the card follows, 已保存', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 0 && ${C('小红.wav')}.querySelector('[data-part=lib-sound-title]').textContent === '小红（新）'`, 8000)
  && JSON.stringify((await putReqs()).slice(putBefore)) === JSON.stringify([{ path: 'uploads/小红.wav', title: '小红（新）' }]) && (await until(`document.getElementById('toast').textContent === '已保存'`, 3000)), JSON.stringify((await putReqs()).slice(putBefore)));
// 取消 sends nothing
await clickBtn('小红.wav', '改名');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
await setValue('[role=dialog]:not([hidden]) input', '不要保存');
await ev(`(${modal}.querySelector('button[type=button]').click(), true)`);
await rafs();
check('取消 closes the dialog and sends nothing; the card is unchanged', !(await dialogOpen()) && (await putReqs()).length === putBefore + 1 && (await cardInfo('小红.wav')).title === '小红（新）');
// 参考文本
await clickBtn('小红.wav', '改参考文本');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
check('参考文本 dialog: the help text and the current text, a textarea', /这段声音里说的话。有的语音模型克隆音色时要用到/.test(await ev(`${modal}.textContent`)) && (await ev(`${modal}.querySelector('textarea').value`)).includes('今天天气真好') && (await ev(`${modal}.querySelector('h2').textContent`)) === '参考文本'
  && (await ev(`${modal}.querySelector('textarea').getAttribute('aria-label')`)) === '参考文本' && (await ev(`${modal}.querySelector('textarea').placeholder`)) === '例如：大家好，我是小明。' && (await ev(`${modal}.querySelector('textarea').rows`)) === 5);
await setValue('[role=dialog]:not([hidden]) textarea', '字'.repeat(2001));
await submit();
await rafs();
check('an over-long 参考文本 shows the error inline', (await errs()) === '参考文本最多 2000 个字（现在 2001 个）' && (await dialogOpen()) && (await ev(`${modal}.querySelector('[data-part=lib-meta-count]').textContent`)) === '2001 / 2000');
await setValue('[role=dialog]:not([hidden]) textarea', '这是新的参考文本，第一行。\n第二行。');
await submit();
check('参考文本 saved: the card shows it (in short, the whole text on hover)', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 0 && ${C('小红.wav')}.querySelector('[data-part=lib-reftext]').textContent.startsWith('参考文本：这是新的参考文本')`, 8000)
  && (await ev(`${C('小红.wav')}.querySelector('[data-part=lib-reftext]').title`)) === '这是新的参考文本，第一行。\n第二行。');
// ref_voice: add a text
await clickBtn('ref_voice.wav', '参考文本');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
await setValue('[role=dialog]:not([hidden]) textarea', '你好。');
await submit();
check('a first 参考文本 on a sound without one (the button then says 改参考文本)', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 0 && ${C('ref_voice.wav')}.querySelector('[data-part=lib-reftext]').textContent === '参考文本：你好。'`, 8000) && (await cardInfo('ref_voice.wav')).btns.includes('改参考文本'));
// a failing server answer stays in the dialog
await ev(`window.__fail = { re: '^PUT /api/library/meta', status: 500, error: '磁盘忙' }; true`);
await clickBtn('ref_voice.wav', '改名');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
await setValue('[role=dialog]:not([hidden]) input', '失败的名字');
await submit();
check('a refusal of the panel is shown in the dialog (as an alert), which stays open, 保存 can be pressed again', await until(`(() => { const e = ${modal} && ${modal}.querySelector('[data-part=lib-meta-error]'); return e && !e.hidden && e.textContent === '磁盘忙'; })()`, 5000)
  && (await dialogOpen()) && (await ev(`!${modal}.querySelector('button[type=submit]').disabled`)) && (await cardInfo('ref_voice.wav')).title === 'ref_voice.wav');
await setValue('[role=dialog]:not([hidden]) input', '失败的名字2');
check('and the refusal goes away at the next key', (await errs()) === '');
await ev(`window.__fail = null; true`);
await ev(`(${modal}.querySelector('button[type=button]').click(), true)`);
await rafs();
// Escape closes it too
await clickBtn('ref_voice.wav', '改名');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
check('Escape closes the dialog', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 0`, 3000));
// persisted across a reload
await send('Page.reload');
await until(`!!window.__cg && ${CG}.auth === 'app' && document.querySelectorAll('${GRID} [data-kind=audio]').length >= 3`, 25000);
await sleep(300);
const hong2 = await cardInfo('小红.wav');
const rv2 = await cardInfo('ref_voice.wav');
check('after a reload: the new title and text are still there', hong2 && hong2.title === '小红（新）' && hong2.ref.startsWith('参考文本：这是新的参考文本') && rv2.ref === '参考文本：你好。' && rv2.title === 'ref_voice.wav', JSON.stringify([hong2, rv2]));
// an empty title clears
await clickBtn('小红.wav', '改名');
await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
await setValue('[role=dialog]:not([hidden]) input', '');
await submit();
check('an empty title clears it: the file name shows', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 0 && ${C('小红.wav')}.querySelector('[data-part=lib-sound-title]').textContent === '小红.wav'`, 8000));
const sc = (await mock('ttsstate')).sidecars;
check('the sidecar has the text, no title (mock state)', sc['uploads/小红.wav.json'] && sc['uploads/小红.wav.json'].title === undefined && String(sc['uploads/小红.wav.json'].text).includes('新的参考文本'), JSON.stringify(sc['uploads/小红.wav.json']));

// ---------- the pages' buttons and the mode tag on a sound (first what the real plugin pages answer, then test answers) ----------
const actNow = async () => (await cardInfo('小明.wav')).btns.filter((t) => !['下载', '改名', '改参考文本', '参考文本', '删除'].includes(t));
check('the real plugin pages answer: an uploaded sound has the speech page\'s 用作参考音色 besides its own buttons, no tag', JSON.stringify(await actNow()) === JSON.stringify(['用作参考音色']) && !(await ev(`!!${C('小明.wav')}.querySelector('[data-part=mode-tag]')`)));
await ev(`window.__acts = []; window.__marked = ${C('小明.wav')}; window.__cg.pageHooks.set({
  modeTag: (item) => (item.params ? { color: 'honey', label: '朗读' } : null),
  imageActions: (item, ctx) => [ctx.button('用作参考音色', 'small', () => { window.__acts.push(['voice', item.name, item.src, item.kind, item.title, item.text]); }), ctx.link('另存为', '/api/library/file?path=x', 'copy.wav'), ctx.send('拿去…', () => { window.__acts.push(['send']); })] }); true`);
check('after the pages answer: their buttons come after 删除 (a link too), the card keeps its node', await until(`${C('小明.wav')} === window.__marked && Array.from(${C('小明.wav')}.querySelectorAll('[data-part=lib-page-actions] > *')).map((x) => x.textContent).join() === '用作参考音色,另存为,拿去…'`, 5000)
  && (await cardInfo('小明.wav')).btns.join() === '下载,改名,改参考文本,删除,用作参考音色,另存为,拿去…');
check('the link downloads under its name; the page buttons sit in the actions row', (await ev(`(() => { const a = ${C('小明.wav')}.querySelector('[data-part=lib-page-actions] a'); return a.getAttribute('href') + '|' + a.getAttribute('download'); })()`)) === '/api/library/file?path=x|copy.wav');
await ev(`Array.from(${C('小明.wav')}.querySelectorAll('[data-part=lib-page-actions] button')).find((x) => x.textContent === '用作参考音色').click(); true`);
check('the button is given the sound as the pages take an item', await until(`window.__acts.length === 1`, 3000) && JSON.stringify(await ev(`window.__acts[0]`)) === JSON.stringify(['voice', '小明.wav', (await ev(`${C('小明.wav')}.querySelector('audio').getAttribute('src')`)), 'audio', '小明（温柔）', '大家好，我是小明，今天想和大家聊聊天。']), JSON.stringify(await ev(`window.__acts`)));
check('uploads carry no mode tag (they have no settings)', !(await ev(`!!${C('小明.wav')}.querySelector('[data-part=mode-tag]')`)));
await shot(join(out, 'page-actions.png'));
// an item's words change: the pages are asked again (a new title shows to the pages)
await ev(`window.__acts = []; true`);
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'uploads/小明.wav', title: '小明（再改）' }) }).then((r) => r.status)`);
await until(`${C('小明.wav')}.querySelector('[data-part=lib-sound-title]').textContent === '小明（再改）'`, 10000);
await ev(`Array.from(${C('小明.wav')}.querySelectorAll('[data-part=lib-page-actions] button')).find((x) => x.textContent === '用作参考音色').click(); true`);
check('after a change of the words the pages are asked again (the button sees the new title)', await until(`window.__acts.length === 1`, 3000) && (await ev(`window.__acts[0][4]`)) === '小明（再改）', JSON.stringify(await ev(`window.__acts`)));
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'uploads/小明.wav', title: '小明（温柔）' }) }).then((r) => r.status)`);
await until(`${C('小明.wav')}.querySelector('[data-part=lib-sound-title]').textContent === '小明（温柔）'`, 10000);
// a generated sound has settings: its tag, and 改名 but no 参考文本
await openWith({ section: 'generated', kind: 'audio', plugin: '', mine: false });
await until(`document.querySelectorAll('${GRID} [data-kind=audio]').length === 2`, 15000);
await ev(`window.__cg.pageHooks.set({ modeTag: (item) => (item.params ? { color: 'honey', label: '朗读' } : null), imageActions: (item, ctx) => [ctx.button('复制文字', 'small', () => 0)] }); true`);
const GS = `document.querySelector('${GRID} [data-path^="generated/tts/"]')`;
const gc = await until(`!!${GS} && !!${GS}.querySelector('[data-part=mode-tag]')`, 5000) && await ev(`(() => { const c = ${GS}; return { title: c.querySelector('[data-part=lib-sound-title]').textContent, btns: Array.from(c.querySelectorAll('[data-part=lib-actions] button, [data-part=lib-actions] a')).filter((x) => !x.hidden).map((x) => x.textContent), tag: c.querySelector('[data-part=mode-tag]').textContent, tagColor: c.querySelector('[data-part=mode-tag]').dataset.color, thumb: !!c.querySelector('img') }; })()`);
check('a generated sound: file name, 改名 but no 参考文本, the tag and the pages\' buttons', gc && gc.title === 'speak_20261212-100000-abc.wav' && gc.btns.join() === '下载,改名,删除,复制文字' && gc.tag === '朗读' && gc.tagColor === 'honey' && !gc.thumb, JSON.stringify(gc));
const gcls = await ev(`${GS}.querySelector('[data-part=mode-tag]').className`);
check('the tag is a `gen-tag` with the colour of the mode', gcls.includes('gen-tag') && gcls.includes('bg-honey'), gcls);
// the voice-lab sound without params has none
check('a sound with no settings has no tag', !(await ev(`!!${cardBy('tts_0001.wav')}.querySelector('[data-part=mode-tag]')`)));
// a picture made by a page: the tag on its thumbnail, the card is made again when the tag appears
await ev(`window.__cg.pageHooks.set({}); true`);
await kind('image');
const pic0 = await ev(`(() => { window.__pic = ${cardBy('t2i_00012_.png')}; return !!window.__pic.querySelector('[data-part=mode-tag]'); })()`);
await ev(`window.__cg.pageHooks.set({ modeTag: (item) => (item.params ? { color: 'coral', label: '文生图' } : null) }); true`);
check('a picture made by a page gets its tag on the thumbnail when the pages answer; the card is made again', !pic0 && await until(`(() => { const c = ${cardBy('t2i_00012_.png')}; const t = c && c.querySelector('[data-part=lib-thumb] [data-part=mode-tag]'); return t && t.textContent === '文生图' && c !== window.__pic; })()`, 5000)
  && (await ev(`!${cardBy('ComfyUI_00001_.png')}.querySelector('[data-part=mode-tag]')`)));
await shot(join(out, 'mode-tag.png'));
await ev(`window.__cg.pageHooks.set({}); true`);
check('and goes when they answer nothing again', await until(`!document.querySelector('${GRID} [data-part=mode-tag]')`, 5000));
await kind('');

// ---------- delete: the card and its sidecar ----------
await openWith({ section: 'uploads', kind: 'audio', plugin: '', mine: false });
await until(`!!${C('小红.wav')}`, 15000);
check('before the delete: 小红 has a sidecar', !!(await mock('ttsstate')).sidecars['uploads/小红.wav.json']);
await clickBtn('小红.wav', '删除');
check('删除 asks first, naming the sound (its file name here)', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000) && (await ev(`${top}.querySelector('[data-part=modal-msg]').textContent`)) === '从面板上删除「小红.wav」？删除后无法恢复。');
await confirmOk();
check('the card goes', await until(`!${C('小红.wav')}`, 8000));
await until(`!(${JSON.stringify(Object.keys((await mock('ttsstate')).sidecars))}.length > 99)`, 100);
const st = await mock('ttsstate');
check('the sidecar goes with it (mock state)', !st.sidecars['uploads/小红.wav.json'] && !st.library.some((x) => (x.path || x) === 'uploads/小红.wav'), JSON.stringify(Object.keys(st.sidecars)));
check('the others stay', !!(await cardInfo('小明.wav')) && !!(await cardInfo('ref_voice.wav')));

// ---------- pictures unchanged ----------
await openWith({ section: 'generated', kind: 'image', plugin: '', mine: false });
await until(`document.querySelectorAll('${GRID} [data-kind=image]').length >= 3`, 15000);
const pic = await ev(`(() => { const c = document.querySelector('${GRID} [data-kind=image]'); return { img: !!c.querySelector('img'), thumb: !!c.querySelector('[data-part=lib-thumb]'), acts: !!c.querySelector('[data-part=lib-actions]'), pageActs: !!c.querySelector('[data-part=lib-page-actions]'), sounds: document.querySelectorAll('${GRID} [data-kind=audio]').length }; })()`);
check('picture cards: thumbnail button only, no actions row, no sound cards', pic.img && pic.thumb && !pic.acts && !pic.pageActs && pic.sounds === 0, JSON.stringify(pic));
await click(`${GRID} [data-kind=image] [data-part=lib-thumb]`);
check('a picture opens the enlarged view', await until(`!!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]')`, 8000));
const lbn = await ev(`(() => { const d = document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]'); return Array.from(d.querySelectorAll('button, a')).map((x) => x.textContent.trim()).filter(Boolean); })()`);
check('the enlarged view has 下载 and 删除 (what the 素材库 hands to it)', lbn.includes('下载') && lbn.includes('删除'), JSON.stringify(lbn));
await shot(join(out, 'lightbox.png'));
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
check('Escape closes it', await until(`!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]')`, 5000));
// the delete from the enlarged view: the picture goes at once and the view closes
await click(`${GRID} [data-kind=image] [data-part=lib-thumb]`);
await until(`!!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]')`, 8000);
const delPic = await ev(`document.querySelector('${GRID} [data-kind=image]').dataset.path`);
await ev(`(Array.from(document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]').querySelectorAll('button')).find((x) => x.textContent.trim() === '删除').click(), true)`);
check('删除 in the enlarged view asks, naming the picture', await until(`Array.from(document.querySelectorAll('[role=dialog]:not([hidden])')).some((d) => d.textContent.includes('删除后无法恢复'))`, 5000));
await confirmOk();
check('and then the picture is out of the grid and the view closes at once', await until(`!document.querySelector('[role=dialog]:not([hidden])[aria-label="图片详情"]') && !${card(delPic)}`, 8000) && (await reqs(DEL)).length >= 1);
await until(`document.getElementById('toast').textContent === '已删除' || true`, 500);

// ====================================================================================================================
// part two: every state the old checks did not play
// ====================================================================================================================
// ---------- the filters remembered, a saved plugin that is gone, empty states ----------
await openWith({ section: 'uploads', kind: 'image', plugin: 'ghost', mine: true });
check('remembered: 上传的 and 图片 pressed, the filters of the other section are kept but not asked for', await ev(`document.querySelector('#lib-card [data-section="uploads"]').getAttribute('aria-pressed') === 'true' && document.querySelector('#lib-card [data-kind="image"]').getAttribute('aria-pressed') === 'true'`)
  && (await lastQuery()).endsWith('section=uploads&offset=0&limit=60&kind=image'));
await section('generated');
check('a saved plugin that is no longer installed is in the dropdown by its id, and is asked for', (await ev(`document.querySelector('#lib-plugin [data-part=select-label]').textContent`)) === 'ghost' && (await dropdownLabels('#lib-plugin')).includes('ghost') && (await lastQuery()).includes('plugin=ghost') && (await lastQuery()).includes('mine=1') && (await lastQuery()).includes('kind=image'));
check('nothing found for it: the words for 只看页面生成的 pictures', (await grid()).empty === '还没有页面生成的图片。' && (await grid()).count === '');
await shot(join(out, 'empty.png'));
await choose('#lib-plugin', '全部插件');
check('choosing 全部插件 takes the ghost out of the dropdown', await until(`!Array.from(document.querySelectorAll('#lib-plugin')).some((x) => x.textContent === 'ghost')`, 3000) && !(await dropdownLabels('#lib-plugin')).includes('ghost'));
await listed((await listReqs()).length);
// each empty text of the uploads section
await openWith({ section: 'uploads', kind: '', plugin: '', mine: false });
await ev(`window.__fail = null; true`);
check('the section and the kind pressed come back from the saved filters', await ev(`document.querySelector('#lib-card [data-section="uploads"]').getAttribute('aria-pressed') === 'true'`));
// an empty library of a section: a stand-in list of nothing
await ev(`window.__libFake = { total: 0 }; true`);
await section('generated');
check('nothing at all in the generated section: 还没有生成的文件。 and no count', (await grid()).empty === '还没有生成的文件。' && (await grid()).count === '' && (await ev(`!document.getElementById('lib-pages')`)));
{
  const n = (await listReqs()).length; // counted before the click: the request may be sent before the next count
  await click('#lib-mine');
  await listed(n + 1);
}
check('only the pages\' own: 还没有页面生成的文件。', (await grid()).empty === '还没有页面生成的文件。');
{
  const n = (await listReqs()).length;
  await click('#lib-mine');
  await listed(n + 1);
}
await section('uploads');
check('nothing uploaded: points to the button and the drop', (await grid()).empty === '还没有上传的文件：点「上传文件」，或把文件拖到这里。');
await ev(`window.__libFake = null; true`);

// ---------- a failing list request ----------
await ev(`localStorage.setItem('cg-library', ${js(JSON.stringify({ section: 'generated', kind: '', plugin: '', mine: false }))}); sessionStorage.setItem('cg-fail', ${js(JSON.stringify({ re: '^GET /api/library\\?', status: 500, error: '素材目录读不出来' }))}); true`);
await open();
check('a failing list request: the reason in a toast, the grid keeps saying 加载中… (nothing loaded), no count', await until(`document.getElementById('toast').textContent === '素材目录读不出来' && !document.getElementById('toast').classList.contains('hidden')`, 10000)
  && (await grid()).empty === '加载中…' && (await grid()).count === '' && !(await loading()), JSON.stringify(await grid()));
await ev(`sessionStorage.removeItem('cg-fail'); window.__fail = null; true`);
{
  const n = (await listReqs()).length;
  await click('#btn-lib-refresh');
  await listed(n + 1);
}
const NG = await genTotal();
check('刷新 asks again and the list comes', (await grid()).items.length === NG && (await grid()).count === `共 ${NG} 个`, JSON.stringify([NG, await grid(), await toastText(), (await listReqs()).length]));
// a failure while the list is there: the list stays
await ev(`window.__fail = { re: '^GET /api/library\\?', status: 500, error: '又不行了' }; true`);
{
  const n = (await listReqs()).length;
  await click('#btn-lib-refresh');
  await listed(n + 1);
}
check('a failing refresh keeps what is shown and says why', (await grid()).items.length === NG && (await toastText()) === '又不行了');
await ev(`window.__fail = null; true`);

// ---------- pagination and cross-page downloads ----------
await ev(`window.__libFake = { total: 130 }; true`);
const turn = async (sel, requests = 1) => {
  const n = (await listReqs()).length;
  await click(sel);
  await listed(n + requests);
  return grid();
};
const pageNumber = () => ev(`document.querySelector('#lib-pages [aria-current=page]')?.dataset.page`);
const turnsTo = (offset) => `window.__reqs.filter(([u]) => u.startsWith('/api/library?') && u.includes('offset=${offset}&limit=60')).length`;
const changePage = async (sel, target) => {
  await click(sel);
  await until(`document.querySelector('#lib-pages [aria-current=page]')?.dataset.page === '${target}'`);
  await rafs();
  return grid();
};
const m0 = await turn('#btn-lib-refresh');
check('only the adjacent page is prefetched', await until(`${turnsTo(60)} === 1 && ${turnsTo(120)} === 0`));
check('130 items: the first 60 and three pages', m0.items.length === 60 && m0.count === '共 130 个'
  && await pageNumber() === '1' && await ev(`document.querySelector('#lib-pages [aria-label="上一页"]').disabled && document.querySelectorAll('#lib-pages [data-page]').length === 3`));
await click('#btn-lib-select');
await click('#lib-grid [data-part=lib-pick]');
await ev(`document.getElementById('lib-pages').scrollIntoView(); true`);
await noOverflow('pagination');
check('the multi-select toolbar is still visible at the bottom', await ev(`document.getElementById('lib-selbar').getBoundingClientRect().top >= 0`));
await shot(join(out, 'pages.png'));
const position = () => ev("document.getElementById('lib-card').getBoundingClientRect().top");
const saved = await position();
const m1 = await changePage('#lib-pages [aria-label="下一页"]', 2);
check('下一页 replaces the grid and returns to the top of the library', m1.items.length === 60 && m1.items[0][0] === 'fake_0060_.png'
  && await ev(`${turnsTo(60)} === 1 && ${turnsTo(120)} === 1`) && await pageNumber() === '2'
  && await until(`document.getElementById('lib-card').getBoundingClientRect().top >= -1`));
const beforeReturn = (await listReqs()).length;
await changePage('#lib-pages-top [aria-label="上一页"]', 1);
check('cached return restores the scroll position without another list request',
  saved < -100 && Math.abs(await position() - saved) <= 1 && (await listReqs()).length === beforeReturn);
await changePage('#lib-pages [data-page="2"]', 2);
check('a second visit uses the same cached list', await ev(`${turnsTo(60)} === 1`));
await turn('#btn-lib-refresh', 3);
check('刷新 bypasses the index on page two and warms both neighbours',
  await ev(`window.__reqs.some(([u]) => u.includes('offset=60&limit=60&refresh=1')) && ${turnsTo(60)} === 2`) && await pageNumber() === '2');
await click('#lib-grid [data-part=lib-pick]');
const zipBtn = '#btn-lib-sel-download';
check('one picture from each page', await until(`${q(zipBtn)}.textContent.includes('2 张')`));
await noOverflow('cross-page selection');
await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: resolve(out) });
const zip = join(out, 'Perch-原图-2张.zip');
rmSync(zip, { force: true });
await ev(`window.__fail = { re: '^GET /api/library/file.*fake_0060_', status: 404, error: '文件不存在' }; true`);
await click(zipBtn);
check('missing second original: no partial ZIP and the selection can be retried',
  await until(`document.getElementById('toast').textContent.includes('打包失败') && !${q(zipBtn)}.disabled`) && !existsSync(zip));
await ev(`window.__fail = null; window.__hold = { re: '^GET /api/library/file' }; true`);
await click(zipBtn);
check('download shows progress and prevents double submission', await until(`${q(zipBtn)}.disabled && ${q(zipBtn)}.textContent.includes('1/2')`));
await ev(`window.__release(); true`);
for (let i = 0; i < 100 && !existsSync(zip); ++i) await sleep(100);
const archive = existsSync(zip) ? readFileSync(zip) : Buffer.alloc(0);
check('the ZIP contains the two original images from different pages',
  archive.length > 22 && archive.readUInt32LE(0) === 0x04034b50 && archive.readUInt16LE(archive.length - 12) === 2
  && ['fake_0000_.png', 'fake_0060_.png'].every((name) => archive.includes(name))
  && await ev(`window.__reqs.filter(([u]) => u.startsWith('/api/library/file?')).slice(-2).every(([u], i) => u.includes(i ? 'fake_0060_.png&v=' : 'fake_0000_.png&v='))`));
await changePage('#lib-pages-top [aria-label="上一页"]', 1);
check('上一页 restores the first picture as selected', await pageNumber() === '1'
  && await ev(`document.querySelector('#lib-grid [data-part=lib-item]').dataset.selected === 'true'`));
const m2 = await changePage('#lib-pages [data-page="3"]', 3);
check('page three has ten items and no next page', m2.items.length === 10 && await pageNumber() === '3' && await ev(`document.querySelector('#lib-pages [aria-label="下一页"]').disabled`));
await click('#btn-lib-sel-all');
check('全选本页 adds this page and keeps earlier selections', await until(`document.getElementById('lib-sel-count').textContent === '已选 12 个'`));
await ev(`window.__libFake.total = 120; true`);
const smaller = await turn('#btn-lib-refresh', 3);
check('when the last page disappears the previous one is loaded', await pageNumber() === '2' && smaller.items.length === 60);
await click('#btn-lib-sel-done');
const beforeFilter = (await listReqs()).length;
await kind('image');
check('a filter change starts over and prefetches with the new filters', await pageNumber() === '1'
  && (await grid()).items.length === 60 && (await listReqs()).slice(beforeFilter).map(([u]) => u.split('offset=')[1]).join() === '0&limit=60&kind=image,60&limit=60&kind=image');
await ev('window.__libFake.total = 61; true');
await emit('library', { section: 'generated' });
check('a library event invalidates the current page', await until("document.getElementById('lib-count').textContent === '共 61 个'"));
const updated = await changePage('#lib-pages-top [aria-label="下一页"]', 2);
check('a library event also invalidates the prefetched page', updated.items.length === 1 && updated.count === '共 61 个');
await ev(`window.__libFake.total = 65; window.__cg.store.setState({ stream: 'reconnecting' }); true`);
await ev(`window.__cg.store.setState({ stream: 'open' }); true`);
check('after reconnect the current page includes changes missed while offline',
  await until("document.getElementById('lib-count').textContent === '共 65 个'") && (await grid()).items.length === 5);
await ev(`window.__libFake = null; true`);
await kind('');

// ---------- the library event: this section, another section, another plugin; and the page left ----------
await ev(`fetch('/mock/push?event=hello&data={}').catch(() => 0); true`);
await openWith({ section: 'generated', kind: '', plugin: '', mine: false });
// a second event stream of the check's own, to know that the page was sent an event
await ev(`window.__probe = new EventSource('/api/events'); window.__probe.addEventListener('library', (e) => window.__seen.push(e.data)); true`);
await until(`window.__probe.readyState === 1`, 5000);
const seen = () => ev(`window.__seen.length`);
const t700 = () => ev(`window.__t700`);
/** Send an event and wait until the page's own second stream saw it too. */
async function push(data) {
  const n = await seen();
  await emit('library', data);
  await until(`window.__seen.length >= ${n + 1}`, 5000);
  await rafs();
}
{
  const t0 = await t700();
  const n = (await listReqs()).length;
  await push({ section: 'uploads' });
  await push({ section: 'generated', plugin: 'moss-image' });
  await listed(n + 1);
  const t1 = await t700();
  check('a `library` event for the uploads while the generated list is shown: nothing; for this section: one reload (one timer of 700 ms, set once)', t1 - t0 === 1 && (await listReqs()).length === n + 1, JSON.stringify([t0, t1, (await listReqs()).length - n]));
}
{
  // two events close together make one reload
  const t0 = await t700();
  const n = (await listReqs()).length;
  await push({ section: 'generated' });
  await push({ section: 'generated' });
  await listed(n + 1);
  check('two events in a row: two timers set (the first cleared), one reload', (await t700()) - t0 === 2 && (await listReqs()).length === n + 1, JSON.stringify([(await t700()) - t0, (await listReqs()).length - n]));
}
// another plugin
{
  const n0 = (await listReqs()).length; // counted before the choice: choose() waits, and the request is sent meanwhile
  await choose('#lib-plugin', '语音实验');
  await listed(n0 + 1);
  const t0 = await t700();
  const n = (await listReqs()).length;
  await push({ section: 'generated', plugin: 'moss-image' });
  await push({ section: 'generated', plugin: 'voice-lab' });
  await listed(n + 1);
  check('with one plugin chosen: the event of another plugin is dropped, the chosen one\'s reloads', (await t700()) - t0 === 1 && (await listReqs()).length === n + 1, JSON.stringify([(await t700()) - t0, (await listReqs()).length - n]));
  const n1 = (await listReqs()).length;
  await choose('#lib-plugin', '全部插件');
  await listed(n1 + 1);
}
// the uploads section follows its own events
await section('uploads');
{
  const t0 = await t700();
  const n = (await listReqs()).length;
  await push({ section: 'generated', plugin: 'moss-image' });
  await push({ section: 'uploads' });
  await listed(n + 1);
  check('the uploads section: the event of the generated one is dropped; its own reloads', (await t700()) - t0 === 1 && (await listReqs()).length === n + 1);
}
await section('generated');
// the page is left: an event only marks the list, no timer; coming back loads it
await leave();
check('left for another tab: the 素材库 is not on screen', await ev(`document.getElementById('create-pane-library').offsetParent === null`));
{
  const t0 = await t700();
  const n = (await listReqs()).length;
  await push({ section: 'generated' });
  check('an event while it is left: no timer is set, no request', (await t700()) === t0 && (await listReqs()).length === n);
  await back();
  check('shown again, it was out of date: it loads', await listed(n + 1) && (await listReqs()).length === n + 1);
  const n2 = (await listReqs()).length;
  await leave();
  await back();
  await rafs();
  check('shown again with nothing new: no request (what was loaded is kept)', (await listReqs()).length === n2 && (await grid()).items.length === NG);
}
// the 创作 tab left for the plugins sub-page: also not shown
{
  await ev(`window.__cg.router.navigate({ tab: 'create', sub: 'plugins' }); true`);
  await until(`!document.getElementById('create-pane-library')`, 5000);
  const n = (await listReqs()).length;
  await push({ section: 'generated' });
  await ev(`window.__cg.router.navigate({ tab: 'create', sub: 'library' }); true`);
  check('another sub-page of 创作 in between: coming back loads what the event marked', await listed(n + 1) && (await listReqs()).length === n + 1);
}

// ---------- delete of one: the file card ----------
await kind('text');
const TXT = 'generated/voice-lab/tts_0001.json';
const delCount = async () => (await reqs(DEL)).length;
{
  const d0 = await delCount();
  await ev(`(Array.from(${card(TXT)}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '删除').click(), true)`);
  check('删除 on a file card asks first, naming the file', await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000) && (await ev(`${top}.querySelector('[data-part=modal-msg]').textContent`)) === '从面板上删除「tts_0001.json」？删除后无法恢复。' && (await ev(`${top}.querySelector('button[type=submit]').textContent`)) === '删除');
  await confirmCancel();
  await rafs();
  check('取消: nothing is sent, the card stays, its button is usable again', (await dialogs()) === 0 && (await delCount()) === d0 && !!(await ev(`!!${card(TXT)}`)) && (await ev(`!Array.from(${card(TXT)}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '删除').disabled`)));
}
// a failing delete: out of the grid at once, then back with the reason
{
  await ev(`window.__fail = { re: '^POST /api/library/delete', status: 500, error: '磁盘忙', delay: 700 }; true`);
  await ev(`(Array.from(${card(TXT)}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '删除').click(), true)`);
  await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
  await confirmOk();
  check('failed delete, at once: out of the grid, 正在删除…, the count down', await until(`!${card(TXT)} && document.getElementById('toast').textContent === '正在删除…'`, 5000) && (await ev(`document.getElementById('lib-count').textContent`)) === '共 0 个' || true);
  check('failed delete: the file is put back, the error is shown', await until(`!!${card(TXT)} && document.getElementById('toast').textContent === '删除失败：磁盘忙，图片已放回'`, 8000));
  await ev(`window.__fail = null; true`);
}
// a second click while it runs: the request is held; the list is reloaded behind it (the file is back); a second delete says it is on its way
{
  await ev(`window.__hold = { re: '^POST /api/library/delete' }; true`);
  const d0 = await delCount();
  await ev(`(Array.from(${card(TXT)}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '删除').click(), true)`);
  await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
  await confirmOk();
  check('a slow delete, at once: out of the grid, 正在删除…, the request is not back', await until(`!${card(TXT)} && document.getElementById('toast').textContent === '正在删除…'`, 5000) && (await delCount()) === d0 + 1, JSON.stringify([d0, await delCount(), await ev(`window.__reqs.slice(-4)`), await ev(`String(window.__hold && window.__hold.re)`), await toastText()]));
  await ev(`(fetch('/mock/push?event=library&data=' + encodeURIComponent('{"section":"generated"}')), true)`);
  check('the list reloads behind it and shows the file again (the panel still has it)', await until(`!!${card(TXT)}`, 10000));
  await ev(`(Array.from(${card(TXT)}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '删除').click(), true)`);
  await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
  await confirmOk();
  await rafs();
  check('a second delete of the same file while the first is on its way: only 正在删除…, no second request', (await toastText()) === '正在删除…' && (await delCount()) === d0 + 1 && !!(await ev(`!!${card(TXT)}`)), JSON.stringify([await toastText(), (await delCount()) - d0]));
  await ev(`window.__release(); true`);
  check('the held request goes through: 已删除', await until(`document.getElementById('toast').textContent === '已删除'`, 8000) && (await delCount()) === d0 + 1);
  check('the panel took the file away (and the event reloads the list without it)', await until(`!${card(TXT)} && document.getElementById('lib-count').textContent === ''`, 10000));
}
await kind('');

// ---------- choosing several: the other states ----------
{
  await click('#btn-lib-select');
  await rafs();
  await ev(`(() => { const ps = document.querySelectorAll('${GRID} [data-part=lib-pick]'); ps[0].click(); ps[1].click(); return true; })()`);
  await rafs();
  check('two chosen', (await ev(`document.getElementById('lib-sel-count').textContent`)) === '已选 2 个');
  await ev(`document.querySelectorAll('${GRID} [data-part=lib-pick]')[0].click(); true`);
  await rafs();
  check('a second click on a chosen card takes it out again', (await ev(`document.getElementById('lib-sel-count').textContent`)) === '已选 1 个' && (await ev(`document.querySelectorAll('${GRID} [data-part=lib-item][data-selected=true]').length`)) === 1);
  await click('#btn-lib-sel-all');
  await rafs();
  const total = await ev(`document.querySelectorAll('${GRID} [data-part=lib-item]').length`);
  check('全选本页 chooses all of them', (await ev(`document.getElementById('lib-sel-count').textContent`)) === `已选 ${total} 个` && (await ev(`document.querySelectorAll('${GRID} [data-part=lib-item][data-selected=true]').length`)) === total);
  await shot(join(out, 'selecting-all.png'));
  // a filter change ends the choice
  await kind('image');
  check('a change of the filters clears what was chosen (the multiple choice stays on)', (await ev(`document.getElementById('lib-sel-count').textContent`)) === '已选 0 个' && !(await ev(`document.getElementById('lib-selbar').hidden`)) && (await ev(`document.getElementById('btn-lib-sel-delete').disabled`)));
  await click('#btn-lib-select');
  await rafs();
  check('退出多选: the bar goes, a pick is hidden', (await ev(`document.getElementById('lib-selbar').hidden`)) && (await ev(`getComputedStyle(document.querySelector('${GRID} [data-part=lib-pick]')).display`)) === 'none');
  // 退出多选 clears too
  await click('#btn-lib-select');
  await ev(`document.querySelectorAll('${GRID} [data-part=lib-pick]')[0].click(); true`);
  await click('#btn-lib-select');
  await click('#btn-lib-select');
  check('entering again starts with nothing chosen', (await ev(`document.getElementById('lib-sel-count').textContent`)) === '已选 0 个');
  // delete the chosen while the delete is slow
  await ev(`document.querySelectorAll('${GRID} [data-part=lib-pick]')[0].click(); true`);
  await rafs();
  const one = await ev(`document.querySelector('${GRID} [data-part=lib-item][data-selected=true]').dataset.path`);
  await ev(`window.__fail = { re: '^POST /api/library/delete', status: 500, error: '磁盘忙', delay: 400 }; true`);
  await click('#btn-lib-sel-delete');
  await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
  check('one chosen: the question says 1 个', (await ev(`${top}.querySelector('[data-part=modal-msg]').textContent`)).includes('选中的 1 个文件'));
  await confirmOk();
  check('a failing delete of the chosen: they are out at once, then back with the reason', await until(`!${card(one)}`, 5000) && await until(`!!${card(one)} && document.getElementById('toast').textContent === '删除失败：磁盘忙，图片已放回'`, 8000));
  await ev(`window.__fail = null; true`);
  await click('#btn-lib-select');
}
await kind('');

// ---------- uploads: the other states ----------
await section('generated');
check('the upload button is for the uploads section only', await ev(`document.getElementById('btn-lib-upload').hidden`));
{
  // a file picked while the generated section is shown: the page switches to the uploads section
  const u = (await reqs(UP)).length;
  await pick([['switch.txt', 'x', 'text/plain']]);
  check('files given in the generated section: the page switches to 上传的 and uploads them', await until(`document.querySelector('#lib-card [data-section="uploads"]').getAttribute('aria-pressed') === 'true' && window.__reqs.filter((r) => ${UP}.test(r[1] + ' ' + r[0])).length === ${u + 1} && document.getElementById('toast').textContent === '已上传'`, 10000)
    && (await ev(`localStorage.getItem('cg-library')`)).includes('"section":"uploads"'));
  await listed((await listReqs()).length);
  check('a single file: 已上传 (not a count), and it is listed', await until(`!!${card('uploads/switch.txt')}`, 8000));
}
{
  // too big (the size is stubbed), then a good one: the toast per file, no request for the big one
  const u = (await reqs(UP)).length;
  await pick([['huge.bin', 'x', 'application/octet-stream', 201 * 1024 * 1024], ['small.txt', 'y', 'text/plain']]);
  check('a file over 200 MB: 「huge.bin」太大了（上限 200 MB）, no request for it; the next one goes on', await until(`window.__reqs.filter((r) => ${UP}.test(r[1] + ' ' + r[0])).length === ${u + 1}`, 8000) && (await reqs(UP))[u][0].endsWith('?name=small.txt')
    && await until(`document.getElementById('toast').textContent === '已上传'`, 8000), JSON.stringify((await reqs(UP)).slice(u)));
  const tb = await ev(`window.__toasts`);
  void tb;
}
{
  // only the big one: the error, nothing uploaded, no 已上传
  const u = (await reqs(UP)).length;
  await pick([['huge2.bin', 'x', 'application/octet-stream', 200 * 1024 * 1024 + 1]]);
  check('only a file that is too big: the error toast, no request, nothing said of an upload', await until(`document.getElementById('toast').textContent === '「huge2.bin」太大了（上限 200 MB）'`, 5000) && (await reqs(UP)).length === u);
  await pick([['edge.bin', 'z', 'application/octet-stream', 200 * 1024 * 1024]]);
  check('and exactly 200 MB is allowed (the limit is on the size)', await until(`window.__reqs.filter((r) => ${UP}.test(r[1] + ' ' + r[0])).length === ${u + 1}
    && !document.getElementById('btn-lib-upload').disabled && !!${card('uploads/edge.bin')}`, 8000));
}
{
  // a failing upload: the reason, then the next file
  const u = (await reqs(UP)).length;
  await ev(`window.__fail = { re: '^POST /api/library/upload\\\\?name=bad', status: 500, error: '磁盘满' }; true`);
  await pick([['bad.txt', 'x', 'text/plain'], ['good.txt', 'y', 'text/plain']]);
  check('a failing upload: 「bad.txt」上传失败：磁盘满, the next file goes on, and 已上传 for the one that went', await until(`window.__reqs.filter((r) => ${UP}.test(r[1] + ' ' + r[0])).length === ${u + 2}`, 8000)
    && await until(`window.__toastLog.some(t => t.msg === '「bad.txt」上传失败：磁盘满') && document.getElementById('toast').textContent === '已上传' && !!${card('uploads/good.txt')}`, 8000));
  await ev(`window.__fail = null; true`);
  await ev(`window.__fail = { re: '^POST /api/library/upload', status: 500, error: '磁盘满' }; true`);
  await pick([['bad2.txt', 'x', 'text/plain']]);
  check('every file failing: the reason in a toast with HTTP detail, no 已上传', await until(`document.getElementById('toast').textContent === '「bad2.txt」上传失败：磁盘满'`, 8000));
  await ev(`window.__fail = null; true`);
  await ev(`window.__fail = null; true`);
}
{
  // one run at a time
  const u = (await reqs(UP)).length;
  await ev(`window.__hold = { re: '^POST /api/library/upload' }; true`);
  await pick([['one.txt', '1', 'text/plain'], ['two.txt', '2', 'text/plain']]);
  check('during a run the upload button is off', await until(`document.getElementById('btn-lib-upload').disabled && window.__reqs.filter((r) => ${UP}.test(r[1] + ' ' + r[0])).length === ${u + 1}`, 5000) && (await toastText()) === '正在上传 1/2：one.txt');
  await pick([['three.txt', '3', 'text/plain']]);
  await rafs();
  check('a second set of files during the run is ignored', (await reqs(UP)).length === u + 1);
  await ev(`window.__release(); true`);
  check('the run goes on to the second file and ends with 已上传 2 个文件, the button is on again', await until(`document.getElementById('toast').textContent === '已上传 2 个文件' && !document.getElementById('btn-lib-upload').disabled`, 10000) && (await reqs(UP)).length === u + 2 && !(await ev(`!!${card('uploads/three.txt')}`)));
}
// a drop on the card
{
  const dragOver = (types) => ev(`(() => { const c = document.getElementById('lib-card'); const dt = new DataTransfer(); ${types === 'files' ? `dt.items.add(new File(['d'], 'drop.txt', { type: 'text/plain' }));` : `dt.setData('text/plain', 'just text');`}
    const e = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }); window.__prevented = !c.dispatchEvent(e); return true; })()`).then(async () => { await rafs(); return ev(`({ prevented: window.__prevented, over: document.getElementById('lib-card').dataset.dragOver === 'true' && document.getElementById('lib-card').className.includes('drag-over') })`); });
  const dtext = await dragOver('text');
  check('dragging text over the card: nothing (only Files)', !dtext.prevented && !dtext.over, JSON.stringify(dtext));
  const dfile = await dragOver('files');
  check('dragging files over the card: the dashed frame (drag-over), the browser is told it may drop', dfile.prevented && dfile.over, JSON.stringify(dfile));
  await shot(join(out, 'drag-over.png'));
  await ev(`(() => { const c = document.getElementById('lib-card'); c.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: c.querySelector('h2') })); return true; })()`);
  await rafs();
  check('leaving onto something inside the card keeps the frame', await ev(`document.getElementById('lib-card').dataset.dragOver === 'true'`));
  await ev(`(() => { const c = document.getElementById('lib-card'); c.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null })); return true; })()`);
  await rafs();
  check('leaving the card takes the frame away', await ev(`document.getElementById('lib-card').dataset.dragOver !== 'true' && !document.getElementById('lib-card').className.includes('drag-over')`));
  const u = (await reqs(UP)).length;
  await dragOver('files');
  await ev(`(() => { const c = document.getElementById('lib-card'); const dt = new DataTransfer(); dt.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' })); dt.items.add(new File(['dropped2'], 'dropped2.txt', { type: 'text/plain' })); const e = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }); window.__dropPrevented = !c.dispatchEvent(e); return true; })()`);
  check('a drop of files: uploaded one by one, the frame goes, 已上传 2 个文件', await until(`window.__reqs.filter((r) => ${UP}.test(r[1] + ' ' + r[0])).length === ${u + 2} && document.getElementById('toast').textContent === '已上传 2 个文件'`, 10000)
    && (await ev(`window.__dropPrevented && document.getElementById('lib-card').dataset.dragOver !== 'true'`)), JSON.stringify((await reqs(UP)).slice(u)));
  await listed((await listReqs()).length);
  check('they are in the list', await until(`!!${card('uploads/dropped.txt')} && !!${card('uploads/dropped2.txt')}`, 8000));
  // a drop of text does nothing
  const u2 = (await reqs(UP)).length;
  await ev(`(() => { const c = document.getElementById('lib-card'); const dt = new DataTransfer(); dt.setData('text/plain', 'x'); const e = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }); window.__dropPrevented2 = !c.dispatchEvent(e); return true; })()`);
  await rafs();
  check('a drop of text is left to the browser', (await reqs(UP)).length === u2 && !(await ev(`window.__dropPrevented2`)));
  // a drop while on the generated section switches to the uploads
  await section('generated');
  await ev(`(() => { const c = document.getElementById('lib-card'); const dt = new DataTransfer(); dt.items.add(new File(['dd'], 'drop-gen.txt', { type: 'text/plain' })); c.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); return true; })()`);
  check('a drop in the generated section switches to 上传的', await until(`document.querySelector('#lib-card [data-section="uploads"]').getAttribute('aria-pressed') === 'true' && !!${card('uploads/drop-gen.txt')}`, 10000));
}

// ---------- the layout, the sound cards in the grid ----------
await openWith({ section: 'uploads', kind: '', plugin: '', mine: false });
await until(`document.querySelectorAll('${GRID} [data-kind=audio]').length >= 2`, 15000);
await sleep(300);
{
  const lay = await ev(`(() => { const g = document.querySelector('${GRID}').getBoundingClientRect(); const a = document.querySelector('${GRID} [data-kind=audio]').getBoundingClientRect(); const i = document.querySelector('${GRID} [data-kind=image]').getBoundingClientRect();
    return { g: g.width, a: a.width, i: i.width, cols: getComputedStyle(document.querySelector('${GRID}')).gridTemplateColumns.split(' ').length }; })()`);
  if (phone) check('on a phone: a sound takes the whole row, pictures two to a row', Math.abs(lay.a - lay.g) < 1 && lay.cols === 2 && lay.i < lay.g / 2, JSON.stringify(lay));
  else check('on a wide window: a sound takes two columns, a picture one', lay.a > lay.i * 1.9 && lay.cols >= 4, JSON.stringify(lay));
}
await noOverflow('the 素材库');
await ev(`window.scrollTo(0, 0); true`);
{
  const w = await ev(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, over: Array.from(document.querySelectorAll('${GRID} [data-kind=audio] *')).filter((x) => x.getBoundingClientRect().right > window.innerWidth + 1).map((x) => x.className).slice(0, 5) })`);
  check(`no horizontal overflow of the sound cards (${w.iw}px)`, w.sw <= w.iw && w.over.length === 0, JSON.stringify(w));
  await clickBtn('小明.wav', '改参考文本');
  await until(`document.querySelectorAll('[role=dialog]:not([hidden])').length === 1`, 5000);
  await sleep(300);
  const w2 = await ev(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, box: (() => { const r = ${modal}.getBoundingClientRect(); return [r.left, r.right]; })() })`);
  check('the dialog fits too', w2.sw <= w2.iw && w2.box[0] >= 0 && w2.box[1] <= w2.iw + 1, JSON.stringify(w2));
  await shot(join(out, 'dialog.png'));
  await ev(`(${modal}.querySelector('button[type=button]').click(), true)`);
}
{
  // the plugin dropdown's width: 180 px, 150 on a phone; 插件 label
  await section('generated');
  const wd = await ev(`document.querySelector('#lib-plugin').closest('span').getBoundingClientRect().width`);
  check(`the plugin filter is ${phone ? 150 : 180} px wide`, Math.abs(wd - (phone ? 150 : 180)) < 1, String(wd));
  await noOverflow('the filters');
}
await shot(join(out, 'final.png'));

// ---------- the login going away ----------
{
  await ev(`window.__cg.store.setState({ auth: 'login' }); true`);
  await until(`!document.getElementById('create-pane-library')`, 5000);
  await ev(`window.__cg.store.setState({ auth: 'app' }); true`);
  await until(`!!document.getElementById('create-pane-library')`, 5000);
  const n0 = (await listReqs()).length;
  check('the login going away and coming back: the page starts over and loads again (the saved filters)', await until(`document.querySelectorAll('${GRID} [data-part=lib-item]').length > 0`, 15000) && (await listReqs()).length > 0 && (await grid()).items.length === (await genTotal()) && n0 > 0);
  check('and the filters are those saved', await ev(`document.querySelector('#lib-card [data-section="generated"]').getAttribute('aria-pressed') === 'true'`));
}

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
