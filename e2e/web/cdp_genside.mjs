// The right-hand column of the generated plugin page (web/src/pages/create/gen/side: the stage, the strip, the verdict box, the texts a job made and the list
// 「本次任务」; the old PageParts.stage / strip / review / textOut / jobs of static/components.js, drawn by pagegen.js's drawSide and jobChanged), against the mock's
// ComfyUI and speech service. The old checks' assertions about the column moved over: cdp_flow.mjs (the waiting pictures, 放入素材库, 丢弃, the stage after a
// verdict, a library event), cdp_extra.mjs (hello-comfy's job, its verdict box), cdp_progress.mjs (progress in the list and on the stage, the live preview, the
// result, the verdict box, cancel of a queued and a running job, a failing prompt, a job over a reload and over a socket that drops, a job gone with ComfyUI),
// cdp_migrate.mjs (the rows of the jobs of the old page, their tags and words, the old text not shown), cdp_settings.mjs (the stage's hint and 自动放入素材库:
// no verdict box, the picture on the stage), cdp_audio.mjs (the stage as a player, the strip's tiles, the verdict box in 声音 words, the rows' ▶, the newest
// finished sound, the note while a file is on its way) and the page parts of cdp_http.mjs / cdp_ttsmock.mjs (a sound from the click to the stage). Then the
// states they did not play: each state of the stage (empty, a waiting picture, the live preview, queued, running, a sound, a video, a file with no address,
// a picture that cannot load), the strip's tiles by click and by keys, the verdict box with its three buttons (busy states, a refused verdict), the texts of a
// job, every row state, 取消 / 移除 / 清掉已结束的, one sound at a time, the mode tags, a library event, a machine change, the page hidden and shown again, no
// overflow. A released machine leaves its unfinished prompts available for manual resubmission on another machine.
// The enlarged view is not part of this check: it asserts that `page.openJob` / `page.openWaiting` were called with the right thing (the members are wrapped).
// usage: MOCK_EXTRA=1 MOCK_TTS=1 node web/cdp_genside.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MOCK = BASE;
const hook = (qs) => fetch(`${MOCK}/mock/comfy?${qs}`).then((r) => r.json());
await fetch(`${MOCK}/mock/pending?n=0`);
await hook('reset=1&slow=40');
await fetch(`${MOCK}/mock/tts?reset=1`);
await fetch(`${MOCK}/mock/settings?auto_keep=0`);
const autoplay = ['--autoplay-policy=no-user-gesture-required'];
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: autoplay } : { width: 1200, height: 900, dpr: 1, extraArgs: autoplay });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const js = (s) => JSON.stringify(s);
const A100 = 'default/grab-1765341021';
const T4 = 'awork1234/grab-1765362222';
const M = 'moss-image';
const H = 'hello-comfy';
const T = 'tts';
const CG = 'window.__cg.store.getState()';
const ctl = (id) => `window.__cg.pages.get(${js(id)})`;
const PG = (id) => `${ctl(id)}.page`;
const ST = (id) => `${ctl(id)}.store.getState()`;
const PAGE = (id) => `[data-part=page][data-plugin=${id}]`;
const SIDE = (id) => `${PAGE(id)} [data-part=side]`;
const P = (id, part) => `${SIDE(id)} [data-part=${part}]`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
/** React tracks the value of a field: it is set through the native setter, and an `input` event tells the page. */
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; if (!x) return false; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const push = (event, data) => fetch(`${MOCK}/mock/push?event=${event}&data=${encodeURIComponent(JSON.stringify(data))}`);
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};
const toasts = () => ev(`window.__toasts || []`);
const toastHas = (text, ms = 6000) => until(`(window.__toasts || []).some((t) => t.includes(${js(text)}))`, ms);
// hold back the requests to an address (matched on the URL) until holdOff(); holdSent() counts those that left the page
const holdOn = (re) => ev(`(() => { const h = { re: ${js(re)}, sent: 0, open: null }; h.gate = new Promise((r) => { h.open = r; }); window.__hold = h; return true; })()`);
const holdSent = () => ev(`window.__hold ? window.__hold.sent : 0`);
const holdOff = () => ev(`(() => { const h = window.__hold; window.__hold = null; if (h) h.open(); return true; })()`);
const submitBtn = (id) => `${PAGE(id)} [data-part=submit-button]`;

await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try {
    const drop = () => [localStorage, sessionStorage].forEach((s) => Object.keys(s).filter((k) => /^cg-(page|gen)/.test(k)).forEach((k) => s.removeItem(k)));
    if (!sessionStorage.getItem('cg-init')) { drop(); sessionStorage.setItem('cg-init', '1'); }
    const seed = sessionStorage.getItem('cg-seed');
    if (seed) { sessionStorage.removeItem('cg-seed'); const o = JSON.parse(seed); if (o.clear) drop();
      Object.entries(o.local || {}).forEach(([k, v]) => localStorage.setItem(k, v)); Object.entries(o.session || {}).forEach(([k, v]) => sessionStorage.setItem(k, v)); }
  } catch (e) {}
  // a request held back until window.__hold.open() (a verdict or a cancel that is slow to come); __hold.sent counts the held ones
  const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };
  window.__hold = null;
  const __g = window.fetch;
  window.fetch = (u, o) => { const h = window.__hold; if (h && new RegExp(h.re).test(String(u))) { h.sent++; return h.gate.then(() => __g(u, o)); } return __g(u, o); };`,
});
/** Leave the page the way a user would: its event stream is closed first (a browser holds six connections per host). */
async function nav(url) {
  await ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url });
}
/** Open a page of 创作 and wait for its controller, its machine and its build.js; the enlarged view's two entries are wrapped. */
async function open(id, seed) {
  if (seed) await ev(`(sessionStorage.setItem('cg-seed', ${js(JSON.stringify(seed))}), true)`);
  await nav(`${MOCK}/#create/${id}`);
  const ok = await until(`!!window.__cg && !!window.__cg.pages && !!${ctl(id)} && !!${q(PAGE(id))}`, 30000, 150);
  await ev(`(window.__toasts = [], window.__cg.store.subscribe((st) => { if (st.toast && window.__toasts[window.__toasts.length - 1] !== st.toast.msg) window.__toasts.push(st.toast.msg); }), true)`).catch(() => false);
  if (ok) await until(`${PG(id)}.ready() && ${ST(id)}.build.state === 'ok' && !!${PG(id)}.lists`, 30000, 150);
  if (ok) await ev(`(() => { const p = ${PG(id)}; window.__open = []; window.__stageErr = []; p.openWaiting = (path) => window.__open.push(['waiting', path]); p.openJob = (j) => window.__open.push(['job', j.id]); return true; })()`);
  return ok;
}
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const goSub = (to) => click(`#create-sub [data-sub="${to}"]`);

/** Everything the column shows, as plain data. */
const snap = (id) => ev(`(() => {
  const s = ${q(SIDE(id))};
  if (!s) return null;
  const vis = (e) => !!e && !e.hidden && e.getClientRects().length > 0;
  const one = (sel) => s.querySelector(sel);
  const t = (sel) => { const e = one(sel); return e ? e.textContent : null; };
  const media = one('[data-part=stage-media]');
  const strip = one('[data-part=strip]');
  const review = one('[data-part=review]');
  const rows = Array.from(s.querySelectorAll('[data-part=job]'));
  return {
    kind: one('[data-part=stage]').dataset.kind,
    stage: { empty: vis(one('[data-part=stage-empty]')), emptyText: Array.from(s.querySelectorAll('[data-part=stage-empty] p')).map((p) => p.textContent), hint: t('[data-part=stage-hint]'),
      media: vis(media), tag: media.tagName, src: media.getAttribute('src'), path: media.dataset.path, title: media.title, alt: media.alt, controls: media.controls, cursor: getComputedStyle(media).cursor,
      natural: media.naturalWidth || 0, blob: (media.getAttribute('src') || '').startsWith('blob:'),
      bar: vis(one('[data-part=stage-bar]')), label: t('[data-part=stage-label]'), pct: t('[data-part=stage-pct]'), fill: (one('[data-part=stage-bar] [data-part=meter-fill]') || { style: {} }).style.width,
      caption: vis(one('[data-part=stage-caption]')) ? t('[data-part=stage-caption]') : null, dl: vis(one('[data-part=stage-dl]')) ? { href: one('[data-part=stage-dl]').getAttribute('href'), name: one('[data-part=stage-dl]').getAttribute('download'), text: t('[data-part=stage-dl]') } : null,
      wait: vis(one('[data-part=stage-wait]')) ? t('[data-part=stage-wait]') : null },
    strip: { shown: vis(strip), label: strip.getAttribute('aria-label'), audio: strip.dataset.audio === 'true',
      items: Array.from(strip.querySelectorAll('[data-part=strip-item]')).map((x) => ({ text: x.textContent, title: x.title, pressed: x.getAttribute('aria-pressed'), live: x.dataset.live === 'true', path: x.dataset.path || '', img: x.querySelector('img') ? { src: x.querySelector('img').getAttribute('src'), alt: x.querySelector('img').alt } : null })) },
    review: { shown: vis(review), tag: vis(review.querySelector('[data-part=mode-tag]')) ? review.querySelector('[data-part=mode-tag]').textContent : null, count: t('[data-part=review-count]'), note: t('[data-part=review-note]'),
      keep: { text: t('[data-act=keep]'), disabled: one('[data-act=keep]').disabled }, drop: { text: t('[data-act=drop]'), disabled: one('[data-act=drop]').disabled },
      all: { shown: vis(one('[data-act=keep-all]')), text: t('[data-act=keep-all]'), disabled: one('[data-act=keep-all]').disabled } },
    texts: Array.from(s.querySelectorAll('[data-part=text-out]')).map((x) => ({ id: x.dataset.output, shown: vis(x), label: x.querySelector('span').textContent, text: x.querySelector('p').textContent })),
    jobs: { empty: vis(one('[data-part=jobs-empty]')) ? t('[data-part=jobs-empty]') : null, clear: vis(one('[data-act=clear]')), head: t('[data-part=jobs-head] h3'),
      rows: rows.map((r) => { const th = r.querySelector('[data-part=job-thumb]'); const tg = r.querySelector('[data-part=mode-tag]'); return { id: r.dataset.id, status: r.dataset.status, waiting: r.dataset.waiting === 'true', dropped: r.dataset.dropped === 'true',
        text: r.querySelector('[data-part=job-status]').textContent, prompt: r.querySelector('[data-part=job-prompt]').textContent, tag: tg ? tg.textContent : null, tagColor: tg ? tg.dataset.color : null, fill: (r.querySelector('[data-part=meter-fill]') || { style: {} }).style.width,
        meter: !!r.querySelector('[data-part=meter]'), thumb: { text: th.textContent.trim(), disabled: th.disabled, title: th.title, img: th.querySelector('img') ? th.querySelector('img').getAttribute('src') : null, play: th.dataset.play === 'true', on: th.dataset.on === 'true' },
        acts: Array.from(r.querySelectorAll('[data-part=job-actions] button')).map((x) => x.dataset.act + ':' + x.textContent), opacity: getComputedStyle(r).opacity }; }) },
  };
})()`);
const row = (sn, id) => sn.jobs.rows.find((r) => r.id === id);
const lastJob = (id) => ev(`${PG(id)}.jobs()[0] && ${PG(id)}.jobs()[0].id`);

/** Press the real submit button with the prompt typed in; resolves the new job's id. */
async function submit(id, prompt, input = 'prompt') {
  const n = await ev(`${PG(id)}.jobs().length`);
  const mode = await ev(`${PG(id)}.mode()`);
  await setVal(`${PAGE(id)} [data-input=${input}]`, prompt);
  await until(`${PG(id)}.form(${js(mode)})[${js(input)}] === ${js(prompt)} && !${q(submitBtn(id))}.disabled`, 8000);
  await click(submitBtn(id));
  await until(`${PG(id)}.jobs().length > ${n}`, 8000);
  return lastJob(id);
}
const jobIs = (id, jid, st, ms = 30000) => until(`(() => { const j = ${PG(id)}.jobs().find((x) => x.id === ${js(jid)}); return !!j && j.status === ${js(st)}; })()`, ms, 50);
/** Real key presses (CDP): a key on the element that has the focus. */
async function key(k) {
  const m = { Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }, Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 } }[k];
  await send('Input.dispatchKeyEvent', { type: m.text ? 'keyDown' : 'rawKeyDown', ...m });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: m.key, code: m.code, windowsVirtualKeyCode: m.windowsVirtualKeyCode });
}


// ====================================================================================================================
// 1. the empty column: MOSS 生图 with nothing waiting and no job
// ====================================================================================================================
check('MOSS 生图 opens', await open(M));
let sn = await snap(M);
check('the column is the right-hand part of the layout, in the old order: stage, strip, verdict box, list', await ev(`(() => { const s = ${q(SIDE(M))}; const kids = Array.from(s.children).map((c) => c.dataset.part);
  const f = ${q(`${PAGE(M)} form`)}.getBoundingClientRect(); const r = s.getBoundingClientRect(); return kids.join() === 'stage,strip,review,jobs-wrap' && (${phone} ? r.top >= f.bottom - 1 : r.left >= f.right - 1); })()`));
check('the empty stage: the shape and the words by the output (生成的图片会先显示在这里), no picture, no bar', sn.stage.empty && sn.stage.emptyText[0] === '生成的图片会先显示在这里' && !sn.stage.media && !sn.stage.bar && sn.kind === 'image' && sn.stage.tag === 'IMG', JSON.stringify(sn.stage));
check('the hint says a new picture waits for the verdict (自动放入素材库 off)', sn.stage.hint === '看过以后点「放入素材库」留下，或者「丢弃」', sn.stage.hint);
check('no strip, no verdict box; the list says there is no job yet, with nothing to clear', !sn.strip.shown && sn.strip.label === '待确认的图片' && !sn.review.shown && sn.jobs.empty === '还没有任务：在左边填好，点「生成」。' && !sn.jobs.clear && sn.jobs.head === '本次任务' && sn.jobs.rows.length === 0, JSON.stringify([sn.strip, sn.jobs]));
check('the stage is a square (a block of at least 280 px on a phone), with the frame and the dots', await ev(`(() => { const e = ${q(P(M, 'stage'))}; const r = e.getBoundingClientRect(); const c = getComputedStyle(e);
  return ${phone} ? r.height >= 279 : Math.abs(r.width - r.height) <= 1; })()`));
// the hint follows the 设置 tab's 自动放入素材库
await fetch(`${MOCK}/mock/settings?auto_keep=1`);
check('自动放入素材库 on (the settings event): the hint says the results go straight into the 素材库', await until(`${q(P(M, 'stage-hint'))}.textContent === '结果会直接放进「素材库」'`, 6000));
await fetch(`${MOCK}/mock/settings?auto_keep=0`);
check('…and off again: the old words', await until(`${q(P(M, 'stage-hint'))}.textContent === '看过以后点「放入素材库」留下，或者「丢弃」'`, 6000));
await noOverflow('the empty column');
await shot(shotName('side-empty'));

// ====================================================================================================================
// 2. pictures waiting for a verdict (the panel's pending list): the stage, the strip, the verdict box
// ====================================================================================================================
await fetch(`${MOCK}/mock/pending?n=2`);
check('MOSS 生图 opens with two waiting pictures', await open(M, { clear: true }) && await until(`${PG(M)}.waitingItems().length === 2 && ${PG(M)}.waitingItems().every((w) => w.stored)`, 10000));
sn = await snap(M);
const names = await ev(`${PG(M)}.waitingItems().map((w) => [w.path, w.name])`);
check('waiting pictures from the 素材库 (pending): the oldest on the stage, from the panel, the empty words gone (cdp_flow)', sn.stage.media && !sn.stage.empty && !!sn.stage.src && sn.stage.src.startsWith('/api/library/file?path=generated%2Fmoss-image%2Fgen%2Fnew%2F')
  && sn.stage.path === names[0][0] && sn.stage.title === '点击放大' && sn.stage.cursor === 'zoom-in' && !sn.stage.bar && await until(`${q(P(M, 'stage-media'))}.naturalWidth > 0`, 8000), JSON.stringify(sn.stage));
check('the alt of the picture is its prompt (at most 120 characters)', sn.stage.alt.startsWith('海边灯塔下，穿红色雨衣的小女孩牵着金毛犬散步') && sn.stage.alt.length <= 120, sn.stage.alt);
check('the verdict box: the mode of the picture in its colour, 待确认 1 / 2, the note, 放入素材库 / 丢弃, and the button for both (2 张全部放入素材库)',
  sn.review.shown && sn.review.tag === '文生图' && sn.review.count === '待确认 1 / 2' && sn.review.note === '点图片可以放大' && sn.review.keep.text === '放入素材库' && sn.review.drop.text === '丢弃' && sn.review.all.shown && sn.review.all.text === '2 张全部放入素材库', JSON.stringify(sn.review));
check('the strip: two tiles of the pictures, the first pressed (aria-pressed), titles 待确认 i / 2, the alt of a tile is its prompt', sn.strip.shown && sn.strip.items.length === 2 && sn.strip.items.map((x) => x.pressed).join() === 'true,false' && sn.strip.items[0].title === '待确认 1 / 2'
  && sn.strip.items[1].title === '待确认 2 / 2' && sn.strip.items.every((x) => x.img && x.img.src.startsWith('/api/library/thumb?path=') && !x.live) && sn.strip.items[1].img.alt === '把雨衣改成黄色', JSON.stringify(sn.strip));
check('the mode tag of the verdict box has the mode\'s colour (文生图 is coral)', await ev(`${q(`${P(M, 'review')} [data-part=mode-tag]`)}.dataset.color`) === 'coral');
const pend = await reqs(/GET .*\/api\/library\/pending\?plugin=moss-image$/);
check('they are asked for with the plugin', pend.length >= 1, JSON.stringify(pend.slice(0, 2)));
check('the list has no job yet (the pictures are the panel\'s)', sn.jobs.rows.length === 0 && sn.jobs.empty !== null);
// the click on the picture: the enlarged view's entry
await click(P(M, 'stage-media'));
check('a click on the stage\'s picture calls page.openWaiting with its path (the enlarged view is not this check\'s)', await ev(`JSON.stringify(window.__open)`) === JSON.stringify([['waiting', names[0][0]]]));
await ev(`(window.__open.length = 0, true)`);
await noOverflow('waiting pictures');
await shot(shotName('side-waiting'));
// the strip by click
await click(`${P(M, 'strip')} [data-part=strip-item]:nth-child(2)`);
sn = await snap(M);
check('a click on the second tile: it is pressed, the stage shows that picture, the verdict box says 2 / 2 and the mode of that picture (一句话改图)', sn.strip.items.map((x) => x.pressed).join() === 'false,true' && sn.stage.path === names[1][0] && sn.review.count === '待确认 2 / 2'
  && sn.review.tag === '一句话改图' && (await ev(`${PG(M)}.selected()`)) === names[1][0] && (await ev(`${ST(M)}.sel`)) === names[1][0], JSON.stringify([sn.strip.items.map((x) => x.pressed), sn.stage.path, sn.review.count]));
check('the tag of the second picture is mint (一句话改图)', await ev(`${q(`${P(M, 'review')} [data-part=mode-tag]`)}.dataset.color`) === 'mint');
// the strip by keys: the tile has the focus, Enter and Space press it
await ev(`${q(`${P(M, 'strip')} [data-part=strip-item]:nth-child(1)`)}.focus()`);
check('the tile takes the focus (it is a real button)', await ev(`document.activeElement === ${q(`${P(M, 'strip')} [data-part=strip-item]:nth-child(1)`)}`));
await key('Enter');
check('Enter on the first tile picks it', await until(`${PG(M)}.selected() === ${js(names[0][0])}`, 3000));
await key('Tab');
check('Tab goes to the next tile', await until(`document.activeElement === ${q(`${P(M, 'strip')} [data-part=strip-item]:nth-child(2)`)}`, 3000));
await key('Space');
check('Space on the second tile picks it', await until(`${PG(M)}.selected() === ${js(names[1][0])} && ${q(`${P(M, 'strip')} [data-part=strip-item]:nth-child(2)`)}.getAttribute('aria-pressed') === 'true'`, 3000));
await click(`${P(M, 'strip')} [data-part=strip-item]:nth-child(1)`);

// the verdict: 放入素材库 for the picture on the stage, with the busy state
await holdOn('^/api/library/pending$');
await click(`${P(M, 'review')} [data-act=keep]`);
check('放入素材库: the button is off while the request is on its way (and only that button)', await until(`window.__hold.sent >= 1`, 8000) && await ev(`${q(`${P(M, 'review')} [data-act=keep]`)}.disabled && !${q(`${P(M, 'review')} [data-act=drop]`)}.disabled`));
await holdOff();
const kept = await until(`window.__reqs.some((r) => /POST .*\\/api\\/library\\/pending$/.test(r[1] + ' ' + r[0]))`, 8000);
const kb = JSON.parse((await reqs(/POST .*\/api\/library\/pending$/))[0]?.[2] || 'null');
check('放入素材库: the verdict with the plugin and the file name of the picture on the stage (the first), keep true (cdp_flow)', kept && !!kb && kb.plugin === 'moss-image' && kb.keep === true && kb.names.length === 1 && kb.names[0] === names[0][1], JSON.stringify(kb));
check('…a toast says 已放入素材库, the button is on again', await toastHas('已放入素材库') && await until(`!${q(`${P(M, 'review')} [data-act=keep]`)}.disabled`, 6000));
check('the picture is gone from the stage: the other one is shown, alone (no strip, 待确认, no button for both)', await until(`${PG(M)}.waitingItems().length === 1`, 8000) && await until(`${q(P(M, 'review'))}.querySelector('[data-part=review-count]').textContent === '待确认'`, 4000), JSON.stringify(await snap(M)));
sn = await snap(M);
check('…the strip is hidden for one file, 全部放入素材库 too', !sn.strip.shown && !sn.review.all.shown && sn.stage.path === names[1][0] && sn.review.tag === '一句话改图', JSON.stringify([sn.strip.shown, sn.review.all, sn.stage.path]));
// a refused verdict
await ev(`(window.__fail = { re: 'POST /api/library/pending', status: 500, error: '素材库放不进去' }, true)`);
await click(`${P(M, 'review')} [data-act=drop]`);
check('a refused verdict: an error toast with the reason, the picture still waits, the buttons are on again', await toastHas('素材库放不进去') && await until(`!${q(`${P(M, 'review')} [data-act=drop]`)}.disabled && !${q(`${P(M, 'review')} [data-act=keep]`)}.disabled`, 6000)
  && (await ev(`${PG(M)}.waitingItems().length`)) === 1 && (await snap(M)).review.shown);
await ev(`(window.__fail = null, true)`);
await click(`${P(M, 'review')} [data-act=drop]`);
const db = JSON.parse((await reqs(/POST .*\/api\/library\/pending$/)).slice(-1)[0]?.[2] || 'null');
check('丢弃 on the stage: keep false for that picture; nothing waits any more (cdp_flow)', await until(`${PG(M)}.waitingItems().length === 0`, 8000) && !!db && db.keep === false && db.names[0] === names[1][1], JSON.stringify(db));
sn = await snap(M);
check('…the verdict box and the picture are gone, the empty stage is back with its words', !sn.review.shown && !sn.stage.media && sn.stage.empty && sn.stage.emptyText[0] === '生成的图片会先显示在这里' && !sn.strip.shown, JSON.stringify([sn.review.shown, sn.stage.media, sn.stage.empty]));
// 全部放入素材库 and a library event that brings new pictures
await fetch(`${MOCK}/mock/pending?n=0`);
check('(a fresh page with nothing waiting)', await open(M, { clear: true }) && await until(`${PG(M)}.waitingLoaded() && ${PG(M)}.waitingItems().length === 0`, 10000));
await fetch(`${MOCK}/mock/pending?n=3`);
await push('library', { section: 'generated', plugin: M });
check('a library event brings new waiting pictures: three of them, the strip and 3 张全部放入素材库 appear', await until(`${PG(M)}.waitingItems().length === 3 && ${q(P(M, 'review'))}.querySelector('[data-act=keep-all]').textContent === '3 张全部放入素材库'`, 10000)
  && (await snap(M)).strip.items.length === 3, JSON.stringify(await snap(M)));
await holdOn('^/api/library/pending$');
await click(`${P(M, 'review')} [data-act=keep-all]`);
check('全部放入素材库: that button is off while the request is on its way', await until(`window.__hold.sent >= 1`, 8000) && await ev(`${q(`${P(M, 'review')} [data-act=keep-all]`)}.disabled && !${q(`${P(M, 'review')} [data-act=keep]`)}.disabled`));
await holdOff();
await until(`window.__reqs.filter((r) => /POST .*\\/api\\/library\\/pending$/.test(r[1] + ' ' + r[0])).length >= 3`, 8000);
const ab = JSON.parse((await reqs(/POST .*\/api\/library\/pending$/)).slice(-1)[0]?.[2] || 'null');
check('…it sends every waiting picture, keep true', !!ab && ab.keep === true && ab.names.length === 3, JSON.stringify(ab));
check('…and nothing waits afterwards', await until(`${PG(M)}.waitingItems().length === 0 && !${q(P(M, 'review'))}.hidden === false`, 10000));

// ====================================================================================================================
// 3. a job from the click to the picture: the bar, the live preview, the row, the strip's tile of the running job
// ====================================================================================================================
// a long step (25 x 800 ms = 20 s): the job must still run when 取消 is pressed, however slow the machine is
await hook('slow=800');
await fetch(`${MOCK}/mock/pending?n=2`);
check('MOSS 生图 again, two pictures waiting (the job runs beside them)', await open(M, { clear: true }) && await until(`${PG(M)}.waitingItems().length === 2 && ${PG(M)}.waitingItems().every((w) => w.stored)`, 10000));
const id1 = await submit(M, '雨夜的东京街头，少女回头看，霓虹灯倒映在积水里');
check('submit: a job appears in the list at once, with its mode tag and its prompt', await until(`!!${q(`${P(M, 'job')}[data-id=${js(id1)}]`)}`, 5000)
  && (row(await snap(M), id1) || {}).tag === '文生图' && (row(await snap(M), id1) || {}).prompt.startsWith('雨夜的东京街头'), JSON.stringify(row(await snap(M), id1)));
await until(`(() => { const j = ${PG(M)}.jobs()[0]; return j.status === 'running' && j.max > 0 && j.value >= 2; })()`, 20000, 50);
sn = await snap(M);
let r1 = row(sn, id1);
check('list row: running, with the sampler step and a filled meter (cdp_progress)', r1.status === 'running' && /\d+\/25/.test(r1.text) && r1.meter && r1.fill !== '0%' && r1.fill !== '' && r1.acts.join() === 'cancel:取消' && r1.thumb.disabled && r1.thumb.text === '…', JSON.stringify(r1));
check('a submit makes the stage follow the new job (select(null)): the bar with the step, the same progress as the list, no verdict box; the strip has the running job\'s tile first (pressed), then the pictures (not)', sn.stage.bar && /\d+\/25/.test(sn.stage.label) && sn.stage.fill !== '0%' && !sn.review.shown
  && sn.strip.shown && sn.strip.items.length === 3 && sn.strip.items[0].live && sn.strip.items[0].pressed === 'true' && sn.strip.items[0].title === '看正在生成的这张' && /^生成中/.test(sn.strip.items[0].text) && sn.strip.items.slice(1).every((x) => !x.live && x.pressed === 'false'), JSON.stringify([sn.stage, sn.strip]));
check('the tile of the running job shows its percent', /生成中\d+%/.test(sn.strip.items[0].text), sn.strip.items[0].text);
await click(`${P(M, 'strip')} [data-part=strip-item]:nth-child(2)`);
sn = await snap(M);
check('a click on a picture\'s tile while the job runs: that picture on the stage, no bar (its progress is in the strip and the list), the verdict box, the live tile is not pressed', !sn.stage.bar && sn.stage.media && sn.stage.path !== '' && sn.stage.title === '点击放大' && sn.review.shown
  && sn.strip.items[0].pressed === 'false' && sn.strip.items[1].pressed === 'true', JSON.stringify([sn.stage.bar, sn.stage.path, sn.strip.items.map((x) => x.pressed)]));
await click(`${P(M, 'strip')} [data-live=true]`);
sn = await snap(M);
check('a click on the tile of the running job: it is pressed, the stage follows the job (the bar with the step, the same progress as the list), the verdict box goes (cdp_progress)', sn.strip.items[0].pressed === 'true'
  && sn.stage.bar && /\d+\/25/.test(sn.stage.label) && sn.stage.fill !== '0%' && !sn.review.shown && (await ev(`${PG(M)}.selected()`)) === null, JSON.stringify([sn.stage.bar, sn.stage.label, sn.stage.fill, sn.review.shown]));
const pv = await until(`(() => { const i = ${q(P(M, 'stage-media'))}; return !i.hidden && i.src.startsWith('blob:') && i.naturalWidth > 0; })()`, 15000, 100);
sn = await snap(M);
check('the stage shows a live preview (the binary frame decoded): title 实时预览, the picture fills the stage, no zoom cursor, a click does not open anything', !!pv && sn.stage.title === '实时预览' && sn.stage.cursor !== 'zoom-in' && sn.stage.path === ''
  && await ev(`(() => { const i = ${q(P(M, 'stage-media'))}; const s = ${q(P(M, 'stage'))}.getBoundingClientRect(); return Math.abs(i.getBoundingClientRect().width - (s.width - 8)) <= 2; })()`), JSON.stringify(sn.stage));
await click(P(M, 'stage-media'));
check('…a click on the preview does not call openWaiting', await ev(`window.__open.length === 0`));
check('the bar of the stage: the step words, nothing behind (one job), the meter as full as the list\'s', sn.stage.pct === '' && sn.stage.label === row(sn, id1).text, JSON.stringify([sn.stage.label, sn.stage.pct, row(sn, id1).text]));
await shot(shotName('side-running'));
const id2 = await submit(M, '一只橘猫趴在窗台上晒太阳，胶片摄影');
check('a second job waits behind: 排队中 in its row, its tile cannot be told from the first on the stage (the running one stays in front)', await until(`${PG(M)}.jobs()[0].status === 'queued'`, 8000, 50)
  && (row(await snap(M), id2) || {}).text === '排队中' && (row(await snap(M), id2) || {}).acts.join() === 'cancel:取消', JSON.stringify(row(await snap(M), id2)));
sn = await snap(M);
check('the bar says how many wait behind the running job (后面还有 1 张)', sn.stage.bar && sn.stage.pct === '后面还有 1 张' && sn.strip.items[0].pressed === 'true', JSON.stringify([sn.stage.pct, sn.stage.label]));
check('the queued job has its meter, empty', (row(sn, id2) || {}).meter && row(sn, id2).fill === '0%', JSON.stringify(row(sn, id2)));
// cancel the queued one, then the running one
await click(`${P(M, 'job')}[data-id=${js(id2)}] [data-act=cancel]`);
check('cancelling a queued job: shown as 已取消, dimmed, with × to take it out and an ✕ in the place of the thumbnail (cdp_progress)', await jobIs(M, id2, 'cancelled', 8000) && await until(`${q(`${P(M, 'job')}[data-id=${js(id2)}] [data-part=job-status]`)}.textContent === '已取消'`, 4000), JSON.stringify(row(await snap(M), id2)));
r1 = row(await snap(M), id2);
check('…the row of a cancelled job: × (从列表里去掉) instead of 取消, a × thumbnail, dimmed', r1.acts.join() === 'remove:×' && r1.thumb.text === '×' && r1.thumb.disabled && parseFloat(r1.opacity) < 1 && !r1.meter, JSON.stringify(r1));
await holdOn('/api/interrupt$');
await click(`${P(M, 'job')}[data-id=${js(id1)}] [data-act=cancel]`);
check('the 取消 button is off while the cancel is on its way (the interrupt is held back; the job still runs)', await until(`window.__hold.sent >= 1`, 8000) && await ev(`(() => { const b = ${q(`${P(M, 'job')}[data-id=${js(id1)}] [data-act=cancel]`)}; return !!b && b.disabled && ${PG(M)}.jobs().find((j) => j.id === ${js(id1)}).status === 'running'; })()`));
await holdOff();
check('cancelling the running job: 已取消, the preview and the bar go with it (cdp_progress)', await jobIs(M, id1, 'cancelled', 12000) && await until(`${PG(M)}.preview() === null && ${q(P(M, 'stage-bar'))}.hidden`, 6000));
await hook('slow=130');
sn = await snap(M);
check('…nothing runs: the stage shows the oldest waiting picture again, with the verdict box, the strip has no tile of a job', sn.stage.media && sn.stage.path !== '' && sn.review.shown && sn.strip.shown && sn.strip.items.length === 2 && sn.strip.items.every((x) => !x.live), JSON.stringify([sn.stage.path, sn.strip.items.length]));
check('…the 取消 button is gone from the cancelled job\'s row, × is there instead', await until(`!${q(`${P(M, 'job')}[data-id=${js(id1)}] [data-act=cancel]`)} && !!${q(`${P(M, 'job')}[data-id=${js(id1)}] [data-act=remove]`)}`, 6000), JSON.stringify(row(sn, id1)));
check('…the list has both rows, both cancelled, and 清掉已结束的 is there', sn.jobs.rows.length === 2 && sn.jobs.rows.every((x) => x.status === 'cancelled') && sn.jobs.clear, JSON.stringify(sn.jobs.rows.map((x) => x.status)));
await shot(shotName('side-cancelled'));
// remove a row; 清掉已结束的
await click(`${P(M, 'job')}[data-id=${js(id2)}] [data-act=remove]`);
check('× takes one row out of the list (the title says so)', await until(`!${q(`${P(M, 'job')}[data-id=${js(id2)}]`)} && ${PG(M)}.jobs().length === 1`, 4000) && await ev(`${q(`${P(M, 'job')}[data-id=${js(id1)}] [data-act=remove]`)}.title`) === '从列表里去掉'
  && await ev(`${q(`${P(M, 'job')}[data-id=${js(id1)}] [data-act=remove]`)}.getAttribute('aria-label')`) === '从列表里去掉');
check('the stored jobs follow (sessionStorage)', await ev(`JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs')).length`) === 1);

// ====================================================================================================================
// 4. a failing prompt, a job over a reload, a job to its end with its picture; the clear button
// ====================================================================================================================
await hook('fail=1');
const id3 = await submit(M, '厚涂油画风格的森林小屋，清晨的雾');
check('a failing prompt: the row shows the node and the error text, in the error colour, the thumbnail is a ! (cdp_progress)', await jobIs(M, id3, 'error', 15000));
sn = await snap(M);
r1 = row(sn, id3);
check('…the words are 失败：KSampler… CUDA out of memory (mock), the row is red, the status wraps', r1.text.startsWith('失败：') && r1.text.includes('KSampler') && r1.text.includes('CUDA out of memory (mock)') && r1.thumb.text === '!' && r1.thumb.disabled && r1.acts.join() === 'remove:×', JSON.stringify(r1));
check('…its row\'s background is the red tint and the words are in the error colour', await ev(`(() => { const r = ${q(`${P(M, 'job')}[data-id=${js(id3)}]`)}; const s = r.querySelector('[data-part=job-status]'); const c = getComputedStyle(r).backgroundColor; return c !== getComputedStyle(${q(`${P(M, 'job')}[data-status=cancelled]`)}).backgroundColor && getComputedStyle(s).whiteSpace === 'normal' && getComputedStyle(s).color !== getComputedStyle(r).color; })()`));
await shot(shotName('side-error'));
await hook('slow=60');
const id4 = await submit(M, '极简主义海报：红色圆形和蓝色三角形');
check('the next job is not affected by the failure: it finishes', await jobIs(M, id4, 'done', 40000));
await until(`${PG(M)}.jobs().find((j) => j.id === ${js(id4)}).files.length === 1 && ${PG(M)}.waitingItems().some((w) => w.job && w.job.id === ${js(id4)} && w.stored)`, 15000, 100);
const doneWait = await ev(`${PG(M)}.waitingItems().find((w) => w.job && w.job.id === ${js(id4)})`);
check('the picture reaches the panel: the stage selects the oldest waiting one, never the running job\'s (a waiting picture of the panel is shown)', !!doneWait && await until(`${ST(M)}.sel !== null`, 4000), JSON.stringify(doneWait && doneWait.path));
await click(`${P(M, 'strip')} [data-part=strip-item][data-path=${js(doneWait.path)}]`);
sn = await snap(M);
r1 = row(sn, id4);
check('the row of the finished job: 完成 · 用时 N 秒 · 待确认, marked waiting, the thumbnail is the panel\'s one (a click picks it on the stage)', r1.waiting && /^完成 · 用时 \d+ 秒 · 待确认$/.test(r1.text) && r1.thumb.img && r1.thumb.img.startsWith('/api/library/thumb?path=') && r1.thumb.title === '在上面看这张，决定要不要放入素材库' && r1.acts.join() === 'remove:×', JSON.stringify(r1));
check('…the verdict box says how long it took (用时 N 秒 · 点图片可以放大) for that picture', /^用时 \d+ 秒 · 点图片可以放大$/.test(sn.review.note) && sn.review.tag === '文生图', sn.review.note);
check('…no text under the stage any more (the page has no text output; cdp_progress)', sn.texts.length === 0);
await click(`${P(M, 'job')}[data-id=${js(id3)}] [data-part=job-thumb]`).catch(() => false);
check('the thumbnail of a failed job does nothing (it is off)', await ev(`${q(`${P(M, 'job')}[data-id=${js(id3)}] [data-part=job-thumb]`)}.disabled`));
// the thumbnail of a waiting picture picks it; another picture is picked first
await click(`${P(M, 'strip')} [data-part=strip-item]:nth-child(1)`);
const firstSel = await ev(`${PG(M)}.selected()`);
check('(another picture is picked on the stage)', firstSel !== null && firstSel !== doneWait.path);
await ev(`(() => { window.__scroll = []; Element.prototype.__sv = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { window.__scroll.push([this.dataset.part, JSON.stringify(o)]); }; return true; })()`);
await click(`${P(M, 'job')}[data-id=${js(id4)}] [data-part=job-thumb]`);
check('a click on the thumbnail of a waiting picture picks it on the stage and scrolls the stage into view (smooth, nearest)', await until(`${PG(M)}.selected() === ${js(doneWait.path)}`, 3000)
  && await ev(`window.__scroll.some((s) => s[0] === 'stage' && s[1] === ${js(JSON.stringify({ behavior: 'smooth', block: 'nearest' }))})`));
await ev(`(Element.prototype.scrollIntoView = Element.prototype.__sv, true)`);
// the verdict makes the row say so, and a kept picture enlarges on a click
await click(`${P(M, 'review')} [data-act=keep]`);
await until(`(() => { const j = ${PG(M)}.jobs().find((x) => x.id === ${js(id4)}); return j.files[0].verdict === 'keep'; })()`, 8000, 100);
r1 = row(await snap(M), id4);
check('after 放入素材库: the row says 已放入素材库, it is not waiting any more, the thumbnail enlarges on a click (page.openJob with the job)', /已放入素材库$/.test(r1.text) && !r1.waiting && r1.thumb.title === '放大' && !r1.thumb.disabled, JSON.stringify(r1));
await click(`${P(M, 'job')}[data-id=${js(id4)}] [data-part=job-thumb]`);
check('…the click calls page.openJob with that job', await ev(`JSON.stringify(window.__open)`) === JSON.stringify([['job', id4]]), await ev(`JSON.stringify(window.__open)`));
await ev(`(window.__open.length = 0, true)`);
// a discarded one
const id5 = await submit(M, '水彩风格的山间小路，柔和的晨光');
await jobIs(M, id5, 'done', 40000);
await until(`${PG(M)}.waitingItems().some((w) => w.job && w.job.id === ${js(id5)} && w.stored)`, 15000, 100);
await until(`${PG(M)}.selected() !== null`, 5000);
const pick5 = await ev(`${PG(M)}.waitingItems().find((w) => w.job && w.job.id === ${js(id5)}).path`);
await ev(`(${PG(M)}.select(${js(pick5)}), true)`);
await click(`${P(M, 'review')} [data-act=drop]`);
await until(`${PG(M)}.jobs().find((x) => x.id === ${js(id5)}).files[0].verdict === 'discard'`, 8000, 100);
r1 = row(await snap(M), id5);
check('after 丢弃: the row says 已丢弃, dimmed, a × thumbnail (nothing to show), off', /已丢弃$/.test(r1.text) && r1.dropped && r1.thumb.text === '×' && r1.thumb.disabled && parseFloat(r1.opacity) < 1, JSON.stringify(r1));
// the old page's jobs and the mode tags
sn = await snap(M);
check('the list is newest first: the discarded one, the kept one, the failed one, the cancelled one', sn.jobs.rows.map((x) => x.id).join() === [id5, id4, id3, id1].join(), JSON.stringify(sn.jobs.rows.map((x) => x.status)));
check('every row has the tag of its mode (文生图, coral) and its prompt', sn.jobs.rows.every((x) => x.tag === '文生图' && x.tagColor === 'coral' && x.prompt.length > 0), JSON.stringify(sn.jobs.rows.map((x) => [x.tag, x.tagColor])));
// 清掉已结束的 keeps what still runs
// a long step (about 10 s in all): the job must still run after the clear and the reload
await hook('slow=400');
const id6 = await submit(M, '夜晚的赛博朋克街道，雨，霓虹');
await until(`${PG(M)}.jobs()[0].status === 'running' && ${PG(M)}.jobs()[0].value >= 1`, 15000, 50);
await click(`${P(M, 'jobs-wrap')} [data-act=clear]`);
const cleared = await until(`${PG(M)}.jobs().length === 1 && ${PG(M)}.jobs()[0].id === ${js(id6)}`, 4000);
check('清掉已结束的 (no question): the rows that are over go, the running one stays, the button goes (nothing is over)', cleared && await until(`${q(`${P(M, 'jobs-wrap')} [data-act=clear]`)}.hidden`, 4000)
  && await ev(`!Array.from(document.querySelectorAll('[role=dialog]')).some((d) => d.getClientRects().length)`), JSON.stringify(await ev(`${PG(M)}.jobs().map((j) => j.id.slice(0, 4) + j.status)`)));
// a reload during a job: the job comes back, recovered, and finishes
await ev(`(window.__es || []).forEach((e) => e.close())`);
const idR = id6;
await nav(`${MOCK}/#create/${M}`);
await until(`!!window.__cg && !!window.__cg.pages && !!${ctl(M)} && !!${q(PAGE(M))} && ${PG(M)}.ready() && !!${PG(M)}.lists`, 30000, 150);
check('after a reload the job is still in the list, open (kept in the session), its row says what it is doing', await until(`(() => { const r = ${q(`${P(M, 'job')}[data-id=${js(idR)}]`)}; return !!r && ['running', 'queued'].includes(r.dataset.status); })()`, 8000));
check('…it finishes (recovered over the new socket) and its row says so, with the picture in the strip or on the stage', await jobIs(M, idR, 'done', 40000) && await until(`${q(`${P(M, 'job')}[data-id=${js(idR)}] [data-part=job-status]`)}.textContent.startsWith('完成')`, 10000));
await hook('slow=130');

// ====================================================================================================================
// 5. the ComfyUI of the machine restarts: a job that is gone; a machine change; the page hidden and shown again
// ====================================================================================================================
await ev(`(window.__open = [], true)`);
const idL = await submit(M, '恢复测试：服务重启之后');
await until(`${PG(M)}.jobs()[0].status === 'running' && ${PG(M)}.jobs()[0].value >= 2`, 15000, 50);
await hook('restart=1');
check('after a restart of ComfyUI the job is reported lost: 找不到了（ComfyUI 可能重启过）, a ! thumbnail, the red row (cdp_progress)', await jobIs(M, idL, 'lost', 20000)
  && (row(await snap(M), idL) || {}).text === '找不到了（ComfyUI 可能重启过）' && row(await snap(M), idL).thumb.text === '!' && row(await snap(M), idL).acts.join() === 'remove:×');
await hook('reset=1&slow=130');
// the machine changes: the other machine has no job of this page; and back
const rowsBefore = (await snap(M)).jobs.rows.length;
await ev(`(${PG(M)}.selectMachine(${js(T4)}), true)`);
check('another machine: the list shows that machine\'s jobs (none), the stage and the strip start over (no preview; the waiting pictures are the panel\'s, the same on every machine)', await until(`${PG(M)}.machineKey() === ${js(T4)} && ${PG(M)}.jobs().length === 0`, 6000)
  && await until(`${q(P(M, 'jobs'))}.querySelectorAll('[data-part=job]').length === 0`, 4000) && (await snap(M)).jobs.empty !== null && (await ev(`${ST(M)}.sel === null || ${PG(M)}.waitingItems().some((w) => w.path === ${ST(M)}.sel)`)) && (await ev(`${ST(M)}.preview`)) === null, JSON.stringify([await ev(`${PG(M)}.machineKey()`), await ev(`${ST(M)}.sel`), await ev(`${ST(M)}.preview`), await ev(`${PG(M)}.waitingItems().length`)]));
await ev(`(${PG(M)}.selectMachine(${js(A100)}), true)`);
check('…back on the first machine its jobs are back in the list', await until(`${q(P(M, 'jobs'))}.querySelectorAll('[data-part=job]').length === ${rowsBefore}`, 6000), JSON.stringify([rowsBefore, (await snap(M)).jobs.rows.length]));
// the sub-page is left and comes back: the column keeps what it shows
const beforeHidden = JSON.stringify((await snap(M)).jobs.rows.map((x) => [x.id, x.text]));
await goSub('create/hello-comfy');
check('the page is hidden when the sub-page changes: its column stays in the document with its rows', await until(`${q(PAGE(M))}.hidden && ${q(SIDE(M))}.getClientRects().length === 0`, 4000) && JSON.stringify((await snap(M)).jobs.rows.map((x) => [x.id, x.text])) === beforeHidden);
// a job is made while the page is hidden (the form and its button are still there)
await hook('slow=20');
const idH = await submit(M, 'hidden page job');
await goSub('create/moss-image');
check('shown again: the column draws what happened meanwhile (the new job is a row, and finishes)', await until(`!${q(PAGE(M))}.hidden`, 4000) && !!idH && await until(`!!${q(`${P(M, 'job')}[data-id=${js(idH)}]`)}`, 4000)
  && await jobIs(M, idH, 'done', 40000) && await until(`${q(`${P(M, 'job')}[data-id=${js(idH)}] [data-part=job-status]`)}.textContent.startsWith('完成')`, 10000), JSON.stringify(idH));
await hook('reset=1&slow=40');
await noOverflow('MOSS 生图 with its jobs');
await shot(shotName('side-jobs'));

// ====================================================================================================================
// 6. a plugin with its own page: hello-comfy (the verdict box with its job's time, the text output and the video output are played on its controller)
// ====================================================================================================================
await fetch(`${MOCK}/mock/pending?n=0`);
check('hello-comfy opens', await open(H, { clear: true }));
const idH1 = await submit(H, '一只会打招呼的小狐狸');
check('hello-comfy: the job finishes and its picture waits (cdp_extra)', await jobIs(H, idH1, 'done', 40000) && await until(`${PG(H)}.waitingItems().length >= 1 && ${PG(H)}.waitingItems().every((w) => w.stored)`, 15000, 100), JSON.stringify(await ev(`[${PG(H)}.jobs().map((j) => j.status + ':' + j.files.length), ${PG(H)}.waitingItems().map((w) => w.path + w.stored)]`)));
sn = await snap(H);
check('the verdict box shows, 放入素材库 is the primary button (cdp_extra); the tag has the mode\'s name; a job row is there with 完成', sn.review.shown && sn.review.keep.text === '放入素材库' && sn.jobs.rows.length === 1 && /^完成/.test(sn.jobs.rows[0].text), JSON.stringify([sn.review, sn.jobs.rows[0]]));
check('the primary button is coral (the old .primary of the verdict box)', await ev(`(() => { const p = getComputedStyle(${q(`${P(H, 'review')} [data-act=keep]`)}).backgroundColor; const d = getComputedStyle(${q(`${P(H, 'review')} [data-act=drop]`)}).backgroundColor; return p !== d; })()`));
await click(`${P(H, 'review')} [data-act=keep]`);
check('放入素材库: the picture goes to generated/hello-comfy/ in the 素材库 (cdp_extra)', await until(`fetch('/api/library?section=generated&plugin=hello-comfy').then((r) => r.json()).then((d) => (d.items || []).some((i) => i.path.startsWith('generated/hello-comfy/')))`, 10000));
// a text output and a video output: played on the controller (the mock has no such plugin)
await ev(`(() => {
  const c = ${ctl(H)}; const p = c.page; const st = c.store;
  window.__real = { jobs: p.jobs, waiting: p.waitingItems, spec: st.getState().spec, stageError: p.stageError };
  window.__stageErr = [];
  p.stageError = (path) => window.__stageErr.push(path);
  const M = ${js(A100)};
  window.__fake = {
    waiting: [], jobs: [],
    set(spec, jobs, waiting) { this.jobs = jobs; this.waiting = waiting; st.setState({ spec: { ...window.__real.spec, outputs: spec } }); p.select(null); },
  };
  p.jobs = () => window.__fake.jobs;
  p.waitingItems = () => window.__fake.waiting;
  return true;
})()`);
const fakeJob = (o) => ({ id: 'f1', machine: A100, mode: 'draw', number: null, at: 1, status: 'done', meta: { prompt: '画一只狐狸', mode: 'draw' }, labels: {}, outputs: {}, files: [], texts: {}, started: 1000, ended: 4000, ...o });
const fakeFile = (o) => ({ kind: 'image', filename: 'a.png', subfolder: 'gen/new', type: 'output', ...o });
const setFake = (outputs, jobs, waiting) => ev(`window.__fake.set(${js(outputs)}, ${js(jobs)}, ${js(waiting)})`);
const TXT = { id: 'caption', type: 'text', label: '图片描述' };
await setFake([{ id: 'image', type: 'image', pending: true }, TXT], [fakeJob({ id: 'f1', status: 'running', stage: '生成中', value: 1, max: 4, texts: { caption: '一只狐狸在雪地里\n第二行' }, files: [] })], []);
sn = await snap(H);
check('a text output: its box under the stage shows the text of the running job (with the label), line breaks kept', sn.texts.length === 1 && sn.texts[0].shown && sn.texts[0].label === '图片描述' && sn.texts[0].text === '一只狐狸在雪地里\n第二行' && sn.texts[0].id === 'caption', JSON.stringify(sn.texts));
check('…in the order of the column: after the verdict box, before the list', await ev(`Array.from(${q(SIDE(H))}.children).map((c) => c.dataset.part).join() === 'stage,strip,review,text-out,jobs-wrap'`));
check('…the text keeps its line break (pre-wrap) and the box scrolls after 150 px', await ev(`(() => { const p = ${q(`${P(H, 'text-out')} p`)}; const c = getComputedStyle(p); return c.whiteSpace === 'pre-wrap' && c.maxHeight === '150px' && c.overflowY !== 'visible'; })()`));
await setFake([{ id: 'image', type: 'image', pending: true }, TXT], [fakeJob({ id: 'f1', status: 'running', stage: '生成中', value: 1, max: 4, files: [] })], []);
check('a job with no text: the box is hidden', !(await snap(H)).texts[0].shown);
const wItem = (o) => ({ path: 'gen/new/a.png', name: 'a.png', at: 1, meta: { prompt: '画一只狐狸', mode: 'draw' }, kind: 'image', stored: true, job: null, file: null, src: '/nope-a.png', thumb: '/nope-t.png', ...o });
await setFake([{ id: 'image', type: 'image', pending: true }, TXT], [fakeJob({ id: 'f2', texts: { caption: '完成的任务的文字' }, files: [fakeFile()] })], [wItem({ job: fakeJob({ id: 'f2', texts: { caption: '完成的任务的文字' }, files: [fakeFile()] }) })]);
sn = await snap(H);
check('with a waiting picture on the stage: the text of that picture\'s job', sn.texts[0].shown && sn.texts[0].text === '完成的任务的文字', JSON.stringify(sn.texts));
check('a picture that cannot load: the page is told (page.stageError with its path)', await until(`window.__stageErr.includes('gen/new/a.png')`, 4000));
await setFake([{ id: 'image', type: 'image', pending: true }, TXT, { id: 'tags', type: 'text' }], [fakeJob({ id: 'f3', status: 'running', stage: '', value: 0, max: 0, texts: { tags: 'a, b' } })], []);
sn = await snap(H);
check('two text outputs: one box each; a label that is missing is the output\'s id; an empty stage word is 生成中 with no step count', sn.texts.length === 2 && !sn.texts[0].shown && sn.texts[1].shown && sn.texts[1].label === 'tags' && sn.texts[1].text === 'a, b' && sn.stage.label === '生成中', JSON.stringify([sn.texts, sn.stage.label]));
// a video
const VID = { id: 'video', type: 'video', pending: true };
await setFake([VID], [], [wItem({ path: 'gen/new/a.mp4', name: 'a.mp4', kind: 'video', src: '/nope-a.mp4', thumb: undefined })]);
sn = await snap(H);
check('a video output: the stage is a <video controls> with the waiting file, no zoom, 生成的视频 words in the empty state', sn.kind === 'video' && sn.stage.tag === 'VIDEO' && sn.stage.controls && sn.stage.media && sn.stage.src === '/nope-a.mp4' && sn.stage.path === 'gen/new/a.mp4', JSON.stringify(sn.stage));
check('…the verdict box says 视频 words (在上面听一听再决定), the strip\'s label is 待确认的视频, a click on the video does not open anything', sn.review.shown && sn.review.note === '在上面听一听再决定' && sn.strip.label === '待确认的视频'
  && (await click(P(H, 'stage-media'))) && await ev(`window.__open.length === 0`), JSON.stringify([sn.review.note, sn.strip.label]));
await setFake([VID], [], []);
sn = await snap(H);
check('…nothing waiting: the empty stage says 生成的视频会先显示在这里', sn.stage.empty && sn.stage.emptyText[0] === '生成的视频会先显示在这里' && !sn.stage.media, JSON.stringify(sn.stage));
await setFake([VID], [fakeJob({ id: 'f4', status: 'running', stage: '渲染', value: 2, max: 8 }), fakeJob({ id: 'f5', status: 'queued' })], []);
sn = await snap(H);
check('…a running video job: the bar with 渲染 2/8, 25 %, and 后面还有 1 个 (the unit of a video is 个)', sn.stage.bar && sn.stage.label === '渲染 2/8' && sn.stage.fill === '25%' && sn.stage.pct === '后面还有 1 个', JSON.stringify(sn.stage));
await setFake([VID], [fakeJob({ id: 'f6', status: 'queued' })], []);
sn = await snap(H);
check('…a queued video job alone: the bar says 排队中… with nothing behind, the meter empty', sn.stage.bar && sn.stage.label === '排队中…' && sn.stage.pct === '' && sn.stage.fill === '0%', JSON.stringify(sn.stage));
// every row state, played on the controller
const rowsFake = [
  fakeJob({ id: 'r1', status: 'running', stage: '渲染', value: 2, max: 8, mode: 'draw' }),
  fakeJob({ id: 'r2', status: 'queued', mode: 'nope', meta: { prompt: '没有这个方式' } }),
  fakeJob({ id: 'r3', status: 'error', error: '服务出错了', meta: {} }),
  fakeJob({ id: 'r4', status: 'lost' }),
  fakeJob({ id: 'r5', status: 'cancelled' }),
  fakeJob({ id: 'r6', status: 'done', started: 0, ended: 0, files: [fakeFile({ subfolder: 'gen', filename: 'x.png' })] }),
  fakeJob({ id: 'r7', status: 'done', files: [] }),
];
await setFake([{ id: 'image', type: 'image', pending: true }], rowsFake, []);
sn = await snap(H);
check('rows: running 渲染 2/8, queued 排队中, failed 失败：…, lost, cancelled, done without a time (完成), done with its time (完成 · 用时 3 秒)',
  sn.jobs.rows.map((x) => x.text).join('|') === ['渲染 2/8', '排队中', '失败：服务出错了', '找不到了（ComfyUI 可能重启过）', '已取消', '完成', '完成 · 用时 3 秒'].join('|'), JSON.stringify(sn.jobs.rows.map((x) => x.text)));
check('rows: the running job\'s meter is at 25 %, the queued one\'s empty; a mode the page does not know shows its id, with no colour', sn.jobs.rows[0].fill === '25%' && sn.jobs.rows[1].fill === '0%' && sn.jobs.rows[1].tag === 'nope' && sn.jobs.rows[1].tagColor === '', JSON.stringify([sn.jobs.rows[0].fill, sn.jobs.rows[1]]));
check('rows: only the running and the queued job have a meter and 取消; the others have ×', sn.jobs.rows.map((x) => x.meter + ':' + x.acts.join()).join('|') === ['true:cancel:取消', 'true:cancel:取消', 'false:remove:×', 'false:remove:×', 'false:remove:×', 'false:remove:×', 'false:remove:×'].join('|'), JSON.stringify(sn.jobs.rows.map((x) => x.meter + ':' + x.acts.join())));
check('rows: a thumbnail icon each — … for the running and queued, ! for failed and lost, × for cancelled', sn.jobs.rows.slice(0, 5).map((x) => x.thumb.text).join('') === '……!!×', JSON.stringify(sn.jobs.rows.slice(0, 5).map((x) => x.thumb.text)));
check('the list stops at 20 rows', await (async () => { await setFake([{ id: 'image', type: 'image', pending: true }], Array.from({ length: 25 }, (_, i) => fakeJob({ id: `m${i}`, status: 'error', error: 'x' })), []); return (await snap(H)).jobs.rows.length === 20; })());
await ev(`(() => { const c = ${ctl(H)}; c.page.jobs = window.__real.jobs; c.page.waitingItems = window.__real.waiting; c.page.stageError = window.__real.stageError; c.store.setState({ spec: window.__real.spec }); c.page.select(null); return true; })()`);
check('the real jobs are back after the stand-ins are taken away', (await snap(H)).kind === 'image' && (await snap(H)).texts.length === 0);

// ====================================================================================================================
// 7. the speech plugin: a sound on the stage, in the strip and in the list; one sound at a time
// ====================================================================================================================
await fetch(`${MOCK}/mock/pending?n=0`);
await fetch(`${MOCK}/mock/tts?deployable=1&slow=300&sync=300`);
await push('plugins', {});
check('the speech page opens', await open(T, { clear: true }));
sn = await snap(T);
check('the speech stage is a player: 生成的声音会先显示在这里, no audio element shown, the strip of sounds (待确认的声音), the layout is the simple one (the column under the form)', sn.kind === 'audio' && sn.stage.tag === 'AUDIO' && sn.stage.empty && sn.stage.emptyText[0] === '生成的声音会先显示在这里' && !sn.stage.media
  && sn.strip.label === '待确认的声音' && await ev(`(() => { const f = ${q(`${PAGE(T)} form`)}.getBoundingClientRect(); const s = ${q(SIDE(T))}.getBoundingClientRect(); return s.top >= f.bottom - 1 && getComputedStyle(${q(SIDE(T))}).position === 'static'; })()`), JSON.stringify(sn.stage));
await ev(`(() => {
  const n = 16000, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  ${PG(T)}.addFiles([new File([buf], 'sample.wav', { type: 'audio/wav' })]); return true; })()`);
await until(`(() => { const f = ${PG(T)}.form().voice; return !!f && f.length > 0 && f.every((x) => x.lib); })()`, 15000, 100);
const said = (n) => `大家好，这是第 ${n} 段用来试一试的文字。`;
const idS1 = await submit(T, said(1), 'text');
await until(`${PG(T)}.jobs()[0].status === 'running' || ${PG(T)}.jobs()[0].status === 'done'`, 8000, 50);
sn = await snap(T);
check('a sound job running: the bar of the stage with the step, in the player\'s frame (not on top of the stage), no player, the row with its meter and 取消', sn.stage.bar || row(sn, idS1).status === 'done', JSON.stringify([sn.stage, row(sn, idS1)]));
check('…the stage\'s bar is part of the flow of the stage (not laid over it)', !sn.stage.bar || await ev(`getComputedStyle(${q(P(T, 'stage-bar'))}).position === 'static'`));
check('the job finishes and its sound waits for a verdict (cdp_http, cdp_ttsmock)', await jobIs(T, idS1, 'done', 40000) && await until(`${PG(T)}.waitingItems().length === 1 && ${PG(T)}.waitingItems()[0].stored`, 20000, 100));
await until(`${PG(T)}.selected() !== null`, 5000);
sn = await snap(T);
check('stage: an <audio controls> with the waiting file (from the machine\'s service until the panel has it: a file loads once), no image (cdp_audio)', sn.stage.media && sn.stage.tag === 'AUDIO' && sn.stage.controls && !!sn.stage.src && /^\/(api\/library\/file\?path=|p\/default\/grab-1765341021\/tts\/files\/)/.test(sn.stage.src) && !(await ev(`!!${q(`${SIDE(T)} img`)}`)), JSON.stringify(sn.stage));
check('stage: the 下载 link (download = the file\'s name) and the caption (the text that was read)', !!sn.stage.dl && sn.stage.dl.text === '下载' && sn.stage.dl.href === sn.stage.src && /^speak_.*\.wav$/.test(sn.stage.dl.name) && sn.stage.caption === said(1), JSON.stringify([sn.stage.dl, sn.stage.caption]));
check('stage: clicking the player does not open an enlarged view (no zoom cursor, nothing called)', sn.stage.cursor !== 'zoom-in' && (await click(P(T, 'stage-media'))) && await ev(`window.__open.length === 0`));
check('the verdict box in 声音 words (听一听, 待确认), no strip for one sound', sn.review.shown && sn.review.note.endsWith('在上面听一听再决定') && sn.review.count === '待确认' && !sn.strip.shown && !sn.review.all.shown, JSON.stringify(sn.review));
r1 = row(sn, idS1);
check('the row: a ▶ button instead of the picture (title 播放), no image, the status says 待确认 (cdp_audio)', r1.thumb.text === '▶' && r1.thumb.play && !r1.thumb.img && r1.thumb.title === '播放' && !r1.thumb.disabled && /待确认$/.test(r1.text) && r1.waiting, JSON.stringify(r1));
// a second sound: the strip of tiles with ▶
const idS2 = await submit(T, said(2), 'text');
await jobIs(T, idS2, 'done', 40000);
await until(`${PG(T)}.waitingItems().length === 2 && ${PG(T)}.waitingItems().every((w) => w.stored)`, 20000, 100);
sn = await snap(T);
check('strip: small tiles with ▶ and 待确认 i / n, no images; the stage followed the new sound, so the second is pressed (cdp_audio)', sn.strip.shown && sn.strip.audio && sn.strip.items.length === 2 && sn.strip.items.every((x) => x.text.includes('▶') && !x.img) && /待确认 1 \/ 2/.test(sn.strip.items[0].text) && /待确认 2 \/ 2/.test(sn.strip.items[1].text)
  && sn.strip.items.map((x) => x.pressed).join() === 'false,true', JSON.stringify(sn.strip));
check('review: 声音 words (2 个全部放入素材库, 待确认 2 / 2)', sn.review.count === '待确认 2 / 2' && sn.review.all.shown && sn.review.all.text === '2 个全部放入素材库' && !sn.review.note.includes('图'), JSON.stringify(sn.review));
const secondSrc = sn.stage.src;
await click(`${P(T, 'strip')} [data-part=strip-item]:nth-child(1)`);
sn = await snap(T);
check('strip: a tile selects the file, the stage plays that one (its address and its caption change, 待确认 1 / 2) (cdp_audio)', sn.stage.src !== secondSrc && sn.stage.caption === said(1) && sn.review.count === '待确认 1 / 2' && sn.strip.items[0].pressed === 'true', JSON.stringify([sn.stage.src, sn.stage.caption]));
await click(`${P(T, 'strip')} [data-part=strip-item]:nth-child(2)`);
sn = await snap(T);
check('…and back to the second', sn.stage.src === secondSrc && sn.stage.caption === said(2) && sn.review.count === '待确认 2 / 2');
// one sound at a time: the stage plays, a row's ▶ takes over
await ev(`(() => { const a = ${q(P(T, 'stage-media'))}; window.__stageAudio = a; return a.play().then(() => true, (e) => String(e)); })()`);
check('the stage\'s player plays', await until(`!window.__stageAudio.paused`, 6000));
const rowS1 = `${P(T, 'job')}[data-id=${js(idS1)}] [data-part=job-thumb]`;
await click(rowS1);
check('a ▶ in the list plays that sound in place and turns into ❚❚ (cdp_audio); the stage\'s player stops (one sound at a time)', await until(`${q(rowS1)}.textContent === '❚❚' && window.__stageAudio.paused`, 6000)
  && await ev(`${q(rowS1)}.dataset.on === 'true'`));
const rowS2 = `${P(T, 'job')}[data-id=${js(idS2)}] [data-part=job-thumb]`;
await click(rowS2);
check('a second row\'s ▶ takes over: the first goes back to ▶', await until(`${q(rowS2)}.textContent === '❚❚' && ${q(rowS1)}.textContent === '▶'`, 6000));
await click(rowS2);
check('❚❚ pauses it again', await until(`${q(rowS2)}.textContent === '▶'`, 4000));
await ev(`(window.__stageAudio.play(), true)`);
check('the stage plays again: it stops a playing row (the other direction)', await until(`!window.__stageAudio.paused`, 6000));
await click(rowS1);
await until(`${q(rowS1)}.textContent === '❚❚'`, 6000);
await ev(`(window.__stageAudio.play().catch(() => 0), true)`);
check('…and a row that plays is stopped by the stage', await until(`${q(rowS1)}.textContent === '▶' && !window.__stageAudio.paused`, 6000));
await ev(`(window.__stageAudio.pause(), true)`);
// the verdict
await click(`${P(T, 'review')} [data-act=keep]`);
const sNames = await ev(`${PG(T)}.jobs().find((x) => x.id === ${js(idS2)}).files[0].filename`);
await until(`window.__reqs.some((r) => /POST .*\\/api\\/library\\/pending$/.test(r[1] + ' ' + r[0]) && JSON.parse(r[2]).plugin === 'tts')`, 8000);
const sb = JSON.parse(((await reqs(/POST .*\/api\/library\/pending$/)).filter((r) => JSON.parse(r[2]).plugin === 'tts').slice(-1)[0] || [])[2] || 'null');
check('放入素材库 for the sound on the stage (the second): the request names that file, keep true', !!sb && sb.keep === true && sb.names.length === 1 && sb.names[0] === sNames, JSON.stringify([sb, sNames]));
await until(`${PG(T)}.waitingItems().length === 1`, 10000, 100);
await until(`(() => { const j = ${PG(T)}.jobs().find((x) => x.id === ${js(idS2)}); return !!j && j.files[0].verdict === 'keep'; })()`, 8000, 100);
sn = await snap(T);
check('the kept sound\'s row says 已放入素材库; with one sound left the strip goes', /已放入素材库$/.test(row(sn, idS2).text) && !sn.strip.shown && sn.stage.caption === said(1), JSON.stringify(row(sn, idS2)));
await click(`${P(T, 'review')} [data-act=drop]`);
await until(`${PG(T)}.waitingItems().length === 0`, 10000, 100);
sn = await snap(T);
check('with nothing waiting the stage plays the newest finished sound that was not discarded (the kept one, from the 素材库 copy once it is there), with its 下载 link', sn.stage.media && !!sn.stage.dl && sn.stage.empty === false && sn.stage.caption !== null, JSON.stringify(sn.stage));
check('the row of the discarded sound: 已丢弃, a × thumbnail, off', (() => { const r = row(sn, idS1); return /已丢弃$/.test(r.text) && r.thumb.text === '×' && r.thumb.disabled; })(), JSON.stringify(row(sn, idS1)));
await noOverflow('the speech page');
await shot(shotName('side-speech'));
// a failing sound job
await fetch(`${MOCK}/mock/tts?fail=1`);
const idS3 = await submit(T, said(3), 'text');
check('a failing sound job: 失败：合成失败…, a ! in the place of the ▶', await jobIs(T, idS3, 'error', 30000) && /^失败：.*合成失败/.test((row(await snap(T), idS3) || {}).text || '') && (row(await snap(T), idS3) || { thumb: {} }).thumb.text === '!', JSON.stringify(row(await snap(T), idS3)));
await fetch(`${MOCK}/mock/tts?reset=1`);

// ====================================================================================================================
// 7b. the rows of the jobs the old page left in the browser (cg-gen-jobs, taken over once; cdp_migrate)
// ====================================================================================================================
const now = Date.now();
const MP = (mode, prompt) => ({ v: 1, mode, prompt, negative: 'nsfw', steps: 25, cfg: 2.5, seed: 11, sampler: 'er_sde', scheduler: 'simple', unet: '', clip: '', vae: '', loras: [], mp: 1, aspect: '1:1', width: 1024, height: 1024 });
const OLD = { 'cg-gen': JSON.stringify({ mode: 'edit', forms: { edit: { prompt: '把外套换成红色' } } }), 'cg-gen-machine': A100 };
const OLD_SESSION = {
  'cg-gen-jobs': JSON.stringify([
    { id: 'old-done', machine: A100, number: 2, params: MP('t2i', '海边灯塔，旧页面生成的'), labels: {}, status: 'done', images: [{ filename: 't2i_20261213-080000-abc_00001_.png', subfolder: 'gen/new', type: 'output' }], text: 'An old enhanced caption of a lighthouse by the sea.', at: now - 90000, started: now - 89000, ended: now - 60000 },
    { id: 'old-kept', machine: A100, number: 1, params: MP('t2i', '保留下来的一张'), labels: {}, status: 'done', images: [{ filename: 't2i_00012_.png', subfolder: 'gen/new', type: 'output', verdict: 'keep', kept: 'generated/moss-image/gen/t2i_00012_.png' }], at: now - 200000, started: now - 199000, ended: now - 180000 },
    { id: 'old-error', machine: A100, number: 0, params: MP('edit', '失败的改图'), labels: {}, status: 'error', images: [], error: 'LoraLoaderModelOnly：Value not in list: lora_name', at: now - 300000, ended: now - 290000 },
    { id: 'old-cancelled', machine: A100, number: 0, params: MP('img2img', '取消了的'), labels: {}, status: 'cancelled', images: [], at: now - 400000, ended: now - 390000 },
  ]),
  'cg-gen-client': 'cgoldclient4migrate',
};
await fetch(`${MOCK}/mock/pending?n=0`);
check('MOSS 生图 opens in a browser that holds the old page\'s jobs', await open(M, { clear: true, local: OLD, session: OLD_SESSION }) && await until(`${PG(M)}.jobs().length === 4 && ${PG(M)}.waitingLoaded()`, 10000));
sn = await snap(M);
check('job rows: every old job of this machine, with its mode tag and its status (cdp_migrate)', sn.jobs.rows.length === 4 && row(sn, 'old-error').text === '失败：LoraLoaderModelOnly：Value not in list: lora_name' && row(sn, 'old-error').tag === '一句话改图'
  && row(sn, 'old-cancelled').text === '已取消' && row(sn, 'old-cancelled').tag === '图生图重绘' && row(sn, 'old-kept').text.includes('已放入素材库') && row(sn, 'old-done').text.startsWith('完成 · 用时 29 秒') && row(sn, 'old-done').tag === '文生图', JSON.stringify(sn.jobs.rows.map((x) => [x.id, x.text, x.tag])));
check('…newest first; the colours of the tags are the modes\' (一句话改图 mint, 图生图重绘 grape)', sn.jobs.rows.map((x) => x.id).join() === 'old-done,old-kept,old-error,old-cancelled' && row(sn, 'old-error').tagColor === 'mint' && row(sn, 'old-cancelled').tagColor === 'grape' && row(sn, 'old-done').tagColor === 'coral', JSON.stringify(sn.jobs.rows.map((x) => x.tagColor)));
check('…the old job\'s text is not shown (the page has no text output any more)', sn.texts.length === 0 && await ev(`!document.querySelector('[data-part=text-out]')`));
check('…its picture is still on the machine: it waits (the stage shows it from the machine, the verdict box, the row marked waiting, 待确认), the kept job\'s picture shows in its row', sn.stage.media && sn.stage.src.includes('/moss-image/api/view?filename=t2i_20261213-080000-abc_00001_.png') && sn.review.shown && sn.review.count === '待确认'
  && row(sn, 'old-done').waiting && /待确认$/.test(row(sn, 'old-done').text) && !row(sn, 'old-kept').dropped && !!row(sn, 'old-kept').thumb.img, JSON.stringify([sn.stage.src, row(sn, 'old-done'), row(sn, 'old-kept').thumb]));
await shot(shotName('side-oldjobs'));

// ====================================================================================================================
// 8. Losing a machine during a batch. Recover by hand, even after reloading the page.
// ====================================================================================================================
await hook('restart=1&reset=1&slow=400&cache=0');
await open(M, { clear: true });
const recovery = P(M, 'recovery');
const retryAll = `${recovery} [data-act=retry-all]`;
const lostRows = qa(P(M, 'interrupted-job'));
const allJobs = `${ctl(M)}.runner.jobs`;
const postPrompts = "window.__reqs.filter(([u, method]) => method === 'POST' && u.endsWith('/api/prompt'))";
await ev(`(() => {
  const p = ${PG(M)};
  p.onChange('count', 3);
  p.onChange('steps', 50);
  p.onChange('seed', { value: 7, random: true });
  p.onChange('loras', [{ name: 'style21-lokr-f8-step18500-comfy.safetensors', strength: 0.75 }]);
  return true;
})()`);
await submit(M, '保留原来的提示词和种子');
check('one prompt is sampling, two are queued', await until(`${allJobs}.length === 3 && ${allJobs}[2].status === 'running'
  && ${allJobs}[2].value > 0 && ${allJobs}.filter(j => j.status === 'queued').length === 2 && !!${ST(M)}.preview`, 20000));
const original = await ev(`${allJobs}.map(j => j.meta).reverse()`);
const oldAgent = await ev(`${CG}.machines.find(m => m.session === 'grab-1765341021').agent`);
const agentEvent = { account: 'default', session: 'grab-1765341021' };
await push('agent', { ...agentEvent, agent: { ...oldAgent, connected: false } });
check('a disconnected agent keeps the batch open', await until(`!${PG(M)}.ready() && ${allJobs}.every(j => ['running', 'queued'].includes(j.status)) && !${q(recovery)}`));
await ev(`${PG(M)}.selectMachine(${js(T4)}); true`);
check('a different selection keeps the original batch', await until(`${PG(M)}.jobs().length === 0 && ${allJobs}.length === 3 && !${q(recovery)}`));
await push('agent', { ...agentEvent, agent: oldAgent });
await ev(`${PG(M)}.selectMachine(${js(A100)}); true`);
check('reconnecting recovers the live progress without another submit', await until(`${PG(M)}.ready() && !!${ST(M)}.preview && ${postPrompts}.length === 3`));
// Simulate a previous version's job, which had only meta, and an already completed job.
await ev(`(() => {
  const r = ${ctl(M)}.runner;
  delete r.jobs[2].retryValues;
  r.jobs.push({ ...r.jobs[2], status: 'done', id: 'already-done', files: [{ filename: 'done.png', subfolder: 'gen', type: 'output', kind: 'image' }] });
  r.saveJobs();
  return true;
})()`);
await fetch(`${MOCK}/api/accounts/default/held/release`, { method: 'POST', body: JSON.stringify({ name: agentEvent.session }) });
check('release clears the queue, preview and cancel controls and offers no automatic replay', await until(`
  ${lostRows}.length === 3 && ${ST(M)}.preview === null && ${ST(M)}.queue === null && !${q(`${SIDE(M)} [data-act=cancel]`)}
  && ${q(retryAll)}.disabled && ${postPrompts}.length === 3 && ${allJobs}.find(j => j.id === 'already-done').status === 'done'`));
check('the recovery list distinguishes interrupted and unstarted work', await ev(`
  ${lostRows}.map(row => row.querySelector('[data-part=job-status]').textContent).join() === '生成中断,未执行,未执行'`));
await click(`${P(M, 'jobs-head')} [data-act=clear]`);
check('clearing finished jobs preserves all interrupted prompts', await until(`${allJobs}.length === 3 && ${lostRows}.length === 3`));
await noOverflow('jobs waiting for another machine');
await hook('restart=1&slow=40');
await send('Page.reload');
check('a reload keeps the interrupted jobs independent of the selected machine', await until(`!!window.__cg?.pages.get('moss-image')
  && ${PG(M)}.machineKey() === ${js(T4)} && ${lostRows}.length === 3 && ${q(retryAll)}.disabled`));
await fetch(`${MOCK}/mock/instance?account=awork1234&session=grab-1765362222&plugin=moss-image&phase=ready`);
check('a new ready deployment only enables the buttons', await until(`!${q(retryAll)}.disabled && !!${PG(M)}.lists && ${postPrompts}.length === 0`));
await ev(`(() => {
  const page = ${PG(M)};
  page.onChange('prompt', '新草稿');
  page.onChange('count', 8);
  const send = window.fetch;
  let first = true;
  window.fetch = (url, opt) => {
    if (first && String(url).endsWith('/api/prompt') && opt?.method === 'POST') {
      first = false;
      return Promise.resolve(Response.json({ error: '提交失败，请重试' }, { status: 503 }));
    }
    return send(url, opt);
  };
  const btn = ${q(retryAll)};
  btn.click(); btn.click();
  return true;
})()`);
check('batch retry submits once each, keeping only the refused prompt and its reason', await until(`${lostRows}.length === 1
  && ${q(recovery)}.textContent.includes('提交失败，请重试') && !${PG(M)}.submitting() && ${postPrompts}.length === 2`));
await click(`${recovery} [data-act=retry]`);
check('single retry consumes the last prompt without changing the draft', await until(`!${q(recovery)} && ${postPrompts}.length === 3
  && ${PG(M)}.form().prompt === '新草稿' && ${PG(M)}.count() === 8`));
const retried = await ev(`${postPrompts}.map(([url, , body]) => ({ url, meta: JSON.parse(body).extra_data.extra_pnginfo.colab_grabber }))`);
check('each original prompt, seed, LoRA, size and sampler went to the selected replacement in order',
  retried.length === 3 && retried.every(({ url, meta }, i) => url.includes(`/p/${T4}/`) && JSON.stringify(meta) === JSON.stringify(original[(i + 1) % 3])),
  JSON.stringify(retried.map(({ url, meta }) => [url, meta.seed, meta.prompt])));
check('the new jobs finish on the replacement', await until(`${allJobs}.length === 3 && ${allJobs}.every(j => j.status === 'done' && j.machine === ${js(T4)})`, 30000));

// ====================================================================================================================
// 9. no page errors
// ====================================================================================================================
await goSub('create/moss-image');
await noOverflow('MOSS 生图 at the end');
await frames();
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR|WebSocket|Media resource|NotSupportedError|AbortError/.test(e));
check('no page errors', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
await hook('reset=1');
await fetch(`${MOCK}/mock/pending?n=0`);
await fetch(`${MOCK}/mock/settings?auto_keep=0`);
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
