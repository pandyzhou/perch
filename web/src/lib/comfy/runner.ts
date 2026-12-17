// The comfyui runner of the React front end: the panel code that sends a generated page's requests to ComfyUI on the selected
// machine, through /p/<account>/<session>/<plugin>/, and follows them. Ported from `comfyui(page)` in static/runners.js
// (`PageRunners.comfyui`), with the same job records under the same sessionStorage keys (`cg-page:<plugin>:jobs`,
// `cg-page-client`). Shared instances scope their client and output names to the plugin. What the old code took from
// globals now comes from imports and from the page (`ComfyPage`): `api` ->
// api/client.ts (inside the waiting files), `toast` -> store/panel.ts, `whenLive` -> store/live.ts, `autoKeepResults()` -> the
// panel store's settings, `showLogin()` -> `page.onUnauthorized()`. The timers and the clock are the browser's `setTimeout` and
// `Date.now`, looked up at each call. The waiting files, the job storage helpers, the meta and the addresses are the http runner's
// (lib/http): both runners share them.
import { FILE_OUTPUTS, KINDS, NEW_DIR, baseOf, enc, extOfName, has, isObj, isPending, num, outPath, splitPath, stamp } from '../http/files';
import { autoKeep } from '../http/autokeep';
import { JOBS_MAX, isOpen, jobsKey, parseJobs } from '../http/jobs';
import { libFile } from '../http/liburl';
import { buildMeta } from '../http/meta';
import { PendingFiles } from '../http/pending';
import { clientId } from './clientid';
import { comfyError } from './errors';
import { EARLY_IDS, EARLY_MSGS, applyMessage, previewOf, promptIdOf, queueRemaining } from './messages';
import { folderList, isSetting, machineSource, nodeChoices, nodeInfo, settingFiles, sourcesOf as sourcesIn, type NodeInfo } from './objectinfo';
import { endingOf, historyEntry, outputsOf, take as takeOutput, textState } from './outputs';
import { interrupted } from './recovery';
import { contentName, typeOfFetched } from './upload';
import { checkBuilt } from './workflow';
import type { ComfyError, ComfyJob, ComfyPage, ComfyRunner, ComfyUrls, FileSize, JobCtx, ListSources, ListValues, Obj, Submitted } from './types';

type Kind = 'bug' | 'user';

/** The reconnecting of the socket: 1 s, doubling up to 30 s. */
const RECONNECT_FIRST = 1000;
const RECONNECT_MAX = 30000;
/** Progress comes many times a second: saved at most every 1.5 s (a reload saves at once, see flush). */
const SAVE_EVERY_MS = 1500;
/** The wait between two looks at the history of a text-only workflow. */
const TEXT_POLL_MS = 800;

export function createComfyRunner(page: ComfyPage): ComfyRunner {
  const plugin = String(page.plugin || '');
  // Shared servers key their sockets by client_id. Keep the old id on dedicated servers, including
  // jobs still in flight there. ':' separates plugin ids from one another and from the text client.
  const client = (): string => page.sharedComfy?.() ? `${clientId()}:${plugin}:page` : clientId();
  const JOBS_KEY = jobsKey(plugin);
  const spec = (): Obj => (isObj(page.spec) ? page.spec : {});
  const key = (): string => String((typeof page.machineKey === 'function' && page.machineKey()) || '');
  const ready = (): boolean => typeof page.ready === 'function' && !!page.ready();
  const visible = (): boolean => !!(typeof page.visible === 'function' ? page.visible() : page.visible);
  const pluginName = (): string => (typeof page.pluginName === 'function' && page.pluginName()) || plugin;
  const base = (machine?: string): string => baseOf(machine === undefined ? key() : machine, plugin);
  const bug = (detail: string): ComfyError => Object.assign(new Error(`「${pluginName()}」的 build.js 出错：${detail}`), { kind: 'bug' as Kind });
  const now = (): number => Date.now();
  // the waiting files, the verdicts and the addresses of stored files are shared with the http runner
  const pf = PendingFiles(page, {
    plugin,
    key,
    visible,
    jobs: () => jobs(),
    save: () => saveNow(),
    viewUrl: (f) => viewUrl(f),
    kindKey: 'images',
    unit: '张',
    thing: '图片',
  });
  const { pending, waiting, loadPending, libraryChanged, decide, stageError, libPath, relPath, keptPath } = pf;
  const fileOutputs = (): Obj[] => (Array.isArray(spec()['outputs']) ? (spec()['outputs'] as unknown[]) : []).filter((o): o is Obj => isObj(o) && FILE_OUTPUTS.includes(String(o['type'])));

  /** The login has lapsed: tell the page and throw (the old `loginExpired()`). */
  function loginExpired(): never {
    page.onUnauthorized();
    throw new Error('登录已过期，请重新登录');
  }

  // ---------- requests to the service ----------

  /** A request to the service on a machine (the selected one by default), through the panel. */
  async function send(method: string, path: string, body?: unknown, machine?: string): Promise<Response> {
    const opt: RequestInit & { headers: Record<string, string> } = { method, headers: {}, credentials: 'same-origin' };
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      opt.body = body;
    } else if (body !== undefined) {
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    const res = await fetch(`${base(machine)}/api${path}`, opt);
    // a lapsed login: 401, or (a GET) the panel sends the browser back to its own page
    if (res.status === 401 || (res.redirected && new URL(res.url, location.href).pathname === '/')) loginExpired();
    return res;
  }

  /** The same, for the answer's JSON; a refusal throws its text. */
  async function call(method: string, path: string, body?: unknown, machine?: string): Promise<unknown> {
    const res = await send(method, path, body, machine);
    const text = await res.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) throw new Error(comfyError(data, res.status));
    return data;
  }

  // ---------- lists read from the machine ----------

  interface ListCache {
    machine: string;
    sig: string;
    at: number;
    stale: boolean;
    values: ListValues | null;
    loading: { machine: string; sig: string; promise: Promise<ListValues> } | null;
    logMachine: string;
    logTs: number;
  }
  const cache: ListCache = { machine: '', sig: '', at: 0, stale: false, values: null, loading: null, logMachine: '', logTs: 0 };
  const sourcesOf = (sources?: ListSources): ListSources => sourcesIn(spec(), sources);
  const settingList = (s: Obj): string[] => settingFiles(typeof page.setting === 'function' ? page.setting(String(s['setting'])) : undefined, s);

  async function readLists(machine: string, want: [string, unknown][]): Promise<ListValues> {
    if (!machine) throw new Error('读不到机器上的模型列表');
    const folders = new Map<string, readonly string[] | null>();
    const nodes = new Map<string, NodeInfo>();
    want.forEach(([, s]) => {
      const m = machineSource(s);
      if (!m) return;
      if (m.folder !== undefined) folders.set(m.folder, null);
      else nodes.set(m.node, null);
    });
    const get = (path: string): Promise<unknown> => call('GET', path, undefined, machine).catch(() => undefined);
    await Promise.all([
      ...Array.from(folders.keys(), async (f) => {
        const r = await get(`/models/${enc(f)}`);
        // shared by every reader of the lists: frozen, so a change in place fails instead of spoiling the cache
        folders.set(f, folderList(r));
      }),
      ...Array.from(nodes.keys(), async (n) => {
        const r = await get(`/object_info/${enc(n)}`);
        // an answer without the node: that ComfyUI has no such node, so none of its choices exist (known, empty)
        nodes.set(n, nodeInfo(r, n));
      }),
    ]);
    const values: ListValues = {};
    want.forEach(([name, s]) => {
      const m = machineSource(s);
      if (!m) return;
      if (m.folder !== undefined) {
        values[name] = folders.get(m.folder) ?? null;
        return;
      }
      values[name] = nodeChoices(nodes.get(m.node) ?? null, m.input);
    });
    if (want.every(([name]) => values[name] === null)) throw new Error('读不到机器上的模型列表');
    return values;
  }

  function lists(sources?: ListSources, opts?: { maxAge?: number }): Promise<ListValues> {
    const src = sourcesOf(sources);
    const maxAge = opts && Number.isFinite(opts.maxAge) ? (opts.maxAge as number) : 0;
    const machine = key();
    const sig = JSON.stringify(src);
    // a list that failed stays unknown (null): nothing counts as missing because of it
    const settle = (values: ListValues | null): ListValues => {
      const out: ListValues = {};
      Object.keys(src).forEach((n) => {
        const s = src[n];
        if (isSetting(s)) out[n] = settingList(s);
        else if (machineSource(s)) out[n] = values && has(values, n) ? (values[n] as readonly string[] | null) : null;
      });
      return out;
    };
    const want = Object.entries(src).filter(([, s]) => machineSource(s));
    if (!want.length) return Promise.resolve(settle({}));
    if (cache.values && cache.machine === machine && cache.sig === sig && !cache.stale && now() - cache.at < maxAge) {
      return Promise.resolve(settle(cache.values));
    }
    if (cache.loading && cache.loading.machine === machine && cache.loading.sig === sig) return cache.loading.promise.then(settle);
    const promise: Promise<ListValues> = readLists(machine, want)
      .then((values) => {
        // lists of a machine that is not selected any more are not kept
        if (key() === machine) Object.assign(cache, { machine, sig, at: now(), stale: false, values });
        return values;
      })
      .finally(() => {
        if (cache.loading && cache.loading.promise === promise) cache.loading = null;
      });
    cache.loading = { machine, sig, promise };
    return promise.then(settle);
  }

  function list(name: string): readonly string[] | null {
    const s = sourcesOf()[name];
    if (isSetting(s)) return settingList(s);
    if (!machineSource(s) || !cache.values || cache.machine !== key() || !has(cache.values, name)) return null;
    return cache.values[name] as readonly string[] | null;
  }

  function listsNow(): ListValues {
    const out: ListValues = {};
    Object.keys(sourcesOf()).forEach((n) => {
      out[n] = list(n);
    });
    return out;
  }

  function staleLists(): void {
    cache.stale = true;
  }

  /** A model finished downloading on the machine (the agent and background.py log 「已下载」): read the lists again. */
  function watchLog(log: unknown): boolean {
    const machine = key();
    const lines = Array.isArray(log) ? (log as unknown[]).filter((l): l is unknown[] => Array.isArray(l)) : [];
    if (cache.logMachine !== machine) {
      cache.logMachine = machine;
      cache.logTs = 0;
    }
    const last = lines.length ? num((lines[lines.length - 1] as unknown[])[0]) : 0;
    if (last <= cache.logTs) return false;
    const seen = cache.logTs;
    cache.logTs = last;
    // the first look only sets the watermark: lines from before the page was there are old news
    if (seen && lines.some(([ts, line]) => num(ts) > seen && /^已下载/.test(String(line)))) {
      staleLists();
      return true;
    }
    return false;
  }

  // ---------- this tab's jobs ----------

  let jobList: ComfyJob[] | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  function jobs(): ComfyJob[] {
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

  function saveSoon(): void {
    if (!saveTimer) saveTimer = setTimeout(saveNow, SAVE_EVERY_MS);
  }

  const flush = (): void => {
    if (jobList) saveNow();
  };
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
  }

  const machineJobs = (): ComfyJob[] => jobs().filter((j) => j.machine === key());
  const openJobs = (): ComfyJob[] => machineJobs().filter(isOpen);
  /** A done job whose files (or, on a page without file outputs, texts) never came over the socket. */
  const needsHistory = (j: ComfyJob): boolean => !j.files.length && (fileOutputs().length > 0 || !Object.keys(j.texts).length);

  function removeJob(job: ComfyJob): void {
    const l = jobs();
    const i = l.indexOf(job);
    if (i < 0) return;
    l.splice(i, 1);
    saveNow();
    page.jobChanged(null, true);
  }

  /** The cross-machine recovery list has its own clear button. */
  function clearJobs(scope?: 'interrupted'): void {
    const l = jobs();
    const keep = l.filter((j) => scope === 'interrupted' ? !interrupted(j) : interrupted(j) || j.machine !== key() || isOpen(j));
    l.splice(0, l.length, ...keep);
    saveNow();
    page.jobChanged(null, true);
  }

  function jobCtx(mode: string, index?: number, count?: number): JobCtx {
    const s = stamp();
    const outs = fileOutputs();
    const pend = !autoKeep() && (!outs.length || outs.some((o) => o['pending'] !== false));
    const owner = page.sharedComfy?.() ? `cg_${plugin}_` : '';
    return { index: index || 0, count: count || 1, stamp: s, prefix: `${pend ? NEW_DIR : 'gen'}/${owner}${mode}_${s}` };
  }

  // ---------- submitting ----------

  async function submit(built: unknown, job?: unknown, retry?: { values: Obj; replace?: ComfyJob }): Promise<Submitted> {
    const j: { mode?: unknown; values?: unknown } = isObj(job) ? job : {};
    const machine = key();
    if (!machine) throw new Error(`先在上面选一台运行「${pluginName()}」的机器`);
    const { labels, outputs } = checkBuilt(spec(), built, bug);
    const b = built as Obj;
    const meta = buildMeta(spec(), plugin, b['meta'], j, bug);
    connect(); // the socket should be there when ComfyUI starts reporting
    const r = await call(
      'POST',
      '/prompt',
      {
        prompt: b['prompt'],
        client_id: client(),
        extra_data: { extra_pnginfo: { colab_grabber: meta }, preview_method: b['preview'] === false ? 'none' : 'latent2rgb' },
      },
      machine,
    );
    if (!isObj(r) || typeof r['prompt_id'] !== 'string' || !r['prompt_id']) throw new Error('ComfyUI 没有返回任务编号');
    const rec: ComfyJob = {
      id: r['prompt_id'],
      machine,
      mode: typeof j.mode === 'string' ? j.mode : (meta['mode'] as string | undefined),
      number: Number.isFinite(r['number']) ? (r['number'] as number) : null,
      at: now(),
      status: 'queued',
      meta,
      labels,
      outputs,
      files: [],
      texts: {},
    };
    if (retry) rec.retryValues = retry.values;
    record(rec, retry?.replace);
    connect();
    return { id: rec.id, number: rec.number, job: rec };
  }

  /**
   * A workflow that only reports text (the prompt's 扩写 with the machine's model), on the selected machine: not a job of the
   * list. Another client id, so its progress stays off the page's socket; its history is polled. Resolves to the text of `node`
   * (a PreviewAny).
   */
  async function runText(prompt: unknown, node: unknown, { timeoutMs = 600000 }: { timeoutMs?: number } = {}): Promise<string> {
    const machine = key();
    if (!machine) throw new Error(`先在上面选一台运行「${pluginName()}」的机器`);
    const r = await call('POST', '/prompt', { prompt, client_id: `${client()}-text` }, machine);
    if (!isObj(r) || typeof r['prompt_id'] !== 'string' || !r['prompt_id']) throw new Error('ComfyUI 没有返回任务编号');
    const id = r['prompt_id'];
    const end = now() + timeoutMs;
    for (;;) {
      await new Promise<void>((resolve) => setTimeout(resolve, TEXT_POLL_MS));
      let h: unknown;
      try {
        h = await call('GET', `/history/${enc(id)}`, undefined, machine);
      } catch {
        h = null;
      }
      const e = historyEntry(h, id);
      if (e) {
        const s = textState(e, node);
        if (s && 'text' in s) return s.text;
        if (s) throw new Error(s.error);
      }
      if (now() > end) {
        call('POST', '/interrupt', { prompt_id: id }, machine).catch(() => {});
        throw new Error(`机器上的扩写 ${Math.round(timeoutMs / 60000)} 分钟还没有结束，已经停下`);
      }
    }
  }

  function record(job: ComfyJob, replace?: ComfyJob): void {
    const l = jobs();
    // Remove the old record only after /prompt gave us an id. Do this before enforcing the history limit.
    if (replace) {
      const index = l.indexOf(replace);
      if (index >= 0) l.splice(index, 1);
    }
    l.unshift(job);
    if (l.length > JOBS_MAX) l.length = JOBS_MAX;
    if (job.machine === key() && typeof page.select === 'function') page.select(null); // the stage follows the new job
    // with nothing in front of it, a job starts (and may end) before the answer to its request is here
    const told = early.get(job.id);
    early.delete(job.id);
    if (told) told.forEach(({ m, at }) => apply(job, m, at));
    saveNow();
    page.jobChanged(job, true);
  }

  // ---------- progress: ComfyUI's WebSocket ----------

  interface Sock {
    ws: WebSocket | null;
    machine: string;
    client: string;
    timer: ReturnType<typeof setTimeout> | null;
    delay: number;
    preview: { url: string; job: string } | null;
    queue: number | null;
  }
  const sock: Sock = { ws: null, machine: '', client: '', timer: null, delay: RECONNECT_FIRST, preview: null, queue: null };
  const early = new Map<string, { m: Obj; at: number }[]>(); // prompt id -> [{m, at}] reported before the job was recorded

  function connect(): void {
    const machine = key();
    if (!machine || !ready()) return;
    const id = client();
    if (sock.ws && sock.machine === machine && sock.client === id && sock.ws.readyState <= 1) return;
    closeSocket();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}${base(machine)}/ws?clientId=${enc(id)}`);
    ws.binaryType = 'arraybuffer';
    sock.client = id;
    sock.ws = ws;
    sock.machine = machine;
    ws.onopen = () => {
      if (sock.ws !== ws) return;
      sock.delay = RECONNECT_FIRST;
      recover().catch(() => {});
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (sock.ws !== ws) return;
      if (typeof ev.data !== 'string') {
        onBinary(ev.data);
        return;
      }
      let m: unknown;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (isObj(m)) onMessage(m);
    };
    ws.onclose = () => {
      if (sock.ws !== ws) return;
      sock.ws = null;
      retry();
    };
  }

  function retry(): void {
    if (sock.timer !== null) clearTimeout(sock.timer);
    sock.timer = null;
    if ((visible() || openJobs().length) && ready()) {
      sock.timer = setTimeout(connect, sock.delay);
      sock.delay = Math.min(sock.delay * 2, RECONNECT_MAX);
    }
  }

  function closeSocket(): void {
    if (sock.timer !== null) clearTimeout(sock.timer);
    sock.timer = null;
    const ws = sock.ws;
    sock.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* closing anyway */
      }
    }
  }

  function close(): void {
    closeSocket();
    dropPreview();
    if (sock.queue !== null) {
      sock.queue = null;
      page.queue(null);
    }
  }

  function onMessage(m: Obj): void {
    if (m['type'] === 'status') {
      const n = queueRemaining(m);
      sock.queue = n;
      page.queue(n);
      return;
    }
    // newer servers send more (progress_state, execution_cached, ...): what is not known is skipped in apply
    const pid = promptIdOf(m);
    if (!pid) return;
    const job = jobs().find((j) => j.id === pid && j.machine === sock.machine);
    if (job) {
      apply(job, m);
      return;
    }
    // a prompt of this tab whose answer is not here yet (or someone else's): kept a moment for submit
    let told = early.get(pid);
    if (!told) {
      if (early.size >= EARLY_IDS) early.clear();
      told = [];
      early.set(pid, told);
    }
    if (told.length < EARLY_MSGS) told.push({ m, at: now() });
  }

  function apply(job: ComfyJob, m: Obj, at?: number): void {
    if (interrupted(job)) return;
    const t = at || now();
    const r = applyMessage(job, m, t);
    if (r.action === 'skip') return;
    if (r.action === 'finish') {
      finish(job, t);
      return;
    }
    if (r.take) takeOutput(spec(), job, r.take.node, r.take.display, r.take.output);
    if (r.end) end(job, r.end.status, t, r.end.error);
    saveSoon();
    page.jobChanged(job, r.full);
  }

  function end(job: ComfyJob, status: ComfyJob['status'], t?: number, error?: string): void {
    job.status = status;
    delete job.retryValues;
    if (error !== undefined) job.error = error;
    job.ended = t || now();
    dropPreview(job.id);
  }

  /** A finished job's first new file goes on the stage, unless the user is looking at another one. */
  function showResult(job: ComfyJob): void {
    if (job.machine !== key() || typeof page.select !== 'function') return;
    if (typeof page.selected === 'function' && page.selected()) return;
    const f = job.files.find((x) => isPending(x) && !x.verdict);
    if (f) page.select(outPath(f));
  }

  function finished(job: ComfyJob): void {
    saveNow();
    showResult(job);
    if (typeof page.jobFinished === 'function') page.jobFinished(job);
    page.jobChanged(job, true);
  }

  /** Only a job still on its way finishes: an error or a cancel is not turned into done by the `executing` after it. */
  function finish(job: ComfyJob, t: number): void {
    if (job.status !== 'queued' && job.status !== 'running') return;
    job.status = 'done';
    delete job.retryValues;
    job.ended = t || now();
    dropPreview(job.id);
    finished(job);
    // the socket was away when the files were reported: the history has them
    if (needsHistory(job)) void syncJob(job).then(() => finished(job));
  }

  function onBinary(buf: unknown): void {
    const p = previewOf(buf);
    if (!p) return;
    const running = jobs().find((j) => j.machine === sock.machine && j.status === 'running');
    if (!running || running.machine !== key()) return;
    const url = URL.createObjectURL(new Blob([p.bytes], { type: p.type }));
    const old = sock.preview;
    sock.preview = { url, job: running.id };
    page.preview(running.id, url);
    if (old) URL.revokeObjectURL(old.url);
  }

  function dropPreview(jobId?: string): void {
    const p = sock.preview;
    if (!p || (jobId && p.job !== jobId)) return;
    sock.preview = null;
    page.preview(p.job, null);
    URL.revokeObjectURL(p.url);
  }

  // ---------- cancel, and what became of jobs while nobody listened ----------

  async function cancel(job: ComfyJob): Promise<void> {
    if (job.status === 'running') {
      // the interrupt is reported over the socket (execution_interrupted)
      await call('POST', '/interrupt', { prompt_id: job.id }, job.machine);
    } else if (job.status === 'queued') {
      await call('POST', '/queue', { delete: [job.id] }, job.machine);
      if (job.status === 'queued') end(job, 'cancelled');
    }
    saveNow();
    page.jobChanged(job, true);
  }

  /** One job's history: its files and text, and how it ended. */
  async function syncJob(job: ComfyJob): Promise<void> {
    let h: unknown;
    try {
      h = await call('GET', `/history/${enc(job.id)}`, undefined, job.machine);
    } catch {
      return;
    }
    // The machine may have disappeared, or a cancel may have finished, during this request.
    if (!isOpen(job) && job.status !== 'done') return;
    const e = historyEntry(h, job.id);
    if (!e) {
      // neither queued nor finished: ComfyUI restarted meanwhile
      if (job.status !== 'done') {
        job.status = 'lost';
        job.ended = job.ended || now();
        dropPreview(job.id);
      }
      return;
    }
    const before = job.files;
    job.files = [];
    outputsOf(e).forEach(([node, o]) => takeOutput(spec(), job, node, undefined, o, before));
    const ending = endingOf(e);
    delete job.retryValues;
    if (ending.status === 'error') Object.assign(job, { status: 'error', error: ending.error });
    else job.status = ending.status;
    job.ended = job.ended || now();
    dropPreview(job.id);
  }

  async function recover(given?: ComfyJob[]): Promise<void> {
    const machine = key();
    if (!machine) return;
    const open = (Array.isArray(given) ? given : jobs()).filter((j) => j.machine === machine && (isOpen(j) || (j.status === 'done' && needsHistory(j))));
    if (!open.length) return;
    let q: unknown = null;
    try {
      q = await call('GET', '/queue', undefined, machine);
    } catch {
      return;
    }
    const ids = (k: string): Set<unknown> => new Set((isObj(q) && Array.isArray(q[k]) ? (q[k] as unknown[]) : []).map((x) => (Array.isArray(x) ? x[1] : null)));
    const running = ids('queue_running');
    const queued = ids('queue_pending');
    const gone: ComfyJob[] = [];
    open.forEach((j) => {
      // An older /queue response must never revive a retired prompt.
      if (j.status === 'done') {
        if (needsHistory(j)) gone.push(j);
      } else if (!isOpen(j)) return;
      else if (running.has(j.id)) j.status = 'running';
      else if (queued.has(j.id)) j.status = 'queued';
      else gone.push(j);
    });
    // each job's history on its own, all at once
    await Promise.all(gone.map(syncJob));
    saveNow();
    if (key() === machine) page.jobChanged(null, true);
  }

  // ---------- files going in ----------

  const verified = new Map<string, string>(); // "machine|rel" -> the name a 素材库 upload has on that machine

  async function fetchFile(url: string, filename: string): Promise<File> {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (res.status === 401) loginExpired();
    if (!res.ok) throw new Error(`读取${(KINDS['image'] as string[]).includes(extOfName(filename)) ? '图片' : '文件'}失败（HTTP ${res.status}）`);
    const blob = await res.blob();
    return new File([blob], filename || 'file', { type: typeOfFetched(blob.type, filename) });
  }

  async function upload(file: Blob & { name?: string }, as?: { filename: string; subfolder: string }, machine?: string): Promise<string> {
    const fd = new FormData();
    fd.append('image', file, as ? as.filename : await contentName(file));
    if (as && as.subfolder) fd.append('subfolder', as.subfolder);
    fd.append('type', 'input');
    fd.append('overwrite', 'false');
    const r = await call('POST', '/upload/image', fd, machine);
    if (!isObj(r) || typeof r['name'] !== 'string' || !r['name']) throw new Error('ComfyUI 没有返回上传后的文件名');
    return r['subfolder'] ? `${String(r['subfolder'])}/${r['name']}` : r['name'];
  }

  /** ComfyUI's input folder is the 素材库's uploads (the plugin's uploads sync): a file there is used by its name. */
  async function putUpload(rel: string, mtime: unknown): Promise<string> {
    const machine = key();
    const known = verified.get(`${machine}|${rel}`);
    if (known) return known;
    const { subfolder, filename } = splitPath(rel);
    const res = await send('HEAD', `/view?filename=${enc(filename)}&subfolder=${enc(subfolder)}&type=input`, undefined, machine);
    let name = rel;
    if (!res.ok) {
      if (res.status !== 404) throw new Error(comfyError(null, res.status));
      // the sync has not brought it yet: the panel's bytes under the same name, so no second copy appears
      const file = await fetchFile(libFile(`uploads/${rel}`, mtime), filename);
      name = await upload(file, { filename, subfolder }, machine);
    }
    verified.set(`${machine}|${rel}`, name);
    return name;
  }

  async function prepareFile(item: unknown): Promise<string> {
    if (typeof item === 'string' && item) return item;
    if (!isObj(item)) throw new Error('没有要上传的文件');
    const lib =
      typeof item['lib'] === 'string' && item['lib'] ? item['lib'] : typeof item['path'] === 'string' && /^(uploads|generated)\//.test(item['path']) ? item['path'] : '';
    if (lib.startsWith('uploads/')) return putUpload(lib.slice('uploads/'.length), item['mtime']);
    if (typeof item['name'] === 'string' && item['name']) return item['name'];
    if (item['file']) return upload(item['file'] as Blob);
    if (lib) return upload(await fetchFile(libFile(lib, item['mtime']), lib.split('/').pop() as string));
    if (typeof item['src'] === 'string' && item['src']) {
      const u = new URL(item['src'], location.href);
      return upload(await fetchFile(item['src'], (item['filename'] as string) || u.searchParams.get('filename') || (u.pathname.split('/').pop() as string)));
    }
    throw new Error('没有要上传的文件');
  }

  // ---------- addresses of files ----------

  function viewUrl(f: unknown, type?: string): string {
    const file: Obj = typeof f === 'string' ? splitPath(f) : isObj(f) ? f : {};
    return `${base()}/api/view?filename=${enc(String(file['filename'] || ''))}&subfolder=${enc(String(file['subfolder'] || ''))}&type=${enc(String(file['type'] || type || 'output'))}`;
  }

  const fileUrl = (file: unknown, size?: FileSize): string => (typeof file === 'string' ? viewUrl(file) : pf.fileUrl(file, size));
  const url: ComfyUrls = {
    libFile: pf.url.libFile,
    libThumb: pf.url.libThumb,
    libView: pf.url.libView,
    inputThumb: pf.url.inputThumb,
    inputView: (name) => viewUrl(name, 'input'),
    fileView: (f) => viewUrl(f),
    keptThumb: pf.url.keptThumb,
    keptFile: pf.url.keptFile,
    keptView: pf.url.keptView,
  };

  function dispose(): void {
    close();
    pf.dispose();
    flush();
    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
    }
  }

  return {
    kind: 'comfyui',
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
    runText,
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
