// The logic of the 创作 › 素材库 page without a DOM (the old static/library.js, all of it but the enlarged view): the filters and their
// validation, the query, what a card says under its name, the card's signature, the limits and the words of the meta dialog
// and of an upload, which events concern the list, and the items the pages and the enlarged view are given.
import type { Plugin } from '../api/types';
import type { PageHooks } from '../pages/create/hooks';
import type { ViewAction, ViewCtx, ViewItem } from '../pages/create/lightbox/types';
import { fmtNear } from './format';
import { libFile, libThumb, libView } from './http/liburl';
import { fmtBytes } from './trend';

export const LIB_PAGE = 60;
/** Paths one delete request takes (the panel's limit is 500). */
export const LIB_DELETE_MAX = 200;
/** The panel takes uploads up to this size. */
export const LIB_UPLOAD_MAX = 200 * 1024 * 1024;
export const LIB_FILTERS_KEY = 'cg-library';
export const LIB_KIND_NAMES: Readonly<Record<string, string>> = { image: '图片', audio: '音频', video: '视频', text: '文本', other: '其他' };
export const LIB_TITLE_MAX = 80;
export const LIB_TEXT_MAX = 2000;
/** How long the list waits after the last `library` event before it reloads. */
export const LIB_RELOAD_MS = 700;

export type LibSection = 'generated' | 'uploads';

export interface LibParams {
  prompt?: string;
  [more: string]: unknown;
}

/** One file of the 素材库 as GET /api/library lists it. */
export interface LibItem {
  path: string;
  section: string;
  plugin?: string | null;
  kind: string;
  name: string;
  size?: number | undefined;
  mtime?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  params?: LibParams | null;
  title?: string;
  text?: string;
}

export interface LibFilters {
  section: LibSection;
  kind: string;
  plugin: string;
  mine: boolean;
}

export const DEFAULT_FILTERS: LibFilters = { section: 'generated', kind: '', plugin: '', mine: false };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The filters saved in this browser (`raw` is what localStorage holds); what does not fit is the default. */
export function loadFilters(raw: string | null): LibFilters {
  let saved: unknown;
  try { saved = JSON.parse(raw || '{}'); } catch { saved = {}; }
  const s = isObj(saved) ? saved : {};
  const f: LibFilters = { ...DEFAULT_FILTERS };
  if (s['section'] === 'generated' || s['section'] === 'uploads') f.section = s['section'];
  const kind = s['kind'];
  if (typeof kind === 'string' && (kind === '' || Object.prototype.hasOwnProperty.call(LIB_KIND_NAMES, kind))) f.kind = kind;
  if (typeof s['plugin'] === 'string') f.plugin = s['plugin'];
  f.mine = !!s['mine'];
  return f;
}

/** The query of GET /api/library for these filters. */
export function libQuery(f: LibFilters, offset: number, limit: number): string {
  const q = new URLSearchParams({ section: f.section, offset: String(offset), limit: String(limit) });
  if (f.kind) q.set('kind', f.kind);
  if (f.section === 'generated') {
    if (f.plugin) q.set('plugin', f.plugin);
    if (f.mine) q.set('mine', '1');
  }
  return q.toString();
}

/** Pages are one-based, even for an empty list. */
export const libPageCount = (total: number): number => Math.max(1, Math.ceil(total / LIB_PAGE));

/** Keep both ends and the current page reachable without rendering thousands of buttons. */
export function libPageNumbers(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, null, pages];
  if (page >= pages - 3) return [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages];
  return [1, null, page - 1, page, page + 1, null, pages];
}

/** The entries of the plugin filter: 全部插件, the installed plugins (also disabled ones), the saved plugin when it is gone. */
export function pluginOptions(plugins: readonly Pick<Plugin, 'id' | 'name'>[], saved: string): Array<{ value: string; label: string }> {
  const opts = [{ value: '', label: '全部插件' }, ...plugins.map((p) => ({ value: p.id, label: p.name }))];
  if (saved && !opts.some((o) => o.value === saved)) opts.push({ value: saved, label: saved });
  return opts;
}

/** The note under the filters of a section. */
export const libNote = (section: LibSection): string => (section === 'generated'
  ? '插件生成的文件传回面板后出现在这里，释放机器后也还在。插件页面上新生成的图片要先点「放入素材库」。'
  : '上传的文件所有插件共用：部署了插件的机器会在几秒内取到它（比如 ComfyUI 的 input 文件夹）。');

/** What the empty grid says. */
export function libEmptyText(f: LibFilters, loading: boolean, loaded: boolean): string {
  const kind = f.kind ? (LIB_KIND_NAMES[f.kind] ?? '文件') : '文件';
  if (loading || !loaded) return '加载中…';
  if (f.section === 'uploads') return `还没有上传的${kind}：点「上传文件」，或把文件拖到这里。`;
  return f.mine ? `还没有页面生成的${kind}。` : `还没有生成的${kind}。`;
}

export const libCountText = (total: number): string => (total ? `共 ${total} 个` : '');

export function libExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toUpperCase().slice(0, 5) : '文件';
}

/** What a card says about a file under its name: the plugin, the size, the day. `pluginName` is the installed plugin's name, null when it is gone. */
export function libFacts(it: Pick<LibItem, 'plugin' | 'size' | 'mtime'>, pluginName: string | null | undefined, now: number = Date.now()): string {
  return [
    it.plugin ? (pluginName ?? it.plugin) : '',
    fmtBytes(it.size || 0),
    it.mtime ? fmtNear(it.mtime * 1000, { today: true, now }) : '',
  ].filter(Boolean).join(' · ');
}

/** The card's title attribute (hover text): name, facts and the start of the prompt. */
export const libCardTitle = (it: LibItem, facts: string): string => `${it.name}\n${facts}${it.params?.prompt ? `\n${it.params.prompt.slice(0, 120)}` : ''}`;

/** What a sound is called: its title, else the file name. */
export const libSoundName = (it: Pick<LibItem, 'title' | 'name'>): string => it.title || it.name;

/**
 * What decides whether a card is made again: a sound's words are put right in place (its player keeps playing), only the file
 * itself makes a new card; the others also change with the settings and the mode tag (`tag`, which the plugin pages give).
 */
export const libSigOf = (it: LibItem, tag: string): string => (it.kind === 'audio' ? `${it.mtime}:${it.size}` : `${it.mtime}:${it.size}:${it.params ? 1 : 0}:${tag}`);

/** Whether a `library` event concerns the list under these filters. */
export function libEventConcerns(change: unknown, f: LibFilters): boolean {
  const c = isObj(change) ? change : {};
  if (typeof c['section'] === 'string' && c['section'] && c['section'] !== f.section) return false;
  if (c['plugin'] && f.section === 'generated' && f.plugin && c['plugin'] !== f.plugin) return false;
  return true;
}

// ---------- the meta dialog (改名 / 参考文本) ----------

export type MetaField = 'title' | 'text';

export const metaMax = (field: MetaField): number => (field === 'title' ? LIB_TITLE_MAX : LIB_TEXT_MAX);
export const metaLength = (value: string): number => Array.from(value).length;
/** The counter under the field. */
export const metaCount = (field: MetaField, value: string): string => `${metaLength(value)} / ${metaMax(field)}`;

/** What is wrong with the value (the limits are the panel's), '' when nothing. A title is counted without the spaces at its ends. */
export function metaProblem(field: MetaField, value: string): string {
  const isTitle = field === 'title';
  const max = metaMax(field);
  const n = metaLength(isTitle ? value.trim() : value);
  if (isTitle && /[\r\n]/.test(value)) return '名字只能写一行';
  if (n > max) return isTitle ? `名字最多 ${max} 个字（现在 ${n} 个）` : `参考文本最多 ${max} 个字（现在 ${n} 个）`;
  return '';
}

export const metaHelp = (field: MetaField, name: string): string => (field === 'title'
  ? `给「${name}」起个好认的名字，留空就用文件名。`
  : '这段声音里说的话。有的语音模型克隆音色时要用到');
export const metaHeading = (field: MetaField): string => (field === 'title' ? '改名' : '参考文本');
export const metaPlaceholder = (field: MetaField, name: string): string => (field === 'title' ? name : '例如：大家好，我是小明。');
/** What PUT /api/library/meta is sent: the title without the spaces at its ends, the text as it is. */
export const metaBody = (path: string, field: MetaField, value: string): Record<string, string> => ({ path, [field]: field === 'title' ? value.trim() : value });

// ---------- uploads ----------

export const uploadTooBig = (size: number): boolean => size > LIB_UPLOAD_MAX;
export const uploadTooBigText = (name: string): string => `「${name}」太大了（上限 200 MB）`;
export const uploadProgressText = (done: number, total: number, name: string): string => (total > 1 ? `正在上传 ${done + 1}/${total}：${name}` : `正在上传 ${name}…`);
export const uploadDoneText = (done: number): string => (done > 1 ? `已上传 ${done} 个文件` : '已上传');
/** The panel's refusal of one upload: its `error`, else the status. */
export const uploadErrorText = (name: string, data: unknown, status: number): string =>
  `「${name}」上传失败：${(isObj(data) && typeof data['error'] === 'string' && data['error']) || `HTTP ${status}`}`;
export const uploadContentType = (type: string): string => type || 'application/octet-stream';

// ---------- deleting ----------

export const deleteQuestion = (name: string): string => `从面板上删除「${name}」？删除后无法恢复。`;
export const deleteSelectedQuestion = (n: number): string => `从面板上删除选中的 ${n} 个文件？删除后无法恢复，机器上的不受影响。`;
export const deletedText = (n: number): string => (n > 1 ? `已删除 ${n} 个文件` : '已删除');
export const deleteFailedText = (message: string): string => `删除失败：${message}，图片已放回`;

// ---------- what the pages and the enlarged view are given ----------

/** What is not there is left out (an optional property of a view item does not take `undefined`). */
const present = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** A library sound as the pages take an item (their `canSend` and `send` read src, path, kind, mtime, params…). */
export function libPageItem(it: LibItem): ViewItem {
  return {
    src: libFile(it.path, it.mtime), name: it.name, path: it.path, ...present({ mtime: it.mtime, size: it.size }), params: it.params || null,
    plugin: it.plugin || null, section: it.section, kind: it.kind, title: it.title || '', text: it.text || '',
  };
}

/** The `ctx` the pages' actions of a sound card are asked with: it makes the action objects; closing and dropping do nothing here. */
export function pageActionCtx(): ViewCtx {
  return {
    button: (label, cls, run): ViewAction => ({ kind: 'button', label, cls, run }),
    link: (label, href, name): ViewAction => ({ kind: 'link', label, href, download: name || '' }),
    send: (label, run): ViewAction => ({ kind: 'button', label, cls: 'small', run, send: true }),
    close: () => undefined,
    drop: () => undefined,
  };
}

/** What the enlarged view's item needs from the rest of the panel (so that this file stays free of stores). */
export interface ViewDeps {
  /** The installed plugin's name, null when it is gone. */
  pluginName(id: string): string | null;
  hooks: Pick<PageHooks, 'modeLabel' | 'imageActions'>;
  confirm(message: string, opt: { okText: string }): Promise<boolean>;
  deleteNow(paths: string[], after?: () => void): Promise<void>;
}

/** A library picture as the enlarged view takes it, with what can be done to it: 下载, the pages' buttons, 删除. */
export function libViewItem(it: LibItem, deps: ViewDeps): ViewItem {
  const item: ViewItem = {
    src: libFile(it.path, it.mtime), view: libView(it.path, it.mtime), thumb: libThumb(it.path, it.mtime), name: it.name, path: it.path,
    ...present({ mtime: it.mtime, size: it.size, width: it.width, height: it.height }),
    params: it.params || null, plugin: it.plugin || null, section: it.section, kind: it.kind,
    title: it.params ? deps.hooks.modeLabel(it.plugin ?? null, it.params) : '',
    where: it.section === 'uploads' ? '上传的' : ((it.plugin ? deps.pluginName(it.plugin) : null) ?? it.plugin ?? ''),
  };
  item.actions = (ctx) => [
    ctx.link('下载', item.src, it.name),
    // what the plugin pages can do with a picture: its settings again, or the picture as their input
    ...deps.hooks.imageActions(item, ctx),
    ctx.button('删除', 'small danger', async () => {
      if (!(await deps.confirm(deleteQuestion(it.name), { okText: '删除' }))) return;
      await deps.deleteNow([it.path], ctx.close);
    }),
  ];
  return item;
}
