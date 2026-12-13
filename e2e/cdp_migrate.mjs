// The migration of the legacy image page's browser state into the generated MOSS page (docs/page-generator.md §6.3).
// A browser holds cg-gen (all four modes: LoRAs, a custom size, a fixed seed, pictures, a retired text encoder),
// cg-gen-machine, cg-gen-jobs (a job still running on the machine under the old client id, a done one with its text and
// a waiting picture, a kept one, a failed and a cancelled one) and cg-gen-client. After the first load of the new page:
// the same values per mode, the mode, the machine, the client id, the job rows and statuses, the running job recovered
// and finished, the waiting pictures; the old keys untouched. A second load does not migrate again.
// usage: node cdp_migrate.mjs <out-dir>   (mock: fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const M = 'default/grab-1765341021';
const BASE = `/p/${M}/moss-image`;
const STYLE = 'style21-lokr-f8-step18500-comfy.safetensors';
const CLIENT = 'cgoldclient4migrate';
const hook = (qs) => fetch(`${MOCK}/mock/comfy?${qs}`).then((r) => r.json());
await hook('reset=1&slow=150');
await fetch(`${MOCK}/mock/pending?n=1`);
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 700)); };

// ---------- the legacy page's state ----------
const P = (mode, prompt, x) => ({ v: 1, mode, prompt, negative: 'nsfw, worst quality, bad anatomy, watermark, jpeg artifact', steps: 25, cfg: 2.5, seed: 11, sampler: 'er_sde', scheduler: 'simple', unet: 'moss_image_sft_bf16.safetensors', clip: 'Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors', vae: 'flux2-vae.safetensors', loras: [], slg: false, slgLayers: '22', slgEnd: 0.5, enhance: true, mp: 1, aspect: '1:1', width: 1024, height: 1024, ...x });
// a prompt the legacy page submitted a moment ago, still running on the machine for its client id
const running = await fetch(`${MOCK}${BASE}/api/prompt`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    client_id: CLIENT,
    prompt: {
      1: { class_type: 'EmptyFlux2LatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
      2: { class_type: 'KSampler', inputs: { latent_image: ['1', 0], steps: 25, seed: 5, cfg: 2.5, sampler_name: 'er_sde', scheduler: 'simple', denoise: 1 } },
      3: { class_type: 'VAEDecode', inputs: { samples: ['2', 0] } },
      4: { class_type: 'SaveImage', inputs: { images: ['3', 0], filename_prefix: 'gen/new/t2i_20261213-090000-old' } },
    },
    extra_data: { extra_pnginfo: { colab_grabber: P('t2i', '旧页面提交时还在跑的任务') }, preview_method: 'latent2rgb' },
  }),
}).then((r) => r.json());
const now = Date.now();
const OLD = {
  'cg-gen': JSON.stringify({
    mode: 'edit',
    forms: {
      t2i: { prompt: '旧页面的文生图', negative: 'old negative', aspect: 'custom', width: 1000, height: 704, mp: 1.5, seed: 4242, seedRandom: false, count: 3, steps: 30, cfg: 3.5, sampler: 'dpmpp_2m', scheduler: 'beta', slg: true, slgLayers: '7,8', slgEnd: 0.8, enhance: false, preview: false, unet: '', clip: 'qwen3.5_9b_w4a8_gptq.safetensors', vae: 'flux2-vae_small.safetensors', loras: [{ name: STYLE, strength: 0.7 }] },
      edit: { prompt: '把外套换成红色', editStrength: 1.25, seed: 7, seedRandom: true, mp: 2, aspect: '16:9', loras: [] },
      control: { prompt: '赛博朋克的街道', ctlStrength: 1.5, ctlEnd: 0.5, shift: 3, sampler: 'deis' },
      img2img: { prompt: '水彩风格', denoise: 0.45 },
    },
    inputs: { edit: ['cg_mq1x2.png', 'cg_ref01.png'], control: ['cg_ref01.png'], img2img: ['cg_mq1x2.png'] },
  }),
  'cg-gen-machine': M,
};
const OLD_SESSION = {
  'cg-gen-jobs': JSON.stringify([
    { id: running.prompt_id, machine: M, number: running.number, params: P('t2i', '旧页面提交时还在跑的任务'), labels: { 2: '采样' }, status: 'running', images: [], at: now - 3000, started: now - 2500, stage: '采样', value: 1, max: 25 },
    { id: 'old-done', machine: M, number: 2, params: P('t2i', '海边灯塔，旧页面生成的'), labels: {}, status: 'done', images: [{ filename: 't2i_20261213-080000-abc_00001_.png', subfolder: 'gen/new', type: 'output' }], text: 'An old enhanced caption of a lighthouse by the sea.', at: now - 90000, started: now - 89000, ended: now - 60000 },
    { id: 'old-kept', machine: M, number: 1, params: P('t2i', '保留下来的一张'), labels: {}, status: 'done', images: [{ filename: 't2i_00012_.png', subfolder: 'gen/new', type: 'output', verdict: 'keep', kept: 'generated/moss-image/gen/t2i_00012_.png' }], at: now - 200000, started: now - 199000, ended: now - 180000 },
    { id: 'old-error', machine: M, number: 0, params: P('edit', '失败的改图', { inputs: ['cg_a.png'] }), labels: {}, status: 'error', images: [], error: 'LoraLoaderModelOnly：Value not in list: lora_name', at: now - 300000, ended: now - 290000 },
    { id: 'old-cancelled', machine: M, number: 0, params: P('img2img', '取消了的', { inputs: ['cg_b.png'] }), labels: {}, status: 'cancelled', images: [], at: now - 400000, ended: now - 390000 },
  ]),
  'cg-gen-client': CLIENT,
};

const b = await browser(9471, { width: 1200, height: 900 });
const { send, ev, shot } = b;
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
// the legacy state, once (a second load keeps what the new page wrote)
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try { localStorage.setItem('cg-theme', 'light'); if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1');
    ['cg-page:moss-image', 'cg-page:moss-image:machine', 'cg-library'].forEach((k) => localStorage.removeItem(k));
    ['cg-page:moss-image:jobs', 'cg-page-client', 'cg-gen-client'].forEach((k) => sessionStorage.removeItem(k));
    const L = ${JSON.stringify(OLD)}; Object.keys(L).forEach((k) => localStorage.setItem(k, L[k]));
    const S = ${JSON.stringify(OLD_SESSION)}; Object.keys(S).forEach((k) => sessionStorage.setItem(k, S[k])); } } catch (e) {}`,
});
const PG = `PAGES.get('moss-image')`;
const C = '[data-plugin=moss-image]';
await send('Page.navigate', { url: `${MOCK}/#create/moss-image` });
await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${PG}.ready() && !!${PG}.lists`, 30000, 200);
await sleep(800);

// ---------- the old keys stay as they were (D10) ----------
const keysAfter = await ev(`({ gen: localStorage.getItem('cg-gen'), machine: localStorage.getItem('cg-gen-machine'), jobs: sessionStorage.getItem('cg-gen-jobs'), client: sessionStorage.getItem('cg-gen-client') })`);
check('the old keys are untouched by the migration', keysAfter.gen === OLD['cg-gen'] && keysAfter.machine === M && keysAfter.jobs === OLD_SESSION['cg-gen-jobs'] && keysAfter.client === CLIENT, JSON.stringify(Object.keys(keysAfter).filter((k) => !keysAfter[k])));

// ---------- forms ----------
const forms = await ev(`(() => { const p = ${PG}; return { mode: p.mode(), t2i: p.form('t2i'), edit: p.form('edit'), control: p.form('control'), img2img: p.form('img2img'), stored: JSON.parse(localStorage.getItem('cg-page:moss-image')) }; })()`);
const t = forms.t2i;
check('t2i: the values as they were, composite ones in their new shape (the old 提示词增强 switch is gone)', t.prompt === '旧页面的文生图' && t.negative === 'old negative' && JSON.stringify(t.size) === JSON.stringify({ aspect: 'custom', mp: 1.5, width: 1000, height: 704 })
  && JSON.stringify(t.seed) === JSON.stringify({ value: 4242, random: false }) && t.count === 3 && t.steps === 30 && t.cfg === 3.5 && t.sampler === 'dpmpp_2m' && t.scheduler === 'beta'
  && t.slg === true && t.slgLayers === '7,8' && t.slgEnd === 0.8 && !('enhance' in t) && t.preview === false && t.vae === 'flux2-vae_small.safetensors' && t.unet === ''
  && JSON.stringify(t.loras) === JSON.stringify([{ name: STYLE, strength: 0.7 }]), JSON.stringify(t));
check('t2i: a retired text encoder goes back to 跟随部署设置 (G6)', t.clip === '', t.clip);
const e = forms.edit;
check('edit: its own prompt, strength, random seed, 清晰度 and both pictures', e.prompt === '把外套换成红色' && e.editStrength === 1.25 && JSON.stringify(e.seed) === JSON.stringify({ value: 7, random: true }) && e.size.mp === 2
  && JSON.stringify(e.images) === JSON.stringify([{ name: 'cg_mq1x2.png' }, { name: 'cg_ref01.png' }]) && e.steps === 30 && e.sampler === 'euler', JSON.stringify(e));
const c = forms.control;
check('control and img2img: their values and pictures (a sampler from before the short lists kept)', c.prompt === '赛博朋克的街道' && c.ctlStrength === 1.5 && c.ctlEnd === 0.5 && c.shift === 3 && c.sampler === 'deis'
  && JSON.stringify(c.images) === JSON.stringify([{ name: 'cg_ref01.png' }]) && forms.img2img.denoise === 0.45 && JSON.stringify(forms.img2img.images) === JSON.stringify([{ name: 'cg_mq1x2.png' }]), JSON.stringify([c, forms.img2img]));
check('the mode used last is shown (edit), the new key is written', forms.mode === 'edit' && forms.stored && forms.stored.v === 1 && forms.stored.mode === 'edit' && forms.stored.forms.t2i.prompt === '旧页面的文生图', JSON.stringify(forms.stored && Object.keys(forms.stored)));
const dom = await ev(`({ active: document.querySelector('${C} .gen-modes button.active').dataset.mode, prompt: document.querySelector('${C} textarea[data-input=prompt]').value,
  tags: Array.from(document.querySelectorAll('${C} .gen-input .tag')).map((x) => x.textContent), thumbs: Array.from(document.querySelectorAll('${C} .gen-input img')).map((i) => i.getAttribute('src')) })`);
check('the page shows them: edit active, its prompt, the two pictures with their slot names (the 素材库\'s thumbnails)', dom.active === 'edit' && dom.prompt === '把外套换成红色' && dom.tags.join() === '要改的图,参考图 2'
  && dom.thumbs.every((s) => s.startsWith('/api/library/thumb?path=uploads%2F')), JSON.stringify(dom));
await shot(join(out, 'migrated.png'));

// ---------- machine, client id ----------
const ids = await ev(`({ machine: ${PG}.machineKey(), saved: localStorage.getItem('cg-page:moss-image:machine'), client: sessionStorage.getItem('cg-page-client') })`);
check('the machine used last and the client id are taken over', ids.machine === M && ids.saved === M && ids.client === CLIENT, JSON.stringify(ids));

// ---------- jobs ----------
const rows = await ev(`Array.from(document.querySelectorAll('${C} .gen-jobs .gen-job')).map((r) => [r.dataset.id, r.className.replace('gen-job ', ''), r.querySelector('.gen-job-status').textContent, r.querySelector('.gen-tag').textContent])`);
const row = (id) => rows.find((r) => r[0] === id) || [];
check('job rows: every old job of this machine, with its mode tag and status', rows.length === 5 && row('old-error')[2] === '失败：LoraLoaderModelOnly：Value not in list: lora_name' && row('old-error')[3] === '一句话改图'
  && row('old-cancelled')[2] === '已取消' && row('old-cancelled')[3] === '图生图重绘' && row('old-kept')[2].includes('已放入素材库') && row('old-done')[2].startsWith('完成 · 用时'), JSON.stringify(rows));
const jobs = await ev(`JSON.parse(sessionStorage.getItem('cg-page:moss-image:jobs'))`);
const done = jobs.find((j) => j.id === 'old-done');
check('job records in the new shape: meta, mode, files (kind image, verdict kept); no text of the old 增强 (no such output any more)', done && done.meta.prompt === '海边灯塔，旧页面生成的' && done.mode === 't2i' && done.files[0].kind === 'image' && done.files[0].filename === 't2i_20261213-080000-abc_00001_.png'
  && !(done.texts || {}).enhanced && !('params' in done) && !('images' in done) && jobs.find((j) => j.id === 'old-kept').files[0].verdict === 'keep', JSON.stringify(done));
const rec = await until(`(() => { const j = ${PG}.runner.jobs.find((x) => x.id === ${JSON.stringify(running.prompt_id)}); return j && j.status === 'done' && j.files.length === 1 ? j.files[0].filename : null; })()`, 20000, 100);
check('the job that was running under the old page is recovered (same client id) and finishes with its picture', !!rec && /^t2i_20261213-090000-old_\d+_\.png$/.test(rec), String(rec));
const waiting = await until(`(() => { const w = ${PG}.waitingItems(); return w.length >= 3 ? w.map((x) => x.name) : null; })()`, 10000, 100);
check('the waiting pictures: the panel\'s, the old job\'s still on its way, the recovered job\'s', Array.isArray(waiting) && waiting.includes('t2i_20261213-080000-abc_00001_.png') && waiting.includes(rec) && waiting.some((n) => n.startsWith('t2i_20261211-')), JSON.stringify(waiting));
const text = await ev(`(() => { const p = ${PG}; const item = p.waitingItems().find((x) => x.name === 't2i_20261213-080000-abc_00001_.png'); p.select(item.path); const t = document.querySelector('${C} .gen-enhanced'); return t && !t.hidden ? t.textContent : ''; })()`);
check('the old job\'s enhanced text is not shown (the page has no text output any more)', text === '', text);
await shot(join(out, 'recovered.png'));

// ---------- a second load does not migrate again ----------
await ev(`(() => { ${PG}.setMode('t2i'); const t = document.querySelector('${C} textarea[data-input=prompt]'); t.value = '新页面里改过的提示词'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await sleep(700);
await send('Page.reload');
await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${PG}.ready() && !!${PG}.lists`, 30000, 200);
await sleep(600);
const again = await ev(`({ mode: ${PG}.mode(), prompt: ${PG}.form('t2i').prompt, jobs: ${PG}.runner.jobs.length, done: (${PG}.runner.jobs.find((j) => j.id === ${JSON.stringify(running.prompt_id)}) || {}).status,
  old: localStorage.getItem('cg-gen-machine'), oldJobs: sessionStorage.getItem('cg-gen-jobs'), oldClient: sessionStorage.getItem('cg-gen-client'), oldPrompt: JSON.parse(localStorage.getItem('cg-gen')).forms.t2i.prompt })`);
check('a second load does not migrate again: the new values and jobs stay (t2i, its new prompt, the finished job)', again.mode === 't2i' && again.prompt === '新页面里改过的提示词' && again.jobs === 5 && again.done === 'done', JSON.stringify(again));
check('the old keys still hold the old state (cg-gen-machine, cg-gen-jobs, cg-gen-client as written; cg-gen\'s values)', again.old === M && again.oldJobs === OLD_SESSION['cg-gen-jobs'] && again.oldClient === CLIENT && again.oldPrompt === '旧页面的文生图', JSON.stringify(again));

const errs = b.errors.filter((x) => !/Failed to load resource|WebSocket connection/.test(x));
check('no script errors in the page', errs.length === 0, errs.slice(0, 3).join(' | '));
await hook('reset=1');
const fails = results.filter((r) => r[0] === 'FAIL');
console.log(fails.length ? `FAILED ${fails.length}/${results.length}` : `ALL PASS (${results.length})`);
b.close();
process.exit(0);
