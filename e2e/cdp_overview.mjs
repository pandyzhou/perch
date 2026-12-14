// Checks the panel on the mock: overview, machines, the 创作 tab (its sub-pages, the 插件 page's
// machines, the generated MOSS page), the other tabs, deep links.
// Ported from cdp_overview.legacy.mjs: the image page is the generated one (pane `page`, PAGES.get('moss-image'), its elements by
// [data-plugin=moss-image] plus classes and [data-part]); the panes are page/placeholder/library/plugins; #gen leads to the
// page; the paths come from the page's runner; GEN.machine = null -> page.selectMachine(''); voice-lab's placeholder text is new.
// usage: node cdp_overview.mjs <out-dir> [phone] [dark]   (mock: MOCK_MACHINES=2 MOCK_WORK_MACHINE=1, fresh)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(phone ? 9351 : 9352, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1.5 });
const { send, ev, shot, fullShot } = b;
const results = [];
const check = (name, ok, detail = '') => results.push([ok ? 'PASS' : 'FAIL', name, detail]);
const ready = async () => {
  for (let i = 0; i < 60; i++) {
    // a read that lands while the page is still loading throws ("Inspected target navigated"): try again
    try { if (await ev(`!!document.querySelector('.tabs button') && !document.getElementById('app-view').classList.contains('hidden') && document.querySelectorAll('#acct-list .acct-item').length > 0 && typeof state !== 'undefined' && !!state.plugins && !!state.machines`)) return; } catch (_) { /* loading */ }
    await sleep(250);
  }
};
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.removeItem('cg-page:moss-image:machine'); localStorage.removeItem('cg-gen-machine'); } catch (e) {}` });
await send('Page.navigate', { url: `http://127.0.0.1:${process.env.MOCK_PORT || 18080}/` });
await ready();
await sleep(1000);
await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);
const clip = async (file, sel, pad = 10) => {
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: e.left + scrollX, y: e.top + scrollY, w: e.width, h: e.height }; })()`);
  const vw = phone ? 390 : 1200;
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  const res = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: Math.min(vw - x, r.w + 2 * pad), height: r.h + 2 * pad, scale: 1 } });
  writeFileSync(join(out, file), Buffer.from(res.data, 'base64'));
};
const tab = (sub) => ev(`(activateTab(${JSON.stringify(sub)}), history.replaceState(null, '', '#' + ${JSON.stringify(sub)}), true)`);
const block = (key) => `document.querySelector('#pm-list .pm-machine[data-key="${key}"]')`;
const A100 = 'default/grab-1765341021';
const G4 = 'default/grab-1765344444';
const T4 = 'awork1234/grab-1765362222';
const confirmOk = () => ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); m.querySelector('button[type=submit]').click(); return true; })()`);
const cancelTop = () => ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); m.querySelector('.row.end button[type=button]').click(); return true; })()`);

// ---------- 状态 ----------
check('no account bar', !(await ev(`!!document.querySelector('.account-bar')`)));
const accts = await ev(`Array.from(document.querySelectorAll('#acct-list .acct-item')).map((el) => [el.querySelector('.acct-name').textContent, el.querySelector('.acct-phase').textContent, Array.from(el.querySelectorAll('.acct-buttons button')).map((x) => x.textContent).join('|'), '', '', el.querySelector('.acct-cu').textContent, el.querySelector('.acct-grab').hidden ? '' : el.querySelector('.acct-grab').textContent])`);
check('two account blocks', accts.length === 2, JSON.stringify(accts));
check('the blocks start and stop nothing (that is on 抢机): only 登录与凭证', accts.length === 2 && accts.every((a) => a[2] === '登录与凭证'), JSON.stringify(accts.map((a) => a[2])));
check('second (grabbing): its grab line', accts[1] && accts[1][6].includes('第 6 轮'), JSON.stringify(accts[1]));
check('状态 has no log card any more (it is on 抢机)', !(await ev(`!!document.querySelector('#tab-dashboard #log-box')`)) && (await ev(`!!document.querySelector('#tab-config #log-box')`)));
check('compute units in the blocks', accts[0] && accts[0][5].includes('余额 2,114.18') && accts[1][5].includes('未登录'), accts.map((a) => a[5]).join(' | '));
const held = await ev(`Array.from(document.querySelectorAll('#held-list .held-item')).map((el) => [el.dataset.key, el.querySelector('.held-acc').textContent, Array.from(el.querySelectorAll('.held-plugins span')).map((s) => s.textContent).join('|')])`);
check('three machines of both accounts, tagged', held.length === 3 && held.every((h) => h[1]), JSON.stringify(held));
check('held machines: a 插件 line each (running, failed, none, deploying)',
  held[0][2] === 'MOSS 生图 运行中|语音实验 失败' && held[1][2] === '未部署' && held[2][2] === 'MOSS 生图 部署中', JSON.stringify(held.map((h) => h[2])));
await fullShot(join(out, 'dashboard.png'));

// ---------- 创作: the sub-pages ----------
check('the main tab is 创作, no 生图', await ev(`!!document.querySelector('.tabs button[data-tab="create"]') && !document.querySelector('.tabs button[data-tab="gen"]') && document.querySelector('.tabs button[data-tab="create"]').textContent === '创作'`));
const nav = await ev(`({ list: document.getElementById('create-sub').getAttribute('role'), subs: Array.from(document.querySelectorAll('#create-sub [data-sub]')).map((x) => [x.dataset.sub, x.textContent]) })`);
check('sub-nav: the enabled plugins, then 素材库 and 插件', nav.list === 'tablist' && JSON.stringify(nav.subs.map((x) => x[0])) === JSON.stringify(['create/moss-image', 'create/voice-lab', 'library', 'plugins'])
  && nav.subs[0][1] === 'MOSS 生图' && nav.subs[2][1] === '素材库' && nav.subs[3][1] === '插件', JSON.stringify(nav));

// ---------- 插件: the machines ----------
await tab('plugins');
await sleep(500);
const blocks = await ev(`Array.from(document.querySelectorAll('#pm-list .pm-machine')).map((x) => x.dataset.key)`);
check('插件 page: a block per held machine', JSON.stringify(blocks) === JSON.stringify([A100, G4, T4]), JSON.stringify(blocks));
const a100 = await ev(`(() => { const bl = ${block(A100)}; return { agent: bl.querySelector('.pm-agent').textContent, vram: bl.querySelector('.pm-vram-text').textContent, meter: bl.querySelector('.pm-vram .meter').className, fill: bl.querySelector('.pm-vram .fill').style.width,
  rows: Array.from(bl.querySelectorAll('.pm-inst')).map((r) => ({ p: r.dataset.plugin, phase: r.querySelector('.pm-phase').textContent, variant: r.querySelector('.pm-variant').textContent, open: !r.querySelector('.pm-open').hidden, buttons: Array.from(r.querySelectorAll('.pm-inst-buttons button')).filter((x) => !x.hidden).map((x) => x.textContent), changed: !r.querySelector('.pm-changed').hidden, err: r.querySelector('.pm-error').hidden ? '' : r.querySelector('.pm-error-line').textContent, more: !r.querySelector('.pm-error-more').hidden, times: r.querySelector('.pm-times').textContent })) }; })()`);
check('A100: agent connected, VRAM 38 / 40 GB, near full', a100.agent === '代理程序已连接' && a100.vram.includes('38 GB') && a100.vram.includes('40 GB') && a100.meter.includes('warn') && a100.fill === '95%', JSON.stringify(a100));
const moss = a100.rows.find((r) => r.p === 'moss-image') || {};
const voice = a100.rows.find((r) => r.p === 'voice-lab') || {};
check('A100: MOSS 生图 running (高画质): 打开界面, 日志, 重新部署, 停止; changed note; start and ready times', moss.phase === '运行中' && moss.variant === '高画质' && moss.open
  && JSON.stringify(moss.buttons) === JSON.stringify(['打开界面', '日志', '重新部署', '停止']) && moss.changed && moss.times.includes('就绪于') && moss.times.includes('开始于'), JSON.stringify(moss));
check('A100: 语音实验 failed: last line of the error, 展开, no 打开界面 (no web UI)', voice.phase === '失败' && voice.err.startsWith('RuntimeError: CUDA out of memory') && voice.more && !voice.open, JSON.stringify(voice));
await ev(`(${block(A100)}.querySelector('.pm-inst[data-plugin="voice-lab"] .pm-error-more').click(), true)`);
const full = await ev(`(() => { const r = ${block(A100)}.querySelector('.pm-inst[data-plugin="voice-lab"]'); return { shown: !r.querySelector('.pm-error-full').hidden, text: r.querySelector('.pm-error-full').textContent, btn: r.querySelector('.pm-error-more').textContent }; })()`);
check('展开 shows the whole error', full.shown && full.text.includes('Traceback') && full.btn === '收起', JSON.stringify(full).slice(0, 200));
const g4 = await ev(`(() => { const bl = ${block(G4)}; return { agent: bl.querySelector('.pm-agent').textContent, vram: bl.querySelector('.pm-vram-text').textContent, meter: bl.querySelector('.pm-vram .meter').hidden, none: !bl.querySelector('.pm-none').hidden, update: !bl.querySelector('.pm-update').hidden }; })()`);
check('G4: 显存未知, agent not started, nothing deployed', g4.vram.startsWith('显存未知') && g4.meter && g4.none && g4.agent === '代理程序未启动' && !g4.update, JSON.stringify(g4));
const t4 = await ev(`(() => { const bl = ${block(T4)}; const r = bl.querySelector('.pm-inst'); return { update: !bl.querySelector('.pm-update').hidden, note: bl.querySelector('.pm-agent-note').textContent, phase: r.querySelector('.pm-phase').textContent, step: r.querySelector('.pm-step').hidden ? '' : r.querySelector('.pm-step-text').textContent, pct: r.querySelector('.pm-pct').textContent, meter: !r.querySelector('.pm-meter').hidden, fill: r.querySelector('.pm-meter .fill').style.width }; })()`);
check('T4: 更新代理程序 offered; deploying with its step and a 62% bar', t4.update && t4.note.includes('新版本') && t4.phase === '部署中' && t4.step.includes('下载模型') && t4.pct === '62%' && t4.meter && t4.fill === '62.4%', JSON.stringify(t4));
await fullShot(join(out, 'plugins.png'));

// the log of a deployment
await ev(`(${block(A100)}.querySelector('.pm-inst[data-plugin="moss-image"] .pm-log').click(), true)`);
await sleep(600);
const log1 = await ev(`(() => { const m = document.querySelector('.lg-modal'); return m && { title: m.querySelector('h2').textContent, tabs: Array.from(m.querySelectorAll('[data-log]')).map((x) => x.textContent), text: m.querySelector('.lg-text').textContent }; })()`);
check('日志: a dialog with the panel log first', log1 && log1.title.includes('MOSS 生图') && JSON.stringify(log1.tabs) === JSON.stringify(['面板记录', '安装', '服务', '后台']) && log1.text.includes('开始部署「MOSS 生图」'), JSON.stringify(log1));
await ev(`(document.querySelector('.lg-modal [data-log="service"]').click(), true)`);
await sleep(200);
const log2 = await ev(`document.querySelector('.lg-modal .lg-text').textContent`);
check('日志: the machine\'s service log', log2.includes('Starting server'), log2);
await clip('log-dialog.png', '.lg-modal');
await ev(`(document.querySelector('.lg-modal .trend-head button').click(), true)`);
await sleep(200);

// redeploy: the variant it runs with is offered again
await ev(`(${block(A100)}.querySelector('.pm-inst[data-plugin="moss-image"] .pm-redeploy').click(), true)`);
await sleep(400);
const re = await ev(`(() => { const m = document.querySelector('.modal'); const s = m && m.querySelector('select'); return m && { title: m.querySelector('h2').textContent, value: s && s.value, ok: m.querySelector('button[type=submit]').textContent }; })()`);
check('重新部署: dialog with the current variant preselected', re && re.title.includes('重新部署') && re.value === 'quality' && re.ok === '重新部署', JSON.stringify(re));
await cancelTop();
await sleep(200);

// stop, with a confirmation; the event takes the row away
await ev(`(${block(A100)}.querySelector('.pm-inst[data-plugin="voice-lab"] .pm-stop').click(), true)`);
await sleep(400);
const ask = await ev(`(() => { const m = document.querySelector('.modal'); return m ? m.querySelector('.modal-msg').textContent : ''; })()`);
await confirmOk();
await sleep(900);
const after = await ev(`Array.from(${block(A100)}.querySelectorAll('.pm-inst')).map((r) => r.dataset.plugin)`);
check('停止: asks first, then the row goes (event)', ask.includes('停止 grab-1765341021 上的「语音实验」') && JSON.stringify(after) === '["moss-image"]', `${ask} ${JSON.stringify(after)}`);

// the agent: update
await ev(`(${block(T4)}.querySelector('.pm-update').click(), true)`);
await sleep(300);
const inst1 = await ev(`${block(T4)}.querySelector('.pm-agent').textContent`);
await sleep(1200);
const inst2 = await ev(`({ chip: ${block(T4)}.querySelector('.pm-agent').textContent, update: !${block(T4)}.querySelector('.pm-update').hidden })`);
check('更新代理程序: starting, then connected and up to date (events)', inst1 === '正在启动代理程序' && inst2.chip === '代理程序已连接' && !inst2.update, `${inst1} ${JSON.stringify(inst2)}`);

// ---------- the other tabs ----------
await ev(`(document.querySelector('.tabs button[data-tab="terminal"]').click(), true)`);
await sleep(400);
const term = await ev(`({ buttons: document.querySelectorAll('#term-machines .mon-machine').length, tags: Array.from(document.querySelectorAll('#term-machines .tag')).map((t) => t.textContent), target: document.getElementById('term-target').textContent })`);
check('terminal lists the three machines with accounts', term.buttons === 3 && term.tags.length === 3, JSON.stringify(term));
await ev(`(document.querySelectorAll('#term-machines .mon-machine')[2].click(), true)`);
await sleep(200);
check('terminal picks the second account machine', (await ev(`document.getElementById('term-target').textContent`)).includes('工作号'));
await ev(`(document.querySelector('.tabs button[data-tab="credentials"]').click(), true)`);
await sleep(400);
const chips = await ev(`Array.from(document.querySelectorAll('#account-list .account-chip')).map((c) => [c.textContent, c.classList.contains('active')])`);
check('account tab: two chips, one active', chips.length === 2 && chips.filter((c) => c[1]).length === 1, JSON.stringify(chips));
check('account tab: says plugins and the 素材库 are shared', (await ev(`document.querySelector('#tab-credentials .card p.muted').textContent`)).includes('插件和素材库'));
await ev(`(document.querySelectorAll('#account-list .account-chip')[1].click(), true)`);
await sleep(500);
check('account tab: second account selected, name field follows', (await ev(`document.getElementById('acc-name').value`)) === '工作号' && (await ev(`document.querySelector('input[name=auth-mode]:checked') && document.querySelector('input[name=auth-mode]:checked').value`)) === 'adc');
check('no 会话 tab: no button, no pane', (await ev(`Array.from(document.querySelectorAll('.tabs button')).filter((b) => b.dataset.tab === 'sessions' || b.textContent.trim() === '会话').length`)) === 0 && (await ev(`!document.getElementById('tab-sessions')`)));
await ev(`(document.querySelector('.tabs button[data-tab="config"]').click(), true)`);
await sleep(400);
check('抢机 (was 任务配置): the shared settings and the account row', (await ev(`document.querySelector('.tabs button[data-tab="config"]').textContent`)) === '抢机' && (await ev(`document.querySelectorAll('#cand-list tr').length`)) >= 1
  && (await ev(`document.querySelector('#tab-config').textContent`)).includes('所有账号共用') && (await ev(`!!document.querySelector('#tab-config .grab-run #btn-grab-start') && document.querySelector('.cand-table thead').textContent.includes('账号')`)));
check('no 通知 tab (webhooks are gone)', await ev(`!document.querySelector('.tabs button[data-tab="webhook"]') && !document.getElementById('tab-webhook') && !Array.from(document.querySelectorAll('.tabs button')).some((x) => x.textContent.trim() === '通知')`));

// ---------- 创作: the main button returns to the last sub-page ----------
await ev(`(document.querySelector('.tabs button[data-tab="create"]').click(), true)`);
await sleep(300);
check('main button returns to the last sub-page (插件)', (await ev(`document.getElementById('create-sub-plugins').getAttribute('aria-selected')`)) === 'true' && (await ev('location.hash')) === '#plugins');

// ---------- the generated image page ----------
await ev(`(document.getElementById('create-sub-p-moss-image').click(), true)`);
await sleep(1200);
const gen = await ev(`({ opts: Array.from(document.querySelectorAll('[data-plugin=moss-image] .gen-mrow')).map((r) => [r.dataset.key, r.querySelector('.gen-mname').textContent + ' · ' + r.querySelector('.mon-state').textContent]), value: ((document.querySelector('[data-plugin=moss-image] .gen-mrow input:checked') || {}).value || ''), ready: PAGES.get('moss-image').ready(), state: document.querySelector('[data-plugin=moss-image] [data-part=state]').textContent, title: document.querySelector('[data-plugin=moss-image] h2').textContent, open: document.querySelector('[data-plugin=moss-image] [data-part=open]').hidden ? '' : document.querySelector('[data-plugin=moss-image] [data-part=open]').textContent, hash: location.hash })`);
check('image page: its sub-page, titled by the plugin, hash', gen.title === 'MOSS 生图' && gen.hash === '#create/moss-image', JSON.stringify(gen));
check('image page: picker lists every held machine, undeployed ones marked', gen.opts.length === 3 && gen.opts[0][0] === A100 && !gen.opts[0][1].includes('未部署') && gen.opts[1][1].endsWith('未部署') && gen.opts[2][1].includes('部署中'), JSON.stringify(gen.opts));
check('image page: that machine taken, ready, 打开 ComfyUI offered', gen.value === A100 && gen.ready && gen.state.includes('运行中') && gen.open === '打开 ComfyUI', JSON.stringify(gen));
const paths = `(() => { const r = PAGES.get('moss-image').runner; return [r.base(), r.url.libFile(r.libPath('gen/x.png')), r.url.inputThumb('cg_a.png')].join(' '); })()`;
check('image page: base, library and upload paths (the page\'s runner)', (await ev(paths))
  === '/p/default/grab-1765341021/moss-image /api/library/file?path=generated%2Fmoss-image%2Fgen%2Fx.png /api/library/thumb?path=uploads%2Fcg_a.png&v=0', await ev(paths));
check('image page: extra models (LoRA trigger words) come from the plugin\'s settings', (await ev(`PAGES.get('moss-image').setting('extra_models').map((m) => m.filename).join()`)) === 'style21-lokr-f8-step18500-comfy.safetensors');
await shot(join(out, 'gen.png'));
// the selected machine's deployment goes away: the page asks to pick again, no automatic switch
await ev(`(() => { window.__machines = JSON.stringify(state.machines); state.machines.forEach((m) => { m.instances = m.instances.filter((i) => !(m.session === 'grab-1765341021' && i.plugin === 'moss-image')); }); pageOnMachines(); return true; })()`);
await sleep(300);
const gone = await ev(`({ value: ((document.querySelector('[data-plugin=moss-image] .gen-mrow input:checked') || {}).value || ''), label: (() => { const r = document.querySelector('[data-plugin=moss-image] .gen-mrow.on'); return r ? r.querySelector('.gen-mname').textContent + ' · ' + r.querySelector('.mon-state').textContent : ''; })(), ready: PAGES.get('moss-image').ready(), note: document.querySelector('[data-plugin=moss-image] .gen-note:not([data-part])').textContent })`);
check('deployment gone: still selected, marked 未部署, page offers to deploy there', gone.value === A100 && gone.label.includes('未部署') && !gone.ready && gone.note.includes('还没有部署'), JSON.stringify(gone));
await shot(join(out, 'gen-gone.png'));
// nothing runs anywhere: the note offers the deploy on the selected machine (no detour to the 插件 page)
await ev(`(() => { state.machines.forEach((m) => { m.instances = []; }); PAGES.get('moss-image').selectMachine(''); pageOnMachines(); return true; })()`);
await sleep(300);
const note = await ev(`(() => { const n = document.querySelector('[data-plugin=moss-image] .gen-note:not([data-part])'); const b = n.querySelector(':scope > button'); return { hidden: b.hidden, text: b.textContent, key: b.dataset.key || '', fresh: !!b.dataset.fresh, note: n.querySelector('span').textContent }; })()`);
check('nothing deployed, several machines: 在这台上部署 on a selected machine, no 插件-page detour', !note.hidden && note.text === '在这台上部署「MOSS 生图」' && !!note.key && note.fresh && !note.note.includes('在「插件」页'), JSON.stringify(note));
await ev(`(() => { state.machines = JSON.parse(window.__machines); machinesChanged(); return true; })()`);

// ---------- the sub-pages, the dots ----------
await ev(`(document.getElementById('create-sub-library').click(), true)`);
await sleep(600);
const lib = await ev(`({ hash: location.hash, panes: ['page','placeholder','library','plugins'].filter((p) => !document.getElementById('create-pane-' + p).classList.contains('hidden')), sel: document.getElementById('create-sub-library').getAttribute('aria-selected'), main: document.querySelector('.tabs button.active').dataset.tab, visible: PAGES.get('moss-image').visible(), shown: !PAGES.get('moss-image').el.hidden })`);
check('素材库 click: only its pane, hash, main stays 创作, jobs keep updating', lib.hash === '#library' && lib.panes.join() === 'library' && lib.sel === 'true' && lib.main === 'create' && lib.visible && !lib.shown, JSON.stringify(lib));
await ev(`(document.getElementById('create-sub-p-voice-lab').click(), true)`);
await sleep(300);
const ph = await ev(`({ panes: ['page','placeholder','library','plugins'].filter((p) => !document.getElementById('create-pane-' + p).classList.contains('hidden')), name: document.getElementById('cp-name').textContent, note: document.querySelector('.cp-note').textContent })`);
check('another plugin: the placeholder page, saying it has no page spec', ph.panes.join() === 'placeholder' && ph.name === '语音实验' && ph.note === '这个插件没有页面描述（plugin.yaml 里没有 page: 一段），这里只显示它部署在哪里。', JSON.stringify(ph));
const mintRgb = await ev(`(() => { const t = document.createElement('i'); t.style.background = 'var(--mint)'; document.body.append(t); const c = getComputedStyle(t).backgroundColor; t.remove(); return c; })()`);
const dot = await ev(`(() => { const b = document.getElementById('create-sub-plugins'); const d = b.querySelector('.dot'); return { hidden: d.hidden, cls: d.className, bg: getComputedStyle(d).backgroundColor, title: b.title, moss: document.querySelector('#create-sub-p-moss-image .dot').className }; })()`);
check('插件 dot: mint, "1 台运行中"; the plugin\'s own dot too', !dot.hidden && dot.cls.includes('on') && dot.bg === mintRgb && dot.title === '1 台运行中' && dot.moss.includes('on'), JSON.stringify(dot) + ' mint=' + mintRgb);
await ev(`(() => { state.machines.forEach((m) => m.instances.forEach((i) => { if (i.phase === 'ready') i.phase = 'failed'; })); renderCreateDots(); return true; })()`);
const dot2 = await ev(`(() => { const b = document.getElementById('create-sub-plugins'); const d = b.querySelector('.dot'); return { hidden: d.hidden, cls: d.className, anim: getComputedStyle(d).animationName, title: b.title }; })()`);
check('dot: blue and pulsing when one deploys and none runs', !dot2.hidden && dot2.cls.includes('busy') && dot2.title.includes('部署中'), JSON.stringify(dot2));
await ev(`(() => { state.machines.forEach((m) => m.instances.forEach((i) => { i.phase = 'failed'; })); renderCreateDots(); return true; })()`);
check('dot: coral when the only ones failed', (await ev(`document.querySelector('#create-sub-plugins .dot').className`)).includes('err'));
await ev(`(() => { state.machines.forEach((m) => { m.instances = []; }); renderCreateDots(); return true; })()`);
check('dot: none when nothing is deployed', await ev(`document.querySelector('#create-sub-plugins .dot').hidden && !document.getElementById('create-sub-plugins').title`));
await ev(`(() => { state.machines = JSON.parse(window.__machines); machinesChanged(); return true; })()`);

// ---------- deep links after a reload, the old ones too ----------
for (const [h, want, pane] of [['create/moss-image', 'create/moss-image', 'page'], ['library', 'library', 'library'], ['plugins', 'plugins', 'plugins'],
  ['gen', 'create/moss-image', 'page'], ['gallery', 'library', 'library'], ['comfy', 'plugins', 'plugins'], ['create/voice-lab', 'create/voice-lab', 'placeholder']]) {
  await send('Page.navigate', { url: `http://127.0.0.1:${process.env.MOCK_PORT || 18080}/#` + h });
  await sleep(400);
  await send('Page.reload');
  await ready();
  await sleep(600);
  const dl = await ev(`({ sel: Array.from(document.querySelectorAll('#create-sub [role=tab]')).filter((x) => x.getAttribute('aria-selected') === 'true').map((x) => x.dataset.sub), panes: ['page','placeholder','library','plugins'].filter((x) => !document.getElementById('create-pane-' + x).classList.contains('hidden')), main: document.querySelector('.tabs button.active').dataset.tab, hash: location.hash })`);
  check(`deep link #${h} shows ${want}`, dl.sel.join() === want && dl.panes.join() === pane && dl.main === 'create' && dl.hash === `#${want}`, JSON.stringify(dl));
}

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) console.log(r[0], '-', r[1], r[2] ? `| ${r[2].slice(0, 300)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
