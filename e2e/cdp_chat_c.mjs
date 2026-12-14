// F3c of stage 3: the chat page's pictures, system prompt and presets, parameters, library hooks.
// usage: MOCK_CHAT=1 node cdp_chat_c.mjs <out-dir> [phone] [dark]     (mock: fresh, via run_check.sh)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(phone ? 9514 : 9513, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, ok]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 900)); };
const until = async (expr, ms = 10000) => {
  for (let t = 0; t < ms; t += 150) {
    try { if (await ev(`!!(${expr})`)) return true; } catch { /* the page is loading */ }
    await sleep(150);
  }
  return false;
};
const J = (path) => ev(`fetch(${JSON.stringify(path)}).then((r) => r.json())`);
const Q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const QA = (s) => `Array.from(document.querySelectorAll(${JSON.stringify(s)}))`;
const text = (s) => ev(`(() => { const e = ${Q(s)}; return e ? e.textContent : null; })()`);
const click = (s) => ev(`(() => { const e = ${Q(s)}; if (!e) return false; e.click(); return true; })()`);
const hook = (q) => J(`/mock/llm?${q}`);
const last = async () => (await J('/mock/llm/last')).last;

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}
  window.__reqs = []; window.__slowUp = 0; const __f = window.fetch;
  window.fetch = async (u, o) => { const s = String(u); window.__reqs.push([s, (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]);
    if (s.includes('/api/library/upload') && window.__slowUp) await new Promise((r) => setTimeout(r, window.__slowUp));
    return __f(u, o); };` });

async function openApp() {
  await send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
  await sleep(400);
  const ok = await until(`!!document.querySelector('.tabs button') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').el`, 20000);
  if (!ok) throw new Error('the app did not start');
  await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), activateTab('create/llama-chat'), true)`);
  await until(`document.querySelector('.chat-list') && !document.querySelector('.chat-list-empty')?.textContent.includes('加载')`, 8000);
  await until(`PAGES.get('llama-chat').caps()`, 8000);
  await sleep(300);
}
const openDrawer = async () => { if (phone && !(await ev(`${Q('.chat-main')}.classList.contains('list-open')`))) { await click('[data-act=list]'); await sleep(250); } };
async function openConv(title) {
  await openDrawer();
  const ok = await ev(`(() => { const r = ${QA('.chat-item')}.find((x) => x.querySelector('.chat-item-title').textContent === ${JSON.stringify(title)}); if (!r) return false; r.click(); return true; })()`);
  await sleep(400);
  return ok;
}
const newConv = async () => { await openDrawer(); await click('[data-act=new]'); await sleep(300); };
const setBox = (t) => ev(`(() => { const x = ${Q('.chat-box')}; x.value = ${JSON.stringify(t)}; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const waitDone = (n = 1, ms = 30000) => until(`${QA('.chat-asst')}.length >= ${n} && ${QA('.chat-asst')}.every((a) => a.dataset.status !== 'streaming')`, ms);
const answers = () => ev(`${QA('.chat-asst .chat-body')}.map((x) => x.textContent)`);
// the header's buttons: the row on a desktop, the ⋯ menu on a phone
async function headAct(act) {
  if (!phone) return click(`.chat-head-actions [data-act=${act}]`);
  await click('[data-act=head-menu]');
  await sleep(150);
  const ok = await click(`.chat-menu [data-act=${act}]`);
  await sleep(150);
  return ok;
}
const headActs = async () => (phone
  ? (await click('[data-act=head-menu]'), await sleep(150), await ev(`(() => { const r = ${QA('.chat-menu .chat-mi')}.map((x) => x.textContent); document.querySelectorAll('.chat-menu').forEach((m) => m.remove()); return r; })()`))
  : ev(`${QA('.chat-head-actions button')}.map((x) => x.textContent)`));
const panel = () => ev(`(() => { const d = ${Q('.chat-drawer')}; return d && !d.hidden ? { title: d.querySelector('.chat-drawer-title').textContent, part: d.querySelector('.chat-drawer-body').dataset.part } : null; })()`);
const fieldInput = (sel, v) => ev(`(() => { const x = ${Q(sel)}; if (!x) return false; x.value = ${JSON.stringify(String(v))}; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const modalOk = async (value) => {
  await until(`document.querySelector('.modal button[type=submit]')`, 3000);
  if (value !== undefined) await ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); const i = m.querySelector('input'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); m.querySelector('button[type=submit]').click(); return true; })()`);
  await sleep(350);
};
const toastText = () => text('#toast');
const pics = () => ev(`${QA('.chat-pic')}.map((p) => ({ name: p.dataset.name, lib: p.dataset.lib || '', busy: p.classList.contains('busy'), spin: !!p.querySelector('.chat-spin'), loaded: p.querySelector('img').complete && p.querySelector('img').naturalWidth > 0 }))`);
const sendBtn = () => ev(`(() => { const x = ${Q('[data-act=send]')}; return x ? { dis: x.disabled, mode: x.dataset.mode } : null; })()`);

// a picture file on disk (a canvas in the page draws it) and a big one
async function makePng(file, color) {
  const b64 = await ev(`(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const g = c.getContext('2d'); g.fillStyle = ${JSON.stringify(color)}; g.fillRect(0, 0, 64, 48); g.fillStyle = '#fff'; g.fillRect(8, 8, 20, 12); return c.toDataURL('image/png').split(',')[1]; })()`);
  writeFileSync(file, Buffer.from(b64, 'base64'));
}
const F1 = resolve(out, 'pic-red.png');
const F2 = resolve(out, 'pic-blue.png');
const BIG = resolve(out, 'pic-big.png');
const setFiles = async (files) => {
  const doc = await send('DOM.getDocument', { depth: 0 });
  const n = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '[data-part=file]' });
  await send('DOM.setFileInputFiles', { files, nodeId: n.nodeId });
};
// paste and drop of a generated picture
const synth = (kind, color, name = 'image.png') => ev(`(async () => {
  const c = document.createElement('canvas'); c.width = 40; c.height = 40; const g = c.getContext('2d'); g.fillStyle = ${JSON.stringify(color)}; g.fillRect(0, 0, 40, 40);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], ${JSON.stringify(name)}, { type: 'image/png' }));
  const t = ${kind === 'paste' ? Q('.chat-box') : Q('.chat-thread')};
  const e = ${kind === 'paste' ? `new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })` : `new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })`};
  t.dispatchEvent(e); return e.defaultPrevented; })()`);

// ---------- start ----------
await send('Page.navigate', { url: `${BASE}/mock/llm?reset=1&ms=2` });
await sleep(400);
await J('/mock/chatstate?reset=1');
await hook('ms=2');
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await openApp();
await makePng(F1, '#c33');
await makePng(F2, '#36c');
writeFileSync(BIG, Buffer.concat([Buffer.from(await ev(`(() => { const c = document.createElement('canvas'); c.width = 8; c.height = 8; return c.toDataURL('image/png').split(',')[1]; })()`), 'base64'), Buffer.alloc(1300 * 1024, 7)]));

// ---------- 1: the buttons, a file, with upload in progress ----------
const hdr = await headActs();
check('the header has 系统提示词 and 参数 (before API), the picture buttons are in the composer', hdr.includes('系统提示词') && hdr.includes('参数') && hdr.indexOf('参数') < hdr.indexOf('API') && (await ev(`!!${Q('[data-act=pic-add]')} && !!${Q('[data-act=pic-lib]')}`)), JSON.stringify(hdr));
check('the picture row is hidden while empty; the buttons are enabled with vision', await ev(`${Q('.chat-attach')}.hidden && !${Q('[data-act=pic-add]')}.disabled && !${Q('[data-act=pic-lib]')}.disabled`));
await ev(`(window.__slowUp = 900, true)`);
await setBox('这是什么？');
await setFiles([F1]);
await until(`${QA('.chat-pic')}.length === 1`, 3000);
const busy = await pics();
const sb1 = await sendBtn();
check('a picked file shows at once with a spinner; send waits for the upload', busy.length === 1 && busy[0].busy && busy[0].spin && sb1.dis === true, JSON.stringify([busy, sb1]));
await shot(join(out, `uploading-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
await until(`!${Q('.chat-pic')}.classList.contains('busy')`, 5000);
const done1 = await pics(); if (!done1.length) console.log('TOAST', await toastText());
const sb2 = await sendBtn();
check('the upload ends: the picture has its 素材库 path (uploads/…), send is possible', done1[0].lib === 'uploads/pic-red.png' && !done1[0].busy && done1[0].loaded && sb2.dis === false, JSON.stringify([done1, sb2]));
const upReq = await ev(`window.__reqs.filter((r) => r[0].includes('/api/library/upload')).map((r) => r[0] + ' ' + r[1])`);
check('the local file went to POST /api/library/upload?name=', upReq.length === 1 && /name=pic-red\.png POST/.test(upReq[0]), JSON.stringify(upReq));
await ev(`(window.__slowUp = 0, true)`);

// ---------- 2: from the 素材库, paste, drop, × ----------
await click('[data-act=pic-lib]');
await until(`document.querySelector('.gen-picker .gen-picker-grid .lib-item')`, 5000);
const pk = await ev(`(() => ({ tabs: ${QA('.gen-picker-tabs button')}.map((x) => x.textContent), n: ${QA('.gen-picker .lib-item')}.length }))()`);
await ev(`(Array.from(document.querySelectorAll('.gen-picker .lib-item button')).pop().click(), true)`);
await sleep(150);
await ev(`(document.querySelector('.gen-picker button[type=submit]').click(), true)`);
await sleep(400);
const p2 = await pics();
check('从素材库选: the picker (kind image, uploads and generated) adds a thumbnail with its path', pk.n > 0 && pk.tabs.join() === '上传的,生成的' && p2.length === 2 && /^(uploads|generated)\//.test(p2[1].lib) && p2[1].loaded, JSON.stringify([pk, p2]));
const pasted = await synth('paste', '#3a3');
await until(`${QA('.chat-pic')}.length === 3 && !${QA('.chat-pic.busy')}.length`, 4000);
const p3 = await pics();
check('a pasted picture is a thumbnail too (named pasted-…), uploaded', pasted === true && p3.length === 3 && /^pasted-\d+-\d+\.png$/.test(p3[2].name) && p3[2].lib.startsWith('uploads/pasted-'), JSON.stringify([pasted, p3]));
const dropped = await synth('drop', '#fa0', 'dropped.png');
await until(`${QA('.chat-pic')}.length === 4 && !${QA('.chat-pic.busy')}.length`, 4000);
const p4 = await pics();
check('a dropped picture too', dropped === true && p4.length === 4 && p4[3].name === 'dropped.png' && p4[3].lib === 'uploads/dropped.png', JSON.stringify([dropped, p4]));
await click('.chat-pic:nth-child(4) [data-act=pic-remove]');
await sleep(150);
const p5 = await pics();
check('× takes one picture away', p5.length === 3 && !p5.some((x) => x.name === 'dropped.png'), JSON.stringify(p5));
await shot(join(out, `pictures-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ---------- 3: send carries them ----------
await click('[data-act=send]');
await waitDone(1);
const sent = await ev(`(() => { const r = window.__reqs.filter((x) => x[0] === '/api/chat/send' && x[2]).pop(); return r ? JSON.parse(r[2]) : null; })()`);
const ans = await answers();
check('send: images are [{lib}] of the three pictures', sent && sent.images.length === 3 && sent.images.every((i) => Object.keys(i).join() === 'lib' && /^(uploads|generated)\//.test(i.lib)) && sent.images[0].lib === 'uploads/pic-red.png', JSON.stringify(sent));
check('the answer acknowledges 3 pictures', /我看到了 3 张图片/.test(ans[0] || ''), ans.join('|'));
check('the composer is free again: no pictures, the text sent was a user message with 3 thumbnails', (await ev(`${Q('.chat-attach')}.hidden && ${QA('.chat-pic')}.length === 0`)) && (await ev(`${QA('.chat-user .chat-thumb')}.length`)) === 3);

// ---------- 4: limits ----------
await newConv();
const lim = await ev(`(() => { const c = PAGES.get('llama-chat').spec.chat || {}; return [c.max_images, c.max_image_mb]; })()`);
await setFiles([F1, F2, F1, F2, F1, F2, F1, F2, F1, F2]);
await sleep(300);
const pl = await pics();
check(`at most chat.max_images (${lim[0]}) pictures, and a toast says so`, pl.length === (lim[0] || 8) && /最多 \d+ 张/.test(await toastText()), `${pl.length} ${await toastText()}`);
await until(`!${QA('.chat-pic.busy')}.length`, 5000);
await ev(`(() => { document.querySelectorAll('.chat-pic [data-act=pic-remove]').forEach((x) => x.click()); return true; })()`);
await sleep(150);
await ev(`(() => { const s = PAGES.get('llama-chat').spec; s.chat = { ...(s.chat || {}), max_image_mb: 1 }; return true; })()`);
await setFiles([BIG]);
await sleep(300);
check('a picture over chat.max_image_mb is refused with a toast', (await pics()).length === 0 && /超过 1 MB/.test(await toastText()), await toastText());
await ev(`(() => { const s = PAGES.get('llama-chat').spec; s.chat = { ...(s.chat || {}), max_image_mb: ${lim[1] || 20} }; return true; })()`);
const NOTPIC = resolve(out, 'notes.txt');
writeFileSync(NOTPIC, 'hello');
await setFiles([NOTPIC]);
await sleep(200);
check('a file that is not a picture is refused with a toast', (await pics()).length === 0 && /只能发 PNG/.test(await toastText()), await toastText());
await setBox('');
check('without text or pictures send stays off; pictures alone are enough', (await sendBtn()).dis === true && (await (async () => { await setFiles([F2]); await until(`${QA('.chat-pic')}.length === 1 && !${QA('.chat-pic.busy')}.length`, 4000); return (await sendBtn()).dis === false; })()));
await click('.chat-pic [data-act=pic-remove]');

// ---------- 5: no vision ----------
await hook('vision=0');
await send('Page.reload');
await sleep(500);
await openApp();
await sleep(400);
const nv = await ev(`(() => ({ vision: PAGES.get('llama-chat').caps().vision, add: ${Q('[data-act=pic-add]')}.disabled, lib: ${Q('[data-act=pic-lib]')}.disabled, t1: ${Q('[data-act=pic-add]')}.title, t2: ${Q('[data-act=pic-lib]')}.title }))()`);
check('vision=false: both buttons disabled, title 「这个模型不能看图」', nv.vision === false && nv.add && nv.lib && nv.t1 === '这个模型不能看图' && nv.t2 === '这个模型不能看图', JSON.stringify(nv));
await ev(`(document.querySelector('#toast').textContent = '', true)`);
const pnv = await synth('paste', '#999');
await sleep(250);
check('a pasted picture without vision gets that toast, nothing is added', (await toastText()) === '这个模型不能看图' && (await pics()).length === 0 && pnv === true, await toastText());
await shot(join(out, `novision-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
await hook('vision=unknown');
await send('Page.reload');
await sleep(500);
await openApp();
await sleep(400);
check('vision unknown counts as yes: the buttons are enabled', await ev(`PAGES.get('llama-chat').caps().vision === null && !${Q('[data-act=pic-add]')}.disabled && !${Q('[data-act=pic-lib]')}.disabled`));
await hook('vision=1');
await send('Page.reload');
await sleep(500);
await openApp();
await sleep(300);

// ---------- 6: the system prompt ----------
await newConv();
await headAct('system');
await sleep(500);
const sp = await panel();
check('系统提示词 opens a panel with an 8-row box and the note', sp && sp.title === '系统提示词' && (await ev(`${Q('.chat-sys')}.rows`)) === 8 && /只对这个对话有效/.test(await text('.chat-drawer-note')), JSON.stringify(sp));
const seeds = await ev(`${QA('.chat-preset .chat-preset-use')}.map((x) => x.textContent)`);
check('the presets list shows the two seed presets', seeds.join() === '翻译成英文,耐心的助手', seeds.join());
await fieldInput('.chat-sys', '你是一只海盗，说话带「啊哈」。');
await setBox('你好');
await click('[data-act=send]');
await waitDone(1);
let l1 = await last();
check('a new conversation: the first request begins with the system prompt', l1 && l1.messages[0].role === 'system' && l1.messages[0].content === '你是一只海盗，说话带「啊哈」。' && l1.messages[1].role === 'user', JSON.stringify(l1 && l1.messages));
const c1 = (await J('/api/chat/conversations?limit=5')).items[0];
const c1full = await J(`/api/chat/conversations/${c1.id}`);
check('the conversation stored it (sent with the first message)', c1full.system === '你是一只海盗，说话带「啊哈」。', c1full.system);
// the page loads the new conversation into the panel: give a slow machine time for it
const kept = await until(`(() => { const d = ${Q('.chat-drawer')}; const s = ${Q('.chat-sys')}; return !!d && !d.hidden && !!s && s.value === '你是一只海盗，说话带「啊哈」。'; })()`, 5000);
check('the panel stays open on the new conversation with the same text', kept, JSON.stringify(await panel()));
await fieldInput('.chat-sys', '你是一位诗人。');
await sleep(1300);
const c1b = await J(`/api/chat/conversations/${c1.id}`);
check('editing saves after 800 ms (PATCH system)', c1b.system === '你是一位诗人。', c1b.system);
await setBox('再说一句');
await click('[data-act=send]');
await waitDone(2);
l1 = await last();
check('the next message uses the new system prompt', l1.messages[0].role === 'system' && l1.messages[0].content === '你是一位诗人。', JSON.stringify(l1.messages[0]));
await shot(join(out, `system-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// presets CRUD
await click('[data-act=preset-save]');
await modalOk('诗人');
await until(`${QA('.chat-preset')}.length === 3`, 3000);
let pr = (await J('/api/chat/presets')).items;
check('存为预设 asks for a name and adds a preset with the current text', pr.length === 3 && pr.some((x) => x.name === '诗人' && x.system === '你是一位诗人。'), JSON.stringify(pr));
check('the new preset is marked as the one in use', await ev(`${QA('.chat-preset-use.on')}.map((x) => x.textContent).join()`) === '诗人');
await click('[data-act=preset-save]');
await modalOk('诗人');
check('a duplicate name is refused with the panel\'s text', /同名/.test(await toastText()) && (await J('/api/chat/presets')).items.length === 3, await toastText());
await ev(`(${QA('.chat-preset')}.find((r) => r.textContent.includes('诗人')).querySelector('[data-act=preset-menu]').click(), true)`);
await sleep(150);
check('the preset menu: 改名, 用现在的内容覆盖, 删除', (await ev(`${QA('.chat-menu .chat-mi')}.map((x) => x.textContent).join()`)) === '改名,用现在的内容覆盖,删除');
await click('.chat-menu [data-act=preset-rename]');
await modalOk('写诗的人');
await sleep(300);
pr = (await J('/api/chat/presets')).items;
check('改名 renames it', pr.some((x) => x.name === '写诗的人') && !pr.some((x) => x.name === '诗人'), JSON.stringify(pr.map((x) => x.name)));
await fieldInput('.chat-sys', '你是一位严格的诗人。');
await ev(`(${QA('.chat-preset')}.find((r) => r.textContent.includes('写诗的人')).querySelector('[data-act=preset-menu]').click(), true)`);
await sleep(150);
await click('.chat-menu [data-act=preset-overwrite]');
await sleep(400);
pr = (await J('/api/chat/presets')).items;
check('用现在的内容覆盖 replaces its text', pr.find((x) => x.name === '写诗的人').system === '你是一位严格的诗人。', JSON.stringify(pr));
await ev(`(${QA('.chat-preset')}.find((r) => r.textContent.includes('翻译成英文')).querySelector('.chat-preset-use').click(), true)`);
await sleep(200);
check('a click applies a preset: the box shows it, a toast says so', (await ev(`${Q('.chat-sys')}.value`)) === '把用户发来的内容翻译成地道的英文，只输出译文。' && (await toastText()) === '已用预设「翻译成英文」');
await sleep(1200);
check('applying saved it to the conversation', (await J(`/api/chat/conversations/${c1.id}`)).system === '把用户发来的内容翻译成地道的英文，只输出译文。');
await ev(`(${QA('.chat-preset')}.find((r) => r.textContent.includes('写诗的人')).querySelector('[data-act=preset-menu]').click(), true)`);
await sleep(150);
await click('.chat-menu [data-act=preset-delete]');
await modalOk();
await sleep(300);
pr = (await J('/api/chat/presets')).items;
check('删除 asks, then removes it', pr.length === 2 && !pr.some((x) => x.name === '写诗的人') && (await ev(`${QA('.chat-preset')}.length`)) === 2, JSON.stringify(pr.map((x) => x.name)));
await headAct('system');
await sleep(200);
check('the header button closes the panel again', (await panel()) === null);

// chips in the empty state
await newConv();
const chips = await ev(`${QA('[data-part=empty] .chat-chip')}.map((x) => x.textContent)`);
check('the empty state shows the presets as chips', chips.join() === '翻译成英文,耐心的助手', chips.join());
await shot(join(out, `chips-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
await ev(`(${QA('.chat-chip')}.find((x) => x.textContent === '耐心的助手').click(), true)`);
await sleep(200);
check('a chip click sets the system prompt (toast, chip marked)', (await toastText()) === '已用预设「耐心的助手」' && (await ev(`${QA('.chat-chip.on')}.map((x) => x.textContent).join()`)) === '耐心的助手');
await setBox('介绍一下你自己');
await click('[data-act=send]');
await waitDone(1);
l1 = await last();
check('the request of that new conversation starts with the preset', l1.messages[0].role === 'system' && l1.messages[0].content === '你是一个耐心的助手，回答用中文。', JSON.stringify(l1.messages[0]));
await newConv();
await headAct('system');
await sleep(300);
check('+ 新对话 starts with an empty system prompt again', (await ev(`${Q('.chat-sys')}.value`)) === '');
await headAct('system');

// ---------- 7: parameters ----------
await openConv('猫为什么喜欢纸箱');
await headAct('params');
await sleep(500);
const pp = await panel();
const f0 = await ev(`(() => ({ custom: ${Q('[data-input=custom]')}.checked, temp: !!${Q('[data-input=temperature]')} && !${Q('[data-input=temperature]')}.closest('[hidden]') , reset: !!${Q('.chat-drawer [data-act=reset]')} }))()`);
check('参数 opens the page\'s inputs and 恢复默认参数; 「自己设定」 off hides the sampling inputs', pp && pp.title === '参数' && f0.custom === false && f0.reset === true && (await ev(`(() => { const x = ${Q('[data-input=temperature]')}; return !x || !!x.closest('[hidden]'); })()`)), JSON.stringify([pp, f0]));
await click('[data-input=custom]');
await sleep(200);
await fieldInput('[data-input=temperature]', '0.3');
await sleep(1300);
const k1 = await J('/api/chat/conversations/c_seed00000001');
check('the values are saved to the conversation (PATCH params after 800 ms)', k1.params.custom === true && Math.abs(k1.params.temperature - 0.3) < 1e-9, JSON.stringify(k1.params));
await setBox('用一句话回答');
await click('[data-act=send]');
await waitDone(3);
l1 = await last();
check('the request carries what build.js made of them (temperature 0.3)', Math.abs(l1.temperature - 0.3) < 1e-9, JSON.stringify(Object.keys(l1)) + l1.temperature);
await shot(join(out, `params-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
// per conversation
await openConv('写一首关于秋天的诗');
await sleep(500);
check('another conversation has its own values', (await ev(`${Q('[data-input=custom]')}.checked`)) === false && (await panel()) !== null);
// kept after a reload
await send('Page.reload');
await sleep(500);
await openApp();
await openConv('猫为什么喜欢纸箱');
await headAct('params');
await sleep(500);
check('after a reload the conversation still has them (custom on, temperature 0.3)', (await ev(`${Q('[data-input=custom]')}.checked && Math.abs(parseFloat(${Q('[data-input=temperature]')}.value) - 0.3) < 1e-9`)));
await click('.chat-drawer [data-act=reset]');
await sleep(1300);
const k2 = await J('/api/chat/conversations/c_seed00000001');
check('恢复默认参数 resets the form and the saved values', (await ev(`!${Q('[data-input=custom]')}.checked`)) && k2.params.custom === false && Math.abs(k2.params.temperature - 0.7) < 1e-9, JSON.stringify(k2.params));
await setBox('再来一句');
await click('[data-act=send]');
await waitDone(4);
l1 = await last();
check('after the reset the request has no temperature of its own', l1.temperature === undefined, String(l1.temperature));
// parameters of a new conversation travel with the first message
await newConv();
check('the panel follows the conversation (a new one: defaults)', (await panel()) !== null && (await ev(`!${Q('[data-input=custom]')}.checked`)));
await click('[data-input=custom]');
await sleep(150);
await fieldInput('[data-input=temperature]', '1.25');
await setBox('新对话带参数');
await click('[data-act=send]');
await waitDone(1);
l1 = await last();
const c2 = (await J('/api/chat/conversations?limit=5')).items.find((x) => x.title !== '猫为什么喜欢纸箱' && x.preview !== undefined && x.id !== 'c_seed00000002' && x.id !== c1.id);
const c2full = c2 ? await J(`/api/chat/conversations/${c2.id}`) : null;
check('a new conversation: the first request uses them and the conversation stores them', Math.abs(l1.temperature - 1.25) < 1e-9 && c2full && c2full.params.custom === true && Math.abs(c2full.params.temperature - 1.25) < 1e-9, JSON.stringify([l1.temperature, c2full && c2full.params]));
await headAct('params');
await sleep(200);

// ---------- 8: 素材库 「拿去对话」 ----------
await newConv();
const hooks = await ev(`(() => { const p = PAGES.get('llama-chat'); return [p.canSend({ path: 'uploads/a.png', name: 'a.png', kind: 'image' }, {}), p.canSend({ path: 'uploads/a.wav', name: 'a.wav', kind: 'audio' }, {}), p.canSend({}, {})]; })()`);
check('canSend is true for pictures only', hooks.join() === 'true,false,false', hooks.join());
await ev(`(activateTab('library'), true)`);
await until(`document.querySelectorAll('#lib-grid .lib-item.image').length > 0`, 8000);
await ev(`(document.querySelector('#lib-grid .lib-item.image .lib-thumb').click(), true)`);
await until(`document.querySelector('.gen-lightbox')`, 5000);
await sleep(900);
await ev(`(document.querySelector('.gen-lightbox .gen-lb-more').click(), true)`);
await sleep(200);
const acts = await ev(`${QA('.gen-lightbox button')}.map((x) => x.textContent)`);
check('the enlarged view of a picture offers 拿去对话', acts.includes('拿去对话'), acts.join());
await ev(`(${QA('.gen-lightbox button')}.find((x) => x.textContent === '拿去对话').click(), true)`);
await sleep(900);
const sh = await ev(`(() => ({ sub: state.createSub, shown: !PAGES.get('llama-chat').el.hidden, focus: document.activeElement === ${Q('.chat-box')}, lb: !!document.querySelector('.gen-lightbox') }))()`);
const pc = await pics();
check('拿去对话: the chat page is shown, the picture is in the composer, the box has focus, the viewer closed', /create\/llama-chat/.test(sh.sub) && sh.shown && sh.focus && !sh.lb && pc.length === 1 && /^(uploads|generated)\//.test(pc[0].lib) && pc[0].loaded, JSON.stringify([sh, pc]));
check('canSendNow reflects pictures (send is on with no text) and uploads', (await sendBtn()).dis === false);
await click('.chat-pic [data-act=pic-remove]');

// ---------- 9: layout ----------
await ev(`(() => { return true; })()`);
await setFiles([F1, F2]);
await until(`${QA('.chat-pic')}.length === 2 && !${QA('.chat-pic.busy')}.length`, 4000);
await headAct('system');
await sleep(400);
const lay = await ev(`(() => { const d = document.documentElement; const dr = ${Q('.chat-drawer')}.getBoundingClientRect(); const cv = ${Q('.chat-conv')}.getBoundingClientRect(); const cp = ${Q('.chat-composer')}.getBoundingClientRect(); return { doc: d.scrollWidth - d.clientWidth, drRight: Math.round(dr.right), drW: Math.round(dr.width), convRight: Math.round(cv.right), vw: innerWidth, cpRight: Math.round(cp.right), attachH: Math.round(${Q('.chat-attach')}.getBoundingClientRect().height) }; })()`);
check(phone ? 'phone (390 px): no horizontal overflow, the panel fills the conversation, pictures fit' : 'desktop: no overflow, the panel is 420 px wide inside the conversation', lay.doc <= 1 && lay.drRight <= lay.convRight + 1 && lay.cpRight <= lay.vw + 1 && (phone ? lay.drW >= lay.convRight - 400 : lay.drW === 420), JSON.stringify(lay));
await shot(join(out, `layout-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
await headAct('params');
await sleep(500);
const lay2 = await ev(`(() => { const d = document.documentElement; const body = ${Q('.chat-drawer-body')}; return { doc: d.scrollWidth - d.clientWidth, bodyOver: body.scrollWidth - body.clientWidth }; })()`);
check('the parameters panel has no sideways overflow', lay2.doc <= 1 && lay2.bodyOver <= 1, JSON.stringify(lay2));
await shot(join(out, `layout-params-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ---------- the end ----------
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log(failed.length ? 'SOME FAILED' : 'ALL PASS');
process.exit(0);
