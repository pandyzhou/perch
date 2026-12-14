'use strict';

/* ==========================================================================
   The generated plugin pages (docs/architecture.md, stage 2). Every enabled plugin whose
   plugin.yaml has a valid `page:` section gets a 创作 sub-page `#create/<plugin>`, built from that
   spec with the parts of static/components.js. A runner (static/runners.js) talks to the plugin's
   service on the selected machine; the plugin's build.js turns the form into the service's request
   in the build box (BuildBox in runners.js). Nothing in this file knows a plugin.

   State
     localStorage   cg-page:<plugin>            {v: 1, mode, forms: {<mode>: {<input id>: value}}},
                                                saved 400 ms after a change and at once on beforeunload
                    cg-page:<plugin>:machine    "account/session"
     sessionStorage cg-page:<plugin>:jobs       the runner's (it also keeps cg-page-client)
     A page with `migrate: moss-gen` (the first such enabled plugin) takes the legacy image page's
     cg-gen* keys over once, before its runner first reads its jobs. The old keys stay.

   Values: a stored value goes through PageParts.clean when it is loaded and through
   PageParts.resolve when build.js gets it; seeds (one per job) and file inputs (the names the
   service knows) are resolved here.

   Submit: ready → required inputs, the prompt first → build.js validate() → fresh lists →
   the files the machine lacks (a dry build) → uploads → build and submit, once per job.

   Globals
     for app.js:     pageOnTab(name), pageOnSub(sub), pageOnPlugins(), pageOnMachines(),
                     pageOnLibrary(change), pageHas(pluginId)
     for library.js: pageModeTag(item), pageModeLabel(plugin, params), pageImageActions(item, ctx),
                     pageParamsView(item, view)
     for checks:     window.PAGES, a Map plugin id → page. A page offers mode(), form(mode) (stored
                     shape), ready(), lists (null until the machine's lists are read), jobs(),
                     machine(), dryBuild(mode) (the build result), resolved(mode) (what build.js
                     gets), runner, el. Elements: [data-plugin] plus [data-input], [data-act],
                     [data-part].
     PageGen         the pure functions below (the golden test runs them in Node) and
                     testInput(plugin, mode) for the editor's 「试运行」.

   Uses app.js (el, makeButton, api, apiRaw, toast, withBusy, memConfirm, state, pluginById,
   enabledPlugins, machineKey, accountTag, activateTab, showLogin), library.js (libOpenLightbox,
   libDeleteNow, libFile, libThumb, libView) and plugins.js (plugDeployDialog, plugRedeploy,
   plugEditor), at call time only.
   ========================================================================== */

const PageGen = (() => {
  const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
  const clone = (v) => (v == null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)));
  const FILE_INPUTS = ['images', 'audio'];
  const RUNNERS = ['comfyui', 'openai-chat', 'http'];
  const MIGRATE = 'moss-gen';
  const SAVE_MS = 400;
  const DRY_MS = 300;
  const TICK_MS = 30000;
  const LISTS_ACTIVE = 60000;
  const LISTS_SUBMIT = 15000;
  const KINDS = { image: /\.(png|jpe?g|webp|gif)$/i, audio: /\.(wav|mp3|flac|ogg|m4a|opus)$/i, video: /\.(mp4|webm|mov)$/i };
  /** A random seed of a job: below 2^48, like the legacy page's. */
  const randomSeed = () => Math.floor(Math.random() * 2 ** 48);
  const kindOfName = (name) => Object.keys(KINDS).find((k) => KINDS[k].test(String(name || ''))) || '';

  // ---------- the spec ----------

  /**
   * The page as GET /api/plugins gives it (every key, absent ones null) → absent keys left out,
   * the defaults filled in. Values written in plugin.yaml stay as written.
   */
  function normalizePage(raw) {
    const strip = (v) => {
      if (Array.isArray(v)) return v.map(strip);
      if (!isObj(v)) return v;
      const o = {};
      Object.keys(v).forEach((k) => { if (v[k] !== null && v[k] !== undefined) o[k] = strip(v[k]); });
      return o;
    };
    const p = strip(isObj(raw) ? clone(raw) : {});
    p.runner = p.runner || 'comfyui';
    // a chat page: layout chat, or no layout and the openai-chat runner (docs/architecture.md)
    const chat = p.layout === 'chat' || (!p.layout && p.runner === 'openai-chat');
    p.layout = p.layout || (chat ? 'chat' : 'studio');
    if (!chat) p.build = p.build || 'build.js'; // a chat page has a build file only when it names one
    p.deploy_hint = p.deploy_hint || '';
    p.web_ui_hint = p.web_ui_hint || '';
    p.lists = isObj(p.lists) ? p.lists : {};
    p.modes = (Array.isArray(p.modes) ? p.modes : []).filter((m) => isObj(m) && m.id);
    if (chat && !p.modes.length) p.modes = [{ id: 'chat', label: '对话' }];
    // layout simple: one column; a page without modes gets one, so the form has somewhere to keep its values
    if (p.layout === 'simple' && !p.modes.length) p.modes = [{ id: 'main', label: p.title || '' }];
    p.modes.forEach((m) => {
      if (m.sub == null) m.sub = '';
      if (!m.color) m.color = 'honey';
      if (m.hint == null) m.hint = '';
      if (!isObj(m.defaults)) m.defaults = {};
      if (!isObj(m.override)) m.override = {};
    });
    p.inputs = (Array.isArray(p.inputs) ? p.inputs : []).filter((i) => isObj(i) && i.type);
    p.inputs.forEach((i) => { if (!i.section) i.section = 'basic'; });
    p.groups = isObj(p.groups) ? p.groups : {};
    p.outputs = chat ? [] : (Array.isArray(p.outputs) ? p.outputs : []).filter((o) => isObj(o) && o.id);
    p.outputs.forEach((o) => { if (o.pending === undefined && o.type !== 'text') o.pending = true; });
    p.actions = (Array.isArray(p.actions) ? p.actions : []).filter(isObj);
    p.progress = isObj(p.progress) ? p.progress : {};
    if (!isObj(p.progress.stages)) p.progress.stages = {};
    p.submit = { label: '生成', many: '生成 {n} 张', ...(isObj(p.submit) ? p.submit : {}) };
    if (isObj(p.reset)) p.reset = { label: '这个方式恢复默认参数', keep: [], ...p.reset };
    p.advanced_label = p.advanced_label || '高级设置';
    return p;
  }

  const modeOf = (spec, id) => (spec && Array.isArray(spec.modes) ? spec.modes.find((m) => m.id === id) || null : null);
  const inMode = (input, modeId) => !Array.isArray(input.modes) || !input.modes.length || input.modes.includes(modeId);

  /** The inputs of a mode that hold a value, in spec order, with the mode's override applied. */
  function modeInputs(spec, modeId) {
    return (spec.inputs || []).filter((i) => i.type !== 'note' && i.id && inMode(i, modeId))
      .map((i) => PageParts.specFor({ spec }, i, modeId));
  }

  /** The mode's default of an input, else the input's own; undefined when neither has one (the type's then). */
  function defaultIn(spec, modeId, id) {
    const m = modeOf(spec, modeId);
    if (m && isObj(m.defaults) && m.defaults[id] != null) return clone(m.defaults[id]);
    const input = (spec.inputs || []).find((i) => i.id === id);
    return input && input.default != null ? clone(input.default) : undefined;
  }

  /**
   * What PageParts.clean/resolve read for a mode: the spec, that mode's defaults, and from `src` the
   * machine (machine().env, variant_name), its lists (list(name)) and the plugin's settings (setting(id)).
   */
  function modeView(spec, modeId, src) {
    const base = src || {};
    // own properties: `src` may be a page whose spec is a getter
    const own = (value) => ({ value, writable: true, configurable: true });
    const props = {
      spec: own(spec),
      mode: own(() => modeId),
      modeById: own((id) => modeOf(spec, id)),
      defaultOf: own((id) => defaultIn(spec, modeId, id)),
    };
    if (typeof base.machine !== 'function') props.machine = own(() => null);
    if (typeof base.list !== 'function') props.list = own(() => null);
    if (typeof base.setting !== 'function') props.setting = own(() => undefined);
    return Object.create(base, props);
  }

  // ---------- form state ----------

  /**
   * A mode's values on load: the saved value, else the mode's default, the input's, the
   * type's; cleaned (retired picks back to follow, LoRA rows without a name dropped, numbers that do
   * not parse and megapixels not offered back to the default). Unknown keys stay.
   */
  function loadForm(spec, modeId, saved, src) {
    const view = modeView(spec, modeId, src);
    const out = isObj(saved) ? clone(saved) : {};
    modeInputs(spec, modeId).forEach((i) => {
      const v = isObj(saved) && saved[i.id] !== null ? clone(saved[i.id]) : undefined;
      out[i.id] = PageParts.clean(i, v, view);
    });
    return out;
  }

  /** What is stored of a form: file inputs keep only what the service has a name for. */
  function persistForm(spec, form) {
    const files = new Set((spec.inputs || []).filter((i) => i.id && FILE_INPUTS.includes(i.type)).map((i) => i.id));
    const out = {};
    Object.keys(form || {}).forEach((k) => {
      const v = form[k];
      if (v === undefined) return;
      out[k] = files.has(k) ? PageParts[(spec.inputs.find((i) => i.id === k) || {}).type === 'audio' ? 'audio' : 'images'].persist(v) : v;
    });
    return out;
  }

  /** Taking the legacy page over, localStorage part: the legacy page's {mode, forms, inputs} → {v, mode, forms}. */
  function migrateForms(spec, old) {
    const o = isObj(old) ? old : {};
    const pick = (src, keys) => {
      const r = {};
      keys.forEach((k) => { if (src[k] !== undefined) r[k] = clone(src[k]); });
      return r;
    };
    const out = { v: 1, mode: modeOf(spec, o.mode) ? o.mode : (spec.modes[0] ? spec.modes[0].id : ''), forms: {} };
    spec.modes.forEach((m) => {
      const f = isObj(o.forms) ? o.forms[m.id] : null;
      const ins = modeInputs(spec, m.id);
      const form = {};
      if (isObj(f)) {
        // the legacy keys are the input ids
        ins.forEach((i) => { if (f[i.id] !== undefined) form[i.id] = clone(f[i.id]); });
        const size = ins.find((i) => i.type === 'size');
        const sz = pick(f, ['aspect', 'mp', 'width', 'height']);
        if (size && Object.keys(sz).length) form[size.id] = sz;
        const seed = ins.find((i) => i.type === 'seed');
        const sd = pick({ value: f.seed, random: f.seedRandom }, ['value', 'random']);
        if (seed && Object.keys(sd).length) form[seed.id] = sd;
      }
      const files = ins.find((i) => i.type === 'images');
      const names = isObj(o.inputs) ? o.inputs[m.id] : null;
      if (files && Array.isArray(names)) {
        form[files.id] = names.filter((n) => typeof n === 'string' && n).slice(0, files.max || 1).map((name) => ({ name }));
      }
      out.forms[m.id] = form;
    });
    return out;
  }

  /** Taking the legacy page over, sessionStorage part: the legacy page's jobs → the runner's job records. */
  function migrateJobs(spec, list) {
    const text = (spec.outputs || []).find((o) => o.type === 'text');
    return (Array.isArray(list) ? list : []).filter((j) => isObj(j) && typeof j.id === 'string' && j.id && typeof j.machine === 'string' && j.machine)
      .map((j) => {
        const { params, images, text: t, ...rest } = j;
        const meta = isObj(params) ? params : {};
        return {
          ...rest,
          mode: meta.mode,
          meta,
          files: (Array.isArray(images) ? images : []).filter((im) => isObj(im) && typeof im.filename === 'string').map((im) => ({ kind: 'image', ...im })),
          texts: t && text ? { [text.id]: String(t) } : {},
        };
      });
  }

  // ---------- what build.js gets ----------

  /**
   * The values of one job. opt: {index, dry, randomSeed}. A random seed is drawn per job
   * (dry runs use the form's number), a fixed one is seed + index; file inputs become the names the
   * service knows, a file not uploaded yet `(待上传 n)`.
   */
  function resolveValues(spec, modeId, form, src, opt) {
    const o = opt || {};
    const index = o.index || 0;
    const view = modeView(spec, modeId, src);
    const out = {};
    modeInputs(spec, modeId).forEach((i) => {
      const raw = form ? form[i.id] : undefined;
      let v = PageParts.resolve(i, raw === null ? undefined : raw, view);
      if (i.type === 'seed') {
        v = v.random && !o.dry ? (o.randomSeed || randomSeed)(index) : v.value + index;
      } else if (FILE_INPUTS.includes(i.type)) {
        let waiting = 0;
        v = (Array.isArray(v) ? v : []).map((it) => {
          // a sound's 参考文本 goes along, so build.js can send it (plugins/tts: voice_text); everything else stays a name
          if (it && typeof it.name === 'string' && it.name) return i.type === 'audio' && it.text ? { name: it.name, text: it.text } : it.name;
          waiting += 1;
          return `(待上传 ${waiting})`;
        });
      }
      out[i.id] = v;
    });
    return out;
  }

  /** Whether a required input counts as empty: as components.js's parts judge it (spaces only are empty). */
  function isEmpty(input, v) {
    if (input.type === 'text' || input.type === 'textarea') return !String(v == null ? '' : v).trim();
    if (FILE_INPUTS.includes(input.type) || input.type === 'loras') return !(Array.isArray(v) && v.length);
    if (input.type === 'number' || input.type === 'count') return v == null || v === '';
    return false;
  }

  /** The first required input left empty (or `pattern` failed), the prompt input first; shown inputs only. */
  function requiredFailure(spec, modeId, form, src) {
    const view = modeView(spec, modeId, src);
    const ins = modeInputs(spec, modeId);
    const value = (i) => PageParts.clean(i, form ? form[i.id] : undefined, view);
    const valueOf = (id) => { const i = ins.find((x) => x.id === id); return i ? value(i) : undefined; };
    const shown = ins.filter((i) => PageParts.whenHolds(i.when, valueOf));
    const order = shown.filter((i) => i.prompt === true).concat(shown.filter((i) => i.prompt !== true));
    for (const i of order) {
      const v = value(i);
      const label = i.label || i.id;
      if (i.required && isEmpty(i, v)) return { input: i.id, message: typeof i.required === 'string' ? i.required : `请填写「${label}」` };
      if (i.pattern && typeof v === 'string' && v.trim()) {
        let ok = true;
        try { ok = new RegExp(i.pattern).test(v); } catch (_) { ok = true; }
        if (!ok) return { input: i.id, message: i.pattern_message || `「${label}」的格式不对` };
      }
    }
    return null;
  }

  /**
   * 复用参数, steps 2–6: fromParams()'s {mode, values} over the current form of that mode (on top
   * of its defaults); followed files and retired ones back to follow; the seed fixed, the count 1;
   * a known ratio kept only when it gives the same size, else a custom size; pictures cut to max.
   */
  function reuseForm(spec, modeId, current, fp, src) {
    const view = modeView(spec, modeId, src);
    const m = view.machine();
    const env = (m && m.env) || null;
    const ins = modeInputs(spec, modeId);
    const f = loadForm(spec, modeId, current, src);
    const pv = fp && isObj(fp.values) ? fp.values : {};
    const typeOf = (k) => (ins.find((i) => i.id === k) || {}).type;
    Object.keys(pv).forEach((k) => { if (typeOf(k) !== 'size') f[k] = clone(pv[k]); });
    ins.forEach((i) => {
      if (i.type === 'select' && i.follow) {
        const file = PageParts.resolveRef(i.follow, env);
        if (f[i.id] && ((file && f[i.id] === file) || (i.retired || []).includes(f[i.id]))) f[i.id] = '';
      } else if (i.type === 'seed') {
        const s = isObj(pv[i.id]) ? pv[i.id] : (isObj(f[i.id]) ? f[i.id] : {});
        f[i.id] = { value: s.value, random: false };
      } else if (i.type === 'count') {
        f[i.id] = 1;
      } else if (i.type === 'size' && isObj(pv[i.id])) {
        const ps = pv[i.id];
        const cur = isObj(f[i.id]) ? f[i.id] : {};
        if (ps.aspect !== undefined) {
          const known = Array.isArray(i.aspects) && i.aspects.includes(ps.aspect);
          const calc = known ? PageParts.sizeOf(i, { aspect: ps.aspect, mp: ps.mp }) : null;
          // a kept ratio keeps the current width and height: they only seed 「自定义」
          f[i.id] = known && calc[0] === ps.width && calc[1] === ps.height
            ? { ...cur, aspect: ps.aspect, mp: ps.mp }
            : { ...cur, aspect: 'custom', mp: ps.mp, width: ps.width, height: ps.height };
        } else if (ps.mp !== undefined) {
          f[i.id] = { ...cur, mp: ps.mp };
        }
      }
      if (FILE_INPUTS.includes(i.type) && Array.isArray(f[i.id])) f[i.id] = f[i.id].slice(0, i.max || 1);
    });
    return f;
  }

  // ---------- the pages ----------

  const PAGES = new Map();
  const VIS = { visible: false, sub: null };

  /** A plugin gets a generated page: enabled, a page spec that is not the stage-1 one, no problems, a runner of this stage. */
  function pageSpecOk(p) {
    return !!(p && p.enabled && isObj(p.page) && !p.page.legacy && !(Array.isArray(p.problems) && p.problems.length)
      && RUNNERS.includes(p.page.runner || 'comfyui'));
  }

  // app.js's helpers are top-level consts: not properties of window, but in the scripts' shared scope
  const panelPlugins = () => (typeof enabledPlugins === 'function' ? enabledPlugins() : []);
  /** The page that takes the legacy page's state and old pictures: the first such enabled plugin. */
  const migrateId = () => { const p = panelPlugins().find((x) => pageSpecOk(x) && x.page.migrate === MIGRATE); return p ? p.id : null; };
  function orderedPages() {
    const order = panelPlugins().map((p) => p.id);
    return Array.from(PAGES.values()).sort((a, b) => order.indexOf(a.plugin) - order.indexOf(b.plugin));
  }

  /** The page a picture's params belong to: params.plugin, else the picture's plugin folder, else (v1) the migrate page. */
  function ownerOf(params, itemPlugin) {
    if (!isObj(params)) return null;
    if (typeof params.plugin === 'string' && params.plugin) return PAGES.get(params.plugin) || null;
    if (itemPlugin) return PAGES.get(itemPlugin) || null;
    const mid = params.v === 1 ? migrateId() : null;
    return mid ? PAGES.get(mid) || null : null;
  }

  function bugText(name, e) {
    if (!e || typeof e !== 'object') return `「${name}」的 build.js 出错：${String(e)}`;
    if (e.kind === 'unsupported') return String(e.message);
    return `「${name}」的 build.js 出错${e.line ? `（第 ${e.line} 行）` : ''}：${e.message}`;
  }

  /**
   * The machines as the machine bar shows them (page.machines()): every held machine with this plugin's
   * instance. `deploy` identifies the deployment (the runner's caps cache): the panel's nonce when it sends
   * one, else when the deployment became ready.
   */
  function machineList(pluginId) {
    if (typeof state === 'undefined' || !state.machines) return null;
    return state.machines.map((m) => {
      const i = (m.instances || []).find((x) => x.plugin === pluginId) || null;
      return {
        key: machineKey(m.account, m.session), session: m.session, label: m.label, accountTag: accountTag(m.account),
        installing: !!(m.agent && m.agent.installing),
        instance: i && {
          phase: i.phase, connected: !!i.connected, step: i.step, progress: i.progress, error: i.error, url: i.url,
          variant: i.variant, variant_name: i.variant_name, log: i.log, changed: !!i.changed, settings_changed: !!i.settings_changed,
          nonce: i.nonce || '', started_at: i.started_at || 0, ready_at: i.ready_at || 0,
          deploy: i.nonce || `${i.started_at || 0}:${i.ready_at || 0}`,
        },
      };
    });
  }

  const isChatSpec = (spec) => !!spec && spec.layout === 'chat';

  /** What stands in for a chat page while static/chat.js has no PageLayouts.chat yet: the page hooks, one note. */
  function chatStub(plugin, note) {
    const id = plugin.id;
    let p = plugin;
    let shown = false;
    let wrap = null;
    const spec = () => normalizePage(p.page);
    const pane = typeof document !== 'undefined' ? document.getElementById('create-pane-page') : null;
    if (pane) {
      wrap = el('div', 'gen-page');
      wrap.dataset.plugin = id;
      const card = el('div', 'card gen-card');
      card.dataset.plugin = id;
      card.append(el('h2', '', spec().title || p.name || id), el('p', 'muted', note || '对话页还没有装好'));
      wrap.appendChild(card);
      wrap.hidden = true;
      pane.appendChild(wrap);
    }
    const none = () => undefined;
    return {
      plugin: id,
      get spec() { return spec(); },
      get el() { return wrap; },
      get runner() { return null; },
      pluginName: () => p.name || id,
      webUiTitle: () => (p.web_ui ? p.web_ui.title || '' : ''),
      mode: () => 'chat',
      setShown(on) { shown = !!on; if (wrap) wrap.hidden = !shown; },
      pick: none,
      activate: none,
      pluginChanged(np) { p = np; },
      machinesChanged: none,
      libraryChanged: none,
      chatChanged: none,
      saveNow: none,
      dispose() { if (wrap) wrap.remove(); wrap = null; },
      canReuse: () => false,
      canSend: () => false,
      send: () => Promise.resolve(),
      paramsView: () => [],
      fromParams: () => Promise.resolve(null),
      machine: () => null,
      machineKey: () => '',
      machines: () => machineList(id),
    };
  }

  function makePage(plugin) {
    if (isChatSpec(normalizePage(plugin.page))) {
      // the chat page is written in chat.js (PageLayouts.chat)
      return typeof PageLayouts === 'object' && PageLayouts && typeof PageLayouts.chat === 'function' ? PageLayouts.chat(plugin) : chatStub(plugin);
    }
    // the http runner is written in runners.js: without it the page is a note, never an error
    if (normalizePage(plugin.page).runner === 'http' && !(typeof PageRunners === 'object' && PageRunners && typeof PageRunners.http === 'function')) {
      return chatStub(plugin, plugin.placeholder ? String(plugin.placeholder) : '这个页面要用「http」运行，这个面板版本还没有它');
    }
    const id = plugin.id;
    const enc = encodeURIComponent;
    const FORMS_KEY = `cg-page:${id}`;
    const MACHINE_KEY = `cg-page:${id}:machine`;
    const JOBS_KEY = `cg-page:${id}:jobs`;
    const st = {
      plugin, sig: JSON.stringify(plugin.page), spec: normalizePage(plugin.page),
      mode: '', forms: {}, otherForms: {}, machine: '', shown: false,
      preview: null, queue: null, sel: null, submitting: false, busy: false, refusal: '', hint: '',
      lists: { machine: '', error: '', sig: '' }, machineSig: '',
      dry: { timer: null, busy: false, again: false, key: '', result: null, error: '' },
      build: { key: '', state: 'none', fns: [], error: null, promise: null },
      saveTimer: null, disposed: false,
    };
    const ui = {};
    let runner = null;

    const pluginNow = () => (typeof pluginById === 'function' && pluginById(id)) || st.plugin;
    const name = () => pluginNow().name || id;
    const machineRec = () => (state.machines || []).find((m) => machineKey(m.account, m.session) === st.machine) || null;
    const instOf = (m) => (m ? (m.instances || []).find((i) => i.plugin === id) || null : null);
    const promptInput = () => (st.spec.inputs || []).find((i) => i.prompt === true && i.id) || null;
    const countInput = () => modeInputs(st.spec, st.mode).find((i) => i.type === 'count') || null;
    const machineLists = () => Object.values(st.spec.lists || {}).some((s) => isObj(s) && (s.models || s.enum));
    const listsKnown = () => !machineLists() || (!!st.machine && st.lists.machine === st.machine);
    const noParse = () => !!(st.spec.runner === 'http' && st.build.state === 'ok' && !st.build.fns.includes('parse'));
    const buildBroken = () => st.build.state === 'error' || st.build.state === 'unsupported' || noParse();

    // ---------- the page object of components.js and runners.js ----------
    const page = {
      plugin: id,
      get spec() { return st.spec; },
      pluginName: name,
      webUiTitle: () => { const pp = pluginNow(); return pp.web_ui ? pp.web_ui.title || '' : ''; },
      mode: () => st.mode,
      modeById: (mid) => modeOf(st.spec, mid),
      defaultOf: (iid) => defaultIn(st.spec, st.mode, iid),
      onChange(iid) {
        // the parts' values are read whole on save and submit; here only what follows a change
        st.refusal = '';
        if (iid != null && ui.formApi && ui.formApi.parts.has(iid)) st.forms[st.mode][iid] = ui.formApi.parts.get(iid).read();
        // another model for 扩写 on the machine: the 扩写 row names it
        const pi = promptInput();
        if (pi && pi.expand_model && iid === pi.expand_model) refreshPrompt();
        saveSoon();
        updateSubmit();
        scheduleDry();
      },
      submit: () => submitClick(),
      // the prompt's 扩写 (components.js, spec.expand)
      expandChoices: () => {
        const outside = typeof expandSettings === 'function' ? expandSettings() : {};
        return {
          external: !!outside.configured,
          machine: st.spec.runner !== 'http' && !(st.build.state === 'ok' && !st.build.fns.includes('expand')),
          // the models' names, '' while not known (no outside model set up, no machine picked)
          externalName: outside.configured ? String(outside.model || '') : '',
          machineName: expandModelName(),
        };
      },
      expand: (model, text) => expandPrompt(model, text),
      reset,
      setMode,
      count() {
        const c = countInput();
        const part = c && ui.formApi ? ui.formApi.parts.get(c.id) : null;
        return part ? part.read() : 1;
      },
      machine() {
        const m = machineRec();
        if (!m) return null;
        const i = instOf(m);
        return {
          key: st.machine, session: m.session, label: m.label, vram_gb: m.vram_gb == null ? null : m.vram_gb,
          variant: (i && i.variant) || '', variant_name: (i && i.variant_name) || '', env: i && isObj(i.env) ? i.env : {},
        };
      },
      machineKey: () => st.machine,
      machines: () => machineList(id),
      /** The user picked a machine; '' picks none (the state before the first pick). */
      selectMachine(key) {
        const k = key ? String(key) : '';
        if (k === st.machine) return;
        setMachine(k);
        activate();
      },
      ready() { const i = instOf(machineRec()); return !!(i && i.phase === 'ready' && i.connected); },
      visible: () => VIS.visible,
      // read by components.js without arguments, reported by the runner with them
      queue(n) {
        if (!arguments.length) return st.queue;
        st.queue = n;
        if (ui.bar) ui.bar.update();
        return undefined;
      },
      preview(jobId, url) {
        if (!arguments.length) return st.preview;
        st.preview = url ? { url, job: jobId } : null;
        if (ui.stage) ui.stage.update();
        return undefined;
      },
      list: (n) => (runner ? runner.list(n) : null),
      setting(sid) { const s = pluginNow().settings; return s ? s[sid] : undefined; },
      deploy(key, again) {
        const [account, session] = String(key).split('/');
        return again ? plugRedeploy(account, session, id) : plugDeployDialog(account, session, id);
      },
      // deploying from the page, with the variant the user saw (the same API as the dialog)
      variants: () => (pluginNow().variants || []).map((v) => ({ id: v.id, name: v.name, vram_gb: v.vram_gb || 0 })),
      autoVariant(key) {
        const m = (state.machines || []).find((x) => machineKey(x.account, x.session) === key);
        return (m && m.auto_variants && m.auto_variants[id]) || '';
      },
      blocker(key) {
        const m = (state.machines || []).find((x) => machineKey(x.account, x.session) === key);
        return m && typeof plugBlocker === 'function' ? plugBlocker(pluginNow(), m) : '';
      },
      async deployOn(key, variant) {
        const [account, session] = String(key).split('/');
        const r = await api('POST', '/api/plugins/deploy', { account, session, plugin: id, variant: variant || undefined });
        toast(r.message);
      },
      gotoPlugins() {
        activateTab('plugins');
        history.replaceState(null, '', '#plugins');
      },
      jobs: () => (runner ? runner.machineJobs() : []),
      waitingItems: () => (runner ? runner.waiting() : []),
      waitingLoaded: () => !!(runner && runner.waitingLoaded()),
      selected: () => st.sel,
      select(path) {
        st.sel = path || null;
        drawSide();
      },
      openWaiting,
      openJob,
      stageError: (path) => runner.stageError(path),
      decide: (items, keep) => runner.decide(items, keep),
      isDecided: (path) => runner.isDecided(path),
      cancel: (job) => runner.cancel(job),
      removeJob: (job) => runner.removeJob(job),
      clearJobs: () => runner.clearJobs(),
      // the whole submit, its checks included: the button stays off and the hint line keeps its progress text
      submitting: () => st.submitting || st.busy,
      hint: () => st.hint,
      canReuse(item) {
        const meta = item.meta || item.params;
        return !!(meta && meta.mode && modeOf(st.spec, meta.mode) && ownerOf(meta, item.plugin) === page);
      },
      reuse: (item) => reuse(item).catch((e) => toast(e.message, 'error')),
      canSend(item, action) {
        const input = action && action.mode && modeOf(st.spec, action.mode) ? modeInputs(st.spec, action.mode).find((i) => i.id === action.input) : null;
        if (!input || !FILE_INPUTS.includes(input.type)) return false;
        const kind = item.kind || kindOfName(item.name || item.path || item.src);
        return input.type === 'images' ? kind === 'image' : kind === 'audio';
      },
      send,
      describe,
      // runner reports
      jobChanged(job, full) {
        if (job && !full) {
          autoSelect();
          ui.jobs.updateJob(job);
          ui.stage.update();
          ui.strip.update();
          ui.review.update();
          drawTexts();
        } else {
          drawSide();
        }
      },
      jobFinished() {},
      // for checks and the editor's 「试运行」
      form(mid) {
        syncForm();
        return clone(persistForm(st.spec, st.forms[mid || st.mode] || {}));
      },
      get lists() { return listsKnown() && runner ? runner.listsNow() : null; },
      resolved(mid) {
        const m = mid || st.mode;
        syncForm();
        return resolveValues(st.spec, m, st.forms[m] || {}, page, { index: 0, dry: true });
      },
      async dryBuild(mid) {
        const m = mid || st.mode;
        if (!(await ensureBuild())) throw new Error(buildBrokenText());
        const values = page.resolved(m);
        return BuildBox.call(st.build.key, 'build', [{ mode: m, values }, buildCtx(m, runner.jobCtx(m, 0, 1), true)]);
      },
      testCtx(mid) {
        const ctx = buildCtx(mid, runner.jobCtx(mid, 0, 1), false);
        // no machine: every list known and empty, so every file the job needs shows as missing
        if (!ctx.machine) Object.keys(ctx.lists).forEach((k) => { ctx.lists[k] = []; });
        return ctx;
      },
      get runner() { return runner; },
      get el() { return ui.wrap || null; },
      // used by the module
      pick: () => pickMachine(),
      activate: () => activate(),
      setShown,
      pluginChanged,
      machinesChanged,
      // the panel's settings changed: the stage's hint (自动放入素材库), the 扩写 row's outside model
      settingsChanged: () => { if (ui.stage) ui.stage.update(); refreshPrompt(); },
      libraryChanged: (change) => runner.libraryChanged(change),
      addFiles,
      paramsView,
      saveNow: () => saveForms(),
      fromParams: (meta) => fromParamsOf(meta),
      dispose,
    };

    // ---------- state ----------

    /** The legacy page's browser state, once per storage, before the runner reads its jobs. */
    function migrateLegacy() {
      try {
        if (localStorage.getItem(FORMS_KEY) == null) {
          const raw = localStorage.getItem('cg-gen') || localStorage.getItem('cg-gen:default');
          let old = null;
          try { old = raw ? JSON.parse(raw) : null; } catch (_) { old = null; }
          if (isObj(old)) localStorage.setItem(FORMS_KEY, JSON.stringify(migrateForms(st.spec, old)));
          const m = localStorage.getItem('cg-gen-machine');
          if (m && localStorage.getItem(MACHINE_KEY) == null) localStorage.setItem(MACHINE_KEY, m);
        }
      } catch (_) { /* no storage: nothing to take over */ }
      try {
        if (sessionStorage.getItem(JOBS_KEY) == null) {
          let old = null;
          try { old = JSON.parse(sessionStorage.getItem('cg-gen-jobs') || 'null'); } catch (_) { old = null; }
          const jobs = migrateJobs(st.spec, old);
          if (jobs.length) sessionStorage.setItem(JOBS_KEY, JSON.stringify(jobs));
          const c = sessionStorage.getItem('cg-gen-client');
          if (c && !sessionStorage.getItem('cg-page-client')) sessionStorage.setItem('cg-page-client', c);
        }
      } catch (_) { /* no storage */ }
    }

    function loadState() {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(FORMS_KEY) || 'null'); } catch (_) { saved = null; }
      const forms = isObj(saved) && isObj(saved.forms) ? saved.forms : {};
      st.forms = {};
      st.otherForms = {};
      Object.keys(forms).forEach((m) => { if (!modeOf(st.spec, m)) st.otherForms[m] = forms[m]; });
      st.spec.modes.forEach((m) => { st.forms[m.id] = loadForm(st.spec, m.id, forms[m.id], page); });
      st.mode = isObj(saved) && modeOf(st.spec, saved.mode) ? saved.mode : (st.spec.modes[0] ? st.spec.modes[0].id : '');
    }

    /** The values of the form shown, into the state. */
    function syncForm() {
      if (ui.formApi && st.forms[st.mode]) Object.assign(st.forms[st.mode], ui.formApi.read());
    }

    function saveForms() {
      clearTimeout(st.saveTimer);
      st.saveTimer = null;
      if (st.disposed) return;
      syncForm();
      const forms = { ...st.otherForms };
      Object.keys(st.forms).forEach((m) => { forms[m] = persistForm(st.spec, st.forms[m]); });
      try { localStorage.setItem(FORMS_KEY, JSON.stringify({ v: 1, mode: st.mode, forms })); } catch (_) { /* for this visit only */ }
    }

    function saveSoon() {
      clearTimeout(st.saveTimer);
      st.saveTimer = setTimeout(saveForms, SAVE_MS);
    }

    // ---------- the page's elements ----------

    function heading() { return st.spec.title || name(); }

    function buildDom() {
      const pane = document.getElementById('create-pane-page');
      if (!pane) return;
      const old = ui.wrap;
      const wrap = el('div', 'gen-page');
      wrap.dataset.plugin = id;
      wrap.hidden = !st.shown;
      const card = el('div', 'card gen-card');
      card.dataset.plugin = id;
      const head = el('div', 'card-head');
      const title = el('h2', '', heading());
      const bar = PageParts.machineBar(page);
      head.append(title, bar.el);
      const buildNote = el('div', 'gen-note error');
      buildNote.dataset.part = 'build-note';
      buildNote.hidden = true;
      const modes = PageParts.modes(page);
      // one mode needs no tabs
      modes.el.hidden = st.spec.modes.length < 2;
      const simple = st.spec.layout === 'simple';
      const layout = el('div', simple ? 'gen-layout simple' : 'gen-layout');
      card.classList.toggle('simple', simple);
      // 还没有接模型: the bar's own deploy note gives way to this one
      const phNote = el('div', 'gen-note gen-placeholder');
      phNote.dataset.part = 'placeholder-note';
      phNote.hidden = true;
      bar.note.classList.add('ph-off');
      const form = el('form', 'gen-form');
      form.autocomplete = 'off';
      form.noValidate = true;
      const submit = PageParts.submit(page);
      form.appendChild(submit.el);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        submitClick();
      });
      const side = el('div', 'gen-side');
      const stage = PageParts.stage(page);
      const strip = PageParts.strip(page);
      const review = PageParts.review(page);
      const texts = st.spec.outputs.filter((o) => o.type === 'text').map((o) => PageParts.textOut(page, o));
      const jobs = PageParts.jobs(page);
      side.append(stage.el, strip.el, review.el, ...texts.map((t) => t.el), jobs.el);
      layout.append(form, side);
      card.append(head, bar.note, phNote, buildNote, modes.el, layout);
      wrap.appendChild(card);
      // pictures dropped anywhere on the card
      const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
      card.addEventListener('dragover', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', (e) => { if (!card.contains(e.relatedTarget)) card.classList.remove('drag-over'); });
      card.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        card.classList.remove('drag-over');
        addFiles(e.dataTransfer.files);
      });
      Object.assign(ui, { wrap, card, title, bar, buildNote, phNote, modes, form, submit, stage, strip, review, texts, jobs, formApi: null });
      if (old) old.replaceWith(wrap); else pane.appendChild(wrap);
      drawForm();
      drawBuildNote();
      bar.update();
      drawPlaceholder();
      drawSide();
      updateHint();
    }

    /** A plugin with `placeholder` shows why it cannot run, with the way to the 插件 page; submit stays off. */
    function drawPlaceholder() {
      const note = ui.phNote;
      if (!note) return;
      const text = pluginNow().placeholder || '';
      note.textContent = '';
      note.hidden = !text;
      if (ui.card) ui.card.dataset.placeholder = text ? '1' : '';
      if (!text) return;
      note.appendChild(el('span', '', `还没有接模型：${String(text).replace(/^还没有接模型[：:]\s*/, '')}`));
      const go = makeButton('去「插件」页', 'small', () => page.gotoPlugins());
      go.dataset.act = 'goto-plugins';
      note.appendChild(el('span', 'row', ''));
      note.lastChild.appendChild(go);
    }

    function drawForm() {
      if (!ui.form) return;
      if (ui.formApi) ui.formApi.el.remove();
      if (!st.forms[st.mode]) st.forms[st.mode] = loadForm(st.spec, st.mode, {}, page);
      const f = PageParts.form(page, st.mode);
      ui.formApi = f;
      f.write(st.forms[st.mode]);
      ui.form.insertBefore(f.el, ui.submit.el);
      ui.modes.update();
      updateSubmit();
    }

    /** What the stage shows when nobody picked: like the legacy page, the oldest waiting picture while nothing runs. */
    function autoSelect() {
      const list = runner.waiting();
      const jobs = runner.machineJobs();
      const active = jobs.some((j) => j.status === 'running' || j.status === 'queued');
      if (st.sel && !list.some((it) => it.path === st.sel)) st.sel = null;
      if (!st.sel && !active && list[0]) st.sel = list[0].path;
    }

    function drawTexts() {
      const s = PageParts.stageState(page);
      ui.texts.forEach((t) => t.update(s.item ? s.item.job : s.running));
    }

    function drawSide() {
      if (!ui.stage || st.disposed) return;
      autoSelect();
      ui.stage.update();
      ui.strip.update();
      ui.review.update();
      ui.jobs.update();
      drawTexts();
    }

    function updateSubmit() {
      if (!ui.submit) return;
      ui.submit.update();
      if (buildBroken() || pluginNow().placeholder) ui.submit.button.disabled = true;
    }

    /** M5: the line under the button. */
    function computeHint() {
      if (pluginNow().placeholder) return '还没有接模型，现在不能生成。';
      if (!page.ready()) return `「${name()}」没有运行，暂时生成不了；「素材库」里的图片照样能看。`;
      if (st.refusal) return st.refusal;
      if (!listsKnown()) return st.lists.error || '正在读取机器上的模型…';
      if (st.dry.error) return st.dry.error;
      const r = st.dry.result;
      if (r && Array.isArray(r.missing) && r.missing.length) return r.missing_note || `机器上没有这些模型：${r.missing.join('、')}`;
      return '';
    }

    function updateHint() {
      st.hint = computeHint();
      updateSubmit();
    }

    function buildBrokenText() {
      const e = st.build.error || {};
      if (noParse()) return `「${name()}」的 build.js 没有 parse()：runner: http 要用它读服务的回复`;
      if (st.build.state === 'unsupported') return String(e.message || '这个浏览器不能隔离运行插件脚本');
      if (e.kind === 'fetch') return `读不到「${name()}」的 build.js（${st.spec.build}）：${e.message}`;
      if (e.line) return `「${name()}」的 build.js 第 ${e.line} 行有错误：${e.message}。在「插件」页「编辑」里改好后刷新。`;
      return `「${name()}」的 build.js 有错误：${e.message || '加载失败'}。在「插件」页「编辑」里改好后刷新。`;
    }

    /** Build.js does not load (or cannot run in this browser): a note, the form still drawn, submit off. */
    function drawBuildNote() {
      const note = ui.buildNote;
      if (!note) return;
      note.textContent = '';
      if (!buildBroken()) {
        note.hidden = true;
        return;
      }
      const e = st.build.error || {};
      note.appendChild(el('span', '', st.build.state === 'unsupported'
        ? `${buildBrokenText()}：「${name()}」的页面要在浏览器的隔离环境里运行插件的 build.js，换一个新版的 Edge、Chrome、Firefox 或 Safari 再试。`
        : buildBrokenText()));
      if (st.build.state === 'error') {
        const row = el('span', 'row');
        const edit = makeButton('编辑', 'small');
        edit.dataset.act = 'edit-build';
        edit.addEventListener('click', () => withBusy(edit, () => plugEditor(id, { file: st.spec.build, line: e.line, column: e.column })));
        const how = el('a', 'btn-link', '怎么写？');
        how.href = '/guide.html#build-errors';
        how.target = '_blank';
        how.rel = 'noopener';
        row.append(edit, how);
        note.appendChild(row);
      }
      note.hidden = false;
    }

    // ---------- build.js ----------

    /** build.js of the installed package in the build box; resolves true when it can be called. */
    function ensureBuild() {
      const key = `${id}@${pluginNow().package || ''}`;
      const b = st.build;
      const retry = b.state === 'error' && b.error && (b.error.kind === 'fetch' || b.error.kind === 'crash');
      if (b.key === key && b.promise && !retry) return b.promise;
      if (b.key && b.key !== key && typeof BuildBox === 'object') BuildBox.drop(b.key);
      const nb = { key, state: 'loading', fns: [], error: null, promise: null };
      st.build = nb;
      nb.promise = (async () => {
        let source;
        try {
          const r = await apiRaw('GET', `/api/plugins/${enc(id)}/file?path=${enc(st.spec.build)}`, { text: true });
          if (!r.ok) throw new Error((r.data && r.data.error) || `HTTP ${r.status}`);
          source = String(r.data == null ? '' : r.data);
        } catch (e) {
          if (st.build !== nb) return false;
          Object.assign(nb, { state: 'error', error: { kind: 'fetch', message: e.message, line: 0, column: 0 } });
          drawBuildNote();
          updateSubmit();
          return false;
        }
        const res = await BuildBox.load(key, source);
        if (st.build !== nb) return false;
        if (res && res.ok) Object.assign(nb, { state: 'ok', fns: res.fns || [] });
        else Object.assign(nb, { state: res && res.error && res.error.kind === 'unsupported' ? 'unsupported' : 'error', error: (res && res.error) || { kind: 'crash', message: '加载失败' } });
        drawBuildNote();
        updateSubmit();
        return nb.state === 'ok';
      })();
      return nb.promise;
    }

    function settingsView() {
      const pp = pluginNow();
      const secret = new Set((pp.settings_schema || []).filter((s) => s.type === 'secret').map((s) => s.id));
      const out = {};
      Object.keys(pp.settings || {}).forEach((k) => { if (!secret.has(k)) out[k] = clone(pp.settings[k]); });
      return out;
    }

    /** The build ctx: no tokens and no secret settings; the env is the deployed one (no CG_* names). */
    function buildCtx(mode, job, dry) {
      const m = page.machine();
      return {
        plugin: id,
        page: st.spec,
        machine: m ? { label: m.label, vram_gb: m.vram_gb, variant: m.variant, variant_name: m.variant_name, env: clone(m.env) } : null,
        lists: clone(runner.listsNow()),
        settings: settingsView(),
        job: job || { index: 0, count: 1, stamp: '', prefix: '' },
        dry: !!dry,
      };
    }

    // ---------- the machine ----------

    /** B2: the first time, the machine used last, else the first that runs the plugin; never a switch by itself. */
    function pickMachine() {
      const ms = page.machines();
      if (!st.machine && ms) {
        const runs = ms.filter((m) => m.instance && m.instance.phase === 'ready' && m.instance.connected);
        if (runs.length) {
          let saved = null;
          try { saved = localStorage.getItem(MACHINE_KEY); } catch (_) { saved = null; }
          setMachine((runs.find((m) => m.key === saved) || runs[0]).key);
        } else if (ms.length) {
          // nothing runs it yet: show the machine being deployed to, else the first, so its deploy button is there
          setMachine((ms.find((m) => m.instance && m.instance.phase === 'deploying') || ms[0]).key);
        }
      }
      if (ui.bar) ui.bar.update();
    }

    /** B5: another machine: its socket, lists, preview, queue count and stage pick start over. */
    function setMachine(key) {
      runner.close();
      st.machine = key;
      try { if (key) localStorage.setItem(MACHINE_KEY, key); } catch (_) { /* for this visit only */ }
      Object.assign(st, { preview: null, sel: null, queue: null, refusal: '' });
      st.lists = { machine: '', error: '', sig: '' };
      st.dry.key = '';
      st.dry.result = null;
      st.dry.error = '';
      st.machineSig = machineSig();
      if (!ui.bar) return;
      ui.bar.update();
      if (ui.formApi) ui.formApi.refresh();
      drawSide();
      updateHint();
    }

    const machineSig = () => { const m = page.machine(); return JSON.stringify([st.machine, m && m.variant, m && m.env, page.ready()]); };

    /** The machine's lists, at most `maxAge` old; the form follows when they changed. */
    function readLists(maxAge) {
      const machine = st.machine;
      return runner.lists(undefined, { maxAge }).then((v) => {
        if (st.machine !== machine || st.disposed) return v;
        st.lists.machine = machine;
        st.lists.error = '';
        const sig = JSON.stringify(runner.listsNow());
        if (sig !== st.lists.sig) {
          st.lists.sig = sig;
          if (ui.formApi) ui.formApi.refresh();
          st.dry.key = '';
        }
        updateHint();
        scheduleDry();
        return v;
      }, (e) => {
        if (st.machine === machine && !st.disposed) {
          st.lists.error = e.message;
          updateHint();
        }
        throw e;
      });
    }

    /** A7, M2: socket, lists and waiting pictures, when the page is in view or the machine is ready. */
    function activate() {
      if (st.disposed) return;
      if (ui.bar) ui.bar.update();
      if (page.ready()) {
        runner.connect();
        readLists(LISTS_ACTIVE).catch(() => {});
      }
      if (VIS.visible && runner.pending.dirty) runner.loadPending();
      updateHint();
    }

    function machinesChanged() {
      pickMachine();
      const i = instOf(machineRec());
      if (page.ready()) runner.watchLog(i && i.log);
      else runner.close();
      const sig = machineSig();
      if (sig !== st.machineSig) {
        st.machineSig = sig;
        // the deployed env (follow, exclude) or the readiness changed
        if (ui.formApi) ui.formApi.refresh();
        st.dry.key = '';
        scheduleDry();
      }
      updateHint();
      const open = runner.machineJobs().some((j) => j.status === 'queued' || j.status === 'running');
      if (VIS.visible || open) activate();
    }

    // ---------- modes, reset, files ----------

    function setMode(mid) {
      if (!modeOf(st.spec, mid) || (mid === st.mode && ui.formApi)) return;
      syncForm();
      st.mode = mid;
      st.refusal = '';
      st.dry.result = null;
      st.dry.error = '';
      st.dry.key = '';
      drawForm();
      saveSoon();
      updateHint();
      scheduleDry();
    }

    /** W4: this mode's defaults; the inputs of `reset.keep` and the pictures (not parameters) stay. */
    function reset() {
      syncForm();
      const cur = st.forms[st.mode] || {};
      const fresh = loadForm(st.spec, st.mode, {}, page);
      ((st.spec.reset && st.spec.reset.keep) || []).forEach((k) => { if (cur[k] !== undefined) fresh[k] = cur[k]; });
      modeInputs(st.spec, st.mode).forEach((i) => { if (FILE_INPUTS.includes(i.type)) fresh[i.id] = cur[i.id]; });
      st.forms[st.mode] = { ...cur, ...fresh };
      st.refusal = '';
      ui.formApi.write(st.forms[st.mode]);
      saveSoon();
      updateHint();
      scheduleDry();
      const m = modeOf(st.spec, st.mode);
      toast(`「${m ? m.label : st.mode}」的参数已恢复默认`);
    }

    /** L5: dropped or pasted files go to the first file input; a mode without one switches to `paste_mode` first. */
    function addFiles(files) {
      if (!ui.formApi) return;
      let parts = ui.formApi.fileParts();
      if (!parts.length) {
        const target = st.spec.paste_mode ? modeOf(st.spec, st.spec.paste_mode) : null;
        if (!target) {
          toast(`「${heading()}」的这个方式不用文件`, 'error');
          return;
        }
        setMode(target.id);
        toast(`已切换到「${target.label}」`);
        parts = ui.formApi.fileParts();
        if (!parts.length) return;
      }
      parts[0].addFiles(files, null);
    }

    /** V4c: the page in view: its sub-page, then its card. */
    function showPage() {
      if (state.createSub !== `create/${id}`) {
        activateTab(`create/${id}`);
        history.replaceState(null, '', `#create/${id}`);
      }
      if (ui.card) ui.card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function focusPrompt() {
      const p = promptInput();
      if (p && ui.formApi && ui.formApi.parts.has(p.id)) ui.formApi.parts.get(p.id).focus({ preventScroll: true });
    }

    // ---------- submit ----------

    /** A user's mistake: the input focused, the message in the hint line and (thrown) as a toast. */
    function refuse(inputId, message) {
      if (inputId && ui.formApi && ui.formApi.parts.has(inputId)) ui.formApi.parts.get(inputId).focus();
      st.refusal = message;
      updateHint();
      throw new Error(message);
    }

    /** One call of build.js: a user error refuses, anything else is a bug of build.js. */
    async function callBuild(fn, args) {
      try {
        return await BuildBox.call(st.build.key, fn, args);
      } catch (e) {
        if (e && e.kind === 'user') refuse(e.input, e.message);
        throw new Error(bugText(name(), e));
      }
    }

    /** The prompt's part again (its 扩写 row names the models, which follow the settings and another input). */
    function refreshPrompt() {
      const pi = promptInput();
      const part = pi && ui.formApi ? ui.formApi.parts.get(pi.id) : null;
      if (part && part.refresh) part.refresh();
    }

    /**
     * The name of the model 扩写 uses on the machine: what the input the prompt's `expand_model` names
     * holds now (a select's name for it, else the file's name), '' while that is not known.
     */
    function expandModelName() {
      const pi = promptInput();
      const holder = pi && pi.expand_model ? (st.spec.inputs || []).find((i) => i.id === pi.expand_model) : null;
      if (!holder || !machineRec() || !st.forms[st.mode]) return '';
      let value = '';
      try { value = resolveValues(st.spec, st.mode, st.forms[st.mode], page, { index: 0, dry: true })[holder.id]; } catch (_) { value = ''; }
      if (typeof value !== 'string' || !value) return '';
      const named = isObj(holder.names) ? holder.names[value] : null;
      if (Array.isArray(named) && named[0]) return String(named[0]);
      return value.replace(/\\/g, '/').split('/').pop().replace(/\.(safetensors|sft|gguf|ckpt|pth|pt|bin)$/i, '');
    }

    /**
     * 扩写 of the prompt: the outside model of the 设置 tab (the panel asks it), or the machine's model
     * (build.js expand, run by the runner as a text-only workflow). Both follow the 设置 tab's instruction.
     */
    async function expandPrompt(model, text) {
      const prompt = String(text == null ? '' : text).trim();
      if (!prompt) throw new Error('先写提示词');
      if (model === 'external') {
        const r = await api('POST', '/api/expand', { prompt });
        return String((r && r.text) || '');
      }
      if (!page.ready()) {
        throw new Error(st.machine ? `选中的机器上「${name()}」没有在运行：换一台，或者改用外部模型` : `先在上面选一台运行「${name()}」的机器，或者改用外部模型`);
      }
      if (!(await ensureBuild())) throw new Error(buildBrokenText());
      if (!st.build.fns.includes('expand') || typeof runner.runText !== 'function') throw new Error(`「${name()}」不能用机器上的模型扩写，请改用外部模型`);
      syncForm();
      const mode = st.mode;
      const values = resolveValues(st.spec, mode, st.forms[mode], page, { index: 0, dry: true });
      const pi = promptInput();
      if (pi) values[pi.id] = prompt;
      const ctx = { ...buildCtx(mode, null, true), expandSystem: typeof expandSettings === 'function' ? expandSettings().system : '' };
      let built;
      try {
        built = await BuildBox.call(st.build.key, 'expand', [{ mode, values }, ctx]);
      } catch (e) {
        throw new Error(e && e.kind === 'user' ? e.message : bugText(name(), e));
      }
      if (!isObj(built) || !isObj(built.prompt) || built.text == null) throw new Error(`「${name()}」的 build.js：expand() 要返回 { prompt, text }`);
      return runner.runText(built.prompt, String(built.text));
    }

    async function doSubmit() {
      if (!page.ready()) {
        throw new Error(st.machine ? `选中的机器上「${name()}」没有在运行，请换一台` : `先在上面选一台运行「${name()}」的机器`);
      }
      syncForm();
      const mode = st.mode;
      const machine = st.machine;
      const form = st.forms[mode];
      const failed = requiredFailure(st.spec, mode, form, page);
      if (failed) refuse(failed.input, failed.message);
      if (!(await ensureBuild())) throw new Error(buildBrokenText());
      const draft = resolveValues(st.spec, mode, form, page, { index: 0, dry: true });
      const c = countInput();
      const count = c ? Math.max(1, Math.round(Number(draft[c.id]) || 1)) : 1;
      if (st.build.fns.includes('validate')) {
        const v = await callBuild('validate', [{ mode, values: draft }, buildCtx(mode, runner.jobCtx(mode, 0, count), true)]);
        if (Array.isArray(v) && v.length && v[0]) refuse(v[0].input, String(v[0].message || ''));
      }
      await readLists(LISTS_SUBMIT);
      if (st.machine !== machine) throw new Error('机器换了，请再点一次');
      // the files the machine lacks, before anything is uploaded
      const check = await callBuild('build', [{ mode, values: draft }, buildCtx(mode, runner.jobCtx(mode, 0, count), true)]);
      if (check && Array.isArray(check.missing) && check.missing.length) {
        throw new Error(check.missing_note || `机器上没有这些模型：${check.missing.join('、')}`);
      }
      st.submitting = true;
      updateSubmit();
      try {
        const items = modeInputs(st.spec, mode).filter((i) => FILE_INPUTS.includes(i.type)).flatMap((i) => (Array.isArray(form[i.id]) ? form[i.id] : []));
        if (items.some((it) => it && (!it.name || it.lib))) ui.submit.setHint('正在上传图片…');
        for (const it of items) {
          if (it) it.name = await runner.prepareFile(it);
        }
        saveSoon();
        ui.submit.setHint(count > 1 ? `正在提交 ${count} 个任务…` : '正在提交…');
        const seed = modeInputs(st.spec, mode).find((i) => i.type === 'seed');
        const random = !!(seed && form[seed.id] && form[seed.id].random);
        let last = null;
        for (let i = 0; i < count; i += 1) {
          const values = resolveValues(st.spec, mode, form, page, { index: i });
          const job = runner.jobCtx(mode, i, count);
          const built = await callBuild('build', [{ mode, values }, buildCtx(mode, job, false)]);
          if (i === 0 && built && Array.isArray(built.missing) && built.missing.length) {
            throw new Error(built.missing_note || `机器上没有这些模型：${built.missing.join('、')}`);
          }
          await runner.submit(built, { ...job, mode, values, ctx: buildCtx(mode, job, false) });
          if (seed) last = values[seed.id];
        }
        // K3: a random seed shows the last one used
        if (random && last != null) {
          form[seed.id] = { value: last, random: true };
          if (st.mode === mode && ui.formApi && ui.formApi.parts.has(seed.id)) ui.formApi.parts.get(seed.id).write(form[seed.id]);
        }
        st.refusal = '';
      } finally {
        st.submitting = false;
        saveForms();
        if (machine === st.machine) drawSide();
        updateHint();
      }
    }

    /** The button, Enter in a field or Ctrl+Enter in the prompt; a submit that cannot go says why (a toast). */
    function submitClick() {
      const btn = ui.submit && ui.submit.button;
      if (!btn || st.busy) return;
      st.busy = true;
      withBusy(btn, doSubmit).finally(() => {
        st.busy = false;
        updateHint();
      });
    }

    // ---------- dry runs ----------

    function scheduleDry() {
      clearTimeout(st.dry.timer);
      st.dry.timer = setTimeout(runDry, DRY_MS);
    }

    async function runDry() {
      if (st.disposed || !st.shown || !page.ready() || !listsKnown() || st.submitting) return;
      if (st.dry.busy) {
        st.dry.again = true;
        return;
      }
      st.dry.busy = true;
      try {
        if (!(await ensureBuild())) return;
        syncForm();
        const mode = st.mode;
        const values = resolveValues(st.spec, mode, st.forms[mode], page, { index: 0, dry: true });
        const ctx = buildCtx(mode, { index: 0, count: 1, stamp: 'dry', prefix: `gen/new/${mode}_dry` }, true);
        const key = JSON.stringify([st.build.key, mode, values, ctx.lists, ctx.machine && ctx.machine.env, ctx.settings]);
        if (key === st.dry.key) return;
        try {
          const r = await BuildBox.call(st.build.key, 'build', [{ mode, values }, ctx]);
          Object.assign(st.dry, { key, result: r, error: '' });
        } catch (e) {
          // a user error is for the submit to say; a bug shows here
          Object.assign(st.dry, { key, result: null, error: e && e.kind === 'user' ? '' : bugText(name(), e) });
        }
      } finally {
        st.dry.busy = false;
        updateHint();
        if (st.dry.again) {
          st.dry.again = false;
          scheduleDry();
        }
      }
    }

    // ---------- the enlarged view ----------

    const modeLabelOf = (meta) => { const m = meta && modeOf(st.spec, meta.mode); return m ? m.label : ''; };

    /** One of the page's own pictures in the enlarged view. */
    function viewItem(it) {
      const item = { ...it, plugin: id, kind: 'image', title: modeLabelOf(it.params), note: it.waiting ? '待确认，还没放入素材库' : '' };
      item.actions = (ctx) => {
        const out = [];
        if (item.waiting) out.push(...PageParts.verdictActions(page, item, ctx));
        out.push(ctx.link('下载', item.src, item.name || 'image.png'));
        out.push(...pictureActions(item, ctx));
        if (item.path) {
          out.push(ctx.button('删除', 'small danger', async () => {
            if (!(await memConfirm('从面板上删除这张图片？删除后无法恢复。', { okText: '删除' }))) return;
            await libDeleteNow([item.path], ctx.close);
          }));
        }
        return out;
      };
      return item;
    }

    function openWaiting(path) {
      const list = runner.waiting();
      const i = list.findIndex((it) => it.path === path);
      if (i < 0) return;
      libOpenLightbox(list.map((it) => viewItem({
        src: it.src, name: it.name, params: it.meta, mtime: it.mtime, size: it.size, waiting: it,
        width: it.width, height: it.height, thumb: it.stored ? it.thumb : null,
      })), i);
    }

    /** S2: the pictures of this tab's jobs that can be enlarged from the list: all but the waiting and the discarded ones. */
    function openJob(job) {
      const items = [];
      runner.machineJobs().filter((j) => j.status === 'done').forEach((j) => {
        j.files.filter((f) => f.kind === 'image' && (!runner.isPending(f) || (f.verdict && f.verdict !== 'discard'))).forEach((f) => {
          const kept = runner.keptPath(f);
          items.push(viewItem(kept
            ? { src: runner.url.keptFile(f), thumb: runner.url.keptThumb(f), view: runner.url.keptView(f), name: f.filename, params: j.meta, path: kept, job: j.id }
            : { src: runner.url.fileView(f), name: f.filename, params: j.meta, job: j.id }));
        });
      });
      const i = items.findIndex((it) => it.job === job.id);
      if (i >= 0) libOpenLightbox(items, i);
    }

    /** FromParams() of build.js, else the generic params' form; null: nothing to reuse. */
    async function fromParamsOf(meta) {
      if (!isObj(meta)) return null;
      if (await ensureBuild() && st.build.fns.includes('fromParams')) {
        const fp = await BuildBox.call(st.build.key, 'fromParams', [meta, buildCtx(meta.mode, null, false)]).catch(() => null);
        return isObj(fp) && modeOf(st.spec, fp.mode) ? { mode: fp.mode, values: isObj(fp.values) ? fp.values : {} } : null;
      }
      if (isObj(meta.form) && modeOf(st.spec, meta.mode)) return { mode: meta.mode, values: meta.form };
      return null;
    }

    async function reuse(item) {
      const meta = item.meta || item.params;
      const fp = await fromParamsOf(meta);
      if (!fp) throw new Error('这张图的参数用不上了');
      syncForm();
      const mode = fp.mode;
      const before = st.forms[mode] || {};
      const next = reuseForm(st.spec, mode, persistForm(st.spec, before), fp, page);
      // pictures the params do not name stay as they are (local files included)
      modeInputs(st.spec, mode).forEach((i) => {
        if (!FILE_INPUTS.includes(i.type)) return;
        if (fp.values[i.id] === undefined) next[i.id] = before[i.id] || [];
        else (before[i.id] || []).forEach((it) => { if (it && it.file && it.url) URL.revokeObjectURL(it.url); });
      });
      st.forms[mode] = next;
      st.mode = mode;
      st.refusal = '';
      drawForm();
      saveSoon();
      updateHint();
      scheduleDry();
      showPage();
      toast('已填入这张图的参数（种子已固定，改提示词或参数再生成）', 'success');
    }

    /** V3, D7: a picture into a file input of a mode; a 素材库 upload by its name (no second copy). */
    async function send(item, action) {
      const mode = action.mode;
      const input = action.input;
      let entry;
      const path = typeof item.path === 'string' ? item.path : '';
      if (/^uploads\//.test(path)) {
        entry = { name: path.slice('uploads/'.length), lib: path, mtime: item.mtime || 0 };
      } else {
        const res = await fetch(item.src, { credentials: 'same-origin' });
        if (res.status === 401) {
          showLogin();
          throw new Error('登录已过期，请重新登录');
        }
        if (!res.ok) throw new Error(`读取图片失败（HTTP ${res.status}）`);
        const blob = await res.blob();
        const type = /^image\/(png|jpeg|webp|gif)$/.test(blob.type) ? blob.type : 'image/png';
        const file = new File([blob], item.name || 'image.png', { type });
        entry = { file, url: URL.createObjectURL(file) };
      }
      syncForm();
      const cur = st.forms[mode] || loadForm(st.spec, mode, {}, page);
      (cur[input] || []).forEach((it) => { if (it && it.file && it.url) URL.revokeObjectURL(it.url); });
      st.forms[mode] = { ...cur, [input]: [entry] };
      st.mode = mode;
      st.refusal = '';
      drawForm();
      saveSoon();
      updateHint();
      scheduleDry();
      showPage();
      focusPrompt();
    }

    /** build.js's describe() rows (asynchronous, one call per params); null: the generic table. */
    const described = new WeakMap();
    function describe(meta) {
      if (!isObj(meta) || (st.build.state === 'ok' && !st.build.fns.includes('describe'))) return null;
      const key = `${id}@${pluginNow().package || ''}`;
      const hit = described.get(meta);
      if (hit && hit.key === key) return hit.promise;
      const promise = ensureBuild().then((ok) => {
        if (!ok || !st.build.fns.includes('describe')) return null;
        return BuildBox.call(st.build.key, 'describe', [meta, buildCtx(meta.mode, null, false)])
          .then((rows) => (Array.isArray(rows) ? rows.filter(Array.isArray).map((r) => [String(r[0]), String(r[1] == null ? '' : r[1])]) : null))
          .catch(() => null);
      });
      described.set(meta, { key, promise });
      return promise;
    }

    function paramsView(item, view) { return PageParts.paramsView(page, item, view); }

    // ---------- the module's calls ----------

    function setShown(on) {
      st.shown = !!on;
      if (ui.wrap) ui.wrap.hidden = !st.shown;
      if (st.shown) {
        ensureBuild().then(() => scheduleDry());
      }
    }

    /** A8a: the plugin changed. A new spec redraws the page (the runner, its jobs and socket stay); new settings refresh it. */
    function pluginChanged(p) {
      st.plugin = p;
      const sig = JSON.stringify(p.page);
      if (sig !== st.sig) {
        syncForm();
        const forms = {};
        Object.keys(st.forms).forEach((m) => { forms[m] = persistForm(st.spec, st.forms[m]); });
        const live = st.forms;
        st.sig = sig;
        st.spec = normalizePage(p.page);
        st.spec.modes.forEach((m) => {
          const f = loadForm(st.spec, m.id, forms[m.id] || st.otherForms[m.id], page);
          // local files not uploaded yet stay with their mode
          modeInputs(st.spec, m.id).forEach((i) => { if (FILE_INPUTS.includes(i.type) && live[m.id] && Array.isArray(live[m.id][i.id])) f[i.id] = live[m.id][i.id].slice(0, i.max || 1); });
          st.forms[m.id] = f;
        });
        Object.keys(st.forms).forEach((m) => { if (!modeOf(st.spec, m)) { st.otherForms[m] = forms[m]; delete st.forms[m]; } });
        if (!modeOf(st.spec, st.mode)) st.mode = st.spec.modes[0] ? st.spec.modes[0].id : '';
        st.dry.key = '';
        buildDom();
      } else {
        if (ui.title) ui.title.textContent = heading();
        if (ui.formApi) ui.formApi.refresh();
        if (ui.bar) ui.bar.update();
        drawPlaceholder();
        updateHint();
      }
      // a new package: build.js is loaded again when it is needed
      if (st.build.key && st.build.key !== `${id}@${p.package || ''}`) {
        if (typeof BuildBox === 'object') BuildBox.drop(st.build.key);
        st.build = { key: '', state: 'none', fns: [], error: null, promise: null };
        drawBuildNote();
        updateSubmit();
        if (st.shown) ensureBuild();
      }
      st.dry.key = '';
      scheduleDry();
      updateHint();
    }

    function dispose() {
      if (st.disposed) return;
      saveForms();
      st.disposed = true;
      clearTimeout(st.dry.timer);
      runner.dispose();
      if (st.build.key && typeof BuildBox === 'object') BuildBox.drop(st.build.key);
      Object.values(st.forms).forEach((f) => Object.values(f || {}).forEach((v) => {
        if (Array.isArray(v)) v.forEach((it) => { if (it && it.file && it.url) URL.revokeObjectURL(it.url); });
      }));
      if (ui.wrap) ui.wrap.remove();
    }

    // ---------- start ----------
    if (st.spec.migrate === MIGRATE && migrateId() === id) migrateLegacy();
    loadState();
    runner = PageRunners[st.spec.runner](page);
    page.url = runner.url;
    st.machineSig = machineSig();
    buildDom();
    pickMachine();
    return page;
  }

  // ---------- the hooks ----------

  function syncShown() {
    PAGES.forEach((pg) => pg.setShown(VIS.sub === `create/${pg.plugin}`));
  }

  function onTab(name) {
    VIS.visible = name === 'create';
    if (!VIS.visible) return;
    PAGES.forEach((pg) => {
      pg.pick();
      pg.activate();
    });
  }

  function onSub(sub) {
    VIS.sub = sub;
    syncShown();
  }

  function onPlugins() {
    const want = new Map();
    panelPlugins().forEach((p) => { if (pageSpecOk(p)) want.set(p.id, p); });
    PAGES.forEach((pg, pid) => {
      if (want.has(pid)) return;
      pg.dispose();
      PAGES.delete(pid);
    });
    want.forEach((p, pid) => {
      const pg = PAGES.get(pid);
      if (pg) pg.pluginChanged(p);
      else if (typeof document !== 'undefined' && document.getElementById('create-pane-page')) PAGES.set(pid, makePage(p));
    });
    // the cards in the panel's order
    const pane = typeof document !== 'undefined' ? document.getElementById('create-pane-page') : null;
    if (pane) orderedPages().forEach((pg) => { if (pg.el) pane.appendChild(pg.el); });
    syncShown();
    if (VIS.visible) {
      PAGES.forEach((pg) => {
        pg.pick();
        pg.activate();
      });
    }
  }

  function onMachines() {
    PAGES.forEach((pg) => pg.machinesChanged());
  }

  function onLibrary(change) {
    PAGES.forEach((pg) => pg.libraryChanged(change || {}));
  }

  /** The panel's settings changed: the pages that care redraw. */
  function onSettings() {
    PAGES.forEach((pg) => { if (typeof pg.settingsChanged === 'function') pg.settingsChanged(); });
  }

  /** A `chat` event of the panel (a conversation changed or was deleted): every chat page. */
  function onChat(event) {
    PAGES.forEach((pg) => { if (isChatSpec(pg.spec) && typeof pg.chatChanged === 'function') pg.chatChanged(event || {}); });
  }

  function shownPage() {
    return VIS.sub && VIS.sub.startsWith('create/') ? PAGES.get(VIS.sub.slice(7)) || null : null;
  }

  // ---------- for library.js ----------

  function modeTag(item) {
    const meta = item.params || item.meta;
    const pg = meta && meta.mode ? ownerOf(meta, item.plugin) : null;
    const m = pg ? modeOf(pg.spec, meta.mode) : null;
    return m ? el('span', `gen-tag c-${m.color || 'honey'}`, m.label) : null;
  }

  function modeLabel(plugin, params) {
    const pg = params && params.mode ? ownerOf(params, plugin) : null;
    const m = pg ? modeOf(pg.spec, params.mode) : null;
    return m ? m.label : '';
  }

  /** V1, V2: the buttons of a picture in the enlarged view: 复用参数 of its page, every page's 「拿去…」 (PageParts.viewActions). */
  function pictureActions(item, ctx) {
    const out = [];
    orderedPages().forEach((pg) => {
      const acts = PageParts.viewActions(pg, item, ctx);
      out.push(...acts);
      // a fromParams() that gives nothing: no 复用参数 for this picture
      const meta = item.meta || item.params;
      const reuseAct = (pg.spec.actions || []).find((a) => a.do === 'reuse');
      if (reuseAct && pg.canReuse(item)) {
        const label = reuseAct.label || '复用参数';
        const b = acts.find((x) => x.textContent === label);
        if (b) pg.fromParams(meta).then((fp) => { if (!fp) b.remove(); }, () => {});
      }
    });
    return out;
  }

  function paramsViewOf(item, view) {
    const meta = item.meta || item.params;
    const pg = meta ? ownerOf(meta, item.plugin) : null;
    if (pg) return pg.paramsView(item, view);
    // V7: a picture of a page's plugin without params
    const own = !meta && item.plugin ? PAGES.get(item.plugin) : null;
    if (own) {
      const ui = own.webUiTitle();
      const title = own.spec.title || own.pluginName();
      return [el('p', 'muted small', `不是「${title}」页面生成的${ui ? `（比如在 ${ui} 里生成）` : ''}，没有记录参数。`)];
    }
    return [];
  }

  /** For the editor's 「试运行」: the spec, a mode's resolved values and the ctx the page would give build.js. */
  function testInput(pluginId, modeId) {
    const p = typeof pluginById === 'function' ? pluginById(pluginId) : null;
    const pg = PAGES.get(pluginId);
    const spec = pg ? pg.spec : normalizePage(p && p.page);
    const mode = modeOf(spec, modeId) ? modeId : (pg && modeOf(spec, pg.mode()) ? pg.mode() : (spec.modes[0] ? spec.modes[0].id : ''));
    if (pg && typeof pg.resolved === 'function') return { spec, mode, values: pg.resolved(mode), ctx: pg.testCtx(mode), machine: !!pg.machine() };
    const src = { setting: (sid) => (p && p.settings ? p.settings[sid] : undefined) };
    const values = resolveValues(spec, mode, loadForm(spec, mode, {}, src), src, { index: 0, dry: true });
    const lists = {};
    Object.keys(spec.lists || {}).forEach((k) => { lists[k] = []; });
    const settings = {};
    Object.keys((p && p.settings) || {}).forEach((k) => {
      if (!((p.settings_schema || []).some((s) => s.id === k && s.type === 'secret'))) settings[k] = clone(p.settings[k]);
    });
    return {
      spec, mode, values, machine: false,
      ctx: { plugin: pluginId, page: spec, machine: null, lists, settings, job: { index: 0, count: 1, stamp: 'test', prefix: `gen/new/${mode}_test` }, dry: false },
    };
  }

  // ---------- start ----------

  if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.getElementById && document.getElementById('create-pane-page')) {
    window.PAGES = PAGES;
    if (typeof BuildBox === 'object' && BuildBox.config) {
      // the frame and the prelude at their versioned addresses (kept by the browser for good)
      const v = typeof ASSET_VERSION === 'string' && ASSET_VERSION ? `?v=${encodeURIComponent(ASSET_VERSION)}` : '';
      BuildBox.config.frameUrl = `/buildbox.html${v}`;
      BuildBox.config.preludeUrl = `/buildbox-prelude.js${v}`;
    }
    // a picture pasted while a page is the sub-page shown
    document.addEventListener('paste', (e) => {
      if (!VIS.visible || !e.clipboardData) return;
      const pg = shownPage();
      if (!pg || typeof pg.addFiles !== 'function') return;
      const files = Array.from(e.clipboardData.files || []).filter((f) => /^(image|audio)\//.test(f.type));
      if (!files.length) return;
      e.preventDefault();
      pg.addFiles(files);
    });
    window.addEventListener('beforeunload', () => PAGES.forEach((pg) => pg.saveNow()));
    // A7: models downloaded meanwhile, verdicts given elsewhere, a socket that went away
    setInterval(() => {
      if (!VIS.visible) return;
      PAGES.forEach((pg) => {
        if (pg.runner && pg.runner.pending) pg.runner.pending.dirty = true; // a comfyui page's waiting files
        pg.activate();
      });
    }, TICK_MS);
  }

  return {
    normalizePage, modeInputs, defaultIn, loadForm, persistForm, migrateForms, migrateJobs, resolveValues, requiredFailure, reuseForm,
    pageSpecOk, ownerOf, testInput,
    machineList, onTab, onSub, onPlugins, onMachines, onLibrary, onChat, onSettings, modeTag, modeLabel, imageActions: pictureActions, paramsView: paramsViewOf,
    pages: PAGES,
  };
})();

// ---------- the globals app.js and library.js call ----------

function pageOnTab(name) { PageGen.onTab(name); }
function pageOnSub(sub) { PageGen.onSub(sub); }
function pageOnPlugins() { PageGen.onPlugins(); }
/** The panel's settings changed (app.js): the stages redraw their hint. */
function pageOnSettings() { PageGen.onSettings(); }
function pageOnMachines() { PageGen.onMachines(); }
function pageOnLibrary(change) { PageGen.onLibrary(change); }
/** A conversation of the chat engine changed ({id, deleted?}): the chat pages reload what they show. */
function pageOnChat(event) { PageGen.onChat(event); }
/** The plugin gets a generated page (the 创作 pane `page`), else the placeholder pane. */
function pageHas(pluginId) { return typeof pluginById === 'function' && PageGen.pageSpecOk(pluginById(pluginId)); }
/** The coloured tag of a 素材库 picture: how it was made. */
function pageModeTag(item) { return PageGen.modeTag(item); }
/** The name of a picture's mode, '' when no page knows it (the enlarged view's title). */
function pageModeLabel(plugin, params) { return PageGen.modeLabel(plugin, params); }
/** 复用参数, 复制提示词 and the 「拿去…」 buttons of a picture in the enlarged view. */
function pageImageActions(item, ctx) { return PageGen.imageActions(item, ctx); }
/** The settings that made a picture (filled in asynchronously), or why there are none. */
function pageParamsView(item, view) { return PageGen.paramsView(item, view); }
