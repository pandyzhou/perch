// Two more plugins on the generated pages (docs/page-generator.md §10.1, items 9 and 10): hello-comfy, a small second
// ComfyUI plugin with its own page that can submit, and broken-build, whose build.js has a syntax error on line 2.
// usage: node cdp_extra.mjs <out-dir> [phone] [dark]   (mock: fresh with MOCK_EXTRA=1, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 700)); };
await fetch(`${MOCK}/mock/pending?n=0`);
await fetch(`${MOCK}/mock/comfy?reset=1&slow=40`);
const b = await browser(phone ? 9483 : 9484, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900 });
const { send, ev, shot } = b;
const until = async (fn, ms = 15000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(fn); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(step);
  }
};
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); Object.keys(localStorage).filter((k) => /^cg-(page|gen)/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) {}`,
});

// ---------- hello-comfy: its own page, one mode ----------
const H = '[data-plugin=hello-comfy]';
const HG = `PAGES.get('hello-comfy')`;
await send('Page.navigate', { url: `${MOCK}/#create/hello-comfy` });
await until(`typeof PAGES !== 'undefined' && PAGES.has('hello-comfy') && ${HG}.ready()`, 30000, 200);
await sleep(600);
const subs = await ev(`Array.from(document.querySelectorAll('#create-sub button')).map((x) => x.textContent.trim())`);
check('both plugins have a sub-page button next to 素材库 and 插件', subs.some((t) => t.includes('你好 ComfyUI')) && subs.some((t) => t.includes('坏脚本')) && subs.some((t) => t.includes('MOSS')), JSON.stringify(subs));
const shape = await ev(`({ title: document.querySelector('${H} h2').textContent, modes: Array.from(document.querySelectorAll('${H} .gen-modes button')).map((x) => x.textContent), inputs: Array.from(document.querySelectorAll('${H} [data-input]')).map((x) => x.dataset.input), moss: !!document.querySelector('[data-plugin=moss-image]'), hint: document.querySelector('${H} .gen-mode-hint').textContent })`);
check('hello-comfy draws its own page: one mode, its prompt, style, steps, toggle and count', shape.title.includes('你好 ComfyUI') && shape.modes.length === 1 && shape.modes[0].startsWith('画一张')
  && ['prompt', 'style', 'steps', 'big', 'count'].every((k) => shape.inputs.includes(k)) && shape.hint === '写一句话，画一张小图。', JSON.stringify(shape));
check('the generated pane holds a card for each plugin, the MOSS one too', (await ev(`document.querySelectorAll('#create-pane-page .gen-card').length`)) >= 2);
await shot(join(out, 'hello-comfy.png'));
// submit with the prompt empty: refused with the page's text; then a real one
await ev(`(document.querySelector('${H} .gen-submit button').click(), true)`);
await sleep(300);
check('an empty prompt is refused with the spec\'s own message', (await ev(`document.getElementById('toast').textContent`)) === '先写提示词', await ev(`document.getElementById('toast').textContent`));
await ev(`(() => { const t = document.querySelector('${H} textarea[data-input=prompt]'); t.value = '一只会打招呼的小狐狸'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('${H} .gen-submit button').click(), true)`);
const sub = await until(`${HG}.runner.jobs.length > 0 ? ${HG}.runner.jobs[0] : null`, 8000);
check('submit: a job with the machine and the build.js params', !!sub && sub.meta && sub.meta.prompt === '一只会打招呼的小狐狸' && sub.meta.mode === 'draw' && sub.meta.steps === 8, JSON.stringify(sub));
check('the job finishes and its picture waits for a verdict (pending output)', !!(await until(`${HG}.runner.jobs[0].status === 'done' && ${HG}.runner.waiting().length === 1`, 20000)));
await sleep(500);
const review = await ev(`({ review: !document.querySelector('${H} .gen-review').hidden, keep: !!document.querySelector('${H} .gen-review-actions .primary'), stage: !document.querySelector('${H} .gen-stage img') ? '' : document.querySelector('${H} .gen-stage img').getAttribute('src').slice(0, 20) })`);
check('the review bar shows 放入素材库 for it', review.review && review.keep, JSON.stringify(review));
await shot(join(out, 'hello-comfy-done.png'));
// the mock does not carry out a verdict that comes before the file is on the panel: wait for it
await until(`!!${HG}.runner.waiting()[0] && ${HG}.runner.waiting()[0].stored`, 8000);
await ev(`(document.querySelector('${H} .gen-review-actions .primary').click(), true)`);
const inLib = await until(`fetch('/api/library?section=generated&plugin=hello-comfy').then((r) => r.json()).then((d) => (d.items || []).some((i) => i.path.startsWith('generated/hello-comfy/')))`, 8000);
check('放入素材库: the picture goes to generated/hello-comfy/ in the 素材库', !!inLib, await ev(`fetch('/api/library?section=generated&plugin=hello-comfy').then((r) => r.text())`));
// the second page does not get the first one's form
await ev(`(activateTab('create/moss-image'), history.replaceState(null, '', '#create/moss-image'), true)`);
await sleep(500);
check('the MOSS page is its own: its prompt is not hello-comfy\'s', (await ev(`document.querySelector('[data-plugin=moss-image] textarea[data-input=prompt]').value`)) !== '一只会打招呼的小狐狸');

// ---------- broken-build: the note with its line ----------
const B = '[data-plugin=broken-build]';
await ev(`(activateTab('create/broken-build'), history.replaceState(null, '', '#create/broken-build'), true)`);
const note = await until(`(() => { const n = document.querySelector('${B} [data-part=build-note]'); return n && !n.hidden ? n.textContent : null; })()`, 10000);
check('a syntax error in build.js: the note names the plugin and line 2', !!note && note.startsWith('「坏脚本」的 build.js 第 2 行有错误：SyntaxError:') && note.includes('编辑') && note.includes('怎么写？'), note);
const off = await ev(`({ submit: document.querySelector('${B} .gen-submit button').disabled, form: !!document.querySelector('${B} textarea[data-input=prompt]'), hello: !!document.querySelector('${H}') })`);
check('meanwhile the form is drawn and submit is off; the other page is not affected', off.submit && off.form && off.hello, JSON.stringify(off));
await shot(join(out, 'broken-build.png'));
await ev(`(document.querySelector('${B} [data-act=edit-build]').click(), true)`);
const ed = await until(`(() => { const m = document.querySelector('.ed-modal'); if (!m || m.querySelector('.ed-path').textContent !== 'build.js') return null; const ta = m.querySelector('textarea'); const n = ta.value.slice(0, ta.selectionStart).split('\\n').length; return { line: n, text: ta.value.split('\\n')[n - 1] }; })()`, 8000);
check('编辑 opens that plugin\'s build.js at line 2', !!ed && ed.line === 2 && ed.text === 'const broken = ;', JSON.stringify(ed));
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(300);

const errs = b.errors.filter((x) => !/Failed to load resource|WebSocket connection/.test(x));
check('no script errors in the page', errs.length === 0, errs.slice(0, 3).join(' | '));
await fetch(`${MOCK}/mock/comfy?reset=1`);
const fails = results.filter((r) => r[0] === 'FAIL');
console.log(fails.length ? `FAILED ${fails.length}/${results.length}` : `ALL PASS (${results.length})`);
b.close();
process.exit(0);
