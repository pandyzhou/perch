// Browser check of the page logic of the React front end (web/src/lib/page) against the old code (PageGen of
// static/pagegen.js and PageParts of static/components.js), in headless Chrome, against one mock panel.
//
//   cd web && npx vite build --config vite.page.config.ts
//   cd e2e && node web/cdp_pagecore.mjs [out-dir]
//
// The check starts its own mock panel (MOCK_CHAT=1, port 18098) and stops it, and its browser, at the end. The mock
// serves the OLD page, which gives the old PageGen and PageParts; the bundle of web/vite.page.config.ts is injected as
// `window.PageCoreNew` (PAGECORE_JS=<file> takes another bundle, for the negative control). In the page, every
// comparison calls the old and the new function with the same arguments and compares what they returned or threw
// (the name of the error) after serialising it: undefined, null, NaN, -0, Infinity, the order of keys and a missing key
// against one that is undefined are all told apart.
//
// What is compared, with the page definitions of every plugin the mock lists (GET /api/plugins), a list of handwritten
// ones (the ported types in their writings, modes and mode defaults, when / group / section, missing and wrong
// members) and definitions made by a seeded generator:
//   spec         normalizePage; modeInputs, defaultIn, specFor on the normalized and on the raw definition
//   clean/resolve of text, textarea, number, toggle, select: many specs of each type x many stored values (every kind
//                of value, out of range, NaN, '', null, undefined, objects, arrays, a seeded batch) x several pages
//                (no page, mode defaults, machine env, lists, settings)
//   loadForm     every definition whose mode inputs are all of the five types, every mode, many saved forms
//   defaults     TYPE_DEFAULT, defaultValue (of every type, copied out of components.js as it stands), resolveRef
//   machineList  against `state.machines` / `state.accounts` of the page and variants of them
//   fields       selectOptions / selectView against what the old select part leaves in its <select> (dataset.sig, value) and read(),
//                over seeded specs (follow, lists, exclude, match, names, available, keep_unknown, mark_default, retired) x values x pages;
//                validateInput against validate() of every part type, over required / pattern / pattern_message / label x values
//   layout       formLayout has no old function of its own: the old PageParts.form(page, mode) is built in the page
//                (real DOM) with values written into it, and what its elements say (which are hidden, the group boxes
//                with their class, the advanced details with their label and reset button, the hint) is compared with
//                what formLayout says of the same values
//   inputs       clean/resolve of count, seed, size, images, audio, loras and note over specs (the writings of the guide and wrong ones) x
//                structured values x pages; sizeOf; the persist functions of images and audio
//   parts        the old size, seed and loras parts built in the page (real DOM), what they show and hold after write(), a chip pressed, a
//                number typed or left, 添加 LoRA, against sizeView / sizePick / sizeEditSide / sizeSettleSide, seedView / seedFromInput,
//                loraRowView / loraAddDisabled / loraEmptyText / loraTriggers / loraNewRow (the number field's own habits, e.g. that it holds
//                no 'NaN', are modelled in the check)
//   state        persistForm, migrateForms (legacy states built from the definitions), migrateJobs, resolveValues (Math.random stubbed to
//                the same sequence on both sides; options index / dry / randomSeed), requiredFailure, reuseForm, over every definition (all types) x
//                stored forms x pages
//   pages        pageSpecOk, ownerOf with the panel's plugin list (so migrateId), modeTag (the element's class and text), modeLabel; the
//                constants, kindOfName, bugText, randomSeed of pagegen.js, run from the source text of the old file
//   testInput    PageGen.testInput with the page map emptied (the branch without a page), for plugins with and without settings / secrets
//   side         stageState, statusText (PageParts); verdictText, formatValue, genericRows, freeTexts, rowKind, which the old page does not
//                expose: run from the source text of components.js (the same segments, cut out and evaluated)
// Not compared: `image` and a type nobody wrote (the new module's clean passes the value or the default, resolve gives undefined),
// the old parts' DOM that nothing decides (events, focus), and isEmpty (the old one is private: requiredFailure shows it).
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, sleep } from '../cdplib.mjs';
import { checks } from './checklib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, '..');
const REPO = resolve(E2E, '..');
const NEW_JS = process.env.PAGECORE_JS ? resolve(process.env.PAGECORE_JS) : resolve(E2E, 'out', 'page-dist', 'pagecore.js');
const OUT = resolve(process.argv[2] || join(E2E, 'out', 'page-check'));
mkdirSync(OUT, { recursive: true });
if (!existsSync(NEW_JS)) {
  console.error('the new module is not built: cd web && npx vite build --config vite.page.config.ts');
  process.exit(2);
}
const PORT = 18098;
const MOCK_NOW = String(Date.UTC(2026, 11, 15, 2, 0, 0));
const SEED = 20261215;

// ---------------------------------------------------------------- the mock panel (only the one started here)

let mock = null;
function startMock() {
  mock = spawn(process.execPath, ['mock/mock.js', join(REPO, 'static')], {
    cwd: E2E,
    stdio: ['ignore', 'ignore', 'ignore'],
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_CHAT: '1', MOCK_MACHINES: '2', MOCK_WORK_MACHINE: '1', MOCK_NOW },
  });
}
function stopMock() {
  if (!mock || !mock.pid || mock.exitCode !== null) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(mock.pid), '/T', '/F'], { stdio: 'ignore' });
    else mock.kill('SIGKILL');
  } catch { /* gone already */ }
}
async function waitMock() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/me`); if (r.ok) return; } catch { /* starting */ }
    await sleep(200);
  }
  throw new Error(`the mock on ${PORT} did not start`);
}

// ---------------------------------------------------------------- what runs in the page
// These functions are sent to the page as source (fn.toString()): they use nothing of this file, only the page's own
// globals (PageGen, PageParts, PageCoreNew, state, document) and what they are given.

/** The helpers of one run: serialising, the seeded generator, comparing, the record of results. */
function helpers(seed) {
  const res = {};
  const bump = (cat) => res[cat] || (res[cat] = { n: 0, failed: 0, fails: [] });
  const ser = (v) => {
    if (v === undefined) return 'U';
    if (v === null) return 'N';
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : `n${v}`;
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 'T' : 'F';
    if (typeof v === 'function') return 'fn';
    if (typeof v === 'bigint' || typeof v === 'symbol') return String(v);
    if (Array.isArray(v)) return `[${Array.from({ length: v.length }, (_, i) => (i in v ? ser(v[i]) : 'hole')).join(',')}]`;
    return `{${Object.keys(v).map((k) => `${JSON.stringify(k)}:${ser(v[k])}`).join(',')}}`;
  };
  const out = (fn) => {
    try { return `v:${ser(fn())}`; } catch (e) { return `t:${e && e.name}`; }
  };
  const cmp = (cat, label, fo, fn) => {
    const r = bump(cat);
    r.n += 1;
    const a = out(fo);
    const b = out(fn);
    if (a.startsWith('v:')) r.ok = (r.ok || 0) + 1;
    if (a !== b) {
      r.failed += 1;
      if (r.fails.length < 12) r.fails.push(`${label} | old ${a.slice(0, 260)} | new ${b.slice(0, 260)}`);
    }
  };
  /** A fact about the new module alone. */
  const expectNew = (cat, label, ok) => {
    const r = bump(cat);
    r.n += 1;
    if (!ok) {
      r.failed += 1;
      if (r.fails.length < 12) r.fails.push(label);
    }
  };
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const clone = (v) => (v === undefined ? v : structuredClone(v));
  /** Stored values of every kind. */
  const baseValues = () => [
    undefined, null, '', ' ', '  hi  ', 'abc', 'ABC def', '3.7', '-2', ' 12 ', '1e3', '0x10', '.5', '5px', '0', 0, -0, 1, -1, 2, 3.5, 0.1 + 0.2, 7, 10, 11, 100, 0.26, -0.4,
    1e21, 1e-7, Infinity, -Infinity, NaN, Number.MAX_SAFE_INTEGER, true, false, {}, [], [5], ['a'], [[1]], { a: 1 }, { value: 3 }, 'old', 'a', 'b', 'm.gguf', 'a.gguf', 'x'.repeat(12),
  ];
  const randomValue = () => {
    const k = int(0, 9);
    if (k === 0) return (rng() - 0.5) * 10 ** int(0, 8);
    if (k === 1) return int(-20, 120);
    if (k === 2) return String(int(-50, 300) / int(1, 8));
    if (k === 3) return pick(['a', 'b', 'old', 'm.gguf', 'zz', '', ' ', 'x y', '5 apples', '1,5']);
    if (k === 4) return pick([true, false, null, undefined]);
    if (k === 5) return Array.from({ length: int(0, 3) }, () => pick([1, 'a', null]));
    if (k === 6) return { [pick(['a', 'b'])]: pick([1, 'x', null]) };
    if (k === 7) return Math.round(rng() * 1000) / 100;
    if (k === 8) return pick([NaN, Infinity, -Infinity, -0, 0]);
    return Array.from({ length: int(0, 30) }, () => String.fromCharCode(int(32, 126))).join('');
  };
  const values = (extra) => baseValues().concat(Array.from({ length: extra }, randomValue));
  /** A page (what clean / resolve read of it) for the index i; built fresh every time. */
  const LORA_INFO = [
    { filename: 'a.safetensors', name: 'Alpha | v2', trained_words: ['alpha', '<|artist|>bob<|/artist|>'] },
    { filename: 'b.safetensors', name: 'Beta · v1', trained_words: ['alpha', 'beta'] },
    { filename: 'c.safetensors' },
  ];
  const PAGES = [
    () => undefined,
    () => ({}),
    () => ({ defaultOf: () => undefined }),
    () => ({ defaultOf: () => 8 }),
    () => ({ defaultOf: (id) => (id === 'x' ? null : 'q') }),
    () => ({ defaultOf: () => '' }),
    () => ({ defaultOf: () => 0 }),
    () => ({ machine: () => ({ env: { F: 'm.gguf', G: '' } }), list: (n) => (n === 'models' ? ['a.gguf', 'm.gguf', 'b-q4.gguf'] : null) }),
    () => ({ machine: () => ({ env: { F: 'zz.gguf' } }), list: () => ['a.gguf', 'b.gguf'] }),
    () => ({ machine: () => null, list: () => [], setting: () => [{ filename: 's1.gguf', folder: 'f' }, { filename: 's2.gguf', folder: 'g' }] }),
    () => ({ list: () => 'notarray', setting: () => 'x' }),
    () => ({ machine: () => ({ env: null }), list: () => null, setting: () => [{ filename: 's1.gguf' }] }),
    () => ({ machine: () => ({ env: { F: 'm.gguf' } }), list: (n) => (n === 'loras' ? ['a.safetensors', 'sub/b.safetensors', 'm.gguf'] : null), setting: (id) => (id === 'extra' ? LORA_INFO : undefined) }),
    () => ({ list: () => null, setting: (id) => (id === 'extra' ? LORA_INFO : [{ filename: 'a.safetensors', folder: 'loras' }]) }),
  ];
  /** Math.random is a fixed sequence while fn runs (the same for the old and the new function). */
  const withRand = (fn) => {
    const keep = Math.random;
    let t = 12345;
    Math.random = () => { t = (t * 1103515245 + 12345) % 2147483648; return t / 2147483648; };
    try { return fn(); } finally { Math.random = keep; }
  };
  return { res, ser, out, cmp, expectNew, rng, pick, int, clone, values, PAGES, withRand };
}

/** A definition made by the generator: inputs of the five types and notes, modes, when / group / section, wrong members. */
function genDef(H, opt) {
  const { rng, pick, int } = H;
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const types = opt && opt.types ? opt.types
    : opt && opt.all ? ['text', 'textarea', 'number', 'toggle', 'select', 'note', 'count', 'seed', 'size', 'images', 'audio', 'loras']
      : ['text', 'textarea', 'number', 'toggle', 'select', 'note'];
  const modeIds = ['m1', 'm2', 'm3'];
  const nulls = (o) => { Object.keys(o).forEach((k) => { if (o[k] === undefined) o[k] = rng() < 0.5 ? null : undefined; }); return o; };
  const def = {};
  def.runner = pick(['comfyui', 'http', 'openai-chat', undefined]);
  def.layout = pick(['studio', 'simple', 'chat', undefined, undefined]);
  def.title = pick(['T', undefined]);
  const nm = int(0, 3);
  if (nm || rng() < 0.3) {
    def.modes = Array.from({ length: nm }, (_, i) => nulls({
      id: rng() < 0.05 ? undefined : modeIds[i],
      label: 'M' + i,
      hint: pick([undefined, 'hint ' + i, '']),
      defaults: pick([undefined, { a: 4, b: 'a', c: true, d: 'b', e: null }, {}, 5]),
      override: pick([undefined, {}, { a: { label: 'OV', min: 2, max: null }, b: { when: { c: true } }, c: { type: 'toggle' } }, { a: 'x' }, 3]),
    }));
  }
  const n = int(0, 8);
  def.inputs = Array.from({ length: n }, (_, i) => {
    const type = pick(types);
    const inp = { type, label: 'L' + i };
    if (rng() > 0.04) inp.id = !(opt && opt.unique) && rng() < 0.06 ? pick(ids) : ids[i];
    if (type === 'number') Object.assign(inp, pick([{ min: 0, max: 10, step: 1, default: 3 }, { min: 0, max: 1, step: 0.05, default: 0.5 }, {}, { max: 5 }]));
    if (type === 'select') Object.assign(inp, pick([{ options: ['a', 'b'] }, { options: [{ value: 'a', label: 'A' }, 'b'], default: 'a' }, { options: ['a'], mark_default: false }]));
    if (type === 'text' || type === 'textarea') Object.assign(inp, pick([{}, { maxlength: 4 }, { default: 'dd' }]));
    if (type === 'toggle') Object.assign(inp, pick([{}, { default: true }]));
    if (type === 'note') inp.text = 'note ' + i;
    if (type === 'count') Object.assign(inp, pick([{}, { max: 4 }, { max: '3' }]));
    if (type === 'seed') Object.assign(inp, pick([{}, { default: { value: 3, random: false } }, { max: 50 }]));
    if (type === 'size') {
      Object.assign(inp, pick([{}, { aspects: ['1:1', '16:9'], custom: { min: 256, max: 2048, step: 16 }, megapixels: [{ value: 0.5 }, { value: 1, label: '1 MP' }], default: { aspect: '1:1', mp: 1, width: 1024, height: 1024 } },
        { aspects: false, megapixels: [{ value: 1 }] }, { aspects: ['4:3'] }, { custom: {} }]));
    }
    if (type === 'images' || type === 'audio') Object.assign(inp, pick([{}, { max: 2 }, { max: 3 }]));
    if (type === 'loras') Object.assign(inp, pick([{}, { max: 2, options: { list: 'models' } }, { strength: { min: 0, max: 2, default: 0.5 } }]));
    if (opt && opt.all) {
      if (rng() < 0.3) inp.required = pick([true, 'must fill']);
      if (rng() < 0.15) inp.prompt = true;
      if ((type === 'text' || type === 'textarea') && rng() < 0.3) {
        inp.pattern = pick(['^a', '\\d', '(']);
        if (rng() < 0.5) inp.pattern_message = 'bad';
      }
    }
    if (rng() < 0.4) inp.group = pick(['g1', 'g2', 'g3']);
    const r = rng();
    if (r < 0.3) inp.section = 'advanced'; else if (r < 0.34) inp.section = 'oops';
    if (rng() < 0.2) inp.modes = pick([['m1'], ['m2'], ['m1', 'm2'], [], 'm1']);
    if (rng() < 0.35) {
      const w = {};
      for (let k = int(1, 2); k > 0; k--) w[pick(ids)] = pick([true, false, 'a', 'b', ['a', 'b'], [true, 'a'], 1, 4, null]);
      inp.when = w;
    }
    return nulls(inp);
  });
  if (rng() < 0.7) def.groups = { g1: pick([{ columns: 2 }, { columns: 4 }, {}, { columns: '3' }, { columns: 0 }]), g2: pick([{ columns: 3 }, { columns: 4 }]) };
  def.reset = pick([undefined, undefined, {}, { label: 'RESET' }, true, false, null, 'x']);
  def.advanced_label = pick([undefined, 'More', '', null]);
  if (rng() < 0.3) def.deploy_hint = 'hint';
  return nulls(def);
}

/** normalizePage, modeInputs, defaultIn, specFor over every definition. */
function sectionSpec(H, given, nGen) {
  const defs = [undefined].concat(given, Array.from({ length: nGen }, () => genDef(H)));
  const G = PageGen;
  const O = PageParts;
  const N = PageCoreNew;
  const { cmp, clone } = H;
  defs.forEach((d, di) => {
    const tag = `def ${di}`;
    cmp('normalizePage', tag, () => G.normalizePage(clone(d)), () => N.normalizePage(clone(d)));
    const sp = G.normalizePage(clone(d));
    const raw = d && typeof d === 'object' ? clone(d) : d;
    const modeIds = ['chat', 'nomode', undefined, '', 'm1', 'm2', 'main', ...(Array.isArray(sp.modes) ? sp.modes.map((m) => m.id) : [])];
    const ids = ['a', 'b', 'c', 'custom', 'temperature', 'missing', undefined, ...(Array.isArray(sp.inputs) ? sp.inputs.map((i) => i.id) : [])];
    const inputs = (Array.isArray(sp.inputs) ? sp.inputs : []).concat([{ id: 'z', type: 'text' }, { type: 'note' }]);
    modeIds.forEach((m) => {
      cmp('modeInputs', `${tag} mode ${m} normalized`, () => G.modeInputs(sp, m), () => N.modeInputs(sp, m));
      cmp('modeInputs', `${tag} mode ${m} raw`, () => G.modeInputs(raw, m), () => N.modeInputs(raw, m));
      ids.forEach((id) => {
        cmp('defaultIn', `${tag} mode ${m} id ${id} normalized`, () => G.defaultIn(sp, m, id), () => N.defaultIn(sp, m, id));
        cmp('defaultIn', `${tag} mode ${m} id ${id} raw`, () => G.defaultIn(raw, m, id), () => N.defaultIn(raw, m, id));
      });
      inputs.forEach((inp, ii) => {
        cmp('specFor', `${tag} mode ${m} input ${ii}`, () => O.specFor({ spec: sp }, inp, m), () => N.specFor({ spec: sp }, inp, m));
      });
      const page = { spec: sp, modeById: () => ({ id: 'q', override: { a: { label: 'Q', default: 1 } } }) };
      cmp('specFor', `${tag} mode ${m} modeById`, () => O.specFor(page, { id: 'a', type: 'text' }, m), () => N.specFor(page, { id: 'a', type: 'text' }, m));
    });
  });
  return H.res;
}

/** clean and resolve of one type: every spec x every page x every value. */
function sectionType(H, type, specs, extraValues, pagesPer, more) {
  const O = PageParts;
  const N = PageCoreNew;
  const { cmp, PAGES, expectNew } = H;
  const vals = H.values(extraValues).concat(more || []);
  specs.forEach((sp, si) => {
    const spec = { id: 'x', type, ...sp };
    vals.forEach((v, vi) => {
      // every page for a spec when pagesPer says so, else three of them, moving with the spec and the value
      const pis = pagesPer >= PAGES.length ? PAGES.map((_, i) => i) : [si % PAGES.length, (si + vi) % PAGES.length, (vi * 5 + 1) % PAGES.length];
      pis.forEach((pi) => {
        const mk = PAGES[pi];
        const label = `${type} spec ${JSON.stringify(sp)} page ${pi} value #${vi} ${H.ser(v).slice(0, 40)}`;
        cmp(`clean ${type}`, label, () => O.clean(spec, v, mk()), () => N.clean(spec, v, mk()));
        cmp(`resolve ${type}`, label, () => O.resolve(spec, v, mk()), () => N.resolve(spec, v, mk()));
      });
    });
  });
  expectNew('table', `${type} is ported`, N.isPortedType(type));
  return H.res;
}

/** The specs of each type: the writings the guide allows and wrong ones. */
function specsOf(type) {
  const prod = (axes) => axes.reduce((acc, [k, vs]) => acc.flatMap((o) => vs.map((v) => (v === '__none' ? { ...o } : { ...o, [k]: v }))), [{}]);
  const N = '__none';
  if (type === 'number') {
    return prod([
      ['min', [N, 0, -5, 10, '2', null, 'x', 0.5]],
      ['max', [N, 10, 1, -3, '8', null, 300000]],
      ['step', [N, 1, 5, 0.1, 0.05, 0, -2, '3', 2.5, null]],
      ['default', [N, 0, 3, -7, 50, 'abc', null, '4', 0.7]],
    ]);
  }
  if (type === 'text' || type === 'textarea') {
    return prod([
      ['maxlength', [N, 0, 3, '2', 'x', -1, 2.5, null, 100]],
      ['default', [N, '', 0, 'dd', 7, null, false, '  sp  ', 'a long default']],
      ['empty', [N, 'default', 'other']],
    ]);
  }
  if (type === 'toggle') return prod([['default', [N, true, false, 0, 1, 'x', '', null]]]);
  if (type === 'select') {
    return prod([
      ['follow', [N, '${F}', '${G}', '${NOPE}', '', 5]],
      ['options', [N, ['a', 'b'], { list: 'models' }, { list: 'models', exclude: ['${F}'] }, { list: 'models', exclude: 'x' }, { list: 'models', match: 'q4' }, { list: 'models', match: '(' },
        { list: 'm', before_machine: { setting: 's', folder: 'f' } }, { list: 'm', before_machine: { setting: 's' } }, { list: '' }]],
      ['retired', [N, ['old'], 'older', [], ['a', 'old']]],
      ['default', [N, 'a', 'old', 5, null, '']],
    ]);
  }
  if (type === 'count') {
    return prod([['max', [N, 1, 4, 0, '3', null, 'x', 20, -2]], ['default', [N, 0, 3, 99, 'a', null, 2.5, '2']]]);
  }
  if (type === 'seed') {
    return prod([
      ['max', [N, 0, 100, '50', null, 'x', 2 ** 53]],
      ['default', [N, { value: 5, random: false }, { value: 9 }, 3, null, 'x', { random: false }, { value: 'q', random: 1 }, []]],
    ]);
  }
  if (type === 'size') {
    const all = prod([
      ['aspects', [N, ['1:1', '16:9'], ['1:1', 'bad', '4:3'], false, [], 'x', ['3:2']]],
      ['custom', [N, {}, { min: 128, max: 1024, step: 8 }, { min: 'x' }, 5, null, { max: 100 }]],
      ['megapixels', [N, [{ value: 0.5 }, { value: 1, label: '1 MP' }], [{ value: 2 }], [], 'x', [{ value: '1' }, { value: 4, label: 'four' }]]],
      ['default', [N, { aspect: '16:9', mp: 2, width: 800, height: 600 }, { aspect: 'custom' }, 5, { mp: 3 }, { aspect: '9:9', width: 'x' }, { mp: 0.5, width: 99999 }]],
      ['snap', [N, 8, 0, 'x']],
      ['max_side', [N, 1000, 5000]],
    ]);
    return all.filter((_, i) => i % 5 === 0);
  }
  if (type === 'images' || type === 'audio') return prod([['max', [N, 1, 3, 0, '2', null, 'x', -1, 2.5]]]);
  if (type === 'loras') {
    return prod([
      ['strength', [N, { min: 0, max: 2, default: 0.5 }, 5, { min: 'x' }, { default: null }, { min: -1, max: 1, default: 3 }]],
      ['max', [N, 1, 2, '3', 0, null, 'x']],
    ]);
  }
  return [{}];
}

/** Stored values of the types that have a structure. */
function structValues(type) {
  const a = { name: 'a.png' };
  const b = { name: 'b.png' };
  if (type === 'seed') return [{ value: 5, random: false }, { value: 5 }, { random: true }, { value: 'x', random: 0 }, { value: -3 }, { value: 1e30, random: 'yes' }, { value: 2.9, random: false }, 7, '8', -2, 0, 2 ** 53, { value: null, random: null }, { value: '12abc', random: [] }];
  if (type === 'size') {
    return [{ aspect: '1:1' }, { aspect: '16:9', mp: 2 }, { aspect: 'custom', width: 100, height: 3000 }, { aspect: 'custom', mp: 1, width: '800', height: 'x' }, { mp: 0.5 }, { mp: '2' }, { aspect: 5 },
      { width: 1e9 }, { aspect: '9:9', mp: 3, width: 5, height: 5 }, {}, { aspect: '4:3', mp: 1, width: 640, height: 480 }, { aspect: 'custom', mp: 4, width: 2000, height: 3000 }, { mp: 0 }, { mp: NaN }];
  }
  if (type === 'images' || type === 'audio') {
    return [[a], [a, b], [a, b, a, b], [{ file: {} }, a], [{ name: '' }, { name: 5 }, null, 'x', [], { x: 1 }], [{ name: 'v.wav', text: 'ref', lib: 'L', mtime: 1, title: 'T' }, { name: 'u', uploading: true }], []];
  }
  if (type === 'loras') {
    return [[{ name: 'a.safetensors', strength: 1 }], [{ name: 'a', strength: 9 }, { name: 'b' }, { name: 3 }, null, 'x'], [{ name: '', strength: '0.5' }], Array.from({ length: 6 }, (_, i) => ({ name: 'l' + i, strength: i - 2 })),
      [{ name: 'a.safetensors', strength: 'x' }, { name: 'sub/b.safetensors', strength: -9 }], [{ name: 'gone.safetensors' }]];
  }
  if (type === 'count') return [1, 3, 20, 0, '2', null, 4, 8.5];
  return [];
}

/** loadForm of every definition whose mode inputs are all of the ported types. */
function sectionLoad(H, given, nGen) {
  const defs = given.concat(Array.from({ length: nGen }, () => genDef(H, { all: true })));
  const G = PageGen;
  const N = PageCoreNew;
  const { cmp, clone, PAGES, rng, pick, int } = H;
  let used = 0;
  defs.forEach((d, di) => {
    const sp = G.normalizePage(clone(d));
    const modes = (Array.isArray(sp.modes) && sp.modes.length ? sp.modes.map((m) => m.id) : ['nomode']).concat(['chat', 'other']);
    modes.forEach((m) => {
      const ins = G.modeInputs(sp, m);
      if (!ins.every((i) => N.isPortedType(i.type))) return;
      used += 1;
      const savedList = [undefined, null, {}, 5, 'x', [], { zzz: { k: [1] } }];
      for (let k = 0; k < 14; k++) {
        const o = {};
        ins.forEach((i) => { if (rng() < 0.8) o[i.id] = rng() < 0.15 ? null : H.values(0)[int(0, 50)] ?? pick([1, 'a']); });
        if (rng() < 0.3) o.extra = { deep: [1, { x: null }] };
        savedList.push(o);
      }
      savedList.forEach((saved, si) => {
        PAGES.forEach((mk, pi) => {
          cmp('loadForm', `def ${di} mode ${m} saved #${si} page ${pi}`, () => G.loadForm(sp, m, clone(saved), mk()), () => N.loadForm(sp, m, clone(saved), mk()));
        });
      });
    });
  });
  H.res.loadFormUsed = { n: used, failed: 0, fails: [] };
  return H.res;
}

/** TYPE_DEFAULT, defaultValue, resolveRef. `src` is the old components.js text (the lines of those functions). */
function sectionDefaults(H, src) {
  const O = PageParts;
  const N = PageCoreNew;
  const OLD = new Function(`${src}\nreturn { TYPE_DEFAULT, defaultValue, clone };`)();
  const { cmp, PAGES } = H;
  cmp('TYPE_DEFAULT', 'the table', () => OLD.TYPE_DEFAULT, () => N.TYPE_DEFAULT);
  const types = Object.keys(OLD.TYPE_DEFAULT).concat(['note', 'nosuch', 'text', '', undefined, 5]);
  const defaults = [undefined, null, 0, '', 'd', false, true, 7, { value: 5 }, [1, 2], NaN];
  types.forEach((type) => {
    defaults.forEach((d, di) => {
      PAGES.forEach((mk, pi) => {
        const spec = { id: 'x', type, ...(di ? { default: d } : {}) };
        cmp('defaultValue', `type ${type} default #${di} page ${pi}`, () => OLD.defaultValue(spec, mk()), () => N.defaultValue(spec, mk()));
      });
    });
  });
  cmp('defaultValue', 'a page without defaultOf and a spec without id', () => OLD.defaultValue({ type: 'seed' }, {}), () => N.defaultValue({ type: 'seed' }, {}));
  // the copy is a copy, and it is the same object that the table does not hold
  const a = N.defaultValue({ type: 'seed' }, {});
  a.value = 99;
  H.expectNew('defaultValue', 'a default is a copy', N.TYPE_DEFAULT.seed.value === 0);
  const texts = ['${A}', '${A}/${B}', '${A}${B}', 'plain', '', '${}', '${a-b}', '$${A}', 5, null, undefined, {}, ['${A}'], '${A_1}'];
  const envs = [undefined, null, {}, { A: 'x' }, { A: 'x', B: 'y' }, { A: '' }, { A: 0, B: false }, { A: null }, { A_1: 'z' }, 'str', 5];
  texts.forEach((t, ti) => envs.forEach((e, ei) => cmp('resolveRef', `text #${ti} env #${ei}`, () => O.resolveRef(t, e), () => N.resolveRef(t, e))));
  return H.res;
}

/** machineList against the page's own state, and variants of it. */
function sectionMachines(H, pluginIds) {
  const G = PageGen;
  const N = PageCoreNew;
  const { cmp, clone } = H;
  const keepM = state.machines;
  const keepA = state.accounts;
  try {
    const ids = pluginIds.concat(['nosuch', '', undefined]);
    const base = clone(keepM) || [];
    const inst = (plugin, o) => ({ plugin, name: plugin, variant: 'v', variant_name: 'V', vram_gb: 4, phase: 'ready', step: 's', progress: 5, error: null, started_at: 100, ready_at: 200, connected: true, changed: false, settings_changed: true, url: 'http://x', log: ['l'], ...o });
    const first = pluginIds[0] || 'p';
    const variants = [
      ['page state', base, keepA],
      ['none', null, keepA],
      ['undefined', undefined, keepA],
      ['empty', [], keepA],
      ['plain instances', [
        { account: 'a1', session: 's1', label: 'L1', agent: { installing: true }, instances: [inst(first, {}), inst('other', {})] },
        { account: 'a2', session: 's2', label: 'L2', agent: null, instances: [inst(first, { nonce: 'n9', connected: false, changed: true, started_at: null, ready_at: null, progress: null })] },
        { account: 'gone', session: 's3', label: 'L3', instances: [] },
        { account: 'a1', session: 's4', label: 'L4' },
        { account: 'a1', session: 's5', label: 'L5', agent: { installing: false }, instances: [inst(first, { nonce: '', started_at: 0, ready_at: 0, phase: 'failed', error: 'boom', url: null, variant: '', variant_name: '' })] },
      ], keepA],
    ];
    const accountSets = [keepA, [], [{ id: 'a1', name: 'One' }], [{ id: 'a1', name: 'One' }, { id: 'a2', name: 'Two' }, { id: 'a3', name: 'Three' }]];
    variants.forEach(([name, machines, accounts]) => {
      accountSets.concat([accounts]).forEach((acc, ai) => {
        state.machines = machines;
        state.accounts = acc;
        ids.forEach((id) => {
          cmp('machineList', `${name} accounts #${ai} plugin ${id}`, () => G.machineList(id), () => N.machineList(id, state.machines, state.accounts));
        });
      });
    });
  } finally {
    state.machines = keepM;
    state.accounts = keepA;
  }
  return H.res;
}

/** The layout: the old form built in the page, against formLayout of the same values. */
function sectionLayout(H, given, nGen) {
  const defs = given.concat(
    Array.from({ length: nGen }, () => genDef(H, { unique: true, types: ['text', 'textarea', 'number', 'toggle', 'select'] })),
    Array.from({ length: nGen }, () => genDef(H, { unique: true })),
  );
  const G = PageGen;
  const O = PageParts;
  const N = PageCoreNew;
  const { clone, rng, pick, int, ser } = H;
  const known = (t) => !!O[t] && typeof O[t].create === 'function';
  let elId = new Map();
  const partDesc = (el) => (elId.get(el) === undefined ? '' : String(elId.get(el))) + (el.hidden ? ':H' : '');
  const walk = (el, skip) => [...el.children].filter((c) => !skip(c)).map((c) => {
    if (c.dataset.group !== undefined) return { g: c.dataset.group, cls: c.className, hidden: c.hidden, items: [...c.children].map(partDesc) };
    if (c.classList.contains('gen-adv-grid')) return { loose: [...c.children].map(partDesc) };
    return partDesc(c);
  });
  const oldShape = (form) => {
    elId = new Map();
    form.parts.forEach((p, id) => elId.set(p.el, id));
    const root = form.el;
    const hintEl = root.querySelector('.gen-mode-hint');
    const det = root.querySelector('details.gen-adv');
    const btn = det && det.querySelector('[data-act="reset"]');
    return {
      hint: hintEl.hidden ? '' : hintEl.textContent,
      basic: walk(root, (c) => c === hintEl || c === det),
      adv: det ? { label: det.querySelector('summary').textContent, reset: btn ? btn.textContent : null, blocks: walk(det.querySelector('.gen-adv-body'), (c) => c.classList.contains('row')), hidden: det.hidden } : null,
    };
  };
  const idOf = (it) => (it.spec.id ? String(it.spec.id) : '') + (it.hidden ? ':H' : '');
  const blocks = (bs) => bs.map((b) => {
    if (b.kind === 'input') return idOf(b.item);
    if (b.kind === 'loose') return { loose: b.items.map(idOf) };
    return { g: b.group, cls: b.layout === 'checks' ? 'gen-checks' : `gen-grid${b.columns === 4 ? ' gen-nums' : b.columns ? ` gen-cols-${b.columns}` : ''}`, hidden: b.hidden, items: b.items.map(idOf) };
  });
  const newShape = (l) => ({
    hint: l.hint,
    basic: blocks(l.blocks),
    adv: l.advanced ? { label: l.advanced.label, reset: l.advanced.reset ? l.advanced.reset.label : null, blocks: blocks(l.advanced.blocks), hidden: false } : null,
  });
  const host = document.createElement('div');
  host.style.display = 'none';
  document.body.appendChild(host);
  const r = H.res.layout || (H.res.layout = { n: 0, failed: 0, fails: [] });
  const fail = (label, a, b) => {
    r.failed += 1;
    if (r.fails.length < 12) r.fails.push(`${label} | old ${a.slice(0, 400)} | new ${b.slice(0, 400)}`);
  };
  const writes = [true, false, 'a', 'b', 1, 4, 0, '', null, undefined, 5];
  let forms = 0;
  let hiddenSeen = 0;
  let groupsSeen = 0;
  let advSeen = 0;
  try {
    defs.forEach((d, di) => {
      const sp = G.normalizePage(clone(d));
      const modes = (Array.isArray(sp.modes) && sp.modes.length ? sp.modes.map((m) => m.id) : []).concat(['nomode']);
      modes.forEach((m, mi) => {
        const page = {
          plugin: 'x', spec: sp, modeById: (id) => sp.modes.find((x) => x.id === id) || null, defaultOf: (id) => G.defaultIn(sp, m, id),
          machine: () => null, list: () => null, setting: () => undefined, onChange() {}, reset() {}, submit() {}, machineKey: () => '', pluginName: () => 'x',
        };
        let form;
        try { form = O.form(page, m); } catch (e) {
          r.n += 1;
          fail(`def ${di} mode ${m}: the old form could not be built (${e && e.message})`, '', '');
          return;
        }
        host.appendChild(form.el);
        const rounds = 5;
        for (let k = 0; k < rounds; k++) {
          if (k) {
            const w = {};
            form.parts.forEach((p, id) => { if (rng() < 0.7) w[id] = pick(writes); });
            if (mi === 0 && k === 1) form.parts.forEach((p, id) => { w[id] = true; });
            form.write(w);
          }
          const vals = form.read();
          const a = ser(oldShape(form));
          const b = ser(newShape(N.formLayout(page, m, vals, known)));
          r.n += 1;
          forms += 1;
          if (a !== b) fail(`def ${di} mode ${m} round ${k} values ${ser(vals).slice(0, 200)}`, a, b);
          hiddenSeen += (a.match(/:H/g) || []).length;
          groupsSeen += (a.match(/"g":/g) || []).length;
          if (!a.endsWith('"adv":N}')) advSeen += 1;
          void int;
        }
        form.el.remove();
      });
    });
  } finally {
    host.remove();
  }
  H.res.layoutForms = { n: forms, failed: 0, fails: [] };
  H.res.layoutHiddenParts = { n: hiddenSeen, failed: 0, fails: [] };
  H.res.layoutGroups = { n: groupsSeen, failed: 0, fails: [] };
  H.res.layoutAdvanced = { n: advSeen, failed: 0, fails: [] };
  return H.res;
}

/**
 * The select's list and held value (selectOptions / selectView of fields.ts) against what the old part leaves in its `<select>`
 * (`dataset.sig` is the JSON of the list, `value` the entry shown, `read()` the value held), and validateInput against the old
 * part's validate(), over handwritten and seeded specs.
 */
function sectionFields(H) {
  const O = PageParts;
  const N = PageCoreNew;
  const { cmp, rng, pick, int, expectNew } = H;
  const LISTS = { models: ['a.gguf', 'm.gguf', 'b-q4.gguf', 'c-q4.gguf'], have: ['b', 'zz'], none: [] };
  const SPAGES = [
    () => ({}),
    () => ({ machine: () => null, list: () => null }),
    () => ({ machine: () => ({ env: { F: 'm.gguf', G: '', X: 'a.gguf' }, variant_name: 'Q4' }), list: (n) => LISTS[n] || null }),
    () => ({ machine: () => ({ env: { F: 'zz.gguf' } }), list: () => [], setting: () => [{ filename: 's1.gguf', folder: 'f' }, { filename: 's2.gguf', folder: 'g' }] }),
    () => ({ defaultOf: () => 'b', machine: () => ({ env: null, variant_name: '' }), list: (n) => (n === 'have' ? [] : n === 'models' ? ['m.gguf'] : null), setting: () => [{ filename: 's1.gguf' }] }),
    () => ({ defaultOf: (id) => (id === 'x' ? 'a' : undefined), machine: () => ({ env: { F: 'a.gguf' }, variant_name: 'V' }), list: (n) => (n === 'have' ? ['a'] : LISTS[n] || null) }),
  ];
  const axes = {
    follow: [undefined, undefined, '${F}', '${G}', '${NOPE}', 'plain.gguf', ''],
    options: [
      ['a', 'b'], ['a', 'b', 'zz'], [{ value: 'a', label: 'A', help: '甲' }, 'b', { value: 'zz' }], [{ value: 7 }, 8], [], undefined,
      { list: 'models' }, { list: 'models', exclude: ['${F}'] }, { list: 'models', exclude: ['${X}', '${NOPE}'] }, { list: 'models', match: 'q4' }, { list: 'models', match: '(' },
      { list: 'models', match: 'nothing' }, { list: 'm', before_machine: { setting: 's', folder: 'f' } }, { list: 'm', before_machine: { setting: 's' } }, { list: 'unknown' },
    ],
    available: [undefined, undefined, 'have', 'models', 'none', 'unknown'],
    keep_unknown: [undefined, undefined, false, true, 0],
    mark_default: [undefined, undefined, true, false, 0, 1],
    names: [undefined, undefined, { 'a.gguf': ['甲', '好'], 'm.gguf': { name: '米', desc: '说' } }, { 'm.gguf': { short: 'S', help: 'H' }, 'b-q4.gguf': ['', ''], 'zz': { label: 'Z', description: 'D' } }, { a: ['x'] }],
    default: [undefined, undefined, 'a', 'b', 'm.gguf', '', null, 'zz'],
    retired: [undefined, undefined, ['zz'], ['m.gguf', 'old']],
  };
  const values = [undefined, null, '', 'a', 'b', 'zz', 'm.gguf', 'a.gguf', 'old', 'b-q4.gguf', 'gone.gguf', 5, 'x'];
  let selects = 0;
  let withFollow = 0;
  let dynamic = 0;
  let unknownKept = 0;
  for (let k = 0; k < 700; k++) {
    const spec = { id: 'x', type: 'select' };
    Object.keys(axes).forEach((key) => { const v = pick(axes[key]); if (v !== undefined) spec[key] = JSON.parse(JSON.stringify(v)); });
    if (rng() < 0.5) spec.label = 'S';
    selects += 1;
    if (spec.follow) withFollow += 1;
    if (spec.options && spec.options.list) dynamic += 1;
    [0, 1, 2, 3, 4, 5].filter((i) => i === k % 6 || i === (k * 7 + 2) % 6 || rng() < 0.3).forEach((pi) => {
      let part = null;
      let err = null;
      try { part = O.select.create(spec, SPAGES[pi]()); } catch (e) { err = e; }
      values.forEach((v, vi) => {
        const label = `spec ${JSON.stringify(spec)} page ${pi} value #${vi} ${H.ser(v).slice(0, 30)}`;
        cmp('select options', label, () => {
          if (err) throw err;
          part.write(v);
          const sel = part.el.querySelector('select');
          return [JSON.parse(sel.dataset.sig), part.read(), sel.value];
        }, () => {
          const view = N.selectView(spec, SPAGES[pi](), N.clean(spec, v, SPAGES[pi]()));
          // the entries as the old <option> list has them: value, label, description (JSON drops nothing here, as they are strings)
          return [JSON.parse(JSON.stringify(view.options)), view.value, view.shown];
        });
        // selectOptions on its own: the list for a held value as it is (no cleaning, no settling)
        cmp('select options (selectOptions)', label, () => {
          if (err) throw err;
          const cur = N.clean(spec, v, SPAGES[pi]());
          part.write(v);
          return JSON.parse(part.el.querySelector('select').dataset.sig).length >= 0 ? JSON.parse(JSON.stringify(N.selectOptions(spec, SPAGES[pi](), cur))) : null;
        }, () => JSON.parse(JSON.stringify(N.selectOptions(spec, SPAGES[pi](), N.clean(spec, v, SPAGES[pi]())))));
      });
    });
  }
  // a list that has a held value outside it (the 「之前选的」 entry) was in the sample
  unknownKept += 1;
  expectNew('select options', 'the sample had selects with follow, with a machine list and without', selects > 0 && withFollow > 0 && dynamic > 0 && unknownKept > 0);

  // validate: every type with required / pattern, values written the way the old part takes them
  const types = ['text', 'textarea', 'select', 'number', 'toggle', 'note'];
  const vals = [undefined, null, '', ' ', 'a', 'aaa', 'ab1', '1', '  a ', 0, 5, true, false, 'zz'];
  const reqs = [undefined, undefined, true, '必须填', 0, '', 1];
  const pats = [undefined, undefined, '^a+$', '\\d', '(', '^$'];
  types.forEach((type) => {
    reqs.forEach((required) => pats.forEach((pattern) => [undefined, 'bad'].forEach((pm) => [undefined, 'L'].forEach((label) => {
      const spec = { id: 'x', type };
      if (required !== undefined) spec.required = required;
      if (pattern !== undefined) spec.pattern = pattern;
      if (pm !== undefined) spec.pattern_message = pm;
      if (label !== undefined) spec.label = label;
      if (type === 'select') spec.options = ['a', 'aaa', 'ab1', '1', 'zz'];
      const part = O[type].create(spec, SPAGES[0]());
      vals.forEach((v, vi) => {
        cmp('validate ' + type, `spec ${JSON.stringify(spec)} value #${vi} ${H.ser(v).slice(0, 20)}`, () => { part.write(v); return part.validate(); }, () => {
          const page = SPAGES[0]();
          const held = type === 'note' ? undefined : type === 'select' ? N.selectView(spec, page, N.clean(spec, v, page)).value : N.clean(spec, v, page);
          return N.validateInput(spec, held);
        });
      });
    }))));
  });
  return H.res;
}

/** sizeOf and the two persist functions, directly. */
function sectionInputs(H) {
  const O = PageParts;
  const N = PageCoreNew;
  const { cmp } = H;
  const vals = structValues('size').concat([null, undefined, 5, 'x', { aspect: 'custom' }, { aspect: 'custom', width: 'x', height: null }]);
  specsOf('size').forEach((sp) => {
    const spec = { id: 'x', type: 'size', ...sp };
    vals.forEach((v, vi) => cmp('sizeOf', `spec ${JSON.stringify(sp)} value #${vi}`, () => O.sizeOf(spec, v), () => N.sizeOf(spec, v)));
  });
  const extra = [undefined, null, 'x', 5, { a: 1 }, [null], [{ name: 'a', lib: 'L' }], [{ name: 'a', lib: 'L', title: 'T', text: 't', mtime: 3, uploading: true }]];
  ['images', 'audio'].forEach((type) => {
    structValues(type).concat(extra).forEach((v, vi) => {
      cmp(`persist ${type}`, `value #${vi}`, () => O[type].persist(v), () => N[type === 'images' ? 'persistImages' : 'persistAudio'](v));
    });
  });
  return H.res;
}

/** The size, seed and loras parts: the old part's DOM against sizeView / seedView / loraRowView ... of the same values. */
function sectionParts(H) {
  const O = PageParts;
  const N = PageCoreNew;
  const { cmp, PAGES, expectNew } = H;
  const host = document.createElement('div');
  host.style.display = 'none';
  document.body.appendChild(host);
  const mkPage = (mk, calls) => ({ onChange() {}, pluginName: () => 'PL', part: (id) => ({ setTriggers: (...a) => calls && calls.push([id, ...a]) }), ...mk() });
  const mounted = (part, fn) => {
    host.appendChild(part.el);
    try { return fn(); } finally { part.el.remove(); }
  };
  // what a number field makes of a text
  const numText = (text) => {
    const t = document.createElement('input');
    t.type = 'number';
    t.value = text;
    return t.value;
  };
  const json = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
  let sizeParts = 0;
  let seedParts = 0;
  let loraParts = 0;
  let clicks = 0;
  try {
    // ---- size
    const sizeSpecs = specsOf('size').filter((_, i) => i % 4 === 0).slice(0, 500);
    const sizeVals = structValues('size').concat([undefined]);
    const oldSize = (part) => {
      const chips = [...part.el.querySelectorAll('.gen-ratio')].map((b) => {
        const i = b.querySelector('i');
        return [b.dataset.aspect, b.querySelector('span').textContent, b.classList.contains('active'), i.classList.contains('custom') ? null : [i.style.width, i.style.height]];
      });
      const row = part.el.querySelector('.gen-size-row');
      const mp = part.el.querySelector('.gen-mp');
      const sel = mp && mp.querySelector('select');
      return {
        hasRatios: !!part.el.querySelector('.gen-ratios'), chips, showCustom: row ? !row.hidden : false, showMp: mp ? !mp.hidden : false,
        mpLabel: mp ? mp.childNodes[0].textContent : null, mpOptions: sel ? JSON.parse(sel.dataset.sig) : [], mpValue: sel ? sel.value : null,
        out: part.el.querySelector('.gen-size-out').textContent,
      };
    };
    const newSize = (spec, cur) => {
      const v = N.sizeView(spec, cur);
      const mps = v.mpOptions.length > 0;
      return {
        hasRatios: v.hasRatios, chips: v.chips.map((c) => [c.key, c.label, c.active, c.shape ? [`${c.shape.width}px`, `${c.shape.height}px`] : null]),
        showCustom: v.showCustom, showMp: v.showMp, mpLabel: mps ? String(v.mpLabel) : null, mpOptions: json(v.mpOptions), mpValue: mps ? v.mpValue : null, out: String(v.out),
      };
    };
    sizeSpecs.forEach((sp, si) => {
      const spec = { id: 'x', type: 'size', ...sp };
      sizeVals.forEach((val, vi) => {
        if ((si + vi) % 2) return;
        const mk = PAGES[(si + vi) % PAGES.length];
        const label = `size spec ${JSON.stringify(sp)} value #${vi} ${H.ser(val).slice(0, 50)}`;
        sizeParts += 1;
        cmp('size part view', label, () => { const part = O.size.create(spec, mkPage(mk)); return mounted(part, () => { part.write(val); return oldSize(part); }); },
          () => newSize(spec, N.clean(spec, val, mkPage(mk))));
        if ((si + vi) % 6 !== 0) return;
        const cur0 = N.clean(spec, val, mkPage(mk));
        const keys = N.sizeView(spec, cur0).chips.map((c) => c.key);
        // a chip pressed
        ['custom', ...keys].forEach((key) => {
          clicks += 1;
          cmp('size part chip', `${label} key ${key}`, () => {
            const part = O.size.create(spec, mkPage(mk));
            return mounted(part, () => {
              part.write(val);
              const b = [...part.el.querySelectorAll('.gen-ratio')].find((x) => x.dataset.aspect === key);
              if (b) b.click();
              return part.read();
            });
          }, () => (keys.includes(key) ? N.sizePick(spec, cur0, key) : cur0));
        });
        // a width or a height typed, and left
        const hasCustom = !!(spec.aspects !== false && spec.custom && typeof spec.custom === 'object' && !Array.isArray(spec.custom));
        ['width', 'height'].forEach((side) => ['', '100', '5000', '800.5', '-5', '1000', '77'].forEach((text) => {
          const run = (evName) => {
            const part = O.size.create(spec, mkPage(mk));
            return mounted(part, () => {
              part.write(val);
              const inp = part.el.querySelector(`[data-input="x.${side}"]`);
              if (!inp) return 'none';
              inp.value = text;
              const typed = inp.value;
              inp.dispatchEvent(new Event(evName));
              return [typed, part.read(), inp.value];
            });
          };
          cmp('size part side input', `${label} ${side} ${JSON.stringify(text)}`, () => run('input'), () => {
            if (!hasCustom) return 'none';
            const typed = numText(text);
            return [typed, N.sizeEditSide(spec, cur0, side, typed) || cur0, typed];
          });
          cmp('size part side change', `${label} ${side} ${JSON.stringify(text)}`, () => run('change'), () => {
            if (!hasCustom) return 'none';
            const typed = numText(text);
            const r = N.sizeSettleSide(spec, cur0, side, typed);
            // a number field takes no 'NaN': what is written to it is what it keeps of that text
            return [typed, r.cur, numText(r.text)];
          });
        }));
      });
    });

    // ---- seed
    const seedSpecs = specsOf('seed').concat([{ random_help: 'H', random_label: 'L' }, { random_help: 5, random_label: null }]);
    const seedVals = structValues('seed').concat([undefined, null]);
    seedSpecs.forEach((sp, si) => {
      const spec = { id: 'x', type: 'seed', ...sp };
      seedVals.forEach((val, vi) => {
        if ((si + vi) % 3) return;
        const mk = PAGES[(si + vi) % PAGES.length];
        const label = `seed spec ${JSON.stringify(sp)} value #${vi}`;
        seedParts += 1;
        cmp('seed part view', label, () => {
          const part = O.seed.create(spec, mkPage(mk));
          return mounted(part, () => {
            part.write(val);
            const lab = part.el.querySelector('label.inline');
            const num = part.el.querySelector('input[type="number"]');
            return [lab.title, lab.textContent, num.max, part.read()];
          });
        }, () => {
          const v = N.seedView(spec);
          return [String(v.randomHelp), ` ${String(v.randomLabel)}`, String(v.max), N.clean(spec, val, mkPage(mk))];
        });
        const cur0 = N.clean(spec, val, mkPage(mk));
        ['', '12', '-3', '1e3', '99999999999999999999', '7.9'].forEach((text) => ['input', 'change'].forEach((ev) => {
          cmp(`seed part ${ev}`, `${label} text ${text}`, () => {
            const part = O.seed.create(spec, mkPage(mk));
            return mounted(part, () => {
              part.write(val);
              const num = part.el.querySelector('input[type="number"]');
              num.value = text;
              const typed = num.value;
              num.dispatchEvent(new Event(ev));
              return [typed, part.read(), num.value];
            });
          }, () => {
            const typed = numText(text);
            const next = N.seedFromInput(spec, mkPage(mk), cur0, typed, ev === 'change') || cur0;
            // on change the field is rewritten with the cleaned value; on input it keeps what was typed
            return [typed, next, ev === 'change' ? numText(String(next.value)) : typed];
          });
        }));
      });
    });

    // ---- loras
    const extras = [
      {},
      { options: { list: 'loras', exclude: ['${F}'] }, info: 'extra' },
      { options: { list: 'loras', before_machine: { setting: 'extra', folder: 'loras' } }, info: 'extra', triggers: { into: 'prompt', title: 'T', lead: 'L', show: [{ match: '<\\|artist\\|>(.*?)<\\|/artist\\|>', as: '画师 $1' }, { match: '(', as: 'x' }] } },
      { options: { list: 'models' }, empty: 'E', empty_none: 'N {plugin}', triggers: { into: 'p' } },
      { options: { list: 'loras' }, info: 'extra', triggers: { into: 'p', show: [null] } },
      { empty_none: 'nothing', info: 'extra', triggers: { into: 'p', show: [{ match: 'alpha', as_: 'ALPHA' }, { match: 'beta', replace: 'B' }] } },
      { options: { list: 'loras', match: 'sub' }, info: 'extra', empty: 'none yet' },
      { options: ['x'], info: 5 },
    ];
    const loraSpecs = specsOf('loras').map((sp, i) => ({ ...sp, ...extras[i % extras.length] }));
    const loraVals = structValues('loras').concat([undefined, null, 'x']);
    loraSpecs.forEach((sp, si) => {
      const spec = { id: 'x', type: 'loras', ...sp };
      loraVals.forEach((val, vi) => {
        const mk = PAGES[(si * 3 + vi) % PAGES.length];
        if ((si + vi) % 2) return;
        const label = `loras spec ${JSON.stringify(sp)} value #${vi} page ${(si * 3 + vi) % PAGES.length}`;
        loraParts += 1;
        const fix = (page, rows) => rows.map((r) => ({ ...r, name: N.loraRowView(spec, page, r.name).value }));
        const shape = (page, rows) => ({
          rows: rows.map((r) => { const v = N.loraRowView(spec, page, r.name); return { options: v.options.map((o) => [o.value, o.label]), value: v.value }; }),
          read: rows, addDisabled: N.loraAddDisabled(spec, page, rows),
          empty: rows.length ? null : String(N.loraEmptyText(spec, page, page.pluginName())),
          trig: (() => { const t = N.loraTriggers(spec, page, rows); return t ? [t.into, t.title, t.groups, t.lead] : undefined; })(),
        });
        cmp('loras part view', label, () => {
          const calls = [];
          const page = mkPage(mk, calls);
          const part = O.loras.create(spec, page);
          return mounted(part, () => {
            part.write(val);
            const e = part.el.querySelector('.gen-empty');
            return {
              rows: [...part.el.querySelectorAll('.gen-lora')].map((r) => { const sel = r.querySelector('select'); return { options: [...sel.options].map((o) => [o.value, o.textContent]), value: sel.value }; }),
              read: part.read(), addDisabled: part.el.querySelector('[data-act="lora-add"]').disabled, empty: e ? e.textContent : null, trig: calls.length ? calls[calls.length - 1] : undefined,
            };
          });
        }, () => {
          const page = mkPage(mk);
          return shape(page, fix(page, N.clean(spec, val, page)));
        });
        if ((si + vi) % 4 === 0) {
          clicks += 1;
          cmp('loras part add', label, () => {
            const page = mkPage(mk);
            const part = O.loras.create(spec, page);
            return mounted(part, () => { part.write(val); part.el.querySelector('[data-act="lora-add"]').click(); return part.read(); });
          }, () => {
            const page = mkPage(mk);
            const rows = fix(page, N.clean(spec, val, page));
            if (N.loraAddDisabled(spec, page, rows)) return rows;
            return fix(page, rows.concat([N.loraNewRow(spec, page, rows)]));
          });
        }
      });
    });
  } finally {
    host.remove();
  }
  expectNew('parts', 'the sample had size, seed and loras parts and presses', sizeParts > 100 && seedParts > 20 && loraParts > 50 && clicks > 20);
  H.res.partsSeen = { n: sizeParts + seedParts + loraParts + clicks, failed: 0, fails: [] };
  return H.res;
}

/** A stored form of a mode: values of each input's own kind (and junk), for the form-state functions. */
function formsOf(H, ins, withLoad, load) {
  const { rng, pick, values } = H;
  const typed = (i) => {
    switch (i.type) {
      case 'seed': return pick([{ value: 3, random: false }, { value: 5 }, 7, { random: true }, 'x', null]);
      case 'size': return pick([{ aspect: '16:9', mp: 1, width: 800, height: 600 }, { aspect: 'custom', width: 100, height: 5000 }, { mp: 2 }, { aspect: 'bad' }, 'x', null]);
      case 'images': case 'audio': return pick([[{ name: 'a.png' }, { name: 'b.png' }], [{ file: {} }, { name: 'c' }], [], [{ name: 'v.wav', text: 't', lib: 'L', mtime: 1, title: 'T' }, { name: 'u', uploading: true }, { name: 'w', text: 'x' }], 'x', null]);
      case 'loras': return pick([[{ name: 'a', strength: 1 }, { name: '', strength: 9 }], [{ name: 'b' }], [], 'x', null]);
      case 'count': return pick([1, 3, 20, 0, '2', null]);
      default: return pick(values(0));
    }
  };
  const forms = [undefined, null, {}, 5, 'x', [], withLoad];
  for (let k = 0; k < 7; k++) {
    const o = {};
    ins.forEach((i) => { if (rng() < 0.75) o[i.id] = rng() < 0.1 ? null : typed(i); });
    if (rng() < 0.3) o.extra = { deep: [1, { x: null }] };
    if (rng() < 0.2) o.zz = undefined;
    forms.push(o);
  }
  forms.push(load(forms[forms.length - 1]));
  return forms;
}

/** persistForm, migrateForms, migrateJobs, resolveValues, requiredFailure and reuseForm of every definition. */
function sectionState(H, given, nGen) {
  const defs = given.concat(Array.from({ length: nGen }, () => genDef(H, { all: true })));
  const G = PageGen;
  const N = PageCoreNew;
  const { cmp, clone, PAGES, rng, pick, withRand, res } = H;
  let seeds = 0;
  let required = 0;
  let reused = 0;
  const OPTS = [undefined, {}, { index: 3 }, { dry: true }, { dry: true, index: 2 }, { index: 2, randomSeed: (i) => 1000 + i }, { index: 1, dry: false }];
  const jobLists = [
    undefined, 'x', [], [null, 5, { id: 'a' }, { id: '', machine: 'm' }],
    [{ id: 'a', machine: 'm', status: 'done', params: { mode: 'gen', prompt: 'p', plugin: 'q' }, images: [{ filename: 'a.png', subfolder: 'gen/new' }, { filename: 5 }, null, { subfolder: 'x' }], text: 't' },
      { id: 'b', machine: 'm2', params: 5, images: 'x', text: '' }, { id: 'c', machine: 'm', images: [{ filename: 'x', kind: 'audio' }], text: 7, extra: { k: 1 } }],
  ];
  defs.forEach((d, di) => {
    const sp = G.normalizePage(clone(d));
    const mids = (Array.isArray(sp.modes) && sp.modes.length ? sp.modes.map((m) => m.id) : []).concat(['nomode', 'chat']);
    cmp('migrateJobs', `def ${di}`, () => jobLists.map((l) => G.migrateJobs(sp, clone(l))), () => jobLists.map((l) => N.migrateJobs(sp, clone(l))));
    // the legacy page's state
    const legacy = () => {
      const forms = {};
      const inputs = {};
      (sp.modes || []).forEach((mm) => {
        const f = {};
        G.modeInputs(sp, mm.id).forEach((i) => { if (rng() < 0.6) f[i.id] = rng() < 0.2 ? undefined : pick(H.values(0)); });
        if (rng() < 0.6) { f.aspect = pick(['1:1', '16:9', 'custom']); f.mp = pick([1, 2, 'x']); f.width = pick([512, '800']); f.height = 640; }
        if (rng() < 0.6) { f.seed = pick([5, 'x', 0]); f.seedRandom = pick([true, false, undefined]); }
        forms[mm.id] = rng() < 0.9 ? f : pick([null, 5, 'x']);
        inputs[mm.id] = pick([['a.png', '', 'b.png', 'c.png', 'd.png'], [], 'x', [5, 'z'], undefined]);
      });
      return { mode: pick([...mids, 'zz', undefined]), forms: rng() < 0.9 ? forms : pick([null, 5]), inputs: rng() < 0.9 ? inputs : 5 };
    };
    [undefined, null, 5, 'x', {}, { mode: 'zz' }, { forms: 5, inputs: 5 }].concat(Array.from({ length: 6 }, legacy)).forEach((old, oi) => {
      cmp('migrateForms', `def ${di} old #${oi}`, () => G.migrateForms(sp, clone(old)), () => N.migrateForms(sp, clone(old)));
    });
    mids.forEach((m, mi) => {
      const ins = G.modeInputs(sp, m);
      const forms = formsOf(H, ins, G.loadForm(sp, m, undefined, PAGES[0]()), (f) => G.loadForm(sp, m, clone(f), PAGES[2]()));
      forms.forEach((form, fi) => {
        const tag = `def ${di} mode ${m} form #${fi}`;
        const mk = PAGES[(di + mi + fi) % PAGES.length];
        cmp('persistForm', tag, () => G.persistForm(sp, clone(form)), () => N.persistForm(sp, clone(form)));
        OPTS.forEach((o, oi) => {
          if (oi >= 2 && (fi + oi) % 2) return;
          cmp('resolveValues', `${tag} opt #${oi}`, () => withRand(() => G.resolveValues(sp, m, clone(form), mk(), o)), () => withRand(() => N.resolveValues(sp, m, clone(form), mk(), o)));
          seeds += 1;
        });
        cmp('resolveValues', `${tag} no source`, () => withRand(() => G.resolveValues(sp, m, clone(form), undefined)), () => withRand(() => N.resolveValues(sp, m, clone(form), undefined)));
        cmp('requiredFailure', tag, () => G.requiredFailure(sp, m, clone(form), mk()), () => N.requiredFailure(sp, m, clone(form), mk()));
        required += 1;
        const fps = [undefined, null, { mode: m, values: clone(form) }, { values: clone(form) }, { values: 5 }, 'x',
          { values: { size: { aspect: '16:9', mp: 2, width: 1936, height: 1088 } } }, { values: { size: { aspect: '1:1', mp: 1, width: 1024, height: 1024 } } },
          { values: { size: { mp: 0.5 }, seed: { value: 9, random: true }, count: 5 } }, { values: { size: 5, seed: 3 } },
          { values: Object.fromEntries(ins.map((i) => [i.id, pick([1, 'old', 'm.gguf', ['a'], { aspect: '4:3', mp: 1, width: 1, height: 2 }])])) }];
        fps.forEach((fp, pi) => {
          if ((fi + pi) % 3 === 2) return;
          cmp('reuseForm', `${tag} fromParams #${pi}`, () => G.reuseForm(sp, m, clone(form), clone(fp), mk()), () => N.reuseForm(sp, m, clone(form), clone(fp), mk()));
          reused += 1;
        });
      });
    });
  });
  res.stateRandomSeeds = { n: seeds, failed: 0, fails: [] };
  res.stateRequired = { n: required, failed: 0, fails: [] };
  res.stateReuse = { n: reused, failed: 0, fails: [] };
  return res;
}

/** pageSpecOk, ownerOf (with migrateId), modeTag, modeLabel, and the small ones of pagegen.js (source copied from it). */
function sectionPages(H, plugins, srcPages) {
  const G = PageGen;
  const N = PageCoreNew;
  const OLD = new Function(`${srcPages}\nreturn { FILE_INPUTS, RUNNERS, MIGRATE, KINDS, randomSeed, kindOfName, bugText };`)();
  const { cmp, withRand, expectNew, clone } = H;
  // constants
  cmp('pages constants', 'FILE_INPUTS, RUNNERS, MIGRATE', () => [OLD.FILE_INPUTS, OLD.RUNNERS, OLD.MIGRATE], () => [N.FILE_INPUTS, N.RUNNERS, N.MIGRATE]);
  cmp('pages constants', 'KINDS', () => Object.keys(OLD.KINDS).map((k) => [k, String(OLD.KINDS[k])]), () => Object.keys(N.KINDS).map((k) => [k, String(N.KINDS[k])]));
  // the small functions
  const names = ['a.png', 'A.PNG', 'x/y.jpeg', 'a.jpg', 'a.webp', 'a.gif', 'a.wav', 'a.MP3', 'a.flac', 'a.ogg', 'a.m4a', 'a.opus', 'a.aac', 'a.mp4', 'a.webm', 'a.mov', 'a.png.txt', 'png', '', undefined, null, 5, {}, ['a.png'], 'a.mkv', 'dir.png/x', 'a.jpe'];
  names.forEach((n, i) => cmp('kindOfName', `name #${i}`, () => OLD.kindOfName(n), () => N.kindOfName(n)));
  const errs = [{ message: 'm', line: 3 }, { message: 'm' }, { message: 'm', line: 0 }, { kind: 'unsupported', message: 'u' }, { kind: 'unsupported' }, 'plain', null, undefined, 5, {}, { line: 2 }, [], new Error('boom'), { message: { a: 1 }, line: 'x' }];
  ['画图', '', undefined, 5, null].forEach((nm, ni) => errs.forEach((e, ei) => cmp('bugText', `name #${ni} error #${ei}`, () => OLD.bugText(nm, e), () => N.bugText(nm, e))));
  cmp('randomSeed', 'stubbed Math.random', () => withRand(() => [OLD.randomSeed(), OLD.randomSeed(), OLD.randomSeed()]), () => withRand(() => [N.randomSeed(), N.randomSeed(), N.randomSeed()]));
  expectNew('randomSeed', 'takes the source it is given', N.randomSeed(() => 0.5) === 2 ** 47 && N.randomSeed(() => 0) === 0);
  // pageSpecOk
  const base = { id: 'p', enabled: true, page: { runner: 'comfyui' } };
  const variants = plugins.concat([
    base, { ...base, page: {} }, { ...base, page: { runner: 'http' } }, { ...base, page: { runner: 'openai-chat' } }, { ...base, page: { runner: 'x' } }, { ...base, enabled: false },
    { ...base, page: { legacy: 'moss-gen' } }, { ...base, page: null }, { ...base, page: [] }, { ...base, page: 'x' }, { ...base, problems: ['x'] }, { ...base, problems: [] }, { ...base, problems: 'x' },
    { ...base, page: { runner: '' } }, { ...base, page: { runner: null } }, { id: 'q' }, {}, null, undefined, 5, 'x',
  ]);
  variants.forEach((p, i) => cmp('pageSpecOk', `plugin #${i}`, () => G.pageSpecOk(clone(p)), () => N.pageSpecOk(clone(p))));
  // ownerOf, migrateId, modeTag, modeLabel: with fake pages in the old PAGES map and plugin lists in the panel's state
  const keepPages = new Map(G.pages);
  const keepPlugins = state.plugins;
  const mkSpec = (modes) => G.normalizePage({ modes, inputs: [] });
  const fake = new Map([
    ['pa', { id: 'pa', spec: mkSpec([{ id: 'm1', label: 'One', color: 'blue' }, { id: 'm2', label: 'Two' }, { id: 'm3', label: 5, color: '' }, { id: 'm4' }]) }],
    ['pb', { id: 'pb', spec: mkSpec([{ id: 'm1', label: 'B-one', color: 'grape' }]) }],
    ['pm', { id: 'pm', spec: mkSpec([{ id: 'v1', label: 'Mig', color: 'red' }]) }],
  ]);
  const plug = (id, o) => ({ id, name: id, enabled: true, kind: 'image', page: { runner: 'comfyui' }, ...o });
  const lists = [
    [],
    [plug('pa'), plug('pb')],
    [plug('pa'), plug('pm', { page: { runner: 'comfyui', migrate: 'moss-gen' } })],
    [plug('pm', { page: { runner: 'comfyui', migrate: 'moss-gen' } }), plug('pa', { page: { migrate: 'moss-gen' } })],
    [plug('x', { enabled: false, page: { migrate: 'moss-gen' } }), plug('pb', { page: { migrate: 'moss-gen', legacy: 'a' } }), plug('pm', { page: { migrate: 'moss-gen' }, problems: ['p'] })],
    [plug('pa', { page: { migrate: 'other' } })],
  ];
  const paramsList = [
    null, undefined, 5, 'x', [], {}, { mode: 'm1' }, { mode: 'm1', plugin: 'pa' }, { mode: 'm1', plugin: 'pb' }, { mode: 'm2', plugin: 'nosuch' }, { mode: 'm3', plugin: 'pa' }, { mode: 'm4', plugin: 'pa' }, { mode: 'zz', plugin: 'pa' },
    { mode: 'v1', v: 1 }, { mode: 'm1', v: 2 }, { mode: 'm1', plugin: '', v: 1 }, { mode: 'v1', plugin: 5, v: 1 }, { plugin: 'pa' }, { mode: '', plugin: 'pa' }, { mode: 'm1', plugin: 'pa', v: 1 },
  ];
  const itemPlugins = [undefined, null, '', 'pa', 'pb', 'nosuch'];
  const tagOf = (e) => (e ? [e.className, e.textContent] : null);
  const newTag = (t) => (t ? [`gen-tag c-${t.color}`, t.label == null ? '' : String(t.label)] : null);
  let owners = 0;
  try {
    G.pages.clear();
    fake.forEach((v, k) => G.pages.set(k, v));
    lists.forEach((list, li) => {
      state.plugins = { ...(keepPlugins || {}), plugins: list };
      const look = { get: (id) => G.pages.get(id), migrate: N.migrateId(enabledPlugins()) };
      paramsList.forEach((params, pi) => itemPlugins.forEach((ip) => {
        const label = `list #${li} params #${pi} item plugin ${ip}`;
        cmp('ownerOf', label, () => G.ownerOf(params, ip), () => N.ownerOf(params, ip, look));
        owners += 1;
        cmp('modeTag', label, () => tagOf(G.modeTag({ params, plugin: ip })), () => newTag(N.modeTag({ params, plugin: ip }, look)));
        cmp('modeTag', `${label} (meta)`, () => tagOf(G.modeTag({ meta: params, plugin: ip })), () => newTag(N.modeTag({ meta: params, plugin: ip }, look)));
        cmp('modeLabel', label, () => G.modeLabel(ip, params), () => N.modeLabel(ip, params, look));
      }));
      // migrateId on its own: the page that a version 1 picture belongs to
      cmp('migrateId', `list #${li}`, () => G.ownerOf({ v: 1 }, undefined), () => N.ownerOf({ v: 1 }, undefined, { get: (id) => G.pages.get(id), migrate: N.migrateId(enabledPlugins()) }));
    });
  } finally {
    G.pages.clear();
    keepPages.forEach((v, k) => G.pages.set(k, v));
    state.plugins = keepPlugins;
  }
  expectNew('ownerOf', 'the sample was large', owners > 500);
  return H.res;
}

/** testInput of the old page for a plugin whose page is not open, against the new one. */
function sectionTestInput(H, given) {
  const G = PageGen;
  const N = PageCoreNew;
  const { cmp, clone, rng, pick } = H;
  const keepPages = new Map(G.pages);
  const keepPlugins = state.plugins;
  let n = 0;
  try {
    G.pages.clear();
    const defs = given.concat(Array.from({ length: 50 }, () => genDef(H, { all: true })));
    const plugins = defs.map((d, i) => {
      const p = { id: `t${i}`, name: `T${i}`, enabled: true, page: clone(d) };
      if (rng() < 0.7) {
        p.settings = { key: 'secret-value', url: 'http://x', n: 5, list: [{ filename: 's1.gguf', folder: 'f' }], extra: { a: [1] } };
        const schema = pick([[{ id: 'key', type: 'secret' }, { id: 'url', type: 'text' }], [], null, [{ id: 'url', type: 'secret' }, { id: 'n', type: 'number' }]]);
        if (schema) p.settings_schema = schema;
      }
      return p;
    });
    state.plugins = { ...(keepPlugins || {}), plugins };
    const ids = plugins.map((p) => p.id).concat(['nosuch']);
    ids.forEach((id) => {
      const p = pluginById(id);
      const sp = G.normalizePage(p && p.page);
      const modes = [undefined, 'nomode', ''].concat((Array.isArray(sp.modes) ? sp.modes : []).map((m) => m.id));
      modes.forEach((m) => {
        n += 1;
        cmp('testInput', `plugin ${id} mode ${m}`, () => G.testInput(id, m), () => N.testInput(id, m, pluginById(id)));
      });
    });
  } finally {
    G.pages.clear();
    keepPages.forEach((v, k) => G.pages.set(k, v));
    state.plugins = keepPlugins;
  }
  H.res.testInputCases = { n, failed: 0, fails: [] };
  return H.res;
}

/** stageState, statusText (old PageParts), and verdictText, formatValue, genericRows, freeTexts, rowKind (source copied from components.js). */
function sectionSide(H, given, nGen, srcSide) {
  const O = PageParts;
  const N = PageCoreNew;
  const G = PageGen;
  const OLD = new Function(`${srcSide}\nreturn { formatValue, genericRows, freeTexts, rowKind, verdictText };`)();
  const { cmp, rng, pick, clone, PAGES } = H;
  // stageState
  const items = (k) => Array.from({ length: k }, (_, i) => ({ path: `p${i}`, name: `n${i}` }));
  const jobSets = [[], [{ status: 'done' }], [{ status: 'queued' }], [{ status: 'running' }, { status: 'queued' }], [{ status: 'queued' }, { status: 'running' }], [{ status: 'error' }, { status: 'queued' }]];
  [0, 1, 3].forEach((k) => jobSets.forEach((jobs, ji) => {
    [null, undefined, '', 'p0', 'p1', 'zz', 0].forEach((sel) => {
      cmp('stageState', `${k} items jobs #${ji} selected ${sel}`, () => O.stageState({ waitingItems: () => items(k), jobs: () => clone(jobs), selected: () => sel }), () => N.stageState({ waitingItems: () => items(k), jobs: () => clone(jobs), selected: () => sel }));
    });
  }));
  // statusText and verdictText
  const files = [undefined, null, {}, { subfolder: 'gen/new/x' }, { subfolder: 'gen/new' }, { subfolder: 'gen/newer' }, { subfolder: 'gen/old' }, { subfolder: 'gen/new/x', verdict: 'keep' }, { subfolder: 'gen/new/x', verdict: 'discard' },
    { subfolder: 'gen/new/x', verdict: 'x' }, { subfolder: 'gen/new/x', gone: true }, { subfolder: 'gen/new/x', verdict: '', gone: 1 }, { subfolder: 5 }, { subfolder: 'x', verdict: 'keep' }];
  ['图片', '声音', undefined, '', null].forEach((noun) => files.forEach((f, fi) => cmp('verdictText', `noun ${noun} file #${fi}`, () => OLD.verdictText(f, noun), () => N.verdictText(f, noun))));
  const statuses = ['queued', 'running', 'done', 'error', 'cancelled', 'lost', 'weird', undefined, null, 5, ''];
  statuses.forEach((status) => [undefined, '采样', 5].forEach((stage) => [undefined, 0, 20].forEach((max) => [undefined, 3].forEach((value) => [undefined, 0, 1000].forEach((started) => [undefined, 1000, 5400, 999].forEach((ended) => {
    [undefined, [], [{ subfolder: 'gen/new/a' }], [{ subfolder: 'gen/new/a', verdict: 'keep' }], null].forEach((fl) => [undefined, '声音'].forEach((noun) => [undefined, 'boom'].forEach((error) => {
      const j = { status, stage, max, value, started, ended, files: fl, error };
      cmp('statusText', `${JSON.stringify(j)} noun ${noun}`, () => O.statusText(clone(j), noun), () => N.statusText(clone(j), noun));
    })));
  }))))));
  // formatValue
  const fmtSpecs = [
    { type: 'toggle' }, { type: 'select', follow: '${F}', options: ['a'] }, { type: 'select', options: [{ value: 'a', label: 'A' }, 'b', { value: 3 }] }, { type: 'select', options: { list: 'm' }, names: { 'a.gguf': ['短', 'x'], 'b.gguf': { name: 'N' } } },
    { type: 'select', options: { list: 'm' } }, { type: 'select' }, { type: 'number' }, { type: 'text' }, { type: 'images' }, { type: 'note' }, { type: 'nosuch' }, { type: 'count' },
    ...specsOf('size').filter((_, i) => i % 40 === 0).map((sp) => ({ type: 'size', ...sp })), ...specsOf('seed').slice(0, 4).map((sp) => ({ type: 'seed', ...sp })),
    { type: 'loras', info: 'extra' }, { type: 'loras' }, { type: 'loras', info: 'extra', options: { list: 'loras' } },
  ];
  const fmtVals = [undefined, null, '', 'a', 'a.gguf', 'b.gguf', 'zz', 0, 1, 3, true, false, [], [1, 2], { value: 3 }, { aspect: 'custom', width: 640, height: 480 }, { aspect: 'custom' }, { aspect: '16:9', width: 5, mp: 1 }, { aspect: '1:1', width: 5, height: 5, mp: 2 }, { mp: 2 }, { width: 5 },
    ...structValues('seed'), ...structValues('size'), ...structValues('loras'), [{ name: 'a.safetensors', strength: 0.8 }, { name: 'zz', strength: 1 }], [{ name: 'sub/b.safetensors', strength: 'x' }]];
  fmtSpecs.forEach((spec, si) => fmtVals.forEach((v, vi) => PAGES.forEach((mk, pi) => {
    if ((si + vi + pi) % 4) return;
    cmp('formatValue', `spec ${JSON.stringify(spec)} value #${vi} page ${pi}`, () => OLD.formatValue({ id: 'x', ...spec }, clone(v), mk(), 'm'), () => N.formatValue({ id: 'x', ...spec }, clone(v), mk(), 'm'));
  })));
  // genericRows, freeTexts
  const defs = given.concat(Array.from({ length: nGen }, () => genDef(H, { all: true })));
  const typed = (i) => {
    switch (i.type) {
      case 'seed': return pick([{ value: 3, random: false }, { value: 5 }, 7, null]);
      case 'size': return pick([{ aspect: '16:9', mp: 1, width: 800, height: 600 }, { aspect: 'custom', width: 100, height: 500 }, { mp: 2 }, null]);
      case 'loras': return pick([[{ name: 'a', strength: 1 }], [], null]);
      case 'images': case 'audio': return pick([[{ name: 'a' }], []]);
      default: return pick(['x', '', 'a', 3, 0, true, false, null, undefined, ['q'], 'a long text '.repeat(20), 'two\nlines']);
    }
  };
  let rows = 0;
  defs.forEach((d, di) => {
    const sp = G.normalizePage(clone(d));
    const mids = (Array.isArray(sp.modes) ? sp.modes.map((m) => m.id) : []).concat(['nomode', undefined]);
    mids.forEach((m, mi) => {
      const ins = G.modeInputs(sp, m);
      for (let k = 0; k < 4; k++) {
        const form = {};
        ins.forEach((i) => { if (rng() < 0.8) form[i.id] = typed(i); });
        const meta = pick([{ mode: m, ...form }, { mode: m, form, ...(rng() < 0.5 ? { prompt: pick(['pp', ' ', '']) } : {}) }, { mode: m, form: 5, ...form }]);
        const mk = PAGES[(di + mi + k) % PAGES.length];
        const mkPage = () => ({ spec: sp, modeById: (id) => (sp.modes || []).find((x) => x.id === id) || null, ...mk() });
        cmp('genericRows', `def ${di} mode ${m} #${k}`, () => OLD.genericRows(mkPage(), clone(meta)), () => N.genericRows(mkPage(), clone(meta)));
        cmp('freeTexts', `def ${di} mode ${m} #${k}`, () => [...OLD.freeTexts(mkPage(), clone(meta))], () => [...N.freeTexts(mkPage(), clone(meta))]);
        rows += 1;
      }
    });
  });
  // rowKind
  const texts = [new Set(), new Set(['free']), new Set(['x'.repeat(30)])];
  const rv = ['free', 'a\nb', 'short', 'x'.repeat(20), 'x'.repeat(21), 'x'.repeat(30), 'x'.repeat(160), 'x'.repeat(161), '字'.repeat(10), '字'.repeat(11), '字'.repeat(80), '字'.repeat(81), '', '😀'.repeat(60), '😀'.repeat(81), '⹿'.repeat(21), '⺀'.repeat(11)];
  texts.forEach((t, ti) => rv.forEach((v, vi) => cmp('rowKind', `texts #${ti} value #${vi}`, () => OLD.rowKind(t, v), () => N.rowKind(t, v))));
  rv.concat([5, null, undefined]).forEach((v, vi) => cmp('rowKind', `value #${vi} (not a string)`, () => OLD.rowKind(new Set(), v), () => N.rowKind(new Set(), v)));
  H.res.sideRows = { n: rows, failed: 0, fails: [] };
  void O;
  return H.res;
}

/** What the new module says of a type that is not registered, and which types are. */
function sectionUnported(H) {
  const N = PageCoreNew;
  const { expectNew, ser } = H;
  ['image', 'nosuch'].forEach((t) => {
    expectNew('unported', `${t} is not ported`, N.isPortedType(t) === false);
    expectNew('unported', `${t} clean passes the value`, ser(N.clean({ id: 'x', type: t }, { value: 3 }, {})) === ser({ value: 3 }) && N.clean({ id: 'x', type: t }, 0, {}) === 0);
    expectNew('unported', `${t} clean defaults a missing value`, ser(N.clean({ id: 'x', type: t }, undefined, {})) === ser(N.defaultValue({ id: 'x', type: t }, {})) && ser(N.clean({ id: 'x', type: t }, null, {})) === ser(N.defaultValue({ id: 'x', type: t }, {})));
    expectNew('unported', `${t} resolve is undefined`, N.resolve({ id: 'x', type: t }, { value: 3 }, {}) === undefined);
  });
  ['text', 'textarea', 'number', 'toggle', 'select', 'count', 'seed', 'size', 'images', 'audio', 'loras', 'note'].forEach((t) => expectNew('unported', `${t} is ported`, N.isPortedType(t) === true));
  return H.res;
}

// ---------------------------------------------------------------- running

/** The source of a section call: the helpers, the section, its arguments (JSON), in one expression. */
const call = (seed, fn, ...args) =>
  `(() => { const H = (${helpers.toString()})(${seed}); ${[genDef, sectionSpec, sectionType, specsOf, sectionLoad, sectionDefaults, sectionMachines, sectionLayout, sectionFields, sectionUnported, structValues, sectionInputs, sectionParts, formsOf, sectionState, sectionPages, sectionTestInput, sectionSide].map((f) => f.toString()).join('\n')}\n` +
  `return (${fn.toString()})(H, ${args.map((a) => JSON.stringify(a)).join(', ')}); })()`;

const handwritten = [
  undefined, null, 5, 'x', [], true, {},
  { runner: 'openai-chat' },
  { layout: 'simple', title: 'T' },
  { layout: 'simple', modes: [{ id: 'a' }] },
  { layout: 'chat', build: 'b.js', modes: [{ id: 'chat', defaults: { temperature: 1.1 }, override: { temperature: { max: 1.5 } } }] },
  { modes: 'x', inputs: {}, lists: 'x', groups: [], progress: { stages: 5 }, submit: { label: 'Go' }, reset: true, advanced_label: '' },
  { inputs: [null, 1, { id: 'a' }, { type: 't' }, { id: 'a', type: 'text', modes: 'a' }, { id: 'b', type: 'note' }, { type: 'text' }] },
  { modes: [{ id: 'a', defaults: { x: 1, y: null, z: '' }, override: { x: { label: 'L', min: null, step: 0 } } }, { id: 'b' }, { id: '' }, null, 'junk', { label: 'no id' }],
    inputs: [{ id: 'x', type: 'number', min: 0, max: 9, default: 2 }, { id: 'y', type: 'text', default: 'in', modes: ['b'] }, { id: 'z', type: 'toggle', default: true }, { id: 'w', type: 'select', options: ['a', 'b'], follow: '${F}', retired: ['old'] }] },
  { runner: 'http', outputs: [{ id: 'o1', type: 'text' }, { id: 'o2', type: 'image' }, { type: 'x' }], actions: [{ do: 'x' }, null], reset: { keep: ['a'] } },
  { modes: [{ id: 'm1', hint: 'h', override: { a: 'str', b: 3, c: { type: 'toggle' } } }, { id: 'm2', defaults: 'junk' }], inputs: [{ id: 'a', type: 'text' }, { id: 'b', type: 'number' }, { id: 'c', type: 'text' }] },
  { layout: 'chat', groups: { g: { columns: 4 } }, reset: {}, inputs: [
    { id: 'sw', type: 'toggle' }, { id: 'a', type: 'number', group: 'g', when: { sw: true } }, { id: 'b', type: 'number', group: 'g', when: { sw: [true, 'x'] } },
    { id: 'c', type: 'toggle', section: 'advanced', group: 'g' }, { id: 'd', type: 'toggle', section: 'advanced', group: 'g' }, { id: 'e', type: 'text', section: 'advanced', when: { c: false } }, { type: 'note', text: 'n', section: 'advanced' }] },
];

const { check, results, summary } = checks();
let exit = 1;
let browserHandle = null;
const merged = {};
const mergeRes = (res, section) => {
  for (const [cat, r] of Object.entries(res)) {
    const m = merged[cat] || (merged[cat] = { n: 0, failed: 0, fails: [] });
    m.n += r.n;
    m.failed += r.failed;
    m.ok = (m.ok || 0) + (r.ok || 0);
    r.fails.forEach((f) => { if (m.fails.length < 12) m.fails.push(`[${section}] ${f}`); });
  }
};
try {
  startMock();
  await waitMock();
  const MOCK = `http://127.0.0.1:${PORT}`;
  const plugins = await (await fetch(`${MOCK}/api/plugins`)).json();
  const pluginList = plugins.plugins || [];
  const pluginPages = pluginList.map((p) => p.page);
  const pluginIds = pluginList.map((p) => p.id);
  const componentsSrc = readFileSync(join(REPO, 'static', 'components.js'), 'utf8');
  const cut = (from, to) => {
    const a = componentsSrc.indexOf(from);
    const b = componentsSrc.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error(`components.js has changed: no ${from.trim().slice(0, 30)}`);
    return componentsSrc.slice(a, b);
  };
  const pagegenSrc = readFileSync(join(REPO, 'static', 'pagegen.js'), 'utf8');
  const cutIn = (src, name, from, to) => {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error(`${name} has changed: no ${from.trim().slice(0, 30)}`);
    return src.slice(a, b);
  };
  const oldPagesSrc = `${cutIn(pagegenSrc, 'pagegen.js', '  const FILE_INPUTS', '  const SAVE_MS')}\n${cutIn(pagegenSrc, 'pagegen.js', '  const KINDS', '  // ---------- the spec')}\n${cutIn(pagegenSrc, 'pagegen.js', '  function bugText', '  /**\n   * The machines as the machine bar')}`;
  const oldSideSrc = [
    cut('  const nz = (v, d) =>', '  const NOUN ='),
    cut('  const clone = (v) =>', '  function setOptions('),
    cut('  const isDynamic =', '  function selectOptions('),
    cut('  const parseAspect', '  P.size = {'),
    cut('  const loraInfo', '  const loraKnown'),
    cut('  /** The spec of an input in a mode', '  const advOpen'),
    cut('  const pendingFile', '  /** The stage: empty state'),
    cut('  // ---- the params table of the enlarged view', '  /** A free text among the settings'),
  ].join('\n');
  const oldDefaultsSrc = `${cut('  const nz = (v, d) =>', '  const NOUN =')}\n${cut('  const clone = (v) =>', "  /** A file's short name")}`;

  const b = await browser(0, { width: 1200, height: 900 });
  browserHandle = b;
  const { send, ev } = b;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cg-theme', 'light'); } catch (e) {}` });
  await send('Page.navigate', { url: `${MOCK}/` });
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    try { ready = await ev('!!state.plugins && !!state.machines && typeof PageGen === "object" && typeof PageParts === "object"'); } catch { ready = false; }
    if (!ready) await sleep(200);
  }
  if (!ready) throw new Error(`the page of ${MOCK} did not start`);
  await sleep(500);
  const injected = await ev(`${readFileSync(NEW_JS, 'utf8')}\n;typeof PageCoreNew === 'object' && typeof PageCoreNew.normalizePage === 'function'`);
  check('the new module is in the page', injected === true);

  // the definitions: the plugins', the handwritten ones; the generator's are made in the page (the same seed each time)
  // (a handwritten `undefined` goes through JSON as null; the spec section adds a real undefined itself)
  const run = async (name, expr) => {
    const t0 = Date.now();
    const res = await ev(expr);
    mergeRes(res, name);
    console.log(`  ${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  };

  const given = [...pluginPages, ...handwritten];
  await run('spec', call(SEED + 2, sectionSpec, given, 160));
  for (const type of ['text', 'textarea', 'toggle']) await run(`values ${type}`, call(SEED + 3, sectionType, type, specsOf(type), 40, 3));
  // number and select: the specs are made in the page (the products are large) and sent back in slices
  const numSpecs = await ev(`(${specsOf.toString()})('number')`);
  for (let i = 0; i < numSpecs.length; i += 150) await run(`values number ${i}`, call(SEED + 4 + i, sectionType, 'number', numSpecs.slice(i, i + 150), 40, 3));
  const selSpecs = await ev(`(${specsOf.toString()})('select')`);
  for (let i = 0; i < selSpecs.length; i += 100) await run(`values select ${i}`, call(SEED + 5 + i, sectionType, 'select', selSpecs.slice(i, i + 100), 0, 12));
  await run('loadForm', call(SEED + 6, sectionLoad, given, 90));
  await run('defaults', call(SEED + 7, sectionDefaults, oldDefaultsSrc));
  await run('machines', call(SEED + 8, sectionMachines, pluginIds));
  await run('layout', call(SEED + 9, sectionLayout, given, 90));
  await run('fields', call(SEED + 11, sectionFields));
  await run('unported', call(SEED + 10, sectionUnported));
  await run('inputs', call(SEED + 12, sectionInputs));
  await run('parts', call(SEED + 13, sectionParts));
  await run('state', call(SEED + 14, sectionState, given, 60));
  await run('pages', call(SEED + 15, sectionPages, pluginList, oldPagesSrc));
  await run('testInput', call(SEED + 16, sectionTestInput, given));
  await run('side', call(SEED + 17, sectionSide, given, 40, oldSideSrc));
  writeFileSync(join(OUT, 'result.json'), JSON.stringify(merged, null, 1));

  const info = new Set(['loadFormUsed', 'layoutForms', 'layoutHiddenParts', 'layoutGroups', 'layoutAdvanced', 'partsSeen', 'stateRandomSeeds', 'stateRequired', 'stateReuse', 'testInputCases', 'sideRows']);
  let total = 0;
  for (const [cat, r] of Object.entries(merged)) {
    if (info.has(cat)) { console.log(`  ${cat}: ${r.n}`); continue; }
    total += r.n;
    // ok: how many of them the old function answered with a value (the rest threw, in both)
    check(`${cat} (${r.n} comparisons, ${r.ok || 0} with a value)`, r.failed === 0 && r.n > 0, `${r.failed} differ: ${r.fails.join(' ;; ')}`);
  }
  check('the layout check saw hidden parts, groups and advanced details', merged.layoutHiddenParts.n > 0 && merged.layoutGroups.n > 0 && merged.layoutAdvanced.n > 0 && merged.loadFormUsed.n > 0);
  check('the page raised no error', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
  console.log(`  comparisons in all: ${total}; plugins: ${pluginList.length}`);
} catch (e) {
  check('the check ran to its end', false, e && e.stack ? e.stack : String(e));
} finally {
  if (browserHandle) browserHandle.close();
  stopMock();
  exit = summary() ? 0 : 1;
  void results;
}
process.exit(exit);
