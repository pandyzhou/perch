'use strict';

/* ==========================================================================
   Runners of the generated plugin pages (docs/architecture.md): the panel code that sends a
   page's requests to its plugin's service on the selected machine, through
   /p/<account>/<session>/<plugin>/, and follows them. The `comfyui` runner (stage 2), the `openai-chat` runner (stage 3) and the
   `http` runner (stage 4) are here; comfyui and http have the same interface. A runner knows no plugin: what is specific comes
   from the page spec, from build.js's results and from the `page` object described below.

   For its page the comfyui runner keeps:
   - the machine's lists (model folders, node options), with the refresh rules of the legacy page;
   - this browser tab's jobs (sessionStorage `cg-page:<plugin>:jobs`), fed by ComfyUI's WebSocket
     and, after a reload or an outage, by ComfyUI's queue and history;
   - the files waiting for the user's verdict (the panel's /api/library/pending) and the verdicts;
   - the addresses of files: the machine's /api/view right after a job, the 素材库's copy otherwise.

   Uses app.js (api, showLogin, whenLive, toast) and library.js (libFile, libThumb, libView), at call
   time only, so the order of the script tags does not matter.
   ========================================================================== */

/*
 * ---------------------------------------------------------------------------------------------
 * WHAT A RUNNER TAKES FROM `page` (pagegen.js builds it; the names are those of components.js)
 * ---------------------------------------------------------------------------------------------
 *   page.plugin               plugin id
 *   page.spec                 the normalized page spec. Read: lists, outputs, progress.stages, and the input with
 *                             `prompt: true` (its value becomes meta.prompt when build.js sets none)
 *   page.pluginName()         the plugin's name (in messages about build.js)
 *   page.machineKey()         "account/session" of the selected machine, '' when none
 *   page.ready()              the plugin's service on that machine is ready and its agent connected
 *   page.visible()            the 创作 tab is shown: the WebSocket comes back by itself while this is true or
 *                             jobs of the machine are open
 *   page.setting(id)          a setting of the plugin; a list `{setting, folder}` is the file names of a `models` one
 *   page.selected()           the waiting file the user picked for the stage (its path), or null
 *   page.select(path)         the stage shows this waiting file; null: it follows the running job; the page redraws.
 *                             The runner moves the stage: to the new job on a submit, to a finished job's first
 *                             new file unless the user picked another, to the next waiting file after a verdict
 *                            .
 *
 * WHAT A RUNNER REPORTS
 *   page.jobChanged(job, full)  a job changed. full: its status, files or texts (redraw the list and the stage);
 *                               else only its progress (its row, the stage bar, the strip). job null: several jobs or
 *                               the waiting files changed (redraw the list and the stage). The runner saves the jobs.
 *   page.jobFinished(job)       optional: a job just finished (done), and again once its history brought its files.
 *                               The stage has moved already; jobChanged(job, true) follows.
 *   page.preview(jobId, url)    a live preview of the running job: a blob: URL that the runner revokes when the next
 *                               one comes or the job ends; url null: no preview any more (redraw the stage).
 *   page.queue(n)               prompts the service still has to run (every client's), null when unknown.
 *   components.js reads page.preview() and page.queue() without arguments. The page keeps what the runner reported
 *   and answers those reads from it: the runner always passes its arguments (null included), so
 *   `arguments.length` tells a report from a read.
 *
 * ---------------------------------------------------------------------------------------------
 * PageRunners.comfyui(page) → runner
 * ---------------------------------------------------------------------------------------------
 * The interface of every runner:
 *   lists(sources?, {maxAge}?) → Promise<{name: string[] | null}>
 *       The page's lists (default page.spec.lists). `{models: folder}` and `{enum: 'Node.input'}` are read from the
 *       selected machine, `{setting, folder}` from page.setting; other kinds are left out. A list that could not be
 *       read is null (unknown), never []; the arrays are shared and frozen. The lists of this machine
 *       read less than maxAge ms ago (default 0: read again) come from the cache unless staleLists() was called;
 *       calls during a read share it.
 *       Rejects with 「读不到机器上的模型列表」 when every machine list failed (the cache keeps the old ones).
 *       Resolves with the lists of the machine selected at the call: compare page.machineKey() after awaiting.
 *       The page's rules: on activation maxAge 60000, before a submit 15000, and watchLog for 「已下载」.
 *   connect(), close()
 *       The WebSocket of the selected machine. connect() does nothing while the service is not ready or the socket
 *       is there. A socket that closes comes back by itself (1 s, doubling up to 30 s) while page.visible() or jobs
 *       of the machine are open, and every open runs recover(). close() (machine switch, service gone): the socket
 *       and its reconnecting stop, the preview and the queue count are dropped.
 *   prepareFile(item) → Promise<name>   a file input's item → the name ComfyUI knows:
 *       'name' or {name}: as it is (keep the answer in item.name, so nothing is uploaded twice);
 *       {lib: 'uploads/<rel>'} (a 素材库 upload, with a name or not): <rel>. Each machine is asked once per page
 *         load (HEAD /api/view?type=input) whether it has the file; only if not, the panel's bytes are uploaded
 *         under that very name;
 *       {file}: a File or Blob, uploaded as cg_<first 8 bytes of its SHA-256>.<ext>;
 *       {lib: 'generated/…'} or {src: url}: fetched, then uploaded like a file.
 *   submit(built, job) → Promise<{id, number, job}>
 *       One build result → POST /api/prompt. The job record goes first into `jobs`, is saved and
 *       reported, and what ComfyUI said about it before the answer came is applied. job = jobCtx(...) plus
 *       {mode, values}: the values build got (for meta.prompt, and for meta when build gives none). Throws
 *       「「<name>」的 build.js 出错：…」 (error.kind 'bug') for a bad result: no prompt, labels or outputs naming
 *       no node, meta over 64 KB; and ComfyUI's refusal as text.
 *   cancel(job)        running: POST /interrupt {prompt_id}; queued: POST /queue {delete}, cancelled at once.
 *   recover(jobs?)     what became of the open jobs of the selected machine (queued, running, and done without files;
 *       on a page without file outputs, done without texts): GET /queue, then /history/<id> for the others, all at
 *       once; runs by itself on every WebSocket open.
 *   fileUrl(file, size?)   where a job's file, or a waiting file of waiting(), can be seen: the 素材库's copy once
 *       the panel has it (kept, or a waiting file the panel lists: `&v=<mtime>`), else the machine's /api/view.
 *       size: '' (the file), 'thumb' or 'view' (the enlarged view's JPEG); panel copies only.
 * More of the comfyui runner:
 *   kind                          'comfyui'
 *   list(name), listsNow()        the lists known now (null = unknown): page.list(name) and build's ctx.lists
 *   staleLists(), watchLog(log)   read the lists again at the next lists() call; watchLog takes the selected
 *                                 instance's log ([[ts, line], …]) whenever the machines change while the service is
 *                                 ready, and calls staleLists() for a new line starting with 「已下载」
 *   jobCtx(mode, index, count)    ctx.job for build: {index, count, stamp, prefix}; prefix gen/new/<mode>_<stamp>,
 *                                 under gen/ when the page's file outputs are not pending
 *   jobs                          this tab's jobs, every machine, newest first, at most 60 (read-only array), read
 *                                 from sessionStorage cg-page:<plugin>:jobs on first use: migrate cg-gen-jobs before
 *   machineJobs(), removeJob(job), clearJobs(), saveJobs()   page.jobs(), page.removeJob(), page.clearJobs()
 *   waiting()                     files waiting for a verdict, oldest first: the panel's and this tab's finished
 *                                 jobs': [{path, name, meta, params, job, file, kind, stored, mtime, size, width,
 *                                 height, at, src, thumb}]. path is the file's path among the outputs
 *                                 (gen/new/x.png); src stays the same for a path, so a file loads once.
 *   pending                       the panel's list: {items, loaded, dirty, ...}; set dirty = true to have it read
 *                                 again (the 30 s timer, U8); read it with loadPending() while visible and dirty
 *   loadPending()                 GET /api/library/pending; coalesces; jobChanged(null, true) on a change
 *   libraryChanged(change)        a `library` event: the list is read again 1.2 s later while visible
 *   waitingLoaded(), isDecided(path)
 *   decide(items, keep)           the verdict on waiting files: batches of 100, jobs updated, the stage on
 *                                 to the next waiting file (page.select), a toast. page.decide can be this.
 *   stageError(path)              the stage could not load a waiting file
 *   url                           {libFile, libThumb, libView, inputThumb, inputView, fileView, keptThumb, keptFile,
 *                                 keptView}: page.url of components.js
 *   base(machine?), outPath(file), libPath(rel), relPath(lib), keptPath(file), isPending(file)
 *   dispose()                     the page goes away: close, save, stop listening
 * PageRunners.clientId()          the ComfyUI client id of this tab (sessionStorage cg-page-client, shared by every
 *                                 page; it takes the legacy page's cg-gen-client over)
 *
 * ---------------------------------------------------------------------------------------------
 * PendingFiles(page, host) → pf   (docs/architecture.md; also PageRunners.PendingFiles)
 * ---------------------------------------------------------------------------------------------
 * The waiting files, shared by the comfyui and http runners: the panel's list (library/pending) joined with this tab's
 * finished jobs', the verdicts, the stage's choice, the `library` event and the addresses of stored files. A runner gives it
 * host {plugin, key(), visible(), jobs() (every job; a job file is {kind, filename, subfolder, type}), save(),
 * viewUrl(file) (where the service shows a file the panel lacks, '' when it cannot), kindKey ('images' | 'audio'), unit
 * ('张'), thing ('图片')} and takes from pf: pending, waiting, loadPending, libraryChanged, decide, stageError,
 * waitingLoaded, isDecided, fileUrl, url (without inputView and fileView), libPath, relPath, keptPath, dispose. The
 * members of the comfyui runner with those names (see above) are these.
 *
 * ---------------------------------------------------------------------------------------------
 * PageRunners.http(page) → runner   (docs/architecture.md)
 * ---------------------------------------------------------------------------------------------
 * For a plugin service that answers plain HTTP (JSON), through /p/<account>/<session>/<plugin>/. The interface of the
 * comfyui runner (lists, connect, close, prepareFile, submit, cancel, recover, fileUrl, the job list, waiting files and
 * verdicts) with these differences. kind 'http'.
 *   submit(built, job)   built.request {method, path, json | form, headers} is sent (checked: same origin, under base(),
 *       Accept and X- headers, 50 MB); parse(response, ctx) of build.js runs in the build box on the answer and on every
 *       poll. job may carry ctx (the page's build ctx; parse gets it plus poll, elapsed_ms). A bug of build.js throws
 *       (kind 'bug'); what the service says (cg.error, done with error) is the job's error. Job ids are made here.
 *       {input, index} in form: the bytes of values[input][index] (a name under uploads/, or {file, lib, name, mtime}),
 *       or page.fileItem(input, index) when the page has it.
 *   Following   done: false polls after poll.after_ms (250-10000); network errors and the proxy's 503 retry after
 *       1 s, doubling up to 30 s; a 404 makes the job 'lost'; the jobs and their last poll/cancel are in sessionStorage
 *       cg-page:<plugin>:jobs, and recover() / connect() poll the open jobs of the selected machine again.
 *       progress {label, value, max} → job.stage/value/max; queue → job.queue and page.queue(n).
 *   Output   files {kind, file}: file is a path among the plugin's outputs (gen/new/x.wav waits for a verdict, as for
 *       ComfyUI); before the panel has it fileUrl() gives page.base() + http.view, '' without http.view.
 *   cancel(job)   the cancel request of the last parse; without one the job is marked cancelled here and a toast says so.
 *   lists   {get, pick} and {setting, folder}; a list that cannot be read is null; lists() never rejects.
 *   prepareFile(item)   uploads/<rel> or a name → that name (the audio input has put the file in the 素材库).
 *   connect() polls the open jobs again; close() stops polling (a switch of machine, the service gone).
 *
 * ---------------------------------------------------------------------------------------------
 * PageRunners['openai-chat'](page) → runner   (the chat engine's browser API, docs/architecture.md §7)
 * ---------------------------------------------------------------------------------------------
 * Needs from `page`: plugin, spec, pluginName(), machineKey(), machines() (the instance's `nonce`, else `deploy`, else
 * `ready_at` tells deployments apart for the caps cache), and for options() without a build file the page's own
 * machine()/list()/setting()/defaultOf() (PageParts.resolve reads them).
 *   caps(machineKey) · list({q, offset, limit}) · load(id) · patch(id, fields) · remove(id)
 *   send(body, handlers) · regenerate(body, handlers) · edit(body, handlers)
 *       POST /api/chat/send|regenerate|edit; body gets plugin and machine (the page's) unless it names them. The SSE
 *       answer is read with fetch (the SSE line rules) and handed to handlers.start|sync|delta|done|error(data). The
 *       promise resolves when done or error came, and rejects for a refusal before the stream (409, 400, 413: an Error
 *       whose message is the panel's text, .status the code; a 401 calls showLogin()).
 *   follow(gen, handlers), stop(gen) → the AssistantMessage, setActive(id, mid, n) → the message, removeMessage(id, mid)
 *   presets.list() → the items array · add(name, system) · patch(id, fields) → the item · remove(id)
 *   exportUrl(id), fileUrl(name, size?), dispose() (aborts the open streams)
 * A stream that ends without done or error is followed again (1 s, doubling up to 15 s) while the gen runs. A 404 for
 * the gen means it ended: handlers.error({gen, gone: true, message: null, error: <note>}); the page reloads the
 * conversation.
 *   options(form, ctx) → Promise<{options}>   (an addition to the interface)
 *       form {mode, values}: the form's values of the mode. ctx {plugin, page, machine, settings, chat: {thinking, vision,
 *       model}}: given by the page (plugin and page are filled in when missing).
 *       With `page.build` in the spec: build.js (in the build box, loaded by the runner) gets [{mode, values}, ctx]
 *       and must return {options}. A user error of build.js rejects with an Error (.kind 'user', .input) whose message
 *       is for the user: the page refuses the send; any other failure is an Error with .kind 'bug' and the message of
 *       the comfyui pages 「「name」的 build.js 出错…」.
 *       Without it: every input of the mode except notes, under its id, with PageParts.resolve.
 */

const PageRunners = (() => {
  const enc = encodeURIComponent;
  /** Files saved here wait for the user's verdict (the panel's library/pending); kept ones move up to gen/. */
  const NEW_DIR = 'gen/new';
  /** The 设置 tab's 「自动放入素材库」 (app.js): files go straight to gen/, no verdict. Absent (unit tests): no. */
  const autoKeep = () => typeof autoKeepResults === 'function' && autoKeepResults();
  /** Verdicts the panel takes in one request (its limit is 200). */
  const VERDICT_BATCH = 100;
  const JOBS_MAX = 60;
  /** The params stored in a PNG. */
  const META_MAX = 64 * 1024;
  /** Prompt ids ComfyUI reported before this tab knew them, and messages kept per id. */
  const EARLY_IDS = 50;
  const EARLY_MSGS = 300;
  const FILE_OUTPUTS = ['image', 'audio', 'video'];
  /** Keys of a ComfyUI node's ui output that list files: SaveImage, SaveAudio, VHS video nodes, SaveVideo. */
  const FILE_KEYS = ['images', 'audio', 'gifs', 'video', 'videos'];
  const KINDS = { image: ['png', 'jpg', 'jpeg', 'webp', 'gif'], audio: ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'opus'], video: ['mp4', 'webm', 'mov'] };
  const MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/opus', m4a: 'audio/mp4',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  };
  const EXT = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
    'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
    'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  };
  const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const now = () => Date.now();
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const extOfName = (name) => { const m = /\.([a-z0-9]{1,5})$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };

  // ---------- shared by every runner ----------

  let client = null;
  /** One ComfyUI client id per browser tab: ComfyUI sends a prompt's progress to the client that submitted it. */
  function clientId() {
    if (client) return client;
    let id = null;
    // the legacy page's id first: prompts it left running keep reporting to this tab
    try { id = sessionStorage.getItem('cg-page-client') || sessionStorage.getItem('cg-gen-client'); } catch (_) { /* no storage */ }
    if (!id) id = `cg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    try { sessionStorage.setItem('cg-page-client', id); } catch (_) { /* for this visit only */ }
    client = id;
    return id;
  }

  /**
   * The unique part of a job's file names. ComfyUI numbers its files from 1 on every machine and the
   * panel renames a file whose name is taken; with a name of its own a file is called the same on both,
   * and a verdict finds it by that name.
   */
  function stamp() {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
    const time = `${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    return `${day}-${time}-${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`;
  }

  /** A refusal of ComfyUI, or of the panel's proxy (its 503 JSON says why), as one line. */
  function comfyError(data, status) {
    if (!isObj(data)) return `ComfyUI 返回 HTTP ${status}`;
    if (typeof data.error === 'string') return data.error;
    const parts = [];
    if (isObj(data.error) && data.error.message) parts.push(data.error.message);
    Object.values(isObj(data.node_errors) ? data.node_errors : {}).forEach((ne) => {
      ((ne && ne.errors) || []).forEach((e) => parts.push(`${ne.class_type}：${e.details || e.message}`));
    });
    return parts.join('；') || `ComfyUI 返回 HTTP ${status}`;
  }

  /** The choices of an object_info input, in both forms ComfyUI uses: [list, {…}] and ["COMBO", {options}]. */
  function comboOptions(input) {
    if (!Array.isArray(input)) return null;
    let list = null;
    if (Array.isArray(input[0])) list = input[0];
    else if (input[0] === 'COMBO' && isObj(input[1]) && Array.isArray(input[1].options)) list = input[1].options;
    return list ? list.filter((x) => typeof x === 'string' || typeof x === 'number').map(String) : null;
  }

  function kindOf(name, key) {
    const ext = extOfName(name);
    const hit = Object.keys(KINDS).find((k) => KINDS[k].includes(ext));
    if (hit) return hit;
    return key === 'images' ? 'image' : key === 'audio' ? 'audio' : 'video';
  }

  /** The saved files of a node's ui output: those of type output (a PreviewImage's temp files are not results). */
  function filesOf(o) {
    const out = [];
    FILE_KEYS.forEach((k) => {
      (Array.isArray(o[k]) ? o[k] : []).forEach((f) => {
        if (isObj(f) && typeof f.filename === 'string' && f.filename && f.type === 'output') {
          out.push({ kind: kindOf(f.filename, k), filename: f.filename, subfolder: typeof f.subfolder === 'string' ? f.subfolder : '', type: 'output' });
        }
      });
    });
    return out;
  }

  const sameFile = (a) => (b) => b.filename === a.filename && (b.subfolder || '') === (a.subfolder || '');
  /** A file's path among the outputs: the same on the machine and, under generated/<plugin>/, on the panel. */
  const outPath = (f) => (f.subfolder ? `${f.subfolder}/${f.filename}` : f.filename);
  /** Waiting for a verdict: right in gen/new, as the panel's pending list takes them. */
  const isPending = (f) => isObj(f) && (f.subfolder || '') === NEW_DIR;
  const splitPath = (p) => {
    const s = String(p || '');
    const i = s.lastIndexOf('/');
    return { subfolder: i >= 0 ? s.slice(0, i) : '', filename: s.slice(i + 1) };
  };
  const errText = (d) => (isObj(d) ? [d.node_type, d.exception_message].filter(Boolean).join('：') : '');
  const baseOf = (machine, plugin) => `/p/${String(machine || '').split('/').map(enc).join('/')}/${enc(plugin)}`;

  function extOf(file) {
    const type = String(file.type || '').toLowerCase();
    return EXT[type] || extOfName(file.name) || (!type || type.startsWith('image/') ? 'jpg' : 'bin');
  }

  /** Named by content: ComfyUI keeps one copy of a file sent again (same name, same bytes). */
  async function contentName(file) {
    const ext = extOf(file);
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const hex = Array.from(new Uint8Array(digest).slice(0, 8)).map((b) => b.toString(16).padStart(2, '0')).join('');
      return `cg_${hex}.${ext}`;
    } catch (_) {
      return `cg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
    }
  }

  function loginExpired() {
    if (typeof showLogin === 'function') showLogin();
    throw new Error('登录已过期，请重新登录');
  }

  // ---------- files waiting for the user's verdict: shared by the comfyui and http runners (docs/architecture.md 6.8) ----------

  /**
   * PendingFiles(page, host) → the waiting files of one plugin page: the panel's list (library/pending) joined with this
   * tab's finished jobs', the verdicts, the stage's choice, the `library` event handling and the addresses of stored files.
   * host (the runner): {plugin, key(), jobs() (every job, a file is {kind, filename, subfolder, type}), save(), visible(),
   * viewUrl(file) (where the service shows a file the panel has not got yet, '' when it cannot), kindKey ('images' | 'audio':
   * what kindOf falls back on), unit ('张'), thing ('图片')}.
   * Returns {pending, waiting, loadPending, libraryChanged, decide, stageError, waitingLoaded, isDecided, fileUrl, url,
   * libPath, relPath, keptPath, dispose}.
   */
  function PendingFiles(page, host) {
    const plugin = host.plugin;
    const key = () => host.key();
    const jobs = () => host.jobs();
    const saveNow = () => host.save();
    const visible = () => host.visible();
    const libPath = (rel) => `generated/${plugin}/${rel}`;
    const relPath = (lib) => {
      const pre = `generated/${plugin}/`;
      return String(lib).startsWith(pre) ? String(lib).slice(pre.length) : String(lib);
    };
    /** Where a kept file is in the 素材库 (jobs of the legacy page kept it by its path among the outputs). */
    const keptPath = (f) => {
      if (!isObj(f) || f.verdict !== 'keep' || typeof f.kept !== 'string' || !f.kept) return null;
      return /^(generated|uploads)\//.test(f.kept) ? f.kept : libPath(f.kept);
    };
    const sized = (p, m, size) => (size === 'thumb' ? libThumb(p, m) : size === 'view' ? libView(p, m) : libFile(p, m));

    function fileUrl(file, size) {
      if (!file) return '';
      const own = isObj(file.file) ? file.file : file; // a waiting file carries its job's file
      const kept = keptPath(own);
      if (kept) return sized(kept, 0, size);
      if (file.stored) return sized(libPath(file.path), file.mtime, size);
      return host.viewUrl(own);
    }

    const url = {
      libFile: (p, m) => libFile(p, m),
      libThumb: (p, m) => libThumb(p, m),
      libView: (p, m) => libView(p, m),
      inputThumb: (name) => libThumb(`uploads/${name}`, 0),
      inputView: (name) => viewUrl(name, 'input'),
      fileView: (f) => viewUrl(f),
      keptThumb: (f) => { const p = keptPath(f); return p ? libThumb(p, 0) : null; },
      keptFile: (f) => { const p = keptPath(f); return p ? libFile(p, 0) : null; },
      keptView: (f) => { const p = keptPath(f); return p ? libView(p, 0) : null; },
    };


    const pending = { items: [], loaded: false, loading: false, again: false, dirty: true };
    const decided = new Set(); // paths given a verdict in this tab
    const srcs = new Map(); // path -> the address the stage loads it from, kept so it loads once
    let deciding = false;
    let libTimer = null;

    function srcOf(it) {
      let src = srcs.get(it.path);
      if (!src) {
        src = it.stored || !it.file ? libFile(libPath(it.path), it.mtime) : host.viewUrl(it.file);
        srcs.set(it.path, src);
      }
      return src;
    }

    /** The files nobody kept or discarded yet, oldest first: the panel's, and this tab's still on their way to it. */
    function waiting() {
      const map = new Map();
      pending.items.forEach((it) => {
        map.set(it.path, {
          path: it.path, name: it.path.split('/').pop(), at: num(it.mtime) * 1000, meta: it.params || null, mtime: it.mtime, size: it.size,
          width: it.width, height: it.height, kind: it.kind || kindOf(it.path, host.kindKey), stored: true, job: null, file: null,
        });
      });
      const machine = key();
      jobs().forEach((j) => {
        if (j.machine !== machine || j.status !== 'done') return;
        j.files.forEach((f) => {
          if (!isPending(f) || f.verdict) return;
          const path = outPath(f);
          const it = map.get(path);
          if (it) Object.assign(it, { job: j, file: f, at: j.ended || it.at, meta: it.meta || j.meta });
          else if (!f.seen && !f.gone) map.set(path, { path, name: f.filename, at: j.ended || j.at, meta: j.meta, kind: f.kind || 'image', stored: false, job: j, file: f });
        });
      });
      return Array.from(map.values())
        .filter((it) => !decided.has(it.path))
        .sort((a, b) => a.at - b.at || (a.path < b.path ? -1 : 1))
        .map((it) => {
          const src = srcOf(it);
          return Object.assign(it, { params: it.meta, src, thumb: it.stored ? libThumb(libPath(it.path), it.mtime) : src });
        });
    }

    async function loadPending() {
      if (pending.loading) {
        // the answer on its way does for a call that no change came with
        if (pending.dirty) pending.again = true;
        return;
      }
      pending.loading = true;
      pending.dirty = false; // a change from now on marks it again
      const machine = key();
      let redraw = false;
      try {
        // the list follows the library's events: asked for once their stream is there
        if (typeof whenLive === 'function') await whenLive();
        const r = await api('GET', `/api/library/pending?plugin=${enc(plugin)}`);
        const sig = (items) => items.map((it) => `${it.path}:${it.mtime}:${it.size}`).join('|');
        // by their path among the outputs, as the jobs know them
        const items = (isObj(r) && Array.isArray(r.items) ? r.items : []).filter((it) => isObj(it) && typeof it.path === 'string')
          .map((it) => ({ ...it, path: relPath(it.path) }));
        redraw = !pending.loaded || sig(items) !== sig(pending.items);
        pending.items = items;
        pending.loaded = true;
        // this tab's jobs: which files the panel has by now, which got their verdict elsewhere
        const there = new Set(items.map((it) => it.path));
        const elsewhere = new Set(isObj(r) && Array.isArray(r.decided) ? r.decided : []);
        let changed = false;
        jobs().forEach((j) => {
          if (j.machine !== machine) return;
          j.files.forEach((f) => {
            if (!isPending(f) || f.verdict) return;
            if (there.has(outPath(f))) {
              changed = changed || !f.seen || !!f.gone;
              f.seen = true;
              delete f.gone; // the machine could not show it, but the panel has it
            } else if (f.seen || elsewhere.has(f.filename)) {
              f.verdict = 'elsewhere';
              changed = true;
            }
          });
        });
        if (changed) saveNow();
        redraw = redraw || changed;
      } catch (_) {
        pending.dirty = true; // asked again with the next change
      } finally {
        pending.loading = false;
        if (redraw) page.jobChanged(null, true);
        if (pending.again) {
          pending.again = false;
          loadPending();
        }
      }
    }

    function libraryChanged(change) {
      const c = isObj(change) ? change : {};
      if (c.section && c.section !== 'generated') return;
      if (c.plugin && c.plugin !== plugin) return;
      pending.dirty = true;
      if (!visible()) return;
      clearTimeout(libTimer);
      libTimer = setTimeout(loadPending, 1200);
    }

    /** The user's verdict: kept files stay in the 素材库, discarded ones are deleted (a file still on its way: on arrival). */
    async function decide(items, keep) {
      const list = (Array.isArray(items) ? items : []).filter((it) => isObj(it) && it.path && it.name);
      if (!list.length || deciding) return;
      deciding = true;
      try {
        const machine = key();
        const order = waiting();
        const paths = new Set(list.map((it) => it.path));
        const r = { kept: {}, waiting: 0 };
        for (let i = 0; i < list.length; i += VERDICT_BATCH) {
          const names = list.slice(i, i + VERDICT_BATCH).map((it) => it.name);
          const part = await api('POST', '/api/library/pending', { plugin, names, keep: !!keep });
          Object.assign(r.kept, (isObj(part) && part.kept) || {});
          r.waiting += (isObj(part) && part.waiting) || 0;
        }
        paths.forEach((p) => decided.add(p));
        jobs().forEach((j) => {
          j.files.forEach((f) => {
            if (!isPending(f) || !paths.has(outPath(f))) return;
            f.verdict = keep ? 'keep' : 'discard';
            if (keep) f.kept = r.kept[f.filename] || libPath(`gen/${f.filename}`);
          });
        });
        pending.items = pending.items.filter((it) => !paths.has(it.path));
        saveNow();
        if (key() === machine && typeof page.select === 'function') {
          // on to the next one that waits, if any; else back to the running job
          const next = order.slice(order.findIndex((it) => paths.has(it.path)) + 1).find((it) => !paths.has(it.path));
          page.select(next ? next.path : null);
        }
        page.jobChanged(null, true);
        const n = list.length > 1 ? `${list.length} ${host.unit}` : '';
        if (!keep) toast(`${n}已丢弃`);
        else if (r.waiting) toast(`${n}已确认，${host.thing}传回面板后就出现在素材库里`, 'success');
        else toast(`${n}已放入素材库`, 'success');
      } finally {
        deciding = false;
      }
    }

    function stageError(path) {
      const it = waiting().find((x) => x.path === path);
      if (!it) return;
      const panel = libFile(libPath(path), it.mtime);
      if (it.stored && srcs.get(path) !== panel) {
        srcs.set(path, panel); // the machine went away; the panel has the file
      } else if (!it.stored && it.job) {
        // nobody has it: the machine went away before the file reached the panel
        it.job.files.forEach((f) => { if (outPath(f) === path) f.gone = true; });
        saveNow();
      } else {
        pending.dirty = true; // kept or discarded elsewhere meanwhile
        loadPending();
        return;
      }
      page.jobChanged(null, true);
    }

    function dispose() {
      clearTimeout(libTimer);
    }

    return {
      pending, waiting, loadPending, libraryChanged, decide, stageError, dispose, fileUrl, url, libPath, relPath, keptPath,
      waitingLoaded: () => pending.loaded,
      isDecided: (path) => decided.has(path),
    };
  }


  /** The prompt input's text: what the job list shows and 「复制提示词」 copies. */
  function promptTextOf(spec, values) {
    const input = (spec.inputs || []).find((i) => isObj(i) && i.prompt === true && i.id);
    const v = input && isObj(values) ? values[input.id] : undefined;
    return typeof v === 'string' ? v.trim() : undefined;
  }

  /** The params kept with a job (a PNG's colab_grabber, a sidecar's params): build's meta with plugin, mode and prompt added. */
  function buildMeta(spec, plugin, given, job, bug) {
    const prompt = promptTextOf(spec, job.values);
    let meta;
    if (given == null) {
      meta = { plugin, mode: job.mode, prompt, form: isObj(job.values) ? job.values : {} };
    } else {
      if (!isObj(given)) throw bug('meta 应该是一个对象');
      meta = { ...given };
      if (meta.plugin === undefined) meta.plugin = plugin;
      if (meta.mode === undefined) meta.mode = job.mode;
      if (meta.prompt === undefined && prompt !== undefined) meta.prompt = prompt;
    }
    let size = 0;
    try {
      size = new TextEncoder().encode(JSON.stringify(meta)).length;
    } catch (e) {
      throw bug(`meta 不能存成 JSON：${e.message}`);
    }
    if (size > META_MAX) throw bug(`meta 有 ${Math.ceil(size / 1024)} KB，超过了 64 KB`);
    return meta;
  }

  // ---------- the comfyui runner ----------

  function comfyui(page) {
    const plugin = String(page.plugin || '');
    const JOBS_KEY = `cg-page:${plugin}:jobs`;
    const spec = () => (isObj(page.spec) ? page.spec : {});
    const key = () => String((typeof page.machineKey === 'function' && page.machineKey()) || '');
    const ready = () => typeof page.ready === 'function' && !!page.ready();
    const visible = () => !!(typeof page.visible === 'function' ? page.visible() : page.visible);
    const pluginName = () => (typeof page.pluginName === 'function' && page.pluginName()) || plugin;
    const base = (machine) => baseOf(machine === undefined ? key() : machine, plugin);
    const bug = (detail) => Object.assign(new Error(`「${pluginName()}」的 build.js 出错：${detail}`), { kind: 'bug' });
    // the waiting files, the verdicts and the addresses of stored files are shared with the http runner
    const pf = PendingFiles(page, {
      plugin, key, visible, jobs: () => jobs(), save: () => saveNow(), viewUrl: (f) => viewUrl(f), kindKey: 'images', unit: '张', thing: '图片',
    });
    const { pending, waiting, loadPending, libraryChanged, decide, stageError, libPath, relPath, keptPath } = pf;
    const fileOutputs = () => (spec().outputs || []).filter((o) => isObj(o) && FILE_OUTPUTS.includes(o.type));

    // ---------- requests to the service ----------

    /** A request to the service on a machine (the selected one by default), through the panel. */
    async function send(method, path, body, machine) {
      const opt = { method, headers: {}, credentials: 'same-origin' };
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
    async function call(method, path, body, machine) {
      const res = await send(method, path, body, machine);
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
      if (!res.ok) throw new Error(comfyError(data, res.status));
      return data;
    }

    // ---------- lists read from the machine ----------

    const cache = { machine: '', sig: '', at: 0, stale: false, values: null, loading: null, logMachine: '', logTs: 0 };
    const sourcesOf = (sources) => {
      const s = sources === undefined ? spec().lists : sources;
      return isObj(s) ? s : {};
    };
    const isSetting = (s) => isObj(s) && typeof s.setting === 'string' && !!s.setting;
    /** {folder} or {node, input} of a source read from the machine, else null. */
    function machineSource(s) {
      if (!isObj(s) || isSetting(s)) return null;
      if (typeof s.models === 'string' && s.models) return { folder: s.models };
      if (typeof s.enum === 'string') {
        const i = s.enum.indexOf('.');
        if (i > 0 && i < s.enum.length - 1) return { node: s.enum.slice(0, i), input: s.enum.slice(i + 1) };
      }
      return null;
    }
    /** The file names of a `models` setting's folder: known at all times, from the plugin's settings. */
    function settingList(s) {
      const v = typeof page.setting === 'function' ? page.setting(s.setting) : undefined;
      if (!Array.isArray(v)) return [];
      return v.filter((x) => isObj(x) && typeof x.filename === 'string' && x.filename && (!s.folder || x.folder === s.folder)).map((x) => x.filename);
    }

    async function readLists(machine, want) {
      if (!machine) throw new Error('读不到机器上的模型列表');
      const folders = new Map();
      const nodes = new Map();
      want.forEach(([, s]) => {
        const m = machineSource(s);
        if (m.folder) folders.set(m.folder, null); else nodes.set(m.node, null);
      });
      const get = (path) => call('GET', path, undefined, machine).catch(() => undefined);
      await Promise.all([
        ...Array.from(folders.keys(), async (f) => {
          const r = await get(`/models/${enc(f)}`);
          // shared by every reader of the lists: frozen, so a change in place fails instead of spoiling the cache
          folders.set(f, Array.isArray(r) ? Object.freeze(r.filter((x) => typeof x === 'string')) : null);
        }),
        ...Array.from(nodes.keys(), async (n) => {
          const r = await get(`/object_info/${enc(n)}`);
          // an answer without the node: that ComfyUI has no such node, so none of its choices exist (known, empty)
          nodes.set(n, isObj(r) ? (isObj(r[n]) ? r[n] : false) : null);
        }),
      ]);
      const values = {};
      want.forEach(([name, s]) => {
        const m = machineSource(s);
        if (m.folder) {
          values[name] = folders.get(m.folder);
          return;
        }
        const info = nodes.get(m.node);
        if (info === null) values[name] = null;
        else if (info === false) values[name] = Object.freeze([]);
        else {
          const input = isObj(info.input) ? info.input : {};
          const pick = (part) => (isObj(input[part]) && has(input[part], m.input) ? input[part][m.input] : undefined);
          const options = comboOptions(pick('required') || pick('optional'));
          values[name] = options && Object.freeze(options);
        }
      });
      if (want.every(([name]) => values[name] === null)) throw new Error('读不到机器上的模型列表');
      return values;
    }

    function lists(sources, opts) {
      const src = sourcesOf(sources);
      const maxAge = opts && Number.isFinite(opts.maxAge) ? opts.maxAge : 0;
      const machine = key();
      const sig = JSON.stringify(src);
      // a list that failed stays unknown (null): nothing counts as missing because of it
      const settle = (values) => {
        const out = {};
        Object.keys(src).forEach((n) => {
          if (isSetting(src[n])) out[n] = settingList(src[n]);
          else if (machineSource(src[n])) out[n] = values && has(values, n) ? values[n] : null;
        });
        return out;
      };
      const want = Object.entries(src).filter(([, s]) => machineSource(s));
      if (!want.length) return Promise.resolve(settle({}));
      if (cache.values && cache.machine === machine && cache.sig === sig && !cache.stale && now() - cache.at < maxAge) {
        return Promise.resolve(settle(cache.values));
      }
      if (cache.loading && cache.loading.machine === machine && cache.loading.sig === sig) return cache.loading.promise.then(settle);
      const promise = readLists(machine, want)
        .then((values) => {
          // lists of a machine that is not selected any more are not kept
          if (key() === machine) Object.assign(cache, { machine, sig, at: now(), stale: false, values });
          return values;
        })
        .finally(() => { if (cache.loading && cache.loading.promise === promise) cache.loading = null; });
      cache.loading = { machine, sig, promise };
      return promise.then(settle);
    }

    function list(name) {
      const s = sourcesOf()[name];
      if (isSetting(s)) return settingList(s);
      if (!machineSource(s) || !cache.values || cache.machine !== key() || !has(cache.values, name)) return null;
      return cache.values[name];
    }

    function listsNow() {
      const out = {};
      Object.keys(sourcesOf()).forEach((n) => { out[n] = list(n); });
      return out;
    }

    function staleLists() {
      cache.stale = true;
    }

    /** A model finished downloading on the machine (the agent and background.py log 「已下载」): read the lists again. */
    function watchLog(log) {
      const machine = key();
      const lines = Array.isArray(log) ? log.filter(Array.isArray) : [];
      if (cache.logMachine !== machine) {
        cache.logMachine = machine;
        cache.logTs = 0;
      }
      const last = lines.length ? num(lines[lines.length - 1][0]) : 0;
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

    let jobList = null;
    let saveTimer = null;

    function jobs() {
      if (!jobList) {
        let saved = null;
        try { saved = JSON.parse(sessionStorage.getItem(JOBS_KEY) || '[]'); } catch (_) { saved = null; }
        jobList = (Array.isArray(saved) ? saved : []).filter((j) => isObj(j) && typeof j.id === 'string' && j.id && typeof j.machine === 'string' && j.machine);
        jobList.forEach((j) => {
          j.files = Array.isArray(j.files) ? j.files.filter((f) => isObj(f) && typeof f.filename === 'string') : [];
          if (!isObj(j.texts)) j.texts = {};
          if (!isObj(j.labels)) j.labels = {};
          if (!isObj(j.meta)) j.meta = {};
        });
      }
      return jobList;
    }

    function saveNow() {
      clearTimeout(saveTimer);
      saveTimer = null;
      const list = jobs();
      if (list.length > JOBS_MAX) list.length = JOBS_MAX;
      try { sessionStorage.setItem(JOBS_KEY, JSON.stringify(list)); } catch (_) { /* for this visit only */ }
    }

    /** Progress comes many times a second: saved at most every 1.5 s (a reload saves at once, see flush). */
    function saveSoon() {
      if (!saveTimer) saveTimer = setTimeout(saveNow, 1500);
    }

    const flush = () => { if (jobList) saveNow(); };
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('beforeunload', flush);
      window.addEventListener('pagehide', flush);
    }

    const machineJobs = () => jobs().filter((j) => j.machine === key());
    const openJobs = () => machineJobs().filter((j) => j.status === 'queued' || j.status === 'running');
    /** A done job whose files (or, on a page without file outputs, texts) never came over the socket. */
    const needsHistory = (j) => !j.files.length && (fileOutputs().length > 0 || !Object.keys(j.texts).length);

    function removeJob(job) {
      const list = jobs();
      const i = list.indexOf(job);
      if (i < 0) return;
      list.splice(i, 1);
      saveNow();
      page.jobChanged(null, true);
    }

    /** 「清掉已结束的」: the selected machine's jobs that are over. */
    function clearJobs() {
      const list = jobs();
      const machine = key();
      const keep = list.filter((j) => j.machine !== machine || j.status === 'queued' || j.status === 'running');
      list.splice(0, list.length, ...keep);
      saveNow();
      page.jobChanged(null, true);
    }

    function jobCtx(mode, index, count) {
      const s = stamp();
      const outs = fileOutputs();
      const pending = !autoKeep() && (!outs.length || outs.some((o) => o.pending !== false));
      return { index: index || 0, count: count || 1, stamp: s, prefix: `${pending ? NEW_DIR : 'gen'}/${mode}_${s}` };
    }

    // ---------- submitting ----------

    /** The parts of a build result the runner relies on (a bad result is a bug of build.js). */
    function checkBuilt(built) {
      if (!isObj(built)) throw bug('build() 没有返回结果');
      const prompt = built.prompt;
      if (!isObj(prompt) || !Object.keys(prompt).length) throw bug('build() 没有返回 prompt（ComfyUI 的工作流）');
      Object.entries(prompt).forEach(([id, n]) => {
        if (!isObj(n) || typeof n.class_type !== 'string' || !n.class_type) throw bug(`prompt 里的「${id}」不是节点（没有 class_type）`);
      });
      const node = (id) => (typeof id === 'string' || typeof id === 'number') && has(prompt, String(id));
      const given = built.labels == null ? {} : built.labels;
      if (!isObj(given)) throw bug('labels 应该是 {节点 id: 进度文字}');
      Object.keys(given).forEach((id) => { if (!node(id)) throw bug(`labels 里的「${id}」不是工作流里的节点`); });
      const outs = built.outputs == null ? {} : built.outputs;
      if (!isObj(outs)) throw bug('outputs 应该是 {输出 id: 节点 id}');
      const outputs = {};
      Object.entries(outs).forEach(([o, id]) => {
        if (!node(id)) throw bug(`outputs.${o} 指向的「${id}」不是工作流里的节点`);
        outputs[o] = String(id);
      });
      // what the progress says while a node runs: build's label, else the page's, else the node type
      const progress = isObj(spec().progress) ? spec().progress : {};
      const stages = isObj(progress.stages) ? progress.stages : {};
      const labels = {};
      Object.entries(prompt).forEach(([id, n]) => {
        const l = given[id];
        const st = has(stages, n.class_type) ? stages[n.class_type] : null;
        labels[id] = (typeof l === 'string' && l) || (typeof st === 'string' && st) || n.class_type;
      });
      return { labels, outputs };
    }

    const metaOf = (given, job) => buildMeta(spec(), plugin, given, job, bug);

    async function submit(built, job) {
      const j = isObj(job) ? job : {};
      const machine = key();
      if (!machine) throw new Error(`先在上面选一台运行「${pluginName()}」的机器`);
      const { labels, outputs } = checkBuilt(built);
      const meta = metaOf(built.meta, j);
      connect(); // the socket should be there when ComfyUI starts reporting
      const r = await call('POST', '/prompt', {
        prompt: built.prompt,
        client_id: clientId(),
        extra_data: { extra_pnginfo: { colab_grabber: meta }, preview_method: built.preview === false ? 'none' : 'latent2rgb' },
      }, machine);
      if (!isObj(r) || typeof r.prompt_id !== 'string' || !r.prompt_id) throw new Error('ComfyUI 没有返回任务编号');
      const rec = {
        id: r.prompt_id, machine, mode: typeof j.mode === 'string' ? j.mode : meta.mode, number: Number.isFinite(r.number) ? r.number : null,
        at: now(), status: 'queued', meta, labels, outputs, files: [], texts: {},
      };
      record(rec);
      connect();
      return { id: rec.id, number: rec.number, job: rec };
    }

    /**
     * A workflow that only reports text (the prompt's 扩写 with the machine's model), on the selected
     * machine: not a job of the list. Another client id, so its progress stays off the page's socket; its
     * history is polled. Resolves to the text of `node` (a PreviewAny).
     */
    async function runText(prompt, node, { timeoutMs = 600000 } = {}) {
      const machine = key();
      if (!machine) throw new Error(`先在上面选一台运行「${pluginName()}」的机器`);
      const r = await call('POST', '/prompt', { prompt, client_id: `${clientId()}-text` }, machine);
      if (!isObj(r) || typeof r.prompt_id !== 'string' || !r.prompt_id) throw new Error('ComfyUI 没有返回任务编号');
      const id = r.prompt_id;
      const end = now() + timeoutMs;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        let h = null;
        try { h = await call('GET', `/history/${enc(id)}`, undefined, machine); } catch (_) { h = null; }
        const e = isObj(h) ? h[id] : null;
        if (isObj(e)) {
          const o = isObj(e.outputs) ? e.outputs[String(node)] : null;
          if (isObj(o) && o.text != null) return [].concat(o.text).join('');
          const st = isObj(e.status) ? e.status : {};
          const msgs = (Array.isArray(st.messages) ? st.messages : []).filter(Array.isArray);
          const err = msgs.find((x) => x[0] === 'execution_error');
          if (err) throw new Error(errText(err[1]) || '机器上的扩写出错了');
          if (st.status_str === 'error') throw new Error('机器上的扩写出错了');
          if (st.completed) throw new Error('机器上的扩写没有返回文字');
        }
        if (now() > end) {
          call('POST', '/interrupt', { prompt_id: id }, machine).catch(() => {});
          throw new Error(`机器上的扩写 ${Math.round(timeoutMs / 60000)} 分钟还没有结束，已经停下`);
        }
      }
    }

    function record(job) {
      const list = jobs();
      list.unshift(job);
      if (list.length > JOBS_MAX) list.length = JOBS_MAX;
      if (job.machine === key() && typeof page.select === 'function') page.select(null); // the stage follows the new job
      // with nothing in front of it, a job starts (and may end) before the answer to its request is here
      const told = early.get(job.id);
      early.delete(job.id);
      if (told) told.forEach(({ m, at }) => apply(job, m, at));
      saveNow();
      page.jobChanged(job, true);
    }

    // ---------- progress: ComfyUI's WebSocket ----------

    const sock = { ws: null, machine: '', timer: null, delay: 1000, preview: null, queue: null };
    const early = new Map(); // prompt id -> [{m, at}] reported before the job was recorded

    function connect() {
      const machine = key();
      if (!machine || !ready()) return;
      if (sock.ws && sock.machine === machine && sock.ws.readyState <= 1) return;
      closeSocket();
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}${base(machine)}/ws?clientId=${enc(clientId())}`);
      ws.binaryType = 'arraybuffer';
      sock.ws = ws;
      sock.machine = machine;
      ws.onopen = () => {
        if (sock.ws !== ws) return;
        sock.delay = 1000;
        recover().catch(() => {});
      };
      ws.onmessage = (ev) => {
        if (sock.ws !== ws) return;
        if (typeof ev.data !== 'string') {
          onBinary(ev.data);
          return;
        }
        let m = null;
        try { m = JSON.parse(ev.data); } catch (_) { return; }
        if (isObj(m)) onMessage(m);
      };
      ws.onclose = () => {
        if (sock.ws !== ws) return;
        sock.ws = null;
        retry();
      };
    }

    function retry() {
      clearTimeout(sock.timer);
      sock.timer = null;
      if ((visible() || openJobs().length) && ready()) {
        sock.timer = setTimeout(connect, sock.delay);
        sock.delay = Math.min(sock.delay * 2, 30000);
      }
    }

    function closeSocket() {
      clearTimeout(sock.timer);
      sock.timer = null;
      const ws = sock.ws;
      sock.ws = null;
      if (ws) {
        try { ws.close(); } catch (_) { /* closing anyway */ }
      }
    }

    function close() {
      closeSocket();
      dropPreview();
      if (sock.queue !== null) {
        sock.queue = null;
        page.queue(null);
      }
    }

    function onMessage(m) {
      const d = isObj(m.data) ? m.data : {};
      if (m.type === 'status') {
        const info = isObj(d.status) ? d.status.exec_info : null;
        const n = isObj(info) && Number.isFinite(info.queue_remaining) ? info.queue_remaining : null;
        sock.queue = n;
        page.queue(n);
        return;
      }
      // newer servers send more (progress_state, execution_cached, ...): what is not known is skipped in apply
      if (typeof d.prompt_id !== 'string' || !d.prompt_id) return;
      const job = jobs().find((j) => j.id === d.prompt_id && j.machine === sock.machine);
      if (job) {
        apply(job, m);
        return;
      }
      // a prompt of this tab whose answer is not here yet (or someone else's): kept a moment for submit
      let told = early.get(d.prompt_id);
      if (!told) {
        if (early.size >= EARLY_IDS) early.clear();
        told = [];
        early.set(d.prompt_id, told);
      }
      if (told.length < EARLY_MSGS) told.push({ m, at: now() });
    }

    const labelOf = (job, d) => {
      const l = isObj(job.labels) ? job.labels : {};
      return (d.node != null && l[d.node]) || (d.display_node != null && l[d.display_node]) || '';
    };

    function apply(job, m, at) {
      const d = isObj(m.data) ? m.data : {};
      const t = at || now();
      let full = false;
      switch (m.type) {
        case 'execution_start':
          Object.assign(job, { status: 'running', started: t, stage: '准备', value: 0, max: 0 });
          full = true;
          break;
        case 'executing':
          // older servers end a prompt this way; newer ones send it after success, error and interrupt too
          if (d.node == null) {
            finish(job, t);
            return;
          }
          full = job.status !== 'running';
          Object.assign(job, { status: 'running', stage: labelOf(job, d) || job.stage, value: 0, max: 0 });
          break;
        case 'progress':
          full = job.status !== 'running';
          Object.assign(job, { status: 'running', stage: labelOf(job, d) || job.stage, value: num(d.value), max: num(d.max) });
          break;
        case 'executed':
          take(job, d.node, d.display_node, d.output);
          full = true;
          break;
        case 'execution_success':
          finish(job, t);
          return;
        case 'execution_error':
          end(job, 'error', t, errText(d) || '出错了');
          full = true;
          break;
        case 'execution_interrupted':
          end(job, 'cancelled', t);
          full = true;
          break;
        default:
          return;
      }
      saveSoon();
      page.jobChanged(job, full);
    }

    function end(job, status, t, error) {
      job.status = status;
      if (error !== undefined) job.error = error;
      job.ended = t || now();
      dropPreview(job.id);
    }

    /** A finished job's first new file goes on the stage, unless the user is looking at another one. */
    function showResult(job) {
      if (job.machine !== key() || typeof page.select !== 'function') return;
      if (typeof page.selected === 'function' && page.selected()) return;
      const f = job.files.find((x) => isPending(x) && !x.verdict);
      if (f) page.select(outPath(f));
    }

    function finished(job) {
      saveNow();
      showResult(job);
      if (typeof page.jobFinished === 'function') page.jobFinished(job);
      page.jobChanged(job, true);
    }

    /** Only a job still on its way finishes: an error or a cancel is not turned into done by the `executing` after it. */
    function finish(job, t) {
      if (job.status !== 'queued' && job.status !== 'running') return;
      job.status = 'done';
      job.ended = t || now();
      dropPreview(job.id);
      finished(job);
      // the socket was away when the files were reported: the history has them
      if (needsHistory(job)) syncJob(job).then(() => finished(job));
    }

    /** The text output a node's text goes to: the one build mapped to it, else the page's only text output. */
    function textOutputOf(job, node, display) {
      const map = isObj(job.outputs) ? job.outputs : {};
      const ids = Object.keys(map);
      const hit = ids.find((id) => String(map[id]) === String(node)) || (display != null ? ids.find((id) => String(map[id]) === String(display)) : undefined);
      if (hit) return hit;
      const texts = (spec().outputs || []).filter((o) => isObj(o) && o.type === 'text' && o.id).map((o) => o.id);
      return texts.length === 1 && !ids.includes(texts[0]) ? texts[0] : null;
    }

    /** A node's ui output: its saved files (once each, keeping what this tab knows of them) and its text. */
    function take(job, node, display, o, before) {
      if (!isObj(o)) return;
      filesOf(o).forEach((f) => {
        if (job.files.some(sameFile(f))) return;
        const known = before && before.find(sameFile(f));
        job.files.push(known ? { ...f, ...known } : f);
      });
      if (o.text != null) {
        const id = textOutputOf(job, node, display);
        if (id) job.texts[id] = [].concat(o.text).join('');
      }
    }

    function onBinary(buf) {
      if (Object.prototype.toString.call(buf) !== '[object ArrayBuffer]' || buf.byteLength < 9) return;
      const dv = new DataView(buf);
      if (dv.getUint32(0) !== 1) return; // 1 = a preview picture
      const running = jobs().find((j) => j.machine === sock.machine && j.status === 'running');
      if (!running || running.machine !== key()) return;
      const type = dv.getUint32(4) === 2 ? 'image/png' : 'image/jpeg';
      const url = URL.createObjectURL(new Blob([buf.slice(8)], { type }));
      const old = sock.preview;
      sock.preview = { url, job: running.id };
      page.preview(running.id, url);
      if (old) URL.revokeObjectURL(old.url);
    }

    function dropPreview(jobId) {
      const p = sock.preview;
      if (!p || (jobId && p.job !== jobId)) return;
      sock.preview = null;
      page.preview(p.job, null);
      URL.revokeObjectURL(p.url);
    }

    // ---------- cancel, and what became of jobs while nobody listened ----------

    async function cancel(job) {
      if (job.status === 'running') {
        // the interrupt is reported over the socket (execution_interrupted)
        await call('POST', '/interrupt', { prompt_id: job.id }, job.machine);
      } else if (job.status === 'queued') {
        await call('POST', '/queue', { delete: [job.id] }, job.machine);
        end(job, 'cancelled');
      }
      saveNow();
      page.jobChanged(job, true);
    }

    /** One job's history: its files and text, and how it ended. */
    async function syncJob(job) {
      let h = null;
      try { h = await call('GET', `/history/${enc(job.id)}`, undefined, job.machine); } catch (_) { return; }
      const e = isObj(h) ? h[job.id] : null;
      if (!isObj(e)) {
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
      Object.entries(isObj(e.outputs) ? e.outputs : {}).forEach(([node, o]) => take(job, node, undefined, o, before));
      const st = isObj(e.status) ? e.status : {};
      const msgs = (Array.isArray(st.messages) ? st.messages : []).filter(Array.isArray);
      const err = msgs.find((x) => x[0] === 'execution_error');
      // an interrupted prompt's status_str is 'error' as well: its message tells the two apart
      if (err) Object.assign(job, { status: 'error', error: errText(err[1]) || '生成失败' });
      else if (msgs.some((x) => x[0] === 'execution_interrupted')) job.status = 'cancelled';
      else if (st.status_str === 'error') Object.assign(job, { status: 'error', error: '生成失败' });
      else job.status = 'done';
      job.ended = job.ended || now();
      dropPreview(job.id);
    }

    async function recover(given) {
      const machine = key();
      if (!machine) return;
      const open = (Array.isArray(given) ? given : jobs()).filter((j) => j.machine === machine
        && (j.status === 'queued' || j.status === 'running' || (j.status === 'done' && needsHistory(j))));
      if (!open.length) return;
      let q = null;
      try { q = await call('GET', '/queue', undefined, machine); } catch (_) { return; }
      const ids = (k) => new Set((isObj(q) && Array.isArray(q[k]) ? q[k] : []).map((x) => (Array.isArray(x) ? x[1] : null)));
      const running = ids('queue_running');
      const queued = ids('queue_pending');
      const gone = [];
      open.forEach((j) => {
        if (running.has(j.id)) j.status = 'running';
        else if (queued.has(j.id)) j.status = 'queued';
        else gone.push(j);
      });
      // each job's history on its own, all at once
      await Promise.all(gone.map(syncJob));
      saveNow();
      if (key() === machine) page.jobChanged(null, true);
    }

    // ---------- files going in ----------

    const verified = new Map(); // "machine|rel" -> the name a 素材库 upload has on that machine

    async function fetchFile(url, filename) {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (res.status === 401) loginExpired();
      if (!res.ok) throw new Error(`读取${KINDS.image.includes(extOfName(filename)) ? '图片' : '文件'}失败（HTTP ${res.status}）`);
      const blob = await res.blob();
      const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : MIME[extOfName(filename)] || 'application/octet-stream';
      return new File([blob], filename || 'file', { type });
    }

    async function upload(file, as, machine) {
      const fd = new FormData();
      fd.append('image', file, as ? as.filename : await contentName(file));
      if (as && as.subfolder) fd.append('subfolder', as.subfolder);
      fd.append('type', 'input');
      fd.append('overwrite', 'false');
      const r = await call('POST', '/upload/image', fd, machine);
      if (!isObj(r) || typeof r.name !== 'string' || !r.name) throw new Error('ComfyUI 没有返回上传后的文件名');
      return r.subfolder ? `${r.subfolder}/${r.name}` : r.name;
    }

    /** ComfyUI's input folder is the 素材库's uploads (the plugin's uploads sync): a file there is used by its name. */
    async function useUpload(rel, mtime) {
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

    async function prepareFile(item) {
      if (typeof item === 'string' && item) return item;
      if (!isObj(item)) throw new Error('没有要上传的文件');
      const lib = typeof item.lib === 'string' && item.lib ? item.lib
        : typeof item.path === 'string' && /^(uploads|generated)\//.test(item.path) ? item.path : '';
      if (lib.startsWith('uploads/')) return useUpload(lib.slice('uploads/'.length), item.mtime);
      if (typeof item.name === 'string' && item.name) return item.name;
      if (item.file) return upload(item.file);
      if (lib) return upload(await fetchFile(libFile(lib, item.mtime), lib.split('/').pop()));
      if (typeof item.src === 'string' && item.src) {
        const u = new URL(item.src, location.href);
        return upload(await fetchFile(item.src, item.filename || u.searchParams.get('filename') || u.pathname.split('/').pop()));
      }
      throw new Error('没有要上传的文件');
    }

    // ---------- addresses of files ----------

    function viewUrl(f, type) {
      const file = typeof f === 'string' ? splitPath(f) : isObj(f) ? f : {};
      return `${base()}/api/view?filename=${enc(file.filename || '')}&subfolder=${enc(file.subfolder || '')}&type=${enc(file.type || type || 'output')}`;
    }

    const fileUrl = (file, size) => (typeof file === 'string' ? viewUrl(file) : pf.fileUrl(file, size));
    const url = { ...pf.url, inputView: (name) => viewUrl(name, 'input'), fileView: (f) => viewUrl(f) };

    function dispose() {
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
      lists, connect, close, prepareFile, submit, cancel, recover, fileUrl,
      list, listsNow, staleLists, watchLog, runText,
      get jobs() { return jobs(); },
      machineJobs, jobCtx, removeJob, clearJobs, saveJobs: saveNow,
      pending, waiting, loadPending, libraryChanged, decide, stageError,
      waitingLoaded: pf.waitingLoaded, isDecided: pf.isDecided,
      url, base, outPath, libPath, relPath, keptPath, isPending,
      dispose,
    };
  }

  // ---------- the http runner (docs/architecture.md) ----------

  const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE'];
  const HTTP_BODY_MAX = 50 * 1024 * 1024;
  const HTTP_JSON_MAX = 4 * 1024 * 1024;
  const HTTP_TEXT_MAX = 1024 * 1024;
  const POLL_MIN = 250;
  const POLL_MAX = 10000;
  const POLL_STATE_MAX = 4096;
  const RETRY_MAX = 30000;
  const LOST_TEXT = '任务找不到了（服务可能重启过）';

  function httpRunner(page) {
    const plugin = String(page.plugin || '');
    const JOBS_KEY = `cg-page:${plugin}:jobs`;
    const spec = () => (isObj(page.spec) ? page.spec : {});
    const key = () => String((typeof page.machineKey === 'function' && page.machineKey()) || '');
    const ready = () => typeof page.ready === 'function' && !!page.ready();
    const pluginName = () => (typeof page.pluginName === 'function' && page.pluginName()) || plugin;
    const visible = () => !!(typeof page.visible === 'function' ? page.visible() : page.visible);
    const base = (machine) => baseOf(machine === undefined ? key() : machine, plugin);
    const bug = (detail) => Object.assign(new Error(`「${pluginName()}」的 build.js 出错：${detail}`), { kind: 'bug' });
    const fileOutputs = () => (spec().outputs || []).filter((o) => isObj(o) && FILE_OUTPUTS.includes(o.type));
    let disposed = false;

    /** Where the service shows a file the panel has not got yet: http.view with {file}, '' without it. */
    function viewUrl(f) {
      const view = isObj(spec().http) && typeof spec().http.view === 'string' ? spec().http.view : '';
      if (!view) return '';
      const file = typeof f === 'string' ? splitPath(f) : isObj(f) ? f : {};
      const path = file.subfolder ? `${file.subfolder}/${file.filename}` : String(file.filename || '');
      return base() + view.replace('{file}', path.split('/').map(enc).join('/'));
    }

    const pf = PendingFiles(page, {
      plugin, key, visible, jobs: () => jobs(), save: () => saveNow(), viewUrl, kindKey: 'audio', unit: '个', thing: '文件',
    });
    const { pending, waiting, loadPending, libraryChanged, decide, stageError, libPath, relPath, keptPath } = pf;

    // ---------- requests ----------

    /** A request path of build.js or parse: same origin, under this plugin's base. */
    function resolvePath(path, machine) {
      const b = base(machine);
      if (typeof path !== 'string' || !path.startsWith('/')) throw bug(`path「${String(path)}」要以 / 开头`);
      let u = null;
      try { u = new URL(b + path, location.origin); } catch (_) { throw bug(`path「${path}」不是有效的地址`); }
      if (u.origin !== location.origin || !u.pathname.startsWith(`${new URL(`${b}/`, location.origin).pathname}`)) {
        throw bug(`path「${path}」超出了插件自己的地址`);
      }
      return u.pathname + u.search;
    }

    function checkRequest(req, machine) {
      if (!isObj(req)) throw bug('request 应该是 {method, path, json | form}');
      const method = String(req.method || 'POST').toUpperCase();
      if (!HTTP_METHODS.includes(method)) throw bug(`method 只能是 ${HTTP_METHODS.join('、')}`);
      const path = resolvePath(req.path, machine);
      const headers = {};
      if (req.headers != null) {
        if (!isObj(req.headers) || Object.keys(req.headers).length > 10) throw bug('headers 最多 10 个，写成 {名字: 值}');
        Object.entries(req.headers).forEach(([k, v]) => {
          if (!/^(accept|x-[a-z0-9-]+)$/i.test(k)) throw bug(`headers 里的「${k}」不能用：只能是 Accept 和以 X- 开头的名字`);
          headers[k] = String(v);
        });
      }
      if (req.json !== undefined && req.form !== undefined) throw bug('json 和 form 只能写一个');
      if ((req.json !== undefined || req.form !== undefined) && (method === 'GET' || method === 'DELETE')) throw bug(`${method} 不能带内容`);
      if (req.form !== undefined && !isObj(req.form)) throw bug('form 应该是 {字段: 值}');
      return { method, path, headers, json: req.json, form: req.form };
    }

    /** The bytes of a file input's item: the local File, or the 素材库's copy. */
    async function inputBlob(values, input, index) {
      const hook = typeof page.fileItem === 'function' ? page.fileItem(input, index) : undefined;
      const list = isObj(values) && Array.isArray(values[input]) ? values[input] : [];
      const item = hook !== undefined ? hook : list[index];
      if (item === undefined || item === null) throw bug(`form 里的 {input: '${input}', index: ${index}} 没有这个文件`);
      if (item.file && typeof item.file.arrayBuffer === 'function') return { blob: item.file, name: item.file.name || item.name || 'file' };
      const lib = typeof item === 'string' ? `uploads/${item}` : typeof item.lib === 'string' && item.lib ? item.lib
        : typeof item.name === 'string' && item.name ? `uploads/${item.name}` : '';
      if (!lib) throw bug(`form 里的 {input: '${input}'} 的文件没有名字`);
      const res = await fetch(libFile(lib, isObj(item) ? item.mtime : 0), { credentials: 'same-origin' });
      if (res.status === 401) throw authError();
      if (!res.ok) throw new Error(`读取文件失败（HTTP ${res.status}）`);
      return { blob: await res.blob(), name: lib.split('/').pop() };
    }

    async function bodyOf(r, values) {
      if (r.json !== undefined) {
        let text = '';
        try { text = JSON.stringify(r.json); } catch (e) { throw bug(`json 不能存成 JSON：${e.message}`); }
        if (text === undefined) throw bug('json 不能是空的');
        if (new TextEncoder().encode(text).length > HTTP_BODY_MAX) throw bug('请求内容超过了 50 MB');
        return { body: text, type: 'application/json' };
      }
      if (r.form === undefined) return { body: undefined, type: '' };
      const fd = new FormData();
      let size = 0;
      for (const [name, v] of Object.entries(r.form)) {
        if (v == null) continue;
        if (isObj(v) && typeof v.input === 'string') {
          const { blob, name: fname } = await inputBlob(values, v.input, Number(v.index) || 0);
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
    async function exec(machine, req, values) {
      const r = checkRequest(req, machine);
      const { body, type } = await bodyOf(r, values);
      const opt = { method: r.method, headers: { ...r.headers }, credentials: 'same-origin' };
      if (type) opt.headers['Content-Type'] = type;
      if (body !== undefined) opt.body = body;
      let res = null;
      try {
        res = await fetch(r.path, opt);
      } catch (e) {
        throw Object.assign(new Error('连不上面板或机器上的服务'), { network: true });
      }
      // a lapsed login: 401, or (a GET) the panel sends the browser back to its own page
      if (res.status === 401 || (res.redirected && new URL(res.url, location.href).pathname === '/')) throw authError();
      let text = '';
      try { text = await res.text(); } catch (_) { throw Object.assign(new Error('读服务的回复时断开了'), { network: true }); }
      const headers = {};
      res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      const out = { status: res.status, headers };
      if (/json/i.test(headers['content-type'] || '') && text.length <= HTTP_JSON_MAX) {
        try { out.json = text ? JSON.parse(text) : null; } catch (_) { out.text = text.slice(0, HTTP_TEXT_MAX); }
      } else {
        out.text = text.slice(0, HTTP_TEXT_MAX);
      }
      if (res.status === 503 && isObj(out.json) && typeof out.json.error === 'string') {
        throw Object.assign(new Error(out.json.error), { proxy: true });
      }
      return out;
    }

    // ---------- build.js's parse, in the build box ----------

    const loader = { promise: null, key: '' };
    const buildKey = () => `${plugin}@${((typeof pluginById === 'function' ? pluginById(plugin) : null) || {}).package || ''}`;

    /** The page has loaded build.js already; after a reload (or when another part dropped it) it is loaded here. */
    function loadBuild(k) {
      if (loader.promise && loader.key === k) return loader.promise;
      const name = pluginName();
      const p = (async () => {
        let source = '';
        try {
          const r = await apiRaw('GET', `/api/plugins/${enc(plugin)}/file?path=${enc(spec().build)}`, { text: true });
          if (!r.ok) throw new Error((r.data && r.data.error) || `HTTP ${r.status}`);
          source = String(r.data == null ? '' : r.data);
        } catch (e) {
          throw new Error(`读不到「${name}」的 build.js（${spec().build}）：${e.message}`);
        }
        const res = await BuildBox.load(k, source);
        if (res && res.ok) return true;
        const e = (res && res.error) || { message: '加载失败' };
        throw new Error(e.line ? `「${name}」的 build.js 第 ${e.line} 行有错误：${e.message}` : `「${name}」的 build.js 有错误：${e.message}`);
      })();
      loader.key = k;
      loader.promise = p;
      const clear = () => { if (loader.promise === p) { loader.promise = null; loader.key = ''; } };
      p.then(clear, clear);
      return p;
    }

    const noParse = () => Object.assign(new Error(`「${pluginName()}」的 build.js 没有 parse()：runner: http 要用它读服务的回复`), { kind: 'bug' });

    /** parse(response, ctx) → its result. A user error (cg.error) has kind 'user'; anything else is kind 'bug'. */
    async function runParse(rec, response, poll) {
      const mem = fullCtx.get(rec.id);
      const ctx = {
        plugin, page: spec(), machine: null, lists: listsNow(), settings: {}, dry: false, ...(mem || {}),
        job: rec.ctx || { index: 0, count: 1, stamp: '', prefix: '' }, poll: poll || null, elapsed_ms: Math.max(0, now() - rec.at),
      };
      const k = buildKey();
      const call = () => BuildBox.call(k, 'parse', [response, ctx]);
      try {
        try {
          return await call();
        } catch (e) {
          if (!(e && e.kind === 'missing') || String(e.message).startsWith('没有这个函数')) throw e;
          await loadBuild(k);
          return await call();
        }
      } catch (e) {
        if (e && e.kind === 'user') throw Object.assign(new Error(e.message), { kind: 'user' });
        if (e && e.kind === 'missing' && String(e.message).startsWith('没有这个函数')) throw noParse();
        if (e instanceof Error && e.kind) throw e;
        if (e instanceof Error) throw Object.assign(e, { kind: 'bug' });
        const text = e && e.kind === 'unsupported' ? String(e.message) : `「${pluginName()}」的 build.js 出错${e && e.line ? `（第 ${e.line} 行）` : ''}：${(e && e.message) || e}`;
        throw Object.assign(new Error(text), { kind: 'bug' });
      }
    }

    // ---------- lists {get, pick} ----------

    const cache = { machine: '', sig: '', at: 0, stale: false, values: null, loading: null };
    const sourcesOf = (sources) => {
      const s = sources === undefined ? spec().lists : sources;
      return isObj(s) ? s : {};
    };
    const isSetting = (s) => isObj(s) && typeof s.setting === 'string' && !!s.setting;
    const isGet = (s) => isObj(s) && typeof s.get === 'string' && !!s.get;
    function settingList(s) {
      const v = typeof page.setting === 'function' ? page.setting(s.setting) : undefined;
      if (!Array.isArray(v)) return [];
      return v.filter((x) => isObj(x) && typeof x.filename === 'string' && x.filename && (!s.folder || x.folder === s.folder)).map((x) => x.filename);
    }

    /** An array of strings, an array of objects (obj[pick]), or an object holding one under data or items. */
    function pickList(data, pick) {
      let arr = data;
      if (isObj(data)) arr = Array.isArray(data.data) ? data.data : Array.isArray(data.items) ? data.items : null;
      if (!Array.isArray(arr)) return null;
      const out = [];
      arr.forEach((x) => {
        if (typeof x === 'string') out.push(x);
        else if (isObj(x) && pick && typeof x[pick] === 'string') out.push(x[pick]);
      });
      return Object.freeze(out);
    }

    async function readList(machine, s) {
      try {
        const res = await exec(machine, { method: 'GET', path: s.get });
        return res.status >= 200 && res.status < 300 && res.json !== undefined ? pickList(res.json, s.pick) : null;
      } catch (e) {
        if (e && e.auth) throw e;
        return null;
      }
    }

    function lists(sources, opts) {
      const src = sourcesOf(sources);
      const maxAge = opts && Number.isFinite(opts.maxAge) ? opts.maxAge : 0;
      const machine = key();
      const sig = JSON.stringify(src);
      const settle = (values) => {
        const out = {};
        Object.keys(src).forEach((n) => {
          if (isSetting(src[n])) out[n] = settingList(src[n]);
          else if (isGet(src[n])) out[n] = values && has(values, n) ? values[n] : null;
        });
        return out;
      };
      const want = Object.entries(src).filter(([, s]) => isGet(s));
      if (!want.length) return Promise.resolve(settle({}));
      if (cache.values && cache.machine === machine && cache.sig === sig && !cache.stale && now() - cache.at < maxAge) {
        return Promise.resolve(settle(cache.values));
      }
      if (cache.loading && cache.loading.machine === machine && cache.loading.sig === sig) return cache.loading.promise.then(settle);
      const promise = (async () => {
        const values = {};
        if (machine) await Promise.all(want.map(async ([n, s]) => { values[n] = await readList(machine, s); }));
        else want.forEach(([n]) => { values[n] = null; });
        // lists of a machine that is not selected any more are not kept
        if (key() === machine) Object.assign(cache, { machine, sig, at: now(), stale: false, values });
        return values;
      })().finally(() => { if (cache.loading && cache.loading.promise === promise) cache.loading = null; });
      cache.loading = { machine, sig, promise };
      return promise.then(settle);
    }

    function list(name) {
      const s = sourcesOf()[name];
      if (isSetting(s)) return settingList(s);
      if (!isGet(s) || !cache.values || cache.machine !== key() || !has(cache.values, name)) return null;
      return cache.values[name];
    }

    function listsNow() {
      const out = {};
      Object.keys(sourcesOf()).forEach((n) => { out[n] = list(n); });
      return out;
    }

    const staleLists = () => { cache.stale = true; };
    const watchLog = () => false;

    // ---------- this tab's jobs ----------

    let jobList = null;
    let saveTimer = null;
    const fullCtx = new Map(); // job id -> the build ctx the page gave (not kept over a reload)

    function jobs() {
      if (!jobList) {
        let saved = null;
        try { saved = JSON.parse(sessionStorage.getItem(JOBS_KEY) || '[]'); } catch (_) { saved = null; }
        jobList = (Array.isArray(saved) ? saved : []).filter((j) => isObj(j) && typeof j.id === 'string' && j.id && typeof j.machine === 'string' && j.machine);
        jobList.forEach((j) => {
          j.files = Array.isArray(j.files) ? j.files.filter((f) => isObj(f) && typeof f.filename === 'string') : [];
          if (!isObj(j.texts)) j.texts = {};
          if (!isObj(j.labels)) j.labels = {};
          if (!isObj(j.meta)) j.meta = {};
        });
      }
      return jobList;
    }

    function saveNow() {
      clearTimeout(saveTimer);
      saveTimer = null;
      const l = jobs();
      if (l.length > JOBS_MAX) l.length = JOBS_MAX;
      try { sessionStorage.setItem(JOBS_KEY, JSON.stringify(l)); } catch (_) { /* for this visit only */ }
    }
    const saveSoon = () => { if (!saveTimer) saveTimer = setTimeout(saveNow, 1500); };
    const flush = () => { if (jobList) saveNow(); };
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('beforeunload', flush);
      window.addEventListener('pagehide', flush);
    }

    const machineJobs = () => jobs().filter((j) => j.machine === key());
    const isOpen = (j) => j.status === 'queued' || j.status === 'running';
    const openJobs = () => machineJobs().filter(isOpen);

    function removeJob(job) {
      const l = jobs();
      const i = l.indexOf(job);
      if (i < 0) return;
      stopPoll(job);
      l.splice(i, 1);
      fullCtx.delete(job.id);
      saveNow();
      page.jobChanged(null, true);
    }

    function clearJobs() {
      const l = jobs();
      const machine = key();
      const keep = l.filter((j) => j.machine !== machine || isOpen(j));
      l.splice(0, l.length, ...keep);
      saveNow();
      page.jobChanged(null, true);
    }

    function jobCtx(mode, index, count) {
      const s = stamp();
      const outs = fileOutputs();
      const pend = !autoKeep() && (!outs.length || outs.some((o) => o.pending !== false));
      return { index: index || 0, count: count || 1, stamp: s, prefix: `${pend ? NEW_DIR : 'gen'}/${mode}_${s}` };
    }

    // ---------- following a job ----------

    const polls = new Map(); // job id -> {timer, busy, fails}
    let lastQueue = null;

    function stopPoll(job) {
      const p = polls.get(job.id);
      if (p) clearTimeout(p.timer);
      polls.delete(job.id);
    }

    function schedule(job, ms) {
      if (disposed) return;
      const old = polls.get(job.id);
      if (old) clearTimeout(old.timer);
      const entry = { timer: null, busy: false, fails: old ? old.fails : 0 };
      entry.timer = setTimeout(() => pollNow(job), ms);
      polls.set(job.id, entry);
    }

    function reportQueue(n) {
      const v = Number.isFinite(n) ? n : null;
      if (v === lastQueue) return;
      lastQueue = v;
      page.queue(v);
    }

    function end(job, status, error) {
      stopPoll(job);
      job.status = status;
      if (error !== undefined) job.error = error;
      job.ended = now();
      job.poll = null;
      job.cancel = null;
      fullCtx.delete(job.id);
      if (!jobs().some((j) => isOpen(j) && j.machine === job.machine)) reportQueue(null);
    }

    function showResult(job) {
      if (job.machine !== key() || typeof page.select !== 'function') return;
      if (typeof page.selected === 'function' && page.selected()) return;
      const f = job.files.find((x) => isPending(x) && !x.verdict);
      if (f) page.select(outPath(f));
    }

    function finished(job) {
      saveNow();
      showResult(job);
      if (typeof page.jobFinished === 'function') page.jobFinished(job);
      page.jobChanged(job, true);
    }

    /** A poll or cancel request of parse: the path rule of request.path, a method, nothing else. */
    function pollOf(p, machine, what) {
      if (!isObj(p)) throw bug(`${what} 应该是 {method, path}`);
      const method = String(p.method || 'GET').toUpperCase();
      if (!HTTP_METHODS.includes(method)) throw bug(`${what}.method 只能是 ${HTTP_METHODS.join('、')}`);
      resolvePath(p.path, machine);
      return { method, path: p.path };
    }

    /** Takes one result of parse. Throws a kind 'bug' Error for a result that is not one. */
    function apply(job, r) {
      if (!isObj(r)) throw bug('parse() 没有返回结果');
      if (r.done === true) {
        if (typeof r.error === 'string' && r.error) {
          end(job, 'error', r.error);
        } else if (r.cancelled) {
          end(job, 'cancelled');
        } else {
          (Array.isArray(r.files) ? r.files : []).forEach((f) => {
            const path = isObj(f) && typeof f.file === 'string' ? f.file.replace(/^\/+/, '') : '';
            if (!path || path.split('/').includes('..')) throw bug('parse() 的 files 里每个要是 {kind, file}，file 是服务保存的路径');
            const { subfolder, filename } = splitPath(path);
            const entry = { kind: FILE_OUTPUTS.includes(f.kind) ? f.kind : kindOf(filename, 'audio'), filename, subfolder, type: 'output' };
            if (!job.files.some(sameFile(entry))) job.files.push(entry);
          });
          if (isObj(r.texts)) Object.entries(r.texts).forEach(([id, v]) => { if (v != null) job.texts[id] = String(v); });
          end(job, 'done');
          pending.dirty = true; // the files are on their way to the panel
          finished(job);
          return;
        }
        saveNow();
        page.jobChanged(job, true);
        return;
      }
      if (r.done !== false) throw bug('parse() 要返回 {done: true, …} 或 {done: false, poll: …}');
      const poll = pollOf(r.poll, job.machine, 'poll');
      poll.after_ms = Math.min(POLL_MAX, Math.max(POLL_MIN, Number.isFinite(Number(r.poll.after_ms)) ? Number(r.poll.after_ms) : 1000));
      if (r.poll.state !== undefined) {
        let size = 0;
        try { size = JSON.stringify(r.poll.state).length; } catch (e) { throw bug(`poll.state 不能存成 JSON：${e.message}`); }
        if (size > POLL_STATE_MAX) throw bug('poll.state 超过了 4 KB');
        poll.state = r.poll.state;
      }
      const cancel = r.cancel == null ? null : pollOf(r.cancel, job.machine, 'cancel');
      const was = job.status;
      const queue = Number.isFinite(Number(r.queue)) ? Number(r.queue) : 0;
      job.poll = poll;
      job.cancel = cancel;
      job.queue = queue;
      job.status = queue > 0 ? 'queued' : 'running';
      if (job.status === 'running' && !job.started) job.started = now();
      const pg = isObj(r.progress) ? r.progress : {};
      job.stage = typeof pg.label === 'string' ? pg.label : job.stage || '';
      job.value = num(pg.value);
      job.max = num(pg.max);
      reportQueue(queue);
      schedule(job, poll.after_ms);
      saveSoon();
      page.jobChanged(job, was !== job.status);
    }

    /** What happened to a job's answer: a bug of build.js is the job's error too (the first answer throws it instead). */
    function failWith(job, e) {
      end(job, 'error', e && e.message ? e.message : '出错了');
      saveNow();
      page.jobChanged(job, true);
    }

    async function pollNow(job) {
      const entry = polls.get(job.id);
      if (disposed || !entry || entry.busy || !isOpen(job) || !job.poll) return;
      entry.busy = true;
      try {
        let res = null;
        try {
          res = await exec(job.machine, job.poll);
        } catch (e) {
          if (polls.get(job.id) !== entry) return;
          if (e && e.auth) {
            polls.delete(job.id);
            return;
          }
          if (e && (e.network || e.proxy)) {
            entry.fails += 1;
            entry.busy = false;
            // while the selected machine's service is not ready, connect() starts the polling again
            if (job.machine === key() && !ready()) {
              polls.delete(job.id);
              return;
            }
            schedule(job, Math.min(1000 * 2 ** (entry.fails - 1), RETRY_MAX));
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

    async function submit(built, job) {
      const j = isObj(job) ? job : {};
      const machine = key();
      if (!machine) throw new Error(`先在上面选一台运行「${pluginName()}」的机器`);
      if (!isObj(built) || !isObj(built.request)) throw bug('build() 没有返回 request');
      const meta = buildMeta(spec(), plugin, built.meta, j, bug);
      const rec = {
        id: `h_${stamp()}`, machine, mode: typeof j.mode === 'string' ? j.mode : meta.mode, number: null,
        at: now(), status: 'queued', meta, labels: {}, outputs: {}, files: [], texts: {},
        ctx: { index: j.index || 0, count: j.count || 1, stamp: j.stamp || '', prefix: j.prefix || '' },
      };
      if (isObj(j.ctx)) fullCtx.set(rec.id, { ...j.ctx, job: rec.ctx });
      let res = null;
      try {
        res = await exec(machine, built.request, j.values);
      } catch (e) {
        fullCtx.delete(rec.id);
        throw e;
      }
      // the first answer: a bug of build.js refuses the submit; anything the service said becomes the job
      let r = null;
      let failure = null;
      try {
        r = await runParse(rec, res, null);
      } catch (e) {
        if (e && e.kind === 'user') failure = e;
        else {
          fullCtx.delete(rec.id);
          throw e;
        }
      }
      const list = jobs();
      list.unshift(rec);
      if (list.length > JOBS_MAX) list.length = JOBS_MAX;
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

    async function cancel(job) {
      if (!isOpen(job)) return;
      if (!job.cancel) {
        end(job, 'cancelled');
        saveNow();
        page.jobChanged(job, true);
        if (typeof toast === 'function') toast('这个插件不支持取消：任务会在机器上做完');
        return;
      }
      const res = await exec(job.machine, job.cancel);
      if (res.status >= 400) throw new Error(`取消没有成功（HTTP ${res.status}）`);
      // the next poll reports the end
      schedule(job, 300);
      saveNow();
      page.jobChanged(job, true);
    }

    async function recover(given) {
      const machine = key();
      if (!machine) return;
      const open = (Array.isArray(given) ? given : jobs()).filter((j) => j.machine === machine && isOpen(j));
      await Promise.all(open.map((j) => {
        if (!j.poll) {
          end(j, 'lost', LOST_TEXT);
          return null;
        }
        const e = polls.get(j.id);
        if (e && e.busy) return null;
        stopPoll(j);
        polls.set(j.id, { timer: null, busy: false, fails: 0 });
        return pollNow(j);
      }));
      saveNow();
      if (key() === machine) page.jobChanged(null, true);
    }

    function connect() {
      if (!key() || !ready()) return;
      if (openJobs().some((j) => !polls.has(j.id))) recover().catch(() => {});
    }

    function close() {
      jobs().forEach((j) => { if (isOpen(j)) stopPoll(j); });
      if (lastQueue !== null) reportQueue(null);
    }

    // ---------- files ----------

    async function prepareFile(item) {
      if (typeof item === 'string' && item) return item;
      if (!isObj(item)) throw new Error('没有要上传的文件');
      const lib = typeof item.lib === 'string' && item.lib ? item.lib : '';
      if (lib.startsWith('uploads/')) return lib.slice('uploads/'.length);
      if (typeof item.name === 'string' && item.name) return item.name;
      throw new Error('这个文件还没有传到素材库，先上传再用');
    }

    const url = { ...pf.url, inputView: (name) => libFile(`uploads/${name}`, 0), fileView: (f) => viewUrl(f) };
    const fileUrl = (file, size) => (typeof file === 'string' ? viewUrl(file) : pf.fileUrl(file, size));

    function dispose() {
      disposed = true;
      close();
      polls.forEach((p) => clearTimeout(p.timer));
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
      lists, connect, close, prepareFile, submit, cancel, recover, fileUrl,
      list, listsNow, staleLists, watchLog,
      get jobs() { return jobs(); },
      machineJobs, jobCtx, removeJob, clearJobs, saveJobs: saveNow,
      pending, waiting, loadPending, libraryChanged, decide, stageError,
      waitingLoaded: pf.waitingLoaded, isDecided: pf.isDecided,
      url, base, outPath, libPath, relPath, keptPath, isPending,
      dispose,
    };
  }

  // ---------- the openai-chat runner (docs/architecture.md) ----------

  /**
   * The SSE line rules: chunks split anywhere, LF or CR LF, `:` lines are comments, several
   * `data:` lines of one event join with LF, a blank line dispatches. Returns push(text); onEvent(name, data).
   */
  function sseParser(onEvent) {
    let buf = '';
    let event = '';
    let data = [];
    const line = (l) => {
      if (l === '') {
        if (data.length) onEvent(event || 'message', data.join('\n'));
        event = '';
        data = [];
        return;
      }
      if (l[0] === ':') return;
      const i = l.indexOf(':');
      const field = i < 0 ? l : l.slice(0, i);
      let value = i < 0 ? '' : l.slice(i + 1);
      if (value[0] === ' ') value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    };
    return (chunk) => {
      buf += chunk;
      let i = buf.indexOf('\n');
      while (i >= 0) {
        let l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (l.endsWith('\r')) l = l.slice(0, -1);
        line(l);
        i = buf.indexOf('\n');
      }
    };
  }

  /** A failed answer of the panel: its `{error}` text, else the status. */
  function chatHttpError(status, data) {
    const text = isObj(data) && typeof data.error === 'string' && data.error ? data.error : `面板返回 HTTP ${status}`;
    return Object.assign(new Error(text), { status });
  }

  function authError() {
    if (typeof showLogin === 'function') showLogin();
    return Object.assign(new Error('登录已过期，请重新登录'), { auth: true });
  }

  function openaiChat(page) {
    const plugin = String(page.plugin || '');
    const spec = () => (isObj(page.spec) ? page.spec : {});
    const key = () => String((typeof page.machineKey === 'function' && page.machineKey()) || '');
    const pluginName = () => (typeof page.pluginName === 'function' && page.pluginName()) || plugin;
    const open = new Set(); // AbortControllers of the open streams
    let disposed = false;

    function init(method, body, signal) {
      const o = { method, headers: {}, credentials: 'same-origin' };
      if (body !== undefined) {
        o.headers['Content-Type'] = 'application/json';
        o.body = JSON.stringify(body);
      }
      if (signal) o.signal = signal;
      return o;
    }

    async function readJson(res) {
      const text = await res.text();
      try { return text ? JSON.parse(text) : null; } catch (_) { return null; }
    }

    /** One request with a JSON answer; a refusal throws its text (the Error has .status). */
    async function call(method, path, body) {
      const res = await fetch(`/api/chat${path}`, init(method, body));
      // a lapsed login: 401, or (a GET) the panel sends the browser back to its own page
      if (res.status === 401 || (res.redirected && new URL(res.url, location.href).pathname === '/')) throw authError();
      const data = await readJson(res);
      if (!res.ok) throw chatHttpError(res.status, data);
      return data;
    }

    // ---------- caps ----------

    const capsCache = new Map(); // "machine|deployment" -> Promise<Caps>
    /** Which deployment of the machine: the panel's nonce when the page's machines() carries it, else when it became ready. */
    function deployOf(machine) {
      const ms = typeof page.machines === 'function' ? page.machines() : null;
      const m = Array.isArray(ms) ? ms.find((x) => x && x.key === machine) : null;
      const i = m && m.instance;
      return i ? String(i.nonce || i.deploy || i.ready_at || '') : '';
    }

    function caps(machineKey) {
      const machine = machineKey == null ? key() : String(machineKey);
      const ck = `${machine}|${deployOf(machine)}`;
      const hit = capsCache.get(ck);
      if (hit) return hit;
      // another deployment of this machine: the old answers are of no use
      Array.from(capsCache.keys()).forEach((k) => { if (k.startsWith(`${machine}|`)) capsCache.delete(k); });
      const p = call('GET', `/caps?plugin=${enc(plugin)}&machine=${enc(machine)}`);
      capsCache.set(ck, p);
      p.catch(() => { if (capsCache.get(ck) === p) capsCache.delete(ck); });
      return p;
    }

    // ---------- streams ----------

    async function openStream(method, path, body, signal) {
      const res = await fetch(`/api/chat${path}`, init(method, body, signal));
      if (res.status === 401) throw authError();
      if (!res.ok) throw chatHttpError(res.status, await readJson(res));
      return res;
    }

    /** Reads one response to its end; true when its `done` or `error` came. A body that breaks counts as ended. */
    async function pump(res, handlers, seen) {
      let terminal = false;
      const parse = sseParser((name, data) => {
        let d = null;
        try { d = JSON.parse(data); } catch (_) { return; }
        if (!isObj(d)) return;
        if (typeof d.gen === 'string' && d.gen) seen.gen = d.gen;
        if (name === 'done' || name === 'error') terminal = true;
        const fn = handlers && handlers[name];
        if (typeof fn === 'function') {
          try { fn(d); } catch (e) { console.error(e); }
        }
      });
      try {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          parse(dec.decode(value, { stream: true }));
        }
        parse(dec.decode());
      } catch (_) { /* the network broke: the caller follows the gen */ }
      return terminal;
    }

    const sleep = (ms, signal) => new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });
    const FOLLOW_TRIES = 40;

    /**
     * An answer's stream. `first(signal)` opens it. A stream that ends without done or error is followed again
     * (GET /gens/:gen) after 1 s, doubling up to 15 s; a 404 there means the gen ended: handlers.error({gone: true}).
     */
    async function run(first, handlers, gen0) {
      const ctl = new AbortController();
      open.add(ctl);
      const seen = { gen: gen0 || '' };
      const gone = () => {
        const fn = handlers && handlers.error;
        if (typeof fn === 'function') fn({ gen: seen.gen, gone: true, message: null, error: '这个回答已经结束了，正在重新读取对话' });
      };
      try {
        let res = null;
        try {
          res = await first(ctl.signal);
        } catch (e) {
          if (gen0 && e.status === 404) {
            gone();
            return;
          }
          throw e;
        }
        for (;;) {
          if (await pump(res, handlers, seen)) return;
          if (disposed) return;
          if (!seen.gen) throw new Error('和面板的连接断开了，回答不完整');
          let delay = 1000;
          for (let tries = 0; ; tries += 1) {
            await sleep(delay, ctl.signal);
            if (disposed) return;
            delay = Math.min(delay * 2, 15000);
            try {
              res = await openStream('GET', `/gens/${enc(seen.gen)}`, undefined, ctl.signal);
              break;
            } catch (e) {
              if (disposed) return;
              if (e.status === 404) {
                gone();
                return;
              }
              if (e.auth) throw e;
              if (tries >= FOLLOW_TRIES) throw new Error('和面板的连接断开了，回答不完整');
            }
          }
        }
      } finally {
        open.delete(ctl);
      }
    }

    /** The request body of send, regenerate and edit: this page's plugin and selected machine unless the caller says. */
    const withTarget = (body) => ({ plugin, machine: key(), ...(isObj(body) ? body : {}) });
    const post = (path) => (body, handlers) => run((signal) => openStream('POST', path, withTarget(body), signal), handlers);

    // ---------- options (what `send` carries in `options`) ----------

    const built = { key: '', promise: null };

    function buildText(name, e) {
      if (!e || typeof e !== 'object') return `「${name}」的 build.js 出错：${String(e)}`;
      if (e.kind === 'unsupported') return String(e.message);
      return `「${name}」的 build.js 出错${e.line ? `（第 ${e.line} 行）` : ''}：${e.message}`;
    }

    /** build.js of the installed package in the build box; resolves its key. */
    function ensureBuild() {
      const name = pluginName();
      const pl = typeof pluginById === 'function' ? pluginById(plugin) : null;
      const k = `${plugin}@${(pl && pl.package) || ''}`;
      if (built.key === k && built.promise) return built.promise;
      if (built.key && built.key !== k && typeof BuildBox === 'object') BuildBox.drop(built.key);
      const promise = (async () => {
        let source = '';
        try {
          const r = await apiRaw('GET', `/api/plugins/${enc(plugin)}/file?path=${enc(spec().build)}`, { text: true });
          if (!r.ok) throw new Error((r.data && r.data.error) || `HTTP ${r.status}`);
          source = String(r.data == null ? '' : r.data);
        } catch (e) {
          throw new Error(`读不到「${name}」的 build.js（${spec().build}）：${e.message}`);
        }
        const res = await BuildBox.load(k, source);
        if (res && res.ok) return k;
        const e = (res && res.error) || { message: '加载失败' };
        if (e.kind === 'unsupported') throw new Error(String(e.message));
        throw new Error(e.line ? `「${name}」的 build.js 第 ${e.line} 行有错误：${e.message}。在「插件」页「编辑」里改好后刷新。` : `「${name}」的 build.js 有错误：${e.message}。在「插件」页「编辑」里改好后刷新。`);
      })();
      built.key = k;
      built.promise = promise;
      promise.catch(() => { if (built.promise === promise) { built.key = ''; built.promise = null; } });
      return promise;
    }

    /**
     * form: {mode, values}; ctx: {plugin, page, machine, settings, chat: {thinking, vision, model}} (plugin and page
     * are filled in when missing). → {options}: build.js's `options`, or (no build file) every input of the mode
     * except notes under its id, resolved. A user error of build.js rejects with an Error whose .kind is 'user'
     * (and .input), a bug of build.js with kind 'bug'; both messages are for the user.
     */
    async function options(form, ctx) {
      const f = isObj(form) ? form : {};
      const sp = spec();
      const mode = f.mode || (sp.modes && sp.modes[0] ? sp.modes[0].id : 'chat');
      const values = isObj(f.values) ? f.values : {};
      if (sp.build) {
        const c = { plugin, page: sp, settings: {}, ...(isObj(ctx) ? ctx : {}) };
        const call1 = async () => BuildBox.call(await ensureBuild(), 'build', [{ mode, values }, c]);
        let r = null;
        try {
          try {
            r = await call1();
          } catch (e) {
            // the build box lost the source (another part dropped it): load it again, once
            if (!(e && e.kind === 'missing')) throw e;
            built.key = '';
            built.promise = null;
            r = await call1();
          }
        } catch (e) {
          if (e && e.kind === 'user') throw Object.assign(new Error(e.message), { kind: 'user', input: e.input });
          if (e instanceof Error && !e.kind) throw Object.assign(e, { kind: 'bug' });
          throw Object.assign(new Error(buildText(pluginName(), e)), { kind: 'bug' });
        }
        if (!isObj(r) || !isObj(r.options)) {
          throw Object.assign(new Error(`「${pluginName()}」的 build.js 出错：build() 没有返回 {options: {…}}`), { kind: 'bug' });
        }
        return { options: r.options };
      }
      const inputs = typeof PageGen === 'object' && PageGen.modeInputs
        ? PageGen.modeInputs(sp, mode)
        : (sp.inputs || []).filter((i) => isObj(i) && i.id && i.type !== 'note');
      const out = {};
      inputs.forEach((i) => {
        const v = values[i.id];
        out[i.id] = PageParts.resolve(i, v === null ? undefined : v, page);
      });
      return { options: out };
    }

    // ---------- the rest of the routes ----------

    const cv = (id) => `/conversations/${enc(id)}`;
    const presets = {
      list: async () => { const r = await call('GET', '/presets'); return isObj(r) && Array.isArray(r.items) ? r.items : []; },
      add: (name, system) => call('POST', '/presets', { name, system }),
      patch: (id, fields) => call('PATCH', `/presets/${enc(id)}`, fields),
      remove: async (id) => { await call('DELETE', `/presets/${enc(id)}`); },
    };

    function dispose() {
      disposed = true;
      open.forEach((c) => { try { c.abort(); } catch (_) { /* gone anyway */ } });
      open.clear();
      capsCache.clear();
      if (built.key && typeof BuildBox === 'object') BuildBox.drop(built.key);
      built.key = '';
      built.promise = null;
    }

    return {
      kind: 'openai-chat',
      caps,
      list: ({ q, offset, limit } = {}) => call('GET', `/conversations?q=${enc(q || '')}&offset=${Number(offset) || 0}&limit=${Number(limit) || 50}`),
      load: (id) => call('GET', cv(id)),
      patch: (id, fields) => call('PATCH', cv(id), fields),
      remove: async (id) => { await call('DELETE', cv(id)); },
      send: post('/send'),
      regenerate: post('/regenerate'),
      edit: post('/edit'),
      follow: (gen, handlers) => run((signal) => openStream('GET', `/gens/${enc(gen)}`, undefined, signal), handlers, String(gen)),
      stop: async (gen) => { const r = await call('POST', `/gens/${enc(gen)}/stop`); return isObj(r) ? r.message : null; },
      setActive: (id, mid, n) => call('PATCH', `${cv(id)}/messages/${enc(mid)}`, { active: n }),
      removeMessage: async (id, mid) => { await call('DELETE', `${cv(id)}/messages/${enc(mid)}`); },
      presets,
      options,
      exportUrl: (id) => `/api/chat${cv(id)}/export`,
      fileUrl: (name, size) => `/api/chat/files/${enc(name)}${size ? `?size=${enc(size)}` : ''}`,
      dispose,
    };
  }

  return { comfyui, http: httpRunner, 'openai-chat': openaiChat, clientId, PendingFiles };
})();

// ---------- the build box, parent side (was buildbox.js) ----------

// Parent side of the build box: runs plugins' build.js in a Worker inside a sandboxed frame (design: docs/architecture.md).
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
