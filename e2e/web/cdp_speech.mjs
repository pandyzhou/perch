// The speech (TTS) plugin's page run through once, as a person does it: what no other check of web/ asserts on the speech page itself. The old
// e2e/cdp_tts_e2e.mjs ran the whole path on the old page; most of its assertions went to cdp_genpage (placeholder, simple layout), cdp_genfiles (a sound
// in the form, the request's name and reference text, files, the recorder), cdp_formaudio (the picker, the generated tab, the recorder), cdp_genside
// (the stage, the verdict, a failing job) and cdp_library. What is here is what those do not reach on the speech page: the emotion select by the mouse,
// the progress words, the whole request body, 放入素材库 reaching the 素材库, a generated sound used as the voice and the request that follows, 取消,
// the page reloaded during a job, a recorded voice and the request that follows, the reference text of a voice after a reload.
// usage: MOCK_TTS=1 bash run_check.sh web/cdp_speech.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, stillFn, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MEDIA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const hook = (qs) => fetch(`${BASE}/mock/tts?${qs}`).then((r) => r.json());
const last = () => fetch(`${BASE}/mock/tts/last`).then((r) => r.json()).then((j) => j.last);
await hook('reset=1');
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: MEDIA } : { width: 1200, height: 900, dpr: 1, extraArgs: MEDIA });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));
const still = stillFn((expr) => b.ev(expr));

const js = (s) => JSON.stringify(s);
const T = 'tts';
const ctl = `window.__cg.pages.get('tts')`;
const PG = `${ctl}.page`;
const ST = `${ctl}.store.getState()`;
const PAGE = '[data-part=page][data-plugin=tts]';
const SIDE = `${PAGE} [data-part=side]`;
const q = (s) => `document.querySelector(${js(s)})`;
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);
const submitBtn = `${PAGE} [data-part=submit-button]`;
const TEXT = '大家好，这是一段用来试一试的文字，读出来大约三秒钟。';
const EMO = '委屈地小声说';
const setVal = (s, t) => ev(`(() => { const x = ${q(s)}; if (!x) return false; const proto = x instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(x, ${js(t)}); x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
/** A real mouse press on the element an expression gives (the middle of it, scrolled into view); false when there is none. */
async function press(expr) {
  if (!await ev(`(() => { const e = ${expr}; if (!e) return false; e.scrollIntoView({ block: 'center' }); return true; })()`)) return false;
  // the row of a voice grows when its length is known and the web font arrives late: press when it stands still
  const at = await still(`(() => { const e = ${expr}; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 14) }; })()`, 150);
  if (!at) return false;
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
  return true;
}
const byText = (scope, sel, text) => `Array.from(${scope}.querySelectorAll(${js(sel)})).find((x) => x.textContent === ${js(text)} && x.getClientRects().length > 0)`;
const pressText = (scope, sel, text) => press(byText(scope, sel, text));
/** Wait until the voice's row shows its length (the sound's metadata has loaded and the row has taken its final height). */
const voiceLen = () => until(`/^\\d+:\\d\\d$/.test((${q(`${PAGE} [data-part=audio-dur]`)} || {}).textContent || '')`, 10000, 100);
const noOverflow = () => ev(`(() => { const d = document.documentElement; return d.scrollWidth <= d.clientWidth + 1; })()`);
const jobsText = () => ev(`Array.from(document.querySelectorAll(${js(`${SIDE} [data-part=job-status]`)})).map((x) => x.textContent).join(' | ')`);
const RUNNING = '/合成第|排队|合成中/';
const verdictShown = (what) => `!${q(`${SIDE} [data-part=review]`)}.hidden && !!${byText(q(SIDE), '[data-part=review] button', what)}`;

await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try {
    const drop = () => [localStorage, sessionStorage].forEach((s) => Object.keys(s).filter((k) => /^cg-(page|gen)/.test(k)).forEach((k) => s.removeItem(k)));
    if (!sessionStorage.getItem('cg-init')) { drop(); sessionStorage.setItem('cg-init', '1'); }
  } catch (e) {}
  const __ES = window.EventSource; window.__es = []; window.EventSource = class extends __ES { constructor(u, o) { super(u, o); window.__es.push(this); } };`,
});
/** Leave the page the way a user would (its event stream is closed first), come back to the speech page and wait until it can submit. */
async function open() {
  await ev(`(window.__es || []).forEach((e) => e.close()); true`).catch(() => false);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url: `${BASE}/#create/tts` });
  const ok = await until(`!!window.__cg && !!window.__cg.pages && !!${ctl} && !!${q(PAGE)}`, 30000, 150);
  await ev(`(window.__toasts = [], window.__cg.store.subscribe((st) => { if (st.toast && window.__toasts[window.__toasts.length - 1] !== st.toast.msg) window.__toasts.push(st.toast.msg); }), true)`).catch(() => false);
  if (ok) await until(`${PG}.ready() && ${ST}.build.state === 'ok' && !!${PG}.lists`, 30000, 150);
  return ok && await until(`!${q(submitBtn)}.disabled`, 15000, 150);
}
/** Wait for the verdict box of the sound that came, and press 丢弃: the next step starts with nothing waiting. */
async function discard() {
  await until(verdictShown('丢弃'), 20000, 150);
  await pressText(q(SIDE), '[data-part=review] button', '丢弃');
  await until(`${PG}.waitingItems().length === 0`, 10000, 100);
}

// ---------- the page, a machine that runs the plugin ----------
await hook('deployable=1&slow=4000&sync=700');
check('the speech page opens on a machine that runs the plugin, submit on', await open());
await ev(`new Promise((r) => requestAnimationFrame(() => r(true)))`);
check('simple layout, placeholder gone, submit on', await ev(`(() => { const p = ${q(PAGE)}; const n = p.querySelector('[data-part=placeholder-note]'); return !!p.querySelector('[data-part=layout].simple') && (!n || n.hidden) && !${q(submitBtn)}.disabled; })()`));
check('no overflow on the page', await noOverflow());

// ---------- text, the voice from the 素材库, the emotion by the mouse ----------
await setVal(`${PAGE} [data-input=text]`, TEXT);
await press(q(`${PAGE} [data-act=library]`));
await until(q('[data-part=picker-item][data-path="uploads/小明.wav"]'), 8000);
await press(q('[data-part=picker-item][data-path="uploads/小明.wav"] [data-part=picker-pick]'));
await until(`!${q('[data-part=picker]')} && ${PG}.form().voice && ${PG}.form().voice.length === 1 && !${PG}.form().voice[0].uploading`, 10000);
await voiceLen();
await press(q(`${PAGE} [data-input=emotion]`));
await until(q('[data-part=select-list]'), 3000);
await press(`Array.from(document.querySelectorAll('[data-part=select-list] li')).find((x) => x.textContent.includes('用一句话描述'))`);
check('emotion: 用一句话描述 shows its text field', await until(`${q(`${PAGE} [data-input=emo_text]`)} && ${q(`${PAGE} [data-input=emo_text]`)}.getClientRects().length > 0 && ${PG}.form().emotion === 'text'`, 5000));
await setVal(`${PAGE} [data-input=emo_text]`, EMO);
await shot(shotName('speech-filled'));

// ---------- submit: progress, the WAV in the stage, the request body ----------
check('submit pressed', await press(q(submitBtn)));
check('progress shows (合成第 i/n 段 or 排队)', await until(`${RUNNING}.test(${q(`${SIDE} [data-part=stage-label]`)}.textContent) && !${q(`${SIDE} [data-part=stage-bar]`)}.hidden`, 10000, 50), await jobsText());
check('progress: a bar is drawn on the stage and the job\'s row says the same', await ev(`!${q(`${SIDE} [data-part=stage-bar]`)}.hidden && ${q(`${SIDE} [data-part=stage-bar] [data-part=meter]`)}.getClientRects().length > 0`) && /合成第|排队|合成中/.test(await jobsText()), await jobsText());
await shot(shotName('speech-progress'));
check('the WAV plays in the stage (audio with a source, length over a second)', await until(`(() => { const a = ${q(`${SIDE} [data-part=stage-media]`)}; return !!a && a.tagName === 'AUDIO' && !!a.getAttribute('src') && a.readyState >= 1 && a.duration > 1; })()`, 30000, 150));
const body = await last();
check('request: voice is a file name, not an object', !!body && body.voice === '小明.wav' && typeof body.voice === 'string', JSON.stringify(body && body.voice));
check('request: text, emotion, speed, lang, out, meta', !!body && body.text === TEXT && !!body.emotion && body.emotion.mode === 'text' && body.emotion.text === EMO && body.emotion.alpha === 0.8
  && body.speed === 1 && body.lang === 'zh' && /^gen\/new\/speak_/.test(body.out) && !!body.meta && body.meta.prompt === TEXT && body.meta.voice === '小明.wav' && body.meta.plugin === 'tts', JSON.stringify(body));
const REFTEXT = (await (await fetch(`${BASE}/mock/ttsstate`)).json()).sidecars['uploads/小明.wav.json'].text;
check('reftext: the request carries 小明\'s 参考文本 as voice_text (also in meta)', !!REFTEXT && !!body && body.voice_text === REFTEXT && !!body.meta && body.meta.voice_text === REFTEXT, JSON.stringify(body && body.voice_text));

// ---------- keep ----------
check('review: 放入素材库 is offered', await until(verdictShown('放入素材库'), 15000, 150));
await shot(shotName('speech-done'));
await pressText(q(SIDE), '[data-part=review] button', '放入素材库');
const kept = async () => (await (await fetch(`${BASE}/api/library?section=generated&kind=audio&plugin=tts`)).json()).items || [];
let keptOk = false;
for (let i = 0; i < 40 && !keptOk; i++) { keptOk = (await kept()).some((x) => x.path.startsWith('generated/tts/') && /\.wav$/.test(x.path)); if (!keptOk) await sleep(250); }
check('keep: the WAV is in the 素材库 under generated/tts', keptOk, JSON.stringify((await kept()).map((x) => x.path)));
const keptItem = (await kept())[0];

// ---------- a generated sound as the voice (copied into the uploads) ----------
await hook('slow=300&sync=300');
await press(q(`${PAGE} [data-part=audio-row] [data-act=swap]`));
await pressText(q(`${PAGE} [data-part=audio-swap]`), 'button', '从素材库选');
await until(q('[data-part=picker-tabs]'), 6000);
await press(q('[data-part=picker-tabs] [data-section=generated]'));
check('generated tab lists the kept sound', await until(q(`[data-part=picker-item][data-path=${js(keptItem.path)}]`), 8000));
await press(q(`[data-part=picker-item][data-path=${js(keptItem.path)}] [data-part=picker-pick]`));
check('generated voice: copied into uploads, the row is an upload', await until(`!${q('[data-part=picker]')} && ${PG}.form().voice.length === 1 && !${PG}.form().voice[0].uploading`, 15000)
  && await ev(`fetch('/api/library?section=uploads&kind=audio&limit=200').then((r) => r.json()).then((j) => j.items.some((i) => i.path === ${js(`uploads/${keptItem.name}`)}))`));
await voiceLen();
await press(q(submitBtn));
let b2 = null;
for (let i = 0; i < 40; i++) { b2 = await last(); if (b2 && b2.voice === keptItem.name) break; await sleep(250); }
check('generated voice: the request names the uploaded copy', !!b2 && typeof b2.voice === 'string' && b2.voice === keptItem.name && !b2.voice.includes('/'), JSON.stringify(b2 && b2.voice));
await discard();

// ---------- cancel ----------
await hook('slow=9000&sync=300');
await press(q(submitBtn));
check('cancel: the job runs, 取消 is offered', await until(byText(q(SIDE), '[data-part=job] button', '取消'), 10000, 100));
await pressText(q(SIDE), '[data-part=job] button', '取消');
check('cancel: the job shows 已取消', await until(`/已取消/.test(${q(`${SIDE} [data-part=job-status]`)}.textContent)`, 15000, 100), await jobsText());
await shot(shotName('speech-cancelled'));

// ---------- a reload during a slow job ----------
await hook('slow=6000&sync=400');
await press(q(submitBtn));
await until(`${RUNNING}.test(${q(`${SIDE} [data-part=job-status]`)}.textContent)`, 10000, 50);
await sleep(800);
check('the page is opened again while the job runs', await open());
check('reload: the job comes back (running)', await until(`${RUNNING}.test(${q(`${SIDE} [data-part=job-status]`)}.textContent)`, 10000, 100), await jobsText());
check('reload: the job finishes, the WAV is in the stage and waits for a verdict', await until(`(() => { const a = ${q(`${SIDE} [data-part=stage-media]`)}; return !!a && !!a.getAttribute('src'); })() && ${verdictShown('放入素材库')}`, 30000, 150));
await discard();

// ---------- a recorded voice ----------
await hook('slow=300&sync=300');
await press(q(`${PAGE} [data-part=audio-row] [data-act=swap]`));
await pressText(q(`${PAGE} [data-part=audio-swap]`), 'button', '录音');
check('record: the dialog opens', await until(q('[data-rec=start]'), 8000));
await press(q('[data-rec=start]'));
check('record: recording', await until(`${q('[data-part=recorder]')} && ${q('[data-part=recorder]')}.dataset.state === 'recording'`, 8000));
await until(`/^00:0[1-9]/.test(${q('[data-part=recorder-timer]')}.textContent)`, 8000, 100);
await press(q('[data-rec=stop]'));
check('record: review state', await until(`${q('[data-part=recorder]')} && ${q('[data-part=recorder]')}.dataset.state === 'review'`, 10000));
await setVal('[data-rec=name]', '我的声音');
await press(q('[data-rec=use]'));
check('record: the recording becomes the voice (uploaded, titled)', await until(`!${q('[data-part=recorder]')} && ${PG}.form().voice.length === 1 && !${PG}.form().voice[0].uploading && ${q(`${PAGE} [data-part=audio-title]`)}.textContent.includes('我的声音')`, 15000));
await voiceLen();
await press(q(submitBtn));
let b3 = null;
for (let i = 0; i < 40; i++) { b3 = await last(); if (b3 && /^录音-[0-9]{8}-[0-9]{6}\.wav$/.test(String(b3.voice))) break; await sleep(250); }
check('record: voice_text is ""', !!b3 && b3.voice_text === '' && !!b3.meta && b3.meta.voice_text === '', JSON.stringify(b3 && b3.voice_text));
check('record: the request voice is the recording file name', !!b3 && typeof b3.voice === 'string' && /^录音-[0-9]{8}-[0-9]{6}\.wav$/.test(b3.voice), JSON.stringify(b3 && b3.voice));
await until(verdictShown('丢弃'), 15000, 150);
await shot(shotName('speech-recorded'));

// ---------- the 参考文本 survives a reload ----------
await press(q(`${PAGE} [data-part=audio-row] [data-act=swap]`));
await pressText(q(`${PAGE} [data-part=audio-swap]`), 'button', '从素材库选');
await until(q('[data-part=picker-item][data-path="uploads/小明.wav"]'), 8000);
await press(q('[data-part=picker-item][data-path="uploads/小明.wav"] [data-part=picker-pick]'));
await until(`!${q('[data-part=picker]')} && ${PG}.form().voice.length === 1 && ${PG}.form().voice[0].lib === 'uploads/小明.wav'`, 10000);
// the form is kept 400 ms after a change: wait until it is in the browser
await until(`(() => { const s = JSON.parse(localStorage.getItem('cg-page:tts') || 'null'); const i = s && s.forms.speak.voice[0]; return !!i && i.lib === 'uploads/小明.wav'; })()`, 5000, 100);
await voiceLen();
check('reftext reload: the page is opened again', await open());
check('reftext reload: the voice row is restored', await until(`${q(`${PAGE} [data-part=audio-title]`)} && ${q(`${PAGE} [data-part=audio-title]`)}.textContent.includes('小明')`, 10000, 100));
await voiceLen();
const before = JSON.stringify(await last());
await press(q(submitBtn));
let b5 = null;
for (let i = 0; i < 40; i++) { b5 = await last(); if (b5 && JSON.stringify(b5) !== before) break; await sleep(250); }
check('reftext reload: the restored voice still sends its voice_text', !!b5 && b5.voice === '小明.wav' && b5.voice_text === REFTEXT, JSON.stringify(b5 && b5.voice_text));

check('no overflow at the end', await noOverflow());
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR|WebSocket|Media resource|NotSupportedError|AbortError/.test(e));
check('no page errors', errs.length === 0, errs.join(' | ').slice(0, 500));
await hook('reset=1');
const ok = summary();
await b.close();
process.exit(ok ? 0 : 1);
