// The controller of a plugin's generated page in 创作, one per plugin, kept outside the components so that what a page holds (the forms, the
// machine, the jobs, the runner's socket) outlives them. It is `makePage(plugin)` of static/pagegen.js without the DOM: the state `st` is `store`,
// the page object is `page`, and the module's calls (setShown, pick, activate, pluginChanged, machinesChanged, dispose) are methods that the
// registry (registry.ts) and the components reach. The form's values live in the state (`forms`), not in the DOM: the form (PageForm) is
// controlled, and `setValue` is what its `onChange` calls. The counters `formRev`, `sideRev` and `barRev` say a part has to be drawn again
// (the old `ui.formApi.refresh()` / `write()`, `drawSide()` / `jobChanged`, `ui.bar.update()`).
//
// WHERE THE NEXT TASKS PLUG IN (search for `NEXT`)
//   The enlarged view: `openWaiting`, `openJob` and `paramsView` below (view.tsx makes the items, their buttons and the settings block).
//   NEXT (file inputs): `fileHandlers` (fileInputs.ts) get the files `addFiles` decides on.
//   The right-hand column (stage, strip, verdict box, job list) reads `sideRev`, `sel`, `preview`, `queue` and the page's `jobs()` / `waitingItems()`;
//   `Side.tsx` is where it goes.
import { createElement, type ReactNode } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { api, apiRaw } from '../../../api/client';
import type { Plugin, PluginMachine } from '../../../api/types';
import { setupBuildBox } from '../../../lib/buildboxSetup';
import {
  createComfyRunner,
  type ComfyJob,
  type ComfyPage,
  type ComfyRunner,
} from '../../../lib/comfy';
import { interrupted, retireMissing, retryQueue } from '../../../lib/comfy/recovery';
import { withBusy } from '../../../lib/busy';
import { errorText } from '../../../lib/errors';
import { expandSettings } from '../../../lib/expand';
import {
  DRY_MS,
  LISTS_ACTIVE,
  LISTS_SUBMIT,
  NO_BUILD,
  SAVE_MS,
  buildBroken as buildBrokenOf,
  buildBrokenText as buildBrokenTextOf,
  buildCtx as buildCtxOf,
  computeHint,
  dryKeyOf,
  emptyLists,
  fileShares,
  fileTargets,
  formsKeyOf,
  jobsKeyOf,
  loadStateOf,
  machineKeyOf,
  machineSigOf,
  missingText,
  modelNameOf,
  parseSaved,
  respec,
  settingsView as settingsViewOf,
  storedForms,
  type BuildCtx,
  type BuildErr,
  type BuildState,
  type MachineView,
} from '../../../lib/genpage';
import { createHttpRunner, type HttpPage, type HttpRunner, type HttpUrls } from '../../../lib/http';
import type { AudioItem, SoundHost } from '../../../lib/page/audioInput';
import {
  FILE_INPUTS,
  bugText,
  cleanAudio,
  defaultIn,
  kindOfName,
  loadForm,
  machineList,
  migrateForms,
  migrateId,
  migrateJobs,
  modeInputs,
  modeOf,
  normalizePage,
  ownerOf,
  persistForm,
  requiredFailure,
  uploadingFailure,
  resolveValues,
  reuseForm,
  type MachineEntry,
  type PageInput,
  type PageMode,
  type PageSpec,
  type PageView,
  type Rec,
} from '../../../lib/page';
import { clone, isObj } from '../../../lib/page/util';
import { enabledPlugins, instanceOf, plugBlocker, pluginById } from '../../../lib/plugins';
import { navigate } from '../../../router';
import { toast, usePanel } from '../../../store/panel';
import { askRedeploy, openDeployDialog } from '../../../store/pluginDialogs';
import { showLogin } from '../../../store/session';
import { closeLightbox, openLightbox, useLightbox } from '../lightbox/store';
import type { ParamsViewState, ViewItem } from '../lightbox/types';
import type { MachineBarPage } from '../MachineBar';
import { fileHandlers } from './fileInputs';
import { retryInput, restoreFiles } from './retry';
import { VIS, controllers } from './shared';
import { ParamsView, jobItems, waitingItems, type ViewOwner } from './view';

/** The runner of a page: the ComfyUI one, or the one for a service with an HTTP interface (spec.runner). */
export type GenRunner = ComfyRunner | HttpRunner;

/** The state of a generated page (`st` of makePage). */
export interface GenState {
  spec: PageSpec;
  /** JSON of the plugin's `page:` as it was last seen: a change means a new spec. */
  sig: string;
  /** The mode shown. */
  mode: string;
  /** Every mode's values by input id (`forms[mode]` is what the form shows). */
  forms: Record<string, Rec>;
  /** The saved forms of modes the spec no longer has. */
  otherForms: Record<string, unknown>;
  /** The machine picked, "account/session" ('' none). */
  machine: string;
  /** This sub-page is the one on screen. */
  shown: boolean;
  /** The live preview of the running job. */
  preview: { url: string; job: string | null } | null;
  /** Prompts the service still has to run. */
  queue: number | null;
  /** The waiting picture the stage shows (its path). */
  sel: string | null;
  /** The submit's own part is on its way (uploads, requests). */
  submitting: boolean;
  /** The whole submit, its checks included. */
  busy: boolean;
  /** A refused submit's message, shown in the hint line until the form changes. */
  refusal: string;
  /** The line under the submit button. */
  hint: string;
  /** What that line says while a submit is on its way (the progress text). */
  submitHint: string;
  /** The machine's lists: which machine they were read for, the failure, the signature of what was read. */
  lists: { machine: string; error: string; sig: string };
  machineSig: string;
  /** The dry build of the form (the files the machine lacks) or its bug. */
  dry: { result: unknown; error: string };
  build: BuildState;
  /** Grow when a part has to be drawn again. */
  formRev: number;
  sideRev: number;
  barRev: number;
}

/** What the page offers of a machine. */
export type GenMachine = MachineView & { key: string; session: string };

/** An item the 素材库 and the enlarged view hand to the page. */
export type GenItem = ViewItem;

/** A button of a picture's enlarged view that puts it into an input: `{mode, input}`. */
export interface GenSendAction {
  mode?: string;
  input?: string;
  [extra: string]: unknown;
}

/** The members of the page object that components.js and runners.js read (the old `const page = {...}`), as typed here. */
export interface GenPageMembers {
  spec: PageSpec;
  webUiTitle(): string;
  mode(): string;
  modeById(id: string): PageMode | null;
  defaultOf(id: string): unknown;
  /** An input changed (with its value, which is written at once); then what follows a change of the form. */
  onChange(id?: string | null, value?: unknown): void;
  submit(): void;
  expandChoices(): { external: boolean; machine: boolean; externalName: string; machineName: string };
  expand(model: string, text: unknown): Promise<string>;
  reset(): void;
  setMode(id: string): void;
  count(): number;
  machine(): GenMachine | null;
  machines(): MachineEntry[] | null;
  selectMachine(key: string): void;
  ready(): boolean;
  visible(): boolean;
  queue: { (): number | null; (n: number | null): void };
  preview: { (): { url: string; job: string | null } | null; (jobId: string | null, url: string | null): void };
  list(name: string): readonly string[] | null;
  setting(id: string): unknown;
  gotoPlugins(): void;
  jobs(): ReturnType<GenRunner['machineJobs']>;
  waitingItems(): ReturnType<GenRunner['waiting']>;
  waitingLoaded(): boolean;
  selected(): string | null;
  select(path: string | null): void;
  /** Opens a waiting picture in the enlarged view, with the other waiting ones beside it. */
  openWaiting(path: string): void;
  /** Opens a finished job's picture in the enlarged view, with the pictures of the tab's other finished jobs. */
  openJob(job: ReturnType<GenRunner['machineJobs']>[number]): void;
  stageError(path: string): void;
  decide(items: unknown, keep: boolean): Promise<void>;
  isDecided(path: string): boolean;
  cancel(job: ReturnType<GenRunner['machineJobs']>[number]): Promise<void>;
  removeJob(job: ReturnType<GenRunner['machineJobs']>[number]): void;
  clearJobs(): void;
  submitting(): boolean;
  hint(): string;
  canReuse(item: GenItem): boolean;
  reuse(item: GenItem): Promise<void>;
  canSend(item: GenItem, action?: GenSendAction): boolean;
  send(item: GenItem, action: GenSendAction): Promise<void>;
  describe(meta: unknown): Promise<Array<[string, string]> | null> | null;
  jobChanged(job: ReturnType<GenRunner['machineJobs']>[number] | null, full: boolean): void;
  jobFinished(): void;
  /** For the checks and the editor's 试运行: the stored shape of a mode's form, the values build.js gets, the build's result, the ctx. */
  form(mode?: string): Rec;
  readonly lists: ReturnType<GenRunner['listsNow']> | null;
  resolved(mode?: string): Rec;
  dryBuild(mode?: string): Promise<unknown>;
  testCtx(mode?: string): BuildCtx;
  readonly runner: GenRunner;
  readonly url: HttpUrls;
  /** The card's element, once the page is drawn (the old `page.el`). */
  readonly el: HTMLElement | null;
  /** What the module calls. */
  pick(): void;
  activate(): void;
  setShown(on: boolean): void;
  pluginChanged(p: Plugin): void;
  machinesChanged(): void;
  settingsChanged(): void;
  libraryChanged(change?: unknown): void;
  addFiles(files: ArrayLike<File>): void;
  /** The settings that made a picture, for the enlarged view (the block of view.tsx; null: none). */
  paramsView(item: GenItem, view: ParamsViewState): ReactNode;
  saveNow(): void;
  fromParams(meta: unknown): Promise<{ mode: string; values: Rec } | null>;
  dispose(): void;
}

/** The page object: a ComfyPage, an HttpPage, a MachineBarPage and a PageView at once. */
export type GenPage = ComfyPage & HttpPage & MachineBarPage & PageView & GenPageMembers;

export interface GenController {
  readonly id: string;
  readonly store: StoreApi<GenState>;
  readonly page: GenPage;
  readonly runner: GenRunner;
  /** The element of the card, handed over by the component (for the focus, the scroll and the drop). */
  readonly ui: { card: HTMLElement | null };
  name(): string;
  heading(): string;
  pluginNow(): Plugin;
  /** The plugin's `placeholder`: why it cannot run ('' when it can). */
  placeholder(): string;
  buildBroken(): boolean;
  pick(): void;
  activate(): void;
  setShown(on: boolean): void;
  pluginChanged(p: Plugin): void;
  machinesChanged(): void;
  settingsChanged(): void;
  libraryChanged(change?: unknown): void;
  saveNow(): void;
  dispose(): void;
  /** An input of the form changed: its value is written, then what the old `page.onChange` did. */
  setValue(id: string, value: unknown): void;
  setMode(id: string): void;
  reset(): void;
  addFiles(files: ArrayLike<File>): void;
  submitClick(): void;
  retryJobs(one?: ComfyJob): void;
  /** The element of an input (`data-input`) inside this card gets the focus (the old `ui.formApi.parts.get(id).focus()`). */
  focusInput(id: string, opt?: { preventScroll?: boolean }): void;
  /** The page on screen (its sub-page, then its card). Resolves once it was drawn and scrolled to. */
  showPage(): Promise<void>;
  /** The first input marked `prompt: true`. */
  promptInput(): PageInput | null;
}

const ADOPTED = 'moss-gen';

/** Wait until the page has been drawn after a change of the route (a frame; the timer is for a browser tab that is hidden). */
const afterDraw = (): Promise<void> => new Promise<void>((r) => {
  const t = setTimeout(r, 100);
  requestAnimationFrame(() => { clearTimeout(t); r(); });
});

const buildBox = () => setupBuildBox();

/** A plugin gets a generated page's controller: the registry makes one for each. */
export function createGenController(plugin: Plugin): GenController {
  const id = plugin.id;
  const enc = encodeURIComponent;
  const FORMS_KEY = formsKeyOf(id);
  const MACHINE_KEY = machineKeyOf(id);
  const JOBS_KEY = jobsKeyOf(id);
  let p = plugin;
  let disposed = false;
  let runner: GenRunner | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let dryTimer: ReturnType<typeof setTimeout> | undefined;
  let dryBusy = false;
  let dryAgain = false;
  let dryKey = '';
  let buildPromise: Promise<boolean> | null = null;
  const ui: GenController['ui'] = { card: null };

  const initialSpec = normalizePage(plugin.page);
  const store = createStore<GenState>(() => ({
    spec: initialSpec,
    sig: JSON.stringify(plugin.page),
    mode: '',
    forms: {},
    otherForms: {},
    machine: '',
    shown: false,
    preview: null,
    queue: null,
    sel: null,
    submitting: false,
    busy: false,
    refusal: '',
    hint: '',
    submitHint: '',
    lists: { machine: '', error: '', sig: '' },
    machineSig: '',
    dry: { result: null, error: '' },
    build: NO_BUILD,
    formRev: 0,
    sideRev: 0,
    barRev: 0,
  }));
  const get = store.getState;
  const set = store.setState;
  const bump = (k: 'formRev' | 'sideRev' | 'barRev'): void => set((s) => ({ [k]: s[k] + 1 }) as Partial<GenState>);
  const rn = (): GenRunner => runner as GenRunner;

  const pluginNow = (): Plugin => pluginById(usePanel.getState().plugins?.plugins, id) ?? p;
  const name = (): string => pluginNow().name || id;
  const heading = (): string => (typeof get().spec.title === 'string' && get().spec.title) || name();
  const placeholder = (): string => pluginNow().placeholder || '';
  const panelMachine = (key: string): PluginMachine | null => (usePanel.getState().machines || []).find((m) => `${m.account}/${m.session}` === key) ?? null;
  const machineRec = (): PluginMachine | null => panelMachine(get().machine);
  const instOf = (m: PluginMachine | null) => instanceOf(m, id);
  const machinesNow = (): MachineEntry[] | null => {
    const s = usePanel.getState();
    return machineList(id, s.machines, s.accounts);
  };
  const promptInput = (): PageInput | null => get().spec.inputs.find((i) => i.prompt === true && i.id) || null;
  const countInput = (): PageInput | null => modeInputs(get().spec, get().mode).find((i) => i.type === 'count') || null;
  const machineLists = (): boolean => Object.values(get().spec.lists || {}).some((s) => isObj(s) && (s['models'] || s['enum']));
  const listsKnown = (): boolean => !machineLists() || (!!get().machine && get().lists.machine === get().machine);
  const buildBroken = (): boolean => buildBrokenOf(get().spec.runner, get().build);
  const buildBrokenText = (): string => buildBrokenTextOf(name(), get().spec.runner, get().build, get().spec.build);
  const ready = (): boolean => {
    const i = instOf(machineRec());
    return !!(i && i.phase === 'ready' && i.connected);
  };
  const machineNow = (): GenMachine | null => {
    const m = machineRec();
    if (!m) return null;
    const i = instOf(m);
    return {
      key: get().machine, session: m.session, label: m.label, vram_gb: m.vram_gb == null ? null : m.vram_gb,
      variant: (i && i.variant) || '', variant_name: (i && i.variant_name) || '', env: i && isObj(i.env) ? i.env : {},
    };
  };
  const machineSig = (): string => machineSigOf(get().machine, machineNow(), ready());

  // ---------- the page object of components.js and the runners ----------

  const page: GenPage = {
    plugin: id,
    get spec() { return get().spec; },
    pluginName: name,
    webUiTitle: () => { const pp = pluginNow(); return pp.web_ui ? pp.web_ui.title || '' : ''; },
    mode: () => get().mode,
    modeById: (mid: string) => modeOf(get().spec, mid),
    defaultOf: (iid: string) => defaultIn(get().spec, get().mode, iid),
    onChange(iid?: string | null, value?: unknown) {
      // what follows a change: the form's values were written here, the rest is saved and checked soon
      if (iid != null && value !== undefined) writeValue(get().mode, iid, value);
      set({ refusal: '' });
      // another model for 扩写 on the machine: the 扩写 row names it
      const pi = promptInput();
      if (pi && pi['expand_model'] && iid === pi['expand_model']) bump('formRev');
      saveSoon();
      bump('formRev');
      scheduleDry();
    },
    submit: () => submitClick(),
    // the prompt's 扩写 (components.js, spec.expand)
    expandChoices: () => {
      const outside = expandSettings(usePanel.getState().settings);
      const b = get().build;
      return {
        external: !!outside.configured,
        machine: get().spec.runner !== 'http' && !(b.state === 'ok' && !b.fns.includes('expand')),
        // the models' names, '' while not known (no outside model set up, no machine picked)
        externalName: outside.configured ? String(outside.model || '') : '',
        machineName: expandModelName(),
      };
    },
    expand: (model: string, text: unknown) => expandPrompt(model, text),
    reset,
    setMode,
    count() {
      const c = countInput();
      const v = c ? get().forms[get().mode]?.[c.id as string] : undefined;
      return c && typeof v === 'number' ? v : c && v != null ? Number(v) || 1 : 1;
    },
    machine: machineNow,
    machineKey: () => get().machine,
    machines: machinesNow,
    /** The user picked a machine; '' picks none (the state before the first pick). */
    selectMachine(key: string) {
      const k = key ? String(key) : '';
      if (k === get().machine) return;
      setMachine(k);
      activate();
    },
    ready,
    sharedComfy: () => !!instOf(machineRec())?.comfy_workflow,
    visible: () => VIS.visible,
    // read by the parts without arguments, reported by the runner with them
    queue: ((...a: [] | [number | null]) => {
      if (!a.length) return get().queue;
      set({ queue: a[0] as number | null });
      bump('barRev');
      return undefined;
    }) as GenPage['queue'],
    preview: ((...a: [] | [string | null, string | null]) => {
      if (!a.length) return get().preview;
      const [jobId, url] = a;
      set({ preview: url ? { url, job: jobId } : null });
      bump('sideRev');
      return undefined;
    }) as GenPage['preview'],
    list: (n: string) => (runner ? runner.list(n) : null),
    setting(sid: string) { const s = pluginNow().settings; return s ? s[sid] : undefined; },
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
    // deploying from the page, with the variant the user saw (the same API as the dialog)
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
    gotoPlugins() { navigate({ tab: 'create', sub: 'plugins' }); },
    jobs: () => (runner ? runner.machineJobs() : []),
    waitingItems: () => (runner ? runner.waiting() : []),
    waitingLoaded: () => !!(runner && runner.waitingLoaded()),
    selected: () => get().sel,
    select(path: string | null) {
      set({ sel: path || null });
      drawSide();
    },
    // the enlarged view of a waiting picture and of a job's pictures (pagegen.js: openWaiting, openJob)
    openWaiting(path: string) {
      const list = rn().waiting();
      const i = list.findIndex((it) => it.path === path);
      if (i >= 0) openLightbox(waitingItems(owner(), list), i);
    },
    openJob(job) {
      const { items, index } = jobItems(owner(), rn(), job.id);
      if (index >= 0) openLightbox(items, index);
    },
    stageError: (path: string) => rn().stageError(path),
    decide: (items: unknown, keep: boolean) => rn().decide(items, keep),
    isDecided: (path: string) => rn().isDecided(path),
    cancel: (job) => rn().cancel(job),
    removeJob: (job) => rn().removeJob(job),
    clearJobs: () => rn().clearJobs(),
    // the whole submit, its checks included: the button stays off and the hint line keeps its progress text
    submitting: () => get().submitting || get().busy,
    hint: () => get().hint,
    canReuse(item: GenItem) {
      const meta = (item.meta || item.params) as Rec | null | undefined;
      return !!(meta && meta['mode'] && modeOf(get().spec, meta['mode']) && ownerOf(meta, item.plugin, lookup()) === page);
    },
    reuse: (item: GenItem) => reuse(item).catch((e: unknown) => { toast(errorText(e), 'error'); }),
    canSend(item: GenItem, action?: GenSendAction) {
      const input = action && action.mode && modeOf(get().spec, action.mode) ? modeInputs(get().spec, action.mode).find((i) => i.id === action.input) : null;
      if (!input || !FILE_INPUTS.includes(String(input.type))) return false;
      const kind = item.kind || kindOfName(item.name || item.path || item.src);
      return input.type === 'images' ? kind === 'image' : kind === 'audio';
    },
    send,
    describe,
    // the sounds of an input as of the mode shown now: an upload writes back to that mode (the sound input's own uploads, form/AudioField.tsx)
    soundHost(iid: string): SoundHost {
      const mode = get().mode;
      const input = modeInputs(get().spec, mode).find((i) => i.id === iid);
      const list = (): AudioItem[] => (input ? (cleanAudio(input, (get().forms[mode] ?? {})[iid]) as AudioItem[]) : []);
      return {
        find: (key) => list().find((x) => x.key === key),
        change(key, fn) {
          const cur = list();
          const i = cur.findIndex((x) => x.key === key);
          const old = cur[i];
          if (i < 0 || !old) return false;
          const next = cur.slice();
          const to = fn(old);
          if (to) next[i] = to;
          else next.splice(i, 1);
          if (get().mode === mode) page.onChange(iid, next);
          else {
            writeValue(mode, iid, next);
            saveSoon();
          }
          return true;
        },
      };
    },
    // runner reports
    jobChanged(job) {
      if (disposed) return;
      // A /prompt response can arrive after the machine disappeared from the panel.
      if (job && (job.status === 'running' || job.status === 'queued') && !panelMachine(job.machine)) {
        reconcileJobs(page.machines());
      }
      autoSelect();
      bump('sideRev');
    },
    jobFinished() { /* the old page did nothing */ },
    // for checks and the editor's 「试运行」
    form(mid?: string) { return clone(persistForm(get().spec, get().forms[mid || get().mode] || {})); },
    get lists() { return listsKnown() && runner ? runner.listsNow() : null; },
    resolved(mid?: string) {
      const m = mid || get().mode;
      return resolveValues(get().spec, m, get().forms[m] || {}, page, { index: 0, dry: true });
    },
    async dryBuild(mid?: string) {
      const m = mid || get().mode;
      if (!(await ensureBuild())) throw new Error(buildBrokenText());
      const values = page.resolved(m);
      return buildBox().call(get().build.key, 'build', [{ mode: m, values }, buildCtx(m, rn().jobCtx(m, 0, 1), true)]);
    },
    testCtx(mid?: string) { return emptyLists(buildCtx(mid || get().mode, rn().jobCtx(mid || get().mode, 0, 1), false)); },
    get runner() { return rn(); },
    get url() { return rn().url; },
    get el() { return ui.card; },
    // used by the module
    pick: () => pickMachine(),
    activate: () => activate(),
    setShown,
    pluginChanged,
    machinesChanged,
    // the panel's settings changed: the stage's hint (自动放入素材库), the 扩写 row's outside model
    settingsChanged() { bump('sideRev'); bump('formRev'); },
    libraryChanged: (change?: unknown) => rn().libraryChanged(change),
    addFiles,
    paramsView: (item: GenItem, view: ParamsViewState) => createElement(ParamsView, { page, item, view }),
    saveNow: () => saveForms(),
    fromParams: (meta: unknown) => fromParamsOf(meta),
    dispose,
    // the runner and the components that were given the page
    onUnauthorized: showLogin,
    pluginPackage: () => (typeof pluginNow()['package'] === 'string' ? (pluginNow()['package'] as string) : ''),
  };

  /** What a picture of this page needs of it (its id, the verdict, the modes' names). */
  const owner = (): ViewOwner => ({ id, page });

  /** The pages as `ownerOf` looks them up: by plugin id, with the page that takes the legacy page over. */
  function lookup() {
    return {
      get: (pid: string) => controllers.get(pid)?.page,
      migrate: migrateId(enabledPlugins(usePanel.getState().plugins?.plugins)),
    };
  }

  // ---------- state ----------

  /** The legacy page's browser state, once per storage, before the runner reads its jobs. (pagegen.js: migrateLegacy) */
  function migrateLegacy(): void {
    try {
      if (localStorage.getItem(FORMS_KEY) == null) {
        const raw = localStorage.getItem('cg-gen') || localStorage.getItem('cg-gen:default');
        let old: unknown = null;
        try { old = raw ? JSON.parse(raw) : null; } catch { old = null; }
        if (isObj(old)) localStorage.setItem(FORMS_KEY, JSON.stringify(migrateForms(get().spec, old)));
        const m = localStorage.getItem('cg-gen-machine');
        if (m && localStorage.getItem(MACHINE_KEY) == null) localStorage.setItem(MACHINE_KEY, m);
      }
    } catch { /* no storage: nothing to take over */ }
    try {
      if (sessionStorage.getItem(JOBS_KEY) == null) {
        let old: unknown = null;
        try { old = JSON.parse(sessionStorage.getItem('cg-gen-jobs') || 'null'); } catch { old = null; }
        const jobs = migrateJobs(get().spec, old);
        if (jobs.length) sessionStorage.setItem(JOBS_KEY, JSON.stringify(jobs));
        const c = sessionStorage.getItem('cg-gen-client');
        if (c && !sessionStorage.getItem('cg-page-client')) sessionStorage.setItem('cg-page-client', c);
      }
    } catch { /* no storage */ }
  }

  function loadState(): void {
    let raw: string | null;
    try { raw = localStorage.getItem(FORMS_KEY); } catch { raw = null; }
    const s = loadStateOf(get().spec, parseSaved(raw), page);
    set({ forms: s.forms, otherForms: s.otherForms, mode: s.mode });
  }

  /** The form of the mode shown exists (a mode the spec has but nothing stored). */
  function ensureForm(): void {
    const { forms, spec, mode } = get();
    if (!forms[mode]) set({ forms: { ...forms, [mode]: loadForm(spec, mode, {}, page) } });
  }

  /** One input's value, written into the form of a mode (in place: a submit under way sees it, as the old page's did). */
  function writeValue(mode: string, iid: string, value: unknown): void {
    const forms = get().forms;
    const f = forms[mode] || (forms[mode] = {});
    f[iid] = value;
  }

  function saveForms(): void {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (disposed) return;
    const { spec, forms, otherForms, mode } = get();
    try { localStorage.setItem(FORMS_KEY, JSON.stringify({ v: 1, mode, forms: storedForms(spec, forms, otherForms) })); } catch { /* for this visit only */ }
  }

  function saveSoon(): void {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveForms, SAVE_MS);
  }

  // ---------- what the page shows ----------

  /** What the stage shows when nobody picked: like the legacy page, the oldest waiting picture while nothing runs. */
  function autoSelect(): void {
    if (!runner) return;
    const list = runner.waiting();
    const jobs = runner.machineJobs();
    const active = jobs.some((j) => j.status === 'running' || j.status === 'queued');
    let sel = get().sel;
    if (sel && !list.some((it) => it.path === sel)) sel = null;
    if (!sel && !active && list[0]) sel = list[0].path;
    if (sel !== get().sel) set({ sel });
  }

  function drawSide(): void {
    if (disposed) return;
    autoSelect();
    bump('sideRev');
  }

  /** M5: the line under the button. */
  function updateHint(): void {
    const s = get();
    set({
      hint: computeHint({
        placeholder: placeholder(),
        name: name(),
        ready: ready(),
        refusal: s.refusal,
        listsKnown: listsKnown(),
        listsError: s.lists.error,
        dryError: s.dry.error,
        dryResult: s.dry.result,
      }),
    });
  }

  // ---------- build.js ----------

  /** build.js of the installed package in the build box; resolves true when it can be called. */
  function ensureBuild(): Promise<boolean> {
    const key = `${id}@${(typeof pluginNow()['package'] === 'string' ? (pluginNow()['package'] as string) : '') || ''}`;
    const b = get().build;
    const retry = b.state === 'error' && !!b.error && (b.error.kind === 'fetch' || b.error.kind === 'crash');
    if (b.key === key && buildPromise && !retry) return buildPromise;
    if (b.key && b.key !== key) buildBox().drop(b.key);
    let mine: BuildState = { key, state: 'loading', fns: [], error: null };
    set({ build: mine });
    const change = (patch: Partial<BuildState>): boolean => {
      if (get().build !== mine) return false;
      mine = { ...mine, ...patch };
      set({ build: mine });
      return true;
    };
    const run = (async (): Promise<boolean> => {
      let source: string;
      try {
        const r = await apiRaw('GET', `/api/plugins/${enc(id)}/file?path=${enc(String(get().spec.build))}`, { text: true });
        if (!r.ok) throw new Error((isObj(r.data) && typeof r.data['error'] === 'string' && r.data['error']) || `HTTP ${r.status}`);
        source = String(r.data == null ? '' : r.data);
      } catch (e) {
        change({ state: 'error', error: { kind: 'fetch', message: errorText(e), line: 0, column: 0 } });
        return false;
      }
      const res = await buildBox().load(key, source);
      if (get().build !== mine) return false;
      if (res && res.ok) change({ state: 'ok', fns: res.fns || [] });
      else {
        const err = (res && !res.ok ? res.error : null) as BuildErr | null;
        change({ state: err && err.kind === 'unsupported' ? 'unsupported' : 'error', error: err || { kind: 'crash', message: '加载失败' } });
      }
      return mine.state === 'ok';
    })();
    buildPromise = run;
    return run;
  }

  function buildCtx(_mode: string, job: BuildCtx['job'] | null | undefined, dry: boolean): BuildCtx {
    return buildCtxOf(id, get().spec, machineNow(), rn().listsNow(), settingsViewOf(pluginNow()), job, dry);
  }

  // ---------- the machine ----------

  function reconcileJobs(ms: MachineEntry[] | null): void {
    if (runner?.kind !== 'comfyui' || !ms) return;
    if (retireMissing(runner.jobs, ms, Date.now())) {
      runner.saveJobs();
      drawSide();
    }
  }

  /** B2: the first time, the machine used last, else the first that runs the plugin; never a switch by itself. */
  function pickMachine(): void {
    const ms = page.machines();
    reconcileJobs(ms);
    if (!get().machine && ms) {
      const runs = ms.filter((m) => m.instance && m.instance.phase === 'ready' && m.instance.connected);
      if (runs.length) {
        let saved: string | null = null;
        try { saved = localStorage.getItem(MACHINE_KEY); } catch { saved = null; }
        setMachine((runs.find((m) => m.key === saved) || runs[0])?.key ?? '');
      } else if (ms.length) {
        // nothing runs it yet: show the machine being deployed to, else the first, so its deploy button is there
        setMachine((ms.find((m) => m.instance && m.instance.phase === 'deploying') || ms[0])?.key ?? '');
      }
    }
    bump('barRev');
  }

  /** B5: another machine: its socket, lists, preview, queue count and stage pick start over. */
  function setMachine(key: string): void {
    rn().close();
    try { if (key) localStorage.setItem(MACHINE_KEY, key); } catch { /* for this visit only */ }
    dryKey = '';
    set({ machine: key, preview: null, sel: null, queue: null, refusal: '', lists: { machine: '', error: '', sig: '' }, dry: { result: null, error: '' } });
    set({ machineSig: machineSig() });
    bump('barRev');
    bump('formRev');
    drawSide();
    updateHint();
  }

  /** The machine's lists, at most `maxAge` old; the form follows when they changed. */
  function readLists(maxAge: number): Promise<unknown> {
    const machine = get().machine;
    return rn().lists(undefined, { maxAge }).then((v) => {
      if (get().machine !== machine || disposed) return v;
      const sig = JSON.stringify(rn().listsNow());
      const changed = sig !== get().lists.sig;
      set({ lists: { machine, error: '', sig } });
      if (changed) {
        bump('formRev');
        dryKey = '';
      }
      updateHint();
      scheduleDry();
      return v;
    }, (e: unknown) => {
      if (get().machine === machine && !disposed) {
        set({ lists: { ...get().lists, error: errorText(e) } });
        updateHint();
      }
      throw e;
    });
  }

  /** A7, M2: socket, lists and waiting pictures, when the page is in view or the machine is ready. */
  function activate(): void {
    if (disposed) return;
    bump('barRev');
    if (ready()) {
      rn().connect();
      readLists(LISTS_ACTIVE).catch(() => { /* the hint line says why */ });
    }
    if (VIS.visible && rn().pending.dirty) void rn().loadPending();
    updateHint();
  }

  function machinesChanged(): void {
    if (disposed) return;
    pickMachine();
    const i = instOf(machineRec());
    if (ready()) (rn().watchLog as (log?: unknown) => unknown)(i && i.log);
    else rn().close();
    const sig = machineSig();
    if (sig !== get().machineSig) {
      set({ machineSig: sig });
      // the deployed env (follow, exclude) or the readiness changed
      bump('formRev');
      dryKey = '';
      scheduleDry();
    }
    updateHint();
    const open = rn().machineJobs().some((j) => j.status === 'queued' || j.status === 'running');
    if (VIS.visible || open) activate();
  }

  // ---------- modes, reset, files ----------

  function setMode(mid: string): void {
    if (!modeOf(get().spec, mid) || mid === get().mode) return;
    set({ mode: mid, refusal: '', dry: { result: null, error: '' } });
    dryKey = '';
    ensureForm();
    bump('formRev');
    saveSoon();
    updateHint();
    scheduleDry();
  }

  /** W4: this mode's defaults; the inputs of `reset.keep` and the pictures (not parameters) stay. */
  function reset(): void {
    const { spec, mode, forms } = get();
    const cur = forms[mode] || {};
    const fresh = loadForm(spec, mode, {}, page);
    const keep = isObj(spec.reset) && Array.isArray(spec.reset['keep']) ? (spec.reset['keep'] as string[]) : [];
    keep.forEach((k) => { if (cur[k] !== undefined) fresh[k] = cur[k]; });
    modeInputs(spec, mode).forEach((i) => { if (FILE_INPUTS.includes(String(i.type))) fresh[i.id as string] = cur[i.id as string]; });
    set({ forms: { ...forms, [mode]: { ...cur, ...fresh } }, refusal: '' });
    bump('formRev');
    saveSoon();
    updateHint();
    scheduleDry();
    const m = modeOf(spec, mode);
    toast(`「${m ? String(m.label) : mode}」的参数已恢复默认`);
  }

  /** L5: dropped or pasted files go to the first file input; a mode without one switches to `paste_mode` first. */
  function addFiles(files: ArrayLike<File>): void {
    const list = Array.from(files);
    let t = fileTargets(modeInputs(get().spec, get().mode));
    if (!t.images && !t.audio) {
      const pm = get().spec['paste_mode'];
      const target = pm ? modeOf(get().spec, pm) : null;
      if (!target) {
        toast(`「${heading()}」的这个方式不用文件`, 'error');
        return;
      }
      setMode(target.id);
      toast(`已切换到「${String(target.label)}」`);
      t = fileTargets(modeInputs(get().spec, get().mode));
      if (!t.images && !t.audio) return;
    }
    // NEXT (file inputs): fileHandlers.images / fileHandlers.audio put the files into their input
    fileShares(t, list).forEach((s) => { fileHandlers[s.kind]?.(ctl, s.input, s.files, null); });
  }

  /** V4c: the page in view: its sub-page, then its card. */
  async function showPage(): Promise<void> {
    const sub = `create/${id}`;
    if (usePanel.getState().createSub !== sub) navigate({ tab: 'create', sub });
    await afterDraw();
    if (ui.card) ui.card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function focusInput(iid: string, opt?: { preventScroll?: boolean }): void {
    const el = ui.card?.querySelector<HTMLElement>(`[data-input="${CSS.escape(iid)}"]`);
    if (el) el.focus(opt);
  }

  function focusPrompt(): void {
    const pi = promptInput();
    if (pi) focusInput(pi.id as string, { preventScroll: true });
  }

  // ---------- submit ----------

  /** A user's mistake: the input focused, the message in the hint line and (thrown) as a toast. */
  function refuse(inputId: unknown, message: string): never {
    if (typeof inputId === 'string' && inputId) focusInput(inputId);
    set({ refusal: message });
    updateHint();
    throw new Error(message);
  }

  /** One call of build.js: a user error refuses, anything else is a bug of build.js. */
  async function callBuild(fn: string, args: unknown): Promise<unknown> {
    try {
      return await buildBox().call(get().build.key, fn, args);
    } catch (e) {
      const x = e as { kind?: string; input?: unknown; message?: string } | null;
      if (x && x.kind === 'user') refuse(x.input, String(x.message));
      throw new Error(bugText(name(), e), { cause: e });
    }
  }

  /**
   * The name of the model 扩写 uses on the machine: what the input the prompt's `expand_model` names
   * holds now (a select's name for it, else the file's name), '' while that is not known.
   */
  function expandModelName(): string {
    const pi = promptInput();
    const holder = pi && pi['expand_model'] ? get().spec.inputs.find((i) => i.id === pi['expand_model']) || null : null;
    const form = get().forms[get().mode];
    if (!holder || !machineRec() || !form) return '';
    let value: unknown;
    try { value = resolveValues(get().spec, get().mode, form, page, { index: 0, dry: true })[holder.id as string]; } catch { value = ''; }
    return modelNameOf(holder, value);
  }

  /**
   * 扩写 of the prompt: the outside model of the 设置 tab (the panel asks it), or the machine's model
   * (build.js expand, run by the runner as a text-only workflow). Both follow the 设置 tab's instruction.
   */
  async function expandPrompt(model: string, text: unknown): Promise<string> {
    const prompt = String(text == null ? '' : text).trim();
    if (!prompt) throw new Error('先写提示词');
    if (model === 'external') {
      const r = await api<{ text?: string }>('POST', '/api/expand', { prompt });
      return String((r && r.text) || '');
    }
    if (!ready()) {
      throw new Error(get().machine ? `选中的机器上「${name()}」没有在运行：换一台，或者改用外部模型` : `先在上面选一台运行「${name()}」的机器，或者改用外部模型`);
    }
    if (!(await ensureBuild())) throw new Error(buildBrokenText());
    const r = rn();
    if (!get().build.fns.includes('expand') || !('runText' in r) || typeof r.runText !== 'function') throw new Error(`「${name()}」不能用机器上的模型扩写，请改用外部模型`);
    const mode = get().mode;
    const values = resolveValues(get().spec, mode, get().forms[mode], page, { index: 0, dry: true });
    const pi = promptInput();
    if (pi) values[pi.id as string] = prompt;
    const ctx = { ...buildCtx(mode, null, true), expandSystem: expandSettings(usePanel.getState().settings).system };
    let built: unknown;
    try {
      built = await buildBox().call(get().build.key, 'expand', [{ mode, values }, ctx]);
    } catch (e) {
      const x = e as { kind?: string; message?: string } | null;
      throw new Error(x && x.kind === 'user' ? String(x.message) : bugText(name(), e), { cause: e });
    }
    if (!isObj(built) || !isObj(built['prompt']) || built['text'] == null) throw new Error(`「${name()}」的 build.js：expand() 要返回 { prompt, text }`);
    return r.runText(built['prompt'], String(built['text']));
  }

  async function doSubmit(): Promise<void> {
    if (!ready()) {
      throw new Error(get().machine ? `选中的机器上「${name()}」没有在运行，请换一台` : `先在上面选一台运行「${name()}」的机器`);
    }
    const spec = get().spec;
    const mode = get().mode;
    const machine = get().machine;
    const form = get().forms[mode] as Rec;
    const failed = requiredFailure(spec, mode, form, page);
    if (failed) refuse(failed.input, failed.message);
    const uploading = uploadingFailure(spec, mode, form, page);
    if (uploading) refuse(uploading.input, uploading.message);
    if (!(await ensureBuild())) throw new Error(buildBrokenText());
    const draft = resolveValues(spec, mode, form, page, { index: 0, dry: true });
    const c = countInput();
    const count = c ? Math.max(1, Math.round(Number(draft[c.id as string]) || 1)) : 1;
    if (get().build.fns.includes('validate')) {
      const v = await callBuild('validate', [{ mode, values: draft }, buildCtx(mode, rn().jobCtx(mode, 0, count), true)]);
      const first = Array.isArray(v) && v.length ? (v[0] as { input?: unknown; message?: unknown } | null) : null;
      if (first) refuse(first.input, String(first.message || ''));
    }
    await readLists(LISTS_SUBMIT);
    if (get().machine !== machine) throw new Error('机器换了，请再点一次');
    // the files the machine lacks, before anything is uploaded
    const check = await callBuild('build', [{ mode, values: draft }, buildCtx(mode, rn().jobCtx(mode, 0, count), true)]);
    const lacks = missingText(check);
    if (lacks) throw new Error(lacks);
    set({ submitting: true });
    try {
      const items = modeInputs(spec, mode).filter((i) => FILE_INPUTS.includes(String(i.type))).flatMap((i) => (Array.isArray(form[i.id as string]) ? (form[i.id as string] as unknown[]) : []));
      if (items.some((it) => it && (!(it as Rec)['name'] || (it as Rec)['lib']))) set({ submitHint: '正在上传图片…' });
      for (const it of items) {
        if (it) {
          (it as Rec)['name'] = await rn().prepareFile(it);
          bump('formRev');
        }
      }
      saveSoon();
      set({ submitHint: count > 1 ? `正在提交 ${count} 个任务…` : '正在提交…' });
      const seed = modeInputs(spec, mode).find((i) => i.type === 'seed');
      const random = !!(seed && isObj(form[seed.id as string]) && (form[seed.id as string] as Rec)['random']);
      let last: unknown = null;
      for (let i = 0; i < count; i += 1) {
        const values = resolveValues(spec, mode, form, page, { index: i });
        const job = rn().jobCtx(mode, i, count);
        const built = await callBuild('build', [{ mode, values }, buildCtx(mode, job, false)]);
        const lack = i === 0 ? missingText(built) : '';
        if (lack) throw new Error(lack);
        if (disposed || machine !== get().machine || !ready()) throw new Error('机器已切换或连接中断，已停止提交');
        const r = rn();
        const request = { ...job, mode, values, ctx: buildCtx(mode, job, false) };
        if (r.kind === 'comfyui') await r.submit(built, request, { values });
        else await r.submit(built, request);
        if (seed) last = values[seed.id as string];
      }
      // K3: a random seed shows the last one used
      if (random && seed && last != null) {
        writeValue(mode, seed.id as string, { value: last, random: true });
        bump('formRev');
      }
      set({ refusal: '' });
    } finally {
      set({ submitting: false });
      saveForms();
      if (machine === get().machine) drawSide();
      updateHint();
    }
  }

  /** The button, Enter in a field or Ctrl+Enter in the prompt; a submit that cannot go says why (a toast). */
  function submitClick(): void {
    if (get().busy || disposed) return;
    // while the checks run the line keeps what it said
    set({ submitHint: get().hint });
    void withBusy((b) => { set({ busy: b }); }, doSubmit).finally(() => {
      set({ submitHint: '' });
      updateHint();
    });
  }

  /** Rebuild each prompt independently. The current form, its random seed and its count are never used. */
  function retryJobs(one?: ComfyJob): void {
    const r = rn();
    if (disposed || get().busy || !ready() || r.kind !== 'comfyui') return;
    const queue = retryQueue(r.jobs, one);
    if (!queue.length) return;
    const { machine, spec } = get();
    const target = instOf(machineRec());
    const current = (): boolean => !disposed && ready() && machine === get().machine && spec === get().spec
      && instOf(machineRec())?.started_at === target?.started_at;
    const checkTarget = (): void => {
      if (!current()) throw new Error('机器或部署已变化，未提交的任务仍可恢复');
    };
    void withBusy((busy) => { set({ busy, submitting: busy }); }, async () => {
      set({ submitHint: '正在检查模型…' });
      if (!(await ensureBuild())) throw new Error(buildBrokenText());
      await readLists(LISTS_SUBMIT);
      let submitted = 0;
      for (const [index, old] of queue.entries()) {
        checkTarget();
        if (!interrupted(old) || !r.jobs.includes(old)) continue;
        set({ submitHint: `正在重新提交 ${index + 1}/${queue.length}…` });
        try {
          const { mode, values } = await retryInput(spec, old, page, fromParamsOf);
          checkTarget();
          const job = r.jobCtx(mode, 0, 1);
          const dry = buildCtx(mode, job, true);
          if (get().build.fns.includes('validate')) {
            const issues = await callBuild('validate', [{ mode, values }, dry]);
            if (Array.isArray(issues) && issues.length) throw new Error(String(issues[0]?.message || '原任务参数无效'));
          }
          const missing = missingText(await callBuild('build', [{ mode, values }, dry]));
          if (missing) throw new Error(missing);
          await restoreFiles(spec, mode, values, async (name) => {
            checkTarget();
            return r.prepareFile({ name, lib: `uploads/${name}` });
          });
          checkTarget();
          const ctx = buildCtx(mode, job, false);
          const built = await callBuild('build', [{ mode, values }, ctx]);
          const lacks = missingText(built);
          if (lacks) throw new Error(lacks);
          checkTarget();
          await r.submit(built, { ...job, mode, values, ctx }, { values, replace: old });
          submitted += 1;
        } catch (e) {
          checkTarget();
          old.error = errorText(e);
          r.saveJobs();
          drawSide();
        }
      }
      if (submitted === queue.length) toast(`已重新提交 ${submitted} 个任务`, 'success');
      else toast(`已重新提交 ${submitted} 个，${queue.length - submitted} 个未提交，请查看待恢复列表`, 'error');
    }).finally(() => { set({ submitHint: '' }); updateHint(); });
  }

  // ---------- dry runs ----------

  function scheduleDry(): void {
    clearTimeout(dryTimer);
    dryTimer = setTimeout(() => { void runDry(); }, DRY_MS);
  }

  async function runDry(): Promise<void> {
    if (disposed || !get().shown || !ready() || !listsKnown() || get().submitting) return;
    if (dryBusy) {
      dryAgain = true;
      return;
    }
    dryBusy = true;
    try {
      if (!(await ensureBuild())) return;
      const { spec, mode, forms } = get();
      const values = resolveValues(spec, mode, forms[mode], page, { index: 0, dry: true });
      const ctx = buildCtx(mode, { index: 0, count: 1, stamp: 'dry', prefix: `gen/new/${mode}_dry` }, true);
      const key = dryKeyOf(get().build.key, mode, values, ctx);
      if (key === dryKey) return;
      try {
        const r = await buildBox().call(get().build.key, 'build', [{ mode, values }, ctx]);
        dryKey = key;
        set({ dry: { result: r, error: '' } });
      } catch (e) {
        // a user error is for the submit to say; a bug shows here
        dryKey = key;
        set({ dry: { result: null, error: e && (e as { kind?: string }).kind === 'user' ? '' : bugText(name(), e) } });
      }
    } finally {
      dryBusy = false;
      updateHint();
      if (dryAgain) {
        dryAgain = false;
        scheduleDry();
      }
    }
  }

  // ---------- reuse and the enlarged view's other asks ----------

  /** FromParams() of build.js, else the generic params' form; null: nothing to reuse. */
  async function fromParamsOf(meta: unknown): Promise<{ mode: string; values: Rec } | null> {
    if (!isObj(meta)) return null;
    if ((await ensureBuild()) && get().build.fns.includes('fromParams')) {
      const fp = await buildBox().call(get().build.key, 'fromParams', [meta, buildCtx(String(meta['mode']), null, false)]).catch(() => null);
      return isObj(fp) && modeOf(get().spec, fp['mode']) ? { mode: String(fp['mode']), values: isObj(fp['values']) ? fp['values'] : {} } : null;
    }
    if (isObj(meta['form']) && modeOf(get().spec, meta['mode'])) return { mode: String(meta['mode']), values: meta['form'] };
    return null;
  }

  async function reuse(item: GenItem): Promise<void> {
    // the page is shown now: the enlarged view over it goes first (the button closed it already)
    if (useLightbox.getState().items) closeLightbox();
    const meta = item.meta || item.params;
    const fp = await fromParamsOf(meta);
    if (!fp) throw new Error('这张图的参数用不上了');
    const { spec, forms } = get();
    const mode = fp.mode;
    const before = forms[mode] || {};
    const next = reuseForm(spec, mode, persistForm(spec, before), fp, page);
    // pictures the params do not name stay as they are (local files included)
    modeInputs(spec, mode).forEach((i) => {
      if (!FILE_INPUTS.includes(String(i.type))) return;
      const key = i.id as string;
      if (fp.values[key] === undefined) next[key] = before[key] || [];
      else ((before[key] || []) as Rec[]).forEach((it) => { if (it && it['file'] && it['url']) URL.revokeObjectURL(String(it['url'])); });
    });
    set({ forms: { ...forms, [mode]: next }, mode, refusal: '' });
    bump('formRev');
    saveSoon();
    updateHint();
    scheduleDry();
    void showPage();
    toast('已填入这张图的参数（种子已固定，改提示词或参数再生成）', 'success');
  }

  /** V3, D7: a picture into a file input of a mode; a 素材库 upload by its name (no second copy). */
  async function send(item: GenItem, action: GenSendAction): Promise<void> {
    const mode = String(action.mode);
    const input = String(action.input);
    let entry: Rec;
    const path = typeof item.path === 'string' ? item.path : '';
    if (/^uploads\//.test(path)) {
      entry = { name: path.slice('uploads/'.length), lib: path, mtime: item.mtime || 0 };
    } else {
      const res = await fetch(item.src, { credentials: 'same-origin' });
      if (res.status === 401) {
        showLogin();
        throw new Error('登录已过期，请重新登录');
      }
      if (!res.ok) throw new Error(`读取图片失败（HTTP ${res.status}）`);
      const blob = await res.blob();
      const type = /^image\/(png|jpeg|webp|gif)$/.test(blob.type) ? blob.type : 'image/png';
      const file = new File([blob], item.name || 'image.png', { type });
      entry = { file, url: URL.createObjectURL(file) };
    }
    const { spec, forms } = get();
    const cur = forms[mode] || loadForm(spec, mode, {}, page);
    ((cur[input] || []) as Rec[]).forEach((it) => { if (it && it['file'] && it['url']) URL.revokeObjectURL(String(it['url'])); });
    set({ forms: { ...forms, [mode]: { ...cur, [input]: [entry] } }, mode, refusal: '' });
    bump('formRev');
    saveSoon();
    updateHint();
    scheduleDry();
    await showPage();
    focusPrompt();
  }

  /** build.js's describe() rows (asynchronous, one call per params); null: the generic table. */
  const described = new WeakMap<object, { key: string; promise: Promise<Array<[string, string]> | null> }>();
  function describe(meta: unknown): Promise<Array<[string, string]> | null> | null {
    const b = get().build;
    if (!isObj(meta) || (b.state === 'ok' && !b.fns.includes('describe'))) return null;
    const key = `${id}@${(typeof pluginNow()['package'] === 'string' ? (pluginNow()['package'] as string) : '') || ''}`;
    const hit = described.get(meta);
    if (hit && hit.key === key) return hit.promise;
    const promise = ensureBuild().then((ok): Promise<Array<[string, string]> | null> | null => {
      if (!ok || !get().build.fns.includes('describe')) return null;
      return buildBox().call(get().build.key, 'describe', [meta, buildCtx(String(meta['mode']), null, false)])
        .then((rows) => (Array.isArray(rows) ? rows.filter(Array.isArray).map((r): [string, string] => [String((r as unknown[])[0]), String((r as unknown[])[1] == null ? '' : (r as unknown[])[1])]) : null))
        .catch(() => null);
    });
    described.set(meta, { key, promise });
    return promise;
  }

  // ---------- the module's calls ----------

  function setShown(on: boolean): void {
    set({ shown: !!on });
    if (on) void ensureBuild().then(() => { scheduleDry(); });
  }

  /** A8a: the plugin changed. A new spec redraws the page (the runner, its jobs and socket stay); new settings refresh it. */
  function pluginChanged(np: Plugin): void {
    if (disposed) return;
    p = np;
    const sig = JSON.stringify(np.page);
    if (sig !== get().sig) {
      const old = get();
      const spec = normalizePage(np.page);
      // the new spec is the page's while the forms are loaded (the parts read it through the page)
      set({ spec, sig });
      const r = respec(old.spec, spec, old.mode, old.forms, old.otherForms, page);
      set({ forms: r.forms, otherForms: r.otherForms, mode: r.mode });
      dryKey = '';
      bump('formRev');
    } else {
      bump('formRev');
      bump('barRev');
      updateHint();
    }
    // a new package: build.js is loaded again when it is needed
    const key = `${id}@${(typeof np['package'] === 'string' ? np['package'] : '') || ''}`;
    const b = get().build;
    if (b.key && b.key !== key) {
      buildBox().drop(b.key);
      buildPromise = null;
      set({ build: NO_BUILD });
      if (get().shown) void ensureBuild();
    }
    dryKey = '';
    scheduleDry();
    updateHint();
  }

  function dispose(): void {
    if (disposed) return;
    saveForms();
    disposed = true;
    clearTimeout(dryTimer);
    clearTimeout(saveTimer);
    rn().dispose();
    const b = get().build;
    if (b.key) buildBox().drop(b.key);
    Object.values(get().forms).forEach((f) => Object.values(f || {}).forEach((v) => {
      if (Array.isArray(v)) (v as Rec[]).forEach((it) => { if (it && it['file'] && it['url']) URL.revokeObjectURL(String(it['url'])); });
    }));
    if (controllers.get(id) === ctl) controllers.delete(id);
  }

  const ctl: GenController = {
    id,
    store,
    page,
    get runner() { return rn(); },
    ui,
    name,
    heading,
    pluginNow,
    placeholder,
    buildBroken,
    pick: pickMachine,
    activate,
    setShown,
    pluginChanged,
    machinesChanged,
    settingsChanged: page.settingsChanged,
    libraryChanged: page.libraryChanged,
    saveNow: saveForms,
    dispose,
    setValue: (iid: string, value: unknown) => page.onChange(iid, value),
    setMode,
    reset,
    addFiles,
    submitClick,
    retryJobs,
    focusInput,
    showPage,
    promptInput,
  };

  // ---------- start ----------
  if (get().spec['migrate'] === ADOPTED && migrateId(enabledPlugins(usePanel.getState().plugins?.plugins)) === id) migrateLegacy();
  loadState();
  // spec.runner: 'http' and 'comfyui' have their runner here. A page with `runner: openai-chat` and a form layout (a generated page, not the chat page)
  // gets the ComfyUI one: the ported chat runner (lib/chat) is the chat page's and cannot serve a form page. It lacks what this controller calls
  // without a check: close, connect, lists / listsNow / staleLists, watchLog, jobCtx, submit, prepareFile, cancel, machineJobs / jobs, pending,
  // waiting / loadPending / decide / isDecided / stageError, libraryChanged and `url`; the old page had the same hole (its openai-chat runner
  // had none of them, so `runner.close()` threw at the first machine pick).
  // In practice no installed plugin reaches this with `openai-chat`: the panel refuses such a manifest at install (src/page.rs, check_layout:
  // `runner: openai-chat` with `layout: studio` or `simple` is an error, and with no layout it means the chat page).
  runner = get().spec.runner === 'http' ? createHttpRunner(page) : createComfyRunner(page);
  set({ machineSig: machineSig() });
  ensureForm();
  controllers.set(id, ctl);
  pickMachine();
  updateHint();
  return ctl;
}
