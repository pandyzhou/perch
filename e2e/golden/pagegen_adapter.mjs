// The generator's rules for the golden test: the page logic of the React front end (web/src/lib/page), built alone by
// web/vite.page.config.ts into out/page-dist/pagecore.js (a classic script that sets the global PageCoreNew), loaded in a
// vm context (no DOM). Build it first: cd web && npx vite build --config vite.page.config.ts
// Exposed with generic.mjs's signatures:
//   migrate(page, old)                         §6.3  migrateForms
//   loadForm(page, mode, saved)                §6.2  loadForm (clean per input)
//   resolveValues(page, mode, form, opts)      §3.2  resolveValues (resolve per input, seeds, file names); opts: env, lists, index, rand
//   requiredFailure(page, mode, form)          §2.7  requiredFailure
//   reuse(page, mode, current, fp, env)        §3.4  reuseForm
//   modeInputs(page, mode)
//   buildPage(page)                            the spec build.js gets as ctx.page: the page in T1's JSON shape
//                                              (mock/page_shape.js, as GET /api/plugins gives it), normalized
// `page` is the page as js-yaml reads plugin.yaml; it goes through T1's shape and normalizePage first.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = path.resolve(HERE, '..', 'out', 'page-dist', 'pagecore.js');
const require = createRequire(import.meta.url);
const { pageShape } = require(path.join(HERE, '..', 'mock', 'page_shape.js'));

if (!fs.existsSync(BUNDLE)) {
  console.error('the page logic is not built: cd web && npx vite build --config vite.page.config.ts');
  process.exit(2);
}
const box = { console };
vm.createContext(box);
vm.runInContext(fs.readFileSync(BUNDLE, 'utf8'), box, { filename: 'pagecore.js' });
const PageCore = vm.runInContext('PageCoreNew', box);

const specs = new WeakMap();
/** The page spec as the page logic holds it: T1's JSON shape, then normalizePage. */
export function buildPage(page) {
  if (!specs.has(page)) specs.set(page, PageCore.normalizePage(JSON.parse(JSON.stringify(pageShape(page)))));
  return specs.get(page);
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** The page-like source of a machine: its deployed env and the lists read from it. */
const source = (env, lists) => ({
  machine: () => (env ? { env } : null),
  list: (n) => (lists && Array.isArray(lists[n]) ? lists[n] : null),
  setting: () => undefined,
});
// vm values cross back as objects of another realm: JSON keeps the comparisons plain
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export const modeInputs = (page, mode) => plain(PageCore.modeInputs(buildPage(page), mode));
export const migrate = (page, old) => plain(PageCore.migrateForms(buildPage(page), old));
export const loadForm = (page, mode, saved) => plain(PageCore.loadForm(buildPage(page), mode, saved, source(null, null)));
export function resolveValues(page, mode, form, { env, lists, index = 0, rand } = {}) {
  return plain(PageCore.resolveValues(buildPage(page), mode, form, source(env, lists), { index, randomSeed: rand ? () => rand() : undefined }));
}
export const requiredFailure = (page, mode, form) => plain(PageCore.requiredFailure(buildPage(page), mode, form, source(null, null)));
export const reuse = (page, mode, current, fp, env) => plain(PageCore.reuseForm(buildPage(page), mode, isObj(current) ? current : {}, fp, source(env, null)));
