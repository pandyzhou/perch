// 扩写: the 设置 tab's 扩写提示词 card (the outside model, its key never shown, the instruction, 测试) and
// the 扩写 row under the MOSS page's prompt (外部模型 via /api/expand, 机器上的模型 via build.js expand as a
// text-only workflow that stays out of the job list), 还原; no 扩写 in 一句话改图; no 提示词增强 any more.
// usage: node cdp_expand.mjs <out-dir> [phone] [dark]   (fresh mock via run_check.sh)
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
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); localStorage.removeItem('cg-expand-model:moss-image'); } catch (_) {}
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
const setVal = (sel, v) => ev(`(() => { const x = document.querySelector(${JSON.stringify(sel)}); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event('input', { bubbles: true })); x.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const click = (sel) => ev(`(document.querySelector(${JSON.stringify(sel)}).click(), true)`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const confirmOk = () => ev(`(() => { const m = Array.from(document.querySelectorAll('.modal')).pop(); m.querySelector('button[type=submit]').click(); return true; })()`);

await send('Page.navigate', { url: `${BASE}/#settings` });
await until(`typeof state !== 'undefined' && !!state.settings && !!state.settings.expand && document.getElementById('exp-system').value.length > 100`, 20000);
await sleep(500);

// ---------- 设置: 扩写提示词 ----------
const s0 = await ev(`({ key: document.getElementById('exp-key-state').textContent, sys: document.getElementById('exp-system').value.slice(0, 40), kind: document.getElementById('exp-kind').value, clear: document.getElementById('btn-exp-clear-key').hidden })`);
check('the card: no key yet, the default instruction (the official template), OpenAI 兼容', s0.key === '还没有填密钥。' && s0.sys.startsWith('You are a prompt engineer') && s0.kind === 'openai' && s0.clear, JSON.stringify(s0));
await setVal('#exp-base', 'https://api.example.com/v1/');
await setVal('#exp-model', 'm-test');
await setVal('#exp-key', 'sk-test-0123456789abcd');
await click('#btn-exp-save');
await until(`state.settings.expand.configured === true`);
const put1 = (await reqs(`/PUT .*\\/api\\/settings$/`)).pop();
const body1 = put1 ? JSON.parse(put1[2]) : {};
const s1 = await ev(`({ key: document.getElementById('exp-key-state').textContent, keyInput: document.getElementById('exp-key').value, base: document.getElementById('exp-base').value, state: JSON.stringify(state.settings), clear: document.getElementById('btn-exp-clear-key').hidden })`);
check('保存: the key goes to the panel once; the page then shows only its end, the input is empty', body1.expand && body1.expand.api_key === 'sk-test-0123456789abcd' && s1.key.includes('…abcd') && s1.keyInput === '' && !s1.state.includes('sk-test') && !s1.clear, JSON.stringify([body1, s1]));
check('the address is kept without its trailing /', s1.base === 'https://api.example.com/v1', s1.base);
// a later save without a key keeps it
await setVal('#exp-model', 'm-test-2');
await click('#btn-exp-save');
await until(`state.settings.expand.model === 'm-test-2'`);
const put2 = JSON.parse((await reqs(`/PUT .*\\/api\\/settings$/`)).pop()[2]);
check('a save with the key field empty sends no key (it stays)', !('api_key' in put2.expand) && (await ev(`state.settings.expand.key_set`)), JSON.stringify(put2));
// the instruction: own text, then the default again
await setVal('#exp-system', 'Rewrite the request as one vivid English sentence.');
await click('#btn-exp-save');
await until(`state.settings.expand.system === 'Rewrite the request as one vivid English sentence.'`);
check('an own instruction is saved', (await ev(`state.settings.expand.system`)) === 'Rewrite the request as one vivid English sentence.');
await click('#btn-exp-default');
check('恢复默认要求 puts the template back in the box', (await ev(`document.getElementById('exp-system').value.startsWith('You are a prompt engineer')`)));
await click('#btn-exp-save');
await until(`state.settings.expand.system === ''`);
check('…saved, the default is stored as "the default"', (await ev(`state.settings.expand.system`)) === '');
await setVal('#exp-system', 'Rewrite the request as one vivid English sentence.');
await click('#btn-exp-save');
await until(`state.settings.expand.system !== ''`);
// 测试
await click('#btn-exp-test');
const tested = await until(`(() => { const o = document.getElementById('exp-output'); return !o.classList.contains('hidden') && o.textContent.startsWith('A detailed picture of') && o.textContent; })()`, 8000);
check('测试外部模型: the answer shows', typeof tested === 'string' && tested.includes('一只橘猫趴在窗台上晒太阳') && tested.includes('m-test-2'), String(tested));
await shot(join(out, 'settings-expand.png'));
// 删掉密钥
await click('#btn-exp-clear-key');
await sleep(300);
await confirmOk();
await until(`state.settings.expand.key_set === false`);
check('删掉密钥: no key, not configured', (await ev(`!state.settings.expand.configured && document.getElementById('exp-key-state').textContent === '还没有填密钥。'`)));

// ---------- the MOSS page ----------
const P = `PAGES.get('moss-image')`;
const C = '[data-plugin=moss-image]';
const promptBox = `document.querySelector('${C} textarea[data-input=prompt]')`;
await ev(`(activateTab('create/moss-image'), true)`);
await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${P}.ready() && !!${P}.lists && !!document.querySelector('${C} .gen-expand')`, 30000, 250);
await sleep(600);
const models = () => ev(`(() => { const r = document.querySelector('${C} .gen-expand'); return { opts: Array.from(r.querySelectorAll('select option')).map((o) => [o.value, o.textContent, o.dataset.desc || '']),
  shown: r.querySelector('.mem-select-label').textContent }; })()`);
const bar = await ev(`(() => { const r = document.querySelector('${C} .gen-expand'); return { go: r.querySelector('.gen-expand-go').textContent, opts: Array.from(r.querySelectorAll('select option')).map((o) => [o.value, o.textContent, o.dataset.desc || '']), undo: r.querySelector('.gen-expand-undo').hidden,
  enhance: !!document.querySelector('${C} [data-input=enhance]'), advanced: document.querySelector('${C} .gen-adv').textContent.includes('提示词增强') }; })()`);
check('t2i: 扩写 under the prompt, no 还原 yet', bar.go === '扩写' && bar.undo, JSON.stringify(bar));
check('the machine\'s model is offered by its name (the text encoder\'s, as 高级设置 names it), 机器上的模型 under it', JSON.stringify(bar.opts[0]) === JSON.stringify(['machine', 'Qwen3.5 Heretic', '机器上的模型']), JSON.stringify(bar.opts));
check('no outside model set up: 外部模型, and where to set it up', JSON.stringify(bar.opts[1]) === JSON.stringify(['external', '外部模型', '还没有配置：到「设置」里填']), JSON.stringify(bar.opts));
check('no 提示词增强 switch any more', !bar.enhance && !bar.advanced, JSON.stringify(bar));
const ORIGINAL = '雨夜的东京街头，少女回头看';
const writePrompt = (v) => ev(`(() => { const t = ${promptBox}; t.value = ${JSON.stringify(v)}; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const pickModel = (v) => ev(`(() => { const s = document.querySelector('${C} .gen-expand select'); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change', { bubbles: true })); if (s._mem) s._mem.refresh(); return true; })()`);
const expandNow = () => click(`${C} .gen-expand-go`);
await writePrompt(ORIGINAL);

// 外部模型, not set up
await pickModel('external');
await expandNow();
await until(`document.getElementById('toast').textContent.includes('还没有配置外部模型')`, 5000);
check('外部模型 without a key: says where to set it up; the prompt stays', (await toastText()).includes('还没有配置外部模型') && (await ev(`${promptBox}.value`)) === ORIGINAL, await toastText());
// set up again (the panel's API, as the card would)
await ev(`api('PUT', '/api/settings', { expand: { api_key: 'sk-test-0123456789abcd' } }).then((s) => (applySettings(s), true))`);
await until(`state.settings.expand.configured`);
await sleep(300);
const named = await models();
check('set up: the outside model is offered by its name, 外部模型 under it; the row shows the chosen one', JSON.stringify(named.opts[1]) === JSON.stringify(['external', 'm-test-2', '外部模型']) && named.shown === 'm-test-2', JSON.stringify(named));
await expandNow();
const busy = await ev(`({ go: document.querySelector('${C} .gen-expand-go').textContent, ro: ${promptBox}.readOnly })`);
const expanded = await until(`${promptBox}.value.startsWith('A detailed picture of') && ${promptBox}.value`, 8000);
const st1 = await ev(`({ undo: !document.querySelector('${C} .gen-expand-undo').hidden, note: document.querySelector('${C} .gen-expand-note').textContent, ro: ${promptBox}.readOnly, form: ${P}.mode && state ? true : true })`);
check('外部模型: while it works the box is read-only and the button says so', busy.go === '扩写中…' && busy.ro === true, JSON.stringify(busy));
check('外部模型: the result replaces the prompt, 还原 shows, a note says so', typeof expanded === 'string' && expanded.includes(ORIGINAL) && st1.undo && st1.note === '已用 m-test-2 扩写：看过、改好再生成' && !st1.ro, JSON.stringify([expanded, st1]));
check('the expansion asked the panel with the prompt', (await ev(`fetch('/mock/expandlog').then((r) => r.json()).then((j) => j.log.pop())`)).prompt === ORIGINAL);
await shot(join(out, 'expanded-external.png'));
await click(`${C} .gen-expand-undo`);
check('还原: the prompt before the 扩写 is back, 还原 hides', (await ev(`${promptBox}.value`)) === ORIGINAL && (await ev(`document.querySelector('${C} .gen-expand-undo').hidden`)));

// 机器上的模型: a text-only workflow on the machine
const jobsBefore = await ev(`${P}.runner.jobs.length`);
const promptsBefore = (await reqs(`/POST .*\\/prompt$/`)).length;
await pickModel('machine');
await expandNow();
const mexp = await until(`${promptBox}.value.startsWith('Anime-style') && ${promptBox}.value`, 20000, 200);
const sent = (await reqs(`/POST .*\\/prompt$/`)).slice(promptsBefore);
const wf = sent.length ? JSON.parse(sent[0][2]) : null;
const tg = wf ? Object.values(wf.prompt).find((n) => n.class_type === 'TextGenerateV2') : null;
check('机器上的模型: the machine\'s text comes back into the prompt', typeof mexp === 'string' && (await ev(`document.querySelector('${C} .gen-expand-note').textContent`)) === '已用 Qwen3.5 Heretic 扩写：看过、改好再生成', String(mexp).slice(0, 80));
check('…one workflow: the text encoder, TextGenerateV2 with the 设置 tab\'s instruction, PreviewAny; another client id', sent.length === 1 && !!tg && tg.inputs.prompt === ORIGINAL
  && tg.inputs.system_prompt === 'Rewrite the request as one vivid English sentence.' && Object.values(wf.prompt).some((n) => n.class_type === 'PreviewAny') && String(wf.client_id).endsWith('-text'),
  JSON.stringify(wf && { client: wf.client_id, nodes: Object.values(wf.prompt).map((n) => n.class_type) }));
check('…and it is not a job of the list', (await ev(`${P}.runner.jobs.length`)) === jobsBefore);

// the list, opened: both models by their names, what each is under the name
await ev(`(document.querySelector('${C} .gen-expand .mem-select-btn').click(), true)`);
await sleep(250);
const open = await ev(`(() => { const l = document.querySelector('${C} .gen-expand .mem-select-list'); const r = l.getBoundingClientRect(); return { items: Array.from(l.children).map((li) => li.textContent), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, hidden: l.hidden }; })()`);
check('the open list: each model\'s name with what it is, inside the window', !open.hidden && JSON.stringify(open.items) === JSON.stringify(['Qwen3.5 Heretic机器上的模型', 'm-test-2外部模型']) && open.left >= 0 && open.right <= open.vw, JSON.stringify(open));
await shot(join(out, 'models-open.png'));
await ev(`(document.querySelector('${C} .gen-expand .mem-select-btn').click(), true)`);
// another text encoder in 高级设置: the row names that one (the mock's machines get a second one first)
await fetch(`${BASE}/mock/comfy?encoders=2`);
await send('Page.reload');
await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${P}.ready() && !!${P}.lists && !!document.querySelector('${C} .gen-expand') && document.querySelector('${C} select[data-input=clip]').options.length > 2`, 30000, 250);
await sleep(500);
const other = await ev(`(() => { const s = document.querySelector('${C} select[data-input=clip]'); const spec = ${P}.spec.inputs.find((i) => i.id === 'clip');
  const o = Array.from(s.options).find((x) => x.value && spec.names[x.value] && spec.names[x.value][0] !== 'Qwen3.5 Heretic'); if (!o) return null;
  window.__clip = s.value; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return spec.names[o.value][0]; })()`);
await sleep(300);
const renamed = await models();
check('another text encoder in 高级设置: the 扩写 row offers the machine\'s model by that name', other === 'Qwen3.5 9B int8' && renamed.opts[0][1] === other && renamed.opts[0][2] === '机器上的模型', JSON.stringify([other, renamed]));
await ev(`(() => { const s = document.querySelector('${C} select[data-input=clip]'); s.value = window.__clip; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(300);
check('…and back to following the deployment: its name again', (await models()).opts[0][1] === 'Qwen3.5 Heretic');
await fetch(`${BASE}/mock/comfy?encoders=1`);
await click(`${C} .gen-expand-undo`);

// 一句话改图: no 扩写
await ev(`(${P}.setMode('edit'), true)`);
await sleep(500);
check('一句话改图: no 扩写 (an instruction is not expanded)', !(await ev(`!!document.querySelector('${C} .gen-expand')`)));
await ev(`(${P}.setMode('t2i'), true)`);
await sleep(500);
check('back in 文生图 the row is there again', await ev(`!!document.querySelector('${C} .gen-expand')`));

// a generation: no text model in the picture's workflow
await writePrompt(ORIGINAL);
const before2 = (await reqs(`/POST .*\\/prompt$/`)).length;
await ev(`(document.querySelector('${C} .gen-submit .primary').click(), true)`);
await until(`window.__reqs.filter((r) => r[1] === 'POST' && /\\/prompt$/.test(r[0])).length > ${before2}`, 10000);
const gen = JSON.parse((await reqs(`/POST .*\\/prompt$/`)).slice(before2)[0][2]);
const types = Object.values(gen.prompt).map((n) => n.class_type);
const enc = Object.values(gen.prompt).find((n) => n.class_type === 'CLIPTextEncode');
check('生成: the workflow has no TextGenerateV2 / PreviewAny; the prompt is encoded as it stands', !types.includes('TextGenerateV2') && !types.includes('PreviewAny') && enc && enc.inputs.text === ORIGINAL && !('enhance' in gen.extra_data.extra_pnginfo.colab_grabber), JSON.stringify(types));

// a LoRA with trigger words: only a 触发词 button joins the 扩写 row (the words are in its panel, cdp_triggers.mjs);
// the fields below stay right under the row, clear of its buttons and their hard shadows
await ev(`(document.querySelector('${C} [data-act=lora-add]').click(), true)`);
const trig = await until(`(() => { const t = document.querySelector('${C} .gen-trig'); const r = document.querySelector('${C} .gen-expand'); if (!t || t.hidden || !r) return null;
  const f = document.querySelector('${C} textarea[data-input=negative]').closest('.gen-textfield');
  return { inRow: t.parentElement === r, gap: Math.round(f.getBoundingClientRect().top - r.getBoundingClientRect().bottom), btn: t.querySelector('.gen-trig-btn').textContent, list: !!document.querySelector('${C} .gen-triggers') }; })()`, 5000);
check('LoRA 触发词: a button in the 扩写 row, no list under it; the next field clears the row', !!trig && trig.inRow && !trig.list && /^触发词（\d+）$/.test(trig.btn) && trig.gap >= 8 && trig.gap < 40, JSON.stringify(trig));
await ev(`(document.querySelector('${C} .gen-expand').scrollIntoView({ block: 'center' }), true)`);
await sleep(200);
await shot(join(out, 'moss-triggers.png'));

if (phone) {
  const over = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('phone: no overflow', over <= 1, String(over));
}
await shot(join(out, 'moss-expand.png'));
check('no page errors', b.errors.length === 0, JSON.stringify(b.errors.slice(0, 3)));
await b.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(failed.length ? `SOME FAILED (${results.length - failed.length}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(0);
