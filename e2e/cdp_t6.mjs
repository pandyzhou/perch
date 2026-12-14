// The parts of stage 2 that no ported check covers: the generated MOSS page's build.js problems (§3.5: the note, 编辑 at
// the line), the editor's 「试运行」 and 「说明」 (§3.9, §9), U+2028 refused on save, the §7.5 notice of a stage-1 copy,
// and the pictures input (L5, L6, D7, V3): a drop that switches the mode, a wrong type, 从素材库选, a submit that uploads
// a local file once and uses a 素材库 upload by its name, 拿去图生图 / 拿去改图 from the 素材库.
// usage: node cdp_t6.mjs <out-dir> [phone] [dark]   (mock: fresh, via run_check.sh)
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
const b = await browser(phone ? 9481 : 9482, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900 });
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
  source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); ['cg-page:moss-image', 'cg-page:moss-image:machine', 'cg-gen', 'cg-gen:default', 'cg-library'].forEach((k) => localStorage.removeItem(k)); } catch (e) {}
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : (o && o.body instanceof FormData ? Array.from(o.body.entries()).map(([k, v]) => [k, typeof v === 'string' ? v : v.name]) : null)]); return __f(u, o); };
  window.mkFile = (name, type = 'image/png') => new Promise((res) => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const g = c.getContext('2d'); g.fillStyle = '#3a7'; g.fillRect(0, 0, 64, 48); c.toBlob((bl) => res(new File([bl], name, { type })), 'image/png'); });`,
});
const PG = `PAGES.get('moss-image')`;
const C = '[data-plugin=moss-image]';
const reqs = (re) => ev(`window.__reqs.filter((r) => ${re}.test(r[1] + ' ' + r[0]))`);
const toastText = () => ev(`document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent`);
const top = `Array.from(document.querySelectorAll('.modal')).pop()`;
const confirmOk = () => ev(`(() => { const m = ${top}; m.querySelector('button[type=submit]').click(); return true; })()`);
await send('Page.navigate', { url: `${MOCK}/#create/moss-image` });
await until(`typeof PAGES !== 'undefined' && PAGES.has('moss-image') && ${PG}.ready() && !!${PG}.lists`, 30000, 200);
await sleep(800);

// ---------- build.js does not load (§3.5) ----------
await fetch(`${MOCK}/mock/buildjs?break=1`);
const note = await until(`(() => { const n = document.querySelector('${C} [data-part=build-note]'); return n && !n.hidden ? n.textContent : null; })()`, 8000);
check('a syntax error in build.js: the page says where, offers 编辑 and 怎么写？', !!note && note.startsWith('「MOSS 生图」的 build.js 第 3 行有错误：SyntaxError:') && note.includes('在「插件」页「编辑」里改好后刷新') && note.includes('编辑') && note.includes('怎么写？'), note);
const off = await ev(`({ submit: document.querySelector('${C} .gen-submit button').disabled, form: !!document.querySelector('${C} textarea[data-input=prompt]'), how: document.querySelector('${C} [data-part=build-note] a').getAttribute('href'), target: document.querySelector('${C} [data-part=build-note] a').target })`);
check('meanwhile the form is drawn and submit is off; 怎么写？ opens the guide in a new tab', off.submit && off.form && off.how === '/guide.html#build-errors' && off.target === '_blank', JSON.stringify(off));
await shot(join(out, 'build-error.png'));
await ev(`(document.querySelector('${C} [data-act=edit-build]').click(), true)`);
const ed = await until(`(() => { const m = document.querySelector('.ed-modal'); if (!m || m.querySelector('.ed-path').textContent !== 'build.js') return null; const ta = m.querySelector('textarea'); const n = ta.value.slice(0, ta.selectionStart).split('\\n').length; return { line: n, text: ta.value.split('\\n')[n - 1], sel: ta.value.slice(ta.selectionStart, ta.selectionEnd), mark: !m.querySelector('.ed-mark').hidden }; })()`, 8000);
check('编辑 opens build.js in the editor at that line and column, marked', ed && ed.line === 3 && ed.mark && ed.text === 'const broken = ;' && ed.sel === ';', JSON.stringify(ed));
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await sleep(300);
await fetch(`${MOCK}/mock/buildjs?break=0`);
const fixed = await until(`document.querySelector('${C} [data-part=build-note]').hidden && !document.querySelector('${C} .gen-submit button').disabled`, 8000);
check('fixed: the note goes, submit is on again', !!fixed);

// ---------- the editor: 试运行, 说明 (§3.9, §9) ----------
await ev(`(plugEditor('moss-image'), true)`);
await until(`!!document.querySelector('.ed-modal') && document.querySelector('.ed-modal .ed-path').textContent === 'plugin.yaml'`, 8000);
const yamlTools = await ev(`({ run: !document.querySelector('.ed-modal [data-act=test-run]').hidden, guide: document.querySelector('.ed-modal [data-act=guide]').getAttribute('href') })`);
check('plugin.yaml: no 试运行; 说明 opens the guide at 页面', !yamlTools.run && yamlTools.guide === '/guide.html#page', JSON.stringify(yamlTools));
await ev(`(Array.from(document.querySelectorAll('.ed-modal .ed-file')).find((f) => f.textContent.startsWith('build.js')).click(), true)`);
await until(`document.querySelector('.ed-modal .ed-path').textContent === 'build.js'`, 8000);
const jsTools = await ev(`({ run: !document.querySelector('.ed-modal [data-act=test-run]').hidden, guide: document.querySelector('.ed-modal [data-act=guide]').getAttribute('href'), target: document.querySelector('.ed-modal [data-act=guide]').target })`);
check('build.js: 试运行 offered; 说明 opens the guide at build.js, in a new tab', jsTools.run && jsTools.guide === '/guide.html#build' && jsTools.target === '_blank', JSON.stringify(jsTools));
await ev(`(document.querySelector('.ed-modal [data-act=test-run]').click(), true)`);
await until(`!!document.querySelector('.ed-run')`, 5000);
const dlg = await ev(`(() => { const m = document.querySelector('.ed-run'); const v = JSON.parse(m.querySelector('[data-part=values]').value); return { title: m.querySelector('h2').textContent, mode: m.querySelector('select').value, modes: m.querySelectorAll('select option').length, seed: typeof v.seed, prompt: v.prompt, images: v.images, facts: m.querySelector('p.muted.small:not(.modal-msg)').textContent }; })()`);
check('试运行: a mode picker, the values build.js gets (a seed number), the machine\'s facts', dlg.title === '试运行 build.js' && dlg.mode === 't2i' && dlg.modes === 4 && dlg.seed === 'number' && dlg.prompt === '' && dlg.images === undefined && dlg.facts.includes('GPU A100'), JSON.stringify(dlg));
await ev(`(() => { const t = document.querySelector('.ed-run [data-part=values]'); const v = JSON.parse(t.value); v.prompt = '试运行的提示词'; t.value = JSON.stringify(v, null, 2); document.querySelector('.ed-run [data-act=run-build]').click(); return true; })()`);
const res = await until(`(() => { const o = document.querySelector('.ed-run [data-part=results]'); return o && o.querySelector('h3') ? { heads: Array.from(o.querySelectorAll('h3')).map((h) => h.textContent), nodes: o.querySelectorAll('details').length, first: o.querySelector('details summary').textContent, timing: o.querySelector('p.muted').textContent, text: o.textContent } : null; })()`, 8000);
check('运行 build: 工作流 folded per node, 进度标签, PNG 里记下的参数, 缺少的文件, the time and Worker', res && res.heads.join() === '工作流,进度标签,PNG 里记下的参数,缺少的文件' && res.nodes === 9 && res.first === '1 · CLIPLoader'
  && res.timing.includes('毫秒') && res.timing.includes('Worker') && res.text.includes('"plugin": "moss-image"') && res.text.includes('7  KSampler：采样') && !res.text.includes('TextGenerateV2') && res.text.includes('试运行的提示词'), JSON.stringify(res));
await shot(join(out, 'test-run.png'));
await ev(`(document.querySelector('.ed-run [data-act=run-describe]').click(), true)`);
const desc = await until(`(() => { const o = document.querySelector('.ed-run [data-part=results]'); const dl = o.querySelector('dl'); return dl ? Array.from(dl.querySelectorAll('dt')).map((d) => d.textContent) : null; })()`, 8000);
check('运行 describe: the rows of the enlarged view, on the params of the last build', Array.isArray(desc) && desc[0] === '方式' && desc[1] === '提示词' && desc.includes('模型'), JSON.stringify(desc));
await ev(`(document.querySelector('.ed-run [data-act=run-fromParams]').click(), true)`);
const fp = await until(`(() => { const o = document.querySelector('.ed-run [data-part=results]'); const h = o.querySelector('h3'); return h && h.textContent === 'fromParams 的结果' ? JSON.parse(o.querySelector('pre').textContent) : null; })()`, 8000);
check('运行 fromParams: the form values from those params', fp && fp.mode === 't2i' && fp.values.prompt === '试运行的提示词' && fp.values.seed.random === false, JSON.stringify(fp));
// a bug: its kind, message and the line, and the editor goes there
await ev(`(() => { const t = document.querySelector('.ed-run [data-part=values]'); t.value = JSON.stringify({ prompt: 'x', loras: 5 }); document.querySelector('.ed-run [data-act=run-build]').click(); return true; })()`);
const bug = await until(`(() => { const o = document.querySelector('.ed-run [data-part=results]'); const p = o.querySelector('.error-text'); const j = o.querySelector('[data-act=jump]'); return p && j ? { text: p.textContent, jump: j.textContent } : null; })()`, 8000);
check('a bug in build.js: its kind and message, and 跳到第 N 行', bug && bug.text.startsWith('运行出错：TypeError') && /^跳到第 \d+ 行$/.test(bug.jump), JSON.stringify(bug));
const want = Number((/(\d+)/.exec(bug ? bug.jump : '') || [])[1]);
await ev(`(document.querySelector('.ed-run [data-act=jump]').click(), true)`);
await sleep(300);
const at = await ev(`(() => { const m = document.querySelector('.ed-modal'); const ta = m.querySelector('textarea'); return { dialog: !!document.querySelector('.ed-run'), line: ta.value.slice(0, ta.selectionStart).split('\\n').length, text: ta.value.split('\\n')[ta.value.slice(0, ta.selectionStart).split('\\n').length - 1] }; })()`);
check('跳到第 N 行: the dialog closes, the editor is on that line (the one that failed)', !at.dialog && at.line === want && at.text.includes('v.loras'), JSON.stringify([want, at]));
// U+2028 would put every line after it off by one: not saved
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); const ls = String.fromCharCode(0x2028); const lines = ta.value.split('\\n'); lines[4] += ls + '// hidden'; ta.value = lines.join('\\n'); ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-save').click(), true)`);
await sleep(700);
const ls = await ev(`({ problems: Array.from(document.querySelectorAll('.ed-modal .ed-problem')).map((p) => p.textContent), toast: document.getElementById('toast').textContent })`);
const puts = await reqs(`/PUT .*\\/file\\?path=build\\.js$/`);
check('a U+2028 in build.js: not saved, the line named', puts.length === 0 && ls.problems.length === 1 && ls.problems[0].startsWith('build.js 第 5 行') && ls.problems[0].includes('看不见的换行字符'), JSON.stringify([puts, ls]));
// a syntax error in build.js before saving: the build box's line and column
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value = ta.value.replace(String.fromCharCode(0x2028) + '// hidden', '').replace('const MODES = [', 'const MODES = [['); ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-save').click(), true)`);
await sleep(900);
const syn = await ev(`(() => { const m = ${top}; return { problems: Array.from(document.querySelectorAll('.ed-modal .ed-problem')).map((p) => p.textContent), ask: m.classList.contains('ed-modal') ? '' : m.querySelector('.modal-msg').textContent }; })()`);
check('build.js checked before saving in the build box: line and column, asks', syn.problems.length === 1 && /^build\.js 第 7 行第 \d+ 列：/.test(syn.problems[0]) && syn.ask.includes('仍然保存'), JSON.stringify(syn));
await ev(`(() => { const m = ${top}; m.querySelector('.row.end button[type=button]').click(); return true; })()`);
await sleep(300);
await ev(`(() => { const ta = document.querySelector('.ed-modal textarea'); ta.value = ta.value.replace('const MODES = [[', 'const MODES = ['); ta.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('.ed-modal .ed-close').click(), true)`);
await sleep(400);
if (await ev(`!!document.querySelector('.ed-modal')`)) { await confirmOk(); await sleep(300); }

// ---------- a stage-1 copy of the built-in (§7.5) ----------
await fetch(`${MOCK}/mock/mosslegacy?on=1`);
const notice = await until(`(() => { const p = document.getElementById('create-pane-placeholder'); if (p.classList.contains('hidden')) return null; const n = document.getElementById('cp-note'); return { text: n.querySelector('span').textContent, button: (n.querySelector('button') || {}).textContent, link: (n.querySelector('a') || {}).textContent, href: n.querySelector('a') && n.querySelector('a').getAttribute('href'), page: !document.getElementById('create-pane-page').classList.contains('hidden'), pages: PAGES.size }; })()`, 8000);
check('an installed stage-1 copy: no generated page, the notice with 更新到内置版本 1.1.0 and 导出', notice && !notice.page && notice.pages === 0 && notice.text === '这个插件还是第一阶段的页面描述，新页面要更新到内置版本 1.1.0：更新会覆盖你对插件文件的修改，先「导出」可以留一份。'
  && notice.button === '更新到内置版本 1.1.0' && notice.link === '导出' && notice.href === '/api/plugins/moss-image/export', JSON.stringify(notice));
// the panel refuses `legacy` now: the same copy lists that problem, and the notice stays
const refused = await ev(`document.getElementById('cp-state').textContent`);
check('the legacy copy lists the problem (旧版页面（legacy）已不再支持), next to the notice', refused.includes('旧版页面（legacy）已不再支持'), refused);
await shot(join(out, 'stage1-notice.png'));
await ev(`(document.querySelector('#cp-note button').click(), true)`);
await sleep(400);
await confirmOk();
await sleep(800);
const upd = await reqs(`/POST .*\\/api\\/plugins\\/builtin\\/moss-image$/`);
check('更新到内置版本: asks, then the built-in replaces it', upd.length === 1 && (await toastText()).includes('已更新到'), JSON.stringify(upd));
await fetch(`${MOCK}/mock/mosslegacy?on=0`);
check('the new page is back once the copy has a page spec', !!(await until(`PAGES.has('moss-image') && !document.getElementById('create-pane-page').classList.contains('hidden') && ${PG}.ready()`, 8000)));
await until(`!!${PG}.lists`, 8000);

// ---------- pictures: drop, wrong type, 从素材库选, a submit using an upload by name ----------
await ev(`(${PG}.setMode('t2i'), true)`);
await ev(`(async () => { const f = await mkFile('dropped.png'); const dt = new DataTransfer(); dt.items.add(f); document.querySelector('${C} .gen-card').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
await sleep(400);
const dropped = await ev(`({ mode: ${PG}.mode(), toast: document.getElementById('toast').textContent, thumbs: document.querySelectorAll('${C} .gen-input img').length, tag: (document.querySelector('${C} .gen-input .tag') || {}).textContent })`);
check('a picture dropped in 文生图: switched to 一句话改图 (paste_mode), with the toast; it is the picture to edit', dropped.mode === 'edit' && dropped.toast === '已切换到「一句话改图」' && dropped.thumbs === 1 && dropped.tag === '要改的图', JSON.stringify(dropped));
await ev(`(async () => { const dt = new DataTransfer(); dt.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' })); document.querySelector('${C} .gen-card').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
await sleep(300);
check('a file of another type: 只支持 PNG、JPG、WebP 图片', (await toastText()) === '只支持 PNG、JPG、WebP 图片' && (await ev(`document.querySelectorAll('${C} .gen-input img').length`)) === 1, await toastText());
await ev(`(document.querySelector('${C} [data-act=library]').click(), true)`);
const picker = await until(`(() => { const m = document.querySelector('.modal.gen-picker'); return m && m.querySelectorAll('.lib-item').length ? Array.from(m.querySelectorAll('.lib-item img')).map((i) => i.alt) : null; })()`, 6000);
check('从素材库选: the 素材库\'s uploaded pictures', Array.isArray(picker) && picker.includes('cg_ref01.png') && picker.includes('cg_mq1x2.png') && (await reqs(`/GET .*\\/api\\/library\\?section=uploads&kind=image/`)).length === 1, JSON.stringify(picker));
await shot(join(out, 'picker.png'));
await ev(`(() => { const m = document.querySelector('.modal.gen-picker'); Array.from(m.querySelectorAll('.lib-item')).find((c) => c.querySelector('img').alt === 'cg_ref01.png').querySelector('button').click(); m.querySelector('button[type=submit]').click(); return true; })()`);
await sleep(400);
const two = await ev(`({ tags: Array.from(document.querySelectorAll('${C} .gen-input .tag')).map((x) => x.textContent), imgs: Array.from(document.querySelectorAll('${C} .gen-input img')).map((i) => i.getAttribute('src').slice(0, 60)) })`);
check('the picked one is the second picture (参考图 2), shown from the 素材库', two.tags.join() === '要改的图,参考图 2' && two.imgs[0].startsWith('blob:') && two.imgs[1].startsWith('/api/library/thumb?path=uploads%2Fcg_ref01.png'), JSON.stringify(two));
await ev(`window.__reqs.length = 0`);
await ev(`(() => { const t = document.querySelector('${C} textarea[data-input=prompt]'); t.value = '把背景换成雪山'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('${C} .gen-submit button').click(); return true; })()`);
const posted = await until(`(() => { const r = window.__reqs.find((x) => x[1] === 'POST' && /\\/api\\/prompt$/.test(x[0])); return r ? r : null; })()`, 10000);
const up = await reqs(`/(POST|HEAD) .*\\/moss-image\\/api\\/(upload\\/image|view)/`);
const body = posted ? JSON.parse(posted[2]) : { prompt: {} };
const loads = Object.values(body.prompt).filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image);
check('submit: the dropped file uploaded once under its content name; the 素材库 upload checked, not uploaded again; both used by name', up.filter((r) => r[1] === 'POST').length === 1 && /^cg_[0-9a-f]{16}\.png$/.test(up.find((r) => r[1] === 'POST')[2].find((x) => x[0] === 'image')[1])
  && up.some((r) => r[1] === 'HEAD' && r[0].includes('filename=cg_ref01.png') && r[0].includes('type=input')) && loads.length === 2 && /^cg_[0-9a-f]{16}\.png$/.test(loads[0]) && loads[1] === 'cg_ref01.png', JSON.stringify([up, loads]));
await until(`${PG}.runner.jobs.length > 0 && ${PG}.runner.jobs[0].status === 'done'`, 15000);
const kept = await ev(`${PG}.form('edit').images`);
check('the pictures are remembered by the names the machine knows', kept.length === 2 && /^cg_[0-9a-f]{16}\.png$/.test(kept[0].name) && kept[1].name === 'cg_ref01.png' && kept[1].lib === 'uploads/cg_ref01.png', JSON.stringify(kept));

// ---------- 拿去图生图 / 拿去改图 from the 素材库 ----------
await ev(`(activateTab('library'), history.replaceState(null, '', '#library'), true)`);
await sleep(600);
await ev(`(document.querySelector('#lib-card [data-section="uploads"]').click(), true)`);
await until(`!!document.querySelector('#lib-grid .lib-item[data-path="uploads/cg_mq1x2.png"] .lib-thumb')`, 6000);
await ev(`(document.querySelector('#lib-grid .lib-item[data-path="uploads/cg_mq1x2.png"] .lib-thumb').click(), true)`);
await until(`!!document.querySelector('.gen-lightbox')`, 5000);
await sleep(500);
const upActs = await ev(`Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions > *')).map((x) => x.textContent)`);
await ev(`(document.querySelector('.gen-lightbox .gen-lb-more').click(), true)`);
await sleep(200);
const upMenu = await ev(`Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-menu button')).map((x) => x.textContent)`);
check('an uploaded picture in the enlarged view: download, the three 「拿去…」 in one menu, delete (no 复用参数: no params)', JSON.stringify(upActs) === JSON.stringify(['下载', '拿去…', '删除']) && JSON.stringify(upMenu) === JSON.stringify(['拿去改图', '按它的构图重画', '拿去图生图']), JSON.stringify({ acts: upActs, menu: upMenu }));
await ev(`window.__reqs.length = 0`);
await ev(`(Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-menu button')).find((x) => x.textContent === '拿去图生图').click(), true)`);
const sent = await until(`(() => !document.querySelector('.gen-lightbox') && location.hash === '#create/moss-image' && ${PG}.mode() === 'img2img' ? { images: ${PG}.form('img2img').images, focus: document.activeElement === document.querySelector('${C} textarea[data-input=prompt]') } : null)()`, 6000);
const fetched = await reqs(`/GET .*\\/api\\/library\\/file\\?path=uploads/`);
check('拿去图生图 with an upload: the page in 图生图, the upload used by its name (nothing fetched), the prompt focused', sent && JSON.stringify(sent.images) === JSON.stringify([{ name: 'cg_mq1x2.png', lib: 'uploads/cg_mq1x2.png', mtime: sent.images[0].mtime }]) && sent.focus && fetched.length === 0, JSON.stringify([sent, fetched]));
await ev(`(activateTab('library'), history.replaceState(null, '', '#library'), true)`);
await sleep(400);
await ev(`(document.querySelector('#lib-card [data-section="generated"]').click(), true)`);
await until(`!!document.querySelector('#lib-grid .lib-item[data-path="generated/moss-image/gen/t2i_00012_.png"] .lib-thumb')`, 6000);
await ev(`(document.querySelector('#lib-grid .lib-item[data-path="generated/moss-image/gen/t2i_00012_.png"] .lib-thumb').click(), true)`);
await until(`!!document.querySelector('.gen-lightbox')`, 5000);
await sleep(400);
await ev(`window.__reqs.length = 0`);
await ev(`(document.querySelector('.gen-lightbox .gen-lb-more').click(), true)`);
await sleep(200);
await ev(`(Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-menu button')).find((x) => x.textContent === '拿去改图').click(), true)`);
const sent2 = await until(`(() => !document.querySelector('.gen-lightbox') && ${PG}.mode() === 'edit' ? { thumbs: Array.from(document.querySelectorAll('${C} .gen-input img')).map((i) => i.getAttribute('src').slice(0, 5)), images: ${PG}.form('edit').images } : null)()`, 6000);
const got = await reqs(`/GET .*\\/api\\/library\\/file\\?path=generated/`);
check('拿去改图 with a generated picture: fetched once, it replaces the pictures of 一句话改图 (a local file until it is uploaded)', sent2 && sent2.thumbs.length === 1 && sent2.thumbs[0] === 'blob:' && sent2.images.length === 0 && got.length === 1, JSON.stringify([sent2, got]));

// ---------- the hint line (M5): build.js's dry run, the service not running ----------
const HINT = `document.querySelector('${C} .gen-hint').textContent`;
await ev(`(${PG}.setMode('control'), true)`);
const bg = await until(`${HINT} === '这个方式要用的模型还在机器上后台下载（改图和重画的模型一共约 3 GB，一般一两分钟），下载完就能生成。'`, 6000);
check('按参考图重画 on a machine without the MoGe model: build.js\'s missing_note in the hint line (a dry run)', !!bg, await ev(HINT));
await ev(`(${PG}.setMode('t2i'), true)`);
check('文生图 needs nothing the machine lacks: the hint line is empty', !!(await until(`${HINT} === ''`, 6000)), await ev(HINT));
await fetch(`${MOCK}/mock/push?event=agent&data=${encodeURIComponent(JSON.stringify({ account: 'default', session: 'grab-1765341021', agent: { connected: false, installing: false, version: 'a1b2c3d4e5f6', outdated: false } }))}`);
const down = await until(`${HINT} === '「MOSS 生图」没有运行，暂时生成不了；「素材库」里的图片照样能看。' && document.querySelector('${C} .gen-submit button').disabled`, 6000);
check('the service not reachable: the hint says so, submit is off', !!down, await ev(HINT));
await fetch(`${MOCK}/mock/push?event=agent&data=${encodeURIComponent(JSON.stringify({ account: 'default', session: 'grab-1765341021', agent: { connected: true, installing: false, version: 'a1b2c3d4e5f6', outdated: false } }))}`);
await until(`${PG}.ready() && !document.querySelector('${C} .gen-submit button').disabled`, 6000);

// ---------- paste (L5), Ctrl+Enter (D2), the mode's reset (W4) ----------
await ev(`(${PG}.setMode('t2i'), true)`);
await ev(`(async () => { const f = await mkFile('pasted.png'); const dt = new DataTransfer(); dt.items.add(f); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
await sleep(400);
const pasted = await ev(`({ mode: ${PG}.mode(), toast: document.getElementById('toast').textContent, thumbs: document.querySelectorAll('${C} .gen-input img').length })`);
check('a picture pasted while the page is shown: switched to 一句话改图, added as the second picture', pasted.mode === 'edit' && pasted.toast === '已切换到「一句话改图」' && pasted.thumbs === 2, JSON.stringify(pasted));
await ev(`(activateTab('library'), true)`);
await sleep(300);
await ev(`(async () => { const f = await mkFile('elsewhere.png'); const dt = new DataTransfer(); dt.items.add(f); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
await sleep(300);
check('a picture pasted on another sub-page is not the page\'s', (await ev(`${PG}.form('edit').images.length + document.querySelectorAll('${C} .gen-input img').length`)) === 2);
await ev(`(activateTab('create/moss-image'), history.replaceState(null, '', '#create/moss-image'), true)`);
await sleep(300);
await ev(`(${PG}.setMode('t2i'), true)`);
const jobsBefore = await ev(`${PG}.runner.jobs.length`);
await ev(`(() => { const t = document.querySelector('${C} textarea[data-input=prompt]'); t.focus(); t.value = 'Ctrl+Enter 提交'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 2 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 2 });
check('Ctrl+Enter in the prompt submits', !!(await until(`${PG}.runner.jobs.length > ${jobsBefore} && ${PG}.runner.jobs[0].meta.prompt === 'Ctrl+Enter 提交'`, 8000)));
await ev(`(() => { const d = document.querySelector('${C} .gen-adv'); d.open = true; const s = document.querySelector('${C} input[data-input=steps]'); s.value = '40'; s.dispatchEvent(new Event('change', { bubbles: true })); const n = document.querySelector('${C} textarea[data-input=negative]'); n.value = '留着的反向提示词'; n.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await ev(`(document.querySelector('${C} [data-act=reset]').click(), true)`);
await sleep(300);
const reset = await ev(`({ steps: ${PG}.form('t2i').steps, field: document.querySelector('${C} input[data-input=steps]').value, negative: ${PG}.form('t2i').negative, prompt: ${PG}.form('t2i').prompt, toast: document.getElementById('toast').textContent })`);
check('这个方式恢复默认参数: the mode\'s defaults, the prompt, negative and LoRAs kept, a toast', reset.steps === 25 && reset.field === '25' && reset.negative === '留着的反向提示词' && reset.prompt === 'Ctrl+Enter 提交' && reset.toast === '「文生图」的参数已恢复默认', JSON.stringify(reset));
await until(`${PG}.runner.jobs[0].status === 'done'`, 15000);

// ---------- the 素材库: the mode tags and the note (V6, V9) ----------
await ev(`(activateTab('library'), history.replaceState(null, '', '#library'), true)`);
await sleep(800);
const lib = await ev(`({ tags: Array.from(document.querySelectorAll('#lib-grid .lib-item .gen-tag')).map((t) => t.className + '|' + t.textContent).slice(0, 4), note: document.getElementById('lib-note').textContent })`);
check('素材库 thumbnails: the mode tag in the mode\'s colour (from the page spec)', lib.tags.includes('gen-tag c-coral|文生图') && lib.tags.includes('gen-tag c-mint|一句话改图'), JSON.stringify(lib.tags));
check('the 素材库\'s note names no plugin', lib.note === '插件生成的文件传回面板后出现在这里，释放机器后也还在。插件页面上新生成的图片要先点「放入素材库」。', lib.note);

const errs = b.errors.filter((x) => !/Failed to load resource|WebSocket connection/.test(x));
check('no script errors in the page', errs.length === 0, errs.slice(0, 3).join(' | '));
await fetch(`${MOCK}/mock/comfy?reset=1`);
const fails = results.filter((r) => r[0] === 'FAIL');
console.log(fails.length ? `FAILED ${fails.length}/${results.length}` : `ALL PASS (${results.length})`);
b.close();
process.exit(0);
