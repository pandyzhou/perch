// The plugin pages and the enlarged view and the 素材库 (web/src/pages/create/gen/view.tsx, registry.ts: the hooks imageActions and paramsView, and the
// controller's openWaiting / openJob): what the old checks cdp_lightbox.mjs, cdp_library.mjs, cdp_libaudio.mjs, cdp_flow.mjs, cdp_f1.mjs, cdp_extra.mjs and
// cdp_chat_c.mjs said about a page's own pictures in the enlarged view (the verdict buttons and what they do, 复用参数 filling the form and showing the page,
// 复制 of the prompt, 拿去… to another mode, another page and the chat page, the settings block with its rows, 展开 and 复制), the same from the 素材库 (a
// generated picture, an upload, a picture of a plugin that is gone or disabled), and the cards of the 素材库 (the mode tags, the pages' buttons on a picture
// and on a sound: 用作参考音色), assertion for assertion; then the states they did not play: an item whose mode is gone, a picture without params, several
// pages offering 拿去… (the menu with one entry and with several), a verdict that fails (window.__fail), a plugin disabled while the view is open, the hooks
// following a plugin that changes (tags and buttons drawn again), phone and dark, no page errors.
// The right-hand column of the page (stage, strip, job list) is another task's: the check calls `page.openWaiting(path)` and `page.openJob(job)` itself.
// usage: MOCK_CHAT=1 MOCK_EXTRA=1 MOCK_TTS=1 node web/cdp_genview.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MOCK = BASE;
await fetch(`${MOCK}/mock/pending?n=0`);
await fetch(`${MOCK}/mock/comfy?reset=1&slow=40`);
await fetch(`${MOCK}/mock/tts?reset=1`);
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const js = (s) => JSON.stringify(s);
const M = 'moss-image';
const T = 'tts';
const CHAT = 'llama-chat';
const H = 'hello-comfy';
const CG = 'window.__cg.store.getState()';
const ctl = (id) => `window.__cg.pages.get(${js(id)})`;
const PG = (id) => `${ctl(id)}.page`;
const ST = (id) => `${ctl(id)}.store.getState()`;
const PAGE = (id) => `[data-part=page][data-plugin=${id}]`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const P = (name) => `[data-part=${name}]`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? t.msg : ''; })()`);
const toastIs = (msg, ms = 6000) => until(`(() => { const t = ${CG}.toast; return !!t && t.msg === ${js(msg)}; })()`, ms);
const clearToast = () => ev(`(window.__cg.store.setState({ toast: null }), true)`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
const push = (event, data) => fetch(`${MOCK}/mock/push?event=${event}&data=${encodeURIComponent(JSON.stringify(data))}`);
const text = async (path) => (await fetch(`${MOCK}${path}`)).text();
const putFile = (id, path, body) => fetch(`${MOCK}/api/plugins/${id}/file?path=${path}`, { method: 'PUT', body });
const patchPlugin = (id, body) => fetch(`${MOCK}/api/plugins/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};

// ---------- the page: fresh storage once, a clipboard that records, the library with the pictures this check adds ----------
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try {
    const drop = () => [localStorage, sessionStorage].forEach((s) => Object.keys(s).filter((k) => /^cg-(page|gen|library|view)/.test(k)).forEach((k) => s.removeItem(k)));
    if (!sessionStorage.getItem('cg-init')) { drop(); sessionStorage.setItem('cg-init', '1'); }
  } catch (e) {}
  const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });
  // pictures the panel's library does not have (a plugin that is gone, a mode that is gone ...), put in front of the list (sessionStorage 'cg-extra' keeps them over a reload)
  window.__extra = []; try { window.__extra = JSON.parse(sessionStorage.getItem('cg-extra') || '[]'); } catch (e) {}
  const __g2 = window.fetch;
  window.fetch = (u, o) => {
    if (window.__extra.length && !(o && o.method && o.method !== 'GET') && /^\\/api\\/library\\?/.test(String(u)) && /section=generated/.test(String(u))) {
      return __g2(u, o).then(async (r) => { const j = await r.json(); j.items = window.__extra.concat(j.items); j.total += window.__extra.length;
        return new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } }); });
    }
    return __g2(u, o);
  };`,
});
/** Leave the page the way a user would: its event stream is closed first (a browser holds six connections per host). */
async function nav(url) {
  await b.ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url });
}
/** Open the panel at a hash and wait for the pages' controllers. */
async function open(hash, extra, wait = true) {
  await b.ev(extra ? `(sessionStorage.setItem('cg-extra', ${js(JSON.stringify(extra))}), true)` : `(sessionStorage.removeItem('cg-extra'), true)`).catch(() => false);
  await nav(`${MOCK}/${hash}`);
  const ok = await until(`!!window.__cg && !!window.__cg.pages && !!${ctl(M)} && ${CG}.auth === 'app' && !!${CG}.plugins && ${CG}.stream === 'open'`, 30000, 150);
  if (ok && wait) await until(`${PG(M)}.ready() && ${ST(M)}.build.state === 'ok'`, 30000, 150);
  return ok;
}

// ---------- reading the enlarged view ----------
const LB = P('lb');
const lbOpen = () => ev(`!!${q(LB)}`);
const lbState = () => ev(`(() => { const m = ${q(LB)}; if (!m) return null; const f = (s) => m.querySelector(s); const t = (s) => { const e = f(s); return e ? e.textContent : null; };
  const count = f('[data-part=lb-count]');
  return { title: t('[data-part=lb-head] h2'), name: t('[data-part=lb-name]'), meta: t('[data-part=lb-meta]'), count: count && !count.hidden ? count.textContent : '',
    acts: Array.from(m.querySelectorAll('[data-part=lb-actions] > *')).map((x) => x.textContent),
    rows: Array.from(m.querySelectorAll('.gen-lb-params > .gen-lb-fact')).map((d) => (d.className.replace('gen-lb-fact', '').trim() || 'short') + ':' + d.querySelector('dt').textContent),
    inputs: m.querySelectorAll('.gen-lb-input-row img').length,
    notes: Array.from(m.querySelectorAll('[data-part=lb-body] > p')).filter((p) => !p.matches('[data-part=lb-meta], [data-part=lb-name]')).map((p) => p.textContent) }; })()`);
const lbMenu = async () => {
  if (!(await ev(`!!${q(`${LB} [data-part=lb-more]`)}`))) return [];
  await click(`${LB} [data-part=lb-more]`);
  await sleep(200);
  const items = await ev(`${qa('[data-part=lb-menu] button')}.map((x) => x.textContent)`);
  await click(`${LB} [data-part=lb-more]`);
  await sleep(150);
  return items;
};
const lbButton = (label) => `Array.from(document.querySelectorAll('${LB} [data-part=lb-actions] button')).find((x) => x.textContent === ${js(label)})`;
const lbPress = async (label) => ev(`(() => { const x = ${lbButton(label)}; if (!x) return false; x.click(); return true; })()`);
const lbMenuPress = async (label) => {
  await click(`${LB} [data-part=lb-more]`);
  await sleep(200);
  const ok = await ev(`(() => { const x = ${qa('[data-part=lb-menu] button')}.find((y) => y.textContent === ${js(label)}); if (!x) return false; x.click(); return true; })()`);
  return ok;
};
const lbClose = async () => {
  await ev(`window.__cg.lightbox.close()`);
  await until(`!${q(LB)}`, 4000);
};
const lbReady = async () => {
  await until(`!!${q(LB)} && !!${q('img.pswp__img')}`, 8000);
  // the settings block says 读取参数… until the page's describe() has answered: the rows are there after that
  await until(`!${qa(`${LB} .gen-lb-params .gen-lb-fact dd`)}.some((d) => d.textContent === '读取参数…')`, 20000);
  await frames();
  await sleep(250);
};
/** Open a picture of the 素材库 in the enlarged view, the way a user does. */
async function openLibPicture(path) {
  await click(`${P('lib-item')}[data-path=${js(path)}] ${P('lib-thumb')}`);
  await until(`!!${q(LB)}`, 8000);
  await lbReady();
}
const libItem = (path) => `${P('lib-item')}[data-path=${js(path)}]`;
/** What a card of the 素材库 shows: its tag and the buttons of the pages. */
const cardState = (path) => ev(`(() => { const c = ${q(libItem(path))}; if (!c) return null; const tag = c.querySelector('[data-part=mode-tag]');
  return { tag: tag ? tag.textContent : null, color: tag ? tag.dataset.color : null, btns: Array.from(c.querySelectorAll('[data-part=lib-actions] button, [data-part=lib-actions] a')).filter((x) => !x.hidden).map((x) => x.textContent) }; })()`);
const waitCards = () => until(`${qa(P('lib-item'))}.length >= 8 && ${q(P('lib-grid'))}.dataset.loading !== 'true'`, 15000);

const T2I = 'generated/moss-image/gen/t2i_00012_.png';
const EDIT = 'generated/moss-image/gen/edit_00004_.png';
const PLAIN = 'generated/moss-image/ComfyUI_00001_.png';
const UPLOAD = 'uploads/cg_mq1x2.png';
const SOUND = 'uploads/小明.wav';
const GEN_SOUND = 'generated/tts/gen/speak_20261212-100000-abc.wav';
const LONG = '雨夜的东京街头，穿黄色雨衣的少女回头看，霓虹灯倒映在积水里，电影感。'.repeat(12);

const EXTRA = [
  { path: 'generated/moss-image/gen/long_0001_.png', section: 'generated', plugin: 'moss-image', kind: 'image', name: 'long_0001_.png', size: 1200000, mtime: 4000000000, width: 512, height: 512,
    params: { v: 1, plugin: 'moss-image', mode: 't2i', prompt: LONG, steps: 20 } },
  { path: 'generated/gone-plugin/gen/x_0001_.png', section: 'generated', plugin: 'gone-plugin', kind: 'image', name: 'x_0001_.png', size: 1200000, mtime: 3999999999, width: 512, height: 512,
    params: { v: 1, plugin: 'gone-plugin', mode: 'draw', prompt: '一只猫' } },
  { path: 'generated/moss-image/gen/oldmode_0001_.png', section: 'generated', plugin: 'moss-image', kind: 'image', name: 'oldmode_0001_.png', size: 1200000, mtime: 3999999998, width: 512, height: 512,
    params: { v: 1, plugin: 'moss-image', mode: 'nope', prompt: '旧的方式' } },
  { path: 'generated/hello-comfy/gen/hi_0001_.png', section: 'generated', plugin: 'hello-comfy', kind: 'image', name: 'hi_0001_.png', size: 1200000, mtime: 3999999997, width: 512, height: 512,
    params: { v: 1, plugin: 'hello-comfy', mode: 'draw', prompt: '打个招呼', form: { prompt: '打个招呼', style: 'neon', steps: 8 } } },
  { path: 'generated/hello-comfy/gen/hi_0002_.png', section: 'generated', plugin: 'hello-comfy', kind: 'image', name: 'hi_0002_.png', size: 1200000, mtime: 3999999996, width: 512, height: 512,
    params: { v: 1, plugin: 'hello-comfy', mode: 'draw', prompt: '没有表单' } },
];
const [LONGP, GONEP, OLDMODE, HI, HI2] = EXTRA.map((x) => x.path);
const FILTERS = (section) => ({ section, kind: '', plugin: '', mine: false });
/** The panel at the 素材库, with the filters of a section and the pictures of EXTRA in front of the list. */
async function openLibrary(section = 'generated', extra = EXTRA) {
  await b.ev(`localStorage.setItem('cg-library', ${js(JSON.stringify(FILTERS(section)))}); true`).catch(() => false);
  const ok = await open('#library', extra, false);
  // the view asks the pages once, when it opens: the pages of the enabled plugins must be there before a picture is enlarged
  const pagesUp = ok && await until(`[${js(M)}, ${js(H)}, ${js(T)}].every((id) => { const p = ((${CG}.plugins || {}).plugins || []).find((x) => x.id === id); return !p || !p.enabled || !!window.__cg.pages.get(id); })`, 20000);
  return ok && pagesUp && await until(`${qa(P('lib-item'))}.length >= 4 && ${q(P('lib-grid'))}.dataset.loading !== 'true'`, 15000);
}
const subNow = () => ev(`${CG}.createSub`);
const formOf = (id, mode) => ev(`${PG(id)}.form(${js(mode)})`);

// ====================================================================================================================
// 1. a page's own waiting pictures in the enlarged view: openWaiting(path), the verdict, 复用参数, 拿去…, a verdict that fails
// ====================================================================================================================
await fetch(`${MOCK}/mock/pending?n=3`);
check('the panel is up with the plugin pages', await open(`#create/${M}`));
check('three pictures wait for a verdict', await until(`${PG(M)}.waitingItems().length === 3 && ${PG(M)}.waitingLoaded()`, 15000), await ev(`${PG(M)}.waitingItems().length`));
const waitPaths = await ev(`${PG(M)}.waitingItems().map((it) => it.path)`);
const waitItems = await ev(`${PG(M)}.waitingItems().map((it) => ({ name: it.name, mode: it.meta.mode, prompt: it.meta.prompt }))`);
await ev(`(${PG(M)}.openWaiting('gen/new/not-there.png'), true)`);
await sleep(300);
check('a picture that is not waiting opens nothing', !(await lbOpen()));
await ev(`(${PG(M)}.openWaiting(${js(waitPaths[1])}), true)`);
await lbReady();
const w1 = await lbState();
check('a waiting picture: the mode\'s name as the heading, its place among the waiting ones, the note that it waits, no place or plugin before its name',
  w1 && w1.title === '一句话改图' && w1.count === '2 / 3' && w1.name === waitItems[1].name && /^1024 × 1024 · 待确认，还没放入素材库 · /.test(w1.meta), JSON.stringify(w1));
check('the buttons: 放入素材库 first (main), 丢弃, 下载, 复用参数 (not the main one), the 拿去… menu, no 删除 (it is not in the 素材库)',
  JSON.stringify(w1.acts) === JSON.stringify(['放入素材库', '丢弃', '下载', '复用参数', '拿去…']), JSON.stringify(w1.acts));
const wMenu = await lbMenu();
check('the 拿去… menu: the page\'s three modes, then the chat page', JSON.stringify(wMenu) === JSON.stringify(['拿去改图', '按它的构图重画', '拿去图生图', '拿去对话']), JSON.stringify(wMenu));
check('the settings of a waiting picture: its prompts in blocks of their own first, then the facts of the run',
  w1.rows[0].startsWith('text:') && w1.rows[1] === 'text:反向提示词' && w1.rows.includes('short:方式') && w1.rows.some((r) => r.startsWith('short:种子')), JSON.stringify(w1.rows));
const dl = await ev(`(() => { const a = ${q(`${LB} [data-part=lb-actions] a`)}; return a && { href: a.getAttribute('href'), download: a.download }; })()`);
check('下载 is a link to the picture with its name', dl && dl.href.includes('/api/library/file?path=') && dl.download === waitItems[1].name, JSON.stringify(dl));
await shot(shotName('waiting'));

// 复用参数 of a waiting picture: the view closes, the page shows the mode and the values, and says so
await clearToast();
await lbPress('复用参数');
check('复用参数: the view closes', await until(`!${q(LB)}`, 4000));
check('…the page is shown, in the picture\'s mode, with its prompt, the seed fixed',
  await until(`${PG(M)}.mode() === ${js(waitItems[1].mode)}`, 4000) && (await subNow()) === `create/${M}` && (await formOf(M)).prompt === waitItems[1].prompt && (await formOf(M)).seed.random === false, JSON.stringify([await subNow(), await formOf(M)]));
check('…and says so', await toastIs('已填入这张图的参数（种子已固定，改提示词或参数再生成）'), await toastNow());

// the verdict: a failing one first
await ev(`(${PG(M)}.openWaiting(${js(waitPaths[0])}), true)`);
await lbReady();
await clearToast();
await ev(`window.__fail = { re: '^POST /api/library/pending', status: 500, error: '磁盘忙' }; true`);
await lbPress('丢弃');
check('a verdict that fails: the error is said, the picture stays in the view with its place, the buttons are back',
  await until(`${CG}.toast && ${CG}.toast.type === 'error' && ${CG}.toast.msg.includes('磁盘忙')`, 6000) && (await lbState()).count === '1 / 3'
  && (await ev(`${qa(`${LB} [data-part=lb-actions] button`)}.every((x) => !x.disabled)`)) && (await ev(`${PG(M)}.waitingItems().length`)) === 3, JSON.stringify([await toastNow(), await lbState()]));
await ev(`window.__fail = null; true`);
// 放入素材库 of the first: the request with the plugin and the name; the view goes on to the next one
await clearToast();
await lbPress('放入素材库');
const keepReq = await until(`window.__reqs.filter((r) => /^POST .*\\/api\\/library\\/pending$/.test(r[1] + ' ' + r[0]) && /"keep":true/.test(r[2] || '')).length === 1`, 6000);
const keepBody = keepReq ? JSON.parse((await reqs(/^POST .*\/api\/library\/pending$/)).filter((r) => /"keep":true/.test(r[2]))[0][2]) : null;
check('放入素材库: the verdict with the plugin and the file\'s name, said in a toast', keepBody && keepBody.plugin === M && keepBody.keep === true && keepBody.names[0] === waitItems[0].name && (await toastIs('已放入素材库')), JSON.stringify(keepBody));
const w2 = await until(`${PG(M)}.waitingItems().length === 2`, 6000) && (await lbState());
check('…the view goes on to the next waiting picture: the list is two long now', w2 && w2.count === '1 / 2' && w2.name === waitItems[1].name, JSON.stringify(w2));
// 丢弃 of it, then of the last: the view closes with the last one
await lbPress('丢弃');
check('丢弃: keep false; the view shows the last one alone (no count)', await until(`${PG(M)}.waitingItems().length === 1`, 6000) && (await lbState()).count === '' && (await lbState()).name === waitItems[2].name, JSON.stringify(await lbState()));
await lbPress('丢弃');
check('the last one: the view closes, nothing waits any more', await until(`!${q(LB)} && ${PG(M)}.waitingItems().length === 0`, 6000));
const verdicts = (await reqs(/^POST .*\/api\/library\/pending$/)).map((r) => JSON.parse(r[2]).keep);
check('the verdicts were sent: a failed discard, a keep, two discards', JSON.stringify(verdicts) === JSON.stringify([false, true, false, false]), JSON.stringify(verdicts));

// ====================================================================================================================
// 2. the pictures of a tab's jobs: openJob(job)
// ====================================================================================================================
await ev(`(${ctl(M)}.setMode('t2i'), ${ctl(M)}.setValue('prompt', '一只在窗台上的猫'), ${ctl(M)}.setValue('count', 1), true)`);
await ev(`${ctl(M)}.submitClick()`);
check('a job runs and is done', await until(`${PG(M)}.jobs().some((j) => j.status === 'done') && ${PG(M)}.waitingItems().length === 1`, 20000), await ev(`JSON.stringify(${PG(M)}.jobs().map((j) => j.status))`));
const job = `${PG(M)}.jobs().find((j) => j.status === 'done')`;
await ev(`(${PG(M)}.openJob(${job}), true)`);
await sleep(400);
check('a finished job whose picture still waits for its verdict is not listed: nothing opens', !(await lbOpen()));
await ev(`(${PG(M)}.openWaiting(${PG(M)}.waitingItems()[0].path), true)`);
await lbReady();
await lbPress('放入素材库');
check('the one picture kept: the view closes with the last item', await until(`!${q(LB)} && ${PG(M)}.waitingItems().length === 0`, 6000));
check('the job\'s file knows its place in the 素材库', await until(`${job}.files.some((f) => f.verdict === 'keep')`, 6000));
await ev(`(${PG(M)}.openJob(${job}), true)`);
await lbReady();
const j1 = await lbState();
check('a job\'s picture in the view: the mode, the settings of the job, 复用参数 first (main), 下载, 拿去…, 删除 (it is in the 素材库 now)',
  j1 && j1.title === '文生图' && j1.count === '' && JSON.stringify(j1.acts) === JSON.stringify(['复用参数', '下载', '拿去…', '删除']) && j1.rows[0].startsWith('text:'), JSON.stringify(j1));
check('…its note is not the waiting one', !j1.meta.includes('待确认'), j1.meta);
await shot(shotName('job'));
// 删除: the question, then the request
await lbPress('删除');
const TOP = `Array.from(document.querySelectorAll('[role=dialog]:not([hidden])')).pop()`;
const ask = await until(`${TOP}.textContent.includes('从面板上删除这张图片？删除后无法恢复。') && !${TOP}.matches('[data-part=lb]')`, 4000);
check('删除 asks first', ask);
await ev(`(${TOP}.querySelector('button[type=submit]').click(), true)`);
check('…and deletes the file, closing the view', await until(`!${q(LB)}`, 4000) && !!(await until(`window.__reqs.some((r) => r[0] === '/api/library/delete' && r[1] === 'POST')`, 4000)), JSON.stringify(await reqs(/\/api\/library\/delete/)));

// ====================================================================================================================
// 3. the 素材库: the cards' tags, a picture in the view, the generic cases, 展开 and 复制, 复用参数, 拿去…
// ====================================================================================================================
check('the 素材库 opens with the pictures of the check in front', await openLibrary('generated'));
const tagOf = async (p) => (await cardState(p)) || {};
const tagsNow = { t2i: await tagOf(T2I), edit: await tagOf(EDIT), plain: await tagOf(PLAIN), gone: await tagOf(GONEP), old: await tagOf(OLDMODE), hi: await tagOf(HI), snd: await tagOf(GEN_SOUND) };
check('the cards\' mode tags: the mode\'s name in its colour; none for a picture without params, of a plugin that is gone, or of a mode that is gone',
  tagsNow.t2i.tag === '文生图' && tagsNow.t2i.color === 'coral' && tagsNow.edit.tag === '一句话改图' && tagsNow.edit.color === 'mint' && tagsNow.hi.tag === '画一张' && tagsNow.hi.color === 'honey'
  && tagsNow.plain.tag === null && tagsNow.gone.tag === null && tagsNow.old.tag === null && tagsNow.snd.tag === '配音', JSON.stringify(tagsNow));
check('a sound\'s card: the pages\' buttons after its own (复用参数, 复制文字, 用作参考音色 of the speech page)',
  JSON.stringify(tagsNow.snd.btns) === JSON.stringify(['下载', '改名', '删除', '复用参数', '复制文字', '用作参考音色']), JSON.stringify(tagsNow.snd));
check('a picture\'s card has no page buttons (only the view has)', tagsNow.t2i.btns.length === 0);
await shot(shotName('library'));

await openLibPicture(T2I);
const v1 = await lbState();
check('a generated picture of the 素材库: the mode as the heading, plugin and name, its size and place, the settings that made it',
  v1.title === '文生图' && v1.name === 'MOSS 生图 · t2i_00012_.png' && /^\d+ × \d+ · /.test(v1.meta) && /^\d+ \/ \d+$/.test(v1.count) && v1.rows.length >= 10, JSON.stringify(v1));
check('the settings block: the prompt and the negative prompt first in blocks of their own, the short facts two to a line, a list or a long value on its own line',
  v1.rows[0] === 'text:提示词' && v1.rows[1] === 'text:反向提示词' && v1.rows.filter((r) => r.startsWith('short:')).length >= 4 && v1.rows.some((r) => r.startsWith('wide:')), JSON.stringify(v1.rows));
const rowPos = await ev(`${qa('.gen-lb-params > .gen-lb-fact')}.filter((d) => !/\\b(text|wide)\\b/.test(d.className)).slice(0, 2).map((d) => { const r = d.getBoundingClientRect(); return [r.left, r.top]; })`);
check('…two short rows share a line (the panel is wide enough)', rowPos.length === 2 && Math.abs(rowPos[0][1] - rowPos[1][1]) < 2 && Math.abs(rowPos[0][0] - rowPos[1][0]) > 5, JSON.stringify(rowPos));
check('复用参数 first, 下载, the 拿去… in one menu, 删除 last', JSON.stringify(v1.acts) === JSON.stringify(['复用参数', '下载', '拿去…', '删除']), JSON.stringify(v1.acts));
check('the menu of the pages: the page\'s modes, then the chat page',
  JSON.stringify(await lbMenu()) === JSON.stringify(['拿去改图', '按它的构图重画', '拿去图生图', '拿去对话']));
const cs = await ev(`({ inRow: ${qa(`${LB} [data-part=lb-actions] > *`)}.some((x) => x.textContent === '复制提示词'), own: ${qa(`${LB} .gen-lb-fact.text .gen-lb-mini`)}.some((x) => x.textContent === '复制') })`);
check('no 复制提示词 button in the view; the prompt has its own 复制', !cs.inRow && cs.own, JSON.stringify(cs));
const res = await ev(`performance.getEntriesByType('resource').map((r) => r.name)`);
check('the view asks for size=view, not the original', res.some((n) => n.includes('/api/library/thumb') && n.includes('size=view')) && !res.some((n) => /\/api\/library\/file\?path=.*\.png/.test(n)));
await shot(shotName('params'));
// 复用参数 from the 素材库: the form takes the picture's values
await ev(`(${PG(M)}.setMode('control'), true)`);
await clearToast();
await lbPress('复用参数');
check('复用参数 from the 素材库: the view closes, the page of the plugin is shown in the picture\'s mode with its prompt',
  await until(`!${q(LB)} && ${PG(M)}.mode() === 't2i' && ${CG}.createSub === 'create/${M}'`, 5000)
  && (await formOf(M)).prompt.startsWith('雨夜的东京街头') && (await formOf(M)).seed.random === false && (await formOf(M)).seed.value === 81273648123 + (await formOf(M)).prompt.length, JSON.stringify(await formOf(M)));
check('…and says so', await toastIs('已填入这张图的参数（种子已固定，改提示词或参数再生成）'));

// 展开 / 收起 and 复制 of a long text
await openLibrary('generated');
await openLibPicture(LONGP);
const fold = () => ev(`(() => { const row = ${q(`${LB} .gen-lb-fact.text`)}; const t = row.querySelector('.gen-lb-text'); const m = row.querySelector('.gen-lb-mini');
  return { folded: t.classList.contains('folded'), sh: t.scrollHeight, ch: t.clientHeight, hidden: m.hidden, label: m.textContent, exp: m.getAttribute('aria-expanded') }; })()`);
await until(`!${q(`${LB} .gen-lb-fact.text .gen-lb-mini`)}.hidden`, 4000);
const f1 = await fold();
check('a long text is folded, with 展开 (aria-expanded false)', f1.folded && f1.sh > f1.ch + 1 && !f1.hidden && f1.label === '展开' && f1.exp === 'false', JSON.stringify(f1));
await click(`${LB} .gen-lb-fact.text .gen-lb-mini`);
const f2 = await fold();
check('展开 shows all of it, the button says 收起', !f2.folded && f2.label === '收起' && f2.exp === 'true' && f2.sh <= f2.ch + 1, JSON.stringify(f2));
// on to the next picture and back: unfolded stays unfolded for this opening
await ev(`(${q(`${LB} [data-part=lb-next]`)}.click(), true)`);
await sleep(600);
await ev(`(${q(`${LB} [data-part=lb-prev]`)}.click(), true)`);
await sleep(700);
await until(`!!${q(`${LB} .gen-lb-fact.text .gen-lb-mini`)}`, 3000);
await sleep(300);
const f3 = await fold();
check('unfolded stays unfolded when the view comes back to it', !f3.folded && f3.label === '收起', JSON.stringify(f3));
await ev(`(${q(`${LB} .gen-lb-fact.text`)}.scrollIntoView(), true)`);
await clearToast();
await ev(`(Array.from(document.querySelector('${LB} .gen-lb-fact.text').querySelectorAll('.gen-lb-mini')).find((x) => x.textContent === '复制').click(), true)`);
check('复制 copies the whole text and says so', await until(`window.__copied === ${js(LONG)}`, 3000) && (await toastIs('已复制')), JSON.stringify([(await ev('window.__copied || ""')).length, LONG.length]));
const lab = await ev(`${q(`${LB} .gen-lb-fact.text .gen-lb-mini[aria-label]`)}.getAttribute('aria-label')`);
check('the 复制 button names the text it copies', lab === '复制提示词', lab);
await click(`${LB} .gen-lb-fact.text .gen-lb-mini`);
check('收起 folds it again', (await fold()).folded);
await lbClose();

// the generic cases
await openLibPicture(GONEP);
const g1 = await lbState();
check('a picture of a plugin that is gone: no mode, the plugin\'s name as the place, no settings block (no page knows them), no 复用参数; 下载, 拿去…, 删除',
  g1.title === '图片' && g1.name === 'gone-plugin · x_0001_.png' && g1.rows.length === 0 && g1.notes.length === 0 && JSON.stringify(g1.acts) === JSON.stringify(['下载', '拿去…', '删除']), JSON.stringify(g1));
await lbClose();
await openLibPicture(OLDMODE);
const g2 = await lbState();
check('a picture whose mode is gone: the page still shows what the params say (the mode\'s id as it is), no mode name, no 复用参数',
  g2.title === '图片' && g2.rows[0] === 'text:提示词' && g2.rows.includes('short:方式') && !g2.acts.includes('复用参数') && g2.acts.includes('拿去…'), JSON.stringify(g2));
check('…the row 方式 says the id the params have', await ev(`${qa(`${LB} .gen-lb-params .gen-lb-fact`)}.some((d) => d.querySelector('dt').textContent === '方式' && d.querySelector('dd').textContent === 'nope')`));
await lbClose();
await openLibPicture(PLAIN);
const g3 = await lbState();
check('a picture without params (made in ComfyUI itself): no rows, the note that names the page and ComfyUI, no 复用参数, the 拿去… all there',
  g3.rows.length === 0 && g3.notes.length === 1 && g3.notes[0] === '不是「MOSS 生图」页面生成的（比如在 ComfyUI 里生成），没有记录参数。' && !g3.acts.includes('复用参数') && g3.acts.includes('拿去…') && JSON.stringify(await lbMenu()).includes('拿去改图'), JSON.stringify(g3));
await lbClose();
await openLibPicture(HI2);
// hello-comfy has no 复用参数 yet (its spec has no actions): the picture offers only the 拿去… of the others
const g4 = await lbState();
check('a page without actions in its spec offers nothing of its own', !g4.acts.includes('复用参数') && g4.title === '画一张', JSON.stringify(g4));
await lbClose();

// 拿去… to another mode of the page: the picture lands in that mode's input, the page is shown
await openLibPicture(T2I);
await lbMenuPress('拿去改图');
check('拿去改图: the view closes, the page of the plugin is shown in the edit mode with the picture in its images (a library picture is fetched, kept as a file)',
  await until(`!${q(LB)} && ${PG(M)}.mode() === 'edit' && ${CG}.createSub === 'create/${M}'`, 8000) && (await ev(`${ST(M)}.forms.edit.images.length`)) === 1 && (await ev(`!!${ST(M)}.forms.edit.images[0].file`)), JSON.stringify(await subNow()));
// an upload goes by its name, no second copy
await openLibrary('uploads');
await openLibPicture(UPLOAD);
const u1 = await lbState();
check('an upload in the view: 上传的 as its place, no heading of a mode, no settings, no 复用参数; 下载, 拿去…, 删除',
  u1.title === '图片' && u1.name === '上传的 · cg_mq1x2.png' && u1.rows.length === 0 && u1.notes.length === 0 && JSON.stringify(u1.acts) === JSON.stringify(['下载', '拿去…', '删除']), JSON.stringify(u1));
await lbMenuPress('按它的构图重画');
check('an upload put into a mode: by its name (no second copy), in the control mode',
  await until(`!${q(LB)} && ${PG(M)}.mode() === 'control'`, 8000) && (await ev(`JSON.stringify(${ST(M)}.forms.control.images.map((x) => [x.name, x.lib]))`)) === JSON.stringify([['cg_mq1x2.png', UPLOAD]]), JSON.stringify(await ev(`${ST(M)}.forms.control.images`)));
check('…no upload of it was made', (await reqs(/^POST .*\/api\/(library\/upload|plugins\/moss-image\/upload)/)).length === 0);

// the chat page: 拿去对话
await openLibrary('generated');
await openLibPicture(T2I);
await lbMenuPress('拿去对话');
check('拿去对话: the chat page is shown, the picture is in the box (by its place in the 素材库), the view closed',
  await until(`!${q(LB)} && ${CG}.createSub === 'create/${CHAT}'`, 8000) && await until(`window.__cg.chat.controller(${js(CHAT)}).store.getState().attach.length === 1`, 5000)
  && (await ev(`window.__cg.chat.controller(${js(CHAT)}).store.getState().attach[0].lib`)) === T2I, JSON.stringify(await ev(`window.__cg.chat.controller(${js(CHAT)}).store.getState().attach.map((x) => x.lib)`)));
check('…and the box has the focus', await until(`document.activeElement && document.activeElement.tagName === 'TEXTAREA'`, 4000));

// ====================================================================================================================
// 4. sounds: the pages' buttons on a card, 用作参考音色, 复用参数, 复制文字
// ====================================================================================================================
await openLibrary('generated');
await until(`!!${q(libItem(GEN_SOUND))}`, 5000);
await clearToast();
await ev(`(Array.from(${q(libItem(GEN_SOUND))}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '复制文字').click(), true)`);
check('复制文字 on a sound: the text it was made from', await until(`window.__copied === '大家好，我是小明。欢迎来到语音合成。'`, 3000), await ev('window.__copied'));
await ev(`(Array.from(${q(libItem(GEN_SOUND))}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '复用参数').click(), true)`);
check('复用参数 on a sound: the speech page is shown with the text and the voice it was made with',
  await until(`${CG}.createSub === 'create/${T}'`, 6000) && await until(`${ctl(T)}.page.form().text === '大家好，我是小明。欢迎来到语音合成。'`, 4000), JSON.stringify(await formOf(T)));
await openLibrary('uploads');
await until(`!!${q(libItem(SOUND))}`, 5000);
const sc = await ev(`Array.from(${q(libItem(SOUND))}.querySelectorAll('[data-part=lib-actions] button, [data-part=lib-actions] a')).map((x) => x.textContent)`);
check('an uploaded sound: the page offers 用作参考音色 only (nothing was made by a page: no 复用参数, no 复制文字)', JSON.stringify(sc) === JSON.stringify(['下载', '改名', '改参考文本', '删除', '用作参考音色']), JSON.stringify(sc));
await ev(`(Array.from(${q(libItem(SOUND))}.querySelectorAll('[data-part=lib-actions] button')).find((x) => x.textContent === '用作参考音色').click(), true)`);
check('用作参考音色: the speech page is shown with the sound in its voice input, by its name', await until(`${CG}.createSub === 'create/${T}'`, 6000)
  && await until(`${ctl(T)}.page.form().voice && ${ctl(T)}.page.form().voice.length === 1`, 4000) && (await formOf(T)).voice[0].name === '小明.wav' && (await formOf(T)).voice[0].lib === SOUND, JSON.stringify(await formOf(T)));
await shot(shotName('speech'));

// ====================================================================================================================
// 5. the states: several pages offering 拿去…, one entry, a plugin that changes, a plugin that is disabled while the view is open
// ====================================================================================================================
const order = await ev(`${qa('#create-sub [data-sub]')}.map((x) => x.dataset.sub).filter((x) => x.startsWith('create/')).map((x) => x.slice(7))`);
const helloYaml = await text(`/api/plugins/${H}/file?path=plugin.yaml`);
const helloMore = helloYaml.replace('  outputs:\n', '    - {id: ref, type: images, label: 参考图, max: 1}\n  outputs:\n')
  .replace('  progress:\n', '  actions:\n    - {do: reuse, label: 复用参数}\n    - {do: send, label: 拿去打招呼, mode: draw, input: ref}\n  progress:\n');
check('hello-comfy gets an input for pictures and its own actions', helloMore !== helloYaml && (await putFile(H, 'plugin.yaml', helloMore)).ok);
await openLibrary('generated');
await openLibPicture(T2I);
const menu2 = await lbMenu();
const pos = (id) => order.indexOf(id);
check('several pages offer 拿去…: all in one menu, the pages in the panel\'s order (' + order.join(', ') + ')',
  JSON.stringify(menu2) === JSON.stringify(pos(M) < pos(H) ? ['拿去改图', '按它的构图重画', '拿去图生图', '拿去打招呼', '拿去对话'] : ['拿去打招呼', '拿去改图', '按它的构图重画', '拿去图生图', '拿去对话']), JSON.stringify(menu2));
await lbMenuPress('拿去打招呼');
check('拿去打招呼: the other page takes the picture in its input and is shown', await until(`!${q(LB)} && ${CG}.createSub === 'create/${H}'`, 8000) && (await ev(`${ST(H)}.forms.draw.ref.length`)) === 1, JSON.stringify(await subNow()));
// hello's 复用参数 for a picture without a form: fromParams gives nothing, so the button is taken away again
await openLibrary('generated');
await openLibPicture(HI2);
await until(`!${lbButton('复用参数')}`, 4000).catch(() => false);
const g5 = await lbState();
check('a page whose fromParams has nothing for the picture: its 复用参数 is taken away again (its 拿去… stays)', !g5.acts.includes('复用参数') && g5.acts.includes('拿去…'), JSON.stringify(g5));
await lbClose();
await openLibPicture(HI);
const g6 = await lbState();
check('…and a picture the page can reuse (the form is in its params) keeps it, as the first button', g6.acts[0] === '复用参数', JSON.stringify(g6));
await lbClose();

// a plugin disabled while the view is open (the mock refuses to stop a plugin that runs on a machine, so the panel's list is changed in place, as an event of the panel would)
const setEnabled = (id, on) => ev(`(window.__cg.store.setState((s) => ({ plugins: { ...s.plugins, plugins: s.plugins.plugins.map((p) => (p.id === ${js(id)} ? { ...p, enabled: ${on} } : p)) } })), true)`);
await openLibrary('generated');
await openLibPicture(T2I);
const before = await lbMenu();
await setEnabled(H, false);
check('hello-comfy is disabled with the view open: its controller goes, the view stays as it is', await until(`!window.__cg.pages.get(${js(H)})`, 8000) && (await lbOpen()) && (await lbState()).acts.includes('拿去…'));
await clearToast();
await lbMenuPress('拿去打招呼');
check('the entry of a page that is gone closes the view and does nothing else (no error, no page shown)', await until(`!${q(LB)}`, 4000) && (await toastNow()) === '' && (await subNow()) === 'library', JSON.stringify([await toastNow(), await subNow()]));
await openLibPicture(T2I);
check('opened again: the entry of the page that is gone is not offered any more', JSON.stringify(await lbMenu()) === JSON.stringify(before.filter((x) => x !== '拿去打招呼')), JSON.stringify(await lbMenu()));
await lbClose();
await setEnabled(H, true);
check('enabled again: its controller is back, its tag and its entry too', await until(`!!window.__cg.pages.get(${js(H)})`, 8000) && (await until(`${q(`${libItem(HI)} [data-part=mode-tag]`)} && ${q(`${libItem(HI)} [data-part=mode-tag]`)}.textContent === '画一张'`, 8000)));
await openLibPicture(T2I);
check('…the view offers its entry again', JSON.stringify(await lbMenu()) === JSON.stringify(before), JSON.stringify(await lbMenu()));
await lbClose();

// the hooks follow a plugin that changes: a mode renamed on the panel, tags and buttons are drawn again
const mossYaml = await text(`/api/plugins/${M}/file?path=plugin.yaml`);
const renamed = mossYaml.replace(/(- id: t2i\n\s+label: )文生图/, '$1文字作画');
check('MOSS 生图 gets another name for a mode', renamed !== mossYaml && (await putFile(M, 'plugin.yaml', renamed)).ok);
check('the card\'s tag follows (no reload)', await until(`${q(`${libItem(T2I)} [data-part=mode-tag]`)}.textContent === '文字作画'`, 10000), JSON.stringify(await cardState(T2I)));
await openLibPicture(T2I);
check('…the view\'s heading too', (await lbState()).title === '文字作画');
await lbClose();
// one entry only: MOSS 生图 keeps none of its three 拿去…, so the chat page's is the only one: it stays a button with its name, no menu
const oneSend = renamed.replace(/\n\s+- \{do: send, label: (拿去改图|按它的构图重画|拿去图生图).*/g, '');
check('MOSS 生图 loses its three 拿去…, hello-comfy its one', oneSend !== renamed && (await putFile(M, 'plugin.yaml', oneSend)).ok && (await putFile(H, 'plugin.yaml', helloYaml)).ok);
await sleep(600);
await openLibrary('generated');
await openLibPicture(T2I);
await until(`!${lbButton('拿去…')}`, 3000).catch(() => false);
const one = await lbState();
check('one 拿去… only: it stays a button of its own with its name (no menu), before 删除', JSON.stringify(one.acts) === JSON.stringify(['复用参数', '下载', '拿去对话', '删除']) && !(await ev(`!!${q(`${LB} [data-part=lb-more]`)}`)), JSON.stringify(one));
await lbClose();
await putFile(M, 'plugin.yaml', mossYaml);
check('the plugins are back: the pages, the tags and the buttons are drawn again', await until(`!!window.__cg.pages.get(${js(M)})`, 10000)
  && await until(`!!${q(`${libItem(T2I)} [data-part=mode-tag]`)} && ${q(`${libItem(T2I)} [data-part=mode-tag]`)}.textContent === '文生图'`, 10000));
await openLibPicture(T2I);
check('…the view offers the old buttons again', await until(`${qa(`${LB} [data-part=lb-actions] > *`)}.map((x) => x.textContent).join() === '复用参数,下载,拿去…,删除'`, 4000) && JSON.stringify(await lbMenu()) === JSON.stringify(['拿去改图', '按它的构图重画', '拿去图生图', '拿去对话']), JSON.stringify(await lbState()));
await lbClose();

await noOverflow('the 素材库');
await openLibPicture(T2I);
await noOverflow('the enlarged view');
await shot(shotName('view'));
await lbClose();

await frames();
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR|WebSocket/.test(e));
check('no page errors', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
await fetch(`${MOCK}/mock/comfy?reset=1`);
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
