// The sound input of a plugin's form (web/src/pages/create/form/AudioField.tsx, Recorder.tsx; the decisions in web/src/lib/page/audioInput.ts):
// reference sounds picked, dropped, recorded with the microphone or taken from the 素材库. The part is put into the chat plugin's spec in
// the page's store (the way cdp_formparts.mjs does it) and drawn by the chat page's 参数 panel, the only place a PageForm is on screen today.
// Covered: what is drawn for a spec (tools by `max`, `library`, `record` and the microphone, the help line, `accept`, the sizes the old style sheet
// gives), a picked file by `input[type=file]` (a wrong type, too large, several at once, more than fit, by MIME type alone), 换一个, ×, a drop,
// an upload on its way (held back by a gate on fetch) and one that fails (`window.__fail`), the requests (`window.__reqs`), the object URLs
// (made and given back), a value restored from storage (titles of the 素材库, a file that is gone), the players (one at a time), 从素材库选
// (room, picks, a generated sound copied into 上传的), the dialog 「录音」 in every state (asking, refused in three ways, recording with clock and
// level, the limit, review with the name field, 重录, 用这段, 取消, Esc, a click outside, closing while recording: the tracks are stopped and the
// audio contexts closed on every way out), the WAV that is stored, a microphone that is not there, phone, dark, no page errors, no overflow.
// Ported from e2e/cdp_audio.mjs: encodeWav (web/src/lib/wav.test.ts), the input's checks and the recorder's.
// What this cannot reach, and what covers it instead:
//   - the stage, the strip, the review box and the job list of the speech page's results, the page's drop router (`fileParts`) and its
//     `addFiles` for pasted and dropped files of the card: they wait for the plugin page
//   - `validate()` ('声音还在上传，稍等一下', `required`): the form's own check of a plugin page; not part of this input
//   - the chat page saves the 参数 values with a request and a `File` cannot be saved: the assertions are on the form's value
//     (`extras.paramValues()`), not on what the conversation keeps; a new conversation is used so that nothing is sent
//   - what is disabled while an upload is on its way: nothing is, as in the old part; 换一个 goes (the check says so) and the row says 上传中…
//   - the pixel comparison with the old page (the speech plugin's page is not moved yet): the sizes of the old sheet are compared as numbers,
//     the part and the dialog are photographed in each state (out/*-<width>-<theme>.png) to be looked at beside the old page
// usage: MOCK_CHAT=1 MOCK_TTS=1 node web/cdp_formaudio.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MEDIA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: MEDIA } : { width: 1200, height: 900, dpr: 1, extraArgs: MEDIA });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const js = (s) => JSON.stringify(s);
const CG = 'window.__cg.store.getState()';
const CTL = `window.__cg.chat.controller('llama-chat')`;
const ST = `${CTL}.store.getState()`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const click = (s) => ev(`(() => { const e = ${q(s)}; if (!e) return false; e.click(); return true; })()`);
const J = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
const PAGE = '[data-part=page][data-plugin=llama-chat]';
const MAIN = `${PAGE} [data-part=main]`;
const listOpen = () => ev(`${q(MAIN)}.classList.contains('list-open')`);
const openDrawer = async () => { if (phone && !(await listOpen())) { await click('[data-act=list]'); await until(`getComputedStyle(${q('[data-part=list]')}).visibility === 'visible'`); await until(`${q('[data-part=list]')}.getBoundingClientRect().left >= -1`); } };
const newConv = async () => { await openDrawer(); await click('[data-act=new]'); await until(`${ST}.convId === ''`, 4000); };
const frames = () => ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
async function headAct(act) {
  if (!phone) return click(`[data-part=head-actions] [data-act=${act}]`);
  for (let i = 0; i < 4; i += 1) {
    if (!(await ev(`!!${q('[data-part=menu]')}`))) await click('[data-act=head-menu]');
    await frames();
    if (await click(`[data-part=menu] [data-act=${act}]`)) return true;
  }
  return false;
}
const panelOpen = () => ev(`(() => { const d = ${q('[data-part=drawer]')}; return !!d && !d.hidden && d.querySelector('.chat-drawer-body').dataset.part === 'params'; })()`);
async function openParams() {
  if (!(await panelOpen())) await headAct('params');
  return until(`${q('[data-part=drawer] [data-part=form]')}`, 5000);
}
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};
const near = (a, c, d = 0.6) => Math.abs(a - c) <= d;
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => r[1] + ' ' + decodeURIComponent(r[0]))`);

/** Put these inputs into the chat plugin's spec; the open panel draws them. */
async function setSpec(inputs) {
  await ev(`(() => { const c = ${CTL}; const s = c.store.getState().spec; c.store.setState({ spec: { ...s,
    modes: [{ id: 'chat', hint: '', defaults: {}, override: {} }], groups: {}, advanced_label: '更多设置',
    inputs: ${js(inputs)}, reset: { label: '回到默认' } } }); return true; })()`);
  await until(`${q('[data-part=drawer] [data-part=form]')}`, 3000);
  await frames();
}
const setParams = (o) => ev(`(() => { if (document.activeElement) document.activeElement.blur(); ${CTL}.store.setState({ newParams: ${js(o)} }); return true; })()`);
const rerender = () => ev(`(${CTL}.extras.store.setState((s) => ({ rev: s.rev + 1 })), true)`);
const FLD = (id) => `${q(`[data-input="${id}"]`)}.closest('[data-part=audio-field]')`;
/** The value the form holds for an input, as plain data. */
const val = (id) => ev(`(${CTL}.extras.paramValues()[${js(id)}] || []).map((x) => ({ name: x.name, lib: x.lib, mtime: x.mtime, up: !!x.uploading, title: x.title, text: x.text, file: x.file ? (x.file.name || 'file') : undefined, url: x.url ? String(x.url).slice(0, 5) : undefined, key: !!x.key }))`);
const names = async (id) => (await val(id)).map((x) => x.name || x.file);
const rowsOf = (id) => ev(`Array.from(${FLD(id)}.querySelectorAll('[data-part=audio-row]')).map((r) => ({ title: r.querySelector('[data-part=audio-title]').textContent, dur: r.querySelector('[data-part=audio-dur]').textContent,
  tag: (r.querySelector('[data-part=audio-slot]') || {}).textContent ?? null, state: r.dataset.state, play: r.querySelector('[data-part=audio-play]').textContent, spin: !!r.querySelector('[data-part=audio-spin]'), swap: !!r.querySelector('[data-act=swap]') }))`);
const toolsOf = (id) => ev(`Array.from(${FLD(id)}.querySelectorAll('[data-part=audio-tools] button')).map((x) => x.textContent)`);
const helpOf = (id) => ev(`${FLD(id)}.querySelector('[data-part=audio-help]').textContent`);
const lastToast = () => ev(`window.__toasts[window.__toasts.length - 1] || ''`);
const toastCount = () => ev(`window.__toasts.length`);
/** Give the file input of an input some files, as a person's choice does. */
const setFiles = (id, files) => ev(`(() => { const inp = document.querySelector('[data-input="${id}"]'); const dt = new DataTransfer();
  ${js(files)}.forEach((f) => dt.items.add(f.text ? new File(['hello'], f.name, { type: 'text/plain' }) : window.wavFile(f.name, f.sec || 1, f.extra || 0, f.type))); inp.files = dt.files;
  inp.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const dropFiles = (id, files) => ev(`(() => { const dt = new DataTransfer(); ${js(files)}.forEach((f) => dt.items.add(window.wavFile(f.name, f.sec || 1)));
  ${FLD(id)}.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
const settled = (id, n) => until(`(() => { const v = ${CTL}.extras.paramValues()[${js(id)}] || []; return v.length === ${n} && v.every((x) => !x.uploading); })()`, 10000);
const cs = (e, props) => ev(`(() => { const s = getComputedStyle(${e}); return ${js(props)}.map((p) => s[p]); })()`);
const colorOf = (cssVar) => ev(`(() => { const d = document.createElement('div'); d.style.color = 'var(${cssVar})'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);
const bgOf = (cssVar) => ev(`(() => { const d = document.createElement('div'); d.style.background = 'var(${cssVar})'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })()`);
const made = () => ev(`window.__urls.made.slice()`);
const revoked = (u) => ev(`window.__urls.revoked.includes(${js(u)})`);
const REC = '[data-part=recorder]';
const recState = () => ev(`(${q(REC)} || {}).dataset ? ${q(REC)}.dataset.state : ''`);
const recMsg = () => ev(`(${q('[data-rec=msg]')} || {}).textContent || ''`);
const recGone = () => until(`!${q(REC)}`, 4000);
const recTools = () => ev(`${qa(`${REC} [data-part=row] button`)}.map((x) => x.textContent)`);
async function recordFor(ms) {
  await click('[data-rec=start]');
  const ok = await until(`${q(REC)} && ${q(REC)}.dataset.state === 'recording'`, 6000);
  await sleep(ms);
  return ok;
}
const live = () => ev(`(() => { const s = window.__streams.flatMap((x) => x.getTracks().map((t) => t.readyState)); return { tracks: s, ctxs: window.__ctxs.map((c) => c.state) }; })()`);
const allReleased = async () => { const l = await live(); return l.tracks.every((x) => x === 'ended') && l.ctxs.every((x) => x === 'closed'); };
const settleCtx = () => until(`window.__ctxs.every((c) => c.state === 'closed')`, 3000);

// ---------- start ----------
await pageSetup(b, dark);
await J('/mock/llm?reset=1&ms=2');
await J('/mock/chatstate?reset=1');
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
await until(`${ST}.caps.state === 'ok'`, 8000);
await newConv();
await openParams();

// the bench: wav files, a record of the object URLs, the toasts, the microphone and the audio contexts, a gate on the upload
await ev(`(() => {
  window.mkWav = (sec, rate = 8000) => { const n = Math.round(sec * rate); const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 0.4 * 32767), true);
    return buf; };
  window.wavFile = (name, sec, extra = 0, type = 'audio/wav') => new File([mkWav(sec), new Uint8Array(extra)], name, { type });
  window.__urls = { made: [], revoked: [] };
  const mk = URL.createObjectURL.bind(URL); const rv = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (o) => { const u = mk(o); window.__urls.made.push(u); return u; };
  URL.revokeObjectURL = (u) => { window.__urls.revoked.push(u); rv(u); };
  window.__toasts = []; let lastId = 0;
  window.__cg.store.subscribe((s) => { if (s.toast && s.toast.id !== lastId) { lastId = s.toast.id; window.__toasts.push(s.toast.msg); } });
  window.__streams = []; window.__ctxs = []; window.__gumFail = ''; window.__gumDelay = 0;
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { if (window.__gumDelay) await new Promise((r) => setTimeout(r, window.__gumDelay)); if (window.__gumFail) throw Object.assign(new Error('x'), { name: window.__gumFail }); const s = await gum(c); window.__streams.push(s); return s; };
  const AC = window.AudioContext; window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__ctxs.push(this); } };
  window.__gate = null; const f0 = window.fetch;
  window.fetch = (u, o) => { const g = window.__gate; return g && /\\/api\\/library\\/upload/.test(String(u)) ? g.then(() => f0(u, o)) : f0(u, o); };
  window.__hold = () => { window.__gate = new Promise((r) => { window.__open = () => { window.__gate = null; r(); }; }); };
  window.__urlCalls = [];
  const BROKEN = '/api/library/file?path=generated%2Fmoss-image%2Fgen%2Fbroken_00001_.png'; // the mock answers 404 for this one
  ${CTL}.page.url = { libFile: (p, m) => { window.__urlCalls.push([p, m]); return p === 'uploads/不存在.wav' || p === 'generated/x/未登记.wav' ? BROKEN : '/api/library/file?path=' + encodeURIComponent(p) + (m ? '&v=' + m : ''); } };
  return true; })()`);
// a sound of the 素材库 that has a title and a reference text (the titles of a restored form come from here)
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'uploads/ref_voice.wav', title: '参考音色', text: '你好，这是参考文本。' }) }).then((r) => r.status)`);

// ====================================================================================================================
// what is drawn
// ====================================================================================================================
const SPECS = [
  { id: 'one', type: 'audio', label: '一个' },
  { id: 'many', type: 'audio', label: '几个', max: 3, slots: ['参考音', '备用音'] },
  { id: 'mic', type: 'audio', label: '录音的', record: true, max_seconds: 3 },
  { id: 'lib', type: 'audio', label: '素材库的', library: true, max: 2 },
  { id: 'acc', type: 'audio', label: '限制的', accept: ['wav', 'mp3', 'zip'], max_mb: 1 },
  { id: 'ref', type: 'audio', label: '参考', max: 2, max_mb: 1, library: true, record: true, max_seconds: 3, slots: ['参考音', '备用音'] },
];
await setSpec(SPECS);
check('the part: a box with the list, the buttons, the help line and the hidden file input (data-input)', await ev(`(() => { const f = ${FLD('one')}; return Array.from(f.children).map((c) => c.dataset.part || c.tagName).join() === 'audio-list,audio-tools,audio-help,INPUT' && f.querySelector('input[type=file]').dataset.input === 'one' && f.querySelector('input[type=file]').hidden; })()`));
check('an empty input has no rows and no gap under the list', (await rowsOf('one')).length === 0 && (await cs(`${FLD('one')}.querySelector('[data-part=audio-list]')`, ['marginBottom', 'display']))[0] === '0px');
check('the buttons by the spec: 上传 alone; with `library`; with `record` (the fake microphone is there); both', JSON.stringify([await toolsOf('one'), await toolsOf('lib'), await toolsOf('mic'), await toolsOf('ref')]) === JSON.stringify([['上传'], ['上传', '从素材库选'], ['上传', '录音'], ['上传', '从素材库选', '录音']]), JSON.stringify([await toolsOf('one'), await toolsOf('lib'), await toolsOf('mic'), await toolsOf('ref')]));
check('the old data-act values on the buttons', await ev(`${FLD('ref')}.querySelector('[data-part=audio-tools]').children.length === 3 && Array.from(${FLD('ref')}.querySelectorAll('[data-part=audio-tools] button')).map((x) => x.dataset.act).join() === 'upload,library,record'`));
check('the help line: all the formats and 50 MB without a spec; `max`; the 3 formats of `accept` (the unknown one left out) with 1 MB', (await helpOf('one')) === 'WAV、MP3、FLAC、OGG、M4A、OPUS、AAC，每个不超过 50 MB' && (await helpOf('many')) === 'WAV、MP3、FLAC、OGG、M4A、OPUS、AAC，每个不超过 50 MB；最多 3 个' && (await helpOf('acc')) === 'WAV、MP3，每个不超过 1 MB', `${await helpOf('one')} | ${await helpOf('many')} | ${await helpOf('acc')}`);
check('the file input\'s accept lists the extension and the MIME type of each format', (await ev(`${q('[data-input=acc]')}.accept`)) === '.wav,audio/wav,.mp3,audio/mpeg' && (await ev(`${q('[data-input=one]')}.accept`)).startsWith('.wav,audio/wav,.mp3,audio/mpeg,.flac,audio/flac'));
const sz = await ev(`(() => { const f = ${FLD('ref')}; const g = (e) => getComputedStyle(e); const t = f.querySelector('[data-part=audio-tools]'); const bs = Array.from(t.children); const h = f.querySelector('[data-part=audio-help]');
  return { fMb: g(f).marginBottom, tDisplay: g(t).display, tWrap: g(t).flexWrap, tGap: g(t).gap, b0: [g(bs[0]).fontSize, g(bs[0]).padding, g(bs[0]).borderTopWidth, g(bs[0]).backgroundColor], b1bg: g(bs[1]).backgroundColor,
    hDisplay: g(h).display, hMt: g(h).marginTop, hFs: g(h).fontSize, hFw: g(h).fontWeight, hCol: g(h).color }; })()`);
check('sizes of the old sheet: 18 px under the box; the buttons wrap with 10 px, small (12 px, 5 and 12 px padding, 4 px frame), 上传 white and the others on paper; the help block 8 px under them', sz.fMb === '18px' && sz.tDisplay === 'flex' && sz.tWrap === 'wrap' && sz.tGap === '10px' && sz.b0[0] === '12px' && sz.b0[1] === '5px 12px' && sz.b0[2] === '4px' && sz.hDisplay === 'block' && sz.hMt === '8px' && sz.hFw === '600', JSON.stringify(sz));
check('the paper ground of the ghost buttons differs from the white one', sz.b0[3] !== sz.b1bg, JSON.stringify([sz.b0[3], sz.b1bg]));
// the old page measured with the same 14 px of the form (the chat panel's 12 px would scale the help line): 上传 57.45 x 32.39, 从素材库选 95.61, 录音 57.45,
// the help 11.67 px on 17.5 px lines, the box 57.89 px high
await ev(`${q('[data-part=drawer] [data-part=form]')}.style.fontSize = '14px'; true`);
const om = await ev(`(() => { const f = ${FLD('ref')}; const t = f.querySelector('[data-part=audio-tools]'); const h = f.querySelector('[data-part=audio-help]'); const bs = Array.from(t.children).map((x) => x.getBoundingClientRect());
  return { w: bs.map((r) => r.width), h: bs.map((r) => r.height), fh: f.getBoundingClientRect().height, th: t.getBoundingClientRect().height, hfs: getComputedStyle(h).fontSize, hh: h.getBoundingClientRect().height, lh: getComputedStyle(h).lineHeight, hc: getComputedStyle(h).color }; })()`);
await ev(`${q('[data-part=drawer] [data-part=form]')}.style.fontSize = ''; true`);
check('against the old page (measured there at 14 px): 上传, 从素材库选 and 录音 are 57.5, 95.6 and 57.5 px wide and 32.4 high; the help line 11.67 px on 17.5 px lines (as many lines as the width makes: the help is 17.5 px high per line); the box is 57.9 px high with one line, 17.5 more for each line more', near(om.w[0], 57.45, 0.6) && near(om.w[1], 95.61, 0.6) && near(om.w[2], 57.45, 0.6) && near(om.h[0], 32.39, 0.5) && near(om.th, 32.39, 0.5) && near(om.hh / 17.5, Math.round(om.hh / 17.5), 0.02) && Math.round(om.hh / 17.5) >= 1 && /^11\.66/.test(om.hfs) && om.lh === '17.5px' && near(om.fh, 57.89 + (Math.round(om.hh / 17.5) - 1) * 17.5, 0.8), JSON.stringify(om));
await shot(shotName('audio-empty'));
await noOverflow('empty');

// ====================================================================================================================
// a value restored from storage: titles of the 素材库, the address of a sound, a file that is gone
// ====================================================================================================================
const titlesBefore = await ev(`window.__reqs.filter((r) => /\\/api\\/library\\?section=uploads&kind=audio/.test(r[0])).length`);
await setParams({ many: [{ name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', mtime: 1 }, { name: 'ghost.wav', lib: 'uploads/不存在.wav', mtime: 2 }, { name: '未登记.wav', lib: 'generated/x/未登记.wav' }] });
await until(`${FLD('many')}.querySelectorAll('[data-part=audio-row]').length === 3`, 4000);
await until(`${FLD('many')}.querySelector('[data-part=audio-title]').textContent === '参考音色'`, 5000);
const rs = await rowsOf('many');
check('restored rows: the 素材库\'s title for a path that has none (参考音色), else the file name; the slot tags (the last slot repeats)', rs[0].title === '参考音色' && rs[1].title === 'ghost.wav' && rs[2].title === '未登记.wav' && rs.map((r) => r.tag).join() === '参考音,备用音,备用音', JSON.stringify(rs));
check('the form\'s value got the title and the reference text the 素材库 has', await until(`(() => { const v = ${CTL}.extras.paramValues().many; return v[0].title === '参考音色' && v[0].text === '你好，这是参考文本。' && !v[1].title; })()`, 3000), JSON.stringify(await val('many')));
await sleep(600);
check('the 素材库\'s list is asked for once, however often the part is drawn (one request at a time, every 15 s)', (await ev(`window.__reqs.filter((r) => /\\/api\\/library\\?section=uploads&kind=audio/.test(r[0])).length`)) - titlesBefore === 1, await ev(`window.__reqs.filter((r) => /section=uploads&kind=audio/.test(r[0])).length`));
await until(`${FLD('many')}.querySelectorAll('[data-part=audio-row]')[0].querySelector('[data-part=audio-dur]').textContent === '0:02'`, 5000);
const rs2 = await rowsOf('many');
check('a sound that exists shows its length (0:02); one that is gone is marked 找不到了', rs2[0].dur === '0:02' && rs2[0].state === 'ok' && await until(`${FLD('many')}.querySelectorAll('[data-part=audio-row]')[1].dataset.state === 'missing' && ${FLD('many')}.querySelectorAll('[data-part=audio-row]')[2].dataset.state === 'missing'`, 4000) && (await rowsOf('many'))[1].dur === '找不到了', JSON.stringify(await rowsOf('many')));
check('the address comes from page.url.libFile (path and mtime)', await ev(`window.__urlCalls.some((c) => c[0] === 'uploads/ref_voice.wav' && c[1] === 1)`) && (await ev(`${FLD('many')}.querySelector('audio').getAttribute('src')`)) === '/api/library/file?path=uploads%2Fref_voice.wav&v=1');
const mrow = await ev(`(() => { const r = ${FLD('many')}.querySelectorAll('[data-part=audio-row]')[1]; return getComputedStyle(r).backgroundColor; })()`);
check('the row of a missing sound is on the error tint, a good one on the paper', mrow === (await bgOf('--tint-red')) && (await ev(`getComputedStyle(${FLD('many')}.querySelector('[data-part=audio-row]')).backgroundColor`)) === (await bgOf('--paper')), mrow);
const rowSz = await ev(`(() => { const r = ${FLD('many')}.querySelector('[data-part=audio-row]'); const g = (e) => getComputedStyle(e); const main = r.querySelector('[data-part=audio-main]'); const t = r.querySelector('[data-part=audio-title]'); const bar = r.querySelector('[data-part=audio-bar]');
  const tag = r.querySelector('[data-part=audio-slot]'); const x = r.querySelector('[data-act=remove]'); const p = r.querySelector('[data-part=audio-play]'); const sw = r.querySelector('[data-act=swap]'); const list = r.parentElement;
  return { pad: g(r).padding, bw: g(r).borderTopWidth, sh: g(r).boxShadow, gap: g(r).gap, disp: g(r).display, wrap: g(r).flexWrap, pos: g(r).position, mainDisp: g(main).display, mainGap: g(main).gap, mainBasis: g(main).flexBasis, mainMin: g(main).minWidth,
    tFs: g(t).fontSize, tFw: g(t).fontWeight, tOv: g(t).textOverflow, tWs: g(t).whiteSpace, barH: g(bar).height, barBw: g(bar).borderTopWidth, barBg: g(bar).backgroundColor,
    tagFs: g(tag).fontSize, tagPad: g(tag).padding, tagBg: g(tag).backgroundColor, tagCol: g(tag).color, xW: g(x).width, xH: g(x).height, xBr: g(x).borderTopLeftRadius, xBw: g(x).borderTopWidth, xBg: g(x).backgroundColor, xFs: g(x).fontSize, xCol: g(x).color,
    pW: g(p).width, pH: g(p).height, pBg: g(p).backgroundColor, pBw: g(p).borderTopWidth, swFs: g(sw).fontSize, listDisp: g(list).display, listGap: g(list).gap, listMb: g(list).marginBottom, durFs: g(r.querySelector('[data-part=audio-dur]')).fontSize }; })()`);
const phoneRow = phone;
check('sizes of the old sheet: the row (flex, wrap, 3 px frame, 3 px hard shadow, padding and gap smaller on a phone), the list (grid, 10 px apart, 12 px below)', rowSz.disp === 'flex' && rowSz.wrap === 'wrap' && rowSz.pos === 'relative' && rowSz.bw === '3px' && /3px 3px 0px/.test(rowSz.sh) && rowSz.pad === (phoneRow ? '8px' : '8px 12px') && rowSz.gap === (phoneRow ? '8px' : '10px') && rowSz.listDisp === 'grid' && rowSz.listGap === '10px' && rowSz.listMb === '12px', JSON.stringify(rowSz));
check('sizes of the old sheet: the title 14 px / 800 with an ellipsis, the bar 6 px with a 2 px frame, the main column (grid, 5 px apart, basis 140 px or 100 px on a phone), the length 12 px', rowSz.tFs === '14px' && rowSz.tFw === '800' && rowSz.tOv === 'ellipsis' && rowSz.tWs === 'nowrap' && rowSz.barH === '6px' && rowSz.barBw === '2px' && rowSz.mainDisp === 'grid' && rowSz.mainGap === '5px' && rowSz.mainBasis === (phoneRow ? '100px' : '140px') && rowSz.mainMin === '0px' && rowSz.durFs === '12px', JSON.stringify(rowSz));
check('sizes of the old sheet: the ▶ 36 px round on mint, the × 28 px round on coral (16 px), the tag 11 px on ink with 1 and 7 px padding, 换一个 small', rowSz.pW === '36px' && rowSz.pH === '36px' && rowSz.pBw === '3px' && rowSz.xW === '28px' && rowSz.xH === '28px' && rowSz.xBw === '3px' && rowSz.xFs === '16px' && rowSz.tagFs === '11px' && rowSz.tagPad === '1px 7px' && rowSz.swFs === '12px' && rowSz.pBg === (await bgOf('--mint')) && rowSz.xBg === (await bgOf('--coral')) && rowSz.tagBg === (await bgOf('--ink')) && rowSz.tagCol === (await colorOf('--card')), JSON.stringify(rowSz));
await shot(shotName('audio-restored'));
await noOverflow('restored');
await ev(`${FLD('many')}.querySelectorAll('[data-part=audio-play]')[2].click(); true`);
check('players: a sound that cannot be loaded says 「这段声音放不出来」', await until(`window.__toasts.includes('这段声音放不出来')`, 5000));

// ====================================================================================================================
// the removal of a row that was restored, and a reset from outside
// ====================================================================================================================
await ev(`${FLD('many')}.querySelectorAll('[data-act=remove]')[2].click(); true`);
check('×: takes the row away, the value follows (title and aria-label as in the old part)', JSON.stringify((await val('many')).map((x) => x.name)) === '["ref_voice.wav","ghost.wav"]' && (await ev(`${FLD('many')}.querySelector('[data-act=remove]').title`)) === '移除' && (await ev(`${FLD('many')}.querySelector('[data-act=remove]').getAttribute('aria-label')`)) === '移除这个声音');
await setParams({});
check('a value written from outside empties the list', await until(`${FLD('many')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000));
await setParams({ ref: [{ name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', mtime: 1 }, { name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', mtime: 1 }] });
await until(`${FLD('ref')}.querySelectorAll('audio').length === 2 && Array.from(${FLD('ref')}.querySelectorAll('audio')).every((a) => a.readyState >= 1)`, 6000);
await ev(`${FLD('ref')}.querySelectorAll('[data-part=audio-play]')[0].click(); true`);
await until(`!${FLD('ref')}.querySelectorAll('audio')[0].paused`, 4000);
await ev(`${FLD('ref')}.querySelectorAll('[data-part=audio-play]')[1].click(); true`);
check('players: starting the second pauses the first (one sound at a time in the panel) and the buttons follow', await until(`(() => { const a = ${FLD('ref')}.querySelectorAll('audio'); return a[0].paused && !a[1].paused; })()`, 4000) && JSON.stringify((await rowsOf('ref')).map((r) => r.play)) === '["▶","❚❚"]', JSON.stringify(await rowsOf('ref')));
await ev(`${FLD('ref')}.querySelectorAll('[data-part=audio-play]')[1].click(); true`);
check('players: ❚❚ pauses', await until(`${FLD('ref')}.querySelectorAll('audio')[1].paused`, 3000));
await ev(`window.__other = new Audio('/api/library/file?path=uploads%2Fref_voice.wav'); true`);
await ev(`${FLD('ref')}.querySelectorAll('[data-part=audio-play]')[0].click(); true`);
await until(`!${FLD('ref')}.querySelectorAll('audio')[0].paused`, 4000);
await ev(`window.__other.pause(); ${FLD('ref')}.querySelectorAll('audio')[0].pause(); true`);


// ====================================================================================================================
// a picked file: one input (max 1)
// ====================================================================================================================
await setSpec(SPECS);
await setParams({});
const reqs0 = (await reqs('/library\\/upload/')).length;
await ev(`window.__hold(); true`);
await setFiles('one', [{ name: '声音一.wav', sec: 2.4 }]);
await until(`${FLD('one')}.querySelectorAll('[data-part=audio-row]').length === 1`, 4000);
let r1 = (await rowsOf('one'))[0];
const v1 = (await val('one'))[0];
check('an upload on its way: the row says 上传中… on the blue tint, 换一个 is gone, the title is the file\'s name without its extension, no slot tag (max 1)', r1.state === 'uploading' && r1.spin && !r1.swap && r1.title === '声音一' && r1.tag === null, JSON.stringify(r1));
check('an upload on its way: the value holds {file, url (blob:), uploading, title} and the 上传 button is gone (the list is full)', v1.up && !!v1.file && v1.url === 'blob:' && v1.title === '声音一' && v1.key && !v1.name && (await toolsOf('one')).length === 0, JSON.stringify(v1));
check('an upload on its way: its row has the tint of an upload and the player is there already (the object URL)', (await ev(`getComputedStyle(${FLD('one')}.querySelector('[data-part=audio-row]')).backgroundColor`)) === (await bgOf('--tint-blue')) && (await ev(`${FLD('one')}.querySelector('audio').getAttribute('src')`)).startsWith('blob:'));
await shot(shotName('audio-uploading'));
const url1 = (await made()).slice(-1)[0];
check('an upload on its way: the request has not gone out yet and the object URL is still in use', (await reqs('/library\\/upload/')).length === reqs0 && !(await revoked(url1)));
await ev(`window.__open(); true`);
check('the upload finishes: the value is the path in uploads/ (name, lib, mtime), no file, no url', await settled('one', 1), JSON.stringify(await val('one')));
const v1b = (await val('one'))[0];
check('the stored item: name 声音一.wav, lib uploads/声音一.wav, a time, the title kept, nothing of the file left', v1b.name === '声音一.wav' && v1b.lib === 'uploads/声音一.wav' && !!v1b.mtime && v1b.title === '声音一' && !v1b.file && !v1b.url && !v1b.up, JSON.stringify(v1b));
check('the object URL of the file is given back when the upload is done, and the player loads the library file', await until(`window.__urls.revoked.includes(${js(url1)})`, 3000) && (await ev(`${FLD('one')}.querySelector('audio').getAttribute('src')`)).includes('%E5%A3%B0%E9%9F%B3%E4%B8%80.wav'));
const up1 = await reqs('/library\\/upload/');
check('the request: one POST /api/library/upload?name=声音一.wav', up1.length === reqs0 + 1 && up1[up1.length - 1] === 'POST /api/library/upload?name=声音一.wav', JSON.stringify(up1));
check('the library has it, and its length shows (0:02) with the title on the row', (await ev(`fetch('/api/library?section=uploads&kind=audio&limit=200').then((r) => r.json()).then((j) => j.items.some((i) => i.path === 'uploads/声音一.wav'))`)) && await until(`${FLD('one')}.querySelector('[data-part=audio-dur]').textContent === '0:02'`, 4000) && (await rowsOf('one'))[0].title === '声音一');
check('a full list shows no button under it; 换一个 is back', (await toolsOf('one')).length === 0 && (await rowsOf('one'))[0].swap);
await shot(shotName('audio-one'));
// 换一个 on max 1
await click(`${'[data-part=audio-field]'} [data-act=swap]`);
check('换一个 opens 上传 under the row (no 从素材库选 or 录音 without the spec)', await until(`${FLD('one')}.querySelector('[data-part=audio-swap]')`, 2000) && JSON.stringify(await ev(`${qa('[data-part=audio-swap] button')}.map((x) => x.textContent)`)) === '["上传"]');
await click('[data-part=audio-swap] button');
check('choosing 上传 closes it and opens the chooser for one file (not `multiple`) that replaces this place', !(await ev(`!!${q('[data-part=audio-swap]')}`)) && !(await ev(`${q('[data-input=one]')}.multiple`)));
await ev(`window.__urls.mark = window.__urls.made.length; true`);
await setFiles('one', [{ name: '换的.wav', sec: 1 }]);
check('the new file takes the old one\'s place; the old file\'s record stays in the 素材库 (the value holds only the new)', await settled('one', 1) && JSON.stringify(await names('one')) === '["换的.wav"]', JSON.stringify(await val('one')));
await click(`${'[data-part=audio-field]'} [data-act=swap]`);
await click(`${'[data-part=audio-field]'} [data-act=swap]`);
check('换一个 again closes what it opened', !(await ev(`!!${q('[data-part=audio-swap]')}`)));

// ---- wrong type, too large, by MIME type alone, several at once, more than fit (max 2, max_mb 1)
await setParams({});
await setFiles('ref', [{ text: true, name: 'a.txt' }]);
check('a wrong type: the formats are named in a toast, nothing is added, nothing is sent', (await lastToast()) === '只支持 WAV、MP3、FLAC、OGG、M4A、OPUS、AAC 音频' && (await val('ref')).length === 0);
const t0 = await toastCount();
await setFiles('ref', [{ name: '大.wav', sec: 1, extra: 1100000 }]);
check('too large (max_mb 1): 「音频太大了（超过 1 MB）」, nothing is added', (await lastToast()) === '音频太大了（超过 1 MB）' && (await val('ref')).length === 0 && (await toastCount()) === t0 + 1, await lastToast());
await setFiles('ref', [{ name: '大二.wav', sec: 1, extra: 1100000 }, { name: '小.wav', sec: 1 }]);
check('too large beside a good one: the toast, and the good one goes in', await settled('ref', 1) && JSON.stringify(await names('ref')) === '["小.wav"]' && (await lastToast()) === '音频太大了（超过 1 MB）', JSON.stringify(await val('ref')));
await setParams({});
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await setFiles('ref', [{ name: 'noext', sec: 1, type: 'audio/mpeg' }]);
check('a file by its MIME type alone (audio/mpeg without an extension) is accepted', await settled('ref', 1), JSON.stringify(await val('ref')));
await setParams({});
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await setFiles('ref', [{ name: '一.wav' }]);
await settled('ref', 1);
const before3 = (await reqs('/library\\/upload/')).length;
await ev(`window.__hold(); true`);
await setFiles('ref', [{ name: '三.wav' }, { name: '四.wav' }]);
await until(`${CTL}.extras.paramValues().ref.length === 2`, 3000);
const gone3 = await ev(`window.__urls.made.slice(-2)`);
await ev(`window.__open(); true`);
check('more than fit (max 2, one held): the newest takes the last place; the one pushed out is not uploaded', await settled('ref', 2) && JSON.stringify(await names('ref')) === '["一.wav","四.wav"]', JSON.stringify(await val('ref')));
const upr = await reqs('/library\\/upload/');
check('and the one pushed out is never sent: only 四.wav was posted', upr.length === before3 + 1 && upr[upr.length - 1] === 'POST /api/library/upload?name=四.wav', JSON.stringify(upr.slice(-3)));
check('and its object URL was given back at once', await ev(`window.__urls.revoked.includes(${js(gone3[0])})`), JSON.stringify(gone3));
check('a full list (2 of 2) shows no tools; the tags are 参考音 and 备用音', (await toolsOf('ref')).length === 0 && JSON.stringify((await rowsOf('ref')).map((r) => r.tag)) === '["参考音","备用音"]');
// 换一个 with the three ways
await ev(`${FLD('ref')}.querySelector('[data-act=swap]').click(); true`);
check('换一个 offers 上传, 从素材库选 and 录音 under the row (by the spec)', JSON.stringify(await ev(`${qa('[data-part=audio-swap]')}.map((s) => Array.from(s.querySelectorAll('button')).map((x) => x.textContent).join())`)) === '["上传,从素材库选,录音"]');
await shot(shotName('audio-swap'));
const swsz = await ev(`(() => { const s = ${q('[data-part=audio-swap]')}; const g = getComputedStyle(s); return { bt: g.borderTopWidth + ' ' + g.borderTopStyle, pt: g.paddingTop, gap: g.gap, basis: g.flexBasis, w: s.getBoundingClientRect().width, rw: s.parentElement.getBoundingClientRect().width }; })()`);
check('sizes of the old sheet: the 换一个 box is a dashed 2 px line over 6 px, 8 px between its buttons, and takes the whole row', swsz.bt === '2px dashed' && swsz.pt === '6px' && swsz.gap === '8px' && near(swsz.w, swsz.rw - 24 + (phone ? 8 : 0), 14), JSON.stringify(swsz));
await ev(`${FLD('ref')}.querySelector('[data-act=swap]').click(); true`);
// × while an upload is on its way: the row goes, the object URL is given back, no value is lost
await setParams({});
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await ev(`window.__hold(); true`);
await setFiles('ref', [{ name: '拿走.wav' }]);
await until(`${CTL}.extras.paramValues().ref.length === 1`, 3000);
const url2 = (await made()).slice(-1)[0];
await ev(`${FLD('ref')}.querySelector('[data-act=remove]').click(); true`);
check('×: on a row whose upload is on its way takes it away and gives back its object URL; the value is empty', (await val('ref')).length === 0 && await revoked(url2));
await ev(`window.__open(); true`);
await sleep(500);
check('the upload that was on its way finishes without putting the row back', (await val('ref')).length === 0 && (await rowsOf('ref')).length === 0);
// a failing upload
await setParams({});
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await ev(`window.__fail = { re: 'POST /api/library/upload', status: 500, error: '磁盘满了', delay: 150 }; true`);
await setFiles('ref', [{ name: '坏.wav' }]);
await until(`${CTL}.extras.paramValues().ref.length === 1`, 3000);
const url3 = (await made()).slice(-1)[0];
check('a failing upload: the row is there while it waits', (await rowsOf('ref'))[0]?.state === 'uploading');
check('a failing upload: the row goes, 「坏.wav」上传失败：磁盘满了, the object URL is given back, the value is empty', await until(`${CTL}.extras.paramValues().ref.length === 0`, 4000) && (await lastToast()) === '「坏.wav」上传失败：磁盘满了' && await revoked(url3), await lastToast());
await ev(`window.__fail = null; true`);
await shot(shotName('audio-failed'));
// a drop on the input
await setParams({});
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await ev(`${FLD('ref')}.dispatchEvent(new DragEvent('dragover', { dataTransfer: (() => { const d = new DataTransfer(); d.items.add(wavFile('x.wav', 1)); return d; })(), bubbles: true, cancelable: true })); true`);
check('a file dragged over the input: the dashed coral outline (data-drag)', await until(`${FLD('ref')}.dataset.drag === 'true'`, 2000) && (await cs(FLD('ref'), ['outlineStyle', 'outlineWidth', 'outlineOffset'])).join() === 'dashed,4px,4px');
await shot(shotName('audio-drag'));
await ev(`${FLD('ref')}.dispatchEvent(new DragEvent('dragleave', { bubbles: true })); true`);
check('leaving takes it away', await until(`!${FLD('ref')}.dataset.drag`, 2000));
await ev(`window.__dropped = false; document.addEventListener('drop', () => { window.__dropped = true; }); true`);
await dropFiles('ref', [{ name: '拖来的.wav' }]);
check('a drop: the sound is added and uploaded, the drop goes no further (the card takes none of it)', await settled('ref', 1) && JSON.stringify(await names('ref')) === '["拖来的.wav"]' && !(await ev(`window.__dropped`)) && !(await ev(`!!${FLD('ref')}.dataset.drag`)));

// ====================================================================================================================
// 从素材库选
// ====================================================================================================================
await setParams({});
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await ev(`${FLD('ref')}.querySelector('[data-act=library]').click(); true`);
check('the picker opens for sounds with room for 2: both sections, the hint of room 2', await until(`${q('[data-part=picker]')}`, 4000) && (await ev(`${q('[data-part=picker]')}.dataset.kind`)) === 'audio' && (await ev(`${q('[data-part=picker]')} && ${q('[data-part=picker] [data-part=modal-msg]')}.textContent`)) === '点一下选中，最多再选 2 段。' && JSON.stringify(await ev(`${qa('[data-part=picker-tabs] button')}.map((x) => x.textContent)`)) === '["上传的","生成的"]');
await until(`${q('[data-part=picker-item][data-path="uploads/ref_voice.wav"]')}`, 4000);
await shot(shotName('audio-picker'));
await click('[data-part=picker-item][data-path="uploads/ref_voice.wav"] [data-part=picker-pick]');
check('a pick selects (several allowed: the dialog stays); the button counts them', !!(await ev(`!!${q('[data-part=picker]')}`)) && (await ev(`${q('[data-part=picker] button[type=submit]')}.textContent`)) === '用这 1 段');
await click('[data-part=picker] button[type=submit]');
check('用这 1 段 puts it in with its path, its mtime and the title and reference text of the 素材库; the dialog is closed', await until(`!${q('[data-part=picker]')} && ${CTL}.extras.paramValues().ref.length === 1`, 4000) && (await val('ref'))[0].lib === 'uploads/ref_voice.wav' && (await val('ref'))[0].name === 'ref_voice.wav' && !!(await val('ref'))[0].mtime && (await val('ref'))[0].title === '参考音色' && (await val('ref'))[0].text === '你好，这是参考文本。', JSON.stringify(await val('ref')));
check('no request was made for it (nothing to upload)', (await reqs('/library\\/upload/')).filter((x) => /ref_voice/.test(x)).length === 0);
await ev(`${FLD('ref')}.querySelector('[data-act=swap]').click(); true`);
await click('[data-part=audio-swap] button:nth-child(2)');
check('从素材库选 under a row asks for one sound (room 1: the hint says so)', await until(`${q('[data-part=picker]')}`, 4000) && (await ev(`${q('[data-part=picker] [data-part=modal-msg]')}.textContent`)) === '点一下选中这段声音。');
await click('[data-part=picker-tabs] [data-section=generated]');
await until(`${q('[data-part=picker-item][data-path="generated/voice-lab/tts_0001.wav"]')}`, 4000);
const nGen = (await reqs('/library\\/upload/')).length;
await click('[data-part=picker-item][data-path="generated/voice-lab/tts_0001.wav"] [data-part=picker-pick]');
check('a generated sound is taken at once (room 1) and shown at the place of the row it replaces, uploading', await until(`!${q('[data-part=picker]')}`, 3000) && (await val('ref')).length === 1, JSON.stringify(await val('ref')));
check('a generated sound is first copied into 上传的: fetched from the library, then posted as tts_0001.wav; the item is then an upload', await settled('ref', 1) && (await val('ref'))[0].lib.startsWith('uploads/tts_0001') && (await reqs('/library\\/upload/')).length === nGen + 1 && (await reqs('/api\\/library\\/file/')).some((x) => /generated\/voice-lab\/tts_0001\.wav/.test(x)), JSON.stringify([await val('ref'), await reqs('/library\\/upload/')]));
// a generated sound with a title: the copy is named
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'generated/voice-lab/tts_0001.wav', title: '小明（温柔）' }) }).then((r) => r.status)`);
await setParams({});
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await ev(`${FLD('ref')}.querySelector('[data-act=library]').click(); true`);
await until(`${q('[data-part=picker]')}`, 4000);
await click('[data-part=picker-tabs] [data-section=generated]');
await until(`${q('[data-part=picker-item][data-path="generated/voice-lab/tts_0001.wav"]')}`, 4000);
await click('[data-part=picker-item][data-path="generated/voice-lab/tts_0001.wav"] [data-part=picker-pick]');
await click('[data-part=picker] button[type=submit]');
await until(`!${q('[data-part=picker]')}`, 3000);
const rowsG = await rowsOf('ref');
check('a copy on its way shows the title it will get, then is stored under it (PUT /api/library/meta with the title)', rowsG.length === 1 && (await settled('ref', 1)) && (await val('ref'))[0].title === '小明（温柔）' && (await reqs('/library\\/meta/')).some((x) => x.startsWith('PUT')), JSON.stringify([rowsG, await val('ref')]));
// a picker with room 1 left after one is held (max 2)
await setParams({ ref: [{ name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', mtime: 1 }] });
await until(`${FLD('ref')}.querySelectorAll('[data-part=audio-row]').length === 1`, 3000);
await ev(`${FLD('ref')}.querySelector('[data-act=library]').click(); true`);
check('with one of two held the picker has room for 1 (the hint of room 1)', await until(`${q('[data-part=picker]')}`, 4000) && (await ev(`${q('[data-part=picker] [data-part=modal-msg]')}.textContent`)) === '点一下选中这段声音。');
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
await until(`!${q('[data-part=picker]')}`, 3000);

// ====================================================================================================================
// the recorder
// ====================================================================================================================
await setParams({});
await until(`${FLD('mic')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await ev(`${FLD('mic')}.querySelector('[data-act=record]').click(); true`);
check('the dialog opens: title 录音, the hint, the clock 00:00 / 00:03 (the spec\'s max_seconds), the meter, 取消 and 开始录音 with the focus on it', await until(`${q('[data-rec=start]')}`, 4000) && (await ev(`${q('[role=dialog] h2')}.textContent`)) === '录音' && (await recMsg()) === '点「开始录音」，对着麦克风说话。' && (await ev(`${q('[data-part=recorder-timer]')}.textContent`)) === '00:00 / 00:03' && JSON.stringify(await recTools()) === '["取消","开始录音"]' && (await ev(`document.activeElement === ${q('[data-rec=start]')}`)));
check('the dialog\'s state is idle; nothing of the review is there', (await recState()) === 'idle' && !(await ev(`!!${q('[data-rec=name]')} || !!${q('[data-rec=use]')} || !!${q('[data-rec=stop]')}`)));
const dsz = await ev(`(() => { const box = ${q('[role=dialog]')}; const g = (e) => getComputedStyle(e); const m = ${q('[data-part=recorder-meter]')}; const t = ${q('[data-part=recorder-timer]')}; const l = ${q('[data-part=recorder-live]')}; const lv = ${q('[data-part=recorder-level]')};
  return { w: box.offsetWidth, vw: innerWidth, mh: g(m).height, mbw: g(m).borderTopWidth, mbg: g(m).backgroundColor, tfs: g(t).fontSize, tfw: g(t).fontWeight, tta: g(t).textAlign, tff: g(t).fontFamily.slice(0, 40), lgap: g(l).gap, lmt: g(l).marginTop, lmb: g(l).marginBottom, lvbg: g(lv).backgroundColor, lvw: g(lv).width, lvtr: g(lv).transitionDuration, ldisp: g(l).display }; })()`);
check('sizes of the old sheet: the dialog is 460 px wide (the window on a phone), the meter 16 px high with a 3 px frame on the track colour, the clock 22 px / 900 centred in the mono font, 10 px between them, 6 px above and 14 below, the level on mint', (phone ? dsz.w <= dsz.vw : near(dsz.w, 460, 1)) && dsz.mh === '16px' && dsz.mbw === '3px' && dsz.mbg === (await bgOf('--meter-track')) && dsz.tfs === '22px' && dsz.tfw === '900' && dsz.tta === 'center' && dsz.lgap === '10px' && dsz.lmt === '6px' && dsz.lmb === '14px' && dsz.lvbg === (await bgOf('--mint')) && dsz.ldisp === 'grid' && dsz.lvw === '0px', JSON.stringify(dsz));
await shot(shotName('rec-idle'));
// asking for the microphone (slow), refused, three ways
await ev(`window.__gumFail = 'NotAllowedError'; window.__gumDelay = 400; true`);
await click('[data-rec=start]');
check('asking: 开始录音 is off while the browser asks', await ev(`${q('[data-rec=start]')}.disabled`));
await until(`${q('[data-rec=msg]')}.textContent !== '点「开始录音」，对着麦克风说话。'`, 4000);
check('refused: the message of the permission, back to idle with 开始录音 on again', (await recMsg()) === '没有拿到麦克风权限：在浏览器的网站设置里允许这个网站使用麦克风' && (await recState()) === 'idle' && !(await ev(`${q('[data-rec=start]')}.disabled`)));
await shot(shotName('rec-refused'));
await ev(`window.__gumFail = 'NotFoundError'; true`);
await click('[data-rec=start]');
check('no microphone found: 没有找到麦克风：请接上麦克风再试', await until(`${q('[data-rec=msg]')}.textContent === '没有找到麦克风：请接上麦克风再试'`, 4000));
await ev(`window.__gumFail = 'NotReadableError'; true`);
await click('[data-rec=start]');
check('the microphone is in use: 麦克风被别的程序占用了，关掉它再试', await until(`${q('[data-rec=msg]')}.textContent === '麦克风被别的程序占用了，关掉它再试'`, 4000));
await ev(`window.__gumFail = ''; window.__gumDelay = 0; true`);
// recording
await recordFor(1600);
check('recording: 停止 is offered (and 取消), the message 正在录音…, the state is recording', (await recState()) === 'recording' && JSON.stringify(await recTools()) === '["取消","停止"]' && (await recMsg()) === '正在录音…');
const mid = await ev(`({ timer: ${q('[data-part=recorder-timer]')}.textContent, level: ${q('[data-part=recorder-level]')}.style.width })`);
check('recording: the clock runs (00:01 or 00:02 of 00:03) and the level meter is set', /^00:0[1-2] \/ 00:03$/.test(mid.timer) && /%$/.test(mid.level), JSON.stringify(mid));
await shot(shotName('rec-running'));
await click('[data-rec=stop]');
check('stop: a player (blob:), the name field with 录音 MM-DD HH:mm, 重录 and 用这段', await until(`${q(REC)}.dataset.state === 'review'`, 8000) && (await ev(`${q(`${REC} audio`)}.src.startsWith('blob:') && ${q(`${REC} audio`)}.controls`)) && /^录音 \d\d-\d\d \d\d:\d\d$/.test(await ev(`${q('[data-rec=name]')}.value`)) && JSON.stringify(await recTools()) === '["取消","重录","用这段"]', await recMsg());
check('review: the message says how long it is and what to do', /^录好了，共 \d+\.\d 秒。听一听，满意就点「用这段」。$/.test(await recMsg()), await recMsg());
check('review: the microphone is let go once the recording is converted (tracks ended, contexts closed)', await settleCtx() && await allReleased(), JSON.stringify(await live()));
const rv = await ev(`(() => { const g = (e) => getComputedStyle(e); const r = ${q('[data-part=recorder-review]')}; const a = r.querySelector('audio'); const n = ${q('[data-rec=name]')}; return { gap: g(r).gap, mt: g(r).marginTop, mb: g(r).marginBottom, aw: a.offsetWidth, rw: r.offsetWidth, nmax: n.maxLength, ph: n.placeholder, live: !!${q('[data-part=recorder-live]')}, lab: n.parentElement.firstChild.textContent }; })()`);
check('review: the name field (≤ 80 characters, 「名字（可选）」), the player as wide as the box, 12 px apart, the meter and clock gone', rv.nmax === 80 && rv.ph === '名字（可选）' && rv.lab === '名字（可选）' && rv.gap === '12px' && near(rv.aw, rv.rw, 1.5) && !rv.live && rv.mt === '6px' && rv.mb === '14px', JSON.stringify(rv));
await shot(shotName('rec-review'));
// the player previews and is one of the panel's sounds
await ev(`${q(`${REC} audio`)}.play().catch(() => {}); true`);
await until(`!${q(`${REC} audio`)}.paused`, 3000);
// 重录
const previewUrl = await ev(`${q(`${REC} audio`)}.src`);
await click('[data-rec=redo]');
check('重录 goes back to idle: the clock is 00:00 / 00:03, the preview is gone, its URL given back', await revoked(previewUrl) && (await recState()) === 'idle' && (await ev(`${q('[data-part=recorder-timer]')}.textContent`)) === '00:00 / 00:03' && !(await ev(`!!${q(`${REC} audio`)}`)) && (await recMsg()) === '点「开始录音」，对着麦克风说话。');
// the limit: stops by itself
await click('[data-rec=start]');
check('the limit: the recording stops by itself at max_seconds (3 s) and goes to review', await until(`${q(REC)} && ${q(REC)}.dataset.state === 'review'`, 12000));
check('the limit: the message names a length of at most 3.0 seconds', /共 ([0-3]\.\d) 秒/.test(await recMsg()) && Number(/共 (\d+\.\d) 秒/.exec(await recMsg())[1]) <= 3.01, await recMsg());
// 用这段 with a name
await ev(`(() => { const x = ${q('[data-rec=name]')}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x, '  小红   （开心）  '); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const nUp = (await reqs('/library\\/upload/')).length;
await click('[data-rec=use]');
check('用这段 closes the dialog and the row appears at once (uploading, the name typed as its title)', await recGone() && await until(`${CTL}.extras.paramValues().mic.length === 1`, 3000));
check('the recording: uploaded as 录音-YYYYMMDD-HHMMSS.wav, the title typed (spaces folded) is stored with PUT /api/library/meta and is the value\'s title', await settled('mic', 1) && /^录音-\d{8}-\d{6}\.wav$/.test((await val('mic'))[0].name) && (await val('mic'))[0].title === '小红 （开心）' && (await reqs('/library\\/upload/')).length === nUp + 1 && (await ev(`window.__reqs.filter((r) => r[1] === 'PUT' && /library\\/meta/.test(r[0])).slice(-1)[0][2]`)).includes('小红 （开心）'), JSON.stringify(await val('mic')));
const rec = (await val('mic'))[0];
const wavInfo = await ev(`fetch('/api/library/file?path=' + encodeURIComponent(${js(rec.lib)})).then((r) => r.arrayBuffer()).then((buf) => { const v = new DataView(buf);
  return { riff: String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), wave: String.fromCharCode(v.getUint8(8), v.getUint8(9), v.getUint8(10), v.getUint8(11)), fmt: v.getUint16(20, true), ch: v.getUint16(22, true), rate: v.getUint32(24, true),
    bits: v.getUint16(34, true), data: v.getUint32(40, true), len: buf.byteLength, riffSize: v.getUint32(4, true) }; })`);
const secs = wavInfo.data / 2 / wavInfo.rate;
check('the stored file is a valid mono 16-bit PCM WAV of about 3 s (limit respected)', wavInfo.riff === 'RIFF' && wavInfo.wave === 'WAVE' && wavInfo.fmt === 1 && wavInfo.ch === 1 && wavInfo.bits === 16 && wavInfo.data === wavInfo.len - 44 && wavInfo.riffSize === wavInfo.len - 8 && wavInfo.rate >= 8000 && secs <= 3.001 && secs >= 2.5, JSON.stringify({ ...wavInfo, secs }));
check('the row of the recording: the title typed, the object URL given back, a slot tag only if the spec has slots or several', (await rowsOf('mic'))[0].title === '小红 （开心）' && (await rowsOf('mic'))[0].tag === null);
check('the microphone is let go after 用这段', await settleCtx() && await allReleased(), JSON.stringify(await live()));
// the name of a recording is not stored when the title PUT fails
await setParams({});
await until(`${FLD('mic')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
await ev(`window.__fail = { re: 'PUT /api/library/meta', status: 500, error: 'x' }; ${FLD('mic')}.querySelector('[data-act=record]').click(); true`);
await until(`${q('[data-rec=start]')}`, 4000);
await recordFor(700);
await click('[data-rec=stop]');
await until(`${q(REC)} && ${q(REC)}.dataset.state === 'review'`, 8000);
await click('[data-rec=use]');
await recGone();
check('a title that could not be stored: 「声音存好了，名字没存上」, the sound is in the list all the same (with the name typed)', await settled('mic', 1) && (await lastToast()) === '声音存好了，名字没存上', JSON.stringify([await lastToast(), await val('mic')]));
await ev(`window.__fail = null; true`);
// the ways out
async function startRec() {
  await ev(`${FLD('mic')}.querySelector('[data-act=record]').click(); true`);
  await until(`${q('[data-rec=start]')}`, 4000);
}
await setParams({});
await until(`${FLD('mic')}.querySelectorAll('[data-part=audio-row]').length === 0`, 3000);
const ways = [
  ['取消 while recording', async () => { await recordFor(500); await click(`${REC} [data-part=row] button`); }],
  ['Esc while recording', async () => { await recordFor(500); await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`); }],
  ['a click outside while recording', async () => { await recordFor(500); await ev(`${q('[data-part=modal-backdrop]')}.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); true`); }],
  ['取消 before recording', async () => { await click(`${REC} [data-part=row] button`); }],
  ['Esc in review', async () => { await recordFor(500); await click('[data-rec=stop]'); await until(`${q(REC)}.dataset.state === 'review'`, 8000); await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`); }],
  ['取消 in review', async () => { await recordFor(500); await click('[data-rec=stop]'); await until(`${q(REC)}.dataset.state === 'review'`, 8000); await click(`${REC} [data-part=row] button`); }],
  ['closing while the recording is being converted', async () => { await recordFor(500); await click('[data-rec=stop]'); await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`); }],
];
for (const [name, fn] of ways) {
  await ev(`window.__streams.length = 0; window.__ctxs.length = 0; true`);
  await startRec();
  await fn();
  const gone = await recGone();
  await sleep(500);
  const settledCtx = await settleCtx();
  const l = await live();
  check(`${name}: the dialog goes, nothing is added, the microphone is let go (tracks ended, audio contexts closed)`, gone && (await val('mic')).length === 0 && settledCtx && l.tracks.every((x) => x === 'ended') && l.ctxs.every((x) => x === 'closed'), JSON.stringify(l));
}
// no microphone at all (an http page, an old browser)
await ev(`window.__md = Object.getOwnPropertyDescriptor(Navigator.prototype, 'mediaDevices'); Object.defineProperty(Navigator.prototype, 'mediaDevices', { get: () => undefined, configurable: true }); true`);
await rerender();
await setSpec([...SPECS.map((s) => ({ ...s }))]);
check('no microphone: no 录音 button, the help adds 「录音要在 https 页面上用」', !(await ev(`!!${FLD('mic')}.querySelector('[data-act=record]')`)) && (await helpOf('mic')).endsWith('；录音要在 https 页面上用') && !(await ev(`!!${FLD('ref')}.querySelector('[data-act=record]')`)) && JSON.stringify(await toolsOf('ref')) === '["上传","从素材库选"]', await helpOf('mic'));
await setParams({ ref: [{ name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', mtime: 1 }] });
await until(`${FLD('ref')}.querySelector('[data-act=swap]')`, 3000);
await ev(`${FLD('ref')}.querySelector('[data-act=swap]').click(); true`);
check('no microphone: 换一个 offers no 录音 either; a spec without `record` has no such hint', JSON.stringify(await ev(`${qa('[data-part=audio-swap] button')}.map((x) => x.textContent)`)) === '["上传","从素材库选"]' && !(await helpOf('one')).includes('https'));
await ev(`Object.defineProperty(Navigator.prototype, 'mediaDevices', window.__md); true`);
await shot(shotName('audio-nomic'));

// ====================================================================================================================
// the end
// ====================================================================================================================
await setParams({});
await setSpec(SPECS);
await setFiles('ref', [{ name: '终.wav' }]);
await settled('ref', 1);
await shot(shotName('audio-final'));
await noOverflow('final');
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR|Autoplay|play\(\) request was interrupted|The play\(\)/.test(e));
check('no page errors (no warning of a controlled field or a missing key)', errs.length === 0, errs.join(' | '));
await J('/mock/chatstate?reset=1');
await J('/mock/llm?reset=1&ms=2');
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
