// The chat page's controller, one per chat plugin, kept outside the components so that what a page holds (the conversation, the
// list, the text in the box, a rename under way, what was read of the model) outlives them. It is `chatPage()` of static/chat.js
// without the DOM: the state `st` is `store` here, the page object of pagegen.js is `page`, and the module's calls (setShown,
// pluginChanged, machinesChanged, chatChanged, activate, dispose) are methods that the page's component and the panel's store reach.
//
// WHERE THE NEXT BATCHES PLUG IN (also in web/README.md)
//   SENDING (done): `doSend`, `stopCurrent`, `attachRunning`, `makeHandlers` (start / sync / delta / done / error), `endStream`, `failStream`
//     are below, the data work of them is in lib/chatsend.ts. The streams are `streams` (conversation id -> ChatStream); `syncStreams()`
//     after every change makes the send button, the list's dots and 「↓ 最新」 follow. `ctl.views` (message id -> the message's redraw) is
//     `ui.views` of the old page: `paintMessage(id)` draws one answer again without touching the others (`schedulePaint` calls it, once
//     per frame); `tickThinking` (every 500 ms) calls the same for the answers that are thinking.
//   F3b (message actions, done): `regenerate` (also the 「重试」 of an error note), `switchVariant`, `removeUserMsg`, `downloadExport`, and the edit
//     form's `startEdit` / `setEditText` / `removeEditImage` / `cancelEdit` / `saveEdit` are next to `doSend`; they run through `busyNow`, `streamAnswer`
//     and `makeHandlers` like a send. The form is `editing` of the state (kept when the page is left, dropped when the thread is drawn anew); the
//     data work is in lib/chatactions.ts.
//   F3c (pictures, system prompt and presets, parameters): the composer's `data-slot="tools"` and `data-slot="attach"` (Composer.tsx),
//     the header's 系统提示词 / 参数 (`togglePanel`), the empty state's `data-slot="chips"` (Thread.tsx). They write `attach`, `newSystem`
//     and `newParams` of the state (the form writes every change there at once); `canSendNow`, `doSend`, `values()`, `sendExtras()` and `optionsCtx()` read them.
//     The 素材库's pictures come in by `extras.addLibrary` (从素材库选 and 拿去对话); `page.canSend` / `page.send` / `page.canReuse` / `page.paramsView` /
//     `page.fromParams` are what the 素材库 and the enlarged view ask of the page (the old page object's hooks).
import type { ReactNode } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { api } from '../../../api/client';
import type { ChatCaps, ChatEvent, Conversation, ConversationSummary, Plugin, PluginMachine } from '../../../api/types';
import type { AssistantMessage, UserMessage } from '../../../api/types/chat';
import { setupBuildBox } from '../../../lib/buildboxSetup';
import { BUSY_TEXT, EMPTY_EDIT_TEXT, REMOVED_TEXT, REMOVE_ASK, applySwitch, canSwitchTo, editAsk, editBody, editEmpty, editOf, laterCount, regenerateAsk, regenerateBody, removeUserAt, type EditView } from '../../../lib/chatactions';
import { createChatRunner, type ChatHandlers, type ChatRunner, type ChatRunnerPage } from '../../../lib/chat';
import { applyDelta, applyStart, applySync, isAnswer, isThinking, markFailed, newConvFrom, optionsContext, freePic, replaceMsg, runningAnswer, sendBody, sendExtras as sendExtrasOf, sendInput, variantOf } from '../../../lib/chatsend';
import { LIST_PAGE, activeOf, canSend, convSig, hintText, thinkingView, type CapsStateName, type ThinkingView } from '../../../lib/chatview';
import { NO_VISION, canTakePicture, takenType } from '../../../lib/chatextras';
import { errorText } from '../../../lib/errors';
import { instanceOf, plugBlocker, pluginById } from '../../../lib/plugins';
import { defaultIn, loadForm, machineList, modeInputs, normalizePage, resolve, type MachineEntry, type PageInput, type PageSpec, type Rec, type PageView, type SpecLike } from '../../../lib/page';
import { confirmDialog } from '../../../store/dialogs';
import { onStreamEvent } from '../../../store/events';
import { toast, usePanel } from '../../../store/panel';
import { askRedeploy, openDeployDialog } from '../../../store/pluginDialogs';
import { showLogin } from '../../../store/session';
import { navigate } from '../../../router';
import type { MachineBarPage } from '../MachineBar';
import type { ParamsViewState, ViewItem } from '../lightbox/types';
import { closeMenu } from './menuState';
import { createChatExtras, type ChatExtras } from './extras';
import { chatStorage, ls, machineKeyOf } from './storage';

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

/** A picture in the composer (static/chat.js: st.attach). The File of one that is still uploading is kept beside the state. */
export interface ChatPic { id: number; name: string; lib: string; mtime: number; url: string; uploading: boolean }

/** An answer this tab reads while it runs (`st.streams` of the old page). */
export interface ChatStream {
  conv: Conversation;
  msg: AssistantMessage;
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
  /** The pictures in the composer; [] until the pictures part fills it. */
  attach: ChatPic[];
  /** The system prompt of a conversation that does not exist yet. */
  newSystem: string;
  /** Its parameters (Rec of lib/page). */
  newParams: Rec | null;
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
  /** The user message being edited (its form, with the text typed so far); null when none. Dropped when the thread is drawn anew, as the old page's form was. */
  editing: EditView | null;
}

/** What the thread does with its scroll after it was drawn. */
export type ScrollRequest = 'end' | { top: number };

/** The page object (pagegen.js): what the runner, the machine bar and the checks ask of a page. */
export type ChatPage = ChatRunnerPage & MachineBarPage & {
  spec: PageSpec;
  mode(): string;
  conversation(): Conversation | null;
  caps(): ChatCaps | null;
  // what the 素材库 and the enlarged view ask of a page (pagegen.js calls them for every page)
  /** A chat page has no 复用参数. */
  canReuse(item?: ViewItem): boolean;
  /** 「拿去对话」 is offered for a picture. */
  canSend(item: ViewItem, action?: unknown): boolean;
  /** 「拿去对话」: the picture goes into the box, and the page is shown. */
  send(item: ViewItem, action?: unknown): Promise<void>;
  /** A chat page has no parameters table of a picture. */
  paramsView(item?: ViewItem, view?: ParamsViewState): ReactNode;
  fromParams(meta?: unknown): Promise<null>;
};

export interface ChatController {
  readonly id: string;
  readonly store: StoreApi<ChatState>;
  readonly page: ChatPage;
  readonly runner: ChatRunner;
  /** F3c: the pictures of the box, the system prompt with its presets, the parameters and their panel (extras.ts). */
  readonly extras: ChatExtras;
  /** The redraw of each answer on screen: message id -> what `paintMessage` calls (registered by AssistantMessage). */
  readonly views: Map<string, () => void>;
  /** The elements the components hand over (the box, for the focus; the thread, for the scroll). */
  readonly ui: {
    box: HTMLTextAreaElement | null;
    thread: HTMLElement | null;
  };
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
  /** The parameters' values for the conversation shown (or the one about to be made): the saved ones, run through the page's form (`loadForm`). */
  values(): Rec;
  /** 停止: the answer of the conversation shown (the 发送 button while it is a 停止). */
  stopCurrent(): Promise<void>;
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
  openApi(): void;
  // F3b: the messages' actions
  /** A new version of the answer `msg` (重新生成, and the 重试 of an error note). */
  regenerate(msg: AssistantMessage): Promise<void>;
  /** Shows version `n` of the answer `mid`; the panel keeps it. */
  switchVariant(mid: string, n: number): Promise<void>;
  /** 删除 on a user message: asks, then removes it and its answer. */
  removeUserMsg(mid: string): Promise<void>;
  /** 导出: the browser downloads the conversation (a link is clicked). */
  downloadExport(cid: string): void;
  /** 编辑: the message becomes a form (`editing` of the state); another form that was open is dropped. */
  startEdit(msg: UserMessage): void;
  setEditText(text: string): void;
  /** The × of the picture at `index` in the form. */
  removeEditImage(index: number): void;
  cancelEdit(): void;
  /** 保存并重新发送 (Ctrl+Enter in the form). */
  saveEdit(): Promise<void>;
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
  /** Events of the open conversation that came while it was sent or streamed (id -> a deletion among them). */
  const aside = new Map<string, boolean>();
  const views = new Map<string, () => void>();
  const paintMessage = (mid: string): void => { views.get(mid)?.(); };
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
    attach: [],
    newSystem: '',
    newParams: null,
    sending: false,
    streaming: [],
    text: '',
    latest: false,
    listOpen: false,
    epoch: 0,
    rev: 0,
    panelRev: 0,
    scrollSeq: 0,
    editing: null,
  };
  const store = createStore<ChatState>(() => initial);
  const get = store.getState;
  const set = store.setState;
  const bump = (k: 'epoch' | 'rev' | 'panelRev' | 'scrollSeq'): void => set((s) => ({ [k]: s[k] + 1 }) as Partial<ChatState>);
  // the old edit form was a node of the thread: a thread drawn anew (another conversation, a new answer, a changed reading) took it away
  store.subscribe((s, prev) => { if (s.epoch !== prev.epoch && s.editing) set({ editing: null }); });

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
    // the 素材库's 「拿去对话」 and the enlarged view
    canReuse: () => false,
    canSend: (item) => canTakePicture(item),
    async send(item) {
      navigate({ tab: 'create', sub: `create/${id}` });
      // the page is drawn a moment after the route changed (it was hidden): the box cannot take the focus before that
      await new Promise<void>((r) => { const t = setTimeout(r, 100); requestAnimationFrame(() => { clearTimeout(t); r(); }); });
      if (extras.noVision()) { toast(NO_VISION, 'error'); return; }
      const path = typeof item.path === 'string' ? item.path : '';
      if (path) {
        if (!extras.addLibrary([item]) && get().attach.some((x) => x.lib === path)) toast('这张图已经在输入框里了');
      } else if (item.src) {
        const res = await fetch(item.src, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`读取图片失败（HTTP ${res.status}）`);
        const blob = await res.blob();
        extras.addFiles([new File([blob], item.name || 'image.png', { type: takenType(blob.type) })], { pasted: true });
      }
      if (ui.box && !ui.box.disabled) ui.box.focus();
    },
    paramsView: () => [],
    fromParams: () => Promise.resolve(null),
    // for the checks
    conversation: () => get().conv,
    caps: () => (get().caps.state === 'ok' ? get().caps.data : null),
  };

  const runner = createChatRunner(page);
  const extras = createChatExtras({ get, set, subscribe: store.subscribe, runner, page, isDisposed: () => disposed });

  // ---------- state in the browser ----------

  const browser = chatStorage(id);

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

  function cancelDraftTimer(): void {
    clearTimeout(timers['draft']);
    timers['draft'] = undefined;
  }
  function flushDraft(): void {
    // Only setText queues an edit. Never write the empty box of a page still restoring its selection.
    if (timers['draft'] !== undefined) {
      cancelDraftTimer();
      browser.saveDraft(get().convId, get().text);
    }
    extras.flushSettings(); // F3c: a system prompt or parameters not saved yet
  }
  function loadDraft(): void {
    set({ text: browser.loadDraft(get().convId) });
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

  const capsNow = (): ChatCaps | null => (get().caps.state === 'ok' ? get().caps.data : null);

  const canSendNow = (): { ok: boolean; why?: string } => {
    const s = get();
    return canSend(sendInput({ ready: ready(), sending: s.sending, streaming: isStreaming(s.convId), text: s.text, attach: s.attach, caps: capsNow() }));
  };

  // ---------- the parameters, the extras of a first message, the options' context (F3c's data, read here) ----------

  function values(): Rec {
    const s = get();
    let saved: unknown = s.conv ? s.conv.params : s.newParams;
    saved = isObj(saved) ? saved : {};
    return loadForm(s.spec, 'chat', saved, page as unknown as PageView);
  }
  const sendExtras = (): { system?: string; params?: Rec } => sendExtrasOf(get().conv, get().newSystem, values);
  function optionsCtx(): Rec {
    const pl = pluginNow();
    return optionsContext({
      plugin: id, spec: get().spec, machine: page.machine?.() ?? null, settings: pl.settings, schema: pl.settings_schema, caps: capsNow(), thinking: curThinking(),
    });
  }

  // ---------- answers: send, follow, stop ----------

  /** What the handlers of one answer share: the conversation it goes to (null: a new one), what it was asked with, whether the page was left. */
  interface SendCtx {
    conv: Conversation | null;
    thinking?: boolean | string;
    left?: () => boolean;
    /** A conversation made by this answer is the one shown (decided at its `start`). */
    shownNew?: boolean;
    s?: ChatStream;
    onStart?: () => void;
  }

  // the redraw of the answers that grew: one per frame, whatever the number of pieces (static/chat.js: schedulePaint)
  const paintSet = new Set<ChatStream>();
  let paintRaf = 0;
  let paintFallback: ReturnType<typeof setTimeout> | undefined;
  function schedulePaint(s: ChatStream): void {
    paintSet.add(s);
    if (paintRaf) return;
    const run = (): void => {
      clearTimeout(paintFallback);
      paintRaf = 0;
      const all = Array.from(paintSet);
      paintSet.clear();
      all.forEach((x) => { if (get().conv === x.conv) paintMessage(x.msg.id); });
    };
    paintRaf = requestAnimationFrame(run);
    // a hidden browser tab does not run frames
    paintFallback = setTimeout(() => { cancelAnimationFrame(paintRaf); run(); }, 100);
  }

  /** The answers that are thinking count their seconds (the old page's 500 ms timer). */
  function tickThinking(): void {
    const c = get().conv;
    if (!c) return;
    c.messages.forEach((m) => { if (isThinking(m)) paintMessage(m.id); });
  }

  /** The answer ended (done, error, stop, gone): its final message in, the page redrawn. */
  function endStream(s: ChatStream, msg: unknown): void {
    if (s.ended) return;
    s.ended = true;
    if (isAnswer(msg)) {
      replaceMsg(s.conv, msg);
      s.msg = msg;
    }
    if (streams.get(s.conv.id) === s) streams.delete(s.conv.id);
    syncStreams();
    if (get().conv === s.conv) {
      paintMessage(s.msg.id);
      bump('rev'); // the header: the context the last round used
    }
    loadListSoon();
  }

  function failStream(s: ChatStream, text: string): void {
    markFailed(variantOf(s), text);
    endStream(s, null);
  }

  function makeHandlers(ctx: SendCtx): ChatHandlers {
    const touch = (s: ChatStream): void => { if (get().conv === s.conv) schedulePaint(s); };
    return {
      start(d) {
        if (!isObj(d.conversation) || !isObj(d.message)) return;
        let conv = ctx.conv;
        if (!conv) {
          conv = newConvFrom(d.conversation, ctx.thinking ?? true, id);
          const s0 = get();
          ctx.shownNew = s0.conv === null && s0.convId === '' && !(ctx.left && ctx.left());
        }
        const msg = applyStart(conv, d);
        const s: ChatStream = { conv, msg, vi: Number(d.variant) || 0, gen: d.gen, ended: false };
        ctx.s = s;
        streams.set(conv.id, s);
        set({ sending: false });
        if (ctx.shownNew) {
          set({ conv, convId: conv.id });
          browser.remember(conv.id);
        }
        if (ctx.onStart) ctx.onStart();
        syncStreams();
        if (get().conv === conv) {
          scroll.stick = true;
          set({ epoch: get().epoch + 1 });
          requestScroll('end');
        }
        loadListSoon();
      },
      sync(d) {
        const s = ctx.s;
        if (!s || s.ended) return;
        const v = variantOf(s);
        if (!v) return;
        applySync(v, d);
        touch(s);
      },
      delta(d) {
        const s = ctx.s;
        if (!s || s.ended) return;
        const v = variantOf(s);
        if (!v) return;
        applyDelta(v, d);
        touch(s);
      },
      done(d) {
        const s = ctx.s;
        if (s) endStream(s, d.message);
      },
      error(d) {
        const s = ctx.s;
        if (!s) return;
        if (d.gone === true) {
          endStream(s, null);
          if (get().conv === s.conv) void reloadOpen(true);
          return;
        }
        if (isAnswer(d.message)) { endStream(s, d.message); return; }
        failStream(s, d.error || '出错了');
      },
    };
  }

  /** A conversation whose answer is still running on the panel (reload, another tab): follow it. */
  function attachRunning(conv: Conversation): void {
    if (streams.has(conv.id) || get().sending) return;
    const msg = runningAnswer(conv);
    if (!msg) return;
    const s: ChatStream = { conv, msg, vi: msg.active, gen: activeOf(msg)?.gen, ended: false };
    streams.set(conv.id, s);
    syncStreams();
    runner.follow(s.gen ?? '', makeHandlers({ conv, s })).catch((e: unknown) => { if (!disposed) failStream(s, errorText(e)); });
  }

  async function doSend(): Promise<void> {
    if (!canSendNow().ok) return;
    const text = get().text;
    const conv = get().conv;
    set({ sending: true });
    let opts;
    try {
      setupBuildBox();
      opts = await runner.options({ mode: page.mode(), values: values() }, optionsCtx());
    } catch (e) {
      set({ sending: false });
      toast(errorText(e), 'error');
      return;
    }
    const thinking = curThinking();
    const pics = get().attach.filter((a) => a.lib);
    const body = sendBody({ conv, text, pics, plugin: id, machine: get().machine, options: opts.options, thinking, extras: sendExtras() });
    const from = openSeq;
    const ctx: SendCtx = {
      conv,
      thinking,
      left: () => openSeq !== from,
      onStart() {
        // The panel took the message. Keep anything typed while waiting, even if the page was hidden and flushed.
        // `here`: the page shows the box the message was sent from, the same conversation or, for one sent from
        // 新对话, a new one again (clicking 新对话 while waiting brings the sent text back from the draft).
        const cid = conv?.id ?? '';
        const here = ctx.shownNew || get().convId === cid;
        if (here && get().text === text) set({ text: '' });
        if (pics.length) {
          set({ attach: get().attach.filter((a) => !pics.includes(a)) });
          pics.forEach(freePic);
        }
        if (ctx.shownNew || (!here && browser.loadDraft(cid) === text)) browser.clearDraft(cid);
        if (here) {
          cancelDraftTimer();
          browser.saveDraft(get().convId, get().text);
        }
      },
    };
    try {
      await runner.send(body, makeHandlers(ctx));
      if (get().sending) set({ sending: false });
    } catch (e) {
      set({ sending: false });
      const cs = ctx.s;
      if (cs && !cs.ended) {
        failStream(cs, errorText(e));
        if (get().conv === cs.conv) void reloadOpen(true);
      }
      if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
    }
  }

  /** An action on a message while an answer runs or is being sent: it says so and does nothing (the buttons are not disabled, as in the old page). */
  function busyNow(): boolean {
    if (get().sending || isStreaming()) {
      toast(BUSY_TEXT);
      return true;
    }
    return false;
  }

  /** A send-like call (regenerate, edit) the way doSend runs it; true when it did not fail before its stream. */
  async function streamAnswer(call: (h: ChatHandlers) => Promise<void>, ctx: SendCtx): Promise<boolean> {
    set({ sending: true });
    try {
      await call(makeHandlers(ctx));
      if (get().sending) set({ sending: false });
      return true;
    } catch (e) {
      set({ sending: false });
      const cs = ctx.s;
      if (cs && !cs.ended) {
        failStream(cs, errorText(e));
        if (get().conv === cs.conv) void reloadOpen(true);
      }
      if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
      return false;
    }
  }

  /** The options of a regenerate or an edit (build.js in the build box); a failure is a toast and `sending` is let go. */
  async function optionsOrFail(): Promise<Rec | null> {
    try {
      setupBuildBox();
      return (await runner.options({ mode: page.mode(), values: values() }, optionsCtx())).options;
    } catch (e) {
      set({ sending: false });
      toast(errorText(e), 'error');
      return null;
    }
  }

  async function regenerate(msg: AssistantMessage): Promise<void> {
    const conv = get().conv;
    if (!conv || !msg || busyNow()) return;
    const ask = regenerateAsk(laterCount(conv, msg.id));
    if (ask !== null && !(await confirmDialog(ask))) return;
    if (get().conv !== conv || busyNow()) return;
    set({ sending: true });
    const options = await optionsOrFail();
    if (!options) return;
    const thinking = curThinking();
    const from = openSeq;
    const ctx: SendCtx = { conv, thinking, left: () => openSeq !== from };
    await streamAnswer((h) => runner.regenerate(regenerateBody({ conv, mid: msg.id, options, thinking }), h), ctx);
  }

  let switching = false;
  async function switchVariant(mid: string, n: number): Promise<void> {
    const conv = get().conv;
    if (!conv || switching || busyNow()) return;
    const msg = conv.messages.find((m) => m.id === mid);
    if (!msg || msg.role !== 'assistant' || !canSwitchTo(msg, n)) return;
    switching = true;
    try {
      const r = await runner.setActive(conv.id, mid, n);
      if (applySwitch(conv, mid, n, r) < 0) return;
      if (get().conv !== conv) return;
      paintMessage(mid);
      bump('rev'); // the header: the context the shown version used
    } catch (e) {
      if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
    } finally {
      switching = false;
    }
  }

  async function removeUserMsg(mid: string): Promise<void> {
    const conv = get().conv;
    if (!conv || busyNow()) return;
    if (!(await confirmDialog(REMOVE_ASK))) return;
    if (get().conv !== conv || busyNow()) return;
    try {
      await runner.removeMessage(conv.id, mid);
    } catch (e) {
      if ((e as { status?: number }).status !== 404) {
        if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
        return;
      }
    }
    removeUserAt(conv, mid);
    toast(REMOVED_TEXT);
    if (get().conv === conv) {
      requestScroll({ top: ui.thread ? ui.thread.scrollTop : 0 });
      set({ epoch: get().epoch + 1, rev: get().rev + 1 });
    }
    loadListSoon();
  }

  function downloadExport(cid: string): void {
    closeMenu();
    const a = document.createElement('a');
    a.href = runner.exportUrl(cid);
    a.download = '';
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function startEdit(msg: UserMessage): void {
    if (busyNow()) return;
    set({ editing: editOf(msg) });
  }
  function cancelEdit(): void {
    if (get().editing) set({ editing: null });
  }
  function setEditText(text: string): void {
    const e = get().editing;
    if (e) set({ editing: { ...e, text } });
  }
  function removeEditImage(index: number): void {
    const e = get().editing;
    if (e) set({ editing: { ...e, keep: e.keep.filter((_, i) => i !== index) } });
  }
  async function saveEdit(): Promise<void> {
    const e = get().editing;
    if (!e || e.busy) return;
    if (editEmpty(e)) { toast(EMPTY_EDIT_TEXT, 'error'); return; }
    const conv = get().conv;
    if (!conv || busyNow()) return;
    const mid = e.mid;
    const setBusy = (busy: boolean): void => {
      const cur = get().editing;
      if (cur && cur.mid === mid) set({ editing: { ...cur, busy } });
    };
    setBusy(true);
    // its own answer is replaced anyway: ask when more than that goes
    const ask = editAsk(conv, mid);
    if (ask !== null && !(await confirmDialog(ask))) { setBusy(false); return; }
    if (get().conv !== conv || busyNow()) { setBusy(false); return; }
    set({ sending: true });
    const options = await optionsOrFail();
    if (!options) { setBusy(false); return; }
    const thinking = curThinking();
    const from = openSeq;
    const ctx: SendCtx = {
      conv,
      thinking,
      left: () => openSeq !== from,
      onStart() { if (get().editing?.mid === mid) set({ editing: null }); },
    };
    await streamAnswer((h) => runner.edit(editBody({ conv, edit: e, options, thinking }), h), ctx);
    if (!ctx.s) setBusy(false);
  }

  async function stopCurrent(): Promise<void> {
    const s = streams.get(get().convId);
    if (!s || s.stopping) return;
    s.stopping = true;
    try {
      const msg = await runner.stop(s.gen ?? '');
      endStream(s, msg);
    } catch (e) {
      s.stopping = false;
      if ((e as { status?: number }).status === 404) {
        endStream(s, null);
        void reloadOpen(true);
      } else if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
    }
  }

  /** Enter in the box and the button 发送 / 停止. */
  function submit(viaKey = false): void {
    if (isStreaming()) {
      if (!viaKey) void stopCurrent();
      return;
    }
    if (canSendNow().ok) void doSend();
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
    browser.remember('');
    aside.clear();
    scroll.stick = true;
    set({ conv: null, convId: '', rename: null, newSystem: '', newParams: null, epoch: get().epoch + 1 });
    loadDraft();
    updateLatest();
    if (ui.box && !ui.box.disabled) ui.box.focus();
  }

  function forgetConversation(cid: string): void {
    if (get().convId === cid) {
      cancelDraftTimer(); // newConversation would otherwise write back the deleted draft
      newConversation();
    } else if (!get().convId && browser.selected() === cid && timers['draft'] === undefined) {
      loadDraft(); // the conversation we tried to restore no longer exists
    }
    browser.forget(cid);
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
        if (seq !== openSeq || disposed) return;
        const status = (e as { status?: number }).status;
        if (status === 404) {
          forgetConversation(cid);
          void loadList();
        } else if (!(e as { auth?: boolean }).auth) toast(errorText(e), 'error');
        return;
      }
      if (seq !== openSeq || disposed) return;
    }
    flushDraft();
    scroll.stick = true;
    browser.remember(cid);
    aside.clear();
    set({ conv, convId: cid, rename: null, newThinking: conv.thinking === undefined ? get().newThinking : conv.thinking, epoch: get().epoch + 1 });
    loadDraft();
    requestScroll('end');
    updateLatest();
    if (!live) attachRunning(conv);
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
    forgetConversation(cid);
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
      if (!disposed && (e as { status?: number }).status === 404 && get().convId === cid) {
        if (get().shown) toast('这个对话已被删除');
        forgetConversation(cid);
      }
      return;
    }
    if (get().convId !== cid || get().sending || streams.has(cid) || disposed) return;
    const was = get().conv;
    const changed = force || !was || convSig(fresh) !== convSig(was);
    if (changed) {
      requestScroll(scroll.stick ? 'end' : { top: ui.thread ? ui.thread.scrollTop : 0 });
      set({ conv: fresh, epoch: get().epoch + 1, rev: get().rev + 1 });
    } else {
      set({ conv: fresh, rev: get().rev + 1 });
    }
    attachRunning(fresh);
  }

  // ---------- live updates and the module's calls ----------

  function chatChanged(event: ChatEvent | null | undefined): void {
    const s = get();
    if (!s.started || disposed) return;
    loadListSoon();
    const cid = event && event.id;
    if (!cid) return;
    if (cid !== s.convId) {
      if (event.deleted) browser.forget(cid);
      return;
    }
    if (s.sending || streams.has(cid)) {
      // the panel's event can come before `done` (another connection); the old page lost it. Keep it for when the stream is over.
      aside.set(cid, aside.get(cid) === true || event.deleted === true);
      return;
    }
    if (event.deleted) {
      if (s.shown) toast('这个对话已被删除');
      forgetConversation(cid);
      return;
    }
    clearTimeout(timers['reload']);
    timers['reload'] = setTimeout(() => { void reloadOpen(false); }, 200);
  }

  // Every way out of a send or a stream ends in `sending` or `streaming` changing: the event that was kept is then handled as it would have been.
  store.subscribe((s, prev) => {
    if (disposed || !aside.size || s.sending || streams.has(s.convId) || (s.sending === prev.sending && s.streaming === prev.streaming)) return;
    const cid = s.convId;
    const deleted = aside.get(cid);
    aside.clear();
    if (deleted !== undefined) chatChanged({ id: cid, ...(deleted ? { deleted: true } : {}) });
  });

  async function start(): Promise<void> {
    set({ started: true });
    await loadList();
    if (disposed || openSeq !== 0) return;
    const cid = browser.selected();
    if (cid) await openConversation(cid, { force: true });
    else if (timers['draft'] === undefined) loadDraft();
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
    if (on) activate();
    else {
      closeMenu();
      flushDraft();
    }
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
    clearInterval(tick);
    clearTimeout(paintFallback);
    if (paintRaf) cancelAnimationFrame(paintRaf);
    paintRaf = 0;
    paintSet.clear();
    off();
    if (get().rename) set({ rename: null });
    extras.dispose();
    runner.dispose(); // the streams that are read stop
    streams.clear();
    aside.clear();
    controllers.delete(id);
    views.clear();
  }

  const off = onStreamEvent('chat', (e) => chatChanged(e));
  // the thinking timer of an answer that is being thought out (the old page's one interval)
  const tick = setInterval(tickThinking, 500);

  const ctl: ChatController = {
    id,
    store,
    page,
    runner,
    extras,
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
    values,
    stopCurrent,
    isStreaming,
    msgOf: (mid: string) => get().conv?.messages.find((m) => m.id === mid) ?? null,
    thinking: () => {
      const c = get().caps;
      return thinkingView(c.state === 'ok' ? c.data : null, curThinking());
    },
    hint: () => hintText(machinesNow(), get().machine, name(), get().caps),
    paintMessage,
    syncStreams,
    updateLatest,
    takeScroll,
    requestScroll,
    regenerate,
    switchVariant,
    removeUserMsg,
    downloadExport,
    startEdit,
    setEditText,
    removeEditImage,
    cancelEdit,
    saveEdit,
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
  // the login form is shown (logged out, or the login ran out): the pages are gone with the shell; their streams and timers stop
  if (s.auth === 'login') {
    controllers.forEach((c) => c.dispose());
    return;
  }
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
