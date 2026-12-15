// What static/pagegen.js decides about the pages as a whole, without a page object: which plugin has a generated page,
// which page a picture's params belong to, the mode tag and label of a picture, the words of a build.js error, the file
// kinds, the seed of a job. Ported from pagegen.js (FILE_INPUTS, RUNNERS, MIGRATE, KINDS, randomSeed, kindOfName,
// pageSpecOk, migrateId, ownerOf, bugText, modeTag, modeLabel). The old ones read the module's `PAGES` map and the panel's
// plugin list; here those are arguments.
import { modeOf } from './spec';
import type { Rec, SpecLike } from './types';
import { isObj } from './util';

/** The input types that hold files. (pagegen.js: FILE_INPUTS) */
export const FILE_INPUTS: string[] = ['images', 'audio'];

/** The runners a generated page can have. (pagegen.js: RUNNERS) */
export const RUNNERS: string[] = ['comfyui', 'openai-chat', 'http'];

/** The `page.migrate` value of the page that takes the legacy page over. (pagegen.js: MIGRATE) */
export const MIGRATE = 'moss-gen';

/** The file name patterns of each kind of output. (pagegen.js: KINDS) */
export const KINDS: Record<string, RegExp> = {
  image: /\.(png|jpe?g|webp|gif)$/i,
  audio: /\.(wav|mp3|flac|ogg|m4a|opus)$/i,
  video: /\.(mp4|webm|mov)$/i,
};

/**
 * A random seed of a job: below 2^48, like the legacy page's. The random source is an argument so that a test can fix it
 * (the old one called Math.random). (pagegen.js: randomSeed)
 */
export const randomSeed = (random: () => number = Math.random): number => Math.floor(random() * 2 ** 48);

/** The kind a file name says ('image', 'audio', 'video'), or ''. (pagegen.js: kindOfName) */
export const kindOfName = (name: unknown): string => Object.keys(KINDS).find((k) => (KINDS[k] as RegExp).test(String(name || ''))) || '';

/** What a plugin of GET /api/plugins is asked for here. */
export interface PluginLike {
  id?: string;
  enabled?: unknown;
  page?: unknown;
  problems?: unknown;
  settings?: Rec;
  settings_schema?: unknown;
  [extra: string]: unknown;
}

/** A plugin gets a generated page: enabled, a page spec that is not the stage-1 one, no problems, a runner of this stage. (pagegen.js: pageSpecOk) */
export function pageSpecOk(p: PluginLike | null | undefined): boolean {
  return !!(p && p.enabled && isObj(p.page) && !p.page.legacy && !(Array.isArray(p.problems) && p.problems.length)
    && RUNNERS.includes((p.page.runner || 'comfyui') as string));
}

/**
 * The page that takes the legacy page's state and old pictures: the first such plugin of the list (the panel's enabled
 * plugins, in its order); null when there is none. (pagegen.js: migrateId)
 */
export function migrateId(plugins: PluginLike[]): string | null {
  const p = plugins.find((x) => pageSpecOk(x) && (x.page as Rec).migrate === MIGRATE);
  return p ? (p.id as string) : null;
}

/** The pages of the panel as the lookups need them: `get` is the old `PAGES.get`, `migrate` the id `migrateId` gave. */
export interface PageLookup<T> {
  get: (id: string) => T | null | undefined;
  migrate: string | null;
}

/** The page a picture's params belong to: params.plugin, else the picture's plugin folder, else (v1) the migrate page. (pagegen.js: ownerOf) */
export function ownerOf<T>(params: unknown, itemPlugin: unknown, pages: PageLookup<T>): T | null {
  if (!isObj(params)) return null;
  if (typeof params.plugin === 'string' && params.plugin) return pages.get(params.plugin) || null;
  if (itemPlugin) return pages.get(itemPlugin as string) || null;
  const mid = params.v === 1 ? pages.migrate : null;
  return mid ? pages.get(mid) || null : null;
}

/** The words for a build.js that failed. (pagegen.js: bugText) */
export function bugText(name: unknown, e: unknown): string {
  if (!e || typeof e !== 'object') return `「${String(name)}」的 build.js 出错：${String(e)}`;
  const x = e as Rec;
  if (x.kind === 'unsupported') return String(x.message);
  return `「${String(name)}」的 build.js 出错${x.line ? `（第 ${String(x.line)} 行）` : ''}：${String(x.message)}`;
}

/** A picture of the library as modeTag and modeLabel read it: `params` or `meta`, and the plugin folder it is in. */
export interface PictureLike {
  params?: unknown;
  meta?: unknown;
  plugin?: unknown;
}

/**
 * The coloured tag of a 素材库 picture, how it was made: the mode's colour (honey when it has none) and label; null when
 * no page owns the picture or its mode is unknown. (pagegen.js: modeTag, without the element)
 */
export function modeTag(item: PictureLike, pages: PageLookup<{ spec: SpecLike }>): { color: unknown; label: unknown } | null {
  const meta = (item.params || item.meta) as Rec | null | undefined;
  const pg = meta && meta.mode ? ownerOf(meta, item.plugin, pages) : null;
  const m = pg ? modeOf(pg.spec, meta?.mode) : null;
  return m ? { color: m.color || 'honey', label: m.label } : null;
}

/** The label of the mode a picture was made in ('' when unknown). (pagegen.js: modeLabel) */
export function modeLabel(plugin: unknown, params: unknown, pages: PageLookup<{ spec: SpecLike }>): unknown {
  const p = params as Rec | null | undefined;
  const pg = p && p.mode ? ownerOf(p, plugin, pages) : null;
  const m = pg ? modeOf(pg.spec, p?.mode) : null;
  return m ? m.label : '';
}
