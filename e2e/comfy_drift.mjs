// What the MOSS plugin needs from ComfyUI, checked against a ComfyUI that runs.
//
// src/comfy_setup.py installs a shared runtime on GPUs. A change upstream can break a new installation
// while nothing changed here. .github/workflows/comfyui.yml installs the newest
// ComfyUI every day (CPU only, no models) and runs this:
//   - the API the page's runner uses is there (web/src/lib/comfy/runner.ts): lists, queue, history, upload, view,
//     the socket's status message, and the page itself has a <title> in a <head> (the tab label goes there);
//   - the lists the page reads from nodes exist (page.lists: enum);
//   - the workflows build.js makes, for every way of generating and every set of weights, name nodes,
//     inputs, options and connections that this ComfyUI has, and ComfyUI's own check of them complains
//     about nothing but the model files that are not on this machine;
//   - the files the plugin downloads are still where plugin.yaml and moss_data.py say, with their sizes.
// The page rules come from web/src/lib/page, built first: cd web && npx vite build --config vite.page.config.ts
// usage: node comfy_drift.mjs <ComfyUI's address> [upstream.json: moss_data's lists, written by the workflow]
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { browser } from './cdplib.mjs';
import { untilFn } from './web/checklib.mjs';
import { migrate, loadForm, resolveValues, requiredFailure, buildPage } from './golden/pagegen_adapter.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const COMFY = (process.argv[2] || 'http://127.0.0.1:8188').replace(/\/+$/, '');
const UPSTREAM = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : null;
const PLUGIN_DIR = path.join(REPO, 'plugins', 'moss-image');
const MANIFEST = yaml.load(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.yaml'), 'utf8'));
const PAGE = MANIFEST.page;
const BUILD_SRC = fs.readFileSync(path.join(PLUGIN_DIR, PAGE.build || 'build.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

const results = [];
function check(name, ok, detail = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === '' ? '' : `\n     ${String(detail).slice(0, 3000)}`}`);
}

async function api(method, p, body) {
  const opt = { method, headers: {} };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch(`${COMFY}/api${p}`, opt);
  const text = method === 'HEAD' ? '' : await res.text();
  let json;
  try { json = JSON.parse(text); } catch (_) { json = undefined; }
  return { status: res.status, text, json };
}

// ---------------------------------------------------------------- ComfyUI itself
const stats = await api('GET', '/system_stats');
const version = stats.json && stats.json.system ? stats.json.system.comfyui_version : '';
check(`ComfyUI answers (version ${version || '?'}, frontend ${stats.json && stats.json.system ? stats.json.system.required_frontend_version : '?'})`, stats.status === 200 && !!version, stats.text.slice(0, 300));
const info = (await api('GET', '/object_info')).json || {};
check(`it lists its nodes (${Object.keys(info).length})`, Object.keys(info).length > 100);

// ---------------------------------------------------------------- the API of the page's runner
const front = await fetch(`${COMFY}/`).then(async (r) => ({ status: r.status, text: await r.text() }));
check('its page has a <title> inside a <head> (the panel puts the machine\'s label there)', front.status === 200 && /<title>[^<]*<\/title>[\s\S]*<\/head>/i.test(front.text), front.text.slice(0, 300));
// Exercise the installed frontend, not its minified source. The shared workspace needs native
// background tabs, not the graph-loading API. Opening the active path twice must be a no-op.
const ui = await browser(0);
try {
  await ui.send('Page.navigate', { url: `${COMFY}/` });
  const ready = await untilFn(ui.ev)('window.app?.extensionManager?.workflow?.tabsRestored', 90000, 500);
  check('native draft and workflow tabs restored', ready, ui.errors.slice(0, 3).join(' · '));
  if (ready) {
    const supported = await ui.ev(`(async () => {
      const w = window.app.extensionManager.workflow;
      const active = w.activeWorkflow;
      if (!active || !['syncWorkflows', 'getWorkflowByPath', 'openWorkflowsInBackground'].every(k => typeof w[k] === 'function')) return false;
      const paths = () => JSON.stringify(w.openWorkflows.map(file => file.path));
      const before = paths();
      await w.syncWorkflows();
      if (!w.getWorkflowByPath(active.path)) return false;
      await w.openWorkflowsInBackground({ right: [active.path, active.path] });
      return w.activeWorkflow === active && paths() === before;
    })()`);
    check('the ComfyUI workflow API preserves the active canvas and deduplicates paths', supported);
  }
} finally { ui.close(); }
const queue = await api('GET', '/queue');
check('GET /queue: what runs and what waits', queue.status === 200 && Array.isArray(queue.json.queue_running) && Array.isArray(queue.json.queue_pending), queue.text.slice(0, 200));
const hist = await api('GET', '/history/none-such');
check('GET /history/<id>: an object, empty for an id it does not know', hist.status === 200 && isObj(hist.json) && Object.keys(hist.json).length === 0, hist.text.slice(0, 200));
const folders = Object.values(PAGE.lists).filter((s) => s.models).map((s) => s.models);
const lacking = [];
for (const f of folders) {
  const r = await api('GET', `/models/${encodeURIComponent(f)}`);
  if (r.status !== 200 || !Array.isArray(r.json)) lacking.push(`${f}: ${r.status}`);
}
check(`GET /models/<folder> for the page's model lists (${folders.join(', ')})`, lacking.length === 0, lacking.join(' · '));
// a 1 x 1 PNG, uploaded as the runner does
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PICTURE = 'cg_drift_check.png';
const fd = new FormData();
fd.append('image', new File([PNG], PICTURE, { type: 'image/png' }), PICTURE);
fd.append('type', 'input');
fd.append('overwrite', 'true');
const up = await api('POST', '/upload/image', fd);
check('POST /upload/image: the file\'s name comes back', up.status === 200 && isObj(up.json) && up.json.name === PICTURE, up.text.slice(0, 200));
const view = await api('HEAD', `/view?filename=${PICTURE}&subfolder=&type=input`);
const noView = await api('HEAD', '/view?filename=cg_none_such.png&subfolder=&type=input');
check('HEAD /view: 200 for a file in the input folder, 404 for one that is not there', view.status === 200 && noView.status === 404, `${view.status} ${noView.status}`);
const status = await new Promise((resolve) => {
  const ws = new WebSocket(`${COMFY.replace(/^http/, 'ws')}/ws?clientId=drift-check`);
  const done = (v) => { try { ws.close(); } catch (_) { /* closed */ } resolve(v); };
  const timer = setTimeout(() => done(null), 10000);
  ws.onmessage = (ev) => {
    if (typeof ev.data !== 'string') return;
    let m = null;
    try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m && m.type === 'status') { clearTimeout(timer); done(m); }
  };
  ws.onerror = () => { clearTimeout(timer); done(null); };
});
const remaining = status && status.data && status.data.status && status.data.status.exec_info ? status.data.status.exec_info.queue_remaining : undefined;
check('the socket says how many jobs wait (status.exec_info.queue_remaining)', Number.isFinite(remaining), JSON.stringify(status).slice(0, 300));

// ---------------------------------------------------------------- the lists the page reads from nodes
/** The options of a node's input: ["a", "b"] the old way, or ["COMBO", {options}] the new one. */
function optionsOf(spec) {
  if (!Array.isArray(spec)) return null;
  if (Array.isArray(spec[0])) return spec[0];
  if (spec[0] === 'COMBO' && isObj(spec[1]) && Array.isArray(spec[1].options)) return spec[1].options;
  return null;
}
const inputsOf = (cls) => ({ ...((info[cls] && info[cls].input && info[cls].input.required) || {}), ...((info[cls] && info[cls].input && info[cls].input.optional) || {}) });
const lists = {};
const noList = [];
for (const [name, src] of Object.entries(PAGE.lists)) {
  if (!src.enum) continue;
  const [cls, input] = String(src.enum).split('.');
  const options = optionsOf(inputsOf(cls)[input]);
  if (!options) noList.push(`${name}: ${src.enum} is not a list of options (${info[cls] ? 'the node has no such input' : 'no such node'})`);
  lists[name] = options || [];
}
check(`the lists the page reads from nodes are there (${Object.values(PAGE.lists).filter((s) => s.enum).map((s) => s.enum).join(', ')})`, noList.length === 0, noList.join('\n     '));

// ---------------------------------------------------------------- the workflows build.js makes
function loadBox() {
  const box = { postMessage() {}, addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {}, console };
  vm.createContext(box);
  vm.runInContext('var self = globalThis;', box);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'static', 'buildbox-prelude.js'), 'utf8'), box, { filename: 'buildbox-prelude.js' });
  vm.runInContext(BUILD_SRC, box, { filename: 'build.js' });
  return box;
}
function call(box, fn, ...args) {
  box.__in = JSON.stringify(args);
  const s = vm.runInContext(`JSON.stringify(${fn}.apply(null, JSON.parse(__in)))`, box, { timeout: 5000, filename: 'call.js' });
  return s === undefined ? undefined : JSON.parse(s);
}
const box = loadBox();
const PROMPT = '雨夜的东京街头，少女回头看';

/** The machine as a deployment of this variant has it: its env, and the model files as if downloaded. */
function machineOf(variant) {
  const env = { ...(MANIFEST.machine.env || {}), ...(variant.env || {}) };
  const files = {
    unets: [env.MOSS_DIT], clips: [env.MOSS_TE], vaes: [env.MOSS_VAE],
    loras: [env.MOSS_EDIT_LORA, env.MOSS_CTL_LORA].filter(Boolean),
    moge: [env.MOSS_MOGE].filter(Boolean),
  };
  return { env, lists: { ...lists, ...files }, files: new Set(Object.values(files).flat().filter(Boolean)) };
}

/** What a workflow asks of ComfyUI that this ComfyUI does not have. */
function problemsOf(graph, files) {
  const out = [];
  for (const [id, node] of Object.entries(graph)) {
    const cls = node.class_type;
    const def = info[cls];
    if (!def) { out.push(`node ${id}: there is no ${cls} any more`); continue; }
    const required = (def.input && def.input.required) || {};
    const all = inputsOf(cls);
    // an input that grows as it is connected (images.image0, images.image1…) is declared once, by its
    // first name: the workflow gives it under names that start with it
    const grows = (s) => Array.isArray(s) && typeof s[0] === 'string' && /^COMFY_|AUTOGROW|DYNAMIC/i.test(s[0]);
    const open = Object.values(all).some(grows);
    for (const [name, spec] of Object.entries(required)) {
      const given = name in node.inputs || (grows(spec) && Object.keys(node.inputs).some((k) => k.startsWith(`${name}.`)));
      if (!given) out.push(`${cls} (node ${id}): it wants ${name}, the workflow does not give it`);
    }
    for (const [name, value] of Object.entries(node.inputs)) {
      const spec = all[name];
      if (!spec) { if (!open) out.push(`${cls} (node ${id}): it has no input ${name}`); continue; }
      const type = spec[0];
      const conf = isObj(spec[1]) ? spec[1] : {};
      const options = optionsOf(spec);
      if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && Number.isInteger(value[1])) {
        const from = graph[value[0]];
        const fromDef = from && info[from.class_type];
        if (!from) { out.push(`${cls}.${name} (node ${id}): connected to node ${value[0]}, which is not in the workflow`); continue; }
        if (!fromDef) continue; // said above
        const gives = (fromDef.output || [])[value[1]];
        if (gives === undefined) out.push(`${cls}.${name} (node ${id}): takes output ${value[1]} of ${from.class_type}, which has ${(fromDef.output || []).length}`);
        else if (typeof type === 'string' && typeof gives === 'string' && type !== '*' && gives !== '*' && !options
          && !type.split(',').some((t) => gives.split(',').includes(t))) out.push(`${cls}.${name} (node ${id}): wants ${type}, ${from.class_type} gives ${gives}`);
        continue;
      }
      if (options) {
        if (!options.includes(value) && !files.has(value) && value !== PICTURE) out.push(`${cls}.${name} (node ${id}): ${JSON.stringify(value)} is not one of its options (${options.slice(0, 8).join(', ')}${options.length > 8 ? ', …' : ''})`);
      } else if (type === 'INT' || type === 'FLOAT') {
        if (typeof value !== 'number') out.push(`${cls}.${name} (node ${id}): wants a number, gets ${JSON.stringify(value)}`);
        else if ((typeof conf.min === 'number' && value < conf.min) || (typeof conf.max === 'number' && value > conf.max)) out.push(`${cls}.${name} (node ${id}): ${value} is outside ${conf.min}…${conf.max}`);
      } else if (type === 'STRING') {
        if (typeof value !== 'string') out.push(`${cls}.${name} (node ${id}): wants text, gets ${JSON.stringify(value)}`);
      } else if (type === 'BOOLEAN') {
        if (typeof value !== 'boolean') out.push(`${cls}.${name} (node ${id}): wants true or false, gets ${JSON.stringify(value)}`);
      } else if (typeof type === 'string' && /^[A-Z_]+$/.test(type) && !open) {
        out.push(`${cls}.${name} (node ${id}): wants a connection (${type}), gets ${JSON.stringify(value).slice(0, 60)}`);
      }
    }
  }
  return out;
}

/** ComfyUI's own check of a workflow: only model files that are not on this machine may be missing. */
async function comfySays(graph, files) {
  const r = await api('POST', '/prompt', { prompt: graph, client_id: 'drift-check' });
  if (r.status === 200) {
    // it took the workflow: nothing to run it with here, so it is taken out again
    const id = r.json?.prompt_id;
    if (!id) return ['ComfyUI accepted a prompt without returning its id'];
    await api('POST', '/queue', { delete: [id] });
    await api('POST', '/interrupt', { prompt_id: id });
    return [];
  }
  const out = [];
  const errors = isObj(r.json) && isObj(r.json.node_errors) ? r.json.node_errors : null;
  if (!errors) return [`ComfyUI answers ${r.status}: ${r.text.slice(0, 300)}`];
  for (const [id, e] of Object.entries(errors)) {
    for (const err of e.errors || []) {
      const x = isObj(err.extra_info) ? err.extra_info : {};
      const missingFile = err.type === 'value_not_in_list' && files.has(x.received_value);
      if (!missingFile) out.push(`${e.class_type} (node ${id}): ${err.type}: ${err.message} ${err.details || ''}`.trim());
    }
  }
  if (!Object.keys(errors).length && isObj(r.json.error)) out.push(`${r.json.error.type}: ${r.json.error.message} ${r.json.error.details || ''}`.trim());
  return out;
}

const NEEDS_PICTURES = new Set(PAGE.modes.map((m) => m.id).filter((id) => id !== 't2i'));
let built = 0;
for (const variant of MANIFEST.variants) {
  const { env, lists: machineLists, files } = machineOf(variant);
  const ctxBase = {
    plugin: 'moss-image', page: buildPage(PAGE),
    machine: { label: 'GPU L4', vram_gb: 22.5, variant: variant.id, variant_name: variant.name, env },
    lists: machineLists, settings: { extra_models: [] }, dry: false,
  };
  const valuesOf = {};
  for (const mode of PAGE.modes.map((m) => m.id)) {
    const name = `${variant.id} · ${mode}`;
    let graph = null;
    try {
      const st = migrate(PAGE, { mode, forms: { [mode]: { prompt: PROMPT } }, inputs: NEEDS_PICTURES.has(mode) ? { [mode]: [PICTURE] } : {} });
      const form = loadForm(PAGE, st.mode, st.forms[st.mode]);
      const refused = requiredFailure(PAGE, st.mode, form);
      if (refused) throw new Error(`the form is refused: ${refused.message}`);
      const values = resolveValues(PAGE, st.mode, form, { env, lists: machineLists, index: 0, rand: () => 123456789 });
      valuesOf[mode] = values;
      const ctx = { ...ctxBase, job: { index: 0, count: 1, prefix: `gen/new/cg_${MANIFEST.id}_${mode}_drift`, stamp: 'drift' } };
      const refusedByBuild = call(box, 'validate', { mode: st.mode, values }, ctx) || [];
      if (refusedByBuild.length) throw new Error(`build.js refuses the form: ${refusedByBuild[0].message}`);
      const out = call(box, 'build', { mode: st.mode, values }, ctx);
      if (out.missing && out.missing.length) throw new Error(`build.js misses models: ${out.missing.join(', ')}`);
      graph = out.prompt;
      built += 1;
    } catch (e) {
      check(`${name}: build.js makes the workflow`, false, e.message);
      continue;
    }
    const mine = problemsOf(graph, files);
    check(`${name}: ${Object.keys(graph).length} nodes, every node, input, option and connection is ComfyUI's`, mine.length === 0, mine.join('\n     '));
    const theirs = await comfySays(graph, files);
    check(`${name}: ComfyUI's own check misses nothing but the model files`, theirs.length === 0, theirs.join('\n     '));
  }
  // 扩写 with the machine's model: a workflow that only writes, from the form as the page has it
  try {
    const ex = call(box, 'expand', { mode: 't2i', values: { ...valuesOf.t2i, prompt: PROMPT } }, { ...ctxBase, expandSystem: 'Rewrite the request.' });
    const mine = problemsOf(ex.prompt, files);
    const theirs = await comfySays(ex.prompt, files);
    check(`${variant.id} · 扩写: ${Object.keys(ex.prompt).length} nodes, all ComfyUI's, and its own check agrees`, mine.length === 0 && theirs.length === 0, [...mine, ...theirs].join('\n     '));
  } catch (e) {
    check(`${variant.id} · 扩写: build.js makes the workflow`, false, e.message);
  }
}
check(`a workflow for every way of generating and every set of weights (${built})`, built === MANIFEST.variants.length * PAGE.modes.length);

// ---------------------------------------------------------------- the files the plugin downloads
async function head(url) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const r = await fetch(url, { method: 'HEAD', redirect: 'manual' });
      if (r.status < 500) return { status: r.status, size: Number(r.headers.get('x-linked-size') || r.headers.get('content-length') || 0) };
    } catch (_) { /* once more */ }
    await sleep(2000 * (attempt + 1));
  }
  return { status: 0, size: 0 };
}
const downloads = [...(MANIFEST.downloads || []), ...MANIFEST.variants.flatMap((v) => v.downloads || [])].map((d) => ({ url: d.url, size: d.size || 0 }));
const catalog = UPSTREAM ? UPSTREAM.catalog.map((m) => ({ url: m.url, size: m.size || 0 })) : [];
const wanted = new Map([...downloads, ...catalog].map((d) => [d.url, d]));
const gone = [];
for (const d of wanted.values()) {
  const r = await head(d.url);
  if (![200, 301, 302, 307, 308].includes(r.status)) gone.push(`${d.url}: HTTP ${r.status}`);
  else if (d.size && r.size && r.size !== d.size) gone.push(`${d.url}: ${r.size} bytes now, ${d.size} written down`);
}
check(`the ${wanted.size} files the plugin downloads are where plugin.yaml and moss_data.py say, with their sizes`, gone.length === 0, gone.join('\n     '));
if (UPSTREAM) {
  check('the shared MOSS deployment names a bundled workflow template', MANIFEST.machine.runtime === 'comfyui'
    && !MANIFEST.machine.start && UPSTREAM.templates.some((t) => t.name === MANIFEST.machine.workflow));
  const lost = [];
  for (const t of UPSTREAM.templates) {
    try {
      const r = await fetch(t.url);
      const text = await r.text();
      if (r.status !== 200) lost.push(`${t.url}: HTTP ${r.status}`);
      else if (!isObj(JSON.parse(text))) lost.push(`${t.url}: not a workflow`);
    } catch (e) {
      lost.push(`${t.url}: ${e.message}`);
    }
  }
  check(`ComfyUI's ${UPSTREAM.templates.length} official MOSS-Image workflows are where moss_data.py fetches them`, lost.length === 0, lost.join('\n     '));
}

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `SOME FAILED (${results.length - failed}/${results.length})` : `ALL PASS (${results.length}/${results.length})`);
process.exit(failed ? 1 : 0);
