// Checks the 素材库 on the mock: filters, audio player, the enlarged view (params, actions, delete,
// 复用参数), choosing several and deleting them, uploads.
// Ported from cdp_library.legacy.mjs: a picture without params says so in the generic text naming the page and its web UI
// (V7); 复用参数 opens the generated page (pane `page`, PAGES.get('moss-image').mode(), its prompt by [data-input=prompt]).
// usage: node cdp_library.mjs <out-dir> [phone] [dark]   (mock: fresh)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(phone ? 9391 : 9392, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => results.push([ok ? 'PASS' : 'FAIL', name, detail]);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.removeItem('cg-library'); } catch (e) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = async (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]);
    if (String(u).includes('/api/library/delete')) {
      if (window.__delayDelete) await new Promise((r) => setTimeout(r, window.__delayDelete));
      if (window.__failDelete) return new Response(JSON.stringify({ error: '磁盘忙' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    return __f(u, o); };` });
await send('Page.navigate', { url: `http://127.0.0.1:${process.env.MOCK_PORT || 18080}/#library` });
for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.tabs button') && typeof state !== 'undefined' && !!state.plugins && document.querySelectorAll('#lib-grid .lib-item').length > 0`)) break;
  await sleep(250);
}
await sleep(800);
const top = `Array.from(document.querySelectorAll('.modal')).pop()`;
const confirmOk = () => ev(`(() => { const m = ${top}; m.querySelector('button[type=submit]').click(); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const grid = () => ev(`({ count: document.getElementById('lib-count').textContent, items: Array.from(document.querySelectorAll('#lib-grid .lib-item')).map((x) => [x.dataset.path.split('/').pop(), x.className.replace('lib-item ', '')]), empty: (document.querySelector('#lib-grid .lib-empty') || {}).textContent || '' })`);
const kind = async (k) => { await ev(`(document.querySelector('#lib-card .lib-kinds [data-kind="${k}"]').click(), true)`); await sleep(700); return grid(); };
const lastQuery = async () => { const r = await reqs(`/GET .*\\/api\\/library\\?/`); return r.length ? r[r.length - 1][0] : ''; };

// ---------- filters ----------
const g0 = await grid();
const f0 = await ev(`({ section: document.querySelector('#lib-card [data-section="generated"]').getAttribute('aria-pressed'), all: document.querySelector('#lib-card [data-kind=""]').getAttribute('aria-pressed'), plugin: !document.getElementById('lib-plugin-label').hidden, mine: !document.getElementById('lib-mine-label').hidden, upload: !document.getElementById('btn-lib-upload').hidden, opts: Array.from(document.getElementById('lib-plugin').options).map((o) => o.textContent) })`);
check('生成的 by default: 全部, plugin and 只看页面生成的 filters, no upload button', f0.section === 'true' && f0.all === 'true' && f0.plugin && f0.mine && !f0.upload && f0.opts.join() === '全部插件,MOSS 生图,语音实验,broken-demo', JSON.stringify(f0));
check('generated: pictures, audio and a file card, newest first', g0.count === '共 10 个' && g0.items.length === 10 && g0.items[0][0] === 't2i_00012_.png' && g0.items[1][1] === 'audio' && g0.items.filter((x) => x[1] === 'image').length === 8 && g0.items.some((x) => x[1] === 'text'), JSON.stringify(g0));
await shot(join(out, 'library.png'));
const g1 = await kind('image');
check('图片: only pictures (kind=image asked)', g1.items.length === 8 && g1.items.every((x) => x[1] === 'image') && (await lastQuery()).includes('kind=image'), JSON.stringify(g1));
const g2 = await kind('audio');
check('音频: the audio', g2.items.length === 1 && g2.items[0][0] === 'tts_0001.wav', JSON.stringify(g2));
const gt = await kind('text');
check('文本: only text items (the chip sits between 视频 and 其他)', gt.items.length === 1 && gt.items[0][0] === 'tts_0001.json' && gt.items.every((x) => x[1] === 'text') && (await lastQuery()).includes('kind=text') && (await ev(`Array.from(document.querySelectorAll('#lib-card .lib-kinds button')).map((b) => b.textContent).join()`)) === '全部,图片,音频,视频,文本,其他', JSON.stringify(gt));
const g3 = await kind('other');
check('其他: none here, says so', g3.items.length === 0 && g3.empty.includes('还没有生成的其他'), JSON.stringify(g3));
const g4 = await kind('');
check('全部 again', g4.items.length === 10);
await ev(`(() => { const s = document.getElementById('lib-plugin'); s.value = 'voice-lab'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(700);
const g5 = await grid();
check('plugin filter: 语音实验 only', g5.items.length === 2 && (await lastQuery()).includes('plugin=voice-lab'), JSON.stringify(g5));
await ev(`(() => { const s = document.getElementById('lib-plugin'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); const m = document.getElementById('lib-mine'); m.checked = true; m.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(700);
const g6 = await grid();
check('只看页面生成的: the pictures the page made (mine=1)', g6.items.length === 7 && g6.items.every((x) => x[0].match(/^(t2i|edit|control|img2img)_/)) && (await lastQuery()).includes('mine=1'), JSON.stringify(g6));
await ev(`(() => { const m = document.getElementById('lib-mine'); m.checked = false; m.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(700);
check('the filters are remembered', (await ev(`localStorage.getItem('cg-library')`)) === '{"section":"generated","kind":"","plugin":"","mine":false}');

// ---------- the audio player ----------
const audio = await ev(`(() => { const a = document.querySelector('#lib-grid .lib-item.audio audio'); return a && { src: a.getAttribute('src'), controls: a.controls }; })()`);
const dur = await ev(`new Promise((resolve) => { const a = document.querySelector('#lib-grid .lib-item.audio audio'); a.preload = 'metadata'; a.addEventListener('loadedmetadata', () => resolve(a.duration), { once: true }); a.addEventListener('error', () => resolve(-1), { once: true }); a.load(); setTimeout(() => resolve(-2), 8000); })`);
check('audio: a player of the file, it loads (2 s)', audio && audio.src.startsWith('/api/library/file?path=generated%2Fvoice-lab%2Ftts_0001.wav&v=') && Math.abs(dur - 2) < 0.1, JSON.stringify([audio, dur]));
const fileCard = await ev(`(() => { const c = document.querySelector('#lib-grid .lib-item.text'); return c && { ext: c.querySelector('.lib-ext').textContent, name: c.querySelector('.lib-name').textContent, facts: c.querySelector('.lib-facts').textContent, dl: c.querySelector('a.btn-link').getAttribute('href') + ' ' + c.querySelector('a.btn-link').download }; })()`);
check('a file card: type, name, plugin, size, download', fileCard && fileCard.ext === 'JSON' && fileCard.name === 'tts_0001.json' && fileCard.facts.startsWith('语音实验 · 312 B') && /^\/api\/library\/file\?path=generated%2Fvoice-lab%2Ftts_0001\.json&v=\d+ tts_0001\.json$/.test(fileCard.dl), JSON.stringify(fileCard));

// ---------- the enlarged view ----------
await ev(`(document.querySelector('#lib-grid .lib-item.image .lib-thumb').click(), true)`);
await sleep(1200);
const lb = () => ev(`(() => { const m = document.querySelector('.gen-lightbox'); return m && { title: m.querySelector('.gen-lb-head h2').textContent, name: (m.querySelector('.gen-lb-name') || {}).textContent, meta: m.querySelector('.gen-lb-meta').textContent, params: m.querySelectorAll('.gen-lb-params dt').length, inputs: m.querySelectorAll('.gen-lb-input-row img').length, count: (() => { const c = m.querySelector('.gen-lb-count'); return c && !c.hidden ? c.textContent : ''; })(), note: Array.from(m.querySelectorAll('.gen-lb-body > p.muted:not(.gen-lb-meta)')).map((p) => p.textContent).join(), acts: Array.from(m.querySelectorAll('.gen-lb-actions > *')).map((x) => x.textContent), img: !!m.querySelector('.pswp__img') }; })()`);
// opens the 「拿去…」 menu, reads its items, closes it again
const lbMenu = async () => {
  if (!(await ev(`!!document.querySelector('.gen-lightbox .gen-lb-more')`))) return [];
  await ev(`(document.querySelector('.gen-lightbox .gen-lb-more').click(), true)`);
  await sleep(200);
  const items = await ev(`Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-menu button')).map((x) => x.textContent)`);
  await ev(`(document.querySelector('.gen-lightbox .gen-lb-more').click(), true)`);
  await sleep(150);
  return items;
};
const v1 = await lb();
check('enlarged view: the picture, how it was made, its settings', v1 && v1.title === '文生图' && v1.name === 'MOSS 生图 · t2i_00012_.png' && /^\d+ × \d+ · /.test(v1.meta) && v1.count === '1 / 8' && v1.params >= 10 && v1.img, JSON.stringify(v1));
const v1menu = await lbMenu();
check('enlarged view: 复用参数 first, download, the 「拿去…」 in one menu, delete last', v1 && JSON.stringify(v1.acts) === JSON.stringify(['复用参数', '下载', '拿去…', '删除']) && JSON.stringify(v1menu) === JSON.stringify(['拿去改图', '按它的构图重画', '拿去图生图']), JSON.stringify({ acts: v1 && v1.acts, menu: v1menu }));
const copyState = await ev(`({ inRow: Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions > *')).some((x) => x.textContent === '复制提示词'), own: Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-fact.text .gen-lb-mini')).some((x) => x.textContent === '复制') })`);
check('enlarged view: no 复制提示词 button; the prompt has its own 复制', !copyState.inRow && copyState.own, JSON.stringify(copyState));
const res = await ev(`performance.getEntriesByType('resource').map((r) => r.name)`);
check('enlarged view asks for size=view, not the original', res.some((n) => n.includes('/api/library/thumb') && n.includes('size=view')) && !res.some((n) => /\/api\/library\/file\?path=.*\.png/.test(n)), JSON.stringify(res.filter((n) => n.includes('/api/library/')).slice(-6)));
await shot(join(out, 'lightbox.png'));
await ev(`(document.querySelector('.gen-lightbox .gen-lb-nav.next').click(), true)`);
await sleep(600);
const v2 = await lb();
check('enlarged view: › to the next picture (with its input pictures)', v2.title === '一句话改图' && v2.count === '2 / 8' && v2.inputs === 1, JSON.stringify(v2));
for (let i = 0; i < 5; i++) { await ev(`(document.querySelector('.gen-lightbox .gen-lb-nav.next').click(), true)`); await sleep(350); }
await sleep(500);
const v3 = await lb();
const v3menu = await lbMenu();
check('a picture the page did not make: no settings, says why (naming the page and ComfyUI); no 复用参数', v3.name === 'MOSS 生图 · ComfyUI_00001_.png' && v3.params === 0 && v3.note.includes('不是「MOSS 生图」页面生成的（比如在 ComfyUI 里生成），没有记录参数。') && !v3.acts.includes('复用参数') && v3.acts.includes('拿去…') && v3menu.includes('拿去改图'), JSON.stringify({ v3, menu: v3menu }));
const delBtn = `Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions button')).find((x) => x.textContent === '删除')`;
const toastText = () => ev(`(document.querySelector('.toast:not(.hidden)') || {}).textContent || ''`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(300);
check('Esc closes it', !(await ev(`!!document.querySelector('.gen-lightbox')`)));
await ev(`(document.querySelector('#lib-grid .lib-item[data-path="generated/moss-image/ComfyUI_00001_.png"] .lib-thumb').click(), true)`);
await sleep(1000);
// a failed delete: the picture goes at once, then comes back with the error
await ev(`window.__failDelete = true; window.__delayDelete = 600; (${delBtn}.click(), true)`);
await sleep(400);
await confirmOk();
await sleep(250);
const fa = await grid();
const faToast = await toastText();
const fv = await lb();
check('failed delete, at once: out of the grid, the view closes, 正在删除…', !fa.items.some((x) => x[0] === 'ComfyUI_00001_.png') && faToast === '正在删除…' && !fv, JSON.stringify([fa.count, faToast]));
await sleep(1500);
const fb = await grid();
const fbToast = await toastText();
check('failed delete: the picture is put back, the error is shown', fb.items.some((x) => x[0] === 'ComfyUI_00001_.png') && fb.count === '共 10 个' && fbToast.includes('删除失败') && fbToast.includes('磁盘忙') && fbToast.includes('图片已放回'), JSON.stringify([fb.count, fbToast]));
await ev(`window.__failDelete = false; (document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);
await sleep(300);
await ev(`(document.querySelector('#lib-grid .lib-item[data-path="generated/moss-image/ComfyUI_00001_.png"] .lib-thumb').click(), true)`);
await sleep(1000);
// a slow delete: the picture is gone before the request returns
await ev(`window.__delayDelete = 1500; (${delBtn}.click(), true)`);
await sleep(400);
await confirmOk();
await sleep(300);
const sa = await grid();
const sv = await lb();
const saToast = await toastText();
check('slow delete, at once: out of the grid, the view closes, 正在删除…, request not back yet', !sa.items.some((x) => x[0] === 'ComfyUI_00001_.png') && !sv && saToast === '正在删除…', JSON.stringify([sa.count, sv && sv.name, saToast]));
await sleep(1800);
check('slow delete done: 已删除', (await toastText()) === '已删除');
await ev(`window.__delayDelete = 0; true`);
const v4 = await lb();
const g7 = await grid();
const del1 = await reqs(`/POST .*\\/api\\/library\\/delete$/`);
check('delete in the enlarged view: the view closes; out of the grid', !v4 && g7.count === '共 9 个' && !g7.items.some((x) => x[0] === 'ComfyUI_00001_.png')
  && del1.length === 2 && del1[1][2] === '{"paths":["generated/moss-image/ComfyUI_00001_.png"]}', JSON.stringify([v4, g7.count, del1]));
// ---------- caching: opening the same picture again, validators ----------
const hitsOf = async (p) => (await ev(`fetch('/api/_hits').then((r) => r.json())`)).filter((h) => h.path === p);
const first = await ev(`(() => { const it = LIB.list.items.filter((x) => x.kind === 'image')[0]; return { path: it.path, mtime: it.mtime }; })()`);
const h0 = (await hitsOf(first.path)).length;
await ev(`(document.querySelector('#lib-grid .lib-item.image .lib-thumb').click(), true)`);
await sleep(1200);
const again = await lb();
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(300);
const h1 = await hitsOf(first.path);
check('opening the same picture again requests nothing (served from the browser cache)', !!again && h0 > 0 && h1.length === h0, JSON.stringify([h0, h1.length, h1.map((h) => [h.kind, h.size, h.status])]));
const viewUrl = `/api/library/thumb?path=${encodeURIComponent(first.path)}&v=${first.mtime}&size=view`;
const fileUrl = `/api/library/file?path=${encodeURIComponent(first.path)}&v=${first.mtime}`;
const hd = await ev(`(async () => { const a = await fetch(${JSON.stringify(viewUrl)}, { cache: 'no-store' }); const b = await fetch(${JSON.stringify(viewUrl.replace(/&v=\d+/, '&v=1'))}, { cache: 'no-store' }); const f = await fetch(${JSON.stringify(fileUrl)}, { cache: 'no-store' });
  return { etag: a.headers.get('etag'), lm: a.headers.get('last-modified'), cc: a.headers.get('cache-control'), cc2: b.headers.get('cache-control'), fetag: f.headers.get('etag'), flm: f.headers.get('last-modified'), fcc: f.headers.get('cache-control') }; })()`);
check('validators: ETag and Last-Modified on thumb(view) and file; immutable only when v matches the mtime', !!hd.etag && !!hd.lm && !!hd.fetag && !!hd.flm && hd.cc.includes('immutable') && !hd.cc2.includes('immutable') && hd.fcc.includes('immutable'), JSON.stringify(hd));
const cond = await ev(`(async () => { const get = async (u, h) => { const r = await fetch(u, { cache: 'no-store', headers: h }); return [r.status, (await r.arrayBuffer()).byteLength]; };
  const out = {};
  out.inm = await get(${JSON.stringify(viewUrl)}, { 'If-None-Match': ${JSON.stringify(hd.etag)} });
  out.ims = await get(${JSON.stringify(fileUrl)}, { 'If-Modified-Since': ${JSON.stringify(hd.flm)} });
  out.stale = await get(${JSON.stringify(viewUrl)}, { 'If-None-Match': '"nope"' });
  out.range = await get(${JSON.stringify(fileUrl)}, { Range: 'bytes=0-9' });
  out.ifRangeOk = await get(${JSON.stringify(fileUrl)}, { Range: 'bytes=0-9', 'If-Range': ${JSON.stringify(hd.fetag)} });
  out.ifRangeStale = await get(${JSON.stringify(fileUrl)}, { Range: 'bytes=0-9', 'If-Range': '"changed"' });
  return out; })()`);
check('conditional requests: 304 for If-None-Match / If-Modified-Since, 200 for a stale tag', cond.inm[0] === 304 && cond.ims[0] === 304 && cond.stale[0] === 200 && cond.stale[1] > 0, JSON.stringify(cond));
check('If-Range: a matching tag resumes (206), a stale one sends the whole file (200)', cond.range[0] === 206 && cond.range[1] === 10 && cond.ifRangeOk[0] === 206 && cond.ifRangeStale[0] === 200 && cond.ifRangeStale[1] > 10, JSON.stringify(cond));
// 复用参数: to the image page with the settings filled in
await ev(`(document.querySelector('#lib-grid .lib-item.image .lib-thumb').click(), true)`);
await sleep(1000);
await ev(`(Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions button')).find((x) => x.textContent === '复用参数').click(), true)`);
await sleep(900);
const reuse = await ev(`({ hash: location.hash, prompt: document.querySelector('[data-plugin=moss-image] textarea[data-input=prompt]').value, mode: PAGES.get('moss-image').mode(), lb: !!document.querySelector('.gen-lightbox'), page: !document.getElementById('create-pane-page').classList.contains('hidden') })`);
check('复用参数: the image page opens with that picture\'s settings', reuse.hash === '#create/moss-image' && reuse.page && !reuse.lb && reuse.mode === 't2i' && reuse.prompt.startsWith('雨夜的东京街头'), JSON.stringify(reuse));
await ev(`(activateTab('library'), true)`);
await sleep(600);

// ---------- choosing several ----------
await ev(`(document.getElementById('btn-lib-select').click(), true)`);
await sleep(200);
const s0 = await ev(`({ bar: !document.getElementById('lib-selbar').hidden, btn: document.getElementById('btn-lib-select').textContent, del: document.getElementById('btn-lib-sel-delete').disabled, picks: Array.from(document.querySelectorAll('#lib-grid .lib-pick')).filter((p) => getComputedStyle(p).display !== 'none').length })`);
check('多选: the bar, a pick on every card, delete off until something is chosen', s0.bar && s0.btn === '退出多选' && s0.del && s0.picks === 9, JSON.stringify(s0));
await ev(`(() => { const ps = document.querySelectorAll('#lib-grid .lib-pick'); ps[1].click(); ps[2].click(); return true; })()`);
await sleep(200);
const s1 = await ev(`({ n: document.getElementById('lib-sel-count').textContent, sel: Array.from(document.querySelectorAll('#lib-grid .lib-item.selected')).map((x) => x.dataset.path), del: document.getElementById('btn-lib-sel-delete').disabled, lb: !!document.querySelector('.gen-lightbox') })`);
check('多选: a click picks a card (no enlarged view)', s1.n === '已选 2 个' && s1.sel.length === 2 && !s1.del && !s1.lb, JSON.stringify(s1));
await shot(join(out, 'selecting.png'));
await ev(`(document.getElementById('btn-lib-sel-delete').click(), true)`);
await sleep(400);
const ask = await ev(`${top}.querySelector('.modal-msg').textContent`);
await confirmOk();
await sleep(900);
const del2 = await reqs(`/POST .*\\/api\\/library\\/delete$/`);
const g8 = await grid();
check('删除选中的: asks, one request with both, they go', ask.includes('2 个') && del2.length === 3 && JSON.parse(del2[2][2]).paths.length === 2 && g8.count === '共 7 个' && s1.sel.every((p) => !g8.items.some((x) => p.endsWith(x[0]))), JSON.stringify([ask, del2[2], g8.count]));
await ev(`(document.getElementById('btn-lib-sel-done').click(), true)`);
await sleep(200);
check('完成 leaves the multiple choice', (await ev(`document.getElementById('lib-selbar').hidden && document.getElementById('btn-lib-select').textContent === '多选'`)));

// ---------- uploads ----------
await ev(`(document.querySelector('#lib-card [data-section="uploads"]').click(), true)`);
await sleep(800);
const u0 = await ev(`({ items: Array.from(document.querySelectorAll('#lib-grid .lib-item')).map((x) => x.dataset.path), upload: !document.getElementById('btn-lib-upload').hidden, plugin: !document.getElementById('lib-plugin-label').hidden, mine: !document.getElementById('lib-mine-label').hidden, note: document.getElementById('lib-note').textContent })`);
check('上传的: the uploads, an upload button, no plugin filters', u0.items.length === 4 && u0.items.every((p) => p.startsWith('uploads/')) && u0.upload && !u0.plugin && !u0.mine && u0.note.includes('所有插件共用') && (await lastQuery()).includes('section=uploads'), JSON.stringify(u0));
await ev(`(() => { const input = document.getElementById('lib-file'); const dt = new DataTransfer(); dt.items.add(new File(['hello world'], 'hello.txt', { type: 'text/plain' })); dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'ref two.png', { type: 'image/png' })); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(2000);
const up = await reqs(`/POST .*\\/api\\/library\\/upload/`);
const u1 = await ev(`({ count: document.getElementById('lib-count').textContent, items: Array.from(document.querySelectorAll('#lib-grid .lib-item')).map((x) => x.dataset.path) })`);
check('upload: one request per file, by name; they show up', up.length === 2 && up[0][0].endsWith('?name=hello.txt') && up[1][0].endsWith('?name=ref%20two.png') && u1.count === '共 6 个' && u1.items.includes('uploads/hello.txt') && u1.items.includes('uploads/ref two.png'), JSON.stringify([up.map((x) => x[0]), u1]));
await shot(join(out, 'uploads.png'));
const g9 = await kind('audio');
check('上传的 + 音频: the reference voice', g9.items.length === 1 && g9.items[0][0] === 'ref_voice.wav', JSON.stringify(g9));

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) console.log(r[0], '-', r[1], r[2] ? `| ${r[2].slice(0, 400)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
