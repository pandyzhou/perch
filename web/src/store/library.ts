// What the 创作 › 素材库 page keeps (the old `LIB` of static/library.js): the filters (remembered in this browser), the list they ask for,
// the choice of several, the upload; and what the page does: load, the `library` event, delete, upload, the meta change.
// It goes with the login. No polling: the list follows the `library` events (one reload 700 ms after the last).
import { create } from 'zustand';
import { api, apiRaw } from '../api/client';
import { errorText } from '../lib/errors';
import {
  DEFAULT_FILTERS, LIB_DELETE_MAX, LIB_FILTERS_KEY, LIB_PAGE, LIB_RELOAD_MS, deleteFailedText, deleteSelectedQuestion, deletedText, libEventConcerns, libPageCount, libQuery,
  loadFilters, uploadContentType, uploadDoneText, uploadErrorText, uploadProgressText, uploadTooBig, uploadTooBigText,
  type LibFilters, type LibItem, type LibSection,
} from '../lib/library';
import { LibraryPages, type LibraryPageData } from '../lib/libraryPages';
import { downloadImages, type LibraryChoice } from '../lib/libraryZip';
import { onStreamEvent } from './events';
import { confirmDialog } from './dialogs';
import { whenLive } from './live';
import { toast, usePanel } from './panel';

/** What the filters list. A new one replaces it when the filters change, so an answer to the old ones is dropped (`id` tells them apart). */
export interface LibList {
  id: number;
  page: number;
  items: LibItem[];
  total: number;
  loading: boolean;
  /** A reload was asked for while one was on its way. */
  again: boolean;
  /** The list may be out of date: the next time the page is shown it loads. */
  dirty: boolean;
  loaded: boolean;
}

export interface LibraryState extends LibFilters {
  list: LibList;
  /** The 创作 tab is on screen and 素材库 is its sub-page. */
  shown: boolean;
  selecting: boolean;
  selected: ReadonlyMap<string, LibraryChoice>;
  packing: string;
  uploading: boolean;
}

let listSeq = 0;
const freshList = (): LibList => ({ id: (listSeq += 1), page: 1, items: [], total: 0, loading: false, again: false, dirty: true, loaded: false });

function savedFilters(): LibFilters {
  try { return loadFilters(localStorage.getItem(LIB_FILTERS_KEY)); } catch { return { ...DEFAULT_FILTERS }; }
}

const initial = (): LibraryState => ({ ...savedFilters(), list: freshList(), shown: false, selecting: false, selected: new Map(), packing: '', uploading: false });

export const useLibrary = create<LibraryState>()(() => initial());

const get = (): LibraryState => useLibrary.getState();
const filtersOf = (s: LibraryState): LibFilters => ({ section: s.section, kind: s.kind, plugin: s.plugin, mine: s.mine });

/** Change the list in place of the same one (the same `id`). */
function patchList(id: number, patch: Partial<LibList>): boolean {
  const l = get().list;
  if (l.id !== id) return false;
  useLibrary.setState({ list: { ...l, ...patch } });
  return true;
}

let pages = new LibraryPages();

function invalidatePages(): void {
  // Pending requests can finish, but can only populate the retired cache.
  pages = new LibraryPages();
}

let reloadTimer: ReturnType<typeof setTimeout> | null = null;
const clearReload = (): void => {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = null;
};

// ---------- filters ----------

function saveFilters(): void {
  try { localStorage.setItem(LIB_FILTERS_KEY, JSON.stringify(filtersOf(get()))); } catch { /* for this visit only */ }
}

/** The filters changed: start over with them. */
export function libSetFilters(patch: Partial<LibFilters>): void {
  clearReload();
  invalidatePages();
  useLibrary.setState({ ...patch, list: freshList(), selected: new Map() });
  saveFilters();
  if (get().shown) void libLoad();
}

// ---------- loading ----------

export async function libLoad(page = get().list.page, refresh = false): Promise<void> {
  const first = get().list;
  const id = first.id;
  if (first.loading) {
    patchList(id, { again: true });
    return;
  }
  if (refresh) {
    clearReload();
    invalidatePages();
  }
  let cache = pages;
  let retryTurn = page !== first.page;
  const filters = filtersOf(get());
  const load = (n: number, rescan = false) => {
    const query = libQuery(filters, (n - 1) * LIB_PAGE, LIB_PAGE);
    return api<LibraryPageData>('GET', `/api/library?${query}${rescan ? '&refresh=1' : ''}`);
  };
  patchList(id, { loading: true });
  try {
    // the list follows the library's events: asked for once their stream is there
    await whenLive();
    // Commit the page number and its contents together. A failed turn leaves the old page intact.
    while (get().list.id === id) {
      cache = pages;
      const { items, total } = await cache.read(page, (n) => load(n, refresh));
      if (pages !== cache) {
        // A change while turning pages should not send the reader back to the old page.
        if (retryTurn && get().shown) {
          retryTurn = false;
          continue;
        }
        return;
      }
      const last = libPageCount(total);
      // Deletion (including in another tab) may have removed the entire last page.
      if (page > last && total > 0) {
        page = last;
        refresh = false;
        continue;
      }
      page = Math.min(page, last);
      patchList(id, { page, items, total, dirty: false, loaded: true });
      if (get().shown && usePanel.getState().stream === 'open') cache.prefetch(page, total, load);
      break;
    }
  } catch (e) {
    if (pages === cache) toast(errorText(e), 'error');
  } finally {
    if (patchList(id, { loading: false })) {
      const l = get().list;
      if (l.again) {
        patchList(id, { again: false });
        void libLoad();
      }
    }
  }
}

/** The 素材库 sub-page was shown or left. */
export function libOnShown(shown: boolean): void {
  if (get().shown === shown) return;
  useLibrary.setState({ shown });
  if (!shown) clearReload();
  else if (get().list.dirty) void libLoad();
}

/** A `library` event: files arrived, were kept, deleted or uploaded. */
export function libOnEvent(change: unknown): void {
  if (!libEventConcerns(change, filtersOf(get()))) return;
  invalidatePages();
  patchList(get().list.id, { dirty: true });
  if (!get().shown) return;
  clearReload();
  reloadTimer = setTimeout(() => { void libLoad(); }, LIB_RELOAD_MS);
}

/** Items that left the panel: out of the list at once. */
export function libForget(paths: readonly string[]): void {
  invalidatePages();
  const gone = new Set(paths);
  const s = get();
  const items = s.list.items.filter((it) => !gone.has(it.path));
  const selected = new Map(s.selected);
  paths.forEach((p) => selected.delete(p));
  useLibrary.setState({ list: { ...s.list, items, total: Math.max(0, s.list.total - (s.list.items.length - items.length)) }, selected });
}

/** The answer of the panel for an item replaces it in the list (title and text may have gone). */
export function libReplace(item: LibItem): void {
  const s = get();
  const i = s.list.items.findIndex((x) => x.path === item.path);
  if (i < 0) return;
  invalidatePages();
  const items = s.list.items.slice();
  items[i] = item;
  useLibrary.setState({ list: { ...s.list, items } });
}

// ---------- delete ----------

/** Delete library items, a request per so many; the machines keep their copies. */
export async function libDelete(paths: readonly string[]): Promise<void> {
  for (let i = 0; i < paths.length; i += LIB_DELETE_MAX) {
    await api('POST', '/api/library/delete', { paths: paths.slice(i, i + LIB_DELETE_MAX) });
  }
}

/** Paths whose delete request is on its way: a second click must not send another (it says so). */
const DELETING = new Set<string>();

/**
 * Delete at once on the page, then tell the server: on a slow link the request may wait behind big pictures, and the page must not
 * look dead meanwhile. A failure puts the items back (reloads the list). `after` runs right after the items left the list (the
 * enlarged view closes there).
 */
export async function libDeleteNow(paths: readonly string[], after?: () => void): Promise<void> {
  const fresh = paths.filter((p) => !DELETING.has(p));
  toast('正在删除…');
  if (!fresh.length) return;
  fresh.forEach((p) => DELETING.add(p));
  libForget(fresh);
  if (after) after();
  try {
    await libDelete(fresh);
    toast(deletedText(fresh.length));
  } catch (e) {
    toast(deleteFailedText(errorText(e)), 'error');
    void libLoad();
  } finally {
    fresh.forEach((p) => DELETING.delete(p));
  }
}

export async function libDeleteSelected(): Promise<void> {
  const paths = Array.from(get().selected.keys());
  if (!paths.length) return;
  if (!(await confirmDialog(deleteSelectedQuestion(paths.length), { okText: '删除' }))) return;
  await libDeleteNow(paths);
}

// ---------- choosing several ----------

export function libSetSelecting(on: boolean): void {
  useLibrary.setState({ selecting: on, selected: new Map() });
}

// Cross-page selections need the original file URL and kind, but not the generation parameters.
function choice({ path, name, kind, mtime }: LibItem): LibraryChoice {
  return { path, name, kind, mtime };
}

export function libToggle(it: LibItem): void {
  const s = get();
  if (!s.selecting) return;
  const selected = new Map(s.selected);
  if (!selected.delete(it.path)) selected.set(it.path, choice(it));
  useLibrary.setState({ selected });
}

export function libSelectAll(): void {
  const { list, selected } = get();
  const next = new Map(selected);
  for (const it of list.items) next.set(it.path, choice(it));
  useLibrary.setState({ selected: next });
}

let download: AbortController | null = null;

export async function libDownloadSelected(): Promise<void> {
  if (download) return;
  const images = Array.from(get().selected.values()).filter((it) => it.kind === 'image');
  if (!images.length) return;
  const controller = new AbortController();
  download = controller;
  try {
    await downloadImages(images, controller.signal, (index) => {
      useLibrary.setState({ packing: `打包中 ${index}/${images.length}` });
    });
    toast(`已打包 ${images.length} 张原图`, 'success');
  } catch (e) {
    if (!controller.signal.aborted) toast(`打包失败：${errorText(e)}`, 'error');
  } finally {
    if (download === controller) {
      download = null;
      useLibrary.setState({ packing: '' });
    }
  }
}

// ---------- uploads ----------

/** One upload run at a time: each file in turn, a toast for each, the list reloaded at the end. */
export async function libUpload(files: ArrayLike<File> | null | undefined): Promise<void> {
  const list = Array.from(files ?? []);
  if (!list.length || get().uploading) return;
  const section: LibSection = 'uploads';
  if (get().section !== section || get().list.page !== 1) libSetFilters({ section });
  useLibrary.setState({ uploading: true });
  let done = 0;
  try {
    for (const f of list) {
      if (uploadTooBig(f.size)) {
        toast(uploadTooBigText(f.name), 'error');
        continue;
      }
      toast(uploadProgressText(done, list.length, f.name));
      const r = await apiRaw('POST', `/api/library/upload?name=${encodeURIComponent(f.name)}`, {
        body: f, headers: { 'Content-Type': uploadContentType(f.type) },
      });
      if (!r.ok) {
        toast(uploadErrorText(f.name, r.data, r.status), 'error');
        continue;
      }
      done += 1;
    }
    if (done) toast(uploadDoneText(done), 'success');
  } catch (e) {
    // the connection broke (or the login ran out): say so, the run ends
    toast(errorText(e), 'error');
  } finally {
    invalidatePages();
    useLibrary.setState({ uploading: false });
    void libLoad();
  }
}

// ---------- the page of the store ----------

onStreamEvent('library', libOnEvent);

// the stream came back: whatever arrived meanwhile (the first connection loads by itself)
usePanel.subscribe((s, prev) => {
  if (s.stream === 'open' && prev.stream !== 'open' && (get().list.loaded || prev.boot !== null)) {
    libOnEvent({ section: '' });
  }
  if (s.stream === 'reconnecting' && prev.stream === 'open') {
    invalidatePages();
    patchList(get().list.id, { dirty: true });
  }
});

// the login runs out or is left: the page starts over (a new login loads again)
usePanel.subscribe((s, prev) => {
  if (s.auth === prev.auth || s.auth === 'app') return;
  clearReload();
  invalidatePages();
  DELETING.clear();
  download?.abort();
  download = null;
  useLibrary.setState(initial());
});
