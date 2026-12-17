// Small helpers shared by the checks of the React front end (e2e/web): the results list, waiting for an expression,
// the common set-up of the page (the theme, a recorder of the requests) and the closing summary.
import { sleep } from '../cdplib.mjs';

/** { check, results, summary }: check(name, ok, detail) records a result and prints a failure at once. */
export function checks() {
  const results = [];
  // CHECK_TIMES=1: a TIME line before each result (seconds since the first check, since the previous one, the name)
  const times = process.env.CHECK_TIMES === '1';
  let first = 0;
  let prev = 0;
  const check = (name, ok, detail = '') => {
    if (times) {
      const now = Date.now();
      if (!first) { first = now; prev = now; }
      console.log('TIME', ((now - first) / 1000).toFixed(1).padStart(7), ((now - prev) / 1000).toFixed(1).padStart(6), name);
      prev = now;
    }
    results.push([ok ? 'PASS' : 'FAIL', name, detail]);
    if (!ok) console.log('FAIL', name, String(detail).slice(0, 400));
  };
  /** Print every result and the last line (ALL PASS or SOME FAILED, with the counts); true when all passed. */
  const summary = () => {
    for (const r of results) console.log(r[0], '-', r[1], r[2] && r[0] === 'FAIL' ? `| ${String(r[2]).slice(0, 400)}` : '');
    const ok = results.every((r) => r[0] === 'PASS');
    console.log(ok ? 'ALL PASS' : 'SOME FAILED', `(${results.filter((r) => r[0] === 'PASS').length}/${results.length})`);
    return ok;
  };
  return { check, results, summary };
}

/** Wait until the expression (evaluated in the page) is truthy; false after `ms`. */
export function untilFn(ev) {
  return async (expr, ms = 15000, step = 100) => {
    const end = Date.now() + ms;
    for (;;) {
      let v = false;
      try { v = await ev(expr); } catch { v = false; }
      if (v) return v;
      if (Date.now() > end) return false;
      await sleep(step);
    }
  };
}

/**
 * Wait until an expression (evaluated in the page) stands still: it is read once per animation frame, and the value is
 * given once it has been the same (as JSON) for `ms` on end, with every web font loaded. After `max` the last value
 * is given anyway (null when the expression throws then): the check's own assertion says what it saw.
 */
export function stillFn(ev) {
  return (expr, ms = 250, max = 10000) => ev(`new Promise((done) => {
    const read = () => (${expr});
    const t0 = performance.now();
    let key, since = t0, val = null, bad = true, over = false;
    const end = () => { if (!over) { over = true; done(bad ? null : val); } };
    setTimeout(end, ${max});
    const tick = () => {
      if (over) return;
      const now = performance.now();
      try { val = read(); bad = false; } catch (e) { bad = true; }
      const k = bad ? undefined : String(JSON.stringify(val));
      if (bad || k !== key || document.fonts.status !== 'loaded') { key = k; since = now; }
      if (!bad && now - since >= ${ms}) return end();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`);
}

/**
 * Before every page: the theme in localStorage, a record of the requests in window.__reqs ([url, method, body]),
 * and a switch to make a request fail on purpose (window.__fail = { re: 'GET /api/mcp', status: 500, error: '...', delay: 0 }).
 * A failure for the first load of the page comes from sessionStorage 'cg-fail' (a JSON like __fail), since there is
 * no time to set a variable before the page asks.
 * Also a record of every toast as it is raised: window.__toastLog, [{ id, msg, type }] in the order raised (the store holds
 * only the current one, and it goes after 3 s / 6 s); the chat checks read it through their `toastAfter`.
 */
export function pageSetup({ send }, dark) {
  return send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('cg-theme', ${JSON.stringify(dark ? 'dark' : 'light')}); } catch (e) {}
  window.__reqs = [];
  window.__fail = null;
  window.__toastLog = [];
  (() => {
    let cg;
    const watch = (c) => {
      let last = 0;
      const note = (st) => { const t = st && st.toast; if (t && t.id !== last) { last = t.id; window.__toastLog.push({ id: t.id, msg: t.msg, type: t.type }); } };
      c.store.subscribe(note);
      note(c.store.getState());
    };
    try {
      Object.defineProperty(window, '__cg', { configurable: true, get: () => cg, set: (v) => { cg = v; try { if (v && v.store) watch(v); } catch (e) {} } });
    } catch (e) {}
  })();
  try { window.__fail = JSON.parse(sessionStorage.getItem('cg-fail') || 'null'); } catch (e) {}
  const __f = window.fetch;
  window.fetch = (u, o) => {
    const method = (o && o.method) || 'GET';
    window.__reqs.push([String(u), method, o && typeof o.body === 'string' ? o.body : null]);
    const f = window.__fail;
    if (f && new RegExp(f.re).test(method + ' ' + String(u))) {
      return new Promise((r) => setTimeout(r, f.delay || 0)).then(() => new Response(JSON.stringify({ error: f.error }), { status: f.status || 500, headers: { 'Content-Type': 'application/json' } }));
    }
    return __f(u, o);
  };`,
  });
}
