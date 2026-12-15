// The files waiting for the user's verdict, ported from `PendingFiles(page, host)` of static/runners.js (docs/architecture.md
// 6.8): the panel's list (library/pending) joined with this tab's finished jobs', the verdicts, the stage's choice, the
// `library` event handling and the addresses of stored files. The old code was shared by the comfyui and http runners;
// only the http runner uses it here.
import { api } from '../../api/client';
import { toast } from '../../store/panel';
import { whenLive } from '../../store/live';
import { enc, isObj, isPending, kindOf, num, outPath } from './files';
import { libFile, libThumb, libView } from './liburl';
import type { FileSize, HttpJob, HttpPage, HttpUrls, Obj, PendingItem, PendingState, WaitingItem } from './types';

/** Verdicts the panel takes in one request (its limit is 200). */
export const VERDICT_BATCH = 100;
/** The wait between a `library` event and reading the list again. */
export const LIBRARY_WAIT_MS = 1200;

/** What `PendingFiles` takes from the runner that owns it. */
export interface PendingHost {
  plugin: string;
  /** "account/session" of the selected machine. */
  key: () => string;
  /** Every job of this tab (a job file is {kind, filename, subfolder, type}). */
  jobs: () => HttpJob[];
  save: () => void;
  visible: () => boolean;
  /** Where the service shows a file the panel has not got yet, '' when it cannot. */
  viewUrl: (file: unknown) => string;
  /** What `kindOf` falls back on. */
  kindKey: 'images' | 'audio';
  /** '个' */
  unit: string;
  /** '文件' */
  thing: string;
}

export interface PendingFilesApi {
  pending: PendingState;
  waiting: () => WaitingItem[];
  loadPending: () => Promise<void>;
  libraryChanged: (change?: unknown) => void;
  decide: (items: unknown, keep: boolean) => Promise<void>;
  stageError: (path: string) => void;
  dispose: () => void;
  fileUrl: (file: unknown, size?: FileSize) => string;
  url: Omit<HttpUrls, 'inputView' | 'fileView'> & Partial<Pick<HttpUrls, 'inputView' | 'fileView'>>;
  libPath: (rel: string) => string;
  relPath: (lib: string) => string;
  keptPath: (file: unknown) => string | null;
  waitingLoaded: () => boolean;
  isDecided: (path: string) => boolean;
}

/** The files of the panel's list and this tab's jobs (the old `pending.items` of a plugin page). */
export function PendingFiles(page: Pick<HttpPage, 'jobChanged' | 'select'>, host: PendingHost): PendingFilesApi {
  const plugin = host.plugin;
  const key = (): string => host.key();
  const jobs = (): HttpJob[] => host.jobs();
  const saveNow = (): void => host.save();
  const visible = (): boolean => host.visible();
  const libPath = (rel: string): string => `generated/${plugin}/${rel}`;
  const relPath = (lib: string): string => {
    const pre = `generated/${plugin}/`;
    return String(lib).startsWith(pre) ? String(lib).slice(pre.length) : String(lib);
  };
  /** Where a kept file is in the 素材库 (jobs of the legacy page kept it by its path among the outputs). */
  const keptPath = (f: unknown): string | null => {
    if (!isObj(f) || f['verdict'] !== 'keep' || typeof f['kept'] !== 'string' || !f['kept']) return null;
    return /^(generated|uploads)\//.test(f['kept']) ? f['kept'] : libPath(f['kept']);
  };
  const sized = (p: string, m: unknown, size?: FileSize): string => (size === 'thumb' ? libThumb(p, m) : size === 'view' ? libView(p, m) : libFile(p, m));

  function fileUrl(file: unknown, size?: FileSize): string {
    if (!file) return '';
    const f = file as Obj;
    const own = isObj(f['file']) ? f['file'] : file; // a waiting file carries its job's file
    const kept = keptPath(own);
    if (kept) return sized(kept, 0, size);
    if (f['stored']) return sized(libPath(String(f['path'])), f['mtime'], size);
    return host.viewUrl(own);
  }

  const url: PendingFilesApi['url'] = {
    libFile: (p, m) => libFile(p, m),
    libThumb: (p, m) => libThumb(p, m),
    libView: (p, m) => libView(p, m),
    inputThumb: (name) => libThumb(`uploads/${name}`, 0),
    keptThumb: (f) => {
      const p = keptPath(f);
      return p ? libThumb(p, 0) : null;
    },
    keptFile: (f) => {
      const p = keptPath(f);
      return p ? libFile(p, 0) : null;
    },
    keptView: (f) => {
      const p = keptPath(f);
      return p ? libView(p, 0) : null;
    },
  };

  const pending: PendingState = { items: [], loaded: false, loading: false, again: false, dirty: true };
  const decided = new Set<string>(); // paths given a verdict in this tab
  const srcs = new Map<string, string>(); // path -> the address the stage loads it from, kept so it loads once
  let deciding = false;
  let libTimer: ReturnType<typeof setTimeout> | undefined;

  function srcOf(it: WaitingItem): string {
    let src = srcs.get(it.path);
    if (!src) {
      src = it.stored || !it.file ? libFile(libPath(it.path), it.mtime) : host.viewUrl(it.file);
      srcs.set(it.path, src);
    }
    return src;
  }

  /** The files nobody kept or discarded yet, oldest first: the panel's, and this tab's still on their way to it. */
  function waiting(): WaitingItem[] {
    const map = new Map<string, WaitingItem>();
    pending.items.forEach((it) => {
      map.set(it.path, {
        path: it.path,
        name: it.path.split('/').pop() as string,
        at: num(it.mtime) * 1000,
        meta: it.params || null,
        mtime: it.mtime,
        size: it.size,
        width: it.width,
        height: it.height,
        kind: it.kind || kindOf(it.path, host.kindKey),
        stored: true,
        job: null,
        file: null,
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

  async function loadPending(): Promise<void> {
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
      await whenLive();
      const r = await api('GET', `/api/library/pending?plugin=${enc(plugin)}`);
      const sig = (items: PendingItem[]): string => items.map((it) => `${it.path}:${String(it.mtime)}:${String(it.size)}`).join('|');
      // by their path among the outputs, as the jobs know them
      const items = (isObj(r) && Array.isArray(r['items']) ? (r['items'] as unknown[]) : [])
        .filter((it): it is PendingItem => isObj(it) && typeof it['path'] === 'string')
        .map((it) => ({ ...it, path: relPath(it.path) }));
      redraw = !pending.loaded || sig(items) !== sig(pending.items);
      pending.items = items;
      pending.loaded = true;
      // this tab's jobs: which files the panel has by now, which got their verdict elsewhere
      const there = new Set(items.map((it) => it.path));
      const elsewhere = new Set(isObj(r) && Array.isArray(r['decided']) ? (r['decided'] as unknown[]) : []);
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
    } catch {
      pending.dirty = true; // asked again with the next change
    } finally {
      pending.loading = false;
      if (redraw) page.jobChanged(null, true);
      if (pending.again) {
        pending.again = false;
        void loadPending();
      }
    }
  }

  function libraryChanged(change?: unknown): void {
    const c: Obj = isObj(change) ? change : {};
    if (c['section'] && c['section'] !== 'generated') return;
    if (c['plugin'] && c['plugin'] !== plugin) return;
    pending.dirty = true;
    if (!visible()) return;
    clearTimeout(libTimer);
    libTimer = setTimeout(() => void loadPending(), LIBRARY_WAIT_MS);
  }

  /** The user's verdict: kept files stay in the 素材库, discarded ones are deleted (a file still on its way: on arrival). */
  async function decide(items: unknown, keep: boolean): Promise<void> {
    const list = (Array.isArray(items) ? items : []).filter((it): it is Obj & { path: string; name: string } => isObj(it) && !!it['path'] && !!it['name']);
    if (!list.length || deciding) return;
    deciding = true;
    try {
      const machine = key();
      const order = waiting();
      const paths = new Set<string>(list.map((it) => it.path));
      const r: { kept: Record<string, string>; waiting: number } = { kept: {}, waiting: 0 };
      for (let i = 0; i < list.length; i += VERDICT_BATCH) {
        const names = list.slice(i, i + VERDICT_BATCH).map((it) => it.name);
        const part = await api('POST', '/api/library/pending', { plugin, names, keep: !!keep });
        Object.assign(r.kept, (isObj(part) && (part['kept'] as Record<string, string>)) || {});
        r.waiting += (isObj(part) && (part['waiting'] as number)) || 0;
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

  function stageError(path: string): void {
    const it = waiting().find((x) => x.path === path);
    if (!it) return;
    const panel = libFile(libPath(path), it.mtime);
    if (it.stored && srcs.get(path) !== panel) {
      srcs.set(path, panel); // the machine went away; the panel has the file
    } else if (!it.stored && it.job) {
      // nobody has it: the machine went away before the file reached the panel
      it.job.files.forEach((f) => {
        if (outPath(f) === path) f.gone = true;
      });
      saveNow();
    } else {
      pending.dirty = true; // kept or discarded elsewhere meanwhile
      void loadPending();
      return;
    }
    page.jobChanged(null, true);
  }

  function dispose(): void {
    clearTimeout(libTimer);
  }

  return {
    pending,
    waiting,
    loadPending,
    libraryChanged,
    decide,
    stageError,
    dispose,
    fileUrl,
    url,
    libPath,
    relPath,
    keptPath,
    waitingLoaded: () => pending.loaded,
    isDecided: (path) => decided.has(path),
  };
}
