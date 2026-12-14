// Checks the deploy flow: the 状态 page's 部署插件 button and live plugin states, the notice after a grab,
// the generated page's picker with undeployed machines (deploy from the page with a changed 规格), progress,
// ready, and the live GPU memory (实际占用).
// usage: node cdp_deployflow.mjs <out-dir> [phone] [dark]   (mock: MOCK_MACHINES=2 MOCK_WORK_MACHINE=1, fresh)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(phone ? 9361 : 9362, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1.5 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => results.push([ok ? 'PASS' : 'FAIL', name, detail]);
const until = async (expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 200) {
    if (await ev(`!!(${expr})`)) return true;
    await sleep(200);
  }
  return false;
};
const A100 = 'default/grab-1765341021';
const G4 = 'default/grab-1765344444';
const T4 = 'awork1234/grab-1765362222';
const held = (key) => `document.querySelector('#held-list .held-item[data-key="${key}"]')`;
const mock = (path) => ev(`fetch('/mock/${path}').then((r) => r.json())`);
const clip = async (file, sel, pad = 10) => {
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const q = e.getBoundingClientRect(); return { x: q.left + scrollX, y: q.top + scrollY, w: q.width, h: q.height }; })()`);
  await sleep(200);
  const vw = phone ? 390 : 1200;
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  const res = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: Math.min(vw - x, r.w + 2 * pad), height: r.h + 2 * pad, scale: 1 } });
  writeFileSync(join(out, file), Buffer.from(res.data, 'base64'));
};
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 0, `overflow ${o}px`);
};
const cancelTop = () => ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); m.querySelector('.row.end button[type=button]').click(); return true; })()`);

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.removeItem('cg-page:moss-image:machine'); localStorage.removeItem('cg-gen-machine'); } catch (e) {}` });
await send('Page.navigate', { url: `http://127.0.0.1:${process.env.MOCK_PORT || 18080}/` });
await until(`document.querySelectorAll('#held-list .held-item').length === 3 && !!state.plugins && !!state.machines`, 15000);
await sleep(800);
await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);

// ---------- 状态: a button on every machine, the plugins' states, the live memory ----------
check('no notice for the machines held at load', (await ev(`document.querySelectorAll('.grab-notice').length`)) === 0);
const btns = await ev(`Array.from(document.querySelectorAll('#held-list .held-item')).map((el) => { const b = el.querySelector('.held-deploy'); return [el.dataset.key, b && b.textContent]; })`);
check('every held machine has 部署插件', btns.length === 3 && btns.every((x) => x[1] === '部署插件'), JSON.stringify(btns));
const a100 = await ev(`(() => { const el = ${held(A100)}; return { text: el.querySelector('.held-plugins').textContent, err: (el.querySelector('.held-inst-error') || {}).textContent || '', open: Array.from(el.querySelectorAll('.held-plugins button')).map((x) => x.textContent), vram: el.querySelector('.held-vram').hidden ? '' : el.querySelector('.held-vram').textContent }; })()`);
check('A100: MOSS 生图 运行中 with 打开界面, 语音实验 失败 with the last error line', a100.text.includes('MOSS 生图 运行中') && a100.open.join() === '打开界面'
  && a100.err.startsWith('部署失败：RuntimeError: CUDA out of memory') && !a100.err.includes('Traceback'), JSON.stringify(a100));
check('A100: 实际占用 from the probe', /^实际占用 \d+(\.\d)? \/ \d+(\.\d)? GB$/.test(a100.vram), a100.vram);
const t4 = await ev(`(() => { const el = ${held(T4)}; return { text: el.querySelector('.held-plugins').textContent, meter: el.querySelector('.held-inst-meter .fill').style.width, vramHidden: el.querySelector('.held-vram').hidden }; })()`);
check('T4: MOSS 生图 部署中 with step and progress', t4.text.includes('MOSS 生图 部署中') && t4.text.includes('下载模型') && t4.text.includes('62%') && t4.meter === '62.4%', JSON.stringify(t4));
check('T4: no probe, no memory line', t4.vramHidden);
const g4s = await ev(`${held(G4)}.querySelector('.held-plugins').textContent`);
check('G4: 未部署', g4s === '未部署', g4s);
await ev(`(${held(G4)}.querySelector('.held-deploy').click(), true)`);
check('状态 部署插件 opens the deploy dialog of that machine', await until(`document.querySelector('.pd-modal h2') && document.querySelector('.pd-modal h2').textContent.includes('grab-1765344444')`));
const rows0 = await ev(`Array.from(document.querySelectorAll('.pd-modal .pd-row')).map((r) => [r.querySelector('.pd-name').textContent, r.querySelector('input').checked])`);
check('dialog: the same one as the 插件 page (both plugins listed)', rows0.length === 2, JSON.stringify(rows0));
await cancelTop();
await sleep(300);
await clip('state-block.png', '#held-list .held-item[data-key="' + A100 + '"]');
await clip('state-block-deploying.png', '#held-list .held-item[data-key="' + T4 + '"]');
await noOverflow('状态');

// ---------- the notice after a grab ----------
// a required setting empty would block voice-lab: fill it on the page's copy so one plugin can run on a TPU
await ev(`(() => { const p = pluginById('voice-lab'); (p.settings_schema || []).filter((s) => s.required).forEach((s) => { p.settings[s.id] = 'x'; }); return true; })()`);
await mock('grab?account=default&name=grab-tpu-1&label=' + encodeURIComponent('TPU v6e1'));
check('a machine grabbed while the page is open: one notice', await until(`document.querySelectorAll('.grab-notice').length === 1`));
const n1 = await ev(`(() => { const n = document.querySelector('.grab-notice'); return { text: n.textContent, key: n.dataset.key, btn: n.querySelector('button.primary').textContent }; })()`);
check('notice says what was grabbed and asks', n1.text.includes('抢到 TPU v6e1') && n1.text.includes('grab-tpu-1') && n1.text.includes('部署插件？') && n1.btn === '部署插件', JSON.stringify(n1));
await shot(join(out, 'notice-shot.png'));
await clip('notice.png', '.grab-notice');
await noOverflow('with the notice');
// the same status again (an event after a reconnect): no second notice
await ev(`fetch('/mock/push?event=status&data=' + encodeURIComponent(JSON.stringify({ account: 'default', status: state.statuses.default })))`);
await sleep(600);
check('the same machine again: still one notice', (await ev(`document.querySelectorAll('.grab-notice').length`)) === 1);
await ev(`(document.querySelector('.grab-notice button.primary').click(), true)`);
check('notice button opens the dialog of the new machine', await until(`document.querySelector('.pd-modal h2') && document.querySelector('.pd-modal h2').textContent.includes('grab-tpu-1')`));
const rows1 = await ev(`Array.from(document.querySelectorAll('.pd-modal .pd-row')).map((r) => [r.querySelector('.pd-name').textContent, r.querySelector('input').checked, r.querySelector('input').disabled])`);
check('exactly one plugin can run on the TPU: preselected (MOSS needs a GPU)', JSON.stringify(rows1) === JSON.stringify([['MOSS 生图', false, true], ['语音实验', true, false]]), JSON.stringify(rows1));
check('the notice is gone once its dialog opens', (await ev(`document.querySelectorAll('.grab-notice').length`)) === 0);
await cancelTop();
await sleep(300);
check('nothing was deployed by itself', (await mock('deploys')).deploys.length === 0);
// a GPU: two plugins fit, none preselected; closing the notice just closes it
await mock('grab?account=default&name=grab-gpu-2&label=' + encodeURIComponent('GPU T4（高内存）'));
check('a second grab: its own notice', await until(`document.querySelectorAll('.grab-notice').length === 1 && document.querySelector('.grab-notice').dataset.key === 'default/grab-gpu-2'`));
await ev(`(document.querySelector('.grab-notice button.primary').click(), true)`);
await until(`document.querySelector('.pd-modal h2') && document.querySelector('.pd-modal h2').textContent.includes('grab-gpu-2')`);
const rows2 = await ev(`Array.from(document.querySelectorAll('.pd-modal .pd-row')).map((r) => [r.querySelector('.pd-name').textContent, r.querySelector('input').checked])`);
check('two plugins fit a GPU: none preselected', rows2.length === 2 && rows2.every((r) => !r[1]), JSON.stringify(rows2));
await cancelTop();
await sleep(300);
await mock('grab?account=default&name=grab-gpu-3&label=' + encodeURIComponent('GPU L4'));
await until(`document.querySelectorAll('.grab-notice').length === 1`);
await ev(`(document.querySelector('.grab-notice-close').click(), true)`);
check('× closes the notice, and it does not come back', (await ev(`document.querySelectorAll('.grab-notice').length`)) === 0);
await sleep(500);
check('still nothing deployed', (await mock('deploys')).deploys.length === 0);

// ---------- the generated page: the picker and a deploy from it ----------
await ev(`(document.getElementById('create-sub-p-moss-image').click(), true)`);
await until(`document.querySelector('[data-plugin=moss-image] [data-part=machines] .gen-mrow')`);
await sleep(1000);
// the page's machines: a row each, a radio button picks one (static/components.js machineBar)
const picked = `((document.querySelector('[data-plugin=moss-image] .gen-mrow input:checked') || {}).value || '')`;
const pickedText = `(() => { const r = document.querySelector('[data-plugin=moss-image] .gen-mrow.on'); return r ? r.querySelector('.gen-mname').textContent + ' · ' + r.querySelector('.mon-state').textContent : ''; })()`;
const opts = await ev(`Array.from(document.querySelectorAll('[data-plugin=moss-image] .gen-mrow')).map((r) => [r.dataset.key, r.querySelector('.gen-mname').textContent + ' · ' + r.querySelector('.mon-state').textContent])`);
check('picker lists every held machine (6), the undeployed marked 未部署', opts.length === 6 && opts.filter((o) => o[1].endsWith('未部署')).length === 4 && !opts[0][1].includes('未部署'), JSON.stringify(opts));
check('A100 still selected (a deployed machine, as before)', (await ev(picked)) === A100 && (await ev(`PAGES.get('moss-image').ready()`)));
// pick the G4: its row's radio button
await ev(`(document.querySelector('[data-plugin=moss-image] .gen-mrow[data-key="' + ${JSON.stringify(G4)} + '"] input').click(), true)`);
await sleep(500);
const bar = `document.querySelector('[data-plugin=moss-image] .gen-note:not([data-part])')`;
const g4 = await ev(`(() => { const n = ${bar}; const v = n.querySelector('[data-part=variant]'); const b = n.querySelector(':scope > button'); return { hidden: n.hidden, seen: n.getClientRects().length > 0, text: n.querySelector('span').textContent, btn: b.hidden ? '' : b.textContent, btnOff: b.disabled, vhidden: v.closest('label').hidden, variant: v.value, opts: Array.from(v.options).map((o) => o.value), auto: state.machines.find((m) => m.session === 'grab-1765344444').auto_variants['moss-image'], state: document.querySelector('[data-plugin=moss-image] [data-part=state]').textContent }; })()`);
check('G4 selected: 在这台上部署「MOSS 生图」 with the automatic 规格 shown (the note can be seen)', !g4.hidden && g4.seen && g4.btn === '在这台上部署「MOSS 生图」' && !g4.btnOff && !g4.vhidden && g4.variant === g4.auto && g4.opts.length === 2, JSON.stringify(g4));
await clip('picker-undeployed.png', '[data-plugin=moss-image] .gen-note:not([data-part])', 60);
await noOverflow('page, undeployed machine');
const other = g4.opts.find((o) => o !== g4.variant);
await ev(`(() => { const v = document.querySelector('[data-plugin=moss-image] [data-part=variant]'); const w = v.closest('.mem-select'); const i = Array.from(v.options).findIndex((o) => o.value === ${JSON.stringify(other)}); w.querySelector('.mem-select-btn').click(); w.querySelectorAll('.mem-select-list li')[i].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; })()`);
await sleep(200);
await ev(`(${bar}.querySelector(':scope > button').click(), true)`);
check('deploying: the API call carries the changed 规格', await until(`true`) && await (async () => {
  for (let i = 0; i < 20; i++) { const d = (await mock('deploys')).deploys; if (d.length) { check('deploy body', d.length === 1 && d[0].session === 'grab-1765344444' && d[0].plugin === 'moss-image' && d[0].variant === other, JSON.stringify(d)); return true; } await sleep(200); }
  return false;
})());
check('while it deploys: the page shows the step, the bar; machine stays selected', await until(`${bar}.textContent.includes('正在部署') && !${bar}.querySelector('.gen-note-meter').hidden`));
await mock('instance?account=default&session=grab-1765344444&plugin=moss-image&progress=40&step=' + encodeURIComponent('下载模型'));
check('progress follows', await until(`${bar}.textContent.includes('下载模型（40%）') && ${bar}.querySelector('.gen-note-meter .fill').style.width === '40%'`));
await clip('picker-deploying.png', '[data-plugin=moss-image] .gen-note:not([data-part])', 60);
await noOverflow('page, deploying');
check('the machine in the picker is marked 部署中', (await ev(pickedText)).includes('部署中（40%）'));
await mock('instance?account=default&session=grab-1765344444&plugin=moss-image&phase=ready');
check('ready: the machine is still selected and the page is usable', await until(`${picked} === ${JSON.stringify(G4)} && PAGES.get('moss-image').ready() && ${bar}.hidden`));
const rd = await ev(`({ state: document.querySelector('[data-plugin=moss-image] [data-part=state]').textContent, open: !document.querySelector('[data-plugin=moss-image] [data-part=open]').hidden, label: ${pickedText} })`);
check('ready: 运行中 chip, 打开界面, no mark on the picker label', rd.state.includes('运行中') && rd.open && !rd.label.includes('部署'), JSON.stringify(rd));
await shot(join(out, 'page-ready.png'));
await noOverflow('page, ready');
// the 插件 page's deploy of an already deployed plugin keeps working: back to A100 as before
await ev(`PAGES.get('moss-image').selectMachine(${JSON.stringify(A100)})`);
await sleep(300);
check('A100 again: ready, bar quiet', await ev(`PAGES.get('moss-image').ready() && ${bar}.hidden`));

// ---------- 插件 page: 插件声明 and 实际占用 ----------
await ev(`(activateTab('plugins'), history.replaceState(null, '', '#plugins'), true)`);
await sleep(600);
const pm = (key) => `document.querySelector('#pm-list .pm-machine[data-key="${key}"]')`;
const rowsOf = (key) => ev(`Array.from(${pm(key)}.querySelectorAll('.pm-vram')).map((r) => [r.querySelector('.pm-vram-k').textContent, r.querySelector('.pm-vram-text').textContent, !r.querySelector('.meter').hidden, r.querySelector('.meter .fill').style.width])`);
const v1 = await rowsOf(A100);
check('A100: two clearly distinct rows, 插件声明 and 实际占用', v1.length === 2 && v1[0][0] === '插件声明' && v1[1][0] === '实际占用' && v1[0][1] !== v1[1][1], JSON.stringify(v1));
check('A100: the live figure from the probe, with a bar', /^\d+(\.\d)? GB \/ 共 40 GB$/.test(v1[1][1]) && v1[1][2], JSON.stringify(v1[1]));
const v2 = await rowsOf(G4);
check('G4: no probe data, the row says so', v2[1][0] === '实际占用' && v2[1][1].includes('没有探针数据') && !v2[1][2], JSON.stringify(v2));
await clip('plugins-vram.png', `#pm-list .pm-machine[data-key="${A100}"] .pm-head`, 400);
await clip('plugins-vram-block.png', `#pm-list .pm-machine[data-key="${A100}"]`);
// the probe reports a higher figure: both pages follow
const before = v1[1][1];
await ev(`fetch('/mock/push?event=probe&data=' + encodeURIComponent(JSON.stringify({ account: 'default', session: 'grab-1765341021', sample: { session: 'grab-1765341021', ts: Date.now(), cpu: 40, cores: 12, load1: 4, mem_used: 1e10, mem_total: 8e10, disk_used: 1e10, disk_total: 2e11, gpus: [{ index: 0, name: 'A100', util: 90, mem_used: 39000, mem_total: 40960, temp: 60, power: 300 }] } })))`);
check('a new probe sample moves the figure (插件 page)', await until(`${pm(A100)}.querySelectorAll('.pm-vram')[1].querySelector('.pm-vram-text').textContent === '38.1 GB / 共 40 GB'`), before);
const warn = await ev(`${pm(A100)}.querySelectorAll('.pm-vram')[1].querySelector('.meter').className`);
check('near full: the bar turns warn', warn.includes('warn'), warn);
await ev(`(activateTab('dashboard'), history.replaceState(null, '', '#dashboard'), true)`);
await sleep(1200);
check('the 状态 page follows too', (await ev(`${held(A100)}.querySelector('.held-vram').textContent`)) === '实际占用 38.1 / 40 GB');
await clip('state-vram.png', `#held-list .held-item[data-key="${A100}"]`);
await noOverflow('状态, end');

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) console.log(r[0], '-', r[1], r[2] ? `| ${r[2].slice(0, 300)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
