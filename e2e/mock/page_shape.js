// The `page` of a plugin as GET /api/plugins returns it (src/page.rs, task T1): every key of each struct
// present, absent ones null; maps (BTreeMap) with their keys sorted; values Rust keeps as written
// (options, default, defaults values, when values, required, aspects, custom) unchanged.
// Used by the mock (mock/mock.js) and by the golden test's adapter (golden/pagegen_adapter.mjs).
'use strict';

const K = {
  page: ['runner', 'layout', 'build', 'title', 'deploy_hint', 'web_ui_hint', 'migrate', 'paste_mode', 'lists', 'modes', 'inputs', 'groups', 'outputs',
    'actions', 'progress', 'submit', 'reset', 'advanced_label', 'chat', 'http', 'legacy'],
  list: ['models', 'enum', 'setting', 'folder', 'get', 'pick'],
  mode: ['id', 'label', 'sub', 'color', 'hint', 'defaults', 'override'],
  override: ['label', 'placeholder', 'help', 'required', 'slots', 'max', 'aspects', 'fit_note', 'expand'],
  input: ['id', 'type', 'label', 'help', 'section', 'group', 'modes', 'when', 'default', 'required', 'placeholder', 'maxlength', 'pattern',
    'pattern_message', 'empty', 'rows', 'prompt', 'expand', 'expand_model', 'min', 'max', 'step', 'display', 'digits', 'ends', 'options', 'available', 'follow', 'names',
    'retired', 'mark_default', 'keep_unknown', 'random_label', 'random_help', 'aspects', 'custom', 'megapixels', 'mp_label', 'fit_note', 'snap',
    'max_side', 'accept', 'max_mb', 'slots', 'library', 'record', 'max_seconds', 'strength', 'info', 'triggers', 'empty_none', 'text', 'canvas'],
  megapixel: ['value', 'label'],
  strength: ['min', 'max', 'step', 'default'],
  triggers: ['into', 'title', 'show', 'lead'],
  show: ['match', 'as'],
  group: ['columns'],
  output: ['id', 'type', 'label', 'pending'],
  action: ['do', 'label', 'mode', 'input'],
  progress: ['stages'],
  submit: ['label', 'many'],
  reset: ['label', 'keep'],
  chat: ['placeholder', 'empty', 'max_images', 'max_image_mb'],
  http: ['view'],
};

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

function shape(v, keys, subs = {}) {
  if (!isObj(v)) return null;
  const o = {};
  keys.forEach((k) => { o[k] = v[k] === undefined || v[k] === null ? null : (subs[k] ? subs[k](v[k]) : v[k]); });
  return o;
}

/** A BTreeMap: keys in order, each value shaped. */
function mapOf(m, f) {
  if (!isObj(m)) return null;
  const o = {};
  Object.keys(m).sort().forEach((k) => { o[k] = f ? f(m[k]) : m[k]; });
  return o;
}

const list = (f) => (a) => (Array.isArray(a) ? a.map(f) : null);

function pageShape(raw) {
  if (!isObj(raw)) return null;
  const json = JSON.parse(JSON.stringify(raw)); // values as JSON has them
  return shape(json, K.page, {
    lists: (m) => mapOf(m, (s) => shape(s, K.list)),
    modes: list((m) => shape(m, K.mode, { defaults: (d) => mapOf(d), override: (ov) => mapOf(ov, (x) => shape(x, K.override)) })),
    inputs: list((i) => shape(i, K.input, {
      when: (w) => mapOf(w),
      names: (n) => mapOf(n),
      megapixels: list((x) => shape(x, K.megapixel)),
      strength: (s) => shape(s, K.strength),
      triggers: (t) => shape(t, K.triggers, { show: list((x) => shape(x, K.show)) }),
    })),
    groups: (m) => mapOf(m, (g) => shape(g, K.group)),
    outputs: list((x) => shape(x, K.output)),
    actions: list((x) => shape(x, K.action)),
    progress: (p) => shape(p, K.progress, { stages: (s) => mapOf(s) }),
    submit: (s) => shape(s, K.submit),
    reset: (r) => shape(r, K.reset),
    chat: (c) => shape(c, K.chat),
    http: (h) => shape(h, K.http),
  });
}

module.exports = { pageShape, KEYS: K };
