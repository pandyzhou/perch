// What the plugin pages put into the enlarged view and onto the 素材库's cards (the part of static/pagegen.js and components.js that the old
// `pageImageActions`, `pageItemActions` and `pageParamsView` globals were): a page's own picture as a view item with its buttons, the buttons every
// page offers for any picture (复用参数 of its owner, the 拿去… of all of them), and the settings block of a picture with its 展开 and 复制.
// The decisions are in lib/page/viewActions.ts; this file makes the buttons and draws the block.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { copyText } from '../../../lib/clipboard';
import { cx } from '../../../lib/cx';
import { migrateId, normalizePage, ownerOf, pageSpecOk, type Rec } from '../../../lib/page';
import {
  WAITING_NOTE, metaOf, ownPageNote, paramRows, planActions, READING, usedImages, verdictPlan,
  type ActionsPage, type ParamsPage, type PlannedAction,
} from '../../../lib/page/viewActions';
import { isObj } from '../../../lib/page/util';
import { enabledPlugins, pluginById } from '../../../lib/plugins';
import { confirmDialog } from '../../../store/dialogs';
import { libDeleteNow } from '../../../store/library';
import { usePanel } from '../../../store/panel';
import type { ParamsViewState, ViewAction, ViewCtx, ViewItem } from '../lightbox/types';
import type { GenPage, GenSendAction } from './controller';
import { controllers } from './shared';

// ---------------------------------------------------------------- the pages that are asked

/** What every page is asked for its buttons on a picture: a generated page's, or a chat page's (拿去对话). */
export interface ActionPage extends ActionsPage {
  /** The plugin's id. */
  plugin: string;
  canReuse(item: ViewItem): boolean;
  canSend(item: ViewItem, action: GenSendAction): boolean;
  reuse(item: ViewItem): Promise<void>;
  send(item: ViewItem, action: GenSendAction): Promise<void>;
  /** FromParams() of the page: what 复用参数 would fill in; null: nothing. */
  fromParams(meta: unknown): Promise<unknown>;
}

/** The pages in the panel's order; the registry says which (the controllers' own order until it does). */
let allPages: () => ActionPage[] = () => Array.from(controllers.values(), (c) => c.page);

export function setActionPages(fn: () => ActionPage[]): void {
  allPages = fn;
}

// ---------------------------------------------------------------- the buttons

/** The button of one planned action of a page. */
function realize(pg: ActionPage, p: PlannedAction, item: ViewItem, ctx: ViewCtx): ViewAction {
  // the page went (its plugin was disabled) while the view was open: the button only closes the view
  const gone = (): boolean => !allPages().some((x) => x.plugin === pg.plugin);
  if (p.what === 'reuse') {
    const b = ctx.button(p.label, p.cls, async () => {
      ctx.close();
      if (!gone()) void pg.reuse(item);
    });
    // a fromParams() that gives nothing: no 复用参数 for this picture
    return p.check ? { ...b, alive: pg.fromParams(metaOf(item)).then((fp) => !!fp, () => true) } : b;
  }
  if (p.what === 'copy') {
    return ctx.button(p.label, p.cls, () => copyText(String((isObj(metaOf(item)) ? (metaOf(item) as Rec)['prompt'] : '') || '')));
  }
  const run = async (): Promise<void> => {
    if (!gone()) await pg.send(item, p.action as GenSendAction);
    ctx.close();
  };
  return ctx.send(p.label, run);
}

/** The buttons of a page for a picture, or a sound of the 素材库. (components.js: viewActions) */
export function viewActions(pg: ActionPage, item: ViewItem, ctx: ViewCtx): ViewAction[] {
  return planActions(pg, item, !!ctx.copies).map((p) => realize(pg, p, item, ctx));
}

/** The buttons of the verdict of a waiting picture: 放入素材库 and 丢弃. The view drops the item once the verdict is given. (components.js: verdictActions) */
export function verdictActions(page: Pick<GenPage, 'decide' | 'isDecided'>, item: ViewItem, ctx: ViewCtx): ViewAction[] {
  const waiting = item['waiting'] as { path: string } | undefined;
  if (!waiting) return [];
  return verdictPlan(item).map((v) => ctx.button(v.label, v.cls, async () => {
    await page.decide([waiting], v.keep);
    if (page.isDecided(waiting.path)) ctx.drop();
  }));
}

/** 复用参数 of the picture's own page and every page's 「拿去…」, the pages in the panel's order. (pagegen.js: pictureActions) */
export function pictureActions(item: ViewItem, ctx: ViewCtx): ViewAction[] {
  const out: ViewAction[] = [];
  allPages().forEach((pg) => { out.push(...viewActions(pg, item, ctx)); });
  return out;
}

// ---------------------------------------------------------------- a page's own pictures

/** What a page's own picture needs of its page. */
export interface ViewOwner {
  id: string;
  page: Pick<GenPage, 'decide' | 'isDecided' | 'modeById'>;
}

/** What a page's own picture is made from (the rest of the view item is the page's: plugin, kind, title, note, actions). */
interface Source {
  src: string;
  name?: string;
  path?: string;
  width?: number;
  height?: number;
  mtime?: number;
  size?: number;
  thumb?: string | null;
  view?: string | null;
  params?: unknown;
  [extra: string]: unknown;
}

/** One of the page's own pictures in the enlarged view. (pagegen.js: viewItem) */
export function viewItem(owner: ViewOwner, it: Source): ViewItem {
  const meta = it.params;
  const mode = isObj(meta) ? owner.page.modeById(String(meta['mode'])) : null;
  const item: ViewItem = { ...it, plugin: owner.id, kind: 'image', title: mode ? String(mode.label ?? '') : '', note: it['waiting'] ? WAITING_NOTE : '' };
  item.actions = (ctx) => {
    const out: ViewAction[] = [];
    if (item['waiting']) out.push(...verdictActions(owner.page, item, ctx));
    out.push(ctx.link('下载', item.src, item.name || 'image.png'));
    out.push(...pictureActions(item, ctx));
    const path = item.path;
    if (path) {
      out.push(ctx.button('删除', 'small danger', async () => {
        if (!(await confirmDialog('从面板上删除这张图片？删除后无法恢复。', { okText: '删除' }))) return;
        await libDeleteNow([path], ctx.close);
      }));
    }
    return out;
  };
  return item;
}

/** What the lists of the page's pictures read of a waiting file. */
export interface WaitingLike {
  path: string;
  src?: string | undefined;
  name: string;
  meta: unknown;
  mtime?: number | undefined;
  size?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  stored: boolean;
  thumb?: string | undefined;
}

/** The waiting pictures as the enlarged view takes them. (pagegen.js: openWaiting) */
export function waitingItems(owner: ViewOwner, list: readonly WaitingLike[]): ViewItem[] {
  return list.map((it) => viewItem(owner, {
    src: it.src ?? '', name: it.name, params: it.meta, ...(it.mtime == null ? {} : { mtime: it.mtime }), ...(it.size == null ? {} : { size: it.size }),
    waiting: it, ...(it.width == null ? {} : { width: it.width }), ...(it.height == null ? {} : { height: it.height }), thumb: it.stored ? (it.thumb ?? null) : null,
  }));
}

/** The runner as the list of a tab's pictures reads it. */
export interface JobsRunner {
  machineJobs(): Array<{ id: string; status: string; meta: unknown; files: Array<{ kind: string; filename: string; verdict?: string }> }>;
  isPending(file: unknown): boolean;
  keptPath(file: unknown): string | null;
  url: { keptFile(f: unknown): string | null; keptThumb(f: unknown): string | null; keptView(f: unknown): string | null; fileView(f: unknown): string };
}

/**
 * S2: the pictures of this tab's jobs that can be enlarged from the list: all but the waiting and the discarded ones. (pagegen.js: openJob) Resolves
 * to the items and the index of the job's first picture (-1: none).
 */
export function jobItems(owner: ViewOwner, runner: JobsRunner, jobId: string): { items: ViewItem[]; index: number } {
  const items: ViewItem[] = [];
  runner.machineJobs().filter((j) => j.status === 'done').forEach((j) => {
    j.files.filter((f) => f.kind === 'image' && (!runner.isPending(f) || (f.verdict && f.verdict !== 'discard'))).forEach((f) => {
      const kept = runner.keptPath(f);
      items.push(viewItem(owner, kept
        ? { src: runner.url.keptFile(f) ?? '', thumb: runner.url.keptThumb(f), view: runner.url.keptView(f), name: f.filename, params: j.meta, path: kept, job: j.id }
        : { src: runner.url.fileView(f), name: f.filename, params: j.meta, job: j.id }));
    });
  });
  return { items, index: items.findIndex((it) => it['job'] === jobId) };
}

// ---------------------------------------------------------------- the settings block

/** A free text among the settings: its label, the text (folded when long: 展开 / 收起) and 复制. */
function TextRow({ label, text, view }: { label: string; text: string; view: ParamsViewState }) {
  const body = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  const [long, setLong] = useState(false);
  // whether it is longer than the fold is known once it is laid out, and anew when the panel's width changes
  useEffect(() => {
    const el = body.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver(() => {
      if (!el.isConnected) {
        watch.disconnect();
        return;
      }
      if (!el.classList.contains('folded')) return;
      const isLong = el.scrollHeight > el.clientHeight + 1;
      setLong(isLong);
      if (isLong && view.open.has(label)) setOn(true); // unfolded at the picture before: unfolded here too
    });
    watch.observe(el);
    return () => { watch.disconnect(); };
  }, [label, view]);
  const MINI = 'gen-lb-mini font-bold';
  return (
    <div className="gen-lb-fact text" data-part="params-text">
      <dt>{label}</dt>
      <dd>
        <div ref={body} className={cx('gen-lb-text', !on && 'folded')}>{text}</div>
        <div className="gen-lb-tools">
          <button
            type="button"
            className={MINI}
            hidden={!long}
            aria-expanded={on}
            onClick={() => {
              const next = !on;
              if (next) view.open.add(label);
              else view.open.delete(label);
              setOn(next);
            }}
          >
            {on ? '收起' : '展开'}
          </button>
          <button type="button" className={MINI} aria-label={`复制${label}`} onClick={() => { void copyText(text); }}>复制</button>
        </div>
      </dd>
    </div>
  );
}

type Answer = Promise<Array<[string, string]> | null> | null;

/**
 * The settings that made a picture, for the enlarged view, and the pictures it started from. The free texts come first, each in a block of its own; the
 * other rows follow in their order, two short ones to a line. `view.open` is the enlarged view's memory of which texts were unfolded. (components.js: paramsView)
 */
export function ParamsView({ page, item, view }: { page: GenPage; item: ViewItem; view: ParamsViewState }) {
  const meta = metaOf(item);
  const given = isObj(meta) ? meta : null;
  const asked = useMemo<Answer>(() => {
    if (!given) return null;
    try { return page.describe(given); } catch { return null; }
  }, [page, given]);
  const [got, setGot] = useState<{ asked: Answer; rows: unknown } | null>(null);
  // describe() works asynchronously: the block says so at once; the generic rows come back when it has none
  useEffect(() => {
    if (!asked) return undefined;
    let live = true;
    asked.then((rows) => { if (live) setGot({ asked, rows }); }, () => { if (live) setGot({ asked, rows: null }); });
    return () => { live = false; };
  }, [asked]);
  if (!given) return null;
  const reading = !!asked && got?.asked !== asked;
  const rows = reading ? [] : paramRows(page as unknown as ParamsPage, given, asked ? got?.rows : null);
  const names = usedImages(page, given);
  return (
    <>
      <dl className="gen-lb-params" data-part="params">
        {reading && (
          <div className="gen-lb-fact wide">
            <dt>{READING.label}</dt>
            <dd className="muted text-muted font-bold">{READING.text}</dd>
          </div>
        )}
        {rows.map((r, k) => (r.kind === 'text'
          ? <TextRow key={`${k}:${r.label}`} label={r.label} text={r.value} view={view} />
          : (
            <div key={`${k}:${r.label}`} className={r.kind ? 'gen-lb-fact wide' : 'gen-lb-fact'}>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          )))}
      </dl>
      {names.length > 0 && (
        <div className="gen-lb-inputs" data-part="params-inputs">
          <span className="gen-label block mb-1.5 text-[12px] tracking-[.06em]">用到的图片</span>
          <div className="gen-lb-input-row">
            {names.map((n, k) => <img key={`${k}:${n}`} src={page.url.inputThumb(n)} alt={n} title={n} />)}
          </div>
        </div>
      )}
    </>
  );
}

/** The page a picture's params belong to (params.plugin, else the picture's plugin folder, else the page that takes the legacy page over). */
function ownerPage(meta: unknown, plugin: unknown): GenPage | null {
  const lookup = { get: (id: string) => controllers.get(id)?.page, migrate: migrateId(enabledPlugins(usePanel.getState().plugins?.plugins)) };
  return ownerOf(meta, plugin, lookup) ?? null;
}

/**
 * What the enlarged view shows of a picture's settings: its page's block; for a picture of a page's plugin that has no settings, why; for a
 * picture whose page is gone (or a chat page's), nothing. (pagegen.js: paramsViewOf)
 */
export function paramsViewOf(item: ViewItem, view: ParamsViewState): ReactNode {
  const meta = metaOf(item);
  const pg = meta ? ownerPage(meta, item.plugin) : null;
  if (pg) return <ParamsView key={`${item.path ?? item.src}`} page={pg} item={item} view={view} />;
  const pid = typeof item.plugin === 'string' ? item.plugin : '';
  const p = !meta && pid ? pluginById(usePanel.getState().plugins?.plugins, pid) : null;
  if (!p || !pageSpecOk(p)) return null;
  const spec = normalizePage(p.page);
  const webUi = p.web_ui ? p.web_ui.title || '' : '';
  const title = (typeof spec.title === 'string' && spec.title) || p.name || p.id;
  return <p className="muted small text-muted font-bold text-[12px]">{ownPageNote(title, webUi)}</p>;
}
