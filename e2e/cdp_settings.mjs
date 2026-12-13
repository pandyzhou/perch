// The 设置 tab: 「生成的图片和声音直接放入素材库」 (src/web.rs /api/settings, app.js autoKeepResults).
// Off (the mock's default): a new MOSS picture waits for the verdict under gen/new. On: it goes straight into the
// 素材库 under gen/, no verdict box. Also: the switch saves, other pages hear of it (the settings event), the stage's
// hint follows it, the tab sits after API, and nothing overflows on a phone.
// usage: node cdp_settings.mjs <out-dir> [phone] [dark]   (run_check.sh gives the mock and MOCK_PORT)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const comfy = (qs) => fetch(`${BASE}/mock/comfy?${qs}`).then((r) => r.json());
await fetch(`${BASE}/mock/pending?n=0`);
await comfy('reset=1&slow=40');
await fetch(`${BASE}/mock/settings?auto_keep=0`);
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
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
const P = `PAGES.get('moss-image')`;
const C = '[data-plugin=moss-image]';
const J = `${P}.runner.jobs`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.removeItem('cg-page:moss-image:machine'); } catch (_) {}` });
await send('Page.navigate', { url: `${BASE}/#create/moss-image` });
await until(`!!document.querySelector('.tabs button') && typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${P}.ready() && !!${P}.lists`, 30000, 250);
await sleep(600);

const hint = () => ev(`(document.querySelector('${C} .gen-stage-hint') || {}).textContent || ''`);
const box = () => ev(`(() => { const c = document.getElementById('set-auto-keep'); return c && { checked: c.checked, disabled: c.disabled }; })()`);
const getJson = (path) => ev(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
const pendingPaths = async () => ((await getJson('/api/library/pending?plugin=moss-image')).items || []).map((x) => x.path);
const generatedPaths = async () => ((await getJson('/api/library?section=generated&plugin=moss-image&limit=500')).items || []).map((x) => x.path);
const submit = async (prompt) => {
  await ev(`(() => { const t = document.querySelector('${C} textarea[data-input=prompt]'); t.value = ${JSON.stringify(prompt)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('${C} .gen-submit .primary').click(); return true; })()`);
  await until(`${J}.length > 0 && ${JSON.stringify(prompt)} === ${J}[0].meta.prompt`, 8000, 50);
  return ev(`${J}[0].id`);
};
const done = (id) => until(`(() => { const j = ${J}.find((x) => x.id === ${JSON.stringify(id)}); return j && j.status === 'done'; })()`, 30000, 100);

// ---------- the tab ----------
const tabs = await ev(`Array.from(document.querySelectorAll('.tabs button')).map((x) => x.dataset.tab)`);
check('the 设置 tab comes right after API', tabs.indexOf('settings') === tabs.indexOf('api') + 1 && tabs[tabs.length - 1] === 'settings', JSON.stringify(tabs));
check('the stream\'s hello brought the setting (the mock: off)', await ev(`!!state.settings && state.settings.auto_keep === false`), JSON.stringify(await ev('state.settings')));
check('off: the stage says a new picture waits for the verdict', (await hint()).includes('放入素材库」留下'), await hint());

// ---------- off: a new picture waits under gen/new ----------
const before = new Set(await pendingPaths());
const id1 = await submit('雨后的竹林小路，石板反光，清晨薄雾');
check('off: the job runs to its end', !!(await done(id1)), String(id1));
await until(`fetch('/api/library/pending?plugin=moss-image').then((r) => r.json()).then((d) => (d.items || []).length > ${before.size})`, 15000, 200);
const newPending = (await pendingPaths()).filter((p) => !before.has(p));
check('off: the picture waits for a verdict (generated/…/gen/new/)', newPending.length >= 1 && newPending.every((p) => p.includes('/gen/new/')), JSON.stringify(newPending));
const review = await until(`!document.querySelector('${C} .gen-review').hidden`, 8000, 100);
check('off: the verdict box shows', !!review);
await shot(join(out, 'off-stage.png'));

// ---------- the switch ----------
await ev(`(activateTab('settings'), true)`);
await sleep(300);
const shown = await ev(`!document.getElementById('tab-settings').classList.contains('hidden')`);
check('the tab opens, the switch is off like the setting', shown && (await box()).checked === false, JSON.stringify(await box()));
await shot(join(out, 'settings-off.png'));
await ev(`(document.getElementById('set-auto-keep').click(), true)`);
const saved = await until(`state.settings && state.settings.auto_keep === true && document.getElementById('set-auto-keep').checked && !document.getElementById('set-auto-keep').disabled`, 6000, 50);
const server = await (await fetch(`${BASE}/api/settings`)).json();
check('switching it on saves it on the panel', !!saved && server.auto_keep === true, JSON.stringify(server));
check('on: the MOSS stage says results go straight into the 素材库', (await until(`(document.querySelector('${C} .gen-stage-hint') || {}).textContent === '结果会直接放进「素材库」'`, 3000, 50)) === true, await hint());
await shot(join(out, 'settings-on.png'));

// another page of the panel changing it: the event turns the switch here too
await fetch(`${BASE}/mock/settings?auto_keep=0`);
check('a change elsewhere (settings event) turns the switch off here', !!(await until(`!document.getElementById('set-auto-keep').checked && state.settings.auto_keep === false`, 5000, 50)));
await fetch(`${BASE}/mock/settings?auto_keep=1`);
check('…and on again', !!(await until(`document.getElementById('set-auto-keep').checked && state.settings.auto_keep === true`, 5000, 50)));

// ---------- on: a new picture goes straight into the 素材库 ----------
await ev(`(activateTab('create/moss-image'), true)`);
await sleep(400);
const genBefore = new Set(await generatedPaths());
const pendBefore = new Set(await pendingPaths());
const id2 = await submit('海边灯塔，傍晚，橙色天空，长曝光');
check('on: the job runs to its end', !!(await done(id2)), String(id2));
await until(`fetch('/api/library?section=generated&plugin=moss-image&limit=500').then((r) => r.json()).then((d) => (d.items || []).length > ${genBefore.size})`, 15000, 200);
const newGen = (await generatedPaths()).filter((p) => !genBefore.has(p));
const newPend2 = (await pendingPaths()).filter((p) => !pendBefore.has(p));
check('on: the picture is in the 素材库 at once (generated/…/gen/, not gen/new/)', newGen.length >= 1 && newGen.every((p) => p.includes('/gen/') && !p.includes('/gen/new/')), JSON.stringify(newGen));
check('on: nothing new waits for a verdict', newPend2.length === 0, JSON.stringify(newPend2));
const stageSrc = await until(`(() => { const i = document.querySelector('${C} .gen-stage img'); return i && !i.hidden && i.getAttribute('src'); })()`, 8000, 100);
check('on: the stage shows the new picture', typeof stageSrc === 'string' && stageSrc.length > 0, String(stageSrc));
await shot(join(out, 'on-stage.png'));

// ---------- the phone ----------
if (phone) {
  await ev(`(activateTab('settings'), true)`);
  await sleep(300);
  const over = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: the 设置 tab does not overflow', over <= 1, String(over));
  await shot(join(out, 'settings-phone.png'));
}

check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
// leave the mock as the other checks expect it
await fetch(`${BASE}/mock/settings?auto_keep=0`);
b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
