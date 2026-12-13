// F3b of stage 3: the message actions of the chat page: variants, copy, regenerate, edit, delete, export.
// usage: MOCK_CHAT=1 bash run_check.sh cdp_chat_b.mjs <out-dir> [phone] [dark]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const SEED = 'c_seed00000001';
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 900)); };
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
const conv = () => J(`/api/chat/conversations/${SEED}`);

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}
  window.__clip = []; window.__dl = []; window.__reqs = [];
  const __wt = (t) => { window.__clip.push(String(t)); return Promise.resolve(); };
  try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: __wt }, configurable: true }); } catch (e) {}
  const __click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute('download')) { window.__dl.push([this.getAttribute('href'), this.getAttribute('download')]); return; } return __click.call(this); };
  const __f = window.fetch;
  window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); };` });

async function openApp() {
  await send('Page.navigate', { url: `${BASE}/#create/llama-chat` });
  await sleep(400);
  const ok = await until(`!!document.querySelector('.tabs button') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && window.PAGES && PAGES.get('llama-chat') && PAGES.get('llama-chat').el`, 20000);
  if (!ok) throw new Error('the app did not start');
  await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), activateTab('create/llama-chat'), true)`);
  await sleep(700);
}
const openDrawer = async () => { if (phone && !(await ev(`${Q('.chat-main')}.classList.contains('list-open')`))) { await click('[data-act=list]'); await sleep(250); } };
async function openSeed() {
  await openDrawer();
  const ok = await ev(`(() => { const r = ${QA('.chat-item')}.find((x) => x.dataset.id === ${JSON.stringify(SEED)}); if (!r) return false; r.click(); return true; })()`);
  await sleep(300);
  return ok && (await until(`${QA('.chat-asst')}.length >= 1`, 5000));
}
const setBox = (t) => ev(`(() => { const x = ${Q('.chat-box')}; x.value = ${JSON.stringify(t)}; x.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const waitDone = (n = 1, ms = 30000) => until(`${QA('.chat-asst')}.length >= ${n} && ${QA('.chat-asst')}.every((a) => a.dataset.status !== 'streaming')`, ms);
const asstOf = (i) => `${QA('.chat-asst')}[${i}]`;
const modalText = () => ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); return m ? m.querySelector('.modal-msg').textContent : null; })()`);
async function modal(ok) {
  await until(`document.querySelector('.modal button[type=submit]')`, 3000);
  const t = await modalText();
  await ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); ${ok ? `m.querySelector('button[type=submit]').click()` : `Array.from(m.querySelectorAll('button')).find((x) => x.type !== 'submit').click()`}; return true; })()`);
  await sleep(350);
  return t;
}
const nth = (sel, i) => `${QA(sel)}[${i}]`;
const noOverflow = () => ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
const variantN = (i) => ev(`(() => { const n = ${asstOf(i)}.querySelector('[data-part=variant-n]'); return n ? n.textContent : null; })()`);

// ---------- start ----------
await send('Page.navigate', { url: `${BASE}/mock/llm?reset=1&ms=2` });
await sleep(400);
await J('/mock/chatstate?reset=1');
await hook('ms=2');
await send('Page.navigate', { url: 'about:blank' });
await sleep(100);
await openApp();
check('opening the seed conversation', await openSeed());

// ---------- 1: variants ----------
const v0 = await ev(`(() => { const a = ${asstOf(0)}; return { n: a.querySelector('[data-part=variant-n]').textContent, prev: a.querySelector('[data-act=variant-prev]').disabled, next: a.querySelector('[data-act=variant-next]').disabled, acts: Array.from(a.querySelectorAll('.chat-foot-actions [data-act]')).map((x) => x.dataset.act).join() }; })()`);
check('a message with 2 variants shows ‹ 2 / 2 ›, next disabled, then 复制 and 重新生成', v0.n === '2 / 2' && !v0.prev && v0.next && v0.acts === 'variant-prev,variant-next,copy,regen', JSON.stringify(v0));
check('a message with one variant has no switcher', (await ev(`!${asstOf(1)}.querySelector('[data-part=variants]')`)) && (await variantN(1)) === null);
const second0 = await ev(`${asstOf(0)}.querySelector('.chat-body').textContent`);
await ev(`${asstOf(0)}.querySelector('[data-act=variant-prev]').click()`);
check('‹ switches to variant 1: the label and the text change', await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '1 / 2'`, 4000) && (await ev(`${asstOf(0)}.querySelector('.chat-body').textContent`)) === '图里是一只橘猫。' && second0 !== '图里是一只橘猫。');
check('the panel keeps it: active 0', (await conv()).messages[1].active === 0);
await openApp();
check('after a reload the choice is still shown', (await openSeed()) && (await variantN(0)) === '1 / 2' && (await ev(`${asstOf(0)}.querySelector('.chat-body').textContent`)) === '图里是一只橘猫。');
await ev(`${asstOf(0)}.querySelector('[data-act=variant-next]').click()`);
check('› goes back to 2 / 2 (and the panel agrees)', await until(`${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '2 / 2'`, 4000) && (await conv()).messages[1].active === 1);

// ---------- 2: copy ----------
await ev(`${asstOf(0)}.querySelector('[data-act=copy]').click()`);
await sleep(200);
const want = (await conv()).messages[1].variants[1].content;
check('复制 on an answer puts its Markdown on the clipboard and toasts 已复制', (await ev(`window.__clip.pop()`)) === want && (await text('#toast')) === '已复制', want.slice(0, 50));
await ev(`${nth('.chat-user', 1)}.querySelector('[data-act=copy]').click()`);
await sleep(200);
check('复制 on a user message puts its text on the clipboard', (await ev(`window.__clip.pop()`)) === '那它为什么总钻纸箱？');
// the fallback: no clipboard API, document.execCommand('copy') with the text selected
await ev(`(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); window.__exec = []; document.execCommand = (c) => { window.__exec.push([c, document.activeElement && document.activeElement.value]); return true; }; return true; })()`);
await ev(`${nth('.chat-user', 1)}.querySelector('[data-act=copy]').click()`);
await sleep(250);
check('without the clipboard API the fallback copies the same text', JSON.stringify(await ev(`window.__exec`)) === JSON.stringify([['copy', '那它为什么总钻纸箱？']]) && (await text('#toast')) === '已复制');
await ev(`Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__clip.push(String(t)); return Promise.resolve(); } }, configurable: true })`);

// ---------- 3: regenerate ----------
const labelRegen = await ev(`${asstOf(0)}.querySelector('[data-act=regen]').textContent`);
check('the footer button reads 重新生成', labelRegen === '重新生成');
await ev(`${asstOf(0)}.querySelector('[data-act=regen]').click()`);
const m1 = await modal(false);
check('regenerating a message with later messages asks first (2 later), cancel changes nothing', m1 === '重新生成会删掉这条回答后面的 2 条消息。继续吗？' && (await conv()).messages.length === 4 && (await variantN(0)) === '2 / 2', m1);
await ev(`${asstOf(0)}.querySelector('[data-act=regen]').click()`);
await modal(true);
check('confirmed: a third variant is generated and shown', (await waitDone(1, 20000)) && (await until(`${QA('.chat-asst')}.length === 1 && ${asstOf(0)}.querySelector('[data-part=variant-n]') && ${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '3 / 3'`, 8000)));
const c3 = await conv();
check('the panel: later messages deleted, 3 variants, the new one active', c3.messages.length === 2 && c3.messages[1].variants.length === 3 && c3.messages[1].active === 2 && c3.messages[1].variants[2].status === 'done', JSON.stringify([c3.messages.length, c3.messages[1].variants.length, c3.messages[1].active]));
const rb = await ev(`window.__reqs.filter((r) => r[0] === '/api/chat/regenerate').map((r) => JSON.parse(r[2]))`);
check('the regenerate body: conversation, message, options, thinking, plugin, machine', rb.length === 1 && rb[0].conversation === SEED && rb[0].message === c3.messages[1].id && !!rb[0].options && 'thinking' in rb[0] && rb[0].plugin === 'llama-chat' && /\//.test(rb[0].machine), JSON.stringify(rb));
await ev(`${asstOf(0)}.querySelector('[data-act=regen]').click()`);
check('the last message regenerates without a question (a fourth variant)', await until(`${asstOf(0)}.querySelector('[data-part=variant-n]') && ${asstOf(0)}.querySelector('[data-part=variant-n]').textContent === '4 / 4'`, 15000) && !(await ev(`!!document.querySelector('.modal')`)) && (await waitDone(1, 15000)));
// an error, then 重试
await hook('fail=1');
await ev(`${asstOf(0)}.querySelector('[data-act=regen]').click()`);
check('a failing regenerate leaves an error note with 重试', await until(`${asstOf(0)}.dataset.status === 'error' && ${asstOf(0)}.querySelector('[data-act=retry]')`, 15000), await ev(`${asstOf(0)}.textContent`));
await hook('reset=1&ms=2');
await ev(`${asstOf(0)}.querySelector('[data-act=retry]').click()`);
check('重试 generates a new variant that finishes', (await until(`${asstOf(0)}.dataset.status === 'done' && ${asstOf(0)}.querySelector('[data-part=variant-n]') && !${asstOf(0)}.querySelector('[data-act=retry]')`, 15000)));
const c4 = await conv();
check('the panel has 6 variants, the last is done', c4.messages[1].variants.length === 6 && c4.messages[1].variants[5].status === 'done' && c4.messages[1].active === 5, JSON.stringify([c4.messages[1].variants.length, c4.messages[1].active]));
await shot(join(out, `actions-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));

// ---------- 4: edit ----------
await setBox('第二个问题');
await click('[data-act=send]');
check('a second question is answered (4 messages)', (await waitDone(2, 20000)) && (await conv()).messages.length === 4);
const idUser1 = (await conv()).messages[0].id;
await ev(`${nth('.chat-user', 0)}.querySelector('[data-act=edit]').click()`);
const ed = await ev(`(() => { const f = document.querySelector('.chat-edit'); return f ? { val: f.querySelector('textarea').value, thumbs: f.querySelectorAll('.chat-thumb').length, xs: f.querySelectorAll('[data-act=edit-remove-image]').length, btns: Array.from(f.querySelectorAll('.chat-edit-actions button')).map((x) => x.textContent).join() } : null; })()`);
check('编辑: a text box with the text, the picture with ×, 保存并重新发送 and 取消', !!ed && ed.val === '这张图里是什么？' && ed.thumbs === 1 && ed.xs === 1 && ed.btns === '保存并重新发送,取消', JSON.stringify(ed));
if (phone) check('the edit form fits at 390 px', await noOverflow());
await shot(join(out, `edit-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
await ev(`(() => { const t = document.querySelector('.chat-edit textarea'); t.value = '改了一半'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await click('[data-act=edit-cancel]');
check('取消 restores the bubble and changes nothing', (await until(`!document.querySelector('.chat-edit')`, 2000)) && (await text('.chat-user .chat-utext')) === '这张图里是什么？' && (await ev(`${QA('.chat-thumb')}.length`)) === 1 && (await conv()).messages[0].text === '这张图里是什么？' && (await conv()).messages.length === 4);
await ev(`${nth('.chat-user', 0)}.querySelector('[data-act=edit]').click()`);
await ev(`(() => { const t = document.querySelector('.chat-edit textarea'); t.value = '改过的问题'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-act=edit-remove-image]').click(); return true; })()`);
check('× removes the picture from the form', await ev(`document.querySelectorAll('.chat-edit .chat-thumb').length === 0`));
await click('[data-act=edit-save]');
const m2 = await modal(false);
check('saving asks first: 「编辑后会删掉这条后面的 3 条消息，重新回答。继续吗？」; cancel keeps the form and the data', m2 === '编辑后会删掉这条后面的 3 条消息，重新回答。继续吗？' && !!(await ev(`document.querySelector('.chat-edit')`)) && (await conv()).messages[0].text === '这张图里是什么？' && (await ev(`!${Q('[data-act=edit-save]')}.disabled`)), m2);
await click('[data-act=edit-save]');
await modal(true);
check('confirmed: it answers again', await until(`${QA('.chat-asst')}.length === 1 && ${QA('.chat-user')}.length === 1`, 10000) && (await waitDone(1, 20000)) && (await text('.chat-user .chat-utext')) === '改过的问题');
const c5 = await conv();
check('the panel: text and pictures changed, edited set, the rest deleted, a new answer', c5.messages.length === 2 && c5.messages[0].id === idUser1 && c5.messages[0].text === '改过的问题' && c5.messages[0].images.length === 0 && !!c5.messages[0].edited && c5.messages[1].variants.length === 1 && c5.messages[1].variants[0].status === 'done', JSON.stringify(c5.messages.map((m) => [m.role, m.text])));
const eb = await ev(`window.__reqs.filter((r) => r[0] === '/api/chat/edit').map((r) => JSON.parse(r[2]))`);
check('the edit body: message, text, images [], options, thinking', eb.length === 1 && eb[0].message === idUser1 && eb[0].text === '改过的问题' && Array.isArray(eb[0].images) && eb[0].images.length === 0 && !!eb[0].options && 'thinking' in eb[0], JSON.stringify(eb));
// an edit with no later message asks nothing and keeps a picture: use 编辑 with no change on the only pair
await ev(`${nth('.chat-user', 0)}.querySelector('[data-act=edit]').click()`);
await click('[data-act=edit-save]');
await sleep(300);
const noAsk = !(await ev(`!!document.querySelector('.modal')`));
check('an edit with no later messages asks nothing', noAsk && (await waitDone(1, 20000)), `${noAsk} ${await ev(`${QA('.chat-user')}.length + ' ' + (${Q('.chat-edit')} ? 'form' : 'noform') + ' ' + document.querySelector('#toast').textContent`)}`);

// ---------- 5: delete a user message ----------
await setBox('这个会被删掉');
await click('[data-act=send]');
check('another question is answered', (await waitDone(2, 20000)) && (await conv()).messages.length === 4);
const idDel = (await conv()).messages[2].id;
await ev(`${nth('.chat-user', 1)}.querySelector('[data-act=delete]').click()`);
const m3 = await modal(false);
check('删除 asks first; cancel keeps everything', !!m3 && (await conv()).messages.length === 4 && (await ev(`${QA('.chat-user')}.length`)) === 2, m3);
await ev(`${nth('.chat-user', 1)}.querySelector('[data-act=delete]').click()`);
await modal(true);
check('confirmed: the message and its answer are gone, 已删除', await until(`${QA('.chat-user')}.length === 1 && ${QA('.chat-asst')}.length === 1`, 5000) && (await text('#toast')) === '已删除');
const c6 = await conv();
check('the panel: 2 messages left, the deleted id is gone', c6.messages.length === 2 && !c6.messages.some((m) => m.id === idDel));

// ---------- 6: export ----------
const hasHeadBtn = !phone && (await ev(`!!${Q('[data-part=head-actions] [data-act=export]')}`));
if (phone) {
  await click('[data-act=head-menu]');
  await sleep(200);
  check('the header ⋯ menu has 导出', await ev(`${QA('.chat-menu .chat-mi')}.some((x) => x.dataset.act === 'export' && x.textContent === '导出')`));
  await ev(`${Q('.chat-menu [data-act=export]')}.click()`);
} else {
  check('the header has 导出 before API', hasHeadBtn && (await ev(`${QA('[data-part=head-actions] button')}.map((x) => x.dataset.act).filter((a) => a === 'export' || a === 'api').join()`)) === 'export,api');
  await click('[data-part=head-actions] [data-act=export]');
}
await sleep(200);
const dl = await ev(`window.__dl.pop()`);
check('导出 downloads /api/chat/conversations/<id>/export', !!dl && dl[0] === `/api/chat/conversations/${SEED}/export`, JSON.stringify(dl));
const md = await ev(`fetch(${JSON.stringify(dl ? dl[0] : '/x')}).then(async (r) => ({ s: r.status, ct: r.headers.get('content-type'), cd: r.headers.get('content-disposition'), t: await r.text() }))`);
check('the file is Markdown with the title, the user text and the answer', md.s === 200 && /markdown/.test(md.ct) && /\.md/.test(md.cd) && md.t.startsWith('# 猫为什么喜欢纸箱') && md.t.includes('改过的问题') && md.t.includes('## 我'), JSON.stringify(md).slice(0, 300));
await openDrawer();
await ev(`${QA('.chat-item')}.find((x) => x.dataset.id === ${JSON.stringify(SEED)}).querySelector('[data-act=row-menu]').click()`);
await sleep(200);
check('the list row menu has 导出 between 改名 and 删除', (await ev(`${QA('.chat-menu .chat-mi')}.map((x) => x.textContent).join()`)) === '改名,导出,删除');
await ev(`${Q('.chat-menu [data-act=export]')}.click()`);
await sleep(200);
const dl2 = await ev(`window.__dl.pop()`);
check('the row menu export downloads the same url', !!dl2 && dl2[0] === `/api/chat/conversations/${SEED}/export`, JSON.stringify(dl2));
await ev(`(() => { const m = document.querySelector('.chat-main'); if (m) m.classList.remove('list-open'); return true; })()`);

// ---------- 7: hover / touch ----------
const op = () => ev(`getComputedStyle(${nth('.chat-user', 0)}.querySelector('.chat-user-actions')).opacity`);
if (phone) {
  check('touch: the user actions are shown without hover', (await ev(`matchMedia('(pointer: coarse)').matches`)) && (await op()) === '1');
} else {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await sleep(250);
  const off = await op();
  await ev(`${nth('.chat-user', 0)}.scrollIntoView({ block: 'center' })`);
  await sleep(200);
  const r = await ev(`(() => { const r = ${nth('.chat-user', 0)}.querySelector('.chat-bubble').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1] });
  await sleep(300);
  const on = await op();
  check('mouse: the user actions appear on hover only', off === '0' && on === '1', `${off} ${on}`);
}
check('the user actions are 复制, 编辑, 删除', (await ev(`${QA('.chat-user .chat-user-actions')}[0].textContent`)) === '复制编辑删除');

// ---------- 8: the header buttons are readable (contrast) ----------
if (!phone) {
  const cs = await ev(`(() => {
    const parse = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return m.slice(0, 3); };
    const lum = (rgb) => { const f = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    return ${QA('[data-part=head-actions] button')}.map((bt) => { const s = getComputedStyle(bt); return [bt.dataset.act, Math.round(ratio(parse(s.color), parse(s.backgroundColor)) * 10) / 10, s.color, s.backgroundColor]; });
  })()`);
  check('the header buttons (API, 删除, 导出) have a contrast of at least 4.5', cs.length >= 3 && cs.every((x) => x[1] >= 4.5), JSON.stringify(cs));
  await shot(join(out, `head-${dark ? 'dark' : 'light'}.png`));
}

// ---------- 9: layout and errors ----------
check('no horizontal overflow', await noOverflow());
await shot(join(out, `end-${phone ? '390' : '1200'}-${dark ? 'dark' : 'light'}.png`));
const errs = b.errors.filter((e) => !/Failed to load resource|favicon|net::ERR/.test(e));
check('no page errors', errs.length === 0, errs.join(' | '));
b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`${results.length - failed.length}/${results.length} passed`);
console.log(failed.length ? 'SOME FAILED' : 'ALL PASS');
