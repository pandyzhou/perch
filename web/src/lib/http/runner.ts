// The http runner of the React front end: the panel code that sends a generated page's requests to its plugin's service on
// the selected machine, through /p/<account>/<session>/<plugin>/, and follows them. Ported from `httpRunner(page)` in
// static/runners.js (`PageRunners.http`), section by section: the same requests in the same order with the same bodies and
// headers, the same job records under the same sessionStorage key, the same timings and the same texts. Nothing is improved
// on purpose. What the old code took from globals now comes from imports and from the page (`HttpPage`): `api` / `apiRaw`
// -> api/client.ts, `toast` -> store/panel.ts, `whenLive` -> store/live.ts, `autoKeepResults()` -> the panel store's settings,
// `BuildBox` -> lib/buildbox (through `setupBuildBox()`), `showLogin()` -> `page.onUnauthorized()`, `pluginById()` ->
// `page.pluginPackage()`. The timers and the clock are the browser's `setTimeout` and `Date.now`, looked up at each call.
import { apiRaw } from '../../api/client';
import { toast } from '../../store/panel';
import { setupBuildBox } from '../buildboxSetup';
import { autoKeep } from './autokeep';
import { FILE_OUTPUTS, NEW_DIR, baseOf, enc, has, isObj, isPending, outPath, prop, sameFile, splitPath, stamp } from './files';
import { JOBS_MAX, afterClear, endJob, followJob, isOpen, jobsKey, parseJobs } from './jobs';
import { libFile } from './liburl';
import { buildMeta } from './meta';
import { PendingFiles } from './pending';
import {
  HTTP_BODY_MAX,
  LOST_TEXT,
  checkRequest,
  fileEntry,
  readFollowing,
  resolvePath as resolveIn,
  retryDelay,
  shapeAnswer,
  type Answer,
} from './request';
import type { FileSize, HttpError, HttpJob, HttpPage, HttpRunner, HttpUrls, JobCtx, ListSources, ListValues, Obj, SubmitJob } from './types';

/** The Error of a bug in the plugin's build.js (or of what it returned): kind 'bug'. */
type Kind = 'bug' | 'user';

export function createHttpRunner(page: HttpPage): HttpRunner {
  const plugin = String(page.plugin || '');
  const JOBS_KEY = jobsKey(plugin);
  const spec = (): Obj => (isObj(page.spec) ? page.spec : {});
  const key = (): string => String((typeof page.machineKey === 'function' && page.machineKey()) || '');
  const ready = (): boolean => typeof page.ready === 'function' && !!page.ready();
  const pluginName = (): string => (typeof page.pluginName === 'function' && page.pluginName()) || plugin;
  const visible = (): boolean => !!(typeof page.visible === 'function' ? page.visible() : page.visible);
  const base = (machine?: string): string => baseOf(machine === undefined ? key() : machine, plugin);
  const bug = (detail: string): HttpError => Object.assign(new Error(`「${pluginName()}」的 build.js 出错：${detail}`), { kind: 'bug' as Kind });
  const fileOutputs = (): Obj[] => (Array.isArray(spec()['outputs']) ? (spec()['outputs'] as unknown[]) : []).filter((o): o is Obj => isObj(o) && FILE_OUTPUTS.includes(String(o['type'])));
  const now = (): number => Date.now();
  let disposed = false;

  /** The login has lapsed: tell the page, and give the Error that rejects the call (`.auth`). */
  function authError(): HttpError {
    page.onUnauthorized();
    return Object.assign(new Error('登录已过期，请重新登录'), { auth: true as const });
  }

  /** Where the service shows a file the panel has not got yet: http.view with {file}, '' without it. */
  function viewUrl(f: unknown): string {
    const http = spec()['http'];
    const view = isObj(http) && typeof http['view'] === 'string' ? http['view'] : '';
    if (!view) return '';
    const file: Obj = typeof f === 'string' ? splitPath(f) : isObj(f) ? f : {};
    const path = file['subfolder'] ? `${String(file['subfolder'])}/${String(file['filename'])}` : String(file['filename'] || '');
    return base() + view.replace('{file}', path.split('/').map(enc).join('/'));
  }

  // jobs() and saveNow() are used by the waiting files before they are defined below
  const pf = PendingFiles(page, {
    plugin,
    key,
    visible,
    jobs: () => jobs(),
    save: () => saveNow(),
    viewUrl,
    kindKey: 'audio',
    unit: '个',
    thing: '文件',
  });
  const { pending, waiting, loadPending, libraryChanged, decide, stageError, libPath, relPath, keptPath } = pf;

  // ---------- requests ----------

  /** A request path of build.js or parse: same origin, under this plugin's base. */
  const resolvePath = (path: unknown, machine?: string): string => resolveIn(base(machine), path, location.origin, bug);

  /** The bytes of a file input's item: the local File, or the 素材库's copy. */
  async function inputBlob(values: unknown, input: string, index: number): Promise<{ blob: Blob; name: string }> {
    const hook = typeof page.fileItem === 'function' ? page.fileItem(input, index) : undefined;
    const list: unknown[] = isObj(values) && Array.isArray(values[input]) ? (values[input] as unknown[]) : [];
    const item = hook !== undefined ? hook : list[index];
    if (item === undefined || item === null) throw bug(`form 里的 {input: '${input}', index: ${index}} 没有这个文件`);
    const file = prop(item, 'file');
    if (file && typeof prop(file, 'arrayBuffer') === 'function') {
      return { blob: file as Blob, name: String(prop(file, 'name') || prop(item, 'name') || 'file') };
    }
    const lib =
      typeof item === 'string'
        ? `uploads/${item}`
        : typeof prop(item, 'lib') === 'string' && prop(item, 'lib')
          ? String(prop(item, 'lib'))
          : typeof prop(item, 'name') === 'string' && prop(item, 'name')
            ? `uploads/${String(prop(item, 'name'))}`
            : '';
    if (!lib) throw bug(`form 里的 {input: '${input}'} 的文件没有名字`);
    const res = await fetch(libFile(lib, isObj(item) ? item['mtime'] : 0), { credentials: 'same-origin' });
    if (res.status === 401) throw authError();
    if (!res.ok) throw new Error(`读取文件失败（HTTP ${res.status}）`);
    return { blob: await res.blob(), name: lib.split('/').pop() as string };
  }

  async function bodyOf(r: { json: unknown; form: unknown }, values: unknown): Promise<{ body: string | FormData | undefined; type: string }> {
    if (r.json !== undefined) {
      let text: string | undefined;
      try {
        text = JSON.stringify(r.json);
      } catch (e) {
        throw bug(`json 不能存成 JSON：${String(prop(e, 'message'))}`);
      }
      if (text === undefined) throw bug('json 不能是空的');
      if (new TextEncoder().encode(text).length > HTTP_BODY_MAX) throw bug('请求内容超过了 50 MB');
      return { body: text, type: 'application/json' };
    }
    if (r.form === undefined) return { body: undefined, type: '' };
    const fd = new FormData();
    let size = 0;
    for (const [name, v] of Object.entries(r.form as Obj)) {
      if (v == null) continue;
      if (isObj(v) && typeof v['input'] === 'string') {
        const { blob, name: fname } = await inputBlob(values, v['input'], Number(v['index']) || 0);
        size += blob.size;
        fd.append(name, blob, fname);
      } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        size += String(v).length;
        fd.append(name, String(v));
      } else {
        throw bug(`form 里的「${name}」要是文字、数字、布尔值或 {input, index}`);
      }
      if (size > HTTP_BODY_MAX) throw bug('请求内容超过了 50 MB');
    }
    return { body: fd, type: '' };
  }

  /** One request to the service; resolves {status, headers, json | text}. A network failure has .network, the proxy's 503 JSON .proxy. */
  async function exec(machine: string, req: unknown, values?: unknown): Promise<Answer> {
    const r = checkRequest(req, (p) => resolvePath(p, machine), bug);
    const { body, type } = await bodyOf(r, values);
    const opt: RequestInit & { headers: Record<string, string> } = { method: r.method, headers: { ...r.headers }, credentials: 'same-origin' };
    if (type) opt.headers['Content-Type'] = type;
    if (body !== undefined) opt.body = body;
    let res: Response;
    try {
      res = await fetch(r.path, opt);
    } catch {
      throw Object.assign(new Error('连不上面板或机器上的服务'), { network: true as const });
    }
    // a lapsed login: 401, or (a GET) the panel sends the browser back to its own page
    if (res.status === 401 || (res.redirected && new URL(res.url, location.href).pathname === '/')) throw authError();
    let text: string;
    try {
      text = await res.text();
    } catch {
      throw Object.assign(new Error('读服务的回复时断开了'), { network: true as const });
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const out = shapeAnswer(res.status, headers, text);
    if (res.status === 503 && isObj(out.json) && typeof out.json['error'] === 'string') {
      throw Object.assign(new Error(out.json['error']), { proxy: true as const });
    }
    return out;
  }

  // ---------- build.js's parse, in the build box ----------

  const loader: { promise: Promise<boolean> | null; key: string } = { promise: null, key: '' };
  const buildKey = (): string => `${plugin}@${(typeof page.pluginPackage === 'function' && page.pluginPackage()) || ''}`;

  /** The page has loaded build.js already; after a reload (or when another part dropped it) it is loaded here. */
  function loadBuild(k: string): Promise<boolean> {
    if (loader.promise && loader.key === k) return loader.promise;
    const name = pluginName();
    const p = (async (): Promise<boolean> => {
      let source: string;
      try {
        const r = await apiRaw('GET', `/api/plugins/${enc(plugin)}/file?path=${enc(String(spec()['build']))}`, { text: true });
        if (!r.ok) throw new Error(String(prop(r.data, 'error') || `HTTP ${r.status}`));
        source = String(r.data == null ? '' : r.data);
      } catch (e) {
        throw new Error(`读不到「${name}」的 build.js（${String(spec()['build'])}）：${String(prop(e, 'message'))}`, { cause: e });
      }
      const res = await setupBuildBox().load(k, source);
      if (res && res.ok) return true;
      const e: { line?: number; message: string } = (res && !res.ok && res.error) || { message: '加载失败' };
      throw new Error(e.line ? `「${name}」的 build.js 第 ${e.line} 行有错误：${e.message}` : `「${name}」的 build.js 有错误：${e.message}`);
    })();
    loader.key = k;
    loader.promise = p;
    const clear = (): void => {
      if (loader.promise === p) {
        loader.promise = null;
        loader.key = '';
      }
    };
    p.then(clear, clear);
    return p;
  }

  const noParse = (): HttpError =>
    Object.assign(new Error(`「${pluginName()}」的 build.js 没有 parse()：runner: http 要用它读服务的回复`), { kind: 'bug' as Kind });

  /** parse(response, ctx) → its result. A user error (cg.error) has kind 'user'; anything else is kind 'bug'. */
  async function runParse(rec: HttpJob, response: Answer, poll: unknown): Promise<unknown> {
    const mem = fullCtx.get(rec.id);
    const ctx = {
      plugin,
      page: spec(),
      machine: null,
      lists: listsNow(),
      settings: {},
      dry: false,
      ...(mem || {}),
      job: (rec.ctx as JobCtx | undefined) || { index: 0, count: 1, stamp: '', prefix: '' },
      poll: poll || null,
      elapsed_ms: Math.max(0, now() - rec.at),
    };
    const k = buildKey();
    const call = (): Promise<unknown> => setupBuildBox().call(k, 'parse', [response, ctx]);
    try {
      try {
        return await call();
      } catch (e) {
        if (!(e && prop(e, 'kind') === 'missing') || String(prop(e, 'message')).startsWith('没有这个函数')) throw e;
        await loadBuild(k);
        return await call();
      }
    } catch (e) {
      const m = prop(e, 'message');
      if (e && prop(e, 'kind') === 'user') throw Object.assign(new Error(m === undefined ? undefined : String(m)), { kind: 'user' as Kind });
      if (e && prop(e, 'kind') === 'missing' && String(m).startsWith('没有这个函数')) throw noParse();
      if (e instanceof Error && (e as HttpError).kind) throw e;
      if (e instanceof Error) throw Object.assign(e, { kind: 'bug' as Kind });
      const line = prop(e, 'line');
      const text = e && prop(e, 'kind') === 'unsupported' ? String(m) : `「${pluginName()}」的 build.js 出错${line ? `（第 ${String(line)} 行）` : ''}：${String(m || e)}`;
      throw Object.assign(new Error(text), { kind: 'bug' as Kind });
    }
  }

  // ---------- lists {get, pick} ----------

  interface ListCache {
    machine: string;
    sig: string;
    at: number;
    stale: boolean;
    values: ListValues | null;
    loading: { machine: string; sig: string; promise: Promise<ListValues> } | null;
  }
  const cache: ListCache = { machine: '', sig: '', at: 0, stale: false, values: null, loading: null };
  const sourcesOf = (sources?: ListSources): ListSources => {
    const s = sources === undefined ? spec()['lists'] : sources;
    return isObj(s) ? s : {};
  };
  const isSetting = (s: unknown): s is Obj => isObj(s) && typeof s['setting'] === 'string' && !!s['setting'];
  const isGet = (s: unknown): s is Obj => isObj(s) && typeof s['get'] === 'string' && !!s['get'];
  function settingList(s: Obj): string[] {
    const v = typeof page.setting === 'function' ? page.setting(String(s['setting'])) : undefined;
    if (!Array.isArray(v)) return [];
    return (v as unknown[])
      .filter((x): x is Obj => isObj(x) && typeof x['filename'] === 'string' && !!x['filename'] && (!s['folder'] || x['folder'] === s['folder']))
      .map((x) => x['filename'] as string);
  }

  /** An array of strings, an array of objects (obj[pick]), or an object holding one under data or items. */
  function pickList(data: unknown, pick: unknown): readonly string[] | null {
    let arr: unknown = data;
    if (isObj(data)) arr = Array.isArray(data['data']) ? data['data'] : Array.isArray(data['items']) ? data['items'] : null;
    if (!Array.isArray(arr)) return null;
    const out: string[] = [];
    (arr as unknown[]).forEach((x) => {
      if (typeof x === 'string') out.push(x);
      else if (isObj(x) && pick && typeof x[String(pick)] === 'string') out.push(x[String(pick)] as string);
    });
    return Object.freeze(out);
  }

  async function readList(machine: string, s: Obj): Promise<readonly string[] | null> {
    try {
      const res = await exec(machine, { method: 'GET', path: s['get'] });
      return res.status >= 200 && res.status < 300 && res.json !== undefined ? pickList(res.json, s['pick']) : null;
    } catch (e) {
      if (e && prop(e, 'auth')) throw e;
      return null;
    }
  }

  function lists(sources?: ListSources, opts?: { maxAge?: number }): Promise<ListValues> {
    const src = sourcesOf(sources);
    const maxAge = opts && Number.isFinite(opts.maxAge) ? (opts.maxAge as number) : 0;
    const machine = key();
    const sig = JSON.stringify(src);
    const settle = (values: ListValues | null): ListValues => {
      const out: ListValues = {};
      Object.keys(src).forEach((n) => {
        const s = src[n];
        if (isSetting(s)) out[n] = settingList(s);
        else if (isGet(s)) out[n] = values && has(values, n) ? (values[n] as readonly string[] | null) : null;
      });
      return out;
    };
    const want = Object.entries(src).filter(([, s]) => isGet(s)) as [string, Obj][];
    if (!want.length) return Promise.resolve(settle({}));
    if (cache.values && cache.machine === machine && cache.sig === sig && !cache.stale && now() - cache.at < maxAge) {
      return Promise.resolve(settle(cache.values));
    }
    if (cache.loading && cache.loading.machine === machine && cache.loading.sig === sig) return cache.loading.promise.then(settle);
    const promise: Promise<ListValues> = (async (): Promise<ListValues> => {
      const values: ListValues = {};
      if (machine) {
        await Promise.all(
          want.map(async ([n, s]) => {
            values[n] = await readList(machine, s);
          }),
        );
      } else {
        want.forEach(([n]) => {
          values[n] = null;
        });
      }
      // lists of a machine that is not selected any more are not kept
      if (key() === machine) Object.assign(cache, { machine, sig, at: now(), stale: false, values });
      return values;
    })().finally(() => {
      if (cache.loading && cache.loading.promise === promise) cache.loading = null;
    });
    cache.loading = { machine, sig, promise };
    return promise.then(settle);
  }

  function list(name: string): readonly string[] | null {
    const s = sourcesOf()[name];
    if (isSetting(s)) return settingList(s);
    if (!isGet(s) || !cache.values || cache.machine !== key() || !has(cache.values, name)) return null;
    return cache.values[name] as readonly string[] | null;
  }

  function listsNow(): ListValues {
    const out: ListValues = {};
    Object.keys(sourcesOf()).forEach((n) => {
      out[n] = list(n);
    });
    return out;
  }

  const staleLists = (): void => {
    cache.stale = true;
  };
  const watchLog = (): false => false;

  // ---------- this tab's jobs ----------

  let jobList: HttpJob[] | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const fullCtx = new Map<string, Obj>(); // job id -> the build ctx the page gave (not kept over a reload)

  function jobs(): HttpJob[] {
    if (!jobList) {
      let text: string | null;
      try {
        text = sessionStorage.getItem(JOBS_KEY);
      } catch {
        text = null;
      }
      jobList = parseJobs(text);
    }
    return jobList;
  }

  function saveNow(): void {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    const l = jobs();
    if (l.length > JOBS_MAX) l.length = JOBS_MAX;
    try {
      sessionStorage.setItem(JOBS_KEY, JSON.stringify(l));
    } catch {
      /* for this visit only */
    }
  }
  const saveSoon = (): void => {
    if (!saveTimer) saveTimer = setTimeout(saveNow, 1500);
  };
  const flush = (): void => {
    if (jobList) saveNow();
  };
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
  }

  const machineJobs = (): HttpJob[] => jobs().filter((j) => j.machine === key());
  const openJobs = (): HttpJob[] => machineJobs().filter(isOpen);

  function removeJob(job: HttpJob): void {
    const l = jobs();
    const i = l.indexOf(job);
    if (i < 0) return;
    stopPoll(job);
    l.splice(i, 1);
    fullCtx.delete(job.id);
    saveNow();
    page.jobChanged(null, true);
  }

  function clearJobs(): void {
    const l = jobs();
    const keep = afterClear(l, key());
    l.splice(0, l.length, ...keep);
    saveNow();
    page.jobChanged(null, true);
  }

  function jobCtx(mode: string, index?: number, count?: number): JobCtx {
    const s = stamp();
    const outs = fileOutputs();
    const pend = !autoKeep() && (!outs.length || outs.some((o) => o['pending'] !== false));
    return { index: index || 0, count: count || 1, stamp: s, prefix: `${pend ? NEW_DIR : 'gen'}/${mode}_${s}` };
  }

  // ---------- following a job ----------

  interface PollEntry {
    timer: ReturnType<typeof setTimeout> | null;
    busy: boolean;
    fails: number;
  }
  const polls = new Map<string, PollEntry>(); // job id -> {timer, busy, fails}
  let lastQueue: number | null = null;

  function stopPoll(job: HttpJob): void {
    const p = polls.get(job.id);
    if (p && p.timer !== null) clearTimeout(p.timer);
    polls.delete(job.id);
  }

  function schedule(job: HttpJob, ms: number): void {
    if (disposed) return;
    const old = polls.get(job.id);
    if (old && old.timer !== null) clearTimeout(old.timer);
    const entry: PollEntry = { timer: null, busy: false, fails: old ? old.fails : 0 };
    entry.timer = setTimeout(() => void pollNow(job), ms);
    polls.set(job.id, entry);
  }

  function reportQueue(n: unknown): void {
    const v = Number.isFinite(n) ? (n as number) : null;
    if (v === lastQueue) return;
    lastQueue = v;
    page.queue(v);
  }

  function end(job: HttpJob, status: HttpJob['status'], error?: string): void {
    stopPoll(job);
    endJob(job, status, error, now());
    fullCtx.delete(job.id);
    if (!jobs().some((j) => isOpen(j) && j.machine === job.machine)) reportQueue(null);
  }

  function showResult(job: HttpJob): void {
    if (job.machine !== key() || typeof page.select !== 'function') return;
    if (typeof page.selected === 'function' && page.selected()) return;
    const f = job.files.find((x) => isPending(x) && !x.verdict);
    if (f) page.select(outPath(f));
  }

  function finished(job: HttpJob): void {
    saveNow();
    showResult(job);
    if (typeof page.jobFinished === 'function') page.jobFinished(job);
    page.jobChanged(job, true);
  }

  /** Takes one result of parse. Throws a kind 'bug' Error for a result that is not one. */
  function apply(job: HttpJob, r: unknown): void {
    if (!isObj(r)) throw bug('parse() 没有返回结果');
    if (r['done'] === true) {
      if (typeof r['error'] === 'string' && r['error']) {
        end(job, 'error', r['error']);
      } else if (r['cancelled']) {
        end(job, 'cancelled');
      } else {
        (Array.isArray(r['files']) ? (r['files'] as unknown[]) : []).forEach((f) => {
          const entry = fileEntry(f, bug);
          if (!job.files.some(sameFile(entry))) job.files.push(entry);
        });
        if (isObj(r['texts'])) {
          Object.entries(r['texts']).forEach(([id, v]) => {
            if (v != null) job.texts[id] = String(v);
          });
        }
        end(job, 'done');
        pending.dirty = true; // the files are on their way to the panel
        finished(job);
        return;
      }
      saveNow();
      page.jobChanged(job, true);
      return;
    }
    if (r['done'] !== false) throw bug('parse() 要返回 {done: true, …} 或 {done: false, poll: …}');
    const f = readFollowing(r, (p) => resolvePath(p, job.machine), bug);
    const changed = followJob(job, f, r, now());
    reportQueue(f.queue);
    schedule(job, f.poll.after_ms as number);
    saveSoon();
    page.jobChanged(job, changed);
  }

  /** What happened to a job's answer: a bug of build.js is the job's error too (the first answer throws it instead). */
  function failWith(job: HttpJob, e: unknown): void {
    const m = prop(e, 'message');
    end(job, 'error', e && m ? String(m) : '出错了');
    saveNow();
    page.jobChanged(job, true);
  }

  async function pollNow(job: HttpJob): Promise<void> {
    const entry = polls.get(job.id);
    if (disposed || !entry || entry.busy || !isOpen(job) || !job.poll) return;
    entry.busy = true;
    try {
      let res: Answer;
      try {
        res = await exec(job.machine, job.poll);
      } catch (e) {
        if (polls.get(job.id) !== entry) return;
        if (e && prop(e, 'auth')) {
          polls.delete(job.id);
          return;
        }
        if (e && (prop(e, 'network') || prop(e, 'proxy'))) {
          entry.fails += 1;
          entry.busy = false;
          // while the selected machine's service is not ready, connect() starts the polling again
          if (job.machine === key() && !ready()) {
            polls.delete(job.id);
            return;
          }
          schedule(job, retryDelay(entry.fails));
          return;
        }
        failWith(job, e);
        return;
      }
      if (polls.get(job.id) !== entry) return; // cancelled or removed meanwhile
      entry.fails = 0;
      if (res.status === 404) {
        end(job, 'lost', LOST_TEXT);
        saveNow();
        page.jobChanged(job, true);
        return;
      }
      try {
        apply(job, await runParse(job, res, { ...job.poll }));
      } catch (e) {
        if (polls.get(job.id) === entry || isOpen(job)) failWith(job, e);
      }
    } finally {
      entry.busy = false;
    }
  }

  async function submit(built: unknown, job?: unknown): Promise<{ id: string; number: null; job: HttpJob }> {
    const j: SubmitJob = isObj(job) ? job : {};
    const machine = key();
    if (!machine) throw new Error(`先在上面选一台运行「${pluginName()}」的机器`);
    const b: Obj = isObj(built) ? built : {};
    if (!isObj(built) || !isObj(b['request'])) throw bug('build() 没有返回 request');
    const meta = buildMeta(spec(), plugin, b['meta'], j, bug);
    const rec: HttpJob = {
      id: `h_${stamp()}`,
      machine,
      mode: typeof j.mode === 'string' ? j.mode : (meta['mode'] as string | undefined),
      number: null,
      at: now(),
      status: 'queued',
      meta,
      labels: {},
      outputs: {},
      files: [],
      texts: {},
      ctx: { index: j.index || 0, count: j.count || 1, stamp: j.stamp || '', prefix: j.prefix || '' },
    };
    if (isObj(j.ctx)) fullCtx.set(rec.id, { ...j.ctx, job: rec.ctx });
    let res: Answer;
    try {
      res = await exec(machine, b['request'], j.values);
    } catch (e) {
      fullCtx.delete(rec.id);
      throw e;
    }
    // the first answer: a bug of build.js refuses the submit; anything the service said becomes the job
    let r: unknown = null;
    let failure: Error | null = null;
    try {
      r = await runParse(rec, res, null);
    } catch (e) {
      if (e && prop(e, 'kind') === 'user') failure = e as Error;
      else {
        fullCtx.delete(rec.id);
        throw e;
      }
    }
    const l = jobs();
    l.unshift(rec);
    if (l.length > JOBS_MAX) l.length = JOBS_MAX;
    if (typeof page.select === 'function') page.select(null); // the stage follows the new job
    try {
      if (failure) end(rec, 'error', failure.message);
      else apply(rec, r);
    } catch (e) {
      failWith(rec, e);
    }
    saveNow();
    page.jobChanged(rec, true);
    return { id: rec.id, number: null, job: rec };
  }

  async function cancel(job: HttpJob): Promise<void> {
    if (!isOpen(job)) return;
    if (!job.cancel) {
      end(job, 'cancelled');
      saveNow();
      page.jobChanged(job, true);
      toast('这个插件不支持取消：任务会在机器上做完');
      return;
    }
    const res = await exec(job.machine, job.cancel);
    if (res.status >= 400) throw new Error(`取消没有成功（HTTP ${res.status}）`);
    // the next poll reports the end
    schedule(job, 300);
    saveNow();
    page.jobChanged(job, true);
  }

  async function recover(given?: HttpJob[]): Promise<void> {
    const machine = key();
    if (!machine) return;
    const open = (Array.isArray(given) ? given : jobs()).filter((j) => j.machine === machine && isOpen(j));
    await Promise.all(
      open.map((j) => {
        if (!j.poll) {
          end(j, 'lost', LOST_TEXT);
          return null;
        }
        const e = polls.get(j.id);
        if (e && e.busy) return null;
        stopPoll(j);
        polls.set(j.id, { timer: null, busy: false, fails: 0 });
        return pollNow(j);
      }),
    );
    saveNow();
    if (key() === machine) page.jobChanged(null, true);
  }

  function connect(): void {
    if (!key() || !ready()) return;
    if (openJobs().some((j) => !polls.has(j.id))) recover().catch(() => {});
  }

  function close(): void {
    jobs().forEach((j) => {
      if (isOpen(j)) stopPoll(j);
    });
    if (lastQueue !== null) reportQueue(null);
  }

  // ---------- files ----------

  async function prepareFile(item: unknown): Promise<string> {
    if (typeof item === 'string' && item) return item;
    if (!isObj(item)) throw new Error('没有要上传的文件');
    const lib = typeof item['lib'] === 'string' && item['lib'] ? item['lib'] : '';
    if (lib.startsWith('uploads/')) return lib.slice('uploads/'.length);
    if (typeof item['name'] === 'string' && item['name']) return item['name'];
    throw new Error('这个文件还没有传到素材库，先上传再用');
  }

  const url: HttpUrls = {
    libFile: pf.url.libFile,
    libThumb: pf.url.libThumb,
    libView: pf.url.libView,
    inputThumb: pf.url.inputThumb,
    inputView: (name) => libFile(`uploads/${name}`, 0),
    fileView: (f) => viewUrl(f),
    keptThumb: pf.url.keptThumb,
    keptFile: pf.url.keptFile,
    keptView: pf.url.keptView,
  };
  const fileUrl = (file: unknown, size?: FileSize): string => (typeof file === 'string' ? viewUrl(file) : pf.fileUrl(file, size));

  function dispose(): void {
    disposed = true;
    close();
    polls.forEach((p) => {
      if (p.timer !== null) clearTimeout(p.timer);
    });
    polls.clear();
    pf.dispose();
    flush();
    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
    }
  }

  return {
    kind: 'http',
    lists,
    connect,
    close,
    prepareFile,
    submit,
    cancel,
    recover,
    fileUrl,
    list,
    listsNow,
    staleLists,
    watchLog,
    get jobs() {
      return jobs();
    },
    machineJobs,
    jobCtx,
    removeJob,
    clearJobs,
    saveJobs: saveNow,
    pending,
    waiting,
    loadPending,
    libraryChanged,
    decide,
    stageError,
    waitingLoaded: pf.waitingLoaded,
    isDecided: pf.isDecided,
    url,
    base,
    outPath,
    libPath,
    relPath,
    keptPath,
    isPending,
    dispose,
  };
}
