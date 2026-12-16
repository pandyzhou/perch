// Shared by the check scripts: start a headless browser, connect over CDP, keep the page in front.
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, readFileSync, readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const BASE = `http://127.0.0.1:${process.env.MOCK_PORT || 18080}`;
const WINDOWS = process.platform === 'win32';

/**
 * The test browser: CG_BROWSER, else Chrome for Testing from puppeteer's cache (~/.cache/puppeteer/chrome),
 * else google-chrome or chromium (Linux) or Edge (Windows). Edge signs every new profile in with the Windows
 * Microsoft account and syncs the user's extensions into it, so it comes last.
 */
function pickBrowser() {
  if (process.env.CG_BROWSER) return process.env.CG_BROWSER;
  const root = join(homedir(), '.cache', 'puppeteer', 'chrome');
  const [prefix, exe] = WINDOWS ? ['win64-', join('chrome-win64', 'chrome.exe')] : ['linux', join('chrome-linux64', 'chrome')];
  try {
    const builds = readdirSync(root).filter((n) => n.startsWith(prefix)).sort().reverse();
    for (const b of builds) {
      const path = join(root, b, exe);
      try { statSync(path); return path; } catch { /* next */ }
    }
  } catch { /* no puppeteer cache */ }
  if (!WINDOWS) {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      try { return execFileSync('which', [name], { encoding: 'utf8' }).trim(); } catch { /* next */ }
    }
    throw new Error('cdplib: no Chrome found; set CG_BROWSER to its path');
  }
  console.error('cdplib: Chrome for Testing not found, using Edge (it may sign in with the Windows account)');
  return 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
}
const BROWSER = pickBrowser();

/**
 * CHECK_SLOW=cpu=<rate>,latency=<ms> (each optional) slows the test browser, to bring out the places where a
 * check races the page. For a local run to find them; not for CI. Unset or empty: nothing changes.
 */
function parseSlow(value) {
  const slow = {};
  if (!value || !value.trim()) return slow;
  for (const part of value.split(',')) {
    const [key, text] = part.trim().split('=');
    const n = Number(text);
    const ok = (key === 'cpu' || key === 'latency') && text !== undefined && text.trim() !== '' && Number.isFinite(n) && n > 0 && (key !== 'cpu' || n >= 1);
    if (!ok) throw new Error(`cdplib: cannot read CHECK_SLOW=${JSON.stringify(value)} (at ${JSON.stringify(part)}); accepted: cpu=<rate, 1 or more> and latency=<ms, above 0>, comma separated, e.g. cpu=3,latency=80`);
    slow[key] = n;
  }
  return slow;
}
const SLOW = parseSlow(process.env.CHECK_SLOW);

/** Keep test browsers off the network: no component, model or list downloads, no sync, no pings. */
const QUIET = ['--disable-component-update', '--disable-background-networking', '--disable-sync', '--disable-extensions',
  '--disable-default-apps', '--disable-client-side-phishing-detection', '--disable-domain-reliability',
  '--metrics-recording-only', '--no-pings', '--safebrowsing-disable-auto-update', '--no-default-browser-check',
  '--disable-features=OptimizationHints,OptimizationGuideModelDownloading,OptimizationHintsFetching,'
    + 'OptimizationTargetPrediction,Translate,MediaRouter,EdgeEntityExtraction,msEdgeEntityExtraction,'
    + 'msShoppingTrigger,msEdgeShoppingUI,msUndersideButton,msEdgeSidebarV2'];
// a CI runner (CI=true) is a throwaway machine whose kernel may refuse Chrome's sandbox
const CI_ARGS = !WINDOWS && process.env.CI ? ['--no-sandbox'] : [];
// The checks were written in a Chinese browser at UTC+8, and the panel formats times and numbers in the
// browser's language: every run gets that language and time zone (a CI runner is English at UTC).
const LANG = 'zh-CN';
const TIME_ZONE = 'Asia/Shanghai';

/** Remove test profiles left by runs that were killed before close() (older than 30 minutes). */
function sweepOldProfiles() {
  try {
    const now = Date.now();
    let removed = 0;
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith('cg-th-')) continue;
      const dir = join(tmpdir(), name);
      // at most a few per start, so a check never waits long on a big backlog
      try { if (now - statSync(dir).mtimeMs > 30 * 60 * 1000) { rmSync(dir, { recursive: true, force: true }); if (++removed >= 5) break; } } catch { /* in use */ }
    }
  } catch { /* best effort */ }
}

/** { send, ev, shot, fullShot, errors, close } for a new headless browser on `port`. */
export async function browser(port, { width = 1200, height = 900, dpr = 1, mobile = false, reducedMotion = true, scrollbars = false, extraArgs = [] } = {}) {
  // the debugging port is chosen by the browser (port 0) and read back from DevToolsActivePort, so checks can run side by side
  sweepOldProfiles();
  const udd = mkdtempSync(join(tmpdir(), 'cg-th-'));
  // QUIET: a fresh profile otherwise downloads the browser's components and models (about 40 MB each time)
  // scrollbars: true keeps them, taking room as on a desktop (a check of layout that a scrollbar shifts)
  const args = ['--headless', '--disable-gpu', '--no-first-run', ...(scrollbars ? [] : ['--hide-scrollbars']), '--remote-debugging-port=0',
    `--user-data-dir=${udd}`, '--window-size=1300,900', `--lang=${LANG}`, ...QUIET, ...CI_ARGS, ...extraArgs, 'about:blank'];
  if (reducedMotion) args.splice(4, 0, '--force-prefers-reduced-motion');
  // a desktop check has a mouse: headless Chrome on a machine without one (a CI runner) reports hover: none and
  // pointer: none, and the panel then shows what it otherwise shows on hover only (phone checks emulate touch)
  if (!mobile) args.splice(4, 0, '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4');
  // on Linux its own process group, so close() ends the browser's helper processes with it
  // (Chrome on Linux takes its language from the environment rather than --lang)
  const proc = spawn(BROWSER, args, { stdio: 'ignore', detached: !WINDOWS, env: { ...process.env, LANGUAGE: LANG.replace('-', '_') } });
  let realPort = 0;
  for (let i = 0; i < 60 && !realPort; i++) {
    try { realPort = Number(readFileSync(join(udd, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]) || 0; } catch { /* not written yet */ }
    if (!realPort) await sleep(250);
  }
  if (!realPort) { proc.kill(); throw new Error('the browser did not write DevToolsActivePort within 15 s'); }
  port = realPort;
  let targets;
  for (let i = 0; i < 60; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (targets.length) break; } catch { /* starting */ }
    await sleep(250);
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const rawSend = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`no answer to ${method} ${JSON.stringify(params).slice(0, 200)}`)); }, 30000);
    pending.set(id, (m) => { clearTimeout(timer); if (m.error) reject(new Error(`${method}: ${m.error.message}`)); else resolve(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  // Page.reload answers before the page is replaced, and the old page is complete and "ready": a check's next read
  // could see it, or land while it goes. So a reload returns once a new page is there (the old one is marked).
  const send = async (method, params = {}) => {
    if (method !== 'Page.reload') return rawSend(method, params);
    try { await rawSend('Runtime.evaluate', { expression: 'window.__cgOldPage = true', returnByValue: true }); } catch { /* no page yet */ }
    const answer = await rawSend(method, params);
    for (let i = 0; i < 100; i++) {
      try {
        const r = await rawSend('Runtime.evaluate', { expression: '!window.__cgOldPage && document.readyState !== "loading"', returnByValue: true });
        if (r.result && r.result.value === true) break;
      } catch { /* between the two pages */ }
      await sleep(100);
    }
    return answer;
  };
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result?.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  // a headless page turns "hidden" after about half a minute unless it is kept in front
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.bringToFront');
  await send('Emulation.setLocaleOverride', { locale: LANG });
  await send('Emulation.setTimezoneOverride', { timezoneId: TIME_ZONE });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  if (SLOW.cpu || SLOW.latency) {
    if (SLOW.cpu) await send('Emulation.setCPUThrottlingRate', { rate: SLOW.cpu });
    if (SLOW.latency) {
      await send('Network.enable');
      await send('Network.emulateNetworkConditions', { offline: false, latency: SLOW.latency, downloadThroughput: -1, uploadThroughput: -1 });
    }
    console.error(`cdplib: slowed (${[SLOW.cpu && `cpu x${SLOW.cpu}`, SLOW.latency && `latency ${SLOW.latency} ms`].filter(Boolean).join(', ')})`);
  }
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(r.data, 'base64'));
  };
  /** The whole page, not only the window's part of it. */
  const fullShot = async (file) => {
    const m = await send('Page.getLayoutMetrics');
    const w = Math.ceil(m.cssContentSize.width);
    const h = Math.min(Math.ceil(m.cssContentSize.height), 12000);
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    writeFileSync(file, Buffer.from(r.data, 'base64'));
  };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    process.removeListener('exit', close);
    try { ws.close(); } catch { /* closing */ }
    // the whole tree: the browser's child processes hold the profile's files after the main one ends
    if (WINDOWS) {
      try { execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { proc.kill(); }
    } else {
      try { process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill('SIGKILL'); }
    }
    // the profile is only for this run; the killed processes release it a moment later, and rmSync's own
    // maxRetries does not retry here (Node 24), so retry by hand for up to 10 s
    const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    for (let i = 0; i < 40 && existsSync(udd); i++) {
      try { rmSync(udd, { recursive: true, force: true }); } catch { pause(250); }
    }
  };
  // a check that exits without close() still leaves nothing behind
  process.once('exit', close);
  return { send, ev, shot, fullShot, errors, close };
}
