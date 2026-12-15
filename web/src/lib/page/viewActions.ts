// What the plugin pages offer for a picture in the enlarged view and on the 素材库's cards, and what the settings block of a picture
// says, without a DOM. Ported from static/components.js (verdictActions, viewActions, paramsView: its rows and what it draws around them)
// and static/pagegen.js (pictureActions, paramsViewOf). The buttons themselves are made in pages/create/gen/view.tsx from these plans.
import { genericRows, freeTexts, rowKind, type RowsPage } from './sideText';
import { specFor } from './spec';
import type { PageInput, PageView, Rec } from './types';
import { isObj, nz } from './util';

/** What these functions read of an item: the settings that made it (`meta` or `params`) and, for a picture waiting for a verdict, `waiting`. */
export interface ActionItem {
  meta?: unknown;
  params?: unknown;
  waiting?: unknown;
  [extra: string]: unknown;
}

/** The note under a waiting picture's name. */
export const WAITING_NOTE = '待确认，还没放入素材库';
/** The first of the two buttons of a verdict and its words. */
export const KEEP_LABEL = '放入素材库';
export const DISCARD_LABEL = '丢弃';

/** The settings of an item: `meta`, else `params`. */
export const metaOf = (item: ActionItem): unknown => item.meta || item.params;

export interface VerdictPlan {
  label: string;
  cls: string;
  keep: boolean;
}

/** The buttons of a waiting picture's verdict (none for another). (components.js: verdictActions) */
export function verdictPlan(item: ActionItem): VerdictPlan[] {
  if (!item.waiting) return [];
  return [{ label: KEEP_LABEL, cls: 'small primary', keep: true }, { label: DISCARD_LABEL, cls: 'small', keep: false }];
}

/** What a page is asked for its buttons. */
export interface ActionsPage {
  spec: { actions?: unknown };
  canReuse?: (item: never) => boolean;
  canSend?: (item: never, action: never) => boolean;
  modeById?: (id: string) => unknown;
}

/** One button a page offers for an item: what it does (by name), its words and class, and the spec's action it came from. */
export interface PlannedAction {
  what: 'reuse' | 'copy' | 'send';
  label: string;
  cls: string;
  /** A 拿去…: the view gathers several in one menu. */
  send: boolean;
  /** The action of the page's `actions:` (a send hands it to the page's `send`). */
  action: Rec;
  /** The 复用参数 that is taken away again when the page's fromParams() has nothing for the picture. */
  check: boolean;
}

/**
 * 复用参数 / 复制提示词 / 拿去… buttons of an item, from the page's `actions:`, in their order. The enlarged view (`copies`) has no
 * 复制提示词 among them: the prompt has a 复制 of its own there; and it gathers the 拿去… in one menu. (components.js: viewActions, with the
 * check of pagegen.js: pictureActions)
 */
export function planActions(page: ActionsPage, item: ActionItem, copies: boolean): PlannedAction[] {
  const out: PlannedAction[] = [];
  const meta = metaOf(item) as Rec | null | undefined;
  const canReuse = page.canReuse ? page.canReuse(item as never) : !!(meta && meta['mode'] && page.modeById && page.modeById(String(meta['mode'])));
  const actions = Array.isArray(page.spec.actions) ? (page.spec.actions as unknown[]).filter(isObj) : [];
  let checked = false;
  actions.forEach((a) => {
    if (a['do'] === 'reuse' && canReuse) {
      out.push({ what: 'reuse', label: String(nz(a['label'], '复用参数')), cls: item.waiting ? 'small' : 'small primary', send: false, action: a, check: !checked });
      checked = true;
    } else if (a['do'] === 'copy' && canReuse) {
      if (!copies) out.push({ what: 'copy', label: String(nz(a['label'], '复制提示词')), cls: 'small', send: false, action: a, check: false });
    } else if (a['do'] === 'send' && (!page.canSend || page.canSend(item as never, a as never))) {
      out.push({ what: 'send', label: String(a['label']), cls: 'small', send: true, action: a, check: false });
    }
  });
  return out;
}

// ---------------------------------------------------------------- the settings block

/** A picture of a page's plugin that has no settings: why. (pagegen.js: paramsViewOf) */
export const ownPageNote = (title: string, webUi: string): string => `不是「${title}」页面生成的${webUi ? `（比如在 ${webUi} 里生成）` : ''}，没有记录参数。`;

/** What the block says while build.js's describe() is still working. */
export const READING = { label: '参数', text: '读取参数…' };

export interface ParamRow {
  label: string;
  value: string;
  /** 'text': a block of its own with 复制 (folded when long); 'wide': a line of its own; '': half a line. */
  kind: 'text' | 'wide' | '';
}

/** The page as the settings block reads it. */
export type ParamsPage = RowsPage & { spec: RowsPage['spec'] };

/**
 * The rows of the block: the texts first, in blocks of their own, then the other rows in their order. `rows` is what describe() gave, null when it
 * gave none (the generic rows then). A page that offers 「复制提示词」 shows the prompt in any case, first. (components.js: paramsView's `fill`)
 */
export function paramRows(page: ParamsPage, meta: Rec, rows: unknown): ParamRow[] {
  const given = Array.isArray(rows) ? rows : genericRows(page, meta);
  const list = (given as unknown[]).filter(Array.isArray).map((r) => [String(nz(r[0], '')), String(nz(r[1], ''))] as [string, string]).filter((r) => r[1].trim());
  const prompt = typeof meta['prompt'] === 'string' ? meta['prompt'] : '';
  const actions = Array.isArray(page.spec.actions) ? (page.spec.actions as unknown[]) : [];
  if (prompt.trim() && actions.some((a) => isObj(a) && a['do'] === 'copy') && !list.some((r) => r[1] === prompt)) {
    const pin = ((page.spec.inputs || []) as PageInput[]).find((i) => i.prompt);
    list.unshift([(pin && specFor(page as unknown as PageView, pin, meta['mode']).label) || '提示词', prompt]);
  }
  const texts = freeTexts(page, meta);
  const all = list.map((r): ParamRow => ({ label: r[0], value: r[1], kind: rowKind(texts, r[1]) }));
  return all.filter((r) => r.kind === 'text').concat(all.filter((r) => r.kind !== 'text'));
}

/** The names of the pictures a picture started from: the job's own list, else the page's `images` inputs of the form. */
export function usedImages(page: { spec: RowsPage['spec'] }, meta: Rec): string[] {
  const form = isObj(meta['form']) ? meta['form'] : {};
  let names: unknown[] = Array.isArray(meta['inputs']) ? (meta['inputs'] as unknown[]) : [];
  if (!names.length) {
    names = [];
    ((page.spec.inputs || []) as PageInput[]).filter((i) => i.type === 'images').forEach((i) => {
      ((form[i.id as string] || []) as Rec[]).forEach((x) => { if (x && x['name']) (names as unknown[]).push(x['name']); });
    });
  }
  return names.filter((n): n is string => typeof n === 'string');
}
