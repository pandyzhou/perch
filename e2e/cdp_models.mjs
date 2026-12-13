// Checks the generated MOSS page's model, text encoder and VAE lists on the local mock panel.
// Ported from cdp_models.legacy.mjs: genProfile() -> the instance's variant (state.machines); genResolveModels + genGraph ->
// page.resolved / page.dryBuild (build.js); #gen-<k> -> select[data-input=<k>] in [data-plugin=moss-image]; GEN.meta -> page.lists.
// usage: node cdp_models.mjs <out-dir> <light|dark> [phone] [missing]
//   missing: the browser remembers a VAE the machine does not have, in the legacy page's cg-gen:default (taken over by
//            the generated page); new: before the machine's lists are there, that VAE is not marked 「（机器上没有）」
//            (§1.26 item 1): the lists are held back 2 s by a fetch wrapper to see that moment
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, theme = 'light', ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const missing = flags.includes('missing');
mkdirSync(out, { recursive: true });
const b = await browser(phone ? 9344 : 9345, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1.5 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); };

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(theme)}); } catch (e) {}` });
if (missing) {
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('cg-gen:default', JSON.stringify({ mode: 't2i', forms: { t2i: { vae: 'ae.safetensors' } } })); } } catch (e) {}
      const __f = window.fetch; window.fetch = async (u, o) => { if (String(u).includes('/api/models/') && !window.__listsFree) await new Promise((r) => setTimeout(r, 2000)); return __f(u, o); };`,
  });
}
await send('Page.navigate', { url: `http://127.0.0.1:${process.env.MOCK_PORT || 18080}/` });
for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.tabs button') && !document.getElementById('app-view').classList.contains('hidden')`)) break;
  await sleep(250);
}
await sleep(800);
await ev(`(() => { document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()); document.querySelector('.tabs button[data-tab="create"]').click(); return true; })()`);
// the legacy image page is the MOSS-Image plugin's sub-page of 创作, there once the plugins are known
for (let i = 0; i < 40; i++) { if (await ev(`!!document.getElementById('create-sub-p-moss-image')`)) break; await sleep(250); }
await ev(`(document.getElementById('create-sub-p-moss-image').click(), true)`);
const SEL = (id) => `document.querySelector('[data-plugin=moss-image] select[data-input=${id}]')`;
let early = null;
if (missing) {
  // the page is drawn before the machine's lists come: the remembered VAE without a mark yet
  for (let i = 0; i < 40; i++) { if (await ev(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && !!${SEL('vae')}`)) break; await sleep(100); }
  early = await ev(`({ lists: !!PAGES.get('moss-image').lists, label: Array.from(${SEL('vae')}.options).map((o) => o.textContent).pop() })`);
}
for (let i = 0; i < 40; i++) { if (await ev(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && !!PAGES.get('moss-image').lists`)) break; await sleep(250); }
await ev(`(() => { const d = document.querySelector('[data-plugin=moss-image] .gen-adv'); d.open = true; ${SEL('unet')}.closest('label').scrollIntoView({ block: 'start' }); window.scrollBy(0, -90); return true; })()`);
await sleep(300);

const opts = (id) => ev(`Array.from(${SEL(id)}.options).map((o) => [o.value, o.textContent, o.dataset.desc || ''])`);
const btnLabel = (id) => ev(`${SEL(id)}.closest('.mem-select').querySelector('.mem-select-label').textContent`);
const openSel = (id) => ev(`(() => { const w = ${SEL(id)}.closest('.mem-select'); w.querySelector('.mem-select-btn').click(); return Array.from(w.querySelectorAll('.mem-select-list li')).map((li) => [li.firstChild.textContent, (li.querySelector('.mem-select-desc') || {}).textContent || '', li.offsetHeight]); })()`);
const closeAll = () => ev(`(document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), true)`);
const pick = (id, value) => ev(`(() => { const s = ${SEL(id)}; const i = Array.from(s.options).findIndex((o) => o.value === ${JSON.stringify(value)}); const w = s.closest('.mem-select'); if (w.querySelector('.mem-select-list').hidden) w.querySelector('.mem-select-btn').click(); w.querySelectorAll('.mem-select-list li')[i].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return s.value; })()`);
const clip = async (file, sel, pad = 14, extraBelow = 0) => {
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: e.left + scrollX, y: e.top + scrollY, w: e.width, h: e.height }; })()`);
  const vw = phone ? 390 : 1200;
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  const res = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: Math.min(vw - x, r.w + 2 * pad), height: r.h + 2 * pad + extraBelow, scale: 1 } });
  writeFileSync(join(out, file), Buffer.from(res.data, 'base64'));
};

const profile = await ev(`state.machines.find((m) => m.session === 'grab-1765341021').instances.find((i) => i.plugin === 'moss-image').variant`);
const profName = profile === 'quality' ? '高画质' : '标准';
for (const [id, files] of [['unet', 2], ['clip', 1], ['vae', 2]]) {
  const o = await opts(id);
  if (missing && id === 'vae') continue;
  check(`${id}: follow + ${files} files`, o.length === files + 1, JSON.stringify(o.map((x) => x[1])));
  check(`${id}: follow option explains the setting (${profName})`, o[0][0] === '' && o[0][2].includes(`「${profName}」`), o[0][2]);
  check(`${id}: every file has a description and no file name in its label`, o.slice(1).every((x) => x[2].length > 3 && !x[1].includes('.safetensors')), JSON.stringify(o.slice(1)));
}
check('two notes in the advanced settings', (await ev(`document.querySelectorAll('[data-plugin=moss-image] .gen-adv-note').length`)) === 2);
if (!missing) {
  await shot(join(out, 'models.png'));
  for (const id of ['unet', 'clip', 'vae']) {
    const lis = await openSel(id);
    await sleep(250);
    check(`${id}: list items single-line names`, lis.every((l) => l[2] < 70), JSON.stringify(lis.map((l) => [l[0], l[2]])));
    await clip(`${id}-open.png`, '.mem-select.open', 14, 46 + 64 * lis.length);
    await closeAll();
    await sleep(150);
  }
  // choosing the small VAE: used in the job, saved
  await pick('vae', 'flux2-vae_small.safetensors');
  await sleep(500);
  const job = await ev(`(async () => { const P = PAGES.get('moss-image'); const g = (await P.dryBuild('t2i')).prompt; const v = Object.values(g).find((n) => n.class_type === 'VAELoader'); return { form: P.form('t2i').vae, job: v && v.inputs.vae_name, label: ${SEL('vae')}.closest('.mem-select').querySelector('.mem-select-label').textContent }; })()`);
  check('picking the small VAE: form, job and button follow', job.form === 'flux2-vae_small.safetensors' && job.job === 'flux2-vae_small.safetensors' && job.label === '小号 VAE', JSON.stringify(job));
  await pick('vae', '');
  await sleep(300);
  const back = await ev(`(async () => { const P = PAGES.get('moss-image'); const g = (await P.dryBuild('t2i')).prompt; return { job: Object.values(g).find((n) => n.class_type === 'VAELoader').inputs.vae_name, resolved: P.resolved('t2i').vae }; })()`);
  const want = profile === 'quality' ? 'flux2-vae.safetensors' : 'flux2-vae_small.safetensors';
  check('back to follow: the setting\'s VAE is used', back.job === want && back.resolved === want, JSON.stringify(back));
} else {
  const o = await opts('vae');
  const last = o[o.length - 1];
  check('missing: the remembered file is listed and marked', last[0] === 'ae.safetensors' && last[1] === 'ae.safetensors（机器上没有）' && last[2] === '这台机器上没有这个文件', JSON.stringify(last));
  check('missing: button shows it', (await btnLabel('vae')) === 'ae.safetensors（机器上没有）', await btnLabel('vae'));
  check('missing: before the lists are there it is not marked (§1.26 item 1)', early && !early.lists && early.label === 'ae.safetensors', JSON.stringify(early));
}
check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 300));
for (const r of results) console.log(r[0], '-', r[1], r[2] ? `| ${r[2]}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
