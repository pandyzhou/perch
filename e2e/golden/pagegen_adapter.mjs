// The generator's real rules for the golden test: static/components.js and static/pagegen.js loaded in a
// vm context (no DOM: pagegen.js starts no page there), exposed with generic.mjs's signatures:
//   migrate(page, old)                         §6.3  PageGen.migrateForms
//   loadForm(page, mode, saved)                §6.2  PageGen.loadForm (PageParts.clean per input)
//   resolveValues(page, mode, form, opts)      §3.2  PageGen.resolveValues (PageParts.resolve, seeds, file names)
//   requiredFailure(page, mode, form)          §2.7  PageGen.requiredFailure
//   reuse(page, mode, current, fp, env)        §3.4  PageGen.reuseForm
//   modeInputs(page, mode)
//   buildPage(page)                            the spec build.js gets as ctx.page: the page in T1's JSON shape
//                                              (mock/page_shape.js, as GET /api/plugins gives it), normalized
// `page` is the page as js-yaml reads plugin.yaml; it goes through T1's shape and PageGen.normalizePage first.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const REPO = argv.includes('--repo') ? argv[argv.indexOf('--repo') + 1] : path.resolve(HERE, '..', '..');
const require = createRequire(import.meta.url);
const { pageShape } = require(path.join(HERE, '..', 'mock', 'page_shape.js'));

// what components.js needs of app.js at load: nothing; at create time (not used here) the DOM helpers
const box = {
  console,
  el: () => { throw new Error('no DOM in the golden test'); },
  makeButton: () => { throw new Error('no DOM in the golden test'); },
  enhanceSelect: () => {},
  toast: () => {},
};
vm.createContext(box);
vm.runInContext(fs.readFileSync(path.join(REPO, 'static', 'components.js'), 'utf8'), box, { filename: 'components.js' });
vm.runInContext(fs.readFileSync(path.join(REPO, 'static', 'pagegen.js'), 'utf8'), box, { filename: 'pagegen.js' });
const PageGen = vm.runInContext('PageGen', box);

const specs = new WeakMap();
/** The page spec as pagegen.js holds it: T1's JSON shape, then normalizePage. */
export function buildPage(page) {
  if (!specs.has(page)) specs.set(page, PageGen.normalizePage(JSON.parse(JSON.stringify(pageShape(page)))));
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

export const modeInputs = (page, mode) => plain(PageGen.modeInputs(buildPage(page), mode));
export const migrate = (page, old) => plain(PageGen.migrateForms(buildPage(page), old));
export const loadForm = (page, mode, saved) => plain(PageGen.loadForm(buildPage(page), mode, saved, source(null, null)));
export function resolveValues(page, mode, form, { env, lists, index = 0, rand } = {}) {
  return plain(PageGen.resolveValues(buildPage(page), mode, form, source(env, lists), { index, randomSeed: rand ? () => rand() : undefined }));
}
export const requiredFailure = (page, mode, form) => plain(PageGen.requiredFailure(buildPage(page), mode, form, source(null, null)));
export const reuse = (page, mode, current, fp, env) => plain(PageGen.reuseForm(buildPage(page), mode, isObj(current) ? current : {}, fp, source(env, null)));
