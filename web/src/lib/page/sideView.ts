// What the right-hand column of a plugin page shows, as pure functions (no DOM): the stage, the strip under it, the verdict
// box, the job rows. Ported from static/components.js (fileOutput, stage, strip, modeTag, review, textOut, jobs); the words
// that were already ported are in sideText.ts. The components in pages/create/gen/side draw what these say.
import type { HttpJob, HttpJobFile, Obj, WaitingItem } from '../http/types';
import { pendingFile, secs, stageState, statusText } from './sideText';

export type FileKind = 'image' | 'audio' | 'video';

export const NOUN: Readonly<Record<string, string>> = { image: '图片', audio: '声音', video: '视频' };
export const UNIT: Readonly<Record<string, string>> = { image: '张', audio: '个', video: '个' };

/** The output that makes a file (the first image, audio or video one), else a pending picture. */
export function fileOutput(outputs: readonly Obj[] | null | undefined): { type: FileKind; pending?: boolean } {
  const o = (outputs || []).find((x) => ['image', 'audio', 'video'].includes(String(x['type'])));
  return o ? { type: o['type'] as FileKind, ...(o['pending'] === false ? { pending: false } : {}) } : { type: 'image', pending: true };
}

/** The path of a job's file among the plugin's outputs. */
export const filePath = (f: { subfolder?: string; filename: string }): string => (f.subfolder ? `${f.subfolder}/${f.filename}` : f.filename);
/** A running job's percent. */
export const pctOf = (j: { value?: number; max?: number }): number => (j.max ? Math.round(((j.value || 0) * 100) / j.max) : 0);

/** A job's first file (the runner's stored jobs may lack `files`). */
const firstFile = (j: HttpJob): HttpJobFile | undefined => (j.files || [])[0];
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const metaOf = (it: { meta?: unknown; params?: unknown } | null | undefined): Obj | null => ((it && (it.meta || it.params)) as Obj | null | undefined) || null;

export type SideState = ReturnType<typeof stageStateOf>;
/** stageState for the column: the waiting items and the runner's jobs. */
export function stageStateOf(waiting: WaitingItem[], jobs: HttpJob[], sel: string | null) {
  return stageState<WaitingItem, HttpJob>({ waitingItems: () => waiting, jobs: () => jobs, selected: () => sel });
}

/** The addresses of a job's file. */
export interface FileUrls {
  fileView: (file: unknown) => string;
  keptFile?: ((file: unknown) => string | null) | undefined;
  keptThumb?: ((file: unknown) => string | null) | undefined;
}

// ---- the stage

/** The words under the empty stage: the verdict is skipped (the output's own `pending: false` or the 设置 tab's 自动放入素材库) or not. */
export const stageHint = (direct: boolean): string => (direct ? '结果会直接放进「素材库」' : '看过以后点「放入素材库」留下，或者「丢弃」');

export interface StageView {
  kind: FileKind;
  noun: string;
  /** The address the media shows (null: nothing to show). */
  src: string | null;
  /** The live preview of the running job is shown. */
  preview: boolean;
  /** The waiting item shown. */
  item: WaitingItem | null;
  /** The path of that item ('' for a preview or a finished sound). */
  path: string;
  showEmpty: boolean;
  /** alt and title of the picture. */
  alt: string;
  title: string;
  /** A sound's caption, its note while the file is on its way, and the download link. */
  caption: string;
  showCaption: boolean;
  showWait: boolean;
  download: { href: string; name: string } | null;
  /** The bar of the job in front (shown while a job is active and no waiting file is picked). */
  bar: { visible: boolean; label: string; behind: string; width: string };
}

/** What the stage shows (components.js: stage().update). */
export function stageView(kind: FileKind, st: SideState, preview: { url: string; job: string | null } | null, url: FileUrls): StageView {
  const noun = NOUN[kind] ?? '';
  const unit = UNIT[kind] ?? '';
  const sound = kind === 'audio';
  const { item, jobs, running, active } = st;
  const isPreview = !item && !!(running && preview && preview.job === running.id);
  let src: string | null = (item ? item.src : isPreview && preview ? preview.url : null) || null;
  let finished: { name: string } | null = null;
  if (sound && !item && !active) {
    // nothing waits: the newest finished sound of this machine
    const j = jobs.find((x) => x.status === 'done' && !!firstFile(x) && firstFile(x)?.verdict !== 'discard' && !firstFile(x)?.gone);
    if (j) {
      const f = firstFile(j) as HttpJobFile;
      finished = { name: f.filename };
      src = (f.verdict === 'keep' && f.kept && url.keptFile ? url.keptFile(f) : null) || url.fileView(f);
    }
  }
  let caption = '';
  let showCaption = false;
  let showWait = false;
  let download: StageView['download'] = null;
  if (sound) {
    const m = metaOf(item);
    const txt = m && (m['text'] || m['prompt']);
    caption = txt ? str(txt).slice(0, 160) : (item ? item.name : finished ? finished.name : '') || '';
    showCaption = !!caption && !!(item || finished);
    showWait = !!item && !src;
    if (src) download = { href: src, name: (item ? item.name : finished ? finished.name : '') || '' };
  }
  let alt = '';
  let title = '';
  if (src && kind === 'image') {
    const m = metaOf(item);
    alt = m && m['prompt'] ? str(m['prompt']).slice(0, 120) : '';
    title = isPreview ? '实时预览' : '点击放大';
  }
  const barVisible = !!active && !item;
  const behind = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length - 1;
  return {
    kind,
    noun,
    src,
    preview: isPreview,
    item,
    path: src && item ? item.path : '',
    showEmpty: src ? false : !(sound && !!item),
    alt,
    title,
    caption,
    showCaption,
    showWait,
    download,
    bar: {
      visible: barVisible,
      label: active ? (active.status === 'queued' ? '排队中…' : statusText(active, noun)) : '',
      behind: active && behind > 0 ? `后面还有 ${behind} ${unit}` : '',
      width: `${active ? pctOf(active) : 0}%`,
    },
  };
}

// ---- the strip

export interface StripView {
  show: boolean;
  ariaLabel: string;
  /** The running job's tile. */
  live: { pressed: boolean; title: string; label: string; pct: string } | null;
  tiles: Array<{ path: string; on: boolean; title: string; alt: string; thumb: string | undefined }>;
}

/** The tiles under the stage: the waiting files and the running job (components.js: strip().update). */
export function stripView(kind: FileKind, st: SideState): StripView {
  const { list, item, active } = st;
  const sound = kind === 'audio';
  const show = list.length > 1 || (list.length === 1 && !!active);
  const live = active
    ? {
        pressed: !item,
        title: `看正在生成的这${sound ? '个' : '张'}`,
        label: active.status === 'queued' ? '排队中' : '生成中',
        pct: active.status === 'running' && active.max ? `${pctOf(active)}%` : '',
      }
    : null;
  return {
    show,
    ariaLabel: `待确认的${NOUN[kind] ?? ''}`,
    live: show ? live : null,
    tiles: show
      ? list.map((it, i) => {
          const m = metaOf(it);
          return {
            path: it.path,
            on: !!item && it.path === item.path,
            title: `待确认 ${i + 1} / ${list.length}`,
            alt: m && m['prompt'] ? str(m['prompt']).slice(0, 80) : it.name,
            thumb: it.thumb,
          };
        })
      : [],
  };
}

// ---- the verdict box

/** The tag of a mode: its colour name ('honey' without one) and label; an unknown mode is its id with no colour. */
export function modeTagOf(modeById: (id: string) => { color?: unknown; label?: unknown } | null, modeId: unknown): { color: string; label: string } {
  const m = modeId ? modeById(String(modeId)) : null;
  return m ? { color: str(m.color) || 'honey', label: str(m.label) } : { color: '', label: str(modeId) };
}

export interface ReviewView {
  visible: boolean;
  tag: { color: string; label: string } | null;
  count: string;
  note: string;
  allVisible: boolean;
  allLabel: string;
}

/** The verdict box under a waiting file (components.js: review().update). */
export function reviewView(kind: FileKind, st: SideState, modeById: (id: string) => { color?: unknown; label?: unknown } | null): ReviewView {
  const { list, item } = st;
  const unit = UNIT[kind] ?? '';
  if (!item) return { visible: false, tag: null, count: '待确认', note: '', allVisible: false, allLabel: '' };
  const m = metaOf(item);
  const known = !!(m && m['mode'] && modeById(String(m['mode'])));
  const j = item.job;
  const used = j && j.started && j.ended ? `用时 ${secs(j)} 秒 · ` : '';
  return {
    visible: true,
    tag: known ? modeTagOf(modeById, m && m['mode']) : null,
    count: list.length > 1 ? `待确认 ${list.indexOf(item) + 1} / ${list.length}` : '待确认',
    note: kind === 'image' ? `${used}点图片可以放大` : `${used}在上面听一听再决定`,
    allVisible: list.length >= 2,
    allLabel: `${list.length} ${unit}全部放入素材库`,
  };
}

/** The text a job made, shown under the stage: the picked waiting file's job, else the running one. */
export function textOf(st: SideState, outputId: string): string {
  const job = st.item ? st.item.job : st.running;
  return job && job.texts ? str(job.texts[outputId]) : '';
}

// ---- the job list

export interface JobThumbView {
  /** 'play' (a sound's ▶), 'image' (the picture; a click picks or enlarges it), 'icon' (nothing to show). */
  type: 'play' | 'image' | 'icon';
  /** The sound's address, or the picture's. */
  src: string;
  /** The address to try when `src` fails (only for a thing the panel may not have yet). */
  again: string;
  title: string;
  icon: string;
  /** The waiting file a click picks on the stage (a click without one enlarges the job). */
  waiting: string;
}

export interface JobRowView {
  id: string;
  status: string;
  waiting: boolean;
  dropped: boolean;
  statusText: string;
  prompt: string;
  tag: { color: string; label: string };
  running: boolean;
  width: string;
  thumb: JobThumbView;
}

/** One row of 「本次任务」 (components.js: jobs().update). */
export function jobRowView(
  j: HttpJob,
  ctx: { kind: FileKind; waiting: Map<string, WaitingItem>; loaded: boolean; url: FileUrls; modeById: (id: string) => { color?: unknown; label?: unknown } | null },
): JobRowView {
  const sound = ctx.kind === 'audio';
  const noun = NOUN[ctx.kind] ?? '';
  const f = firstFile(j);
  const wait = f && j.status === 'done' ? ctx.waiting.get(filePath(f)) || null : null;
  // neither waiting nor kept: discarded, or lost with its machine (known once the panel's list is here)
  const dropped = !!f && pendingFile(f) && !wait && (f.verdict === 'discard' || (!f.verdict && (!!f.gone || ctx.loaded)));
  const running = j.status === 'running' || j.status === 'queued';
  let thumb: JobThumbView;
  if (f && !dropped && sound) {
    const kept = f.verdict === 'keep' && f.kept && ctx.url.keptFile ? ctx.url.keptFile(f) : null;
    thumb = { type: 'play', src: (wait && wait.src) || kept || ctx.url.fileView(f), again: wait ? '' : ctx.url.fileView(f), title: '播放', icon: '', waiting: '' };
  } else if (f && !dropped) {
    const kept = f.verdict === 'keep' && f.kept && ctx.url.keptThumb ? ctx.url.keptThumb(f) : null;
    thumb = {
      type: 'image',
      src: (wait ? wait.thumb : kept || ctx.url.fileView(f)) || '',
      again: ctx.url.fileView(f),
      title: wait ? '在上面看这张，决定要不要放入素材库' : '放大',
      icon: '',
      waiting: wait ? wait.path : '',
    };
  } else {
    thumb = { type: 'icon', src: '', again: '', title: '', icon: j.status === 'error' || j.status === 'lost' ? '!' : j.status === 'cancelled' || dropped ? '×' : '…', waiting: '' };
  }
  const meta = j.meta as Obj | undefined;
  return {
    id: j.id,
    status: j.status,
    waiting: !!wait,
    dropped,
    statusText: statusText(j, noun),
    prompt: str(meta && meta['prompt']),
    tag: modeTagOf(ctx.modeById, j.mode || (meta && meta['mode'])),
    running,
    width: `${pctOf(j)}%`,
    thumb,
  };
}

/** The rows shown: the first 20 jobs; 清掉已结束的 is there when one of them is over. */
export function jobListView(jobs: readonly HttpJob[]): { list: HttpJob[]; canClear: boolean } {
  const list = jobs.slice(0, 20);
  return { list, canClear: list.some((j) => j.status !== 'queued' && j.status !== 'running') };
}
