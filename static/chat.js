'use strict';

/**
 * The chat page (docs/chat-speech.md §4): PageLayouts.chat(plugin) builds the page of a plugin whose spec says
 * `layout: chat` (runner openai-chat). Plain browser JavaScript, one IIFE; DOM calls and textContent only.
 * Needs: app.js (el, makeButton, toast, memConfirm, fmtNear, activateTab), runners.js (PageRunners['openai-chat']),
 * markdown.js (Md), components.js (PageParts.machineBar), pagegen.js (PageGen), library.js (libOpenLightbox).
 *
 * PARTS (all inside chatPage(); the state is the one object `st`, the elements are in `ui`)
 *   renderList()            the conversation list (data-part="list"): search, new, rows, paging, rename, menu
 *   renderHead()            the header (data-part="head"): title + rename, model, context meter, action row
 *   renderThread()          the thread (data-part="thread"): renderUserMsg(msg), renderAssistantMsg(msg), paintAssistant()
 *   renderNotes(msg, v)     status notes of an answer (stopped, error + 重试, interrupted, length)
 *   renderFooter(msg, v)    the facts of an answer (model, speed, length) and the slot for its actions
 *   buildComposer()/renderComposer()  the text box, thinking control, send/stop, hint line (data-part="composer")
 *   doSend() / stopCurrent() / regenerate(msg)   what the buttons call
 *   openConversation(id) / newConversation() / attachRunning(conv)   which conversation is shown, following a running answer
 *   makeHandlers(ctx)       the runner's handlers (start, sync, delta, done, error) for send and follow
 *   chatChanged(event)      the panel's `chat` event
 *
 * WHERE F3b PLUGS IN (message actions)
 *   - renderFooter(): `.chat-foot-actions` (data-slot="actions") is empty: the versions switcher ‹1/3›, 复制, 重新生成.
 *   - renderUserMsg(): `.chat-user-actions` (data-slot="user-actions"): 复制, 编辑, 删除 and the edit form.
 *   - regenerate(msg): a stub that says 「稍后支持」; the 「重试」 note button calls it.
 *   - headActions(): add 导出 (the list row menu: rowMenu()).
 *   - applyStart(): already handles `user` null (regenerate) and an existing user message (edit).
 * WHERE F3c PLUGS IN (composer extras)
 *   - buildComposer(): `.chat-tools-left` (data-slot="tools") for 图片 / 从素材库选, a thumbnails row above the box
 *     (`.chat-attach`, data-slot="attach"); doSend(): the `images` of the body.
 *   - sendExtras(): the `system` and `params` of a new conversation's first message.
 *   - headActions(): 系统提示词 and 参数 (drawers: `ui.drawer`), `.chat-chips` (data-slot="chips") in the empty state.
 *   - the page hooks canSend(item, action) and send(item, action) (拿去对话), paramsView(), fromParams().
 *   - values(): the parameter form's values for runner.options().
 */
(function () {
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const LIST_PAGE = 100;
  const DRAFT_MAX = 50;
  const NEW_TITLE = '新对话';
  const LEVEL_NAMES = { none: '关', minimal: '最少', low: '低', medium: '中', high: '高', default: '默认' };
  const hasMd = () => typeof Md === 'object' && Md && typeof Md.render === 'function';

  // ---------- small helpers ----------

  const store = (kind) => {
    const s = () => { try { return kind === 'session' ? sessionStorage : localStorage; } catch (_) { return null; } };
    return {
      get(k) { try { const x = s(); return x ? x.getItem(k) : null; } catch (_) { return null; } },
      set(k, v) { try { const x = s(); if (x) x.setItem(k, v); } catch (_) { /* for this visit only */ } },
      del(k) { try { const x = s(); if (x) x.removeItem(k); } catch (_) { /* nothing to remove */ } },
    };
  };
  const ls = store('local');
  const ss = store('session');

  /** 1580 -> "1.6k", 32768 -> "32k" */
  function fmtK(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(Math.round(n));
    if (n < 10000) return `${(Math.round(n / 100) / 10).toString().replace(/\.0$/, '')}k`;
    return `${Math.floor(n / 1000)}k`;
  }

  const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
  const dayDiff = (ms) => Math.round((midnight(Date.now()) - midnight(ms)) / 86400000);
  function groupOf(ms) {
    const d = dayDiff(ms);
    return d <= 0 ? '今天' : d === 1 ? '昨天' : d <= 7 ? '7 天内' : '更早';
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  function rowTime(ms) {
    const d = new Date(ms);
    return dayDiff(ms) <= 0 ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${d.getMonth() + 1}/${d.getDate()}`;
  }

  const activeOf = (msg) => (msg && Array.isArray(msg.variants) ? msg.variants[msg.active] || null : null);

  /**
   * The parts of an answer: a model whose thinking llama-server did not split starts its content with <think>.
   * The stored text is not changed; this is what is shown.
   */
  function splitThink(v, streaming) {
    let content = typeof v.content === 'string' ? v.content : '';
    let reasoning = typeof v.reasoning === 'string' ? v.reasoning : '';
    const m = /^\s*<think>/.exec(content);
    if (m) {
      const rest = content.slice(m[0].length);
      const end = rest.indexOf('</think>');
      if (end < 0) {
        reasoning = reasoning ? `${reasoning}\n${rest}` : rest;
        content = '';
      } else {
        const r = rest.slice(0, end);
        reasoning = reasoning ? `${reasoning}\n${r}` : r;
        content = rest.slice(end + 8).replace(/^\s+/, '');
      }
    } else if (streaming && content.trim() && '<think>'.startsWith(content.trim())) {
      content = ''; // the start of a tag that is still arriving
    }
    return { content, reasoning };
  }

  function secsOf(ms) { return Math.max(1, Math.round(ms / 1000)); }

  const coarse = () => { try { return window.matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };

  // ---------- one menu at a time (list rows, the header's ⋯) ----------

  let menu = null;
  function closeMenu() {
    if (!menu) return;
    menu.off();
    menu.box.remove();
    menu = null;
  }
  function openMenu(anchor, items) {
    const again = menu && menu.anchor === anchor;
    closeMenu();
    if (again) return;
    const box = el('div', 'chat-menu');
    box.setAttribute('role', 'menu');
    items.filter((it) => it && it.show !== false).forEach((it) => {
      const b = el('button', `chat-plain chat-mi${it.danger ? ' danger' : ''}`, it.label);
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      if (it.act) b.dataset.act = it.act;
      b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.run(); });
      box.appendChild(b);
    });
    document.body.appendChild(box);
    const r = anchor.getBoundingClientRect();
    const w = box.offsetWidth;
    const hgt = box.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    if (top + hgt > window.innerHeight - 8) top = Math.max(8, r.top - hgt - 4);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    const away = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
    const key = (e) => { if (e.key === 'Escape') closeMenu(); };
    const gone = () => closeMenu();
    document.addEventListener('mousedown', away, true);
    document.addEventListener('touchstart', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', gone);
    window.addEventListener('scroll', gone, true);
    menu = {
      box, anchor,
      off() {
        document.removeEventListener('mousedown', away, true);
        document.removeEventListener('touchstart', away, true);
        document.removeEventListener('keydown', key, true);
        window.removeEventListener('resize', gone);
        window.removeEventListener('scroll', gone, true);
      },
    };
  }

  function ibtn(text, title, act, onClick) {
    const b = el('button', 'chat-plain chat-ibtn', text);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.dataset.act = act;
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(e, b); });
    return b;
  }

  // ======================================================================================================
  function chatPage(plugin) {
    const id = plugin.id;
    const MACHINE_KEY = `cg-page:${id}:machine`;
    let p = plugin;
    const st = {
      spec: PageGen.normalizePage(plugin.page),
      shown: false, started: false, disposed: false,
      machine: '',
      conv: null,            // the conversation shown (null: a new one)
      convId: '',
      openSeq: 0,
      streams: new Map(),    // conversation id -> {conv, msg, vi, gen, ended} of an answer this tab reads
      sending: false,        // between the click on 发送 and the panel's `start`
      list: { items: [], total: 0, q: '', seq: 0, loaded: false, loading: false },
      caps: { sig: '', state: 'none', data: null, error: '', at: 0 },
      stick: true,           // the thread follows the newest text
      lastTop: 0,
      rename: null,          // {where: 'head' | 'list', id, value}
      newThinking: true,
      attach: [],            // F3c: the pictures in the composer {id, name, lib, mtime, url, file, uploading}
      presets: { items: [], loaded: false, loading: false },
      newSystem: '',         // F3c: the system prompt and parameters of a conversation that does not exist yet
      newParams: null,
      drawer: '',            // F3c: '' | 'system' | 'params'
      pend: {},              // F3c: settings waiting to be saved: kind -> {cid, value}
      timers: {},
      paint: new Set(),
    };
    const ui = { views: new Map() };
    let runner = null;
    let resizeObs = null;

    const pluginNow = () => (typeof pluginById === 'function' && pluginById(id)) || p;
    const name = () => pluginNow().name || id;
    const machineRec = () => (state.machines || []).find((m) => machineKey(m.account, m.session) === st.machine) || null;
    const instOf = (m) => (m ? (m.instances || []).find((i) => i.plugin === id) || null : null);

    // ---------- the page object (pagegen.js, components.js, runners.js) ----------

    const page = {
      plugin: id,
      get spec() { return st.spec; },
      get el() { return ui.wrap || null; },
      get runner() { return runner; },
      pluginName: name,
      webUiTitle: () => { const pp = pluginNow(); return pp.web_ui ? pp.web_ui.title || '' : ''; },
      mode: () => 'chat',
      modeById: (mid) => (st.spec.modes || []).find((m) => m.id === mid) || null,
      defaultOf: (iid) => PageGen.defaultIn(st.spec, 'chat', iid),
      onChange() { paramsChanged(); },
      reset() { resetParams(); },
      setting(sid) { const s = pluginNow().settings; return s ? s[sid] : undefined; },
      list: () => null,
      queue: () => null,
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
      machines: () => PageGen.machineList(id),
      selectMachine(key) {
        const k = key ? String(key) : '';
        if (k === st.machine) return;
        setMachine(k);
        activate();
      },
      ready() {
        const i = instOf(machineRec());
        return !!(i && i.phase === 'ready' && i.connected);
      },
      deploy(key, again) {
        const [account, session] = String(key).split('/');
        return again ? plugRedeploy(account, session, id) : plugDeployDialog(account, session, id);
      },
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
      url: { libThumb: (path, m) => libThumb(path, m), libFile: (path, m) => libFile(path, m) },
      // the library hooks (F3c): 「拿去对话」 for pictures
      canReuse: () => false,
      canSend(item) {
        if (!isObj(item)) return false;
        const kind = item.kind || (PIC_NAME.test(String(item.name || item.path || '')) ? 'image' : '');
        return kind === 'image';
      },
      send: (item) => takePicture(item),
      paramsView: () => [],
      fromParams: () => Promise.resolve(null),
      // for the checks
      conversation: () => st.conv,
      caps: () => (st.caps.state === 'ok' ? st.caps.data : null),
      // the module's calls
      pick: () => pickMachine(),
      activate: () => activate(),
      setShown,
      pluginChanged,
      machinesChanged,
      libraryChanged() { /* F3c: the picker's list */ },
      chatChanged,
      saveNow: () => flushDraft(),
      dispose,
    };

    // ---------- state in the browser (§4.6) ----------

    const remember = (cid) => {
      ss.set('cg-chat:open', cid || '');
      if (cid) ls.set('cg-chat:last', cid);
    };

    function pickMachine() {
      const ms = page.machines();
      if (!st.machine && ms) {
        const runs = ms.filter((m) => m.instance && m.instance.phase === 'ready' && m.instance.connected);
        if (runs.length) {
          const saved = ls.get(MACHINE_KEY);
          setMachine((runs.find((m) => m.key === saved) || runs[0]).key);
        } else if (ms.length) {
          setMachine((ms.find((m) => m.instance && m.instance.phase === 'deploying') || ms[0]).key);
        }
      }
      if (ui.bar) ui.bar.update();
    }

    function setMachine(key) {
      st.machine = key;
      if (key) ls.set(MACHINE_KEY, key);
      st.caps = { sig: '', state: 'none', data: null, error: '', at: 0 };
      if (!ui.bar) return;
      ui.bar.update();
      ensureCaps();
      renderHead();
      renderComposer();
    }

    // ---------- caps ----------

    function capsSig() {
      const m = (page.machines() || []).find((x) => x.key === st.machine);
      return `${st.machine}|${m && m.instance ? m.instance.deploy : ''}`;
    }

    function ensureCaps() {
      if (st.disposed || !runner) return;
      if (!page.ready()) {
        if (st.caps.state !== 'none') {
          st.caps = { sig: '', state: 'none', data: null, error: '', at: 0 };
          renderHead();
          renderComposer();
        }
        return;
      }
      const sig = capsSig();
      const c = st.caps;
      if (c.sig === sig && (c.state !== 'error' || Date.now() - c.at < 10000)) return;
      st.caps = { sig, state: 'loading', data: null, error: '', at: Date.now() };
      renderComposer();
      runner.caps(st.machine).then((d) => {
        if (st.caps.sig !== sig || st.disposed) return;
        st.caps = { sig, state: 'ok', data: d, error: '', at: Date.now() };
        renderHead();
        renderComposer();
      }, (e) => {
        if (st.caps.sig !== sig || st.disposed) return;
        st.caps = { sig, state: 'error', data: null, error: e.message, at: Date.now() };
        renderComposer();
      });
    }

    // ---------- the page's elements ----------

    function buildDom() {
      const pane = document.getElementById('create-pane-page');
      const wrap = el('div', 'gen-page chat-page');
      wrap.dataset.plugin = id;
      wrap.hidden = !st.shown;
      const card = el('div', 'card gen-card chat-card');
      card.dataset.plugin = id;
      const head = el('div', 'card-head');
      ui.title = el('h2', '', st.spec.title || name());
      ui.bar = PageParts.machineBar(page);
      head.append(ui.title, ui.bar.el);

      const main = el('div', 'chat-main');
      main.dataset.part = 'main';
      main.append(buildList(), buildConv(), el('div', 'chat-scrim'));
      main.lastChild.addEventListener('click', () => toggleDrawer(false));
      card.append(head, ui.bar.note, main);
      wrap.appendChild(card);
      Object.assign(ui, { wrap, card, main });
      if (pane) pane.appendChild(wrap);
      renderList();
      renderHead();
      renderThread();
      renderComposer();
      ui.bar.update();
    }

    function toggleDrawer(on) {
      ui.main.classList.toggle('list-open', on === undefined ? !ui.main.classList.contains('list-open') : !!on);
    }

    // ---------- the list (§4.3.1) ----------

    function buildList() {
      const box = el('div', 'chat-list');
      box.dataset.part = 'list';
      const top = el('div', 'chat-list-top');
      const add = makeButton('+ 新对话', 'small primary chat-new', () => { newConversation(); toggleDrawer(false); });
      add.dataset.act = 'new';
      const q = el('input', 'chat-search');
      q.type = 'search';
      q.placeholder = '搜索对话…';
      q.autocomplete = 'off';
      q.dataset.part = 'search';
      q.setAttribute('aria-label', '搜索对话');
      q.addEventListener('input', () => {
        clearTimeout(st.timers.search);
        st.timers.search = setTimeout(() => { st.list.q = q.value.trim(); loadList(); }, 300);
      });
      top.append(add, q);
      ui.items = el('div', 'chat-items');
      ui.more = makeButton('加载更多', 'small ghost chat-more-btn', () => loadList({ more: true }));
      ui.more.hidden = true;
      ui.more.dataset.act = 'more';
      box.append(top, ui.items, ui.more);
      ui.listEl = box;
      ui.search = q;
      return box;
    }

    /** Reloads the list (the first pages again, or one more page); the open conversation stays marked. */
    async function loadList({ more = false } = {}) {
      if (st.disposed || !runner) return;
      const L = st.list;
      const seq = ++L.seq;
      L.loading = true;
      try {
        const offset = more ? L.items.length : 0;
        const limit = more ? LIST_PAGE : Math.max(LIST_PAGE, L.items.length);
        const r = await runner.list({ q: L.q, offset, limit });
        if (seq !== L.seq || st.disposed) return;
        L.items = more ? L.items.concat(r.items || []) : (r.items || []);
        L.total = Number(r.total) || L.items.length;
        L.loaded = true;
      } catch (e) {
        if (seq !== L.seq) return;
        L.loaded = true;
        if (!e.auth) toast(e.message, 'error');
      } finally {
        if (seq === L.seq) L.loading = false;
      }
      renderList();
    }

    function loadListSoon() {
      clearTimeout(st.timers.list);
      st.timers.list = setTimeout(() => loadList(), 150);
    }

    function renameInput(r, onDone) {
      const input = el('input', 'chat-rename');
      input.type = 'text';
      input.maxLength = 80;
      input.value = r.value;
      input.dataset.part = 'rename';
      input.addEventListener('input', () => { r.value = input.value; });
      input.addEventListener('click', (e) => e.stopPropagation());
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') { e.preventDefault(); commitRename(); } else if (e.key === 'Escape') { e.preventDefault(); cancelRename(); }
      });
      input.addEventListener('blur', () => { if (st.rename === r && !r.committing) setTimeout(() => { if (st.rename === r && !r.committing) cancelRename(); }, 120); });
      setTimeout(() => { if (input.isConnected) { input.focus(); input.select(); } }, 0);
      return input;
    }

    function startRename(where, rid, title) {
      closeMenu();
      st.rename = { where, id: rid, value: title };
      renderHead();
      renderList();
    }
    function cancelRename() {
      if (!st.rename) return;
      st.rename = null;
      renderHead();
      renderList();
    }
    async function commitRename() {
      const r = st.rename;
      if (!r || r.committing) return;
      const title = r.value.trim();
      if (!title) { toast('标题不能为空', 'error'); return; }
      r.committing = true;
      try {
        await runner.patch(r.id, { title });
        if (st.conv && st.conv.id === r.id) st.conv.title = title;
        const it = st.list.items.find((x) => x.id === r.id);
        if (it) it.title = title;
      } catch (e) {
        toast(e.message, 'error');
      }
      st.rename = null;
      renderHead();
      renderList();
      loadListSoon();
    }

    function rowMenu(it) {
      return [
        { label: '改名', act: 'rename', run: () => startRename('list', it.id, it.title) },
        { label: '导出', act: 'export', run: () => downloadExport(it.id) },
        { label: '删除', act: 'delete', danger: true, run: () => deleteConversation(it.id, it.title) },
      ];
    }

    function renderItem(it) {
      const row = el('div', `chat-item${it.id === st.convId ? ' active' : ''}`);
      row.dataset.id = it.id;
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      if (it.model) row.title = it.model;
      const main = el('div', 'chat-item-main');
      const r = st.rename;
      const t = r && r.where === 'list' && r.id === it.id ? renameInput(r) : el('div', 'chat-item-title', it.title || NEW_TITLE);
      main.append(t, el('div', 'chat-item-sub', it.preview || ' '));
      const side = el('div', 'chat-item-side');
      if (it.gen || st.streams.has(it.id)) {
        const dot = el('span', 'chat-dot');
        dot.title = '正在回答';
        side.appendChild(dot);
      }
      side.appendChild(el('span', 'chat-item-time', rowTime(it.updated)));
      const more = ibtn('⋯', '更多', 'row-menu', (e, b) => openMenu(b, rowMenu(it)));
      row.append(main, side, more);
      row.addEventListener('click', () => { if (!st.rename || st.rename.id !== it.id) openConversation(it.id); });
      row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openConversation(it.id); } });
      return row;
    }

    function renderList() {
      if (!ui.items) return;
      const L = st.list;
      const box = ui.items;
      const top = box.scrollTop;
      box.replaceChildren();
      if (!L.items.length) {
        box.appendChild(el('div', 'chat-list-empty', !L.loaded ? '加载中…' : L.q ? '没有匹配的对话' : '还没有对话'));
      }
      let group = null;
      L.items.forEach((it) => {
        const g = groupOf(it.updated);
        if (g !== group) {
          group = g;
          box.appendChild(el('div', 'chat-group', g));
        }
        box.appendChild(renderItem(it));
      });
      ui.more.hidden = L.items.length >= L.total;
      box.scrollTop = top;
    }

    // ---------- the header (§4.3.2) ----------

    function headActions() {
      const conv = st.conv;
      return [
        // F3b: 导出. F3c: 系统提示词, 参数.
        { id: 'system', label: '系统提示词', run: () => togglePanel('system') },
        { id: 'params', label: '参数', show: hasParams(), run: () => togglePanel('params') },
        { id: 'export', label: '导出', show: !!conv, run: () => downloadExport(conv.id) },
        { id: 'api', label: 'API', run: () => { activateTab('api'); history.replaceState(null, '', '#api'); } },
        { id: 'delete', label: '删除', danger: true, show: !!conv, run: () => deleteConversation(conv.id, conv.title) },
      ].filter((a) => a.show !== false);
    }

    function lastUsage(conv) {
      if (!conv) return null;
      for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
        const v = activeOf(conv.messages[i]);
        if (v && v.usage) return v;
      }
      return null;
    }

    function renderHead() {
      if (!ui.head) return;
      const h = ui.head;
      h.replaceChildren();
      const conv = st.conv;
      const listBtn = makeButton('对话', 'small ghost chat-listbtn', () => toggleDrawer());
      listBtn.dataset.act = 'list';
      const main = el('div', 'chat-head-main');
      const row = el('div', 'chat-title-row');
      const r = st.rename;
      if (r && r.where === 'head' && conv && r.id === conv.id) {
        row.appendChild(renameInput(r));
      } else {
        const t = el('span', 'chat-title', conv ? conv.title : NEW_TITLE);
        t.dataset.part = 'title';
        row.appendChild(t);
        if (conv) row.appendChild(ibtn('✎', '改名', 'rename', () => startRename('head', conv.id, conv.title)));
      }
      const sub = el('div', 'chat-sub');
      const caps = st.caps.state === 'ok' ? st.caps.data : null;
      const lu = lastUsage(conv);
      const model = (caps && caps.model) || (lu && lu.model) || '';
      if (model) {
        const m = el('span', 'chat-model', model);
        m.dataset.part = 'model';
        sub.appendChild(m);
      }
      const used = lu && lu.usage ? (Number(lu.usage.prompt_tokens) || 0) + (Number(lu.usage.completion_tokens) || 0) : 0;
      const nctx = caps && Number(caps.n_ctx) > 0 ? Number(caps.n_ctx) : 0;
      if (used > 0 && nctx > 0) {
        const c = el('span', `chat-ctx${used / nctx > 0.85 ? ' hot' : ''}`, `上下文 ${fmtK(used)} / ${fmtK(nctx)}`);
        c.title = '上一轮用掉的上下文';
        c.dataset.part = 'ctx';
        sub.appendChild(c);
      }
      main.append(row, sub);
      const acts = el('div', 'chat-head-actions');
      acts.dataset.part = 'head-actions';
      headActions().forEach((a) => {
        const b = makeButton(a.label, a.danger ? 'small danger' : 'small ghost', a.run);
        b.dataset.act = a.id;
        acts.appendChild(b);
      });
      const more = ibtn('⋯', '更多', 'head-menu', (e, b) => openMenu(b, [
        { label: '改名', act: 'rename', show: !!conv, run: () => startRename('head', conv.id, conv.title) },
        ...headActions().map((a) => ({ label: a.label, act: a.id, danger: a.danger, run: a.run })),
      ]));
      more.classList.add('chat-more');
      h.append(listBtn, main, acts, more);
      syncPanel(); // F3c: the open panel follows the conversation shown
    }

    // ---------- the thread (§4.3.3) ----------

    function buildConv() {
      const conv = el('div', 'chat-conv');
      ui.head = el('div', 'chat-head');
      ui.head.dataset.part = 'head';
      const wrap = el('div', 'chat-thread-wrap');
      ui.thread = el('div', 'chat-thread');
      ui.thread.dataset.part = 'thread';
      ui.thread.setAttribute('role', 'log');
      ui.inner = el('div', 'chat-thread-inner');
      ui.thread.appendChild(ui.inner);
      ui.latest = makeButton('↓ 最新', 'small chat-latest', () => { st.stick = true; scrollEnd(); updateLatest(); });
      ui.latest.dataset.act = 'latest';
      ui.latest.hidden = true;
      wrap.append(ui.thread, ui.latest);
      ui.thread.addEventListener('scroll', () => {
        const t = ui.thread;
        // reaching the bottom follows again; only a move upwards (not growth of the content) stops following
        if (t.scrollHeight - t.scrollTop - t.clientHeight < 48) st.stick = true;
        else if (t.scrollTop < st.lastTop) st.stick = false;
        st.lastTop = t.scrollTop;
        updateLatest();
      }, { passive: true });
      if (typeof ResizeObserver === 'function') {
        resizeObs = new ResizeObserver(() => {
          // a move upwards that its scroll event has not reported yet stops the following
          if (ui.thread.scrollTop < st.lastTop - 2) { st.stick = false; st.lastTop = ui.thread.scrollTop; updateLatest(); return; }
          if (st.stick) scrollEnd();
        });
        resizeObs.observe(ui.inner);
      }
      wrap.appendChild(buildDrawer());
      conv.append(ui.head, wrap, buildComposer());
      return conv;
    }

    function scrollEnd() { if (ui.thread) { ui.thread.scrollTop = ui.thread.scrollHeight; st.lastTop = ui.thread.scrollTop; } }
    function updateLatest() {
      if (!ui.latest) return;
      ui.latest.hidden = !(!st.stick && st.convId && st.streams.has(st.convId));
    }

    function openImages(msg, start) {
      if (typeof libOpenLightbox !== 'function') return;
      const items = (msg.images || []).map((im) => {
        const src = runner.fileUrl(im.file);
        const nm = im.name || im.file;
        return {
          src, view: runner.fileUrl(im.file, 'view'), thumb: runner.fileUrl(im.file, 'thumb'), name: nm, title: nm,
          width: im.w || undefined, height: im.h || undefined, actions: (ctx) => [ctx.link('下载', src, nm)],
        };
      });
      libOpenLightbox(items, start);
    }

    function renderUserMsg(msg) {
      const root = el('div', 'chat-msg chat-user');
      root.dataset.id = msg.id;
      root.dataset.role = 'user';
      const bubble = el('div', 'chat-bubble');
      const imgs = Array.isArray(msg.images) ? msg.images : [];
      if (imgs.length) {
        const thumbs = el('div', 'chat-thumbs');
        imgs.forEach((im, i) => {
          const t = el('div', 'chat-thumb');
          t.tabIndex = 0;
          t.setAttribute('role', 'button');
          t.setAttribute('aria-label', `查看图片 ${im.name || ''}`);
          const img = el('img');
          img.src = runner.fileUrl(im.file, 'thumb');
          img.alt = im.name || '';
          img.loading = 'lazy';
          t.appendChild(img);
          const open = () => openImages(msg, i);
          t.addEventListener('click', open);
          t.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
          thumbs.appendChild(t);
        });
        bubble.appendChild(thumbs);
      }
      if (msg.text) bubble.appendChild(el('div', 'chat-utext', msg.text));
      const acts = el('div', 'chat-user-actions'); // F3b: 复制, 编辑, 删除
      acts.dataset.slot = 'user-actions';
      acts.append(...userActions(msg, root));
      root.append(bubble, acts);
      return root;
    }

    function thinkTitle(view, v, parts, streaming) {
      const tm = timingOf(v);
      let text;
      const thinking = streaming && parts.reasoning && !parts.content.trim();
      if (thinking) {
        text = `正在思考…（${secsOf((Date.now() - (tm.t0 || Date.now())))} 秒）`;
      } else {
        let ms = typeof v.reasoning_ms === 'number' ? v.reasoning_ms : (tm.t0 && tm.t1 ? tm.t1 - tm.t0 : null);
        if (ms == null && streaming && tm.t0) ms = (tm.t1 || Date.now()) - tm.t0;
        text = ms != null ? `思考了 ${secsOf(ms)} 秒` : '思考过程';
      }
      view.thinking = !!thinking;
      view.title.textContent = text;
      let lastLine = '';
      if (thinking) {
        const lines = parts.reasoning.split('\n').map((x) => x.trim()).filter(Boolean);
        lastLine = lines.length ? lines[lines.length - 1] : '';
      }
      view.last.textContent = lastLine;
    }

    const timings = new WeakMap();
    function timingOf(v) {
      let t = timings.get(v);
      if (!t) { t = { t0: 0, t1: 0 }; timings.set(v, t); }
      return t;
    }

    function textInto(node, text) { node.textContent = text; }

    /** Draws what the active variant of `msg` holds into its view; cheap enough to run for every batch of deltas. */
    function paintAssistant(view, msg) {
      const v = activeOf(msg);
      if (!v) return;
      const streaming = v.status === 'streaming';
      const parts = splitThink(v, streaming);
      const tm = timingOf(v);
      if (streaming) {
        if (parts.reasoning && !tm.t0) tm.t0 = Date.now();
        if (parts.content.trim() && tm.t0 && !tm.t1) tm.t1 = Date.now();
      }
      view.root.dataset.status = v.status;
      view.root.classList.toggle('streaming', streaming);
      view.body.classList.toggle('streaming', streaming);
      // thinking
      view.think.hidden = !parts.reasoning;
      thinkTitle(view, v, parts, streaming);
      view.reasoning = parts.reasoning;
      if (hasMd() && parts.reasoning) {
        if (streaming || view.mdThink) {
          if (!view.mdThink) view.mdThink = Md.stream(view.tbody);
          if (parts.reasoning !== view.lastReason) { view.mdThink.update(parts.reasoning); view.lastReason = parts.reasoning; }
          if (!streaming && !view.thinkDone) { view.mdThink.done(); view.thinkDone = true; }
        } else if (view.think.open && view.lastReason !== parts.reasoning) {
          view.tbody.replaceChildren(Md.render(parts.reasoning));
          view.lastReason = parts.reasoning;
        }
      } else if (!hasMd()) {
        textInto(view.tbody, parts.reasoning);
      }
      // content
      if (!hasMd()) {
        textInto(view.body, parts.content);
      } else if (streaming || view.md) {
        if (!view.md) view.md = Md.stream(view.body);
        if (parts.content !== view.lastContent) { view.md.update(parts.content); view.lastContent = parts.content; }
        if (!streaming && !view.mdDone) { view.md.done(); view.mdDone = true; }
      } else if (parts.content !== view.lastContent) {
        view.body.replaceChildren(Md.render(parts.content));
        view.lastContent = parts.content;
      }
      // notes and footer change with the status only
      const sig = `${v.status}|${v.finish || ''}|${v.error || ''}|${v.model || ''}|${parts.content.length}|${v.reasoning_ms || ''}|${v.speed ? v.speed.predicted : ''}`;
      if (sig !== view.sig) {
        view.sig = sig;
        view.notes.replaceChildren(...renderNotes(msg, v));
        view.foot.replaceChildren();
        if (!streaming) view.foot.appendChild(renderFooter(msg, v));
      }
    }

    function renderNotes(msg, v) {
      const out = [];
      const note = (text, cls) => {
        const n = el('div', `chat-note${cls ? ` ${cls}` : ''}`);
        n.dataset.note = cls || 'info';
        n.appendChild(el('span', '', text));
        out.push(n);
        return n;
      };
      if (v.status === 'stopped') note('已停止', 'stopped');
      else if (v.status === 'interrupted') note('面板重启过，回答没有完成', 'interrupted');
      else if (v.status === 'error') {
        const n = note(`出错了：${v.error || ''}`, 'error');
        const b = makeButton('重试', 'small ghost chat-retry', () => regenerate(msg));
        b.dataset.act = 'retry';
        n.appendChild(b);
      }
      if (v.finish === 'length' && v.status === 'done') note('到了长度上限，回答被截断了', 'length');
      return out;
    }

    function factsTitle(v) {
      const lines = [];
      if (v.machine) lines.push(`机器：${String(v.machine).split('/').pop()}`);
      if (v.speed && v.speed.prompt) lines.push(`处理提示：${Math.round(v.speed.prompt)} tok/s`);
      if (v.speed && v.speed.predicted) lines.push(`生成：${Math.round(v.speed.predicted)} tok/s`);
      if (v.usage) lines.push(`词元：提示 ${v.usage.prompt_tokens} + 回答 ${v.usage.completion_tokens}`);
      if (v.finish) lines.push(`结束原因：${v.finish}`);
      if (v.started) lines.push(`时间：${new Date(v.started).toLocaleString()}`);
      if (v.started && v.ended) lines.push(`用时：${secsOf(v.ended - v.started)} 秒`);
      return lines.join('\n');
    }

    /** F3b: fill `.chat-foot-actions` (versions ‹1/3›, 复制, 重新生成); `variant` is the one shown. */
    function renderFooter(msg, variant) {
      const foot = el('div', 'chat-foot');
      foot.dataset.part = 'foot';
      const acts = el('div', 'chat-foot-actions');
      acts.dataset.slot = 'actions';
      acts.append(...footActions(msg, variant));
      const facts = el('div', 'chat-facts');
      const parts = splitThink(variant, false);
      const bits = [variant.model || ''];
      if (variant.speed && variant.speed.predicted) bits.push(`${Math.round(variant.speed.predicted)} tok/s`);
      if (parts.content) bits.push(`${parts.content.length} 字`);
      facts.textContent = bits.filter(Boolean).join(' · ');
      const t = factsTitle(variant);
      if (t) facts.title = t;
      foot.append(acts, facts);
      return foot;
    }

    function renderAssistantMsg(msg) {
      const root = el('div', 'chat-msg chat-asst');
      root.dataset.id = msg.id;
      root.dataset.role = 'assistant';
      const think = el('details', 'chat-think');
      const sum = el('summary');
      const title = el('span', 'chat-think-title');
      const last = el('span', 'chat-think-last');
      sum.append(title, last);
      const tbody = el('div', 'chat-think-body chat-md');
      think.append(sum, tbody);
      const body = el('div', 'chat-body chat-md');
      const notes = el('div', 'chat-notes');
      const foot = el('div', 'chat-foot-wrap');
      root.append(think, body, notes, foot);
      const view = { id: msg.id, root, think, title, last, tbody, body, notes, foot, md: null, mdThink: null, sig: '', lastContent: null, lastReason: null, thinking: false };
      think.addEventListener('toggle', () => {
        if (!think.open || view.mdThink || !hasMd()) return;
        const cur = ui.msgOf(view.id);
        if (cur) paintAssistant(view, cur);
      });
      ui.views.set(msg.id, view);
      paintAssistant(view, msg);
      return root;
    }
    ui.msgOf = (mid) => (st.conv ? st.conv.messages.find((m) => m.id === mid) || null : null);

    function renderEmpty() {
      const box = el('div', 'chat-empty');
      box.dataset.part = 'empty';
      box.appendChild(el('div', 'chat-empty-title', '开始一个新对话'));
      const chips = el('div', 'chat-chips'); // F3c: the presets
      chips.dataset.slot = 'chips';
      fillChips(chips);
      ensurePresets(false);
      box.appendChild(chips);
      return box;
    }

    function renderThread() {
      if (!ui.inner) return;
      ui.views.clear();
      const conv = st.conv;
      const nodes = [];
      if (!conv || !conv.messages.length) nodes.push(renderEmpty());
      else {
        conv.messages.forEach((m) => {
          if (m.role === 'user') nodes.push(renderUserMsg(m));
          else if (m.role === 'assistant' && activeOf(m)) nodes.push(renderAssistantMsg(m));
        });
      }
      ui.inner.replaceChildren(...nodes);
      updateLatest();
    }

    function schedulePaint(s) {
      st.paint.add(s);
      if (st.timers.paint) return;
      const run = () => {
        clearTimeout(st.timers.paintFallback);
        st.timers.paint = 0;
        const all = Array.from(st.paint);
        st.paint.clear();
        all.forEach((x) => { if (st.conv === x.conv) { const view = ui.views.get(x.msg.id); if (view) paintAssistant(view, x.msg); } });
      };
      st.timers.paint = requestAnimationFrame(run);
      st.timers.paintFallback = setTimeout(() => { cancelAnimationFrame(st.timers.paint); run(); }, 100);
    }

    function tickThinking() {
      ui.views.forEach((view) => {
        if (!view.thinking) return;
        const msg = ui.msgOf(view.id);
        const v = activeOf(msg);
        if (v) thinkTitle(view, v, splitThink(v, true), v.status === 'streaming');
      });
    }

    // ---------- the composer (§4.3.4) ----------

    const draftKey = (cid) => `cg-chat:draft:${cid || 'new'}`;

    function touchDrafts(key, on) {
      let idx = [];
      try { idx = JSON.parse(ls.get('cg-chat:drafts') || '[]'); } catch (_) { idx = []; }
      if (!Array.isArray(idx)) idx = [];
      idx = idx.filter((k) => k !== key);
      if (on) idx.push(key);
      while (idx.length > DRAFT_MAX) ls.del(idx.shift());
      ls.set('cg-chat:drafts', JSON.stringify(idx));
    }

    function saveDraft(cid) {
      if (!ui.box) return;
      const key = draftKey(cid === undefined ? st.convId : cid);
      const t = ui.box.value;
      if (t) { ls.set(key, t); touchDrafts(key, true); } else if (ls.get(key) !== null) { ls.del(key); touchDrafts(key, false); }
    }
    function flushDraft() {
      clearTimeout(st.timers.draft);
      st.timers.draft = 0;
      saveDraft();
      flushSettings(); // F3c: a system prompt or parameters not saved yet
    }
    function loadDraft() {
      if (!ui.box) return;
      ui.box.value = ls.get(draftKey(st.convId)) || '';
      autogrow();
    }
    function clearDraft(cid) {
      const key = draftKey(cid);
      ls.del(key);
      touchDrafts(key, false);
    }

    function autogrow() {
      const b = ui.box;
      if (!b) return;
      b.style.height = 'auto';
      b.style.height = `${Math.min(b.scrollHeight + 2, Math.round(window.innerHeight * 0.4))}px`;
    }

    function buildComposer() {
      const box = el('div', 'chat-composer');
      box.dataset.part = 'composer';
      ui.attach = el('div', 'chat-attach'); // F3c: the pictures to send
      ui.attach.dataset.slot = 'attach';
      ui.attach.hidden = true;
      ui.box = el('textarea', 'chat-box');
      ui.box.rows = 1;
      ui.box.autocomplete = 'off';
      ui.box.spellcheck = false;
      ui.box.dataset.part = 'box';
      ui.box.setAttribute('aria-label', '消息');
      ui.box.addEventListener('input', () => {
        autogrow();
        updateSendState();
        clearTimeout(st.timers.draft);
        st.timers.draft = setTimeout(() => flushDraft(), 400);
      });
      ui.box.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        const mod = e.ctrlKey || e.metaKey;
        if (e.shiftKey || (coarse() && !mod)) return; // a new line
        e.preventDefault();
        if (st.convId && st.streams.has(st.convId)) return;
        if (canSendNow().ok) doSend();
      });
      const tools = el('div', 'chat-tools');
      const left = el('div', 'chat-tools-left'); // F3c: 图片, 从素材库选
      left.dataset.slot = 'tools';
      ui.composer = box;
      buildPicTools(left);
      ui.thinking = el('div', 'chat-thinking');
      ui.thinking.dataset.part = 'thinking';
      ui.send = makeButton('发送', 'primary chat-send', () => {
        if (st.convId && st.streams.has(st.convId)) stopCurrent(); else doSend();
      });
      ui.send.dataset.act = 'send';
      tools.append(left, ui.thinking, ui.send);
      ui.hint = el('div', 'chat-hint');
      ui.hint.dataset.part = 'hint';
      box.append(ui.attach, ui.box, tools, ui.hint);
      ui.composer = box;
      return box;
    }

    const curThinking = () => (st.conv ? st.conv.thinking : st.newThinking);

    function setThinking(value) {
      st.newThinking = value;
      if (!st.conv) return;
      const c = st.conv;
      c.thinking = value;
      runner.patch(c.id, { thinking: value }).catch((e) => toast(e.message, 'error'));
    }

    function renderThinking() {
      const box = ui.thinking;
      box.replaceChildren();
      const c = st.caps.state === 'ok' ? st.caps.data : null;
      if (!c || c.thinking === 'none') return;
      const cur = curThinking();
      if (c.thinking === 'levels' && Array.isArray(c.levels) && c.levels.length) {
        const levels = c.levels.map(String);
        let val;
        if (typeof cur === 'string' && levels.includes(cur)) val = cur;
        else if (cur === false) val = levels.includes('none') ? 'none' : levels[0];
        else val = levels.includes('default') ? 'default' : levels[levels.length - 1];
        const lab = el('label', 'chat-level');
        lab.append('思考');
        const sel = el('select');
        sel.dataset.part = 'level';
        levels.forEach((l) => {
          const o = el('option', '', LEVEL_NAMES[l] || l);
          o.value = l;
          sel.appendChild(o);
        });
        sel.value = val;
        sel.addEventListener('change', () => setThinking(sel.value));
        lab.appendChild(sel);
        box.appendChild(lab);
      } else {
        const lab = el('label', 'chat-switch');
        const on = cur !== false && cur !== 'none';
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = on;
        cb.dataset.part = 'switch';
        cb.addEventListener('change', () => setThinking(cb.checked));
        lab.append(cb, el('span', '', '思考'));
        box.appendChild(lab);
      }
    }

    /** The hint line under the composer (§4.3.7): why nothing can be sent, or what is still being read. */
    function hintText() {
      const ms = page.machines();
      if (!ms) return '';
      const cur = ms.find((m) => m.key === st.machine);
      const i = cur && cur.instance;
      const n = name();
      if (!i || i.phase === 'failed' || (i.phase === 'ready' && !i.connected)) return `「${n}」没有运行：以前的对话照样能看，发不了新消息。`;
      if (i.phase === 'deploying') return `「${n}」正在部署：${i.step || ''}${i.progress != null ? `（${Number(i.progress).toFixed(0)}%）` : ''}`;
      if (st.caps.state === 'loading') return '正在读取模型信息…';
      if (st.caps.state === 'error') return `读不到模型信息：${st.caps.error}`;
      return '';
    }

    function canSendNow() {
      if (!page.ready()) return { ok: false, why: 'not ready' };
      if (st.sending) return { ok: false, why: 'sending' };
      if (st.convId && st.streams.has(st.convId)) return { ok: false, why: 'streaming' };
      if (st.attach.some((a) => a.uploading)) return { ok: false, why: 'uploading' };
      if (st.attach.length && noVision()) return { ok: false, why: 'no vision' };
      if (!ui.box.value.trim() && !st.attach.length) return { ok: false, why: 'empty' };
      return { ok: true };
    }

    function updateSendState() {
      if (!ui.send) return;
      const streaming = !!(st.convId && st.streams.has(st.convId));
      ui.send.textContent = streaming ? '停止' : '发送';
      ui.send.classList.toggle('danger', streaming);
      ui.send.classList.toggle('primary', !streaming);
      ui.send.dataset.mode = streaming ? 'stop' : 'send';
      ui.send.disabled = streaming ? false : !canSendNow().ok;
    }

    function renderComposer() {
      if (!ui.box) return;
      const ready = page.ready();
      ui.box.disabled = !ready;
      ui.composer.classList.toggle('off', !ready);
      const ph = (st.spec.chat && st.spec.chat.placeholder) || '输入消息：Enter 发送，Shift+Enter 换行';
      ui.box.placeholder = coarse() ? '输入消息，点「发送」发出' : ph;
      renderThinking();
      renderAttach();
      const hint = hintText();
      ui.hint.textContent = hint;
      ui.hint.hidden = !hint;
      updateSendState();
    }

    // ---------- pictures of the composer (§4.3.4, F3c) ----------

    const NO_VISION = '这个模型不能看图';
    const PIC_TYPE = /^image\/(png|jpeg|webp|gif)$/;
    const PIC_NAME = /\.(png|jpe?g|webp|gif)$/i;
    const PIC_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
    let picSeq = 0;
    const isPicFile = (f) => PIC_TYPE.test(f.type) || (!f.type && PIC_NAME.test(f.name || ''));
    const chatCfg = () => (isObj(st.spec.chat) ? st.spec.chat : {});
    const maxPics = () => Math.min(16, Math.max(1, Number(chatCfg().max_images) || 8));
    const maxPicMb = () => Math.min(50, Math.max(1, Number(chatCfg().max_image_mb) || 20));
    /** Unknown (`vision` null or no caps yet) counts as yes. */
    const noVision = () => st.caps.state === 'ok' && !!st.caps.data && st.caps.data.vision === false;
    const freePic = (a) => { if (a.url) { URL.revokeObjectURL(a.url); a.url = ''; } };

    function buildPicTools(left) {
      ui.file = el('input');
      ui.file.type = 'file';
      ui.file.multiple = true;
      ui.file.accept = 'image/png,image/jpeg,image/webp,image/gif';
      ui.file.style.display = 'none';
      ui.file.dataset.part = 'file';
      ui.file.addEventListener('change', () => { addFiles(Array.from(ui.file.files || [])); ui.file.value = ''; });
      ui.picBtn = makeButton('图片', 'small ghost', () => ui.file.click());
      ui.picBtn.dataset.act = 'pic-add';
      ui.libBtn = makeButton('从素材库选', 'small ghost', () => pickFromLibrary());
      ui.libBtn.dataset.act = 'pic-lib';
      left.append(ui.picBtn, ui.libBtn, ui.file);
      // paste (Ctrl+V of a picture) and drop on the composer or the thread
      ui.composer.addEventListener('paste', (e) => {
        const files = Array.from((e.clipboardData && e.clipboardData.files) || []).filter(isPicFile);
        if (!files.length) return;
        e.preventDefault();
        addFiles(files, { pasted: true });
      });
      const hasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
      [ui.composer, ui.thread].forEach((zone) => {
        zone.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); ui.composer.classList.add('drop'); } });
        zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) ui.composer.classList.remove('drop'); });
        zone.addEventListener('drop', (e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          ui.composer.classList.remove('drop');
          addFiles(Array.from(e.dataTransfer.files || []));
        });
      });
    }

    /** Local files: checked, shown at once, uploaded to the 素材库 in the background. */
    function addFiles(files, opt) {
      const all = Array.from(files || []);
      if (!all.length) return;
      if (noVision()) { toast(NO_VISION, 'error'); return; }
      const pics = all.filter(isPicFile);
      if (!pics.length) { toast('只能发 PNG、JPG、WebP、GIF 图片', 'error'); return; }
      const limit = maxPicMb() * 1024 * 1024;
      let added = 0;
      for (const f of pics) {
        if (st.attach.length >= maxPics()) { toast(`一条消息最多 ${maxPics()} 张图片`, 'error'); break; }
        if (f.size > limit) { toast(`「${f.name}」超过 ${maxPicMb()} MB，没有加进来`, 'error'); continue; }
        let nm = f.name || 'image.png';
        if (opt && opt.pasted && /^image\.\w+$/i.test(nm)) nm = `pasted-${Date.now()}-${picSeq + 1}.${PIC_EXT[f.type] || 'png'}`;
        picSeq += 1;
        const a = { id: picSeq, name: nm, lib: '', mtime: 0, file: f, url: URL.createObjectURL(f), uploading: true };
        st.attach.push(a);
        added += 1;
        uploadPic(a);
      }
      if (added) { renderAttach(); updateSendState(); }
    }

    async function uploadPic(a) {
      try {
        const f = a.file;
        const r = await apiRaw('POST', `/api/library/upload?name=${encodeURIComponent(a.name)}`, {
          body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' },
        });
        if (st.disposed) return;
        if (!r.ok) throw new Error((r.data && r.data.error) || `HTTP ${r.status}`);
        const lib = r.data || {};
        if (!st.attach.includes(a)) return; // taken out meanwhile
        a.lib = lib.path || `uploads/${lib.name || a.name}`;
        a.mtime = lib.mtime || 0;
        a.uploading = false;
        a.file = null;
      } catch (e) {
        const i = st.attach.indexOf(a);
        if (i >= 0) { st.attach.splice(i, 1); freePic(a); }
        if (!e.auth) toast(`「${a.name}」没传上：${e.message}`, 'error');
      }
      renderAttach();
      updateSendState();
    }

    /** Pictures of the 素材库 (the picker, or 拿去对话): referred to by their path. */
    function addLibrary(items) {
      if (noVision()) { toast(NO_VISION, 'error'); return 0; }
      let added = 0;
      (items || []).forEach((it) => {
        if (!it || typeof it.path !== 'string' || st.attach.some((x) => x.lib === it.path)) return;
        if (st.attach.length >= maxPics()) return;
        picSeq += 1;
        st.attach.push({ id: picSeq, name: it.name || it.path.split('/').pop(), lib: it.path, mtime: it.mtime || 0, file: null, url: '', uploading: false });
        added += 1;
      });
      if (added < (items || []).length && st.attach.length >= maxPics()) toast(`一条消息最多 ${maxPics()} 张图片`, 'error');
      renderAttach();
      updateSendState();
      return added;
    }

    function pickFromLibrary() {
      if (noVision()) { toast(NO_VISION, 'error'); return; }
      const room = maxPics() - st.attach.length;
      if (room <= 0) { toast(`一条消息最多 ${maxPics()} 张图片`, 'error'); return; }
      PageParts.libraryPicker({ kind: 'image', room, sections: ['uploads', 'generated'], onPick: addLibrary });
    }

    function removePic(a) {
      const i = st.attach.indexOf(a);
      if (i < 0) return;
      st.attach.splice(i, 1);
      freePic(a);
      renderAttach();
      updateSendState();
    }

    function renderAttach() {
      const box = ui.attach;
      if (!box) return;
      box.replaceChildren();
      st.attach.forEach((a) => {
        const t = el('div', `chat-pic${a.uploading ? ' busy' : ''}`);
        t.dataset.name = a.name;
        if (a.lib) t.dataset.lib = a.lib;
        const img = el('img');
        img.src = a.url || libThumb(a.lib, a.mtime);
        img.alt = a.name;
        img.title = a.name;
        t.appendChild(img);
        if (a.uploading) {
          const sp = el('span', 'chat-spin');
          sp.title = '正在上传…';
          t.appendChild(sp);
        }
        const x = el('button', 'chat-pic-x', '×');
        x.type = 'button';
        x.title = '去掉这张图片';
        x.setAttribute('aria-label', `去掉图片 ${a.name}`);
        x.dataset.act = 'pic-remove';
        x.addEventListener('click', () => removePic(a));
        t.appendChild(x);
        box.appendChild(t);
      });
      if (st.attach.length && noVision()) box.appendChild(el('div', 'chat-attach-note', `${NO_VISION}：去掉图片再发`));
      box.hidden = !st.attach.length;
      const off = noVision();
      [ui.picBtn, ui.libBtn].forEach((b) => {
        if (!b) return;
        b.disabled = off;
        b.title = off ? NO_VISION : '';
      });
    }

    /** The library's 「拿去对话」: a picture of the 素材库 (or another page) into the composer. */
    async function takePicture(item) {
      activateTab(`create/${id}`);
      history.replaceState(null, '', `#create/${id}`);
      if (noVision()) { toast(NO_VISION, 'error'); return; }
      if (item && typeof item.path === 'string' && item.path) {
        if (!addLibrary([item])) { if (st.attach.some((x) => x.lib === item.path)) toast('这张图已经在输入框里了'); }
      } else if (item && item.src) {
        const res = await fetch(item.src, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`读取图片失败（HTTP ${res.status}）`);
        const blob = await res.blob();
        const type = PIC_TYPE.test(blob.type) ? blob.type : 'image/png';
        addFiles([new File([blob], item.name || 'image.png', { type })], { pasted: true });
      }
      if (ui.box && !ui.box.disabled) ui.box.focus();
    }

    // ---------- the system prompt, presets and parameters (§4.3.5, §4.3.6, F3c) ----------

    const sysOf = () => (st.conv ? st.conv.system || '' : st.newSystem);
    const hasParams = () => PageGen.modeInputs(st.spec, 'chat').length > 0;

    /** A change of the conversation's `system` or `params` is saved 800 ms after the last edit. */
    function queueSave(kind, cid, value) {
      st.pend[kind] = { cid, value };
      clearTimeout(st.timers[`p_${kind}`]);
      st.timers[`p_${kind}`] = setTimeout(() => flushOne(kind), 800);
    }
    function flushOne(kind) {
      clearTimeout(st.timers[`p_${kind}`]);
      const q = st.pend[kind];
      if (!q) return;
      delete st.pend[kind];
      runner.patch(q.cid, { [kind]: q.value }).catch((e) => { if (!e.auth && e.status !== 404) toast(e.message, 'error'); });
    }
    function flushSettings() { flushOne('system'); flushOne('params'); }

    function setSystem(v) {
      if (st.conv) { st.conv.system = v; queueSave('system', st.conv.id, v); } else st.newSystem = v;
      markPresets();
    }

    function ensurePresets(force) {
      const P = st.presets;
      if (P.loading || (P.loaded && !force) || !runner) return;
      P.loading = true;
      runner.presets.list().then((items) => { P.items = Array.isArray(items) ? items : []; }, (e) => { if (!e.auth) toast(e.message, 'error'); })
        .then(() => { P.loading = false; P.loaded = true; if (!st.disposed) refreshPresets(); });
    }

    function fillChips(box) {
      box.replaceChildren();
      st.presets.items.forEach((pr) => {
        const b = el('button', 'chat-plain chat-chip', pr.name);
        b.type = 'button';
        b.title = pr.system;
        b.dataset.id = pr.id;
        b.dataset.act = 'chip';
        b.addEventListener('click', () => applyPreset(pr));
        box.appendChild(b);
      });
      markPresets();
    }

    function markPresets() {
      const cur = sysOf();
      const on = (b) => {
        const pr = st.presets.items.find((x) => x.id === b.dataset.id);
        b.classList.toggle('on', !!pr && pr.system === cur && cur !== '');
      };
      if (ui.inner) ui.inner.querySelectorAll('.chat-chip').forEach(on);
      if (ui.presetBox) ui.presetBox.querySelectorAll('.chat-preset-use').forEach(on);
    }

    function refreshPresets() {
      if (ui.inner) ui.inner.querySelectorAll('.chat-chips').forEach(fillChips);
      renderPresetList();
    }

    function applyPreset(pr) {
      setSystem(pr.system);
      if (ui.sysBox) ui.sysBox.value = pr.system;
      toast(`已用预设「${pr.name}」`);
    }

    function presetFail(e) { if (!e.auth) toast(e.message, 'error'); }

    async function savePreset() {
      const sys = sysOf();
      if (!sys.trim()) { toast('先写一段系统提示词', 'error'); return; }
      const nm = await memPrompt('存为预设', { placeholder: '预设的名字', maxLength: 40, okText: '保存' });
      if (!nm) return;
      try {
        const it = await runner.presets.add(nm, sys);
        st.presets.items.push(it);
        refreshPresets();
        toast(`已存为预设「${nm}」`);
      } catch (e) { presetFail(e); }
    }
    async function renamePreset(pr) {
      const nm = await memPrompt('改名', { value: pr.name, maxLength: 40, okText: '保存' });
      if (!nm || nm === pr.name) return;
      try { Object.assign(pr, await runner.presets.patch(pr.id, { name: nm })); refreshPresets(); } catch (e) { presetFail(e); }
    }
    async function overwritePreset(pr) {
      const sys = sysOf();
      if (!sys.trim()) { toast('先写一段系统提示词', 'error'); return; }
      try {
        Object.assign(pr, await runner.presets.patch(pr.id, { system: sys }));
        refreshPresets();
        toast(`已用现在的内容覆盖「${pr.name}」`);
      } catch (e) { presetFail(e); }
    }
    async function deletePreset(pr) {
      if (!(await memConfirm(`删除预设「${pr.name}」？`, { okText: '删除' }))) return;
      try {
        await runner.presets.remove(pr.id);
        st.presets.items = st.presets.items.filter((x) => x.id !== pr.id);
        refreshPresets();
      } catch (e) { presetFail(e); }
    }

    function renderPresetList() {
      const box = ui.presetBox;
      if (!box) return;
      box.replaceChildren();
      const items = st.presets.items;
      if (!items.length) {
        box.appendChild(el('div', 'chat-preset-empty muted small', st.presets.loaded ? '还没有预设：写好系统提示词，点「存为预设」。' : '加载中…'));
        return;
      }
      items.forEach((pr) => {
        const row = el('div', 'chat-preset');
        row.dataset.id = pr.id;
        const use = el('button', 'chat-plain chat-preset-use', pr.name);
        use.type = 'button';
        use.title = pr.system;
        use.dataset.id = pr.id;
        use.dataset.act = 'preset-apply';
        use.addEventListener('click', () => applyPreset(pr));
        const more = ibtn('⋯', '更多', 'preset-menu', (e, b) => openMenu(b, [
          { label: '改名', act: 'preset-rename', run: () => renamePreset(pr) },
          { label: '用现在的内容覆盖', act: 'preset-overwrite', run: () => overwritePreset(pr) },
          { label: '删除', act: 'preset-delete', danger: true, run: () => deletePreset(pr) },
        ]));
        row.append(use, more);
        box.appendChild(row);
      });
      markPresets();
    }

    // the parameters: the page's inputs (PageParts.form), kept in the conversation's `params`
    function storeParams(v) {
      if (st.conv) { st.conv.params = v; queueSave('params', st.conv.id, v); } else st.newParams = v;
    }
    function paramsChanged() {
      if (!ui.pform) return;
      const cur = st.conv ? st.conv.params : st.newParams;
      storeParams({ ...(isObj(cur) ? cur : {}), ...ui.pform.read() });
    }
    function resetParams() {
      const cur = values();
      const fresh = PageGen.loadForm(st.spec, 'chat', {}, page);
      ((st.spec.reset && st.spec.reset.keep) || []).forEach((k) => { if (cur[k] !== undefined) fresh[k] = cur[k]; });
      storeParams(fresh);
      if (ui.pform) ui.pform.write(fresh);
      toast('参数已恢复默认');
    }

    // the panel over the thread that holds one of them (ui.drawer)
    function buildDrawer() {
      const d = el('div', 'chat-drawer');
      d.hidden = true;
      d.dataset.part = 'drawer';
      d.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing) { e.stopPropagation(); closePanel(); } });
      ui.drawer = d;
      return d;
    }
    function closePanel() {
      st.drawer = '';
      flushSettings();
      syncPanel();
    }
    function togglePanel(kind) {
      closeMenu();
      if (st.drawer === kind) { closePanel(); return; }
      st.drawer = kind;
      ui.panelKey = '';
      if (kind === 'system') ensurePresets(true);
      syncPanel();
    }

    /** Draws the open panel for the conversation shown; the same panel is only refreshed, so typing is not disturbed. */
    function syncPanel() {
      const d = ui.drawer;
      if (!d) return;
      if (st.drawer === 'params' && !hasParams()) st.drawer = '';
      if (!st.drawer) {
        if (!d.hidden) { d.hidden = true; d.replaceChildren(); }
        ui.panelKey = '';
        ui.pform = null;
        ui.sysBox = null;
        ui.presetBox = null;
        return;
      }
      const key = `${st.drawer}|${st.convId}`;
      if (ui.panelKey === key && !d.hidden) {
        if (ui.sysBox && document.activeElement !== ui.sysBox && ui.sysBox.value !== sysOf()) ui.sysBox.value = sysOf();
        return;
      }
      ui.panelKey = key;
      ui.pform = null;
      ui.sysBox = null;
      ui.presetBox = null;
      d.hidden = false;
      d.replaceChildren();
      const head = el('div', 'chat-drawer-head');
      head.append(el('span', 'chat-drawer-title', st.drawer === 'system' ? '系统提示词' : '参数'), ibtn('×', '关闭', 'panel-close', () => closePanel()));
      const body = el('div', 'chat-drawer-body');
      body.dataset.part = st.drawer;
      if (st.drawer === 'system') buildSystemPanel(body); else buildParamsPanel(body);
      d.append(head, body);
    }

    function buildSystemPanel(body) {
      body.appendChild(el('p', 'chat-drawer-note muted small', '系统提示词只对这个对话有效；改了以后，下一条消息就用新的。'));
      const ta = el('textarea', 'chat-sys');
      ta.rows = 8;
      ta.maxLength = 20000;
      ta.spellcheck = false;
      ta.dataset.part = 'system-box';
      ta.placeholder = '给模型的背景和要求，比如：你是一个耐心的助手。';
      ta.setAttribute('aria-label', '系统提示词');
      ta.value = sysOf();
      ta.addEventListener('input', () => setSystem(ta.value));
      const save = makeButton('存为预设', 'small', () => savePreset());
      save.dataset.act = 'preset-save';
      const row = el('div', 'chat-drawer-row');
      row.appendChild(save);
      ui.presetBox = el('div', 'chat-presets');
      ui.presetBox.dataset.part = 'presets';
      ui.sysBox = ta;
      body.append(ta, row, el('div', 'chat-drawer-sub', '预设'), ui.presetBox);
      renderPresetList();
    }

    function buildParamsPanel(body) {
      body.appendChild(el('p', 'chat-drawer-note muted small', '参数跟着这个对话保存；改了以后，下一条消息就用新的。'));
      const f = PageParts.form(page, 'chat');
      const vals = values();
      ui.pform = f;
      ui.pformKey = st.convId;
      f.write(vals);
      if (f.advanced) f.advanced.el.open = true;
      body.appendChild(f.el);
    }

    // ---------- opening, creating, deleting conversations ----------

    function newConversation() {
      flushDraft();
      st.openSeq += 1;
      st.conv = null;
      st.convId = '';
      st.rename = null;
      st.newSystem = '';
      st.newParams = null;
      ui.panelKey = '';
      remember('');
      renderHead();
      renderThread();
      loadDraft();
      renderComposer();
      renderList();
      st.stick = true;
      if (ui.box && !ui.box.disabled) ui.box.focus();
    }

    async function openConversation(cid, { force = false } = {}) {
      closeMenu();
      toggleDrawer(false);
      if (!force && st.convId === cid && st.conv) return;
      const seq = ++st.openSeq;
      const live = st.streams.get(cid);
      let conv = live ? live.conv : null;
      if (!conv) {
        try {
          conv = await runner.load(cid);
        } catch (e) {
          if (seq !== st.openSeq) return;
          if (e.status === 404) {
            if (st.convId === cid) newConversation();
            else { remember(''); }
            loadList();
          } else if (!e.auth) toast(e.message, 'error');
          return;
        }
        if (seq !== st.openSeq || st.disposed) return;
      }
      flushDraft();
      st.conv = conv;
      st.convId = cid;
      st.rename = null;
      st.newThinking = conv.thinking === undefined ? st.newThinking : conv.thinking;
      remember(cid);
      st.stick = true;
      renderHead();
      renderThread();
      loadDraft();
      renderComposer();
      renderList();
      scrollEnd();
      if (!live) attachRunning(conv);
    }

    async function deleteConversation(cid, title) {
      closeMenu();
      if (!(await memConfirm(`删除对话「${title}」？删除后无法恢复。`))) return;
      try {
        await runner.remove(cid);
      } catch (e) {
        if (e.status !== 404) { toast(e.message, 'error'); return; }
      }
      st.streams.delete(cid);
      clearDraft(cid);
      if (st.convId === cid) newConversation();
      toast('已删除');
      loadList();
    }

    /** The conversation changed on the panel (another tab, a finished answer): the shown one is read again. */
    async function reloadOpen(force) {
      const cid = st.convId;
      if (!cid || st.sending || st.streams.has(cid)) return;
      let fresh;
      try { fresh = await runner.load(cid); } catch (e) {
        if (e.status === 404 && st.convId === cid) { toast('这个对话已被删除'); newConversation(); }
        return;
      }
      if (st.convId !== cid || st.sending || st.streams.has(cid) || st.disposed) return;
      const sig = (c) => `${c.messages.length}|${c.messages.map((m) => (m.role === 'user' ? `${m.id}:${(m.text || '').length}` : `${m.id}:${(m.variants || []).length}:${m.active}:${(activeOf(m) || {}).status}:${((activeOf(m) || {}).content || '').length}`)).join(',')}`;
      const changed = force || sig(fresh) !== sig(st.conv);
      const was = st.conv;
      st.conv = fresh;
      if (was && was.thinking !== fresh.thinking) renderComposer();
      renderHead();
      if (changed) {
        const keep = st.stick;
        const top = ui.thread.scrollTop;
        renderThread();
        if (keep) scrollEnd(); else ui.thread.scrollTop = top;
      }
      attachRunning(fresh);
    }

    // ---------- answers: send, follow, stop ----------

    /** A `start` event into the conversation: the user's message and the answer (a regenerate has no user message). */
    function applyStart(conv, d) {
      const ms = conv.messages;
      if (d.user) {
        const i = ms.findIndex((m) => m.id === d.user.id);
        if (i >= 0) { ms.length = i + 1; ms[i] = d.user; } else ms.push(d.user);
      }
      const j = ms.findIndex((m) => m.id === d.message.id);
      if (j >= 0) { ms.length = j + 1; ms[j] = d.message; } else ms.push(d.message);
      const sm = d.conversation;
      if (isObj(sm)) {
        if (sm.title) conv.title = sm.title;
        if (sm.updated) conv.updated = sm.updated;
      }
      return ms.find((m) => m.id === d.message.id);
    }

    function newConvFrom(sm, thinking) {
      return {
        v: 1, id: sm.id, title: sm.title || NEW_TITLE, created: sm.created, updated: sm.updated, plugin: sm.plugin || id,
        system: '', params: {}, thinking, messages: [],
      };
    }

    const variantOf = (s) => (s.msg.variants || [])[s.vi] || activeOf(s.msg);

    function replaceMsg(s, msg) {
      const i = s.conv.messages.findIndex((m) => m.id === msg.id);
      if (i >= 0) s.conv.messages[i] = msg;
      s.msg = msg;
    }

    /** The answer ended (done, error, stop, gone): its final message in, the page redrawn. */
    function endStream(s, msg) {
      if (s.ended) return;
      s.ended = true;
      if (msg && isObj(msg) && Array.isArray(msg.variants)) replaceMsg(s, msg);
      if (st.streams.get(s.conv.id) === s) st.streams.delete(s.conv.id);
      if (st.conv === s.conv) {
        const view = ui.views.get(s.msg.id);
        if (view) paintAssistant(view, s.msg);
        renderHead();
        renderComposer();
        updateLatest();
      }
      loadListSoon();
    }

    function failStream(s, text) {
      const v = variantOf(s);
      if (v && v.status === 'streaming') { v.status = 'error'; v.error = text; v.gen = null; }
      endStream(s, null);
    }

    function makeHandlers(ctx) {
      const touch = (s) => { if (st.conv === s.conv) schedulePaint(s); };
      return {
        start(d) {
          if (!isObj(d.conversation) || !isObj(d.message)) return;
          let conv = ctx.conv;
          if (!conv) {
            conv = newConvFrom(d.conversation, ctx.thinking);
            ctx.shownNew = st.conv === null && st.convId === '' && !ctx.left();
          }
          const msg = applyStart(conv, d);
          const s = { conv, msg, vi: Number(d.variant) || 0, gen: d.gen, ended: false };
          ctx.s = s;
          st.streams.set(conv.id, s);
          st.sending = false;
          if (ctx.shownNew) {
            st.conv = conv;
            st.convId = conv.id;
            remember(conv.id);
          }
          if (ctx.onStart) ctx.onStart(d, s);
          if (st.conv === conv) {
            renderHead();
            renderThread();
            renderComposer();
            st.stick = true;
            scrollEnd();
          }
          loadListSoon();
        },
        sync(d) {
          const s = ctx.s;
          if (!s || s.ended) return;
          const v = variantOf(s);
          if (!v) return;
          v.content = String(d.content || '');
          v.reasoning = String(d.reasoning || '');
          touch(s);
        },
        delta(d) {
          const s = ctx.s;
          if (!s || s.ended) return;
          const v = variantOf(s);
          if (!v) return;
          if (typeof d.c === 'string') v.content = (v.content || '') + d.c;
          if (typeof d.r === 'string') v.reasoning = (v.reasoning || '') + d.r;
          touch(s);
        },
        done(d) {
          const s = ctx.s;
          if (s) endStream(s, d.message);
        },
        error(d) {
          const s = ctx.s;
          if (!s) return;
          if (d.gone === true) {
            endStream(s, null);
            if (st.conv === s.conv) reloadOpen(true);
            return;
          }
          if (isObj(d.message) && Array.isArray(d.message.variants)) { endStream(s, d.message); return; }
          failStream(s, d.error || '出错了');
        },
      };
    }

    /** A conversation whose answer is still running on the panel (reload, another tab): follow it. */
    function attachRunning(conv) {
      if (st.streams.has(conv.id) || st.sending) return;
      let msg = null;
      for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
        const m = conv.messages[i];
        const v = m.role === 'assistant' ? activeOf(m) : null;
        if (v && v.status === 'streaming' && v.gen) { msg = m; break; }
      }
      if (!msg) return;
      const s = { conv, msg, vi: msg.active, gen: activeOf(msg).gen, ended: false };
      st.streams.set(conv.id, s);
      if (st.conv === conv) { renderComposer(); renderList(); }
      runner.follow(s.gen, makeHandlers({ conv, s })).catch((e) => { if (!st.disposed) failStream(s, e.message); });
    }

    async function doSend() {
      if (!canSendNow().ok) return;
      const text = ui.box.value;
      const conv = st.conv;
      st.sending = true;
      updateSendState();
      let opts;
      try {
        opts = await runner.options({ mode: page.mode(), values: values() }, optionsCtx());
      } catch (e) {
        st.sending = false;
        updateSendState();
        toast(e.message, 'error');
        return;
      }
      const thinking = curThinking();
      const pics = st.attach.filter((a) => a.lib);
      const body = {
        conversation: conv ? conv.id : null, text, images: pics.map((a) => ({ lib: a.lib })), plugin: id, machine: st.machine, options: opts.options, thinking,
        ...sendExtras(),
      };
      const from = st.openSeq;
      const ctx = {
        conv, thinking, left: () => st.openSeq !== from,
        onStart(d, s) {
          // the panel took the message: the box is free again
          if (ui.box.value === text) { ui.box.value = ''; autogrow(); }
          if (pics.length) {
            st.attach = st.attach.filter((a) => !pics.includes(a));
            pics.forEach(freePic);
            renderAttach();
          }
          clearDraft(conv ? conv.id : '');
          updateSendState();
        },
      };
      try {
        await runner.send(body, makeHandlers(ctx));
        if (st.sending) { st.sending = false; updateSendState(); }
      } catch (e) {
        st.sending = false;
        if (ctx.s && !ctx.s.ended) { failStream(ctx.s, e.message); if (st.conv === ctx.s.conv) reloadOpen(true); }
        if (!e.auth) toast(e.message, 'error');
        updateSendState();
      }
    }

    async function stopCurrent() {
      const s = st.streams.get(st.convId);
      if (!s || s.stopping) return;
      s.stopping = true;
      try {
        const msg = await runner.stop(s.gen);
        endStream(s, msg);
      } catch (e) {
        s.stopping = false;
        if (e.status === 404) {
          endStream(s, null);
          reloadOpen(true);
        } else if (!e.auth) toast(e.message, 'error');
      }
    }

    // ---------- F3b: message actions (variants, copy, regenerate, edit, delete, export) ----------

    /** Plain action button of a message (footer, user actions). */
    function abtn(text, act, onClick) {
      const b = el('button', 'chat-plain chat-act', text);
      b.type = 'button';
      b.dataset.act = act;
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick(e, b); });
      return b;
    }

    function busyNow() {
      if (st.sending || (st.convId && st.streams.has(st.convId))) {
        toast('正在回答：先停止，或者等它答完');
        return true;
      }
      return false;
    }

    async function copyText(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          toast('已复制', 'success');
          return;
        }
      } catch (_) { /* the fallback below */ }
      let ok = false;
      const ta = el('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      try { ta.select(); ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      if (ok) toast('已复制', 'success'); else toast('复制失败，请手动选中复制', 'error');
    }

    /** The messages after `msg` in the shown conversation. */
    function laterCount(conv, mid) {
      const i = conv.messages.findIndex((m) => m.id === mid);
      return i < 0 ? 0 : conv.messages.length - i - 1;
    }

    /** Runs a send-like call (regenerate, edit) the way doSend does; true when it did not fail before its stream. */
    async function streamAnswer(call, ctx) {
      st.sending = true;
      updateSendState();
      try {
        await call(makeHandlers(ctx));
        if (st.sending) { st.sending = false; updateSendState(); }
        return true;
      } catch (e) {
        st.sending = false;
        if (ctx.s && !ctx.s.ended) { failStream(ctx.s, e.message); if (st.conv === ctx.s.conv) reloadOpen(true); }
        if (!e.auth) toast(e.message, 'error');
        updateSendState();
        return false;
      }
    }

    /** F3b: a new variant of the answer `msg` (the 「重试」 button of an error note and 重新生成). */
    async function regenerate(msg) {
      const conv = st.conv;
      if (!conv || !msg || busyNow()) return;
      const n = laterCount(conv, msg.id);
      if (n > 0 && !(await memConfirm(`重新生成会删掉这条回答后面的 ${n} 条消息。继续吗？`))) return;
      if (st.conv !== conv || busyNow()) return;
      st.sending = true;
      updateSendState();
      let opts;
      try {
        opts = await runner.options({ mode: page.mode(), values: values() }, optionsCtx());
      } catch (e) {
        st.sending = false;
        updateSendState();
        toast(e.message, 'error');
        return;
      }
      const thinking = curThinking();
      const from = st.openSeq;
      const ctx = { conv, thinking, left: () => st.openSeq !== from };
      await streamAnswer((h) => runner.regenerate({ conversation: conv.id, message: msg.id, options: opts.options, thinking }, h), ctx);
    }

    /** Shows variant `n` of the answer `mid`; the panel keeps it (PATCH active). */
    let switching = false;
    async function switchVariant(mid, n) {
      const conv = st.conv;
      if (!conv || switching || busyNow()) return;
      const msg = conv.messages.find((m) => m.id === mid);
      if (!msg || !Array.isArray(msg.variants) || n < 0 || n >= msg.variants.length || n === msg.active) return;
      switching = true;
      try {
        const r = await runner.setActive(conv.id, mid, n);
        const i = conv.messages.findIndex((m) => m.id === mid);
        if (i < 0) return;
        if (isObj(r) && Array.isArray(r.variants) && r.id === mid) conv.messages[i] = r; else conv.messages[i].active = n;
        if (st.conv !== conv) return;
        const view = ui.views.get(mid);
        if (view) view.root.replaceWith(renderAssistantMsg(conv.messages[i]));
        renderHead();
      } catch (e) {
        if (!e.auth) toast(e.message, 'error');
      } finally {
        switching = false;
      }
    }

    /** ‹ 2 / 3 › of an answer with several variants. */
    function variantSwitch(msg) {
      const total = (msg.variants || []).length;
      const box = el('div', 'chat-variants');
      box.dataset.part = 'variants';
      const prev = ibtn('‹', '上一个版本', 'variant-prev', () => switchVariant(msg.id, msg.active - 1));
      const next = ibtn('›', '下一个版本', 'variant-next', () => switchVariant(msg.id, msg.active + 1));
      prev.disabled = msg.active <= 0;
      next.disabled = msg.active >= total - 1;
      const label = el('span', 'chat-variant-n', `${msg.active + 1} / ${total}`);
      label.dataset.part = 'variant-n';
      box.append(prev, label, next);
      return box;
    }

    /** The action buttons of an answer's footer. */
    function footActions(msg, variant) {
      const out = [];
      if ((msg.variants || []).length > 1) out.push(variantSwitch(msg));
      const content = splitThink(variant, false).content;
      if (content) out.push(abtn('复制', 'copy', () => copyText(content)));
      out.push(abtn('重新生成', 'regen', () => regenerate(msg)));
      return out;
    }

    async function removeUserMsg(mid) {
      const conv = st.conv;
      if (!conv || busyNow()) return;
      if (!(await memConfirm('删除这条消息和它的回答？删除后无法恢复。'))) return;
      if (st.conv !== conv || busyNow()) return;
      try {
        await runner.removeMessage(conv.id, mid);
      } catch (e) {
        if (e.status !== 404) { if (!e.auth) toast(e.message, 'error'); return; }
      }
      const i = conv.messages.findIndex((m) => m.id === mid);
      if (i >= 0) {
        const next = conv.messages[i + 1];
        conv.messages.splice(i, next && next.role === 'assistant' ? 2 : 1);
      }
      toast('已删除');
      if (st.conv === conv) {
        const top = ui.thread.scrollTop;
        renderThread();
        renderHead();
        ui.thread.scrollTop = top;
      }
      loadListSoon();
    }

    let editing = null;
    function cancelEdit() {
      if (!editing) return;
      const e = editing;
      editing = null;
      const msg = ui.msgOf(e.mid);
      if (msg && e.root.isConnected) e.root.replaceWith(renderUserMsg(msg));
    }

    /** 编辑: the bubble becomes a text box with its pictures (each with ×). */
    function startEdit(msg, root) {
      if (busyNow()) return;
      cancelEdit();
      let keep = (Array.isArray(msg.images) ? msg.images : []).slice();
      const form = el('div', 'chat-edit');
      form.dataset.part = 'edit';
      const ta = el('textarea', 'chat-edit-box');
      ta.value = msg.text || '';
      ta.rows = 2;
      ta.setAttribute('aria-label', '编辑消息');
      const grow = () => {
        ta.style.height = 'auto';
        ta.style.height = `${Math.min(ta.scrollHeight + 2, Math.round(window.innerHeight * 0.4))}px`;
      };
      ta.addEventListener('input', grow);
      const thumbs = el('div', 'chat-thumbs chat-edit-thumbs');
      const drawThumbs = () => {
        thumbs.replaceChildren(...keep.map((im) => {
          const t = el('div', 'chat-thumb');
          const img = el('img');
          img.src = runner.fileUrl(im.file, 'thumb');
          img.alt = im.name || '';
          t.appendChild(img);
          const x = el('button', 'chat-thumb-x', '×');
          x.type = 'button';
          x.title = '去掉这张图片';
          x.setAttribute('aria-label', '去掉这张图片');
          x.dataset.act = 'edit-remove-image';
          x.addEventListener('click', (e) => { e.stopPropagation(); keep = keep.filter((k) => k !== im); drawThumbs(); });
          t.appendChild(x);
          return t;
        }));
        thumbs.hidden = !keep.length;
      };
      drawThumbs();
      const save = makeButton('保存并重新发送', 'small', async () => {
        const text = ta.value;
        if (!text.trim() && !keep.length) { toast('先写点什么', 'error'); return; }
        const conv = st.conv;
        if (!conv || busyNow()) return;
        const n = laterCount(conv, msg.id);
        save.disabled = true;
        cancel.disabled = true;
        const back = () => { save.disabled = false; cancel.disabled = false; };
        // its own answer is replaced anyway: ask when more than that goes
        const own = (conv.messages[conv.messages.findIndex((m) => m.id === msg.id) + 1] || {}).role === 'assistant' ? 1 : 0;
        if (n > own && !(await memConfirm(`编辑后会删掉这条后面的 ${n} 条消息，重新回答。继续吗？`))) { back(); return; }
        if (st.conv !== conv || busyNow()) { back(); return; }
        st.sending = true;
        updateSendState();
        let opts;
        try {
          opts = await runner.options({ mode: page.mode(), values: values() }, optionsCtx());
        } catch (e) {
          st.sending = false;
          updateSendState();
          toast(e.message, 'error');
          back();
          return;
        }
        const thinking = curThinking();
        const from = st.openSeq;
        const ctx = { conv, thinking, left: () => st.openSeq !== from, onStart() { if (editing && editing.mid === msg.id) editing = null; } };
        const ok = await streamAnswer((h) => runner.edit({
          conversation: conv.id, message: msg.id, text, images: keep.map((im) => ({ file: im.file })), options: opts.options, thinking,
        }, h), ctx);
        if (!ok && !ctx.s) back();
      });
      save.dataset.act = 'edit-save';
      const cancel = makeButton('取消', 'small ghost', () => cancelEdit());
      cancel.dataset.act = 'edit-cancel';
      const row = el('div', 'chat-edit-actions');
      row.append(save, cancel);
      form.append(ta, thumbs, row);
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); save.click(); }
      });
      root.classList.add('editing');
      root.replaceChildren(form);
      editing = { mid: msg.id, root };
      grow();
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }

    /** The action buttons under a user message. */
    function userActions(msg, root) {
      const out = [];
      if (msg.text) out.push(abtn('复制', 'copy', () => copyText(msg.text)));
      out.push(abtn('编辑', 'edit', () => startEdit(msg, root)));
      out.push(abtn('删除', 'delete', () => removeUserMsg(msg.id)));
      return out;
    }

    /** 导出: the panel sends the Markdown (or a zip with the pictures) as a download. */
    function downloadExport(cid) {
      closeMenu();
      const a = el('a');
      a.href = runner.exportUrl(cid);
      a.download = '';
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    // F3c: the parameter form's values and the extras of the first message of a new conversation
    function values() {
      let saved = st.conv ? st.conv.params : st.newParams;
      saved = isObj(saved) ? saved : {};
      // the open form is the newest word
      if (ui.pform && ui.pformKey === st.convId) saved = { ...saved, ...ui.pform.read() };
      return PageGen.loadForm(st.spec, 'chat', saved, page);
    }
    function sendExtras() {
      if (st.conv) return {}; // an existing conversation keeps what was saved with PATCH
      return { system: st.newSystem || '', params: values() };
    }
    function optionsCtx() {
      const c = st.caps.state === 'ok' ? st.caps.data : null;
      const settings = {};
      const pl = pluginNow();
      Object.keys(pl.settings || {}).forEach((k) => {
        if (!((pl.settings_schema || []).some((x) => x.id === k && x.type === 'secret'))) settings[k] = pl.settings[k];
      });
      return {
        plugin: id, page: st.spec, machine: page.machine(), lists: {}, settings,
        chat: { thinking: curThinking(), vision: c ? c.vision : null, model: c ? c.model : '' },
      };
    }

    // ---------- live updates and the module's calls ----------

    function chatChanged(event) {
      if (!st.started || st.disposed) return;
      loadListSoon();
      const cid = event && event.id;
      if (!cid || cid !== st.convId || st.sending || st.streams.has(cid)) return;
      if (event.deleted) {
        toast('这个对话已被删除');
        newConversation();
        return;
      }
      clearTimeout(st.timers.reload);
      st.timers.reload = setTimeout(() => reloadOpen(false), 200);
    }

    async function start() {
      st.started = true;
      await loadList();
      let cid = ss.get('cg-chat:open');
      if (cid === null) cid = ls.get('cg-chat:last') || '';
      if (cid) await openConversation(cid, { force: true });
      else loadDraft();
    }

    function activate() {
      if (st.disposed) return;
      if (ui.bar) ui.bar.update();
      ensureCaps();
      renderComposer();
      if (st.shown && !st.started && runner) start();
    }

    function setShown(on) {
      st.shown = !!on;
      if (ui.wrap) ui.wrap.hidden = !st.shown;
      if (st.shown) activate();
    }

    function machinesChanged() {
      pickMachine();
      ensureCaps();
      renderComposer();
      renderHead();
    }

    function pluginChanged(np) {
      p = np;
      st.spec = PageGen.normalizePage(np.page);
      if (ui.title) ui.title.textContent = st.spec.title || name();
      if (ui.bar) ui.bar.update();
      renderComposer();
    }

    function dispose() {
      if (st.disposed) return;
      flushDraft();
      st.disposed = true;
      Object.values(st.timers).forEach((t) => { clearTimeout(t); clearInterval(t); });
      closeMenu();
      if (resizeObs) resizeObs.disconnect();
      if (runner) runner.dispose();
      if (ui.wrap) ui.wrap.remove();
    }

    // ---------- start ----------
    runner = PageRunners['openai-chat'](page);
    st.machine = '';
    buildDom();
    pickMachine();
    // the thinking timer of an answer that is being thought out
    st.timers.tick = setInterval(tickThinking, 500);
    return page;
  }

  window.PageLayouts = window.PageLayouts || {};
  window.PageLayouts.chat = chatPage;
})();
