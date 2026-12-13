// Checks the generated MOSS page's short sampler and scheduler lists on the local mock panel.
// Ported from cdp_sampler.legacy.mjs: GEN.meta -> PAGES.get('moss-image').lists; #gen-<k> -> the page's select[data-input=<k>];
// genParams + genGraph -> page.dryBuild(mode) (build.js); cg-gen -> cg-page:moss-image; scoped to [data-plugin=moss-image].
// usage: node cdp_sampler.mjs <out-dir> <light|dark> [phone] [legacy]
//   legacy: the browser remembers a sampler from the old long list ('deis') for text to image, in the legacy
//           page's cg-gen:default: the generated page takes it over (migration, §6.3) and shows it the same way
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, theme = 'light', ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const legacy = flags.includes('legacy');
mkdirSync(out, { recursive: true });
const ORIGIN = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const b = await browser(phone ? 9341 : 9342, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1.5 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); };

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(theme)}); } catch (e) {}` });
if (legacy) {
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('cg-gen:default', JSON.stringify({ mode: 't2i', forms: { t2i: { sampler: 'deis', scheduler: 'karras' } } })); } } catch (e) {}`,
  });
}
await send('Page.navigate', { url: `${ORIGIN}/` });
for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.tabs button') && !document.getElementById('app-view').classList.contains('hidden')`)) break;
  await sleep(250);
}
await sleep(800);
await ev(`(() => { document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()); document.querySelector('.tabs button[data-tab="create"]').click(); return true; })()`);
// the legacy image page is the MOSS-Image plugin's sub-page of 创作, there once the plugins are known
for (let i = 0; i < 40; i++) { if (await ev(`!!document.getElementById('create-sub-p-moss-image')`)) break; await sleep(250); }
await ev(`(document.getElementById('create-sub-p-moss-image').click(), true)`);
for (let i = 0; i < 40; i++) {
  if (await ev(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && !!PAGES.get('moss-image').lists`)) break;
  await sleep(250);
}
await ev(`(() => { const d = document.querySelector('[data-plugin=moss-image] .gen-adv'); d.open = true; d.scrollIntoView({ block: 'start' }); window.scrollBy(0, -10); return true; })()`);
await sleep(300);

const SEL = (id) => `document.querySelector('[data-plugin=moss-image] select[data-input=${id}]')`;
const opts = (id) => ev(`Array.from(${SEL(id)}.options).map((o) => [o.value, o.textContent, o.dataset.desc || ''])`);
const btnLabel = (id) => ev(`${SEL(id)}.closest('.mem-select').querySelector('.mem-select-label').textContent`);
const openSel = (id) => ev(`(() => { const w = ${SEL(id)}.closest('.mem-select'); w.querySelector('.mem-select-btn').click(); return w.querySelectorAll('.mem-select-list li').length; })()`);
const closeAll = () => ev(`(document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), true)`);
const pick = (id, value) => ev(`(() => { const s = ${SEL(id)}; const i = Array.from(s.options).findIndex((o) => o.value === ${JSON.stringify(value)}); const w = s.closest('.mem-select'); if (w.querySelector('.mem-select-list').hidden) w.querySelector('.mem-select-btn').click(); w.querySelectorAll('.mem-select-list li')[i].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return s.value; })()`);
const clip = async (file, sel, pad = 12, extraBelow = 0) => {
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: e.left + scrollX, y: e.top + scrollY, w: e.width, h: e.height }; })()`);
  const vw = phone ? 390 : 1200;
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  const res = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: Math.min(vw - x, r.w + 2 * pad), height: r.h + 2 * pad + extraBelow, scale: 1 } });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(out, file), Buffer.from(res.data, 'base64'));
};

const SAMPLERS = ['er_sde', 'euler', 'dpmpp_2m', 'dpmpp_2m_sde', 'euler_ancestral'];
const SCHEDULERS = ['simple', 'normal', 'beta'];
const machine = await ev(`[PAGES.get('moss-image').lists.samplers.length, PAGES.get('moss-image').lists.schedulers.length]`);
check('the mock machine offers the long lists', machine[0] === 45 && machine[1] === 9, JSON.stringify(machine));

let s = await opts('sampler');
let c = await opts('scheduler');
if (!legacy) {
  check('t2i: 5 samplers in order', JSON.stringify(s.map((o) => o[0])) === JSON.stringify(SAMPLERS), JSON.stringify(s.map((o) => o[1])));
  check('t2i: every sampler has a description', s.every((o) => o[2].length > 3));
  check('t2i: er_sde marked default, only it', s.filter((o) => o[1].includes('（默认）')).map((o) => o[0]).join() === 'er_sde');
  check('t2i: 3 schedulers in order', JSON.stringify(c.map((o) => o[0])) === JSON.stringify(SCHEDULERS), JSON.stringify(c.map((o) => o[1])));
  check('t2i: simple marked default', c.filter((o) => o[1].includes('（默认）')).map((o) => o[0]).join() === 'simple');
  check('t2i: button shows er_sde（默认）', (await btnLabel('sampler')) === 'er_sde（默认）', await btnLabel('sampler'));
  check('the note is there', (await ev(`(() => { const n = document.querySelector('[data-plugin=moss-image] .gen-adv-note'); return n && n.offsetHeight > 0 ? n.textContent : ''; })()`)).includes('默认'));
  await shot(join(out, 'adv.png'));
  await clip('adv-grid.png', '[data-plugin=moss-image] .gen-adv-grid');
  const n = await openSel('sampler');
  await sleep(250);
  check('dropdown lists 5 items', n === 5, String(n));
  const lis = await ev(`Array.from(document.querySelectorAll('.mem-select.open .mem-select-list li')).map((li) => [li.firstChild.textContent, (li.querySelector('.mem-select-desc') || {}).textContent || '', li.offsetHeight])`);
  check('each item shows its description', lis.every((l) => l[1].length > 3), JSON.stringify(lis.map((l) => l[2])));
  // contrast of the description in each state
  const contrast = await ev(`(() => {
    const lum = (rgb) => { const m = rgb.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const bgOf = (el) => { while (el) { const c = getComputedStyle(el).backgroundColor; if (c && !c.startsWith('rgba(0, 0, 0, 0)') && c !== 'transparent') return c; el = el.parentElement; } return 'rgb(255,255,255)'; };
    const lis = Array.from(document.querySelectorAll('.mem-select.open .mem-select-list li'));
    const out = {};
    lis.forEach((li) => { const d = li.querySelector('.mem-select-desc'); const k = (li.getAttribute('aria-selected') === 'true' ? 'selected' : 'plain') + (li.classList.contains('active') ? '+active' : ''); out[k] = Math.round(ratio(getComputedStyle(d).color, bgOf(li)) * 100) / 100; });
    return out;
  })()`);
  check('description contrast >= 4.5 when not on the coral fill', Object.entries(contrast).every(([k, v]) => k === 'selected' || v >= 4.5), JSON.stringify(contrast));
  await sleep(150);
  await clip('sampler-open.png', '.mem-select.open', 14, 330);
  // hover the third item: the active (honey) state
  const pos = await ev(`(() => { const li = document.querySelectorAll('.mem-select.open .mem-select-list li')[2].getBoundingClientRect(); return { x: li.left + 40, y: li.top + li.height / 2 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
  await sleep(200);
  const contrast2 = await ev(`(() => {
    const lum = (rgb) => { const m = rgb.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const li = document.querySelector('.mem-select.open .mem-select-list li.active'); const d = li.querySelector('.mem-select-desc');
    return Math.round(ratio(getComputedStyle(d).color, getComputedStyle(li).backgroundColor) * 100) / 100;
  })()`);
  check('description contrast on the hovered (honey) item >= 4.5', contrast2 >= 4.5, String(contrast2));
  await clip('sampler-hover.png', '.mem-select.open', 14, 330);
  await closeAll();
  await openSel('scheduler');
  await sleep(250);
  await clip('scheduler-open.png', '.mem-select.open', 14, 200);
  await closeAll();
  // choosing one: saved in the form and used in the job
  const v = await pick('sampler', 'dpmpp_2m');
  await sleep(500);
  const job = await ev(`(async () => { const P = PAGES.get('moss-image'); const g = (await P.dryBuild('t2i')).prompt; const k = Object.values(g).find((n) => n.class_type === 'KSampler'); return { form: P.form('t2i').sampler, ks: k && k.inputs.sampler_name, sched: k && k.inputs.scheduler, saved: JSON.parse(localStorage.getItem('cg-page:moss-image')).forms.t2i.sampler }; })()`);
  check('picking dpmpp_2m: form, job and saved settings follow', v === 'dpmpp_2m' && job.form === 'dpmpp_2m' && job.ks === 'dpmpp_2m' && job.saved === 'dpmpp_2m', JSON.stringify(job));
  check('button shows dpmpp_2m', (await btnLabel('sampler')) === 'dpmpp_2m', await btnLabel('sampler'));
  // another mode: its own default is marked
  await ev(`(document.querySelector('[data-plugin=moss-image] .gen-modes button[data-mode="edit"]').click(), true)`);
  await sleep(400);
  s = await opts('sampler');
  c = await opts('scheduler');
  check('edit: euler marked default', s.filter((o) => o[1].includes('（默认）')).map((o) => o[0]).join() === 'euler', JSON.stringify(s.map((o) => o[1])));
  check('edit: normal marked default', c.filter((o) => o[1].includes('（默认）')).map((o) => o[0]).join() === 'normal');
  check('edit: button shows euler（默认）', (await btnLabel('sampler')) === 'euler（默认）', await btnLabel('sampler'));
  await ev(`(document.querySelector('[data-plugin=moss-image] .gen-modes button[data-mode="control"]').click(), true)`);
  await sleep(400);
  check('control: er_sde marked default and shown', (await btnLabel('sampler')) === 'er_sde（默认）', await btnLabel('sampler'));
  const ctl = await ev(`(async () => { const g = (await PAGES.get('moss-image').dryBuild('control')).prompt; return Object.values(g).map((n) => n.class_type).filter((t) => /Sampler/.test(t)); })()`);
  check('control: er_sde still uses the template\'s ER-SDE node', ctl.includes('SamplerER_SDE'), JSON.stringify(ctl));
  await ev(`(document.querySelector('[data-plugin=moss-image] .gen-modes button[data-mode="t2i"]').click(), true)`);
  await sleep(300);
  await pick('sampler', 'er_sde');
} else {
  check('legacy: deis kept on top, marked', s[0][0] === 'deis' && s[0][1] === 'deis（之前选的）' && s.length === 6, JSON.stringify(s.map((o) => o[1])));
  check('legacy: karras kept on top, marked', c[0][0] === 'karras' && c[0][1] === 'karras（之前选的）' && c.length === 4, JSON.stringify(c.map((o) => o[1])));
  check('legacy: button shows deis（之前选的）', (await btnLabel('sampler')) === 'deis（之前选的）');
  await openSel('sampler');
  await sleep(250);
  await clip('legacy-open.png', '.mem-select.open', 14, 380);
  await closeAll();
  await pick('sampler', 'euler');
  await sleep(400);
  s = await opts('sampler');
  check('legacy: after picking euler, deis is gone', !s.some((o) => o[0] === 'deis') && s.length === 5, JSON.stringify(s.map((o) => o[1])));
}
check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 300));
for (const r of results) console.log(r[0], '-', r[1], r[2] ? `| ${r[2]}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
