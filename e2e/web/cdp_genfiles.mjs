// Files on the real generated plugin page of 创作 (web/src/pages/create/gen: the card's drop, the paste listener, `addFiles`, gen/fileInputs.ts, and
// the pictures and sound inputs it feeds): MOSS 生图 (its 一句话改图 / 按参考图重画 / 图生图 modes have the pictures input) and the speech plugin
// (the sound input), against the mock's ComfyUI and speech service. Moved over from the old cdp_flow.mjs (a picture and a submit), cdp_migrate.mjs,
// cdp_t6.mjs (a drop, a paste, paste_mode), cdp_audio.mjs and cdp_ttsmock.mjs (what the page does with files); the inputs' own states are
// cdp_formimages.mjs / cdp_formaudio.mjs.
// Covered: a pasted picture (Ctrl+V on the document, in a field, with no files in the clipboard, on another sub-page), a dropped picture, several, more
// than fit, a wrong type, one too large, a sound on a page with no sound input, a picture dropped on a mode without the input (paste_mode: the switch
// and its toast), a mode left and come back to (the object URLs still alive), the reset, the saving (a local picture is not kept, a named one and one
// of the 素材库 are, a reload gives them back), a submit with a local picture (the hint 「正在上传图片…」, the name written into the form and saved, the
// workflow that is sent), with a 素材库 picture, one whose upload fails (refused, the form unchanged); the sounds: dropped, pasted, picked, recorded
// with the fake microphone, taken from the 素材库, several at once, a wrong type, one too large, held back and failed uploads, a sound of the 素材库
// with its title and text coming back after a reload, a submit with a sound (the request of the speech service), files on a placeholder page and on a
// page with a broken build.js, the object URLs made and given back, no overflow.
// What this does not look at: the right-hand column (the stage, the job list): `page.jobs()`, the requests (`window.__reqs`) and the storage are.
// usage: MOCK_EXTRA=1 MOCK_TTS=1 node web/cdp_genfiles.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MEDIA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const MOCK = BASE;
await fetch(`${MOCK}/mock/pending?n=0`);
await fetch(`${MOCK}/mock/comfy?reset=1&slow=40`);
await fetch(`${MOCK}/mock/tts?reset=1`);
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: MEDIA } : { width: 1200, height: 900, dpr: 1, extraArgs: MEDIA });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const js = (s) => JSON.stringify(s);
const A100 = 'default/grab-1765341021';
const ctl = (id) => `window.__cg.pages.get(${js(id)})`;
const PG = (id) => `${ctl(id)}.page`;
const ST = (id) => `${ctl(id)}.store.getState()`;
const PAGE = (id) => `[data-part=page][data-plugin=${id}]`;
const CARD = (id) => `${PAGE(id)} [data-part=card]`;
const q = (s) => `document.querySelector(${js(s)})`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; if (!x) return false; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => [r[1], decodeURIComponent(r[0]), r[2]])`);
const hintOf = (id) => ev(`(${q(`${PAGE(id)} [data-part=hint]`)} || {}).textContent`);
const submitBtn = (id) => `${PAGE(id)} [data-part=submit-button]`;
const goSub = (to) => click(`#create-sub [data-sub="${to}"]`);
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};
const toasts = () => ev(`window.__toasts.slice()`);
const toastIs = async (msg, ms = 8000) => (await until(`window.__toasts.includes(${js(msg)})`, ms)) || false;
const lib = (path, method = 'GET', body) => fetch(`${MOCK}${path}`, { method, body, headers: body && typeof body === 'string' ? { 'Content-Type': 'application/json' } : {} });
const push = (event, data) => fetch(`${MOCK}/mock/push?event=${event}&data=${encodeURIComponent(JSON.stringify(data))}`);

await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try {
    const drop = () => [localStorage, sessionStorage].forEach((s) => Object.keys(s).filter((k) => /^cg-(page|gen)/.test(k)).forEach((k) => s.removeItem(k)));
    if (!sessionStorage.getItem('cg-init')) { drop(); sessionStorage.setItem('cg-init', '1'); }
  } catch (e) {}
  const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };
  // a request held back: window.__slow = { re, ms }, and the uploads to the 素材库 behind a gate (window.__hold() / window.__open())
  window.__slow = null; window.__gate = null;
  const __g = window.fetch;
  window.fetch = (u, o) => { const s = window.__slow; const g = window.__gate;
    if (g && /\\/api\\/library\\/upload/.test(String(u))) return g.then(() => __g(u, o));
    if (s && new RegExp(s.re).test(String(u))) return new Promise((r) => setTimeout(r, s.ms)).then(() => __g(u, o));
    return __g(u, o); };
  window.__hold = () => { window.__gate = new Promise((r) => { window.__open = () => { window.__gate = null; r(); }; }); };
  window.__urls = { made: [], revoked: [] };
  const mk = URL.createObjectURL.bind(URL); const rv = URL.revokeObjectURL.bind(URL);
  // only the URLs of files a person gave (the page's own blobs, a picture of the waiting list, are not ours to count)
  URL.createObjectURL = (o) => { const u = mk(o); if (o instanceof File) window.__urls.made.push(u); return u; };
  URL.revokeObjectURL = (u) => { window.__urls.revoked.push(u); rv(u); };
  window.mkPng = (name, w = 64, h = 48) => new Promise((res) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#3a7'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e53'; g.fillRect(8, 8, 20, 20); c.toBlob((bl) => res(new File([bl], name, { type: 'image/png' })), 'image/png'); });
  window.mkWav = (sec, rate = 8000) => { const n = Math.round(sec * rate); const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 0.4 * 32767), true);
    return buf; };
  window.wavFile = (name, sec = 1, type = 'audio/wav') => new File([mkWav(sec)], name, { type });
  window.dtOf = (files) => { const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f)); return dt; };
  // a drop as a browser makes it, on an element
  window.dropOn = (el, files) => { const dt = dtOf(files); const mk = (t) => new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt });
    el.dispatchEvent(mk('dragenter')); const over = mk('dragover'); el.dispatchEvent(over); const drop = mk('drop'); el.dispatchEvent(drop); return { over: over.defaultPrevented, drop: drop.defaultPrevented }; };
  // Ctrl+V: a paste event with the files in the clipboard, from an element (the document by default); true when the page took it (preventDefault)
  window.pasteFiles = (files, from) => { const e = new ClipboardEvent('paste', { clipboardData: dtOf(files), bubbles: true, cancelable: true }); (from || document).dispatchEvent(e); return e.defaultPrevented; };
  window.__streams = [];
  if (navigator.mediaDevices) { const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s; }; }`,
});
async function nav(url) {
  await ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url });
}
async function open(id, hash = `#create/${id}`, wait = true) {
  await nav(`${MOCK}/${hash}`);
  const ok = await until(`!!window.__cg && !!window.__cg.pages && !!${ctl(id)} && !!${q(PAGE(id))}`, 30000, 150);
  await ev(`(window.__toasts = [], (() => { let last = 0; window.__cg.store.subscribe((s) => { if (s.toast && s.toast.id !== last) { last = s.toast.id; window.__toasts.push(s.toast.msg); } }); })(), true)`).catch(() => false);
  if (ok && wait) await until(`${PG(id)}.ready() && ${ST(id)}.build.state === 'ok' && !!${PG(id)}.lists`, 30000, 150);
  return ok;
}
/** Every text the hint line of the submit held from now on (the store's `submitHint`: a state that lasts a moment is not missed by a poll). */
const watchHints = (id) => ev(`(() => { window.__hints = []; ${ST(id)}; ${ctl(id)}.store.subscribe((s) => { if (s.submitHint && window.__hints[window.__hints.length - 1] !== s.submitHint) window.__hints.push(s.submitHint); }); return true; })()`);
const hints = () => ev(`window.__hints.slice()`);
const settle = (id) => until(`${ST(id)}.build.state === 'ok' && !${ST(id)}.busy && !${ST(id)}.submitting`, 20000);
const stored = (id) => ev(`JSON.parse(localStorage.getItem('cg-page:${id}') || 'null')`);
const revoked = (u) => ev(`window.__urls.revoked.includes(${js(u)})`);
/** The urls the page made and did not give back. */
const alive = () => ev(`window.__urls.made.filter((u) => !window.__urls.revoked.includes(u))`);
const dropCard = (id, files) => ev(`(async () => { const f = await Promise.all([${files.join(',')}]); return dropOn(${q(CARD(id))}, f); })()`);
const paste = (files, from = 'document') => ev(`(async () => { const f = await Promise.all([${files.join(',')}]); return pasteFiles(f, ${from}); })()`);
const png = (n) => `mkPng(${js(n)})`;
const wav = (n, sec = 1) => `Promise.resolve(wavFile(${js(n)}, ${sec}))`;
const txt = (n) => `Promise.resolve(new File(['hello'], ${js(n)}, { type: 'text/plain' }))`;

// ====================================================================================================================
// 1. MOSS 生图: pictures
// ====================================================================================================================
const M = 'moss-image';
check('MOSS 生图 opens', await open(M));
await ev(`(${PG(M)}.setMode('edit'), true)`);
await until(`${q(`${CARD(M)} [data-part=drop]`)}`, 5000);
const IMG = `${ST(M)}.forms.edit.images`;
const ITEM = `${CARD(M)} [data-part=input-item]`;
/** What the form holds of the pictures: the raw items. */
const items = (mode = 'edit') => ev(`((${ST(M)}.forms[${js(mode)}] || {}).images || []).map((x) => ({ name: x.name || null, file: x.file ? x.file.name : null, url: x.url || null, lib: x.lib || null, mtime: x.mtime ?? null }))`);
const tiles = () => ev(`Array.from(document.querySelectorAll(${js(ITEM)})).map((t) => ({ slot: t.querySelector('[data-part=input-slot]').textContent, src: t.querySelector('img').getAttribute('src'), w: t.querySelector('img').naturalWidth }))`);
const dropText = () => ev(`(${q(`${CARD(M)} [data-part=drop]`)}.textContent || '').replace('+', '')`);
const nTiles = (n) => until(`document.querySelectorAll(${js(ITEM)}).length === ${n}`, 5000);
const clearImages = async () => { await ev(`${ctl(M)}.setValue('images', []); true`); await until(`${IMG}.length === 0`, 3000); };
check('one mode with the pictures input, empty: the drop zone says how to add one', (await dropText()) === '点击选择图片、拖进来，或直接 Ctrl+V 粘贴' && (await tiles()).length === 0 && (await items()).length === 0, await dropText());

// ---- a pasted picture
check('Ctrl+V with a picture: the page takes it (no default action), and it is the picture to edit', await paste([png('p1.png')]) === true && await until(`${IMG}.length === 1`, 5000));
let it = await items();
check('the form holds the file with its object URL (nothing named yet); the tile shows it under the tag of the slot', it[0].file === 'p1.png' && /^blob:/.test(it[0].url) && it[0].name === null
  && await nTiles(1) && (await tiles())[0].slot === '要改的图' && (await tiles())[0].src === it[0].url, JSON.stringify(it));
check('…the drop zone now asks for one more, and nothing was said', (await dropText()) === '再加一张参考图（可选）：点击、拖进来或 Ctrl+V' && (await toasts()).length === 0, await dropText());
check('…it is not kept (a local file cannot be): the saved form has no pictures', await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.mode === 'edit' && Array.isArray(s.forms.edit.images) && s.forms.edit.images.length === 0; })()`, 5000));
check('a paste with no file in it (text) is not the page\'s: the browser keeps it', await ev(`pasteFiles([])`) === false && (await items()).length === 1);
check('a file that is not a picture or a sound (a text file) is not taken from the clipboard', await paste([txt('n.txt')]) === false && (await items()).length === 1);
await ev(`${q(`${CARD(M)} [data-input=prompt]`)}.focus(); true`);
check('Ctrl+V while a field has the focus (the prompt): the page takes the picture too, as the old page did', await paste([png('p2.png')], q(`${CARD(M)} [data-input=prompt]`)) === true && await until(`${IMG}.length === 2`, 5000));
it = await items();
check('…as the second picture, after the first (the slot tags: 要改的图, 参考图 2)', it.map((x) => x.file).join() === 'p1.png,p2.png' && await nTiles(2) && (await tiles()).map((t) => t.slot).join() === '要改的图,参考图 2', JSON.stringify(it));

// ---- dropped pictures
const over = await dropCard(M, [png('d1.png')]);
check('a drop on the card: the page takes it (dragover and drop are not left to the browser), the third picture lands and the zone is full', over.over && over.drop && await until(`${IMG}.length === 3`, 5000)
  && await until(`${q(`${CARD(M)} [data-part=drop]`)}.hidden`, 3000), JSON.stringify(over));
check('the frame of the drag goes with the drop', !(await ev(`${q(CARD(M))}.classList.contains('drag-over')`)));
const before4 = await items();
await dropCard(M, [png('d2.png')]);
check('a drop on a full list: the new picture takes the last place and the one it pushes out gives back its object URL', await until(`${IMG}[2].file.name === 'd2.png'`, 5000) && await revoked(before4[2].url));
const after4 = await items();
check('the others are untouched (the same object URLs, none given back)', after4[0].url === before4[0].url && after4[1].url === before4[1].url && !(await revoked(after4[0].url)) && !(await revoked(after4[1].url)));
check('every object URL the page made and did not give back is one a picture of the list holds', JSON.stringify((await alive()).sort()) === JSON.stringify(after4.map((x) => x.url).sort()), JSON.stringify(await alive()));
check('the thumbnails show the three files (decoded)', await until(`Array.from(document.querySelectorAll(${js(`${ITEM} img`)})).length === 3 && Array.from(document.querySelectorAll(${js(`${ITEM} img`)})).every((i) => i.naturalWidth === 64)`, 5000));
await shot(shotName('moss-full'));
await clearImages();
await dropCard(M, [png('s1.png'), png('s2.png')]);
check('two pictures dropped together: both, in the order they came', await until(`${IMG}.length === 2`, 5000) && (await items()).map((x) => x.file).join() === 's1.png,s2.png');

// ---- what is refused
const nT = (await toasts()).length;
await dropCard(M, [txt('notes.txt')]);
check('a file of another type: 只支持 PNG、JPG、WebP 图片, the list as it was', await toastIs('只支持 PNG、JPG、WebP 图片') && (await items()).length === 2);
await dropCard(M, [`Promise.resolve(new File([new Uint8Array(41 * 1024 * 1024)], 'big.png', { type: 'image/png' }))`]);
check('a picture over 40 MB: 图片太大了（超过 40 MB）, the list as it was', await toastIs('图片太大了（超过 40 MB）') && (await items()).length === 2);
await dropCard(M, [wav('v.wav')]);
check('a sound on a page with no sound input goes to the pictures, which say 只支持 PNG、JPG、WebP 图片', await until(`window.__toasts.filter((t) => t === '只支持 PNG、JPG、WebP 图片').length === 2`, 5000) && (await items()).length === 2 && (await toasts()).length === nT + 3, JSON.stringify(await toasts()));

// ---- a mode left and come back to, the reset
const urlsBefore = (await items()).map((x) => x.url);
await ev(`(${PG(M)}.setMode('control'), true)`);
await until(`${PG(M)}.mode() === 'control'`, 3000);
check('another mode has its own pictures input (empty: its form is its own)', (await items('control')).length === 0 && await nTiles(0));
await ev(`(${PG(M)}.setMode('edit'), true)`);
check('back: the same pictures, their object URLs still alive and the thumbnails drawn from them', await until(`${q(`${ITEM} img`)} && ${q(`${ITEM} img`)}.naturalWidth === 64`, 4000)
  && JSON.stringify((await items()).map((x) => x.url)) === JSON.stringify(urlsBefore) && (await Promise.all(urlsBefore.map((u) => ev(`fetch(${js(u)}).then((r) => r.ok)`)))).every(Boolean) && !(await Promise.all(urlsBefore.map(revoked))).some(Boolean));
await click(`${CARD(M)} [data-act=reset]`);
check('这个方式恢复默认参数 keeps the pictures (they are not a setting), their URLs alive', await toastIs('「一句话改图」的参数已恢复默认') && JSON.stringify((await items()).map((x) => x.url)) === JSON.stringify(urlsBefore)
  && !(await Promise.all(urlsBefore.map(revoked))).some(Boolean));

// ---- a picture on a page elsewhere, a drop in a mode without the input (paste_mode)
await goSub('create/hello-comfy');
await until(`!${q(PAGE('hello-comfy'))}.hidden`, 5000);
check('a picture pasted while another page is shown is that page\'s: this one is untouched', await paste([png('el.png')]) === true && await toastIs('「你好 ComfyUI」的这个方式不用文件') && (await items()).length === 2);
await goSub('create/moss-image');
await until(`!${q(PAGE(M))}.hidden`, 5000);
await clearImages();
await ev(`(${PG(M)}.setMode('t2i'), true)`);
await until(`${PG(M)}.mode() === 't2i'`, 3000);
const nT2 = (await toasts()).length;
check('Ctrl+V in a mode without the input (文生图): the page switches to 一句话改图 (paste_mode), says so, and the picture is the one to edit', await paste([png('pm.png')]) === true
  && await until(`${PG(M)}.mode() === 'edit' && ${IMG}.length === 1`, 5000) && (await toasts()).slice(nT2).join() === '已切换到「一句话改图」' && (await items())[0].file === 'pm.png' && await nTiles(1) && (await tiles())[0].slot === '要改的图');
await ev(`(${PG(M)}.setMode('t2i'), true)`);
await until(`${PG(M)}.mode() === 't2i'`, 3000);
await dropCard(M, [png('pd.png')]);
check('a drop in 文生图 does the same: the switch, its toast, the second picture', await until(`${PG(M)}.mode() === 'edit' && ${IMG}.length === 2`, 5000) && (await items()).map((x) => x.file).join() === 'pm.png,pd.png');
check('no other mode got the pictures', (await items('t2i')).length === 0 && (await items('control')).length === 0 && (await items('img2img')).length === 0);

// ---- saving: what a reload gives back
await ev(`${ctl(M)}.setValue('images', [{ name: 'cg_mq1x2.png' }, { name: 'cg_ref01.png', lib: 'uploads/cg_ref01.png', mtime: 5 }, { file: new File(['x'], 'z.png', { type: 'image/png' }), url: 'blob:none' }]); true`);
await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.forms.edit.images.length === 2; })()`, 5000);
check('saved: the pictures with a name (a 素材库 one with its path and mtime), not the local file', JSON.stringify((await stored(M)).forms.edit.images) === JSON.stringify([{ name: 'cg_mq1x2.png' }, { name: 'cg_ref01.png', lib: 'uploads/cg_ref01.png', mtime: 5 }]), JSON.stringify((await stored(M)).forms.edit.images));
check('a new visit: the two come back, the local file does not', await open(M) && await ev(`${PG(M)}.mode() === 'edit'`) && JSON.stringify(await items()) === JSON.stringify([{ name: 'cg_mq1x2.png', file: null, url: null, lib: null, mtime: null }, { name: 'cg_ref01.png', file: null, url: null, lib: 'uploads/cg_ref01.png', mtime: 5 }]), JSON.stringify(await items()));
check('…and are drawn: a tile each, the 素材库 one by its thumbnail address', await nTiles(2) && (await tiles())[1].src.includes('cg_ref01.png') && (await tiles())[0].src.includes('cg_mq1x2.png'), JSON.stringify(await tiles()));
await clearImages();
await paste([png('gone.png')]);
await until(`${IMG}.length === 1`, 3000);
await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && s.forms.edit.images.length === 0; })()`, 5000);
check('a local picture that was never uploaded does not come back after a reload', await open(M) && (await items()).length === 0 && await nTiles(0));

// ---- a submit with a local picture
await ev(`${PG(M)}.selectMachine(${js(A100)}); true`);
await until(`${PG(M)}.ready() && !${q(submitBtn(M))}.disabled`, 10000);
await setVal(`${CARD(M)} [data-input=prompt]`, '把外套换成黑色大衣');
await paste([png('sub1.png')]);
await until(`${IMG}.length === 1`, 3000);
await ev(`(window.__slow = { re: '/upload/image', ms: 900 }, true)`);
await watchHints(M);
await click(submitBtn(M));
check('the submit uploads the file first: the hint line says 正在上传图片…', await until(`${q(`${PAGE(M)} [data-part=hint]`)}.textContent === '正在上传图片…'`, 8000), await hintOf(M));
check('…the button is off while it does', await ev(`${q(submitBtn(M))}.disabled`));
await ev(`(window.__slow = null, true)`);
check('the picture goes to the machine\'s ComfyUI (one POST /upload/image) and the name it got is written into the form\'s item (which keeps its file)', await until(`!!${IMG}[0].name`, 10000)
  && (await reqs(/POST .*upload\/image/)).length === 1 && await ev(`${IMG}[0].file.name === 'sub1.png'`));
const upName = await ev(`${IMG}[0].name`);
const PROMPT_POST = /POST .*\/api\/prompt/;
check('the build gets the name: the workflow sent to ComfyUI holds it (POST /api/prompt)', await until(`window.__reqs.some((r) => r[1] === 'POST' && /api\\/prompt/.test(r[0]))`, 15000)
  && (await reqs(PROMPT_POST)).length === 1 && (await reqs(PROMPT_POST))[0][2].includes(upName), upName);
check('the submit ends: the hint is back, the button on', await settle(M) && (await hintOf(M)) === '' && !(await ev(`${q(submitBtn(M))}.disabled`)));
check('the name is saved (and nothing else of the file)', await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); return !!s && JSON.stringify(s.forms.edit.images) === JSON.stringify([{ name: ${js(upName)} }]); })()`, 5000), JSON.stringify((await stored(M)).forms.edit.images));
check('a new visit gives that picture back, by name', await open(M) && JSON.stringify((await items()).map((x) => x.name)) === JSON.stringify([upName]) && await nTiles(1));

// ---- a submit with a picture of the 素材库
await clearImages();
await click(`${CARD(M)} [data-act=library]`);
await until(`${q('[data-part=picker-item][data-path="uploads/cg_ref01.png"]')}`, 6000);
await click('[data-part=picker-item][data-path="uploads/cg_ref01.png"] [data-part=picker-pick]');
if (await ev(`!!${q('[data-part=picker]')}`)) await click('[data-part=picker] button[type=submit]');
check('a picture taken from the 素材库 is in the list with its path', await until(`${IMG}.length === 1 && ${IMG}[0].lib === 'uploads/cg_ref01.png'`, 5000));
const nPr = (await reqs(PROMPT_POST)).length;
await watchHints(M);
await click(submitBtn(M));
check('a submit with it: 正在上传图片… too (the machine has to get the file), then 正在提交…', await until(`window.__hints.includes('正在提交…')`, 15000) && (await hints()).join() === '正在上传图片…,正在提交…', JSON.stringify(await hints()));
check('it goes through: a workflow with its name is sent, the form holds the name and still its path', await until(`(window.__reqs.filter((r) => r[1] === 'POST' && /api\\/prompt/.test(r[0]))).length === ${nPr + 1}`, 20000) && await settle(M)
  && (await ev(`${IMG}[0].lib === 'uploads/cg_ref01.png' && !!${IMG}[0].name`)) && (await reqs(PROMPT_POST)).slice(-1)[0][2].includes(await ev(`${IMG}[0].name`)));
check('saved with its path and mtime', await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:moss-image') || 'null'); const i = s && s.forms.edit.images[0]; return !!i && i.lib === 'uploads/cg_ref01.png' && !!i.name; })()`, 5000));

// ---- an upload that fails
await clearImages();
await paste([png('fail1.png')]);
await until(`${IMG}.length === 1`, 3000);
const nPr2 = (await reqs(PROMPT_POST)).length;
await ev(`(window.__fail = { re: 'POST .*upload/image', status: 500, error: '磁盘满了' }, true)`);
await click(submitBtn(M));
check('an upload that fails refuses the submit with the reason (a toast); nothing is sent to /api/prompt', await until(`window.__toasts.some((t) => t.includes('磁盘满了'))`, 10000) && await settle(M)
  && (await reqs(PROMPT_POST)).length === nPr2, JSON.stringify(await toasts()));
check('the form is as it was: the file is still there, no name, the hint is empty and the button on', await ev(`${IMG}.length === 1 && ${IMG}[0].file.name === 'fail1.png' && !${IMG}[0].name`) && (await hintOf(M)) === '' && !(await ev(`${q(submitBtn(M))}.disabled`)));
await ev(`(window.__fail = null, true)`);
await click(submitBtn(M));
check('…and the next submit, the service answering, goes through', await until(`!!${IMG}[0].name`, 10000) && await until(`(window.__reqs.filter((r) => r[1] === 'POST' && /api\\/prompt/.test(r[0]))).length === ${nPr2 + 1}`, 20000) && await settle(M));
await noOverflow('MOSS 生图 with its pictures');
await shot(shotName('moss-files'));
check('the page with a broken build.js opens', await open('broken-build', '#create/broken-build', false));
await until(`${q(`${CARD('broken-build')} [data-part=build-note]`)} && !${q(`${CARD('broken-build')} [data-part=build-note]`)}.hidden`, 10000);
await dropCard('broken-build', [png('b.png')]);
check('a picture dropped on a page without file inputs (its build.js is broken, the form is drawn): 「坏脚本」的这个方式不用文件', await toastIs('「坏脚本」的这个方式不用文件'));

// ====================================================================================================================
// 2. the speech plugin: sounds
// ====================================================================================================================
const T = 'tts';
await lib('/api/library/meta', 'PUT', JSON.stringify({ path: 'uploads/ref_voice.wav', title: '参考音色', text: '你好，这是参考文本。' }));
check('the speech page opens (a placeholder: no model yet)', await open(T, '#create/tts', false));
await until(`${q(`${CARD(T)} [data-part=audio-field]`)}`, 8000);
const VOICE = `${ST(T)}.forms.speak.voice`;
const voices = () => ev(`((${ST(T)}.forms.speak || {}).voice || []).map((x) => ({ name: x.name || null, file: x.file ? x.file.name : null, url: x.url || null, lib: x.lib || null, up: !!x.uploading, title: x.title || null, text: x.text || null }))`);
const stable = (n) => until(`(() => { const v = ((${ST(T)}.forms.speak || {}).voice || []); return v.length === ${n} && v.every((x) => !x.uploading); })()`, 15000);
const nameOk = (v) => !!v && !!v.name && !!v.lib;
check('the placeholder page has the sound input and an empty list', (await voices()).length === 0 && !!(await ev(`!!${q(`${CARD(T)} [data-part=audio-field]`)}`)));

// ---- a dropped sound (also on a placeholder page: the page takes files whatever its state)
const dd = await dropCard(T, [wav('d.wav', 1.5)]);
check('a sound dropped on the card of a placeholder page: the page takes it; the row is there, uploading', dd.over && dd.drop && await until(`${VOICE}.length === 1`, 5000));
check('…the file goes to the 素材库 (POST /api/library/upload?name=d.wav) and the row is replaced by the stored sound', await stable(1)
  && (await reqs(/POST .*\/api\/library\/upload/)).filter((r) => r[1].includes('name=d.wav')).length === 1, JSON.stringify(await voices()));
const vv = await voices();
check('the item is the stored one: no file, no object URL, the 素材库\'s path, the file\'s name as the title', nameOk(vv[0]) && vv[0].file === null && vv[0].url === null && vv[0].lib.startsWith('uploads/') && vv[0].title === 'd', JSON.stringify(vv));
check('the object URL of the file was given back; the row shows the title', (await alive()).length === 0 && await until(`(${q(`${CARD(T)} [data-part=audio-title]`)} || {}).textContent === 'd'`, 4000));
check('saved: the sound with its path', await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:tts') || 'null'); const i = s && s.forms.speak.voice[0]; return !!i && !!i.name && i.lib === ${js(vv[0].lib)}; })()`, 5000));

// ---- pasted, several, refused
check('Ctrl+V with a sound (audio/wav): the page takes it; the one voice (max 1) is replaced', await paste([wav('pasted.wav')]) === true && await stable(1) && (await voices())[0].name.includes('pasted'), JSON.stringify(await voices()));
await ev(`window.__hold(); true`);
const nUp2 = (await reqs(/POST .*\/api\/library\/upload/)).length;
await dropCard(T, [wav('one.wav'), wav('two.wav')]);
check('two sounds for a list that holds one: the second takes the place (one row, uploading) while the uploads are held back', await until(`${VOICE}.length === 1 && ${VOICE}[0].uploading === true && ${VOICE}[0].file.name === 'two.wav'`, 5000));
check('…a row that says 上传中…, and the first object URL was given back (only the second is alive)', await until(`${q(`${CARD(T)} [data-part=audio-spin]`)}`, 3000) && (await alive()).length === 1, JSON.stringify(await alive()));
await ev(`window.__open(); true`);
check('the uploads end: one sound is in the list, the second (the first does not come back)', await stable(1) && (await voices())[0].name.includes('two') && await until(`window.__reqs.filter((r) => /POST .*\\/api\\/library\\/upload/.test(r[1] + ' ' + r[0])).length === ${nUp2 + 1}`, 5000), JSON.stringify(await voices()));
await dropCard(T, [txt('notes.txt')]);
check('a file of another type: 只支持 WAV、MP3、FLAC、OGG、M4A、OPUS、AAC 音频, the list as it was', await toastIs('只支持 WAV、MP3、FLAC、OGG、M4A、OPUS、AAC 音频') && (await voices()).length === 1);
await dropCard(T, [`Promise.resolve(new File([new Uint8Array(51 * 1024 * 1024)], 'big.wav', { type: 'audio/wav' }))`]);
check('a sound over 50 MB: 音频太大了（超过 50 MB）, the list as it was', await toastIs('音频太大了（超过 50 MB）') && (await voices()).length === 1);
await dropCard(T, [png('pic.png')]);
check('a picture on a page without a pictures input is handed to the sounds, which refuse it', await until(`window.__toasts.filter((t) => t === '只支持 WAV、MP3、FLAC、OGG、M4A、OPUS、AAC 音频').length === 2`, 5000));

// ---- the sound input itself: picked, recorded, from the 素材库
await ev(`(() => { const inp = ${q(`${CARD(T)} input[type=file][data-input=voice]`)}; inp.files = dtOf([wavFile('pick.wav', 1)]).files; inp.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
check('a file picked with the input of the part: the same upload, the sound replaces the one held', await stable(1) && (await voices())[0].name.includes('pick'), JSON.stringify(await voices()));
await click(`${CARD(T)} [data-part=audio-row] [data-act=swap]`);
await until(`${q(`${CARD(T)} [data-part=audio-swap]`)}`, 3000);
await click(`${CARD(T)} [data-part=audio-swap] button:nth-of-type(3)`);
check('录音 (under 换一个): the dialog opens', await until(`${q('[data-rec=start]')}`, 5000));
await click('[data-rec=start]');
check('the fake microphone records', await until(`${q('[data-part=recorder]')} && ${q('[data-part=recorder]')}.dataset.state === 'recording'`, 8000));
await until(`/^00:0[1-9]/.test(${q('[data-part=recorder-timer]')}.textContent)`, 8000);
await click('[data-rec=stop]');
await until(`${q('[data-part=recorder]')}.dataset.state === 'review'`, 10000);
await ev(`(() => { const x = ${q('[data-rec=name]')}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x, '我的录音'); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await click('[data-rec=use]');
check('用这段: the recording is uploaded as 录音-YYYYMMDD-HHMMSS.wav, the title typed is the sound\'s title (PUT /api/library/meta), the form holds it', await stable(1) && /^录音-\d{8}-\d{6}\.wav$/.test((await voices())[0].name) && (await voices())[0].title === '我的录音'
  && (await reqs(/PUT .*\/api\/library\/meta/)).slice(-1)[0][2].includes('我的录音'), JSON.stringify(await voices()));
check('the microphone is let go (every track ended)', await until(`window.__streams.length > 0 && window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended'))`, 4000));
await click(`${CARD(T)} [data-part=audio-row] [data-act=swap]`);
await until(`${q(`${CARD(T)} [data-part=audio-swap]`)}`, 3000);
await click(`${CARD(T)} [data-part=audio-swap] button:nth-of-type(2)`);
await until(`${q('[data-part=picker-item][data-path="uploads/ref_voice.wav"]')}`, 6000);
await click('[data-part=picker-item][data-path="uploads/ref_voice.wav"] [data-part=picker-pick]');
if (await ev(`!!${q('[data-part=picker]')}`)) await click('[data-part=picker] button[type=submit]');
check('从素材库选: a sound of 上传的 is in with its title and its reference text', await stable(1) && (await voices())[0].lib === 'uploads/ref_voice.wav' && (await voices())[0].title === '参考音色' && (await voices())[0].text === '你好，这是参考文本。', JSON.stringify(await voices()));

// ---- what a reload gives back
await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:tts') || 'null'); const i = s && s.forms.speak.voice[0]; return !!i && i.lib === 'uploads/ref_voice.wav' && i.text === '你好，这是参考文本。'; })()`, 5000);
check('saved: its name, path, mtime, title and text', await ev(`(() => { const i = JSON.parse(localStorage.getItem('cg-page:tts')).forms.speak.voice[0]; return i.name === 'ref_voice.wav' && i.title === '参考音色' && i.text === '你好，这是参考文本。' && 'mtime' in i; })()`));
check('a new visit: the sound comes back with its title and its text, its row shows the title', await open(T, '#create/tts', false) && await until(`${VOICE}.length === 1`, 8000)
  && await until(`(${q(`${CARD(T)} [data-part=audio-title]`)} || {}).textContent === '参考音色'`, 8000) && (await voices())[0].text === '你好，这是参考文本。' && (await voices())[0].lib === 'uploads/ref_voice.wav', JSON.stringify(await voices()));
await ev(`window.__hold(); true`);
await paste([wav('late.wav')]);
await until(`${VOICE}[0].uploading === true`, 4000);
await ev(`${ctl(T)}.saveNow(); true`);
check('a sound still uploading is not saved (the saved form has no voice)', (await ev(`JSON.parse(localStorage.getItem('cg-page:tts')).forms.speak.voice.length`)) === 0);
check('…and the row says 上传中…', await ev(`!!${q(`${CARD(T)} [data-part=audio-spin]`)}`));
await ev(`window.__open(); true`);
await stable(1);
await ev(`(window.__fail = { re: 'POST /api/library/upload', status: 500, error: '磁盘满了' }, true)`);
await dropCard(T, [wav('坏.wav')]);
check('an upload that fails: the row goes, 「坏.wav」上传失败：磁盘满了, the object URL is given back, the list is empty (the sound that was there went when the new one came)', await toastIs('「坏.wav」上传失败：磁盘满了') && await until(`${VOICE}.length === 0`, 5000) && (await alive()).length === 0);
await ev(`(window.__fail = null, true)`);

// ---- the reset, the second sound input, a submit
await dropCard(T, [wav('keep.wav')]);
await stable(1);
await click(`${CARD(T)} [data-act=reset]`);
check('the reset keeps the sound', await until(`${VOICE}.length === 1`, 3000) && (await voices())[0].name.includes('keep') && await until(`window.__toasts.some((t) => /的参数已恢复默认$/.test(t))`, 3000));
await ev(`${ctl(T)}.setValue('emotion', 'audio'); true`);
await until(`${q(`${CARD(T)} input[type=file][data-input=emo_audio]`)}`, 5000);
await dropCard(T, [wav('emo.wav')]);
check('with a second sound input shown, a dropped sound goes to the first (the voice), as the old page did', await stable(1) && (await voices())[0].name.includes('emo') && (await ev(`(${ST(T)}.forms.speak.emo_audio || []).length`)) === 0);
await ev(`(() => { const inp = ${q(`${CARD(T)} input[type=file][data-input=emo_audio]`)}; inp.files = dtOf([wavFile('feel.wav', 1)]).files; inp.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
check('the second input takes a file of its own', await until(`(${ST(T)}.forms.speak.emo_audio || []).length === 1 && !${ST(T)}.forms.speak.emo_audio[0].uploading`, 10000));
await ev(`${ctl(T)}.setValue('emotion', 'none'); true`);
await ev(`${ctl(T)}.setValue('emo_audio', []); true`);
await fetch(`${MOCK}/mock/tts?deployable=1&slow=300&sync=-1`);
await push('plugins', {});
await until(`${PG(T)}.machines().some((m) => m.instance && m.instance.phase === 'ready')`, 15000);
await ev(`${PG(T)}.selectMachine(${js(A100)}); true`);
check('the plugin runs on the machine: the page is ready', await until(`${PG(T)}.ready() && ${ST(T)}.build.state === 'ok'`, 20000));
await setVal(`${CARD(T)} [data-input=text]`, '你好，世界');
await ev(`${ctl(T)}.setValue('voice', []); true`);
await click(`${CARD(T)} [data-act=library]`);
await until(`${q('[data-part=picker-item][data-path="uploads/ref_voice.wav"]')}`, 6000);
await click('[data-part=picker-item][data-path="uploads/ref_voice.wav"] [data-part=picker-pick]');
if (await ev(`!!${q('[data-part=picker]')}`)) await click('[data-part=picker] button[type=submit]');
await stable(1);
await shot(shotName('tts-files'));
await settle(T);
// the button stays off while the plugin record is still the placeholder one (the plugin list is read again after the push)
await until(`!!${q(submitBtn(T))} && !${q(submitBtn(T))}.disabled`, 10000);
await click(submitBtn(T));
const lastBody = async () => (await (await fetch(`${MOCK}/mock/tts/last`)).json()).last;
check('a submit with a sound of the 素材库: the service gets its name and its reference text (POST /jobs)', await until(`(window.__reqs.filter((r) => r[1] === 'POST' && /tts\\/jobs$/.test(r[0]))).length === 1`, 15000)
  && await (async () => { const l = await lastBody(); return l.voice === 'ref_voice.wav' && l.voice_text === '你好，这是参考文本。' && l.text === '你好，世界'; })(), JSON.stringify(await lastBody()));
await settle(T);
await ev(`window.__hold(); true`);
await dropCard(T, [wav('slow.wav')]);
await until(`${VOICE}[0].uploading === true`, 4000);
await click(submitBtn(T));
check('a sound still uploading refuses the submit: 声音还在上传，稍等一下 (a toast), the row still uploading, no second job is sent to the service', await toastIs('声音还在上传，稍等一下') && await settle(T)
  && (await reqs(/POST .*tts\/jobs$/)).length === 1 && await ev(`${VOICE}.length === 1 && ${VOICE}[0].uploading === true`), JSON.stringify(await toasts()));
await ev(`window.__open(); true`);
await stable(1);
await noOverflow('the speech page with a sound');
await shot(shotName('tts-files-2'));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR|WebSocket/.test(e));
check('no page errors', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
await fetch(`${MOCK}/mock/tts?reset=1`);
await fetch(`${MOCK}/mock/comfy?reset=1`);
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
