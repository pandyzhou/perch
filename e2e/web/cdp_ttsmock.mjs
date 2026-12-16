// Smoke check of the stage 4 mock (docs/chat-speech.md §10.2): the tts plugin, the fake speech service, audio in the 素材库, PUT /api/library/meta.
// usage: MOCK_WEB_DIST=../web/dist MOCK_TTS=1 bash run_check.sh web/cdp_ttsmock.mjs <out-dir>
import { mkdirSync } from 'node:fs';
import { browser, sleep } from '../cdplib.mjs';

const [out] = process.argv.slice(2);
mkdirSync(out || 'out_ttsmock', { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 900)); };
const b = await browser(9492, { width: 900, height: 700 });
const { send, ev } = b;
await send('Page.navigate', { url: `${MOCK}/mock/tts?reset=1` });
await sleep(500);
await ev(`(() => {
  window.J = async (url, method = 'GET', body) => {
    const r = await fetch(url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
    return { status: r.status, json: j, text: t };
  };
  // the WAV: status, header facts, a Range answer
  window.WAV = async (url) => {
    let r = await fetch(url); if (r.status === 204) r = await fetch(url); 
    // (Edge now and then answers a first fetch on a stale keep-alive socket with an empty 204)
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length < 44) return { status: r.status, short: new TextDecoder().decode(buf), url }; const dv = new DataView(buf.buffer); const s = (o, n) => String.fromCharCode(...buf.slice(o, o + n));
    const rg = await fetch(url, { headers: { Range: 'bytes=0-43' } });
    return { status: r.status, type: r.headers.get('content-type'), len: buf.length, riff: s(0, 4), wave: s(8, 4), fmt: s(12, 4), data: s(36, 4),
      rate: dv.getUint32(24, true), bits: dv.getUint16(34, true), dataLen: dv.getUint32(40, true), seconds: dv.getUint32(40, true) / dv.getUint32(28, true),
      range: { status: rg.status, cr: rg.headers.get('content-range'), n: (await rg.arrayBuffer()).byteLength } };
  };
  return true;
})()`);
const J = (url, method, body) => ev(`J(${JSON.stringify(url)}, ${JSON.stringify(method || 'GET')}, ${body === undefined ? 'undefined' : JSON.stringify(body)})`);
const WAV = (url) => ev(`WAV(${JSON.stringify(url)})`);
const M1 = 'default/grab-1765341021';
const BASE = `/p/${M1}/tts`;
const body = (text, out2, extra) => ({ text, voice: '小明.wav', emotion: { mode: 'none' }, speed: 1, lang: 'zh', segment_tokens: 120, interval_ms: 200, random: false,
  out: out2, meta: { v: 1, plugin: 'tts', mode: 'speak', prompt: text, voice: '小明.wav' }, ...extra });
const poll = async (id, until, ms = 15000) => { const t = Date.now(); let r; for (;;) { r = (await J(`${BASE}/jobs/${id}`)); if (until(r.json) || Date.now() - t > ms) return r; await sleep(200); } };

// ---------- the plugin ----------
const st0 = (await J('/mock/ttsstate')).json;
check('/mock/ttsstate: source named (repo or builtin copy), listed, not deployable', ['repo', 'builtin copy'].includes(st0.source) && st0.listed && !st0.deployable, JSON.stringify([st0.source, st0.listed]));
const pl0 = (await J('/api/plugins')).json.plugins.find((p) => p.id === 'tts');
check('tts is listed with the placeholder text, kind speech, a page (runner http, layout simple, http.view, record inputs)',
  pl0 && /还没有接模型/.test(pl0.placeholder) && pl0.kind === 'speech' && pl0.page && pl0.page.runner === 'http' && pl0.page.layout === 'simple' && pl0.page.http.view === '/files/{file}'
  && pl0.page.inputs.find((i) => i.id === 'voice').record === true, JSON.stringify(pl0 && pl0.placeholder));
const dep0 = await J('/api/plugins/deploy', 'POST', { plugin: 'tts', account: 'default', session: 'grab-1765341021' });
check('deploy of the placeholder is refused (还不能部署)', dep0.status === 400 && /还不能部署/.test(dep0.json.error), dep0.text);
const mach0 = (await J('/api/plugins/machines')).json.machines;
check('no tts deployment before the hook; the service answers 503', !mach0.some((m) => m.instances.some((i) => i.plugin === 'tts')) && (await J(`${BASE}/health`)).status === 503);
check('build.js and plugin.yaml are served through /api/plugins/tts/file', (await J('/api/plugins/tts/file?path=build.js')).text.includes('function build') && (await J('/api/plugins/tts/file?path=plugin.yaml')).text.includes('id: tts'));

// ---------- deployable ----------
await J('/mock/tts?deployable=1');
const pl1 = (await J('/api/plugins')).json.plugins.find((p) => p.id === 'tts');
const mach1 = (await J('/api/plugins/machines')).json.machines.find((m) => `${m.account}/${m.session}` === M1);
check('deployable=1: placeholder null, tts ready on the first machine', pl1.placeholder === null && mach1.instances.some((i) => i.plugin === 'tts' && i.phase === 'ready'), JSON.stringify(pl1.placeholder));
check('GET /health 200 {ok:true}', (await J(`${BASE}/health`)).json.ok === true);

// ---------- a job to done ----------
const text = '大家好，这是一段用来试一试的文字，一共有三十个字左右，读出来大约三秒钟。';
await J('/mock/tts?slow=1500&sync=800');
const sub = await J(`${BASE}/jobs`, 'POST', body(text, 'gen/new/speak_20261213-153000-k3f'));
check('POST /jobs: 202 {job, status queued|running, position}', sub.status === 202 && /^j_/.test(sub.json.job) && sub.json.position === 0, sub.text);
const last = (await J('/mock/tts/last')).json.last;
check('/mock/tts/last has the request body (out, meta)', last && last.out === 'gen/new/speak_20261213-153000-k3f' && last.meta.mode === 'speak');
await sleep(500);
const mid = (await J(`${BASE}/jobs/${sub.json.job}`)).json;
check('poll: running, progress between 0 and 1, stage 「合成第 i/n 段」', mid.status === 'running' && mid.progress > 0 && mid.progress < 1 && /^合成第 \d\/\d 段$/.test(mid.stage), JSON.stringify(mid));
const done = (await poll(sub.json.job, (j) => j.status === 'done')).json;
check('poll: done with files [gen/new/….wav], seconds', done.status === 'done' && done.files[0] === 'gen/new/speak_20261213-153000-k3f.wav' && done.seconds > 1, JSON.stringify(done));
const w1 = await WAV(`${BASE}/files/${done.files[0].split('/').map(encodeURIComponent).join('/')}`);
check('/files/<path>: valid WAV (RIFF/WAVE/fmt/data, 16 bit, ~0.1 s per character), audio/wav, Range 206', w1.status === 200 && w1.riff === 'RIFF' && w1.wave === 'WAVE' && w1.fmt === 'fmt ' && w1.data === 'data'
  && w1.bits === 16 && w1.type === 'audio/wav' && w1.seconds > 2 && w1.seconds < 4.5 && w1.dataLen === w1.len - 44 && w1.range.status === 206 && w1.range.n === 44, JSON.stringify(w1));
await sleep(1200);
const pend = (await J('/api/library/pending')).json.items.find((x) => x.name === 'speak_20261213-153000-k3f.wav');
check('the WAV is in the waiting list with params (the sidecar) and kind audio', pend && pend.kind === 'audio' && pend.plugin === 'tts' && pend.params && pend.params.prompt === text, JSON.stringify(pend));
const w2 = await WAV(`/api/library/file?path=${encodeURIComponent(pend.path)}`);
check('the same WAV is served by /api/library/file with Range', w2.status === 200 && w2.riff === 'RIFF' && w2.range.status === 206, JSON.stringify(w2));
const keep = await J('/api/library/pending', 'POST', { names: [pend.name], keep: true, plugin: 'tts' });
const lib1 = (await J('/api/library?section=generated&kind=audio&plugin=tts')).json;
const kept = lib1.items.find((x) => x.name === pend.name);
check('verdict keep: the WAV is in the 素材库 (generated, tts) with params; kind=audio filter works', keep.json.kept[pend.name] && kept && kept.params.voice === '小明.wav' && lib1.items.every((x) => x.kind === 'audio'), JSON.stringify(keep.json));
check('the sidecar itself is never listed', !(await J('/api/library?limit=500')).json.items.some((x) => /\.wav\.json$/.test(x.name)));
const w3 = await WAV(`/api/library/file?path=${encodeURIComponent(kept.path)}`);
check('the kept file is still the real WAV (about 3 s)', w3.status === 200 && w3.seconds > 2 && w3.seconds < 4.5, JSON.stringify(w3));

// ---------- cancel ----------
await J('/mock/tts?slow=6000');
const j2 = (await J(`${BASE}/jobs`, 'POST', body(text.repeat(5), 'gen/new/speak_20261213-153100-c1'))).json;
const j3 = (await J(`${BASE}/jobs`, 'POST', body('排队的一个', 'gen/new/speak_20261213-153100-c2'))).json;
check('a second job queues behind (position 1)', j3.position === 1 && (await J(`${BASE}/jobs/${j3.job}`)).json.status === 'queued', JSON.stringify(j3));
check('cancel a queued job: 200 {ok}, status cancelled at once', (await J(`${BASE}/jobs/${j3.job}/cancel`, 'POST')).json.ok === true && (await J(`${BASE}/jobs/${j3.job}`)).json.status === 'cancelled');
await sleep(400);
check('cancel a running job: 200 {ok}', (await J(`${BASE}/jobs/${j2.job}/cancel`, 'POST')).json.ok === true);
const c2 = (await poll(j2.job, (j) => j.status === 'cancelled')).json;
check('the running job stops between two segments: cancelled, no files', c2.status === 'cancelled' && c2.files.length === 0 && c2.progress < 1, JSON.stringify(c2));
check('unknown job: 404 on poll and cancel', (await J(`${BASE}/jobs/j_nope`)).status === 404 && (await J(`${BASE}/jobs/j_nope/cancel`, 'POST')).status === 404);

// ---------- failures ----------
await J('/mock/tts?slow=800&fail=1');
const j4 = (await J(`${BASE}/jobs`, 'POST', body(text, 'gen/new/speak_f1'))).json;
const f4 = (await poll(j4.job, (j) => j.status === 'error')).json;
check('fail=1: the job ends error with a message; the next job is fine', f4.status === 'error' && /合成失败/.test(f4.error), JSON.stringify(f4));
const j5 = (await J(`${BASE}/jobs`, 'POST', { ...body(text, 'gen/new/speak_f2'), voice: '没有这个.wav' })).json;
const f5 = (await poll(j5.job, (j) => j.status === 'error')).json;
check('a voice that is not in the uploads: 参考音频还没传到机器上', /参考音频还没传到机器上/.test(f5.error), JSON.stringify(f5));
await J('/mock/tts?fail=submit');
check('fail=submit: POST /jobs answers 500 {error}, once', (await J(`${BASE}/jobs`, 'POST', body(text, 'gen/new/x'))).status === 500 && (await J(`${BASE}/jobs`, 'POST', body('好', 'gen/new/speak_f3'))).status === 202);
check('a body without text: 400', (await J(`${BASE}/jobs`, 'POST', { voice: 'x.wav', out: 'gen/new/q' })).status === 400);
const j6 = (await J(`${BASE}/jobs`, 'POST', body(text, 'gen/new/speak_r1'))).json;
await J('/mock/tts?restart=1');
check('restart=1: the old job is 404 (lost)', (await J(`${BASE}/jobs/${j6.job}`)).status === 404);

// ---------- the 素材库, for audio ----------
const voices = (await J('/api/library?section=uploads&kind=audio')).json.items;
const xm = voices.find((x) => x.path === 'uploads/小明.wav');
check('two reference voices in uploads with title and text (参考文本) at the top level, no meta object', voices.some((x) => x.path === 'uploads/小红.wav' && x.title === '小红（清亮）' && x.text) && xm.title === '小明（温柔）' && xm.text.length > 5 && !('meta' in xm), JSON.stringify(xm));
const wv = await WAV(`/api/library/file?path=${encodeURIComponent('uploads/小明.wav')}`);
check('a reference voice plays: valid WAV, Range 206', wv.status === 200 && wv.riff === 'RIFF' && wv.seconds > 5 && wv.range.status === 206, JSON.stringify(wv));
const mp = await J('/api/library/meta', 'PUT', { path: 'uploads/小明.wav', title: '小明（开心）' });
check('PUT meta: title changed, text stays, the item comes back', mp.status === 200 && mp.json.title === '小明（开心）' && mp.json.text === xm.text && mp.json.path === 'uploads/小明.wav', mp.text);
const mp2 = await J('/api/library/meta', 'PUT', { path: 'uploads/小明.wav', text: '新的参考文本' });
check('PUT meta: text set, title stays', mp2.json.text === '新的参考文本' && mp2.json.title === '小明（开心）');
const mp3 = await J('/api/library/meta', 'PUT', { path: 'uploads/小明.wav', title: '', text: '' });
check('PUT meta: empty strings clear both keys', mp3.status === 200 && !('title' in mp3.json) && !('text' in mp3.json), mp3.text);
check('PUT meta errors are 400 {error}: title 81 chars, two lines, text 2001 chars, missing file',
  (await J('/api/library/meta', 'PUT', { path: 'uploads/小红.wav', title: 'a'.repeat(81) })).status === 400 && (await J('/api/library/meta', 'PUT', { path: 'uploads/小红.wav', title: 'a\nb' })).status === 400
  && (await J('/api/library/meta', 'PUT', { path: 'uploads/小红.wav', text: 'a'.repeat(2001) })).status === 400 && (await J('/api/library/meta', 'PUT', { path: 'uploads/none.wav', title: 'x' })).status === 400);
const listed = (await J('/api/library?section=uploads&kind=audio')).json.items.find((x) => x.path === 'uploads/小明.wav');
check('the listing shows the change (no title key after clearing)', listed && !('title' in listed));
const up = await ev(`fetch('/api/library/upload?name=rec.wav', { method: 'POST', body: new Uint8Array([82, 73, 70, 70]) }).then((r) => r.json())`);
const mpu = await J('/api/library/meta', 'PUT', { path: up.path, title: '录音 12-13 14:02' });
check('an uploaded recording can be named', mpu.json.title === '录音 12-13 14:02' && up.kind === 'audio');
const del = await J('/api/library/delete', 'POST', { paths: [up.path] });
check('delete of an item takes it out of the listing', del.status === 200 && !(await J('/api/library?kind=audio')).json.items.some((x) => x.path === up.path));
check('audio thumb is still 400 不是图片', (await J(`/api/library/thumb?path=${encodeURIComponent('uploads/小红.wav')}`)).json.error === '不是图片');

// ---------- lists ----------
const lv = (await J(`${BASE}/voices`)).json;
check('lists: GET /voices is an array of {name, title, text} (pick: name or title)', Array.isArray(lv) && lv.some((v) => v.name === '小红.wav' && v.title === '小红（清亮）' && v.text), JSON.stringify(lv).slice(0, 200));
const ln = (await J(`${BASE}/voices/names`)).json;
check('lists: GET /voices/names is an array of strings', Array.isArray(ln) && ln.every((x) => typeof x === 'string') && ln.includes('小红.wav'));
check('lists: GET /emotions is {items: [{value, label}]}', (await J(`${BASE}/emotions`)).json.items.length === 4);

// ---------- nocancel, state, reset ----------
await J('/mock/tts?nocancel=1&slow=3000');
const j7 = (await J(`${BASE}/jobs`, 'POST', body(text, 'gen/new/speak_n1'))).json;
check('nocancel=1: cancel answers 404', (await J(`${BASE}/jobs/${j7.job}/cancel`, 'POST')).status === 404);
const st1 = (await J('/mock/ttsstate')).json;
check('/mock/ttsstate: jobs, library audio, pending, sidecars (path.wav.json), hooks, source, last', st1.jobs.length >= 1 && st1.library.length >= 4 && Array.isArray(st1.pending) && Object.keys(st1.sidecars).some((k) => k.endsWith('.wav.json') && st1.sidecars[k].params)
  && st1.hooks.nocancel === true && st1.source && st1.last, JSON.stringify(Object.keys(st1)));
await J('/mock/tts?reset=1');
const st2 = (await J('/mock/ttsstate')).json;
const pl2 = (await J('/api/plugins')).json.plugins.find((p) => p.id === 'tts');
check('reset=1: jobs empty, hooks default, placeholder back, undeployed', st2.jobs.length === 0 && st2.hooks.slow === 0 && st2.hooks.sync === 1500 && !st2.deployable && st2.ready.length === 0 && /还没有接模型/.test(pl2.placeholder));
const errs = b.errors.filter((x) => !/Failed to load resource/.test(x));
check('no script errors in the page', errs.length === 0, errs.slice(0, 3).join(' | '));
const fails = results.filter((r) => r[0] === 'FAIL');
console.log(fails.length ? `FAILED ${fails.length}/${results.length}` : `ALL PASS (${results.length})`);
b.close();
process.exit(0);
