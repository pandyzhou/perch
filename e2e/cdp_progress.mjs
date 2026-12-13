// Progress, previews, cancel, errors and recovery of the generated MOSS page (pagegen.js + runners.js), against the mock's ComfyUI emulation.
// Ported from the legacy page's check (cdp_progress.legacy.mjs): the page's state is read through PAGES.get('moss-image')
// (its runner's jobs, queue, preview) instead of GEN; elements through [data-plugin] and classes; the socket through the
// mock (/mock/comfy?state=1), since the page keeps it private.
// usage: node cdp_progress.mjs <out-dir>   (mock: MOCK_MACHINES=2 MOCK_WORK_MACHINE=1, fresh; run_check.sh does that)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const hook = (qs) => fetch(`${MOCK}/mock/comfy?${qs}`).then((r) => r.json());
const KEY = 'default/grab-1765341021/moss-image';
const comfyState = async () => (await hook('state=1')).instances.find((i) => i.key === KEY) || { sockets: 0 };
await fetch(`${MOCK}/mock/pending?n=0`);
await hook('reset=1&slow=120');
const b = await browser(9431, { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail); };
const until = async (fn, ms = 20000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(fn); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};
const untilNode = async (fn, ms = 10000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};
const P = `PAGES.get('moss-image')`;
const C = '[data-plugin=moss-image]';
const J = `${P}.runner.jobs`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); localStorage.removeItem('cg-page:moss-image:machine'); localStorage.removeItem('cg-gen-machine'); localStorage.removeItem('cg-library'); } catch (e) {}` });
const open = async () => {
  await send('Page.navigate', { url: `${MOCK}/#create/moss-image` });
  await until(`!!document.querySelector('.tabs button') && typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${P}.ready() && !!${P}.lists`, 30000, 250);
  await sleep(500);
};
await open();
const base = await ev(`${P}.runner.base()`);
const comfy = (p) => fetch(`${MOCK}${base}${p}`).then((r) => r.json());
const submit = async (prompt) => {
  await ev(`(() => { const t = document.querySelector('${C} textarea[data-input=prompt]'); t.value = ${JSON.stringify(prompt)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('${C} .gen-submit button').click(); return true; })()`);
  await until(`${J}.length > 0 && ${J}[0].status !== undefined && ${JSON.stringify(prompt)} === ${J}[0].meta.prompt`, 8000, 50);
  return ev(`${J}[0].id`);
};
const row = (id) => `document.querySelector('${C} .gen-jobs .gen-job[data-id="${id}"]')`;
const status = (id) => ev(`((${row(id)} || {}).querySelector('.gen-job-status') || {}).textContent || ''`);
const stageImg = `document.querySelector('${C} .gen-stage img')`;

// ---------- a job: progress in the list and on the stage, a preview, then the result ----------
const id1 = await submit('雨夜的东京街头，少女回头看，霓虹灯倒映在积水里');
check('submit: a job appears in the list', !!id1 && !!(await ev(`!!${row(id1)}`)), String(id1));
const client = await ev(`sessionStorage.getItem('cg-page-client')`);
const ws1 = await untilNode(async () => (await comfyState()).sockets === 1, 5000, 50);
const opened = (await hook('state=1')).log.some((l) => l === `ws open ${KEY} ${client}`);
check('the WebSocket to the machine is open (clientId in the URL)', ws1 && opened, JSON.stringify([client, (await hook('state=1')).log.slice(-3)]));
const prog = await until(`(() => { const j = ${J}[0]; return j.status === 'running' && j.max > 0 && j.value >= 2 && (${row(id1)}.querySelector('.meter .fill').style.width !== '0%'); })()`, 15000, 50);
const t1 = await status(id1);
check('list row: running with the sampler step and a filled meter', prog && /\d+\/25/.test(t1), t1);
const stageLabel = await ev(`({ label: document.querySelector('${C} .gen-stage-status span').textContent, fill: document.querySelector('${C} .gen-stage-bar .fill').style.width, bar: !document.querySelector('${C} .gen-stage-bar').hidden })`);
check('stage bar shows the same progress', stageLabel.bar && /\d+\/25/.test(stageLabel.label) && stageLabel.fill !== '0%', JSON.stringify(stageLabel));
const pv = await until(`(() => { const i = ${stageImg}; return !i.hidden && i.classList.contains('preview') && i.src.startsWith('blob:') && i.naturalWidth > 0; })()`, 10000, 100);
check('stage shows a live preview (binary frame decoded)', !!pv, await ev(`(() => { const i = ${stageImg}; return JSON.stringify([i.hidden, i.className, i.src.slice(0, 20), i.naturalWidth]); })()`));
await shot(join(out, 'running.png'));
const q1 = await comfy('/api/queue');
check('/api/queue lists the running prompt', q1.queue_running.length === 1 && q1.queue_running[0][1] === id1 && q1.queue_pending.length === 0, JSON.stringify(q1).slice(0, 200));
check('the status message gave the queue count', await ev(`${P}.queue() === 1 && document.querySelector('${C} [data-part=queue]').textContent.includes('1')`), String(await ev(`${P}.queue()`)));
const done1 = await until(`${J}.find((j) => j.id === ${JSON.stringify(id1)}).status === 'done'`, 30000, 100);
check('the job finishes', !!done1, await status(id1));
const j1 = await ev(`JSON.stringify(${J}.find((j) => j.id === ${JSON.stringify(id1)}))`).then(JSON.parse);
check('the result: one saved picture (gen/new), no text (the generation no longer expands the prompt)', j1.files.length === 1 && j1.files[0].subfolder === 'gen/new' && /^t2i_.*_00001_\.png$/.test(j1.files[0].filename) && !Object.keys(j1.texts || {}).length, JSON.stringify([j1.files, j1.texts]));
check('the preview is dropped when the job ends', await ev(`${P}.preview() === null`));
const h1 = await comfy(`/api/history/${id1}`);
const e1 = h1[id1];
check('/api/history/<id>: success, outputs with the image (no text), messages in order', e1 && e1.status.status_str === 'success' && e1.status.completed && e1.status.messages.map((x) => x[0]).join() === 'execution_start,execution_cached,execution_success' && Object.values(e1.outputs).some((o) => o.images && o.images[0].filename === j1.files[0].filename) && !Object.values(e1.outputs).some((o) => o.text), JSON.stringify(e1 && e1.status.messages.map((x) => x[0])));
const view = await fetch(`${MOCK}${base}/api/view?filename=${j1.files[0].filename}&subfolder=gen%2Fnew&type=output`);
check('/api/view serves the picture', view.status === 200 && view.headers.get('content-type') === 'image/png' && (await view.arrayBuffer()).byteLength > 1000);
const arrived = await until(`(() => { const i = ${stageImg}; return !i.hidden && !i.classList.contains('preview') && i.naturalWidth > 0 && !document.querySelector('${C} .gen-review').hidden && ${P}.runner.pending.items.length === 1 && !!document.querySelector('${C} .gen-jobs .gen-job.waiting'); })()`, 8000, 100);
check('after a short delay the picture reaches the panel: stage shows it (from the machine), verdict box, the row marked waiting', !!arrived, await ev(`JSON.stringify([${stageImg}.getAttribute('src'), ${P}.runner.pending.items.length])`));
const enh = await ev(`(() => { const t = document.querySelector('${C} .gen-enhanced'); return t && !t.hidden ? t.textContent : ''; })()`);
check('no 增强后的提示词 under the stage any more (扩写 happens before, in the prompt box)', enh === '', enh.slice(0, 60));
const pend = await fetch(`${MOCK}/api/library/pending?plugin=moss-image`).then((r) => r.json());
check('it is among the waiting pictures', pend.items.length === 1 && pend.items[0].name === j1.files[0].filename, JSON.stringify(pend.items.map((x) => x.name)));
await shot(join(out, 'done.png'));
const cachedEarly = await comfy('/api/history');
check('/api/history lists finished prompts', Object.keys(cachedEarly).includes(id1));

// ---------- cancel a running job, and one in the queue ----------
const id2 = await submit('一只橘猫趴在窗台上晒太阳，胶片摄影');
await until(`${J}[0].status === 'running' && ${J}[0].value >= 2`, 15000, 50);
const id3 = await submit('海边灯塔下，穿红色雨衣的小女孩牵着金毛犬散步');
check('a second job waits in the queue', (await status(id3)) === '排队中' && (await comfy('/api/queue')).queue_pending.length === 1, await status(id3));
await ev(`(${row(id3)}.querySelector('.gen-job-actions button').click(), true)`);
const c3 = await until(`${J}.find((j) => j.id === ${JSON.stringify(id3)}).status === 'cancelled'`, 5000, 50);
const q3 = await comfy('/api/queue');
check('cancelling a queued job: removed from the queue, shown as cancelled', !!c3 && q3.queue_pending.length === 0 && (await status(id3)) === '已取消', JSON.stringify(q3).slice(0, 120));
await ev(`(${row(id2)}.querySelector('.gen-job-actions button').click(), true)`);
const c2 = await until(`${J}.find((j) => j.id === ${JSON.stringify(id2)}).status === 'cancelled'`, 8000, 50);
check('cancelling the running job: execution_interrupted, shown as cancelled', !!c2 && (await status(id2)) === '已取消', await status(id2));
const e2 = (await comfy(`/api/history/${id2}`))[id2];
check('history keeps the interrupted prompt (execution_interrupted message)', e2 && e2.status.messages.some((x) => x[0] === 'execution_interrupted') && !e2.status.completed, JSON.stringify(e2 && e2.status));
const q2 = await comfy('/api/queue');
check('nothing is running or waiting afterwards; the queued one never ran', q2.queue_running.length === 0 && q2.queue_pending.length === 0 && !(await comfy(`/api/history/${id3}`))[id3], JSON.stringify(q2).slice(0, 120));
check('the preview is gone with the cancelled job', await ev(`${P}.preview() === null && document.querySelector('${C} .gen-stage-bar').hidden`));
await shot(join(out, 'cancelled.png'));

// ---------- a failing prompt ----------
await hook('fail=1');
const id4 = await submit('厚涂油画风格的森林小屋，清晨的雾');
const err4 = await until(`${J}.find((j) => j.id === ${JSON.stringify(id4)}).status === 'error'`, 15000, 50);
const t4 = await status(id4);
check('a failing prompt: the row shows the node and the error text', !!err4 && t4.startsWith('失败：') && t4.includes('KSampler') && t4.includes('CUDA out of memory (mock)'), t4);
const e4 = (await comfy(`/api/history/${id4}`))[id4];
check('history: status error with the execution_error message', e4 && e4.status.status_str === 'error' && e4.status.messages.some((x) => x[0] === 'execution_error' && x[1].exception_message.includes('CUDA')), JSON.stringify(e4 && e4.status.status_str));
await shot(join(out, 'error.png'));
const ok5 = await submit('同样的提示词之后，下一个任务不受影响');
check('the failure was for one prompt only: the next one runs', !!(await until(`${J}[0].status === 'running'`, 8000, 50)));
await ev(`(${row(ok5)}.querySelector('.gen-job-actions button').click(), true)`);
await until(`${J}[0].status === 'cancelled'`, 8000, 50);

// ---------- the socket drops: the page reconnects and the job still ends ----------
const id6 = await submit('夜晚的赛博朋克街道，雨，霓虹');
await until(`${J}[0].status === 'running' && ${J}[0].value >= 3`, 15000, 50);
await hook('drop=1');
check('a dropped socket is noticed (the mock has none for a moment)', !!(await untilNode(async () => (await comfyState()).sockets === 0, 3000, 20)));
const back = await untilNode(async () => (await comfyState()).sockets === 1, 8000, 100);
check('and reconnected with backoff', !!back);
const done6 = await until(`${J}.find((j) => j.id === ${JSON.stringify(id6)}).status === 'done'`, 30000, 100);
check('the job ends after the reconnect', !!done6, await status(id6));
check('the picture is there (progress after the reconnect or taken from the history)', (await ev(`${J}.find((j) => j.id === ${JSON.stringify(id6)}).files.length`)) === 1);

// ---------- a reload during a job ----------
await hook('slow=200');
const id7 = await submit('水彩风格的山间小路，柔和的晨光');
await until(`${J}[0].status === 'running' && ${J}[0].value >= 3`, 15000, 50);
await send('Page.reload');
await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${P}.ready()`, 30000, 250);
await sleep(300);
const rec = await ev(`(() => { const j = ${J}.find((x) => x.id === ${JSON.stringify(id7)}); return j ? j.status : null; })()`);
check('after a reload the job is still in the list, open (kept in the session)', rec === 'running' || rec === 'queued', String(rec));
check('the socket is open again', !!(await untilNode(async () => (await comfyState()).sockets === 1, 8000, 100)));
const done7 = await until(`${J}.find((j) => j.id === ${JSON.stringify(id7)}).status === 'done'`, 30000, 100);
check('the recovered job finishes (progress over the new socket)', !!done7, await status(id7));
check('with its picture', (await ev(`${J}.find((j) => j.id === ${JSON.stringify(id7)}).files.length`)) === 1);

// ---------- away while the job runs and ends ----------
await hook('slow=60');
const id8 = await submit('极简主义海报：红色圆形和蓝色三角形');
await until(`${J}[0].status === 'running'`, 15000, 50);
await send('Page.navigate', { url: 'about:blank' });
for (let i = 0; i < 100; i += 1) { if ((await comfy(`/api/history/${id8}`))[id8]) break; await sleep(100); }
await open();
const done8 = await until(`(() => { const j = ${J}.find((x) => x.id === ${JSON.stringify(id8)}); return !!j && j.status === 'done' && j.files.length === 1; })()`, 15000, 100);
check('a job that ended while the page was away: recovered from the history, with its picture', !!done8, await ev(`JSON.stringify([${J}.map((x) => x.id.slice(0, 4) + x.status), ${P}.machineKey(), sessionStorage.getItem('cg-page:moss-image:jobs') && 1])`));

// ---------- the ComfyUI restarts: a job that is gone ----------
await hook('slow=200');
const id9 = await submit('恢复测试：服务重启之后');
await until(`${J}[0].status === 'running' && ${J}[0].value >= 2`, 15000, 50);
await hook('restart=1');
const lost = await until(`${J}.find((j) => j.id === ${JSON.stringify(id9)}).status === 'lost'`, 15000, 100);
check('after a restart of ComfyUI the job is reported lost (socket back, not in queue or history)', !!lost, await status(id9));
await hook('reset=1');

const errs = b.errors.filter((e) => !/Failed to load resource|WebSocket connection/.test(e));
check('no script errors in the page', errs.length === 0, errs.slice(0, 3).join(' | '));
const fails = results.filter((r) => r[0] === 'FAIL');
console.log(fails.length ? `FAILED ${fails.length}/${results.length}` : `ALL PASS (${results.length})`);
b.close();
process.exit(0);
