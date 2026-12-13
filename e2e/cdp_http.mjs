// The `http` runner (static/runners.js, docs/chat-speech.md §6) driven directly in the panel's page, against the mock's fake speech service.
// usage: node cdp_http.mjs <out-dir>     (mock: MOCK_TTS=1, fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { browser, sleep } from './cdplib.mjs';

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const M = 'default/grab-1765341021';
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 700)); };
const hook = (qs) => fetch(`${MOCK}/mock/tts?${qs}`).then((r) => r.json());
await hook('reset=1');
await hook('deployable=1&slow=1500&sync=700');

const b = await browser(9493, { width: 1000, height: 700 });
const { send, ev } = b;
const until = async (expr, ms = 20000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(expr); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};

// a fake page for the runner (what pagegen.js will give it), and the build.js of the plugin in the build box
const SETUP = `(async () => {
  window.LOG = window.LOG || { changed: [], finished: [], queue: [], selects: [] };
  const pl = ((await (await fetch('/api/plugins')).json()).plugins || []).find((p) => p.id === 'tts');
  window.PL = pl;
  window.PG = {
    plugin: 'tts', spec: pl.page, pluginName: () => '语音合成', machineKey: () => '${M}', ready: () => window.__ready !== false, visible: () => true,
    setting: () => undefined, selected: () => null, select: (p) => LOG.selects.push(p),
    jobChanged: (j, full) => LOG.changed.push({ id: j && j.id, full, status: j && j.status, stage: j && j.stage, value: j && j.value, max: j && j.max, queue: j && j.queue }),
    jobFinished: (j) => LOG.finished.push(j.id), queue: (n) => LOG.queue.push(n), preview() {},
  };
  window.R = PageRunners.http(PG);
  window.KEY = 'tts@' + (pluginById('tts') || {}).package;
  window.SRC = await (await fetch('/api/plugins/tts/file?path=build.js')).text();
  return !!R && !!pl;
})()`;
const LOADBUILD = `(async () => { const r = await BuildBox.load(KEY, SRC); return r.ok; })()`;
const VALUES = (extra = '') => `Object.assign({ text: '你好，这是一段测试。', voice: ['小明.wav'], emotion: 'none', emo_alpha: 0.8, speed: 1, lang: 'zh', segment_tokens: 120, interval_ms: 200, random: false }, ${extra || '{}'})`;
// builds with the page's own build.js and submits; resolves the job record
const SUBMIT = (extra = '') => `(async () => {
  const values = ${VALUES(extra)};
  const jc = R.jobCtx('speak', 0, 1);
  const built = await BuildBox.call(KEY, 'build', [{ mode: 'speak', values }, { plugin: 'tts', page: PG.spec, settings: {}, job: jc, lists: {}, dry: false }]);
  const r = await R.submit(built, { ...jc, mode: 'speak', values });
  return r.job.id;
})()`;
const jobOf = (id) => `R.jobs.find((j) => j.id === ${JSON.stringify(id)})`;
const waitStatus = (id, st, ms = 20000) => until(`(${jobOf(id)} || {}).status === ${JSON.stringify(st)}`, ms);

await send('Page.navigate', { url: `${MOCK}/` });
await sleep(1500);
check('page and runner set up', await ev(SETUP));
check('build.js is in the build box', await ev(LOADBUILD));
check('PageRunners.http exists and PendingFiles is exported', await ev(`typeof PageRunners.http === 'function' && typeof PageRunners.PendingFiles === 'function' && R.kind === 'http'`));
check('the interface is there', await ev(`['lists','connect','close','prepareFile','submit','cancel','recover','fileUrl','waiting','decide','list','listsNow','machineJobs','jobCtx','removeJob','clearJobs'].every((k) => typeof R[k] === 'function')`));
check('lists are frozen', await ev(`R.lists({ v: { get: '/voices', pick: 'name' } }).then((l) => Object.isFrozen(l.v))`));
check('page spec carries http.view', await ev(`PG.spec.http && PG.spec.http.view`), await ev(`JSON.stringify(PG.spec.http)`));

// ---------- lists {get, pick} ----------
const lists = await ev(`R.lists({ voices: { get: '/voices', pick: 'name' }, names: { get: '/voices/names' }, emo: { get: '/emotions', pick: 'value' }, emo2: { get: '/emotions' }, bad: { get: '/nothing-here' }, set: { setting: 'x' }, odd: { models: 'x' } })`);
check('list: array of objects, pick', ['小明.wav', '小红.wav'].every((n) => lists.voices.includes(n)), JSON.stringify(lists));
check('list: array of strings', ['小明.wav', '小红.wav'].every((n) => lists.names.includes(n)) && lists.names.length === lists.voices.length);
check('list: object with items, pick', JSON.stringify(lists.emo) === JSON.stringify(['none', 'audio', 'vector', 'text']));
check('list: objects without pick give an empty list', Array.isArray(lists.emo2) && lists.emo2.length === 0);
check('list: a failed request is null; a setting list is []; other kinds are left out', lists.bad === null && Array.isArray(lists.set) && lists.set.length === 0 && !('odd' in lists), JSON.stringify(lists));

// ---------- submit, progress, output ----------
await hook('slow=2400&sync=900');
const id1 = await ev(SUBMIT());
check('submit returns a job id, the job is queued or running', !!id1 && ['queued', 'running'].includes(await ev(`${jobOf(id1)}.status`)), String(id1));
const j1 = await ev(`JSON.stringify(${jobOf(id1)})`);
const rec1 = JSON.parse(j1);
check('the job record: machine, mode, meta, ctx.prefix gen/new/speak_, a poll', rec1.machine === M && rec1.mode === 'speak' && rec1.meta && rec1.meta.plugin === 'tts' && /^gen\/new\/speak_\d{8}-\d{6}-\w{3}$/.test(rec1.ctx.prefix) && rec1.poll && rec1.poll.path.startsWith('/jobs/') && rec1.cancel, j1);
const last = (await (await fetch(`${MOCK}/mock/tts/last`)).json()).last;
check('the service got build.js\'s request: out = prefix, meta kept', last && last.out === rec1.ctx.prefix && last.meta && last.meta.v === 1 && last.text === '你好，这是一段测试。', JSON.stringify(last).slice(0, 300));
check('the stage follows the new job (select(null))', await ev(`LOG.selects.includes(null)`));
check('progress arrives (stage 「合成第」, value > 0, max 100)', await until(`LOG.changed.some((c) => c.id === ${JSON.stringify(id1)} && /^合成第/.test(c.stage || '') && c.value > 0 && c.max === 100)`, 15000));
check('a progress report is not a full redraw', await ev(`LOG.changed.some((c) => c.id === ${JSON.stringify(id1)} && c.full === false && c.value > 0)`));
check('the job is done', await waitStatus(id1, 'done'));
const rec1d = JSON.parse(await ev(`JSON.stringify(${jobOf(id1)})`));
check('files: one audio, subfolder gen/new', rec1d.files.length === 1 && rec1d.files[0].kind === 'audio' && rec1d.files[0].subfolder === 'gen/new' && rec1d.files[0].filename.endsWith('.wav'), JSON.stringify(rec1d.files));
check('jobFinished was called', await ev(`LOG.finished.includes(${JSON.stringify(id1)})`));
check('the stage moved to the new file', await ev(`LOG.selects.some((s) => typeof s === 'string' && s.startsWith('gen/new/speak_'))`));
const path1 = `${rec1d.files[0].subfolder}/${rec1d.files[0].filename}`;
// before the panel has the file: played from the service
const w0 = await ev(`(() => { const w = R.waiting().find((x) => x.path === ${JSON.stringify(path1)}); return w ? { stored: w.stored, src: w.src, kind: w.kind } : null; })()`);
check('waiting: the new file is there, not stored yet, playing from the service (http.view)', w0 && w0.stored === false && w0.src === `/p/${M}/tts/files/${path1}` && w0.kind === 'audio', JSON.stringify(w0));
const fetched = await ev(`fetch(${JSON.stringify(w0 && w0.src)}).then((r) => r.status + ' ' + r.headers.get('content-type'))`);
check('the service address plays (200 audio/wav)', /^200 audio\/wav/.test(fetched), fetched);
check('fileUrl(job file) is the service address too', await ev(`R.fileUrl(${j1 ? JSON.stringify(rec1d.files[0]) : '{}'}) === ${JSON.stringify(w0 && w0.src)}`));
// then the panel's copy
check('after the sync the panel lists the file (stored)', await until(`(async () => { await R.loadPending(); const w = R.waiting().find((x) => x.path === ${JSON.stringify(path1)}); return !!(w && w.stored); })()`, 15000, 400));
const w1 = await ev(`(() => { const w = R.waiting().find((x) => x.path === ${JSON.stringify(path1)}); return { src: w.src, thumb: w.thumb }; })()`);
check('stored: the thumb is the 素材库 copy; the stage src stays (a file loads once)', /\/api\/library\/thumb\?/.test(w1.thumb) && w1.src === w0.src, JSON.stringify(w1));
await ev(`(async () => { const w = R.waiting().find((x) => x.path === ${JSON.stringify(path1)}); await R.decide([w], true); })()`);
const after = JSON.parse(await ev(`JSON.stringify({ f: ${jobOf(id1)}.files[0], left: R.waiting().filter((x) => x.path === ${JSON.stringify(path1)}).length, kept: R.keptPath(${jobOf(id1)}.files[0]) })`));
check('verdict keep: the job file is kept, nothing waits', after.f.verdict === 'keep' && after.left === 0 && /^generated\/tts\//.test(after.kept || ''), JSON.stringify(after));
check('a kept file\'s fileUrl is the 素材库 copy', /\/api\/library\/file\?/.test(await ev(`R.fileUrl(${jobOf(id1)}.files[0])`)));

// ---------- queue ----------
await hook('slow=2500&sync=900');
const idA = await ev(SUBMIT());
const idB = await ev(SUBMIT('{ text: "第二个任务" }'));
check('a second job waits: status queued, queue 1, page.queue(1) reported', await until(`(${jobOf(idB)} || {}).status === 'queued' && ${jobOf(idB)}.queue === 1 && LOG.queue.includes(1)`, 8000), await ev(`JSON.stringify(LOG.queue)`));
check('both finish; the queue count goes back to null when nothing is open', await waitStatus(idA, 'done', 20000) && await waitStatus(idB, 'done', 20000) && await until(`LOG.queue[LOG.queue.length - 1] === null`, 5000));

// ---------- cancel ----------
await hook('slow=6000&sync=900');
const idC = await ev(SUBMIT());
await until(`(${jobOf(idC)} || {}).status === 'running'`, 8000);
await ev(`R.cancel(${jobOf(idC)})`);
check('cancel with the service\'s request: the next poll reports it cancelled', await waitStatus(idC, 'cancelled', 20000));
check('a cancelled job has no files and stops polling', await ev(`${jobOf(idC)}.files.length === 0`));
await hook('nocancel=1&slow=6000');
const idD = await ev(SUBMIT());
await until(`(${jobOf(idD)} || {}).status === 'running'`, 8000);
const errD = await ev(`R.cancel(${jobOf(idD)}).then(() => '', (e) => e.message)`);
check('a cancel the service refuses is an error for the page, the job goes on', errD !== '' && await ev(`${jobOf(idD)}.status === 'running'`), errD);
await hook('nocancel=0&reset=1');
await hook('deployable=1&slow=1500&sync=700');
// a parse without a cancel request: marked cancelled on the page only
const NOCANCEL = SRC_PATCH();
function SRC_PATCH() {
  return `(async () => {
    const src = SRC.replace('cancel: { method', 'cancelOff: { method');
    const r = await BuildBox.load(KEY, src);
    return r.ok;
  })()`;
}
check('build.js without cancel loads', await ev(NOCANCEL));
await hook('slow=6000');
const idE = await ev(SUBMIT());
await until(`(${jobOf(idE)} || {}).status === 'running'`, 8000);
check('the job has no cancel request', await ev(`!${jobOf(idE)}.cancel`));
await ev(`R.cancel(${jobOf(idE)})`);
check('without one: cancelled at once on the page, toast says so', await ev(`${jobOf(idE)}.status === 'cancelled'`) && await ev(`document.body.innerText.includes('这个插件不支持取消：任务会在机器上做完')`));
check('build.js restored', await ev(LOADBUILD));
await hook('reset=1');
await hook('deployable=1&slow=1500&sync=700');

// ---------- errors ----------
await hook('fail=1&slow=1800');
const idF = await ev(SUBMIT());
check('a job the service fails: status error with its text', await waitStatus(idF, 'error') && /合成失败：mock/.test(await ev(`${jobOf(idF)}.error`)), await ev(`${jobOf(idF)}.error`));
await hook('fail=submit');
const idG = await ev(SUBMIT());
check('the service refuses at submit (500 JSON): parse\'s cg.error is the job\'s error', (await ev(`${jobOf(idG)}.status`)) === 'error' && /语音服务出错了/.test(await ev(`${jobOf(idG)}.error`)), await ev(`JSON.stringify(${jobOf(idG)})`));
// bugs of build.js: thrown, no job
const BAD = (req) => `(async () => { const n = R.jobs.length; try { await R.submit({ request: ${req} }, { mode: 'speak', values: {} }); return 'no error'; } catch (e) { return e.kind + '|' + e.message + '|' + (R.jobs.length - n); } })()`;
const e1 = await ev(BAD(`{ method: 'POST', path: '/../../api/me', json: {} }`));
check('a path outside the plugin\'s address is a bug of build.js, no job', /^bug\|「语音合成」的 build.js 出错：path/.test(e1) && e1.endsWith('|0'), e1);
const e2 = await ev(BAD(`{ method: 'POST', path: 'jobs', json: {} }`));
check('a path without a leading slash is a bug', /^bug\|/.test(e2), e2);
const e3 = await ev(BAD(`{ method: 'PATCH', path: '/jobs' }`));
check('a method outside GET POST PUT DELETE is a bug', /^bug\|.*method/.test(e3), e3);
const e4 = await ev(BAD(`{ method: 'POST', path: '/jobs', json: {}, headers: { Cookie: 'x' } }`));
check('a header other than Accept and X-... is a bug', /^bug\|.*Cookie/.test(e4), e4);
const e5 = await ev(`R.submit({}, { mode: 'speak', values: {} }).then(() => 'no error', (e) => e.kind + '|' + e.message)`);
check('a build result without request is a bug', /^bug\|.*request/.test(e5), e5);
// a build.js without parse
await ev(`(async () => (await BuildBox.load(KEY, SRC.replace('function parse(', 'function parse_off('))).ok)()`);
const e6 = await ev(`(async () => { const jc = R.jobCtx('speak', 0, 1); const values = ${VALUES()}; const built = await BuildBox.call(KEY, 'build', [{ mode: 'speak', values }, { plugin: 'tts', page: PG.spec, settings: {}, job: jc, lists: {}, dry: false }]); try { await R.submit(built, { ...jc, mode: 'speak', values }); return 'no error'; } catch (e) { return e.kind + '|' + e.message; } })()`);
check('a build.js without parse: 「…的 build.js 没有 parse()：runner: http 要用它读服务的回复」', /没有 parse\(\)：runner: http 要用它读服务的回复/.test(e6), e6);
await ev(LOADBUILD);
// the proxy's 503: the service is not ready
await hook('deployable=0');
const e7 = await ev(`(async () => { const jc = R.jobCtx('speak', 0, 1); const values = ${VALUES()}; const built = await BuildBox.call(KEY, 'build', [{ mode: 'speak', values }, { plugin: 'tts', page: PG.spec, settings: {}, job: jc, lists: {}, dry: false }]); try { await R.submit(built, { ...jc, mode: 'speak', values }); return 'no error'; } catch (e) { return e.message; } })()`);
check('the proxy\'s 503 JSON is the submit\'s error text', /语音合成服务还没有就绪|没有就绪|不可用|没在运行/.test(e7) && e7 !== 'no error', e7);
await hook('deployable=1&slow=1500&sync=700');

// ---------- the service forgets its jobs ----------
await hook('slow=5000');
const idH = await ev(SUBMIT());
await until(`(${jobOf(idH)} || {}).status === 'running'`, 8000);
await hook('restart=1');
check('a poll answering 404: the job is lost, with the text', await waitStatus(idH, 'lost', 15000) && (await ev(`${jobOf(idH)}.error`)) === '任务找不到了（服务可能重启过）', await ev(`${jobOf(idH)}.error`));
await hook('reset=1');
await hook('deployable=1&slow=1500&sync=700');

// ---------- network errors while polling ----------
await ev(`(() => {
  window.__fails = 0;
  const f = window.fetch;
  window.__realFetch = f;
  window.fetch = function (u, o) {
    if (window.__fails > 0 && String(u).includes('/tts/jobs/') && (!o || !o.method || o.method === 'GET')) { window.__fails -= 1; window.__failed = (window.__failed || 0) + 1; return Promise.reject(new TypeError('Failed to fetch')); }
    return f.apply(this, arguments);
  };
})()`);
await hook('slow=1800');
const idI = await ev(`(async () => { window.__fails = 0; const id = await ${SUBMIT()}; window.__fails = 2; return id; })()`);
check('polls that fail on the network are tried again; the job still finishes', await waitStatus(idI, 'done', 25000) && (await ev(`window.__failed`)) >= 2, await ev(`window.__failed + ' ' + ${jobOf(idI)}.status`));
await ev(`window.fetch = window.__realFetch`);

// ---------- a form request with a file input ----------
await ev(`(() => {
  window.__cap = null;
  const f = window.__realFetch || window.fetch;
  window.fetch = function (u, o) {
    if (String(u).endsWith('/tts/jobs') && o && o.method === 'POST') {
      const fd = o.body; const ent = [];
      if (fd instanceof FormData) fd.forEach((v, k) => ent.push([k, typeof v === 'string' ? v : 'FILE ' + v.name + ' ' + v.size]));
      window.__cap = { ent, ct: (o.headers || {})['Content-Type'] || '', h: o.headers };
      return Promise.resolve(new Response(JSON.stringify({ status: 'done', files: ['gen/new/form_test.wav'] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return f.apply(this, arguments);
  };
})()`);
const idJ = await ev(`(async () => {
  const jc = R.jobCtx('speak', 0, 1);
  const values = ${VALUES()};
  const r = await R.submit({ request: { method: 'POST', path: '/jobs', headers: { 'X-Test': '1', Accept: 'application/json' }, form: { text: 'hi', n: 3, flag: true, nothing: null, voice: { input: 'voice', index: 0 } } } }, { ...jc, mode: 'speak', values });
  return r.job.id;
})()`);
const cap = await ev(`JSON.stringify(window.__cap)`);
const capo = JSON.parse(cap);
check('form: text, numbers, booleans as fields; null left out; {input, index} is the file\'s bytes (name 小明.wav)', capo && capo.ent.some((e) => e[0] === 'text' && e[1] === 'hi') && capo.ent.some((e) => e[0] === 'n' && e[1] === '3') && capo.ent.some((e) => e[0] === 'flag' && e[1] === 'true') && !capo.ent.some((e) => e[0] === 'nothing') && capo.ent.some((e) => e[0] === 'voice' && /^FILE 小明\.wav [1-9]\d+$/.test(e[1])), cap);
check('form: no Content-Type set by hand (multipart boundary), X- and Accept headers kept', capo && capo.ct === '' && capo.h['X-Test'] === '1' && capo.h.Accept === 'application/json', cap);
check('a done answer on submit: the job is done with its file at once', (await ev(`${jobOf(idJ)}.status`)) === 'done' && (await ev(`${jobOf(idJ)}.files[0].filename`)) === 'form_test.wav');
await ev(`window.fetch = window.__realFetch`);

// ---------- recover after a reload ----------
await hook('slow=3500&sync=900');
const idK = await ev(SUBMIT());
await until(`(${jobOf(idK)} || {}).status === 'running'`, 8000);
await ev(`R.saveJobs()`);
await send('Page.navigate', { url: `${MOCK}/` });
await sleep(1500);
await ev(SETUP);
const reloaded = JSON.parse(await ev(`JSON.stringify(R.jobs.find((j) => j.id === ${JSON.stringify(idK)}) || null)`));
check('after the reload the job is in sessionStorage, open, with its poll and cancel', reloaded && ['queued', 'running'].includes(reloaded.status) && reloaded.poll && reloaded.cancel, JSON.stringify(reloaded));
await ev(`R.connect()`);
check('connect() polls the open jobs again (the build box is empty: build.js is loaded by the runner): the job finishes', await waitStatus(idK, 'done', 20000), await ev(`JSON.stringify(R.jobs.find((j) => j.id === ${JSON.stringify(idK)}))`));
check('the files came with it', (await ev(`${jobOf(idK)}.files.length`)) === 1);
// recover() with a job that ended while the page was away
await hook('slow=1200&sync=900');
await ev(LOADBUILD);
const idL = await ev(SUBMIT());
await ev(`R.saveJobs()`);
await send('Page.navigate', { url: `${MOCK}/` });
await sleep(4500); // the job is over by now
await ev(SETUP);
await ev(`R.recover()`);
check('recover(): a job that ended meanwhile is done', await waitStatus(idL, 'done', 10000));
// a job whose service is not ready is not polled; close() stops polling
await ev(LOADBUILD);
await hook('slow=4000&sync=900');
const idM = await ev(SUBMIT());
await until(`(${jobOf(idM)} || {}).status === 'running'`, 8000);
await ev(`R.close()`);
const frozen = await ev(`(async () => { const v = ${jobOf(idM)}.value; await new Promise((r) => setTimeout(r, 1500)); return ${jobOf(idM)}.value === v && ${jobOf(idM)}.status === 'running'; })()`);
check('close() stops the polling', frozen);
await ev(`R.connect()`);
check('connect() starts it again', await waitStatus(idM, 'done', 15000));

// ---------- prepareFile, removeJob, clearJobs ----------
check('prepareFile: uploads/<rel> and a name are the name under uploads/', (await ev(`Promise.all([R.prepareFile({ lib: 'uploads/小明.wav' }), R.prepareFile({ name: 'a.wav' }), R.prepareFile('b.wav')])`)).join('|') === '小明.wav|a.wav|b.wav');
check('prepareFile: a file the panel does not have is refused', /素材库/.test(await ev(`R.prepareFile({ file: new File([new Uint8Array(4)], 'x.wav') }).then(() => '', (e) => e.message)`)));
await ev(`R.clearJobs()`);
check('clearJobs keeps open jobs only', await ev(`R.machineJobs().every((j) => j.status === 'queued' || j.status === 'running')`));
check('no console errors in the page', b.errors.length === 0, b.errors.join(' | '));

const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${failed.length}/${results.length})` : `ALL PASS (${results.length})`);
b.close();
process.exit(failed.length ? 1 : 0);
