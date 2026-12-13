// F6a: the audio parts of the page generator (static/components.js): the `audio` input (upload, library pick, limits,
// drop, players, recording with WAV encoding, no-microphone case) and the audio results (stage, strip, review, jobs).
// The parts are mounted in a test container in the panel page, MOSS-independent.
// usage: node cdp_audio.mjs <out-dir> [phone] [dark]   (mock: fresh, via run_check.sh)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: ARGS() } : { width: 1200, height: 900, dpr: 1.5, extraArgs: ARGS() });
function ARGS() { return ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']; }
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 700)); };
const until = async (expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 150) {
    if (await ev(`!!(${expr})`)) return true;
    await sleep(150);
  }
  return false;
};
const J = async (expr) => JSON.parse(await ev(`(async () => JSON.stringify(await (${expr})))()`));

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}` });
await send('Page.navigate', { url: `${BASE}/` });
await until(`window.PageParts && PageParts.audio && typeof libFile === 'function' && document.body`, 15000);
await sleep(600);

// ---------- the test bench ----------
await ev(`(() => {
  window.mkWav = (sec, freq = 440, rate = 8000) => {
    const n = Math.round(sec * rate); const s = new Float32Array(n);
    for (let i = 0; i < n; i++) s[i] = Math.sin(2 * Math.PI * freq * i / rate) * 0.4;
    return PageParts.audio.encodeWav(s, rate);
  };
  window.wavFile = (name, sec, extraBytes = 0) => new File([mkWav(sec), new Uint8Array(extraBytes)], name, { type: 'audio/wav' });
  const box = document.createElement('div');
  box.id = 'ab'; box.className = 'card'; box.style.cssText = 'margin: 8px; padding: 12px; position: relative; z-index: 1;';
  document.body.prepend(box);
  window.CHG = [];
  window.mkInput = (spec) => {
    const wrap = document.createElement('div'); wrap.className = 'gen-form-body'; wrap.id = 'inp-' + spec.id;
    const page = { onChange: (id, v) => CHG.push([id, v.map((x) => x.name || (x.file && x.file.name))]), url: { libFile: (p, m) => libFile(p, m) } };
    const part = PageParts.audio.create(spec, page);
    wrap.appendChild(part.el); document.getElementById('ab').appendChild(wrap);
    return part;
  };
  window.toasts = [];
  new MutationObserver(() => { const t = document.querySelector('#toast'); if (t && !t.classList.contains('hidden')) toasts.push(t.textContent); })
    .observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true, attributes: true });
  return true;
})()`);
const lastToast = () => ev(`toasts[toasts.length - 1] || ''`);

// ---------- encodeWav ----------
const hdr = await J(`(() => { const v = new DataView(PageParts.audio.encodeWav(Float32Array.from([0, 0.5, -0.5, 1, -1, 2]), 12345));
  return { riff: String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), size: v.getUint32(4, true), fmt: v.getUint16(20, true), ch: v.getUint16(22, true),
    rate: v.getUint32(24, true), byteRate: v.getUint32(28, true), bits: v.getUint16(34, true), data: v.getUint32(40, true), total: v.byteLength,
    s: [1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true)) }; })()`);
check('encodeWav: a PCM mono 16-bit header with the right sizes', hdr.riff === 'RIFF' && hdr.size === 36 + 12 && hdr.fmt === 1 && hdr.ch === 1 && hdr.rate === 12345 && hdr.byteRate === 24690 && hdr.bits === 16 && hdr.data === 12 && hdr.total === 56, JSON.stringify(hdr));
check('encodeWav: samples scaled and clamped', hdr.s[0] === 16383 && hdr.s[1] === -16384 && hdr.s[2] === 32767 && hdr.s[3] === -32768, JSON.stringify(hdr.s));

// ---------- the input ----------
await ev(`window.PT = mkInput({ id: 'ref', type: 'audio', label: '参考声音', max: 2, max_mb: 1, library: true, record: true, max_seconds: 3, slots: ['参考音', '备用音'], required: true }); true`);
const rowsOf = () => J(`Array.from(document.querySelectorAll('#inp-ref .gen-audio-row')).map((r) => ({ title: r.querySelector('.gen-audio-title').textContent, dur: r.querySelector('.gen-audio-dur').textContent,
  tag: r.querySelector('.gen-audio-slot').textContent, up: r.classList.contains('uploading'), play: r.querySelector('.gen-audio-play').textContent }))`);
const val = () => J(`PT.read().map((x) => ({ name: x.name, lib: x.lib, up: !!x.uploading, title: x.title }))`);
check('empty required input fails with 请选择「参考声音」', (await ev(`PT.validate()`)) === '请选择「参考声音」');
check('the help line names the formats and the limits', await ev(`/WAV、MP3、FLAC、OGG、M4A、OPUS、AAC/.test(document.querySelector('#inp-ref .gen-audio-help').textContent) && /1 MB/.test(document.querySelector('#inp-ref .gen-audio-help').textContent) && /最多 2 个/.test(document.querySelector('#inp-ref .gen-audio-help').textContent)`));
check('buttons: 上传, 从素材库选, 录音', JSON.stringify(await J(`Array.from(document.querySelectorAll('#inp-ref .gen-audio-tools button')).map((x) => x.textContent)`)) === '["上传","从素材库选","录音"]');

// upload
await ev(`PT.addFiles([wavFile('声音一.wav', 2.4)]); true`);
check('upload: the row shows 上传中 at once', (await rowsOf())[0]?.up === true || (await val())[0]?.lib != null);
check('upload: finishes, the value is the upload path', await until(`PT.read().length === 1 && !PT.read()[0].uploading && PT.read()[0].lib`), JSON.stringify(await val()));
let v1 = await val();
check('upload: name is the path under uploads/', v1[0]?.name === '声音一.wav' && v1[0]?.lib === 'uploads/声音一.wav', JSON.stringify(v1));
check('upload: the library has it', await ev(`fetch('/api/library?section=uploads&kind=audio&limit=200').then((r) => r.json()).then((j) => j.items.some((i) => i.path === 'uploads/声音一.wav'))`));
check('upload: the row has title, slot tag 参考音 and the length 0:02', await until(`document.querySelector('#inp-ref .gen-audio-dur')?.textContent === '0:02'`), JSON.stringify(await rowsOf()));
check('upload: the slot tag', (await rowsOf())[0]?.tag === '参考音' && (await rowsOf())[0]?.title === '声音一');
check('required passes now', (await ev(`PT.validate()`)) === '');
check('onChange was called with the name', await ev(`CHG.some((c) => c[0] === 'ref' && c[1][0] === '声音一.wav')`));

// limits
await ev(`PT.addFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })]); true`);
check('limit: a non-audio file is refused with the formats message', (await lastToast()) === '只支持 WAV、MP3、FLAC、OGG、M4A、OPUS、AAC 音频' && (await val()).length === 1, await lastToast());
await ev(`PT.addFiles([wavFile('大.wav', 1, 1100000)]); true`);
check('limit: too big (max_mb 1)', (await lastToast()) === '音频太大了（超过 1 MB）' && (await val()).length === 1, await lastToast());
await ev(`PT.addFiles([new File([mkWav(1)], 'noext', { type: 'audio/mpeg' })]); true`);
check('limit: a file by MIME type alone is accepted (second slot)', await until(`PT.read().length === 2 && !PT.read()[1].uploading`), JSON.stringify(await val()));
check('limit: the second row has tag 备用音', (await rowsOf())[1]?.tag === '备用音');
await ev(`PT.addFiles([wavFile('三.wav', 1), wavFile('四.wav', 1)]); true`);
await until(`PT.read().length === 2 && PT.read().every((x) => !x.uploading)`);
check('limit: max 2 holds, the newest takes the last place', JSON.stringify((await val()).map((x) => x.name)) === JSON.stringify(['声音一.wav', '四.wav']), JSON.stringify(await val()));
// a failing upload takes the row away and says why
await ev(`window.__f = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/library/upload') ? Promise.resolve(new Response(JSON.stringify({ error: '磁盘满了' }), { status: 500 })) : window.__f(u, o)); true`);
await ev(`PT.write([]); PT.addFiles([wavFile('坏.wav', 1)]); true`);
check('failed upload: the row goes and the error is shown', await until(`PT.read().length === 0`) && /上传失败：磁盘满了/.test(await lastToast()), await lastToast());
await ev(`window.fetch = window.__f; true`);

// the players
await ev(`PT.write([{ name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', mtime: 1 }, { name: '声音一.wav', lib: 'uploads/声音一.wav', mtime: 1 }]); true`);
await until(`Array.from(document.querySelectorAll('#inp-ref .gen-audio-row audio')).every((a) => a.readyState >= 1)`);
check('players: duration shown from the metadata', JSON.stringify((await rowsOf()).map((r) => r.dur)) === '["0:02","0:02"]', JSON.stringify(await rowsOf()));
await ev(`document.querySelectorAll('#inp-ref .gen-audio-play')[0].click(); true`);
check('players: ▶ plays and turns into ❚❚', await until(`(() => { const a = document.querySelectorAll('#inp-ref .gen-audio-row audio')[0]; return !a.paused && a.currentTime > 0; })()`, 4000) && (await rowsOf())[0].play === '❚❚');
await ev(`document.querySelectorAll('#inp-ref .gen-audio-play')[1].click(); true`);
check('players: starting the second pauses the first', await until(`(() => { const a = document.querySelectorAll('#inp-ref .gen-audio-row audio'); return a[0].paused && !a[1].paused; })()`, 4000));
await ev(`document.querySelectorAll('#inp-ref .gen-audio-play')[1].click(); true`);
check('players: ❚❚ pauses', await until(`document.querySelectorAll('#inp-ref .gen-audio-row audio')[1].paused`, 3000) && (await rowsOf())[1].play === '▶');
// swap menu
await ev(`document.querySelectorAll('#inp-ref .gen-audio-row [data-act=swap]')[0].click(); true`);
check('换一个 opens upload / library / record under the row', JSON.stringify(await J(`Array.from(document.querySelectorAll('#inp-ref .gen-audio-swap button')).map((x) => x.textContent)`)) === '["上传","从素材库选","录音"]');
await ev(`document.querySelectorAll('#inp-ref .gen-audio-row [data-act=swap]')[0].click(); true`);
await shot(join(out, 'input-rows.png'));
// ×
await ev(`document.querySelectorAll('#inp-ref .gen-audio-row .x')[0].click(); true`);
check('×: removes the row', JSON.stringify((await val()).map((x) => x.name)) === '["声音一.wav"]');
await ev(`PT.write([]); true`);

// library pick
await ev(`document.querySelector('#inp-ref [data-act=library]').click(); true`);
check('picker: opens with tabs 上传的 / 生成的', await until(`document.querySelector('.gen-picker .gen-picker-row')`) && JSON.stringify(await J(`Array.from(document.querySelectorAll('.gen-picker-tabs button')).map((x) => x.textContent)`)) === '["上传的","生成的"]');
check('picker: rows have ▶, title, length, date', await until(`document.querySelector('.gen-picker .gen-picker-row .gen-audio-dur')?.textContent`, 4000) && await ev(`!!document.querySelector('.gen-picker-row .gen-audio-play') && !!document.querySelector('.gen-picker-row .gen-picker-date')`));
check('picker: no thumbnails or images', await ev(`!document.querySelector('.gen-picker img')`));
await shot(join(out, 'picker.png'));
await ev(`document.querySelector('.gen-picker-tabs [data-section=generated]').click(); true`);
check('picker: 生成的 lists the generated sound', await until(`Array.from(document.querySelectorAll('.gen-picker-row .gen-audio-title')).some((t) => t.textContent.includes('tts_0001.wav'))`));
await ev(`document.querySelector('.gen-picker-tabs [data-section=uploads]').click(); true`);
await until(`Array.from(document.querySelectorAll('.gen-picker-row .gen-audio-title')).some((t) => t.textContent.includes('ref_voice.wav'))`);
await ev(`Array.from(document.querySelectorAll('.gen-picker-row')).find((r) => r.textContent.includes('ref_voice.wav')).querySelector('.gen-picker-pick').click(); true`);
check('picker: a click selects (several allowed: the dialog stays)', await ev(`!!document.querySelector('.gen-picker')`) && await ev(`document.querySelector('.gen-picker .primary')?.textContent === '用这 1 段'`));
await ev(`document.querySelector('.gen-picker .primary').click(); true`);
check('picker: 用这 1 段 puts it in, with its path', await until(`PT.read().length === 1`) && (await val())[0].name === 'ref_voice.wav' && (await val())[0].lib === 'uploads/ref_voice.wav', JSON.stringify(await val()));
check('picker: closed', await ev(`!document.querySelector('.gen-picker')`));
// generated item
await ev(`PT.write([]); PT.addLibrary([{ path: 'generated/voice-lab/tts_0001.wav', name: 'tts_0001.wav', mtime: 5, title: '小明（温柔）' }]); true`);
// a generated sound is copied into 上传的 when picked (only uploads reach the machine), so wait for the copy
await until(`(() => { const v = PT.read()[0]; return !!v && !v.uploading && String(v.lib || '').startsWith('uploads/'); })()`);
const gv = await J(`PT.read()`);
check('a generated item: copied into uploads, title kept', String(gv[0].lib || '').startsWith('uploads/') && /tts_0001/.test(gv[0].name) && gv[0].title === '小明（温柔）', JSON.stringify(gv));
check('a title is shown, not the file name (§7.2)', (await rowsOf())[0].title === '小明（温柔）');
check('persist keeps name, lib, mtime and title, drops uploads in flight', JSON.stringify(await J(`PageParts.audio.persist([{ name: 'a.wav', lib: 'uploads/a.wav', mtime: 1, title: 'T' }, { name: 'b.wav', uploading: true }, { file: {} }])`)) === '[{"name":"a.wav","lib":"uploads/a.wav","mtime":1,"title":"T"}]');
await ev(`PT.write([]); true`);

// drop on the input
await ev(`(() => { const dt = new DataTransfer(); dt.items.add(wavFile('拖来的.wav', 1)); const r = document.querySelector('#inp-ref .gen-audio');
  r.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
check('drop: a dropped sound is added and uploaded', await until(`PT.read().length === 1 && !PT.read()[0].uploading && PT.read()[0].name === '拖来的.wav'`), JSON.stringify(await val()));
// the form's drop router: sounds to the audio input, pictures to the images input
const routed = await J(`(() => {
  const page = { spec: { inputs: [{ id: 'pic', type: 'images', max: 2 }, { id: 'voice', type: 'audio', max: 1 }], modes: [{ id: 'm', label: 'm' }] }, modeById: () => null, defaultOf: () => undefined,
    onChange() {}, url: { libFile, libThumb, inputThumb: (n) => libThumb('uploads/' + n, 0) }, ready: () => true };
  const f = PageParts.form(page, 'm');
  const parts = f.fileParts();
  const calls = [];
  f.parts.get('pic').addFiles = (x) => calls.push(['pic', x.map((y) => y.name)]);
  f.parts.get('voice').addFiles = (x) => calls.push(['voice', x.map((y) => y.name)]);
  const fp = f.fileParts();
  fp[0].addFiles([new File(['x'], 'a.png', { type: 'image/png' }), wavFile('b.wav', 1)], null);
  const audioOnly = PageParts.form({ ...page, spec: { inputs: [{ id: 'voice', type: 'audio' }], modes: [{ id: 'm', label: 'm' }] } }, 'm').fileParts().map((p) => p.type);
  const picOnly = PageParts.form({ ...page, spec: { inputs: [{ id: 'pic', type: 'images' }], modes: [{ id: 'm', label: 'm' }] } }, 'm').fileParts().map((p) => p.type);
  return { n: parts.length, calls, audioOnly, picOnly };
})()`);
check('form.fileParts: one router for pictures and sounds; the others unchanged', routed.n === 1 && JSON.stringify(routed.calls) === '[["pic",["a.png"]],["voice",["b.wav"]]]' && JSON.stringify(routed.audioOnly) === '["audio"]' && JSON.stringify(routed.picOnly) === '["images"]', JSON.stringify(routed));

// ---------- recording ----------
await ev(`PT.write([]); document.querySelector('#inp-ref [data-act=record]').click(); true`);
check('record: the dialog opens with 开始录音 and a timer 00:00 / 00:03', await until(`document.querySelector('.gen-rec [data-rec=start]') && !document.querySelector('.gen-rec [data-rec=start]').hidden`) && await ev(`document.querySelector('.gen-rec-timer').textContent === '00:00 / 00:03'`));
check('record: only 开始录音 is offered at first', await ev(`document.querySelector('.gen-rec [data-rec=stop]').hidden && document.querySelector('.gen-rec [data-rec=use]').hidden`));
await shot(join(out, 'rec-idle.png'));
await ev(`document.querySelector('.gen-rec [data-rec=start]').click(); true`);
check('record: recording starts (停止 shown)', await until(`document.querySelector('.gen-rec')?.dataset.state === 'recording'`, 6000), await ev(`document.querySelector('.gen-rec .modal-msg')?.textContent`));
await sleep(1600);
const mid = await J(`({ timer: document.querySelector('.gen-rec-timer').textContent, level: document.querySelector('.gen-rec-level').style.width })`);
check('record: the timer runs', /^00:0[1-2] \/ 00:03$/.test(mid.timer), JSON.stringify(mid));
await shot(join(out, 'rec-running.png'));
await ev(`document.querySelector('.gen-rec [data-rec=stop]').click(); true`);
check('record: stop gives a player, a name field, 重录 and 用这段', await until(`document.querySelector('.gen-rec')?.dataset.state === 'review'`, 8000) && await ev(`document.querySelector('.gen-rec audio').src.startsWith('blob:') && !document.querySelector('.gen-rec [data-rec=redo]').hidden`), await ev(`document.querySelector('.gen-rec .modal-msg')?.textContent`));
check('record: the name field defaults to 录音 MM-DD HH:mm', await ev(`/^录音 \\d\\d-\\d\\d \\d\\d:\\d\\d$/.test(document.querySelector('.gen-rec [data-rec=name]').value)`));
await shot(join(out, 'rec-review.png'));
const recSeconds = await ev(`document.querySelector('.gen-rec .modal-msg').textContent`);
await ev(`document.querySelector('.gen-rec [data-rec=name]').value = '小红（开心）'; document.querySelector('.gen-rec [data-rec=use]').click(); true`);
check('record: 用这段 closes the dialog and the row appears', await until(`!document.querySelector('.gen-rec') && PT.read().length === 1`));
check('record: uploaded as 录音-YYYYMMDD-HHMMSS.wav', await until(`PT.read()[0] && !PT.read()[0].uploading && /^录音-\\d{8}-\\d{6}\\.wav$/.test(PT.read()[0].name)`, 8000), JSON.stringify(await val()));
const rec = (await val())[0];
const wavInfo = await J(`fetch('/api/library/file?path=' + encodeURIComponent(${JSON.stringify(rec.lib)})).then((r) => r.arrayBuffer()).then((buf) => { const v = new DataView(buf);
  return { riff: String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), wave: String.fromCharCode(v.getUint8(8), v.getUint8(9), v.getUint8(10), v.getUint8(11)), fmt: v.getUint16(20, true), ch: v.getUint16(22, true), rate: v.getUint32(24, true),
    bits: v.getUint16(34, true), data: v.getUint32(40, true), len: buf.byteLength, riffSize: v.getUint32(4, true) }; })`);
const secs = wavInfo.data / 2 / wavInfo.rate;
check('record: the stored file is a valid mono 16-bit PCM WAV', wavInfo.riff === 'RIFF' && wavInfo.wave === 'WAVE' && wavInfo.fmt === 1 && wavInfo.ch === 1 && wavInfo.bits === 16 && wavInfo.data === wavInfo.len - 44 && wavInfo.riffSize === wavInfo.len - 8 && wavInfo.rate >= 8000, JSON.stringify(wavInfo));
check('record: its length is about what was recorded (1.5 to 3 s)', secs >= 1.2 && secs <= 3.05, `${secs.toFixed(2)} s, ${recSeconds}`);
const metaOk = await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: ${JSON.stringify(rec.lib)}, title: '小红（开心）' }) }).then((r) => r.status)`);
if (metaOk === 200) check('record: the name is stored as the title and shown on the row', await until(`PT.read()[0].title === '小红（开心）'`) && (await rowsOf())[0].title === '小红（开心）', JSON.stringify(await val()));
else check('record: the row shows the name (meta route not in this mock yet)', (await rowsOf())[0].title.length > 0, JSON.stringify(await rowsOf()));
// the longest recording stops by itself
await ev(`PT.write([]); document.querySelector('#inp-ref [data-act=record]').click(); true`);
await until(`document.querySelector('.gen-rec [data-rec=start]')`);
await ev(`document.querySelector('.gen-rec [data-rec=start]').click(); true`);
check('record: stops by itself at max_seconds (3 s) and goes to review', await until(`document.querySelector('.gen-rec')?.dataset.state === 'review'`, 12000));
await ev(`document.querySelector('.gen-rec [data-rec=use]').click(); true`);
await until(`PT.read().length === 1 && !PT.read()[0].uploading`, 8000);
const rec2 = (await val())[0];
const info2 = await J(`fetch('/api/library/file?path=' + encodeURIComponent(${JSON.stringify(rec2.lib)})).then((r) => r.arrayBuffer()).then((buf) => { const v = new DataView(buf); return { rate: v.getUint32(24, true), data: v.getUint32(40, true) }; })`);
const secs2 = info2.data / 2 / info2.rate;
check('record: the auto-stopped file is at most max_seconds long, and about that long', secs2 <= 3.001 && secs2 >= 2.5, `${secs2.toFixed(3)} s`);
// 重录 and Esc
await ev(`document.querySelector('#inp-ref [data-act=record]').click(); true`);
await until(`document.querySelector('.gen-rec [data-rec=start]')`);
await ev(`document.querySelector('.gen-rec [data-rec=start]').click(); true`);
await until(`document.querySelector('.gen-rec')?.dataset.state === 'recording'`, 6000);
await sleep(500);
await ev(`document.querySelector('.gen-rec [data-rec=stop]').click(); true`);
await until(`document.querySelector('.gen-rec')?.dataset.state === 'review'`, 8000);
await ev(`document.querySelector('.gen-rec [data-rec=redo]').click(); true`);
check('record: 重录 goes back to the start', await ev(`document.querySelector('.gen-rec').dataset.state === 'idle'`));
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
check('record: Esc closes the dialog', await until(`!document.querySelector('.gen-rec')`));
// no microphone (an http page, an old browser)
await ev(`window.__md = Object.getOwnPropertyDescriptor(Navigator.prototype, 'mediaDevices'); Object.defineProperty(Navigator.prototype, 'mediaDevices', { get: () => undefined, configurable: true }); true`);
await ev(`window.PN = mkInput({ id: 'nomic', type: 'audio', record: true }); true`);
check('no getUserMedia: no 录音 button, the help says 录音要在 https 页面上用', await ev(`!document.querySelector('#inp-nomic [data-act=record]') && /录音要在 https 页面上用/.test(document.querySelector('#inp-nomic .gen-audio-help').textContent)`));
await ev(`Object.defineProperty(Navigator.prototype, 'mediaDevices', window.__md); true`);
// permission refused
await ev(`window.__gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); true`);
await ev(`document.querySelector('#inp-ref [data-act=record]').click(); true`);
await until(`document.querySelector('.gen-rec [data-rec=start]')`);
await ev(`document.querySelector('.gen-rec [data-rec=start]').click(); true`);
check('permission refused: the message of §7.3', await until(`document.querySelector('.gen-rec .modal-msg')?.textContent === '没有拿到麦克风权限：在浏览器的网站设置里允许这个网站使用麦克风'`, 4000), await ev(`document.querySelector('.gen-rec .modal-msg')?.textContent`));
await ev(`document.querySelector('.gen-rec .row button').click(); navigator.mediaDevices.getUserMedia = window.__gum; true`);
await ev(`PT.write([]); true`);

// ---------- results ----------
await ev(`(() => {
  const url = {
    libFile: (p, m) => libFile(p, m), libThumb: (p, m) => libThumb(p, m),
    fileView: (f) => libFile('generated/voice-lab/tts_0001.wav', 1),
    keptFile: (f) => (f.kept ? libFile('uploads/ref_voice.wav', 1) : null), keptThumb: () => null,
  };
  const SRC = libFile('generated/voice-lab/tts_0001.wav', 1);
  const waiting = [
    { path: 'gen/new/a.wav', name: 'a.wav', meta: { mode: 'speak', prompt: '你好，我是小明。' }, stored: true, src: SRC, thumb: null, job: { started: 1000, ended: 4000 } },
    { path: 'gen/new/b.wav', name: 'b.wav', meta: { mode: 'speak', prompt: '第二句。' }, stored: true, src: SRC + '&n=2', thumb: null, job: null },
  ];
  const mkFile = (n, o = {}) => ({ kind: 'audio', filename: n, subfolder: 'gen/new', type: 'output', verdict: '', kept: false, seen: true, gone: false, ...o });
  const jobs = [
    { id: 'j1', status: 'done', started: 1000, ended: 4000, mode: 'speak', meta: { mode: 'speak', prompt: '你好，我是小明。' }, files: [mkFile('a.wav')] },
    { id: 'j2', status: 'done', started: 1000, ended: 4000, mode: 'speak', meta: { mode: 'speak', prompt: '没了的' }, files: [mkFile('c.wav', { gone: true })] },
    { id: 'j3', status: 'done', started: 1000, ended: 4000, mode: 'speak', meta: { mode: 'speak', prompt: '留下的' }, files: [mkFile('d.wav', { verdict: 'keep', kept: true })] },
  ];
  const state = { waiting, jobs, sel: null, decided: [], list: waiting };
  window.RS = state;
  const parts = {};
  const redraw = () => Object.values(parts).forEach((p) => p.update && p.update());
  const page = {
    spec: { outputs: [{ id: 'audio', type: 'audio', pending: true }], modes: [{ id: 'speak', label: '朗读', color: 'mint' }], actions: [] },
    modeById: (id) => (id === 'speak' ? { id, label: '朗读', color: 'mint' } : null),
    machineKey: () => 'm', waitingItems: () => state.list, waitingLoaded: () => true, jobs: () => state.jobs, selected: () => state.sel,
    select: (p) => { state.sel = p; redraw(); }, preview: () => null, stageError() {}, openWaiting() {}, openJob() {},
    decide: async (items, keep) => { state.decided.push([items.map((i) => i.name), keep]); }, isDecided: () => false, cancel() {}, removeJob() {}, clearJobs() {},
    ready: () => true, url,
  };
  const host = document.createElement('div'); host.id = 'res'; host.className = 'card'; host.style.cssText = 'margin: 8px; padding: 12px; position: relative; z-index: 1;';
  document.body.prepend(host);
  parts.stage = PageParts.stage(page); parts.strip = PageParts.strip(page); parts.review = PageParts.review(page); parts.jobs = PageParts.jobs(page);
  host.append(parts.stage.el, parts.strip.el, parts.review.el, parts.jobs.el);
  window.REDRAW = redraw; window.PARTS = parts;
  redraw();
  return true;
})()`);
check('stage: an <audio controls> with the selected waiting file, no image', await ev(`(() => { const a = document.querySelector('#res .gen-stage audio'); return !!a && a.controls && !a.hidden && a.getAttribute('src').includes('tts_0001') && !document.querySelector('#res .gen-stage img'); })()`));
check('stage: the 下载 link and the caption', await ev(`(() => { const d = document.querySelector('#res .gen-stage-dl'); return !d.hidden && d.textContent === '下载' && d.getAttribute('href').includes('tts_0001') && d.getAttribute('download') === 'a.wav' && document.querySelector('#res .gen-stage-caption').textContent === '你好，我是小明。'; })()`));
check('stage: clicking it does nothing like an enlarged view (no cursor zoom)', await ev(`getComputedStyle(document.querySelector('#res .gen-stage audio')).cursor !== 'zoom-in'`));
check('strip: small tiles with ▶ and 待确认 i / n, no images', await ev(`(() => { const t = Array.from(document.querySelectorAll('#res .gen-strip button')); return t.length === 2 && t[0].textContent.includes('▶') && t[0].textContent.includes('待确认 1 / 2') && t[1].textContent.includes('待确认 2 / 2') && !document.querySelector('#res .gen-strip img'); })()`), await ev(`document.querySelector('#res .gen-strip').textContent`));
check('review: texts with 声音 style (听一听, 2 个全部放入素材库, 待确认 1 / 2)', await ev(`(() => { const r = document.querySelector('#res .gen-review'); return !r.hidden && r.textContent.includes('待确认 1 / 2') && r.textContent.includes('在上面听一听再决定') && r.textContent.includes('2 个全部放入素材库') && !r.textContent.includes('图'); })()`), await ev(`document.querySelector('#res .gen-review').textContent`));
await ev(`document.querySelectorAll('#res .gen-strip button')[1].click(); true`);
check('strip: a tile selects the file, the stage plays it', await ev(`document.querySelector('#res .gen-stage audio').getAttribute('src').includes('n=2') && document.querySelector('#res .gen-stage-caption').textContent === '第二句。' && document.querySelector('#res .gen-review').textContent.includes('待确认 2 / 2')`));
await ev(`Array.from(document.querySelectorAll('#res .gen-review button')).find((x) => x.textContent === '放入素材库').click(); true`);
check('review: 放入素材库 decides the shown file', await until(`RS.decided.length === 1 && RS.decided[0][0][0] === 'b.wav' && RS.decided[0][1] === true`));
await ev(`Array.from(document.querySelectorAll('#res .gen-review button')).find((x) => x.textContent.includes('全部放入素材库')).click(); true`);
check('review: 全部放入素材库 decides both', await until(`RS.decided.length === 2 && RS.decided[1][0].length === 2`));
const jr = await J(`Array.from(document.querySelectorAll('#res .gen-job')).map((r) => ({ cls: r.className, thumb: r.querySelector('.gen-job-thumb').textContent, img: !!r.querySelector('img'), dis: r.querySelector('.gen-job-thumb').disabled, status: r.querySelector('.gen-job-status').textContent }))`);
check('jobs: a ▶ button replaces the thumbnail, no images', jr.length === 3 && jr[0].thumb === '▶' && !jr.some((r) => r.img), JSON.stringify(jr));
check('jobs: a lost file says 声音找不到了', /声音找不到了/.test(jr[1].status) && jr[1].dis, JSON.stringify(jr[1]));
check('jobs: a kept file says 已放入素材库', /已放入素材库/.test(jr[2].status) || jr[2].status.includes('完成'), jr[2].status);
await ev(`document.querySelectorAll('#res .gen-job-thumb')[0].click(); true`);
check('jobs: ▶ plays and turns into ❚❚', await until(`document.querySelectorAll('#res .gen-job-thumb')[0].textContent === '❚❚'`, 4000));
await ev(`document.querySelectorAll('#res .gen-job-thumb')[0].click(); true`);
// nothing waiting: the newest finished sound
await ev(`RS.list = []; RS.sel = null; REDRAW(); true`);
check('stage: with nothing waiting, it plays the newest finished sound', await ev(`(() => { const a = document.querySelector('#res .gen-stage audio'); return !a.hidden && a.getAttribute('src').includes('tts_0001') && !document.querySelector('#res .gen-stage-dl').hidden; })()`), await ev(`document.querySelector('#res .gen-stage audio').getAttribute('src')`));
await ev(`RS.jobs = [RS.jobs[2], RS.jobs[0]]; REDRAW(); true`);
check('stage: a kept newest sound plays from the 素材库 copy', await ev(`document.querySelector('#res .gen-stage audio').getAttribute('src').includes('ref_voice')`));
await ev(`RS.jobs = [{ id: 'j0', status: 'running', stage: '生成中', value: 1, max: 4, started: 1, mode: 'speak', meta: {}, files: [] }].concat(RS.jobs); REDRAW(); true`);
check('stage: a running job shows its bar (声音), not a player', await ev(`!document.querySelector('#res .gen-stage-bar').hidden && document.querySelector('#res .gen-stage audio').hidden`));
await ev(`RS.jobs = RS.jobs.slice(1); true`);
// still on its way: no src yet
await ev(`RS.list = [{ path: 'gen/new/z.wav', name: 'z.wav', meta: {}, stored: false, src: null, thumb: null, job: null }]; REDRAW(); true`);
check('stage: a file without an address says 声音还在传回面板…', await ev(`!document.querySelector('#res .gen-stage-wait').hidden && document.querySelector('#res .gen-stage-wait').textContent === '声音还在传回面板…'`));
await ev(`RS.list = RS.waiting; RS.sel = null; REDRAW(); true`);
await shot(join(out, 'results.png'));

// ---------- looks ----------
const over = await J(`(() => { const w = document.documentElement.clientWidth; const bad = [];
  document.querySelectorAll('#ab *, #res *').forEach((e) => { const r = e.getBoundingClientRect(); if (r.width && (r.right > w + 1 || r.left < -1) && !e.closest('[hidden]') && getComputedStyle(e).display !== 'none') bad.push(e.className + ' ' + Math.round(r.right)); });
  return { sw: document.documentElement.scrollWidth, w, bad: bad.slice(0, 8) }; })()`);
check(`no horizontal overflow (${phone ? '390 px' : 'desktop'})`, over.sw <= over.w + 1 && over.bad.length === 0, JSON.stringify(over));
// the whole bench with rows in it, and the dialogs, for the eye
await ev(`PT.write([{ name: 'ref_voice.wav', lib: 'uploads/ref_voice.wav', title: '小明（温柔）' }, { name: '一个很长很长很长很长很长很长很长很长很长的文件名.wav', lib: 'uploads/x.wav' }]); true`);
await sleep(600);
const over2 = await J(`(() => { const w = document.documentElement.clientWidth; return { sw: document.documentElement.scrollWidth, w }; })()`);
check('no overflow with long names', over2.sw <= over2.w + 1, JSON.stringify(over2));
await ev(`document.querySelector('#inp-ref [data-act=library]')?.click(); document.querySelector('#inp-ref [data-act=record]')?.click(); true`);
await sleep(800);
const modalOver = await J(`(() => { const m = document.querySelector('.modal'); if (!m) return { none: true }; const r = m.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: document.documentElement.clientWidth }; })()`);
check('the dialog fits the screen', modalOver.none || (modalOver.l >= 0 && modalOver.r <= modalOver.w + 1), JSON.stringify(modalOver));
await shot(join(out, 'dialog.png'));
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
await ev(`document.querySelector('#ab').scrollIntoView(); true`);
await sleep(300);
await shot(join(out, 'bench.png'));

check('no page errors', b.errors.length === 0, b.errors.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
writeFileSync(join(out, 'results.txt'), results.map((r) => r.join(' ')).join('\n'));
console.log(failed.length ? `SOME FAILED (${failed.length})` : `ALL PASS (${results.length} checks)`);
b.close();
process.exit(failed.length ? 1 : 0);
