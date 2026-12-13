(function () {
  'use strict';
  // Runs first in the Worker; build.js follows in the same script (see buildbox.html).
  // Its text is the single source: the parent fetches this file and hands it to the frame, which counts its lines (K).
  // Keep private references before anything is removed.
  var g = self;
  var post = g.postMessage.bind(g);
  var addL = g.addEventListener.bind(g);
  var stringify = JSON.stringify;
  var parse = JSON.parse;
  var setT = g.setTimeout.bind(g);
  var MAX_RESULT = 5 * 1024 * 1024;
  var hasOwn = Object.prototype.hasOwnProperty;
  var getProto = Object.getPrototypeOf;
  var defProp = Object.defineProperty;
  var isArray = Array.isArray;
  var fnToString = Function.prototype.call.bind(Function.prototype.toString);
  // Only functions build.js declared can be called by name, not natives such as close or setTimeout.
  // (A snapshot of global names would not do: top-level declarations of build.js exist before the prelude runs.)
  function isNative(f) { try { return /\{\s*\[native code\]\s*\}\s*$/.test(fnToString(f)); } catch (e) { return true; } }

  // Defence in depth behind the CSP: remove the network and side-channel globals.
  var gone = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts', 'Worker', 'SharedWorker',
    'BroadcastChannel', 'indexedDB', 'caches', 'Request', 'Response', 'Headers', 'XMLHttpRequestUpload', 'XMLHttpRequestEventTarget',
    'RTCPeerConnection', 'navigator', 'MessageChannel', 'FileReaderSync', 'WebAssembly'];
  gone.forEach(function (n) {
    var o = g;
    while (o) {
      try {
        if (hasOwn.call(o, n)) {
          delete o[n];
          if (hasOwn.call(o, n)) defProp(o, n, { value: undefined, writable: false, configurable: false });
        }
      } catch (e) { /* not removable here */ }
      o = getProto(o);
    }
  });

  // Every build.js:L:C in a stack; the parent picks the first one past the prelude and subtracts K.
  function frames(err) {
    var out = [], s = '';
    try { s = String(err && err.stack || ''); } catch (e) { /* hostile stack */ }
    var re = /build\.js:(\d+):(\d+)/g, m;
    while ((m = re.exec(s))) out.push({ line: +m[1], column: +m[2] });
    return out;
  }
  function failText(id, kind, message) {
    post({ t: 'result', id: id, ok: false, error: { kind: kind, message: message, frames: [] } });
  }
  function fail(id, err) {
    var msg;
    try { msg = (err && err.name ? err.name + ': ' : '') + (err && err.message !== undefined ? err.message : String(err)); } catch (e) { msg = 'error'; }
    var stack = '';
    try { stack = String(err && err.stack || ''); } catch (e) { /* hostile stack */ }
    post({ t: 'result', id: id, ok: false, error: { kind: 'error', message: msg, frames: frames(err), stack: stack } });
  }

  // The option list of an input, as the page spec writes it: strings or {value, label}.
  function findInput(ctx, id) {
    var ins = ctx && ctx.page && ctx.page.inputs;
    if (isArray(ins)) { for (var i = 0; i < ins.length; i++) if (ins[i] && ins[i].id === id) return ins[i]; }
    else if (ins && typeof ins === 'object' && ins[id]) return ins[id];
    return null;
  }

  var cg = {
    error: function (message, input) {
      var e = new Error(message);
      e.cgUser = true; e.cgInput = input;
      return e;
    },
    clamp: function (v, lo, hi, d) {
      v = Number(v);
      if (!isFinite(v)) return d;
      return Math.min(hi, Math.max(lo, v));
    },
    // True only when the list is known (an array) and lacks the file; null/undefined = unknown.
    missing: function (list, file) {
      return isArray(list) && list.indexOf(file) < 0;
    },
    label: function (ctx, inputId, value) {
      var inp = findInput(ctx, inputId), key = String(value);
      if (inp) {
        var n = inp.names && inp.names[key];
        if (n !== undefined) return String(isArray(n) ? n[0] : n);
        if (isArray(inp.options)) {
          for (var i = 0; i < inp.options.length; i++) {
            var o = inp.options[i];
            if (o && typeof o === 'object' && String(o.value) === key) return String(o.label !== undefined ? o.label : o.value);
          }
        }
      }
      return key;
    },
    basename: function (p) { return String(p).split(/[\\/]/).pop(); },
    graph: function () {
      var prompt = {}, n = 0;
      return {
        prompt: prompt,
        add: function (type, inputs) { var id = String(++n); prompt[id] = { class_type: type, inputs: inputs || {} }; return id; },
        out: function (id, slot) { return [id, slot || 0]; }
      };
    }
  };
  defProp(g, 'cg', { value: cg, writable: false, configurable: false });

  addL('message', function (e) {
    var m = e.data;
    if (!m || m.t !== 'call') return;
    var id = m.id, name = String(m.fn);
    var f = /^[A-Za-z_$][\w$]*$/.test(name) ? g[name] : undefined;
    if (typeof f !== 'function' || isNative(f)) { failText(id, 'missing', '没有这个函数：' + name); return; }
    var v, s;
    try { v = f.apply(null, m.args || []); } catch (err) {
      if (err && err.cgUser) post({ t: 'result', id: id, ok: false, error: { kind: 'user', message: String(err.message), input: err.cgInput, frames: [] } });
      else fail(id, err);
      return;
    }
    try { s = stringify(v); } catch (err) { failText(id, 'size', '结果不是 JSON 数据：' + err.message); return; }
    if (s === undefined) { failText(id, 'size', '结果不是 JSON 数据'); return; }
    if (s.length > MAX_RESULT) { failText(id, 'size', '结果太大（' + s.length + ' 字节，上限 5 MB）'); return; }
    post({ t: 'result', id: id, ok: true, value: parse(s) });
  });

  // build.js has run to the end of its top level by the time this fires.
  setT(function () {
    var fns = [];
    ['build', 'validate', 'fromParams', 'describe', 'parse', 'expand'].forEach(function (n) { if (typeof g[n] === 'function') fns.push(n); });
    post({ t: 'loaded', fns: fns });
  }, 0);
})();
