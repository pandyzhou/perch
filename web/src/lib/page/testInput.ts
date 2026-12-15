// What the plugin editor's 「试运行」 gets for a plugin whose page is not open (the branch of PageGen.testInput without a
// page object): the spec, the mode, the resolved default values and the ctx build.js is called with, with empty lists and
// the settings without the secrets. Ported from static/pagegen.js (testInput). The branch with a page object (its form's
// values, its machine and lists) needs that page and is not here.
import { resolveValues } from './formState';
import type { PluginLike } from './pages';
import { modeOf, normalizePage } from './spec';
import type { PageSpec, PageView, Rec } from './types';
import { clone } from './util';
import { loadForm } from './values';

/** What testInput gives. */
export interface TestInput {
  spec: PageSpec;
  mode: unknown;
  values: Rec;
  machine: false;
  ctx: {
    plugin: string;
    page: PageSpec;
    machine: null;
    lists: Rec;
    settings: Rec;
    job: { index: number; count: number; stamp: string; prefix: string };
    dry: boolean;
  };
}

/**
 * For the editor's 「试运行」 of a plugin with no page open: `p` is the plugin (GET /api/plugins) or null.
 * (pagegen.js: testInput, the branch without a page)
 */
export function testInput(pluginId: string, modeId: unknown, p: PluginLike | null | undefined): TestInput {
  const spec = normalizePage(p && p.page);
  const mode = modeOf(spec, modeId) ? modeId : spec.modes[0] ? spec.modes[0].id : '';
  const src: PageView = { setting: (sid: string) => (p && p.settings ? p.settings[sid] : undefined) };
  const values = resolveValues(spec, mode, loadForm(spec, mode, {}, src), src, { index: 0, dry: true });
  const lists: Rec = {};
  Object.keys(spec.lists || {}).forEach((k) => {
    lists[k] = [];
  });
  const settings: Rec = {};
  const own = (p && p.settings) as Rec | undefined;
  Object.keys(own || {}).forEach((k) => {
    if (!(((p as PluginLike).settings_schema || []) as Rec[]).some((s) => s.id === k && s.type === 'secret')) settings[k] = clone((own as Rec)[k]);
  });
  return {
    spec,
    mode,
    values,
    machine: false,
    ctx: { plugin: pluginId, page: spec, machine: null, lists, settings, job: { index: 0, count: 1, stamp: 'test', prefix: `gen/new/${String(mode)}_test` }, dry: false },
  };
}
