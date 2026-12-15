// The chat page's pictures of the box, system prompt with its presets, and parameters (static/chat.js: "pictures of the composer" and
// "the system prompt, presets and parameters"), as actions on the controller's state. The controller hands `createChatExtras` the pieces
// it needs (its store, runner and page) and exposes what comes back as `ctl.extras`; the components (AttachRow, PicTools, Drawer,
// SystemPanel, ParamsPanel, the chips of Thread) call these and read `ctl.extras.store` besides the controller's own.
//
// What it writes into the controller's state: `attach` (the pictures), `newSystem` and `newParams` (a conversation that does not exist
// yet); for one that does it writes `conv.system` / `conv.params` and saves them (800 ms after the last edit, at once when the panel
// closes, the conversation changes or the page goes). The 素材库's pictures come in by `addLibrary` (the picker's 从素材库选 and the page's 拿去对话).
import { createStore, type StoreApi } from 'zustand/vanilla';
import { apiRaw } from '../../../api/client';
import type { PresetsView } from '../../../api/types/chat';
import type { ChatPreset } from '../../../lib/chat/types';
import type { ChatRunner } from '../../../lib/chat';
import {
  SAVE_MS,
  type LibPicItem,
  failedQuietly,
  libPathOf,
  libraryRoom,
  maxPicMb,
  maxPics,
  mergeParams,
  noVision as noVisionOf,
  planFiles,
  planLibrary,
  resetValues,
} from '../../../lib/chatextras';
import { errorText } from '../../../lib/errors';
import { loadForm, modeInputs, type Rec } from '../../../lib/page';
import { isObj } from '../../../lib/page/util';
import { promptDialog, confirmDialog } from '../../../store/dialogs';
import { toast, usePanel } from '../../../store/panel';
import { openLibraryPicker } from '../library/LibraryPicker';
import type { ChatPage, ChatPic, ChatState } from './controller';
import { closeMenu } from './menuState';

export type PanelKind = '' | 'system' | 'params';

export interface ExtrasState {
  /** The panel over the thread that is open. */
  drawer: PanelKind;
  presets: PresetsView;
  /** Grows with each change of the system prompt or the parameters of the conversation shown (they are fields of an object the state holds). */
  rev: number;
  /** Grows when the box of the system prompt must show the text even while it has the focus (a preset was taken). */
  boxSeq: number;
  /** A file is dragged over the box or the thread: the box shows its dashed frame. */
  dropping: boolean;
}

/** What the controller gives: its state and the parts the actions use. */
export interface ExtrasHost {
  get(): ChatState;
  set(patch: Partial<ChatState>): void;
  subscribe(listener: (state: ChatState, prev: ChatState) => void): () => void;
  runner: ChatRunner;
  page: ChatPage;
  isDisposed(): boolean;
}

export interface ChatExtras {
  readonly store: StoreApi<ExtrasState>;
  // pictures
  /** Files from the chooser, a paste or a drop: checked, shown at once, uploaded in the background. */
  addFiles(files: readonly File[], opt?: { pasted?: boolean }): void;
  /** Pictures of the 素材库, referred to by their path (the picker, 拿去对话): how many were added. */
  addLibrary(items: readonly LibPicItem[]): number;
  /** 从素材库选: the picker, for as many pictures as the box still takes. */
  pickFromLibrary(): void;
  removePic(id: number): void;
  setDropping(on: boolean): void;
  /** The model says it cannot see. */
  noVision(): boolean;
  maxPics(): number;
  /** Pictures are still being uploaded. */
  uploading(): boolean;
  // the system prompt and presets
  sysOf(): string;
  setSystem(v: string): void;
  ensurePresets(force: boolean): void;
  applyPreset(pr: ChatPreset): void;
  savePreset(): Promise<void>;
  renamePreset(pr: ChatPreset): Promise<void>;
  overwritePreset(pr: ChatPreset): Promise<void>;
  deletePreset(pr: ChatPreset): Promise<void>;
  // parameters
  hasParams(): boolean;
  /** The form's values for the conversation shown (or the one about to be made). */
  paramValues(): Rec;
  changeParam(id: string, value: unknown): void;
  resetParams(): void;
  // the panel
  togglePanel(kind: 'system' | 'params'): void;
  closePanel(): void;
  /** Only the state: the panel is shut without saving (the parameters panel of a plugin that has none). */
  dropPanel(): void;
  // saving
  flushSettings(): void;
  dispose(): void;
}

export function createChatExtras(host: ExtrasHost): ChatExtras {
  const { get, set, runner, page } = host;
  const store = createStore<ExtrasState>(() => ({ drawer: '', presets: { items: [], loaded: false, loading: false }, rev: 0, boxSeq: 0, dropping: false }));
  const bumpRev = (): void => store.setState((s) => ({ rev: s.rev + 1 }));
  const files = new Map<number, File>(); // the file of a picture that is still uploading
  let seq = 0;
  const pend: Partial<Record<'system' | 'params', { cid: string; value: string | Rec }>> = {};
  const timers: Partial<Record<'system' | 'params', ReturnType<typeof setTimeout>>> = {};
  /** What was sent a moment ago: a reading of the conversation that was asked for before the save reached the panel must not take it back. */
  const sent: Partial<Record<'system' | 'params', { cid: string; value: string | Rec; at: number }>> = {};
  const SENT_MS = 2500;

  // ---------- pictures ----------

  const noVision = (): boolean => noVisionOf(get().caps);
  const limit = (): number => maxPics(get().spec);
  const uploading = (): boolean => get().attach.some((a) => a.uploading);

  const patchPic = (id: number, patch: Partial<ChatPic>): void => {
    const s = get();
    if (s.attach.some((a) => a.id === id)) set({ attach: s.attach.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
  };

  const freeUrl = (a: ChatPic): void => { if (a.url) URL.revokeObjectURL(a.url); };

  function addFiles(list: readonly File[], opt?: { pasted?: boolean }): void {
    const s = get();
    const plan = planFiles(list, { noVision: noVision(), have: s.attach.length, max: limit(), maxMb: maxPicMb(s.spec), pasted: !!opt?.pasted, now: Date.now(), seq });
    plan.toasts.forEach((t) => toast(t, 'error'));
    if (!plan.accepted.length) return;
    const added: ChatPic[] = plan.accepted.map((x) => {
      seq = Math.max(seq, x.id);
      files.set(x.id, x.file);
      return { id: x.id, name: x.name, lib: '', mtime: 0, url: URL.createObjectURL(x.file), uploading: true };
    });
    set({ attach: [...s.attach, ...added] });
    added.forEach((a) => { void uploadPic(a); });
  }

  function addLibrary(items: readonly LibPicItem[]): number {
    const s = get();
    const plan = planLibrary(items, { noVision: noVision(), have: s.attach.map((a) => a.lib).filter(Boolean), haveCount: s.attach.length, max: limit(), seq });
    plan.toasts.forEach((t) => toast(t, 'error'));
    if (!plan.accepted.length) return 0;
    seq = Math.max(seq, ...plan.accepted.map((x) => x.id));
    set({ attach: [...s.attach, ...plan.accepted.map((x): ChatPic => ({ id: x.id, name: x.name, lib: x.lib, mtime: x.mtime, url: '', uploading: false }))] });
    return plan.accepted.length;
  }

  function pickFromLibrary(): void {
    const r = libraryRoom({ noVision: noVision(), have: get().attach.length, max: limit() });
    if (!r.room) { toast(r.toast, 'error'); return; }
    openLibraryPicker({ kind: 'image', room: r.room, sections: ['uploads', 'generated'], onPick: (list) => { addLibrary(list); } });
  }

  async function uploadPic(a: ChatPic): Promise<void> {
    try {
      const f = files.get(a.id);
      if (!f) return;
      const r = await apiRaw('POST', `/api/library/upload?name=${encodeURIComponent(a.name)}`, {
        body: f,
        headers: { 'Content-Type': f.type || 'application/octet-stream' },
      });
      if (host.isDisposed()) return;
      if (!r.ok) throw new Error((isObj(r.data) && typeof r.data['error'] === 'string' && r.data['error']) || `HTTP ${r.status}`);
      files.delete(a.id);
      if (!get().attach.some((x) => x.id === a.id)) return; // taken out meanwhile
      patchPic(a.id, { ...libPathOf(isObj(r.data) ? r.data : null, a.name), uploading: false });
    } catch (e) {
      if (host.isDisposed()) return;
      files.delete(a.id);
      const here = get().attach.find((x) => x.id === a.id);
      if (here) {
        set({ attach: get().attach.filter((x) => x.id !== a.id) });
        freeUrl(here);
      }
      if (!failedQuietly(e, false)) toast(`「${a.name}」没传上：${errorText(e)}`, 'error');
    }
  }

  function removePic(id: number): void {
    const a = get().attach.find((x) => x.id === id);
    if (!a) return;
    set({ attach: get().attach.filter((x) => x.id !== id) });
    files.delete(id);
    freeUrl(a);
  }

  // ---------- saving ----------

  /** A change of the conversation's `system` or `params` is saved SAVE_MS after the last edit. */
  function queueSave(kind: 'system' | 'params', cid: string, value: string | Rec): void {
    pend[kind] = { cid, value };
    clearTimeout(timers[kind]);
    timers[kind] = setTimeout(() => flushOne(kind), SAVE_MS);
  }
  function flushOne(kind: 'system' | 'params'): void {
    clearTimeout(timers[kind]);
    delete timers[kind];
    const q = pend[kind];
    if (!q) return;
    delete pend[kind];
    sent[kind] = { ...q, at: Date.now() };
    const fields = kind === 'system' ? { system: q.value as string } : { params: q.value as Rec };
    runner.patch(q.cid, fields).catch((e: unknown) => { if (!failedQuietly(e, true)) toast(errorText(e), 'error'); });
  }
  /** Nothing is kept for a login that is gone: the requests would only be refused. */
  const dropPending = (): void => {
    (['system', 'params'] as const).forEach((k) => { clearTimeout(timers[k]); delete timers[k]; delete pend[k]; delete sent[k]; });
  };
  const flushSettings = (): void => {
    // the controller is disposed when the login form comes up: its last flush finds the login gone
    if (usePanel.getState().auth !== 'app') { dropPending(); return; }
    flushOne('system');
    flushOne('params');
  };

  // ---------- the system prompt ----------

  const sysOf = (): string => { const s = get(); return s.conv ? s.conv.system || '' : s.newSystem; };

  function setSystem(v: string): void {
    const c = get().conv;
    if (c) {
      c.system = v;
      queueSave('system', c.id, v);
    } else {
      set({ newSystem: v });
    }
    bumpRev();
  }

  // ---------- presets ----------

  const setPresets = (patch: Partial<PresetsView>): void => store.setState((s) => ({ presets: { ...s.presets, ...patch } }));
  const presetFail = (e: unknown): void => { if (!failedQuietly(e, false)) toast(errorText(e), 'error'); };

  function ensurePresets(force: boolean): void {
    const P = store.getState().presets;
    if (P.loading || (P.loaded && !force)) return;
    setPresets({ loading: true });
    runner.presets.list().then(
      (items) => { setPresets({ items: Array.isArray(items) ? items : [] }); },
      (e: unknown) => { presetFail(e); },
    ).then(() => { if (!host.isDisposed()) setPresets({ loading: false, loaded: true }); });
  }

  function applyPreset(pr: ChatPreset): void {
    setSystem(pr.system);
    store.setState((s) => ({ boxSeq: s.boxSeq + 1 }));
    toast(`已用预设「${pr.name}」`);
  }

  const replacePreset = (id: string, next: ChatPreset): void => setPresets({ items: store.getState().presets.items.map((x) => (x.id === id ? { ...x, ...next } : x)) });

  async function savePreset(): Promise<void> {
    const sys = sysOf();
    if (!sys.trim()) { toast('先写一段系统提示词', 'error'); return; }
    const nm = await promptDialog('存为预设', { placeholder: '预设的名字', maxLength: 40, okText: '保存' });
    if (!nm) return;
    try {
      const it = await runner.presets.add(nm, sys);
      setPresets({ items: [...store.getState().presets.items, it] });
      toast(`已存为预设「${nm}」`);
    } catch (e) { presetFail(e); }
  }
  async function renamePreset(pr: ChatPreset): Promise<void> {
    const nm = await promptDialog('改名', { value: pr.name, maxLength: 40, okText: '保存' });
    if (!nm || nm === pr.name) return;
    try { replacePreset(pr.id, await runner.presets.patch(pr.id, { name: nm })); } catch (e) { presetFail(e); }
  }
  async function overwritePreset(pr: ChatPreset): Promise<void> {
    const sys = sysOf();
    if (!sys.trim()) { toast('先写一段系统提示词', 'error'); return; }
    try {
      const next = await runner.presets.patch(pr.id, { system: sys });
      replacePreset(pr.id, next);
      toast(`已用现在的内容覆盖「${pr.name}」`);
    } catch (e) { presetFail(e); }
  }
  async function deletePreset(pr: ChatPreset): Promise<void> {
    if (!(await confirmDialog(`删除预设「${pr.name}」？`, { okText: '删除' }))) return;
    try {
      await runner.presets.remove(pr.id);
      setPresets({ items: store.getState().presets.items.filter((x) => x.id !== pr.id) });
    } catch (e) { presetFail(e); }
  }

  // ---------- parameters ----------

  const hasParams = (): boolean => modeInputs(get().spec, 'chat').length > 0;
  const savedParams = (): unknown => { const s = get(); return s.conv ? s.conv.params : s.newParams; };
  const paramValues = (): Rec => loadForm(get().spec, 'chat', isObj(savedParams()) ? savedParams() : {}, page);

  function storeParams(v: Rec): void {
    const c = get().conv;
    if (c) {
      c.params = v;
      queueSave('params', c.id, v);
    } else {
      set({ newParams: v });
    }
    bumpRev();
  }
  function changeParam(id: string, value: unknown): void {
    storeParams(mergeParams(savedParams(), { ...paramValues(), [id]: value }));
  }
  function resetParams(): void {
    storeParams(resetValues(get().spec, paramValues(), page));
    toast('参数已恢复默认');
  }

  // ---------- the panel ----------

  const setDrawer = (drawer: PanelKind): void => store.setState({ drawer });
  function closePanel(): void {
    setDrawer('');
    flushSettings();
  }
  function togglePanel(kind: 'system' | 'params'): void {
    closeMenu();
    if (store.getState().drawer === kind) { closePanel(); return; }
    setDrawer(kind);
    if (kind === 'system') ensurePresets(true);
  }

  // The conversation shown is read again (a `chat` event: another tab, or the echo of a save of ours) and replaced by what the panel has: an
  // edit that waits to be saved is newer than that and is put back into it, or the panel would show the old words again and the next edit
  // would be made on them.
  const offConv = host.subscribe((s, prev) => {
    const c = s.conv;
    if (!c || c === prev.conv) return;
    const fresh = (k: 'system' | 'params'): { cid: string; value: string | Rec } | undefined => {
      const w = sent[k];
      return pend[k] ?? (w && Date.now() - w.at < SENT_MS ? w : undefined);
    };
    const sys = fresh('system');
    const par = fresh('params');
    if (sys && sys.cid === c.id) c.system = sys.value as string;
    if (par && par.cid === c.id) c.params = par.value as Rec;
    if ((sys && sys.cid === c.id) || (par && par.cid === c.id)) bumpRev();
  });

  // the login is gone (the panel shows its form): saving would only be refused
  const offAuth = usePanel.subscribe((s, prev) => { if (s.auth !== prev.auth && s.auth !== 'app') dropPending(); });

  function dispose(): void {
    offAuth();
    offConv();
    dropPending();
    get().attach.forEach(freeUrl);
    files.clear();
  }

  return {
    store,
    addFiles,
    addLibrary,
    pickFromLibrary,
    removePic,
    setDropping: (on) => { if (store.getState().dropping !== on) store.setState({ dropping: on }); },
    noVision,
    maxPics: limit,
    uploading,
    sysOf,
    setSystem,
    ensurePresets,
    applyPreset,
    savePreset,
    renamePreset,
    overwritePreset,
    deletePreset,
    hasParams,
    paramValues,
    changeParam,
    resetParams,
    togglePanel,
    closePanel,
    dropPanel: () => setDrawer(''),
    flushSettings,
    dispose,
  };
}
