// Parent side of the build box: runs plugins' build.js in a Worker inside a sandboxed frame (design: docs/page-generator.md §3.7).
//   BuildBox.load(key, source)           -> Promise<{ ok, fns } | { ok: false, error: { kind, message, line, column } }>
//   BuildBox.call(key, fn, args, {ms})   -> Promise<value>; rejects with { kind, message, input, line, column }
//        kind: user | error | timeout | missing | size | crash | unsupported
//   BuildBox.check(source)               -> Promise<null | { line, column, message[, unsupported] }>  (null = no syntax error)
//   BuildBox.mode()                      -> 'worker' | 'frame' | null   (null until the frame has started)
//   BuildBox.drop(key)                   frees the Worker and forgets the source
// Only 'worker' mode runs code. Without it every load/call fails with kind 'unsupported'.
var BuildBox = (function () {
  'use strict';
  var cfg = { frameUrl: '/buildbox.html', preludeUrl: '/buildbox-prelude.js', startMs: 6000, loadMs: 5000, callMs: 2000 };
  var MAX_SOURCE = 512 * 1024, MAX_ARGS = 4 * 1024 * 1024;
  var UNSUPPORTED = '这个浏览器不能隔离运行插件脚本';
  var frame = null, gen = 0, readyP = null, theMode = null, loads = 0, preludeP = null;
  var sources = new Map();        // key -> source: lets a recreated frame reload what the page had loaded
  var loadedIn = new Map();       // key -> gen it is loaded in
  var failed = new Map();         // key -> { gen, error }: a load that failed in this frame; calls answer at once
  var waitLoad = new Map();       // key -> { resolve, timer }
  var waitCall = new Map();       // id -> { resolve, reject, timer, killTimer }
  var seq = 0, checkN = 0, tripped = [];

  function reject(kind, message, line, column) { return { kind: kind, message: message, input: undefined, line: line || 0, column: column || 0 }; }
  // A frame that was removed has no contentWindow; its messages are simply lost.
  function send(f, m) { if (f && f.contentWindow) f.contentWindow.postMessage(m, '*'); }
  function loadFail(kind, message) { return { ok: false, error: { kind: kind, message: message, line: 0, column: 0 } }; }

  // Remove the frame and fail everything that waited on it. The next load/call makes a new one.
  function destroy(why) {
    var f = frame;
    if (f) { try { f.remove(); } catch (e) { /* gone */ } }
    frame = null; readyP = null; theMode = null; loadedIn.clear(); failed.clear();
    if (f && f._fail) f._fail(new Error(why));
    Array.from(waitLoad.values()).forEach(function (w) { w.resolve(loadFail('crash', why)); });
    waitLoad.clear();
    waitCall.forEach(function (c) { clearTimeout(c.timer); clearTimeout(c.killTimer); c.reject(reject('crash', why)); });
    waitCall.clear();
  }

  function onMessage(ev) {
    if (!frame || ev.source !== frame.contentWindow) return;       // only our frame
    var m = ev.data;
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ready') { theMode = m.worker ? 'worker' : 'frame'; if (frame._ready) frame._ready(); }
    else if (m.t === 'loaded') {
      var w = waitLoad.get(m.key);
      if (w) w.resolve(m.ok ? { ok: true, fns: m.fns } : { ok: false, error: m.error });
    } else if (m.t === 'result') {
      var c = waitCall.get(m.id);
      if (!c) return;
      waitCall.delete(m.id); clearTimeout(c.timer); clearTimeout(c.killTimer);
      if (m.ok) c.resolve(m.value); else c.reject(m.error);
    }
  }
  window.addEventListener('message', onMessage);

  function ensureFrame() {
    if (readyP) return readyP;
    loads = 0;
    var f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    // Not hidden and not off-screen: browsers throttle timers in hidden cross-origin frames to 1 s steps.
    f.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
    frame = f; gen++;
    var myGen = gen;
    readyP = new Promise(function (resolve, rej) {
      f._ready = resolve; f._fail = rej;
      setTimeout(function () { if (gen === myGen && !theMode) destroy('隔离环境没有启动'); }, cfg.startMs);
    });
    readyP.catch(function () { /* reported to the callers */ });
    f.addEventListener('load', function () {
      // The frame's own document loads once. A second load means it navigated itself: remove it.
      if (++loads > 1) { tripped.push(f.src); destroy('隔离环境试图跳转，已关闭'); }
    });
    f.src = cfg.frameUrl;
    document.body.appendChild(f);
    return readyP;
  }

  // The prelude's text is handed to the frame, which counts its lines (K) and prepends it to every build.js.
  function prelude() {
    if (!preludeP) {
      preludeP = fetch(cfg.preludeUrl).then(function (r) {
        if (!r.ok) throw new Error('读取 ' + cfg.preludeUrl + ' 失败（' + r.status + '）');
        return r.text();
      }).catch(function (e) { preludeP = null; throw e; });
    }
    return preludeP;
  }

  function load(key, source) {
    source = String(source);
    if (new Blob([source]).size > MAX_SOURCE) return Promise.resolve(loadFail('size', 'build.js 超过 512 KB'));
    sources.set(key, source); failed.delete(key); loadedIn.delete(key);
    return ensureFrame().then(function () {
      if (theMode !== 'worker') return loadFail('unsupported', UNSUPPORTED);
      return prelude().then(function (text) {
        var f = frame, myGen = gen;
        if (!f) return loadFail('crash', '隔离环境已关闭');
        return new Promise(function (resolve) {
          var old = waitLoad.get(key);
          if (old) old.resolve(loadFail('crash', '被新的加载取代'));
          var w = {
            resolve: function (r) {
              clearTimeout(w.timer);
              if (waitLoad.get(key) === w) waitLoad.delete(key);
              if (gen === myGen && sources.get(key) === source) {
                if (r.ok) loadedIn.set(key, myGen);
                else if (r.error && r.error.kind === 'load') failed.set(key, { gen: myGen, error: r.error });
              }
              resolve(r);
            },
            // The frame has its own load limit; this one only catches a frame that stopped answering.
            timer: setTimeout(function () { if (gen === myGen && waitLoad.get(key) === w) destroy('隔离环境没有响应'); }, cfg.loadMs + 2500)
          };
          waitLoad.set(key, w);
          send(f, { t: 'load', key: key, prelude: text, source: source });
        });
      });
    }, function (err) { return loadFail('crash', err.message); }).catch(function (err) { return loadFail('crash', err.message); });
  }

  function call(key, fn, args, opts) {
    var ms = (opts && opts.ms) || cfg.callMs;
    var json;
    try { json = JSON.stringify(args); } catch (e) { return Promise.reject(reject('size', '参数不是 JSON 数据')); }
    if (json && json.length > MAX_ARGS) return Promise.reject(reject('size', '参数超过 4 MB'));
    return ensureFrame().then(function () {
      if (theMode !== 'worker') return Promise.reject(reject('unsupported', UNSUPPORTED));
      var fl = failed.get(key);
      if (fl && fl.gen === gen) return Promise.reject(reject('crash', fl.error.message, fl.error.line, fl.error.column));
      var ensure = loadedIn.get(key) === gen && frame ? Promise.resolve({ ok: true }) :
        (sources.has(key) ? load(key, sources.get(key)) : Promise.resolve(loadFail('missing', '还没有加载 build.js')));
      return ensure.then(function (r) {
        if (!r.ok) {
          var k = r.error.kind;
          return Promise.reject(reject(k === 'missing' || k === 'unsupported' || k === 'size' ? k : 'crash', r.error.message, r.error.line, r.error.column));
        }
        return new Promise(function (resolve, rejectFn) {
          var id = ++seq, myGen = gen, f = frame;
          // The parent's timers are never throttled; the frame's can be. So the parent decides when time is up
          // and tells the frame to kill the Worker; the frame answers 'timeout'. If it does not answer at all, drop the frame.
          var killTimer = setTimeout(function () {
            if (gen === myGen && waitCall.has(id) && frame === f) send(f, { t: 'kill', id: id, key: key, ms: ms });
          }, ms);
          var timer = setTimeout(function () { if (gen === myGen && waitCall.has(id)) destroy('隔离环境没有响应'); }, ms + 2500);
          waitCall.set(id, { resolve: resolve, reject: rejectFn, timer: timer, killTimer: killTimer });
          send(f, { t: 'call', id: id, key: key, fn: fn, args: args, ms: ms });
        });
      });
    }, function (err) { return Promise.reject(reject('crash', err.message)); });
  }

  function drop(key) {
    sources.delete(key); loadedIn.delete(key); failed.delete(key);
    send(frame, { t: 'drop', key: key });
  }

  // Load-only syntax check with exact line and column; the Worker is dropped again at once.
  function check(source) {
    var key = '@check-' + (++checkN);
    return load(key, source).then(function (r) {
      drop(key);
      if (r.ok) return null;
      var out = { line: r.error.line || 0, column: r.error.column || 0, message: r.error.message };
      if (r.error.kind === 'unsupported') out.unsupported = true;
      return out;
    });
  }

  return {
    config: cfg, load: load, call: call, check: check, drop: drop,
    mode: function () { return theMode; },
    // For the page's own checks only.
    _frame: function () { return frame; }, _tripped: function () { return tripped; }, _destroy: destroy,
    _ready: function () { return ensureFrame(); }
  };
})();
