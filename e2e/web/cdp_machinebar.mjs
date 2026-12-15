// The machine bar of a plugin's page (web/src/pages/create/MachineBar.tsx), both branches, on the chat page (the only page that draws it today).
// The branch of a plugin with an interface of its own (ComfyUI) is played by giving the chat plugin one in the page's store (`web_ui: { title }`
// and a `web_ui_hint` in its page spec): every held machine is a row (a radio button, the name, the state, 打开界面), the hint above them with
// 打开界面 and 知道了, the legend. The assertions of the old e2e/cdp_machines.mjs that fit are moved over (the moss-image page itself is not
// there yet: the generated page's check will compare the rows with the old page). Then the pieces of the one-picker branch that were missing:
// the queue count and 打开界面.
// The mock holds three machines (MOCK_MACHINES=3); the plugin's deployments are set in the page's store (setInst), the `instance` event is
// played once through the mock's /mock/push.
// usage: MOCK_CHAT=1 MOCK_MACHINES=3 node web/cdp_machinebar.mjs <out-dir> [phone] [dark]   (mock: fresh, MOCK_WEB_DIST=<the built page>, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, browser, sleep } from '../cdplib.mjs';
import { checks, pageSetup, untilFn } from './checklib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, shot } = b;
const ev = async (expr) => { try { return await b.ev(expr); } catch (e) { console.log('FAIL (expression):', expr.slice(0, 300).replace(/\s+/g, ' ')); throw e; } };
const { check, summary } = checks();
const untilRaw = untilFn((expr) => b.ev(`!!(${expr})`));
const until = (expr, ms, step) => (typeof expr === 'string' ? untilRaw(expr, ms, step) : Promise.resolve(false));

const js = (s) => JSON.stringify(s);
const CG = 'window.__cg.store.getState()';
const CTL = `window.__cg.chat.controller('llama-chat')`;
const ST = `${CTL}.store.getState()`;
const q = (s) => `document.querySelector(${js(s)})`;
const qa = (s) => `Array.from(document.querySelectorAll(${js(s)}))`;
const text = (s) => ev(`(() => { const e = ${q(s)}; return e ? e.textContent : null; })()`);
const emit = (event, data) => ev(`fetch('/mock/push?event=${event}&data=' + encodeURIComponent(${js(JSON.stringify(data))})).then(() => true)`);
const server = (path) => fetch(`${BASE}${path}`).then((r) => r.json());
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0])).map((r) => [r[1], r[0], r[2]])`);
const PAGE = '[data-part=page][data-plugin=llama-chat]';
const BAR = `${PAGE} [data-part=machine-bar]`;
const ROWS = `${PAGE} [data-part=machines]`;
const ROW = (key) => `${ROWS} [data-part=machine-row][data-key=${js(key)}]`;
const TIP = `${PAGE} [data-part=webui-tip]`;
const NOTE = `${PAGE} [data-part=machine-note]`;
const HINT = '要在素材库里用 ComfyUI 的结果，先在这台机器上打开它的界面看看。';
const HINT_KEY = 'cg-webui-hint:llama-chat';
const M1 = 'default/grab-1765341021';
const M2 = 'default/grab-1765344444';
const shotName = (n) => join(out, `${n}-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`);

// ---------- real presses, as a user has them: the mouse on a desktop, a finger on a phone ----------
const centerOf = (expr) => ev(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`);
const press = async ([x, y]) => {
  if (phone) {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
};
const pressOn = async (sel) => press(await centerOf(q(sel)));
const key = async (k) => {
  const code = { ArrowDown: 40, ArrowUp: 38 }[k];
  const base = { key: k, code: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};

// ---------- the page ----------
await pageSetup(b, dark);
await send('Page.addScriptToEvaluateOnNewDocument', {
  // window.open is noted, not followed: the check stays on the panel's page
  source: `window.__opened = []; window.open = (u, t, f) => { window.__opened.push([String(u), t === undefined ? null : t, f === undefined ? null : f]); return null; };`,
});
async function open({ reload = false } = {}) {
  if (reload) await send('Page.reload');
  else await send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
  await until(`!!window.__cg && ${CG}.auth === 'app' && ${CG}.stream === 'open' && !!${CG}.plugins && !!${CG}.machines`, 25000);
  await until(`!!${CTL} && ${ST}.started && ${ST}.list.loaded && !${ST}.list.loading`, 15000);
  await sleep(150);
}
/** The plugin deployed on a machine as the page's store has it (null: not deployed); a patch is merged over what is there. */
const setInst = (k, patch) => ev(`(() => { const [a, s] = ${js(k)}.split('/'); const st = window.__cg.store; const base = { plugin: 'llama-chat', phase: 'ready', connected: true, step: '', progress: null, error: null, url: null,
  variant: '', variant_name: '', log: [], changed: false, settings_changed: false, nonce: '', started_at: 1, ready_at: 2 };
  st.setState({ machines: st.getState().machines.map((m) => { if (m.account !== a || m.session !== s) return m; const rest = (m.instances || []).filter((i) => i.plugin !== 'llama-chat'); const cur = (m.instances || []).find((i) => i.plugin === 'llama-chat');
    return { ...m, instances: ${patch === null ? 'true' : 'false'} ? rest : [...rest, { ...base, ...(cur || {}), ...${js(patch || {})} }] }; }) }); return true; })()`);
const setMachine = (k, patch) => ev(`(() => { const [a, s] = ${js(k)}.split('/'); const st = window.__cg.store; st.setState({ machines: st.getState().machines.map((m) => (m.account === a && m.session === s ? { ...m, ...${js(patch)} } : m)) }); return true; })()`);
const setPlugin = (patch) => ev(`(() => { const st = window.__cg.store; const pv = st.getState().plugins; st.setState({ plugins: { ...pv, plugins: pv.plugins.map((p) => (p.id === 'llama-chat' ? { ...p, ...${js(patch)} } : p)) } }); return true; })()`);
const setHint = (t) => ev(`(() => { const c = ${CTL}; c.store.setState({ spec: { ...c.store.getState().spec, web_ui_hint: ${js(t)} } }); return true; })()`);
const giveUi = async (title = 'ComfyUI', hint = HINT) => { await setPlugin({ web_ui: title ? { title, path: '/', mirror: false, mirror_skip: [] } : null }); await setHint(hint); };
const machinesNow = () => ev(`${CG}.machines.map((m) => m.account + '/' + m.session)`);
const rows = () => ev(`${qa(`${ROWS} [data-part=machine-row]`)}.map((r) => { const o = r.querySelector('[data-cell=open]'); const qu = r.querySelector('[data-cell=queue]'); return { key: r.dataset.key, on: r.dataset.on === 'true', gone: r.dataset.gone === 'true',
  checked: r.querySelector('input').checked, name: r.querySelector('[data-part=machine-name]').textContent, chip: r.querySelector('[data-cell=state]').textContent, chipClass: r.querySelector('[data-cell=state]').className,
  open: o.hidden ? '' : o.textContent, queue: qu.getClientRects().length ? qu.textContent : '', parts: Array.from(r.querySelectorAll('[data-cell]')).filter((x) => x.dataset.part && x.dataset.part !== 'mon-state').map((x) => x.dataset.part) }; })`);
const of = (list, k) => list.find((r) => r.key === k) || {};
const tip = () => ev(`(() => { const t = ${q(TIP)}; return { there: !!t, shown: !!t && !t.hidden, text: t ? t.querySelector('[data-part=tip-text]').textContent : '', buttons: t ? Array.from(t.querySelectorAll('button')).map((x) => x.textContent) : [], role: t ? t.getAttribute('role') : null }; })()`);
const noteNow = () => ev(`(() => { const n = ${q(NOTE)}; return n && !n.hidden ? n.textContent : ''; })()`);
const opened = () => ev(`window.__opened`);
const clearOpened = () => ev(`(window.__opened.length = 0, true)`);
const css = (sel, props) => ev(`(() => { const e = ${q(sel)}; const c = getComputedStyle(e); return ${js(props)}.map((p) => c.getPropertyValue(p)); })()`);
/** A theme colour as the browser computes it (a variable of the page). */
const colorOf = (v) => ev(`(() => { const d = document.createElement('div'); d.style.background = 'var(${v})'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })()`);
const seen = () => ev(`localStorage.getItem(${js(HINT_KEY)})`);
const noOverflow = async (what) => {
  const o = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(`no horizontal overflow: ${what}`, o <= 1, `overflow ${o}px`);
};

// ---------- start ----------
await server('/mock/llm?reset=1&ms=2');
await server('/mock/chatstate?reset=1');
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await open();
const KEYS = await machinesNow();
check('the mock holds machines (three of one account and one more), the first runs the plugin', KEYS.length >= 3 && KEYS[0] === M1 && KEYS[1] === M2 && (await ev(`${CG}.machines[0].instances.some((i) => i.plugin === 'llama-chat' && i.phase === 'ready')`)), JSON.stringify(KEYS));
const M3 = KEYS[2];
const N = KEYS.length;

// ====================================================================================================================
// the one picker (a plugin without an interface of its own): the pieces that were missing
// ====================================================================================================================
check('without an interface of its own: one picker, no rows, no hint', await ev(`!!${q(`${PAGE} [data-part=machine]`)} && !${q(ROWS)} && !${q(TIP)} && ${q(BAR)}.dataset.mode !== 'rows'`));
check('no queue on the page: the queue part is there and empty', await ev(`${q(`${BAR} [data-part=queue]`)}.textContent === ''`));
// the chat page has no queue: give its page object one (the generated page's does)
await ev(`(() => { window.__q = 3; ${CTL}.page.queue = () => window.__q; return true; })()`);
await ev(`(() => { const st = window.__cg.store; st.setState({ machines: [...st.getState().machines] }); return true; })()`);
check('the queue of a plugin that runs: 「ComfyUI 队列里还有 3 个」 in the queue part', await until(`${q(`${BAR} [data-part=queue]`)}.textContent === 'ComfyUI 队列里还有 3 个'`, 4000), await text(`${BAR} [data-part=queue]`));
const qcss = await css(`${BAR} [data-part=queue]`, ['font-size', 'font-weight', 'color']);
const mutedC = await ev(`(() => { const d = document.createElement('div'); d.style.color = 'var(--muted)'; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);
check('the queue count is small (12px), bold and muted', qcss[0] === '12px' && qcss[1] === '700' && qcss[2] === mutedC, JSON.stringify([qcss, mutedC]));
await ev(`(window.__q = 0, window.__cg.store.setState({ machines: [...${CG}.machines] }), true)`);
check('a queue of 0: nothing', await until(`${q(`${BAR} [data-part=queue]`)}.textContent === ''`, 4000));
await ev(`(window.__q = 7, window.__cg.store.setState({ machines: [...${CG}.machines] }), true)`);
check('a queue of 7: the count follows', await until(`${q(`${BAR} [data-part=queue]`)}.textContent === 'ComfyUI 队列里还有 7 个'`, 4000));
await setInst(M1, { connected: false });
check('the plugin is not connected: no queue count', await until(`${q(`${BAR} [data-part=queue]`)}.textContent === ''`, 4000));
await setInst(M1, { connected: true });
check('connected again: the count is back', await until(`${q(`${BAR} [data-part=queue]`)}.textContent === 'ComfyUI 队列里还有 7 个'`, 4000));
// 打开界面 of the picker: only when the plugin runs its interface there (a url)
check('打开界面: hidden while the machine says no address', await ev(`${q(`${BAR} [data-part=open]`)}.hidden`));
await setInst(M1, { url: '/p/default/grab-1765341021/llama-chat/' });
check('打开界面: shown with a url', await until(`!${q(`${BAR} [data-part=open]`)}.hidden && ${q(`${BAR} [data-part=open]`)}.textContent === '打开界面'`, 4000), await text(`${BAR} [data-part=open]`));
await pressOn(`${BAR} [data-part=open]`);
const po = await until(`window.__opened.length === 1`, 3000) && await opened();
check('…and a press opens it in a new tab, noopener', po && JSON.stringify(po[0]) === JSON.stringify(['/p/default/grab-1765341021/llama-chat/', '_blank', 'noopener']), JSON.stringify(po));
await ev(`(delete ${CTL}.page.queue, window.__cg.store.setState({ machines: [...${CG}.machines] }), true)`);
check('a page without queue(): the part is empty again', await until(`${q(`${BAR} [data-part=queue]`)}.textContent === ''`, 4000));
await setInst(M1, { url: null });
await clearOpened();

// ====================================================================================================================
// the rows: every held machine, the hint above them
// ====================================================================================================================
await giveUi();
check('with an interface of its own the picker is gone and the rows are there', await until(`${q(ROWS)} && !${q(`${PAGE} [data-part=machine]`)} && ${q(BAR)}.dataset.mode === 'rows'`, 4000));
const r1 = await rows();
check('every held machine is a row, in the panel\'s order', JSON.stringify(r1.map((r) => r.key)) === JSON.stringify(KEYS), JSON.stringify(r1.map((r) => r.key)));
check('the machine with the plugin: picked, 运行中 with the interface\'s name (green), no button yet (no address)', r1[0].on && r1[0].checked && r1[0].chip === 'ComfyUI 运行中' && /\bok\b/.test(r1[0].chipClass) && r1[0].open === '', JSON.stringify(r1[0]));
check('a machine without it: 未部署, plain, nothing to open, not picked', r1[1].chip === '未部署' && !/\b(ok|err|running)\b/.test(r1[1].chipClass) && r1[1].open === '' && !r1[1].on && !r1[1].checked, JSON.stringify(r1[1]));
check('names: label · session, with the account only when there are several', r1[0].name.startsWith('GPU A100（高内存） · grab-1765341021') && r1[1].name.startsWith('GPU G4 · grab-1765344444'), JSON.stringify(r1.map((r) => r.name)));
const g1 = await ev(`(() => { const l = ${q(ROWS)}; const rs = Array.from(l.querySelectorAll('input[type=radio]')); return { role: l.getAttribute('role'), label: l.getAttribute('aria-label'), names: new Set(rs.map((r) => r.name)).size, n: rs.length, name: rs[0].name, values: rs.map((r) => r.value) }; })()`);
check('the rows are one radio group named for the plugin', g1.role === 'radiogroup' && g1.label === '机器' && g1.names === 1 && g1.n === N && g1.name === 'gen-machine-llama-chat' && JSON.stringify(g1.values) === JSON.stringify(KEYS), JSON.stringify(g1));
check('the picked machine answers to the picker\'s parts (state, open, queue), the others do not', JSON.stringify(r1[0].parts) === JSON.stringify(['queue', 'state', 'open']) && r1[1].parts.length === 0 && (await ev(`${qa(`${PAGE} [data-part=state]`)}.length === 1 && ${qa(`${PAGE} [data-part=open]`)}.length === 1`)), JSON.stringify(r1.map((r) => r.parts)));
check('the hint is not shown while no machine says where its interface is', !(await tip()).shown);
check('legend: with several machines a line says what picking does', await ev(`(() => { const l = ${q(`${BAR} [data-part=machines-legend]`)}; return !l.hidden && l.textContent === '选中的那台用于这个页面；每台都可以单独打开自己的 ComfyUI。'; })()`));
const lay = await ev(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const head = r(${js(`${PAGE} [data-part=card-head]`)}); const bar = r(${js(BAR)}); const list = r(${js(ROWS)}); const main = r(${js(`${PAGE} [data-part=main]`)});
  const note = r(${js(NOTE)}); const card = r(${js(`${PAGE} [data-part=card-head]`)}); return { barInHead: bar.top >= head.top - 1 && bar.bottom <= head.bottom + 1, wide: Math.round(bar.width) >= Math.round(head.width) - 2, listAboveMain: list.bottom <= main.top + 1, headW: head.width, barW: bar.width }; })()`);
check('the rows are in the card\'s head, as wide as it, above the conversation', lay.barInHead && lay.wide && lay.listAboveMain, JSON.stringify(lay));
await shot(shotName('rows-no-tip'));

// the hint
await setInst(M1, { url: '/p/default/grab-1765341021/llama-chat/' });
const t1 = await until(`${q(TIP)} && !${q(TIP)}.hidden`, 4000) && await tip();
check('a machine says where the interface is: the hint comes, its words from the page\'s web_ui_hint, 打开 ComfyUI and 知道了', t1 && t1.text === HINT && JSON.stringify(t1.buttons) === JSON.stringify(['打开 ComfyUI', '知道了']) && t1.role === 'note', JSON.stringify(t1));
check('the hint is above the legend and the rows', await ev(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return r(${js(TIP)}).bottom <= r(${js(`${BAR} [data-part=machines-legend]`)}).top + 1 && r(${js(`${BAR} [data-part=machines-legend]`)}).bottom <= r(${js(ROWS)}).top + 1; })()`));
check('the picked row has its own button now: 打开 ComfyUI', (await rows())[0].open === '打开 ComfyUI');
check('the hint is in the page\'s store only: no storage written before a press', (await seen()) === null);
await shot(shotName('rows-tip'));
// no hint text: no hint
await setHint('');
check('a page without a web_ui_hint: no hint', await until(`${q(TIP)}.hidden`, 4000));
await setHint(HINT);
check('the hint is back with the text', await until(`!${q(TIP)}.hidden`, 4000));

// 打开界面 of the hint: the picked machine's interface when it runs it, else the first that does
await setInst(M2, { url: '/p/default/grab-1765344444/llama-chat/' });
await pressOn(`${TIP} [data-act=tip-open]`);
const o1 = await until(`window.__opened.length === 1`, 3000) && await opened();
check('打开 ComfyUI in the hint opens the picked machine\'s interface in a new tab (noopener)', o1 && JSON.stringify(o1[0]) === JSON.stringify(['/p/default/grab-1765341021/llama-chat/', '_blank', 'noopener']), JSON.stringify(o1));
check('…and the hint goes, remembered in this browser (cg-webui-hint:llama-chat = 1)', await until(`${q(TIP)}.hidden`, 3000) && (await seen()) === '1');
await open({ reload: true });
await giveUi();
await setInst(M1, { url: '/p/default/grab-1765341021/llama-chat/' });
check('after a reload: no hint, the rows as before', await until(`${q(ROWS)} && ${q(TIP)} && ${q(TIP)}.hidden && ${qa(`${ROWS} [data-part=machine-row]`)}.length === ${N}`, 6000), JSON.stringify([await ev(`${qa(`${ROWS} [data-part=machine-row]`)}.length`), await tip(), await seen(), N]));
check('the hint is in the page, hidden (as the old page kept it)', (await tip()).there && !(await tip()).shown);
// 知道了 does the same without opening anything
await ev(`(localStorage.removeItem(${js(HINT_KEY)}), true)`);
await open({ reload: true });
await giveUi();
await setInst(M1, { url: '/p/default/grab-1765341021/llama-chat/' });
check('a browser that has not seen it: the hint again', await until(`${q(TIP)} && !${q(TIP)}.hidden`, 6000));
await clearOpened();
await pressOn(`${TIP} [data-act=tip-ok]`);
check('知道了: the hint goes, nothing opens, it is remembered', await until(`${q(TIP)}.hidden`, 3000) && (await opened()).length === 0 && (await seen()) === '1');
// the first that runs it, when the picked one does not
await ev(`(localStorage.removeItem(${js(HINT_KEY)}), true)`);
await open({ reload: true });
await giveUi();
await setInst(M2, { url: '/p/default/grab-1765344444/llama-chat/' });
await until(`${q(TIP)} && !${q(TIP)}.hidden`, 6000);
await clearOpened();
await pressOn(`${TIP} [data-act=tip-open]`);
const o2 = await until(`window.__opened.length === 1`, 3000) && await opened();
check('the picked machine does not run an interface: 打开 ComfyUI in the hint opens the first machine that does', o2 && o2[0][0] === '/p/default/grab-1765344444/llama-chat/' && o2[0][1] === '_blank' && o2[0][2] === 'noopener', JSON.stringify(o2));
await ev(`(localStorage.removeItem(${js(HINT_KEY)}), true)`);

// ---------- the rows' own buttons ----------
await giveUi();
await setInst(M1, { url: '/p/default/grab-1765341021/llama-chat/' });
await until(`${q(ROW(M1))} && !${q(`${ROW(M1)} [data-cell=open]`)}.hidden && !${q(`${ROW(M2)} [data-cell=open]`)}.hidden`, 6000);
await clearOpened();
await pressOn(`${ROW(M2)} [data-cell=open]`);
const o3 = await until(`window.__opened.length === 1`, 3000) && await opened();
check('打开 ComfyUI of a row that is not picked opens that machine\'s interface, the pick stays', o3 && JSON.stringify(o3[0]) === JSON.stringify(['/p/default/grab-1765344444/llama-chat/', '_blank', 'noopener']) && (await ev(`${ST}.machine`)) === M1, JSON.stringify(o3));
await clearOpened();
await pressOn(`${ROW(M1)} [data-cell=open]`);
const o4 = await until(`window.__opened.length === 1`, 3000) && await opened();
check('the picked row\'s button opens its own machine', o4 && o4[0][0] === '/p/default/grab-1765341021/llama-chat/', JSON.stringify(o4));

// ---------- picking ----------
await pressOn(`${ROW(M2)} [data-part=machine-name]`);
check('a press on a row\'s name picks its machine for the page', await until(`${ST}.machine === ${js(M2)}`, 4000));
const r2 = await rows();
check('only that row is picked: on and checked', r2.filter((r) => r.on || r.checked).length === 1 && of(r2, M2).on && of(r2, M2).checked, JSON.stringify(r2.map((r) => [r.key, r.on, r.checked])));
check('the picked machine is remembered in this browser', (await ev(`localStorage.getItem('cg-page:llama-chat:machine')`)) === M2);
check('the parts of the picker moved to the new row (and left the old one)', JSON.stringify(of(r2, M2).parts) === JSON.stringify(['queue', 'state', 'open']) && of(r2, M1).parts.length === 0 && (await ev(`${qa(`${PAGE} [data-part=state]`)}.length === 1`)), JSON.stringify(r2.map((r) => r.parts)));
check('the picked machine has the interface of its own: the note stays empty', (await noteNow()) === '', await noteNow());
// the keys of a radio group
await ev(`(${q(`${ROW(M2)} input`)}.focus(), true)`);
await key('ArrowDown');
check('the arrow key in the group moves the pick to the next row', await until(`${ST}.machine === ${js(M3)}`, 4000), await ev(`${ST}.machine`));
check('…the radio of that row is checked and has the focus', await ev(`${q(`${ROW(M3)} input`)}.checked && document.activeElement === ${q(`${ROW(M3)} input`)}`));
await key('ArrowUp');
check('the arrow up goes back', await until(`${ST}.machine === ${js(M2)}`, 4000));
await pressOn(`${ROW(M1)} input`);
check('a press on the radio itself picks too', await until(`${ST}.machine === ${js(M1)}`, 4000));
// pressing the picked row again changes nothing
const n0 = (await reqs(/./)).length;
await pressOn(`${ROW(M1)} [data-part=machine-name]`);
await sleep(150);
check('a press on the picked row again: still picked, nothing asked', (await ev(`${ST}.machine`)) === M1 && (await rows()).filter((r) => r.checked).length === 1 && (await reqs(/./)).length === n0);

// ---------- every state of a row ----------
await setInst(M1, { phase: 'deploying', progress: 62.4, step: '下载模型', url: null });
await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent.includes('部署中')`, 4000);
let r = of(await rows(), M1);
check('deploying with a percent: 「ComfyUI 部署中（62%）」, blue, no button', r.chip === 'ComfyUI 部署中（62%）' && /\brunning\b/.test(r.chipClass) && r.open === '', JSON.stringify(r));
check('…the note says the step with the percent and has a bar of 62.4 %', await until(`${q(NOTE)}.textContent.startsWith('「对话模型」正在部署：下载模型（62%）') && ${q(`${NOTE} [data-part=meter-fill]`)}.style.width === '62.4%'`, 4000), await noteNow());
await shot(shotName('rows-deploying'));
await setInst(M1, { progress: null });
await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent === 'ComfyUI 部署中'`, 4000);
r = of(await rows(), M1);
check('deploying without a percent: 「ComfyUI 部署中」, no brackets', r.chip === 'ComfyUI 部署中' && /\brunning\b/.test(r.chipClass), JSON.stringify(r));
check('…and the note\'s bar is the striped one that has no figure (100 % wide, busy)', await ev(`${q(`${NOTE} [data-part=meter]`)}.dataset.busy === 'true' && ${q(`${NOTE} [data-part=meter-fill]`)}.style.width === '100%'`));
await setInst(M1, { phase: 'failed', error: 'Traceback\nboom 最后一行', progress: null });
await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent === 'ComfyUI 部署失败'`, 4000);
r = of(await rows(), M1);
check('failed: 「ComfyUI 部署失败」 in coral', r.chip === 'ComfyUI 部署失败' && /\berr\b/.test(r.chipClass) && r.open === '', JSON.stringify(r));
check('…the note names the last line of the error, in coral, with 重新部署', await until(`${q(NOTE)}.classList.contains('error') && ${q(NOTE)}.textContent.startsWith('「对话模型」部署失败：boom 最后一行') && ${q(`${NOTE} [data-part=deploy]`)}.textContent === '重新部署' && !${q(`${NOTE} [data-part=deploy]`)}.hidden`, 4000), await noteNow());
await shot(shotName('rows-failed'));
await setInst(M1, { phase: 'ready', error: null, connected: false, url: '/p/default/grab-1765341021/llama-chat/' });
await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent === 'ComfyUI 连接中断'`, 4000);
r = of(await rows(), M1);
check('not connected: 「ComfyUI 连接中断」 in coral, no button (it cannot be opened)', r.chip === 'ComfyUI 连接中断' && /\berr\b/.test(r.chipClass) && r.open === '', JSON.stringify(r));
check('…the note says it waits to be connected again, no deploy button', await until(`${q(NOTE)}.textContent === '「对话模型」和面板的连接断开了，正在等它重新连上。' && ${q(`${NOTE} [data-part=deploy]`)}.hidden`, 4000), await noteNow());
await setInst(M1, { connected: true, settings_changed: true });
check('settings changed: the row still says 运行中, the note says so and offers 重新部署', await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent === 'ComfyUI 运行中' && ${q(NOTE)}.textContent.startsWith('「对话模型」的设置改过了，重新部署后才用上') && ${q(`${NOTE} [data-part=deploy]`)}.textContent === '重新部署'`, 4000), await noteNow());
await setInst(M1, { settings_changed: false });
check('and back to nothing to say', await until(`${q(NOTE)}.hidden`, 4000));

// ---------- the queue of the plugin's interface, on the picked row ----------
await ev(`(() => { window.__q = 4; ${CTL}.page.queue = () => window.__q; window.__cg.store.setState({ machines: [...${CG}.machines] }); return true; })()`);
check('the queue count is on the picked row only: 「ComfyUI 队列里还有 4 个」', await until(`${q(`${ROW(M1)} [data-part=queue]`)} && ${q(`${ROW(M1)} [data-part=queue]`)}.textContent === 'ComfyUI 队列里还有 4 个'`, 4000) && (await rows()).filter((x) => x.queue).length === 1, JSON.stringify((await rows()).map((x) => x.queue)));
await ev(`(window.__q = 0, window.__cg.store.setState({ machines: [...${CG}.machines] }), true)`);
check('a queue of 0: the part is empty and takes no room (no gap)', await until(`${q(`${ROW(M1)} [data-part=queue]`)}.textContent === '' && getComputedStyle(${q(`${ROW(M1)} [data-part=queue]`)}).display === 'none'`, 4000));
await ev(`(window.__q = 2, window.__cg.store.setState({ machines: [...${CG}.machines] }), true)`);
await until(`${q(`${ROW(M1)} [data-part=queue]`)}.textContent === 'ComfyUI 队列里还有 2 个'`, 4000);
// the page says it changed: rev
await ev(`(window.__q = 9, true)`);
await sleep(200);
check('a change the page does not tell about (no rev, no store change) is not drawn', await ev(`${q(`${ROW(M1)} [data-part=queue]`)}.textContent === 'ComfyUI 队列里还有 2 个'`));
await ev(`(() => { window.__cg.store.setState({ machines: [...${CG}.machines] }); return true; })()`);
check('…it is drawn at the next change of the panel\'s machines', await until(`${q(`${ROW(M1)} [data-part=queue]`)}.textContent === 'ComfyUI 队列里还有 9 个'`, 4000));
await ev(`(delete ${CTL}.page.queue, window.__cg.store.setState({ machines: [...${CG}.machines] }), true)`);
check('a page without queue(): no count', await until(`${q(`${ROW(M1)} [data-part=queue]`)}.textContent === ''`, 4000));

// ---------- not deployed here: the note offers to deploy, with a blocker and with variants ----------
await setInst(M2, null);
await pressOn(`${ROW(M2)} [data-part=machine-name]`);
await until(`${ST}.machine === ${js(M2)}`, 4000);
check('another machine without the plugin: 未部署, the note says where and offers the deploy button', await until(`${q(NOTE)}.textContent.startsWith('「对话模型」还没有部署在 grab-1765344444 上') && ${q(`${NOTE} [data-part=deploy]`)}.textContent === '在这台上部署「对话模型」' && !${q(`${NOTE} [data-part=deploy]`)}.hidden`, 4000), await noteNow());
const dep0 = await ev(`${q(`${NOTE} [data-part=deploy]`)}.disabled`);
await setPlugin({ placeholder: '还没写完' });
check('a blocker: the note says why and the button is off', await until(`${q(NOTE)}.textContent.includes('现在不能部署：「对话模型」还不能部署：还没写完。') && ${q(`${NOTE} [data-part=deploy]`)}.disabled`, 4000), await noteNow());
await setPlugin({ placeholder: null });
check('…and without it the button works again (unless the plugin\'s settings are missing)', await until(`!${q(NOTE)}.textContent.includes('现在不能部署：「对话模型」还不能部署')`, 4000));
await shot(shotName('rows-not-deployed'));
// variants with an automatic one
await setPlugin({ variants: [{ id: 'small', name: '小', vram_gb: 8 }, { id: 'big', name: '大', vram_gb: 16 }] });
await setMachine(M2, { auto_variants: { 'llama-chat': 'big' } });
check('a plugin with variants: a 规格 picker in the note, the machine\'s automatic one picked', await until(`${q(`${NOTE} [data-part=select-btn]`)} && ${q(`${NOTE} [data-part=select-btn]`)}.textContent.includes('大（16 GB）')`, 4000), await noteNow());
await ev(`window.__fail = { re: '^POST /api/plugins/deploy', status: 500, error: '部署不了', delay: 500 }; true`);
if (!(await ev(`${q(`${NOTE} [data-part=deploy]`)}.disabled`))) {
  await pressOn(`${NOTE} [data-part=deploy]`);
  check('deploy from the note: busy while the request is out (the button is off)', await until(`${q(`${NOTE} [data-part=deploy]`)}.disabled`, 3000));
  const dp = await until(`window.__reqs.some((x) => x[1] === 'POST' && /\\/api\\/plugins\\/deploy$/.test(x[0]))`, 3000) && (await reqs(/POST \/api\/plugins\/deploy/))[0];
  const body = dp ? JSON.parse(dp[2]) : {};
  check('…it asks to deploy on that machine with the automatic variant', body.account === 'default' && body.session === 'grab-1765344444' && body.plugin === 'llama-chat' && body.variant === 'big', JSON.stringify(dp));
  check('…it fails: the toast says why and the button is back', await until(`${CG}.toast && ${CG}.toast.msg === '部署不了' && ${CG}.toast.type === 'error' && !${q(`${NOTE} [data-part=deploy]`)}.disabled`, 4000), JSON.stringify(await ev(`${CG}.toast`)));
  await ev(`window.__fail = null; true`);
  await ev(`(window.__reqs.length = 0, true)`);
  await pressOn(`${NOTE} [data-part=deploy]`);
  await until(`window.__reqs.some((x) => x[1] === 'POST' && /\\/api\\/plugins\\/deploy$/.test(x[0]))`, 4000);
  check('deploying from the note succeeds: the row of that machine says 部署中', await until(`${q(ROW(M2))}.querySelector('[data-cell=state]').textContent.startsWith('ComfyUI 部署中')`, 8000), (await rows()).map((x) => x.chip).join('|'));
  await server(`/mock/llm?undeploy=${M2}`);
  await until(`${q(ROW(M2))}.querySelector('[data-cell=state]').textContent === '未部署'`, 6000);
} else check('deploy from the note (skipped: the plugin cannot be deployed in the mock)', true);
await ev(`window.__fail = null; true`);
await setPlugin({ variants: [] });
await setMachine(M2, { auto_variants: {} });

// ---------- an `instance` event changes a row ----------
await pressOn(`${ROW(M1)} [data-part=machine-name]`);
await until(`${ST}.machine === ${js(M1)}`, 4000);
const cur = await ev(`JSON.stringify(${CG}.machines.find((m) => m.account + '/' + m.session === ${js(M1)}).instances.find((i) => i.plugin === 'llama-chat'))`);
await emit('instance', { account: 'default', session: 'grab-1765341021', plugin: 'llama-chat', state: { ...JSON.parse(cur), phase: 'deploying', progress: 33, step: '装依赖' } });
check('an instance event: the row says 部署中（33%）', await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent === 'ComfyUI 部署中（33%）'`, 6000), (await rows()).map((x) => x.chip).join('|'));
await emit('instance', { account: 'default', session: 'grab-1765341021', plugin: 'llama-chat', state: { ...JSON.parse(cur), phase: 'ready', connected: true, url: '/p/default/grab-1765341021/llama-chat/' } });
check('another event: ready, with its button', await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent === 'ComfyUI 运行中' && !${q(`${ROW(M1)} [data-cell=open]`)}.hidden`, 6000));

// ---------- machines come and go ----------
const keep = await ev(`JSON.stringify(${CG}.machines)`);
await ev(`window.__cg.store.setState({ machines: ${CG}.machines.filter((m) => m.session !== 'grab-1765341021') }); true`);
check('the machine picked is given back: its row stays first, 机器已释放 (coral), the name is the session, picked', await until(`${q(ROW(M1))} && ${q(ROW(M1))}.dataset.gone === 'true'`, 4000) && await ev(`(() => { const r = ${q(ROW(M1))}; return r.querySelector('[data-cell=state]').textContent === '机器已释放' && /\\berr\\b/.test(r.querySelector('[data-cell=state]').className) && r.querySelector('[data-part=machine-name]').textContent === 'grab-1765341021' && r.dataset.on === 'true' && r.querySelector('input').checked && r.parentElement.firstElementChild === r && r.querySelector('[data-cell=open]').hidden; })()`), JSON.stringify(await rows()));
check('…the note asks for another machine ABOVE (the rows are above it)', await until(`${q(NOTE)}.textContent === '选中的机器 grab-1765341021 已经释放了：请在上面换一台机器。'`, 4000), await noteNow());
await shot(shotName('rows-released'));
await ev(`window.__cg.store.setState({ machines: [] }); ${CTL}.page.selectMachine(''); true`);
check('no machine at all: no rows, no list, no legend, the note says to grab one first', await until(`${q(ROWS)}.hidden && ${q(`${BAR} [data-part=machines-legend]`)}.hidden && ${q(NOTE)}.textContent === '没有持有的机器：先抢到机器，再来使用「对话模型」。'`, 4000), await noteNow());
check('…and no hint', await ev(`${q(TIP)}.hidden`));
await ev(`window.__cg.store.setState({ machines: null }); true`);
check('machines not known: nothing in the list, no note, no legend', await until(`${q(ROWS)}.hidden && ${q(NOTE)}.hidden && ${q(`${BAR} [data-part=machines-legend]`)}.hidden`, 4000));
await ev(`window.__cg.store.setState({ machines: JSON.parse(${js(keep)}) }); true`);
check('the machines are back: the rows too', await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === ${N} && !${q(ROWS)}.hidden`, 6000), JSON.stringify([await ev(`${qa(`${ROWS} [data-part=machine-row]`)}.length`), N, await ev(`${q(ROWS)}.hidden`)]));
// one machine only
await ev(`window.__cg.store.setState({ machines: ${CG}.machines.filter((m) => m.session === 'grab-1765341021') }); true`);
check('one machine only: one row, no line about picking', await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === 1 && ${q(`${BAR} [data-part=machines-legend]`)}.hidden`, 4000));
await ev(`window.__cg.store.setState({ machines: JSON.parse(${js(keep)}) }); true`);
await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === ${N}`, 4000);
// a machine grabbed while the page is open
await ev(`window.__cg.store.setState({ machines: ${CG}.machines.slice(0, 2) }); true`);
await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === 2`, 4000);
const focusKey = M2;
await ev(`(${q(`${ROW(focusKey)} input`)}.focus(), true)`);
await ev(`window.__cg.store.setState({ machines: JSON.parse(${js(keep)}) }); true`);
check('a machine comes while the page is open: its row is added, the focus stays where it was', await until(`${qa(`${ROWS} [data-part=machine-row]`)}.length === ${N}`, 4000) && await ev(`document.activeElement === ${q(`${ROW(focusKey)} input`)}`));
// the plugin loses its interface: back to the picker
await setPlugin({ web_ui: null });
check('the plugin loses its interface: the picker again, no rows, no hint', await until(`!${q(ROWS)} && !!${q(`${PAGE} [data-part=machine]`)} && !${q(TIP)}`, 4000));
await giveUi();
check('and gets it back: the rows', await until(`!!${q(ROWS)} && !${q(`${PAGE} [data-part=machine]`)}`, 4000));

// ---------- a title that is not there: the plugin's name ----------
check('the interface\'s title is the name on the buttons and in the legend', await ev(`${q(`${BAR} [data-part=machines-legend]`)}.textContent.includes('ComfyUI')`));
await giveUi('Web 界面');
check('another title: the state, the legend and the hint\'s button say it', await until(`${q(ROW(M1))}.querySelector('[data-cell=state]').textContent.startsWith('Web 界面 ') && ${q(`${BAR} [data-part=machines-legend]`)}.textContent.includes('自己的 Web 界面。') && ${q(`${TIP} [data-act=tip-open]`)}.textContent === '打开 Web 界面'`, 4000), (await rows()).map((x) => x.chip).join('|'));
await giveUi('ComfyUI');

// ---------- sizes that do not depend on the container, against the old style sheet ----------
await ev(`(localStorage.removeItem(${js(HINT_KEY)}), true)`);
await open({ reload: true });
await giveUi();
await setInst(M1, { url: '/p/default/grab-1765341021/llama-chat/' });
await until(`${q(TIP)} && !${q(TIP)}.hidden && !${q(`${ROW(M1)} [data-cell=open]`)}.hidden`, 6000);
const cardC = await colorOf('--card');
const paperC = await colorOf('--paper');
const blueC = await colorOf('--blue');
const sh = await ev(`getComputedStyle(document.documentElement).getPropertyValue('--shadow-ink')`);
const box = await css(BAR, ['display', 'row-gap', 'min-width', 'flex-grow', 'flex-shrink', 'flex-basis']);
check('the box (.gen-machine-box): a grid, 10px between its parts, fills the head', box[0] === 'grid' && box[1] === '10px' && box[3] === '1' && box[4] === '1' && /^(100%|auto)$/.test(box[5]), JSON.stringify(box));
const tp = await css(TIP, ['display', 'padding-top', 'padding-left', 'border-top-width', 'background-color', 'row-gap', 'column-gap', 'justify-content', 'flex-wrap', 'box-shadow']);
check('the hint (.gen-tip): padding 10px 14px, a 3px frame, the blue ground, gaps 10px 16px, a hard 4px shadow', tp[0] === 'flex' && tp[1] === '10px' && tp[2] === '14px' && tp[3] === '3px' && tp[4] === blueC && tp[5] === '10px' && tp[6] === '16px' && tp[7] === 'space-between' && tp[8] === 'wrap' && /4px 4px 0px/.test(tp[9]), JSON.stringify([tp, blueC]));
const tt = await css(`${TIP} [data-part=tip-text]`, ['flex-basis', 'flex-grow', 'margin-top', 'margin-bottom']);
check('the hint\'s text: grows from 320px, no margin', tt[0] === '320px' && tt[1] === '1' && tt[2] === '0px' && tt[3] === '0px', JSON.stringify(tt));
const ta = await css(`${TIP} [data-act=tip-open]`, ['font-size', 'padding-top', 'padding-left', 'border-top-width']);
const tb = await css(`${TIP} [data-act=tip-ok]`, ['font-size', 'padding-top', 'padding-left', 'border-top-width', 'background-color']);
check('the hint\'s buttons are the small ones (12px), 知道了 on the paper ground', ta[0] === '12px' && tb[0] === '12px' && tb[4] === paperC && ta[1] === tb[1] && ta[2] === tb[2], JSON.stringify([ta, tb, paperC]));
const acts = await css(`${TIP} [data-act=tip-ok]`, ['margin-left']);
check('the buttons sit together with 10px between them', await ev(`(() => { const a = ${q(`${TIP} [data-act=tip-open]`)}.getBoundingClientRect(); const o = ${q(`${TIP} [data-act=tip-ok]`)}.getBoundingClientRect(); return Math.round(o.left - a.right) === 10; })()`), JSON.stringify(acts));
const lg = await css(`${BAR} [data-part=machines-legend]`, ['font-size', 'font-weight', 'margin-top', 'margin-bottom', 'color']);
check('the legend: 12px, bold, muted, no margin', lg[0] === '12px' && lg[1] === '700' && lg[2] === '0px' && lg[3] === '0px' && lg[4] === mutedC, JSON.stringify(lg));
const ls = await css(ROWS, ['display', 'row-gap']);
check('the list (.gen-machines): a grid with 8px between the rows', ls[0] === 'grid' && ls[1] === '8px', JSON.stringify(ls));
const rw = await css(ROW(M1), ['display', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right', 'border-top-width', 'border-left-width', 'row-gap', 'column-gap', 'flex-wrap', 'align-items', 'background-color', 'box-shadow']);
check('the picked row: padding 8px 12px, a 3px frame, gaps 8px 12px, the card ground and a hard 4px shadow', rw[0] === 'flex' && rw[1] === '8px' && rw[2] === '8px' && rw[3] === '12px' && rw[4] === '12px' && rw[5] === '3px' && rw[6] === '3px' && rw[7] === '8px' && rw[8] === '12px' && rw[9] === 'wrap' && rw[10] === 'center' && rw[11] === cardC && /4px 4px 0px/.test(rw[12]), JSON.stringify([rw, cardC]));
const rw2 = await css(ROW(M2), ['padding-top', 'padding-left', 'border-top-width', 'background-color', 'box-shadow']);
check('a row that is not picked: the same box on the paper ground, no shadow', rw2[0] === '8px' && rw2[1] === '12px' && rw2[2] === '3px' && rw2[3] === paperC && rw2[4] === 'none', JSON.stringify([rw2, paperC]));
const lab = await css(`${ROW(M1)} label`, ['display', 'flex-basis', 'flex-grow', 'font-size', 'letter-spacing', 'text-transform', 'cursor', 'margin-bottom', 'margin-top', 'min-width']);
check('the pick label (.gen-mpick): grows from 280px, 14px, no capitals, a hand cursor, no margin', lab[0] === 'flex' && lab[1] === '280px' && lab[2] === '1' && lab[3] === '14px' && (lab[4] === 'normal' || parseFloat(lab[4]) === 0) && lab[5] === 'none' && lab[6] === 'pointer' && lab[7] === '0px' && lab[8] === '0px', JSON.stringify(lab));
const rd = await css(`${ROW(M1)} input`, ['width', 'height', 'margin-top', 'margin-right', 'border-top-width', 'border-radius', 'appearance']);
check('the radio: 22px round with a 3px frame, 8px from the name, no top margin', rd[0] === '22px' && rd[1] === '22px' && rd[2] === '0px' && rd[3] === '8px' && rd[4] === '3px' && parseFloat(rd[5]) >= 11, JSON.stringify(rd));
const nm = await css(`${ROW(M1)} [data-part=machine-name]`, ['overflow-wrap', 'min-width', 'font-size']);
check('the name: breaks anywhere, may shrink', nm[0] === 'anywhere' && nm[1] === '0px' && nm[2] === '14px', JSON.stringify(nm));
const stt = await css(`${ROW(M1)} [data-cell=state]`, ['font-size', 'padding-top', 'padding-left', 'border-top-width', 'flex-grow', 'flex-shrink']);
check('the state tag (.mon-state): 12px, padding 3px 9px, a 2px frame, does not shrink', stt[0] === '12px' && stt[1] === '3px' && stt[2] === '9px' && stt[3] === '2px' && stt[4] === '0' && stt[5] === '0', JSON.stringify(stt));
const ob = await css(`${ROW(M1)} [data-cell=open]`, ['font-size', 'padding-top', 'padding-left', 'border-top-width', 'flex-grow', 'flex-shrink', 'background-color']);
check('the row\'s button: the small ghost one (12px, paper ground), does not shrink', ob[0] === '12px' && ob[4] === '0' && ob[5] === '0' && ob[6] === paperC, JSON.stringify([ob, paperC]));
// the row's height: the radio (22) or the button, whichever is taller, plus the padding and the frame
const hts = await ev(`(() => { const h = (s) => document.querySelector(s).getBoundingClientRect().height; return { row: h(${js(ROW(M1))}), btn: h(${js(`${ROW(M1)} [data-cell=open]`)}), chip: h(${js(`${ROW(M1)} [data-cell=state]`)}), radio: h(${js(`${ROW(M1)} input`)}) }; })()`);
check('a row is as high as its tallest part plus 2 x 8px padding and 2 x 3px frame', Math.abs(hts.row - (Math.max(hts.btn, hts.chip, hts.radio, 0) + 22)) < 0.6 || phone, JSON.stringify(hts));
await shot(shotName('rows'));
await shot(shotName('rows-sizes'));

// ====================================================================================================================
// the phone, and the end
// ====================================================================================================================
const fit = await ev(`(() => { const card = document.querySelector(${js(`${PAGE} [data-part=card-head]`)}).getBoundingClientRect(); return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  inside: Array.from(document.querySelectorAll(${js(`${ROWS} [data-part=machine-row], ${ROWS} button, ${ROWS} [data-cell=state], ${TIP} button`)})).filter((e) => e.getClientRects().length).every((e) => { const r = e.getBoundingClientRect(); return r.left >= card.left - 1 && r.right <= card.right + 1; }) }; })()`);
check(phone ? 'phone: no overflow, the rows, the hint and their buttons are inside the card' : 'no overflow, the rows, the hint and their buttons are inside the card', fit.over <= 1 && fit.inside, JSON.stringify(fit));
await noOverflow('the rows');
if (phone) {
  const wrap = await ev(`(() => { const r = ${q(ROW(M1))}.getBoundingClientRect(); const rs = Array.from(${q(ROW(M1))}.children).map((c) => c.getBoundingClientRect()); return { rows: new Set(rs.map((c) => Math.round(c.top))).size, h: r.height }; })()`);
  check('phone: a row wraps (the name above, the state and the button under it)', wrap.rows >= 2, JSON.stringify(wrap));
}
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const ok = summary();
process.exit(ok ? 0 : 1);
