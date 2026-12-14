// Checks layout: simple and the placeholder plugin (F6b): the 创作 sub-page of the speech placeholder shows
// 「还没有接模型」 with its text, the 插件 card has the tag 「占位」, deploy is refused; after /mock/tts?deployable=1 the
// simple layout renders (one column, inputs, no page errors); no overflow.
// usage: node cdp_simple.mjs <out-dir> [phone] [dark]   (mock: MOCK_TTS=1, fresh, via run_check.sh)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from './cdplib.mjs';

const [out, ...flags] = process.argv.slice(2);
const phone = flags.includes('phone');
const dark = flags.includes('dark');
mkdirSync(out, { recursive: true });
const b = await browser(0, phone ? { width: 390, height: 844, dpr: 2, mobile: true } : { width: 1200, height: 900, dpr: 1 });
const { send, ev, fullShot } = b;
const results = [];
const check = (name, ok, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', name, detail]); if (!ok) console.log('FAIL', name, String(detail).slice(0, 400)); };
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}` });

async function open(hash, ready) {
  await send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await send('Page.navigate', { url: `${BASE}/${hash}` });
  await sleep(300);
  for (let i = 0; i < 80; i++) {
    try { if (await ev(`!!document.querySelector('.tabs button') && !document.getElementById('app-view').classList.contains('hidden') && typeof state !== 'undefined' && !!state.plugins && !!state.machines && (${ready})`)) break; } catch { /* loading */ }
    await sleep(250);
  }
  await sleep(600);
}
const noOverflow = () => ev(`(() => { const d = document.documentElement; return d.scrollWidth <= d.clientWidth + 1; })()`);
const page = `document.querySelector('#create-pane-page .gen-page[data-plugin="tts"]')`;

// ---------- the placeholder ----------
await open('#create/tts', `!!pluginById('tts')`);
const plug = await ev(`(() => { const p = pluginById('tts'); return p && { placeholder: p.placeholder, enabled: p.enabled, layout: p.page && p.page.layout }; })()`);
check('the mock has the speech plugin with a placeholder', !!plug && !!plug.placeholder && plug.enabled && plug.layout === 'simple', JSON.stringify(plug));
check('the sub-page is the tts page', (await ev(`state.createSub`)) === 'create/tts');
const note = await ev(`(() => { const p = ${page}; const n = p && p.querySelector('.gen-placeholder'); return n && { hidden: n.hidden, text: n.textContent, btn: Array.from(n.querySelectorAll('button')).map((x) => x.textContent) }; })()`);
check('「还没有接模型」 with the plugin text, shown', !!note && !note.hidden && note.text.includes('还没有接模型') && note.text.includes(plug.placeholder.replace(/^还没有接模型[：:]\s*/, '')), JSON.stringify(note));
check('the button 「去「插件」页」', !!note && note.btn.includes('去「插件」页'), JSON.stringify(note));
check('the bar\'s deploy note gives way', await ev(`(() => { const p = ${page}; const n = p.querySelector('.gen-note.ph-off'); return !!n && getComputedStyle(n).display === 'none'; })()`));
check('the form shows the shape: a text box and the simple layout', await ev(`(() => { const p = ${page}; return !!p.querySelector('.gen-layout.simple') && p.querySelectorAll('[data-input]').length >= 3 && !!p.querySelector('textarea'); })()`));
check('submit is off', await ev(`${page}.querySelector('.gen-submit button').disabled === true`));
check('one column at most 860 px', await ev(`(() => { const l = ${page}.querySelector('.gen-layout.simple'); const r = l.getBoundingClientRect(); const f = l.querySelector('.gen-form').getBoundingClientRect(); const s = l.querySelector('.gen-side').getBoundingClientRect(); return r.width <= 861 && s.top >= f.bottom - 1; })()`));
check('no overflow (create/tts, placeholder)', await noOverflow());
await fullShot(join(out, 'placeholder.png'));
await ev(`${page}.querySelector('.gen-placeholder button').click(); true`);
await sleep(400);
check('the button goes to the 插件 page', (await ev(`location.hash`)) === '#plugins' && (await ev(`!document.getElementById('tab-create').classList.contains('hidden')`)));

// ---------- the card ----------
await open('#plugins', `!!document.querySelector('.pl-item[data-id="tts"]')`);
const card = await ev(`(() => { const c = document.querySelector('.pl-item[data-id="tts"]'); const t = c.querySelector('.pl-placeholder'); return { tag: t && t.textContent, text: (c.querySelector('.pl-placeholder-text') || {}).textContent || '' }; })()`);
check('the card has the tag 「占位」 and the text', card.tag === '占位' && card.text.includes('还没有接模型'), JSON.stringify(card));
const block = await ev(`plugBlocker(pluginById('tts'), { label: 'GPU T4' })`);
check('plugBlocker refuses it', /还不能部署.*还没有接模型/.test(block), block);
check('no overflow (plugins)', await noOverflow());
await fullShot(join(out, 'card.png'));

// ---------- deployable: the simple layout works ----------
await ev(`fetch('/mock/tts?deployable=1').then((r) => r.status)`);
await open('#create/tts', `!!pluginById('tts') && !pluginById('tts').placeholder`);
check('the placeholder is gone', await ev(`(() => { const p = ${page}; const n = p && p.querySelector('.gen-placeholder'); return !!p && (!n || n.hidden); })()`));
const lay = await ev(`(() => { const p = ${page}; const l = p.querySelector('.gen-layout.simple'); if (!l) return null; const r = l.getBoundingClientRect();
  return { width: r.width, inputs: Array.from(p.querySelectorAll('[data-input]')).map((x) => x.dataset.input), visible: r.height > 0, textarea: !!p.querySelector('textarea'), submit: !!p.querySelector('.gen-submit button'), cols: getComputedStyle(l).display }; })()`);
check('simple layout renders, one column', !!lay && lay.visible && lay.width <= 861 && lay.cols === 'block', JSON.stringify(lay));
check('its inputs are there (text, voice, speed)', !!lay && ['text', 'voice', 'speed'].every((i) => lay.inputs.includes(i)) && lay.textarea && lay.submit, JSON.stringify(lay));
check('the machine bar\'s note is shown again (when it has something to say)', await ev(`(() => { const n = ${page}.querySelector('.gen-note.ph-off'); return !!n && (n.hidden || getComputedStyle(n).display !== 'none'); })()`));
check('no overflow (create/tts, deployable)', await noOverflow());
await fullShot(join(out, 'simple.png'));

check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 400));
for (const r of results) console.log(r[0], '-', r[1], r[2] && r[0] === 'FAIL' ? `| ${String(r[2]).slice(0, 400)}` : '');
console.log(results.every((r) => r[0] === 'PASS') ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
await b.close();
process.exit(0);
