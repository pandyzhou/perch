// The logic of a plugin's generated page in 创作 that needs no DOM and no panel: the hint line, the words about build.js, the submit
// button's words, the build ctx, what dropped files do, how the state is loaded and made again for a new spec. It is what
// static/pagegen.js (makePage) decides, kept apart from the controller (pages/create/gen/controller.ts) so that it is tested on its own.
import { FILE_INPUTS, bugText, loadForm, modeInputs, modeOf, persistForm, type PageInput, type PageSpec, type PageView, type Rec } from './page';
import { clone, clampNum, isObj, nz } from './page/util';
import { instancePhaseText } from './plugins';

/** Pause before the form is saved after a change (pagegen.js: SAVE_MS), and before a dry build after one (DRY_MS). */
export const SAVE_MS = 400;
export const DRY_MS = 300;
/** How often a page in view looks again at its machine (pagegen.js: TICK_MS). */
export const TICK_MS = 30000;
/** How old the machine's lists may be when the page is active, and for a submit (pagegen.js: LISTS_ACTIVE, LISTS_SUBMIT). */
export const LISTS_ACTIVE = 60000;
export const LISTS_SUBMIT = 15000;

/** The keys of the browser's storage (shared with the old front end). */
export const formsKeyOf = (id: string): string => `cg-page:${id}`;
export const machineKeyOf = (id: string): string => `cg-page:${id}:machine`;
export const jobsKeyOf = (id: string): string => `cg-page:${id}:jobs`;

// ---------- build.js ----------

/** The error of build.js as the build box gives it (`kind` fetch for a file that could not be read). */
export interface BuildErr {
  kind?: string;
  message?: string;
  line?: number;
  column?: number;
  [extra: string]: unknown;
}

export type BuildPhase = 'none' | 'loading' | 'ok' | 'error' | 'unsupported';

/** What the page knows of its build.js (`st.build` of pagegen.js without the promise). */
export interface BuildState {
  key: string;
  state: BuildPhase;
  fns: string[];
  error: BuildErr | null;
}

export const NO_BUILD: BuildState = { key: '', state: 'none', fns: [], error: null };

/** An http page whose build.js loaded without parse(): the service's answer cannot be read. (pagegen.js: noParse) */
export const noParse = (runner: unknown, b: BuildState): boolean => runner === 'http' && b.state === 'ok' && !b.fns.includes('parse');

/** build.js does not load, cannot run in this browser, or lacks parse(): the form is drawn and submit is off. (pagegen.js: buildBroken) */
export const buildBroken = (runner: unknown, b: BuildState): boolean => b.state === 'error' || b.state === 'unsupported' || noParse(runner, b);

/** The words about a build.js that is broken. (pagegen.js: buildBrokenText) */
export function buildBrokenText(name: string, runner: unknown, b: BuildState, buildFile: unknown): string {
  const e = b.error || {};
  if (noParse(runner, b)) return `「${name}」的 build.js 没有 parse()：runner: http 要用它读服务的回复`;
  if (b.state === 'unsupported') return String(e.message || '这个浏览器不能隔离运行插件脚本');
  if (e.kind === 'fetch') return `读不到「${name}」的 build.js（${String(buildFile)}）：${String(e.message)}`;
  if (e.line) return `「${name}」的 build.js 第 ${String(e.line)} 行有错误：${String(e.message)}。在「插件」页「编辑」里改好后刷新。`;
  return `「${name}」的 build.js 有错误：${e.message || '加载失败'}。在「插件」页「编辑」里改好后刷新。`;
}

/** The note on the card for a broken build.js: its text, and whether it has 编辑 and 怎么写？; null when build.js is fine. (pagegen.js: drawBuildNote) */
export function buildNote(name: string, runner: unknown, b: BuildState, buildFile: unknown): { text: string; edit: boolean } | null {
  if (!buildBroken(runner, b)) return null;
  const text = b.state === 'unsupported'
    ? `${buildBrokenText(name, runner, b, buildFile)}：「${name}」的页面要在浏览器的隔离环境里运行插件的 build.js，换一个新版的 Edge、Chrome、Firefox 或 Safari 再试。`
    : buildBrokenText(name, runner, b, buildFile);
  return { text, edit: b.state === 'error' };
}

/** A `bugText` for a failed call of build.js. */
export const bugOf = (name: string, e: unknown): string => bugText(name, e);

// ---------- the hint line ----------

export interface HintInput {
  placeholder: string;
  name: string;
  ready: boolean;
  refusal: string;
  listsKnown: boolean;
  listsError: string;
  dryError: string;
  dryResult: unknown;
}

/** The line under the submit button. (pagegen.js: computeHint) */
export function computeHint(i: HintInput): string {
  if (i.placeholder) return '还没有接模型，现在不能生成。';
  if (!i.ready) return `「${i.name}」没有运行，暂时生成不了；「素材库」里的图片照样能看。`;
  if (i.refusal) return i.refusal;
  if (!i.listsKnown) return i.listsError || '正在读取机器上的模型…';
  if (i.dryError) return i.dryError;
  const r = i.dryResult as { missing?: unknown; missing_note?: unknown } | null;
  if (r && Array.isArray(r.missing) && r.missing.length) return String(r.missing_note || `机器上没有这些模型：${(r.missing as unknown[]).join('、')}`);
  return '';
}

/** The words of a build.js that reports files the machine lacks, for a refused submit (`missing_note`, else the list). */
export function missingText(r: unknown): string {
  const x = r as { missing?: unknown; missing_note?: unknown } | null;
  return x && Array.isArray(x.missing) && x.missing.length ? String(x.missing_note || `机器上没有这些模型：${(x.missing as unknown[]).join('、')}`) : '';
}

// ---------- the submit button ----------

/** How many jobs the count input asks for: 1 to 32. (components.js: submit) */
export const jobCount = (v: unknown): number => Math.round(clampNum(v, 1, 32, 1) as number);

/** The button's words: `submit.many` with {n} for several jobs, else `submit.label`. */
export function submitLabel(spec: Pick<PageSpec, 'submit'>, count: unknown): string {
  const n = jobCount(count);
  const s = spec.submit || { label: '生成', many: '生成 {n} 张' };
  return n > 1 ? String(nz(s.many, '生成 {n} 张')).replace('{n}', String(n)) : String(nz(s.label, '生成'));
}

/** The words of 「去「插件」页」 note: the plugin's own text without a repeated 「还没有接模型：」. (pagegen.js: drawPlaceholder) */
export const placeholderText = (text: string): string => `还没有接模型：${String(text).replace(/^还没有接模型[：:]\s*/, '')}`;

// ---------- what build.js gets ----------

/** The plugin's settings without the secret ones. (pagegen.js: settingsView) */
export function settingsView(plugin: { settings?: Rec | undefined; settings_schema?: unknown }): Rec {
  const secret = new Set(((plugin.settings_schema || []) as Rec[]).filter((s) => s.type === 'secret').map((s) => s.id));
  const out: Rec = {};
  Object.keys(plugin.settings || {}).forEach((k) => {
    if (!secret.has(k)) out[k] = clone((plugin.settings as Rec)[k]);
  });
  return out;
}

export interface MachineView {
  key?: string;
  session?: string;
  label: string;
  vram_gb: number | null;
  variant: string;
  variant_name: string;
  env: Rec;
}

export interface BuildCtx {
  plugin: string;
  page: PageSpec;
  machine: { label: string; vram_gb: number | null; variant: string; variant_name: string; env: Rec } | null;
  lists: Rec;
  settings: Rec;
  job: { index: number; count: number; stamp: string; prefix: string };
  dry: boolean;
}

/** The ctx of build.js: no tokens and no secret settings; the env is the deployed one. (pagegen.js: buildCtx) */
export function buildCtx(id: string, spec: PageSpec, machine: MachineView | null, lists: unknown, settings: Rec, job: BuildCtx['job'] | null | undefined, dry: boolean): BuildCtx {
  return {
    plugin: id,
    page: spec,
    machine: machine ? { label: machine.label, vram_gb: machine.vram_gb, variant: machine.variant, variant_name: machine.variant_name, env: clone(machine.env) } : null,
    lists: clone(lists) as Rec,
    settings,
    job: job || { index: 0, count: 1, stamp: '', prefix: '' },
    dry: !!dry,
  };
}

/** The ctx the editor's 试运行 gets from a page: with no machine every list is known and empty. (pagegen.js: testCtx) */
export function emptyLists(ctx: BuildCtx): BuildCtx {
  if (!ctx.machine) Object.keys(ctx.lists).forEach((k) => { ctx.lists[k] = []; });
  return ctx;
}

/** The ctx of a dry build for the dry run's cache: what makes a new build worth asking for. (pagegen.js: runDry) */
export function dryKeyOf(buildKey: string, mode: string, values: unknown, ctx: BuildCtx): string {
  return JSON.stringify([buildKey, mode, values, ctx.lists, ctx.machine && ctx.machine.env, ctx.settings]);
}

/** The name of the model 扩写 uses on the machine, from the value the input `expand_model` names holds; '' while not known. (pagegen.js: expandModelName) */
export function modelNameOf(holder: PageInput | null, value: unknown): string {
  if (!holder || typeof value !== 'string' || !value) return '';
  const named = isObj(holder.names) ? holder.names[value] : null;
  if (Array.isArray(named) && named[0]) return String(named[0]);
  return (value.replace(/\\/g, '/').split('/').pop() || '').replace(/\.(safetensors|sft|gguf|ckpt|pth|pt|bin)$/i, '');
}

/** The key of the machine the page picked, its deployment and whether it runs: what a change of the form's lists depends on. (pagegen.js: machineSig) */
export const machineSigOf = (machine: string, m: { variant?: string; env?: unknown } | null, ready: boolean): string => JSON.stringify([machine, m && m.variant, m && m.env, ready]);

// ---------- files ----------

const AUDIO_EXT = ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'opus', 'aac'];
const extOf = (name: unknown): string => (/\.([A-Za-z0-9]+)$/.exec(String(name || '')) || [])[1]?.toLowerCase() || '';

/** A file that is a sound: by its MIME type, or by its extension when the browser gives none. (components.js: looksAudio) */
export const looksAudio = (f: { type: string; name: string }): boolean => /^audio\//.test(f.type) || AUDIO_EXT.includes(extOf(f.name));

/** The inputs that take dropped and pasted files: the first picture input and the first sound input of a mode. */
export function fileTargets(inputs: readonly PageInput[]): { images: PageInput | null; audio: PageInput | null } {
  return { images: inputs.find((i) => i.type === 'images') || null, audio: inputs.find((i) => i.type === 'audio') || null };
}

export interface FileShare {
  kind: 'images' | 'audio';
  input: PageInput;
  files: File[];
}

/**
 * Where dropped files go: pictures to the first `images` input, sounds to the first `audio` input; a mode with one kind of
 * input gives all of them to it. (components.js: form().fileParts, the part's addFiles)
 */
export function fileShares(t: { images: PageInput | null; audio: PageInput | null }, files: readonly File[]): FileShare[] {
  const all = Array.from(files);
  if (!t.audio) return t.images ? [{ kind: 'images', input: t.images, files: all }] : [];
  if (!t.images) return [{ kind: 'audio', input: t.audio, files: all }];
  const sounds = all.filter(looksAudio);
  const pics = all.filter((f) => !looksAudio(f));
  const out: FileShare[] = [];
  if (pics.length) out.push({ kind: 'images', input: t.images, files: pics });
  if (sounds.length) out.push({ kind: 'audio', input: t.audio, files: sounds });
  return out;
}

/** The files a paste carries that the page takes: pictures and sounds. (pagegen.js: the paste listener) */
export const pastedFiles = (files: ArrayLike<File> | null | undefined): File[] => Array.from(files || []).filter((f) => /^(image|audio)\//.test(f.type));

// ---------- the state ----------

/** The saved forms of the browser (`cg-page:<plugin>`): {v, mode, forms}, or null. */
export function parseSaved(raw: string | null): { mode?: unknown; forms: Record<string, unknown> } | null {
  let saved: unknown;
  try { saved = JSON.parse(raw || 'null'); } catch { return null; }
  if (!isObj(saved)) return null;
  return { mode: saved.mode, forms: isObj(saved.forms) ? saved.forms : {} };
}

/** The forms of every mode of the spec as the saved state and the defaults make them. (pagegen.js: loadState) */
export function loadStateOf(spec: PageSpec, saved: { mode?: unknown; forms: Record<string, unknown> } | null, src: PageView): { forms: Record<string, Rec>; otherForms: Record<string, unknown>; mode: string } {
  const stored = saved ? saved.forms : {};
  const otherForms: Record<string, unknown> = {};
  Object.keys(stored).forEach((m) => { if (!modeOf(spec, m)) otherForms[m] = stored[m]; });
  const forms: Record<string, Rec> = {};
  spec.modes.forEach((m) => { forms[m.id] = loadForm(spec, m.id, stored[m.id], src); });
  const mode = saved && modeOf(spec, saved.mode) ? String(saved.mode) : (spec.modes[0] ? spec.modes[0].id : '');
  return { forms, otherForms, mode };
}

/** What is stored of every mode, with the modes the spec no longer has kept apart. (pagegen.js: saveForms) */
export function storedForms(spec: PageSpec, forms: Record<string, Rec>, otherForms: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...otherForms };
  Object.keys(forms).forEach((m) => { out[m] = persistForm(spec, forms[m]); });
  return out;
}

/** The forms for a new spec of the page (a plugin edited meanwhile): each mode loaded from what was stored; pictures not uploaded yet stay. (pagegen.js: pluginChanged) */
export function respec(
  oldSpec: PageSpec,
  next: PageSpec,
  mode: string,
  live: Record<string, Rec>,
  otherForms: Record<string, unknown>,
  src: PageView,
): { forms: Record<string, Rec>; otherForms: Record<string, unknown>; mode: string } {
  const stored: Record<string, unknown> = {};
  Object.keys(live).forEach((m) => { stored[m] = persistForm(oldSpec, live[m]); });
  const forms: Record<string, Rec> = {};
  next.modes.forEach((m) => {
    const f = loadForm(next, m.id, stored[m.id] || otherForms[m.id], src);
    // local files not uploaded yet stay with their mode
    modeInputs(next, m.id).filter((i) => FILE_INPUTS.includes(String(i.type))).forEach((i) => {
      const cur = live[m.id];
      if (cur && Array.isArray(cur[i.id as string])) f[i.id as string] = (cur[i.id as string] as unknown[]).slice(0, (i.max as number) || 1);
    });
    forms[m.id] = f;
  });
  const others = { ...otherForms };
  Object.keys(live).forEach((m) => { if (!modeOf(next, m)) others[m] = stored[m]; });
  return { forms, otherForms: others, mode: modeOf(next, mode) ? mode : (next.modes[0] ? next.modes[0].id : '') };
}

// ---------- a plugin without a generated page ----------

/** What the placeholder pane of a plugin without a generated page says (static/app.js: renderPlaceholder). */
export interface NoPageView {
  /** The note: its words, whether it is an error, and the built-in version to update to (a stage-1 page of a built-in: its note has that button). */
  note: { text: string; error: boolean; update: string | null };
  /** Where it runs. */
  state: string;
  /** The address of the interface of a machine that runs it ('' when none does). */
  open: string;
}

interface NoPagePlugin {
  id: string;
  name: string;
  problems?: Array<{ message: string }> | null;
  page?: { legacy?: unknown; runner?: unknown } | null;
  builtin?: { version?: string } | null;
  placeholder?: string | null;
}

interface NoPageMachine {
  session: string;
  instances: Array<{ plugin: string; phase: string; connected: boolean; url: string | null }>;
}

export function noPageView(p: NoPagePlugin, machines: readonly NoPageMachine[] | null | undefined): NoPageView {
  const bad = !!(p.problems && p.problems.length);
  const stale = !!(p.page && p.page.legacy);
  let text: string;
  let update: string | null = null;
  if (stale && p.builtin && p.builtin.version) {
    update = p.builtin.version;
    text = `这个插件还是第一阶段的页面描述，新页面要更新到内置版本 ${update}：更新会覆盖你对插件文件的修改，先「导出」可以留一份。`;
  } else if (bad) {
    text = stale
      ? '这个插件还是第一阶段的页面描述（page: legacy），面板已经不支持：在「插件」页「编辑」里写上新的 page: 一段。'
      : '插件文件有错误，画不出它的页面：先在「插件」页「编辑」里改好。';
  } else if (!p.page) {
    text = '这个插件没有页面描述（plugin.yaml 里没有 page: 一段），这里只显示它部署在哪里。';
  } else {
    text = `这个插件的页面要用「${String(p.page.runner || '-')}」运行，面板还不支持。`;
  }
  const runs = (machines || []).flatMap((m) => m.instances.filter((i) => i.plugin === p.id).map((i) => ({ m, i })));
  const ready = runs.find((r) => r.i.phase === 'ready' && r.i.connected && r.i.url);
  let state = '还没有部署到机器上：在「插件」页部署。';
  if (runs.length) state = `部署在 ${runs.map((r) => `${r.m.session}（${instancePhaseText(r.i)}）`).join('、')}`;
  if (p.placeholder) state = placeholderText(p.placeholder);
  if (p.problems && p.problems.length) state = `插件文件有错误，修好前不能部署：${p.problems[0]?.message ?? ''}`;
  return { note: { text, error: bad, update }, state, open: ready && ready.i.url ? ready.i.url : '' };
}
