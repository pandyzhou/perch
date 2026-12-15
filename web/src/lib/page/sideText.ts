// The words of the stage's side column and of the params table of the enlarged view, as pure functions. Ported from
// static/components.js: stageState, statusText, verdictText (with pendingFile and secs), formatValue, genericRows,
// freeTexts, rowKind (with textUnits).
import { isDynamic } from './base';
import { nameEntry, staticOptions } from './fields';
import { loraLabel, sizeOf } from './inputs';
import { inMode, specFor } from './spec';
import type { PageInput, PageView, Rec, SpecLike } from './types';
import { isObj } from './util';

/** A job of the runner as the stage reads it. */
export interface StageJob {
  status?: unknown;
  stage?: unknown;
  value?: unknown;
  max?: unknown;
  started?: unknown;
  ended?: unknown;
  files?: unknown;
  error?: unknown;
}

/** What stageState reads of the page. */
export interface StagePage<W, J extends StageJob> {
  waitingItems: () => W[];
  jobs: () => J[];
  selected: () => unknown;
}

/**
 * What the stage shows: the picked waiting image; when nothing runs, the oldest waiting one; else the running job.
 * (components.js: stageState)
 */
export function stageState<W extends { path?: unknown }, J extends StageJob>(
  page: StagePage<W, J>,
): { list: W[]; item: W | null; jobs: J[]; running: J | undefined; active: J | undefined } {
  const list = page.waitingItems();
  const jobs = page.jobs();
  const running = jobs.find((j) => j.status === 'running');
  const active = running || jobs.find((j) => j.status === 'queued');
  const sel = page.selected();
  let item: W | null = sel ? list.find((it) => it.path === sel) || null : null;
  if (!item) item = active ? null : list[0] || null;
  return { list, item, jobs, running, active };
}

/** A file of the runner as the verdict reads it. */
export interface StageFile {
  subfolder?: unknown;
  verdict?: unknown;
  gone?: unknown;
}

export const pendingFile = (f: StageFile | null | undefined): boolean => !!f && /^gen\/new(\/|$)/.test((f.subfolder || '') as string);
export const secs = (j: StageJob): number => Math.max(1, Math.round(((j.ended as number) - (j.started as number)) / 1000));

/** What a file waiting for a verdict says: '' when it is not waiting. `noun` is 图片 / 声音 ... (components.js: verdictText) */
export function verdictText(f: StageFile | null | undefined, noun?: string): string {
  if (!pendingFile(f)) return '';
  const file = f as StageFile;
  if (file.verdict === 'keep') return '已放入素材库';
  if (file.verdict === 'discard') return '已丢弃';
  if (file.verdict) return '已处理';
  return file.gone ? `${noun || '图片'}找不到了` : '待确认';
}

/** The line a job shows under the stage. (components.js: statusText) */
export function statusText(j: StageJob, noun?: string): string {
  switch (j.status) {
    case 'queued': return '排队中';
    case 'running': return `${String(j.stage || '生成中')}${j.max ? ` ${String(j.value)}/${String(j.max)}` : ''}`;
    case 'done': {
      const text = j.started && j.ended ? `完成 · 用时 ${secs(j)} 秒` : '完成';
      const verdict = verdictText(((j.files || []) as StageFile[])[0], noun);
      return verdict ? `${text} · ${verdict}` : text;
    }
    case 'error': return `失败：${String(j.error || '')}`;
    case 'cancelled': return '已取消';
    case 'lost': return '找不到了（ComfyUI 可能重启过）';
    default: return j.status as string;
  }
}

// ---- the params table of the enlarged view

/** The page as the params table reads it: its spec and the mode lookup, and the settings the LoRA names come from. */
export interface RowsPage {
  spec: SpecLike;
  modeById: (id: unknown) => { label?: unknown } | null;
  setting?: (id: string) => unknown;
  [extra: string]: unknown;
}

/** How one value of a picture's settings reads. (components.js: formatValue) */
export function formatValue(spec: PageInput, v: unknown, page: RowsPage, modeId?: unknown): string {
  void modeId;
  switch (spec.type) {
    case 'toggle': return v ? '开' : '关';
    case 'select': {
      if (v === '' && spec.follow) return '跟随部署设置';
      if (isDynamic(spec)) return nameEntry(spec, v as string)[0];
      const o = staticOptions(spec).find((x) => x.value === v);
      return o ? o.label : String(v);
    }
    case 'size': {
      const s = v as Rec | null | undefined;
      if (s && s.aspect === 'custom' && s.width) return `${String(s.width)} × ${String(s.height)}`;
      const w = s && s.width && s.aspect && s.aspect !== 'custom' ? sizeOf(spec, s) : null;
      return w ? `${w[0]} × ${w[1]}` : `${String(s && s.mp)} MP（按原图比例）`;
    }
    case 'seed': return String(isObj(v) ? v.value : v);
    case 'loras': return ((v || []) as Rec[]).map((l) => `${loraLabel(spec, page as PageView, l.name as string)}  ×${String(l.strength)}`).join('\n');
    default: return Array.isArray(v) ? `${v.length} 项` : String(v);
  }
}

/** The rows of the params table: [label, text], the mode first. (components.js: genericRows) */
export function genericRows(page: RowsPage, meta: Rec): [string, string][] {
  const form = isObj(meta.form) ? meta.form : meta;
  const modeId = meta.mode;
  const m = page.modeById(modeId);
  const rows: [string, string][] = [['方式', (m ? m.label : String(modeId || '')) as string]];
  ((page.spec.inputs || []) as PageInput[]).filter((i) => inMode(i, modeId)).forEach((input) => {
    if (['note', 'images', 'audio', 'boxes'].includes(input.type as string) || !input.id) return;
    const v = form[input.id];
    if (v === undefined || v === null || (v === '' && !(input.type === 'select' && input.follow))) return;
    const spec = specFor(page as unknown as PageView, input, modeId);
    rows.push([(spec.label || input.id) as string, formatValue(spec, v, page, modeId)]);
  });
  return rows;
}

/** A text's length in half-width characters: a Chinese character counts as two. (components.js: textUnits) */
const textUnits = (s: string): number => Array.from(s).reduce((n, ch) => n + ((ch.codePointAt(0) as number) > 0x2e7f ? 2 : 1), 0);

/** The free texts among a picture's settings: what was typed into the page's `textarea` inputs, and the prompt. (components.js: freeTexts) */
export function freeTexts(page: { spec: SpecLike }, meta: Rec): Set<string> {
  const form = isObj(meta.form) ? meta.form : meta;
  const out = new Set<string>();
  ((page.spec.inputs || []) as PageInput[]).forEach((i) => {
    const v = i.type === 'textarea' && i.id ? form[i.id] : null;
    if (typeof v === 'string' && v.trim()) out.add(v);
  });
  if (typeof meta.prompt === 'string' && meta.prompt.trim()) out.add(meta.prompt);
  return out;
}

/**
 * How a row of the settings is laid out: 'text' (one of the free texts, or as long as one: a block of its own with 复制,
 * folded when it is long), 'wide' (a line of its own: a list, or too long for half a line), or '' (half a line).
 * (components.js: rowKind)
 */
export function rowKind(texts: Set<string>, value: string): 'text' | 'wide' | '' {
  if (texts.has(value)) return 'text';
  if (value.includes('\n')) return 'wide';
  const n = textUnits(value);
  return n > 160 ? 'text' : n > 20 ? 'wide' : '';
}
