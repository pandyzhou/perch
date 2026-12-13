// The comfyui runner (static/runners.js) against the mock's ComfyUI emulation, in headless Chrome.
// usage (fresh mock): bash run_check.sh runtest/run.mjs <out-dir>
// Since T6 the panel loads runners.js itself and runs a generated MOSS page with its own runner on the same plugin
// (its jobs key, its client id): this test keeps the generator from making pages in its tab (create-pane-page is not
// found), so only the harness's fake pages use the plugin; it does not load runners.js a second time; the harness
// hears library events through pageOnLibrary (app.js's hook since T6); the mock now answers an upload with the
// multipart's file name (§10.1.6), not a fixed cg_uploaded.png.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { browser, sleep } from '../cdplib.mjs';

const [out = 'out/runtest'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const BASE = '/p/default/grab-1765341021/moss-image';
const HARNESS = readFileSync(new URL('./harness.js', import.meta.url), 'utf8');
const PROMPT = readFileSync(new URL('./test_prompt.json', import.meta.url), 'utf8');
const J = (x) => JSON.stringify(x);
const hook = (qs) => fetch(`${MOCK}/mock/comfy?${qs}`).then((r) => r.json());
const sockets = async () => ((await hook('state=1')).instances.find((i) => i.key === 'default/grab-1765341021/moss-image') || { sockets: 0 }).sockets;
await fetch(`${MOCK}/mock/pending?n=0`);
await hook('reset=1&slow=40');

const results = [];
const check = (name, ok, detail = '') => {
  results.push([ok ? 'PASS' : 'FAIL', name, ok ? '' : (typeof detail === 'string' ? detail : J(detail)).slice(0, 900)]);
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `-- ${(typeof detail === 'string' ? detail : J(detail)).slice(0, 900)}`);
};

const b = await browser(9451, { width: 1200, height: 900 });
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
// one client id for the whole run (kept across reloads, like a tab's); the legacy page stays on another tab
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); if (!sessionStorage.getItem('cg-page-client')) sessionStorage.setItem('cg-page-client', 'cgruntest${Date.now().toString(36)}'); } catch (e) {}
  // no generated pages in this tab: the harness's fake pages are the only users of moss-image's runner state
  { const gid = Document.prototype.getElementById; Document.prototype.getElementById = function (id) { return id === 'create-pane-page' ? null : gid.call(this, id); }; }` });
const open = async (reload) => {
  if (reload) await send('Page.reload', {}); else await send('Page.navigate', { url: `${MOCK}/#webhook` });
  await sleep(300);
  const up = await until(`typeof state !== 'undefined' && !!state.machines && !!state.plugins && typeof pluginById === 'function' && !!pluginById('moss-image') && typeof libFile === 'function'`, 30000, 200);
  if (!up) throw new Error('the panel did not come up');
  // the panel loads runners.js itself since T6
  await ev(`typeof PageRunners === 'object' || new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/runners.js?t=${Date.now()}'; s.onload = () => res(true); s.onerror = () => rej(new Error('runners.js')); document.head.appendChild(s); })`);
  await ev(`window.T_PROMPT = ${PROMPT}; true`);
  await ev(HARNESS);
};
const job = (id, h = 'H') => ev(`T.copy(T.job(${h}, ${J(id)}))`);
const reqs = (re) => ev(`T.reqs.filter((r) => ${re}.test(r.url)).map((r) => ({ url: r.url, method: r.method, body: r.body, form: r.form, status: r.status, hooked: !!r.hooked }))`);
const toastText = () => ev(`document.getElementById('toast').textContent`);

try {
  await open(false);
  check('the panel runs runners.js; no generated page in this tab (no runner of its own)', await ev(`typeof PageRunners === 'object' && typeof PageRunners.comfyui === 'function' && typeof PAGES === 'undefined'`));
  await ev(`(window.H = T.make(), true)`);
  check('page.ready() from the panel state: the mock\'s moss-image instance is ready and connected', await ev('H.page.ready()'));

  // ======================= lists =======================
  const L = await ev(`H.r.lists(undefined, { maxAge: 60000 })`);
  check('lists: the machine\'s folders and KSampler options', L.loras.length === 3 && J(L.unets) === J(['moss_image_sft_bf16.safetensors', 'moss_image_sft_int8_convrot.safetensors']) && L.clips.length === 1 && L.vaes.length === 2 && L.samplers.includes('er_sde') && L.schedulers.includes('beta'), L);
  check('lists: LoadMoGeModel with no file is a known empty list; {setting, folder} from the plugin\'s extra models', J(L.moge) === '[]' && J(L.extra) === J(['style21-lokr-f8-step18500-comfy.safetensors']), [L.moge, L.extra]);
  const lr = await reqs('/\\/api\\/(models|object_info)\\//');
  check('lists: 4 folders + 2 nodes, through the proxy', lr.length === 6 && lr.every((r) => r.url.startsWith(`${BASE}/api/`)), lr.map((r) => r.url));
  await ev(`H.r.lists(undefined, { maxAge: 60000 })`);
  check('lists: within 60 s from the cache', (await reqs('/\\/api\\/(models|object_info)\\//')).length === 6);
  const L2 = await ev(`H.r.lists({ a: { models: 'loras' }, nope: { models: 'nope' }, nonode: { enum: 'Nope.x' } })`);
  check('lists: requests that fail (404) are unknown, the others known', L2.a.length === 3 && L2.nope === null && L2.nonode === null, L2);
  await ev(`(T.hooks.push((u) => (u.includes('/api/models/loras') ? Promise.reject(new TypeError('Failed to fetch')) : null)), true)`);
  const L3 = await ev(`H.r.lists(undefined, { maxAge: 0 })`);
  await ev(`(T.hooks.length = 0, true)`);
  check('lists: a failed request leaves that list unknown (null), not empty (§1.26 item 2)', L3.loras === null && (await ev(`H.r.list('loras')`)) === null && L3.unets.length === 2, L3);
  const Lv = await ev(`T.make({ plugin: 'voice-lab' }).r.lists({ x: { models: 'loras' } }).then(() => 'resolved', (e) => e.message)`);
  check('lists: every machine list failed (the proxy\'s 503) → 「读不到机器上的模型列表」', Lv === '读不到机器上的模型列表', Lv);
  await ev(`(T.pages.pop(), H.r.lists(undefined, { maxAge: 0 }))`);

  // ======================= submit, progress, previews, outputs =======================
  await ev(`(H.r.connect(), true)`);
  check('connect: one socket to the machine\'s ComfyUI, through /p/…/ws?clientId=', !!(await until(`(async () => true)()`, 100)) && (await (async () => { for (let i = 0; i < 30; i += 1) { if (await sockets() === 1) return true; await sleep(100); } return false; })()));
  await hook('slow=60');
  const text1 = `窗台上的橘猫，傍晚的阳光 ${Date.now()}`;
  const id1 = await ev(`T.submit(H, ${J(text1)})`);
  const posted = (await reqs('/\\/api\\/prompt$/')).pop();
  const body1 = JSON.parse(posted.body);
  const cid = await ev(`sessionStorage.getItem('cg-page-client')`);
  check('submit: POST /api/prompt with this tab\'s client id, the params (plugin added) and live previews', posted.url === `${BASE}/api/prompt` && body1.client_id === cid && body1.extra_data.preview_method === 'latent2rgb' && body1.extra_data.extra_pnginfo.colab_grabber.plugin === 'moss-image' && body1.extra_data.extra_pnginfo.colab_grabber.prompt === text1 && body1.extra_data.extra_pnginfo.colab_grabber.v === 1, body1.extra_data);
  const j0 = await job(id1);
  check('submit: the job is recorded first in the list and saved for this tab', !!j0 && (await ev(`H.r.jobs[0].id`)) === id1 && JSON.parse(await ev(`sessionStorage.getItem('cg-page:moss-image:jobs')`))[0].id === id1 && j0.labels['9'] === '采样' && j0.labels['5'] === 'PreviewAny', j0);
  const running = await until(`(() => { const j = T.job(H, ${J(id1)}); return j.status === 'running' && j.max === 25 && j.value >= 2; })()`, 15000, 50);
  check('progress: running, the sampler step and its value/max', !!running, await job(id1));
  const done1 = await until(`T.job(H, ${J(id1)}).status === 'done'`, 20000, 100);
  const j1 = await job(id1);
  const st1 = await ev(`T.copy({ ...H.st, preview: H.st.preview })`);
  check('progress: the executing labels (build\'s, then progress.stages, then the node type)', ['扩写提示词', '采样', '解码图片', '保存'].every((s) => st1.stages.includes(s)), st1.stages);
  check('previews: binary frames became blob URLs of the running job and decode', st1.previews >= 3 && st1.decoded >= 1, [st1.previews, st1.decoded]);
  check('done: one file in gen/new and the PreviewAny text in texts.enhanced', !!done1 && j1.files.length === 1 && j1.files[0].subfolder === 'gen/new' && j1.files[0].kind === 'image' && j1.files[0].filename.startsWith(`t2i_${body1.prompt['11'].inputs.filename_prefix.split('_').pop()}`) && /^Anime-style/.test(j1.texts.enhanced || ''), j1);
  const log1 = await ev(`H.log.filter((x) => x[1] === ${J(id1)} || x[0] === 'queue')`);
  const fin = log1.findIndex((x) => x[0] === 'finished');
  check('done: the preview is dropped, jobFinished then jobChanged(job, true); one finish only', !st1.preview && fin > 0 && J(log1[fin - 1]) === J(['preview', id1, null]) && J(log1[fin + 1]) === J(['changed', id1, true, 'done']) && log1.filter((x) => x[0] === 'finished').length === 1, log1.slice(-6));
  check('progress: status messages reported the queue count', st1.queues.includes(1) && st1.queues[st1.queues.length - 1] === 0, st1.queues);
  check('progress: rows updated on progress only (full redraws are for status changes)', log1.filter((x) => x[0] === 'changed' && x[2] === false).length >= 10 && log1.filter((x) => x[0] === 'changed' && x[2] === true).length <= 8, log1.filter((x) => x[0] === 'changed').length);

  // ======================= pending: the file reaches the panel; the verdict =======================
  const w0 = await ev(`T.copy(H.r.waiting())`);
  check('waiting: right after the job, the file waits, shown from the machine', w0.length === 1 && w0[0].path === `gen/new/${j1.files[0].filename}` && !w0[0].stored && w0[0].src.startsWith(`${BASE}/api/view?filename=`) && w0[0].thumb === w0[0].src && w0[0].meta.prompt === text1, w0);
  check('waiting: the stage got the new file (jobFinished)', (await ev(`H.st.sel`)) === w0[0].path);
  const stored = await until(`(() => { const w = H.r.waiting(); return w.length === 1 && w[0].stored && H.r.waitingLoaded(); })()`, 9000, 100);
  const w1 = await ev(`T.copy(H.r.waiting())`);
  check('waiting: the library event → the panel\'s list read 1.2 s later; the file is there (seen), its address unchanged', !!stored && w1[0].src === w0[0].src && w1[0].thumb.startsWith('/api/library/thumb?path=generated%2Fmoss-image%2Fgen%2Fnew%2F') && /&v=\d+$/.test(w1[0].thumb) && (await job(id1)).files[0].seen === true && (await ev('T.libEvents')) >= 1, w1);
  const imgOk = await ev(`Promise.all([H.r.waiting()[0].src, H.r.waiting()[0].thumb].map((u) => fetch(u).then((r) => r.status)))`);
  check('waiting: both addresses load', J(imgOk) === J([200, 200]), imgOk);
  await ev(`H.r.decide(H.r.waiting(), true)`);
  const kept1 = await job(id1);
  check('decide: kept → the job file has the verdict and its 素材库 path; toast; the stage goes back to the running job', kept1.files[0].verdict === 'keep' && kept1.files[0].kept === `generated/moss-image/gen/${j1.files[0].filename}` && (await toastText()) === '已放入素材库' && (await ev('H.st.sel')) === null && (await ev('H.r.waiting().length')) === 0, [kept1.files[0], await toastText()]);
  const lib = await fetch(`${MOCK}/api/library?section=generated&plugin=moss-image&limit=200`).then((r) => r.json());
  check('decide: the panel moved it into the 素材库', lib.items.some((it) => it.path === kept1.files[0].kept));
  const keptUrls = await ev(`[H.r.fileUrl(T.job(H, ${J(id1)}).files[0]), H.r.url.keptThumb(T.job(H, ${J(id1)}).files[0]), H.r.fileUrl(T.job(H, ${J(id1)}).files[0], 'view')]`);
  const keptLoads = await ev(`Promise.all(${J(keptUrls)}.map((u) => fetch(u).then((r) => r.status)))`);
  check('fileUrl / url.keptThumb: a kept file comes from the 素材库 (file, thumb, view)', keptUrls[0].startsWith('/api/library/file?path=generated%2Fmoss-image%2Fgen%2F') && keptUrls[2].endsWith('&size=view') && J(keptLoads) === J([200, 200, 200]), [keptUrls, keptLoads]);

  // a verdict before the file reaches the panel
  const id2 = await ev(`T.submit(H, ${J(`海边灯塔 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(id2)}).status === 'done'`, 20000, 50);
  await ev(`H.r.decide(H.r.waiting(), true)`);
  check('decide before arrival: 「已确认，图片传回面板后就出现在素材库里」', (await toastText()) === '已确认，图片传回面板后就出现在素材库里', await toastText());
  await sleep(3500);
  check('decide before arrival: this tab does not show it again once it arrives', (await ev(`H.r.waiting().length`)) === 0 && (await ev(`T.job(H, ${J(id2)}).files[0].verdict`)) === 'keep');
  // discard, and keep all
  const id3 = await ev(`T.submit(H, ${J(`厚涂油画风格 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(id3)}).status === 'done'`, 20000, 50);
  await until(`H.r.waiting().some((w) => w.stored)`, 9000, 100);
  const name3 = await ev(`H.r.waiting().find((w) => w.job && w.job.id === ${J(id3)}).name`);
  await ev(`H.r.decide(H.r.waiting().filter((w) => w.job && w.job.id === ${J(id3)}), false)`);
  const pendAfter = await fetch(`${MOCK}/api/library/pending?plugin=moss-image`).then((r) => r.json());
  check('decide: discarded → 「已丢弃」, gone from the panel\'s list', (await toastText()) === '已丢弃' && !pendAfter.items.some((it) => it.name === name3) && (await ev(`T.job(H, ${J(id3)}).files[0].verdict`)) === 'discard', [await toastText(), pendAfter.items.map((x) => x.name)]);
  const id4 = await ev(`T.submit(H, ${J(`樱花树下看书的女孩 ${Date.now()}`)})`);
  const id5 = await ev(`T.submit(H, ${J(`雨夜的东京街头 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(id5)}).status === 'done' && T.job(H, ${J(id4)}).status === 'done'`, 30000, 50);
  await until(`H.r.waiting().filter((w) => w.stored).length === 2`, 9000, 100);
  const order = await ev(`H.r.waiting().map((w) => w.job.id)`);
  check('waiting: oldest first', J(order) === J([id4, id5]), order);
  await ev(`H.r.decide(H.r.waiting(), true)`);
  check('decide: two at once → 「2 张已放入素材库」', (await toastText()) === '2 张已放入素材库', await toastText());
  // decided elsewhere (another tab): the seen file vanishes from the panel's list
  const id6 = await ev(`T.submit(H, ${J(`一只橘猫 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(id6)}).status === 'done'`, 20000, 50);
  await until(`H.r.waiting().some((w) => w.stored) && T.job(H, ${J(id6)}).files[0].seen === true`, 9000, 100);
  const name6 = (await job(id6)).files[0].filename;
  await fetch(`${MOCK}/api/library/pending`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: J({ plugin: 'moss-image', names: [name6], keep: false }) });
  const else6 = await until(`T.job(H, ${J(id6)}).files[0].verdict === 'elsewhere' && H.r.waiting().length === 0`, 6000, 100);
  check('loadPending: a seen file that left the panel\'s list was decided elsewhere (「已处理」)', !!else6, (await job(id6)).files[0]);
  // the file never reaches the panel and the machine cannot show it any more
  await hook('nopanel=1');
  const id7 = await ev(`T.submit(H, ${J(`极简主义海报 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(id7)}).status === 'done'`, 20000, 50);
  await sleep(2000);
  const w7 = await ev(`T.copy(H.r.waiting())`);
  await ev(`(H.r.stageError(H.r.waiting()[0].path), true)`);
  check('stageError: a file only the machine had → gone; it leaves the waiting list', w7.length === 1 && !w7[0].stored && (await ev(`T.job(H, ${J(id7)}).files[0].gone === true && H.r.waiting().length === 0`)), w7);
  await hook('nopanel=0');

  // ======================= preview off, the queue, cancel, interrupt =======================
  const pv0 = await ev('H.st.previews');
  const id8 = await ev(`T.submit(H, ${J(`不要预览 ${Date.now()}`)}, { preview: false })`);
  await until(`T.job(H, ${J(id8)}).status === 'done'`, 20000, 50);
  check('preview off: preview_method none, no frames', JSON.parse((await reqs('/\\/api\\/prompt$/')).pop().body).extra_data.preview_method === 'none' && (await ev('H.st.previews')) === pv0);
  await hook('slow=150');
  const a = await ev(`T.submit(H, ${J(`取消测试 A ${Date.now()}`)})`);
  const bq = await ev(`T.submit(H, ${J(`取消测试 B ${Date.now()}`)})`);
  const both = await until(`T.job(H, ${J(a)}).status === 'running' && T.job(H, ${J(bq)}).status === 'queued'`, 8000, 50);
  check('queue: the first runs, the second waits; the count says 2', !!both && (await ev('H.st.queues')).includes(2), await ev('H.st.queues'));
  await ev(`H.r.cancel(T.job(H, ${J(bq)}))`);
  const q1 = await fetch(`${MOCK}${BASE}/api/queue`).then((r) => r.json());
  check('cancel a queued job: POST /queue {delete}; cancelled at once', (await ev(`T.job(H, ${J(bq)}).status`)) === 'cancelled' && !q1.queue_pending.some((x) => x[1] === bq) && (await reqs('/\\/api\\/queue$/')).some((r) => r.method === 'POST' && JSON.parse(r.body).delete[0] === bq), q1);
  await until(`T.job(H, ${J(a)}).value >= 2`, 8000, 50);
  await ev(`H.r.cancel(T.job(H, ${J(a)}))`);
  const intr = await until(`T.job(H, ${J(a)}).status === 'cancelled'`, 6000, 50);
  check('interrupt a running job: POST /interrupt {prompt_id}, then execution_interrupted → cancelled; preview dropped', !!intr && (await reqs('/\\/api\\/interrupt$/')).some((r) => JSON.parse(r.body).prompt_id === a) && (await ev('H.st.preview')) === null, await job(a));
  await sleep(1000);
  check('interrupt: the job stays cancelled', (await ev(`T.job(H, ${J(a)}).status`)) === 'cancelled');

  // ======================= failures =======================
  await hook('slow=40&fail=1');
  const f1 = await ev(`T.submit(H, ${J(`会失败的任务 ${Date.now()}`)})`);
  const failed = await until(`T.job(H, ${J(f1)}).status === 'error'`, 15000, 50);
  check('a failing prompt: execution_error → 「KSampler：…」', !!failed && (await ev(`T.job(H, ${J(f1)}).error`)) === 'KSampler：CUDA out of memory (mock)', await job(f1));
  await sleep(800);
  check('a failing prompt stays failed', (await ev(`T.job(H, ${J(f1)}).status`)) === 'error');
  const v = await ev(`(async () => { const h = T.make({ plugin: 'voice-lab' }); T.pages.pop(); try { await T.submit(h, 'x'); return 'no error'; } catch (e) { return e.message; } })()`);
  check('the proxy\'s refusal text shows through (503)', v === '这台机器上还没有部署「voice-lab」：在「创作」页的「插件」里部署', v);
  const bugMsg = await ev(`H.r.submit({ prompt: { 1: { class_type: 'A', inputs: {} } }, outputs: { enhanced: '9' } }, { ...H.r.jobCtx('t2i', 0, 1), mode: 't2i', values: {} }).then(() => 'no error', (e) => e.message)`);
  check('a bad build result is a bug of build.js', bugMsg === '「MOSS 生图」的 build.js 出错：outputs.enhanced 指向的「9」不是工作流里的节点', bugMsg);

  // ======================= recover after a reload =======================
  await hook('slow=150');
  const r1 = await ev(`T.submit(H, ${J(`重新加载时还在跑 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(r1)}).status === 'running' && T.job(H, ${J(r1)}).value >= 2`, 10000, 50);
  await open(true);
  await ev(`(window.H = T.make(), true)`);
  check('reload: the jobs come back from sessionStorage', (await ev(`!!T.job(H, ${J(r1)}) && H.r.jobs.length >= 10`)));
  await ev(`(H.r.connect(), true)`);
  const rec1 = await until(`(() => { const j = T.job(H, ${J(r1)}); return j.status === 'running' && H.log.some((x) => x[0] === 'changed' && x[1] === null); })()`, 8000, 50);
  check('reload: on open, /queue says it still runs', !!rec1, await job(r1));
  const rd1 = await until(`T.job(H, ${J(r1)}).status === 'done'`, 20000, 100);
  const jr1 = await job(r1);
  const prog1 = await ev(`H.log.filter((x) => x[0] === 'changed' && x[1] === ${J(r1)} && x[2] === false).length`);
  check('reload: its progress goes on over the new socket (same client id) and it finishes with its file', !!rd1 && jr1.files.length === 1 && prog1 >= 5, { status: jr1.status, files: jr1.files, prog1 });
  check('reload: the text that came before the reload was saved (pagehide/beforeunload flush)', /^Anime-style/.test(jr1.texts.enhanced || ''), jr1.texts);
  // finished while the page was away
  await hook('slow=40');
  const r2 = await ev(`T.submit(H, ${J(`页面不在时完成 ${Date.now()}`)})`);
  await open(true);
  await sleep(3500);
  await ev(`(window.H = T.make(), H.r.connect(), true)`);
  const rd2 = await until(`T.job(H, ${J(r2)}).status === 'done'`, 8000, 50);
  const jr2 = await job(r2);
  const hist2 = (await reqs('/\\/api\\/history\\//')).map((r) => r.url);
  check('recover: finished meanwhile → /history gives done, its file and text', !!rd2 && jr2.files.length === 1 && /^Anime-style/.test(jr2.texts.enhanced || '') && hist2.some((u) => u.endsWith(`/history/${r2}`)), [jr2, hist2]);
  // interrupted while the page was away (status_str error + execution_interrupted)
  await hook('slow=150');
  const r3 = await ev(`T.submit(H, ${J(`页面不在时被中断 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(r3)}).status === 'running'`, 8000, 50);
  await open(true);
  await fetch(`${MOCK}${BASE}/api/interrupt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: J({ prompt_id: r3 }) });
  await sleep(800);
  const h3 = await fetch(`${MOCK}${BASE}/api/history/${r3}`).then((r) => r.json());
  await ev(`(window.H = T.make(), H.r.connect(), true)`);
  const rd3 = await until(`T.job(H, ${J(r3)}).status !== 'running'`, 8000, 50);
  check('recover: interrupted meanwhile → 已取消 (cancelled), not 失败', !!rd3 && (await ev(`T.job(H, ${J(r3)}).status`)) === 'cancelled' && h3[r3].status.status_str === 'error', [await job(r3), h3[r3] && h3[r3].status]);
  // ComfyUI restarted meanwhile
  const r4 = await ev(`T.submit(H, ${J(`ComfyUI 重启 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(r4)}).status === 'running'`, 8000, 50);
  await open(true);
  await hook('restart=1');
  await ev(`(window.H = T.make(), H.r.connect(), true)`);
  const rd4 = await until(`T.job(H, ${J(r4)}).status === 'lost'`, 8000, 50);
  check('recover: neither queued nor in the history → lost (「找不到了」)', !!rd4, await job(r4));
  // the socket drops mid-job: back after 1 s, then recovery
  await hook('slow=100');
  const r5 = await ev(`T.submit(H, ${J(`连接中断 ${Date.now()}`)})`);
  await until(`T.job(H, ${J(r5)}).status === 'running' && T.job(H, ${J(r5)}).value >= 2`, 8000, 50);
  const t0 = Date.now();
  await hook('drop=1');
  let back = 0;
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (await sockets() === 1 && Date.now() - t0 > 300) { back = Date.now() - t0; break; } }
  check('socket dropped: back after about 1 s (backoff)', back >= 800 && back <= 2500, back);
  const rd5 = await until(`T.job(H, ${J(r5)}).status === 'done'`, 15000, 100);
  const jr5 = await job(r5);
  check('socket dropped: the job finishes with its file', !!rd5 && jr5.files.length === 1, jr5);
  await ev(`(H.r.close(), true)`);
  await sleep(1500);
  check('close(): no socket and no reconnecting', (await sockets()) === 0 && (await ev('H.st.queue')) === null, [await sockets(), await ev('H.st.queue')]);

  // ======================= files going in =======================
  const png = await ev(`(async () => { const c = document.createElement('canvas'); c.width = 8; c.height = 8; const x = c.getContext('2d'); x.fillStyle = '#c0ffee'; x.fillRect(0, 0, 8, 8); const blob = await new Promise((r) => c.toBlob(r, 'image/png')); window.PNG = new File([blob], 'mine.png', { type: 'image/png' }); return Array.from(new Uint8Array(await blob.arrayBuffer())); })()`);
  const hash = createHash('sha256').update(Buffer.from(png)).digest('hex').slice(0, 16);
  await ev('(T.reqs.length = 0, true)');
  const n1 = await ev(`H.r.prepareFile({ file: PNG, url: 'blob:x' })`);
  const up1 = await reqs('/\\/api\\/upload\\/image$/');
  check('prepareFile: a picked file → POST /upload/image as cg_<sha256 prefix>.png, type input, overwrite false; the answer\'s name', up1.length === 1 && J(up1[0].form) === J([['image', { name: `cg_${hash}.png`, size: png.length, type: 'image/png' }], ['type', 'input'], ['overwrite', 'false']]) && n1 === `cg_${hash}.png`, [up1, n1]);
  await ev('(T.reqs.length = 0, true)');
  const n2 = await ev(`H.r.prepareFile({ name: 'cg_mq1x2.png', lib: 'uploads/cg_mq1x2.png', mtime: 1 })`);
  const r2q = await ev(`T.reqs.map((r) => r.method + ' ' + r.url)`);
  check('prepareFile: a 素材库 upload the machine has → used by its name, no upload', n2 === 'cg_mq1x2.png' && J(r2q) === J([`HEAD ${BASE}/api/view?filename=cg_mq1x2.png&subfolder=&type=input`]), r2q);
  await ev(`(T.reqs.length = 0, T.hooks.push((u, o) => ((o.method === 'HEAD' && u.includes('filename=cg_ref01.png')) ? new Response(null, { status: 404 }) : null)), true)`);
  const n3 = await ev(`H.r.prepareFile({ lib: 'uploads/cg_ref01.png' })`);
  const r3q = await ev(`T.reqs.map((r) => [r.method, r.url, r.form])`);
  await ev('(T.hooks.length = 0, true)');
  check('prepareFile: a 素材库 upload the machine lacks → the panel\'s bytes uploaded under that name', r3q.length === 3 && r3q[1][1] === '/api/library/file?path=uploads%2Fcg_ref01.png' && r3q[2][2][0][1].name === 'cg_ref01.png' && n3 === 'cg_ref01.png', r3q);
  await ev('(T.reqs.length = 0, true)');
  const n4 = await ev(`H.r.prepareFile({ lib: 'generated/moss-image/gen/t2i_00012_.png' })`);
  const r4q = await ev(`T.reqs.map((r) => [r.method, r.url, r.form && r.form[0][1].name])`);
  check('prepareFile: a generated 素材库 picture → fetched, uploaded under its content name', r4q.length === 2 && r4q[0][1] === '/api/library/file?path=generated%2Fmoss-image%2Fgen%2Ft2i_00012_.png' && /^cg_[0-9a-f]{16}\.png$/.test(r4q[1][2]) && n4 === r4q[1][2], [r4q, n4]);
  const inputs = await ev(`Promise.all([H.r.url.inputThumb('cg_mq1x2.png'), H.r.url.inputView('cg_mq1x2.png')].map((u) => fetch(u).then((r) => u + ' ' + r.status)))`);
  check('url.inputThumb (the 素材库) and url.inputView (the machine) load', inputs.every((x) => x.endsWith(' 200')), inputs);

  // ======================= a lapsed login =======================
  await ev(`(T.hooks.push((u) => (u.startsWith('/p/') ? new Response(JSON.stringify({ error: '未登录' }), { status: 401 }) : null)), true)`);
  const lg = await ev(`T.submit(H, 'x').then(() => 'no error', (e) => e.message)`);
  check('a 401 from the proxy → 「登录已过期，请重新登录」 and the login view', lg === '登录已过期，请重新登录' && (await ev(`!document.getElementById('login-view').classList.contains('hidden')`)), lg);
} catch (e) {
  check('the run itself', false, e.stack || String(e));
}
const errs = b.errors.filter((x) => !/favicon|ERR_|Failed to load resource/.test(String(x)));
check('no uncaught errors in the page', !errs.length, errs);
b.close();
writeFileSync(join(out, 'results.txt'), results.map((r) => r.filter(Boolean).join('  ')).join('\n') + '\n');
const bad = results.filter((r) => r[0] === 'FAIL').length;
console.log(bad ? `\nSOME FAILED (${results.length - bad}/${results.length})` : `\nALL PASS (${results.length}/${results.length})`);
process.exit(0);
