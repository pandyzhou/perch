// Browser check of the page logic of the React front end (web/src/lib/page), in headless Chrome.
//
//   cd web && npx vite build --config vite.page.config.ts
//   cd e2e && node web/cdp_pagecore.mjs [out-dir]
//
// The check needs no mock panel: the plugin pages, the machines and the accounts it works on are kept in the recording
// (`input`), as they were at commit 4493bd1, so a change of a bundled plugin does not touch it (the pages of the plugins as
// they are now are covered by the checks of the pages themselves and by the MOSS parity check). The browser opens no page of
// the panel and is closed at the end. The bundle of
// web/vite.page.config.ts is injected as `window.PageCoreNew` (PAGECORE_JS=<file> takes another bundle, for the negative
// control). Every comparison runs the new function and compares what it returned or threw (the name of the error) after
// serialising it with what the old front end gave for the same arguments: undefined, null, NaN, -0, Infinity, the order of
// keys and a missing key against one that is undefined are all told apart.
//
// The old results are a recording (golden/pagecore.json): recorded from the old front end at commit 4493bd1, just before it
// was deleted. Per section and category it holds the results of the cases in the order they run (a table of the distinct
// results and a run-length list of indices into it) and a hash of the cases' labels; a case is found again by its place in the
// order, and a run whose cases are not the recorded ones (the labels hash) fails and says so. A wanted change of the module,
// or of the cases (an edit of this check), is made by renewing the recording and reading its diff; a new page definition to
// test goes into the handwritten list below:
//
//   cd e2e && RECORD=1 node web/cdp_pagecore.mjs out/web-pagecore     (then read `git diff` of the recording before committing it)
//
// With RECORD=1 the check runs its cases, takes the results of the NEW module as the recording, writes the file in the form
// it has (`input` stays as the file has it; with no file the check ends, also with RECORD=1), prints `recorded <sections> sections, <cases> cases ...` and ends with exit 0, without comparing. Two things only the
// old page could give are kept as the file has them, since the new side has no equal of them: the `inputs` / `inputSeq` of the
// `layout` category (the values the old form was written with) and `extra.known` of the layout section (the types the old page
// had a part for). While the layout cases are the recorded ones (same count, same labels hash) they are kept as they are. When
// the cases changed (an edit of this check) those values no longer belong to them: RECORD=1 then makes values of its own
// for all layout cases (the defaults, then seeded random writes cleaned by the new loadForm), lists a type it does not know
// as having a part when the new module ports it or it is a note, and prints a line saying so; the layout results are then
// the new module's own, so read that part of the diff with care. A normal run never uses a stale value: it fails on the hash.
//
// What is compared, with the page definitions of every plugin in the recording's input, a list of handwritten
// ones (the ported types in their writings, modes and mode defaults, when / group / section, missing and wrong
// members) and definitions made by a seeded generator:
//   spec         normalizePage; modeInputs, defaultIn, specFor on the normalized and on the raw definition
//   clean/resolve of text, textarea, number, toggle, select: many specs of each type x many stored values (every kind
//                of value, out of range, NaN, '', null, undefined, objects, arrays, a seeded batch) x several pages
//                (no page, mode defaults, machine env, lists, settings)
//   loadForm     every definition whose mode inputs are all of the five types, every mode, many saved forms
//   defaults     TYPE_DEFAULT, defaultValue (of every type), resolveRef
//   machineList  against the machines / accounts of the input and variants of them
//   fields       selectOptions / selectView against what the old select part left in its <select> (the list, the value shown, the
//                value held), over seeded specs (follow, lists, exclude, match, names, available, keep_unknown, mark_default, retired)
//                x values x pages; validateInput against validate() of every part type, over required / pattern / pattern_message /
//                label x values
//   layout       formLayout has no old function of its own: the old form was built in a page (real DOM) with values written into
//                it; what its elements said (which are hidden, the group boxes with their class, the advanced details with their
//                label and reset button, the hint) is recorded together with the values, and compared with what formLayout says
//                of the same values
//   inputs       clean/resolve of count, seed, size, images, audio, loras and note over specs (the writings of the guide and wrong ones) x
//                structured values x pages; sizeOf; the persist functions of images and audio
//   parts        what the old size, seed and loras parts showed and held after write(), a chip pressed, a number typed or left, 添加
//                LoRA, against sizeView / sizePick / sizeEditSide / sizeSettleSide, seedView / seedFromInput, loraRowView /
//                loraAddDisabled / loraEmptyText / loraTriggers / loraNewRow (the number field's own habits, e.g. that it holds no
//                'NaN', are modelled in the check)
//   state        persistForm, migrateForms (legacy states built from the definitions), migrateJobs, resolveValues (Math.random stubbed to
//                a fixed sequence; options index / dry / randomSeed), requiredFailure, reuseForm, over every definition (all types) x
//                stored forms x pages
//   pages        pageSpecOk, ownerOf with the panel's plugin list (so migrateId), modeTag (the element's class and text), modeLabel; the
//                constants, kindOfName, bugText, randomSeed
//   testInput    testInput for a page that is not open, for plugins with and without settings / secrets
//   side         stageState, statusText, verdictText, formatValue, genericRows, freeTexts, rowKind
// Not compared: `image` and a type nobody wrote (the new module's clean passes the value or the default, resolve gives undefined),
// the old parts' DOM that nothing decides (events, focus), and isEmpty (the old one was private: requiredFailure shows it).
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser } from '../cdplib.mjs';
import { checks } from './checklib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, '..');
const NEW_JS = process.env.PAGECORE_JS ? resolve(process.env.PAGECORE_JS) : resolve(E2E, 'out', 'page-dist', 'pagecore.js');
const OUT = resolve(process.argv[2] || join(E2E, 'out', 'page-check'));
mkdirSync(OUT, { recursive: true });
if (!existsSync(NEW_JS)) {
  console.error('the new module is not built: cd web && npx vite build --config vite.page.config.ts');
  process.exit(2);
}
const GOLDEN = join(HERE, 'golden', 'pagecore.json');
const RECORD = process.env.RECORD === '1';
if (!existsSync(GOLDEN)) {
  console.error('the recording web/golden/pagecore.json is missing: it holds the input of this check and cannot be made from nothing');
  process.exit(2);
}
const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));
const renewed = { input: golden.input, sections: {} };
const SEED = 20261215;

// ---------------------------------------------------------------- what runs in the page
// These functions are sent to the page as source (fn.toString()): they use nothing of this file, only the page's own
// globals (PageCoreNew, state, pluginById, enabledPlugins, document) and what they are given.

/** The helpers of one run: serialising, the seeded generator, comparing with the recording. REC is the recording of section `sect`. */
function helpers(seed, sect, REC, RECORDING) {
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
  // The recording of a section: per category the results of the cases in the order they run (a table of the distinct
  // results and a run-length list of table indices), and a hash of the labels, which says that the cases are the same ones.
  const store = {};
  const slot = (cat) => store[cat] || (store[cat] = { n: 0, a: 2166136261, b: 5381, table: new Map(), list: [], seq: [], itable: new Map(), ilist: [], iseq: [] });
  const feed = (sl, str) => {
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      sl.a = Math.imul(sl.a ^ c, 16777619) >>> 0;
      sl.b = Math.imul(sl.b + c, 2246822519) ^ (sl.b >>> 7);
      sl.b >>>= 0;
    }
    sl.a = Math.imul(sl.a ^ 31, 16777619) >>> 0;
  };
  const hashOf = (sl) => `${sl.a.toString(16).padStart(8, '0')}${sl.b.toString(16).padStart(8, '0')}`;
  const rleIn = (text) => {
    const out = [];
    if (text) {
      text.split(',').forEach((t) => {
        const k = t.indexOf('*');
        const v = Number(k < 0 ? t : t.slice(0, k));
        const c = k < 0 ? 1 : Number(t.slice(k + 1));
        for (let i = 0; i < c; i++) out.push(v);
      });
    }
    return out;
  };
  const rleOut = (seq) => {
    const parts = [];
    for (let i = 0; i < seq.length;) {
      let j = i;
      while (j < seq.length && seq[j] === seq[i]) j++;
      parts.push(j - i > 1 ? `${seq[i]}*${j - i}` : String(seq[i]));
      i = j;
    }
    return parts.join(',');
  };
  const intern = (table, list, str) => {
    let i = table.get(str);
    if (i === undefined) { i = list.length; list.push(str); table.set(str, i); }
    return i;
  };
  /** RECORD=1: the result (and the input, when there is one) of the next case of a category, into the new recording. */
  const record = (cat, label, a, input) => {
    const sl = slot(cat);
    feed(sl, label);
    sl.n += 1;
    sl.seq.push(intern(sl.table, sl.list, a));
    if (input !== undefined) sl.iseq.push(intern(sl.itable, sl.ilist, input));
    return a;
  };
  /** The hash of a list of labels as a category of that section would have it (to tell whether the kept inputs still fit). */
  const aligned = (cat, labels) => {
    const t = { a: 2166136261, b: 5381 };
    labels.forEach((l) => feed(t, l));
    const w = REC && REC.cats ? REC.cats[cat] : undefined;
    return !!w && w.n === labels.length && w.hash === hashOf(t);
  };
  /** The kept input of case i of a category (the old form's values of a layout case). */
  const kept = (cat, i) => {
    const c = wanted(cat);
    return c && c.idec && i < c.idec.length ? c.inputs[c.idec[i]] : undefined;
  };
  let lastInput;
  const wanted = (cat) => {
    const c = REC && REC.cats ? REC.cats[cat] : undefined;
    if (c && !c.dec) { c.dec = rleIn(c.seq); c.idec = c.inputSeq ? rleIn(c.inputSeq) : null; }
    return c;
  };
  /** The recorded result of the next case of a category (and its recorded input in lastInput). */
  const replay = (cat, label) => {
    const sl = slot(cat);
    feed(sl, label);
    const i = sl.n;
    sl.n += 1;
    const c = wanted(cat);
    lastInput = undefined;
    if (!c || i >= c.dec.length) return 'missing';
    if (c.idec) lastInput = c.inputs[c.idec[i]];
    return c.results[c.dec[i]];
  };
  const cmp = (cat, label, fn) => {
    const r = bump(cat);
    r.n += 1;
    const b = out(fn);
    const a = RECORDING ? record(cat, label, b) : replay(cat, label);
    if (a.startsWith('v:')) r.ok = (r.ok || 0) + 1;
    if (a !== b) {
      r.failed += 1;
      if (r.fails.length < 12) r.fails.push(`${label} | recording ${a.slice(0, 260)} | new ${b.slice(0, 260)}`);
    }
  };
  /** The end of a section: what to renew the recording with (RECORD=1), or whether the cases that ran are the recorded ones. */
  const finish = (res) => {
    if (RECORDING) {
      const cats = {};
      Object.keys(store).sort().forEach((cat) => {
        const sl = store[cat];
        cats[cat] = { n: sl.n, hash: hashOf(sl), results: sl.list, seq: rleOut(sl.seq) };
        if (sl.ilist.length) { cats[cat].inputs = sl.ilist; cats[cat].inputSeq = rleOut(sl.iseq); }
      });
      return { res, rec: { extra: H.extra, cats } };
    }
    const want = REC && REC.cats ? REC.cats : {};
    new Set(Object.keys(store).concat(Object.keys(want))).forEach((cat) => {
      const sl = store[cat];
      const w = want[cat];
      if (!sl || !w || sl.n !== w.n || hashOf(sl) !== w.hash) {
        const r = bump(cat);
        r.failed += 1;
        r.fails.push(`the cases are not the recorded ones (run ${sl ? sl.n : 0}, recording ${w ? w.n : 0}): the recording is out of step with the check`);
      }
    });
    return { res };
  };
  /** The parse of ser() (the recording keeps the values of a layout case in that form). */
  const deser = (str) => {
    let i = 0;
    const word = () => { let j = i; while (j < str.length && !',]}'.includes(str[j])) j++; const w = str.slice(i, j); i = j; return w; };
    const val = () => {
      const c = str[i];
      if (c === '"') {
        let j = i + 1;
        while (str[j] !== '"') j += str[j] === '\\' ? 2 : 1;
        const v = JSON.parse(str.slice(i, j + 1));
        i = j + 1;
        return v;
      }
      if (c === '[') {
        i++;
        const a = [];
        while (str[i] !== ']') { if (str.startsWith('hole', i)) { i += 4; a.length += 1; } else a.push(val()); if (str[i] === ',') i++; }
        i++;
        return a;
      }
      if (c === '{') {
        i++;
        const o = {};
        while (str[i] !== '}') { const k = val(); i++; o[k] = val(); if (str[i] === ',') i++; }
        i++;
        return o;
      }
      const w = word();
      if (w === 'U') return undefined;
      if (w === 'N') return null;
      if (w === 'T') return true;
      if (w === 'F') return false;
      if (w === 'NaN') return NaN;
      if (w === '-0') return -0;
      if (w[0] === 'n') return Number(w.slice(1));
      throw new Error(`deser: ${w}`);
    };
    return val();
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
  const H = { res, ser, out, cmp, expectNew, rng, pick, int, clone, values, PAGES, withRand, replay, record, aligned, kept, finish, deser, input: () => lastInput, recording: !!RECORDING, extra: {}, recExtra: () => (REC && REC.extra) || {} };
  return H;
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
  const N = PageCoreNew;
  const { cmp, clone } = H;
  defs.forEach((d, di) => {
    const tag = `def ${di}`;
    cmp('normalizePage', tag, () => N.normalizePage(clone(d)));
    const sp = N.normalizePage(clone(d));
    const raw = d && typeof d === 'object' ? clone(d) : d;
    const modeIds = ['chat', 'nomode', undefined, '', 'm1', 'm2', 'main', ...(Array.isArray(sp.modes) ? sp.modes.map((m) => m.id) : [])];
    const ids = ['a', 'b', 'c', 'custom', 'temperature', 'missing', undefined, ...(Array.isArray(sp.inputs) ? sp.inputs.map((i) => i.id) : [])];
    const inputs = (Array.isArray(sp.inputs) ? sp.inputs : []).concat([{ id: 'z', type: 'text' }, { type: 'note' }]);
    modeIds.forEach((m) => {
      cmp('modeInputs', `${tag} mode ${m} normalized`, () => N.modeInputs(sp, m));
      cmp('modeInputs', `${tag} mode ${m} raw`, () => N.modeInputs(raw, m));
      ids.forEach((id) => {
        cmp('defaultIn', `${tag} mode ${m} id ${id} normalized`, () => N.defaultIn(sp, m, id));
        cmp('defaultIn', `${tag} mode ${m} id ${id} raw`, () => N.defaultIn(raw, m, id));
      });
      inputs.forEach((inp, ii) => {
        cmp('specFor', `${tag} mode ${m} input ${ii}`, () => N.specFor({ spec: sp }, inp, m));
      });
      const page = { spec: sp, modeById: () => ({ id: 'q', override: { a: { label: 'Q', default: 1 } } }) };
      cmp('specFor', `${tag} mode ${m} modeById`, () => N.specFor(page, { id: 'a', type: 'text' }, m));
    });
  });
  return H.res;
}

/** clean and resolve of one type: every spec x every page x every value. */
function sectionType(H, type, specs, extraValues, pagesPer, more) {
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
        cmp(`clean ${type}`, label, () => N.clean(spec, v, mk()));
        cmp(`resolve ${type}`, label, () => N.resolve(spec, v, mk()));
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
  const N = PageCoreNew;
  const { cmp, clone, PAGES, rng, pick, int } = H;
  let used = 0;
  defs.forEach((d, di) => {
    const sp = N.normalizePage(clone(d));
    const modes = (Array.isArray(sp.modes) && sp.modes.length ? sp.modes.map((m) => m.id) : ['nomode']).concat(['chat', 'other']);
    modes.forEach((m) => {
      const ins = N.modeInputs(sp, m);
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
          cmp('loadForm', `def ${di} mode ${m} saved #${si} page ${pi}`, () => N.loadForm(sp, m, clone(saved), mk()));
        });
      });
    });
  });
  H.res.loadFormUsed = { n: used, failed: 0, fails: [] };
  return H.res;
}

/** TYPE_DEFAULT, defaultValue, resolveRef. */
function sectionDefaults(H) {
  const N = PageCoreNew;
  const { cmp, PAGES } = H;
  cmp('TYPE_DEFAULT', 'the table', () => N.TYPE_DEFAULT);
  const types = Object.keys(N.TYPE_DEFAULT).concat(['note', 'nosuch', 'text', '', undefined, 5]);
  const defaults = [undefined, null, 0, '', 'd', false, true, 7, { value: 5 }, [1, 2], NaN];
  types.forEach((type) => {
    defaults.forEach((d, di) => {
      PAGES.forEach((mk, pi) => {
        const spec = { id: 'x', type, ...(di ? { default: d } : {}) };
        cmp('defaultValue', `type ${type} default #${di} page ${pi}`, () => N.defaultValue(spec, mk()));
      });
    });
  });
  cmp('defaultValue', 'a page without defaultOf and a spec without id', () => N.defaultValue({ type: 'seed' }, {}));
  // the copy is a copy, and it is the same object that the table does not hold
  const a = N.defaultValue({ type: 'seed' }, {});
  a.value = 99;
  H.expectNew('defaultValue', 'a default is a copy', N.TYPE_DEFAULT.seed.value === 0);
  const texts = ['${A}', '${A}/${B}', '${A}${B}', 'plain', '', '${}', '${a-b}', '$${A}', 5, null, undefined, {}, ['${A}'], '${A_1}'];
  const envs = [undefined, null, {}, { A: 'x' }, { A: 'x', B: 'y' }, { A: '' }, { A: 0, B: false }, { A: null }, { A_1: 'z' }, 'str', 5];
  texts.forEach((t, ti) => envs.forEach((e, ei) => cmp('resolveRef', `text #${ti} env #${ei}`, () => N.resolveRef(t, e))));
  return H.res;
}

/** machineList against the machines and accounts of the recording's input (state of the check), and variants of them. */
function sectionMachines(H, pluginIds) {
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
          cmp('machineList', `${name} accounts #${ai} plugin ${id}`, () => N.machineList(id, state.machines, state.accounts));
        });
      });
    });
  } finally {
    state.machines = keepM;
    state.accounts = keepA;
  }
  return H.res;
}

/** The layout: what the old form said of values written into it (recorded, with the values), against formLayout of the same values. */
function sectionLayout(H, given, nGen) {
  const defs = given.concat(
    Array.from({ length: nGen }, () => genDef(H, { unique: true, types: ['text', 'textarea', 'number', 'toggle', 'select'] })),
    Array.from({ length: nGen }, () => genDef(H, { unique: true })),
  );
  const N = PageCoreNew;
  const { clone, ser } = H;
  // the types the old page had a part for (what a form of it could show), as recorded
  // (RECORD=1: a type the recording does not list is taken to have a part when the new module ports it, or is a note, and is
  // added to the list)
  const keptKnown = H.recExtra().known || {};
  const nowKnown = { ...keptKnown };
  const known = (t) => {
    if (!(t in nowKnown)) {
      if (!H.recording) throw new Error(`the recording does not say whether ${t} has a part`);
      nowKnown[t] = t === 'note' || N.isPortedType(t);
    }
    return nowKnown[t];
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
  const r = H.res.layout || (H.res.layout = { n: 0, failed: 0, fails: [] });
  const fail = (label, a, b) => {
    r.failed += 1;
    if (r.fails.length < 12) r.fails.push(`${label} | recording ${a.slice(0, 400)} | new ${b.slice(0, 400)}`);
  };
  let forms = 0;
  let hiddenSeen = 0;
  let groupsSeen = 0;
  let advSeen = 0;
  // the cases, and (RECORD=1) whether the values kept in the recording are still those of these cases
  const cases = [];
  defs.forEach((d, di) => {
    const sp = N.normalizePage(clone(d));
    const modes = (Array.isArray(sp.modes) && sp.modes.length ? sp.modes.map((m) => m.id) : []).concat(['nomode']);
    modes.forEach((m) => {
      const page = {
        plugin: 'x', spec: sp, modeById: (id) => sp.modes.find((x) => x.id === id) || null, defaultOf: (id) => N.defaultIn(sp, m, id),
        machine: () => null, list: () => null, setting: () => undefined, onChange() {}, reset() {}, submit() {}, machineKey: () => '', pluginName: () => 'x',
      };
      for (let k = 0; k < 5; k++) cases.push({ di, sp, m, page, k, label: `def ${di} mode ${m} round ${k}` });
    });
  });
  // RECORD=1 with the same cases as the recording: the values the old form was written with are kept. With other cases (a
  // plugin's page changed, the check changed) those values do not belong to them any more: the check then makes values of its
  // own with the new module (the defaults, then random writes of the seeded generator, cleaned by loadForm) and says so.
  const keep = H.recording && H.aligned('layout', cases.map((c) => c.label));
  if (H.recording && !keep) console.log('layout: the cases are not the recorded ones; the values of the layout cases are made by the check, not the old form');
  const writes = [true, false, 'a', 'b', 1, 4, 0, '', null, undefined, 5];
  cases.forEach((c, i) => {
    let a;
    let valsText;
    let vals;
    if (!H.recording) {
      a = H.replay('layout', c.label);
      valsText = H.input();
      vals = valsText === undefined ? undefined : H.deser(valsText);
    } else if (keep) {
      valsText = H.kept('layout', i);
      vals = H.deser(valsText);
    } else {
      const w = {};
      if (c.k) N.modeInputs(c.sp, c.m).forEach((inp) => { if (H.rng() < 0.7) w[inp.id] = H.pick(writes); });
      try { vals = N.loadForm(c.sp, c.m, w, c.page); } catch (e) { vals = {}; }
      valsText = ser(vals);
      if (ser(H.deser(valsText)) !== valsText) { vals = {}; valsText = ser(vals); }
    }
    const b = ser(newShape(N.formLayout(c.page, c.m, vals, known)));
    if (H.recording) H.record('layout', c.label, b, valsText);
    r.n += 1;
    forms += 1;
    if (a !== undefined && a !== b) fail(`${c.label} values ${String(valsText).slice(0, 200)}`, a, b);
    if (a !== undefined) {
      hiddenSeen += (a.match(/:H/g) || []).length;
      groupsSeen += (a.match(/"g":/g) || []).length;
      if (!a.endsWith('"adv":N}')) advSeen += 1;
    } else {
      hiddenSeen += (b.match(/:H/g) || []).length;
      groupsSeen += (b.match(/"g":/g) || []).length;
      if (!b.endsWith('"adv":N}')) advSeen += 1;
    }
  });
  H.extra.known = nowKnown;
  H.res.layoutForms = { n: forms, failed: 0, fails: [] };
  H.res.layoutHiddenParts = { n: hiddenSeen, failed: 0, fails: [] };
  H.res.layoutGroups = { n: groupsSeen, failed: 0, fails: [] };
  H.res.layoutAdvanced = { n: advSeen, failed: 0, fails: [] };
  return H.res;
}

/**
 * The select's list and held value (selectOptions / selectView of fields.ts) against what the old part left in its `<select>`
 * (`dataset.sig` the JSON of the list, `value` the entry shown, `read()` the value held), and validateInput against the old
 * part's validate(), over handwritten and seeded specs.
 */
function sectionFields(H) {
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
      values.forEach((v, vi) => {
        const label = `spec ${JSON.stringify(spec)} page ${pi} value #${vi} ${H.ser(v).slice(0, 30)}`;
        cmp('select options', label, () => {
          const view = N.selectView(spec, SPAGES[pi](), N.clean(spec, v, SPAGES[pi]()));
          // the entries as the old <option> list has them: value, label, description (JSON drops nothing here, as they are strings)
          return [JSON.parse(JSON.stringify(view.options)), view.value, view.shown];
        });
        // selectOptions on its own: the list for a held value as it is (no cleaning, no settling)
        cmp('select options (selectOptions)', label, () => JSON.parse(JSON.stringify(N.selectOptions(spec, SPAGES[pi](), N.clean(spec, v, SPAGES[pi]())))));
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
      vals.forEach((v, vi) => {
        cmp('validate ' + type, `spec ${JSON.stringify(spec)} value #${vi} ${H.ser(v).slice(0, 20)}`, () => {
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
  const N = PageCoreNew;
  const { cmp } = H;
  const vals = structValues('size').concat([null, undefined, 5, 'x', { aspect: 'custom' }, { aspect: 'custom', width: 'x', height: null }]);
  specsOf('size').forEach((sp) => {
    const spec = { id: 'x', type: 'size', ...sp };
    vals.forEach((v, vi) => cmp('sizeOf', `spec ${JSON.stringify(sp)} value #${vi}`, () => N.sizeOf(spec, v)));
  });
  const extra = [undefined, null, 'x', 5, { a: 1 }, [null], [{ name: 'a', lib: 'L' }], [{ name: 'a', lib: 'L', title: 'T', text: 't', mtime: 3, uploading: true }]];
  ['images', 'audio'].forEach((type) => {
    structValues(type).concat(extra).forEach((v, vi) => {
      cmp(`persist ${type}`, `value #${vi}`, () => N[type === 'images' ? 'persistImages' : 'persistAudio'](v));
    });
  });
  return H.res;
}

/** The size, seed and loras parts: what the old part's DOM showed and held (recorded) against sizeView / seedView / loraRowView ... of the same values. */
function sectionParts(H) {
  const N = PageCoreNew;
  const { cmp, PAGES, expectNew } = H;
  const mkPage = (mk, calls) => ({ onChange() {}, pluginName: () => 'PL', part: (id) => ({ setTriggers: (...a) => calls && calls.push([id, ...a]) }), ...mk() });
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
  {
    // ---- size
    const sizeSpecs = specsOf('size').filter((_, i) => i % 4 === 0).slice(0, 500);
    const sizeVals = structValues('size').concat([undefined]);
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
        cmp('size part view', label, () => newSize(spec, N.clean(spec, val, mkPage(mk))));
        if ((si + vi) % 6 !== 0) return;
        const cur0 = N.clean(spec, val, mkPage(mk));
        const keys = N.sizeView(spec, cur0).chips.map((c) => c.key);
        // a chip pressed
        ['custom', ...keys].forEach((key) => {
          clicks += 1;
          cmp('size part chip', `${label} key ${key}`, () => (keys.includes(key) ? N.sizePick(spec, cur0, key) : cur0));
        });
        // a width or a height typed, and left
        const hasCustom = !!(spec.aspects !== false && spec.custom && typeof spec.custom === 'object' && !Array.isArray(spec.custom));
        ['width', 'height'].forEach((side) => ['', '100', '5000', '800.5', '-5', '1000', '77'].forEach((text) => {
          cmp('size part side input', `${label} ${side} ${JSON.stringify(text)}`, () => {
            if (!hasCustom) return 'none';
            const typed = numText(text);
            return [typed, N.sizeEditSide(spec, cur0, side, typed) || cur0, typed];
          });
          cmp('size part side change', `${label} ${side} ${JSON.stringify(text)}`, () => {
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
          const v = N.seedView(spec);
          return [String(v.randomHelp), ` ${String(v.randomLabel)}`, String(v.max), N.clean(spec, val, mkPage(mk))];
        });
        const cur0 = N.clean(spec, val, mkPage(mk));
        ['', '12', '-3', '1e3', '99999999999999999999', '7.9'].forEach((text) => ['input', 'change'].forEach((ev) => {
          cmp(`seed part ${ev}`, `${label} text ${text}`, () => {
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
          const page = mkPage(mk);
          return shape(page, fix(page, N.clean(spec, val, page)));
        });
        if ((si + vi) % 4 === 0) {
          clicks += 1;
          cmp('loras part add', label, () => {
            const page = mkPage(mk);
            const rows = fix(page, N.clean(spec, val, page));
            if (N.loraAddDisabled(spec, page, rows)) return rows;
            return fix(page, rows.concat([N.loraNewRow(spec, page, rows)]));
          });
        }
      });
    });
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
    const sp = N.normalizePage(clone(d));
    const mids = (Array.isArray(sp.modes) && sp.modes.length ? sp.modes.map((m) => m.id) : []).concat(['nomode', 'chat']);
    cmp('migrateJobs', `def ${di}`, () => jobLists.map((l) => N.migrateJobs(sp, clone(l))));
    // the legacy page's state
    const legacy = () => {
      const forms = {};
      const inputs = {};
      (sp.modes || []).forEach((mm) => {
        const f = {};
        N.modeInputs(sp, mm.id).forEach((i) => { if (rng() < 0.6) f[i.id] = rng() < 0.2 ? undefined : pick(H.values(0)); });
        if (rng() < 0.6) { f.aspect = pick(['1:1', '16:9', 'custom']); f.mp = pick([1, 2, 'x']); f.width = pick([512, '800']); f.height = 640; }
        if (rng() < 0.6) { f.seed = pick([5, 'x', 0]); f.seedRandom = pick([true, false, undefined]); }
        forms[mm.id] = rng() < 0.9 ? f : pick([null, 5, 'x']);
        inputs[mm.id] = pick([['a.png', '', 'b.png', 'c.png', 'd.png'], [], 'x', [5, 'z'], undefined]);
      });
      return { mode: pick([...mids, 'zz', undefined]), forms: rng() < 0.9 ? forms : pick([null, 5]), inputs: rng() < 0.9 ? inputs : 5 };
    };
    [undefined, null, 5, 'x', {}, { mode: 'zz' }, { forms: 5, inputs: 5 }].concat(Array.from({ length: 6 }, legacy)).forEach((old, oi) => {
      cmp('migrateForms', `def ${di} old #${oi}`, () => N.migrateForms(sp, clone(old)));
    });
    mids.forEach((m, mi) => {
      const ins = N.modeInputs(sp, m);
      const forms = formsOf(H, ins, N.loadForm(sp, m, undefined, PAGES[0]()), (f) => N.loadForm(sp, m, clone(f), PAGES[2]()));
      forms.forEach((form, fi) => {
        const tag = `def ${di} mode ${m} form #${fi}`;
        const mk = PAGES[(di + mi + fi) % PAGES.length];
        cmp('persistForm', tag, () => N.persistForm(sp, clone(form)));
        OPTS.forEach((o, oi) => {
          if (oi >= 2 && (fi + oi) % 2) return;
          cmp('resolveValues', `${tag} opt #${oi}`, () => withRand(() => N.resolveValues(sp, m, clone(form), mk(), o)));
          seeds += 1;
        });
        cmp('resolveValues', `${tag} no source`, () => withRand(() => N.resolveValues(sp, m, clone(form), undefined)));
        cmp('requiredFailure', tag, () => N.requiredFailure(sp, m, clone(form), mk()));
        required += 1;
        const fps = [undefined, null, { mode: m, values: clone(form) }, { values: clone(form) }, { values: 5 }, 'x',
          { values: { size: { aspect: '16:9', mp: 2, width: 1936, height: 1088 } } }, { values: { size: { aspect: '1:1', mp: 1, width: 1024, height: 1024 } } },
          { values: { size: { mp: 0.5 }, seed: { value: 9, random: true }, count: 5 } }, { values: { size: 5, seed: 3 } },
          { values: Object.fromEntries(ins.map((i) => [i.id, pick([1, 'old', 'm.gguf', ['a'], { aspect: '4:3', mp: 1, width: 1, height: 2 }])])) }];
        fps.forEach((fp, pi) => {
          if ((fi + pi) % 3 === 2) return;
          cmp('reuseForm', `${tag} fromParams #${pi}`, () => N.reuseForm(sp, m, clone(form), clone(fp), mk()));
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

/** pageSpecOk, ownerOf (with migrateId), modeTag, modeLabel, and the small ones: constants, kindOfName, bugText, randomSeed. */
function sectionPages(H, plugins) {
  const N = PageCoreNew;
  const { cmp, withRand, expectNew, clone } = H;
  // constants
  cmp('pages constants', 'FILE_INPUTS, RUNNERS, MIGRATE', () => [N.FILE_INPUTS, N.RUNNERS, N.MIGRATE]);
  cmp('pages constants', 'KINDS', () => Object.keys(N.KINDS).map((k) => [k, String(N.KINDS[k])]));
  // the small functions
  const names = ['a.png', 'A.PNG', 'x/y.jpeg', 'a.jpg', 'a.webp', 'a.gif', 'a.wav', 'a.MP3', 'a.flac', 'a.ogg', 'a.m4a', 'a.opus', 'a.aac', 'a.mp4', 'a.webm', 'a.mov', 'a.png.txt', 'png', '', undefined, null, 5, {}, ['a.png'], 'a.mkv', 'dir.png/x', 'a.jpe'];
  names.forEach((n, i) => cmp('kindOfName', `name #${i}`, () => N.kindOfName(n)));
  const errs = [{ message: 'm', line: 3 }, { message: 'm' }, { message: 'm', line: 0 }, { kind: 'unsupported', message: 'u' }, { kind: 'unsupported' }, 'plain', null, undefined, 5, {}, { line: 2 }, [], new Error('boom'), { message: { a: 1 }, line: 'x' }];
  ['画图', '', undefined, 5, null].forEach((nm, ni) => errs.forEach((e, ei) => cmp('bugText', `name #${ni} error #${ei}`, () => N.bugText(nm, e))));
  cmp('randomSeed', 'stubbed Math.random', () => withRand(() => [N.randomSeed(), N.randomSeed(), N.randomSeed()]));
  expectNew('randomSeed', 'takes the source it is given', N.randomSeed(() => 0.5) === 2 ** 47 && N.randomSeed(() => 0) === 0);
  // pageSpecOk
  const base = { id: 'p', enabled: true, page: { runner: 'comfyui' } };
  const variants = plugins.concat([
    base, { ...base, page: {} }, { ...base, page: { runner: 'http' } }, { ...base, page: { runner: 'openai-chat' } }, { ...base, page: { runner: 'x' } }, { ...base, enabled: false },
    { ...base, page: { legacy: 'moss-gen' } }, { ...base, page: null }, { ...base, page: [] }, { ...base, page: 'x' }, { ...base, problems: ['x'] }, { ...base, problems: [] }, { ...base, problems: 'x' },
    { ...base, page: { runner: '' } }, { ...base, page: { runner: null } }, { id: 'q' }, {}, null, undefined, 5, 'x',
  ]);
  variants.forEach((p, i) => cmp('pageSpecOk', `plugin #${i}`, () => N.pageSpecOk(clone(p))));
  // ownerOf, migrateId, modeTag, modeLabel: with fake pages and plugin lists in the state of the check
  const keepPlugins = state.plugins;
  const mkSpec = (modes) => N.normalizePage({ modes, inputs: [] });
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
    lists.forEach((list, li) => {
      state.plugins = { ...(keepPlugins || {}), plugins: list };
      const look = { get: (id) => fake.get(id), migrate: N.migrateId(enabledPlugins()) };
      paramsList.forEach((params, pi) => itemPlugins.forEach((ip) => {
        const label = `list #${li} params #${pi} item plugin ${ip}`;
        cmp('ownerOf', label, () => N.ownerOf(params, ip, look));
        owners += 1;
        cmp('modeTag', label, () => newTag(N.modeTag({ params, plugin: ip }, look)));
        cmp('modeTag', `${label} (meta)`, () => newTag(N.modeTag({ meta: params, plugin: ip }, look)));
        cmp('modeLabel', label, () => N.modeLabel(ip, params, look));
      }));
      // migrateId on its own: the page that a version 1 picture belongs to
      cmp('migrateId', `list #${li}`, () => N.ownerOf({ v: 1 }, undefined, { get: (id) => fake.get(id), migrate: N.migrateId(enabledPlugins()) }));
    });
  } finally {
    state.plugins = keepPlugins;
  }
  expectNew('ownerOf', 'the sample was large', owners > 500);
  return H.res;
}

/** testInput for a plugin whose page is not open (the branch without a page). */
function sectionTestInput(H, given) {
  const N = PageCoreNew;
  const { cmp, clone, rng, pick } = H;
  const keepPlugins = state.plugins;
  let n = 0;
  try {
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
      const sp = N.normalizePage(p && p.page);
      const modes = [undefined, 'nomode', ''].concat((Array.isArray(sp.modes) ? sp.modes : []).map((m) => m.id));
      modes.forEach((m) => {
        n += 1;
        cmp('testInput', `plugin ${id} mode ${m}`, () => N.testInput(id, m, pluginById(id)));
      });
    });
  } finally {
    state.plugins = keepPlugins;
  }
  H.res.testInputCases = { n, failed: 0, fails: [] };
  return H.res;
}

/** stageState, statusText, verdictText, formatValue, genericRows, freeTexts, rowKind. */
function sectionSide(H, given, nGen) {
  const N = PageCoreNew;
  const { cmp, rng, pick, clone, PAGES } = H;
  // stageState
  const items = (k) => Array.from({ length: k }, (_, i) => ({ path: `p${i}`, name: `n${i}` }));
  const jobSets = [[], [{ status: 'done' }], [{ status: 'queued' }], [{ status: 'running' }, { status: 'queued' }], [{ status: 'queued' }, { status: 'running' }], [{ status: 'error' }, { status: 'queued' }]];
  [0, 1, 3].forEach((k) => jobSets.forEach((jobs, ji) => {
    [null, undefined, '', 'p0', 'p1', 'zz', 0].forEach((sel) => {
      cmp('stageState', `${k} items jobs #${ji} selected ${sel}`, () => N.stageState({ waitingItems: () => items(k), jobs: () => clone(jobs), selected: () => sel }));
    });
  }));
  // statusText and verdictText
  const files = [undefined, null, {}, { subfolder: 'gen/new/x' }, { subfolder: 'gen/new' }, { subfolder: 'gen/newer' }, { subfolder: 'gen/old' }, { subfolder: 'gen/new/x', verdict: 'keep' }, { subfolder: 'gen/new/x', verdict: 'discard' },
    { subfolder: 'gen/new/x', verdict: 'x' }, { subfolder: 'gen/new/x', gone: true }, { subfolder: 'gen/new/x', verdict: '', gone: 1 }, { subfolder: 5 }, { subfolder: 'x', verdict: 'keep' }];
  ['图片', '声音', undefined, '', null].forEach((noun) => files.forEach((f, fi) => cmp('verdictText', `noun ${noun} file #${fi}`, () => N.verdictText(f, noun))));
  const statuses = ['queued', 'running', 'done', 'error', 'cancelled', 'lost', 'weird', undefined, null, 5, ''];
  statuses.forEach((status) => [undefined, '采样', 5].forEach((stage) => [undefined, 0, 20].forEach((max) => [undefined, 3].forEach((value) => [undefined, 0, 1000].forEach((started) => [undefined, 1000, 5400, 999].forEach((ended) => {
    [undefined, [], [{ subfolder: 'gen/new/a' }], [{ subfolder: 'gen/new/a', verdict: 'keep' }], null].forEach((fl) => [undefined, '声音'].forEach((noun) => [undefined, 'boom'].forEach((error) => {
      const j = { status, stage, max, value, started, ended, files: fl, error };
      cmp('statusText', `${JSON.stringify(j)} noun ${noun}`, () => N.statusText(clone(j), noun));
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
    cmp('formatValue', `spec ${JSON.stringify(spec)} value #${vi} page ${pi}`, () => N.formatValue({ id: 'x', ...spec }, clone(v), mk(), 'm'));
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
    const sp = N.normalizePage(clone(d));
    const mids = (Array.isArray(sp.modes) ? sp.modes.map((m) => m.id) : []).concat(['nomode', undefined]);
    mids.forEach((m, mi) => {
      const ins = N.modeInputs(sp, m);
      for (let k = 0; k < 4; k++) {
        const form = {};
        ins.forEach((i) => { if (rng() < 0.8) form[i.id] = typed(i); });
        const meta = pick([{ mode: m, ...form }, { mode: m, form, ...(rng() < 0.5 ? { prompt: pick(['pp', ' ', '']) } : {}) }, { mode: m, form: 5, ...form }]);
        const mk = PAGES[(di + mi + k) % PAGES.length];
        const mkPage = () => ({ spec: sp, modeById: (id) => (sp.modes || []).find((x) => x.id === id) || null, ...mk() });
        cmp('genericRows', `def ${di} mode ${m} #${k}`, () => N.genericRows(mkPage(), clone(meta)));
        cmp('freeTexts', `def ${di} mode ${m} #${k}`, () => [...N.freeTexts(mkPage(), clone(meta))]);
        rows += 1;
      }
    });
  });
  // rowKind
  const texts = [new Set(), new Set(['free']), new Set(['x'.repeat(30)])];
  const rv = ['free', 'a\nb', 'short', 'x'.repeat(20), 'x'.repeat(21), 'x'.repeat(30), 'x'.repeat(160), 'x'.repeat(161), '字'.repeat(10), '字'.repeat(11), '字'.repeat(80), '字'.repeat(81), '', '😀'.repeat(60), '😀'.repeat(81), '⹿'.repeat(21), '⺀'.repeat(11)];
  texts.forEach((t, ti) => rv.forEach((v, vi) => cmp('rowKind', `texts #${ti} value #${vi}`, () => N.rowKind(t, v))));
  rv.concat([5, null, undefined]).forEach((v, vi) => cmp('rowKind', `value #${vi} (not a string)`, () => N.rowKind(new Set(), v)));
  H.res.sideRows = { n: rows, failed: 0, fails: [] };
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
const call = (name, seed, rec, recording, fn, ...args) =>
  `(() => { const H = (${helpers.toString()})(${seed}, ${JSON.stringify(name)}, ${JSON.stringify(rec)}, ${recording ? 'true' : 'false'}); ${[genDef, sectionSpec, sectionType, specsOf, sectionLoad, sectionDefaults, sectionMachines, sectionLayout, sectionFields, sectionUnported, structValues, sectionInputs, sectionParts, formsOf, sectionState, sectionPages, sectionTestInput, sectionSide].map((f) => f.toString()).join('\n')}\n` +
  `return H.finish((${fn.toString()})(H, ${args.map((a) => JSON.stringify(a)).join(', ')})); })()`;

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
let recordedOk = false;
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
  const { plugins, machines, accounts } = golden.input;
  const pluginList = plugins.plugins || [];
  const pluginPages = pluginList.map((p) => p.page);
  const pluginIds = pluginList.map((p) => p.id);
  const b = await browser(0, { width: 1200, height: 900 });
  browserHandle = b;
  const { send, ev } = b;
  // the state the sections read: what the panel kept of the plugins, the machines and the accounts (the recording's input)
  await ev(`window.state = { plugins: ${JSON.stringify(plugins)}, machines: ${JSON.stringify(machines)}, accounts: ${JSON.stringify(accounts)} };
    window.pluginList = () => (state.plugins ? state.plugins.plugins : []);
    window.pluginById = (id) => pluginList().find((p) => p.id === id) || null;
    window.enabledPlugins = () => {
      const rank = (p) => { const i = ['image', 'chat', 'speech'].indexOf(p.kind); return i < 0 ? 3 : i; };
      return pluginList().filter((p) => p.enabled).sort((a, b) => rank(a) - rank(b) || String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh'));
    };
    true`);
  const injected = await ev(`${readFileSync(NEW_JS, 'utf8')}\n;typeof PageCoreNew === 'object' && typeof PageCoreNew.normalizePage === 'function'`);
  check('the new module is in the page', injected === true);
  if (RECORD && injected !== true) throw new Error('the new module is not in the page');

  // the definitions: the plugins', the handwritten ones; the generator's are made in the page (the same seed each time)
  // (a handwritten `undefined` goes through JSON as null; the spec section adds a real undefined itself)
  const run = async (name, seed, fn, ...args) => {
    const t0 = Date.now();
    const got = await ev(call(name, seed, golden.sections[name] || null, RECORD, fn, ...args));
    if (got.rec) renewed.sections[name] = got.rec;
    mergeRes(got.res, name);
    console.log(`  ${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  };

  const given = [...pluginPages, ...handwritten];
  await run('spec', SEED + 2, sectionSpec, given, 160);
  for (const type of ['text', 'textarea', 'toggle']) await run(`values ${type}`, SEED + 3, sectionType, type, specsOf(type), 40, 3);
  // number and select: the specs are made in the page (the products are large) and sent back in slices
  const numSpecs = await ev(`(${specsOf.toString()})('number')`);
  for (let i = 0; i < numSpecs.length; i += 150) await run(`values number ${i}`, SEED + 4 + i, sectionType, 'number', numSpecs.slice(i, i + 150), 40, 3);
  const selSpecs = await ev(`(${specsOf.toString()})('select')`);
  for (let i = 0; i < selSpecs.length; i += 100) await run(`values select ${i}`, SEED + 5 + i, sectionType, 'select', selSpecs.slice(i, i + 100), 0, 12);
  await run('loadForm', SEED + 6, sectionLoad, given, 90);
  await run('defaults', SEED + 7, sectionDefaults);
  await run('machines', SEED + 8, sectionMachines, pluginIds);
  await run('layout', SEED + 9, sectionLayout, given, 90);
  await run('fields', SEED + 11, sectionFields);
  await run('unported', SEED + 10, sectionUnported);
  await run('inputs', SEED + 12, sectionInputs);
  await run('parts', SEED + 13, sectionParts);
  await run('state', SEED + 14, sectionState, given, 60);
  await run('pages', SEED + 15, sectionPages, pluginList);
  await run('testInput', SEED + 16, sectionTestInput, given);
  await run('side', SEED + 17, sectionSide, given, 40);
  writeFileSync(join(OUT, 'result.json'), JSON.stringify(merged, null, 1));
  if (RECORD) {
    writeFileSync(GOLDEN, JSON.stringify(renewed, null, 1) + '\n');
    const cases = Object.values(renewed.sections).reduce((n, sec) => n + Object.values(sec.cats).reduce((m, c) => m + c.n, 0), 0);
    console.log(`recorded ${Object.keys(renewed.sections).length} sections, ${cases} cases to web/golden/pagecore.json`);
    recordedOk = true;
  } else {

  const info = new Set(['loadFormUsed', 'layoutForms', 'layoutHiddenParts', 'layoutGroups', 'layoutAdvanced', 'partsSeen', 'stateRandomSeeds', 'stateRequired', 'stateReuse', 'testInputCases', 'sideRows']);
  let total = 0;
  for (const [cat, r] of Object.entries(merged)) {
    if (info.has(cat)) { console.log(`  ${cat}: ${r.n}`); continue; }
    total += r.n;
    // ok: how many of them the old function answered with a value (the rest threw, in both), as recorded
    check(`${cat} (${r.n} comparisons, ${r.ok || 0} with a value)`, r.failed === 0 && r.n > 0, `${r.failed} differ: ${r.fails.join(' ;; ')}`);
  }
  check('the layout check saw hidden parts, groups and advanced details', merged.layoutHiddenParts.n > 0 && merged.layoutGroups.n > 0 && merged.layoutAdvanced.n > 0 && merged.loadFormUsed.n > 0);
  check('the page raised no error', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
  console.log(`  comparisons in all: ${total}; plugins: ${pluginList.length}`);
  }
} catch (e) {
  check('the check ran to its end', false, e && e.stack ? e.stack : String(e));
} finally {
  if (browserHandle) browserHandle.close();
  exit = RECORD ? (recordedOk ? 0 : 1) : summary() ? 0 : 1;
  void results;
}
process.exit(exit);
