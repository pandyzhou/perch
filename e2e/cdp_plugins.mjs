// Checks the 插件 page on the mock: settings dialog (every type), deploy dialog (VRAM warning, a
// required setting), editor (save error, jump to the line, JS check, unsaved changes, new file),
// install (409 overwrite, 400 problems, zip upload), enable, delete, built-in update, tokens.
// usage: node cdp_plugins.mjs <out-dir> [phone] [dark]   (mock: MOCK_MACHINES=2 MOCK_WORK_MACHINE=1, fresh)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(phone ? 9381 : 9382, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
// keep the headless page in front: a page taken for hidden stops answering screenshots after a while
await b.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
await b.send('Page.bringToFront').catch(() => {});
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => results.push([ok ? 'PASS' : 'FAIL', name, detail]);
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}
  // every request the page makes, for the checks
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); };` });
await send('Page.navigate', { url: `http://127.0.0.1:${process.env.MOCK_PORT || 18080}/#plugins` });
for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.tabs button') && !document.getElementById('app-view').classList.contains('hidden') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && document.querySelectorAll('#pl-list .pl-item').length > 0`)) break;
  await sleep(250);
}
await sleep(800);
const clip = async (file, sel, pad = 10) => {
  const r = await ev(`(() => { const e = Array.from(document.querySelectorAll(${JSON.stringify(sel)})).pop().getBoundingClientRect(); return { x: e.left + scrollX, y: e.top + scrollY, w: e.width, h: e.height }; })()`);
  const vw = phone ? 390 : 1200;
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  const res = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: Math.min(vw - x, r.w + 2 * pad), height: Math.min(r.h + 2 * pad, 4000), scale: 1 } });
  writeFileSync(join(out, file), Buffer.from(res.data, 'base64'));
};
const top = `Array.from(document.querySelectorAll('.modal')).pop()`;
const modalCount = () => ev(`document.querySelectorAll('.modal-backdrop').length`);
const confirmOk = () => ev(`(() => { const m = ${top}; m.querySelector('button[type=submit]').click(); return true; })()`);
const confirmCancel = () => ev(`(() => { const m = ${top}; m.querySelector('.row.end button[type=button]').click(); return true; })()`);
const card = (id) => `document.querySelector('#pl-list .pl-item[data-id="${id}"]')`;
const block = (key) => `document.querySelector('#pm-list .pm-machine[data-key="${key}"]')`;
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const pickSelect = (sel, value) => ev(`(() => { const s = ${sel}; const i = Array.from(s.options).findIndex((o) => o.value === ${JSON.stringify(value)}); const w = s.closest('.mem-select'); if (w.querySelector('.mem-select-list').hidden) w.querySelector('.mem-select-btn').click(); w.querySelectorAll('.mem-select-list li')[i].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return s.value; })()`);

// ---------- a required setting blocks the deployment ----------
await ev(`(${block('default/grab-1765344444')}.querySelector('.pm-deploy').click(), true)`);
await sleep(700);
const d0 = await ev(`(() => { const m = document.querySelector('.pd-modal'); return m && { rows: Array.from(m.querySelectorAll('.pd-row')).map((r) => ({ name: r.querySelector('.pd-name').textContent, disabled: r.querySelector('input[type=checkbox]').disabled, checked: r.querySelector('input[type=checkbox]').checked, variant: r.querySelector('select') ? r.querySelector('select').value : '', why: r.querySelector('.pd-why') ? r.querySelector('.pd-why').textContent : '' })), sum: m.querySelector('.pd-sum').textContent, over: m.querySelector('.pd-sum').classList.contains('over'), ok: m.querySelector('button[type=submit]').disabled }; })()`);
const dm = d0 && d0.rows.find((r) => r.name === 'MOSS 生图');
const dv = d0 && d0.rows.find((r) => r.name === '语音实验');
check('deploy dialog (G4): every enabled plugin not there yet', d0 && d0.rows.length === 2, JSON.stringify(d0));
check('deploy dialog: the variant the machine would pick (G4: 高画质)', dm && dm.variant === 'quality' && !dm.disabled, JSON.stringify(dm));
check('deploy dialog: a plugin with an empty required setting is disabled, with why', dv && dv.disabled && dv.why === '先在设置里填写「模型链接」', JSON.stringify(dv));
check('deploy dialog: memory unknown on the G4, no warning; nothing chosen yet', d0.sum.includes('显存未知') && !d0.over && d0.ok, d0.sum);
await shot(join(out, 'deploy-g4.png'));
await confirmCancel();
await sleep(300);

// ---------- the settings dialog, from the schema ----------
await ev(`(${card('voice-lab')}.querySelector('.pl-buttons button.primary').click(), true)`);
await sleep(500);
const sd = await ev(`(() => { const m = document.querySelector('.ps-modal'); return m && { title: m.querySelector('h2').textContent, fields: Array.from(m.querySelectorAll('.ps-field')).map((f) => ({ id: f.dataset.setting, cls: f.className, label: f.querySelector('.ps-label').textContent, applies: f.querySelector('.ps-applies').textContent, required: !!f.querySelector('.ps-required'), help: (f.querySelector('.ps-help') || {}).textContent || '' })),
  num: (() => { const n = m.querySelector('.ps-number input'); return n && [n.type, n.min, n.max, n.step, n.value]; })(),
  sel: (() => { const s = m.querySelector('.ps-select select'); return s && [s.value, Array.from(s.options).map((o) => o.textContent)]; })(),
  secret: (() => { const f = m.querySelector('.ps-secret'); return f && [f.querySelector('input').type, f.querySelector('.pt-state').textContent, !f.querySelector('.ps-clear').hidden, f.querySelector('input').placeholder]; })(),
  bool: m.querySelector('.ps-bool input').checked, text: m.querySelector('.ps-textarea textarea').value,
  models: (() => { const f = m.querySelector('.ps-models'); return f && [f.querySelector('.ps-model-list').textContent, Array.from(f.querySelectorAll('select option')).map((o) => o.value)]; })() }; })()`);
check('settings: a field per setting, in order, every type', sd && JSON.stringify(sd.fields.map((f) => f.id)) === JSON.stringify(['model_url', 'prompt', 'speed', 'fp16', 'voice', 'api_key', 'voices'])
  && ['text', 'textarea', 'number', 'bool', 'select', 'secret', 'models'].every((t, i) => sd.fields[i].cls.includes(`ps-${t}`)), JSON.stringify(sd && sd.fields.map((f) => f.cls)));
check('settings: 立即生效 / 下次部署生效, 必填, help', sd.fields[0].applies === '下次部署生效' && sd.fields[0].required && sd.fields[2].applies === '立即生效' && sd.fields[6].applies === '立即生效' && sd.fields[0].help.includes('HuggingFace') && !sd.fields[1].required, JSON.stringify(sd.fields));
check('settings: number with min, max, step; select with its options; bool; textarea', JSON.stringify(sd.num) === JSON.stringify(['number', '0.5', '2', '0.1', '1']) && sd.sel[0] === 'alloy' && sd.sel[1].join() === '清亮,低沉,温柔' && sd.bool === true && sd.text.includes('{text}'), JSON.stringify([sd.num, sd.sel, sd.bool, sd.text]));
check('settings: a secret stays empty, says 已设置, can be cleared', sd.secret && sd.secret[0] === 'password' && sd.secret[1] === '已设置' && sd.secret[2] && sd.secret[3].includes('留空不修改'), JSON.stringify(sd.secret));
check('settings: models: empty list, folder choice from the schema', sd.models && sd.models[0].includes('还没有添加模型') && sd.models[1].join() === ',voices,checkpoints', JSON.stringify(sd.models));
await shot(join(out, 'settings.png'));
await clip('settings-dialog.png', '.ps-modal');
// a model added and removed at once
await ev(`(() => { const f = document.querySelector('.ps-modal .ps-models'); f.querySelector('input[type=url]').value = 'https://civitai.com/models/2'; return true; })()`);
await pickSelect(`document.querySelector('.ps-modal .ps-models select')`, 'voices');
await ev(`(document.querySelector('.ps-modal .ps-models .ps-model-add > button').click(), true)`);
await sleep(700);
const mlist = await ev(`Array.from(document.querySelectorAll('.ps-modal .ps-model-list li')).map((li) => [li.querySelector('.ps-model-name') && li.querySelector('.ps-model-name').textContent, (li.querySelector('.ps-model-meta') || {}).textContent, Array.from(li.querySelectorAll('.ps-word')).map((w) => w.textContent).join('|')])`);
const madd = await reqs(`/POST .*\\/api\\/plugins\\/voice-lab\\/models$/`);
check('models: add a link: the entry with its folder, size and trigger words', mlist.length === 1 && mlist[0][0] === 'Mock LoRA · v2' && mlist[0][1].includes('放到 voices') && mlist[0][2] === 'mock-word|画师 someone'
  && madd.length === 1 && JSON.parse(madd[0][2]).folder === 'voices' && JSON.parse(madd[0][2]).setting === 'voices', JSON.stringify([mlist, madd]));
await ev(`(document.querySelector('.ps-modal .ps-model-list li button').click(), true)`);
await sleep(400);
await confirmOk();
await sleep(600);
check('models: delete (asks first)', (await ev(`document.querySelector('.ps-modal .ps-model-list').textContent`)).includes('还没有添加模型') && (await reqs(`/DELETE .*\\/models\\/[^/?]+\\?setting=voices$/`)).length === 1);
// a number out of range is refused before saving
await ev(`(() => { const n = document.querySelector('.ps-modal .ps-number input'); n.value = '5'; n.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ps-modal button[type=submit]').click(), true)`);
await sleep(300);
check('settings: a number out of range is not sent', (await toastText()).includes('语速') && (await modalCount()) === 1 && (await reqs(`/PUT .*\\/settings$/`)).length === 0, await toastText());
// fill in, then save: only what changed is sent
await ev(`(() => { const m = document.querySelector('.ps-modal');
  const set = (sel, v) => { const x = m.querySelector(sel); x.value = v; x.dispatchEvent(new Event('input', { bubbles: true })); };
  set('.ps-text input', 'https://huggingface.co/x/voice.bin'); set('.ps-number input', '1.3');
  const cb = m.querySelector('.ps-bool input'); cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true }));
  m.querySelector('.ps-secret .ps-clear').click(); return true; })()`);
await pickSelect(`document.querySelector('.ps-modal .ps-select select')`, 'nova');
await ev(`(document.querySelector('.ps-modal button[type=submit]').click(), true)`);
await sleep(800);
const put = await reqs(`/PUT .*\\/api\\/plugins\\/voice-lab\\/settings$/`);
const sent = put.length ? JSON.parse(put[0][2]).values : null;
check('settings: saved with only the changes (secret cleared with "")', sent && JSON.stringify(sent) === JSON.stringify({ model_url: 'https://huggingface.co/x/voice.bin', speed: 1.3, fp16: false, voice: 'nova', api_key: '' }) && (await modalCount()) === 0, JSON.stringify(sent));
const after = await ev(`JSON.stringify(pluginById('voice-lab').settings)`);
check('settings: the page shows the saved values', after.includes('voice.bin') && after.includes('"api_key":{"set":false}') && after.includes('"voice":"nova"'), after);

// ---------- deploy with a VRAM warning ----------
await ev(`(${block('awork1234/grab-1765362222')}.querySelector('.pm-deploy').click(), true)`);
await sleep(700);
const d1 = await ev(`(() => { const m = document.querySelector('.pd-modal'); const r = m.querySelector('.pd-row'); return { rows: m.querySelectorAll('.pd-row').length, name: r.querySelector('.pd-name').textContent, disabled: r.querySelector('input').disabled, checked: r.querySelector('input').checked, variant: r.querySelector('select').value, sum: m.querySelector('.pd-sum').textContent, over: m.querySelector('.pd-sum').classList.contains('over') }; })()`);
check('deploy dialog (T4): only what is not there; the T4 picks 小模型; one choice is preselected', d1.rows === 1 && d1.name === '语音实验' && !d1.disabled && d1.checked && d1.variant === 'small', JSON.stringify(d1));
check('deploy dialog: 14 + 6 = 20 GB of 15: the warning shows', d1.over && d1.sum.includes('已部署 14 GB + 这次 6 GB = 20 GB') && d1.sum.includes('15 GB'), d1.sum);
await pickSelect(`document.querySelector('.pd-modal .pd-row select')`, 'large');
await sleep(200);
const d2 = await ev(`document.querySelector('.pd-modal .pd-sum').textContent`);
check('deploy dialog: the sum follows the variant (large: 18 GB)', d2.includes('这次 18 GB = 32 GB'), d2);
await clip('deploy-dialog.png', '.pd-modal');
await ev(`(document.querySelector('.pd-modal button[type=submit]').click(), true)`);
await sleep(400);
const warn = await ev(`(() => { const m = ${top}; return m.classList.contains('pd-modal') ? '' : m.querySelector('.modal-msg').textContent; })()`);
check('deploy: over the memory, asks before deploying', warn.includes('32 GB') && warn.includes('15 GB') && (await reqs(`/POST .*\\/api\\/plugins\\/deploy$/`)).length === 0, warn);
await confirmOk();
await sleep(1200);
const dep = await reqs(`/POST .*\\/api\\/plugins\\/deploy$/`);
const t4rows = await ev(`Array.from(${block('awork1234/grab-1765362222')}.querySelectorAll('.pm-inst')).map((r) => [r.dataset.plugin, r.querySelector('.pm-phase').textContent, r.querySelector('.pm-variant').textContent])`);
check('deploy: one call per plugin, with the variant; the row appears (event)', dep.length === 1 && JSON.parse(dep[0][2]).plugin === 'voice-lab' && JSON.parse(dep[0][2]).variant === 'large' && (await modalCount()) === 0
  && JSON.stringify(t4rows) === JSON.stringify([['moss-image', '部署中', '标准'], ['voice-lab', '部署中', '大模型']]), JSON.stringify([dep, t4rows]));

// ---------- the editor ----------
await ev(`(${card('moss-image')}.querySelector('.pl-buttons button:not(.primary):not(.danger)').click(), true)`);
await sleep(1000);
const e0 = await ev(`(() => { const m = document.querySelector('.ed-modal'); const ta = m.querySelector('textarea'); return { files: Array.from(m.querySelectorAll('.ed-file')).map((f) => [f.querySelector('.ed-file-name').textContent, f.disabled, f.classList.contains('active')]), path: m.querySelector('.ed-path').textContent, lines: ta.value.split('\\n').length, gutter: m.querySelector('.ed-gutter').textContent.split('\\n').length, del: m.querySelector('.ed-file-ops .danger').disabled, state: m.querySelector('.ed-state').textContent }; })()`);
check('editor: the files, plugin.yaml open, a non-text file listed but not editable', e0.path === 'plugin.yaml' && e0.files.some((f) => f[0] === 'assets/icon.png' && f[1]) && e0.files.find((f) => f[0] === 'plugin.yaml')[2] && e0.del && e0.state === '已保存', JSON.stringify(e0));
check('editor: a number for every line', e0.lines > 50 && e0.gutter === e0.lines, `${e0.lines} lines, ${e0.gutter} numbers`);
// Tab inserts two spaces
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.focus(); ta.setSelectionRange(0, 0); return true; })()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
await sleep(100);
const tabbed = await ev(`({ start: document.querySelector('.ed-modal textarea').value.slice(0, 4), focus: document.activeElement === document.querySelector('.ed-modal textarea'), state: document.querySelector('.ed-modal .ed-state').textContent })`);
check('editor: Tab inserts two spaces and keeps the focus', tabbed.start === '  # ' && tabbed.focus && tabbed.state === '有未保存的修改', JSON.stringify(tabbed));
// a bad key at line 12, saved with Ctrl+S: refused, the problem names the line, a click jumps there
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); const lines = ta.value.slice(2).split('\\n'); lines.splice(11, 0, 'bad_key: 1'); ta.value = lines.join('\\n'); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.scrollTop = 0; return true; })()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 });
await sleep(800);
const e1 = await ev(`(() => { const m = document.querySelector('.ed-modal'); const ta = m.querySelector('textarea'); const before = ta.value.slice(0, ta.selectionStart); return { problems: Array.from(m.querySelectorAll('.ed-problem')).map((p) => p.textContent), title: (m.querySelector('.ed-problems-title') || {}).textContent, line: before.split('\\n').length, sel: ta.value.slice(ta.selectionStart, ta.selectionEnd), mark: !m.querySelector('.ed-mark').hidden, state: m.querySelector('.ed-state').textContent }; })()`);
const putYaml = await reqs(`/PUT .*\\/file\\?path=plugin\\.yaml$/`);
check('editor: Ctrl+S saves; an invalid plugin.yaml is refused with the line', putYaml.length === 1 && e1.problems.length === 1 && e1.problems[0].includes('plugin.yaml 第 12 行第 1 列') && e1.title.includes('没有保存'), JSON.stringify(e1));
check('editor: the cursor goes to that line, it is marked, the changes stay unsaved', e1.line === 12 && e1.sel === 'bad_key: 1' && e1.mark && e1.state === '有未保存的修改', JSON.stringify(e1));
await clip('editor-error.png', '.ed-modal');
// clicking the problem after moving away jumps back
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.setSelectionRange(0, 0); ta.scrollTop = 0; return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-problem').click(), true)`);
await sleep(300);
const e2 = await ev(`(() => { const m = document.querySelector('.ed-modal'); const ta = m.querySelector('textarea'); const mark = m.querySelector('.ed-mark').getBoundingClientRect(); const code = m.querySelector('.ed-code').getBoundingClientRect(); return { line: ta.value.slice(0, ta.selectionStart).split('\\n').length, markTop: Math.round(mark.top - code.top - m.querySelector('.ed-code').clientTop), lh: parseFloat(getComputedStyle(ta).lineHeight), scroll: ta.scrollTop, gutter: m.querySelector('.ed-gutter').scrollTop }; })()`);
check('editor: clicking the problem jumps to its line; the mark sits on it; the numbers scroll with the text', e2.line === 12 && Math.abs(e2.markTop - (10 + 11 * e2.lh - e2.scroll)) <= 1 && e2.gutter === e2.scroll, JSON.stringify(e2));
// fixed: saved
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value = ta.value.replace('bad_key: 1\\n', ''); ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-save').click(), true)`);
await sleep(1200);
const e3 = await ev(`({ state: document.querySelector('.ed-modal .ed-state').textContent, problems: document.querySelectorAll('.ed-modal .ed-problem').length })`);
check('editor: fixed, it saves', e3.state === '已保存' && e3.problems === 0, JSON.stringify(e3));
// unsaved changes: switching files asks
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value += '# x\\n'; ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(Array.from(document.querySelectorAll('.ed-modal .ed-file')).find((f) => f.textContent.startsWith('README.md')).click(), true)`);
await sleep(400);
const ask1 = await ev(`(() => { const m = ${top}; return m.classList.contains('ed-modal') ? '' : m.querySelector('.modal-msg').textContent; })()`);
await confirmCancel();
await sleep(300);
check('editor: switching files with unsaved changes asks; cancel stays', ask1.includes('plugin.yaml') && ask1.includes('没保存') && (await ev(`document.querySelector('.ed-modal .ed-path').textContent`)) === 'plugin.yaml', ask1);
// a new file, then deleted
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value = ta.value.replace(/# x\\n$/, ''); ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-file-ops button:not(.danger)').click(), true)`);
await sleep(400);
await ev(`(() => { const m = ${top}; m.querySelector('input').value = 'scripts/run.sh'; m.querySelector('button[type=submit]').click(); return true; })()`);
await sleep(1200);
const nf = await ev(`({ path: document.querySelector('.ed-modal .ed-path').textContent, listed: Array.from(document.querySelectorAll('.ed-modal .ed-file-name')).map((f) => f.textContent).includes('scripts/run.sh'), del: document.querySelector('.ed-modal .ed-file-ops .danger').disabled })`);
check('editor: 新建文件 creates and opens it', nf.path === 'scripts/run.sh' && nf.listed && !nf.del, JSON.stringify(nf));
await ev(`(document.querySelector('.ed-modal .ed-file-ops .danger').click(), true)`);
await sleep(400);
await confirmOk();
await sleep(1200);
const df = await ev(`({ path: document.querySelector('.ed-modal .ed-path').textContent, listed: Array.from(document.querySelectorAll('.ed-modal .ed-file-name')).map((f) => f.textContent).includes('scripts/run.sh') })`);
check('editor: 删除 removes it and plugin.yaml opens', df.path === 'plugin.yaml' && !df.listed, JSON.stringify(df));
// close: with unsaved changes it asks
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value += '# y\\n'; ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-close').click(), true)`);
await sleep(400);
const ask2 = await ev(`(() => { const m = ${top}; return m.classList.contains('ed-modal') ? '' : m.querySelector('button[type=submit]').textContent; })()`);
await confirmOk();
await sleep(400);
check('editor: closing with unsaved changes asks (放弃修改), then closes', ask2 === '放弃修改' && !(await ev(`!!document.querySelector('.ed-modal')`)), ask2);
// JavaScript is checked before it is saved: the error's line
await ev(`(${card('voice-lab')}.querySelector('.pl-buttons button:not(.primary):not(.danger)').click(), true)`);
await sleep(1000);
await ev(`(Array.from(document.querySelectorAll('.ed-modal .ed-file')).find((f) => f.textContent.startsWith('build.js')).click(), true)`);
await sleep(600);
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value = ta.value.replace('return { text: form.text, voice: form.voice };', 'return { text: form.text,, voice };'); ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-save').click(), true)`);
await sleep(600);
const js = await ev(`(() => { const m = document.querySelector('.ed-modal'); const ask = ${top}; return { problems: Array.from(m.querySelectorAll('.ed-problem')).map((p) => p.textContent), ask: ask === m ? '' : ask.querySelector('.modal-msg').textContent }; })()`);
check('editor: a .js syntax error is found before saving, with its line', js.problems.length === 1 && js.problems[0].includes('build.js 第 3 行') && js.ask.includes('仍然保存'), JSON.stringify(js));
await confirmCancel();
await sleep(300);
check('editor: not saved when the user says no', (await reqs(`/PUT .*\\/file\\?path=build\\.js$/`)).length === 0);
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value = ta.value.replace('form.text,, voice', 'form.text, voice'); ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-save').click(), true)`);
await sleep(900);
check('editor: correct JavaScript saves without asking', (await reqs(`/PUT .*\\/file\\?path=build\\.js$/`)).length === 1 && (await modalCount()) === 1);
await ev(`(document.querySelector('.ed-modal .ed-close').click(), true)`);
await sleep(300);

// ---------- install ----------
await ev(`(document.getElementById('btn-pl-url').click(), true)`);
await sleep(400);
await ev(`(() => { const m = ${top}; m.querySelector('input').value = 'https://example.com/moss-image.zip'; m.querySelector('button[type=submit]').click(); return true; })()`);
await sleep(800);
const ow = await ev(`(() => { const m = ${top}; return m ? { msg: m.querySelector('.modal-msg').textContent, ok: m.querySelector('button[type=submit]').textContent } : null; })()`);
check('install from a link: 409 asks whether to overwrite, naming both versions', ow && ow.msg.includes('moss-image') && ow.msg.includes('1.0.0') && ow.msg.includes('1.0.2') && ow.ok === '覆盖', JSON.stringify(ow));
await confirmOk();
await sleep(1200);
const inst = await reqs(`/POST .*\\/api\\/plugins\\/install/`);
check('install: repeated with overwrite=1; the card shows the new version', inst.length === 2 && inst[1][0].endsWith('?overwrite=1') && (await ev(`${card('moss-image')}.querySelector('.pl-version').textContent`)) === '1.0.2', JSON.stringify(inst));
await ev(`(document.getElementById('btn-pl-url').click(), true)`);
await sleep(400);
await ev(`(() => { const m = ${top}; m.querySelector('input').value = 'https://example.com/bad.zip'; m.querySelector('button[type=submit]').click(); return true; })()`);
await sleep(800);
const bad = await ev(`(() => { const m = ${top}; return m ? { title: m.querySelector('h2').textContent, items: Array.from(m.querySelectorAll('.pl-problems li')).map((li) => li.textContent) } : null; })()`);
check('install: 400 shows the problems with their lines', bad && bad.title.includes('没有安装') && bad.items.length === 2 && bad.items[0].startsWith('plugin.yaml 第 4 行第 7 列，kind'), JSON.stringify(bad));
await clip('install-problems.png', '.modal');
await confirmOk();
await sleep(300);
await ev(`(() => { const input = document.getElementById('pl-file'); const dt = new DataTransfer(); dt.items.add(new File(['PK-hello-plugin'], 'hello.zip', { type: 'application/zip' })); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
await sleep(1500);
check('install: an uploaded zip; the new plugin gets a card and a sub-page', !!(await ev(`!!${card('hello-plugin')}`)) && !!(await ev(`!!document.getElementById('create-sub-p-hello-plugin')`)), await ev(`Array.from(document.querySelectorAll('#pl-list .pl-item')).map((x) => x.dataset.id).join()`));

// ---------- enable, delete, built-in ----------
await ev(`(() => { const cb = ${card('moss-image')}.querySelector('.pl-enable input'); cb.click(); return true; })()`);
await sleep(800);
check('disable while deployed: refused (409), the switch goes back', (await toastText()).includes('先在机器上停止它') && (await ev(`${card('moss-image')}.querySelector('.pl-enable input').checked`)), await toastText());
await ev(`(() => { ${card('hello-plugin')}.querySelector('.pl-enable input').click(); return true; })()`);
await sleep(1000);
check('disable: the sub-page goes, the card says 已停用', !(await ev(`!!document.getElementById('create-sub-p-hello-plugin')`)) && (await ev(`${card('hello-plugin')}.querySelector('.pl-enable').textContent`)) === '已停用');
await ev(`(${card('hello-plugin')}.querySelector('.pl-buttons .danger').click(), true)`);
await sleep(400);
await confirmOk();
await sleep(1000);
check('delete: asks, then the card goes', !(await ev(`!!${card('hello-plugin')}`)));
await ev(`(${card('moss-image')}.querySelector('.pl-buttons .danger').click(), true)`);
await sleep(400);
await confirmOk();
await sleep(800);
check('delete while deployed: the refusal is shown', (await toastText()).includes('先在机器上停止它') && !!(await ev(`!!${card('moss-image')}`)), await toastText());
const upd = await ev(`(() => { const u = ${card('moss-image')}.querySelector('.pl-update'); return u && [u.textContent, u.querySelector('button').textContent]; })()`);
check('built-in: 更新到内置版本 1.0.1 offered', upd && upd[1] === '更新到内置版本 1.0.1', JSON.stringify(upd));
await ev(`(${card('moss-image')}.querySelector('.pl-update button').click(), true)`);
await sleep(400);
await confirmOk();
await sleep(1000);
check('built-in: updated, the offer is gone', (await ev(`${card('moss-image')}.querySelector('.pl-version').textContent`)) === '1.0.1' && !(await ev(`!!${card('moss-image')}.querySelector('.pl-update')`)));
const dis = await ev(`({ shown: !document.getElementById('pl-dismissed').hidden, items: Array.from(document.querySelectorAll('#pl-dismissed-list li')).map((li) => li.textContent) })`);
check('dismissed built-ins listed with 安装', dis.shown && dis.items.length === 1 && dis.items[0].includes('对话（llama.cpp）') && dis.items[0].includes('安装'), JSON.stringify(dis));
await ev(`(document.querySelector('#pl-dismissed-list button').click(), true)`);
await sleep(1000);
check('安装 a dismissed built-in: it is installed, the list goes', !!(await ev(`!!${card('llama-chat')}`)) && (await ev(`document.getElementById('pl-dismissed').hidden`)));
check('export is a download of the plugin', (await ev(`(() => { const a = ${card('moss-image')}.querySelector('a.btn-link'); return a.getAttribute('href') + ' ' + a.download; })()`)) === '/api/plugins/moss-image/export moss-image.zip');

// ---------- tokens ----------
const tk0 = await ev(`({ hf: document.getElementById('pt-huggingface-state').textContent, cv: document.getElementById('pt-civitai-state').textContent, hfClear: !document.querySelector('.pt-token[data-token="huggingface"] .pt-clear').hidden, cvClear: !document.querySelector('.pt-token[data-token="civitai"] .pt-clear').hidden, ph: document.getElementById('pt-huggingface').placeholder, type: document.getElementById('pt-civitai').type })`);
check('tokens: 已设置 / 未设置, password inputs, 清除 for a set one', tk0.hf === '已设置' && tk0.cv === '未设置' && tk0.hfClear && !tk0.cvClear && tk0.ph.includes('留空不修改') && tk0.type === 'password', JSON.stringify(tk0));
await ev(`(() => { document.getElementById('pt-civitai').value = 'ct_abc'; document.getElementById('btn-pt-save').click(); return true; })()`);
await sleep(800);
const tput = await reqs(`/PUT .*\\/api\\/tokens$/`);
check('tokens: save sends only the filled one; the state follows', tput.length === 1 && tput[0][2] === '{"civitai":"ct_abc"}' && (await ev(`document.getElementById('pt-civitai-state').textContent`)) === '已设置' && (await ev(`document.getElementById('pt-civitai').value`)) === '', JSON.stringify(tput));
await ev(`(document.querySelector('.pt-token[data-token="huggingface"] .pt-clear').click(), true)`);
await sleep(400);
await confirmOk();
await sleep(800);
check('tokens: 清除 asks, sends an empty one', (await ev(`document.getElementById('pt-huggingface-state').textContent`)) === '未设置' && (await reqs(`/PUT .*\\/api\\/tokens$/`)).slice(-1)[0][2] === '{"huggingface":""}');
await shot(join(out, 'after.png'));

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) console.log(r[0], '-', r[1], r[2] ? `| ${r[2].slice(0, 400)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
