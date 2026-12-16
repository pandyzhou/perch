// Golden test of the MOSS plugin's build.js: the image page as it was before the plugin pages (static/gen.js,
// kept here as old-gen.js) against plugins/moss-image/build.js, over a matrix of forms.
//
// Old side: gen.js in a vm context, DOM and network stubbed; the real genLoadSaved() + genGenerate()
// run, so genResolveModels, genMissing, genParams, genGraph, the seeds and the count are that page's code.
// New side: the same saved form goes through the page generator's own rules (the React front end's
// web/src/lib/page, built by web/vite.page.config.ts, via pagegen_adapter.mjs) into build.js, loaded after static/buildbox-prelude.js in another
// vm context. Then: graphs node by node, progress labels (after page.progress.stages), PNG params
// (meta without `plugin`), preview, refusals (required, validate, missing models); describe() against
// genParamRows(); fromParams() + the reuse rules against genApplyParams(). A deliberate change since is an
// expected difference, listed with its reason; the section marks (§, D16) point to design notes kept outside
// the repository.
//
// Usage (from any folder):
//   node parity_graph.mjs [--repo <checkout>] [--verbose] [--only <text>] [--dump]
//     --verbose   print every case, not only the ones that differ
//     --only      run the cases whose name contains <text>
//     --dump      print both sides of each case as JSON (use with --only)
// Exit code: 0 when every difference is an expected one (listed with its reason), 1 otherwise.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
// the generator's rules: the page logic of web/src/lib/page (build it first: cd web && npx vite build --config vite.page.config.ts)
const GENERATOR = './pagegen_adapter.mjs';
const { migrate, loadForm, resolveValues, requiredFailure, reuse, modeInputs, buildPage } = await import(GENERATOR);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
const REPO = opt('--repo', path.resolve(HERE, '..', '..'));
const VERBOSE = flag('--verbose');
const DUMP = flag('--dump');
const ONLY = opt('--only', null);

// ---------- inputs ----------

const GEN_JS = path.join(HERE, 'old-gen.js');
const PLUGIN_DIR = path.join(REPO, 'plugins', 'moss-image');
const MANIFEST = yaml.load(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.yaml'), 'utf8'));
const PAGE = MANIFEST.page;
const BUILD_SRC = fs.readFileSync(path.join(PLUGIN_DIR, PAGE.build || 'build.js'), 'utf8');
const STAGES = (PAGE.progress && PAGE.progress.stages) || {};
const PROMPT_ID = (PAGE.inputs.find((i) => i.prompt === true) || { id: 'prompt' }).id;

// ---------- fixtures ----------

const PLUGIN = 'moss-image';
const MACHINE = 'acct/sess';
const STAMP = '20261212-153000-k3f';
const EDIT = 'moss_image_edit_lora_rank_64_bf16.safetensors';
const CTL = 'moss_image_color_depth_control.safetensors';
const MOGE = 'moge_3_vitg_fp16.safetensors';
const STYLE = 'style21-lokr-f8-step18500-comfy.safetensors';
const LINE = 'anime/lineart.safetensors';
const DETAIL = 'detail_tweaker.safetensors';
/** What the machine has: model folders and node options (base_bf16 first: the G7 fallback shows). */
const LISTS = {
  loras: [CTL, EDIT, STYLE, LINE, DETAIL],
  unets: ['moss_image_base_bf16.safetensors', 'moss_image_sft_bf16.safetensors', 'moss_image_sft_int8_convrot.safetensors'],
  clips: ['Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors', 'qwen3.5_9b_int8_convrot.safetensors', 'umt5_xxl_fp8.safetensors'],
  vaes: ['ae.safetensors', 'flux2-vae.safetensors', 'flux2-vae_small.safetensors'],
  samplers: ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_2m_sde', 'er_sde', 'deis'],
  schedulers: ['simple', 'normal', 'karras', 'beta'],
  moge: [MOGE],
};
/** The plugin's extra_models setting: names and trigger words of LoRAs. */
const EXTRA = [
  { id: 'civitai-1', name: 'Style 21 | LoKr f8', filename: STYLE, folder: 'loras', trained_words: ['<|artist|>moebius<|/artist|>', 'flat colors'] },
  { id: 'civitai-2', name: 'Lineart · anime', filename: 'lineart.safetensors', folder: 'loras', trained_words: ['lineart'] },
];
const PICS = ['cg_00a1b2c3d4e5f601.png', 'refs/cg_00a1b2c3d4e5f602.jpg', 'cg_00a1b2c3d4e5f603.webp', 'cg_00a1b2c3d4e5f604.png'];
const pics = (n) => PICS.slice(0, n);

/** InstanceView.env (§7.4): machine.env plus the variant's env, from plugin.yaml. */
function envOf(variant, extra) {
  const v = MANIFEST.variants.find((x) => x.id === variant);
  const env = { ...(MANIFEST.machine.env || {}), ...((v && v.env) || {}) };
  if (extra === 'stage1') {
    // a machine deployed with plugin 1.0.0: its env lacks the three background names
    delete env.MOSS_EDIT_LORA;
    delete env.MOSS_CTL_LORA;
    delete env.MOSS_MOGE;
  } else if (extra) {
    Object.assign(env, extra);
  }
  return env;
}
const variantName = (variant) => (MANIFEST.variants.find((x) => x.id === variant) || {}).name || variant;

/** A deterministic stand-in for random seeds, the same on both sides. */
function seeds() {
  let n = 0;
  return () => { n += 1; return 7000000000 + n * 1111; };
}

// ---------- the old page (gen.js) ----------

function universal() {
  const target = function () {};
  const proxy = new Proxy(target, {
    get(t, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === Symbol.iterator) return function* empty() {};
      if (prop === 'then') return undefined;
      if (prop === 'length') return 0;
      return proxy;
    },
    set() { return true; },
    apply() { return proxy; },
    construct() { return proxy; },
  });
  return proxy;
}

function store() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
  };
}

// Replaces the parts of gen.js that reach the DOM, the network, the clock or chance.
const OLD_STUBS = `
genReady = function () { return true; };
genLoadMeta = async function () {};
genSetHint = function () {};
genSaveForms = function () {};
genSaveJobs = function () {};
genSaveJobsSoon = function () {};
genRenderForm = function () {};
genRenderJobs = function () {};
genRenderStage = function () {};
genRenderModes = function () {};
genConnectWs = function () {};
genShowPage = function () {};
genSetMode = function (m) { GEN.mode = m; };
genStamp = function () { return __T.stamp; };
// genRandSeed is a const: feed it through Math.random (an integer / 2^48 * 2^48 is exact)
Math.random = function () { return __T.rand() / 281474976710656; };
genComfy = async function (method, path, body) {
  __T.posts.push(JSON.stringify({ method: method, path: path, body: body }));
  return { prompt_id: 'job' + __T.posts.length, number: __T.posts.length };
};
`;

function oldPage() {
  const raw = fs.readFileSync(GEN_JS, 'utf8');
  // genInit() wires the page's DOM; the test drives the functions directly
  const src = raw.replace(/\ngenInit\(\);\s*$/, '\n');
  if (src === raw) throw new Error('gen.js: the final genInit(); call was not found');
  const any = universal();
  const box = {
    console,
    localStorage: store(),
    sessionStorage: store(),
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    document: any,
    window: any,
    location: any,
    history: any,
    navigator: any,
    $: () => any,
    $$: () => [],
    state: { machines: [] },
    machineKey: (a, n) => `${a}/${n}`,
    pluginById: (id) => (id === PLUGIN ? {
      id: PLUGIN, name: MANIFEST.name, web_ui: { title: 'ComfyUI' },
      settings_schema: [{ id: 'extra_models', type: 'models' }], settings: { extra_models: EXTRA },
    } : null),
    toast: () => {},
    __T: { stamp: STAMP, rand: seeds(), posts: [], meta: '{}', p: 'null' },
  };
  vm.createContext(box);
  vm.runInContext(src, box, { filename: 'gen.js' });
  vm.runInContext(OLD_STUBS, box, { filename: 'old-stubs.js' });
  return box;
}

function oldSetMachine(old, variant) {
  const [account, session] = MACHINE.split('/');
  old.state.machines = [{
    account, session, label: 'GPU L4',
    instances: [{ plugin: PLUGIN, phase: 'ready', connected: true, variant, variant_name: variantName(variant) }],
  }];
}

function oldSave(old, mode, saved, pictures) {
  old.localStorage.setItem('cg-gen', JSON.stringify({ mode, forms: { [mode]: saved }, inputs: pictures ? { [mode]: pictures } : {} }));
}

/** genGenerate() on a saved form: what it posts, or the error it refuses with. */
async function runOld(old, c, lists) {
  oldSetMachine(old, c.oldVariant || c.variant);
  // 2026-12-13: the generation no longer expands the prompt (提示词增强 gave way to the prompt box's 扩写),
  // so the old page is compared with its enhancement off
  oldSave(old, c.mode, { ...c.saved, enhance: false }, c.pictures);
  old.__T.posts = [];
  old.__T.rand = seeds();
  // genLoadMeta stores a list it could not read as []
  old.__T.meta = JSON.stringify({
    loras: lists.loras || [], unets: lists.unets || [], clips: lists.clips || [], vaes: lists.vaes || [],
    geo: lists.moge || [], samplers: lists.samplers || [], schedulers: lists.schedulers || [],
  });
  vm.runInContext(`GEN.plugin = '${PLUGIN}'; GEN.machine = '${MACHINE}'; GEN.jobs = []; GEN.early = new Map();
    GEN.submitting = false; genLoadSaved(); GEN.meta = JSON.parse(__T.meta); GEN.metaAt = Date.now();`, old);
  let refused = null;
  try {
    await vm.runInContext('genGenerate()', old);
  } catch (e) {
    refused = String(e && e.message);
  }
  const posts = old.__T.posts.map((s) => JSON.parse(s));
  const jobs = JSON.parse(vm.runInContext('JSON.stringify(GEN.jobs)', old)).reverse(); // newest first
  return {
    refused,
    jobs: posts.map((p, k) => ({
      graph: p.body.prompt,
      meta: p.body.extra_data.extra_pnginfo.colab_grabber,
      preview: p.body.extra_data.preview_method,
      labels: jobs[k].labels,
    })),
  };
}

// ---------- build.js in its sandbox ----------

function loadBox(preludePath, preludeName) {
  const box = {
    postMessage() {}, addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, console,
  };
  vm.createContext(box);
  vm.runInContext('var self = globalThis;', box);
  vm.runInContext(fs.readFileSync(preludePath, 'utf8'), box, { filename: preludeName });
  return box;
}

function newBox() {
  const box = loadBox(path.join(REPO, 'static', 'buildbox-prelude.js'), 'buildbox-prelude.js');
  const used = 'static/buildbox-prelude.js';
  const lacking = ['error', 'graph', 'clamp', 'missing', 'label', 'basename']
    .filter((h) => vm.runInContext(`typeof cg.${h}`, box) !== 'function');
  vm.runInContext(BUILD_SRC, box, { filename: 'build.js' });
  return { box, used, lacking };
}

function call(box, fn, ...args) {
  box.__in = JSON.stringify(args);
  const s = vm.runInContext(`JSON.stringify(${fn}.apply(null, JSON.parse(__in)))`, box, { timeout: 2000, filename: 'call.js' });
  return s === undefined ? undefined : JSON.parse(s);
}

function baseCtx(env, lists, variant) {
  return {
    plugin: PLUGIN,
    page: buildPage ? buildPage(PAGE) : PAGE, // what the page passes: the normalized spec
    machine: { label: 'GPU L4', vram_gb: 22.5, variant, variant_name: variantName(variant), env },
    lists,
    settings: { extra_models: EXTRA },
    dry: false,
  };
}

/** The generator's submit (§2.7, §3.8, N3) and the runner's job record (§4.2.3), emulated. */
function runNew(box, c, env, lists) {
  const st = migrate(PAGE, { mode: c.mode, forms: { [c.mode]: c.saved }, inputs: c.pictures ? { [c.mode]: c.pictures } : {} });
  const mode = st.mode;
  const form = loadForm(PAGE, mode, st.forms[mode]);
  const failed = requiredFailure(PAGE, mode, form);
  if (failed) return { refused: failed.message, jobs: [] };
  const rand = seeds();
  const values0 = resolveValues(PAGE, mode, form, { env, lists, index: 0, rand });
  const count = values0.count || 1;
  const base = baseCtx(env, lists, c.variant);
  const jobs = [];
  for (let k = 0; k < count; k += 1) {
    const values = k === 0 ? values0 : resolveValues(PAGE, mode, form, { env, lists, index: k, rand });
    const ctx = { ...base, job: { index: k, count, prefix: `gen/new/${mode}_${STAMP}`, stamp: STAMP } };
    if (k === 0) {
      const v = call(box, 'validate', { mode, values }, ctx) || [];
      if (v.length) return { refused: v[0].message, jobs: [] };
    }
    const built = call(box, 'build', { mode, values }, ctx);
    if (k === 0 && built.missing && built.missing.length) {
      return { refused: built.missing_note || `机器上没有这些模型：${built.missing.join('、')}`, jobs: [] };
    }
    const meta = { ...built.meta };
    if (meta.plugin === undefined) meta.plugin = PLUGIN;
    if (meta.mode === undefined) meta.mode = mode;
    if (meta.prompt === undefined) meta.prompt = values[PROMPT_ID];
    const labels = {};
    Object.entries(built.prompt).forEach(([id, node]) => {
      labels[id] = (built.labels && built.labels[id]) || STAGES[node.class_type] || node.class_type;
    });
    jobs.push({ graph: built.prompt, meta, labels, preview: built.preview === false ? 'none' : 'latent2rgb', outputs: built.outputs || {}, size: JSON.stringify(built).length });
  }
  return { refused: null, jobs };
}

// ---------- comparing ----------

const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

function diff(a, b, p, out) {
  if (Object.is(a, b)) return;
  const ta = kind(a);
  if (ta !== kind(b)) { out.push({ path: p, old: a, new: b }); return; }
  if (ta === 'array') {
    if (a.length !== b.length) { out.push({ path: p, old: a, new: b }); return; }
    a.forEach((x, i) => diff(x, b[i], `${p}.${i}`, out));
    return;
  }
  if (ta === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    ka.filter((k) => !(k in b)).forEach((k) => out.push({ path: `${p}.${k}`, old: a[k], new: undefined }));
    kb.filter((k) => !(k in a)).forEach((k) => out.push({ path: `${p}.${k}`, old: undefined, new: b[k] }));
    const common = ka.filter((k) => k in b);
    common.forEach((k) => diff(a[k], b[k], `${p}.${k}`, out));
    const orderB = kb.filter((k) => k in a);
    if (common.join('\u0000') !== orderB.join('\u0000')) out.push({ path: `${p}.(key order)`, old: common.join(','), new: orderB.join(',') });
    return;
  }
  out.push({ path: p, old: a, new: b });
}

function diffGraph(a, b, p, out) {
  const ids = [...new Set(Object.keys(a).concat(Object.keys(b)))].sort((x, y) => Number(x) - Number(y));
  ids.forEach((id) => {
    if (!a[id] || !b[id]) {
      out.push({ path: `${p}.${id}`, old: a[id] && a[id].class_type, new: b[id] && b[id].class_type });
      return;
    }
    diff(a[id].class_type, b[id].class_type, `${p}.${id}.class_type`, out);
    diff(a[id].inputs, b[id].inputs, `${p}.${id}.inputs`, out);
  });
}

function compareRuns(o, n) {
  const out = [];
  if (o.refused !== n.refused) out.push({ path: 'refused', old: o.refused, new: n.refused });
  if (o.jobs.length !== n.jobs.length) out.push({ path: 'jobs', old: o.jobs.length, new: n.jobs.length });
  for (let k = 0; k < Math.min(o.jobs.length, n.jobs.length); k += 1) {
    const oj = o.jobs[k];
    const nj = n.jobs[k];
    diffGraph(oj.graph, nj.graph, `job${k}.graph`, out);
    diff(oj.labels, nj.labels, `job${k}.labels`, out);
    const meta = { ...nj.meta };
    if (meta.plugin !== PLUGIN) out.push({ path: `job${k}.meta.plugin`, old: PLUGIN, new: meta.plugin });
    delete meta.plugin; // §10.4: compared without the plugin key the runner adds
    const om = { ...oj.meta };
    delete om.enhance; // the new params have no 提示词增强 (2026-12-13)
    diff(om, meta, `job${k}.meta`, out);
    diff(oj.preview, nj.preview, `job${k}.preview`, out);
    const shown = Object.keys(oj.graph).find((id) => oj.graph[id].class_type === 'PreviewAny') || null;
    diff(shown, (nj.outputs && nj.outputs.enhanced) || null, `job${k}.outputs.enhanced`, out);
    if (JSON.stringify(nj.meta).length > 64 * 1024) out.push({ path: `job${k}.meta (size)`, old: '<= 64 KB', new: JSON.stringify(nj.meta).length });
  }
  return out;
}

/** An expected path pattern: segments split at dots, `*` matches one segment; the job prefix is implied. */
function matches(pattern, p) {
  const rel = p.replace(/^job\d+\./, '');
  const re = new RegExp(`^${pattern.split('.').map((s) => (s === '*' ? '[^.]+' : s.replace(/[\\^$+?()[\]{}|]/g, '\\$&'))).join('\\.')}$`);
  return re.test(rel) || re.test(p);
}

const show = (v) => {
  const s = v === undefined ? 'undefined' : JSON.stringify(v);
  return s.length > 110 ? `${s.slice(0, 107)}...` : s;
};

// ---------- the matrix ----------

const MODES = PAGE.modes.map((m) => m.id);
const SIZE = PAGE.inputs.find((i) => i.type === 'size');
const ASPECTS = SIZE.aspects;
const MPS = SIZE.megapixels.map((m) => m.value);
const SAMPLERS = PAGE.inputs.find((i) => i.id === 'sampler').options.map((o) => (typeof o === 'string' ? o : o.value));
const SCHEDULERS = PAGE.inputs.find((i) => i.id === 'scheduler').options.map((o) => (typeof o === 'string' ? o : o.value));
const P = 'a lighthouse on a cliff at dusk，雨后的海面泛着光';
const NEEDS_PICTURES = new Set(['edit', 'control', 'img2img']);

const LORA_SETS = {
  'no LoRA': [],
  '1 LoRA': [{ name: STYLE, strength: 0.9 }],
  '2 LoRAs': [{ name: STYLE, strength: 0.9 }, { name: LINE, strength: -0.5 }],
  '4 LoRAs': [{ name: STYLE, strength: 1 }, { name: LINE, strength: 0.25 }, { name: DETAIL, strength: 1.5 }, { name: CTL, strength: 0.3 }],
  'LoRA strengths 5 and -5': [{ name: DETAIL, strength: 5 }, { name: LINE, strength: -5 }],
  'LoRA row without a name': [{ name: '', strength: 1 }, { name: DETAIL, strength: 0.7 }],
};

function matrix() {
  const out = [];
  const add = (o) => {
    const c = { variant: 'quality', saved: {}, ...o };
    if (c.pictures === undefined && NEEDS_PICTURES.has(c.mode)) c.pictures = pics(1);
    out.push(c);
  };
  for (const variant of ['standard', 'quality']) {
    const V = (o) => add({ ...o, variant, name: `${variant} · ${o.name}` });
    // nothing saved but the prompt: every default of every mode
    MODES.forEach((mode) => V({ name: `${mode} defaults`, mode, saved: { prompt: P }, pictures: NEEDS_PICTURES.has(mode) ? pics(mode === 'edit' ? 3 : 1) : undefined }));
    // t2i: each ratio at each 清晰度; custom sizes within 256-2048
    ASPECTS.forEach((aspect) => MPS.forEach((mp) => V({ name: `t2i ${aspect} ${mp} MP`, mode: 't2i', saved: { prompt: P, aspect, mp } })));
    [[1000, 700], [256, 2048], [1500, 1501], [2048, 2048], [777, 333]].forEach(([width, height]) => V({
      name: `t2i custom ${width}x${height}`, mode: 't2i', saved: { prompt: P, aspect: 'custom', width, height, mp: 2 },
    }));
    // the picture modes: each 清晰度 (an aspect saved there is not used)
    ['edit', 'control', 'img2img'].forEach((mode) => MPS.forEach((mp) => V({ name: `${mode} ${mp} MP`, mode, saved: { prompt: P, mp, aspect: '16:9' } })));
    // enhancement on and off (an edit form may hold true: the edit graph never enhances)
    MODES.forEach((mode) => [true, false].forEach((enhance) => V({ name: `${mode} enhance ${enhance ? 'on' : 'off'}`, mode, saved: { prompt: P, enhance } })));
    // SLG on and off; layers empty, blank, spaced, several; end at and beyond its edges
    MODES.forEach((mode) => {
      [true, false].forEach((slg) => V({ name: `${mode} slg ${slg ? 'on' : 'off'}`, mode, saved: { prompt: P, slg } }));
      ['', '   ', ' 7, 8 ', '20,21,22'].forEach((slgLayers) => V({ name: `${mode} slg layers ${JSON.stringify(slgLayers)}`, mode, saved: { prompt: P, slg: true, slgLayers } }));
      [0.01, 0.05, 0.35, 1, 1.5].forEach((slgEnd) => V({ name: `${mode} slg end ${slgEnd}`, mode, saved: { prompt: P, slg: true, slgEnd } }));
    });
    // LoRAs
    MODES.forEach((mode) => Object.entries(LORA_SETS).forEach(([k, loras]) => V({ name: `${mode} ${k}`, mode, saved: { prompt: P, loras } })));
    // samplers and schedulers; control samples ER-SDE through its own node
    ['t2i', 'control', 'img2img'].forEach((mode) => SAMPLERS.forEach((sampler) => V({ name: `${mode} sampler ${sampler}`, mode, saved: { prompt: P, sampler } })));
    ['t2i', 'control'].forEach((mode) => SCHEDULERS.forEach((scheduler) => V({ name: `${mode} scheduler ${scheduler}`, mode, saved: { prompt: P, scheduler } })));
    V({ name: 'control sampler deis / karras (kept from before the short lists)', mode: 'control', saved: { prompt: P, sampler: 'deis', scheduler: 'karras' } });
    V({ name: 'edit sampler er_sde', mode: 'edit', saved: { prompt: P, sampler: 'er_sde', scheduler: 'beta' } });
    // edit with 1-3 pictures, and 4 saved (cut to 3); the edit LoRA's strength
    [1, 2, 3, 4].forEach((n) => V({ name: `edit ${n} pictures saved`, mode: 'edit', saved: { prompt: P }, pictures: pics(n) }));
    [0, 0.5, 1, 1.35, 2, 5].forEach((editStrength) => V({ name: `edit strength ${editStrength}`, mode: 'edit', saved: { prompt: P, editStrength }, pictures: pics(2) }));
    // control: strength, end, shift and their edges; 2 pictures saved (cut to 1)
    [[1, 0.6, 5], [0, 0.05, 0], [3, 1, 20], [5, 0.01, 25], [1.25, 0.45, 3.3]].forEach(([ctlStrength, ctlEnd, shift]) => V({
      name: `control strength ${ctlStrength} end ${ctlEnd} shift ${shift}`, mode: 'control', saved: { prompt: P, ctlStrength, ctlEnd, shift },
    }));
    V({ name: 'control 2 pictures saved', mode: 'control', saved: { prompt: P }, pictures: pics(2) });
    // img2img: 重绘幅度 and its edges
    [0, 0.05, 0.35, 0.6, 1, 1.5].forEach((denoise) => V({ name: `img2img denoise ${denoise}`, mode: 'img2img', saved: { prompt: P, denoise } }));
    // models: explicit picks, a retired pick saved, followed files
    const explicit = { unet: 'moss_image_base_bf16.safetensors', clip: 'qwen3.5_9b_int8_convrot.safetensors', vae: 'ae.safetensors' };
    MODES.forEach((mode) => V({ name: `${mode} models picked`, mode, saved: { prompt: P, ...explicit } }));
    V({ name: 't2i retired text encoder saved (back to 跟随部署设置)', mode: 't2i', saved: { prompt: P, clip: 'qwen3.5_9b_w4a8_gptq.safetensors' } });
    V({ name: 't2i deployed files picked by name', mode: 't2i', saved: { prompt: P, vae: 'flux2-vae.safetensors', unet: 'moss_image_sft_int8_convrot.safetensors' } });
    // numbers at and beyond their edges
    [[0, -1], [101, 21], [1, 0], [100, 20], [25.4, 2.55], [25.6, 7.25]].forEach(([steps, cfg]) => ['t2i', 'edit', 'control'].forEach((mode) => V({
      name: `${mode} steps ${steps} cfg ${cfg}`, mode, saved: { prompt: P, steps, cfg },
    })));
    // seeds and count
    V({ name: 't2i fixed seed, 2 pictures', mode: 't2i', saved: { prompt: P, seed: 123456789, seedRandom: false, count: 2 } });
    V({ name: 'control fixed seed, 3 pictures', mode: 'control', saved: { prompt: P, seed: 42, seedRandom: false, count: 3 } });
    V({ name: 'edit fixed seed 0, 2 pictures', mode: 'edit', saved: { prompt: P, seed: 0, seedRandom: false, count: 2 } });
    V({ name: 't2i seed beyond 2^52', mode: 't2i', saved: { prompt: P, seed: 2 ** 52 + 5, seedRandom: false } });
    V({ name: 't2i seed -3', mode: 't2i', saved: { prompt: P, seed: -3, seedRandom: false } });
    V({ name: 't2i seed 1.7', mode: 't2i', saved: { prompt: P, seed: 1.7, seedRandom: false, count: 2 } });
    V({ name: 't2i random seed, 3 pictures', mode: 't2i', saved: { prompt: P, seedRandom: true, count: 3 } });
    V({ name: 'img2img random seed, 2 pictures', mode: 'img2img', saved: { prompt: P, seedRandom: true, count: 2 } });
    V({ name: 't2i count 9 (8 at most)', mode: 't2i', saved: { prompt: P, seed: 5, seedRandom: false, count: 9 } });
    V({ name: 't2i count 0 (1 at least)', mode: 't2i', saved: { prompt: P, seed: 5, seedRandom: false, count: 0 } });
    // preview, spaces around the texts, an empty negative
    ['t2i', 'edit'].forEach((mode) => V({ name: `${mode} preview off`, mode, saved: { prompt: P, preview: false } }));
    V({ name: 't2i prompt and negative with spaces around', mode: 't2i', saved: { prompt: `  ${P}\n `, negative: '  blurry, lowres  ' } });
    V({ name: 'edit prompt with spaces around', mode: 'edit', saved: { prompt: `\t${P} ` } });
    V({ name: 'img2img empty negative', mode: 'img2img', saved: { prompt: P, negative: '' } });
    // a full form as the old page saved it (every key present), several settings at once
    V({
      name: 't2i full saved form', mode: 't2i',
      saved: {
        prompt: P, negative: 'text, logo', aspect: '3:2', mp: 1.5, width: 1024, height: 1024, seed: 99, seedRandom: false, count: 2,
        preview: true, unet: '', clip: '', vae: '', loras: [{ name: STYLE, strength: 0.8 }], steps: 30, cfg: 3.5, sampler: 'dpmpp_2m',
        scheduler: 'beta', slg: true, slgLayers: '21', slgEnd: 0.7, enhance: true,
      },
    });
  }

  // what the machine has
  add({ name: 'followed DiT not on the machine: the first file offered', mode: 't2i', saved: { prompt: P }, lists: { unets: ['moss_image_base_bf16.safetensors', 'zimage.safetensors'] } });
  add({ name: 'no VAE matches flux2: every file offered', mode: 't2i', saved: { prompt: P }, lists: { vaes: ['ae.safetensors', 'sdxl_vae.safetensors'] } });
  add({ name: 'empty text encoder folder', mode: 't2i', saved: { prompt: P }, lists: { clips: [] } });
  add({ name: 'picked VAE not on the machine', mode: 'img2img', saved: { prompt: P, vae: 'old_vae.safetensors' } });
  // missing files and their texts
  add({ name: 'edit LoRA still downloading', mode: 'edit', saved: { prompt: P }, lists: { loras: [CTL, STYLE] } });
  add({ name: 'control LoRA and MoGe still downloading', mode: 'control', saved: { prompt: P }, lists: { loras: [EDIT, STYLE], moge: [] } });
  add({ name: 'control: MoGe still downloading and a user LoRA gone', mode: 'control', saved: { prompt: P, loras: [{ name: 'gone.safetensors', strength: 1 }] }, lists: { moge: [] } });
  add({ name: 't2i: a user LoRA gone', mode: 't2i', saved: { prompt: P, loras: [{ name: STYLE, strength: 1 }, { name: 'gone.safetensors', strength: 1 }] } });
  add({ name: 'edit: the official LoRAs are not offered but still used', mode: 'edit', saved: { prompt: P, loras: [{ name: EDIT, strength: 0.5 }] } });
  // a machine deployed with plugin 1.0.0: no MOSS_EDIT_LORA etc. in its env, build.js uses the old names
  MODES.forEach((mode) => add({ name: `${mode} on a machine deployed with plugin 1.0.0`, mode, saved: { prompt: P }, env: 'stage1' }));
  add({ name: 'control on a 1.0.0 machine, MoGe still downloading', mode: 'control', saved: { prompt: P }, env: 'stage1', lists: { moge: [] } });
  // refusals
  add({ name: 't2i empty prompt', mode: 't2i', saved: { prompt: '' } });
  add({ name: 't2i prompt of spaces only', mode: 't2i', saved: { prompt: '   ' } });
  add({ name: 'edit prompt of spaces only', mode: 'edit', saved: { prompt: ' \n ' } });
  add({ name: 'edit empty prompt and no picture', mode: 'edit', saved: { prompt: '' }, pictures: null });
  add({ name: 'control no picture', mode: 'control', saved: { prompt: P }, pictures: null });
  add({ name: 'img2img no picture', mode: 'img2img', saved: { prompt: P }, pictures: [] });

  // deliberate changes (docs/page-generator.md): each with the paths it may change
  add({
    name: 'D16: 3 MP saved (not offered)', mode: 't2i', saved: { prompt: P, mp: 3 },
    expect: { why: 'D16: a saved 清晰度 that is not offered falls back to the default (1 MP); today 3 MP was used, unseen', paths: ['meta.mp', 'meta.width', 'meta.height', 'graph.*.inputs.width', 'graph.*.inputs.height'] },
  });
  add({
    name: 'D16: 0.75 MP saved in img2img', mode: 'img2img', saved: { prompt: P, mp: 0.75 },
    expect: { why: 'D16: as above; the pictures are scaled to 1 MP instead of 0.75', paths: ['meta.mp', 'graph.*.inputs.megapixels'] },
  });
  add({
    name: 'custom size beyond the advertised 2048', mode: 't2i', saved: { prompt: P, aspect: 'custom', width: 3000, height: 100 },
    expect: { why: '§1.26 item 3 / §2.7: 宽 and 高 stay within custom min/max (256-2048); today up to 4096 was used', paths: ['meta.width', 'graph.*.inputs.width'] },
  });
  add({
    name: 'unreadable list: text encoders', mode: 't2i', saved: { prompt: P }, lists: { clips: null },
    expect: { why: '§1.26 item 2: a list that could not be read is unknown, not empty; today every text encoder counted as missing and the submit was refused', paths: ['refused', 'jobs'] },
  });
  add({
    name: 'unreadable list: MoGe options', mode: 'control', saved: { prompt: P }, lists: { moge: null },
    expect: { why: '§1.26 item 2: as above; today the MoGe model counted as "still downloading"', paths: ['refused', 'jobs'] },
  });
  add({
    name: 'a new variant (lowvram) with its own DiT', mode: 't2i', saved: { prompt: P }, variant: 'lowvram',
    env: { MOSS_DIT: 'moss_image_base_int8_convrot.safetensors', MOSS_VAE: 'flux2-vae_small.safetensors' },
    lists: { unets: [...LISTS.unets, 'moss_image_base_int8_convrot.safetensors'] },
    expect: { why: '§1.26 item 4 / §7.4: 跟随部署设置 follows the deployed MOSS_DIT; today any variant other than standard and quality followed standard\'s files', paths: ['meta.unet', 'graph.*.inputs.unet_name'] },
  });
  add({
    name: 'another edit LoRA named in machine.env', mode: 'edit', saved: { prompt: P }, env: { MOSS_EDIT_LORA: 'moss_edit_v2.safetensors' },
    lists: { loras: [...LISTS.loras, 'moss_edit_v2.safetensors'] },
    expect: { why: 'D11: the edit LoRA is MOSS_EDIT_LORA from machine.env; today the name was fixed in gen.js', paths: ['graph.*.inputs.lora_name'] },
  });
  add({
    name: 'another MoGe model named in machine.env', mode: 'control', saved: { prompt: P }, env: { MOSS_MOGE: 'moge_2_vitl.safetensors' },
    lists: { moge: [MOGE, 'moge_2_vitl.safetensors'] },
    expect: { why: 'D11: the MoGe model is MOSS_MOGE from machine.env; today the name was fixed in gen.js', paths: ['graph.*.inputs.model_name'] },
  });
  add({
    name: 'numbers saved that do not parse (null, "", "abc")', mode: 't2i', saved: { prompt: P, steps: null, cfg: '', slgEnd: 'abc' },
    expect: { why: '§6.2: a stored number that does not parse takes the mode\'s default (steps 25, cfg 2.5, slgEnd 0.5); today genParams read null and "" as 0 (steps 1, cfg 0) and fell back to slgEnd 1', paths: ['meta.steps', 'meta.cfg', 'meta.slgEnd', 'graph.*.inputs.steps', 'graph.*.inputs.cfg'] },
  });

  // required trims (§2.7), so the picture message comes first, as today's: no difference to expect
  add({ name: 'edit prompt of spaces only and no picture', mode: 'edit', saved: { prompt: '  ' }, pictures: null });

  return ONLY ? out.filter((c) => c.name.includes(ONLY)) : out;
}

// ---------- describe() and fromParams() ----------

/** Params of pictures that are not in the matrix: old pictures, other modes, edge values. */
const EXTRA_PARAMS = [
  { v: 1, mode: 'inpaint', prompt: 'x', negative: '', steps: 20, cfg: 1, seed: 1, sampler: 'euler', scheduler: 'simple', unet: 'a', clip: 'b', vae: 'c', loras: [], slg: false, slgLayers: '22', slgEnd: 1, enhance: false, mp: 1 },
  { v: 1, mode: 'edit', prompt: 'make it blue', negative: '', steps: 30, cfg: 4, seed: 7, sampler: 'euler', scheduler: 'normal', unet: 'moss_image_sft_bf16.safetensors', clip: 'qwen3.5_9b_w4a8_gptq.safetensors', vae: 'flux2-vae.safetensors', loras: [{ name: LINE, strength: 0.6 }], slg: true, slgLayers: '22', slgEnd: 1, enhance: false, mp: 1, inputs: pics(4), editStrength: 0.75 },
  { v: 1, mode: 't2i', prompt: 'p', negative: 'n', steps: 25, cfg: 2.5, seed: 3, sampler: 'er_sde', scheduler: 'simple', unet: 'zimage.safetensors', clip: 'Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors', vae: 'flux2-vae_small.safetensors', loras: [], slg: false, slgLayers: '22', slgEnd: 0.5, enhance: true, mp: 1, aspect: '16:9', width: 1360, height: 768 },
  { v: 1, mode: 't2i', prompt: 'p', negative: '', steps: 25, cfg: 2.5, seed: 3, sampler: 'er_sde', scheduler: 'simple', unet: 'moss_image_sft_bf16.safetensors', clip: 'Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors', vae: 'flux2-vae.safetensors', loras: [], slg: false, slgLayers: '22', slgEnd: 0.5, enhance: false, mp: 1.5, aspect: '9:16', width: 944, height: 1680 },
  { v: 1, mode: 'control', prompt: 'p', negative: 'n', steps: 25, cfg: 3, seed: 3, sampler: 'er_sde', scheduler: 'simple', unet: 'moss_image_sft_int8_convrot.safetensors', clip: 'Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors', vae: 'flux2-vae_small.safetensors', loras: [{ name: 'unknown/thing.safetensors', strength: 1 }], slg: true, slgLayers: '24', slgEnd: 1, enhance: true, mp: 0.5, inputs: pics(2), ctlStrength: 1, ctlEnd: 0.6, shift: 5 },
];

/** Current forms the reused params land on: nothing saved, and a form with its own values. */
const CURRENT = [
  { name: 'nothing saved', saved: {}, pictures: null },
  {
    name: 'a form with its own values',
    saved: { prompt: 'old prompt', aspect: 'custom', width: 640, height: 960, mp: 1.5, preview: false, count: 4, seed: 11, seedRandom: true, loras: [{ name: DETAIL, strength: 2 }], vae: 'ae.safetensors', denoise: 0.9 },
    pictures: ['current.png'],
  },
];

function oldReuse(old, variant, current, p) {
  oldSetMachine(old, variant);
  oldSave(old, p.mode, current.saved, current.pictures);
  old.__T.p = JSON.stringify(p);
  return JSON.parse(vm.runInContext(`(function () {
    GEN.plugin = '${PLUGIN}'; GEN.machine = '${MACHINE}';
    genLoadSaved();
    var p = JSON.parse(__T.p);
    if (!GEN_MODES[p.mode]) return 'null'; // no 复用参数 button for it
    genApplyParams(p);
    return JSON.stringify({ form: GEN.forms[p.mode], names: (GEN.inputs[p.mode] || []).map(function (x) { return x.name; }) });
  })()`, old));
}

function restrict(page, mode, f) {
  const out = {};
  modeInputs(page, mode).forEach((i) => { if (f[i.id] !== undefined) out[i.id] = f[i.id]; });
  return out;
}

// ---------- run ----------

async function main() {
  const old = oldPage();
  const { box, used, lacking } = newBox();
  const cases = matrix();
  const failures = [];
  const expected = [];
  const unseen = [];
  let jobs = 0;
  let refusals = 0;
  const allParams = new Map();

  for (const c of cases) {
    const lists = { ...LISTS, ...(c.lists || {}) };
    const env = envOf(c.variant, c.env);
    // the old page sees a variant it does not know as standard (genProfile)
    let o;
    let n;
    try {
      o = await runOld(old, c, lists);
    } catch (e) {
      failures.push({ name: c.name, diffs: [{ path: '(old side threw)', old: String(e && e.stack), new: '' }] });
      continue;
    }
    try {
      n = runNew(box, c, env, lists);
    } catch (e) {
      failures.push({ name: c.name, diffs: [{ path: '(build.js threw)', old: '', new: String(e && e.stack) }] });
      continue;
    }
    if (DUMP) console.log(JSON.stringify({ case: c.name, old: o, new: n }, null, 1));
    jobs += o.jobs.length;
    if (o.refused) refusals += 1;
    o.jobs.forEach((j) => allParams.set(JSON.stringify(j.meta), { p: j.meta, variant: c.variant === 'lowvram' ? 'standard' : c.variant }));
    const diffs = compareRuns(o, n);
    const exp = c.expect;
    if (!diffs.length) {
      if (exp) unseen.push(c);
      if (VERBOSE) console.log(`  same      ${c.name}${o.refused ? `  (refused: ${o.refused})` : ` (${o.jobs.length} job${o.jobs.length > 1 ? 's' : ''})`}`);
      continue;
    }
    const stray = exp ? diffs.filter((d) => !exp.paths.some((pat) => matches(pat, d.path))) : diffs;
    if (!stray.length) {
      expected.push({ name: c.name, why: exp.why, diffs });
      if (VERBOSE) console.log(`  expected  ${c.name}`);
    } else {
      failures.push({ name: c.name, diffs: stray });
    }
  }

  // describe() against genParamRows()
  const describeFails = [];
  const params = [...allParams.values()].concat(EXTRA_PARAMS.map((p) => ({ p, variant: 'quality' })));
  for (const { p } of params) {
    old.__T.p = JSON.stringify(p);
    const a = JSON.parse(vm.runInContext(`GEN.plugin = '${PLUGIN}'; JSON.stringify(genParamRows(JSON.parse(__T.p)))`, old))
      // 2026-12-13: 提示词增强 shows only for an old picture made with it on
      .filter((r) => !(Array.isArray(r) && r[0] === '提示词增强' && r[1] === '关'))
      .map((r) => (Array.isArray(r) && r[0] === '提示词增强' ? ['提示词增强', '开（生成时在机器上扩写过）'] : r));
    let b;
    try {
      b = call(box, 'describe', p, baseCtx(envOf('quality'), LISTS, 'quality'));
    } catch (e) {
      describeFails.push({ p, diffs: [{ path: '(describe threw)', old: '', new: String(e && e.stack) }] });
      continue;
    }
    const d = [];
    diff(a, b, 'rows', d);
    if (d.length) describeFails.push({ p, diffs: d });
  }

  // fromParams() + the reuse rules against genApplyParams(), on both variants and two current forms
  const reuseFails = [];
  let reuseRuns = 0;
  for (const { p } of params) {
    for (const variant of ['standard', 'quality']) {
      for (const current of CURRENT) {
        reuseRuns += 1;
        const env = envOf(variant);
        const a = oldReuse(old, variant, current, p);
        let fp;
        try {
          fp = call(box, 'fromParams', p, baseCtx(env, LISTS, variant));
        } catch (e) {
          reuseFails.push({ p, variant, current: current.name, diffs: [{ path: '(fromParams threw)', old: '', new: String(e && e.stack) }] });
          continue;
        }
        const d = [];
        if (!a || !fp) {
          diff(a ? 'offered' : 'none', fp ? 'offered' : 'none', '复用参数', d);
        } else {
          const mode = p.mode;
          const st = migrate(PAGE, { mode, forms: { [mode]: current.saved }, inputs: current.pictures ? { [mode]: current.pictures } : {} });
          const got = reuse(PAGE, fp.mode, st.forms[fp.mode], fp, env);
          const want = migrate(PAGE, { mode, forms: { [mode]: a.form }, inputs: { [mode]: a.names } }).forms[mode];
          diff(restrict(PAGE, mode, want), restrict(PAGE, mode, got), 'form', d);
        }
        if (d.length) reuseFails.push({ p, variant, current: current.name, diffs: d });
      }
    }
  }

  // smoke: dry runs, no machine, an unknown mode
  const smoke = [];
  for (const mode of MODES) {
    const st = migrate(PAGE, { mode, forms: { [mode]: { prompt: P } }, inputs: {} });
    const form = loadForm(PAGE, mode, st.forms[mode]);
    const values = resolveValues(PAGE, mode, form, { env: envOf('quality'), lists: LISTS, index: 0, rand: seeds() });
    if (NEEDS_PICTURES.has(mode)) values.images = ['(待上传 1)'];
    try {
      const r = call(box, 'build', { mode, values }, { ...baseCtx(envOf('quality'), LISTS, 'quality'), dry: true });
      if (!Array.isArray(r.missing)) smoke.push(`dry run ${mode}: no missing list`);
      const r2 = call(box, 'build', { mode, values }, { plugin: PLUGIN, page: buildPage ? buildPage(PAGE) : PAGE, machine: null, lists: {}, settings: {}, job: { index: 0, count: 1 }, dry: false });
      if (!r2.prompt || !r2.prompt['1']) smoke.push(`no machine ${mode}: no prompt`);
    } catch (e) {
      smoke.push(`${mode}: ${e && e.message}`);
    }
  }
  try {
    call(box, 'build', { mode: 'inpaint', values: { prompt: 'x' } }, baseCtx(envOf('quality'), LISTS, 'quality'));
    smoke.push('an unknown mode did not throw');
  } catch (e) {
    if (!/inpaint/.test(String(e && e.message))) smoke.push(`unknown mode: ${e && e.message}`);
  }

  // ---------- report ----------
  const line = (s = '') => console.log(s);
  line(`old: ${path.relative(HERE, GEN_JS)} (static/gen.js before the plugin pages)   new: ${path.join(PLUGIN_DIR, 'build.js')}`);
  line(`generator rules: ${GENERATOR}`);
  line(`prelude: ${used}${lacking.length ? `   LACKING cg helpers: ${lacking.join(', ')}` : ''}`);
  line(`forms: ${cases.length}   jobs compared: ${jobs}   forms the old page refused: ${refusals} (refusal texts compared)`);
  line(`  identical: ${cases.length - failures.length - expected.length}   expected differences: ${expected.length}   UNEXPECTED: ${failures.length}`);
  line(`describe(): ${params.length} params, ${describeFails.length} differ   fromParams() + reuse rules: ${reuseRuns} runs, ${reuseFails.length} differ   smoke: ${smoke.length ? smoke.length + ' problems' : 'ok'}`);
  if (expected.length) {
    line();
    line('Expected differences (deliberate changes):');
    expected.forEach((e) => {
      line(`  - ${e.name}`);
      line(`      why: ${e.why}`);
      e.diffs.slice(0, 6).forEach((d) => line(`      ${d.path}: ${show(d.old)} -> ${show(d.new)}`));
      if (e.diffs.length > 6) line(`      … ${e.diffs.length - 6} more`);
    });
  }
  if (unseen.length) {
    line();
    line('Expected differences that did not show (fine if the generator changed on purpose):');
    unseen.forEach((c) => line(`  - ${c.name}: ${c.expect.why}`));
  }
  const dump = (title, list, label) => {
    if (!list.length) return;
    line();
    line(title);
    list.slice(0, 40).forEach((f) => {
      line(`  - ${label(f)}`);
      f.diffs.slice(0, 8).forEach((d) => line(`      ${d.path}: ${show(d.old)} -> ${show(d.new)}`));
      if (f.diffs.length > 8) line(`      … ${f.diffs.length - 8} more`);
    });
    if (list.length > 40) line(`  … ${list.length - 40} more`);
  };
  dump('UNEXPECTED differences (old -> new):', failures, (f) => f.name);
  dump('describe() differs from genParamRows():', describeFails, (f) => `${f.p.mode} ${show(f.p.prompt)} seed ${f.p.seed}`);
  dump('fromParams() + reuse differs from genApplyParams():', reuseFails, (f) => `${f.p.mode} seed ${f.p.seed} on ${f.variant}, current form: ${f.current}`);
  if (smoke.length) {
    line();
    line('Smoke problems:');
    smoke.forEach((s) => line(`  - ${s}`));
  }
  // ---------- new-only checks: 4 MP and the lowmem variant (no old page to compare with) ----------
  const W4 = 'qwen3.5_9b_w4a8_gptq.safetensors';
  const HER = 'Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors';
  const check = (ok, msg) => { if (!ok) smoke.push('new-only: ' + msg); newChecks.n += 1; };
  const newChecks = { n: 0 };
  const nodes = (job, type) => Object.values(job.graph).filter((x) => x.class_type === type);
  const mfy = (variant) => MANIFEST.variants.find((x) => x.id === variant);
  const lmLists = { ...LISTS, clips: [...LISTS.clips, W4] };
  // 1) manifest: each variant has its own text encoder download and MOSS_TE; nothing shared
  check(!(MANIFEST.downloads || []).some((d) => String(d.path).includes('MOSS_TE')), 'top-level downloads still hold a MOSS_TE download');
  ['standard', 'quality', 'lowmem'].forEach((id) => {
    const v = mfy(id);
    check(v && v.env && v.env.MOSS_TE, id + ' has no MOSS_TE in env');
    const te = ((v && v.downloads) || []).filter((d) => String(d.path).includes('/text_encoders/'));
    check(te.length === 1 && te[0].path.includes('${MOSS_TE}') && te[0].when === 'start' && te[0].size > 0, id + ' needs exactly one sized text encoder download with when: start');
  });
  check(mfy('standard').downloads.find((d) => d.path.includes('text_encoders')).size === 11913275920 && mfy('quality').downloads.find((d) => d.path.includes('text_encoders')).size === 11913275920, 'Heretic size changed');
  check(mfy('standard').env.MOSS_TE === HER && mfy('quality').env.MOSS_TE === HER, 'standard/quality MOSS_TE is not Heretic');
  const lm = mfy('lowmem');
  check(lm && lm.when === undefined && lm.env.MOSS_TE === W4 && /w4a8/.test(lm.downloads.find((d) => d.path.includes('text_encoders')).url) && lm.downloads.find((d) => d.path.includes('text_encoders')).size === 7343591088, 'lowmem manifest wrong');
  check(MANIFEST.variants[MANIFEST.variants.length - 1].id === 'lowmem' && mfy('standard').when && !mfy('quality').when, 'auto-pick order: lowmem must stay after a variant without when');
  check(/--cache-none/.test(lm.env.COMFY_ARGS), 'lowmem COMFY_ARGS');
  // 2) lowmem graphs use the w4a8 encoder; the generation never expands (2026-12-13), expand() does with that encoder
  for (const mode of MODES) {
    const c = { variant: 'lowmem', mode, saved: { prompt: P, enhance: true, aspect: '1:1', mp: 4 }, pictures: NEEDS_PICTURES.has(mode) ? pics(1) : undefined };
    const r = runNew(box, c, envOf('lowmem'), lmLists);
    check(!r.refused && r.jobs.length === 1, 'lowmem ' + mode + ' refused: ' + r.refused);
    if (r.refused) continue;
    const j = r.jobs[0];
    check(nodes(j, 'CLIPLoader').every((x) => x.inputs.clip_name === W4) && nodes(j, 'CLIPLoader').length === 1, 'lowmem ' + mode + ' CLIPLoader not w4a8');
    check(nodes(j, 'UNETLoader')[0].inputs.unet_name === 'moss_image_sft_int8_convrot.safetensors', 'lowmem ' + mode + ' DiT');
    check(nodes(j, 'VAELoader')[0].inputs.vae_name === 'flux2-vae_small.safetensors', 'lowmem ' + mode + ' VAE');
    check(j.meta.clip === W4, 'lowmem ' + mode + ' meta.clip ' + j.meta.clip);
    check(nodes(j, 'TextGenerateV2').length === 0 && nodes(j, 'PreviewAny').length === 0, 'lowmem ' + mode + ' generation still expands');
    if (mode !== 'edit') {
      const ex = call(box, 'expand', { mode, values: { ...j.meta, prompt: P } }, { ...baseCtx(envOf('lowmem'), lmLists, 'lowmem'), expandSystem: 'SYS' });
      const tg = Object.values(ex.prompt).filter((x) => x.class_type === 'TextGenerateV2');
      const loaders = Object.values(ex.prompt).filter((x) => x.class_type === 'CLIPLoader');
      check(tg.length === 1 && tg[0].inputs.system_prompt === 'SYS' && tg[0].inputs.prompt === P && loaders.length === 1 && loaders[0].inputs.clip_name === W4
        && ex.prompt[ex.text] && ex.prompt[ex.text].class_type === 'PreviewAny' && Object.keys(ex.prompt).length === 3, 'lowmem ' + mode + ' expand(): ' + JSON.stringify(ex));
    }
    if (mode === 't2i') {
      const l = nodes(j, 'EmptyFlux2LatentImage')[0].inputs;
      check(l.width === 2048 && l.height === 2048, 'lowmem t2i 4 MP 1:1 is ' + l.width + 'x' + l.height);
    } else {
      check(nodes(j, 'ImageScaleToTotalPixels').every((x) => x.inputs.megapixels === 4), 'lowmem ' + mode + ' 4 MP scale');
    }
  }
  // standard keeps Heretic and 1 MP by default
  {
    const r = runNew(box, { variant: 'standard', mode: 't2i', saved: { prompt: P } }, envOf('standard'), LISTS);
    const j = r.jobs[0];
    const l = nodes(j, 'EmptyFlux2LatentImage')[0].inputs;
    check(nodes(j, 'CLIPLoader')[0].inputs.clip_name === HER && l.width === 1024 && l.height === 1024, 'standard default is not Heretic / 1024x1024');
  }
  // 3) 4 MP at every ratio: multiples of 16, inside 256-4096, area within 3% of 4 MP; custom 2048x2048 = 4 MP
  ASPECTS.forEach((aspect) => {
    const r = runNew(box, { variant: 'standard', mode: 't2i', saved: { prompt: P, aspect, mp: 4 } }, envOf('standard'), LISTS);
    const l = nodes(r.jobs[0], 'EmptyFlux2LatentImage')[0].inputs;
    const area = (l.width * l.height) / (1024 * 1024);
    check(l.width % 16 === 0 && l.height % 16 === 0 && l.width <= 4096 && l.height <= 4096 && Math.abs(area - 4) < 0.12, '4 MP ' + aspect + ' -> ' + l.width + 'x' + l.height + ' (' + area.toFixed(2) + ' MP)');
    if (process.argv.includes('--verbose')) console.log('  4 MP ' + aspect + ' -> ' + l.width + 'x' + l.height);
  });
  {
    const r = runNew(box, { variant: 'standard', mode: 't2i', saved: { prompt: P, aspect: 'custom', width: 2048, height: 2048, mp: 4 } }, envOf('standard'), LISTS);
    const l = nodes(r.jobs[0], 'EmptyFlux2LatentImage')[0].inputs;
    check(l.width === 2048 && l.height === 2048, 'custom 2048x2048 -> ' + l.width + 'x' + l.height);
  }
  line(`new-only checks (4 MP, lowmem variant): ${newChecks.n} checks, ${smoke.filter((x) => x.startsWith('new-only')).length} failed`);
  const bad = failures.length + describeFails.length + reuseFails.length + smoke.length + lacking.length;
  line();
  line(bad ? `FAIL (${bad})` : 'PASS');
  process.exitCode = bad ? 1 : 0;
}

main().catch((e) => {
  console.error(e && e.stack);
  process.exitCode = 2;
});
