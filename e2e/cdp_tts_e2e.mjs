// F6c: the speech (TTS) page end to end: placeholder, simple layout, voice from the 素材库, emotion, submit, progress, the WAV in the
// stage, keep, the request body, cancel, failure, reload during a job, a generated sound as the voice, a recorded voice, overflow.
// usage: MOCK_TTS=1 bash run_check.sh cdp_tts_e2e.mjs <out-dir> [phone] [dark]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const extraArgs = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs } : { width: 1200, height: 900, dpr: 1, extraArgs });
const { send, ev, fullShot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); if (!ok) console.log('FAIL', name, String(detail).slice(0, 600)); };
const hook = (qs) => fetch(`${BASE}/mock/tts?${qs}`).then((r) => r.json());
const last = () => fetch(`${BASE}/mock/tts/last`).then((r) => r.json()).then((j) => j.last);
const until = async (expr, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(`!!(${expr})`); } catch (_) { v = false; }
    if (v) return true;
    if (Date.now() > end) return false;
    await sleep(150);
  }
};
await hook('reset=1');
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}` });

async function open() {
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${BASE}/#create/tts` });
  await until(`document.querySelector('.tabs button') && typeof state !== 'undefined' && state.plugins && state.machines && pluginById('tts')`, 20000);
  await sleep(700);
}
const P = `document.querySelector('#create-pane-page .gen-page[data-plugin="tts"]')`;
const noOverflow = () => ev(`(() => { const d = document.documentElement; return d.scrollWidth <= d.clientWidth + 1; })()`);
const setText = (sel, v) => ev(`(() => { const e = ${P}.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const click = (expr) => ev(`(() => { const e = ${expr}; if (!e) return false; e.click(); return true; })()`);
const jobsText = () => ev(`(${P}.querySelector('.gen-jobs') || {}).textContent || ''`);
const submitBtn = `${P}.querySelector('.gen-submit button')`;
const TEXT = '大家好，这是一段用来试一试的文字，读出来大约三秒钟。';

// ---------- the placeholder ----------
await open();
check('placeholder: the note shows and submit is off', await ev(`(() => { const n = ${P}.querySelector('.gen-placeholder'); return !!n && !n.hidden && n.textContent.includes('还没有接模型') && ${submitBtn}.disabled; })()`));
check('placeholder: no overflow', await noOverflow());

// ---------- the page ----------
await hook('deployable=1&slow=2500&sync=700');
await open();
check('simple layout, placeholder gone, submit on', await ev(`(() => { const p = ${P}; const n = p.querySelector('.gen-placeholder'); return !!p.querySelector('.gen-layout.simple') && (!n || n.hidden) && !${submitBtn}.disabled; })()`));
check('no overflow on the page', await noOverflow());

// text, voice from the 素材库, emotion
await setText('textarea', TEXT);
check('voice: 从素材库选 opens the picker with 上传的 / 生成的 tabs', await click(`${P}.querySelector('[data-act=library]')`)
  && await until(`document.querySelector('.gen-picker .gen-picker-row')`) && await ev(`document.querySelectorAll('.gen-picker-tabs button').length === 2`));
check('voice: the picker shows titles (小明（温柔）)', await ev(`Array.from(document.querySelectorAll('.gen-picker-row')).some((r) => r.textContent.includes('小明（温柔）'))`));
await click(`Array.from(document.querySelectorAll('.gen-picker-row')).find((r) => r.textContent.includes('小明')).querySelector('.gen-picker-pick')`);
check('voice: picking 小明 fills the row with its title', await until(`!document.querySelector('.gen-picker') && ${P}.querySelector('.gen-audio-row .gen-audio-title') && ${P}.querySelector('.gen-audio-row .gen-audio-title').textContent.includes('小明')`));
await ev(`(() => { const s = ${P}.querySelector('select[data-input=emotion]'); s.value = 'text'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
check('emotion: 用一句话描述 shows its text field', await until(`${P}.querySelector('[data-input=emo_text]') && ${P}.querySelector('[data-input=emo_text]').offsetParent`));
await setText('[data-input=emo_text]', '委屈地小声说');
await fullShot(join(out, 'filled.png'));

// submit: progress, the WAV in the stage, keep
check('submit clicked', await click(submitBtn));
check('progress shows (合成第 i/n 段 or 排队)', await until(`/合成第|排队|合成中/.test((${P}.querySelector('.gen-jobs') || {}).textContent || '') || /合成第|排队|合成中/.test((${P}.querySelector('.gen-stage') || {}).textContent || '')`, 10000), await jobsText());
check('progress: a bar or percentage is drawn', await ev(`!!${P}.querySelector('.gen-stage-bar, .gen-job-meter, progress, [role=progressbar]') || /[0-9]+ ?%/.test(${P}.textContent)`));
await fullShot(join(out, 'progress.png'));
check('the WAV plays in the stage (audio with a source, length over a second)', await until(`(() => { const a = ${P}.querySelector('.gen-stage audio'); return a && a.src && a.readyState >= 1 && a.duration > 1; })()`, 25000));
const body = await last();
check('request: voice is a file name, not an object', body && body.voice === '小明.wav' && typeof body.voice === 'string', JSON.stringify(body && body.voice));
check('request: text, emotion, speed, lang, out, meta', body && body.text === TEXT && body.emotion && body.emotion.mode === 'text' && body.emotion.text === '委屈地小声说' && body.emotion.alpha === 0.8
  && body.speed === 1 && body.lang === 'zh' && /^gen\/new\/speak_/.test(body.out) && body.meta && body.meta.prompt === TEXT && body.meta.voice === '小明.wav' && body.meta.plugin === 'tts', JSON.stringify(body));
const REFTEXT = (await (await fetch(`${BASE}/mock/ttsstate`)).json()).sidecars['uploads/小明.wav.json'].text;
check('reftext: the request carries 小明\'s 参考文本 as voice_text (also in meta)', !!REFTEXT && body.voice_text === REFTEXT && body.meta && body.meta.voice_text === REFTEXT, JSON.stringify(body && body.voice_text));
check('review: 放入素材库 is offered', await until(`Array.from(${P}.querySelectorAll('.gen-review-actions button')).some((x) => x.textContent === '放入素材库' && x.offsetParent)`, 15000));
await fullShot(join(out, 'done.png'));
await click(`Array.from(${P}.querySelectorAll('.gen-review-actions button')).find((x) => x.textContent === '放入素材库')`);
const kept = async () => (await (await fetch(`${BASE}/api/library?section=generated&kind=audio&plugin=tts`)).json()).items || [];
let keptOk = false;
for (let i = 0; i < 40 && !keptOk; i++) { keptOk = (await kept()).some((x) => x.path.startsWith('generated/tts/') && /\.wav$/.test(x.path)); if (!keptOk) await sleep(250); }
check('keep: the WAV is in the 素材库 under generated/tts', keptOk, JSON.stringify((await kept()).map((x) => x.path)));
const keptItem = (await kept())[0];
const KEPTNAME = keptItem.name;

// ---------- a generated sound as the voice (copied into the uploads) ----------
await hook('slow=300&sync=300');
await click(`${P}.querySelector('.gen-audio-row [data-act=swap]')`);
await click(`Array.from(${P}.querySelectorAll('.gen-audio-swap button')).find((x) => x.textContent === '从素材库选')`);
await until(`document.querySelector('.gen-picker .gen-picker-tabs')`);
await click(`document.querySelector('.gen-picker-tabs [data-section=generated]')`);
check('generated tab lists the kept sound', await until(`document.querySelectorAll('.gen-picker-row').length > 0 && Array.from(document.querySelectorAll('.gen-picker-row')).some((r) => r.textContent.includes(${JSON.stringify(KEPTNAME)}))`));
await click(`Array.from(document.querySelectorAll('.gen-picker-row')).find((r) => r.textContent.includes(${JSON.stringify(KEPTNAME)})).querySelector('.gen-picker-pick')`);
check('generated voice: copied into uploads, the row is an upload', await until(`!document.querySelector('.gen-picker') && !${P}.querySelector('.gen-audio-row.uploading')`, 15000)
  && await ev(`fetch('/api/library?section=uploads&kind=audio&limit=200').then((r) => r.json()).then((j) => j.items.some((i) => i.path === ${JSON.stringify("uploads/" + KEPTNAME)}))`));
await click(submitBtn);
await until(`true`);
let b2 = null;
for (let i = 0; i < 40; i++) { b2 = await last(); if (b2 && b2.voice === keptItem.name) break; await sleep(250); }
check('generated voice: the request names the uploaded copy', b2 && typeof b2.voice === 'string' && b2.voice === keptItem.name && !b2.voice.includes('/'), JSON.stringify(b2 && b2.voice));
await until(`${P}.querySelector('.gen-review-actions') && Array.from(${P}.querySelectorAll('.gen-review-actions button')).some((x) => x.textContent === '丢弃' && x.offsetParent)`, 15000);
await click(`Array.from(${P}.querySelectorAll('.gen-review-actions button')).find((x) => x.textContent === '丢弃')`);
await sleep(500);

// ---------- cancel ----------
await hook('slow=9000&sync=300');
await click(submitBtn);
check('cancel: the job runs, 取消 is offered', await until(`Array.from(${P}.querySelectorAll('.gen-jobs button')).some((x) => x.textContent === '取消')`, 10000));
await click(`Array.from(${P}.querySelectorAll('.gen-jobs button')).find((x) => x.textContent === '取消')`);
check('cancel: the job shows 已取消', await until(`/已取消/.test((${P}.querySelector('.gen-jobs') || {}).textContent || '')`, 15000), await jobsText());
await fullShot(join(out, 'cancelled.png'));

// ---------- failure ----------
await hook('slow=400&fail=1');
await click(submitBtn);
check('fail=1: the error is shown on the page', await until(`/合成失败/.test(${P}.textContent)`, 15000), await jobsText());
await fullShot(join(out, 'failed.png'));

// ---------- a reload during a slow job ----------
await hook('slow=6000&sync=400');
await click(submitBtn);
await until(`/合成第|排队|合成中/.test((${P}.querySelector('.gen-jobs') || {}).textContent || '')`, 10000);
await sleep(800);
await open();
check('reload: the job comes back (running)', await until(`/合成第|排队|合成中/.test((${P}.querySelector('.gen-jobs') || {}).textContent || '')`, 10000), await jobsText());
check('reload: the job finishes, the WAV is in the stage and waits for a verdict', await until(`(() => { const a = ${P}.querySelector('.gen-stage audio'); return a && a.src; })() && Array.from(${P}.querySelectorAll('.gen-review-actions button')).some((x) => x.textContent === '放入素材库' && x.offsetParent)`, 30000));
await click(`Array.from(${P}.querySelectorAll('.gen-review-actions button')).find((x) => x.textContent === '丢弃')`);
await sleep(500);

// ---------- a recorded voice ----------
await hook('slow=300&sync=300');
await click(`${P}.querySelector('.gen-audio-row [data-act=swap]')`);
await click(`Array.from(${P}.querySelectorAll('.gen-audio-swap button')).find((x) => x.textContent === '录音')`);
check('record: the dialog opens', await until(`document.querySelector('.gen-rec [data-rec=start]')`));
await click(`document.querySelector('.gen-rec [data-rec=start]')`);
check('record: recording', await until(`document.querySelector('.gen-rec') && document.querySelector('.gen-rec').dataset.state === 'recording'`, 8000));
await sleep(1600);
await click(`document.querySelector('.gen-rec [data-rec=stop]')`);
check('record: review state', await until(`document.querySelector('.gen-rec') && document.querySelector('.gen-rec').dataset.state === 'review'`, 10000));
await ev(`(() => { const n = document.querySelector('.gen-rec [data-rec=name]'); n.value = '我的声音'; n.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await click(`document.querySelector('.gen-rec [data-rec=use]')`);
check('record: the recording becomes the voice (uploaded, titled)', await until(`!document.querySelector('.gen-rec') && ${P}.querySelector('.gen-audio-row') && !${P}.querySelector('.gen-audio-row.uploading') && ${P}.querySelector('.gen-audio-title').textContent.includes('我的声音')`, 15000));
await click(submitBtn);
let b3 = null;
for (let i = 0; i < 40; i++) { b3 = await last(); if (b3 && /^录音-[0-9]{8}-[0-9]{6}\.wav$/.test(String(b3.voice))) break; await sleep(250); }
check('record: voice_text is ""', b3 && b3.voice_text === '' && b3.meta && b3.meta.voice_text === '', JSON.stringify(b3 && b3.voice_text));
check('record: the request voice is the recording file name', b3 && typeof b3.voice === 'string' && /^录音-[0-9]{8}-[0-9]{6}\.wav$/.test(b3.voice), JSON.stringify(b3 && b3.voice));
await until(`Array.from(${P}.querySelectorAll('.gen-review-actions button')).some((x) => x.textContent === '丢弃' && x.offsetParent)`, 15000);
await fullShot(join(out, 'recorded.png'));

// ---------- the 参考文本 survives a reload ----------
await click(`${P}.querySelector('.gen-audio-row [data-act=swap]')`);
await click(`Array.from(${P}.querySelectorAll('.gen-audio-swap button')).find((x) => x.textContent === '从素材库选')`);
await until(`document.querySelector('.gen-picker .gen-picker-row')`);
await click(`Array.from(document.querySelectorAll('.gen-picker-row')).find((r) => r.textContent.includes('小明')).querySelector('.gen-picker-pick')`);
await until(`!document.querySelector('.gen-picker') && ${P}.querySelector('.gen-audio-title') && ${P}.querySelector('.gen-audio-title').textContent.includes('小明')`);
await sleep(600);
await open();
check('reftext reload: the voice row is restored', await until(`${P}.querySelector('.gen-audio-title') && ${P}.querySelector('.gen-audio-title').textContent.includes('小明')`, 10000));
await click(submitBtn);
let b5 = null;
for (let i = 0; i < 40; i++) { b5 = await last(); if (b5 && b5.voice === '小明.wav' && b5 !== b3) break; await sleep(250); }
check('reftext reload: the restored voice still sends its voice_text', b5 && b5.voice === '小明.wav' && b5.voice_text === REFTEXT, JSON.stringify(b5 && b5.voice_text));

check('no overflow at the end', await noOverflow());
check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 500));
for (const r of results) console.log(r[0], '-', r[1], r[2] && r[0] === 'FAIL' ? `| ${String(r[2]).slice(0, 400)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
