// LoRA 触发词 of the MOSS page: a 触发词 button in the 扩写 row (a row of its own in 一句话改图) opens a panel
// over the page with a search box; a click puts a word in, the next takes it out; 画师 tags (the loras input's
// triggers.lead) go together at the start of the first line, ", " between them; 扩写 keeps them and expands the
// rest. The mock's MoeMoeMoss LoRA brings deepseek-tan and some <|artist|>…<|/artist|> tags.
// usage: node cdp_triggers.mjs <out-dir> [phone] [dark]   (fresh mock via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 400)); };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.setItem('cg-expand-model:moss-image', 'external'); } catch (_) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); };` });
const until = async (fn, ms = 10000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(fn); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const P = `PAGES.get('moss-image')`;
const C = '[data-plugin=moss-image]';
const promptBox = `document.querySelector('${C} textarea[data-input=prompt]')`;
const prompt = () => ev(`${promptBox}.value`);
const writePrompt = (v) => ev(`(() => { const t = ${promptBox}; t.value = ${JSON.stringify(v)}; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const trig = `document.querySelector('${C} .gen-trig')`;
const btnText = () => ev(`${trig}.querySelector('.gen-trig-btn').textContent`);
const popOpen = () => ev(`!${trig}.querySelector('.gen-trig-pop').hidden`);
const chip = (label) => `Array.from(${trig}.querySelectorAll('.gen-chip')).find((c) => c.textContent === ${JSON.stringify(label)})`;
const clickChip = (label) => ev(`(${chip(label)}.click(), true)`);
const chipOn = (label) => ev(`(() => { const c = ${chip(label)}; return c.classList.contains('on') && c.getAttribute('aria-pressed') === 'true'; })()`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const A = '<|artist|>ciloranko<|/artist|>';
const B = '<|artist|>wlop<|/artist|>';
const TEXT = '雨夜的东京街头，少女回头看';

await send('Page.navigate', { url: `${BASE}/#create/moss-image` });
await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${P}.ready() && !!${P}.lists && !!document.querySelector('${C} .gen-expand')`, 30000, 250);
await ev(`(document.querySelectorAll('.modal-backdrop').forEach((m) => m.remove()), true)`);
await sleep(500);
// the outside model for 扩写 (the 设置 tab's card does the same)
await ev(`api('PUT', '/api/settings', { expand: { kind: 'openai', base_url: 'https://api.example.com/v1', model: 'm-test', api_key: 'sk-test-0123456789abcd' } }).then((s) => (applySettings(s), true))`);
await until(`state.settings.expand.configured`);
const words = await ev(`${P}.setting('extra_models')[0].trained_words`);

// ---------- no LoRA: no button ----------
check('no LoRA yet: no 触发词 button and no list under the prompt', await ev(`${trig}.hidden && !document.querySelector('${C} .gen-triggers')`));
await ev(`(document.querySelector('${C} [data-act=lora-add]').click(), true)`);
await until(`!${trig}.hidden`, 5000);
const row = await ev(`(() => { const r = document.querySelector('${C} .gen-expand'); const t = ${trig}; const f = document.querySelector('${C} textarea[data-input=negative]').closest('.gen-textfield');
  return { inRow: t.parentElement === r, last: r.lastElementChild.classList.contains('gen-expand-note') ? r.lastElementChild.previousElementSibling === t : r.lastElementChild === t,
    gap: Math.round(f.getBoundingClientRect().top - r.getBoundingClientRect().bottom), list: !!document.querySelector('${C} .gen-triggers') }; })()`);
check('a LoRA with trigger words: the 触发词 button sits in the 扩写 row, nothing else is added under it', row.inRow && row.last && !row.list && row.gap < 40, JSON.stringify(row));
check('the button counts the words', (await btnText()) === `触发词（${words.length}）`, `${await btnText()} / ${words.length}`);

// ---------- the panel ----------
// in the page, not the window: opening scrolls the panel into view where the window is short (a phone)
const fieldTop = () => ev(`Math.round(document.querySelector('${C} textarea[data-input=negative]').getBoundingClientRect().top + scrollY)`);
const top0 = await fieldTop();
await ev(`(${trig}.querySelector('.gen-trig-btn').click(), true)`);
await until(`!${trig}.querySelector('.gen-trig-pop').hidden`, 2000);
await sleep(150);
const pop = await ev(`(() => { const p = ${trig}.querySelector('.gen-trig-pop'); const r = p.getBoundingClientRect();
  return { chips: p.querySelectorAll('.gen-chip').length, title: p.querySelector('.gen-trig-title').textContent, focus: document.activeElement === p.querySelector('.gen-trig-search'),
    expanded: ${trig}.querySelector('.gen-trig-btn').getAttribute('aria-expanded'), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, groups: p.querySelectorAll('.gen-trig-group .gen-label').length,
    artist: Array.from(p.querySelectorAll('.gen-chip')).some((c) => c.textContent === '画师 ciloranko' && c.title === ${JSON.stringify(A)}) }; })()`);
check('打开: every word, 画师 tags by their short name (the tag itself as the tooltip), the title says how tags work', pop.chips === words.length && pop.artist && pop.title.includes('画师标签') && pop.expanded === 'true' && pop.groups === 0, JSON.stringify(pop));
check(phone ? 'phone: the search box does not take the focus (no keyboard pops up)' : 'with a mouse the search box has the focus', phone ? !pop.focus : pop.focus, JSON.stringify(pop));
check('the panel lies over the page: the fields below do not move, and it stays inside the window', (await fieldTop()) === top0 && pop.left >= 0 && pop.right <= pop.vw, `${top0} -> ${await fieldTop()} ${JSON.stringify(pop)}`);
await shot(join(out, 'panel.png'));

// search
const search = (q) => ev(`(() => { const s = ${trig}.querySelector('.gen-trig-search'); s.value = ${JSON.stringify(q)}; s.dispatchEvent(new Event('input', { bubbles: true })); return Array.from(${trig}.querySelectorAll('.gen-chip')).filter((c) => !c.hidden).map((c) => c.textContent); })()`);
const s1 = await search('cilo');
check('搜索 cilo: only 画师 ciloranko', JSON.stringify(s1) === JSON.stringify(['画师 ciloranko']), JSON.stringify(s1));
const s2 = await search('zzz');
check('搜索 with no match: says so', s2.length === 0 && (await ev(`!${trig}.querySelector('.gen-trig-none').hidden`)), JSON.stringify(s2));
await search('');

// a 画师 tag goes to the start of the first line; a second one joins it with ", "
await writePrompt(TEXT);
await clickChip('画师 ciloranko');
check('画师 ciloranko: at the start, on a line of its own', (await prompt()) === `${A}\n${TEXT}`, JSON.stringify(await prompt()));
check('…its chip is marked and the button counts it', (await chipOn('画师 ciloranko')) && (await btnText()) === `触发词 1/${words.length}`, await btnText());
await clickChip('画师 wlop');
check('画师 wlop as well: both on the first line, comma between them (blending styles)', (await prompt()) === `${A}, ${B}\n${TEXT}`, JSON.stringify(await prompt()));
// a plain trigger word goes where the user was typing (here: no caret yet, so at the end)
await clickChip('deepseek-tan');
check('deepseek-tan: into the text, not the tags', (await prompt()) === `${A}, ${B}\n${TEXT}, deepseek-tan`, JSON.stringify(await prompt()));
check('the panel stays open while picking', await popOpen());
await clickChip('画师 ciloranko');
check('a second click takes 画师 ciloranko out again', (await prompt()) === `${B}\n${TEXT}, deepseek-tan` && !(await chipOn('画师 ciloranko')), JSON.stringify(await prompt()));
await clickChip('deepseek-tan');
check('…and deepseek-tan with its comma', (await prompt()) === `${B}\n${TEXT}`, JSON.stringify(await prompt()));
// typing in the prompt updates the marks
await writePrompt(`${TEXT}, deepseek-tan`);
check('a word typed by hand is marked too', (await chipOn('deepseek-tan')) && !(await chipOn('画师 wlop')) && (await btnText()) === `触发词 1/${words.length}`, await btnText());
await writePrompt(`${B}\n${TEXT}`);

// closing: Esc, a click outside
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
check('Esc closes the panel', !(await popOpen()) && (await ev(`${trig}.querySelector('.gen-trig-btn').getAttribute('aria-expanded')`)) === 'false');
await ev(`(${trig}.querySelector('.gen-trig-btn').click(), true)`);
await until(`!${trig}.querySelector('.gen-trig-pop').hidden`, 2000);
const outPt = await ev(`(() => { const r = document.querySelector('${C} textarea[data-input=prompt]').getBoundingClientRect(); return [Math.round(r.left + 20), Math.round(r.top + 10)]; })()`);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: outPt[0], y: outPt[1], button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: outPt[0], y: outPt[1], button: 'left', clickCount: 1 });
await sleep(150);
check('a click outside closes it', !(await popOpen()));

// ---------- 扩写 keeps the tags ----------
const sent0 = (await reqs(`/POST .*\\/api\\/expand$/`)).length;
await writePrompt(`${A}, ${B}\n${TEXT}`);
await ev(`(document.querySelector('${C} .gen-expand-go').click(), true)`);
const expanded = await until(`${promptBox}.value.includes('A detailed picture of') && ${promptBox}.value`, 8000);
const sent = (await reqs(`/POST .*\\/api\\/expand$/`)).slice(sent0);
const body = sent.length ? JSON.parse(sent[0][2]) : {};
check('扩写 sends only the text after the tags', sent.length === 1 && body.prompt === TEXT, JSON.stringify(body));
check('…and puts the tags back on the first line', expanded === `${A}, ${B}\nA detailed picture of: ${TEXT} (by m-test)`, JSON.stringify(expanded));
await ev(`(document.querySelector('${C} .gen-expand-undo').click(), true)`);
check('还原: the prompt as it was, tags included', (await prompt()) === `${A}, ${B}\n${TEXT}`, JSON.stringify(await prompt()));
await writePrompt(`${A}, ${B}`);
const sent1 = (await reqs(`/POST .*\\/api\\/expand$/`)).length;
await ev(`(document.querySelector('${C} .gen-expand-go').click(), true)`);
await until(`document.getElementById('toast').textContent.includes('标签后面')`, 3000);
check('only tags: asks for a description first, sends nothing', (await toastText()).includes('开头的标签后面先写上描述') && (await reqs(`/POST .*\\/api\\/expand$/`)).length === sent1, await toastText());
await shot(join(out, 'tags.png'));

// ---------- 一句话改图: no 扩写, the button in a row of its own ----------
await ev(`(${P}.setMode('edit'), true)`);
await sleep(500);
const edit0 = await ev(`(() => { const t = document.querySelector('${C} .gen-trig'); const r = t && t.parentElement;
  return { expand: !!document.querySelector('${C} .gen-expand'), rowHidden: !!r && r.hidden, loras: !!document.querySelector('${C} [data-act=lora-add]') }; })()`);
check('一句话改图: no 扩写 row, and no empty row for 触发词 while no LoRA is chosen', !edit0.expand && edit0.loras && edit0.rowHidden, JSON.stringify(edit0));
await ev(`(document.querySelector('${C} [data-act=lora-add]').click(), true)`);
await until(`!document.querySelector('${C} .gen-trig').hidden`, 5000);
const edit = await ev(`(() => { const t = document.querySelector('${C} .gen-trig'); const r = t.parentElement; const ta = document.querySelector('${C} textarea[data-input=prompt]');
  return { own: r.classList.contains('gen-tools') && !r.hidden, under: Math.round(r.getBoundingClientRect().top - ta.getBoundingClientRect().bottom) }; })()`);
check('…with a LoRA the 触发词 button has a row of its own under the instruction', edit.own && edit.under >= 0 && edit.under < 40, JSON.stringify(edit));
await ev(`(${P}.setMode('t2i'), true)`);
await sleep(400);

if (phone) {
  const over = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: no overflow', over <= 1, String(over));
}
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
