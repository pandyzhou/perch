// The generated plugin page of 创作 (web/src/pages/create/gen: the controller, the registry and the page's shell), against the mock's ComfyUI and speech
// service: the old checks cdp_simple.mjs, cdp_extra.mjs, cdp_migrate.mjs, cdp_models.mjs, cdp_machines.mjs (the machine pick, not its rows), cdp_flow.mjs and the
// page parts of cdp_http.mjs / cdp_ttsmock.mjs moved over, then every state of what the page decides: the card and its head, the modes, the form's values and their
// storage, the hint line in each state, the build note (a broken build.js, a missing one, one that changes meanwhile), the placeholder plugin and the
// simple layout, the legacy `cg-gen*` keys taken over, the machine pick with one, several and no machine, the lists and a model the machine lacks,
// a submit from the click to the runner's request (one job and several, seeds, a refused submit: required, validate(), a user error and a bug of
// build.js, a machine that changes meanwhile), dropped and pasted files, the plugin changing (a new spec, a new package, disabled, a legacy copy), a
// plugin without a generated page, no horizontal overflow.
// The page is read through `window.__cg.pages.get(id)` (the controller; `.page` is the old page object: form(), resolved(), dryBuild(), jobs() ...).
// The right-hand column (the stage, the strip, the verdict box, the texts, the job list: `[data-part=side]`) has its own check, cdp_genside.mjs, which holds the old checks'
// assertions about the stage's picture, the review bar, 放入素材库 / 丢弃, the job rows and their statuses; here `page.jobs()`, `page.waitingItems()`, the requests
// (`window.__reqs`) and the storage are looked at instead. What waits for the file inputs' task: the picture and sound
// inputs themselves (the pictures of a migrated form are read from `page.form()`, not from thumbnails) and the 扩写 row and 触发词 box.
// The machine bar's rows of a plugin with an interface of its own (the old cdp_machines.mjs) are the machine bar's own check.
// usage: MOCK_EXTRA=1 MOCK_TTS=1 node web/cdp_genpage.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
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
const A100 = 'default/grab-1765341021';
const G4 = 'default/grab-1765344444';
const T4 = 'awork1234/grab-1765362222';
const CG = 'window.__cg.store.getState()';
const ctl = (id) => `window.__cg.pages.get(${js(id)})`;
const PG = (id) => `${ctl(id)}.page`;
const ST = (id) => `${ctl(id)}.store.getState()`;
const PAGE = (id) => `[data-part=page][data-plugin=${id}]`;
const CARD = (id) => `${PAGE(id)} [data-part=card]`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
/** React tracks the value of a field: it is set through the native setter, and an `input` event tells the page. */
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; if (!x) return false; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const toastNow = () => ev(`(() => { const t = ${CG}.toast; return t ? t.msg : ''; })()`);
const toastIs = (msg, ms = 8000) => until(`(() => { const t = ${CG}.toast; return !!t && t.msg === ${js(msg)}; })()`, ms);
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};
const hintOf = (id) => ev(`(${q(`${PAGE(id)} [data-part=hint]`)} || {}).textContent`);
const submitBtn = (id) => `${PAGE(id)} [data-part=submit-button]`;
const push = (event, data) => fetch(`${MOCK}/mock/push?event=${event}&data=${encodeURIComponent(JSON.stringify(data))}`);
const file = (path, method = 'GET', body) => fetch(`${MOCK}/api/plugins/${path}`, { method, body });
const text = async (path) => (await fetch(`${MOCK}${path}`)).text();

// the browser's storage: the first load is clean; `cg-seed` (sessionStorage, once) puts a state in before the page's own code runs
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try {
    const drop = () => [localStorage, sessionStorage].forEach((s) => Object.keys(s).filter((k) => /^cg-(page|gen)/.test(k)).forEach((k) => s.removeItem(k)));
    if (!sessionStorage.getItem('cg-init')) { drop(); sessionStorage.setItem('cg-init', '1'); }
    const seed = sessionStorage.getItem('cg-seed');
    if (seed) { sessionStorage.removeItem('cg-seed'); const o = JSON.parse(seed); if (o.clear) drop();
      Object.entries(o.local || {}).forEach(([k, v]) => localStorage.setItem(k, v)); Object.entries(o.session || {}).forEach(([k, v]) => sessionStorage.setItem(k, v)); }
  } catch (e) {}
  // a request held back for window.__slow.ms (a list that is read late, a prompt that is sent late)
  const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };
  window.__slow = null;
  const __g = window.fetch;
  window.fetch = (u, o) => { const s = window.__slow; if (s && new RegExp(s.re).test(String(u))) return new Promise((r) => setTimeout(r, s.ms)).then(() => __g(u, o)); return __g(u, o); };`,
});
/** Leave the page the way a user would: its event stream is closed first (a browser holds six connections per host, and the panel's load would wait for one). */
async function nav(url) {
  await ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url });
}
/** Open a page of 创作 and wait for its controller, its machine and its build.js. */
async function open(id, hash = `#create/${id}`, seed, wait = true) {
  if (seed) await ev(`(sessionStorage.setItem('cg-seed', ${js(JSON.stringify(seed))}), true)`);
  await nav(`${MOCK}/${hash}`);
  const ok = await until(`!!window.__cg && !!window.__cg.pages && !!${ctl(id)} && !!${q(PAGE(id))}`, 30000, 150);
  await ev(`(window.__toasts = [], window.__cg.store.subscribe((st) => { if (st.toast && window.__toasts[window.__toasts.length - 1] !== st.toast.msg) window.__toasts.push(st.toast.msg); }), true)`).catch(() => false);
  if (ok && wait) await until(`${PG(id)}.ready() && ${ST(id)}.build.state === 'ok' && !!${PG(id)}.lists`, 30000, 150);
  return ok;
}
const settle = (id) => until(`${ST(id)}.build.state === 'ok' && !${ST(id)}.busy && !${ST(id)}.submitting`, 15000);
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
/** The sub-page buttons of 创作 are real buttons: go to one the way a user does. */
const goSub = (to) => click(`#create-sub [data-sub="${to}"]`);

// ====================================================================================================================
// 1. the registry: a controller for every enabled plugin with a generated page, shown or not
// ====================================================================================================================
check('the first page opens', await open('moss-image'));
check('a controller for every enabled plugin with a generated page, shown or not (the 素材库 and the recovery of jobs need them)',
  await ev(`(() => { const all = window.__cg.pages.all(); return ['moss-image', 'hello-comfy', 'broken-build', 'tts'].every((id) => all.has(id) && window.__cg.pages.get(id) === all.get(id)) && !all.has('voice-lab'); })()`));
check('the page objects name their plugin; the others are not shown (their sub-pages are not drawn before they were)',
  await ev(`${PG('hello-comfy')}.plugin === 'hello-comfy' && ${ST('hello-comfy')}.shown === false && ${ST('moss-image')}.shown === true && !${q(PAGE('hello-comfy'))}`));
check('a plugin without a generated page has no controller', await ev(`!window.__cg.pages.get('voice-lab') && !window.__cg.pages.get('no-such')`));

// ====================================================================================================================
// 2. MOSS 生图: the card and its head, the notes, the modes, the layout
// ====================================================================================================================
const M = 'moss-image';
const card = await ev(`(() => { const p = ${q(PAGE(M))}; const c = ${q(CARD(M))}; const h = c.querySelector('[data-part=card-head] h2');
  const form = c.querySelector('form'); const lay = c.querySelector('[data-part=layout]'); const side = c.querySelector('[data-part=side]');
  const fr = form.getBoundingClientRect(); const sr = side.getBoundingClientRect(); const cs = getComputedStyle(lay);
  return { hidden: p.hidden, cardPlugin: c.dataset.plugin, placeholder: c.dataset.placeholder, title: h && h.textContent, bar: !!c.querySelector('[data-part=machine-bar]'),
    auto: form.getAttribute('autocomplete'), novalidate: form.noValidate, simple: lay.classList.contains('simple'), display: cs.display, cols: cs.gridTemplateColumns.split(' ').length,
    sideRight: sr.left >= fr.right - 1 || sr.top >= fr.bottom - 1, form: !!c.querySelector('[data-part=form]'), side: !!side, sideEmpty: side.children.length === 0 }; })()`);
check('the page: shown, its card with the plugin, the title (spec title, else the plugin\'s name) and the machine bar in the head',
  !card.hidden && card.cardPlugin === M && card.title === 'MOSS 生图' && card.bar, JSON.stringify(card));
check('the layout: the form and, beside it, the column of results (empty until its task); the form is a form that does not validate on its own',
  !card.simple && card.display === 'grid' && (phone ? card.cols === 1 : card.cols === 2) && card.sideRight && card.form && card.side && card.auto === 'off' && card.novalidate, JSON.stringify(card));
const notes = await ev(`(() => { const c = ${q(CARD(M))}; const v = (s) => { const e = c.querySelector(s); return !!e && e.getClientRects().length > 0; };
  return { build: v('[data-part=build-note]'), ph: v('[data-part=placeholder-note]'), machine: v('[data-part=machine-note]') }; })()`);
check('no note about build.js, no placeholder note; the machine runs the plugin, so the machine note has nothing to say', !notes.build && !notes.ph && !notes.machine && card.placeholder === '', JSON.stringify(notes));
const modes = await ev(`(() => { const t = ${q(`${CARD(M)} [role=tablist]`)}; const bs = Array.from(t.querySelectorAll('[data-mode]'));
  return { label: t.getAttribute('aria-label'), shown: t.getClientRects().length > 0, ids: bs.map((x) => x.dataset.mode), names: bs.map((x) => x.querySelector('[data-part=mode-name]').textContent), subs: bs.map((x) => x.querySelector('[data-part=mode-sub]').textContent),
    roles: bs.map((x) => x.getAttribute('role')), sel: bs.map((x) => x.getAttribute('aria-selected')), colors: bs.map((x) => (x.className.match(/c-(\\w+)/) || [])[1]) }; })()`);
check('the ways to generate: a tablist 生成方式, a tab per mode with its name and its words, the first selected, each in its colour',
  modes.label === '生成方式' && modes.shown && modes.ids.join() === 't2i,edit,control,img2img' && modes.names.join() === '文生图,一句话改图,按参考图重画,图生图重绘' && modes.subs[0] === '用文字描述画面'
  && modes.roles.every((r) => r === 'tab') && modes.sel.join() === 'true,false,false,false' && modes.colors.slice(0, 3).join() === 'coral,mint,blue', JSON.stringify(modes));
check('the mode\'s hint is above the form', (await ev(`${q(`${CARD(M)} [data-part=mode-hint]`)}.textContent.includes('用文字描述想要的画面')`)));
check('the submit row: 生成, on (the machine runs it, build.js loaded, nothing refused), no hint', await until(`!${q(submitBtn(M))}.disabled`, 8000)
  && (await ev(`${q(submitBtn(M))}.textContent`)) === '生成' && (await hintOf(M)) === '', await hintOf(M));
await noOverflow('MOSS 生图');
await shot(shotName('moss'));

// ====================================================================================================================
// 3. the modes: a click, the form of each mode, the storage
// ====================================================================================================================
check('a click on a mode: it is the mode, selected, its hint and its own form (the prompt of 一句话改图 is 怎么改)', await (async () => {
  await click(`${CARD(M)} [data-mode=edit]`);
  return until(`${PG(M)}.mode() === 'edit' && ${q(`${CARD(M)} [data-mode=edit]`)}.getAttribute('aria-selected') === 'true' && ${q(`${CARD(M)} [data-mode=t2i]`)}.getAttribute('aria-selected') === 'false'
    && ${q(`${CARD(M)} [data-part=mode-hint]`)}.textContent.includes('上传要改的图') && ${q(`${CARD(M)} [data-input=prompt]`)}.closest('label').textContent.startsWith('怎么改')`, 5000);
})());
check('the mode is kept in the browser (cg-page:moss-image, saved 400 ms after the change)', await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.v === 1 && s.mode === 'edit'; })()`, 5000));
check('modes is a no-op for the mode already shown and for one the spec does not have', await ev(`(() => { ${PG(M)}.setMode('edit'); ${PG(M)}.setMode('no-such'); return ${PG(M)}.mode() === 'edit'; })()`));
await click(`${CARD(M)} [data-mode=t2i]`);
check('back to the first mode', await until(`${PG(M)}.mode() === 't2i'`, 4000));

// ====================================================================================================================
// 4. the form's values: in the state, resolved for build.js, stored, reset
// ====================================================================================================================
const PROMPT = `${CARD(M)} [data-input=prompt]`;
await setVal(PROMPT, '海边的灯塔，黄昏');
check('typing: the value is in the form at once (the state, not the DOM) and resolved for build.js', await until(`${PG(M)}.form('t2i').prompt === '海边的灯塔，黄昏' && ${PG(M)}.resolved('t2i').prompt === '海边的灯塔，黄昏'`, 3000));
check('…stored, with the version, the mode and every mode\'s form', await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.v === 1 && s.mode === 't2i' && s.forms.t2i.prompt === '海边的灯塔，黄昏' && Object.keys(s.forms).length === 4; })()`, 5000));
await ev(`(${q(`${CARD(M)} details[data-part=advanced]`)}.open = true, true)`);
await setVal(`${CARD(M)} [data-input=steps]`, '31');
check('an advanced setting: the number the user typed; the other modes keep their own', await until(`${PG(M)}.form('t2i').steps === 31 && ${PG(M)}.resolved('t2i').steps === 31 && ${PG(M)}.form('edit').steps === 30`, 3000));
check('the form\'s file inputs keep only what the service has a name for (a mode without pictures has none)', await ev(`!('images' in ${PG(M)}.form('t2i'))`));
check('the seed is a number in the values build.js gets (dry runs use the form\'s)', await ev(`typeof ${PG(M)}.resolved('t2i').seed === 'number'`));
const dry = await ev(`${PG(M)}.dryBuild('t2i').then((r) => ({ nodes: Object.keys(r.prompt).length, ks: Object.values(r.prompt).find((n) => n.class_type === 'KSampler') && Object.values(r.prompt).find((n) => n.class_type === 'KSampler').inputs.steps, missing: r.missing || [] }))`);
check('dryBuild(): the workflow build.js makes of the form, from the page\'s own values', dry.nodes > 5 && dry.ks === 31, JSON.stringify(dry));
check('page.lists: the machine\'s lists once they are read (null before)', await ev(`!!${PG(M)}.lists && Array.isArray(${PG(M)}.lists.samplers) && ${PG(M)}.lists.samplers.length > 0`));
// 恢复默认
await click(`${CARD(M)} [data-act=reset]`);
check('这个方式恢复默认参数: the mode\'s defaults, but the prompt stays (reset.keep), a toast says which', await toastIs('「文生图」的参数已恢复默认')
  && await ev(`${PG(M)}.form('t2i').steps === 25 && ${PG(M)}.form('t2i').prompt === '海边的灯塔，黄昏' && ${q(`${CARD(M)} [data-input=steps]`)}.value === '25'`));
// a reload gives it all back
await ev(`(${PG(M)}.setMode('edit'), true)`);
await setVal(PROMPT, '把外套换成红色');
await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.mode === 'edit' && s.forms.edit.prompt === '把外套换成红色'; })()`, 5000);
check('a new visit: the mode, and every mode\'s values as they were', await open(M) && await ev(`${PG(M)}.mode() === 'edit' && ${PG(M)}.form('edit').prompt === '把外套换成红色' && ${PG(M)}.form('t2i').prompt === '海边的灯塔，黄昏'
  && ${q(`${CARD(M)} [data-mode=edit]`)}.getAttribute('aria-selected') === 'true' && ${q(PROMPT)}.value === '把外套换成红色'`));
await ev(`(${PG(M)}.setMode('t2i'), true)`);
// the page is kept when the sub-page changes: the text in the form stays
await goSub('create/hello-comfy');
check('the sub-page changes: the page stays in the document, hidden, with its form', await until(`${q(PAGE(M))}.hidden && ${q(PAGE('hello-comfy'))} && !${q(PAGE('hello-comfy'))}.hidden && ${ST(M)}.shown === false && ${ST('hello-comfy')}.shown === true`, 5000)
  && await ev(`${q(PROMPT)}.value === '海边的灯塔，黄昏'`));
await goSub('create/moss-image');
check('…and comes back as it was', await until(`!${q(PAGE(M))}.hidden && ${ST(M)}.shown === true && ${q(PAGE('hello-comfy'))}.hidden`, 5000));

// ====================================================================================================================
// 5. the machine: several, the pick, one, none; the hint line in each state
// ====================================================================================================================
check('the first machine that runs the plugin is picked (never a machine that does not)', (await ev(`${PG(M)}.machineKey()`)) === A100 && (await ev(`localStorage.getItem('cg-page:moss-image:machine')`)) === A100);
check('machines(): every held machine of every account with this plugin\'s deployment (the mock has three: running, none, deploying)', await ev(`(() => { const m = ${PG(M)}.machines(); const o = Object.fromEntries(m.map((x) => [x.key, x.instance && x.instance.phase])); return m.length === 3 && o[${js(A100)}] === 'ready' && o[${js(G4)}] === null && o[${js(T4)}] === 'deploying'; })()`));
check('machine(): the one picked, with the env of its deployment', await ev(`(() => { const m = ${PG(M)}.machine(); return m.key === ${js(A100)} && m.session === 'grab-1765341021' && m.variant === 'quality' && typeof m.env === 'object' && ${PG(M)}.ready() === true; })()`));
check('the hint line is empty while everything is in order', (await hintOf(M)) === '');
// another machine: one that does not run the plugin
await ev(`(${PG(M)}.selectMachine(${js(G4)}), true)`);
check('a machine that does not run it: picked and remembered, the button off, the hint says the plugin is not running', await until(`${PG(M)}.machineKey() === ${js(G4)} && ${q(submitBtn(M))}.disabled`, 4000)
  && (await ev(`localStorage.getItem('cg-page:moss-image:machine')`)) === G4
  && await until(`${q(`${PAGE(M)} [data-part=hint]`)}.textContent === '「MOSS 生图」没有运行，暂时生成不了；「素材库」里的图片照样能看。'`, 4000), await hintOf(M));
check('…the machine note offers to deploy it there (the bar redraws with the pick)', await ev(`(() => { const n = ${q(`${PAGE(M)} [data-part=machine-note]`)}; return !n.hidden && n.textContent.includes('MOSS 生图'); })()`));
check('…its lists, queue and stage pick start over', await ev(`(() => { const s = ${ST(M)}; return s.sel === null && s.queue === null && s.preview === null && s.lists.machine === '' && ${PG(M)}.lists === null; })()`));
await ev(`(${PG(M)}.selectMachine(${js(T4)}), true)`);
check('a machine that is deploying: the hint says it does not run, the note shows the progress', await until(`${q(`${PAGE(M)} [data-part=hint]`)}.textContent.includes('没有运行') && ${PG(M)}.machine().key === ${js(T4)}`, 4000));
await ev(`(${PG(M)}.selectMachine(${js(A100)}), ${PG(M)}.selectMachine(${js(A100)}), true)`);
check('back to the machine that runs it: the button is on again, the lists are read again, the hint is empty', await until(`!${q(submitBtn(M))}.disabled && !!${PG(M)}.lists && ${q(`${PAGE(M)} [data-part=hint]`)}.textContent === ''`, 10000));
// one machine, none
await ev(`(window.__keep = ${CG}.machines, ${CG.replace('.getState()', '')}.setState({ machines: window.__keep.filter((m) => m.session === 'grab-1765341021') }), true)`);
check('one machine only: the page keeps it, still ready', await until(`${PG(M)}.machines().length === 1 && ${PG(M)}.ready() && ${PG(M)}.machineKey() === ${js(A100)}`, 4000));
await ev(`(${CG.replace('.getState()', '')}.setState({ machines: [] }), true)`);
check('no machine at all: not ready (the pick stays: the page never switches by itself), the hint says the plugin does not run', await until(`!${PG(M)}.ready() && ${PG(M)}.machines().length === 0 && ${q(submitBtn(M))}.disabled
  && ${q(`${PAGE(M)} [data-part=hint]`)}.textContent.includes('没有运行')`, 5000));
await ev(`(${CG.replace('.getState()', '')}.setState({ machines: window.__keep }), true)`);
check('the machines come back: ready again', await until(`${PG(M)}.ready() && !${q(submitBtn(M))}.disabled`, 8000));
// a machine gone and the first pick with none: the machines list that failed at the start
await ev(`(sessionStorage.setItem('cg-fail', ${js(JSON.stringify({ re: 'GET /api/plugins/machines', status: 500, error: '读不到机器' }))}), true)`);
check('the page opens with no machines known', await (async () => {
  await nav(`${MOCK}/#create/moss-image`);
  return until(`!!window.__cg && !!window.__cg.pages && !!${ctl(M)} && !!${q(PAGE(M))} && ${ST(M)}.build.state === 'ok'`, 30000, 150);
})());
check('…no machine is picked, the hint says the plugin does not run', (await ev(`${PG(M)}.machineKey()`)) === '' && (await ev(`${PG(M)}.machines()`)) === null && (await hintOf(M)).includes('没有运行'), await hintOf(M));
await ev(`(sessionStorage.removeItem('cg-fail'), window.__fail = null, true)`);
await click(submitBtn(M));
await ev(`(${PG(M)}.submit(), true)`);
check('a submit without a machine says so (a toast), and sends nothing', await toastIs('先在上面选一台运行「MOSS 生图」的机器') && (await reqs(/POST .*\/api\/prompt/)).length === 0);

// ====================================================================================================================
// 6. the lists, and a model the machine lacks
// ====================================================================================================================
const lacks = { local: { 'cg-page:moss-image': JSON.stringify({ v: 1, mode: 't2i', forms: { t2i: { vae: 'ae.safetensors' } } }) } };
await ev(`(window.__slow = null, true)`);
check('a model the browser remembers and the machine lacks: the page opens with the lists held back', await (async () => {
  await ev(`(sessionStorage.setItem('cg-seed', ${js(JSON.stringify(lacks))}), sessionStorage.setItem('cg-slowlists', '1'), true)`);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (sessionStorage.getItem('cg-slowlists')) { window.__slow = { re: '/api/models/', ms: 2500 }; } } catch (e) {}` });
  await nav(`${MOCK}/#create/moss-image`);
  return until(`!!window.__cg && !!window.__cg.pages && !!${ctl(M)} && !!${q(PAGE(M))} && ${PG(M)}.ready()`, 30000, 100);
})());
check('before the lists are there: no lists, the hint says they are being read, the file is not marked as missing', await ev(`${PG(M)}.lists === null && ${q(`${PAGE(M)} [data-part=hint]`)}.textContent === '正在读取机器上的模型…'`)
  && await ev(`(() => { const b = ${q(`${CARD(M)} [data-input=vae]`)}; return !!b && !b.textContent.includes('机器上没有'); })()`));
await ev(`(sessionStorage.removeItem('cg-slowlists'), true)`);
check('the lists arrive: the file the machine lacks is listed and marked, and the hint names it (the dry build says which files are missing)', await until(`!!${PG(M)}.lists`, 15000)
  && await until(`${q(`${CARD(M)} [data-input=vae]`)}.textContent.includes('ae.safetensors（机器上没有）')`, 8000)
  && await until(`${q(`${PAGE(M)} [data-part=hint]`)}.textContent.includes('ae.safetensors')`, 8000), await hintOf(M));
check('…and a submit with it is refused with that text, before anything is sent', await (async () => {
  await setVal(PROMPT, '灯塔');
  await ev(`(window.__slow = null, ${PG(M)}.submit(), true)`);
  return toastIs((await hintOf(M)));
})() && (await reqs(/POST .*\/api\/prompt/)).length === 0);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__slow = null;` });

// ====================================================================================================================
// 7. the placeholder plugin and the simple layout (tts)
// ====================================================================================================================
check('the speech plugin opens (its machine runs nothing: the placeholder)', await open('tts', '#create/tts', { clear: true }, false));
const T = 'tts';
const plug = await ev(`(() => { const p = ${CG}.plugins.plugins.find((x) => x.id === 'tts'); return { placeholder: p.placeholder, layout: p.page.layout }; })()`);
const ph = await ev(`(() => { const n = ${q(`${CARD(T)} [data-part=placeholder-note]`)}; return { hidden: n.hidden, text: n.textContent, btn: Array.from(n.querySelectorAll('button')).map((x) => x.textContent), act: (n.querySelector('button') || {}).dataset.act, ph: ${q(CARD(T))}.dataset.placeholder }; })()`);
check('「还没有接模型」 with the plugin\'s text, in a note with a dashed frame, and the card knows it (data-placeholder)', !ph.hidden && ph.text.startsWith('还没有接模型：') && ph.text.includes(plug.placeholder.replace(/^还没有接模型[：:]\s*/, '')) && ph.ph === '1', JSON.stringify(ph));
check('the button 「去「插件」页」', ph.btn.includes('去「插件」页') && ph.act === 'goto-plugins', JSON.stringify(ph));
check('the machine bar\'s own note gives way (it is how a page deploys: only a placeholder has none)', await ev(`(() => { const n = ${q(`${CARD(T)} [data-part=machine-note]`)}; return !n || n.hidden || getComputedStyle(n).display === 'none'; })()`));
check('the hint line says it cannot generate, submit is off', (await hintOf(T)) === '还没有接模型，现在不能生成。' && (await ev(`${q(submitBtn(T))}.disabled`)));
const simple = await ev(`(() => { const c = ${q(CARD(T))}; const l = c.querySelector('[data-part=layout]'); const r = l.getBoundingClientRect(); const f = l.querySelector('form').getBoundingClientRect(); const s = l.querySelector('[data-part=side]').getBoundingClientRect();
  return { simple: l.classList.contains('simple'), width: r.width, display: getComputedStyle(l).display, below: s.top >= f.bottom - 1, inputs: Array.from(c.querySelectorAll('[data-input]')).map((x) => x.dataset.input), textarea: !!c.querySelector('textarea[data-input=text]'), modes: ${q(`${CARD(T)} [role=tablist]`)}.getClientRects().length, cls: c.classList.contains('simple') }; })()`);
check('the simple layout: one column of at most 860 px, the results under the form, no tabs (one mode, which the page makes itself)', simple.simple && simple.cls && simple.width <= 861 && simple.display === 'block' && simple.below && simple.modes === 0, JSON.stringify(simple));
check('its inputs are there: the text box, the voice, the speed', ['text', 'voice', 'speed'].every((i) => simple.inputs.includes(i)) && simple.textarea, JSON.stringify(simple.inputs));
check('the form shows its shape but is dimmed', await ev(`parseFloat(getComputedStyle(${q(`${CARD(T)} form`)}).opacity) < 1`));
await noOverflow('the placeholder plugin');
await shot(shotName('placeholder'));
await click(`${CARD(T)} [data-act=goto-plugins]`);
check('the button goes to the 插件 page', await until(`window.__cg.router.getRoute().sub === 'plugins' && location.hash === '#plugins'`, 4000));
// deployable: the placeholder goes
await fetch(`${MOCK}/mock/tts?deployable=1`);
await push('plugins', {});
check('the placeholder goes with the plugins event: the note, the dimming and the data-placeholder', await until(`${q(`${CARD(T)} [data-part=placeholder-note]`)}.hidden && ${q(CARD(T))}.dataset.placeholder === '' && ${ctl(T)}.placeholder() === ''`, 8000));
check('the hint is no longer the placeholder\'s', await until(`${q(`${PAGE(T)} [data-part=hint]`)}.textContent !== '还没有接模型，现在不能生成。'`, 4000));
// a plugin changing back
await fetch(`${MOCK}/mock/tts?reset=1`);
await push('plugins', {});
check('the placeholder is back when the plugin says so again', await until(`!${q(`${CARD(T)} [data-part=placeholder-note]`)}.hidden && ${q(CARD(T))}.dataset.placeholder === '1'`, 8000));

// ====================================================================================================================
// 8. a plugin without a generated page
// ====================================================================================================================
await goSub('create/voice-lab');
check('a plugin without a page: its sub-page says why, what it is and where it runs (no controller)', await until(`!!${q('#create-pane-placeholder')} && !${q('#create-pane-placeholder')}.hidden`, 5000)
  && await ev(`(() => { const t = (s) => (document.querySelector(s) || {}).textContent; return t('#cp-name') === '语音实验' && t('#cp-note').includes('这个插件没有页面描述') && t('#cp-state').startsWith('部署在 grab-1765341021（') && t('#cp-state').includes('失败')
    && document.querySelector('#btn-cp-plugins').textContent === '去「插件」页' && document.querySelector('#btn-cp-open').hidden && !window.__cg.pages.get('voice-lab') && (document.querySelector('[data-part=kind-tag]') || {}).textContent.length > 0; })()`));
await shot(shotName('nopage'));
await click('#btn-cp-plugins');
check('去「插件」页 goes to the plugins', await until(`window.__cg.router.getRoute().sub === 'plugins'`, 4000));

// ====================================================================================================================
// 9. hello-comfy: a submit, from the click to the runner's request
// ====================================================================================================================
const H = 'hello-comfy';
check('hello-comfy opens', await open(H));
const shape = await ev(`({ title: ${q(`${CARD(H)} [data-part=card-head] h2`)}.textContent, modes: ${q(`${CARD(H)} [role=tablist]`)}.getClientRects().length, inputs: ${qa(`${CARD(H)} [data-input]`)}.map((x) => x.dataset.input), hint: ${q(`${CARD(H)} [data-part=mode-hint]`)}.textContent })`);
check('its own page: the plugin\'s name as the title, one mode (no tabs), its inputs, the mode\'s hint', shape.title === '你好 ComfyUI' && shape.modes === 0 && ['prompt', 'style', 'steps', 'big', 'count'].every((k) => shape.inputs.includes(k)) && shape.hint === '写一句话，画一张小图。', JSON.stringify(shape));
check('both plugins have a sub-page button next to 素材库 and 插件', await ev(`(() => { const t = ${qa('#create-sub button')}.map((x) => x.textContent.trim()); return t.some((x) => x.includes('你好 ComfyUI')) && t.some((x) => x.includes('坏脚本')); })()`));
check('the pages are separate: another plugin\'s form does not hold this one\'s prompt', await ev(`${PG(H)}.form().prompt === '' && ${PG(M)}.form('t2i').prompt !== '一只会打招呼的小狐狸'`));
// refused: required (the prompt first, with the spec's own words)
const H_BTN = submitBtn(H);
await click(H_BTN);
check('an empty prompt: refused with the spec\'s own words, in a toast and in the hint line; the prompt has the focus; nothing was sent', await toastIs('先写提示词') && await until(`${q(`${PAGE(H)} [data-part=hint]`)}.textContent === '先写提示词' && document.activeElement && document.activeElement.dataset.input === 'prompt'`, 3000)
  && (await reqs(/POST .*\/api\/prompt/)).length === 0);
check('the refusal goes with the next change of the form', await (async () => { await setVal(`${CARD(H)} [data-input=prompt]`, '一只会打招呼的小狐狸'); return until(`${q(`${PAGE(H)} [data-part=hint]`)}.textContent === ''`, 3000); })());
// one job
await click(H_BTN);
check('a submit: one job on the machine, from build.js (its meta), its own request to ComfyUI', await until(`${PG(H)}.jobs().length === 1`, 8000)
  && await ev(`(() => { const j = ${PG(H)}.jobs()[0]; return j.machine === ${js(A100)} && j.meta.prompt === '一只会打招呼的小狐狸' && j.meta.mode === 'draw' && j.meta.steps === 8; })()`));
const posts1 = await reqs(/POST .*\/hello-comfy\/api\/prompt/);
check('exactly one POST /api/prompt to this machine\'s ComfyUI, with the client id and the workflow', posts1.length === 1 && posts1[0][0].startsWith(`/p/${A100}/hello-comfy/`) && JSON.parse(posts1[0][2]).client_id.length > 4
  && Object.values(JSON.parse(posts1[0][2]).prompt).some((n) => n.class_type === 'KSampler' && /^gen\/new\/draw_/.test(String(Object.values(JSON.parse(posts1[0][2]).prompt).find((x) => x.class_type === 'SaveImage').inputs.filename_prefix))), JSON.stringify(posts1[0]));
check('the job is kept in the browser (sessionStorage cg-page:hello-comfy:jobs), like the old page\'s', await until(`(() => { const l = JSON.parse(sessionStorage.getItem('cg-page:hello-comfy:jobs') || '[]'); return l.length === 1 && l[0].machine === ${js(A100)}; })()`, 5000));
check('it finishes, and its picture waits for a verdict (page.waitingItems)', await until(`${PG(H)}.jobs()[0].status === 'done' && ${PG(H)}.waitingItems().length === 1`, 20000));
check('the button, the hint and the state are back to rest', await settle(H) && (await ev(`${q(H_BTN)}.textContent === '生成' && !${q(H_BTN)}.disabled`)) && (await hintOf(H)) === '');
// several jobs
await setVal(`${CARD(H)} [data-input=count]`, '3');
check('the count input: the button says how many (spec.submit.many), the form holds the number', await until(`${q(H_BTN)}.textContent === '生成 3 张' && ${PG(H)}.count() === 3 && ${PG(H)}.form().count === 3`, 3000));
await ev(`(window.__slow = { re: '/hello-comfy/api/prompt', ms: 400 }, true)`);
await click(H_BTN);
check('while it submits: the button is off, the hint line says how many jobs go (not the old hint)', await until(`${q(H_BTN)}.disabled && ${PG(H)}.submitting() === true && ${q(`${PAGE(H)} [data-part=hint]`)}.textContent === '正在提交 3 个任务…'`, 8000));
await ev(`(${ctl(H)}.submitClick(), ${ctl(H)}.submitClick(), true)`);
check('several jobs (a click while it submits is ignored): one request per job, in order, each with its own file prefix', await until(`${PG(H)}.jobs().length === 4`, 20000)
  && await (async () => {
    const posts = await reqs(/POST .*\/hello-comfy\/api\/prompt/);
    const prefixes = posts.map((p) => { const pr = JSON.parse(p[2]).prompt; return Object.values(pr).find((x) => x.class_type === 'SaveImage').inputs.filename_prefix; });
    return posts.length === 4 && new Set(prefixes).size === 4 && prefixes.every((x) => /^gen\/new\/draw_/.test(x));
  })());
await ev(`(window.__slow = null, true)`);
check('afterwards: the line is the hint again, the button is on, the form was saved', await settle(H) && (await hintOf(H)) === '' && !(await ev(`${q(H_BTN)}.disabled`)) && (await ev(`JSON.parse(localStorage.getItem('cg-page:hello-comfy')).forms.draw.count`)) === 3);
await setVal(`${CARD(H)} [data-input=count]`, '1');
await until(`${PG(H)}.count() === 1`, 2000);
await shot(shotName('hello-comfy'));

// ====================================================================================================================
// 10. seeds (MOSS: a seed input)
// ====================================================================================================================
check('MOSS 生图 opens again', await open(M, '#create/moss-image', { clear: true }));
const bodyPrompts = async (from) => (await reqs(/POST .*\/moss-image\/api\/prompt/)).slice(from).map((p) => JSON.parse(p[2]).prompt);
const seedsOf = (prompts) => prompts.map((pr) => Object.values(pr).filter((n) => n.inputs && typeof n.inputs.seed === 'number').map((n) => n.inputs.seed)[0]);
await setVal(PROMPT, '一座山');
await ev(`(${ctl(M)}.setValue('seed', { value: 1000, random: false }), ${ctl(M)}.setValue('count', 3), true)`);
check('a fixed seed and three jobs: the form says so', await until(`${q(submitBtn(M))}.textContent === '生成 3 张' && ${PG(M)}.form('t2i').seed.value === 1000 && ${PG(M)}.form('t2i').seed.random === false`, 4000));
const n0 = (await reqs(/POST .*\/moss-image\/api\/prompt/)).length;
await click(submitBtn(M));
await until(`${PG(M)}.jobs().length >= 3`, 20000);
await settle(M);
const s1 = seedsOf(await bodyPrompts(n0));
check('a fixed seed is the seed plus the index of the job: 1000, 1001, 1002', JSON.stringify(s1) === '[1000,1001,1002]', JSON.stringify(s1));
check('the fixed seed stays what it was in the form', await ev(`${PG(M)}.form('t2i').seed.value === 1000 && ${PG(M)}.form('t2i').seed.random === false`));
await ev(`(${ctl(M)}.setValue('seed', { value: 5, random: true }), ${ctl(M)}.setValue('count', 2), true)`);
const n1 = (await reqs(/POST .*\/moss-image\/api\/prompt/)).length;
await click(submitBtn(M));
await until(`${PG(M)}.jobs().length >= 5`, 20000);
await settle(M);
const s2 = seedsOf(await bodyPrompts(n1));
check('a random seed is drawn for each job (below 2^48), different', s2.length === 2 && s2.every((s) => Number.isInteger(s) && s >= 0 && s < 2 ** 48) && s2[0] !== s2[1], JSON.stringify(s2));
check('the form then shows the last seed used, still random (K3)', await ev(`${PG(M)}.form('t2i').seed.random === true && ${PG(M)}.form('t2i').seed.value === ${s2[s2.length - 1]} && ${q(`${CARD(M)} [data-input=seed]`)}.value === '${s2[s2.length - 1]}'`));
await ev(`(${ctl(M)}.setValue('count', 1), true)`);

// ====================================================================================================================
// 11. the other refusals: validate(), a user error and a bug of build.js; a machine that changes meanwhile
// ====================================================================================================================
const helloYaml = await text('/api/plugins/hello-comfy/file?path=plugin.yaml');
const helloBuild = await text('/api/plugins/hello-comfy/file?path=build.js');
const BUILD_USER = `${helloBuild.replace('function build(', 'function origBuild(')}
function validate(form) { return /坏/.test(form.values.prompt) ? [{ input: 'prompt', message: '提示词里不能有这个字' }] : []; }
function build(form, ctx) { if (/炸/.test(form.values.prompt)) throw cg.error('这句话画不了', 'prompt'); if (/崩/.test(form.values.prompt)) { const o = null; o.x = 1; } return origBuild(form, ctx); }
`;
await file('hello-comfy/file?path=build.js', 'PUT', BUILD_USER);
check('hello-comfy opens with a build.js that has validate() and refuses on purpose', await open(H) && await until(`${ST(H)}.build.fns.includes('validate')`, 15000));
const HP = `${CARD(H)} [data-input=prompt]`;
await setVal(HP, '这是坏的');
await click(H_BTN);
check('validate() refuses: its message in a toast and in the hint line, the input it names has the focus, nothing is sent', await toastIs('提示词里不能有这个字')
  && (await hintOf(H)) === '提示词里不能有这个字' && (await ev(`document.activeElement.dataset.input`)) === 'prompt' && (await reqs(/POST .*\/hello-comfy\/api\/prompt/)).length === 0);
await setVal(HP, '这句话要炸');
await click(H_BTN);
check('a user error of build() (cg.error): the same, with its own words', await toastIs('这句话画不了') && (await hintOf(H)) === '这句话画不了' && (await reqs(/POST .*\/hello-comfy\/api\/prompt/)).length === 0);
await setVal(HP, '这句话要崩');
check('a bug of build.js shows at once in the hint line (the dry run), with the plugin and the line', await until(`${q(`${PAGE(H)} [data-part=hint]`)}.textContent.startsWith('「你好 ComfyUI」的 build.js 出错')`, 8000), await hintOf(H));
await click(H_BTN);
check('…and the submit says the same in a toast; nothing is sent', await until(`${CG}.toast && ${CG}.toast.msg.startsWith('「你好 ComfyUI」的 build.js 出错') && ${CG}.toast.type === 'error'`, 8000) && (await reqs(/POST .*\/hello-comfy\/api\/prompt/)).length === 0);
await file('hello-comfy/file?path=build.js', 'PUT', helloBuild);
check('the script is put right (a new package): build.js is loaded again, the hint is empty', await until(`${ST(H)}.build.state === 'ok' && !${ST(H)}.build.fns.includes('validate')`, 10000) && await until(`${q(`${PAGE(H)} [data-part=hint]`)}.textContent === ''`, 8000));
// a machine that changes while the submit checks (MOSS: the lists are read first)
await goSub('create/moss-image');
await until(`!!${q(PROMPT)} && !${q(PAGE(M))}.hidden && ${PG(M)}.ready() && ${ST(M)}.build.state === 'ok'`, 15000);
await setVal(PROMPT, '一座桥');
await ev(`(${PG(M)}.runner.staleLists(), window.__slow = { re: '/api/models/', ms: 1500 }, true)`);
await click(submitBtn(M));
await until(`${ST(M)}.busy === true`, 3000);
await ev(`(${PG(M)}.selectMachine(${js(G4)}), true)`);
const changed = await toastIs('机器换了，请再点一次', 12000);
check('the machine changes while the submit waits for the lists: it says so, nothing is sent', changed && (await reqs(/POST .*\/moss-image\/api\/prompt/)).length === 0, JSON.stringify(await ev('window.__toasts')));
await ev(`(window.__slow = null, ${PG(M)}.selectMachine(${js(A100)}), true)`);
await settle(M);

// ====================================================================================================================
// 12. dropped and pasted files
// ====================================================================================================================
const dropOn = (id, type) => ev(`(() => { const c = ${q(CARD(id))}; const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.${type === 'audio' ? 'wav' : 'png'}', { type: '${type === 'audio' ? 'audio/wav' : 'image/png'}' }));
  const mk = (t) => new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }); const over = mk('dragover'); c.dispatchEvent(over);
  return { prevented: over.defaultPrevented }; })()`);
await goSub(`create/${H}`);
await until(`!${q(PAGE(H))}.hidden`, 4000);
const d1 = await dropOn(H, 'image');
check('a file dragged over the card: the dashed frame (drag-over), and the drop is taken by the page', d1.prevented && await until(`${q(CARD(H))}.classList.contains('drag-over')`, 2000));
await ev(`(() => { const c = ${q(CARD(H))}; c.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: document.body })); return true; })()`);
check('…it goes when the file leaves', await until(`!${q(CARD(H))}.classList.contains('drag-over')`, 2000));
await ev(`(() => { const c = ${q(CARD(H))}; const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.png', { type: 'image/png' })); c.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); return true; })()`);
check('dropped on a mode without file inputs and no paste_mode: a toast says so', await toastIs('「你好 ComfyUI」的这个方式不用文件'));
await ev(`(${CG.replace('.getState()', '')}.setState({ toast: null }), true)`);
await ev(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.png', { type: 'image/png' })); const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); document.dispatchEvent(e); return true; })()`);
check('a picture pasted while the page is shown: the same', await toastIs('「你好 ComfyUI」的这个方式不用文件'));
await goSub('create/moss-image');
await until(`!${q(PAGE(M))}.hidden`, 4000);
await ev(`(${PG(M)}.setMode('t2i'), ${CG.replace('.getState()', '')}.setState({ toast: null }), ${PG(M)}.addFiles([new File(['x'], 'a.png', { type: 'image/png' })]), true)`);
check('files on a mode without file inputs, but with a paste_mode: the page switches to it and says so', await toastIs('已切换到「一句话改图」') && (await ev(`${PG(M)}.mode()`)) === 'edit'
  && await until(`${q(`${CARD(M)} [data-mode=edit]`)}.getAttribute('aria-selected') === 'true'`, 3000));
await ev(`(${PG(M)}.setMode('t2i'), true)`);

// ====================================================================================================================
// 13. the plugin changes: a new spec, a new package, disabled, a legacy copy; build.js broken or missing
// ====================================================================================================================
await goSub(`create/${H}`);
await until(`!${q(PAGE(H))}.hidden`, 4000);
await setVal(HP, '会留下来的提示词');
const yaml2 = helloYaml.replace('\npage:\n', '\npage:\n  title: 打招呼页\n').replace('  inputs:\n', '    - id: other\n      label: 另一种\n      sub: 第二个方式\n      color: mint\n  inputs:\n');
const jobsBefore = await ev(`(window.__runner = ${PG(H)}.runner, ${PG(H)}.jobs().length)`);
check('a plugin edited on the panel (its page: changed): saved', (await file('hello-comfy/file?path=plugin.yaml', 'PUT', yaml2)).ok);
const spec2 = await until(`${q(`${CARD(H)} [data-part=card-head] h2`)}.textContent === '打招呼页' && ${qa(`${CARD(H)} [role=tablist] [data-mode]`)}.length === 2`, 10000);
check('a new spec: the title, the tabs of two modes and the page\'s values stay (the prompt typed is still there), the runner (and so its jobs and socket) too', spec2
  && await ev(`${PG(H)}.form('draw').prompt === '会留下来的提示词' && ${q(HP)}.value === '会留下来的提示词' && ${PG(H)}.spec.title === '打招呼页' && ${PG(H)}.jobs().length === ${jobsBefore} && ${PG(H)}.runner === window.__runner && ${q(`${CARD(H)} [role=tablist]`)}.getClientRects().length > 0`),
  JSON.stringify(await ev(`({ h2: ${q(`${CARD(H)} [data-part=card-head] h2`)}.textContent, modes: ${qa(`${CARD(H)} [role=tablist] [data-mode]`)}.length, title: ${PG(H)}.spec.title, form: ${PG(H)}.form('draw').prompt, ta: ${q(HP)}.value, jobs: ${PG(H)}.jobs().length })`)));
check('…the new mode has its own form (loaded from the defaults), the hint line and the submit words follow', await ev(`(() => { ${PG(H)}.setMode('other'); return true; })()`) && await until(`${PG(H)}.mode() === 'other' && ${q(`${CARD(H)} [data-mode=other]`)}.getAttribute('aria-selected') === 'true'`, 3000)
  && await ev(`${PG(H)}.form('other').steps === 8`));
await ev(`(${PG(H)}.setMode('draw'), true)`);
// a build.js that does not parse, then a missing one
await file('hello-comfy/file?path=build.js', 'PUT', 'function build() {}\nconst broken = ;\n');
await until(`(() => { const n = ${q(`${CARD(H)} [data-part=build-note]`)}; return !!n && !n.hidden && n.textContent.length > 0; })()`, 10000);
const note = await ev(`${q(`${CARD(H)} [data-part=build-note]`)}.textContent`);
check('a syntax error in build.js (a new package): the note names the plugin and the line, with 编辑 and 怎么写？', !!note && /^「你好 ComfyUI」的 build.js 第 2 行有错误：SyntaxError:/.test(note) && note.includes('编辑') && note.includes('怎么写？'), note);
check('meanwhile the form is drawn, the other page is not affected, submit is off, the hint line is not the note\'s', await ev(`${q(H_BTN)}.disabled && !!${q(HP)} && !!${q(PAGE(M))}`));
check('怎么写？ opens the guide in a new tab', await ev(`(() => { const a = ${q(`${CARD(H)} [data-part=build-note] a`)}; return a.getAttribute('href') === '/guide.html#build-errors' && a.target === '_blank' && a.rel.includes('noopener'); })()`));
await shot(shotName('broken-build'));
await click(`${CARD(H)} [data-act=edit-build]`);
const ed = await until(`(() => { const ta = document.querySelector('[role=dialog] textarea'); return !!ta && ta.value.startsWith('function build() {}'); })()`, 10000);
check('编辑 opens that plugin\'s build.js in the editor, at the line of the error', ed && await ev(`(() => { const ta = document.querySelector('[role=dialog] textarea'); return ta.value.slice(0, ta.selectionStart).split('\\n').length === 2; })()`),
  JSON.stringify(await ev(`(() => { const d = document.querySelector('[role=dialog]'); const ta = d && d.querySelector('textarea'); return d ? { dlg: d.textContent.slice(0, 80), v: ta && ta.value.slice(0, 40), sel: ta && ta.selectionStart } : null; })()`)));
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await until(`!document.querySelector('[role=dialog]')`, 4000);
await file('hello-comfy/file?path=build.js', 'DELETE');
await file('hello-comfy/file?path=plugin.yaml', 'PUT', yaml2);
await until(`(() => { const n = ${q(`${CARD(H)} [data-part=build-note]`)}; return !!n && !n.hidden && n.textContent.startsWith('读不到'); })()`, 10000);
const note2 = await ev(`${q(`${CARD(H)} [data-part=build-note]`)}.textContent`);
check('a build.js that is not there: the note says it cannot be read, with the file and the panel\'s words', !!note2 && note2.startsWith('读不到「你好 ComfyUI」的 build.js（build.js）：') && note2.includes('文件不存在'), note2);
await file('hello-comfy/file?path=build.js', 'PUT', helloBuild);
check('put right: the note goes, submit is on again', await until(`${q(`${CARD(H)} [data-part=build-note]`)}.hidden && !${q(H_BTN)}.disabled && ${ST(H)}.build.state === 'ok'`, 10000));
await file('hello-comfy/file?path=plugin.yaml', 'PUT', helloYaml);
check('the spec back as it was: one mode again', await until(`${qa(`${CARD(H)} [role=tablist] [data-mode]`)}.length === 1 && ${q(`${CARD(H)} [role=tablist]`)}.getClientRects().length === 0 && ${q(`${CARD(H)} [data-part=card-head] h2`)}.textContent === '你好 ComfyUI'`, 10000));
// disabled and enabled again
await goSub('create/moss-image');
await until(`!${q(PAGE(M))}.hidden`, 4000);
await setVal(`${CARD(M)} [data-input=prompt]`, '改了又改');
await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.forms.t2i.prompt === '改了又改'; })()`, 4000);
await goSub('create/tts');
await until(`!${q(PAGE('tts'))}.hidden`, 4000);
await fetch(`${MOCK}/api/plugins/tts`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
check('a plugin disabled: its controller goes, its sub-page button goes', await until(`!window.__cg.pages.get('tts') && !${q('#create-sub [data-sub="create/tts"]')}`, 8000));
await fetch(`${MOCK}/api/plugins/tts`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
check('…and enabled again: a new controller, the page is back with its form', await until(`!!window.__cg.pages.get('tts') && !!${q('#create-sub [data-sub="create/tts"]')}`, 8000)
  && await goSub('create/tts') && await until(`!!${q(`${PAGE('tts')} [data-input=text]`)}`, 8000));
// a stage-1 copy: the panel refuses it, the page says why and offers the built-in version
await fetch(`${MOCK}/mock/mosslegacy?on=1`);
check('MOSS 生图 as a stage-1 copy: its controller goes (the plugin has problems)', await until(`!window.__cg.pages.get('moss-image')`, 8000));
await goSub('create/moss-image');
check('…its sub-page is the note that says why, with the built-in version to update to (and an export first)', await until(`!!${q('#cp-note')} && ${q('#cp-note')}.textContent.includes('更新到内置版本 1.1.0') && !!${q('#cp-note [data-act=update-builtin]')}`, 8000)
  && await ev(`(() => { const a = Array.from(document.querySelectorAll('#cp-note a')).find((x) => x.textContent === '导出'); return !!a && a.getAttribute('download') === 'moss-image.zip' && document.querySelector('#cp-state').textContent.startsWith('插件文件有错误，修好前不能部署：'); })()`));
await fetch(`${MOCK}/mock/mosslegacy?on=0`);
check('the plugin is whole again: the page comes back with what the browser kept (the prompt typed)', await until(`!!window.__cg.pages.get('moss-image') && ${PG(M)}.form('t2i').prompt === '改了又改'`, 10000)
  && await until(`!!${q(`${PAGE(M)} [data-input=prompt]`)}`, 8000));

// ====================================================================================================================
// 14. the legacy page's state is taken over (cg-gen*), once
// ====================================================================================================================
const STYLE = 'style21-lokr-f8-step18500-comfy.safetensors';
const CLIENT = 'cgoldclient4migrate';
const now = Date.now();
const P = (mode, prompt) => ({ v: 1, mode, prompt, negative: 'nsfw', steps: 25, cfg: 2.5, seed: 11, sampler: 'er_sde', scheduler: 'simple', unet: '', clip: '', vae: '', loras: [], mp: 1, aspect: '1:1', width: 1024, height: 1024 });
const OLD = {
  'cg-gen': JSON.stringify({
    mode: 'edit',
    forms: {
      t2i: { prompt: '旧页面的文生图', negative: 'old negative', aspect: 'custom', width: 1000, height: 704, mp: 1.5, seed: 4242, seedRandom: false, count: 3, steps: 30, cfg: 3.5, sampler: 'dpmpp_2m', scheduler: 'beta', slg: true, slgLayers: '7,8', slgEnd: 0.8, preview: false, vae: 'flux2-vae_small.safetensors', clip: 'qwen3.5_9b_w4a8_gptq.safetensors', loras: [{ name: STYLE, strength: 0.7 }] },
      edit: { prompt: '把外套换成红色', editStrength: 1.25, seed: 7, seedRandom: true, mp: 2, aspect: '16:9', loras: [] },
    },
    inputs: { edit: ['cg_mq1x2.png', 'cg_ref01.png'] },
  }),
  'cg-gen-machine': A100,
};
const OLD_SESSION = {
  'cg-gen-jobs': JSON.stringify([
    { id: 'old-done', machine: A100, number: 2, params: P('t2i', '海边灯塔，旧页面生成的'), labels: {}, status: 'done', images: [{ filename: 't2i_20261213-080000-abc_00001_.png', subfolder: 'gen/new', type: 'output' }], text: 'An old caption.', at: now - 90000, started: now - 89000, ended: now - 60000 },
    { id: 'old-kept', machine: A100, number: 1, params: P('t2i', '保留下来的一张'), labels: {}, status: 'done', images: [{ filename: 't2i_00012_.png', subfolder: 'gen/new', type: 'output', verdict: 'keep', kept: 'generated/moss-image/gen/t2i_00012_.png' }], at: now - 200000, ended: now - 180000 },
    { id: 'old-error', machine: A100, number: 0, params: P('edit', '失败的改图'), labels: {}, status: 'error', images: [], error: 'LoraLoaderModelOnly：Value not in list: lora_name', at: now - 300000, ended: now - 290000 },
    { id: 'old-cancelled', machine: A100, number: 0, params: P('t2i', '取消了的'), labels: {}, status: 'cancelled', images: [], at: now - 400000, ended: now - 390000 },
  ]),
  'cg-gen-client': CLIENT,
};
check('the page opens in a browser that holds the legacy page\'s state', await open(M, '#create/moss-image', { clear: true, local: OLD, session: OLD_SESSION }));
const mig = await ev(`(() => { const p = ${PG(M)}; return { mode: p.mode(), t2i: p.form('t2i'), edit: p.form('edit'), stored: JSON.parse(localStorage.getItem('cg-page:moss-image')), machine: p.machineKey(), saved: localStorage.getItem('cg-page:moss-image:machine'),
  client: sessionStorage.getItem('cg-page-client'), keys: { gen: localStorage.getItem('cg-gen'), machine: localStorage.getItem('cg-gen-machine'), jobs: sessionStorage.getItem('cg-gen-jobs'), client: sessionStorage.getItem('cg-gen-client') } }; })()`);
const t = mig.t2i;
check('t2i: the values as they were, the composite ones in their new shape', t.prompt === '旧页面的文生图' && t.negative === 'old negative' && JSON.stringify(t.size) === JSON.stringify({ aspect: 'custom', mp: 1.5, width: 1000, height: 704 })
  && JSON.stringify(t.seed) === JSON.stringify({ value: 4242, random: false }) && t.count === 3 && t.steps === 30 && t.cfg === 3.5 && t.sampler === 'dpmpp_2m' && t.scheduler === 'beta' && t.slg === true && t.slgLayers === '7,8' && t.slgEnd === 0.8
  && t.preview === false && t.vae === 'flux2-vae_small.safetensors' && JSON.stringify(t.loras) === JSON.stringify([{ name: STYLE, strength: 0.7 }]), JSON.stringify(t));
check('a retired text encoder goes back to following the deployment', t.clip === '', t.clip);
check('edit: its prompt, strength, random seed, the picture sizes, and both pictures (as names the service knows)', mig.edit.prompt === '把外套换成红色' && mig.edit.editStrength === 1.25 && JSON.stringify(mig.edit.seed) === JSON.stringify({ value: 7, random: true }) && mig.edit.size.mp === 2
  && JSON.stringify(mig.edit.images) === JSON.stringify([{ name: 'cg_mq1x2.png' }, { name: 'cg_ref01.png' }]), JSON.stringify(mig.edit));
check('the mode used last is shown (edit) and the new key is written (v 1)', mig.mode === 'edit' && mig.stored.v === 1 && mig.stored.mode === 'edit' && mig.stored.forms.t2i.prompt === '旧页面的文生图'
  && await ev(`${q(`${CARD(M)} [data-mode=edit]`)}.getAttribute('aria-selected') === 'true' && ${q(PROMPT)}.value === '把外套换成红色'`));
check('the machine used last and the client id are taken over', mig.machine === A100 && mig.saved === A100 && mig.client === CLIENT, JSON.stringify([mig.machine, mig.saved, mig.client]));
check('the old keys are untouched', mig.keys.gen === OLD['cg-gen'] && mig.keys.machine === A100 && mig.keys.jobs === OLD_SESSION['cg-gen-jobs'] && mig.keys.client === CLIENT);
const jobs = await ev(`({ page: ${PG(M)}.jobs().map((j) => [j.id, j.status, j.mode]), stored: JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs')) })`);
check('the jobs of the machine are the page\'s: every old job, with its status and its mode; the records have the new shape (meta, files; no params, no images)', jobs.page.length === 4 && jobs.page.find((j) => j[0] === 'old-error')[1] === 'error' && jobs.page.find((j) => j[0] === 'old-cancelled')[1] === 'cancelled'
  && jobs.page.find((j) => j[0] === 'old-done')[2] === 't2i' && jobs.stored.find((j) => j.id === 'old-done').meta.prompt === '海边灯塔，旧页面生成的' && !('params' in jobs.stored[0]) && !('images' in jobs.stored[0])
  && jobs.stored.find((j) => j.id === 'old-kept').files[0].verdict === 'keep', JSON.stringify(jobs.page));
await setVal(PROMPT, '新页面里改过的提示词');
await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.forms.edit.prompt === '新页面里改过的提示词'; })()`, 4000);
await nav(`${MOCK}/#plugins`);
check('a second visit does not take it over again: the new values and the jobs stay, the old keys hold the old state', await open(M) && await ev(`${PG(M)}.mode() === 'edit' && ${PG(M)}.form('edit').prompt === '新页面里改过的提示词' && ${PG(M)}.jobs().length === 4
  && localStorage.getItem('cg-gen-machine') === ${js(A100)} && JSON.parse(localStorage.getItem('cg-gen')).forms.edit.prompt === '把外套换成红色'`));

// ====================================================================================================================
// 15. the editor's 试运行 and the 素材库's hooks follow the pages
// ====================================================================================================================
const ti = await ev(`(() => { const r = window.__cg.pages.testInput('moss-image', 'edit'); return { mode: r.mode, prompt: r.values.prompt, machine: r.machine, lists: Object.keys(r.ctx.lists).length > 0, job: r.ctx.job.count, plugin: r.ctx.plugin }; })()`);
check('testInput(plugin, mode) with a page: the page\'s values for that mode, its machine and the ctx build.js is called with', ti.mode === 'edit' && ti.prompt === '新页面里改过的提示词' && ti.machine === true && ti.lists && ti.job === 1 && ti.plugin === 'moss-image', JSON.stringify(ti));
check('…a mode the plugin does not have falls back to the page\'s mode', await ev(`window.__cg.pages.testInput('moss-image', 'nope').mode === 'edit'`));
const hooks = await ev(`(() => { const h = window.__cg.pageHooks.get(); return { tag: h.modeTag({ params: { plugin: 'moss-image', mode: 'edit' } }), label: h.modeLabel('moss-image', { plugin: 'moss-image', mode: 't2i' }), none: h.modeTag({ params: { plugin: 'nope', mode: 'edit' } }), v1: h.modeTag({ params: { v: 1, mode: 'control' } }), tts: h.modeLabel('hello-comfy', { mode: 'draw' }) }; })()`);
check('the 素材库\'s hooks: the mode\'s colour and name of a picture, the owner by params.plugin or (v1) the page that took the legacy page over; unknown ones are nothing',
  hooks.tag && hooks.tag.color === 'mint' && hooks.tag.label === '一句话改图' && hooks.label === '文生图' && hooks.none === null && hooks.v1 && hooks.v1.label === '按参考图重画' && hooks.tts === '画一张', JSON.stringify(hooks));

// ====================================================================================================================
// 16. no horizontal overflow, no page errors
// ====================================================================================================================
await goSub('create/hello-comfy');
await until(`!${q(PAGE(H))}.hidden`, 4000);
await noOverflow('hello-comfy');
await goSub('create/tts');
await until(`!${q(PAGE('tts'))}.hidden`, 4000);
await noOverflow('speech plugin');
await goSub('create/moss-image');
await until(`!${q(PAGE(M))}.hidden`, 4000);
await noOverflow('MOSS 生图 (edit mode)');
await frames();
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR|WebSocket/.test(e));
check('no page errors', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
await fetch(`${MOCK}/mock/comfy?reset=1`);
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
