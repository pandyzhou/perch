// F7: sounds in the 素材库 (static/library.js): cards with a player, 改名 / 参考文本 (PUT /api/library/meta), one sound at a time,
// the pages' actions on a sound card, delete with its sidecar, and the picture cards unchanged.
// usage: MOCK_TTS=1 bash run_check.sh cdp_libaudio.mjs <out-dir> [phone] [dark]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const ARGS = ['--autoplay-policy=no-user-gesture-required'];
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true, extraArgs: ARGS } : { width: 1200, height: 900, dpr: 1, extraArgs: ARGS });
const { send, ev, shot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : String(detail).slice(0, 700)); };
const until = async (expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 150) {
    try { if (await ev(`!!(${expr})`)) return true; } catch (_) { /* not there yet */ }
    await sleep(150);
  }
  return false;
};
const J = async (expr) => JSON.parse(await ev(`(async () => JSON.stringify(await (${expr})))()`));
const mockJson = (url) => J(`fetch(${JSON.stringify(url)}).then((r) => r.json())`);

await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')});
  localStorage.setItem('cg-library', JSON.stringify({ section: 'uploads', kind: 'audio', plugin: '', mine: false }));
  window.__reqs = []; const __f = window.fetch; window.fetch = (u, o) => { window.__reqs.push([String(u), (o && o.method) || 'GET', o && typeof o.body === 'string' ? o.body : null]); return __f(u, o); }; } catch (e) {}` });
await send('Page.navigate', { url: `${BASE}/#library` });
const ready = () => until(`document.querySelectorAll('#lib-grid .lib-item.audio').length >= 2 && typeof state !== 'undefined' && !!state.plugins`, 20000);
const rdy = await ready();
if (!rdy) console.log('  DEBUG', JSON.stringify(b.errors).slice(0, 800), await ev(`JSON.stringify([typeof LIB, location.hash, document.title, document.scripts.length])`));
check('the library opens on the uploaded sounds', rdy);
await sleep(500);

const C = (name) => `Array.from(document.querySelectorAll('#lib-grid .lib-item.audio')).find((c) => c.dataset.path === 'uploads/${name}')`;
const cardInfo = (name) => J(`(() => { const c = ${C(name)}; if (!c) return null; const q = (s) => c.querySelector(s);
  return { title: q('.lib-sound-title').textContent, dur: q('.gen-audio-dur').textContent, facts: q('.lib-facts').textContent, ref: q('.lib-reftext') && !q('.lib-reftext').hidden ? q('.lib-reftext').textContent : '',
    play: q('.gen-audio-play').textContent, thumb: !!c.querySelector('img'), btns: Array.from(c.querySelectorAll('.lib-actions button:not([hidden]), .lib-actions a')).filter((x) => !x.hidden).map((x) => x.textContent), cls: c.className }; })()`);
const modal = `Array.from(document.querySelectorAll('.modal')).pop()`;
const dialogOpen = () => ev(`!!${modal}`);
const clickBtn = (name, text) => ev(`(() => { const c = ${C(name)}; const x = Array.from(c.querySelectorAll('.lib-actions button')).find((b) => b.textContent === ${JSON.stringify(text)}); x.click(); return true; })()`);
const putReqs = () => J(`window.__reqs.filter((r) => r[1] === 'PUT' && r[0].includes('/api/library/meta')).map((r) => JSON.parse(r[2]))`);
const gridPaths = () => J(`Array.from(document.querySelectorAll('#lib-grid .lib-item')).map((c) => c.dataset.path)`);
const errs = () => ev(`(() => { const m = ${modal}; const e = m && m.querySelector('.lib-meta-error'); return e && !e.hidden ? e.textContent : ''; })()`);
const reload = async () => { await send('Page.reload'); await ready(); await sleep(500); };

// ---------- the cards ----------
const g = await gridPaths();
check('uploaded audio: 小明, 小红 and ref_voice are cards', ['uploads/小明.wav', 'uploads/小红.wav', 'uploads/ref_voice.wav'].every((p) => g.includes(p)) && g.every((p) => /\.wav$/.test(p)), JSON.stringify(g));
await until(`${C('小明.wav')}.querySelector('.gen-audio-dur').textContent === '0:06'`, 8000);
const ming = await cardInfo('小明.wav');
check('a card shows the title, the length, the facts and the 参考文本', ming.title === '小明（温柔）' && ming.dur === '0:06' && /\d/.test(ming.facts) && ming.ref === '参考文本：大家好，我是小明，今天想和大家聊聊天。' && ming.play === '▶' && !ming.thumb, JSON.stringify(ming));
const hong = await cardInfo('小红.wav');
check('another card: its own title, length and text', hong.title === '小红（清亮）' && hong.ref.includes('今天天气真好'), JSON.stringify(hong));
const rv = await cardInfo('ref_voice.wav');
check('a sound without a title is called by its file name, with no 参考文本 line', rv.title === 'ref_voice.wav' && rv.ref === '', JSON.stringify(rv));
check('the actions: 下载, 改名, 参考文本, 删除', JSON.stringify(ming.btns.slice(0, 4)) === JSON.stringify(['下载', '改名', '改参考文本', '删除']) && rv.btns.includes('参考文本'), JSON.stringify([ming.btns, rv.btns]));
await shot(join(out, 'cards.png'));

// ---------- playing ----------
await ev(`${C('小明.wav')}.querySelector('.gen-audio-play').click(); true`);
check('▶ plays: currentTime advances, the button is ❚❚', await until(`(() => { const a = ${C('小明.wav')}.querySelector('audio'); return !a.paused && a.currentTime > 0.2; })()`, 5000) && (await cardInfo('小明.wav')).play === '❚❚');
check('the progress bar fills', await until(`parseFloat(${C('小明.wav')}.querySelector('.fill').style.width) > 0`, 3000));
await ev(`${C('小红.wav')}.querySelector('.gen-audio-play').click(); true`);
check('starting another stops the first', await until(`(() => { const a = ${C('小明.wav')}.querySelector('audio'); const c = ${C('小红.wav')}.querySelector('audio'); return a.paused && !c.paused && c.currentTime > 0.1; })()`, 5000));
await shot(join(out, 'playing.png'));
// a card edit in place does not stop the sound
await ev(`${C('小红.wav')}.querySelector('.gen-audio-play').click(); true`);
check('❚❚ pauses', await until(`${C('小红.wav')}.querySelector('audio').paused`, 3000) && (await cardInfo('小红.wav')).play === '▶');

// ---------- rename ----------
await clickBtn('小红.wav', '改名');
check('改名 opens a dialog with the title', await dialogOpen() && (await ev(`${modal}.querySelector('input').value`)) === '小红（清亮）');
await ev(`(() => { const i = ${modal}.querySelector('input'); i.value = '长'.repeat(81); i.dispatchEvent(new Event('input', { bubbles: true })); ${modal}.querySelector('button[type=submit]').click(); return true; })()`);
await sleep(300);
const e1 = await errs();
check('an over-long title shows the error inline and nothing is sent', /最多 80 个字/.test(e1) && (await dialogOpen()) && (await putReqs()).length === 0, e1);
await shot(join(out, 'rename-error.png'));
await ev(`(() => { const i = ${modal}.querySelector('input'); i.value = '小红（新）'; i.dispatchEvent(new Event('input', { bubbles: true })); ${modal}.querySelector('button[type=submit]').click(); return true; })()`);
check('a good title: PUT sent, dialog closes, the card follows', await until(`!document.querySelector('.modal') && ${C('小红.wav')}.querySelector('.lib-sound-title').textContent === '小红（新）'`, 5000)
  && JSON.stringify(await putReqs()) === JSON.stringify([{ path: 'uploads/小红.wav', title: '小红（新）' }]), JSON.stringify(await putReqs()));
// 参考文本
await clickBtn('小红.wav', '改参考文本');
check('参考文本 dialog: the help text and the current text', /这段声音里说的话。有的语音模型克隆音色时要用到/.test(await ev(`${modal}.textContent`)) && (await ev(`${modal}.querySelector('textarea').value`)).includes('今天天气真好'));
await ev(`(() => { const i = ${modal}.querySelector('textarea'); i.value = '字'.repeat(2001); i.dispatchEvent(new Event('input', { bubbles: true })); ${modal}.querySelector('button[type=submit]').click(); return true; })()`);
await sleep(300);
check('an over-long 参考文本 shows the error inline', /最多 2000 个字/.test(await errs()) && (await dialogOpen()));
await ev(`(() => { const i = ${modal}.querySelector('textarea'); i.value = '这是新的参考文本，第一行。\\n第二行。'; i.dispatchEvent(new Event('input', { bubbles: true })); ${modal}.querySelector('button[type=submit]').click(); return true; })()`);
check('参考文本 saved: the card shows it', await until(`!document.querySelector('.modal') && ${C('小红.wav')}.querySelector('.lib-reftext').textContent.startsWith('参考文本：这是新的参考文本')`, 5000));
// ref_voice: add a text, then clear its title (uploads without a title)
await clickBtn('ref_voice.wav', '参考文本');
await ev(`(() => { const i = ${modal}.querySelector('textarea'); i.value = '你好。'; i.dispatchEvent(new Event('input', { bubbles: true })); ${modal}.querySelector('button[type=submit]').click(); return true; })()`);
check('a first 参考文本 on a sound without one', await until(`!document.querySelector('.modal') && ${C('ref_voice.wav')}.querySelector('.lib-reftext').textContent === '参考文本：你好。'`, 5000));
// a failing server answer stays in the dialog
await ev(`window.__f2 = window.fetch; window.fetch = (u, o) => (o && o.method === 'PUT' && String(u).includes('/api/library/meta') ? Promise.resolve(new Response(JSON.stringify({ error: '磁盘忙' }), { status: 500, headers: { 'Content-Type': 'application/json' } })) : window.__f2(u, o)); true`);
await clickBtn('ref_voice.wav', '改名');
await ev(`(() => { const i = ${modal}.querySelector('input'); i.value = '失败的名字'; i.dispatchEvent(new Event('input', { bubbles: true })); ${modal}.querySelector('button[type=submit]').click(); return true; })()`);
check('a refusal of the panel is shown in the dialog, which stays open', await until(`(() => { const e = ${modal} && ${modal}.querySelector('.lib-meta-error'); return e && !e.hidden && e.textContent.includes('磁盘忙'); })()`, 4000));
await ev(`window.fetch = window.__f2; ${modal}.querySelector('button[type=button]').click(); true`);
await sleep(200);
// persisted across a reload
await reload();
const hong2 = await cardInfo('小红.wav');
const rv2 = await cardInfo('ref_voice.wav');
check('after a reload: the new title and text are still there', hong2 && hong2.title === '小红（新）' && hong2.ref.startsWith('参考文本：这是新的参考文本') && rv2.ref === '参考文本：你好。' && rv2.title === 'ref_voice.wav', JSON.stringify([hong2, rv2]));
// an empty title clears
await clickBtn('小红.wav', '改名');
await ev(`(() => { const i = ${modal}.querySelector('input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); ${modal}.querySelector('button[type=submit]').click(); return true; })()`);
check('an empty title clears it: the file name shows', await until(`!document.querySelector('.modal') && ${C('小红.wav')}.querySelector('.lib-sound-title').textContent === '小红.wav'`, 5000));
const sc = (await mockJson('/mock/ttsstate')).sidecars;
check('the sidecar has the text, no title (mock state)', sc['uploads/小红.wav.json'] && sc['uploads/小红.wav.json'].title === undefined && String(sc['uploads/小红.wav.json'].text).includes('新的参考文本'), JSON.stringify(sc['uploads/小红.wav.json']));
// the library event from elsewhere reaches the card
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'uploads/小明.wav', title: '小明（别处改的）' }) }).then((r) => r.status)`);
check('a change made elsewhere arrives by the library event', await until(`${C('小明.wav')}.querySelector('.lib-sound-title').textContent === '小明（别处改的）'`, 6000));
await ev(`fetch('/api/library/meta', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'uploads/小明.wav', title: '小明（温柔）' }) }).then((r) => r.status)`);
await until(`${C('小明.wav')}.querySelector('.lib-sound-title').textContent === '小明（温柔）'`, 6000);

// ---------- the pages' actions ----------
const actNow = async () => (await cardInfo('小明.wav')).btns.filter((t) => !['下载', '改名', '改参考文本', '参考文本', '删除'].includes(t));
const before = await actNow();
await ev(`fetch('/mock/tts?deployable=1').then((r) => r.status)`);
check('after deployable=1 the speech page offers 用作参考音色 on a sound card', await until(`${C('小明.wav')} && Array.from(${C('小明.wav')}.querySelectorAll('.lib-actions button')).some((x) => x.textContent === '用作参考音色')`, 12000), JSON.stringify([before, await actNow()]));
await shot(join(out, 'page-actions.png'));
await ev(`Array.from(${C('小明.wav')}.querySelectorAll('.lib-actions button')).find((x) => x.textContent === '用作参考音色').click(); true`);
check('the action opens the speech page', await until(`typeof VIS !== 'undefined' ? true : true`) && await until(`document.querySelector('#create-sub-tts:not([hidden]), [data-sub="create/tts"]') || (state.createSub || '').includes('tts') || (location.hash || '').includes('tts')`, 6000), await ev(`location.hash + ' ' + (state.createSub || '')`));
const form = await J(`(() => { const pg = PageGen.pages.get('tts'); return pg ? pg.form('speak') : null; })()`);
check('the voice input of the speech page holds the sound', form && Array.isArray(form.voice) && form.voice.length === 1 && /小明/.test(JSON.stringify(form.voice[0])), JSON.stringify(form && form.voice));
await shot(join(out, 'speech-page.png'));
// back to the library
await ev(`showCreateSub('library'); true`);
await until(`document.querySelectorAll('#lib-grid .lib-item.audio').length >= 2`, 8000);
await sleep(500);

// ---------- delete: the card and its sidecar ----------
check('before the delete: 小红 has a sidecar', !!(await mockJson('/mock/ttsstate')).sidecars['uploads/小红.wav.json']);
await clickBtn('小红.wav', '删除');
await until(`!!${modal}`, 3000);
check('删除 asks first', (await ev(`${modal}.textContent`)).includes('小红.wav'));
await ev(`${modal}.querySelector('button[type=submit]').click(); true`);
check('the card goes', await until(`!${C('小红.wav')}`, 5000));
await sleep(500);
const st = await mockJson('/mock/ttsstate');
check('the sidecar goes with it (mock state)', !st.sidecars['uploads/小红.wav.json'] && !st.library.some((x) => (x.path || x) === 'uploads/小红.wav'), JSON.stringify(Object.keys(st.sidecars)));
check('the others stay', !!(await cardInfo('小明.wav')) && !!(await cardInfo('ref_voice.wav')));

// ---------- generated sounds ----------
await ev(`document.querySelector('#lib-card [data-section="generated"]').click(); true`);
await until(`document.querySelector('#lib-grid .lib-item.audio[data-path^="generated/tts/"]')`, 6000);
console.log('  shown:', await ev(`JSON.stringify([LIB.shown, location.hash, state.createSub, state.tab])`));
console.log('  generated grid:', JSON.stringify(await gridPaths()), await ev(`document.getElementById('lib-count').textContent + ' ' + (document.querySelector('.lib-empty')||{}).textContent + ' ' + JSON.stringify(window.__reqs.filter((r)=>/api.library\\?/.test(r[0])).slice(-2)) + ' ' + document.getElementById('toast').textContent + ' ' + localStorage.getItem('cg-library')`));
const gc = await J(`(() => { const c = document.querySelector('#lib-grid .lib-item.audio[data-path^="generated/tts/"]'); if (!c) return null;
  return { title: c.querySelector('.lib-sound-title').textContent, btns: Array.from(c.querySelectorAll('.lib-actions button, .lib-actions a')).filter((x) => !x.hidden).map((x) => x.textContent), tag: (c.querySelector('.gen-tag') || {}).textContent || '', thumb: !!c.querySelector('img') }; })()`);
check('a generated sound: file name, 改名 but no 参考文本, the pages\' buttons', gc && gc.title === 'speak_20261212-100000-abc.wav' && gc.btns.includes('改名') && !gc.btns.includes('参考文本') && !gc.btns.includes('改参考文本') && !gc.thumb, JSON.stringify(gc));
console.log('  generated sound card:', JSON.stringify(gc));

// ---------- pictures unchanged ----------
await ev(`document.querySelector('#lib-card .lib-kinds [data-kind="image"]').click(); true`);
await until(`document.querySelectorAll('#lib-grid .lib-item.image').length >= 3`, 6000);
const pic = await J(`(() => { const c = document.querySelector('#lib-grid .lib-item.image'); return { img: !!c.querySelector('img'), thumb: !!c.querySelector('.lib-thumb'), acts: !!c.querySelector('.lib-actions'), pageActs: !!c.querySelector('.lib-page-actions'), sounds: document.querySelectorAll('#lib-grid .lib-item.audio').length }; })()`);
check('picture cards: thumbnail button only, no actions row, no sound cards', pic.img && pic.thumb && !pic.acts && !pic.pageActs && pic.sounds === 0, JSON.stringify(pic));
await ev(`document.querySelector('#lib-grid .lib-item.image .lib-thumb').click(); true`);
check('a picture opens the enlarged view with its actions', await until(`document.querySelector('.gen-lightbox')`, 6000));
const lb = await J(`Array.from(document.querySelectorAll('.gen-lightbox .gen-lb-actions button, .gen-lightbox .gen-lb-actions a')).map((x) => x.textContent)`);
check('the enlarged view keeps 下载, the page actions and 删除', lb.includes('下载') && lb.includes('删除') && lb.some((t) => /复用参数|复制提示词|拿去/.test(t)), JSON.stringify(lb));
await shot(join(out, 'lightbox.png'));
await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
check('Escape closes it', await until(`!document.querySelector('.gen-lightbox')`, 3000));

// ---------- layout ----------
await ev(`document.querySelector('#lib-card .lib-kinds [data-kind="audio"]').click(); document.querySelector('#lib-card [data-section="uploads"]').click(); true`);
await until(`${C('小明.wav')}`, 6000);
await sleep(400);
const w = await J(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, over: Array.from(document.querySelectorAll('#lib-grid .lib-item.audio *')).filter((x) => x.getBoundingClientRect().right > window.innerWidth + 1).map((x) => x.className).slice(0, 5) })`);
check(`no horizontal overflow (${w.iw}px)`, w.sw <= w.iw && w.over.length === 0, JSON.stringify(w));
await clickBtn('小明.wav', '改参考文本');
await sleep(300);
const w2 = await J(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, box: (() => { const r = ${modal}.getBoundingClientRect(); return [r.left, r.right]; })() })`);
check('the dialog fits too', w2.sw <= w2.iw && w2.box[0] >= 0 && w2.box[1] <= w2.iw + 1, JSON.stringify(w2));
await shot(join(out, 'dialog.png'));
await ev(`${modal}.querySelector('button[type=button]').click(); true`);
await shot(join(out, 'final.png'));
check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 500));
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
