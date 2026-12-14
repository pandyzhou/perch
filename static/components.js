'use strict';

/**
 * Shared components of the generated plugin pages (docs/architecture.md).
 *
 * Loaded after app.js. Needs these globals of app.js: el, makeButton, enhanceSelect, toast, memConfirm,
 * openModal, api, withBusy. Everything is built with DOM calls and textContent; no spec text goes
 * through innerHTML.
 *
 * ---------------------------------------------------------------------------------------------
 * THE `page` OBJECT (built by pagegen.js; lists and file URLs come from runners.js)
 * ---------------------------------------------------------------------------------------------
 * Every part is created with `PageParts[type].create(inputSpec, page)` (inputs) or
 * `PageParts.<name>(page)` (page-level parts). A part never keeps the form's values for the
 * generator: it holds its own value, tells the generator about user changes through
 * `page.onChange`, and gets values back through `write()`. The generator creates the parts of a
 * mode again when the mode changes (the spec of an input differs per mode: the mode's `override`
 * is already applied by `PageParts.form`, which is the easy way to build a whole form).
 *
 * Identity and spec
 *   page.plugin               plugin id, e.g. 'moss-image'
 *   page.spec                 the normalized page spec (modes, inputs, groups, outputs, actions, submit, reset, ...)
 *   page.pluginName()         the plugin's name (words of the page)
 *   page.webUiTitle()         title of the plugin's own web UI ('ComfyUI') or ''
 *
 * Form state
 *   page.mode()               id of the mode shown
 *   page.modeById(id)         a mode of the spec, or null (for tags of jobs of other modes)
 *   page.defaultOf(inputId)   the default of an input in the mode shown: the mode's `defaults`, else the input's
 *                             `default`; undefined when there is none
 *   page.onChange(id, value)  the user changed an input (value as `read()` gives it). The generator saves the
 *                             form, redraws what depends on it (hint line, submit text).
 *   page.submit()             Ctrl+Enter in the prompt: submit the form
 *   page.reset()              the reset button of the advanced section
 *   page.part(id)             another part of the same form (set by PageParts.form; used for the LoRA 触发词)
 *   page.count()              the count input's number (the submit button text)
 *
 * The machine and what it has
 *   page.machine()           the selected machine: {key, session, label, vram_gb, variant, variant_name, env: {NAME: value}}
 *                             or null. `env` is machine.env plus the deployed variant's env.
 *   page.machineKey()        "account/session" of the selected machine, '' when none
 *   page.machines()          every held machine, null while unknown: [{key, session, label, accountTag, installing,
 *                             instance: null | {phase: 'deploying'|'ready'|'failed', connected, step, progress, error, url,
 *                             variant, variant_name}}]. `instance` is this plugin's deployment there.
 *   page.selectMachine(key)  the user picked a machine
 *   page.ready()             the selected machine's service is ready and connected
 *   page.queue()             jobs the service still has to run (number) or null
 *   page.list(name)          a machine-read list of page.lists: string[] or null (= unknown, not read yet or failed)
 *   page.setting(id)         a setting of the plugin (the `models` ones are arrays: [{name, filename, folder, trained_words}])
 *   page.deploy(key, again)  open the deploy dialog for a machine / redeploy (returns a promise)
 *   page.variants()          the plugin's variants: [{id, name, vram_gb}] (empty when it has none)
 *   page.autoVariant(key)    the variant the panel would pick on that machine ('' = none known)
 *   page.blocker(key)        why the plugin cannot be deployed there ('' = it can)
 *   page.deployOn(key, variant)  deploy straight away with that variant (the dialog's API); returns a promise
 *   page.gotoPlugins()       go to the 插件 page
 *
 * File URLs (page.url, from the runner and the library)
 *   page.url.libThumb(path, mtime)   thumbnail of a library file
 *   page.url.libFile(path, mtime)
 *   page.url.inputThumb(name)        thumbnail of an uploaded input, by the name the service knows (library `uploads/<name>`)
 *   page.url.inputView(name)         the same picture straight from the machine (used when the library has no copy yet)
 *   page.url.fileView(file)          a job's output file on the machine (before the panel has it)
 *   page.url.keptThumb(file)         thumbnail of a kept job file in the library, or null
 *
 * Jobs and the stage (page-level parts read these when `update()` is called)
 *   page.jobs()              this machine's jobs, newest first. Job: {id, status: queued|running|done|error|cancelled|lost,
 *                             stage, value, max, started, ended, error, mode, meta, files: [{kind, filename, subfolder, type,
 *                             verdict, kept, seen, gone}], texts: {outputId: text}}
 *   page.waitingItems()      images waiting for a verdict, oldest first: [{path, name, meta, job, stored, mtime, src, thumb}]
 *                             (`src` and `thumb` are the URLs to load; the generator keeps them stable)
 *   page.waitingLoaded()     the panel's list of waiting images has arrived
 *   page.selected()          path of the waiting image the user picked, or null
 *   page.select(path)        the user picked one (null: follow the running job); the generator redraws
 *   page.preview()           {url, job: jobId} of the live preview, or null
 *   page.openWaiting(path), page.openJob(job)   open the enlarged view
 *   page.stageError(path)    a waiting image did not load
 *   page.decide(items, keep) verdict on waiting items (returns a promise)
 *   page.isDecided(path)     the verdict was given
 *   page.cancel(job), page.removeJob(job), page.clearJobs()
 *   page.submitting()        a submit is on its way
 *   page.hint()              text of the hint line under the submit button
 *
 * Enlarged view (viewActions / paramsView)
 *   page.canReuse(item), page.reuse(item), page.canSend(item, action), page.send(item, action)   all optional;
 *                             defaults: reuse when item.meta names a known mode; send always
 *   page.describe(meta)      optional: rows [[label, text]] (or a promise) from the plugin's build.js `describe`
 *
 * Values by type
 *   text, textarea  string          number, count  number          toggle  bool        select  string ('' = follow)
 *   seed  {value, random}           size  {aspect, mp, width, height}    note  none
 *   images  [{name} | {file, url} | {name, lib, mtime}]   (`file` = local file not uploaded yet, `name` = how the service
 *            knows it, `lib` = 素材库 path; a 素材库 upload is used by name, never uploaded twice)
 *   audio   [{name, lib?, mtime?, title?, text?} | {file, uploading: true}]   (like images; a picked or recorded file goes to the
 *            素材库 at once, so `name` is its path under uploads/; a generated item has `lib` = generated/... and its file name as `name`)
 *   loras  [{name, strength}]
 *
 * Part: {el, read(), write(value), refresh(), focus(), validate()}
 *   read()      the value (clamped)           write(v)   set the value (cleaned; no onChange)
 *   refresh()   the lists, settings or machine changed: redraw options and marks
 *   validate()  '' or the message of a failed `required` / `pattern`
 * Extras: textarea {insert(text), setTriggers(title, words)}, images {addFiles(files, at)}, audio {addFiles(files, at)}.
 *
 * Static helpers for the generator: PageParts.clean(spec, v, page), PageParts.resolve(spec, v, page) (what build.js
 * receives, except seed and images), PageParts.sizeOf(spec, value) → [w, h], PageParts.specFor(page, input, modeId),
 * PageParts.images.persist(items), PageParts.resolveRef('${NAME}', env),
 * PageParts.libraryPicker({kind, room, sections, onPick(items)}) (the 素材库 picker; sections 'uploads' and/or 'generated').
 * The machine bar also reads machines()[i].instance.settings_changed: 「设置改过了，重新部署后才用上」 with 「重新部署」.
 */

const PageParts = (() => {
  const h = (tag, cls, text) => el(tag, cls, text);
  const nz = (v, d) => (v == null ? d : v);
  const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
  const clampNum = (v, lo, hi, d) => {
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const TYPE_DEFAULT = {
    text: '', textarea: '', number: 0, count: 1, toggle: false, select: '', seed: { value: 0, random: true },
    size: { aspect: '1:1', mp: 1, width: 1024, height: 1024 }, images: [], audio: [], loras: [],
  };
  const NOUN = { image: '图片', audio: '声音', video: '视频' };
  const UNIT = { image: '张', audio: '个', video: '个' };
  /** 1:05 for a length in seconds ('' while unknown). */
  const fmtClock = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return '';
    const t = Math.round(sec);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  // only one sound plays at a time on a page
  let playingAudio = null;
  function trackPlaying(a) {
    a.addEventListener('play', () => {
      if (playingAudio && playingAudio !== a) playingAudio.pause();
      playingAudio = a;
    });
  }
  // a play() cut short by a pause is no error; a file the browser cannot decode is
  const playFailed = (e) => { if (!e || e.name !== 'AbortError') toast('这段声音放不出来', 'error'); };
  /** A ▶ / ❚❚ button for an audio element. */
  function playButton(a, cls) {
    const b = makeButton('▶', `gen-audio-play${cls ? ` ${cls}` : ''}`);
    const sync = () => {
      b.textContent = a.paused ? '▶' : '❚❚';
      b.title = a.paused ? '播放' : '暂停';
      b.setAttribute('aria-label', b.title);
      b.classList.toggle('on', !a.paused);
    };
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (a.paused) a.play().catch(playFailed);
      else a.pause();
    });
    ['play', 'pause', 'ended'].forEach((ev) => a.addEventListener(ev, sync));
    sync();
    return b;
  }
  const clone = (v) => (v == null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)));

  /** The default of an input: the mode's, else the input's own, else the type's. */
  function defaultValue(spec, page) {
    let d = page && page.defaultOf ? page.defaultOf(spec.id) : undefined;
    if (d === undefined || d === null) d = spec.default;
    if (d === undefined || d === null) d = TYPE_DEFAULT[spec.type];
    return clone(d);
  }

  /** `${NAME}` references of a spec, with the deployed env; '' while a name is unknown. */
  function resolveRef(text, env) {
    if (typeof text !== 'string') return '';
    let ok = true;
    const out = text.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, n) => {
      const v = env && env[n];
      if (v == null || v === '') { ok = false; return ''; }
      return String(v);
    });
    return ok ? out : '';
  }
  const envOf = (page) => {
    const m = page.machine && page.machine();
    return (m && m.env) || null;
  };

  /** A file's short name: the spec's `names` entry (an array [short, description] or an object), else the file name. */
  function nameEntry(spec, file) {
    const x = spec.names && spec.names[file];
    if (Array.isArray(x)) return [x[0] || file, x[1] || ''];
    if (isObj(x)) return [x.name || x.short || x.label || file, x.desc || x.help || x.description || ''];
    return [file || '-', ''];
  }

  function setOptions(sel, options, value) {
    const sig = JSON.stringify(options);
    if (sel.dataset.sig !== sig) {
      sel.textContent = '';
      options.forEach(([v, label, desc]) => {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        if (desc) o.dataset.desc = desc;
        sel.appendChild(o);
      });
      sel.dataset.sig = sig;
    }
    sel.value = value;
    if (sel.selectedIndex < 0 && sel.options.length) sel.selectedIndex = 0;
    if (sel._mem) sel._mem.refresh();
  }

  const helpLine = (spec) => (spec.help ? h('small', 'muted gen-help', spec.help) : null);

  /** The common tail of a part: id, type, and the `required` / `pattern` check. */
  function finish(part, spec, emptyFn) {
    part.id = spec.id;
    part.type = spec.type;
    part.spec = spec;
    if (!part.validate) {
      part.validate = () => {
        const v = part.read();
        const empty = emptyFn ? emptyFn(v) : v == null || v === '';
        if (spec.required && empty) return typeof spec.required === 'string' ? spec.required : `请填写「${spec.label || spec.id}」`;
        if (spec.pattern && typeof v === 'string' && v.trim() && !new RegExp(spec.pattern).test(v)) {
          return spec.pattern_message || `「${spec.label || spec.id}」的格式不对`;
        }
        return '';
      };
    }
    if (!part.refresh) part.refresh = () => {};
    return part;
  }

  const P = {};

  // ---------------------------------------------------------------- text, textarea
  P.text = {
    clean(spec, v, page) {
      let s = typeof v === 'string' ? v : (v == null ? String(defaultValue(spec, page) || '') : String(v));
      if (spec.maxlength) s = s.slice(0, spec.maxlength);
      return s;
    },
    resolve(spec, v, page) {
      const s = P.text.clean(spec, v, page).trim();
      return spec.empty === 'default' && !s ? defaultValue(spec, page) : s;
    },
    create(spec, page) {
      const lab = h('label');
      const input = h('input');
      input.type = 'text';
      if (spec.maxlength) input.maxLength = spec.maxlength;
      if (spec.placeholder) input.placeholder = spec.placeholder;
      input.dataset.input = spec.id;
      lab.append(spec.label || spec.id, input);
      const help = helpLine(spec);
      if (help) lab.appendChild(help);
      input.addEventListener('input', () => page.onChange(spec.id, input.value));
      return finish({
        el: lab,
        read: () => input.value,
        write: (v) => { input.value = P.text.clean(spec, v, page); },
        focus: () => input.focus(),
      }, spec, (v) => !String(v).trim());
    },
  };

  /**
   * The 扩写 row under a prompt (spec.expand): 扩写 with the model chosen beside it (the machine's: the
   * plugin's build.js expand on the selected machine; the outside one: the 设置 tab's), the result in the
   * box at once for the user to read and change, 还原 back to the text before. The two are offered by
   * their names where the page knows them (page.expandChoices: the outside model's name from the
   * settings, the machine's from the input spec.expand_model names), with what each is under the name
   * in the list. The choice is kept per plugin.
   */
  function expandBar(spec, page, wrap, ta, part) {
    const bar = h('div', 'gen-expand');
    const KEY = `cg-expand-model:${page.plugin}`;
    const pick = h('select', 'gen-expand-model');
    [['machine', '机器上的模型'], ['external', '外部模型']].forEach(([v, t]) => {
      const o = h('option', '', t);
      o.value = v;
      pick.appendChild(o);
    });
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch (_) { /* no storage */ }
    const choices = typeof page.expandChoices === 'function' ? page.expandChoices() : {};
    pick.value = saved === 'machine' || saved === 'external' ? saved : (choices.external ? 'external' : 'machine');
    const go = makeButton('扩写', 'small gen-expand-go');
    go.title = '先把提示词扩写成详细的描述，看过、改好再生成';
    const pickWrap = typeof enhanceSelect === 'function' ? enhanceSelect(pick) : pick;
    const WHAT = { machine: '机器上的模型', external: '外部模型' };
    const names = { ...WHAT };
    /** Each model by its name, where the page knows it; what it is goes under the name in the list. */
    function relabel() {
      const c = typeof page.expandChoices === 'function' ? page.expandChoices() : {};
      const known = { machine: c.machineName || '', external: c.externalName || '' };
      Array.from(pick.options).forEach((o) => {
        names[o.value] = known[o.value] || WHAT[o.value];
        o.textContent = names[o.value];
        const under = known[o.value] ? WHAT[o.value] : (o.value === 'external' && c.external === false ? '还没有配置：到「设置」里填' : '');
        if (under) o.dataset.desc = under; else delete o.dataset.desc;
      });
      if (pick._mem) pick._mem.refresh();
      pickWrap.title = names[pick.value] === WHAT[pick.value] ? '' : `${WHAT[pick.value]}：${names[pick.value]}`;
    }
    relabel();
    // a name in Latin letters stands apart from the Chinese around it
    const apart = (name, before, after) => `${before}${/^[\x21-\x7e]/.test(name) && before ? ' ' : ''}${name}${/[\x21-\x7e]$/.test(name) ? ' ' : ''}${after}`;
    const back = makeButton('还原', 'small ghost gen-expand-undo');
    back.hidden = true;
    const note = h('span', 'muted small gen-expand-note', '');
    bar.append(go, h('span', 'small gen-expand-with', '用'), pickWrap, back, note);
    wrap.appendChild(bar);
    let before = null; // the text before the last 扩写
    let busy = false;
    const setBusy = (on, text) => {
      busy = on;
      go.disabled = on;
      ta.readOnly = on;
      const btn = pickWrap.querySelector ? pickWrap.querySelector('.mem-select-btn') : null;
      if (btn) btn.disabled = on;
      pick.disabled = on;
      go.textContent = on ? '扩写中…' : '扩写';
      note.textContent = text || '';
    };
    pick.addEventListener('change', () => {
      try { localStorage.setItem(KEY, pick.value); } catch (_) { /* this visit only */ }
      relabel();
    });
    go.addEventListener('click', async () => {
      if (busy) return;
      // the lead words at the start (a LoRA's style tags) stay as they are; the rest is expanded
      const { tags, rest } = part.splitLead ? part.splitLead(ta.value) : { tags: [], rest: ta.value };
      if (!rest.trim()) {
        toast(tags.length ? '开头的标签后面先写上描述，再扩写' : '先写提示词', 'error');
        ta.focus();
        return;
      }
      const model = pick.value;
      const label = names[model];
      setBusy(true, apart(label, '', model === 'machine' ? '在扩写（第一次要先加载模型，会慢一些）…' : '在扩写…'));
      try {
        const out = String((await page.expand(model, rest)) || '').trim();
        if (!out) throw new Error('扩写的结果是空的');
        before = ta.value;
        ta.value = P.text.clean(spec, part.joinLead ? part.joinLead(tags, out) : out, page);
        page.onChange(spec.id, ta.value);
        back.hidden = false;
        setBusy(false, apart(label, '已用', '扩写：看过、改好再生成'));
      } catch (e) {
        setBusy(false, '');
        toast(String((e && e.message) || e), 'error');
      }
    });
    back.addEventListener('click', () => {
      if (before == null || busy) return;
      ta.value = before;
      before = null;
      back.hidden = true;
      note.textContent = '';
      page.onChange(spec.id, ta.value);
    });
    // a value from elsewhere (复用参数, 恢复默认参数): nothing to go back to
    const write = part.write;
    part.write = (v) => {
      write(v);
      before = null;
      back.hidden = true;
      note.textContent = '';
    };
    // the machine, the lists or the settings changed: the models may have other names
    const refresh = part.refresh;
    part.refresh = () => {
      if (refresh) refresh();
      relabel();
    };
  }

  /**
   * The LoRA 触发词 of a prompt (the loras input's `triggers`, through part.setTriggers): a 触发词 button in the
   * 扩写 row (a row of its own where there is no 扩写) opens a panel over the page with the title, a search box and
   * the words, grouped by LoRA when there are several. A click puts a word in, the next takes it out. Words
   * matching `lead` (a LoRA's style tags) go together at the start of the first line, ", " between them, so that
   * several blend (part.splitLead / part.joinLead, which 扩写 uses to keep them); the others go where the user was
   * typing.
   */
  function triggerPicker(spec, page, wrap, ta, part, { insert, forgetCaret }) {
    let groups = [];
    let lead = null;
    const box = h('div', 'gen-trig');
    const btn = makeButton('触发词', 'small ghost gen-trig-btn');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    const pop = h('div', 'gen-trig-pop');
    pop.hidden = true;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '触发词');
    const head = h('p', 'muted small gen-trig-title', '');
    const search = h('input', 'gen-trig-search');
    search.type = 'text';
    search.placeholder = '搜索触发词';
    search.setAttribute('aria-label', '搜索触发词');
    const list = h('div', 'gen-trig-list');
    const none = h('p', 'muted small gen-trig-none', '没有匹配的触发词');
    none.hidden = true;
    pop.append(head, search, list, none);
    box.append(btn, pop);
    let row = wrap.querySelector('.gen-expand');
    const own = !row;
    if (own) {
      row = h('div', 'gen-tools');
      wrap.appendChild(row);
    }
    row.insertBefore(box, row.querySelector('.gen-expand-note'));

    const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const isLead = (w) => !!lead && new RegExp(`^(?:${lead.source})$`).test(w);
    /** Where a word is in the prompt, -1 when it is not; a plain word only between separators. */
    const find = (v, w) => {
      if (isLead(w)) return v.indexOf(w);
      const m = new RegExp(`(^|[\\s,，、])${escRe(w)}(?=$|[\\s,，、])`).exec(v);
      return m ? m.index + m[1].length : -1;
    };
    /** The prompt without the word at i, and without one comma beside it. */
    const cut = (v, w, i) => {
      let before = v.slice(0, i);
      let after = v.slice(i + w.length);
      const comma = /^[ \t]*[,，、][ \t]*/;
      if (comma.test(after)) after = after.replace(comma, '');
      else before = before.replace(/[ \t]*[,，、][ \t]*$/, '');
      if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) after = after.replace(/^[ \t]+/, '');
      return before + after;
    };
    /** The lead words at the start of the prompt (commas or spaces between them) and the rest. */
    part.splitLead = (v) => {
      const tags = [];
      if (!lead) return { tags, rest: v };
      const one = new RegExp(`^\\s*(${lead.source})[ \\t]*[,，]?`);
      let rest = v;
      for (let m = one.exec(rest); m && m[1]; m = one.exec(rest)) {
        tags.push(m[1]);
        rest = rest.slice(m[0].length);
      }
      return { tags, rest: tags.length ? rest.replace(/^\s+/, '') : v };
    };
    /** Lead words on the first line, the rest below them. */
    part.joinLead = (tags, rest) => (tags.length ? tags.join(', ') + (rest ? `\n${rest}` : '') : rest);

    const toggle = (w) => {
      const v = ta.value;
      const i = find(v, w);
      let next;
      if (isLead(w)) {
        const { tags, rest } = part.splitLead(v);
        if (tags.includes(w)) next = part.joinLead(tags.filter((x) => x !== w), rest);
        else if (i >= 0) next = cut(v, w, i); // written somewhere else in the prompt
        else next = part.joinLead(tags.concat(w), rest);
      } else if (i >= 0) {
        next = cut(v, w, i);
      } else {
        insert(w);
        refresh();
        return;
      }
      ta.value = next;
      forgetCaret();
      page.onChange(spec.id, ta.value);
      refresh();
    };

    const refresh = () => {
      const v = ta.value;
      let total = 0;
      let used = 0;
      groups.forEach((g) => g.words.forEach((w) => {
        total += 1;
        if (find(v, w.word) >= 0) used += 1;
      }));
      list.querySelectorAll('.gen-chip').forEach((c) => {
        const on = find(v, c.dataset.word) >= 0;
        c.classList.toggle('on', on);
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      btn.textContent = used ? `触发词 ${used}/${total}` : `触发词（${total}）`;
      box.hidden = !total;
      if (own) row.hidden = !total;
      if (!total) close();
    };
    const filter = () => {
      const q = search.value.trim().toLowerCase();
      let shown = 0;
      list.querySelectorAll('.gen-trig-group').forEach((sec) => {
        let n = 0;
        sec.querySelectorAll('.gen-chip').forEach((c) => {
          const ok = !q || c.textContent.toLowerCase().includes(q) || c.dataset.word.toLowerCase().includes(q);
          c.hidden = !ok;
          if (ok) n += 1;
        });
        sec.hidden = !n;
        shown += n;
      });
      none.hidden = !!shown || !groups.length;
    };
    const draw = () => {
      list.textContent = '';
      groups.forEach((g) => {
        const sec = h('div', 'gen-trig-group');
        if (groups.length > 1) sec.appendChild(h('span', 'gen-label', g.name || ''));
        const chips = h('div', 'gen-chips');
        g.words.forEach((w) => {
          const c = makeButton(w.label || w.word, 'gen-chip', () => toggle(w.word));
          c.dataset.word = w.word;
          c.title = w.word;
          chips.appendChild(c);
        });
        sec.appendChild(chips);
        list.appendChild(sec);
      });
      filter();
      refresh();
    };

    const outside = (e) => { if (!box.isConnected || !box.contains(e.target)) close(); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close();
      btn.focus({ preventScroll: true });
    };
    function open() {
      if (!pop.hidden || box.hidden) return;
      pop.hidden = false;
      box.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
      search.value = '';
      filter();
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey, true);
      pop.scrollIntoView({ block: 'nearest' });
      // a phone would open its keyboard: the search box takes the focus only with a mouse
      if (window.matchMedia && matchMedia('(pointer: fine)').matches) search.focus({ preventScroll: true });
    }
    function close() {
      if (pop.hidden) return;
      pop.hidden = true;
      box.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey, true);
    }
    btn.addEventListener('click', () => (pop.hidden ? open() : close()));
    search.addEventListener('input', filter);
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault(); // not the form's submit
      const shown = Array.from(list.querySelectorAll('.gen-chip')).filter((c) => !c.hidden && !c.closest('[hidden]'));
      if (shown.length === 1) shown[0].click();
    });
    ta.addEventListener('input', refresh);
    const write = part.write;
    part.write = (v) => {
      write(v);
      refresh();
    };
    /** From the loras input: the title, [{name, words: [{word, label}]}] and the lead pattern. */
    part.setTriggers = (title, g, leadSource) => {
      const sig = JSON.stringify([title || '', g, leadSource || '']);
      if (box.dataset.sig === sig) return;
      box.dataset.sig = sig;
      head.textContent = title || '';
      head.hidden = !title;
      groups = (Array.isArray(g) ? g : []).filter((x) => x && Array.isArray(x.words) && x.words.length);
      try { lead = leadSource ? new RegExp(leadSource) : null; } catch (_) { lead = null; }
      draw();
    };
    refresh();
  }

  P.textarea = {
    clean: (spec, v, page) => P.text.clean(spec, v, page),
    resolve: (spec, v, page) => P.text.clean(spec, v, page),
    create(spec, page) {
      const wrap = h('div', 'gen-textfield');
      const lab = h('label');
      const ta = h('textarea', spec.prompt ? 'gen-prompt' : '');
      ta.rows = nz(spec.rows, 3);
      ta.spellcheck = false;
      if (spec.maxlength) ta.maxLength = spec.maxlength;
      if (spec.placeholder) ta.placeholder = spec.placeholder;
      ta.dataset.input = spec.id;
      lab.append(h('span', '', spec.label || spec.id), ta);
      const help = helpLine(spec);
      if (help) lab.appendChild(help);
      wrap.appendChild(lab);
      let caret = null; // where the user was typing, so an inserted word lands there
      const part = finish({
        el: wrap,
        read: () => ta.value,
        write: (v) => { ta.value = P.text.clean(spec, v, page); },
        focus: (opt) => ta.focus(opt),
      }, spec, (v) => !String(v).trim());
      ta.addEventListener('input', () => page.onChange(spec.id, ta.value));
      if (spec.expand && typeof page.expand === 'function') expandBar(spec, page, wrap, ta, part);
      if (spec.prompt) {
        const keep = () => { caret = [ta.selectionStart, ta.selectionEnd]; };
        ['keyup', 'click', 'select', 'input'].forEach((ev) => ta.addEventListener(ev, keep));
        ta.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (page.submit) page.submit();
          }
        });
        /** Insert a word at the caret (else at the end), with ", " around it unless the neighbour is a space or comma. */
        const insert = (text) => {
          const v = ta.value;
          const [from, to] = caret && caret[1] <= v.length ? caret : [v.length, v.length];
          const before = v.slice(0, from);
          const after = v.slice(to);
          const sep = before && !/[\s,，、]$/.test(before) ? ', ' : '';
          const sepAfter = after && !/^[\s,，、]/.test(after) ? ', ' : '';
          ta.value = before + sep + text + sepAfter + after;
          const pos = (before + sep + text).length;
          caret = [pos, pos];
          page.onChange(spec.id, ta.value);
        };
        triggerPicker(spec, page, wrap, ta, part, { insert, forgetCaret: () => { caret = null; } });
      }
      return part;
    },
  };

  // ---------------------------------------------------------------- number, count, slider
  function numberBounds(spec) {
    if (spec.type === 'count') return { lo: 1, hi: nz(spec.max, 8), step: 1 };
    return { lo: nz(spec.min, -Infinity), hi: nz(spec.max, Infinity), step: spec.step };
  }
  function cleanNumber(spec, v, page) {
    const { lo, hi, step } = numberBounds(spec);
    const d = defaultValue(spec, page);
    let n = clampNum(v, lo, hi, clampNum(d, lo, hi, Number.isFinite(lo) ? lo : 0));
    if (step != null && Number.isInteger(step) && step > 0) n = Math.round(n / step) * step;
    return n;
  }
  function createNumber(spec, page) {
    const { lo, hi, step } = numberBounds(spec);
    const slider = spec.type === 'number' && spec.display === 'slider';
    const input = h('input');
    input.type = slider ? 'range' : 'number';
    if (Number.isFinite(lo)) input.min = String(lo);
    if (Number.isFinite(hi)) input.max = String(hi);
    if (step != null) input.step = String(step);
    input.dataset.input = spec.id;
    let out = null;
    const show = (n) => { if (out) out.textContent = n.toFixed(nz(spec.digits, 2)); };
    let lab;
    if (slider) {
      lab = h('label', 'gen-range');
      out = h('output');
      const ends = h('span', 'gen-range-ends muted small');
      (spec.ends || []).slice(0, 2).forEach((t) => ends.appendChild(h('span', '', t)));
      lab.append(`${spec.label || spec.id} `, out, input, ends);
    } else {
      lab = h('label');
      lab.append(spec.label || spec.id, input);
    }
    const help = helpLine(spec);
    if (help) lab.appendChild(help);
    const clean = (v) => cleanNumber(spec, v, page);
    let cur = clean(undefined); // the last good value: an unparsable field does not change it
    const parsed = () => parseFloat(input.value);
    input.addEventListener('input', () => {
      const v = parsed();
      if (!Number.isFinite(v)) return; // ignored while typing
      cur = clean(v);
      show(cur);
      page.onChange(spec.id, cur);
    });
    input.addEventListener('change', () => {
      // not a number: back to the default, written to the field
      cur = Number.isFinite(parsed()) ? clean(parsed()) : clean(undefined);
      input.value = String(cur);
      show(cur);
      page.onChange(spec.id, cur);
    });
    return finish({
      el: lab,
      read: () => cur,
      write: (v) => { cur = clean(v); input.value = String(cur); show(cur); },
      focus: () => input.focus(),
    }, spec);
  }
  P.number = { clean: cleanNumber, resolve: cleanNumber, create: createNumber };
  P.count = { clean: cleanNumber, resolve: cleanNumber, create: createNumber };

  // ---------------------------------------------------------------- toggle
  P.toggle = {
    clean: (spec, v, page) => (v == null ? !!defaultValue(spec, page) : !!v),
    resolve: (spec, v, page) => P.toggle.clean(spec, v, page),
    create(spec, page) {
      const lab = h('label', 'inline');
      const box = h('input');
      box.type = 'checkbox';
      box.dataset.input = spec.id;
      lab.append(box, ` ${spec.label || spec.id}`);
      if (spec.help) lab.title = spec.help;
      box.addEventListener('change', () => page.onChange(spec.id, box.checked));
      return finish({
        el: lab,
        read: () => box.checked,
        write: (v) => { box.checked = P.toggle.clean(spec, v, page); },
        focus: () => box.focus(),
      }, spec, () => false);
    },
  };

  // ---------------------------------------------------------------- note
  P.note = {
    clean: () => undefined,
    resolve: () => undefined,
    create(spec) {
      return finish({
        el: h('p', 'gen-adv-note muted small', spec.text || spec.label || ''),
        read: () => undefined,
        write: () => {},
        focus: () => {},
        validate: () => '',
      }, spec);
    },
  };

  // ---------------------------------------------------------------- seed
  P.seed = {
    clean(spec, v, page) {
      const max = nz(spec.max, 2 ** 52);
      const d = defaultValue(spec, page);
      let value; let random;
      if (isObj(v)) { value = v.value; random = v.random; }
      else if (v != null) { value = v; random = false; }
      if (value === undefined) value = isObj(d) ? d.value : 0;
      if (random === undefined) random = isObj(d) ? !!d.random : true;
      return { value: Math.floor(clampNum(value, 0, max, 0)), random: !!random };
    },
    resolve: (spec, v, page) => P.seed.clean(spec, v, page),
    create(spec, page) {
      const max = nz(spec.max, 2 ** 52);
      const box = h('div', 'gen-seed');
      const head = h('div', 'gen-seed-head');
      const rl = h('label', 'inline');
      rl.title = nz(spec.random_help, '每张图用新的随机种子');
      const cb = h('input');
      cb.type = 'checkbox';
      cb.dataset.input = `${spec.id}.random`;
      rl.append(cb, ` ${nz(spec.random_label, '随机')}`);
      head.append(h('span', '', spec.label || spec.id), rl);
      const input = h('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(max);
      input.step = '1';
      input.dataset.input = spec.id;
      input.setAttribute('aria-label', spec.label || spec.id);
      box.append(head, input);
      let cur = P.seed.clean(spec, undefined, page);
      const put = () => { input.value = String(cur.value); cb.checked = cur.random; };
      input.addEventListener('input', () => {
        const v = parseFloat(input.value);
        if (!Number.isFinite(v)) return;
        cur = P.seed.clean(spec, { value: v, random: cur.random }, page);
        page.onChange(spec.id, { ...cur });
      });
      input.addEventListener('change', () => {
        cur = P.seed.clean(spec, { value: parseFloat(input.value), random: cur.random }, page);
        put();
        page.onChange(spec.id, { ...cur });
      });
      cb.addEventListener('change', () => {
        cur = { ...cur, random: cb.checked };
        page.onChange(spec.id, { ...cur });
      });
      put();
      return finish({
        el: box,
        read: () => ({ ...cur }),
        write: (v) => { cur = P.seed.clean(spec, v, page); put(); },
        focus: () => input.focus(),
      }, spec, () => false);
    },
  };

  // ---------------------------------------------------------------- select
  const isDynamic = (spec) => isObj(spec.options) && !!spec.options.list;

  function staticOptions(spec) {
    const o = Array.isArray(spec.options) ? spec.options : [];
    return o.map((x) => (isObj(x)
      ? { value: String(x.value), label: nz(x.label, String(x.value)), help: nz(x.help, '') }
      : { value: String(x), label: String(x), help: '' }));
  }

  /** The files a dynamic select offers: [] while the list is unknown (known: false). */
  function dynamicChoices(spec, page) {
    const o = spec.options;
    const files = page.list ? page.list(o.list) : null;
    const known = Array.isArray(files);
    let choices = known ? files.slice() : [];
    if (!known && o.before_machine && page.setting) {
      const s = page.setting(o.before_machine.setting);
      if (Array.isArray(s)) choices = s.filter((x) => !o.before_machine.folder || x.folder === o.before_machine.folder).map((x) => x.filename);
    }
    const env = envOf(page);
    const ex = (o.exclude || []).map((e) => resolveRef(e, env)).filter(Boolean);
    choices = choices.filter((f) => !ex.includes(f));
    if (o.match) {
      let re = null;
      try { re = new RegExp(o.match, 'i'); } catch (_) { re = null; }
      const hit = re ? choices.filter((f) => re.test(f)) : choices;
      if (hit.length) choices = hit; // none matches: all of them
    }
    return { choices, known };
  }

  function followFile(spec, page) {
    return spec.follow ? resolveRef(spec.follow, envOf(page)) : '';
  }

  function selectOptions(spec, page, cur) {
    const out = [];
    const dyn = isDynamic(spec);
    const def = defaultValue(spec, page);
    const mark = spec.mark_default != null ? !!spec.mark_default : (!dyn && !spec.follow);
    if (spec.follow) {
      const file = followFile(spec, page);
      const m = page.machine && page.machine();
      const name = m && m.variant_name;
      out.push(['', `跟随部署设置${file ? `（${nameEntry(spec, file)[0]}）` : ''}`, name ? `这台机器部署时选的是「${name}」` : '']);
    }
    if (dyn) {
      const { choices, known } = dynamicChoices(spec, page);
      choices.forEach((f) => { const [short, desc] = nameEntry(spec, f); out.push([f, short, desc]); });
      if (cur && !choices.includes(cur)) {
        // before the list is read nothing is marked missing (the 1.26 bug)
        out.push([cur, known ? `${nameEntry(spec, cur)[0]}（机器上没有）` : nameEntry(spec, cur)[0], known ? '这台机器上没有这个文件' : '']);
      }
    } else {
      let stat = staticOptions(spec);
      if (spec.available && page.list) {
        const have = page.list(spec.available);
        if (Array.isArray(have) && have.length) stat = stat.filter((x) => have.includes(x.value));
      }
      stat.forEach((x) => out.push([x.value, mark && x.value === def ? `${x.label}（默认）` : x.label, x.help]));
      if (spec.keep_unknown !== false && cur && !stat.some((x) => x.value === cur)) {
        out.unshift([cur, `${cur}（之前选的）`, '不在这个列表里，换成别的以后不再显示']);
      }
    }
    return out;
  }

  P.select = {
    clean(spec, v, page) {
      let s = v == null ? defaultValue(spec, page) : String(v);
      if (typeof s !== 'string') s = '';
      if (spec.follow && (spec.retired || []).includes(s)) s = '';
      return s;
    },
    /** What build.js gets: with `follow`, '' becomes the deployed file, or the first offered one when that file is not there. */
    resolve(spec, v, page) {
      const s = P.select.clean(spec, v, page);
      if (s || !spec.follow) return s;
      const file = followFile(spec, page);
      if (isDynamic(spec)) {
        const { choices, known } = dynamicChoices(spec, page);
        if (known && choices.length && (!file || !choices.includes(file))) return choices[0];
      }
      return file;
    },
    create(spec, page) {
      const lab = h('label');
      const sel = h('select');
      sel.dataset.input = spec.id;
      lab.append(spec.label || spec.id, sel);
      enhanceSelect(sel);
      const help = helpLine(spec);
      if (help) lab.appendChild(help);
      let cur = P.select.clean(spec, undefined, page);
      const fill = () => {
        const opts = selectOptions(spec, page, cur);
        setOptions(sel, opts, cur);
        // a value the list cannot hold (no follow option, nothing saved): the first one shows, so it is the value
        if (!spec.follow && sel.options.length && cur !== sel.value) cur = sel.value;
      };
      sel.addEventListener('change', () => {
        cur = sel.value;
        fill(); // a value that is no longer offered leaves the list
        page.onChange(spec.id, cur);
      });
      fill();
      return finish({
        el: lab,
        read: () => cur,
        write: (v) => { cur = P.select.clean(spec, v, page); fill(); },
        refresh: fill,
        focus: () => { const b = lab.querySelector('.mem-select-btn'); if (b) b.focus(); },
      }, spec, () => false);
    },
  };

  // ---------------------------------------------------------------- size
  const parseAspect = (key) => {
    const m = /^(\d+):(\d+)$/.exec(key);
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  const sizeAspects = (spec) => (Array.isArray(spec.aspects) ? spec.aspects.filter((a) => parseAspect(a)) : []);
  // `aspects: false` means the picture decides the ratio: no ratio chips and no custom size either
  const sizeCustom = (spec) => (spec.aspects !== false && isObj(spec.custom) ? { min: nz(spec.custom.min, 256), max: nz(spec.custom.max, 2048), step: nz(spec.custom.step, 16) } : null);
  const sizeMps = (spec) => (Array.isArray(spec.megapixels) ? spec.megapixels : []);

  /** Output size in pixels: custom sizes are snapped and held to the spec's own limits; ratios follow mp. */
  function sizeOf(spec, v) {
    const snap = nz(spec.snap, 16);
    const maxSide = nz(spec.max_side, 4096);
    const custom = sizeCustom(spec);
    const sn = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(x) / snap) * snap || lo));
    if (v.aspect === 'custom' && custom) {
      return [sn(v.width, custom.min, Math.min(custom.max, maxSide)), sn(v.height, custom.min, Math.min(custom.max, maxSide))];
    }
    const [a, b] = parseAspect(v.aspect) || [1, 1];
    const total = clampNum(v.mp, 0.25, 4, 1) * 1024 * 1024;
    const lo = custom ? custom.min : 256;
    const w = Math.sqrt((total * a) / b);
    return [sn(w, lo, maxSide), sn((w * b) / a, lo, maxSide)];
  }

  P.size = {
    sizeOf,
    clean(spec, v, page) {
      const d = isObj(defaultValue(spec, page)) ? defaultValue(spec, page) : TYPE_DEFAULT.size;
      const o = isObj(v) ? v : {};
      const aspects = sizeAspects(spec);
      const custom = sizeCustom(spec);
      let aspect = typeof o.aspect === 'string' ? o.aspect : d.aspect;
      if (aspects.length || custom) {
        const okAspect = aspect === 'custom' ? !!custom : aspects.includes(aspect);
        if (!okAspect) aspect = aspects.includes(d.aspect) ? d.aspect : (aspects[0] || 'custom');
      }
      const mps = sizeMps(spec);
      let mp = clampNum(o.mp, 0.25, 4, NaN);
      // a megapixel value that is not offered falls back to the default
      if (mps.length && !mps.some((m) => Number(m.value) === mp)) {
        const dm = clampNum(d.mp, 0.25, 4, NaN);
        mp = mps.some((m) => Number(m.value) === dm) ? dm : Number(mps[0].value);
      }
      if (!Number.isFinite(mp)) mp = clampNum(d.mp, 0.25, 4, 1);
      const lim = custom || { min: 256, max: nz(spec.max_side, 4096) };
      return {
        aspect,
        mp,
        width: clampNum(o.width, lim.min, lim.max, clampNum(d.width, lim.min, lim.max, 1024)),
        height: clampNum(o.height, lim.min, lim.max, clampNum(d.height, lim.min, lim.max, 1024)),
      };
    },
    resolve(spec, v, page) {
      const c = P.size.clean(spec, v, page);
      const [width, height] = sizeOf(spec, c);
      return { aspect: c.aspect, mp: c.mp, width, height };
    },
    create(spec, page) {
      const box = h('div', 'gen-size');
      const aspects = sizeAspects(spec);
      const custom = sizeCustom(spec);
      const mps = sizeMps(spec);
      let cur = P.size.clean(spec, undefined, page);
      const chips = [];
      let customRow = null;
      let wIn = null;
      let hIn = null;
      let out = null;
      let mpWrap = null;
      let mpSel = null;
      const changed = () => { sync(); page.onChange(spec.id, { ...cur }); };

      if (aspects.length || custom) {
        const field = h('div', 'gen-field');
        field.appendChild(h('span', 'gen-label', spec.label || spec.id));
        const ratios = h('div', 'gen-ratios');
        aspects.concat(custom ? ['custom'] : []).forEach((key) => {
          const b = makeButton('', 'gen-ratio', () => {
            if (key === 'custom' && cur.aspect !== 'custom') [cur.width, cur.height] = sizeOf(spec, cur); // start from what is computed now
            cur.aspect = key;
            if (customRow) { wIn.value = String(cur.width); hIn.value = String(cur.height); }
            changed();
          });
          b.dataset.aspect = key;
          const icon = h('i');
          const ar = parseAspect(key);
          if (ar) {
            const s = 18 / Math.max(ar[0], ar[1]);
            icon.style.width = `${Math.max(6, Math.round(ar[0] * s))}px`;
            icon.style.height = `${Math.max(6, Math.round(ar[1] * s))}px`;
          } else {
            icon.className = 'custom';
          }
          b.append(icon, h('span', '', key === 'custom' ? '自定义' : key));
          ratios.appendChild(b);
          chips.push(b);
        });
        field.appendChild(ratios);
        if (custom) {
          customRow = h('div', 'gen-size-row');
          const mk = (text) => {
            const lab = h('label');
            const inp = h('input');
            inp.type = 'number';
            inp.min = String(custom.min);
            inp.max = String(custom.max); // the typed value is held to this (the spec's max wins)
            inp.step = String(custom.step);
            lab.append(text, inp);
            return [lab, inp];
          };
          const [wl, wi] = mk('宽');
          const [hl, hi] = mk('高');
          wIn = wi; hIn = hi;
          wIn.dataset.input = `${spec.id}.width`;
          hIn.dataset.input = `${spec.id}.height`;
          const times = h('span', 'gen-times', '×');
          times.setAttribute('aria-hidden', 'true');
          customRow.append(wl, times, hl);
          [[wIn, 'width'], [hIn, 'height']].forEach(([inp, k]) => {
            inp.addEventListener('input', () => {
              const v = parseFloat(inp.value);
              if (!Number.isFinite(v)) return;
              cur[k] = clampNum(v, custom.min, custom.max, cur[k]);
              sync();
              page.onChange(spec.id, { ...cur });
            });
            inp.addEventListener('change', () => {
              cur[k] = clampNum(parseFloat(inp.value), custom.min, custom.max, cur[k]);
              inp.value = String(sizeOf(spec, { ...cur, aspect: 'custom' })[k === 'width' ? 0 : 1]);
              cur[k] = Number(inp.value);
              changed();
            });
          });
          field.appendChild(customRow);
        }
        box.appendChild(field);
      }

      const line = h('div', 'gen-size-line');
      if (mps.length) {
        mpWrap = h('label', 'inline-select gen-mp');
        mpSel = h('select');
        mpSel.dataset.input = `${spec.id}.mp`;
        mpWrap.append(nz(spec.mp_label, '清晰度'), mpSel);
        line.appendChild(mpWrap);
        enhanceSelect(mpSel);
        mpSel.addEventListener('change', () => {
          cur.mp = parseFloat(mpSel.value);
          changed();
        });
      }
      out = h('span', 'gen-size-out');
      line.appendChild(out);
      box.appendChild(line);

      function sync() {
        chips.forEach((b) => {
          const on = b.dataset.aspect === cur.aspect;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        const isCustom = cur.aspect === 'custom' && !!custom;
        if (customRow) customRow.hidden = !isCustom;
        if (mpWrap) mpWrap.hidden = isCustom;
        if (mpSel) setOptions(mpSel, mps.map((m) => [String(m.value), nz(m.label, `${m.value} MP`)]), String(cur.mp));
        if (aspects.length || custom) {
          const [w, hh] = sizeOf(spec, cur);
          out.textContent = `输出 ${w} × ${hh}`;
        } else {
          out.textContent = nz(spec.fit_note, '按原图的比例缩放到这个大小');
        }
      }
      sync();
      return finish({
        el: box,
        read: () => ({ ...cur }),
        write: (v) => {
          cur = P.size.clean(spec, v, page);
          if (customRow) { wIn.value = String(cur.width); hIn.value = String(cur.height); }
          sync();
        },
        focus: () => { const b = chips[0] || mpWrap; if (b && b.focus) b.focus(); },
      }, spec, () => false);
    },
  };

  // ---------------------------------------------------------------- images
  const ACCEPT = { png: ['image/png', 'PNG'], jpeg: ['image/jpeg', 'JPG'], webp: ['image/webp', 'WebP'], gif: ['image/gif', 'GIF'] };
  const acceptKeys = (spec) => {
    const a = (spec.accept || []).filter((k) => ACCEPT[k]);
    return a.length ? a : ['png', 'jpeg', 'webp'];
  };

  const itemKey = (it) => it.name || '';

  function cleanImages(spec, v) {
    const max = nz(spec.max, 1);
    return (Array.isArray(v) ? v : []).filter((it) => isObj(it) && (typeof it.name === 'string' || it.file)).slice(0, max);
  }

  /**
   * The 素材库 picker: a grid of thumbnails, 加载更多. opt: {kind: 'image', room: how many may be
   * picked, sections: ['uploads'] and/or ['generated'], onPick(items)}. An item is the library's: {path, name, mtime, ...}.
   */
  function libraryPicker(opt) {
    const o = opt || {};
    const room = Math.max(1, Number(o.room) || 1);
    const kind = o.kind || 'image';
    const noun = NOUN[kind] || '文件';
    const unit = { image: '张', audio: '段' }[kind] || '个';
    const audios = [];
    const stopAll = () => audios.forEach((a) => a.pause());
    const sections = (Array.isArray(o.sections) ? o.sections : ['uploads']).filter((x) => x === 'uploads' || x === 'generated');
    if (!sections.length) sections.push('uploads');
    const onPick = typeof o.onPick === 'function' ? o.onPick : () => {};
    openModal((box, close) => {
      box.classList.add('modal-scroll', 'gen-picker');
      box.appendChild(h('h2', '', '从素材库选'));
      box.appendChild(h('p', 'modal-msg muted small', room > 1 ? `点一下选中，最多再选 ${room} ${unit}。` : `点一下选中这${kind === 'image' ? '张图' : kind === 'audio' ? '段声音' : '个文件'}。`));
      let section = sections[0];
      const tabs = h('div', 'row gen-picker-tabs');
      const tabBtns = new Map();
      sections.forEach((sec) => {
        const b = makeButton(sec === 'uploads' ? '上传的' : '生成的', 'small ghost', () => {
          if (sec === section) return;
          section = sec;
          reset();
        });
        b.dataset.section = sec;
        tabBtns.set(sec, b);
        tabs.appendChild(b);
      });
      if (sections.length > 1) box.appendChild(tabs);
      const grid = h('div', kind === 'audio' ? 'gen-picker-grid gen-picker-list' : 'lib-grid gen-picker-grid');
      const more = makeButton('加载更多', 'small ghost');
      more.hidden = true;
      const picked = [];
      const okBtn = h('button', 'primary', `用这几${unit}`);
      okBtn.type = 'submit';
      okBtn.disabled = true;
      let offset = 0;
      let loading = false;
      let token = 0;
      const add = (it) => {
        const audio = kind === 'audio';
        const card = h('div', audio ? 'gen-picker-row' : `lib-item ${kind}`);
        card.classList.toggle('selected', picked.some((p) => p.path === it.path));
        const b = makeButton('', audio ? 'gen-picker-pick' : 'gen-thumb lib-thumb', () => {
          if (room === 1) { stopAll(); onPick([it]); close(); return; }
          const i = picked.findIndex((p) => p.path === it.path);
          if (i >= 0) picked.splice(i, 1);
          else if (picked.length < room) picked.push(it);
          card.classList.toggle('selected', picked.some((p) => p.path === it.path));
          okBtn.disabled = !picked.length;
          okBtn.textContent = picked.length ? `用这 ${picked.length} ${unit}` : `用这几${unit}`;
        });
        b.title = it.name;
        if (audio) {
          const a = new Audio();
          a.preload = 'metadata';
          a.src = libFile(it.path, it.mtime);
          trackPlaying(a);
          audios.push(a);
          const dur = h('span', 'gen-audio-dur muted small', '');
          a.addEventListener('loadedmetadata', () => { dur.textContent = fmtClock(a.duration); });
          const when = h('span', 'muted small gen-picker-date', it.mtime ? fmtNear(it.mtime * 1000) : '');
          b.append(h('span', 'gen-audio-title', it.title || it.name), dur, when);
          card.append(playButton(a), b);
          grid.appendChild(card);
          return;
        }
        if (kind === 'image') {
          const img = h('img');
          img.loading = 'lazy';
          img.alt = it.name;
          img.src = libThumb(it.path, it.mtime);
          b.appendChild(img);
        } else {
          b.appendChild(h('span', 'muted small', it.name));
        }
        card.appendChild(b);
        grid.appendChild(card);
      };
      const load = async () => {
        if (loading) return;
        loading = true;
        const mine = token;
        more.disabled = true;
        try {
          const r = await api('GET', `/api/library?section=${section}&kind=${encodeURIComponent(kind)}&offset=${offset}&limit=40`);
          if (mine !== token) return;
          (r.items || []).forEach(add);
          offset += (r.items || []).length;
          more.hidden = offset >= (r.total || 0) || !(r.items || []).length;
          if (!offset) {
            grid.appendChild(h('p', 'muted small gen-empty', section === 'uploads'
              ? `还没有上传过${noun}：在「素材库」的「上传的」里上传。`
              : `还没有生成过${noun}。`));
          }
        } catch (e) {
          toast(e.message, 'error');
        } finally {
          if (mine === token) {
            loading = false;
            more.disabled = false;
          }
        }
      };
      const reset = () => {
        token += 1;
        loading = false;
        offset = 0;
        grid.textContent = '';
        more.hidden = true;
        tabBtns.forEach((b, sec) => b.setAttribute('aria-pressed', String(sec === section)));
        load();
      };
      more.addEventListener('click', load);
      box.append(grid, more);
      const row = h('div', 'row end');
      const cancel = makeButton('取消', '', () => { stopAll(); close(); });
      row.appendChild(cancel);
      if (room > 1) row.appendChild(okBtn);
      box.appendChild(row);
      box.addEventListener('submit', (e) => { e.preventDefault(); if (picked.length) { stopAll(); onPick(picked.slice()); close(); } });
      reset();
      return cancel;
    }, () => stopAll());
  }

  /** Today's callers: the pictures of the 素材库's uploads. */
  function openLibraryPicker(spec, page, room, onPick) {
    libraryPicker({ kind: 'image', room, sections: ['uploads'], onPick });
  }

  P.images = {
    clean: (spec, v) => cleanImages(spec, v),
    resolve: (spec, v) => cleanImages(spec, v),
    /** What the form keeps of the pictures: the ones the service has a name for. */
    persist: (items) => (items || []).filter((it) => it && it.name).map((it) => (it.lib ? { name: it.name, lib: it.lib, mtime: it.mtime } : { name: it.name })),
    create(spec, page) {
      const max = nz(spec.max, 1);
      const keys = acceptKeys(spec);
      const maxMb = nz(spec.max_mb, 40);
      const root = h('div', 'gen-inputs');
      const list = h('div', 'gen-input-list');
      const drop = h('div', 'gen-drop');
      drop.setAttribute('role', 'button');
      drop.tabIndex = 0;
      const icon = h('span', 'gen-drop-icon', '+');
      icon.setAttribute('aria-hidden', 'true');
      const dropText = h('span', '', '');
      drop.append(icon, dropText);
      const file = h('input');
      file.type = 'file';
      file.accept = keys.map((k) => ACCEPT[k][0]).join(',');
      file.hidden = true;
      file.dataset.input = spec.id;
      const tools = h('div', 'gen-input-tools');
      let libBtn = null;
      root.append(list, drop, file);
      let items = [];
      let pickAt = null;
      const slotLabel = (i) => {
        const s = Array.isArray(spec.slots) && spec.slots.length ? spec.slots[Math.min(i, spec.slots.length - 1)] : '图片 {n}';
        return String(s).replace('{n}', String(i + 1));
      };
      const release = (it) => { if (it && it.file && it.url) URL.revokeObjectURL(it.url); };
      const emit = () => page.onChange(spec.id, items.slice());
      const typeOk = (f) => keys.some((k) => ACCEPT[k][0] === f.type);
      const typeNames = keys.map((k) => ACCEPT[k][1]).join('、');

      function render() {
        list.textContent = '';
        items.forEach((it, i) => {
          const b = h('div', 'gen-input');
          const pick = makeButton('', 'gen-input-pick', () => pickFile(i));
          pick.title = '换一张';
          const img = h('img');
          img.alt = '';
          const src = it.url || (it.lib ? page.url.libThumb(it.lib, it.mtime) : page.url.inputThumb(it.name));
          img.src = src;
          img.addEventListener('error', () => {
            // uploaded on the machine but not copied to the panel yet
            if (it.name && !img.dataset.retried && page.ready && page.ready()) {
              img.dataset.retried = '1';
              img.src = page.url.inputView(it.name);
            }
          });
          pick.appendChild(img);
          const x = makeButton('×', 'x', () => {
            release(items[i]);
            items.splice(i, 1);
            render();
            emit();
          });
          x.title = '移除';
          x.setAttribute('aria-label', '移除这张图');
          b.append(pick, h('span', 'tag', slotLabel(i)), x);
          list.appendChild(b);
        });
        const full = items.length >= max;
        drop.hidden = full;
        if (libBtn) libBtn.hidden = full;
        tools.hidden = full;
        dropText.textContent = items.length
          ? '再加一张参考图（可选）：点击、拖进来或 Ctrl+V'
          : '点击选择图片、拖进来，或直接 Ctrl+V 粘贴';
      }

      function pickFile(at) {
        pickAt = at;
        file.multiple = at == null && max > 1;
        file.click();
      }

      /** Add local files (picked, dropped or pasted). `at`: replace that slot with the first one. */
      function addFiles(files, at) {
        const ok = Array.from(files).filter(typeOk);
        if (!ok.length) {
          toast(`只支持 ${typeNames} 图片`, 'error');
          return;
        }
        let target = at;
        ok.forEach((f) => {
          if (f.size > maxMb * 1024 * 1024) {
            toast(`图片太大了（超过 ${maxMb} MB）`, 'error');
            return;
          }
          const it = { file: f, url: URL.createObjectURL(f) };
          if (target != null && items[target]) {
            release(items[target]);
            items[target] = it;
            target = null;
          } else if (items.length < max) {
            items.push(it);
          } else {
            release(items[items.length - 1]); // full: the new one takes the last place
            items[items.length - 1] = it;
          }
        });
        render();
        emit();
      }

      function addLibrary(picks) {
        picks.forEach((p) => {
          const rel = String(p.path).replace(/^uploads\//, '');
          const it = { name: rel, lib: p.path, mtime: p.mtime };
          if (items.length < max) items.push(it);
          else { release(items[items.length - 1]); items[items.length - 1] = it; }
        });
        render();
        emit();
      }

      drop.addEventListener('click', () => pickFile(null));
      drop.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pickFile(null);
        }
      });
      file.addEventListener('change', (e) => {
        if (e.target.files.length) addFiles(e.target.files, pickAt);
        e.target.value = '';
        pickAt = null;
      });
      if (spec.library) {
        libBtn = makeButton('从素材库选', 'small ghost', () => openLibraryPicker(spec, page, Math.max(1, max - items.length), addLibrary));
        libBtn.dataset.act = 'library';
        tools.appendChild(libBtn);
        root.insertBefore(tools, file);
      }
      render();
      return finish({
        el: root,
        read: () => items.slice(),
        write: (v) => {
          const next = cleanImages(spec, v);
          items.forEach((it) => { if (!next.includes(it)) release(it); });
          items = next.slice();
          render();
        },
        focus: () => drop.focus(),
        addFiles,
        addLibrary,
      }, spec, (v) => !v.length);
    },
  };

  // ---------------------------------------------------------------- audio (docs/architecture.md)
  const AUDIO_TYPES = {
    wav: ['audio/wav', 'WAV', ['audio/x-wav', 'audio/wave', 'audio/vnd.wave']],
    mp3: ['audio/mpeg', 'MP3', ['audio/mp3']],
    flac: ['audio/flac', 'FLAC', ['audio/x-flac']],
    ogg: ['audio/ogg', 'OGG', []],
    m4a: ['audio/mp4', 'M4A', ['audio/x-m4a', 'audio/m4a']],
    opus: ['audio/opus', 'OPUS', []],
    aac: ['audio/aac', 'AAC', ['audio/x-aac']],
  };
  const audioKeys = (spec) => {
    const a = (spec.accept || []).filter((k) => AUDIO_TYPES[k]);
    return a.length ? a : Object.keys(AUDIO_TYPES);
  };
  const fileExt = (name) => (/\.([A-Za-z0-9]+)$/.exec(String(name || '')) || [])[1]?.toLowerCase() || '';
  /** A picked file is an accepted sound: by its MIME type, or by its extension when the browser gives none. */
  const audioOk = (f, keys) => keys.some((k) => {
    const t = AUDIO_TYPES[k];
    return f.type === t[0] || t[2].includes(f.type) || fileExt(f.name) === k;
  });
  const looksAudio = (f) => /^audio\//.test(f.type) || !!AUDIO_TYPES[fileExt(f.name)];
  const baseName = (s) => String(s || '').split('/').pop();

  function cleanAudio(spec, v) {
    const max = nz(spec.max, 1);
    return (Array.isArray(v) ? v : []).filter((it) => isObj(it) && (typeof it.name === 'string' || it.file)).slice(0, max);
  }

  /** 16-bit PCM mono WAV (44-byte header) of float samples in -1..1: an ArrayBuffer. */
  function encodeWav(samples, rate) {
    const n = samples.length;
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF');
    v.setUint32(4, 36 + n * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); // PCM
    v.setUint16(22, 1, true); // mono
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    str(36, 'data');
    v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i += 1) {
      const x = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    return buf;
  }

  /** What the browser recorded (webm/opus, mp4/aac...) as a mono WAV: {wav: Blob, seconds, rate}. */
  async function blobToWav(blob, maxSeconds) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    let decoded;
    try {
      decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    } finally {
      ctx.close().catch(() => {});
    }
    const rate = decoded.sampleRate;
    const chans = [];
    for (let c = 0; c < decoded.numberOfChannels; c += 1) chans.push(decoded.getChannelData(c));
    let n = decoded.length;
    if (maxSeconds) n = Math.min(n, Math.floor(maxSeconds * rate));
    const mono = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      let sum = 0;
      for (let c = 0; c < chans.length; c += 1) sum += chans[c][i];
      mono[i] = sum / chans.length;
    }
    return { wav: new Blob([encodeWav(mono, rate)], { type: 'audio/wav' }), seconds: n / rate, rate };
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  const stampName = (d) => `录音-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}.wav`;
  const stampTitle = (d) => `录音 ${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const recordSupported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const micError = (e) => {
    const n = e && e.name;
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return '没有找到麦克风：请接上麦克风再试';
    if (n === 'NotReadableError') return '麦克风被别的程序占用了，关掉它再试';
    return '没有拿到麦克风权限：在浏览器的网站设置里允许这个网站使用麦克风';
  };

  /** The dialog 「录音」. onUse({blob, filename, title, seconds}) gets the WAV. */
  function openRecorder(maxSeconds, onUse) {
    openModal((box, close) => {
      box.classList.add('gen-rec');
      box.appendChild(h('h2', '', '录音'));
      const msg = h('p', 'modal-msg muted small', '');
      const meter = h('div', 'gen-rec-meter');
      const level = h('div', 'gen-rec-level');
      meter.appendChild(level);
      const timer = h('div', 'gen-rec-timer', `00:00 / ${pad2(Math.floor(maxSeconds / 60))}:${pad2(maxSeconds % 60)}`);
      const live = h('div', 'gen-rec-live');
      live.append(meter, timer);
      const review = h('div', 'gen-rec-review');
      review.hidden = true;
      const player = h('audio');
      player.controls = true;
      trackPlaying(player);
      const nameIn = h('input');
      nameIn.type = 'text';
      nameIn.maxLength = 80;
      nameIn.placeholder = '名字（可选）';
      nameIn.dataset.rec = 'name';
      const nameLab = h('label', '', '名字（可选）');
      nameLab.appendChild(nameIn);
      review.append(player, nameLab);
      const row = h('div', 'row end');
      const cancel = makeButton('取消', '', () => { dispose(); close(); });
      const start = makeButton('开始录音', 'primary', () => begin());
      start.dataset.rec = 'start';
      const stop = makeButton('停止', 'primary', () => finishRecording());
      stop.dataset.rec = 'stop';
      const redo = makeButton('重录', '', () => idle());
      redo.dataset.rec = 'redo';
      const use = h('button', 'primary', '用这段');
      use.type = 'submit';
      use.dataset.rec = 'use';
      row.append(cancel, start, stop, redo, use);
      box.append(msg, live, review, row);

      let stream = null;
      let ctx = null;
      let analyser = null;
      let recorder = null;
      let chunks = [];
      let tick = null;
      let t0 = 0;
      let wav = null;
      let wavUrl = '';
      let seconds = 0;
      let dead = false;
      let busy = false;

      const releaseMic = () => {
        clearInterval(tick);
        tick = null;
        if (stream) stream.getTracks().forEach((t) => t.stop());
        stream = null;
        if (ctx) ctx.close().catch(() => {});
        ctx = null;
        analyser = null;
      };
      function dispose() {
        dead = true;
        releaseMic();
        if (recorder && recorder.state !== 'inactive') {
          recorder.onstop = null;
          try { recorder.stop(); } catch (e) { /* stopped already */ }
        }
        player.pause();
        if (wavUrl) URL.revokeObjectURL(wavUrl);
        wavUrl = '';
      }
      const show = (state) => {
        live.hidden = state === 'review';
        review.hidden = state !== 'review';
        start.hidden = state !== 'idle';
        stop.hidden = state !== 'recording';
        redo.hidden = state !== 'review';
        use.hidden = state !== 'review';
        box.dataset.state = state;
      };
      function idle() {
        player.pause();
        if (wavUrl) URL.revokeObjectURL(wavUrl);
        wavUrl = '';
        wav = null;
        level.style.width = '0%';
        timer.textContent = `00:00 / ${pad2(Math.floor(maxSeconds / 60))}:${pad2(maxSeconds % 60)}`;
        msg.textContent = '点「开始录音」，对着麦克风说话。';
        show('idle');
      }
      async function begin() {
        if (busy) return;
        busy = true;
        start.disabled = true;
        try {
          let s;
          try {
            s = await navigator.mediaDevices.getUserMedia({ audio: true });
          } catch (e) {
            msg.textContent = micError(e);
            return;
          }
          if (dead) { s.getTracks().forEach((t) => t.stop()); return; }
          stream = s;
          const Ctx = window.AudioContext || window.webkitAudioContext;
          ctx = new Ctx();
          analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          ctx.createMediaStreamSource(stream).connect(analyser);
          chunks = [];
          recorder = new MediaRecorder(stream);
          recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
          recorder.onstop = () => convert();
          recorder.start(250);
          t0 = performance.now();
          const data = new Float32Array(analyser.fftSize);
          tick = setInterval(() => {
            const el = (performance.now() - t0) / 1000;
            const shown = Math.min(el, maxSeconds);
            timer.textContent = `${pad2(Math.floor(shown / 60))}:${pad2(Math.floor(shown % 60))} / ${pad2(Math.floor(maxSeconds / 60))}:${pad2(maxSeconds % 60)}`;
            if (analyser) {
              analyser.getFloatTimeDomainData(data);
              let sum = 0;
              for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
              level.style.width = `${Math.min(100, Math.sqrt(sum / data.length) * 300)}%`;
            }
            if (el >= maxSeconds) finishRecording();
          }, 80);
          msg.textContent = '正在录音…';
          show('recording');
        } finally {
          busy = false;
          start.disabled = false;
        }
      }
      function finishRecording() {
        if (!recorder || recorder.state === 'inactive') return;
        clearInterval(tick);
        tick = null;
        msg.textContent = '正在处理…';
        stop.disabled = true;
        recorder.stop(); // onstop converts
        if (stream) stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      async function convert() {
        stop.disabled = false;
        if (dead) return;
        try {
          const blob = new Blob(chunks, { type: (recorder && recorder.mimeType) || 'audio/webm' });
          const r = await blobToWav(blob, maxSeconds);
          if (dead) return;
          if (!r.seconds) throw new Error('没有录到声音');
          wav = r.wav;
          seconds = r.seconds;
          wavUrl = URL.createObjectURL(wav);
          player.src = wavUrl;
          nameIn.value = stampTitle(new Date());
          msg.textContent = `录好了，共 ${seconds.toFixed(1)} 秒。听一听，满意就点「用这段」。`;
          show('review');
        } catch (e) {
          msg.textContent = `录音处理失败：${e.message}`;
          show('idle');
        } finally {
          releaseMic();
        }
      }
      box.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!wav) return;
        const title = nameIn.value.trim().replace(/\s+/g, ' ').slice(0, 80);
        const out = { blob: wav, filename: stampName(new Date()), title, seconds };
        dispose();
        close();
        onUse(out);
      });
      idle();
      return start;
    }, () => {
      // dismissed (Esc or a click outside): the microphone must not stay on
      document.querySelectorAll('.gen-rec audio').forEach((a) => a.pause());
    });
  }

  // titles of the 素材库's audio uploads, to name rows that only know a path (a restored form)
  const audioTitles = { map: new Map(), at: 0, loading: null };
  function loadAudioTitles() {
    if (audioTitles.loading) return audioTitles.loading;
    if (Date.now() - audioTitles.at < 15000) return Promise.resolve();
    audioTitles.loading = api('GET', '/api/library?section=uploads&kind=audio&offset=0&limit=200')
      .then((r) => { (r.items || []).forEach((it) => audioTitles.map.set(it.path, it)); })
      .catch(() => {})
      .then(() => { audioTitles.at = Date.now(); audioTitles.loading = null; });
    return audioTitles.loading;
  }

  P.audio = {
    clean: (spec, v) => cleanAudio(spec, v),
    resolve: (spec, v) => cleanAudio(spec, v),
    /** What the form keeps: the sounds the service has a name for. */
    persist: (items) => (items || []).filter((it) => it && it.name && !it.uploading)
      .map((it) => (it.lib ? { name: it.name, lib: it.lib, mtime: it.mtime, ...(it.title ? { title: it.title } : {}), ...(it.text ? { text: it.text } : {}) } : { name: it.name })),
    encodeWav,
    blobToWav,
    openRecorder,
    isAudioFile: looksAudio,
    // shared with the 素材库's sound cards: one sound plays at a time in the whole panel
    fmtClock,
    trackPlaying,
    playButton,
    create(spec, page) {
      const max = nz(spec.max, 1);
      const keys = audioKeys(spec);
      const maxMb = nz(spec.max_mb, 50);
      const maxSeconds = Math.round(clampNum(spec.max_seconds, 1, 600, 30));
      const canRecord = !!spec.record;
      const micOk = recordSupported();
      const typeNames = keys.map((k) => AUDIO_TYPES[k][1]).join('、');
      const root = h('div', 'gen-inputs gen-audio');
      const list = h('div', 'gen-audio-list');
      const tools = h('div', 'gen-audio-tools');
      const file = h('input');
      file.type = 'file';
      file.accept = keys.flatMap((k) => ['.' + k, AUDIO_TYPES[k][0]]).join(',');
      file.hidden = true;
      file.dataset.input = spec.id;
      const info = h('small', 'muted gen-help gen-audio-help', '');
      root.append(list, tools, info, file);
      let items = [];
      let pickAt = null;
      const rows = new Map(); // item -> row
      const emit = () => page.onChange(spec.id, items.slice());
      const release = (it) => { if (it && it.url) URL.revokeObjectURL(it.url); };
      const srcOf = (it) => it.url || (it.lib ? page.url.libFile(it.lib, it.mtime) : page.url.libFile(`uploads/${it.name}`, 0));
      const slotLabel = (i) => {
        const s = Array.isArray(spec.slots) && spec.slots.length ? spec.slots[Math.min(i, spec.slots.length - 1)] : '声音 {n}';
        return String(s).replace('{n}', String(i + 1));
      };
      const showTag = () => (Array.isArray(spec.slots) && spec.slots.length > 0) || max > 1;

      function makeRow(it) {
        const row = h('div', 'gen-audio-row');
        const a = h('audio');
        a.preload = 'metadata';
        a.hidden = true;
        trackPlaying(a);
        const play = playButton(a);
        const main = h('div', 'gen-audio-main');
        const title = h('span', 'gen-audio-title', '');
        const bar = h('div', 'gen-audio-bar');
        const fill = h('div', 'fill');
        bar.appendChild(fill);
        main.append(title, bar);
        const dur = h('span', 'gen-audio-dur muted small', '');
        const tag = h('span', 'tag gen-audio-slot', '');
        const swap = makeButton('换一个', 'small ghost', () => toggleSwap(it));
        swap.dataset.act = 'swap';
        const x = makeButton('×', 'x', () => {
          a.pause();
          release(it);
          items.splice(items.indexOf(it), 1);
          render();
          emit();
        });
        x.title = '移除';
        x.setAttribute('aria-label', '移除这个声音');
        const spin = h('span', 'gen-audio-spin muted small', '上传中…');
        row.append(a, play, main, dur, tag, spin, swap, x);
        a.addEventListener('loadedmetadata', () => { dur.textContent = fmtClock(a.duration); row.classList.remove('missing'); });
        a.addEventListener('timeupdate', () => { fill.style.width = a.duration ? `${Math.min(100, (a.currentTime / a.duration) * 100)}%` : '0%'; });
        a.addEventListener('ended', () => { fill.style.width = '0%'; });
        a.addEventListener('error', () => {
          if (!it.uploading) { row.classList.add('missing'); dur.textContent = '找不到了'; }
        });
        const r = { row, a, play, title, dur, tag, spin, swap, src: '' };
        r.sync = (i) => {
          const known = audioTitles.map.get(it.lib || `uploads/${it.name}`);
          if (known && !it.title && known.title) it.title = known.title;
          if (known && !it.text && known.text) it.text = known.text;
          title.textContent = it.title || baseName(it.name) || (it.file && it.file.name) || '';
          title.title = title.textContent;
          tag.textContent = slotLabel(i);
          tag.hidden = !showTag();
          row.classList.toggle('uploading', !!it.uploading);
          spin.hidden = !it.uploading;
          swap.hidden = !!it.uploading;
          play.disabled = false;
          const src = srcOf(it);
          if (src !== r.src) { r.src = src; a.src = src; }
        };
        return r;
      }

      function render() {
        rows.forEach((r, it) => { if (!items.includes(it)) { r.a.pause(); r.row.remove(); rows.delete(it); } });
        items.forEach((it, i) => {
          let r = rows.get(it);
          if (!r) { r = makeRow(it); rows.set(it, r); }
          r.sync(i);
          list.appendChild(r.row); // appending moves a row that is there already
        });
        const full = items.length >= max;
        tools.hidden = false;
        tools.querySelectorAll('button').forEach((b) => { b.hidden = full && !b.dataset.keepFull; });
        info.textContent = '';
        const bits = [`${typeNames}，每个不超过 ${maxMb} MB`];
        if (max > 1) bits.push(`最多 ${max} 个`);
        if (canRecord && !micOk) bits.push('录音要在 https 页面上用');
        info.textContent = bits.join('；');
        if (items.some((it) => !audioTitles.map.has(it.lib || `uploads/${it.name}`) && !it.title && !it.text && it.name && !it.uploading)) {
          loadAudioTitles().then(() => { items.forEach((it, i) => { const r = rows.get(it); if (r) r.sync(i); }); });
        }
      }

      /** Put things in: replace slot `at`, else append, else (full) take the last place. */
      function place(it, at) {
        const old = at != null && items[at] ? items[at] : null;
        if (old) { release(old); items[at] = it; return; }
        if (items.length < max) { items.push(it); return; }
        release(items[items.length - 1]);
        items[items.length - 1] = it;
      }

      async function uploadItem(it, f) {
        try {
          const r = await apiRaw('POST', `/api/library/upload?name=${encodeURIComponent(f.name)}`, {
            body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' },
          });
          if (!r.ok) throw new Error((r.data && r.data.error) || `HTTP ${r.status}`);
          const lib = r.data || {};
          const path = lib.path || `uploads/${lib.name || f.name}`;
          if (!items.includes(it)) return; // removed meanwhile
          release(it);
          delete it.file;
          delete it.url;
          it.uploading = false;
          it.name = path.replace(/^uploads\//, '');
          it.lib = path;
          it.mtime = lib.mtime;
          if (it.wantTitle) {
            const title = it.wantTitle;
            delete it.wantTitle;
            const m = await apiRaw('PUT', '/api/library/meta', { json: { path, title } }).catch(() => null);
            if (m && m.ok) it.title = title;
            else toast('声音存好了，名字没存上', 'error');
            if (m && m.ok) audioTitles.at = 0;
          } else if (lib.title) {
            it.title = lib.title;
          }
          if (lib.text && !it.text) it.text = lib.text;
          items.forEach((x, i) => { const rr = rows.get(x); if (rr) rr.sync(i); });
          emit();
        } catch (e) {
          const i = items.indexOf(it);
          if (i >= 0) { release(it); items.splice(i, 1); render(); emit(); }
          toast(`「${f.name}」上传失败：${e.message}`, 'error');
        }
      }

      /** Add local files (picked or dropped): checked, shown with a spinner, uploaded to the 素材库 at once. */
      function addFiles(files, at) {
        const ok = Array.from(files).filter((f) => audioOk(f, keys));
        if (!ok.length) {
          toast(`只支持 ${typeNames} 音频`, 'error');
          return;
        }
        let target = at;
        const started = [];
        ok.forEach((f) => {
          if (f.size > maxMb * 1024 * 1024) {
            toast(`音频太大了（超过 ${maxMb} MB）`, 'error');
            return;
          }
          const it = { file: f, url: URL.createObjectURL(f), uploading: true, title: f.name.replace(/\.[A-Za-z0-9]+$/, '') };
          place(it, target);
          target = null;
          started.push([it, f]);
        });
        render();
        emit();
        started.forEach(([it, f]) => { if (items.includes(it)) uploadItem(it, f); });
      }

      /** A recording (a WAV Blob) goes in like a file, with its name. */
      function addRecording(r, at) {
        const f = new File([r.blob], r.filename, { type: 'audio/wav' });
        const it = { file: f, url: URL.createObjectURL(f), uploading: true, title: r.title || r.filename };
        if (r.title) it.wantTitle = r.title;
        place(it, at);
        render();
        emit();
        uploadItem(it, f);
      }

      function addLibrary(picks, at) {
        let target = at;
        picks.forEach((p) => {
          const up = String(p.path).startsWith('uploads/');
          if (!up) {
            // a generated sound is copied into 「上传的」 first: only uploads reach the machine's uploads sync
            const gi = { uploading: true, url: libFile(p.path, p.mtime), title: p.title || String(p.name).replace(/\.[A-Za-z0-9]+$/, '') };
            if (p.title) gi.wantTitle = p.title;
          if (p.text) gi.text = p.text;
            place(gi, target);
            target = null;
            fetch(libFile(p.path, p.mtime), { credentials: 'same-origin' })
              .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.blob(); })
              .then((blob) => uploadItem(gi, new File([blob], p.name, { type: blob.type || 'audio/wav' })))
              .catch((e) => {
                const i = items.indexOf(gi);
                if (i >= 0) { items.splice(i, 1); render(); emit(); }
                toast(`「${p.name}」复制失败：${e.message}`, 'error');
              });
            return;
          }
          const it = { name: up ? String(p.path).replace(/^uploads\//, '') : p.name, lib: p.path, mtime: p.mtime };
          if (p.title) it.title = p.title;
          if (p.text) it.text = p.text;
          place(it, target);
          target = null;
        });
        render();
        emit();
      }

      function pickFile(at) {
        pickAt = at;
        file.multiple = at == null && max > 1;
        file.click();
      }
      function pickLibrary(at) {
        libraryPicker({
          kind: 'audio', room: at != null ? 1 : Math.max(1, max - items.length), sections: ['uploads', 'generated'],
          onPick: (picks) => addLibrary(picks, at),
        });
      }
      function record(at) {
        openRecorder(maxSeconds, (r) => addRecording(r, at));
      }
      /** 换一个: the ways to get another sound, under the row. */
      function toggleSwap(it) {
        const r = rows.get(it);
        if (!r) return;
        const open = r.row.querySelector('.gen-audio-swap');
        if (open) { open.remove(); return; }
        const at = items.indexOf(it);
        const box = h('div', 'gen-audio-swap');
        const go = (fn) => () => { box.remove(); fn(at); };
        box.appendChild(makeButton('上传', 'small', go(pickFile)));
        if (spec.library) box.appendChild(makeButton('从素材库选', 'small', go(pickLibrary)));
        if (canRecord && micOk) box.appendChild(makeButton('录音', 'small', go(record)));
        r.row.appendChild(box);
      }

      const upBtn = makeButton('上传', 'small', () => pickFile(null));
      upBtn.dataset.act = 'upload';
      tools.appendChild(upBtn);
      if (spec.library) {
        const b = makeButton('从素材库选', 'small ghost', () => pickLibrary(null));
        b.dataset.act = 'library';
        tools.appendChild(b);
      }
      if (canRecord && micOk) {
        const b = makeButton('录音', 'small ghost', () => record(null));
        b.dataset.act = 'record';
        tools.appendChild(b);
      }
      file.addEventListener('change', (e) => {
        if (e.target.files.length) addFiles(e.target.files, pickAt);
        e.target.value = '';
        pickAt = null;
      });
      // sounds dropped on the input itself (the card takes drops too, for the first input)
      root.addEventListener('dragover', (e) => {
        if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); root.classList.add('drag-over'); }
      });
      root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('drag-over'); });
      root.addEventListener('drop', (e) => {
        root.classList.remove('drag-over');
        if (!e.dataTransfer || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        addFiles(e.dataTransfer.files, null);
      });
      render();
      return finish({
        el: root,
        read: () => items.slice(),
        write: (v) => {
          const next = cleanAudio(spec, v);
          items.forEach((it) => { if (!next.includes(it)) release(it); });
          items = next.slice();
          render();
        },
        refresh: () => render(),
        focus: () => upBtn.focus(),
        validate: () => {
          if (items.some((it) => it.uploading)) return '声音还在上传，稍等一下';
          if (spec.required && !items.length) return typeof spec.required === 'string' ? spec.required : `请选择「${spec.label || spec.id}」`;
          return '';
        },
        addFiles,
        addLibrary,
        addRecording,
      }, spec, (v) => !v.length);
    },
  };

  // ---------------------------------------------------------------- loras
  const loraInfo = (spec, page, name) => {
    const list = spec.info && page.setting ? page.setting(spec.info) : null;
    return (Array.isArray(list) && name && list.find((x) => x.filename === name || name.endsWith(`/${x.filename}`))) || null;
  };
  /** A model's name from 额外模型 up to its first " | " or " · ". */
  const loraShort = (info) => (info ? (info.name || '').split(/\s[|·]\s/)[0].trim() : '');
  const loraLabel = (spec, page, name) => {
    const short = loraShort(loraInfo(spec, page, name));
    return short ? `${short} · ${name}` : name;
  };
  /** The files the rows may choose: the machine's list when read, else the settings' models. */
  function loraNames(spec, page) {
    const { choices } = dynamicChoices({ ...spec, options: spec.options && spec.options.list ? spec.options : { list: '' } }, page);
    return choices;
  }
  const loraKnown = (spec, page) => !!(spec.options && spec.options.list && page.list && Array.isArray(page.list(spec.options.list)));

  P.loras = {
    clean(spec, v) {
      const st = isObj(spec.strength) ? spec.strength : {};
      const lo = nz(st.min, -4);
      const hi = nz(st.max, 4);
      const d = nz(st.default, 1);
      return (Array.isArray(v) ? v : []).filter((l) => isObj(l) && typeof l.name === 'string')
        .slice(0, nz(spec.max, 4)).map((l) => ({ name: l.name, strength: clampNum(l.strength, lo, hi, d) }));
    },
    resolve(spec, v) { return P.loras.clean(spec, v).filter((l) => l.name); },
    create(spec, page) {
      const st = isObj(spec.strength) ? spec.strength : {};
      const sLo = nz(st.min, -4);
      const sHi = nz(st.max, 4);
      const sStep = nz(st.step, 0.05);
      const sDef = nz(st.default, 1);
      const max = nz(spec.max, 4);
      const field = h('div', 'gen-field');
      field.appendChild(h('span', 'gen-label', spec.label || 'LoRA'));
      const rowsBox = h('div', 'gen-loras');
      const add = makeButton('+ 添加 LoRA', 'small ghost');
      add.dataset.act = 'lora-add';
      field.append(rowsBox, add);
      let rows = [];

      const emit = () => { pushTriggers(); page.onChange(spec.id, rows.map((r) => ({ ...r }))); };

      function pushTriggers() {
        const target = spec.triggers && spec.triggers.into && page.part ? page.part(spec.triggers.into) : null;
        if (!target || !target.setTriggers) return;
        const show = ((spec.triggers && spec.triggers.show) || []).map((r) => {
          try { return [new RegExp(r.match, 'g'), nz(r.as, nz(r.as_, r.replace || ''))]; } catch (_) { return null; }
        }).filter(Boolean);
        const label = (w) => show.reduce((s, [re, as]) => s.replace(re, as), w);
        // each LoRA's words in the rows' order, a word only once
        const seen = new Set();
        const groups = [];
        rows.forEach((l) => {
          const info = loraInfo(spec, page, l.name);
          const words = [];
          ((info && info.trained_words) || []).forEach((w) => {
            if (seen.has(w)) return;
            seen.add(w);
            words.push({ word: w, label: label(w) });
          });
          if (words.length) groups.push({ name: loraShort(info) || l.name, words });
        });
        target.setTriggers(nz(spec.triggers.title, '点一下加进提示词，再点一下去掉'), groups, nz(spec.triggers.lead, ''));
      }

      function render() {
        rowsBox.textContent = '';
        const names = loraNames(spec, page);
        const known = loraKnown(spec, page);
        rows.forEach((l, i) => {
          const row = h('div', 'gen-lora');
          const wrap = h('div', 'gen-lora-name');
          const sel = h('select');
          sel.setAttribute('aria-label', 'LoRA');
          sel.dataset.input = `${spec.id}.name`;
          const opts = names.slice();
          if (l.name && !opts.includes(l.name)) opts.unshift(l.name);
          opts.forEach((n) => {
            const o = document.createElement('option');
            o.value = n;
            o.textContent = known && !names.includes(n) ? `${loraLabel(spec, page, n)}（机器上没有）` : loraLabel(spec, page, n);
            sel.appendChild(o);
          });
          if (!l.name && opts.length) l.name = opts[0];
          sel.value = l.name;
          sel.addEventListener('change', () => { l.name = sel.value; emit(); });
          wrap.appendChild(sel);
          const w = h('input');
          w.type = 'number';
          w.step = String(sStep);
          w.min = String(sLo);
          w.max = String(sHi);
          w.value = String(l.strength);
          w.title = '强度';
          w.setAttribute('aria-label', 'LoRA 强度');
          w.dataset.input = `${spec.id}.strength`;
          w.addEventListener('input', () => {
            const v = parseFloat(w.value);
            if (Number.isFinite(v)) { l.strength = clampNum(v, sLo, sHi, sDef); page.onChange(spec.id, rows.map((r) => ({ ...r }))); }
          });
          const del = makeButton('移除', 'small ghost', () => { rows.splice(i, 1); render(); emit(); });
          row.append(wrap, h('span', 'gen-lora-x muted small', '强度'), w, del);
          rowsBox.appendChild(row);
          enhanceSelect(sel);
        });
        if (!rows.length) {
          const none = nz(spec.empty_none, '机器上还没有 LoRA：可以在「插件」页「{plugin}」的设置里添加额外模型。')
            .replace('{plugin}', page.pluginName ? page.pluginName() : '');
          rowsBox.appendChild(h('p', 'muted small gen-empty', names.length ? nz(spec.empty, '没有用 LoRA。') : none));
        }
        add.disabled = !names.length || rows.length >= max;
        pushTriggers();
      }

      add.addEventListener('click', () => {
        const names = loraNames(spec, page);
        const unused = names.find((n) => !rows.some((l) => l.name === n));
        rows.push({ name: unused || names[0] || '', strength: sDef });
        render();
        emit();
      });
      render();
      return finish({
        el: field,
        read: () => rows.map((r) => ({ ...r })),
        write: (v) => { rows = P.loras.clean(spec, v); render(); },
        refresh: render,
        focus: () => add.focus(),
      }, spec, (v) => !v.length);
    },
  };

  // ---------------------------------------------------------------- form assembly
  /** The spec of an input in a mode: its `override` fields applied. */
  function specFor(page, input, modeId) {
    const mode = (page.modeById && page.modeById(modeId)) || ((page.spec.modes || []).find((m) => m.id === modeId));
    const ov = mode && mode.override && mode.override[input.id];
    if (!ov) return input;
    const out = { ...input };
    Object.keys(ov).forEach((k) => { if (ov[k] != null) out[k] = ov[k]; });
    return out;
  }

  const inMode = (input, modeId) => !Array.isArray(input.modes) || !input.modes.length || input.modes.includes(modeId);
  const advOpen = new WeakMap();

  /** The 高级设置 details: a body for the inputs and the reset button. */
  function advanced(page) {
    const details = h('details', 'gen-adv');
    details.open = !!advOpen.get(page);
    details.addEventListener('toggle', () => advOpen.set(page, details.open));
    details.appendChild(h('summary', '', nz(page.spec.advanced_label, '高级设置')));
    const body = h('div', 'gen-adv-body');
    details.appendChild(body);
    const resetRow = h('div', 'row');
    let reset = null;
    if (page.spec.reset) {
      reset = makeButton(nz(page.spec.reset.label, '这个方式恢复默认参数'), 'small ghost', () => page.reset());
      reset.dataset.act = 'reset';
      resetRow.appendChild(reset);
    }
    return {
      el: details,
      body,
      reset,
      /** Put the reset row at the end, after the inputs the form added. */
      finish() { if (reset) body.appendChild(resetRow); },
    };
  }

  /** Does the `when` map hold for the current values? */
  function whenHolds(when, valueOf) {
    if (!isObj(when)) return true;
    return Object.keys(when).every((id) => {
      const want = Array.isArray(when[id]) ? when[id] : [when[id]];
      const have = valueOf(id);
      return want.some((w) => w === have || JSON.stringify(w) === JSON.stringify(have));
    });
  }

  /**
   * The whole form of a mode: the hint, the basic inputs, the 高级设置 details (groups and sections).
   * Returns {el, parts: Map(id -> part), read(), write(values), refresh(), focus(id), validate(), fileParts()}.
   */
  function form(page, modeId) {
    const root = h('div', 'gen-form-body');
    const parts = new Map();
    const order = [];
    const mode = (page.modeById && page.modeById(modeId)) || (page.spec.modes || []).find((m) => m.id === modeId);
    const hint = h('p', 'gen-mode-hint muted small', (mode && mode.hint) || '');
    hint.hidden = !(mode && mode.hint);
    root.appendChild(hint);

    const wrapped = Object.create(page);
    wrapped.part = (id) => parts.get(id) || null;
    wrapped.onChange = (id, value, opt) => {
      updateVisibility();
      page.onChange(id, value, opt);
    };

    const inputs = (page.spec.inputs || []).filter((i) => inMode(i, modeId));
    const groupBoxes = []; // a group whose inputs are all hidden is hidden too: an empty grid would still take margin
    const make = (input) => {
      const spec = specFor(page, input, modeId);
      const T = P[spec.type];
      if (!T) return null;
      const part = T.create(spec, wrapped);
      if (spec.id) parts.set(spec.id, part);
      order.push(part);
      return part;
    };

    /** Lay out one section's inputs: groups share a grid, toggle-only groups a checklist, loose ones a row or a grid. */
    const layout = (list, section, container) => {
      const groups = page.spec.groups || {};
      let i = 0;
      let loose = null; // the grid of consecutive ungrouped advanced inputs
      while (i < list.length) {
        const input = list[i];
        if (input.group) {
          loose = null;
          let j = i;
          while (j < list.length && list[j].group === input.group) j += 1;
          const run = list.slice(i, j);
          const made = run.map(make).filter(Boolean);
          const allToggles = run.every((x) => x.type === 'toggle');
          let box;
          if (allToggles) {
            box = h('div', 'gen-checks');
          } else {
            const cols = groups[input.group] && groups[input.group].columns;
            box = h('div', `gen-grid${cols === 4 ? ' gen-nums' : cols ? ` gen-cols-${cols}` : ''}`);
          }
          box.dataset.group = input.group;
          made.forEach((p) => box.appendChild(p.el));
          container.appendChild(box);
          groupBoxes.push({ box, members: made });
          i = j;
        } else {
          const part = make(input);
          if (part) {
            if (section === 'advanced') {
              if (!loose) { loose = h('div', 'gen-grid gen-adv-grid'); container.appendChild(loose); }
              loose.appendChild(part.el);
            } else {
              container.appendChild(part.el);
            }
          }
          i += 1;
        }
      }
    };

    const basic = inputs.filter((x) => (x.section || 'basic') !== 'advanced');
    const adv = inputs.filter((x) => x.section === 'advanced');
    layout(basic, 'basic', root);
    let advBox = null;
    if (adv.length || page.spec.reset) {
      advBox = advanced(page);
      layout(adv, 'advanced', advBox.body);
      advBox.finish();
      root.appendChild(advBox.el);
    }

    const valueOf = (id) => (parts.has(id) ? parts.get(id).read() : undefined);
    function updateVisibility() {
      inputs.forEach((input) => {
        const part = input.id ? parts.get(input.id) : null;
        if (part) part.el.hidden = !whenHolds(input.when, valueOf);
      });
      groupBoxes.forEach((g) => { g.box.hidden = g.members.every((p) => p.el.hidden); });
      if (advBox) advBox.el.hidden = !adv.length && !page.spec.reset;
    }

    const api2 = {
      el: root,
      parts,
      advanced: advBox,
      read() {
        const out = {};
        parts.forEach((p, id) => { if (p.type !== 'note') out[id] = p.read(); });
        return out;
      },
      write(values) {
        parts.forEach((p, id) => { if (p.type !== 'note') p.write(values ? values[id] : undefined); });
        updateVisibility();
        parts.forEach((p) => p.refresh());
      },
      refresh() { parts.forEach((p) => p.refresh()); updateVisibility(); },
      focus(id) { const p = parts.get(id); if (p) p.focus({ preventScroll: true }); },
      /** First failed `required`/`pattern`, the prompt first: {id, message} or null. */
      validate() {
        const list = order.filter((p) => p.type !== 'note' && !p.el.hidden);
        const prompt = list.filter((p) => p.spec.prompt);
        const rest = list.filter((p) => !p.spec.prompt);
        for (const p of prompt.concat(rest)) {
          const m = p.validate();
          if (m) return { id: p.id, message: m };
        }
        return null;
      },
      /** Where dropped and pasted files go: pictures to the first `images` input, sounds to the first `audio` input. */
      fileParts: () => {
        const imgs = order.filter((p) => p.type === 'images');
        const auds = order.filter((p) => p.type === 'audio');
        if (!auds.length) return imgs;
        if (!imgs.length) return auds.slice(0, 1);
        return [{
          type: 'files',
          addFiles(files, at) {
            const all = Array.from(files);
            const sounds = all.filter(P.audio.isAudioFile);
            const pics = all.filter((f) => !P.audio.isAudioFile(f));
            if (pics.length) imgs[0].addFiles(pics, at);
            if (sounds.length) auds[0].addFiles(sounds, null);
          },
        }];
      },
    };
    api2.write(null);
    return api2;
  }

  // ---------------------------------------------------------------- page-level parts
  /**
   * Machine bar: {el, note, update()}. A plugin with its own UI (ComfyUI) gets every held machine as a row:
   * a radio button picks the machine the page uses, and each row opens its own machine's UI; above them,
   * once, the page's web_ui_hint with 打开 and 知道了. Other plugins get one picker with the state of
   * the machine picked.
   */
  function machineBar(page) {
    const rows = !!(page.webUiTitle && page.webUiTitle());
    const PHASE = { deploying: ['running', '部署中'], ready: ['ok', '运行中'], failed: ['err', '部署失败'] };
    const pct = (i) => (i.progress != null ? `（${Number(i.progress).toFixed(0)}%）` : '');
    const runs = (m) => !!(m && m.instance && m.instance.phase === 'ready' && m.instance.connected);
    const uiReady = (m) => runs(m) && !!m.instance.url;
    /** [chip class, text] of a deployment, null without one. */
    const stateOf = (i, title) => {
      if (!i) return null;
      let [kind, label] = PHASE[i.phase] || ['', i.phase];
      if (i.phase === 'ready' && !i.connected) [kind, label] = ['err', '连接中断'];
      return [kind, `${title} ${label}`];
    };
    const openUi = (key) => {
      const m = (page.machines() || []).find((x) => x.key === key);
      if (uiReady(m)) window.open(m.instance.url, '_blank', 'noopener');
    };
    const machineName = (m) => `${m.label} · ${m.session}${m.accountTag ? ` · ${m.accountTag}` : ''}`;

    // ---- one picker (no UI of the plugin's own)
    const row = h('div', 'row');
    const sel = h('select');
    const queue = h('span', 'muted small');
    const chip = h('span', 'mon-state', '-');
    const open = makeButton('打开界面', 'small ghost');
    if (!rows) {
      const lab = h('label', 'inline-select gen-machine');
      sel.dataset.part = 'machine';
      lab.append('机器', sel);
      queue.dataset.part = 'queue';
      chip.dataset.part = 'state';
      open.hidden = true;
      open.dataset.part = 'open';
      row.append(lab, queue, chip, open);
      enhanceSelect(sel);
      sel.addEventListener('change', () => { if (sel.value) page.selectMachine(sel.value); });
      open.addEventListener('click', () => openUi(page.machineKey()));
    }

    // ---- every machine a row
    const box = h('div', 'gen-machine-box');
    const tip = h('div', 'gen-tip');
    const list = h('div', 'gen-machines');
    const legend = h('p', 'muted small gen-machines-legend');
    const made = new Map();
    const TIP_KEY = `cg-webui-hint:${page.plugin}`;
    let tipSeen = false;
    try { tipSeen = localStorage.getItem(TIP_KEY) === '1'; } catch (_) { tipSeen = false; }
    const tipText = h('p', 'gen-tip-text');
    const tipOpen = makeButton('打开界面', 'small primary');
    const tipOk = makeButton('知道了', 'small ghost');
    if (rows) {
      tip.dataset.part = 'webui-tip';
      tip.setAttribute('role', 'note');
      tip.hidden = true;
      tipOpen.dataset.act = 'tip-open';
      tipOk.dataset.act = 'tip-ok';
      const acts = h('div', 'gen-tip-actions');
      acts.append(tipOpen, tipOk);
      tip.append(tipText, acts);
      list.dataset.part = 'machines';
      list.setAttribute('role', 'radiogroup');
      list.setAttribute('aria-label', '机器');
      legend.hidden = true;
      box.append(tip, legend, list);
      const seen = () => {
        tipSeen = true;
        try { localStorage.setItem(TIP_KEY, '1'); } catch (_) { /* for this visit only */ }
        tip.hidden = true;
      };
      tipOk.addEventListener('click', seen);
      // the UI of the machine picked, else of the first one that runs it
      tipOpen.addEventListener('click', () => {
        const ms = page.machines() || [];
        const m = ms.find((x) => x.key === page.machineKey() && uiReady(x)) || ms.find(uiReady);
        if (m) openUi(m.key);
        seen();
      });
    }
    function rowOf(key) {
      let r = made.get(key);
      if (r) return r;
      const el = h('div', 'gen-mrow');
      el.dataset.key = key;
      const pickLab = h('label', 'gen-mpick');
      const radio = h('input');
      radio.type = 'radio';
      radio.name = `gen-machine-${page.plugin}`;
      radio.value = key;
      const name = h('span', 'gen-mname');
      pickLab.append(radio, name);
      const q = h('span', 'muted small gen-mqueue');
      const state = h('span', 'mon-state', '-');
      const go = makeButton('打开界面', 'small ghost gen-mopen', () => openUi(key));
      el.append(pickLab, q, state, go);
      radio.addEventListener('change', () => { if (radio.checked) page.selectMachine(key); });
      r = { el, radio, name, queue: q, chip: state, open: go };
      made.set(key, r);
      return r;
    }
    /** The rows as the machines are now, each kept while its machine is there (the focus stays). */
    function drawRows(ms, key, ui, name, q) {
      const keys = ms.map((m) => m.key);
      if (key && !keys.includes(key)) keys.unshift(key); // the machine picked was released
      made.forEach((r, k) => { if (!keys.includes(k)) { r.el.remove(); made.delete(k); } });
      keys.forEach((k, at) => {
        const m = ms.find((x) => x.key === k) || null;
        const r = rowOf(k);
        if (list.children[at] !== r.el) list.insertBefore(r.el, list.children[at] || null);
        const on = k === key;
        const i = m ? m.instance : null;
        const st = stateOf(i, ui || name);
        r.el.classList.toggle('on', on);
        r.el.classList.toggle('gone', !m);
        r.radio.checked = on;
        r.name.textContent = m ? machineName(m) : k.split('/').pop();
        r.chip.className = `mon-state ${!m ? 'err' : st ? st[0] : ''}`.trim();
        r.chip.textContent = !m ? '机器已释放' : st ? `${st[1]}${i.phase === 'deploying' ? pct(i) : ''}` : '未部署';
        r.open.hidden = !uiReady(m);
        r.open.textContent = ui ? `打开 ${ui}` : '打开界面';
        r.queue.textContent = on && runs(m) && q ? `ComfyUI 队列里还有 ${q} 个` : '';
        // the machine picked answers to the same names as the single picker's parts
        [[r.queue, 'queue'], [r.chip, 'state'], [r.open, 'open']].forEach(([node, part]) => {
          if (on) node.dataset.part = part; else delete node.dataset.part;
        });
      });
      list.hidden = !keys.length;
      legend.hidden = keys.length < 2;
      legend.textContent = `选中的那台用于这个页面；每台都可以单独打开自己的 ${ui || '界面'}。`;
      const hint = page.spec.web_ui_hint || '';
      tip.hidden = tipSeen || !hint || !ms.some(uiReady);
      tipText.textContent = hint;
      tipOpen.textContent = ui ? `打开 ${ui}` : '打开界面';
    }

    const note = h('div', 'gen-note');
    note.hidden = true;
    const noteText = h('span');
    const deploy = makeButton('部署', 'small');
    deploy.hidden = true;
    // the variant a deploy from here will use: the machine's automatic one, until the user changes it
    const vlab = h('label', 'inline-select gen-variant', '规格');
    const vsel = h('select');
    vsel.dataset.part = 'variant';
    vlab.appendChild(vsel);
    vlab.hidden = true;
    const meter = h('div', 'meter gen-note-meter');
    meter.appendChild(h('div', 'fill'));
    meter.hidden = true;
    note.append(noteText, vlab, deploy, meter);
    enhanceSelect(vsel);
    const pick = { key: '', variant: '' };
    vsel.addEventListener('change', () => { pick.variant = vsel.value; });

    deploy.addEventListener('click', () => withBusy(deploy, async () => {
      const key = deploy.dataset.key;
      if (!key) return;
      if (deploy.dataset.fresh) await page.deployOn(key, vlab.hidden ? '' : pick.variant);
      else await page.deploy(key, !!deploy.dataset.again);
    }));

    function update() {
      const all = page.machines();
      const ms = all || [];
      const key = page.machineKey();
      const name = page.pluginName();
      const cur = ms.find((m) => m.key === key);
      const s = cur ? cur.instance : null;
      const ui = page.webUiTitle ? page.webUiTitle() : '';
      const ready = runs(cur);
      const q = page.queue();
      if (rows) {
        drawRows(ms, key, ui, name, q);
      } else {
        // every held machine, so one without the plugin can be picked and deployed to
        const mark = (m) => {
          const i = m.instance;
          return !i ? '未部署' : i.phase === 'deploying' ? '部署中' : i.phase === 'failed' ? '部署失败' : runs(m) ? '' : '连接中断';
        };
        const opts = ms.map((m) => {
          const tail = mark(m);
          return [m.key, `${machineName(m)}${tail ? ` · ${tail}` : ''}`];
        });
        if (key && !cur) opts.unshift([key, `${key.split('/').pop()}（机器已释放）`]);
        if (!opts.length) opts.push(['', '没有持有的机器']);
        setOptions(sel, opts, key || '');
        open.hidden = !uiReady(cur);
        open.textContent = ui ? `打开 ${ui}` : '打开界面';
        queue.textContent = ready && q ? `ComfyUI 队列里还有 ${q} 个` : '';
        const st = stateOf(s, ui || name);
        chip.className = `mon-state ${st ? st[0] : ''}`.trim();
        chip.textContent = st ? st[1] : '-';
      }

      deploy.hidden = true;
      deploy.disabled = false;
      deploy.dataset.key = '';
      deploy.dataset.again = '';
      deploy.dataset.fresh = '';
      vlab.hidden = true;
      meter.hidden = true;
      let text = '';
      if (!s) {
        if (all == null) {
          text = '';
        } else if (key && !cur) {
          text = `选中的机器 ${key.split('/').pop()} 已经释放了：请在${rows ? '上面' : '右上角'}换一台机器。`;
        } else if (!ms.length) {
          text = `没有持有的机器：先抢到机器，再来使用「${name}」。`;
        } else if (!key) {
          text = `选一台机器使用「${name}」。`;
        } else {
          // the selected machine does not have the plugin: deploy it here, with a variant the user can change
          const hintText = page.spec.deploy_hint;
          const why = page.blocker ? page.blocker(key) : '';
          text = `「${name}」还没有部署在 ${cur.session} 上${hintText ? `（${hintText}）` : ''}。${why ? `现在不能部署：${why}。` : ''}`;
          deploy.hidden = false;
          deploy.textContent = `在这台上部署「${name}」`;
          deploy.dataset.key = key;
          deploy.dataset.fresh = '1';
          deploy.disabled = !!why || cur.installing;
          const vs = page.variants ? page.variants() : [];
          if (vs.length) {
            if (pick.key !== key || !vs.some((v) => v.id === pick.variant)) {
              pick.key = key;
              pick.variant = page.autoVariant(key) || vs[0].id;
            }
            setOptions(vsel, vs.map((v) => [v.id, `${v.name}（${fmtNum(v.vram_gb, 1)} GB）`]), pick.variant);
            vlab.hidden = false;
          }
        }
      } else {
        if (s.phase === 'deploying') {
          text = `「${name}」正在部署：${s.step || ''}${pct(s)}`;
          meter.hidden = false;
          meter.classList.toggle('busy', s.progress == null);
          meter.firstChild.style.width = `${s.progress != null ? s.progress : 100}%`;
        } else if (s.phase === 'failed') {
          text = `「${name}」部署失败：${(s.error || '').split('\n').filter(Boolean).slice(-1)[0] || ''}`;
          deploy.hidden = false;
          deploy.textContent = '重新部署';
          deploy.dataset.key = key;
          deploy.dataset.again = '1';
        } else if (!s.connected) {
          text = `「${name}」和面板的连接断开了，正在等它重新连上。`;
        } else if (s.settings_changed) {
          // the settings apply at the next deployment
          text = `「${name}」的设置改过了，重新部署后才用上（现在用的还是部署时的设置）。`;
          deploy.hidden = false;
          deploy.textContent = '重新部署';
          deploy.dataset.key = key;
          deploy.dataset.again = '1';
        }
        deploy.disabled = !!(cur && cur.installing);
      }
      note.hidden = !text;
      note.classList.toggle('error', !!s && s.phase === 'failed');
      noteText.textContent = text;
    }
    return { el: rows ? box : row, note, select: rows ? null : sel, update };
  }

  /** Mode tabs. */
  function modes(page) {
    const bar = h('div', 'gen-modes');
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', '生成方式');
    const buttons = new Map();
    (page.spec.modes || []).forEach((m) => {
      const b = makeButton('', `c-${m.color || 'honey'}`, () => page.setMode(m.id));
      b.dataset.mode = m.id;
      b.setAttribute('role', 'tab');
      b.append(h('span', 'gen-mode-name', m.label), h('small', '', m.sub || ''));
      bar.appendChild(b);
      buttons.set(m.id, b);
    });
    function update() {
      const cur = page.mode();
      buttons.forEach((b, id) => {
        b.classList.toggle('active', id === cur);
        b.setAttribute('aria-selected', String(id === cur));
      });
    }
    return { el: bar, update };
  }

  const fileOutput = (page) => (page.spec.outputs || []).find((o) => ['image', 'audio', 'video'].includes(o.type)) || { type: 'image', pending: true };
  const pendingFile = (f) => !!f && /^gen\/new(\/|$)/.test(f.subfolder || '');
  const filePath = (f) => (f.subfolder ? `${f.subfolder}/${f.filename}` : f.filename);
  const secs = (j) => Math.max(1, Math.round((j.ended - j.started) / 1000));
  const pctOf = (j) => (j.max ? Math.round((j.value * 100) / j.max) : 0);

  /** What the stage shows: the picked waiting image; when nothing runs, the oldest waiting one; else the running job. */
  function stageState(page) {
    const list = page.waitingItems();
    const jobs = page.jobs();
    const running = jobs.find((j) => j.status === 'running');
    const active = running || jobs.find((j) => j.status === 'queued');
    const sel = page.selected();
    let item = sel ? list.find((it) => it.path === sel) : null;
    if (!item) item = active ? null : list[0] || null;
    return { list, item, jobs, running, active };
  }

  function statusText(j, noun) {
    switch (j.status) {
      case 'queued': return '排队中';
      case 'running': return `${j.stage || '生成中'}${j.max ? ` ${j.value}/${j.max}` : ''}`;
      case 'done': {
        const text = j.started && j.ended ? `完成 · 用时 ${secs(j)} 秒` : '完成';
        const verdict = verdictText((j.files || [])[0], noun);
        return verdict ? `${text} · ${verdict}` : text;
      }
      case 'error': return `失败：${j.error || ''}`;
      case 'cancelled': return '已取消';
      case 'lost': return '找不到了（ComfyUI 可能重启过）';
      default: return j.status;
    }
  }
  function verdictText(f, noun) {
    if (!pendingFile(f)) return '';
    if (f.verdict === 'keep') return '已放入素材库';
    if (f.verdict === 'discard') return '已丢弃';
    if (f.verdict) return '已处理';
    return f.gone ? `${noun || '图片'}找不到了` : '待确认';
  }

  /** The stage: empty state, waiting image or live preview, the bar of the job in front. */
  function stage(page) {
    const kind = fileOutput(page).type;
    const box = h('div', 'gen-stage');
    const empty = h('div', 'gen-stage-empty');
    const shape = h('span', 'gen-stage-shape');
    shape.setAttribute('aria-hidden', 'true');
    const noun = NOUN[kind];
    const unit = UNIT[kind];
    const hint = h('p', 'muted small gen-stage-hint', '');
    // the 设置 tab's 「自动放入素材库」 (app.js) or the output's own pending: false skip the verdict
    const direct = () => fileOutput(page).pending === false || (typeof autoKeepResults === 'function' && autoKeepResults());
    const drawHint = () => { hint.textContent = direct() ? '结果会直接放进「素材库」' : '看过以后点「放入素材库」留下，或者「丢弃」'; };
    drawHint();
    empty.append(shape, h('p', '', `生成的${noun}会先显示在这里`), hint);
    const media = kind === 'image' ? h('img') : h(kind);
    if (kind !== 'image') media.controls = true;
    media.hidden = true;
    if (kind === 'image') media.alt = '';
    // a sound: the player, its caption, the download link, and the note while the file is still on its way
    const sound = kind === 'audio';
    const caption = h('div', 'gen-stage-caption muted small');
    const dl = h('a', 'gen-stage-dl small', '下载');
    dl.hidden = true;
    dl.setAttribute('download', '');
    const wait = h('p', 'gen-stage-wait muted small', `${noun}还在传回面板…`);
    wait.hidden = true;
    if (sound) { media.classList.add('gen-stage-audio'); trackPlaying(media); }
    const bar = h('div', 'gen-stage-bar');
    bar.hidden = true;
    const status = h('div', 'gen-stage-status');
    const label = h('span', '', '-');
    const pct = h('span', 'muted small');
    status.append(label, pct);
    const meter = h('div', 'meter');
    const fill = h('div', 'fill');
    meter.appendChild(fill);
    bar.append(status, meter);
    if (sound) box.classList.add('audio');
    box.append(empty, media, bar);
    if (sound) box.append(caption, dl, wait);
    media.addEventListener('click', () => { if (kind === 'image' && media.dataset.path) page.openWaiting(media.dataset.path); });
    media.addEventListener('error', () => { if (media.dataset.path) page.stageError(media.dataset.path); });

    function update() {
      drawHint();
      const { item, jobs, running, active } = stageState(page);
      const pv = page.preview();
      const preview = !item && !!(running && pv && pv.job === running.id);
      let src = item ? item.src : preview ? pv.url : null;
      let from = item; // the waiting item or finished file the player shows
      let finished = null;
      if (sound && !item && !active) {
        // nothing waits: the newest finished sound of this machine
        const j = jobs.find((x) => x.status === 'done' && (x.files || [])[0] && x.files[0].verdict !== 'discard' && !x.files[0].gone);
        if (j) {
          const f = j.files[0];
          finished = { job: j, file: f, name: f.filename };
          src = (f.verdict === 'keep' && f.kept && page.url.keptFile ? page.url.keptFile(f) : null) || page.url.fileView(f);
        }
      }
      if (sound) {
        const m = from && (from.meta || from.params);
        const txt = m && (m.text || m.prompt);
        caption.textContent = txt ? String(txt).slice(0, 160) : (from ? from.name : finished ? finished.name : '') || '';
        caption.hidden = !caption.textContent || !(from || finished);
        const noSrc = !!from && !src; // listed, but not playable from anywhere yet
        wait.hidden = !noSrc;
        const fileName = from ? from.name : finished ? finished.name : '';
        dl.hidden = !src;
        if (src) { dl.href = src; dl.setAttribute('download', fileName || ''); }
      }
      if (src) {
        if (media.getAttribute('src') !== src) media.src = src;
        media.hidden = false;
        empty.hidden = true;
        media.classList.toggle('preview', preview);
        media.dataset.path = item ? item.path : '';
        if (sound) media.title = '';
        if (kind === 'image') {
          const m = item && (item.meta || item.params);
          media.alt = m && m.prompt ? String(m.prompt).slice(0, 120) : '';
          media.title = preview ? '实时预览' : '点击放大';
        }
      } else {
        media.hidden = true;
        media.removeAttribute('src');
        media.dataset.path = '';
        if (sound && from && !src) { empty.hidden = true; } else { empty.hidden = false; }
        if (sound) media.pause();
      }
      // the job in front; while a waiting image is shown, its progress is in the strip and in the list
      bar.hidden = !active || !!item;
      if (active && !item) {
        const behind = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length - 1;
        label.textContent = active.status === 'queued' ? '排队中…' : statusText(active, noun);
        pct.textContent = behind > 0 ? `后面还有 ${behind} ${unit}` : '';
        fill.style.width = `${pctOf(active)}%`;
      }
    }
    return { el: box, media, update };
  }

  /** Under the stage: the waiting images and the running job. */
  function strip(page) {
    const kind = fileOutput(page).type;
    const sound = kind === 'audio';
    const noun = NOUN[kind];
    const box = h('div', `gen-strip${sound ? ' audio' : ''}`);
    box.setAttribute('aria-label', `待确认的${noun}`);
    box.hidden = true;
    function update() {
      const { list, item, active } = stageState(page);
      const show = list.length > 1 || (list.length === 1 && !!active);
      box.hidden = !show;
      if (!show) { box.textContent = ''; box.dataset.sig = ''; return; }
      const sig = [page.machineKey(), active ? 1 : 0, item ? item.path : ''].concat(list.map((it) => `${it.path}:${it.stored ? 1 : 0}`)).join('|');
      if (box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        box.textContent = '';
        if (active) {
          const live = makeButton('', `gen-strip-live${item ? '' : ' on'}`, () => page.select(null));
          live.title = `看正在生成的这${sound ? '个' : '张'}`;
          live.setAttribute('aria-pressed', String(!item));
          live.append(h('span'), h('small'));
          box.appendChild(live);
        }
        list.forEach((it, i) => {
          const on = !!item && it.path === item.path;
          const b = makeButton('', `gen-strip-thumb${on ? ' on' : ''}`, () => page.select(it.path));
          b.title = `待确认 ${i + 1} / ${list.length}`;
          b.setAttribute('aria-pressed', String(on));
          if (sound) {
            // a tile with a ▶ (the stage plays it) and where it stands
            const g = h('span', 'gen-strip-glyph', '▶');
            g.setAttribute('aria-hidden', 'true');
            b.append(g, h('small', '', `待确认 ${i + 1} / ${list.length}`));
            box.appendChild(b);
            return;
          }
          const pic = h('img');
          const m = it.meta || it.params;
          pic.alt = m && m.prompt ? String(m.prompt).slice(0, 80) : it.name;
          pic.src = it.thumb;
          b.appendChild(pic);
          box.appendChild(b);
        });
      }
      const live = box.querySelector('.gen-strip-live');
      if (live && active) {
        live.querySelector('span').textContent = active.status === 'queued' ? '排队中' : '生成中';
        live.querySelector('small').textContent = active.status === 'running' && active.max ? `${pctOf(active)}%` : '';
      }
    }
    return { el: box, update };
  }

  /** A coloured tag for a mode. */
  function modeTag(page, modeId, extra) {
    const m = page.modeById(modeId);
    const t = h('span', `gen-tag ${m ? `c-${m.color || 'honey'}` : ''}${extra ? ` ${extra}` : ''}`, m ? m.label : modeId || '');
    return t;
  }

  /** The verdict box under a waiting image. */
  function review(page) {
    const kind = fileOutput(page).type;
    const noun = NOUN[kind];
    const unit = UNIT[kind];
    const box = h('div', 'gen-review');
    box.hidden = true;
    const info = h('div', 'gen-review-info');
    const tag = h('span', 'gen-tag');
    const count = h('strong', '', '待确认');
    const note = h('span', 'muted small');
    info.append(tag, count, note);
    const acts = h('div', 'gen-review-actions');
    const shown = () => { const s = stageState(page); return s.item ? [s.item] : []; };
    const keep = makeButton('放入素材库', 'primary', (e) => withBusy(e.currentTarget, () => page.decide(shown(), true)));
    const discard = makeButton('丢弃', '', (e) => withBusy(e.currentTarget, () => page.decide(shown(), false)));
    const all = makeButton('全部放入素材库', 'small ghost gen-keep-all', (e) => withBusy(e.currentTarget, () => page.decide(page.waitingItems(), true)));
    all.hidden = true;
    acts.append(keep, discard, all);
    box.append(info, acts);
    function update() {
      const { list, item } = stageState(page);
      box.hidden = !item;
      if (!item) return;
      const m = item.meta || item.params;
      const known = !!(m && m.mode && page.modeById(m.mode));
      tag.hidden = !known;
      if (known) {
        const md = page.modeById(m.mode);
        tag.className = `gen-tag c-${md.color || 'honey'}`;
        tag.textContent = md.label;
      }
      count.textContent = list.length > 1 ? `待确认 ${list.indexOf(item) + 1} / ${list.length}` : '待确认';
      const j = item.job;
      const used = j && j.started && j.ended ? `用时 ${secs(j)} 秒 · ` : '';
      note.textContent = kind === 'image' ? `${used}点图片可以放大` : `${used}在上面听一听再决定`;
      all.hidden = list.length < 2;
      all.textContent = `${list.length} ${unit}全部放入素材库`;
    }
    return { el: box, update };
  }

  /** The text a job made, under the stage: {el, update(job)}. */
  function textOut(page, output) {
    const box = h('div', 'gen-enhanced');
    box.hidden = true;
    box.dataset.output = output.id;
    const p = h('p');
    box.append(h('span', 'gen-label', output.label || output.id), p);
    function update(job) {
      const text = job && job.texts ? job.texts[output.id] : '';
      box.hidden = !text;
      if (text) p.textContent = text;
    }
    return { el: box, update };
  }

  /** The 「本次任务」 list: {el, update(), updateJob(job)}. */
  function jobs(page) {
    const kind = fileOutput(page).type;
    const sound = kind === 'audio';
    const noun = NOUN[kind];
    const root = h('div', 'gen-jobs-wrap');
    const head = h('div', 'gen-jobs-head');
    const clear = makeButton('清掉已结束的', 'small ghost', () => page.clearJobs());
    clear.hidden = true;
    head.append(h('h3', '', '本次任务'), clear);
    const box = h('div', 'gen-jobs');
    root.append(head, box);

    function updateJob(j) {
      const row = box.querySelector(`.gen-job[data-id="${CSS.escape(j.id)}"]`);
      if (!row) { update(); return; }
      row.querySelector('.gen-job-status').textContent = statusText(j, noun);
      const fill = row.querySelector('.meter .fill');
      if (fill) fill.style.width = `${pctOf(j)}%`;
    }

    function update() {
      const list = page.jobs().slice(0, 20);
      box.textContent = '';
      clear.hidden = !list.some((j) => j.status !== 'queued' && j.status !== 'running');
      if (!list.length) {
        box.appendChild(h('p', 'muted small gen-empty', '还没有任务：在左边填好，点「生成」。'));
        return;
      }
      const waiting = new Map(page.waitingItems().map((it) => [it.path, it]));
      const loaded = page.waitingLoaded();
      list.forEach((j) => {
        const f = (j.files || [])[0];
        const wait = f && j.status === 'done' ? waiting.get(filePath(f)) : null;
        // neither waiting nor kept: discarded, or lost with its machine (known once the panel's list is here)
        const dropped = !!f && pendingFile(f) && !wait && (f.verdict === 'discard' || (!f.verdict && (!!f.gone || loaded)));
        const row = h('div', `gen-job ${j.status}${wait ? ' waiting' : ''}${dropped ? ' dropped' : ''}`);
        row.dataset.id = j.id;
        const thumb = h('button', 'gen-job-thumb');
        thumb.type = 'button';
        if (f && !dropped && sound) {
          // a ▶ instead of the picture: plays in place (from the panel's copy, else from the service)
          thumb.classList.add('gen-job-play');
          const a = new Audio();
          a.preload = 'none';
          const kept = f.verdict === 'keep' && f.kept && page.url.keptFile ? page.url.keptFile(f) : null;
          a.src = (wait && wait.src) || kept || page.url.fileView(f);
          trackPlaying(a);
          a.addEventListener('error', () => {
            if (!a.dataset.again && !wait) { a.dataset.again = '1'; a.src = page.url.fileView(f); return; }
            thumb.disabled = true;
            thumb.title = `${noun}找不到了`;
          });
          thumb.title = '播放';
          const sync = () => { thumb.textContent = a.paused ? '▶' : '❚❚'; thumb.classList.toggle('on', !a.paused); };
          ['play', 'pause', 'ended'].forEach((ev) => a.addEventListener(ev, sync));
          sync();
          thumb.addEventListener('click', () => {
            if (a.paused) a.play().catch(playFailed);
            else a.pause();
          });
        } else if (f && !dropped) {
          const pic = h('img');
          pic.alt = '';
          pic.loading = 'lazy';
          // a kept image that is still on its way to the panel: from the machine meanwhile
          pic.addEventListener('error', () => {
            if (pic.dataset.again) return;
            pic.dataset.again = '1';
            pic.src = page.url.fileView(f);
          });
          const kept = f.verdict === 'keep' && f.kept ? page.url.keptThumb(f) : null;
          pic.src = wait ? wait.thumb : kept || page.url.fileView(f);
          thumb.appendChild(pic);
          if (wait) {
            thumb.title = '在上面看这张，决定要不要放入素材库';
            thumb.addEventListener('click', () => {
              page.select(wait.path);
              const st = box.closest('.card') && box.closest('.card').querySelector('.gen-stage');
              if (st) st.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            });
          } else {
            thumb.title = '放大';
            thumb.addEventListener('click', () => page.openJob(j));
          }
        } else {
          thumb.disabled = true;
          thumb.appendChild(h('span', 'gen-job-icon', j.status === 'error' || j.status === 'lost' ? '!' : j.status === 'cancelled' || dropped ? '×' : '…'));
        }
        const main = h('div', 'gen-job-main');
        const top = h('div', 'gen-job-top');
        const mid = j.mode || (j.meta && j.meta.mode);
        top.append(modeTag(page, mid), h('span', 'gen-job-status', statusText(j, noun)));
        main.append(top, h('div', 'gen-job-prompt', (j.meta && j.meta.prompt) || ''));
        if (j.status === 'running' || j.status === 'queued') {
          const meter = h('div', 'meter');
          const fill = h('div', 'fill');
          fill.style.width = `${pctOf(j)}%`;
          meter.appendChild(fill);
          main.appendChild(meter);
        }
        const act = h('div', 'gen-job-actions');
        if (j.status === 'running' || j.status === 'queued') {
          const b = makeButton('取消', 'small ghost');
          b.addEventListener('click', () => withBusy(b, () => page.cancel(j)));
          act.appendChild(b);
        } else {
          const b = makeButton('×', 'small ghost gen-job-del', () => page.removeJob(j));
          b.title = '从列表里去掉';
          b.setAttribute('aria-label', '从列表里去掉');
          act.appendChild(b);
        }
        row.append(thumb, main, act);
        box.appendChild(row);
      });
    }
    return { el: root, update, updateJob };
  }

  /** The submit button and the hint line. */
  function submit(page) {
    const box = h('div', 'gen-submit');
    const btn = h('button', 'primary', '生成');
    btn.type = 'submit';
    const hint = h('span', 'gen-hint muted small');
    box.append(btn, hint);
    function update() {
      const n = Math.round(clampNum(page.count ? page.count() : 1, 1, 32, 1));
      const s = page.spec.submit || {};
      btn.textContent = n > 1 ? nz(s.many, '生成 {n} 张').replace('{n}', String(n)) : nz(s.label, '生成');
      btn.disabled = !page.ready() || !!page.submitting();
      if (!page.submitting()) hint.textContent = page.hint ? page.hint() : '';
    }
    return { el: box, button: btn, hint, setHint: (t) => { hint.textContent = t; }, update };
  }

  /** Buttons of the waiting picture's verdict in the enlarged view. */
  function verdictActions(page, item, ctx) {
    if (!item.waiting) return [];
    const verdict = (keep) => async () => {
      await page.decide([item.waiting], keep);
      if (page.isDecided(item.waiting.path)) ctx.drop();
    };
    return [ctx.button('放入素材库', 'small primary', verdict(true)), ctx.button('丢弃', 'small', verdict(false))];
  }

  /**
   * 复用参数 / 复制提示词 / 拿去… buttons of an item, from spec.actions. The enlarged view of a picture
   * (ctx.copies) has no 复制提示词 among them: there the prompt has a 复制 of its own (paramsView); and it
   * gathers the 拿去… in one menu (ctx.send).
   */
  function viewActions(page, item, ctx) {
    const out = [];
    const meta = item.meta || item.params;
    const canReuse = page.canReuse ? page.canReuse(item) : !!(meta && meta.mode && page.modeById(meta.mode));
    (page.spec.actions || []).forEach((a) => {
      if (a.do === 'reuse' && canReuse) {
        out.push(ctx.button(nz(a.label, '复用参数'), item.waiting ? 'small' : 'small primary', async () => { ctx.close(); page.reuse(item); }));
      } else if (a.do === 'copy' && canReuse) {
        if (!ctx.copies) out.push(ctx.button(nz(a.label, '复制提示词'), 'small', () => copyText(String((meta && meta.prompt) || ''))));
      } else if (a.do === 'send' && (!page.canSend || page.canSend(item, a))) {
        const run = async () => {
          await page.send(item, a);
          ctx.close();
        };
        out.push(ctx.send ? ctx.send(a.label, run) : ctx.button(a.label, 'small', run));
      }
    });
    return out;
  }

  // ---- the params table of the enlarged view
  function formatValue(spec, v, page, modeId) {
    switch (spec.type) {
      case 'toggle': return v ? '开' : '关';
      case 'select': {
        if (v === '' && spec.follow) return '跟随部署设置';
        if (isDynamic(spec)) return nameEntry(spec, v)[0];
        const o = staticOptions(spec).find((x) => x.value === v);
        return o ? o.label : String(v);
      }
      case 'size': {
        if (v && v.aspect === 'custom' && v.width) return `${v.width} × ${v.height}`;
        const w = v && v.width && v.aspect && v.aspect !== 'custom' ? sizeOf(spec, v) : null;
        return w ? `${w[0]} × ${w[1]}` : `${v && v.mp} MP（按原图比例）`;
      }
      case 'seed': return String(isObj(v) ? v.value : v);
      case 'loras': return (v || []).map((l) => `${loraLabel(spec, page, l.name)}  ×${l.strength}`).join('\n');
      default: return Array.isArray(v) ? v.length + ' 项' : String(v);
    }
  }

  function genericRows(page, meta) {
    const form_ = isObj(meta.form) ? meta.form : meta;
    const modeId = meta.mode;
    const m = page.modeById(modeId);
    const rows = [['方式', m ? m.label : String(modeId || '')]];
    (page.spec.inputs || []).filter((i) => inMode(i, modeId)).forEach((input) => {
      if (['note', 'images', 'audio', 'boxes'].includes(input.type) || !input.id) return;
      const v = form_[input.id];
      if (v === undefined || v === null || (v === '' && !(input.type === 'select' && input.follow))) return;
      const spec = specFor(page, input, modeId);
      rows.push([spec.label || input.id, formatValue(spec, v, page, modeId)]);
    });
    return rows;
  }

  /** A text's length in half-width characters: a Chinese character counts as two. */
  const textUnits = (s) => Array.from(s).reduce((n, ch) => n + (ch.codePointAt(0) > 0x2e7f ? 2 : 1), 0);

  /** The free texts among a picture's settings: what was typed into the page's `textarea` inputs, and the prompt. */
  function freeTexts(page, meta) {
    const form_ = isObj(meta.form) ? meta.form : meta;
    const out = new Set();
    (page.spec.inputs || []).forEach((i) => {
      const v = i.type === 'textarea' && i.id ? form_[i.id] : null;
      if (typeof v === 'string' && v.trim()) out.add(v);
    });
    if (typeof meta.prompt === 'string' && meta.prompt.trim()) out.add(meta.prompt);
    return out;
  }

  /**
   * How a row of the settings is laid out: 'text' (one of the free texts, or as long as one: a block of its
   * own with 复制, folded when it is long), 'wide' (a line of its own: a list, or too long for half a line),
   * or '' (half a line).
   */
  function rowKind(texts, value) {
    if (texts.has(value)) return 'text';
    if (value.includes('\n')) return 'wide';
    const n = textUnits(value);
    return n > 160 ? 'text' : n > 20 ? 'wide' : '';
  }

  /** A free text among the settings: its label, the text (folded when long: 展开 / 收起) and 复制. */
  function textRow(label, text, open) {
    const row = h('div', 'gen-lb-fact text');
    const body = h('div', 'gen-lb-text folded', text);
    const more = makeButton('展开', 'gen-lb-mini');
    more.hidden = true;
    more.setAttribute('aria-expanded', 'false');
    const set = (on) => {
      body.classList.toggle('folded', !on);
      more.textContent = on ? '收起' : '展开';
      more.setAttribute('aria-expanded', String(on));
    };
    more.addEventListener('click', () => {
      const on = body.classList.contains('folded');
      if (on) open.add(label);
      else open.delete(label);
      set(on);
    });
    const copy = makeButton('复制', 'gen-lb-mini', () => copyText(text));
    copy.setAttribute('aria-label', `复制${label}`);
    const tools = h('div', 'gen-lb-tools');
    tools.append(more, copy);
    const dd = h('dd');
    dd.append(body, tools);
    row.append(h('dt', '', label), dd);
    // whether it is longer than the fold is known once it is laid out, and anew when the panel's width changes
    if (typeof ResizeObserver === 'function') {
      const watch = new ResizeObserver(() => {
        if (!body.isConnected) {
          watch.disconnect();
          return;
        }
        if (!body.classList.contains('folded')) return;
        const long = body.scrollHeight > body.clientHeight + 1;
        more.hidden = !long;
        if (long && open.has(label)) set(true); // unfolded at the picture before: unfolded here too
      });
      watch.observe(body);
    }
    return row;
  }

  /**
   * The settings that made a picture, for the enlarged view, and the pictures it started from. The free texts
   * come first, each in a block of its own; the other rows follow in their order, two short ones to a line.
   * `view.open` (a Set of labels) is the enlarged view's memory of which texts were unfolded.
   */
  function paramsView(page, item, view) {
    const meta = item.meta || item.params;
    if (!meta) return [];
    const open = (view && view.open) || new Set();
    const texts = freeTexts(page, meta);
    const dl = h('dl', 'gen-lb-params');
    const fact = (cls, k, v, vcls) => {
      const row = h('div', cls);
      row.append(h('dt', '', k), h('dd', vcls || '', v));
      return row;
    };
    const fill = (rows) => {
      dl.textContent = '';
      const list = (rows || []).filter(Array.isArray).map((r) => [String(nz(r[0], '')), String(nz(r[1], ''))]).filter((r) => r[1].trim());
      // the 复制 of the prompt is at its text: a page that offers 「复制提示词」 shows the prompt in any case
      const prompt = typeof meta.prompt === 'string' ? meta.prompt : '';
      if (prompt.trim() && (page.spec.actions || []).some((a) => a.do === 'copy') && !list.some((r) => r[1] === prompt)) {
        const pin = (page.spec.inputs || []).find((i) => i.prompt);
        list.unshift([(pin && specFor(page, pin, meta.mode).label) || '提示词', prompt]);
      }
      const kinds = list.map((r) => rowKind(texts, r[1]));
      list.forEach((r, k) => { if (kinds[k] === 'text') dl.appendChild(textRow(r[0], r[1], open)); });
      list.forEach((r, k) => { if (kinds[k] !== 'text') dl.appendChild(fact(kinds[k] ? 'gen-lb-fact wide' : 'gen-lb-fact', r[0], r[1])); });
    };
    let rows = null;
    if (page.describe) {
      try { rows = page.describe(meta); } catch (_) { rows = null; }
    }
    if (rows && typeof rows.then === 'function') {
      // describe() works asynchronously: say so at once; the generic rows come back when it has none
      dl.appendChild(fact('gen-lb-fact wide', '参数', '读取参数…', 'muted'));
      rows.then((r) => fill(Array.isArray(r) ? r : genericRows(page, meta)), () => fill(genericRows(page, meta)));
    } else {
      fill(Array.isArray(rows) ? rows : genericRows(page, meta));
    }
    const out = [dl];
    const form_ = isObj(meta.form) ? meta.form : {};
    let names = Array.isArray(meta.inputs) ? meta.inputs : [];
    if (!names.length) {
      (page.spec.inputs || []).filter((i) => i.type === 'images').forEach((i) => {
        (form_[i.id] || []).forEach((x) => { if (x && x.name) names.push(x.name); });
      });
    }
    names = names.filter((n) => typeof n === 'string');
    if (names.length) {
      const ins = h('div', 'gen-lb-inputs');
      ins.appendChild(h('span', 'gen-label', '用到的图片'));
      const row = h('div', 'gen-lb-input-row');
      names.forEach((name) => {
        const im = h('img');
        im.src = page.url.inputThumb(name);
        im.alt = name;
        im.title = name;
        row.appendChild(im);
      });
      ins.appendChild(row);
      out.push(ins);
    }
    return out;
  }

  const clean = (spec, v, page) => (P[spec.type] ? P[spec.type].clean(spec, v, page) : v);
  const resolve = (spec, v, page) => (P[spec.type] ? P[spec.type].resolve(spec, v, page) : v);

  return {
    ...P,
    clean,
    resolve,
    resolveRef,
    sizeOf,
    specFor,
    whenHolds,
    statusText,
    stageState,
    form,
    machineBar,
    modes,
    stage,
    strip,
    review,
    textOut,
    jobs,
    submit,
    advanced,
    viewActions,
    verdictActions,
    paramsView,
    libraryPicker,
  };
})();
