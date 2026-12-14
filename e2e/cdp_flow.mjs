// Event-driven flows on the mock: waiting pictures kept or discarded from the generated MOSS page (and its
// enlarged view), a deployment getting ready, an agent going away, a library change.
// Ported from cdp_flow.legacy.mjs: the page's elements by [data-plugin=moss-image] plus classes and [data-part]
// (stage image, review box, 全部放入素材库, 丢弃, machine select, state chip, note); genReady() -> page.ready(); cg-gen-machine -> cg-page:moss-image:machine.
// usage: node cdp_flow.mjs <out-dir> [phone] [dark]   (mock: MOCK_MACHINES=2 MOCK_WORK_MACHINE=1, fresh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
await fetch(`http://127.0.0.1:${process.env.MOCK_PORT || 18080}/mock/pending?n=2`);
const b = await browser(phone ? 9411 : 9412, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => results.push([ok ? 'PASS' : 'FAIL', name, detail]);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.removeItem('cg-page:moss-image:machine'); localStorage.removeItem('cg-gen-machine'); localStorage.removeItem('cg-library'); } catch (e) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); };` });
await send('Page.navigate', { url: `http://127.0.0.1:${process.env.MOCK_PORT || 18080}/#create/moss-image` });
for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.tabs button') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && !!document.querySelector('[data-plugin=moss-image] .gen-stage img') && !document.querySelector('[data-plugin=moss-image] .gen-stage img').hidden`)) break;
  await sleep(250);
}
await sleep(800);
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const push = (event, data) => fetch(`http://127.0.0.1:${process.env.MOCK_PORT || 18080}/mock/push?event=${event}&data=${encodeURIComponent(JSON.stringify(data))}`);

// ---------- waiting pictures ----------
const w0 = await ev(`({ img: document.querySelector('[data-plugin=moss-image] .gen-stage img').getAttribute('src'), review: !document.querySelector('[data-plugin=moss-image] .gen-review').hidden, count: document.querySelector('[data-plugin=moss-image] .gen-review-info strong').textContent, strip: document.querySelectorAll('[data-plugin=moss-image] .gen-strip .gen-strip-thumb').length, keepAll: document.querySelector('[data-plugin=moss-image] .gen-keep-all').textContent })`);
check('waiting pictures from the 素材库 (pending): on the stage, with the verdict', w0.img && w0.img.startsWith('/api/library/file?path=generated%2Fmoss-image%2Fgen%2Fnew%2F') && w0.review && w0.count === '待确认 1 / 2' && w0.strip === 2 && w0.keepAll === '2 张全部放入素材库', JSON.stringify(w0));
const pend = await reqs(`/GET .*\\/api\\/library\\/pending\\?plugin=moss-image$/`);
check('they are asked for with the plugin', pend.length >= 1, JSON.stringify(pend.slice(0, 2)));
await shot(join(out, 'waiting.png'));
await ev(`(document.querySelector('[data-plugin=moss-image] .gen-stage img').click(), true)`);
await sleep(1200);
const lb = await ev(`(() => { const m = document.querySelector('.gen-lightbox'); return m && { meta: m.querySelector('.gen-lb-meta').textContent, count: (() => { const c = m.querySelector('.gen-lb-count'); return c && !c.hidden ? c.textContent : ''; })(), acts: Array.from(m.querySelectorAll('.gen-lb-actions > *')).map((x) => x.textContent) }; })()`);
check('enlarged waiting picture: 放入素材库 / 丢弃 first, says it waits', lb && lb.acts[0] === '放入素材库' && lb.acts[1] === '丢弃' && lb.meta.includes('待确认，还没放入素材库') && !lb.acts.includes('删除') && /^1 \/ \d+$/.test(lb.count), JSON.stringify(lb));
await ev(`(Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions button')).find((x) => x.textContent === '放入素材库').click(), true)`);
await sleep(900);
const kept = await reqs(`/POST .*\\/api\\/library\\/pending$/`);
const lb2 = await ev(`(() => { const m = document.querySelector('.gen-lightbox'); if (!m) return null; const c = m.querySelector('.gen-lb-count'); return { meta: m.querySelector('.gen-lb-meta').textContent, count: c && !c.hidden ? c.textContent : '' }; })()`);
check('放入素材库: the verdict with the plugin and the file name; on to the next one', kept.length === 1 && JSON.parse(kept[0][2]).plugin === 'moss-image' && JSON.parse(kept[0][2]).keep === true && JSON.parse(kept[0][2]).names[0].startsWith('t2i_') && (await toastText()).includes('已放入素材库') && lb2 && lb2.count !== lb.count && !lb2.count.includes('/ 2'), JSON.stringify([kept, lb2]));
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(300);
await ev(`(Array.from(document.querySelectorAll('[data-plugin=moss-image] .gen-review-actions button')).find((x) => x.textContent === '丢弃').click(), true)`);
await sleep(900);
const disc = await reqs(`/POST .*\\/api\\/library\\/pending$/`);
check('丢弃 on the stage: keep false; nothing waits any more', disc.length === 2 && JSON.parse(disc[1][2]).keep === false && (await ev(`document.querySelector('[data-plugin=moss-image] .gen-review').hidden && document.querySelector('[data-plugin=moss-image] .gen-stage img').hidden`)), JSON.stringify(disc[1]));
// the kept one is in the 素材库, newest first
await ev(`(activateTab('library'), true)`);
await sleep(1200);
const first = await ev(`(document.querySelector('#lib-grid .lib-item') || {}).dataset.path`);
check('the kept picture is in the 素材库 (gen/)', /^generated\/moss-image\/gen\/t2i_/.test(first || ''), first);
// a file arriving on the panel: the library event reloads the shown section
await ev(`(document.querySelector('#lib-card [data-section="uploads"]').click(), true)`);
await sleep(1000);
await fetch(`http://127.0.0.1:${process.env.MOCK_PORT || 18080}/api/library/upload?name=from-event.png`, { method: 'POST', body: 'x' }).catch(() => {});
await sleep(1500);
check('a library event while the section is shown: it reloads', (await ev(`Array.from(document.querySelectorAll('#lib-grid .lib-item')).some((x) => x.dataset.path === 'uploads/from-event.png')`)));

// ---------- a deployment gets ready ----------
await ev(`(activateTab('create/moss-image'), true)`);
await sleep(500);
await fetch(`http://127.0.0.1:${process.env.MOCK_PORT || 18080}/mock/instance?account=awork1234&session=grab-1765362222&plugin=moss-image&phase=ready`);
await sleep(800);
const r1 = await ev(`({ toast: document.getElementById('toast').textContent, opts: Array.from(document.querySelectorAll('[data-plugin=moss-image] .gen-mrow')).map((r) => r.dataset.key), dot: document.querySelector('#create-sub-p-moss-image .dot').className, title: document.getElementById('create-sub-plugins').title })`);
check('ready (event): a toast, the picker offers the machine, the dots count it', r1.toast.includes('grab-1765362222 上的「MOSS 生图」已就绪') && r1.opts.length === 3 && r1.dot.includes('on') && r1.title === '2 台运行中', JSON.stringify(r1));

// ---------- an agent goes away ----------
await push('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: false, installing: false, version: 'a1b2c3d4e5f6', outdated: false } });
await sleep(800);
const a1 = await ev(`({ chip: document.querySelector('[data-plugin=moss-image] [data-part=state]').textContent, note: document.querySelector('[data-plugin=moss-image] .gen-note:not([data-part])').textContent, ready: PAGES.get('moss-image').ready(),
  agent: document.querySelector('#pm-list .pm-machine[data-key="default/grab-1765341021"] .pm-agent').textContent,
  phase: document.querySelector('#pm-list .pm-machine[data-key="default/grab-1765341021"] .pm-inst[data-plugin="moss-image"] .pm-phase').textContent,
  dash: Array.from(document.querySelector('#held-list .held-item[data-key="default/grab-1765341021"]').querySelectorAll('.held-plugins span')).map((s) => s.textContent).join('|') })`);
check('agent gone (event): the page, the 插件 page and the 状态 page say the connection is down', !a1.ready && a1.chip.includes('连接中断') && a1.note.includes('连接断开') && a1.agent === '代理程序未连接' && a1.phase === '连接中断' && a1.dash.startsWith('MOSS 生图 连接中断'), JSON.stringify(a1));
await shot(join(out, 'agent-gone.png'));
await push('agent', { account: 'default', session: 'grab-1765341021', agent: { connected: true, installing: false, version: 'a1b2c3d4e5f6', outdated: false } });
await sleep(600);
check('agent back (event): ready again', await ev(`PAGES.get('moss-image').ready() && document.querySelector('[data-plugin=moss-image] [data-part=state]').textContent.includes('运行中')`));

// ---------- a machine is let go ----------
await fetch(`http://127.0.0.1:${process.env.MOCK_PORT || 18080}/api/accounts/awork1234/held/release`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'grab-1765362222', force: false }) });
await push('instance', { account: 'awork1234', session: 'grab-1765362222', plugin: 'moss-image', state: null });
await push('agent', { account: 'awork1234', session: 'grab-1765362222', agent: null });
await sleep(1200);
const g1 = await ev(`({ blocks: Array.from(document.querySelectorAll('#pm-list .pm-machine')).map((x) => x.dataset.key), opts: Array.from(document.querySelectorAll('[data-plugin=moss-image] .gen-mrow')).map((r) => r.dataset.key) })`);
check('a machine let go: its block and its place in the picker go', !g1.blocks.includes('awork1234/grab-1765362222') && !g1.opts.includes('awork1234/grab-1765362222'), JSON.stringify(g1));

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) console.log(r[0], '-', r[1], r[2] ? `| ${r[2].slice(0, 400)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
