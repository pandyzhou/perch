// The chat page's controller, one per chat plugin, kept outside the components so that what a page holds (the conversation, the
// list, the text in the box, a rename under way, what was read of the model) outlives them. It is `chatPage()` of static/chat.js
// without the DOM: the state `st` is `store` here, the page object of pagegen.js is `page`, and the module's calls (setShown,
// pluginChanged, machinesChanged, chatChanged, activate, dispose) are methods that the page's component and the panel's store reach.
//
// WHERE THE NEXT BATCHES PLUG IN (also in web/README.md)
//   doSend / stopCurrent / attachRunning / makeHandlers / applyStart / endStream / failStream: below, `doSend` says 这一部分还没有迁移.
//     The streams are `streams` (conversation id -> ChatStream); call `syncStreams()` after every change so that the send button,
//     the list's dots and 「↓ 最新」 follow. `ctl.views` (message id -> the message's redraw) is `ui.views` of the old page:
//     `paintMessage(id)` draws one answer again without touching the others (schedulePaint calls it); `tickThinking` calls the same.
//     reloadOpen must end with attachRunning(fresh), and openConversation with `if (!live) attachRunning(conv)`, as the old ones.
//   F3b (message actions): the footer's `data-slot="actions"` (AssistantMessage.tsx) and the user message's `data-slot="user-actions"`
//     (UserMessage.tsx) are empty; the 「重试」 note button and 导出 call `notMoved()` (regenerate, downloadExport go there).
//   F3c (pictures, system prompt and presets, parameters): the composer's `data-slot="tools"` and `data-slot="attach"` (Composer.tsx),
//     the header's 系统提示词 / 参数 (`togglePanel`), the empty state's `data-slot="chips"` (Thread.tsx); `values()`, `sendExtras()` and
//     `optionsCtx()` of the old page are not here yet (doSend needs them), and so are the page hooks canSend / send / paramsView.
import { createStore, type StoreApi } from 'zustand/vanilla';
import { api } from '../../../api/client';
import type { ChatCaps, ChatEvent, Conversation, ConversationSummary, Plugin, PluginMachine } from '../../../api/types';
import { createChatRunner, type ChatRunner, type ChatRunnerPage } from '../../../lib/chat';
import { NOT_MOVED, LIST_PAGE, canSend, convSig, hintText, thinkingView, type CapsStateName, type ThinkingView } from '../../../lib/chatview';
import { errorText } from '../../../lib/errors';
import { instanceOf, plugBlocker, pluginById } from '../../../lib/plugins';
import { defaultIn, machineList, modeInputs, normalizePage, resolve, type MachineEntry, type PageInput, type PageSpec, type PageView, type SpecLike } from '../../../lib/page';
import { confirmDialog } from '../../../store/dialogs';
import { onStreamEvent } from '../../../store/events';
import { toast, usePanel } from '../../../store/panel';
import { askRedeploy, openDeployDialog } from '../../../store/pluginDialogs';
import { showLogin } from '../../../store/session';
import { navigate } from '../../../router';
import type { MachineBarPage } from '../MachineBar';
import { closeMenu } from './menuState';
import { LAST_KEY, OPEN_KEY, clearDraftOf, draftKey, ls, machineKeyOf, saveDraftOf, ss } from './storage';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What was read of the model on the machine picked (`caps` of the old page). */
export interface CapsView {
  /** The machine and the deployment it was read for ('' before). */
  sig: string;
  state: CapsStateName;
  data: ChatCaps | null;
  error: string;
  /** When the state last changed (a failed reading is tried again after 10 s). */
  at: number;
}

export interface ListView {
  items: ConversationSummary[];
  total: number;
  /** The search text (trimmed) the list was asked with. */
  q: string;
  loaded: boolean;
  loading: boolean;
}

/** A title being typed, in the list's row or in the header. */
export interface RenameView {
  where: 'head' | 'list';
  id: string;
  value: string;
  committing: boolean;
}

/** An answer this tab reads while it runs (`st.streams` of the old page): the next batch fills it. */
export interface ChatStream {
  conv: Conversation;
  msg: Conversation['messages'][number];
  /** The version being written. */
  vi: number;
  gen: string | null | undefined;
  ended: boolean;
  stopping?: boolean;
}

export interface ChatState {
  shown: boolean;
  started: boolean;
  spec: PageSpec;
  /** The machine picked, "account/session" ('' none). */
  machine: string;
  /** The conversation shown; null is a new one. */
  conv: Conversation | null;
  convId: string;
  list: ListView;
  caps: CapsView;
  rename: RenameView | null;
  /** The thinking setting of the conversation that does not exist yet. */
  newThinking: boolean | string;
  /** Between the click on 发送 and the panel's `start`. */
  sending: boolean;
  /** The ids of the conversations whose answer this tab reads. */
  streaming: string[];
  /** What the box holds. */
  text: string;
  /** 「↓ 最新」 shows. */
  latest: boolean;
  /** The phone's list drawer is open. */
  listOpen: boolean;
  /** Grows when the thread is drawn anew (the old `renderThread`). */
  epoch: number;
  /** Grows when the conversation shown changed in place (a title, the thinking setting). */
  rev: number;
  /** Grows when the panel's plugins or machines changed (what the bar and the box read of them). */
  panelRev: number;
  /** Grows with each request to put the thread's scroll where the controller says (`takeScroll`). */
  scrollSeq: number;
}

/** What the thread does with its scroll after it was drawn. */
export type ScrollRequest = 'end' | { top: number };

/** The page object (pagegen.js): what the runner, the machine bar and the checks ask of a page. */
export type ChatPage = ChatRunnerPage & MachineBarPage & {
  spec: PageSpec;
  mode(): string;
  conversation(): Conversation | null;
  caps(): ChatCaps | null;
};

export interface ChatController {
  readonly id: string;
  readonly store: StoreApi<ChatState>;
  readonly page: ChatPage;
  readonly runner: ChatRunner;
  /** The redraw of each answer on screen: message id -> what `paintMessage` calls (registered by AssistantMessage). */
  readonly views: Map<string, () => void>;
  /** The elements the components hand over (the box, for the focus; the thread, for the scroll). */
  readonly ui: { box: HTMLTextAreaElement | null; thread: HTMLElement | null };
  /** Where the thread follows the newest text (the old `st.stick`, `st.lastTop`). */
  readonly scroll: { stick: boolean; lastTop: number };
  name(): string;
  pluginNow(): Plugin;
  /** `pickMachine` and `activate`: what the page does when the 创作 tab opens and every 30 s while it is open. */
  pick(): void;
  activate(): void;
  setShown(on: boolean): void;
  pluginChanged(p: Plugin): void;
  machinesChanged(): void;
  chatChanged(e: ChatEvent | null | undefined): void;
  saveNow(): void;
  dispose(): void;
  // the page's parts
  toggleDrawer(on?: boolean): void;
  setQuery(q: string): void;
  loadMore(): void;
  newConversation(): void;
  openConversation(cid: string, opt?: { force?: boolean }): Promise<void>;
  deleteConversation(cid: string, title: string): Promise<void>;
  startRename(where: 'head' | 'list', id: string, title: string): void;
  setRenameValue(value: string): void;
  cancelRename(): void;
  commitRename(): Promise<void>;
  setText(text: string): void;
  setThinking(value: boolean | string): void;
  /** Enter in the box (`viaKey`) and the button 发送 / 停止. */
  submit(viaKey?: boolean): void;
  /** The plugin runs on the machine picked: ready, and its agent is connected. */
  ready(): boolean;
  /** What 发送 can do now. */
  canSendNow(): { ok: boolean; why?: string };
  isStreaming(cid?: string): boolean;
  /** A message of the conversation shown, by id (its views read it at each drawing). */
  msgOf(mid: string): Conversation['messages'][number] | null;
  thinking(): ThinkingView;
  hint(): string;
  paintMessage(id: string): void;
  syncStreams(): void;
  updateLatest(): void;
  /** The thread asks what to do with its scroll after a drawing. */
  takeScroll(): ScrollRequest | null;
  requestScroll(r: ScrollRequest): void;
  notMoved(): void;
  openApi(): void;
}

const NO_CAPS: CapsView = { sig: '', state: 'none', data: null, error: '', at: 0 };

/** How often a page that is on screen asks the controller to look again (pagegen.js: TICK_MS): caps that failed are tried again, a missed start is made. */
export const ACTIVATE_MS = 30000;

const controllers = new Map<string, ChatController>();

/** The controller of a plugin's chat page if it was made. */
export const getChatController = (id: string): ChatController | undefined => controllers.get(id);

/** A plugin gets a chat page: enabled, a page definition that is not the stage-1 one, no problems, a runner of this stage, layout chat. */
export function isChatPlugin(p: Plugin | null | undefined): p is Plugin {
  if (!p || !p.enabled || !isObj(p.page) || p.page.legacy || (Array.isArray(p.problems) && p.problems.length)) return false;
  if (!['comfyui', 'openai-chat', 'http'].includes(String(p.page.runner || 'comfyui'))) return false;
  return normalizePage(p.page).layout === 'chat';
}

/** The controller of a chat plugin: the one that is there, else a new one. */
export function ensureChatController(plugin: Plugin): ChatController {
  return controllers.get(plugin.id) ?? createChatController(plugin);
}

/** A plugin that stopped being a chat page (disabled, deleted, its page changed) loses its controller; the others hear of what changed. */
function syncControllers(): void {
  const s = usePanel.getState();
  controllers.forEach((c, id) => {
    const p = pluginById(s.plugins?.plugins, id);
    if (!isChatPlugin(p)) {
      if (s.plugins) c.dispose();
      return;
    }
    c.pluginChanged(p);
  });
}

function createChatController(plugin: Plugin): ChatController {
  const id = plugin.id;
  const MACHINE_KEY = machineKeyOf(id);
  let p = plugin;
  let disposed = false;
  let openSeq = 0;
  let listSeq = 0;
  let pending: ScrollRequest | null = null;
  const timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
  const streams = new Map<string, ChatStream>();
  const views = new Map<string, () => void>();
  const scroll = { stick: true, lastTop: 0 };
  const ui: ChatController['ui'] = { box: null, thread: null };

  const initial: ChatState = {
    shown: false,
    started: false,
    spec: normalizePage(plugin.page),
    machine: '',
    conv: null,
    convId: '',
    list: { items: [], total: 0, q: '', loaded: false, loading: false },
    caps: NO_CAPS,
    rename: null,
    newThinking: true,
    sending: false,
    streaming: [],
    text: '',
    latest: false,
    listOpen: false,
    epoch: 0,
    rev: 0,
    panelRev: 0,
    scrollSeq: 0,
  };
  const store = createStore<ChatState>(() => initial);
  const get = store.getState;
  const set = store.setState;
  const bump = (k: 'epoch' | 'rev' | 'panelRev' | 'scrollSeq'): void => set((s) => ({ [k]: s[k] + 1 }) as Partial<ChatState>);

  const pluginNow = (): Plugin => pluginById(usePanel.getState().plugins?.plugins, id) ?? p;
  const name = (): string => pluginNow().name || id;
  const panelMachine = (key: string): PluginMachine | null => {
    const m = (usePanel.getState().machines || []).find((x) => `${x.account}/${x.session}` === key);
    return m ?? null;
  };
  const machinesNow = (): MachineEntry[] | null => {
    const s = usePanel.getState();
    return machineList(id, s.machines, s.accounts);
  };
  const entryOf = (key: string): MachineEntry | null => (machinesNow() || []).find((m) => m.key === key) ?? null;
  const ready = (): boolean => {
    const e = entryOf(get().machine);
    const i = e && e.instance;
    return !!(i && i.phase === 'ready' && i.connected);
  };

  // ---------- the page object (pagegen.js) ----------

  const page: ChatPage = {
    plugin: id,
    get spec() { return get().spec; },
    pluginName: name,
    webUiTitle: () => { const pp = pluginNow(); return pp.web_ui ? pp.web_ui.title || '' : ''; },
    mode: () => 'chat',
    defaultOf: (iid: string) => defaultIn(get().spec, 'chat', iid),
    setting: (sid: string) => pluginNow().settings[sid],
    list: () => null,
    machine() {
      const m = panelMachine(get().machine);
      if (!m) return null;
      const i = instanceOf(m, id);
      return {
        key: get().machine, session: m.session, label: m.label, vram_gb: m.vram_gb == null ? null : m.vram_gb,
        variant: (i && i.variant) || '', variant_name: (i && i.variant_name) || '', env: i && isObj(i.env) ? i.env : {},
      };
    },
    machineKey: () => get().machine,
    machines: machinesNow,
    selectMachine(key: string) {
      const k = key ? String(key) : '';
      if (k === get().machine) return;
      setMachine(k);
      activate();
    },
    async deploy(key: string, again: boolean) {
      const [account, session] = String(key).split('/');
      if (!account || !session) return;
      if (!again) {
        await openDeployDialog(account, session, id);
        return;
      }
      const answer = await askRedeploy(account, session, id);
      if (!answer) return;
      const r = await api<{ message: string }>('POST', '/api/plugins/deploy', { account, session, plugin: id, variant: answer.variant });
      toast(r.message);
    },
    variants: () => (pluginNow().variants || []).map((v) => ({ id: v.id, name: v.name, vram_gb: v.vram_gb || 0 })),
    autoVariant(key: string) {
      const m = panelMachine(key);
      return (m && m.auto_variants && m.auto_variants[id]) || '';
    },
    blocker(key: string) {
      const m = panelMachine(key);
      return m ? plugBlocker(pluginNow(), m) : '';
    },
    async deployOn(key: string, variant: string) {
      const [account, session] = String(key).split('/');
      const r = await api<{ message: string }>('POST', '/api/plugins/deploy', { account, session, plugin: id, variant: variant || undefined });
      toast(r.message);
    },
    // what the runner reads
    pluginPackage: () => (typeof pluginNow()['package'] === 'string' ? (pluginNow()['package'] as string) : ''),
    modeInputs: (spec, mode) => modeInputs(spec as SpecLike, mode),
    resolve: (input, value, pg) => resolve(input as PageInput, value, pg as PageView),
    onUnauthorized: showLogin,
    // for the checks
    conversation: () => get().conv,
    caps: () => (get().caps.state === 'ok' ? get().caps.data : null),
  };

  const runner = createChatRunner(page);

  // ---------- state in the browser ----------

  const remember = (cid: string): void => {
    ss.set(OPEN_KEY, cid || '');
    if (cid) ls.set(LAST_KEY, cid);
  };

  function pickMachine(): void {
    const ms = machinesNow();
    if (!get().machine && ms) {
      const runs = ms.filter((m) => m.instance && m.instance.phase === 'ready' && m.instance.connected);
      if (runs.length) {
        const saved = ls.get(MACHINE_KEY);
        setMachine((runs.find((m) => m.key === saved) || runs[0])?.key ?? '');
      } else if (ms.length) {
        setMachine((ms.find((m) => m.instance && m.instance.phase === 'deploying') || ms[0])?.key ?? '');
      }
    }
    bump('panelRev');
  }

  function setMachine(key: string): void {
    set({ machine: key, caps: NO_CAPS });
    if (key) ls.set(MACHINE_KEY, key);
    ensureCaps();
    bump('panelRev');
  }

  // ---------- caps ----------

  function capsSig(): string {
    const m = (machinesNow() || []).find((x) => x.key === get().machine);
    return `${get().machine}|${m && m.instance ? String(m.instance.deploy) : ''}`;
  }

  function ensureCaps(): void {
    if (disposed) return;
    if (!ready()) {
      if (get().caps.state !== 'none') set({ caps: NO_CAPS });
      return;
    }
    const sig = capsSig();
    const c = get().caps;
    if (c.sig === sig && (c.state !== 'error' || Date.now() - c.at < 10000)) return;
    set({ caps: { sig, state: 'loading', data: null, error: '', at: Date.now() } });
    runner.caps(get().machine).then((d) => {
      if (get().caps.sig !== sig || disposed) return;
      set({ caps: { sig, state: 'ok', data: d, error: '', at: Date.now() } });
    }, (e: unknown) => {
      if (get().caps.sig !== sig || disposed) return;
      set({ caps: { sig, state: 'error', data: null, error: errorText(e), at: Date.now() } });
    });
  }

  // ---------- the list ----------

  async function loadList({ more = false }: { more?: boolean } = {}): Promise<void> {
    if (disposed) return;
    const seq = ++listSeq;
    const L0 = get().list;
    set({ list: { ...L0, loading: true } });
    try {
      const offset = more ? L0.items.length : 0;
      const limit = more ? LIST_PAGE : Math.max(LIST_PAGE, L0.items.length);
      const r = await runner.list({ q: L0.q, offset, limit });
      if (seq !== listSeq || disposed) return;
      const items = more ? L0.items.concat(r.items || []) : (r.items || []);
      set({ list: { ...get().list, items, total: Number(r.total) || items.length, loaded: true } });
    } catch (e) {
      if (seq !== listSeq) return;
      set({ list: { ...get().list, loaded: true } });
      if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
    } finally {
      if (seq === listSeq) set({ list: { ...get().list, loading: false } });
    }
  }

  function loadListSoon(): void {
    clearTimeout(timers['list']);
    timers['list'] = setTimeout(() => { void loadList(); }, 150);
  }

  function setQuery(q: string): void {
    clearTimeout(timers['search']);
    timers['search'] = setTimeout(() => {
      set({ list: { ...get().list, q: q.trim() } });
      void loadList();
    }, 300);
  }

  // ---------- rename ----------

  function startRename(where: 'head' | 'list', rid: string, title: string): void {
    closeMenu();
    set({ rename: { where, id: rid, value: title, committing: false } });
  }
  function setRenameValue(value: string): void {
    const r = get().rename;
    if (r) set({ rename: { ...r, value } });
  }
  function cancelRename(): void {
    if (get().rename) set({ rename: null });
  }
  async function commitRename(): Promise<void> {
    const r = get().rename;
    if (!r || r.committing) return;
    const title = r.value.trim();
    if (!title) { toast('标题不能为空', 'error'); return; }
    set({ rename: { ...r, committing: true } });
    try {
      await runner.patch(r.id, { title });
      const c = get().conv;
      if (c && c.id === r.id) { c.title = title; bump('rev'); }
      const L = get().list;
      if (L.items.some((x) => x.id === r.id)) set({ list: { ...L, items: L.items.map((x) => (x.id === r.id ? { ...x, title } : x)) } });
    } catch (e) {
      toast(errorText(e), 'error');
    }
    set({ rename: null });
    loadListSoon();
  }

  // ---------- the composer ----------

  const isStreaming = (cid: string = get().convId): boolean => !!cid && streams.has(cid);

  function saveDraft(cid?: string): void {
    saveDraftOf(cid === undefined ? get().convId : cid, get().text);
  }
  function flushDraft(): void {
    clearTimeout(timers['draft']);
    timers['draft'] = undefined;
    saveDraft();
    // F3c: a system prompt or parameters not saved yet (flushSettings) go here
  }
  function loadDraft(): void {
    set({ text: ls.get(draftKey(get().convId)) || '' });
  }

  function setText(text: string): void {
    set({ text });
    clearTimeout(timers['draft']);
    timers['draft'] = setTimeout(() => flushDraft(), 400);
  }

  const curThinking = (): boolean | string => {
    const s = get();
    return s.conv ? s.conv.thinking : s.newThinking;
  };

  function setThinking(value: boolean | string): void {
    set({ newThinking: value });
    const c = get().conv;
    if (!c) return;
    c.thinking = value;
    bump('rev');
    runner.patch(c.id, { thinking: value }).catch((e: unknown) => toast(errorText(e), 'error'));
  }

  const canSendNow = (): { ok: boolean; why?: string } => {
    const s = get();
    return canSend({
      ready: ready(), sending: s.sending, streaming: isStreaming(s.convId), uploading: false, pictures: 0, noVision: false, text: s.text,
    });
  };

  function notMoved(): void {
    toast(NOT_MOVED);
  }

  /** Enter in the box and the button: sending is the next batch's (`doSend`), so far a note says so. */
  function submit(viaKey = false): void {
    if (isStreaming()) {
      if (!viaKey) notMoved(); // stopCurrent
      return;
    }
    if (canSendNow().ok) notMoved(); // doSend
  }

  // ---------- opening, creating, deleting conversations ----------

  function requestScroll(r: ScrollRequest): void {
    pending = r;
    bump('scrollSeq');
  }
  const takeScroll = (): ScrollRequest | null => {
    const r = pending;
    pending = null;
    return r;
  };

  function toggleDrawer(on?: boolean): void {
    set((s) => ({ listOpen: on === undefined ? !s.listOpen : !!on }));
  }

  function updateLatest(): void {
    const s = get();
    const on = !scroll.stick && !!s.convId && streams.has(s.convId);
    if (s.latest !== on) set({ latest: on });
  }

  function syncStreams(): void {
    set({ streaming: Array.from(streams.keys()) });
    updateLatest();
  }

  function newConversation(): void {
    flushDraft();
    openSeq += 1;
    remember('');
    scroll.stick = true;
    set({ conv: null, convId: '', rename: null, epoch: get().epoch + 1 });
    loadDraft();
    updateLatest();
    if (ui.box && !ui.box.disabled) ui.box.focus();
  }

  async function openConversation(cid: string, { force = false }: { force?: boolean } = {}): Promise<void> {
    closeMenu();
    toggleDrawer(false);
    if (!force && get().convId === cid && get().conv) return;
    const seq = ++openSeq;
    const live = streams.get(cid);
    let conv: Conversation | null = live ? live.conv : null;
    if (!conv) {
      try {
        conv = await runner.load(cid);
      } catch (e) {
        if (seq !== openSeq) return;
        const status = (e as { status?: number }).status;
        if (status === 404) {
          if (get().convId === cid) newConversation();
          else remember('');
          void loadList();
        } else if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
        return;
      }
      if (seq !== openSeq || disposed) return;
    }
    flushDraft();
    scroll.stick = true;
    remember(cid);
    set({ conv, convId: cid, rename: null, newThinking: conv.thinking === undefined ? get().newThinking : conv.thinking, epoch: get().epoch + 1 });
    loadDraft();
    requestScroll('end');
    updateLatest();
    // the next batch: if (!live) attachRunning(conv)
  }

  async function deleteConversation(cid: string, title: string): Promise<void> {
    closeMenu();
    if (!(await confirmDialog(`删除对话「${title}」？删除后无法恢复。`))) return;
    try {
      await runner.remove(cid);
    } catch (e) {
      if ((e as { status?: number }).status !== 404) { toast(errorText(e), 'error'); return; }
    }
    streams.delete(cid);
    syncStreams();
    clearDraftOf(cid);
    if (get().convId === cid) newConversation();
    toast('已删除');
    void loadList();
  }

  /** The conversation changed on the panel (another tab, a finished answer): the shown one is read again. */
  async function reloadOpen(force: boolean): Promise<void> {
    const cid = get().convId;
    if (!cid || get().sending || streams.has(cid)) return;
    let fresh: Conversation;
    try {
      fresh = await runner.load(cid);
    } catch (e) {
      if ((e as { status?: number }).status === 404 && get().convId === cid) { toast('这个对话已被删除'); newConversation(); }
      return;
    }
    if (get().convId !== cid || get().sending || streams.has(cid) || disposed) return;
    const was = get().conv;
    const changed = force || !was || convSig(fresh) !== convSig(was);
    if (changed) {
      requestScroll(scroll.stick ? 'end' : { top: ui.thread ? ui.thread.scrollTop : 0 });
      set({ conv: fresh, epoch: get().epoch + 1 });
    } else {
      set({ conv: fresh, rev: get().rev + 1 });
    }
    // the next batch: attachRunning(fresh)
  }

  // ---------- live updates and the module's calls ----------

  function chatChanged(event: ChatEvent | null | undefined): void {
    const s = get();
    if (!s.started || disposed) return;
    loadListSoon();
    const cid = event && event.id;
    if (!cid || cid !== s.convId || s.sending || streams.has(cid)) return;
    if (event.deleted) {
      toast('这个对话已被删除');
      newConversation();
      return;
    }
    clearTimeout(timers['reload']);
    timers['reload'] = setTimeout(() => { void reloadOpen(false); }, 200);
  }

  async function start(): Promise<void> {
    set({ started: true });
    await loadList();
    let cid = ss.get(OPEN_KEY);
    if (cid === null) cid = ls.get(LAST_KEY) || '';
    if (cid) await openConversation(cid, { force: true });
    else loadDraft();
  }

  function activate(): void {
    if (disposed) return;
    ensureCaps();
    bump('panelRev');
    const s = get();
    if (s.shown && !s.started) void start();
  }

  function setShown(on: boolean): void {
    if (get().shown === !!on) return;
    set({ shown: !!on });
    if (!on) closeMenu();
    if (on) activate();
  }

  function machinesChanged(): void {
    pickMachine();
    ensureCaps();
    bump('panelRev');
  }

  function pluginChanged(np: Plugin): void {
    p = np;
    set({ spec: normalizePage(np.page) });
    bump('panelRev');
  }

  function dispose(): void {
    if (disposed) return;
    flushDraft();
    disposed = true;
    Object.values(timers).forEach((t) => clearTimeout(t));
    off();
    if (get().rename) set({ rename: null });
    runner.dispose();
    controllers.delete(id);
    views.clear();
  }

  const off = onStreamEvent('chat', (e) => chatChanged(e));

  const ctl: ChatController = {
    id,
    store,
    page,
    runner,
    views,
    ui,
    scroll,
    name,
    pluginNow,
    pick: pickMachine,
    activate,
    setShown,
    pluginChanged,
    machinesChanged,
    chatChanged,
    saveNow: flushDraft,
    dispose,
    toggleDrawer,
    setQuery,
    loadMore: () => { void loadList({ more: true }); },
    newConversation,
    openConversation,
    deleteConversation,
    startRename,
    setRenameValue,
    cancelRename,
    commitRename,
    setText,
    setThinking,
    submit,
    ready,
    canSendNow,
    isStreaming,
    msgOf: (mid: string) => get().conv?.messages.find((m) => m.id === mid) ?? null,
    thinking: () => {
      const c = get().caps;
      return thinkingView(c.state === 'ok' ? c.data : null, curThinking());
    },
    hint: () => hintText(machinesNow(), get().machine, name(), get().caps),
    paintMessage: (mid: string) => { views.get(mid)?.(); },
    syncStreams,
    updateLatest,
    takeScroll,
    requestScroll,
    notMoved,
    openApi: () => { navigate('#api'); },
  };
  controllers.set(id, ctl);
  pickMachine();
  return ctl;
}

// the panel's plugins and machines: a page that is no more a chat page goes, the others hear of the change (pagegen.js: onPlugins, onMachines)
let lastPlugins: unknown = null;
let lastMachines: unknown = null;
let lastAccounts: unknown = null;
usePanel.subscribe((s) => {
  const plugins = s.plugins;
  if (plugins !== lastPlugins) {
    lastPlugins = plugins;
    syncControllers();
    if (plugins) controllers.forEach((c) => c.activate());
  }
  if (s.machines !== lastMachines || s.accounts !== lastAccounts) {
    lastMachines = s.machines;
    lastAccounts = s.accounts;
    controllers.forEach((c) => c.machinesChanged());
  }
});
