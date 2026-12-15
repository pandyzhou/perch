// The build box, parent side: runs plugins' build.js in a Worker inside a sandboxed frame. Ported from the old
// global `BuildBox` (static/runners.js, from "the build box, parent side (was buildbox.js)" to the end), step
// for step: the same messages, the same state, the same timers and the same rule that a frame which fails is
// removed and made again. The frame's own side (static/buildbox.html and static/buildbox-prelude.js) is served
// by the panel and unchanged; docs/architecture.md describes the design.
//
//   load(key, source)           -> Promise<LoadResult>: { ok: true, fns } or { ok: false, error }; never rejects
//   call(key, fn, args, {ms})   -> Promise<value>; rejects with a BuildError (kind: user | error | timeout | missing
//                                  | size | crash | unsupported)
//   check(source)               -> Promise<null | { line, column, message[, unsupported] }>  (null = no syntax error)
//   mode()                      -> 'worker' | 'frame' | null   (null until the frame has started)
//   drop(key)                   frees the Worker and forgets the source
// Only 'worker' mode runs code. Without it every load and call fails with kind 'unsupported'.
//
// Safety, all as before: the frame is created with `sandbox="allow-scripts"` only (an opaque origin: no
// allow-same-origin, no popups, no forms, no top navigation), and the panel serves its page with a CSP of its
// own. Plugin code never runs in this window: it is only ever sent to the frame as text, which starts a Worker
// from it. Messages are accepted from the frame's own window only (`ev.source`), and everything that arrives is
// checked as `unknown` first (protocol.ts). The panel's origin is never trusted by the frame's side either: the
// frame sends with target '*' because its origin is opaque, and so does this side.
import {
  callError,
  callErrorFromLoad,
  checkArgs,
  checkResult,
  loadFail,
  parseFromFrame,
  sourceTooBig,
  UNSUPPORTED,
  type BuildError,
  type BuildMode,
  type CheckResult,
  type LoadResult,
  type ToFrame,
} from './protocol';

/** The old `cfg`: addresses of the frame page and the prelude, and the three timeouts in milliseconds. */
export interface BuildBoxConfig {
  frameUrl: string;
  preludeUrl: string;
  /** How long the frame may take to say it is ready. */
  startMs: number;
  /** How long a load may take beyond the frame's own limit (the parent waits `loadMs + 2500`). */
  loadMs: number;
  /** The default limit of a call. */
  callMs: number;
}

/** The old object returned by the IIFE. Members that start with `_` are for the page's own checks only. */
export interface BuildBox {
  config: BuildBoxConfig;
  load(key: string, source: string): Promise<LoadResult>;
  call(key: string, fn: string, args?: unknown, opts?: { ms?: number }): Promise<unknown>;
  check(source: string): Promise<CheckResult>;
  drop(key: string): void;
  mode(): BuildMode | null;
  _frame(): HTMLIFrameElement | null;
  _tripped(): string[];
  _destroy(why: string): void;
  _ready(): Promise<void>;
}

/** The frame in use, with the two ends of the promise of its start (the old expando `_ready` and `_fail`). */
interface Frame {
  el: HTMLIFrameElement;
  ready: () => void;
  fail: (e: Error) => void;
}

interface WaitLoad {
  resolve: (r: LoadResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WaitCall {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
  killTimer: ReturnType<typeof setTimeout>;
}

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A build box with a frame and a state of its own. The page normally uses the one `getBuildBox()` returns. */
export function createBuildBox(): BuildBox {
  const cfg: BuildBoxConfig = { frameUrl: '/buildbox.html', preludeUrl: '/buildbox-prelude.js', startMs: 6000, loadMs: 5000, callMs: 2000 };
  let frame: Frame | null = null;
  let gen = 0;
  let readyP: Promise<void> | null = null;
  let theMode: BuildMode | null = null;
  let loads = 0;
  let preludeP: Promise<string> | null = null;
  const sources = new Map<string, string>(); // key -> source: lets a recreated frame reload what the page had loaded
  const loadedIn = new Map<string, number>(); // key -> gen it is loaded in
  const failed = new Map<string, { gen: number; error: BuildError }>(); // a load that failed in this frame; calls answer at once
  const waitLoad = new Map<string, WaitLoad>();
  const waitCall = new Map<number, WaitCall>();
  let seq = 0;
  let checkN = 0;
  const tripped: string[] = [];

  // A frame that was removed has no contentWindow; its messages are simply lost.
  function send(f: Frame | null, m: ToFrame): void {
    if (f && f.el.contentWindow) f.el.contentWindow.postMessage(m, '*');
  }

  // Remove the frame and fail everything that waited on it. The next load/call makes a new one.
  function destroy(why: string): void {
    const f = frame;
    if (f) {
      try {
        f.el.remove();
      } catch {
        /* gone */
      }
    }
    frame = null;
    readyP = null;
    theMode = null;
    loadedIn.clear();
    failed.clear();
    if (f) f.fail(new Error(why));
    Array.from(waitLoad.values()).forEach((w) => w.resolve(loadFail('crash', why)));
    waitLoad.clear();
    waitCall.forEach((c) => {
      clearTimeout(c.timer);
      clearTimeout(c.killTimer);
      c.reject(callError('crash', why));
    });
    waitCall.clear();
  }

  function onMessage(ev: MessageEvent): void {
    if (!frame || ev.source !== frame.el.contentWindow) return; // only our frame
    const m = parseFromFrame(ev.data);
    if (!m) return;
    if (m.t === 'ready') {
      theMode = m.worker ? 'worker' : 'frame';
      frame.ready();
    } else if (m.t === 'loaded') {
      const w = waitLoad.get(m.key);
      if (w) w.resolve(m.result);
    } else {
      const c = waitCall.get(m.id);
      if (!c) return;
      waitCall.delete(m.id);
      clearTimeout(c.timer);
      clearTimeout(c.killTimer);
      if (m.ok) c.resolve(m.value);
      else c.reject(m.error);
    }
  }
  window.addEventListener('message', onMessage);

  function ensureFrame(): Promise<void> {
    if (readyP) return readyP;
    loads = 0;
    const el = document.createElement('iframe');
    el.setAttribute('sandbox', 'allow-scripts');
    el.setAttribute('referrerpolicy', 'no-referrer');
    el.setAttribute('aria-hidden', 'true');
    el.tabIndex = -1;
    // Not hidden and not off-screen: browsers throttle timers in hidden cross-origin frames to 1 s steps.
    el.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
    gen++;
    const myGen = gen;
    const p = new Promise<void>((resolve, rej) => {
      frame = { el, ready: resolve, fail: rej };
      setTimeout(() => {
        if (gen === myGen && !theMode) destroy('隔离环境没有启动');
      }, cfg.startMs);
    });
    readyP = p;
    p.catch(() => {
      /* reported to the callers */
    });
    el.addEventListener('load', () => {
      // The frame's own document loads once. A second load means it navigated itself: remove it.
      if (++loads > 1) {
        tripped.push(el.src);
        destroy('隔离环境试图跳转，已关闭');
      }
    });
    el.src = cfg.frameUrl;
    document.body.appendChild(el);
    return p;
  }

  // The prelude's text is handed to the frame, which counts its lines (K) and prepends it to every build.js.
  function prelude(): Promise<string> {
    if (!preludeP) {
      preludeP = fetch(cfg.preludeUrl)
        .then((r) => {
          if (!r.ok) throw new Error('读取 ' + cfg.preludeUrl + ' 失败（' + r.status + '）');
          return r.text();
        })
        .catch((e: unknown) => {
          preludeP = null;
          throw e;
        });
    }
    return preludeP;
  }

  async function load(key: string, sourceText: string): Promise<LoadResult> {
    const source = String(sourceText);
    if (sourceTooBig(source)) return loadFail('size', 'build.js 超过 512 KB');
    sources.set(key, source);
    failed.delete(key);
    loadedIn.delete(key);
    try {
      await ensureFrame();
      if (theMode !== 'worker') return loadFail('unsupported', UNSUPPORTED);
      const text = await prelude();
      const f = frame;
      const myGen = gen;
      if (!f) return loadFail('crash', '隔离环境已关闭');
      return await new Promise<LoadResult>((resolve) => {
        const old = waitLoad.get(key);
        if (old) old.resolve(loadFail('crash', '被新的加载取代'));
        const w: WaitLoad = {
          resolve: (r) => {
            clearTimeout(w.timer);
            if (waitLoad.get(key) === w) waitLoad.delete(key);
            if (gen === myGen && sources.get(key) === source) {
              if (r.ok) loadedIn.set(key, myGen);
              else if (r.error.kind === 'load') failed.set(key, { gen: myGen, error: r.error });
            }
            resolve(r);
          },
          // The frame has its own load limit; this one only catches a frame that stopped answering.
          timer: setTimeout(() => {
            if (gen === myGen && waitLoad.get(key) === w) destroy('隔离环境没有响应');
          }, cfg.loadMs + 2500),
        };
        waitLoad.set(key, w);
        send(f, { t: 'load', key, prelude: text, source });
      });
    } catch (err) {
      return loadFail('crash', errMessage(err));
    }
  }

  async function call(key: string, fn: string, args?: unknown, opts?: { ms?: number }): Promise<unknown> {
    const ms = (opts && opts.ms) || cfg.callMs;
    const bad = checkArgs(args);
    if (bad) throw bad;
    try {
      await ensureFrame();
    } catch (err) {
      throw callError('crash', errMessage(err));
    }
    if (theMode !== 'worker') throw callError('unsupported', UNSUPPORTED);
    const fl = failed.get(key);
    if (fl && fl.gen === gen) throw callError('crash', fl.error.message, fl.error.line, fl.error.column);
    const r: LoadResult =
      loadedIn.get(key) === gen && frame
        ? { ok: true, fns: [] }
        : sources.has(key)
          ? await load(key, sources.get(key) as string)
          : loadFail('missing', '还没有加载 build.js');
    if (!r.ok) throw callErrorFromLoad(r.error);
    return new Promise<unknown>((resolve, rejectFn) => {
      const id = ++seq;
      const myGen = gen;
      const f = frame;
      // The parent's timers are never throttled; the frame's can be. So the parent decides when time is up
      // and tells the frame to kill the Worker; the frame answers 'timeout'. If it does not answer at all, drop the frame.
      const killTimer = setTimeout(() => {
        if (gen === myGen && waitCall.has(id) && frame === f) send(f, { t: 'kill', id, key, ms });
      }, ms);
      const timer = setTimeout(() => {
        if (gen === myGen && waitCall.has(id)) destroy('隔离环境没有响应');
      }, ms + 2500);
      waitCall.set(id, { resolve, reject: rejectFn, timer, killTimer });
      send(f, { t: 'call', id, key, fn, args, ms });
    });
  }

  function drop(key: string): void {
    sources.delete(key);
    loadedIn.delete(key);
    failed.delete(key);
    send(frame, { t: 'drop', key });
  }

  // Load-only syntax check with exact line and column; the Worker is dropped again at once.
  async function check(source: string): Promise<CheckResult> {
    const key = '@check-' + ++checkN;
    const r = await load(key, source);
    drop(key);
    return checkResult(r);
  }

  return {
    config: cfg,
    load,
    call,
    check,
    drop,
    mode: () => theMode,
    // For the page's own checks only.
    _frame: () => (frame ? frame.el : null),
    _tripped: () => tripped,
    _destroy: destroy,
    _ready: () => ensureFrame(),
  };
}

let shared: BuildBox | null = null;

/** The build box of the page, made on first use (the old `BuildBox` global was made when the script loaded). */
export function getBuildBox(): BuildBox {
  if (!shared) shared = createBuildBox();
  return shared;
}
