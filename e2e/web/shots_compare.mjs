// Not a check: the login form and the top of the panel (top bar, zigzag, tabs) in both themes, to put the old
// front end beside the new one. Run it twice against the same mock, once for each page:
//   bash run_check.sh web/shots_compare.mjs out/compare old                              (static/)
//   MOCK_WEB_DIST=../web/dist bash run_check.sh web/shots_compare.mjs out/compare new    (web/dist)
// It writes <out>/<name>-<login|top>-<light|dark>.png at 1280 px wide, and prints what it measured.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, sleep, BASE } from '../cdplib.mjs';

const [out, name = 'page'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await browser(0, { width: 1280, height: 900, dpr: 1 });
const { send, ev } = b;
const until = async (expr, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    let v = false;
    try { v = await ev(expr); } catch { v = false; }
    if (v) return v;
    if (Date.now() > end) return false;
    await sleep(100);
  }
};
// 401 for /api/* while sessionStorage 'cg-out' is "1" (the mock has no login)
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (sessionStorage.getItem('cg-out') === '1' && url.startsWith('/api/')) return Promise.resolve(new Response('{"error":"x"}', { status: 401 }));
    return orig(input, init);
  };
})()` });
const clip = async (file, height) => {
  const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1280, height, scale: 1 } });
  writeFileSync(file, Buffer.from(r.data, 'base64'));
};
await send('Page.navigate', { url: `${BASE}/` });
await sleep(800);
for (const theme of ['light', 'dark']) {
  await ev(`localStorage.setItem('cg-theme', '${theme}'); sessionStorage.setItem('cg-out', '1'); true`);
  await send('Page.reload');
  await until(`!!document.getElementById('login-form') && !document.getElementById('login-view').classList.contains('hidden')`);
  await ev('document.fonts.ready.then(() => true)');
  await sleep(500);
  await clip(join(out, `${name}-login-${theme}.png`), 900);
  await ev(`sessionStorage.setItem('cg-out', '0'); true`);
  await send('Page.reload');
  await until(`!document.getElementById('app-view').classList.contains('hidden') && document.getElementById('cli-version').textContent !== '' && !!document.querySelector('.tabs button')`);
  await ev('document.fonts.ready.then(() => true)');
  await sleep(800);
  await clip(join(out, `${name}-top-${theme}.png`), 190);
  const m = await ev(`(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const x = e.getBoundingClientRect(); return [Math.round(x.left * 10) / 10, Math.round(x.top * 10) / 10, Math.round(x.width * 10) / 10, Math.round(x.height * 10) / 10]; };
    return { topbar: r('.topbar'), brand: r('.brand'), logo: r('.brand .logo'), cli: r('#cli-version'), theme: r('.top-actions .theme-toggle'), logout: r('#btn-logout'), zigzag: r('.zigzag, .cg-zigzag'), tabs: r('.tabs'), tab0: r('.tabs button'), tab1: r('.tabs button:nth-child(2)'), card: r('.card'), main: r('main') }; })()`);
  console.log(name, theme, JSON.stringify(m));
}
await b.close();
process.exit(0);
