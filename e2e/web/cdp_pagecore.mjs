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
// ones (the five ported types in their writings, modes and mode defaults, when / group / section, missing and wrong
// members) and definitions made by a seeded generator:
//   spec         normalizePage; modeInputs, defaultIn, specFor on the normalized and on the raw definition
//   clean/resolve of text, textarea, number, toggle, select: many specs of each type x many stored values (every kind
//                of value, out of range, NaN, '', null, undefined, objects, arrays, a seeded batch) x several pages
//                (no page, mode defaults, machine env, lists, settings)
//   loadForm     every definition whose mode inputs are all of the five types, every mode, many saved forms
//   defaults     TYPE_DEFAULT, defaultValue (of every type, copied out of components.js as it stands), resolveRef
//   machineList  against `state.machines` / `state.accounts` of the page and variants of them
//   layout       formLayout has no old function of its own: the old PageParts.form(page, mode) is built in the page
//                (real DOM) with values written into it, and what its elements say (which are hidden, the group boxes
//                with their class, the advanced details with their label and reset button, the hint) is compared with
//                what formLayout says of the same values
// Not compared (not ported): count, seed, size, images, image, audio, loras ... : only what the new module says of a type
// that is not registered is checked (clean passes the value or the default, resolve gives undefined).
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
  ];
  return { res, ser, out, cmp, expectNew, rng, pick, int, clone, values, PAGES };
}

/** A definition made by the generator: inputs of the five types and notes, modes, when / group / section, wrong members. */
function genDef(H, opt) {
  const { rng, pick, int } = H;
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const types = opt && opt.types ? opt.types : ['text', 'textarea', 'number', 'toggle', 'select', 'note'];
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
function sectionType(H, type, specs, extraValues, pagesPer) {
  const O = PageParts;
  const N = PageCoreNew;
  const { cmp, PAGES, expectNew } = H;
  const vals = H.values(extraValues);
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
  return [{}];
}

/** loadForm of every definition whose mode inputs are all of the ported types. */
function sectionLoad(H, given, nGen) {
  const defs = given.concat(Array.from({ length: nGen }, () => genDef(H, { types: ['text', 'textarea', 'number', 'toggle', 'select'] })));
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

/** What the new module says of a type that is not registered. */
function sectionUnported(H) {
  const N = PageCoreNew;
  const { expectNew, ser } = H;
  ['count', 'seed', 'size', 'images', 'image', 'audio', 'loras', 'note', 'nosuch'].forEach((t) => {
    expectNew('unported', `${t} is not ported`, N.isPortedType(t) === false);
    expectNew('unported', `${t} clean passes the value`, ser(N.clean({ id: 'x', type: t }, { value: 3 }, {})) === ser({ value: 3 }) && N.clean({ id: 'x', type: t }, 0, {}) === 0);
    expectNew('unported', `${t} clean defaults a missing value`, ser(N.clean({ id: 'x', type: t }, undefined, {})) === ser(N.defaultValue({ id: 'x', type: t }, {})) && ser(N.clean({ id: 'x', type: t }, null, {})) === ser(N.defaultValue({ id: 'x', type: t }, {})));
    expectNew('unported', `${t} resolve is undefined`, N.resolve({ id: 'x', type: t }, { value: 3 }, {}) === undefined);
  });
  ['text', 'textarea', 'number', 'toggle', 'select'].forEach((t) => expectNew('unported', `${t} is ported`, N.isPortedType(t) === true));
  return H.res;
}

// ---------------------------------------------------------------- running

/** The source of a section call: the helpers, the section, its arguments (JSON), in one expression. */
const call = (seed, fn, ...args) =>
  `(() => { const H = (${helpers.toString()})(${seed}); ${[genDef, sectionSpec, sectionType, specsOf, sectionLoad, sectionDefaults, sectionMachines, sectionLayout, sectionUnported].map((f) => f.toString()).join('\n')}\n` +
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
  await run('unported', call(SEED + 10, sectionUnported));
  writeFileSync(join(OUT, 'result.json'), JSON.stringify(merged, null, 1));

  const info = new Set(['loadFormUsed', 'layoutForms', 'layoutHiddenParts', 'layoutGroups', 'layoutAdvanced']);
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
