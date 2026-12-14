'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  meta: { gpu_models: ['T4', 'L4', 'G4', 'H100', 'A100'], tpu_models: ['v5e1', 'v6e1'] },
  accounts: [],      // [{ id, name, auth_mode, is_default }]
  current: null,     // the account the 账号 tab is about
  statuses: {},      // account id -> { phase, grabbing, round, ..., machines: [{ name, label, url, since, keepalive_active, ... }] }
  config: null,      // task settings (shared by all accounts)
  settings: null,    // the 设置 tab's panel-wide settings (from the stream's hello, then `settings` events)
  usage: {},         // account id -> last compute-unit query
  usageInterval: 5,  // minutes between automatic queries (0 = off)
  execs: {},         // account id -> { session: current / last code run on that machine }
  termSel: null,     // machine ("account/session") the terminal works on
  mcp: null,         // MCP settings
  mcpToken: null,    // a freshly generated MCP token (shown once)
  probe: {},         // account id -> { held, interval_secs, machines: [{ session, external, samples, ... }] }
  monSel: null,      // machine ("account/session") shown in the monitoring card
  plugins: null,     // GET /api/plugins: { agent_version, plugins, dismissed, tokens }
  pluginsError: null, // why they could not be read (shown until they can)
  machines: null,    // every held machine with its agent and the plugins deployed there (GET /api/plugins/machines)
  createSub: null,   // the 创作 sub-page shown: "create/<plugin id>", "library" or "plugins"
  createWish: null,  // a sub-page asked for before the plugins were known (a deep link)
  probeCfg: null,    // probe settings (auto install, interval, public URL)
  loaded: { status: false, usage: false, probe: false, logs: false }, // first answers in (until then the 状态 page says it is loading)
  logs: [],          // all received log entries (newest last)
  logWait: [],       // log events that came before the first lines did
  lastLogId: 0,
  es: null,
  boot: null,
  reconnectTimer: null,
};

const PHASE_TEXT = { idle: '空闲', grabbing: '抢机中', holding: '已持有机器' };

/** Tell the generated plugin pages (static/pagegen.js, loaded after this file) about a change. */
function pageHook(name, ...args) {
  const fn = window[name];
  if (typeof fn === 'function') fn(...args);
}

// ---------- helpers ----------

async function api(method, path, body) {
  const opt = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const res = await fetch(path, opt);
  let data = null;
  try { data = await res.json(); } catch (_) { /* empty body */ }
  if (res.status === 401 && path !== '/api/login') {
    showLogin();
    throw new Error('登录已过期，请重新登录');
  }
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

/**
 * A request whose answer the caller reads itself, refusals included: { ok, status, data }. `json` is
 * sent as JSON, `body` as it is (a file, text). `data` is the parsed JSON, else the text; with
 * `text`, a good answer is the text as it came (a file that happens to be JSON stays text).
 */
async function apiRaw(method, path, { json, body, headers = {}, text: asText = false } = {}) {
  const opt = { method, headers: { ...headers }, credentials: 'same-origin' };
  if (json !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(json);
  } else if (body !== undefined) {
    opt.body = body;
  }
  const res = await fetch(path, opt);
  const text = await res.text();
  let data = text;
  if (!(asText && res.ok)) {
    try { data = text ? JSON.parse(text) : null; } catch (_) { /* not JSON: the text */ }
  }
  if (res.status === 401) {
    showLogin();
    throw new Error('登录已过期，请重新登录');
  }
  return { ok: res.ok, status: res.status, data };
}

/** An element with a class and a text, for the pages built in code. */
function el(tag, cls, text) {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (text != null) x.textContent = text;
  return x;
}

/** A button that does not submit the dialog it is in. */
function makeButton(text, cls, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

let toastTimer = null;
function toast(msg, type = 'info') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), type === 'error' ? 6000 : 3000);
}

function fmtTime(ms) {
  return ms ? new Date(ms).toLocaleString() : '-';
}

function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return `${h} 小时 ${m} 分`;
  if (m) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

/**
 * A recent moment in few characters: its time of day, after "昨天" or a date such as "12/9"
 * when it was not today. `seconds` adds the seconds, `today` says "今天" as well.
 */
function fmtNear(ms, { seconds = false, today = false } = {}) {
  const d = new Date(ms);
  const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(Date.now()) - midnight(ms)) / 86400000);
  let day = `${d.getMonth() + 1}/${d.getDate()} `;
  if (days === 0) day = today ? '今天 ' : '';
  else if (days === 1) day = '昨天 ';
  return `${day}${pad2(d.getHours())}:${pad2(d.getMinutes())}${seconds ? `:${pad2(d.getSeconds())}` : ''}`;
}

/** Run an async action with the button disabled. */
async function withBusy(btn, fn) {
  const old = btn.disabled;
  btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = old; refreshButtons(); }
}

function showOutput(el, text) {
  el.textContent = text || '(无输出)';
  el.classList.remove('hidden');
}

// ---------- themed components (replace native select / confirm / prompt) ----------

/** Close every open themed dropdown except `except`. */
function closeAllSelects(except) {
  document.querySelectorAll('.mem-select.open').forEach((w) => { if (w !== except) w._close(); });
}
document.addEventListener('mousedown', (e) => {
  const w = e.target.closest ? e.target.closest('.mem-select') : null;
  closeAllSelects(w);
});

/**
 * Wrap a native <select> in a themed dropdown. The native element stays the
 * source of truth (value / change event); call sel._mem.refresh() after setting
 * sel.value from code. An option's data-desc is shown under it in the list.
 */
function enhanceSelect(sel) {
  const wrap = document.createElement('div');
  wrap.className = 'mem-select';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mem-select-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const label = document.createElement('span');
  label.className = 'mem-select-label';
  btn.appendChild(label);
  const list = document.createElement('ul');
  list.className = 'mem-select-list';
  list.setAttribute('role', 'listbox');
  list.hidden = true;

  if (sel.parentNode) sel.parentNode.insertBefore(wrap, sel);
  sel.classList.add('mem-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  wrap.append(sel, btn, list);

  let active = -1;
  const isOpen = () => !list.hidden;

  function refresh() {
    const o = sel.options[sel.selectedIndex];
    label.textContent = o ? o.textContent : '';
  }
  function setActive(i) {
    active = i;
    Array.from(list.children).forEach((li, j) => li.classList.toggle('active', j === i));
    const li = list.children[i];
    if (li) li.scrollIntoView({ block: 'nearest' });
  }
  function render() {
    list.textContent = '';
    Array.from(sel.options).forEach((o, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === sel.selectedIndex));
      li.textContent = o.textContent;
      if (o.dataset.desc) {
        li.classList.add('has-desc');
        const desc = document.createElement('small');
        desc.className = 'mem-select-desc';
        desc.textContent = o.dataset.desc;
        li.appendChild(desc);
      }
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(i); });
      li.addEventListener('mousemove', () => { if (active !== i) setActive(i); });
      list.appendChild(li);
    });
  }
  function open() {
    if (isOpen()) return;
    closeAllSelects(wrap);
    render();
    list.hidden = false;
    wrap.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    const card = wrap.closest('.card');
    if (card) card.classList.add('raise');
    setActive(Math.max(0, sel.selectedIndex));
  }
  function close() {
    if (!isOpen()) return;
    list.hidden = true;
    wrap.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    const card = wrap.closest('.card');
    if (card) card.classList.remove('raise');
  }
  function choose(i) {
    const changed = sel.selectedIndex !== i;
    sel.selectedIndex = i;
    refresh();
    close();
    btn.focus();
    if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  btn.addEventListener('click', () => (isOpen() ? close() : open()));
  btn.addEventListener('keydown', (e) => {
    const n = sel.options.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen()) { open(); return; }
      setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (isOpen() && active >= 0) choose(active); else open();
    } else if (e.key === 'Escape' && isOpen()) {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      close();
    }
  });
  btn.addEventListener('blur', () => setTimeout(() => { if (!wrap.contains(document.activeElement)) close(); }, 0));
  sel.addEventListener('change', refresh);

  wrap._close = close;
  sel._mem = { refresh, close };
  refresh();
  return wrap;
}

/** Build a themed modal; `build(box)` fills it and returns the element to focus first. */
function openModal(build, onDismiss) {
  const prevFocus = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const box = document.createElement('form');
  box.className = 'card modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);
  let onKey;
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  // a dialog opened over this one (a confirmation) handles the keys while it is open
  const onTop = () => Array.from(document.querySelectorAll('.modal-backdrop')).pop() === backdrop;
  onKey = (e) => {
    if (!onTop()) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); onDismiss(); return; }
    if (e.key === 'Tab') {
      // keep focus inside the dialog, on what can be used
      const items = Array.from(box.querySelectorAll('input, select, textarea, button, a[href], [tabindex="0"]'))
        .filter((x) => !x.disabled && x.tabIndex >= 0 && x.offsetParent !== null);
      if (!items.length) return;
      const i = items.indexOf(document.activeElement);
      e.preventDefault();
      const next = i < 0 ? (e.shiftKey ? items.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    }
  };
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) { close(); onDismiss(); } });
  const first = build(box, close);
  if (first) first.focus();
}

function modalButtons(box, cancelText, okText, okClass) {
  const row = document.createElement('div');
  row.className = 'row end';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = cancelText;
  const ok = document.createElement('button');
  ok.type = 'submit';
  ok.className = okClass;
  ok.textContent = okText;
  row.append(cancel, ok);
  box.appendChild(row);
  return { cancel, ok };
}

/** Themed replacement for the browser confirm dialog; resolves to true / false. */
function memConfirm(message, { okText = '确定', cancelText = '取消', danger = true } = {}) {
  return new Promise((resolve) => {
    openModal((box, close) => {
      const title = document.createElement('h2');
      title.textContent = '请确认';
      const msg = document.createElement('p');
      msg.className = 'modal-msg';
      msg.textContent = message;
      box.append(title, msg);
      const { cancel, ok } = modalButtons(box, cancelText, okText, danger ? 'danger' : 'primary');
      cancel.addEventListener('click', () => { close(); resolve(false); });
      box.addEventListener('submit', (e) => { e.preventDefault(); close(); resolve(true); });
      return ok;
    }, () => resolve(false));
  });
}

/** Themed replacement for the browser prompt dialog; resolves to the text or null. */
function memPrompt(titleText, { value = '', placeholder = '', okText = '确定', maxLength = 32, message = '', type = 'text' } = {}) {
  return new Promise((resolve) => {
    openModal((box, close) => {
      const title = document.createElement('h2');
      title.textContent = titleText;
      box.appendChild(title);
      if (message) box.appendChild(el('p', 'modal-msg', message));
      const input = document.createElement('input');
      input.type = type;
      input.value = value;
      input.placeholder = placeholder;
      input.maxLength = maxLength;
      input.autocomplete = 'off';
      box.appendChild(input);
      const { cancel } = modalButtons(box, '取消', okText, 'primary');
      cancel.addEventListener('click', () => { close(); resolve(null); });
      box.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (!v) { input.focus(); return; }
        close();
        resolve(v);
      });
      setTimeout(() => input.select(), 0);
      return input;
    }, () => resolve(null));
  });
}

// ---------- accounts ----------
// An account is a Colab login: its machines and compute units. Everything else is shared.

const currentAccount = () => state.accounts.find((a) => a.id === state.current) || null;
/** The machines an account holds, in the order they were obtained. */
const machinesOf = (id) => (state.statuses[id] || {}).machines || [];
/** Every held machine of every account, each with its account: [{ ...machine, account }]. */
const allMachines = () => state.accounts.flatMap((a) => machinesOf(a.id).map((m) => ({ ...m, account: a.id })));
const machineKey = (account, name) => `${account}/${name}`;
const isGrabbing = (s) => !!s && s.grabbing > 0;

/**
 * The parts of a machine button: model, session name and a short tag (the account, or
 * "外部"), each in its own span so the style sheet can set them apart.
 */
function machineButtonText(b, name, label, tag) {
  const span = (text, cls) => {
    const el = document.createElement('span');
    if (cls) el.className = cls;
    el.textContent = text;
    b.appendChild(el);
  };
  if (label) span(label);
  span(name, label ? 'sid' : '');
  if (tag) span(tag, 'tag');
  // read out with spaces between the parts, which only a gap separates on the screen
  b.setAttribute('aria-label', [label, name, tag].filter(Boolean).join(' '));
}

/** What an account is doing, in words: "已持有 2 台机器 · 保活中", "抢机中 · 已持有 1 台 · 保活中". */
function phaseText(s) {
  const phase = s.phase || 'idle';
  const list = s.machines || [];
  let text = PHASE_TEXT[phase] || phase;
  if (!list.length) return text;
  if (phase === 'holding' && list.length > 1) text = `已持有 ${list.length} 台机器`;
  if (phase === 'grabbing') text += ` · 已持有 ${list.length} 台`;
  const alive = list.filter((m) => m.keepalive_active).length;
  return text + (alive === list.length ? ' · 保活中' : alive ? ` · ${alive} 台保活中` : ' · 保活未运行');
}

function accountName(id) {
  const a = state.accounts.find((x) => x.id === id);
  return a ? a.name : '已删除的账号';
}

/** The account's name next to a machine, when there is more than one account to tell apart. */
const accountTag = (id) => (state.accounts.length > 1 ? accountName(id) : '');

/** API path of an account, e.g. accApi(id, '/task/start'). */
function accApi(id, sub) {
  return `/api/accounts/${encodeURIComponent(id)}${sub}`;
}

/** API path of the account the 账号 tab is about. */
function accPath(sub) {
  return accApi(state.current, sub);
}

async function loadAccounts() {
  setAccounts(await api('GET', '/api/accounts'));
}

/** Take a new account list; the 账号 tab keeps its account while that exists. */
function setAccounts(list) {
  state.accounts = list;
  if (!list.some((a) => a.id === state.current)) {
    let saved = null;
    try { saved = localStorage.getItem('cg-account'); } catch (_) { /* ignore */ }
    const next = list.some((a) => a.id === saved) ? saved : (list[0] && list[0].id);
    const gone = !!state.current;
    state.current = next;
    if (gone) selectAccount(next, { force: true }); // deleted here or in another tab
  }
  renderAccountChips();
  if (state.config) renderCandidates();
  renderStatus();
  renderLogs();
}

/** Chips at the top of the 账号 tab: which account it shows. */
function renderAccountChips() {
  const box = $('#account-list');
  box.textContent = '';
  state.accounts.forEach((a) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `account-chip${a.id === state.current ? ' active' : ''}`;
    b.dataset.id = a.id;
    b.setAttribute('aria-pressed', String(a.id === state.current));
    const dot = document.createElement('span');
    dot.className = `dot ${(state.statuses[a.id] || {}).phase || 'idle'}`;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = a.name;
    b.append(dot, name);
    b.title = phaseText(state.statuses[a.id] || {});
    b.addEventListener('click', () => selectAccount(a.id));
    box.appendChild(b);
  });
  const cur = currentAccount();
  const input = $('#acc-name');
  if (cur && document.activeElement !== input) input.value = cur.name;
  const del = $('#btn-acc-delete');
  del.disabled = !cur || !!cur.is_default;
  del.title = cur && cur.is_default ? '默认账号不能删除' : '';
}

/** Show another account in the 账号 tab. */
async function selectAccount(id, { force = false } = {}) {
  if (!id || (!force && id === state.current)) return;
  state.current = id;
  try { localStorage.setItem('cg-account', id); } catch (_) { /* ignore */ }
  renderAccountChips();
  resetAccountViews();
  try {
    await Promise.all([loadCredentials(), loadOauth()]);
  } catch (e) {
    toast(e.message, 'error');
  }
}

/** Clear outputs that belong to the account shown before. */
function resetAccountViews() {
  $('#cred-output').classList.add('hidden');
  renderFlow(null);
  $('#oauth-code').value = '';
  $('#adc-text').value = '';
  $('#adc-file').value = '';
}

/** Open the 账号 tab on an account (from its row on the 状态 page). */
function manageAccount(id) {
  selectAccount(id);
  activateTab('credentials');
  history.replaceState(null, '', '#credentials');
}

async function addAccount() {
  const name = await memPrompt('添加账号', { placeholder: '账号名称' });
  if (!name) return;
  const r = await api('POST', '/api/accounts', { name });
  setAccounts(r.accounts);
  manageAccount(r.id);
  toast('账号已添加，请登录这个账号的 Google 账号', 'success');
}
$('#btn-add-account').addEventListener('click', (e) => withBusy(e.target, addAccount));
$('#btn-add-account-ov').addEventListener('click', (e) => withBusy(e.target, addAccount));

$('#acc-name').addEventListener('change', async (e) => {
  const cur = currentAccount();
  if (!cur) return;
  const name = e.target.value.trim();
  if (!name || name === cur.name) { e.target.value = cur.name; return; }
  try {
    const r = await api('PATCH', accPath(''), { name });
    setAccounts(r.accounts);
    toast('已重命名', 'success');
  } catch (err) {
    e.target.value = cur.name;
    toast(err.message, 'error');
  }
});

$('#btn-acc-delete').addEventListener('click', (e) => withBusy(e.target, async () => {
  const cur = currentAccount();
  if (!cur || cur.is_default) return;
  if (!(await memConfirm(`确定删除账号「${cur.name}」？这个账号保存的登录凭证会一起删除。`))) return;
  const r = await api('DELETE', accPath(''));
  setAccounts(r.accounts);
  toast(`已删除账号「${cur.name}」`);
}));

// ---------- login ----------

function showLogin() {
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  clearTimeout(state.reconnectTimer);
  if (state.es) { state.es.close(); state.es = null; }
  // the next login's stream starts over; a showApp still waiting stops (appRun)
  appRun += 1;
  const l = live;
  live = newLive();
  if (l.release) l.release();
}

let appRun = 0;

/**
 * Show the panel and ask for its data. `accounts`: the list the login check brought (at boot), else
 * it is asked for here (after a login). What events keep up to date waits for the stream's hello
 * (whenLive), so that one round of requests is enough; the other tabs' settings follow it.
 */
async function showApp(accounts) {
  const run = ++appRun;
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  // 素材库 and 插件 are there before the plugins are known
  renderCreateNav();
  activateTab(location.hash.slice(1));
  // at boot the stream is on its way already; after a login it starts here
  if (!state.es) connectEvents();
  if (accounts) setAccounts(accounts);
  else await loadAccounts();
  await whenLive();
  if (run !== appRun) return;
  // any failure fails the whole, as before; caught at once so that none goes unhandled meanwhile
  const failed = [];
  const track = (p) => p.catch((e) => { failed.push(e); });
  // what the 状态 page and the 创作 pages show first; over HTTP/1.1 (six connections, the stream holds
  // one) the requests take their turns in this order, and what these pages ask for next goes before
  // the other tabs' data, which follows them
  const first = [loadStatus(), loadUsage()].map(track);
  first.push(loadPlugins().catch(pluginsFailed), loadMachines().catch(() => {}));
  first.push(...[loadProbe(), loadProbeSettings(), loadLogs()].map(track));
  // the account list came before the stream: once more, for an account added or renamed in between
  // (a stream that was late catches up on its hello instead)
  if (!live.early) first.push(track(loadAccounts()));
  await Promise.all(first);
  if (run !== appRun) return;
  loadMeta();
  await Promise.all([loadExec(), loadCredentials(), loadOauth(), loadConfig(), loadMcp()].map(track));
  if (failed.length) throw failed[0];
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  $('#login-error').textContent = '';
  try {
    await api('POST', '/api/login', { username: fd.get('username'), password: fd.get('password') });
    e.target.reset();
    await showApp();
  } catch (err) {
    $('#login-error').textContent = err.message;
  }
});

$('#btn-logout').addEventListener('click', async () => {
  try { await api('POST', '/api/logout'); } catch (_) { /* ignore */ }
  showLogin();
});

// ---------- theme ----------
// Light unless this browser remembers "dark". The attribute on <html> is first set by the script in
// index.html's head; every colour is a variable of style.css, the charts' too, so nothing is redrawn.

const THEME_KEY = 'cg-theme';

function themeStored() {
  try { return localStorage.getItem(THEME_KEY) === 'dark'; } catch (_) { return false; }
}

/** Show a theme: on <html>, on the switches, and as the colour a phone's browser gives its own bars. */
function applyTheme(dark) {
  const root = document.documentElement;
  if (dark) root.setAttribute('data-theme', 'dark');
  else root.removeAttribute('data-theme');
  $$('.theme-toggle').forEach((b) => b.setAttribute('aria-pressed', dark ? 'true' : 'false'));
  let meta = $('meta[name="theme-color"]');
  if (!dark) {
    if (meta) meta.remove();
    return;
  }
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = getComputedStyle(root).getPropertyValue('--topbar').trim();
}

$$('.theme-toggle').forEach((b) => b.addEventListener('click', () => {
  const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
  try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (_) { /* for this visit only */ }
  applyTheme(dark);
}));
// switched in another tab of the panel
window.addEventListener('storage', (e) => {
  if (e.key === THEME_KEY || e.key === null) applyTheme(themeStored());
});
applyTheme(document.documentElement.getAttribute('data-theme') === 'dark');

// ---------- tabs ----------

/** The 创作 tab's own sub-pages; besides them each enabled plugin has one, "create/<plugin id>". */
const CREATE_FIXED = ['library', 'plugins'];
const PLUGIN_PAGE = /^create\/[a-z0-9][a-z0-9-]{1,39}$/;
/** Addresses of the 生图 tab from before plugins: its image page (now the page that took it over), its gallery and its ComfyUI page. */
const CREATE_OLD = { gen: 'migrated', gallery: 'library', comfy: 'plugins' };
const CREATE_SUB_KEY = 'colab-create-sub';
/** A plugin's sub-page shows its generated page (`page`) or, without one, what the plugin is (`placeholder`). */
const CREATE_PANES = ['page', 'placeholder', 'library', 'plugins'];

/**
 * Show a tab by name; the name is kept in the URL hash so a reload stays on it. The sub-pages of
 * 创作 are deep links into that tab.
 */
function activateTab(name) {
  name = name || '';
  let sub = null;
  if (CREATE_FIXED.includes(name) || PLUGIN_PAGE.test(name)) sub = name;
  else if (CREATE_OLD[name]) sub = CREATE_OLD[name];
  if (sub) name = 'create';
  if (!/^[a-z]+$/.test(name)) return false;
  const btn = $(`.tabs button[data-tab="${name}"]`);
  if (!btn) return false;
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
  $$('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== `tab-${name}`));
  if (name === 'create') showCreateSub(sub);
  // 创作 stays "visible" to the plugin pages on all its sub-pages, so a running job keeps updating
  pageHook('pageOnTab', name);
  if (name === 'api') pageHook('apiOnTab');
  if (name === 'config') logToEnd();
  return true;
}

function createSubStored() {
  try { return sessionStorage.getItem(CREATE_SUB_KEY); } catch (_) { return null; }
}

const createTabShown = () => !$('#tab-create').classList.contains('hidden');

/**
 * The sub-page a wish leads to: "create/<id>", "library", "plugins", "migrated" (the page that took the
 * old image page over) or null (the one shown last in this browser tab, else the first). Null while
 * that needs the plugins and they are not known yet.
 */
function resolveCreateSub(wish) {
  const want = wish || createSubStored();
  if (CREATE_FIXED.includes(want)) return want;
  if (!state.plugins) return null;
  if (want === 'migrated') {
    const p = migratePlugin();
    return p ? `create/${p.id}` : 'plugins';
  }
  const pages = enabledPlugins().map((p) => `create/${p.id}`);
  return pages.includes(want) ? want : pages[0] || 'plugins';
}

/** Show one sub-page of the 创作 tab; the last one is kept for this browser tab. */
function showCreateSub(wish) {
  const sub = resolveCreateSub(wish);
  // a plugin's page asked for before the plugins are known: shown once they are
  state.createWish = sub ? null : { wish };
  $('#create-wait').hidden = !!sub;
  if (!sub) return;
  const id = sub.startsWith('create/') ? sub.slice(7) : null;
  let pane = sub;
  if (id) pane = typeof pageHas === 'function' && pageHas(id) ? 'page' : 'placeholder';
  CREATE_PANES.forEach((p) => $(`#create-pane-${p}`).classList.toggle('hidden', p !== pane));
  state.createSub = sub;
  try { sessionStorage.setItem(CREATE_SUB_KEY, sub); } catch (_) { /* for this visit only */ }
  markCreateNav();
  if (pane === 'placeholder') renderPlaceholder();
  // an address from before plugins, or of a page that is gone, becomes the page's own
  if (createTabShown() && location.hash !== `#${sub}`) history.replaceState(null, '', `#${sub}`);
  libOnShown(pane === 'library');
  pageHook('pageOnSub', sub);
}

/** The sub-page buttons of 创作: the enabled plugins' pages, then 素材库 and 插件. */
function renderCreateNav() {
  const box = $('#create-sub');
  const entries = enabledPlugins().map((p) => [`create/${p.id}`, p.name, `create-sub-p-${p.id}`])
    .concat([['library', '素材库', 'create-sub-library'], ['plugins', '插件', 'create-sub-plugins']]);
  const sig = JSON.stringify(entries);
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.textContent = '';
    entries.forEach(([sub, label, id]) => {
      const b = makeButton(label, '', () => {
        activateTab(sub);
        history.replaceState(null, '', `#${sub}`);
      });
      b.id = id;
      b.dataset.sub = sub;
      b.setAttribute('role', 'tab');
      const dot = el('i', 'dot');
      dot.hidden = true;
      b.appendChild(dot);
      // arrow keys move between them, like a tab list
      b.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const all = Array.from(box.querySelectorAll('[data-sub]'));
        const next = all[(all.indexOf(b) + d + all.length) % all.length];
        activateTab(next.dataset.sub);
        history.replaceState(null, '', `#${next.dataset.sub}`);
        next.focus();
      });
      box.appendChild(b);
    });
  }
  markCreateNav();
  renderCreateDots();
}

function markCreateNav() {
  $$('#create-sub [data-sub]').forEach((b) => {
    const on = b.dataset.sub === state.createSub;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}

/**
 * The dots on the sub-page buttons: a plugin's for its deployments, 插件's for all of them. Mint
 * when one runs, pulsing blue while one deploys and none runs, coral when the only ones failed.
 */
function renderCreateDots() {
  const all = (state.machines || []).flatMap((m) => m.instances);
  const paint = (b, list) => {
    const dot = b.querySelector('.dot');
    const ready = list.filter((i) => i.phase === 'ready' && i.connected).length;
    const deploying = list.filter((i) => i.phase === 'deploying').length;
    const failed = list.filter((i) => i.phase === 'failed').length;
    const [kind, title] = ready ? ['on', `${ready} 台运行中`] : deploying ? ['busy', `${deploying} 台部署中`]
      : failed ? ['err', `${failed} 台部署失败`] : ['', ''];
    dot.hidden = !kind;
    dot.className = `dot ${kind}`;
    if (title) b.title = title; else b.removeAttribute('title');
  };
  $$('#create-sub [data-sub]').forEach((b) => {
    const sub = b.dataset.sub;
    if (sub === 'plugins') paint(b, all);
    else if (sub.startsWith('create/')) paint(b, all.filter((i) => i.plugin === sub.slice(7)));
  });
}

/**
 * The page of a plugin without a generated one: why (no `page:`, a refused legacy one, problems in
 * its files), what it is, where it runs.
 */
function renderPlaceholder() {
  const p = state.createSub && state.createSub.startsWith('create/') ? pluginById(state.createSub.slice(7)) : null;
  if (!p) return;
  $('#cp-name').textContent = p.name;
  $('#cp-kind').className = `gen-tag pl-kind ${p.kind}`;
  $('#cp-kind').textContent = PLUGIN_KIND[p.kind] || p.kind;
  $('#cp-desc').textContent = p.description || '';
  const note = $('#cp-note');
  note.textContent = '';
  const bad = !!(p.problems && p.problems.length);
  note.classList.toggle('error', bad);
  const stale = !!(p.page && p.page.legacy);
  if (stale && typeof plugUpdateNotice === 'function' && plugUpdateNotice(p, note)) {
    // an edited stage-1 copy: the new page comes with the built-in version
  } else if (bad) {
    note.appendChild(el('span', '', stale
      ? '这个插件还是第一阶段的页面描述（page: legacy），面板已经不支持：在「插件」页「编辑」里写上新的 page: 一段。'
      : '插件文件有错误，画不出它的页面：先在「插件」页「编辑」里改好。'));
  } else if (!p.page) {
    note.appendChild(el('span', '', '这个插件没有页面描述（plugin.yaml 里没有 page: 一段），这里只显示它部署在哪里。'));
  } else {
    note.appendChild(el('span', '', `这个插件的页面要用「${p.page.runner || '-'}」运行，面板还不支持。`));
  }
  const runs = (state.machines || []).flatMap((m) => m.instances.filter((i) => i.plugin === p.id).map((i) => ({ m, i })));
  const ready = runs.find((r) => r.i.phase === 'ready' && r.i.connected && r.i.url);
  let text = '还没有部署到机器上：在「插件」页部署。';
  if (runs.length) {
    text = `部署在 ${runs.map((r) => `${r.m.session}（${instancePhaseText(r.i)}）`).join('、')}`;
  }
  if (p.placeholder) text = `还没有接模型：${String(p.placeholder).replace(/^还没有接模型[：:]\s*/, '')}`;
  if (p.problems && p.problems.length) text = `插件文件有错误，修好前不能部署：${p.problems[0].message}`;
  $('#cp-state').textContent = text;
  const open = $('#btn-cp-open');
  open.hidden = !ready;
  open.textContent = p.web_ui ? `打开 ${p.web_ui.title}` : '打开界面';
  open.dataset.url = ready ? ready.i.url : '';
}

$('#btn-cp-open').addEventListener('click', (e) => {
  if (e.currentTarget.dataset.url) window.open(e.currentTarget.dataset.url, '_blank', 'noopener');
});
$('#btn-cp-plugins').addEventListener('click', () => {
  activateTab('plugins');
  history.replaceState(null, '', '#plugins');
});

$$('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    activateTab(tab);
    history.replaceState(null, '', `#${tab === 'create' ? state.createSub || tab : tab}`);
  });
});

// ---------- status: every account and every machine ----------

async function loadStatus() {
  const data = await api('GET', '/api/status');
  data.accounts.forEach((e) => { state.statuses[e.account] = e.status; });
  state.loaded.status = true;
  renderStatus();
}

/** What the pages show of the accounts' status: the overview, the machines, monitor, terminal, plugins. */
function renderStatus() {
  renderOverview();
  renderMachines(allMachines());
  renderMonitor();
  renderExecControls();
  followHeldMachines();
  noticeNewMachines();
}

// ---------- the notice after a grab: offers the deploy dialog, never deploys by itself ----------

let heldSeen = null; // keys of the machines the page has known; null until the first status is in

function noticeNewMachines() {
  if (!state.loaded.status) return;
  const list = allMachines();
  const keys = new Set(list.map((m) => machineKey(m.account, m.name)));
  if (!heldSeen) {
    heldSeen = new Set(keys); // what was held when the page opened is no news
    return;
  }
  list.forEach((m) => {
    const key = machineKey(m.account, m.name);
    if (heldSeen.has(key)) return;
    heldSeen.add(key);
    showGrabNotice(m);
  });
  // a released machine takes its notice with it
  document.querySelectorAll('#grab-notices .grab-notice').forEach((n) => { if (!keys.has(n.dataset.key)) n.remove(); });
}

function showGrabNotice(m) {
  let box = $('#grab-notices');
  if (!box) {
    box = el('div', 'grab-notices');
    box.id = 'grab-notices';
    box.setAttribute('role', 'status');
    document.body.appendChild(box);
  }
  const key = machineKey(m.account, m.name);
  const tag = accountTag(m.account);
  const n = el('div', 'grab-notice');
  n.dataset.key = key;
  const text = el('p', 'grab-notice-text');
  text.append(el('strong', '', `抢到 ${m.label}`), el('span', 'mono', `（${m.name}${tag ? ` · ${tag}` : ''}）`), '：部署插件？');
  const deploy = makeButton('部署插件', 'primary small');
  deploy.addEventListener('click', () => withBusy(deploy, async () => {
    // the machine's own view (agent, VRAM) may not be in yet; the dialog needs it to tell what can run
    if (!machineOf(m.account, m.name)) await loadMachines({ again: true });
    const mach = machineOf(m.account, m.name);
    const fits = mach ? enabledPlugins().filter((p) => !mach.instances.some((i) => i.plugin === p.id) && !plugBlocker(p, mach)) : [];
    n.remove();
    await plugDeployDialog(m.account, m.name, fits.length === 1 ? fits[0].id : undefined);
  }));
  const close = makeButton('×', 'small ghost grab-notice-close', () => n.remove());
  close.setAttribute('aria-label', '关闭');
  const row = el('div', 'row grab-notice-buttons');
  row.append(deploy, close);
  n.append(text, row);
  box.appendChild(n);
}

/** Buttons whose state follows the accounts' status, set again after an action. */
function refreshButtons() {
  renderOverview();
  renderExecControls();
}

/** One block per account on the 状态 page: what it is doing, its compute units, 登录与凭证 (grabs start on 抢机). */
function accountBlock(id) {
  const make = (tag, cls, text) => {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text) x.textContent = text;
    return x;
  };
  const el = make('div', 'acct-item');
  el.dataset.id = id;
  el.setAttribute('role', 'group');
  const head = make('div', 'acct-head');
  head.append(make('span', 'acct-name'), make('span', 'badge acct-phase'));
  const btn = (text, cls) => {
    const b = make('button', cls, text);
    b.type = 'button';
    return b;
  };
  const manage = btn('登录与凭证', 'ghost small');
  manage.addEventListener('click', () => manageAccount(id));
  const buttons = make('div', 'row acct-buttons');
  buttons.append(manage);
  el.append(head, make('p', 'acct-cu small'), make('p', 'acct-grab small'), buttons);
  return el;
}

/** The account blocks. A block stays across updates, so a redraw never takes a click away. */
function renderOverview() {
  const box = $('#acct-list');
  const old = new Map(Array.from(box.children).map((el) => [el.dataset.id, el]));
  state.accounts.forEach((a, i) => {
    const el = old.get(a.id) || accountBlock(a.id);
    old.delete(a.id);
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const s = state.statuses[a.id] || {};
    // until the first status is in, the page does not know what the account does
    const known = state.loaded.status;
    el.setAttribute('aria-label', a.name);
    el.querySelector('.acct-name').textContent = a.name;
    const badge = el.querySelector('.acct-phase');
    badge.className = `badge acct-phase ${s.phase || 'idle'}`;
    badge.textContent = known ? phaseText(s) : '加载中…';
    const u = state.usage[a.id];
    const cu = el.querySelector('.acct-cu');
    cu.textContent = usageLine(a.id);
    cu.classList.toggle('error-text', !!(u && !u.ok));
  });
  old.forEach((el) => el.remove());
  renderGrab();
  tickOverview();
}

/** Where an account's grab is: rounds, what is being tried, the next round, the last error. */
function grabText(s) {
  const parts = [];
  if (isGrabbing(s)) {
    parts.push(`第 ${s.round || 0} 轮 · 第 ${s.attempts || 0} 次尝试`);
    if (s.current_try) parts.push(`正在尝试 ${s.current_try}`);
    else if (s.next_attempt_at) parts.push(`下一轮 ${fmtDuration((s.next_attempt_at - Date.now()) / 1000)} 后`);
    if (s.started_at) parts.push(`${fmtNear(s.started_at, { today: true })}开始`);
  }
  if (s.last_error) parts.push(`最近错误：${s.last_error}`);
  return parts.join(' · ');
}

/** The grab lines of each account, on 状态 and on 抢机 (the countdown moves). */
function tickOverview() {
  const show = (g, s) => {
    const text = grabText(s);
    if (g.textContent !== text) g.textContent = text;
    g.hidden = !text;
    g.classList.toggle('error-text', !isGrabbing(s) && !!s.last_error);
  };
  document.querySelectorAll('#acct-list .acct-item').forEach((el) => show(el.querySelector('.acct-grab'), state.statuses[el.dataset.id] || {}));
  document.querySelectorAll('#grab-accounts .grab-acct').forEach((el) => show(el.querySelector('.grab-line'), state.statuses[el.dataset.id] || {}));
}

// ---------- 抢机: one start and stop for every account, under the candidates ----------

/** A candidate row in words: "GPU A100（高内存）", "TPU v6e1", "CPU". */
function candLabel(c) {
  const base = c.kind === 'gpu' ? `GPU ${c.model}` : c.kind === 'tpu' ? `TPU ${c.model}` : 'CPU';
  return c.high_mem ? `${base}（高内存）` : base;
}

/** The candidate rows an account grabs with, in their order. */
function candidatesFor(id) {
  return ((state.config && state.config.candidates) || []).filter((c) => c.enabled && c.account === id);
}

/** The default account's id: an old row without an account is its (as on the panel). */
const defaultAccountId = () => (state.accounts.find((a) => a.is_default) || state.accounts[0] || { id: 'default' }).id;

/** The accounts 开始抢机 starts: each with candidate rows, not grabbing already. */
const grabbable = () => state.accounts.filter((a) => candidatesFor(a.id).length && !isGrabbing(state.statuses[a.id]));

/** Under the candidates: 开始抢机 / 停止抢机 for all, and for each account what it grabs, its state and compute units. */
function renderGrab() {
  const known = state.loaded.status;
  $('#btn-grab-start').disabled = !known || !grabbable().length;
  $('#btn-grab-stop').disabled = !state.accounts.some((a) => isGrabbing(state.statuses[a.id]));
  const box = $('#grab-accounts');
  const old = new Map(Array.from(box.children).map((x) => [x.dataset.id, x]));
  state.accounts.forEach((a, i) => {
    let row = old.get(a.id);
    old.delete(a.id);
    if (!row) {
      row = el('div', 'acct-item grab-acct');
      row.dataset.id = a.id;
      const head = el('div', 'acct-head');
      head.append(el('span', 'acct-name'), el('span', 'badge acct-phase'));
      row.append(head, el('p', 'small grab-plan'), el('p', 'small grab-line'), el('p', 'small grab-cu'));
      row.querySelector('.grab-line').hidden = true;
    }
    if (box.children[i] !== row) box.insertBefore(row, box.children[i] || null);
    const s = state.statuses[a.id] || {};
    row.querySelector('.acct-name').textContent = a.name;
    const badge = row.querySelector('.acct-phase');
    badge.className = `badge acct-phase ${s.phase || 'idle'}`;
    badge.textContent = known ? phaseText(s) : '加载中…';
    const rows = candidatesFor(a.id);
    const plan = row.querySelector('.grab-plan');
    plan.textContent = rows.length ? `会抢：${rows.map(candLabel).join(' → ')}` : '没有分到机型，「开始抢机」不会让它抢';
    plan.classList.toggle('none', !rows.length);
    const u = state.usage[a.id];
    const cu = row.querySelector('.grab-cu');
    cu.textContent = usageLine(a.id);
    cu.classList.toggle('error-text', !!(u && !u.ok));
  });
  old.forEach((x) => x.remove());
}

$('#btn-grab-start').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  // what was just typed into the settings counts for this grab; a failed save has said why
  try { await flushSave('task'); } catch (_) { return; }
  const go = grabbable();
  if (!go.length) {
    toast('没有可以开始的账号：先在上面的列表里给账号分一行机型', 'error');
    return;
  }
  const names = (list) => list.map((a) => `「${a.name}」`).join('、');
  const more = go.filter((a) => machinesOf(a.id).length);
  if (more.length && !(await memConfirm(`${more.map((a) => `「${a.name}」已经持有 ${machinesOf(a.id).length} 台机器`).join('，')}，这次会再抢一台；已有的机器继续保活，每台机器都消耗它所属账号的计算单元。一起开始的账号：${names(go)}。继续吗？`, { okText: '开始抢机' }))) return;
  const failed = [];
  for (const a of go) {
    // the panel grabs one more only when told so, so that an out-of-date page cannot do it by accident
    try { await api('POST', accApi(a.id, `/task/start${machinesOf(a.id).length ? '?another=true' : ''}`)); } catch (err) { failed.push([a, err.message]); }
  }
  const started = go.filter((a) => !failed.some(([f]) => f === a));
  if (failed.length) toast(`${started.length ? `已开始：${names(started)}。` : ''}没有开始：${failed.map(([f, m]) => `「${f.name}」：${m}`).join('；')}`, 'error');
  else toast(`已开始抢机：${names(go)}`, 'success');
}));

$('#btn-grab-stop').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  const on = state.accounts.filter((a) => isGrabbing(state.statuses[a.id]));
  if (!on.length) return;
  if (on.some((a) => state.statuses[a.id].current_try)
      && !(await memConfirm('有申请正在进行，停止会中断它（程序会检查是否已经分配到机器）。确定停止？'))) return;
  const failed = [];
  for (const a of on) {
    try { await api('POST', accApi(a.id, '/task/stop')); } catch (err) { failed.push(`「${a.name}」：${err.message}`); }
  }
  if (failed.length) toast(`没有停下：${failed.join('；')}`, 'error');
  else toast(`已停止抢机：${on.map((a) => `「${a.name}」`).join('、')}`);
}));

/**
 * The block of one held machine, short enough for several to fit in the card: its model,
 * session name and account with the link to its Colab page, two lines of facts, and the
 * buttons that act on it alone.
 */
function machineBlock(account, name) {
  const make = (tag, cls, text) => {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text) x.textContent = text;
    return x;
  };
  const el = make('div', 'held-item');
  el.dataset.key = machineKey(account, name);
  el.setAttribute('role', 'group');
  const link = make('a', 'held-url');
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const head = make('div', 'held-head');
  head.append(make('span', 'held-label'), make('span', 'held-name mono', name), make('span', 'held-acc'), link);
  // a fact is a few short parts; the style sheet puts a dot between those that say something
  const dl = make('dl', 'kv');
  const fact = (label, ...parts) => {
    const dd = make('dd');
    dd.append(...parts.map((cls) => make('span', cls)));
    dl.append(make('dt', '', label), dd);
  };
  fact('已持有', 'held-since', 'held-got');
  fact('保活', 'held-keepalive', 'held-fail error-text', 'held-last', 'held-next');
  // the plugins deployed there, a part each (renderMachines fills it in)
  dl.append(make('dt', 'held-plugins-dt', '插件'), make('dd', 'held-plugins'));
  // what the GPU really holds now, from the monitoring probe (shown only while it reports)
  dl.append(make('dt', 'held-vram-dt', '显存'), make('dd', 'held-vram'));

  const btn = (text, cls, title) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    if (title) b.title = title;
    return b;
  };
  const deploy = btn('部署插件', 'primary small held-deploy');
  deploy.addEventListener('click', (e) => withBusy(e.target, () => plugDeployDialog(account, name)));
  const release = btn('释放机器', 'danger small');
  const toggle = btn('停止保活', 'small held-toggle', '停止后机器仍保留，但空闲时可能被 Colab 回收');
  const forget = btn('仅从面板移除', 'ghost small', '不调用 colab stop，只从面板移除');
  const held = () => machinesOf(account).find((m) => m.name === name);
  release.addEventListener('click', (e) => withBusy(e.target, async () => {
    const m = held();
    if (!(await memConfirm(`确定释放 ${name}${m ? `（${m.label}）` : ''}？释放后需要重新抢。`))) return;
    const r = await api('POST', accApi(account, '/held/release'), { name, force: false });
    toast(r.message, 'success');
  }));
  toggle.addEventListener('click', (e) => withBusy(e.target, async () => {
    const m = held();
    const on = !(m && m.keepalive_active);
    await api('POST', accApi(account, '/held/keepalive'), { name, on });
    toast(on ? `已开始为 ${name} 保活` : `已停止为 ${name} 保活，机器仍保留`);
  }));
  forget.addEventListener('click', (e) => withBusy(e.target, async () => {
    if (!(await memConfirm(`只把 ${name} 从面板移除，不会调用 colab stop。如果机器还在运行，会继续消耗计算单元。确定？`))) return;
    const r = await api('POST', accApi(account, '/held/release'), { name, force: true });
    toast(r.message);
  }));
  const buttons = document.createElement('div');
  buttons.className = 'row';
  buttons.append(deploy, release, toggle, forget);
  el.append(head, dl, buttons);
  return el;
}

/** One block for each held machine of every account. A block stays across updates, so a redraw never takes a click away. */
function renderMachines(list) {
  const box = $('#held-list');
  const empty = $('#held-empty');
  empty.classList.toggle('hidden', list.length > 0);
  const none = state.loaded.status ? '暂无' : '加载中…';
  if (empty.textContent !== none) empty.textContent = none;
  const old = new Map(Array.from(box.children).map((el) => [el.dataset.key, el]));
  list.forEach((m, i) => {
    const key = machineKey(m.account, m.name);
    const el = old.get(key) || machineBlock(m.account, m.name);
    old.delete(key);
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const tag = accountTag(m.account);
    el.setAttribute('aria-label', [m.label, m.name, tag].filter(Boolean).join(' '));
    el.querySelector('.held-label').textContent = m.label;
    el.querySelector('.held-acc').textContent = tag;
    // the address is long and tells nothing by itself: the link says where it leads instead
    const a = el.querySelector('.held-url');
    if (m.url) { a.href = m.url; a.textContent = '打开 Colab ↗'; } else { a.removeAttribute('href'); a.textContent = '链接未获取到'; }
    el.querySelector('.held-got').title = `获得时间 ${fmtTime(m.since)}`;
    el.querySelector('.held-keepalive').textContent = m.keepalive_active ? '运行中' : '未运行';
    el.querySelector('.held-fail').textContent = m.keepalive_failures ? `连续失败 ${m.keepalive_failures} 次` : '';
    el.querySelector('.held-toggle').textContent = m.keepalive_active ? '停止保活' : '恢复保活';
    renderHeldPlugins(el, m.account, m.name);
  });
  old.forEach((el) => el.remove());
  tickMachines();
}

/** The 插件 line of a held machine's block: each plugin deployed there and how it is. */
function renderHeldPlugins(block, account, session) {
  const dd = block.querySelector('.held-plugins');
  const known = !!state.machines;
  dd.hidden = !known;
  block.querySelector('.held-plugins-dt').hidden = !known;
  if (!known) return;
  const m = machineOf(account, session);
  // one entry per plugin: the state in a span, then (as the state calls for) step and progress, the
  // last error line, and the button to its web UI
  const parts = m && m.instances.length
    ? m.instances.map((i) => ({
      text: `${i.name} ${instancePhaseText(i)}`,
      bad: i.phase === 'failed' || (i.phase === 'ready' && !i.connected),
      plugin: i.plugin,
      step: i.phase === 'deploying' ? (i.step || '') : '',
      progress: i.phase === 'deploying' ? i.progress : undefined,
      deploying: i.phase === 'deploying',
      error: i.phase === 'failed' ? (i.error || '').split('\n').map((l) => l.trim()).filter(Boolean).pop() || '' : '',
      url: i.phase === 'ready' && i.connected ? i.url || '' : '',
    }))
    : [];
  const sig = JSON.stringify(parts);
  if (dd.dataset.sig !== sig) {
    dd.dataset.sig = sig;
    dd.textContent = '';
    if (!parts.length) dd.appendChild(el('span', 'muted', '未部署'));
    parts.forEach((p) => {
      const row = el('div', 'held-inst');
      const line = el('div', 'held-inst-line');
      line.appendChild(el('span', p.bad ? 'error-text' : '', p.text));
      if (p.url) {
        line.appendChild(makeButton('打开界面', 'small ghost', () => window.open(p.url, '_blank', 'noopener')));
      }
      row.appendChild(line);
      if (p.deploying) {
        const step = el('div', 'held-inst-step small');
        step.append(el('small', '', p.step || '部署中'), el('small', 'muted', p.progress != null ? `${Math.round(p.progress)}%` : ''));
        const meter = el('div', `meter held-inst-meter${p.progress == null ? ' busy' : ''}`);
        const fill = el('div', 'fill');
        fill.style.width = `${p.progress != null ? p.progress : 100}%`;
        meter.appendChild(fill);
        row.append(step, meter);
      }
      if (p.error) row.appendChild(el('div', 'held-inst-error error-text small', `部署失败：${p.error}`));
      dd.appendChild(row);
    });
  }
  renderHeldVram(block, account, session);
}

/**
 * The GPU memory in use on a machine now, from its monitoring probe: { used, total } in GB, or null
 * while the probe reports nothing (not installed, no GPU, or silent for a while).
 */
function liveVram(account, session) {
  const v = state.probe[account];
  const pm = v && v.machines.find((x) => x.session === session);
  const last = pm && pm.samples && pm.samples[pm.samples.length - 1];
  const g = last && last.gpus && last.gpus[0];
  if (!g || g.mem_used == null) return null;
  // a probe that went quiet says nothing about now
  const fresh = Math.max(90000, (v.interval_secs || 15) * 4000);
  if (last.ts && Date.now() - last.ts > fresh) return null;
  return { used: g.mem_used / 1024, total: g.mem_total ? g.mem_total / 1024 : null };
}

/** The 显存 line of a held machine's block: what is really in use. */
function renderHeldVram(block, account, session) {
  const live = liveVram(account, session);
  const dd = block.querySelector('.held-vram');
  const dt = block.querySelector('.held-vram-dt');
  dd.hidden = dt.hidden = !live;
  if (!live) return;
  const text = `实际占用 ${fmtNum(live.used, 1)}${live.total ? ` / ${fmtNum(live.total, 1)}` : ''} GB`;
  if (dd.firstChild && dd.firstChild.textContent === text) return;
  dd.textContent = '';
  dd.appendChild(el('span', '', text));
  dd.title = '监控探针测得的显存占用';
}

/** The probe's figures move without any other event: the live memory shown follows them. */
function updateLiveVram() {
  document.querySelectorAll('#held-list .held-item').forEach((b) => {
    const [account, ...rest] = b.dataset.key.split('/');
    renderHeldVram(b, account, rest.join('/'));
  });
  if (typeof pmLiveFill === 'function') document.querySelectorAll('#pm-list .pm-machine').forEach(pmLiveFill);
}

/**
 * What the clock moves: how long a machine has been held, when its next keep-alive is due, and
 * the moments written against today ("今天 18:24" is "昨天 18:24" after midnight).
 */
function tickMachines() {
  const list = allMachines();
  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  document.querySelectorAll('#held-list .held-item').forEach((el) => {
    const m = list.find((x) => machineKey(x.account, x.name) === el.dataset.key);
    if (!m) return;
    set(el.querySelector('.held-since'), fmtDuration((Date.now() - m.since) / 1000));
    set(el.querySelector('.held-got'), `${fmtNear(m.since, { today: true })} 获得`);
    set(el.querySelector('.held-last'), m.last_keepalive ? `上次成功 ${fmtNear(m.last_keepalive, { seconds: true })}` : '');
    set(el.querySelector('.held-next'), m.keepalive_active && m.next_keepalive_at
      ? `下次 ${fmtDuration((m.next_keepalive_at - Date.now()) / 1000)} 后` : '');
  });
  updateLiveVram();
}

setInterval(() => { tickOverview(); tickMachines(); }, 1000);

// ---------- compute units (each account's own) ----------

function fmtNum(v, digits = 2) {
  return Number(v).toLocaleString(undefined, { maximumFractionDigits: digits });
}

function fmtHours(h) {
  if (h >= 48) return `约 ${fmtNum(h / 24, 1)} 天`;
  if (h >= 1) return `约 ${fmtNum(h, 1)} 小时`;
  return `约 ${Math.max(1, Math.round(h * 60))} 分钟`;
}

async function loadUsage() {
  const data = await api('GET', '/api/usage');
  state.usageInterval = data.interval_mins;
  data.accounts.forEach((e) => {
    if (e.usage) state.usage[e.account] = e.usage;
  });
  state.loaded.usage = true;
  const sel = $('#usage-interval');
  if (![...sel.options].some((o) => Number(o.value) === data.interval_mins)) {
    const o = document.createElement('option');
    o.value = String(data.interval_mins);
    o.textContent = `每 ${data.interval_mins} 分钟`;
    sel.appendChild(o);
  }
  sel.value = String(data.interval_mins);
  if (sel._mem) sel._mem.refresh();
  renderUsage();
}

/** An account's compute units, in one line of its block. */
function usageLine(id) {
  const u = state.usage[id];
  if (!u && !state.loaded.usage) return '余额：加载中…';
  if (!u) return state.usageInterval ? '余额：等待第一次查询…' : '余额：自动刷新已关闭，点「刷新余额」查询';
  if (!u.ok) return u.auth_required ? '未登录：点「登录与凭证」登录这个账号' : `余额查询失败：${u.error || '-'}`;
  const parts = [`余额 ${fmtNum(u.balance)} CU`];
  if (u.rate != null) parts.push(`每小时消耗 ${fmtNum(u.rate)}`);
  parts.push(u.rate > 0 ? `按当前消耗可用${fmtHours(u.balance / u.rate)}` : '未在消耗');
  if (u.active != null) parts.push(`活动中的机器 ${u.active} 台`);
  return parts.join(' · ');
}

/** The compute units in the account blocks, and when they were last queried. */
function renderUsage() {
  renderOverview();
  const times = Object.values(state.usage).map((u) => u && u.updated_at).filter(Boolean);
  const auto = state.usageInterval ? `每 ${state.usageInterval} 分钟自动刷新` : '自动刷新已关闭';
  $('#u-meta').textContent = times.length ? `余额更新于 ${new Date(Math.max(...times)).toLocaleString()}，${auto}` : auto;
}

$('#usage-interval').addEventListener('change', async (e) => {
  const mins = Number(e.target.value);
  try {
    const r = await api('PUT', '/api/usage/settings', { interval_mins: mins });
    state.usageInterval = r.interval_mins;
    renderUsage();
    toast(mins ? `已设置为每 ${mins} 分钟自动刷新` : '已关闭自动刷新', 'success');
  } catch (err) {
    toast(err.message, 'error');
    loadUsage().catch(() => {});
  }
});

$('#btn-usage-refresh').addEventListener('click', (e) => withBusy(e.target, async () => {
  await Promise.all(state.accounts.map(async (a) => {
    try {
      state.usage[a.id] = (await api('POST', accApi(a.id, '/usage/refresh'))).usage;
    } catch (_) { /* its block shows the last result */ }
  }));
  renderUsage();
}));

// ---------- machine monitoring (probes on the held machines and on external ones) ----------

const GIB = 1073741824;
const SPARK_H = 44;
const SPARK_PAD = 5;

/**
 * Sparklines are drawn at their box's pixel width, so redraw one whenever that box
 * changes size: tiles added or removed (the grid re-flows its columns), the window
 * resized, or the card shown after being hidden.
 */
const sparkResize = typeof ResizeObserver === 'function'
  ? new ResizeObserver((entries) => entries.forEach((en) => {
    const tile = en.target.closest('.mon-tile');
    if (tile && tile._spark && en.target.isConnected) drawSpark(tile);
  }))
  : null;

function dropTile(tile) {
  if (sparkResize) sparkResize.unobserve(tile.querySelector('.spark'));
  tile.remove();
}

function clearTiles() {
  Array.from($('#mon-grid').children).forEach(dropTile);
}

async function loadProbeSettings() {
  let cfg = await api('GET', '/api/probe/settings');
  const host = location.hostname;
  const local = host === 'localhost' || host.startsWith('127.') || host === '[::1]';
  // the probe reports to the address the panel is opened from
  if (!cfg.public_url && location.protocol === 'https:' && !local) {
    try { cfg = await api('PUT', '/api/probe/settings', { ...cfg, public_url: location.origin }); } catch (_) { /* keep */ }
  }
  state.probeCfg = cfg;
  $('#probe-auto').checked = cfg.auto_install;
  const sel = $('#probe-interval');
  if (![...sel.options].some((o) => Number(o.value) === cfg.interval_secs)) {
    const o = document.createElement('option');
    o.value = String(cfg.interval_secs);
    o.textContent = `${cfg.interval_secs} 秒`;
    sel.appendChild(o);
  }
  sel.value = String(cfg.interval_secs);
  if (sel._mem) sel._mem.refresh();
  $('#btn-probe-install').title = cfg.public_url ? `上报地址：${cfg.public_url}/api/probe` : '';
  renderMonitor();
}

async function saveProbeSettings(patch) {
  try {
    state.probeCfg = await api('PUT', '/api/probe/settings', { ...state.probeCfg, ...patch });
    toast('已保存', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
  loadProbeSettings().catch(() => {});
}

$('#probe-auto').addEventListener('change', (e) => saveProbeSettings({ auto_install: e.target.checked }));
$('#probe-interval').addEventListener('change', (e) => saveProbeSettings({ interval_secs: Number(e.target.value) }));

async function loadProbe() {
  const ids = state.accounts.map((a) => a.id);
  const views = await Promise.all(ids.map((id) => api('GET', accApi(id, '/probe')).catch(() => null)));
  ids.forEach((id, i) => { if (views[i]) state.probe[id] = views[i]; });
  state.loaded.probe = true;
  renderMonitor();
}

/** The probe settings the accounts' views share (interval, how long an external machine may be silent). */
const probeShared = () => Object.values(state.probe).find(Boolean) || null;
const monKey = (m) => machineKey(m.account, m.session);
/** Whether the panel holds this monitored machine (and so installs its probe itself). */
const panelHolds = (m) => !!m && machinesOf(m.account).some((h) => h.name === m.session);

/**
 * The machines of the monitoring card, of every account: those with a probe, and the held
 * ones that have none yet (`absent`), so that each of them can get one. Held machines first.
 */
function monMachines() {
  const list = [];
  state.accounts.forEach((a) => {
    const v = state.probe[a.id];
    (v ? v.machines : []).forEach((m) => list.push({ ...m, account: a.id }));
    machinesOf(a.id).forEach((h) => {
      if (!list.some((m) => m.account === a.id && m.session === h.name)) {
        list.push({ session: h.name, account: a.id, external: false, installed: false, installing: false, error: null, samples: [], absent: true });
      }
    });
  });
  const rank = (m) => (panelHolds(m) ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b));
}

/** The machine shown in the card: the user's pick, else the first held machine, else the first one. */
function selectedMachine() {
  const list = monMachines();
  return list.find((m) => monKey(m) === state.monSel) || list[0] || null;
}

/** true / false = reporting / silent; null = no report yet. */
function machineOnline(m, interval) {
  const last = m.samples && m.samples[m.samples.length - 1];
  if (!last) return null;
  return (Date.now() - last.ts) / 1000 <= Math.max(45, 3 * (interval || 15));
}

$('#btn-probe-install').addEventListener('click', (e) => withBusy(e.target, async () => {
  const m = selectedMachine();
  if (!panelHolds(m)) throw new Error('请先选中一台面板持有的机器');
  const r = await api('POST', accApi(m.account, `/probe/install?session=${encodeURIComponent(m.session)}`));
  toast(r.message, 'success');
}));

/** Show the install snippet for a machine the panel did not create. */
function showInstallCode(name, code) {
  openModal((box, close) => {
    box.classList.add('modal-wide');
    const title = document.createElement('h2');
    title.textContent = `监控 ${name}`;
    const msg = document.createElement('p');
    msg.className = 'modal-msg';
    msg.textContent = '在这台机器上运行下面的代码（Colab notebook 单元格，或 colab exec -s 会话名）。令牌只显示这一次。';
    const pre = document.createElement('pre');
    pre.className = 'output code modal-code';
    pre.textContent = code;
    box.append(title, msg, pre);
    const { cancel, ok } = modalButtons(box, '复制代码', '完成', 'primary');
    cancel.addEventListener('click', () => copyText(code));
    box.addEventListener('submit', (ev) => { ev.preventDefault(); close(); });
    return ok;
  }, () => {});
}

$('#btn-probe-external').addEventListener('click', (e) => withBusy(e.target, async () => {
  const name = await memPrompt('监控其他机器', { placeholder: '名称，例如这台机器的会话名', maxLength: 64 });
  if (!name) return;
  // a machine the panel did not grab belongs to no account: its probe is kept with the default one
  const owner = (state.accounts.find((a) => a.is_default) || state.accounts[0]).id;
  const r = await api('POST', accApi(owner, '/probe/external'), { name });
  state.monSel = machineKey(owner, name);
  showInstallCode(name, r.code);
}));

$('#btn-probe-stop').addEventListener('click', (e) => withBusy(e.target, async () => {
  const m = selectedMachine();
  if (!m) return;
  if (!(await memConfirm(`停止监控 ${m.session}？探针会在下一次上报时退出，已保存的历史数据不受影响。`, { okText: '停止监控' }))) return;
  await api('POST', accApi(m.account, '/probe/stop'), { session: m.session });
  toast(`已停止监控 ${m.session}`);
}));

function fmtAgo(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec} 秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
  return `${Math.floor(sec / 3600)} 小时前`;
}

const fmtPct = (v) => (v == null ? '-' : `${Math.round(v)}%`);
const fmtGb = (bytes) => (bytes == null ? '-' : (bytes / GIB).toFixed(1));

function setMonState(kind, text) {
  const el = $('#mon-state');
  el.className = `mon-state ${kind}`;
  el.textContent = text;
}

/** Machine switcher, shown when more than one machine is monitored. */
function renderMachinePicker() {
  const box = $('#mon-machines');
  const list = monMachines();
  box.textContent = '';
  box.hidden = list.length < 2;
  if (list.length < 2) return;
  const sel = selectedMachine();
  list.forEach((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    const active = !!sel && monKey(sel) === monKey(m);
    b.className = `mon-machine${active ? ' active' : ''}`;
    b.dataset.key = monKey(m);
    b.setAttribute('aria-pressed', String(active));
    const dot = document.createElement('span');
    dot.className = 'dot';
    b.appendChild(dot);
    const held = machinesOf(m.account).find((h) => h.name === m.session);
    machineButtonText(b, m.session, held ? held.label : '', held ? accountTag(m.account) : '外部');
    b.addEventListener('click', () => {
      state.monSel = monKey(m);
      document.querySelectorAll('#mon-grid .mon-tile').forEach((t) => { t._hover = null; });
      renderMonitor();
    });
    box.appendChild(b);
  });
  updatePickerDots();
}

function updatePickerDots() {
  const list = monMachines();
  document.querySelectorAll('#mon-machines .mon-machine').forEach((b) => {
    const m = list.find((x) => monKey(x) === b.dataset.key);
    const v = m && state.probe[m.account];
    const on = m ? machineOnline(m, v ? v.interval_secs : 15) : null;
    b.querySelector('.dot').className = `dot ${on == null ? '' : on ? 'on' : 'off'}`;
    b.title = on == null ? '还没有上报' : on ? '正在上报' : '已离线';
  });
}

/** Online/offline line and status chip, refreshed every second. */
function tickMonitor() {
  if (monLoading()) return;
  updatePickerDots();
  const m = selectedMachine();
  const v = m && state.probe[m.account];
  if (!v || !m.installed) return;
  const samples = m.samples || [];
  const last = samples[samples.length - 1];
  if (!last) return;
  const age = (Date.now() - last.ts) / 1000;
  const limit = Math.max(45, 3 * (v.interval_secs || 15));
  if (m.installing) setMonState('running', '安装中…');
  else if (age > limit) setMonState('err', '离线');
  else setMonState('ok', '运行中');
  const who = `${m.session}${panelHolds(m) ? '' : '（外部）'} · `;
  // the panel does not learn that a machine it did not create was reclaimed: silent long enough, it leaves the list
  const forget = m.external && v.external_forget_secs ? `；离线满 ${Math.round(v.external_forget_secs / 60)} 分钟会自动移除` : '';
  $('#mon-updated').textContent = who + (age > limit
    ? `${fmtAgo(age)}收到最后一次上报，探针可能已停止${forget}`
    : `最近上报 ${fmtAgo(age)} · 每 ${v.interval_secs} 秒`);
}
setInterval(tickMonitor, 1000);

/** The card's first answers (which machines are held, which have a probe, its settings) are still on their way. */
function monLoading() {
  return !state.loaded.status || !state.loaded.probe || !state.probeCfg;
}

function renderMonitor() {
  if (monLoading()) {
    $('#btn-probe-install').hidden = true;
    $('#btn-probe-stop').hidden = true;
    $('#mon-machines').hidden = true;
    setMonState('', '-');
    $('#mon-empty').textContent = '加载中…';
    $('#mon-empty').classList.remove('hidden');
    $('#mon-body').classList.add('hidden');
    return;
  }
  const m = selectedMachine();
  const v = m ? state.probe[m.account] : probeShared();
  // the probe of a held machine is installed from here; an external one gets new install code instead
  const ours = panelHolds(m);
  const btn = $('#btn-probe-install');
  btn.hidden = !ours;
  btn.disabled = !ours || !!m.installing;
  btn.textContent = ours && m.installed ? '重装探针' : '安装探针';
  btn.title = ours ? `${m.installed ? '重装' : '安装'} ${m.session} 的探针` : '';
  const stop = $('#btn-probe-stop');
  stop.hidden = !m || !!m.absent;
  stop.title = m ? `停止监控 ${m.session}` : '';
  renderMachinePicker();
  const empty = $('#mon-empty');
  const body = $('#mon-body');
  const showEmpty = (text) => {
    empty.textContent = text;
    empty.classList.remove('hidden');
    body.classList.add('hidden');
  };
  if (!m) {
    setMonState('', '没有机器');
    showEmpty('没有持有的机器，也没有在监控其他机器');
    return;
  }
  if (m.absent) {
    setMonState('', '未安装');
    showEmpty(!(state.probeCfg && state.probeCfg.public_url) ? '用域名打开面板后才能安装探针'
      : allMachines().length > 1 ? `还没有在 ${m.session} 上安装探针` : '还没有安装探针');
    return;
  }
  if (!m.installed && !m.installing) {
    setMonState('err', '安装失败');
    showEmpty(m.error || '安装失败');
    return;
  }
  const samples = m.samples || [];
  if (!samples.length) {
    setMonState('running', m.installing ? '安装中…' : '等待上报');
    showEmpty(panelHolds(m) ? '等待第一次上报…' : `等待外部机器 ${m.session} 第一次上报…`);
    return;
  }
  empty.classList.add('hidden');
  body.classList.remove('hidden');
  renderTiles(samples, (v && v.interval_secs) || 15);
  if (!$('#mon-table-wrap').classList.contains('hidden')) renderMonTable(samples);
  tickMonitor();
}

/** Metric tiles for the latest sample; a sparkline covers the last 30 minutes. */
function tileDefs(samples, interval) {
  const windowed = samples.slice(-Math.max(2, Math.ceil(1800 / interval)));
  const last = samples[samples.length - 1];
  const g = last.gpus && last.gpus[0];
  const series = (fn) => ({ values: windowed.map(fn), times: windowed.map((s) => s.ts) });
  const defs = [];
  if (g) {
    defs.push({
      key: 'gpu', label: 'GPU 利用率', value: fmtPct(g.util),
      sub: [g.name, g.temp != null ? `${Math.round(g.temp)}°C` : null, g.power != null ? `${Math.round(g.power)} W` : null]
        .filter(Boolean).join(' · ') + (last.gpus.length > 1 ? ` · 共 ${last.gpus.length} 块` : ''),
      spark: { ...series((s) => (s.gpus[0] ? s.gpus[0].util : null)), max: 100, fmt: fmtPct },
    });
    if (g.mem_total) {
      defs.push({
        key: 'vram', label: '显存', value: `${(g.mem_used / 1024).toFixed(1)} / ${(g.mem_total / 1024).toFixed(1)} GB`,
        ratio: g.mem_used / g.mem_total,
        spark: { ...series((s) => (s.gpus[0] ? s.gpus[0].mem_used / 1024 : null)), max: g.mem_total / 1024, fmt: (x) => `${x.toFixed(1)} GB` },
      });
    }
  }
  defs.push({
    key: 'cpu', label: 'CPU', value: fmtPct(last.cpu),
    sub: `${last.cores == null ? '-' : last.cores} 核 · 负载 ${last.load1 == null ? '-' : last.load1}`,
    spark: { ...series((s) => s.cpu), max: 100, fmt: fmtPct },
  });
  if (last.mem_total) {
    defs.push({
      key: 'ram', label: '内存', value: `${fmtGb(last.mem_used)} / ${fmtGb(last.mem_total)} GB`,
      ratio: last.mem_used / last.mem_total,
      spark: { ...series((s) => (s.mem_used == null ? null : s.mem_used / GIB)), max: last.mem_total / GIB, fmt: (x) => `${x.toFixed(1)} GB` },
    });
  }
  if (last.disk_total) {
    defs.push({
      key: 'disk', label: '磁盘', value: `${fmtGb(last.disk_used)} / ${fmtGb(last.disk_total)} GB`,
      ratio: last.disk_used / last.disk_total,
    });
  }
  return defs;
}

function renderTiles(samples, interval) {
  const grid = $('#mon-grid');
  const defs = tileDefs(samples, interval);
  const keys = defs.map((d) => d.key);
  Array.from(grid.children).forEach((el) => { if (!keys.includes(el.dataset.key)) dropTile(el); });
  // Place every tile first, then draw: a sparkline takes its tile's width, and the
  // auto-fit grid only has its final column widths once all tiles are in it (a lone
  // tile spans the whole row).
  const tiles = defs.map((d, i) => {
    let tile = Array.from(grid.children).find((el) => el.dataset.key === d.key);
    if (!tile) tile = makeTile(d.key);
    if (grid.children[i] !== tile) grid.insertBefore(tile, grid.children[i] || null);
    return tile;
  });
  defs.forEach((d, i) => fillTile(tiles[i], d));
}

function makeTile(key) {
  const tile = document.createElement('div');
  tile.className = 'mon-tile';
  tile.dataset.key = key;
  const k = document.createElement('span'); k.className = 'k';
  const v = document.createElement('span'); v.className = 'v';
  const meterRow = document.createElement('div'); meterRow.className = 'meter-row';
  const meter = document.createElement('div'); meter.className = 'meter';
  meter.setAttribute('role', 'meter');
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', '100');
  const fill = document.createElement('div'); fill.className = 'fill';
  meter.appendChild(fill);
  const note = document.createElement('span'); note.className = 'meter-note';
  meterRow.append(meter, note);
  const spark = document.createElement('div'); spark.className = 'spark'; spark.tabIndex = 0;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  const tip = document.createElement('div'); tip.className = 'spark-tip'; tip.hidden = true;
  spark.append(svg, tip);
  if (sparkResize) sparkResize.observe(spark);
  const sub = document.createElement('span'); sub.className = 'sub';
  tile.append(k, v, meterRow, spark, sub);
  tile._hover = null;

  const indexAt = (clientX) => {
    const n = tile._spark ? tile._spark.values.length : 0;
    if (n < 2) return n - 1;
    const r = spark.getBoundingClientRect();
    const t = (clientX - r.left - SPARK_PAD) / Math.max(1, r.width - 2 * SPARK_PAD);
    return Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))));
  };
  spark.addEventListener('pointermove', (e) => { tile._hover = indexAt(e.clientX); drawSpark(tile); });
  spark.addEventListener('pointerleave', () => { if (document.activeElement !== spark) { tile._hover = null; drawSpark(tile); } });
  spark.addEventListener('focus', () => { if (tile._spark) { tile._hover = tile._spark.values.length - 1; drawSpark(tile); } });
  spark.addEventListener('blur', () => { tile._hover = null; drawSpark(tile); });
  spark.addEventListener('keydown', (e) => {
    if (!tile._spark || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const n = tile._spark.values.length;
    const cur = tile._hover == null ? n - 1 : tile._hover;
    tile._hover = Math.min(n - 1, Math.max(0, cur + (e.key === 'ArrowRight' ? 1 : -1)));
    drawSpark(tile);
  });
  return tile;
}

function fillTile(tile, d) {
  tile.querySelector('.k').textContent = d.label;
  tile.querySelector('.v').textContent = d.value;
  const sub = tile.querySelector('.sub');
  sub.textContent = d.sub || '';
  sub.title = d.sub || '';
  sub.hidden = !d.sub;
  const row = tile.querySelector('.meter-row');
  if (d.ratio != null && Number.isFinite(d.ratio)) {
    const pct = Math.min(100, Math.max(0, d.ratio * 100));
    const level = pct >= 95 ? 'crit' : pct >= 80 ? 'warn' : '';
    const meter = row.querySelector('.meter');
    meter.className = `meter ${level}`;
    meter.setAttribute('aria-valuenow', String(Math.round(pct)));
    meter.setAttribute('aria-label', `${d.label}已用 ${Math.round(pct)}%`);
    meter.querySelector('.fill').style.width = `${pct}%`;
    row.querySelector('.meter-note').textContent = level === 'crit' ? '接近上限' : level === 'warn' ? '偏高' : `${Math.round(pct)}%`;
    row.hidden = false;
  } else {
    row.hidden = true;
  }
  const spark = tile.querySelector('.spark');
  if (d.spark) {
    tile._spark = d.spark;
    if (tile._hover != null && tile._hover >= d.spark.values.length) tile._hover = d.spark.values.length - 1;
    spark.hidden = false;
    spark.setAttribute('aria-label', `${d.label}最近 30 分钟趋势，当前 ${d.value}，用左右方向键查看各时间点`);
    drawSpark(tile);
  } else {
    tile._spark = null;
    spark.hidden = true;
  }
}

/** Set an attribute of a chart's element. A colour that is a variable of the stylesheet goes into the
 *  element's style, where it follows the theme. */
function svgSet(node, key, value) {
  const v = String(value);
  if ((key === 'stroke' || key === 'fill') && v.startsWith('var(')) node.style.setProperty(key, v);
  else node.setAttribute(key, v);
}

/** 2px line in the de-emphasis gray, latest point in the accent; hover = crosshair + tooltip. */
function drawSpark(tile) {
  const sp = tile._spark;
  const box = tile.querySelector('.spark');
  const svg = box.querySelector('svg');
  const tip = box.querySelector('.spark-tip');
  const svgNS = 'http://www.w3.org/2000/svg';
  svg.textContent = '';
  if (!sp || !sp.values.length) { tip.hidden = true; return; }
  const w = Math.max(80, box.clientWidth || 200);
  const h = SPARK_H;
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const n = sp.values.length;
  const max = sp.max > 0 ? sp.max : 1;
  const x = (i) => (n < 2 ? w - SPARK_PAD : SPARK_PAD + (i / (n - 1)) * (w - 2 * SPARK_PAD));
  const y = (v) => h - SPARK_PAD - (Math.min(max, Math.max(0, v)) / max) * (h - 2 * SPARK_PAD);
  const el = (name, attrs) => {
    const node = document.createElementNS(svgNS, name);
    Object.entries(attrs).forEach(([k, v]) => svgSet(node, k, v));
    svg.appendChild(node);
    return node;
  };
  // recessive baseline
  el('line', { x1: SPARK_PAD, x2: w - SPARK_PAD, y1: h - SPARK_PAD, y2: h - SPARK_PAD, stroke: 'var(--spark-base)', 'stroke-width': 1 });
  // the line, broken where a sample has no value
  let seg = [];
  const flush = () => {
    if (seg.length > 1) {
      el('polyline', { points: seg.join(' '), fill: 'none', stroke: 'var(--spark-line)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    }
    seg = [];
  };
  sp.values.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) { flush(); return; }
    seg.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  flush();
  const dot = (i) => el('circle', { cx: x(i), cy: y(sp.values[i]), r: 4, fill: 'var(--spark-dot)', stroke: 'var(--chart-ring)', 'stroke-width': 2 });
  let lastIdx = n - 1;
  while (lastIdx >= 0 && (sp.values[lastIdx] == null || !Number.isFinite(sp.values[lastIdx]))) lastIdx -= 1;
  const hi = tile._hover;
  if (hi != null && hi >= 0 && hi < n) {
    el('line', { x1: x(hi), x2: x(hi), y1: 1, y2: h - 1, stroke: 'var(--spark-cross)', 'stroke-width': 1 });
    const v = sp.values[hi];
    if (v != null && Number.isFinite(v)) dot(hi);
    tip.textContent = '';
    const strong = document.createElement('strong');
    strong.textContent = v == null || !Number.isFinite(v) ? '无数据' : sp.fmt(v);
    const when = document.createElement('span');
    when.textContent = new Date(sp.times[hi]).toLocaleTimeString();
    tip.append(strong, when);
    tip.style.left = `${Math.min(w - 40, Math.max(40, x(hi)))}px`;
    tip.hidden = false;
  } else {
    tip.hidden = true;
    if (lastIdx >= 0) dot(lastIdx);
  }
}

if (!sparkResize) {
  window.addEventListener('resize', () => {
    document.querySelectorAll('.mon-tile').forEach((tile) => { if (tile._spark) drawSpark(tile); });
  });
}

/** Table view of the latest samples (the accessible twin of the sparklines). */
function renderMonTable(samples) {
  const wrap = $('#mon-table-wrap');
  wrap.textContent = '';
  const rows = samples.slice(-20).reverse();
  const hasGpu = rows.some((s) => s.gpus && s.gpus.length);
  const table = document.createElement('table');
  table.className = 'mon-table';
  const head = ['时间', ...(hasGpu ? ['GPU', '显存 (GB)'] : []), 'CPU', '内存 (GB)', '磁盘 (GB)'];
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  head.forEach((t) => { const th = document.createElement('th'); th.textContent = t; hr.appendChild(th); });
  thead.appendChild(hr);
  const tbody = document.createElement('tbody');
  rows.forEach((s) => {
    const g = s.gpus && s.gpus[0];
    const cells = [
      new Date(s.ts).toLocaleTimeString(),
      ...(hasGpu ? [g ? fmtPct(g.util) : '-', g && g.mem_used != null ? (g.mem_used / 1024).toFixed(1) : '-'] : []),
      fmtPct(s.cpu), fmtGb(s.mem_used), fmtGb(s.disk_used),
    ];
    const tr = document.createElement('tr');
    cells.forEach((c) => { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  wrap.appendChild(table);
}

$('#btn-mon-table').addEventListener('click', (e) => {
  const wrap = $('#mon-table-wrap');
  const open = wrap.classList.toggle('hidden') === false;
  e.target.setAttribute('aria-expanded', String(open));
  e.target.textContent = open ? '收起数据表' : '数据表';
  const m = selectedMachine();
  if (open && m) renderMonTable(m.samples || []);
});

// ---------- monitoring history: trend chart ----------
// The series colours are variables of style.css, one set for each theme: steps of the Memphis hues,
// checked with the dataviz palette validator against the card they are drawn on (white: all checks
// pass, disk is below 3:1 contrast, so the chart always offers a table view; dark: all pass).

const TREND_SERIES = [
  { key: 'gpu', name: 'GPU 利用率', color: 'var(--series-gpu)' },
  { key: 'vram', name: '显存', color: 'var(--series-vram)' },
  { key: 'cpu', name: 'CPU', color: 'var(--series-cpu)' },
  { key: 'mem', name: '内存', color: 'var(--series-mem)' },
  { key: 'disk', name: '磁盘', color: 'var(--series-disk)' },
];
const TREND_RANGES = [['1h', '1 小时'], ['6h', '6 小时'], ['24h', '24 小时'], ['3d', '3 天'], ['7d', '7 天'], ['30d', '30 天']];
const TREND_TICK = { '1h': 600e3, '6h': 3600e3, '24h': 3 * 3600e3, '3d': 12 * 3600e3, '7d': 86400e3, '30d': 5 * 86400e3 };
const TREND_H = 300;
const TREND_M = { left: 46, right: 14, top: 12, bottom: 30 };

const trend = { account: null, session: null, range: '1h', data: null, storage: null, hidden: new Set(), hover: null, box: null, timer: null };

function fmtBucket(ms) {
  const s = ms / 1000;
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${s / 60} 分钟`;
  return `${s / 3600} 小时`;
}

function fmtBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

function pad2(n) { return String(n).padStart(2, '0'); }

function fmtTick(t, range) {
  const d = new Date(t);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (range === '1h' || range === '6h' || range === '24h') return hm;
  if (range === '3d') return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

async function loadTrend() {
  const id = trend.account;
  const q = new URLSearchParams({ range: trend.range });
  if (trend.session) q.set('session', trend.session);
  const r = await api('GET', `/api/accounts/${encodeURIComponent(id)}/metrics?${q}`);
  if (!trend.box || id !== trend.account) return;
  trend.data = r.series;
  trend.storage = r.storage;
  if (!trend.session && r.series.selected) trend.session = r.series.selected;
  renderTrendMachines();
  if (trend.hover != null && trend.hover >= trend.data.points.length) trend.hover = null;
  renderTrend();
}

function scheduleTrendRefresh() {
  clearInterval(trend.timer);
  const every = trend.range === '1h' || trend.range === '6h' ? 30e3 : 300e3;
  trend.timer = setInterval(() => { loadTrend().catch(() => {}); }, every);
}

/** Machine picker in the trend dialog: every machine seen in the range plus the monitored ones. */
function renderTrendMachines() {
  if (!trend.box) return;
  const sel = trend.box.querySelector('.trend-machine');
  const names = new Set();
  (trend.data ? trend.data.sessions : []).forEach((m) => names.add(m.name));
  const v = state.probe[trend.account];
  (v ? v.machines : []).forEach((m) => names.add(m.session));
  if (trend.session) names.add(trend.session);
  sel.textContent = '';
  if (!names.size) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = '暂无机器';
    sel.appendChild(o);
  }
  names.forEach((n) => {
    const o = document.createElement('option');
    o.value = n;
    o.textContent = n;
    sel.appendChild(o);
  });
  sel.value = trend.session || '';
  if (sel._mem) sel._mem.refresh();
}

function openTrend() {
  const shown = selectedMachine();
  // the history is kept per account: that of the machine shown, else the default account's
  trend.account = shown ? shown.account : (state.accounts.find((a) => a.is_default) || state.accounts[0] || {}).id;
  trend.session = shown ? shown.session : null;
  trend.data = null;
  trend.hover = null;
  openModal((box, close) => {
    trend.box = box;
    box.classList.add('modal-trend');
    box.addEventListener('submit', (e) => e.preventDefault());

    const head = document.createElement('div');
    head.className = 'trend-head';
    const title = document.createElement('h2');
    title.textContent = state.accounts.length > 1 ? `${accountName(trend.account)} · 资源使用率趋势` : '资源使用率趋势';
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'trend-close ghost small';
    x.textContent = '关闭';
    x.addEventListener('click', () => { close(); endTrend(); });
    head.append(title, x);

    const ranges = document.createElement('div');
    ranges.className = 'trend-ranges';
    ranges.setAttribute('role', 'group');
    ranges.setAttribute('aria-label', '时间范围');
    TREND_RANGES.forEach(([key, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'small';
      b.dataset.range = key;
      b.textContent = label;
      b.addEventListener('click', () => {
        trend.range = key;
        trend.hover = null;
        renderTrendControls();
        scheduleTrendRefresh();
        loadTrend().catch((err) => toast(err.message, 'error'));
      });
      ranges.appendChild(b);
    });
    const machineLabel = document.createElement('label');
    machineLabel.className = 'inline-select trend-machine-label';
    machineLabel.textContent = '机器';
    const machineSel = document.createElement('select');
    machineSel.className = 'trend-machine';
    machineLabel.appendChild(machineSel);
    ranges.appendChild(machineLabel);
    enhanceSelect(machineSel);
    machineSel.addEventListener('change', () => {
      trend.session = machineSel.value || null;
      trend.hover = null;
      loadTrend().catch((err) => toast(err.message, 'error'));
    });

    const chart = document.createElement('div');
    chart.className = 'trend-chart';
    chart.tabIndex = 0;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const tip = document.createElement('div');
    tip.className = 'trend-tip';
    tip.hidden = true;
    const empty = document.createElement('p');
    empty.className = 'trend-empty muted';
    empty.hidden = true;
    chart.append(svg, tip, empty);
    attachTrendHover(chart);

    const legend = document.createElement('div');
    legend.className = 'trend-legend';
    TREND_SERIES.forEach((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'trend-key';
      b.dataset.key = s.key;
      const line = document.createElement('span');
      line.className = 'line';
      line.style.background = s.color;
      const name = document.createElement('span');
      name.textContent = s.name;
      b.append(line, name);
      b.addEventListener('click', () => {
        if (trend.hidden.has(s.key)) trend.hidden.delete(s.key); else trend.hidden.add(s.key);
        renderTrend();
      });
      legend.appendChild(b);
    });
    const note = document.createElement('span');
    note.className = 'trend-note muted small';
    legend.appendChild(note);

    const meta = document.createElement('p');
    meta.className = 'trend-meta muted small';

    const actions = document.createElement('div');
    actions.className = 'row';
    const tableBtn = document.createElement('button');
    tableBtn.type = 'button';
    tableBtn.className = 'ghost small trend-table-btn';
    tableBtn.textContent = '数据表';
    tableBtn.setAttribute('aria-expanded', 'false');
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger small trend-del';
    del.textContent = '删除监控数据';
    actions.append(tableBtn, del);

    const tableWrap = document.createElement('div');
    tableWrap.className = 'trend-table-wrap';
    tableWrap.hidden = true;

    tableBtn.addEventListener('click', () => {
      tableWrap.hidden = !tableWrap.hidden;
      tableBtn.setAttribute('aria-expanded', String(!tableWrap.hidden));
      tableBtn.textContent = tableWrap.hidden ? '数据表' : '收起数据表';
      renderTrendTable();
    });
    del.addEventListener('click', () => withBusy(del, async () => {
      const target = trend.session;
      if (!target) return;
      if (!(await memConfirm(`删除 ${target} 的全部监控数据？删除后无法恢复；如果它还在监控中，会继续保存新数据。`, { okText: '删除' }))) return;
      await api('DELETE', `/api/accounts/${encodeURIComponent(trend.account)}/metrics?${new URLSearchParams({ session: target })}`);
      toast(`已删除 ${target} 的监控数据`);
      await loadTrend();
    }));

    box.append(head, ranges, chart, legend, meta, actions, tableWrap);
    renderTrendControls();
    scheduleTrendRefresh();
    loadTrend().catch((err) => toast(err.message, 'error'));
    return x;
  }, endTrend);
}

function endTrend() {
  clearInterval(trend.timer);
  trend.timer = null;
  trend.box = null;
}

function renderTrendControls() {
  if (!trend.box) return;
  trend.box.querySelectorAll('.trend-ranges button[data-range]').forEach((b) => {
    const on = b.dataset.range === trend.range;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

function trendGeometry() {
  const chart = trend.box.querySelector('.trend-chart');
  const w = Math.max(320, chart.clientWidth);
  const d = trend.data;
  const x0 = TREND_M.left;
  const x1 = w - TREND_M.right;
  const y0 = TREND_M.top;
  const y1 = TREND_H - TREND_M.bottom;
  const x = (t) => x0 + ((t - d.start) / Math.max(1, d.end - d.start)) * (x1 - x0);
  const y = (v) => y1 - (Math.min(100, Math.max(0, v)) / 100) * (y1 - y0);
  return { w, x, y, x0, x1, y0, y1 };
}

function renderTrend() {
  if (!trend.box || !trend.data) return;
  const d = trend.data;
  const chart = trend.box.querySelector('.trend-chart');
  const svg = chart.querySelector('svg');
  const empty = chart.querySelector('.trend-empty');
  const { w, x, y, x0, x1, y0, y1 } = trendGeometry();
  svg.textContent = '';
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(TREND_H));
  svg.setAttribute('viewBox', `0 0 ${w} ${TREND_H}`);
  const el = (name, attrs, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    Object.entries(attrs).forEach(([k, v]) => svgSet(node, k, v));
    if (text != null) node.textContent = text;
    svg.appendChild(node);
    return node;
  };
  // recessive hairline grid and axis labels
  [0, 25, 50, 75, 100].forEach((v) => {
    el('line', { x1: x0, x2: x1, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--chart-axis)' : 'var(--chart-grid)', 'stroke-width': 1 });
    el('text', { x: x0 - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'trend-axis' }, `${v}%`);
  });
  const step = TREND_TICK[d.range] || (d.end - d.start) / 6;
  const offset = new Date().getTimezoneOffset() * 60e3;
  for (let t = Math.ceil((d.start - offset) / step) * step + offset; t <= d.end; t += step) {
    const px = x(t);
    if (px < x0 + 20 || px > x1 - 20) continue;
    el('line', { x1: px, x2: px, y1: y1, y2: y1 + 4, stroke: 'var(--chart-axis)', 'stroke-width': 1 });
    el('text', { x: px, y: y1 + 18, 'text-anchor': 'middle', class: 'trend-axis' }, fmtTick(t, d.range));
  }

  const pts = d.points;
  empty.hidden = pts.length > 0;
  empty.textContent = '这个时间范围内没有监控数据';
  const gapMs = Math.max(3 * d.bucket_ms, 180e3);
  TREND_SERIES.forEach((s) => {
    if (trend.hidden.has(s.key)) return;
    let seg = [];
    let lastT = null;
    let lastIdx = -1;
    const flush = () => {
      if (seg.length > 1) {
        el('polyline', { points: seg.join(' '), fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      } else if (seg.length === 1) {
        const [cx, cy] = seg[0].split(',');
        el('circle', { cx, cy, r: 2.5, fill: s.color });
      }
      seg = [];
    };
    pts.forEach((p, i) => {
      const v = p[s.key];
      if (v == null || (lastT != null && p.t - lastT > gapMs)) flush();
      if (v == null) { lastT = null; return; }
      seg.push(`${x(p.t).toFixed(1)},${y(v).toFixed(1)}`);
      lastT = p.t;
      lastIdx = i;
    });
    flush();
    if (lastIdx >= 0 && trend.hover == null) {
      el('circle', { cx: x(pts[lastIdx].t), cy: y(pts[lastIdx][s.key]), r: 4, fill: s.color, stroke: 'var(--chart-ring)', 'stroke-width': 2 });
    }
  });

  // crosshair + one tooltip listing every visible series
  const tip = chart.querySelector('.trend-tip');
  const hi = trend.hover;
  if (hi != null && pts[hi]) {
    const p = pts[hi];
    const px = x(p.t);
    el('line', { x1: px, x2: px, y1: y0, y2: y1, stroke: 'var(--chart-cross)', 'stroke-width': 1 });
    tip.textContent = '';
    const when = document.createElement('div');
    when.className = 'when';
    when.textContent = `${new Date(p.t).toLocaleString()} · ${p.session}`;
    tip.appendChild(when);
    TREND_SERIES.forEach((s) => {
      if (trend.hidden.has(s.key)) return;
      const v = p[s.key];
      if (v != null) el('circle', { cx: px, cy: y(v), r: 4, fill: s.color, stroke: 'var(--chart-ring)', 'stroke-width': 2 });
      const row = document.createElement('div');
      row.className = 'tip-row';
      const key = document.createElement('span');
      key.className = 'line';
      key.style.background = s.color;
      const val = document.createElement('strong');
      val.textContent = v == null ? '-' : `${v.toFixed(1)}%`;
      const name = document.createElement('span');
      name.textContent = s.name;
      row.append(key, val, name);
      tip.appendChild(row);
    });
    tip.hidden = false;
    const tw = tip.offsetWidth || 180;
    tip.style.left = `${px + 14 + tw > w ? px - 14 - tw : px + 14}px`;
  } else {
    tip.hidden = true;
  }

  // legend state, notes and storage
  trend.box.querySelectorAll('.trend-key').forEach((b) => {
    const off = trend.hidden.has(b.dataset.key);
    b.classList.toggle('off', off);
    b.setAttribute('aria-pressed', String(!off));
  });
  trend.box.querySelector('.trend-note').textContent = `每个时间桶取均值 · 每格 ${fmtBucket(d.bucket_ms)}`;
  const cur = d.sessions.find((m) => m.name === d.selected);
  const st = trend.storage || {};
  trend.box.querySelector('.trend-meta').textContent = [
    cur ? `${cur.name}${cur.gpu ? `（${cur.gpu}）` : ''}` : '',
    st.bytes ? `本账号共保存 ${fmtBytes(st.bytes)}${st.oldest_day ? `，最早 ${st.oldest_day}` : ''}` : '还没有保存的监控数据',
  ].filter(Boolean).join(' · ');
  const del = trend.box.querySelector('.trend-del');
  del.disabled = !trend.session;
  del.title = trend.session ? `删除 ${trend.session} 的全部监控数据` : '';
  chart.setAttribute('aria-label', `资源使用率趋势，${TREND_RANGES.find((r) => r[0] === d.range)[1]}，用左右方向键查看各时间点`);
  renderTrendTable();
}

function attachTrendHover(chart) {
  const nearest = (clientX) => {
    const pts = trend.data ? trend.data.points : [];
    if (!pts.length) return null;
    const r = chart.getBoundingClientRect();
    const { x } = trendGeometry();
    const px = clientX - r.left;
    let best = 0;
    let bestD = Infinity;
    pts.forEach((p, i) => {
      const dd = Math.abs(x(p.t) - px);
      if (dd < bestD) { bestD = dd; best = i; }
    });
    return best;
  };
  chart.addEventListener('pointermove', (e) => { trend.hover = nearest(e.clientX); renderTrend(); });
  chart.addEventListener('pointerleave', () => { if (document.activeElement !== chart) { trend.hover = null; renderTrend(); } });
  chart.addEventListener('focus', () => {
    if (trend.data && trend.data.points.length) { trend.hover = trend.data.points.length - 1; renderTrend(); }
  });
  chart.addEventListener('blur', () => { trend.hover = null; renderTrend(); });
  chart.addEventListener('keydown', (e) => {
    const n = trend.data ? trend.data.points.length : 0;
    if (!n || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const cur = trend.hover == null ? n - 1 : trend.hover;
    trend.hover = Math.min(n - 1, Math.max(0, cur + (e.key === 'ArrowRight' ? 1 : -1)));
    renderTrend();
  });
}

/** Table view: the accessible twin of the chart. */
function renderTrendTable() {
  if (!trend.box) return;
  const wrap = trend.box.querySelector('.trend-table-wrap');
  if (wrap.hidden || !trend.data) return;
  wrap.textContent = '';
  const table = document.createElement('table');
  table.className = 'mon-table';
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  ['时间', ...TREND_SERIES.map((s) => s.name), '机器', '样本数'].forEach((t) => {
    const th = document.createElement('th');
    th.textContent = t;
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  const tbody = document.createElement('tbody');
  trend.data.points.slice().reverse().forEach((p) => {
    const tr = document.createElement('tr');
    [new Date(p.t).toLocaleString(), ...TREND_SERIES.map((s) => (p[s.key] == null ? '-' : `${p[s.key].toFixed(1)}%`)), p.session, String(p.n)]
      .forEach((c) => { const td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  wrap.appendChild(table);
}

window.addEventListener('resize', () => { if (trend.box) renderTrend(); });

$('#btn-mon-trend').addEventListener('click', openTrend);

// ---------- plugins and the machines they run on (static/plugins.js draws the 插件 page) ----------

const PLUGIN_KIND = { image: '生图', chat: '对话', speech: '语音', other: '其他' };
const INSTANCE_PHASE = { deploying: ['running', '部署中'], ready: ['ok', '运行中'], failed: ['err', '失败'] };

const pluginList = () => (state.plugins ? state.plugins.plugins : []);
const pluginById = (id) => pluginList().find((p) => p.id === id) || null;
const KIND_ORDER = ['image', 'chat', 'speech'];
const kindRank = (p) => { const i = KIND_ORDER.indexOf(p.kind); return i < 0 ? KIND_ORDER.length : i; };
/** The plugins with a 创作 sub-page: the enabled ones, by kind (image, chat, speech, other), then name. */
const enabledPlugins = () => pluginList().filter((p) => p.enabled)
  .sort((a, b) => kindRank(a) - kindRank(b) || String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh'));
/** The page that took the old image page over (`migrate: moss-gen`, the first in the panel's order); old #gen links lead there. */
const migratePlugin = () => enabledPlugins().find((p) => p.page && p.page.migrate === 'moss-gen') || null;
const machineOf = (account, session) => (state.machines || []).find((m) => m.account === account && m.session === session) || null;

/** A deployment's state in a word or two; a running one whose agent is away says so. */
function instancePhaseText(i) {
  if (i.phase === 'ready' && !i.connected) return '连接中断';
  return (INSTANCE_PHASE[i.phase] || ['', i.phase])[1];
}

/**
 * Changes heard of since the page started (events, the page's own changes, a reconnect): a load sent
 * before the last one may be out of date, one sent after it answers for every caller (one request).
 */
let pluginsAsk = 0;
let pluginsFlight = null; // { ask, promise }: the load on its way

/** The installed plugins; `again`: a new request even with one on its way (after a change of the page's own). */
function loadPlugins({ again = false } = {}) {
  if (!again && pluginsFlight && pluginsFlight.ask === pluginsAsk) return pluginsFlight.promise;
  const f = { ask: pluginsAsk };
  f.promise = (async () => {
    try {
      state.plugins = await api('GET', '/api/plugins');
    } finally {
      if (pluginsFlight === f) pluginsFlight = null;
    }
    state.pluginsError = null;
    pluginsChanged();
  })();
  pluginsFlight = f;
  return f.promise;
}

/** The plugins could not be read: the 插件 page says so, and a plugin's page asked for waits no longer. */
function pluginsFailed(e) {
  state.pluginsError = e.message;
  toast(`读取插件失败：${e.message}`, 'error');
  renderPlugins();
  if (state.createWish && createTabShown()) showCreateSub('plugins');
}

let pluginsTimer = null;
function loadPluginsSoon() {
  pluginsAsk += 1;
  clearTimeout(pluginsTimer);
  pluginsTimer = setTimeout(() => {
    pluginsTimer = null;
    loadPlugins().catch(pluginsFailed);
  }, 200);
}

/** Plugins, their settings or the tokens changed: every page that shows them follows. */
function pluginsChanged() {
  renderCreateNav();
  // a page asked for before the plugins were known; or the one shown, whose plugin may be gone
  if (state.createWish) showCreateSub(state.createWish.wish);
  else if (state.createSub) showCreateSub(state.createSub);
  renderPlugins();
  renderPlugMachines();
  // the pages first: the 素材库's tags and actions come from them
  pageHook('pageOnPlugins');
  libOnPlugins();
}

let machinesAsk = 0;      // like pluginsAsk
let machinesFlight = null;

/** The held machines with their agents and deployments; `again`: a new request even with one on its way. */
function loadMachines({ again = false } = {}) {
  if (!again && machinesFlight && machinesFlight.ask === machinesAsk) return machinesFlight.promise;
  const f = { ask: machinesAsk };
  f.promise = (async () => {
    let r;
    try {
      r = await api('GET', '/api/plugins/machines');
    } finally {
      if (machinesFlight === f) machinesFlight = null;
    }
    state.machines = r.machines;
    machinesChanged();
  })();
  machinesFlight = f;
  return f.promise;
}

let machinesTimer = null;
function loadMachinesSoon() {
  machinesAsk += 1;
  clearTimeout(machinesTimer);
  machinesTimer = setTimeout(() => {
    machinesTimer = null;
    loadMachines().catch(() => {});
  }, 300);
}

/**
 * Whether the page has a held machine as the panel would tell it now: the stream is up, no reload is
 * due or on its way, and its GPU memory already follows its probe, the one part of GET
 * /api/plugins/machines that no event of its own brings (src/agent.rs machine_vram).
 */
function machineCurrent(account, session) {
  const m = machineOf(account, session);
  if (!m || !live.open || !state.es || state.es.readyState !== EventSource.OPEN || machinesTimer || machinesFlight) return false;
  const pm = state.probe[account] && state.probe[account].machines.find((x) => x.session === session);
  const last = pm && pm.samples && pm.samples[pm.samples.length - 1];
  const g = last && last.gpus && last.gpus[0];
  if (g && g.mem_total > 0) return m.vram_source === 'probe' && m.vram_gb === Math.round((g.mem_total / 1024) * 10) / 10;
  return m.vram_source !== 'probe';
}

/** A machine was grabbed or let go: the panel's view of the machines (VRAM, variants) is asked for again. */
function followHeldMachines() {
  // before the first status the page does not know what is held yet
  if (!state.machines || !state.loaded.status) return;
  const held = allMachines().map((m) => machineKey(m.account, m.name)).sort().join('|');
  const known = state.machines.map((m) => machineKey(m.account, m.session)).sort().join('|');
  if (held !== known) loadMachinesSoon();
}

/** A deployment, an agent or the list of machines changed. */
function machinesChanged() {
  renderPlugMachines();
  renderCreateDots();
  renderMachines(allMachines());
  if (!$('#create-pane-placeholder').classList.contains('hidden')) renderPlaceholder();
  pageHook('pageOnMachines');
}

/** An `instance` event: one deployment changed, or it went away (stopped, machine forgotten). */
function onInstanceEvent({ account, session, plugin, state: st }) {
  const m = machineOf(account, session);
  if (!m) {
    loadMachinesSoon();
    return;
  }
  const i = m.instances.findIndex((x) => x.plugin === plugin);
  const was = i >= 0 ? m.instances[i] : null;
  if (!st) {
    if (i >= 0) m.instances.splice(i, 1);
  } else if (i >= 0) {
    m.instances[i] = st;
  } else {
    m.instances.push(st);
    m.instances.sort((a, b) => (a.plugin < b.plugin ? -1 : 1)); // the panel's order
  }
  machinesChanged();
  if (!st) return;
  const ready = (x) => !!x && x.phase === 'ready' && x.connected;
  if (!ready(was) && ready(st) && st.ready_at && Date.now() - st.ready_at < 60000) {
    toast(`${session} 上的「${st.name}」已就绪`, 'success');
  } else if (st.phase === 'failed' && was && was.phase === 'deploying') {
    toast(`${session} 上的「${st.name}」部署失败`, 'error');
  }
}

/** An `agent` event: a machine's agent connected, went away, is being started or was forgotten. */
function onAgentEvent({ account, session, agent }) {
  const m = machineOf(account, session);
  if (!m) {
    loadMachinesSoon();
    return;
  }
  m.agent = agent || { connected: false, installing: false, version: null, outdated: false };
  // the deployments there can be reached exactly while their agent is connected
  m.instances.forEach((i) => { i.connected = m.agent.connected; });
  if (!agent) m.instances = [];
  machinesChanged();
}

// ---------- logs & events ----------

function logLine(entry) {
  const line = document.createElement('div');
  line.className = `log-line ${entry.level}`;
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = new Date(entry.ts).toLocaleTimeString();
  line.appendChild(t);
  if (entry.account && state.accounts.length > 1) {
    const acc = document.createElement('span');
    acc.className = 'acc';
    acc.textContent = accountName(entry.account);
    line.appendChild(acc);
  }
  const m = document.createElement('span');
  m.className = 'm';
  m.textContent = entry.msg;
  line.appendChild(m);
  return line;
}

function appendLog(entry) {
  if (entry.id <= state.lastLogId) return;
  state.lastLogId = entry.id;
  state.logs.push(entry);
  if (state.logs.length > 1000) state.logs.shift();
  const box = $('#log-box');
  box.appendChild(logLine(entry));
  while (box.childElementCount > 1000) box.firstElementChild.remove();
  logToEnd();
}

/** Keep the log at its end (自动滚动); the 抢机 tab calls it when it opens, as a hidden box does not scroll. */
function logToEnd() {
  if (!$('#log-autoscroll').checked) return;
  const box = $('#log-box');
  box.scrollTop = box.scrollHeight;
}

function renderLogs() {
  const box = $('#log-box');
  const frag = document.createDocumentFragment();
  state.logs.forEach((e) => frag.appendChild(logLine(e)));
  box.textContent = '';
  box.appendChild(frag);
  logToEnd();
}

async function loadLogs() {
  const data = await api('GET', '/api/logs');
  data.logs.forEach(appendLog);
  if (!state.loaded.logs) {
    state.loaded.logs = true;
    state.logWait.splice(0).forEach(appendLog);
  }
}

$('#btn-clear-log').addEventListener('click', () => { state.logs = []; renderLogs(); });

// Version of the page assets this tab is running (filled in by the server).
const ASSET_VERSION = document.documentElement.dataset.version || '';
let reloadingForUpdate = false;

/**
 * The server runs newer page code than this tab: save pending edits, then reload.
 * Guarded so a persistent mismatch (e.g. a stale cache) cannot cause a reload loop.
 */
async function reloadForNewVersion(target) {
  if (reloadingForUpdate) return;
  const key = 'cg-reload-for';
  let last = null;
  try { last = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (_) { /* ignore */ }
  if (last && last.v === target && Date.now() - last.t < 60000) {
    toast('页面版本与服务器不一致，请按 Ctrl+F5 强制刷新', 'error');
    return;
  }
  try { sessionStorage.setItem(key, JSON.stringify({ v: target, t: Date.now() })); } catch (_) { /* ignore */ }
  reloadingForUpdate = true;
  toast('面板已更新，正在刷新页面…');
  await flushAll();
  setTimeout(() => location.reload(), 600);
}

/**
 * The event stream's first moment. What events keep up to date is asked for after it: what changed
 * before is in the answer, what changes after comes as an event, so nothing falls in between and the
 * first hello needs no second round of the same requests. `early`: the stream was late or failed, the
 * data went without it, and its hello asks again (catchUp).
 */
const newLive = () => ({ open: false, early: false, wait: null, release: null });
let live = newLive();

/** Resolves once the stream said hello; at once when it failed, after a moment when it is late. */
function whenLive() {
  if (live.open || live.early) return Promise.resolve();
  if (!live.wait) {
    const l = live;
    l.wait = new Promise((resolve) => { l.release = resolve; });
    // the stream set off with the account list, so its hello is due about now; one that does not come
    // (a proxy holding it back) is not waited for long
    setTimeout(() => liveLate(l), 1500);
  }
  return live.wait;
}

function liveLate(l = live) {
  if (l !== live || l.open || l.early) return;
  l.early = true;
  if (l.release) l.release();
}

/** The stream said hello: true when nothing was asked for before it, so there is nothing to catch up on. */
function liveHello() {
  const first = !live.open;
  live.open = true;
  if (live.release) live.release();
  return first && !live.early;
}

/** After the stream (re)connected: anything missed while it was down. */
function catchUp() {
  // a load sent before this moment cannot stand in for these
  pluginsAsk += 1;
  machinesAsk += 1;
  loadAccounts().catch(() => {});
  loadLogs().catch(() => {});
  loadStatus().catch(() => {});
  loadUsage().catch(() => {});
  loadExec().catch(() => {});
  loadProbe().catch(() => {});
  loadPlugins().catch(() => {});
  loadMachines().catch(() => {});
  libOnEvent({ section: '' }); // whatever arrived meanwhile
  pageHook('pageOnLibrary', { section: 'generated' });
}

function scheduleReconnect(delay = 2000) {
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = setTimeout(async () => {
    try {
      await api('GET', '/api/me'); // a 401 here switches to the login form
      connectEvents();
    } catch (_) {
      if (!$('#app-view').classList.contains('hidden')) scheduleReconnect(Math.min(delay * 1.5, 30000));
    }
  }, delay);
}

function connectEvents() {
  clearTimeout(state.reconnectTimer);
  if (state.es) state.es.close();
  const es = new EventSource('/api/events');
  state.es = es;
  es.addEventListener('log', (e) => {
    const entry = JSON.parse(e.data);
    // a line newer than the first ones would hide them (appendLog keeps ids in order): kept until they are in
    if (state.loaded.logs) appendLog(entry); else state.logWait.push(entry);
  });
  es.addEventListener('status', (e) => {
    const { account, status } = JSON.parse(e.data);
    state.statuses[account] = status;
    // what was run on a machine goes with the machine
    const runs = state.execs[account] || {};
    Object.keys(runs).forEach((session) => {
      if (!(status.machines || []).some((m) => m.name === session)) delete runs[session];
    });
    renderAccountChips();
    renderStatus();
    pageHook('pageOnMachines');
  });
  // plugins, their settings or the tokens changed; the machines' variants may follow
  es.addEventListener('plugins', () => {
    loadPluginsSoon();
    loadMachinesSoon();
  });
  es.addEventListener('instance', (e) => onInstanceEvent(JSON.parse(e.data)));
  es.addEventListener('agent', (e) => onAgentEvent(JSON.parse(e.data)));
  es.addEventListener('library', (e) => {
    const change = JSON.parse(e.data);
    libOnEvent(change);
    pageHook('pageOnLibrary', change);
  });
  es.addEventListener('chat', (e) => pageHook('pageOnChat', JSON.parse(e.data)));
  es.addEventListener('openai', (e) => pageHook('apiOnEvent', JSON.parse(e.data)));
  es.addEventListener('accounts', (e) => setAccounts(JSON.parse(e.data)));
  es.addEventListener('probe', (e) => {
    const { account, session, sample } = JSON.parse(e.data);
    const v = state.probe[account];
    const m = v && v.machines.find((x) => x.session === (session || sample.session));
    if (!m) return;
    m.samples = (m.samples || []).concat(sample).slice(-360);
    const shown = selectedMachine();
    if (shown && shown.account === account && shown.session === m.session) renderMonitor();
    else updatePickerDots();
  });
  es.addEventListener('probe_state', (e) => {
    const { account, state: st } = JSON.parse(e.data);
    const prev = state.probe[account];
    st.machines.forEach((m) => {
      const old = prev && prev.machines.find((x) => x.session === m.session && x.installed_at === m.installed_at);
      m.samples = old ? (old.samples || []) : [];
    });
    state.probe[account] = st;
    renderMonitor();
  });
  es.addEventListener('exec_start', (e) => {
    const { account, exec } = JSON.parse(e.data);
    (state.execs[account] = state.execs[account] || {})[exec.session] = exec;
    renderExec(exec === curExec());
  });
  es.addEventListener('exec_output', (e) => {
    const { account, run_id, text } = JSON.parse(e.data);
    const snap = execByRun(account, run_id);
    if (!snap) return;
    snap.output += text;
    const shown = snap === curExec();
    if (snap.output.length > 300000) {
      snap.output = snap.output.slice(-200000);
      if (shown) renderExec(true);
      return;
    }
    if (shown) {
      $('#term-output').appendChild(document.createTextNode(text));
      scrollTerm();
    }
  });
  es.addEventListener('exec_done', (e) => {
    const { account, run_id, result } = JSON.parse(e.data);
    const snap = execByRun(account, run_id);
    if (!snap) return;
    snap.running = false;
    snap.result = result;
    renderExec(false);
    loadExec([account]).catch(() => {}); // pick up anything dropped on the way
  });
  es.addEventListener('settings', (e) => {
    try { applySettings(JSON.parse(e.data)); } catch (_) { /* a broken event */ }
  });
  es.addEventListener('usage', (e) => {
    const { account, usage } = JSON.parse(e.data);
    state.usage[account] = usage;
    renderUsage();
  });
  // First message of every (re)connection: server code version + process boot id.
  es.addEventListener('hello', (e) => {
    let info;
    try { info = JSON.parse(e.data); } catch (_) { return; }
    if (ASSET_VERSION && !ASSET_VERSION.startsWith('__') && info.version && info.version !== ASSET_VERSION) {
      reloadForNewVersion(info.version);
      // staying after all (a reload was refused): what waits for the stream goes now
      if (!reloadingForUpdate) liveHello();
      return;
    }
    if (state.boot && info.boot !== state.boot) {
      // the server restarted: log ids start over
      state.lastLogId = 0;
      state.logs = [];
      renderLogs();
    }
    state.boot = info.boot;
    if (info.settings) applySettings(info.settings);
    // the page's first data waited for this moment (whenLive); after a reconnect, catch up on what was missed
    if (!liveHello()) catchUp();
  });
  es.addEventListener('error', () => {
    // EventSource retries on its own unless the server answered with an error
    // (e.g. 502 from the proxy while the container restarts) - then we retry.
    if (es.readyState === EventSource.CLOSED) scheduleReconnect();
    // the first data does not wait for a stream that failed
    liveLate();
  });
}

// ---------- meta ----------

async function loadMeta() {
  try {
    const m = await api('GET', '/api/meta');
    state.meta = m;
    $('#cli-version').textContent = m.cli_version ? `· colab ${m.cli_version}` : '';
    renderCandidates();
  } catch (_) { /* keep defaults */ }
}

// ---------- task settings (one set, used by every account) ----------

async function loadConfig() {
  state.config = await api('GET', '/api/config');
  // the panel gives an old row without an account to the default account; so does the page
  state.config.candidates.forEach((c) => { if (!c.account) c.account = defaultAccountId(); });
  fillConfigForm();
}

function fillConfigForm() {
  const c = state.config;
  $('#cfg-interval').value = c.interval_secs;
  $('#cfg-jitter').value = c.jitter_secs;
  $('#cfg-max-rounds').value = c.max_rounds;
  $('#cfg-timeout').value = c.attempt_timeout_secs;
  $('#cfg-retries').value = c.cli_assign_retries;
  $('#cfg-prefix').value = c.session_prefix;
  $('#cfg-keepalive-enabled').checked = c.keepalive_enabled;
  $('#cfg-keepalive-interval').value = c.keepalive_interval_secs;
  $('#cfg-regrab').checked = c.regrab_on_lost;
  renderCandidates();
}

function modelsFor(kind) {
  if (kind === 'gpu') return state.meta.gpu_models;
  if (kind === 'tpu') return state.meta.tpu_models;
  return [];
}

// Machine shapes that offer a high-RAM variant (L4, G4, H100 and TPUs are single-shape).
const HIGH_MEM_GPUS = ['T4', 'A100'];

/** Options for the 型号 dropdown: high-RAM variants are separate entries ("model|hm"). */
function shapeOptions(kind) {
  if (kind === 'cpu') return [['|', '标准'], ['|hm', '高内存']];
  const out = [];
  modelsFor(kind).forEach((m) => {
    out.push([`${m}|`, m]);
    if (kind === 'gpu' && HIGH_MEM_GPUS.includes(m)) out.push([`${m}|hm`, `${m} · 高内存`]);
  });
  return out;
}

/*
 * Reference specs shown in the info popover. Google does not publish full
 * Colab machine specs: VRAM is the GPU's own spec; RAM / vCPU / compute-unit
 * rates are community measurements (2026) and may change. Unknown fields are omitted.
 */
const SPECS = {
  'gpu:T4': { name: 'NVIDIA T4', vram: '16 GB', ram: '约 12.7 GB', cpu: '2 vCPU', cu: '约 1.1–1.8', tier: '免费版可用' },
  'gpu:T4:hm': { name: 'NVIDIA T4', vram: '16 GB', ram: '约 51 GB', cu: '约 1.2–2', tier: '需要 Pro / Pro+' },
  // L4 and G4: RAM / CPU / disk / usable VRAM measured on real runtimes by the monitoring probe; compute
  // units per hour from the account's usage rate (G4 alone 12.35/h, G4 + L4 15.08/h), 2026-12
  'gpu:L4': {
    name: 'NVIDIA L4', vram: '22.5 GB 可用（标称 24 GB）', ram: '53.0 GB', cpu: '12 vCPU',
    disk: '235.7 GB', cu: '约 2.7', tier: '需要计算单元', measured: true,
  },
  'gpu:G4': {
    name: 'NVIDIA RTX PRO 6000 Blackwell', vram: '95.6 GB 可用（标称 96 GB）', ram: '176.9 GB', cpu: '48 vCPU',
    disk: '235.7 GB', cu: '约 12.4', tier: '需要计算单元', measured: true,
  },
  'gpu:H100': { name: 'NVIDIA H100', vram: '80 GB', cu: '约 18', tier: '需要计算单元，供应很少' },
  'gpu:A100': { name: 'NVIDIA A100', vram: '40 GB', ram: '约 83 GB', cpu: '约 12 vCPU', cu: '约 5.3–11.8', tier: '需要计算单元' },
  'gpu:A100:hm': { name: 'NVIDIA A100', vram: '40 / 80 GB（以实际分配为准）', ram: '约 167 GB', cu: '约 7–15', tier: '需要 Pro / Pro+' },
  'tpu:v5e1': { name: 'Google TPU v5e × 1', vram: '16 GB HBM' },
  'tpu:v6e1': { name: 'Google TPU v6e (Trillium) × 1', vram: '32 GB HBM' },
  'cpu:': { name: '仅 CPU', ram: '约 12.7 GB', cpu: '2 vCPU', tier: '免费版可用' },
  'cpu::hm': { name: '仅 CPU', ram: '约 51 GB', tier: '需要 Pro / Pro+' },
};

function specFor(c) {
  return SPECS[`${c.kind}:${c.kind === 'cpu' ? '' : c.model}${c.high_mem ? ':hm' : ''}`];
}

function closeSpecPops(except) {
  document.querySelectorAll('.shape-cell.pop-open').forEach((el) => { if (el !== except) el._closePop(); });
}
document.addEventListener('mousedown', (e) => {
  const cell = e.target.closest ? e.target.closest('.shape-cell') : null;
  closeSpecPops(cell);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSpecPops(null); });

/** Model dropdown plus an "i" button that pops up the machine's reference specs. */
function shapeCell(c, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'shape-cell';
  const select = makeSelect(shapeOptions(c.kind), shapeValue(c), onChange);
  const info = document.createElement('button');
  info.type = 'button';
  info.className = 'info-btn';
  info.textContent = 'i';
  info.title = '查看机器配置';
  info.setAttribute('aria-label', '查看机器配置');
  info.setAttribute('aria-expanded', 'false');
  const pop = document.createElement('div');
  pop.className = 'spec-pop';
  pop.setAttribute('role', 'dialog');
  pop.hidden = true;

  function fill() {
    pop.textContent = '';
    const spec = specFor(c);
    const h = document.createElement('h3');
    h.textContent = spec ? spec.name : '暂无资料';
    pop.appendChild(h);
    if (spec) {
      const dl = document.createElement('dl');
      [['显存', spec.vram], ['系统内存', spec.ram], ['CPU', spec.cpu], ['磁盘', spec.disk], ['计算单元/小时', spec.cu], ['账号要求', spec.tier]]
        .filter(([, v]) => v)
        .forEach(([k, v]) => {
          const dt = document.createElement('dt'); dt.textContent = k;
          const dd = document.createElement('dd'); dd.textContent = v;
          dl.append(dt, dd);
        });
      pop.appendChild(dl);
    }
    const note = document.createElement('p');
    note.className = 'spec-note';
    note.textContent = spec && spec.measured
      ? '显存、内存、CPU、磁盘由监控探针在真实机器上实测，计算单元由账号的实际用量推算（2026-12），以实际分配到的机器为准。'
      : 'Google 未公开完整配置，以上为社区实测参考值，以实际分配到的机器为准。';
    pop.appendChild(note);
  }
  function close() {
    pop.hidden = true;
    wrap.classList.remove('pop-open');
    info.setAttribute('aria-expanded', 'false');
    const card = wrap.closest('.card');
    if (card && !card.querySelector('.mem-select.open')) card.classList.remove('raise');
  }
  function open() {
    closeSpecPops(wrap);
    closeAllSelects(null);
    fill();
    pop.hidden = false;
    wrap.classList.add('pop-open');
    info.setAttribute('aria-expanded', 'true');
    const card = wrap.closest('.card');
    if (card) card.classList.add('raise');
  }
  info.addEventListener('click', () => (pop.hidden ? open() : close()));
  wrap._closePop = close;
  wrap.append(select, info, pop);
  return wrap;
}

function shapeValue(c) {
  return `${c.kind === 'cpu' ? '' : c.model}|${c.high_mem ? 'hm' : ''}`;
}

function makeSelect(options, value, onChange) {
  const sel = document.createElement('select');
  options.forEach(([v, label]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    sel.appendChild(o);
  });
  sel.value = value;
  sel.addEventListener('change', () => onChange(sel.value));
  return enhanceSelect(sel);
}

function renderCandidates() {
  if (!state.config) return;
  const list = state.config.candidates;
  const tbody = $('#cand-list');
  tbody.textContent = '';
  if (!list.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted cand-empty';
    td.textContent = '还没有候选机型，点右上角「添加」';
    tr.appendChild(td);
    tbody.appendChild(tr);
    renderGrab();
    return;
  }
  list.forEach((c, i) => {
    const tr = document.createElement('tr');
    const cell = (child) => { const td = document.createElement('td'); if (child) td.append(child); tr.appendChild(td); return td; };

    // the class names are the grid areas of the phone layout (style.css)
    cell(document.createTextNode(String(i + 1))).className = 'cand-num';
    cell(makeSelect(accountChoices(c.account), c.account, (v) => {
      c.account = v;
      scheduleSave('task', 0);
      renderGrab();
    })).className = 'cand-acct';
    cell(makeSelect([['gpu', 'GPU'], ['tpu', 'TPU'], ['cpu', 'CPU']], c.kind, (v) => {
      c.kind = v;
      const models = modelsFor(v);
      c.model = models.length ? (models.includes(c.model) ? c.model : models[0]) : '';
      if (!shapeOptions(v).some(([val]) => val === shapeValue(c))) c.high_mem = false;
      renderCandidates();
      scheduleSave('task', 0);
    })).className = 'cand-kind';
    cell(shapeCell(c, (v) => {
      const [model, hm] = v.split('|');
      c.model = model;
      c.high_mem = hm === 'hm';
      scheduleSave('task', 0);
      renderGrab();
    })).className = 'cand-model';
    const en = document.createElement('input');
    en.type = 'checkbox';
    en.checked = c.enabled;
    en.addEventListener('change', () => { c.enabled = en.checked; scheduleSave('task', 0); renderGrab(); });
    const enCell = cell(en);
    enCell.className = 'cand-en';
    // the table header is hidden on a phone, so the checkbox carries its own label (shown there only)
    const enLabel = document.createElement('span');
    enLabel.className = 'cand-en-label';
    enLabel.textContent = '启用';
    enLabel.addEventListener('click', () => en.click());
    enCell.appendChild(enLabel);

    const ops = cell();
    ops.className = 'ops';
    const mk = (txt, title, disabled, fn) => {
      const b = document.createElement('button');
      b.className = 'ghost small';
      b.textContent = txt;
      b.title = title;
      b.disabled = disabled;
      b.addEventListener('click', () => { fn(); renderCandidates(); scheduleSave('task', 0); });
      ops.appendChild(b);
    };
    mk('↑', '上移', i === 0, () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; });
    mk('↓', '下移', i === list.length - 1, () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; });
    mk('✕', '删除', false, () => { list.splice(i, 1); });
    tbody.appendChild(tr);
  });
  renderGrab();
}

/** Whose a candidate row is: one of the accounts, or one that was deleted since (nobody grabs with it). */
function accountChoices(current) {
  const out = state.accounts.map((a) => [a.id, a.name]);
  if (current && !state.accounts.some((a) => a.id === current)) out.push([current, '已删除的账号']);
  return out;
}

$('#btn-add-cand').addEventListener('click', () => {
  if (!state.config) return;
  // a new row is the account of the row above it, else the default account's
  const last = state.config.candidates[state.config.candidates.length - 1];
  state.config.candidates.push({ kind: 'gpu', model: state.meta.gpu_models[0] || 'T4', high_mem: false, enabled: true, account: (last && last.account) || defaultAccountId() });
  renderCandidates();
  scheduleSave('task', 0);
});

function collectTask() {
  const c = structuredClone(state.config);
  const num = (sel) => {
    const v = Number($(sel).value);
    if (!Number.isFinite(v) || v < 0) throw new Error(`「${$(sel).closest('label').firstChild.textContent.trim()}」不是有效数字`);
    return Math.floor(v);
  };
  c.interval_secs = num('#cfg-interval');
  c.jitter_secs = num('#cfg-jitter');
  c.max_rounds = num('#cfg-max-rounds');
  c.attempt_timeout_secs = num('#cfg-timeout');
  c.cli_assign_retries = num('#cfg-retries');
  c.session_prefix = $('#cfg-prefix').value.trim();
  c.keepalive_enabled = $('#cfg-keepalive-enabled').checked;
  c.keepalive_interval_secs = num('#cfg-keepalive-interval');
  c.regrab_on_lost = $('#cfg-regrab').checked;
  return c;
}

// ---------- autosave ----------
// Every edit is saved automatically: toggles/dropdowns at once, text after a
// short pause, numbers when the field loses focus. The task settings are shared by
// all accounts.

const savers = {
  task: { timer: null, inFlight: null, dirty: false, collect: () => collectTask(), path: () => '/api/config', what: '配置' },
};

function setSaveState(kind, text) {
  const el = $('#save-state');
  if (!el) return;
  el.className = `save-state ${kind}`;
  el.textContent = text;
  el.title = kind === 'error' ? text : '';
}

function scheduleSave(kind, delay = 800) {
  const sv = savers[kind];
  sv.dirty = true;
  setSaveState('pending', '有改动…');
  clearTimeout(sv.timer);
  sv.timer = setTimeout(() => { flushSave(kind).catch(() => {}); }, delay);
}

/** Save now if there are pending edits; resolves when the server has them. */
async function flushSave(kind) {
  const sv = savers[kind];
  clearTimeout(sv.timer);
  sv.timer = null;
  if (sv.inFlight) await sv.inFlight.catch(() => {});
  if (!sv.dirty) return;
  sv.dirty = false;
  let body;
  try {
    body = sv.collect();
  } catch (e) {
    sv.dirty = true;
    setSaveState('error', `未保存：${e.message}`);
    throw e;
  }
  setSaveState('pending', '保存中…');
  sv.inFlight = api('PUT', sv.path(), body);
  try {
    await sv.inFlight;
    if (!savers.task.dirty) setSaveState('ok', '已保存');
  } catch (e) {
    sv.dirty = true;
    setSaveState('error', `未保存：${e.message}`);
    toast(`${sv.what}未保存：${e.message}`, 'error');
    throw e;
  } finally {
    sv.inFlight = null;
  }
}

async function flushAll() {
  await Promise.allSettled([flushSave('task')]);
}

[['#tab-config', 'task']].forEach(([sel, kind]) => {
  const root = $(sel);
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.closest('[data-no-save]')) return; // 抢机: the account choice and the log's switch are no settings
    if (t.matches('input[type=text], input:not([type]), textarea')) {
      scheduleSave(kind, 1000);
    } else if (t.matches('input[type=number]')) {
      savers[kind].dirty = true;
      setSaveState('pending', '有改动…');
    }
  });
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.closest('#cand-list')) return; // candidate rows schedule their own saves
    if (t.closest('[data-no-save]')) return;
    if (t.matches('input, select, textarea')) {
      scheduleSave(kind, t.matches('input[type=checkbox], input[type=radio], select') ? 0 : 200);
    }
  });
});

window.addEventListener('beforeunload', (e) => {
  let blocked = false;
  Object.values(savers).forEach((sv) => {
    if (!sv.dirty) return;
    try {
      fetch(sv.path(), {
        method: 'PUT', keepalive: true, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sv.collect()),
      });
    } catch (_) {
      blocked = true; // invalid input: let the browser warn about leaving
    }
  });
  if (blocked) e.preventDefault();
});

// ---------- terminal (run code on a held machine) ----------

const HISTORY_KEY = 'cg-term-history';

/** The machine the terminal works on: the user's pick while it is held, else the first one. */
function termMachine() {
  const list = allMachines();
  return list.find((m) => machineKey(m.account, m.name) === state.termSel) || list[0] || null;
}

/** The current or last run on the terminal's machine. */
function curExec() {
  const m = termMachine();
  return (m && (state.execs[m.account] || {})[m.name]) || null;
}

const execByRun = (account, runId) => Object.values(state.execs[account] || {}).find((x) => x.run_id === runId) || null;

/** What was run on the machines of these accounts (all by default). */
async function loadExec(ids = state.accounts.map((a) => a.id)) {
  const rs = await Promise.all(ids.map((id) => api('GET', accApi(id, '/exec')).catch(() => null)));
  ids.forEach((id, i) => {
    if (rs[i]) state.execs[id] = Object.fromEntries((rs[i].execs || []).map((x) => [x.session, x]));
  });
  renderExec(true);
}

function scrollTerm() {
  const out = $('#term-output');
  out.scrollTop = out.scrollHeight;
}

/** Machine switcher of the terminal, shown when more than one machine is held. */
function renderTermMachines() {
  const box = $('#term-machines');
  const list = allMachines();
  const cur = termMachine();
  box.hidden = list.length < 2;
  box.textContent = '';
  if (list.length < 2) return;
  list.forEach((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    const active = !!cur && cur.account === m.account && cur.name === m.name;
    const run = (state.execs[m.account] || {})[m.name];
    const busy = !!(run && run.running);
    b.className = `mon-machine${active ? ' active' : ''}`;
    b.setAttribute('aria-pressed', String(active));
    b.title = busy ? '正在执行代码' : '';
    const dot = document.createElement('span');
    dot.className = `dot ${busy ? 'on' : ''}`;
    b.appendChild(dot);
    machineButtonText(b, m.name, m.label, accountTag(m.account));
    b.addEventListener('click', () => {
      state.termSel = machineKey(m.account, m.name);
      renderExec(true);
    });
    box.appendChild(b);
  });
}

const termKey = () => {
  const held = termMachine();
  return held ? machineKey(held.account, held.name) : '';
};

/** Target line and button states of the terminal. */
function renderExecControls() {
  const held = termMachine();
  // another machine than the one whose output is shown (picked, or the old one is gone): show its own
  if ($('#term-output').dataset.key !== termKey()) {
    renderExec(true);
    return;
  }
  const snap = curExec();
  const running = !!(snap && snap.running);
  renderTermMachines();
  const target = $('#term-target');
  const tag = held ? accountTag(held.account) : '';
  target.textContent = held ? [held.label, held.name, tag].filter(Boolean).join(' · ') : '没有持有的机器';
  target.classList.toggle('none', !held);
  $('#btn-term-run').disabled = !held || running;
  $('#btn-term-cancel').disabled = !running;
  $('#btn-term-restart').disabled = !held;
}

function renderExec(full) {
  const snap = curExec();
  const out = $('#term-output');
  if (full || out.dataset.key !== termKey()) {
    out.dataset.key = termKey();
    out.textContent = snap ? snap.output : '';
    scrollTerm();
  }
  renderExecControls();
  const st = $('#term-state');
  st.className = 'term-state';
  if (!snap) { st.textContent = ''; return; }
  const who = snap.source === 'mcp' ? 'MCP ' : '';
  if (snap.running) {
    st.textContent = `${who}执行中…`;
    st.classList.add('running');
  } else if (snap.result) {
    const r = snap.result;
    const secs = (r.duration_ms / 1000).toFixed(1);
    if (r.ok) { st.textContent = `✓ ${who}完成，用时 ${secs} 秒`; st.classList.add('ok'); }
    else if (r.timed_out) { st.textContent = '超时，远端可能仍在运行'; st.classList.add('err'); }
    else if (r.cancelled) { st.textContent = '已停止等待，远端可能仍在运行'; st.classList.add('err'); }
    else { st.textContent = `✗ 失败，退出码 ${r.exit_code == null ? '-' : r.exit_code}`; st.classList.add('err'); }
  }
}

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch (_) { return []; }
}

function pushHistory(lang, code) {
  const list = loadHistory().filter((x) => !(x.lang === lang && x.code === code));
  list.unshift({ lang, code });
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 30))); } catch (_) { /* ignore */ }
  renderHistory();
}

function renderHistory() {
  const sel = $('#term-history');
  const list = loadHistory();
  sel.textContent = '';
  const head = document.createElement('option');
  head.value = '';
  head.textContent = list.length ? '选择一条' : '暂无';
  sel.appendChild(head);
  list.forEach((x, i) => {
    const first = x.code.trim().split('\n')[0];
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = `[${x.lang === 'shell' ? 'Shell' : 'Py'}] ${first.slice(0, 40)}${first.length > 40 ? '…' : ''}`;
    sel.appendChild(o);
  });
  sel.value = '';
  if (sel._mem) sel._mem.refresh();
}

$('#term-history').addEventListener('change', (e) => {
  if (e.target.value === '') return;
  const item = loadHistory()[Number(e.target.value)];
  e.target.value = '';
  e.target._mem.refresh();
  if (!item) return;
  $('#term-code').value = item.code;
  $('#term-lang').value = item.lang;
  $('#term-lang')._mem.refresh();
  $('#term-code').focus();
});

$('#btn-term-run').addEventListener('click', (e) => withBusy(e.target, async () => {
  const code = $('#term-code').value;
  if (!code.trim()) throw new Error('请输入代码');
  const lang = $('#term-lang').value;
  const held = termMachine();
  if (!held) throw new Error('没有持有的机器');
  const id = held.account;
  const r = await api('POST', accApi(id, '/exec'), {
    code, lang, timeout_secs: Number($('#term-timeout').value), session: held.name,
  });
  const runs = state.execs[id] = state.execs[id] || {};
  if (r.exec && (!runs[r.exec.session] || runs[r.exec.session].run_id !== r.run_id)) runs[r.exec.session] = r.exec;
  pushHistory(lang, code);
  renderExec(true);
}));

$('#term-code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (!$('#btn-term-run').disabled) $('#btn-term-run').click();
  }
});

$('#btn-term-cancel').addEventListener('click', (e) => withBusy(e.target, async () => {
  const held = termMachine();
  if (!held) return;
  await api('POST', accApi(held.account, `/exec/cancel?session=${encodeURIComponent(held.name)}`));
}));

$('#btn-term-restart').addEventListener('click', (e) => withBusy(e.target, async () => {
  const held = termMachine();
  if (!held) throw new Error('没有持有的机器');
  if (!(await memConfirm(`重启 ${held.name} 的内核会中断正在运行的代码，内核里的变量也会丢失。确定？`))) return;
  const r = await api('POST', accApi(held.account, `/kernel/restart?session=${encodeURIComponent(held.name)}`));
  toast(r.ok ? '内核已重启' : `重启失败：${r.summary}`, r.ok ? 'success' : 'error');
}));

$('#btn-term-clear').addEventListener('click', () => { $('#term-output').textContent = ''; });

// ---------- MCP ----------

async function loadMcp() {
  state.mcp = await api('GET', '/api/mcp');
  renderMcp();
}

function renderMcp() {
  const m = state.mcp;
  if (!m) return;
  $('#mcp-enabled').checked = m.enabled;
  $('#mcp-allow-query').checked = m.allow_query;
  $('#mcp-allow-control').checked = m.allow_control;
  $('#mcp-allow-exec').checked = m.allow_exec;
  $('#mcp-allow-config').checked = m.allow_config;
  const fresh = state.mcpToken;
  $('#mcp-token-state').textContent = fresh
    ? '新令牌只显示这一次，请现在复制保存：'
    : (m.has_token ? '已设置令牌。令牌只在生成时显示，忘记了可以重新生成（旧令牌会失效）。' : '还没有令牌，生成后即可启用。');
  $('#mcp-token-box').classList.toggle('hidden', !fresh);
  if (fresh) $('#mcp-token').value = fresh;
  const token = fresh || '<令牌>';
  const url = `${location.origin}/mcp`;
  $('#mcp-snip-cc').textContent =
    `claude mcp add --transport http colab-grabber ${url} --header "Authorization: Bearer ${token}"`;
  $('#mcp-snip-json').textContent = JSON.stringify(
    { mcpServers: { 'colab-grabber': { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  $('#mcp-snip-url').textContent = `${url}/${token}`;
}

['#mcp-enabled', '#mcp-allow-query', '#mcp-allow-control', '#mcp-allow-exec', '#mcp-allow-config'].forEach((sel) => {
  $(sel).addEventListener('change', async () => {
    const body = {
      enabled: $('#mcp-enabled').checked,
      allow_query: $('#mcp-allow-query').checked,
      allow_control: $('#mcp-allow-control').checked,
      allow_exec: $('#mcp-allow-exec').checked,
      allow_config: $('#mcp-allow-config').checked,
    };
    try {
      state.mcp = await api('PUT', '/api/mcp', body);
      toast('已保存', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
    renderMcp();
  });
});

$('#btn-mcp-token').addEventListener('click', (e) => withBusy(e.target, async () => {
  if (state.mcp && state.mcp.has_token &&
      !(await memConfirm('生成新令牌后旧令牌立即失效，已配置的 AI 客户端需要换成新令牌。确定？'))) return;
  const r = await api('POST', '/api/mcp/token');
  state.mcp = r.settings;
  state.mcpToken = r.token;
  renderMcp();
  toast('已生成新令牌，MCP 已启用', 'success');
}));

/** Copy text, with a toast; without clipboard permission it falls back to a hidden field (every page uses it). */
async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      toast('已复制', 'success');
      return true;
    }
  } catch (_) { /* the fallback below */ }
  let ok = false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(ta);
  try { ta.select(); ok = document.execCommand('copy'); } catch (_) { ok = false; }
  ta.remove();
  toast(ok ? '已复制' : '复制失败，请手动选中复制', ok ? 'success' : 'error');
  return ok;
}

document.querySelectorAll('.copy-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const el = $(btn.dataset.copy);
    copyText(el.value !== undefined && el.tagName === 'INPUT' ? el.value : el.textContent);
  });
});

// ---------- credentials of the selected account ----------

async function loadCredentials() {
  const id = state.current;
  if (!id) return;
  const c = await api('GET', accPath('/credentials'));
  if (id !== state.current) return;
  $$('input[name=auth-mode]').forEach((r) => { r.checked = r.value === c.auth_mode; });
  $('#adc-info').textContent = c.adc
    ? `已上传：${c.adc.type}${c.adc.account ? ` · ${c.adc.account}` : ''}`
    : '未上传';
}

async function loadOauth() {
  const id = state.current;
  if (!id) return;
  const r = await api('GET', accPath('/oauth'));
  if (id !== state.current) return;
  renderFlow(r.flow && !r.flow.done ? r.flow : null);
}

$('#btn-save-mode').addEventListener('click', (e) => withBusy(e.target, async () => {
  const r = $$('input[name=auth-mode]').find((x) => x.checked);
  if (!r) throw new Error('请选择认证方式');
  await api('POST', accPath('/credentials/mode'), { mode: r.value });
  toast('已切换', 'success');
  await loadCredentials();
}));

$('#btn-cred-test').addEventListener('click', (e) => withBusy(e.target, async () => {
  const out = $('#cred-output');
  showOutput(out, '正在执行 colab usage …');
  const r = await api('POST', accPath('/credentials/test'));
  let head = r.ok ? '✅ 凭证可用' : '❌ 凭证不可用';
  if (r.auth_required) head += '（需要登录：请用 OAuth 登录或上传 ADC 文件）';
  showOutput(out, `${head}\n\n${r.output}`);
}));

$('#btn-cli-logout').addEventListener('click', (e) => withBusy(e.target, async () => {
  if (!(await memConfirm(`确定清除「${accountName(state.current)}」保存的 OAuth 登录？`))) return;
  const r = await api('POST', accPath('/credentials/logout'));
  showOutput($('#cred-output'), r.output);
}));

function renderFlow(flow) {
  const out = $('#oauth-output');
  if (!flow) { out.classList.add('hidden'); $('#oauth-step').classList.add('hidden'); return; }
  if (flow.output) showOutput(out, flow.output);
  const waitingCode = flow.url && !flow.done && !flow.code_submitted;
  $('#oauth-step').classList.toggle('hidden', !waitingCode);
  if (flow.url) $('#oauth-url').href = flow.url;
}

$('#btn-oauth-start').addEventListener('click', (e) => withBusy(e.target, async () => {
  showOutput($('#oauth-output'), '正在启动 colab …');
  const { flow } = await api('POST', accPath('/oauth/start'));
  renderFlow(flow);
  if (flow.done && flow.success) {
    toast('已经登录过了，凭证可用', 'success');
  } else if (flow.url) {
    $('#oauth-code').value = '';
    $('#oauth-code').focus();
    toast('请打开授权页面完成登录');
  } else if (flow.done) {
    toast('colab 命令已退出，请查看输出', 'error');
  } else {
    toast('暂未拿到授权链接，请查看输出', 'error');
  }
}));

$('#btn-oauth-submit').addEventListener('click', (e) => withBusy(e.target, async () => {
  const code = $('#oauth-code').value.trim();
  if (!code) throw new Error('请粘贴授权码');
  showOutput($('#oauth-output'), '正在提交授权码 …');
  const { flow } = await api('POST', accPath('/oauth/code'), { code });
  renderFlow(flow);
  $('#oauth-step').classList.add('hidden');
  if (flow.success) {
    toast('登录成功', 'success');
    await loadCredentials();
  } else if (flow.done) {
    toast('登录失败，请查看输出', 'error');
  } else {
    toast('仍在等待 colab 完成，请稍后点「测试凭证」确认');
  }
}));

$('#btn-oauth-cancel').addEventListener('click', (e) => withBusy(e.target, async () => {
  await api('POST', accPath('/oauth/cancel'));
  renderFlow(null);
}));

$('#adc-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (f) $('#adc-text').value = await f.text();
});

$('#btn-adc-upload').addEventListener('click', (e) => withBusy(e.target, async () => {
  const content = $('#adc-text').value.trim();
  if (!content) throw new Error('请选择文件或粘贴 JSON');
  const r = await api('POST', accPath('/credentials/adc'), { content });
  toast(`已上传（${r.type}），认证方式已切换为 ADC`, 'success');
  $('#adc-text').value = '';
  $('#adc-file').value = '';
  await loadCredentials();
}));

$('#btn-adc-delete').addEventListener('click', (e) => withBusy(e.target, async () => {
  if (!(await memConfirm('确定删除已上传的 ADC 凭证？'))) return;
  await api('DELETE', accPath('/credentials/adc'));
  toast('已删除');
  await loadCredentials();
}));

// ---------- boot ----------

document.querySelectorAll('select').forEach((sel) => { if (!sel._mem) enhanceSelect(sel); });
renderHistory();

// started once every script of the page has run: the 创作 pages are drawn by the files after this one
document.addEventListener('DOMContentLoaded', async () => {
  // the event stream and the account list set off together; the list is the login check as well
  connectEvents();
  try {
    await showApp(await api('GET', '/api/accounts'));
  } catch (_) {
    showLogin();
  }
});

// ---------- the 设置 tab: panel-wide settings ----------

/** Whether new results of the pages go straight into the 素材库 (the default) instead of waiting for a verdict. */
const autoKeepResults = () => !state.settings || state.settings.auto_keep !== false;

function applySettings(s) {
  if (!s || typeof s !== 'object') return;
  state.settings = s;
  renderSettings();
  pageHook('pageOnSettings', s);
}

/** The 扩写 of the plugin pages (pagegen.js): whether an outside model is set up, and the instruction in use. */
function expandSettings() {
  const e = (state.settings && state.settings.expand) || {};
  return { configured: !!e.configured, system: e.system || e.system_default || '' };
}

function renderSettings() {
  $('#set-auto-keep').checked = autoKeepResults();
  renderExpandSettings();
}

// ---------- 设置: 扩写提示词 (the outside model and the instruction) ----------

/** The card has edits not saved yet: a settings event does not overwrite them. */
let expDirty = false;

function renderExpandSettings(force) {
  const e = (state.settings && state.settings.expand) || {};
  const keyState = $('#exp-key-state');
  keyState.textContent = e.key_set ? `已保存密钥${e.key_tail ? `（…${e.key_tail}）` : ''}。要换就在上面填新的，留空保持不变。` : '还没有填密钥。';
  $('#btn-exp-clear-key').hidden = !e.key_set;
  if (expDirty && !force) return;
  $('#exp-kind').value = e.kind === 'anthropic' ? 'anthropic' : 'openai';
  if ($('#exp-kind')._mem) $('#exp-kind')._mem.refresh();
  $('#exp-base').value = e.base_url || '';
  $('#exp-model').value = e.model || '';
  $('#exp-key').value = '';
  $('#exp-system').value = e.system || e.system_default || '';
  updateExpandPlaceholders();
  expDirty = false;
}

function updateExpandPlaceholders() {
  const anthropic = $('#exp-kind').value === 'anthropic';
  $('#exp-base').placeholder = anthropic ? '例如 https://api.anthropic.com' : '例如 https://api.deepseek.com/v1';
  $('#exp-model').placeholder = anthropic ? '例如 claude-sonnet-4-5' : '例如 deepseek-chat';
}

/** What the card would save; the key only when one was typed. */
function collectExpand() {
  const out = {
    kind: $('#exp-kind').value,
    base_url: $('#exp-base').value.trim(),
    model: $('#exp-model').value.trim(),
    system: $('#exp-system').value,
  };
  const key = $('#exp-key').value.trim();
  if (key) out.api_key = key;
  return out;
}

async function saveExpand(change) {
  const s = await api('PUT', '/api/settings', { expand: change });
  expDirty = false;
  applySettings(s);
  renderExpandSettings(true);
}

$('#tab-settings').addEventListener('input', (e) => {
  if (!e.target.closest('.exp-card') || e.target.id === 'exp-models-search') return;
  expDirty = true;
  // another address or key: the list shown may not be theirs
  if (e.target.id === 'exp-base' || e.target.id === 'exp-key') closeExpModels();
});
$('#exp-kind').addEventListener('change', () => { expDirty = true; updateExpandPlaceholders(); closeExpModels(); });
$('#btn-exp-save').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  await saveExpand(collectExpand());
  toast('已保存', 'success');
}));
$('#btn-exp-clear-key').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  if (!(await memConfirm('删掉保存的密钥？之后要重新填才能用外部模型扩写。', { okText: '删掉' }))) return;
  await saveExpand({ api_key: '' });
  toast('密钥已删掉');
}));
$('#btn-exp-default').addEventListener('click', () => {
  const e = (state.settings && state.settings.expand) || {};
  $('#exp-system').value = e.system_default || '';
  expDirty = true;
});
$('#btn-exp-test').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  const out = $('#exp-output');
  if (expDirty) await saveExpand(collectExpand());
  showOutput(out, '外部模型在扩写「一只橘猫趴在窗台上晒太阳」…');
  try {
    const r = await api('POST', '/api/expand', { prompt: '一只橘猫趴在窗台上晒太阳' });
    showOutput(out, r.text);
  } catch (err) {
    showOutput(out, `没有成功：${err.message}`);
  }
}));

// 获取模型: the models the outside model's service lists (POST /api/expand/models, src/expand.rs), asked
// with the card as it is now, nothing saved; picking one fills 模型名, 保存 keeps it.
const expModels = { list: [], shown: [], active: -1 };
const expModelsOpen = () => !$('#exp-models-pop').hidden;
const finePointer = () => matchMedia('(pointer: fine)').matches;

function closeExpModels(focusButton) {
  const pop = $('#exp-models-pop');
  if (pop.hidden) return;
  pop.hidden = true;
  $('#btn-exp-models').setAttribute('aria-expanded', 'false');
  pop.closest('.card').classList.remove('raise');
  if (focusButton) $('#btn-exp-models').focus();
}

/** Mark item `i` (keys, the mouse); `scroll` brings it into the list's view. */
function setExpModelActive(i, scroll) {
  expModels.active = i;
  const items = $('#exp-models-list').children;
  Array.from(items).forEach((li, j) => li.classList.toggle('active', j === i));
  const li = items[i];
  const search = $('#exp-models-search');
  if (li) search.setAttribute('aria-activedescendant', li.id); else search.removeAttribute('aria-activedescendant');
  if (li && scroll) li.scrollIntoView({ block: 'nearest' });
}

/** The models that match the search; the one in 模型名 is ticked. */
function drawExpModels() {
  const q = $('#exp-models-search').value.trim().toLowerCase();
  const current = $('#exp-model').value.trim();
  const ul = $('#exp-models-list');
  ul.textContent = '';
  expModels.shown = expModels.list.filter((m) => !q || m.id.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q));
  expModels.shown.forEach((m, i) => {
    const li = document.createElement('li');
    li.id = `exp-model-opt-${i}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(m.id === current));
    li.dataset.id = m.id;
    li.textContent = m.id;
    if (m.name) {
      li.classList.add('has-desc');
      const desc = document.createElement('small');
      desc.className = 'mem-select-desc';
      desc.textContent = m.name;
      li.appendChild(desc);
    }
    ul.appendChild(li);
  });
  ul.hidden = !expModels.shown.length;
  $('#exp-models-none').hidden = !!expModels.shown.length;
  const at = expModels.shown.findIndex((m) => m.id === current);
  setExpModelActive(expModels.shown.length ? Math.max(0, at) : -1, true);
}

function pickExpModel(id) {
  const input = $('#exp-model');
  if (input.value.trim() !== id) {
    input.value = id;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  closeExpModels();
  // with a mouse the box shows what was picked; on a phone no keyboard should pop up
  if (finePointer()) input.focus();
  else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

$('#btn-exp-models').addEventListener('click', (e) => {
  if (expModelsOpen()) { closeExpModels(); return; }
  withBusy(e.currentTarget, async () => {
    const c = collectExpand();
    const body = { kind: c.kind, base_url: c.base_url };
    if (c.api_key) body.api_key = c.api_key;
    const r = await api('POST', '/api/expand/models', body);
    const list = (r && Array.isArray(r.models) ? r.models : []).filter((m) => m && typeof m.id === 'string' && m.id);
    if (!list.length) { toast('接口没有列出模型，请直接手填模型名'); return; }
    expModels.list = list;
    $('#exp-models-title').textContent = `接口列出了 ${list.length} 个模型，点一个填进模型名，再点「保存」。`;
    $('#exp-models-search').value = '';
    const pop = $('#exp-models-pop');
    pop.hidden = false;
    $('#btn-exp-models').setAttribute('aria-expanded', 'true');
    pop.closest('.card').classList.add('raise');
    drawExpModels();
    pop.scrollIntoView({ block: 'nearest' });
    if (finePointer()) $('#exp-models-search').focus();
  });
});
$('#exp-models-search').addEventListener('input', drawExpModels);
$('#exp-models-search').addEventListener('keydown', (e) => {
  const n = expModels.shown.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!n) return;
    const down = e.key === 'ArrowDown';
    const i = expModels.active < 0 ? (down ? 0 : n - 1) : (expModels.active + (down ? 1 : -1) + n) % n;
    setExpModelActive(i, true);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const m = expModels.shown[expModels.active];
    if (m) pickExpModel(m.id);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && expModelsOpen()) { e.preventDefault(); closeExpModels(true); }
});
// pressing an item keeps the focus in the search box; the click picks it
$('#exp-models-list').addEventListener('mousedown', (e) => { if (e.target.closest('li')) e.preventDefault(); });
$('#exp-models-list').addEventListener('click', (e) => {
  const li = e.target.closest('li');
  if (li) pickExpModel(li.dataset.id);
});
$('#exp-models-list').addEventListener('mousemove', (e) => {
  const li = e.target.closest('li');
  const i = li ? Array.prototype.indexOf.call(li.parentNode.children, li) : -1;
  if (i >= 0 && i !== expModels.active) setExpModelActive(i, false);
});
document.addEventListener('pointerdown', (e) => {
  if (!expModelsOpen() || !e.target.closest) return;
  if (e.target.closest('#exp-models-pop') || e.target.closest('#btn-exp-models')) return;
  closeExpModels();
});

$('#set-auto-keep').addEventListener('change', async (e) => {
  const box = e.currentTarget;
  box.disabled = true;
  try {
    applySettings(await api('PUT', '/api/settings', { auto_keep: box.checked }));
    toast('已保存', 'success');
  } catch (err) {
    toast(err.message, 'error');
    renderSettings();
  } finally {
    box.disabled = false;
  }
});

// ---------- the 「API」 tab (was apitab.js) ----------

// The 「API」 tab (docs/architecture.md): the address of the panel's OpenAI-compatible chat API, the
// models that run now, the tokens with their usage, and a few examples. Plain script: app.js calls
// apiOnTab() when the tab opens and apiOnEvent() on every `openai` event.
(() => {
  const S = { data: null, seq: 0, last: 0, timer: null, stale: false, usageId: null, usageSeq: 0, howtoBase: '' };
  const $id = (id) => document.getElementById(id);
  const visible = () => !$id('tab-api').classList.contains('hidden');

  /** 1234 -> 1.2k, 2500000 -> 2.5M */
  function num(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    if (n < 1e6) return `${(n / 1000).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '')}k`;
    return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  }
  /** requests / in / out of a usage sum */
  const useText = (u) => (u && u.requests ? `${num(u.requests)} / ${num(u.prompt_tokens)} / ${num(u.completion_tokens)}${u.errors ? `（失败 ${u.errors}）` : ''}` : '0');

  const copyBtn = (getText) => makeButton('复制', 'small api-copy', () => copyText(getText()));

  const base = () => `${location.origin}${(S.data && S.data.base_path) || '/v1'}`;

  // ---------- address and models ----------

  function renderBase() {
    const box = $id('api-base');
    const url = base();
    if (box.dataset.url === url) return;
    box.dataset.url = url;
    box.textContent = '';
    const input = el('input', 'mono api-url');
    input.readOnly = true;
    input.value = url;
    input.setAttribute('aria-label', '接口地址');
    input.addEventListener('focus', () => input.select());
    box.append(input, copyBtn(() => url));
  }

  function ctxText(n) {
    if (!n) return '';
    return n >= 1024 ? `上下文 ${Math.round(n / 1024)}k` : `上下文 ${n}`;
  }

  function renderModels() {
    const box = $id('api-models');
    box.textContent = '';
    const models = S.data.models || [];
    if (!models.length) {
      box.appendChild(el('p', 'muted api-empty', '现在没有机器在运行对话模型：去「创作 › 插件」部署「对话模型」'));
      return;
    }
    models.forEach((m) => {
      const item = el('div', 'api-model');
      const n = (m.instances || []).length;
      const line = el('div', 'api-model-line');
      line.appendChild(el('span', 'mono api-model-id', m.id));
      line.appendChild(el('span', 'muted small api-model-meta', [`${n} 台机器`, ctxText(m.n_ctx), m.vision ? '能看图' : ''].filter(Boolean).join(' · ')));
      item.appendChild(line);
      const sub = [m.plugin_name || m.plugin].concat((m.instances || []).map((i) => `${i.label || i.session}${i.inflight ? `（进行中 ${i.inflight}）` : ''}`));
      item.appendChild(el('div', 'muted small api-model-inst', sub.join(' · ')));
      box.appendChild(item);
    });
  }

  // ---------- tokens ----------

  function cell(tr, label, content, cls) {
    const td = el('td', cls || '');
    td.dataset.label = label;
    if (content instanceof Node) td.appendChild(content); else td.textContent = content;
    tr.appendChild(td);
    return td;
  }

  function tokenRow(t) {
    const revoked = !!t.revoked_at;
    const tr = el('tr', `api-tok${revoked ? ' revoked' : ''}${S.usageId === t.id ? ' open' : ''}`);
    tr.dataset.id = t.id;
    tr.addEventListener('click', (e) => { if (!e.target.closest('button')) showUsage(t); });
    cell(tr, '名称', t.name, 'api-name');
    cell(tr, '令牌', `${t.prefix}…`, 'mono api-prefix');
    cell(tr, '创建', t.created ? fmtNear(t.created, { today: true }) : '-');
    cell(tr, '最近使用', t.last_used ? fmtNear(t.last_used, { today: true }) : '从未');
    const u = t.usage || {};
    cell(tr, '今天', useText(u.today), 'api-use');
    cell(tr, '30 天', useText(u.last30), 'api-use');
    cell(tr, '状态', el('span', `mon-state ${revoked ? 'err' : 'ok'}`, revoked ? '已吊销' : '使用中'), 'api-state');
    const ops = el('div', 'api-ops');
    ops.appendChild(makeButton('用量', 'small', () => showUsage(t)));
    ops.appendChild(makeButton('改名', 'small', () => renameToken(t)));
    if (!revoked) ops.appendChild(makeButton('吊销', 'small danger', () => revokeToken(t)));
    else ops.appendChild(makeButton('删除记录', 'small danger', () => deleteToken(t)));
    cell(tr, '', ops, 'ops');
    return tr;
  }

  function renderTokens() {
    const box = $id('api-tokens');
    box.textContent = '';
    const tokens = S.data.tokens || [];
    if (!tokens.length) {
      box.appendChild(el('p', 'muted api-empty', '还没有令牌：点「新建令牌」，把令牌填进其他程序里。'));
      return;
    }
    const table = el('table', 'api-table');
    const head = el('tr');
    ['名称', '令牌', '创建', '最近使用', '今天', '30 天', '状态', ''].forEach((h) => head.appendChild(el('th', '', h)));
    const thead = el('thead');
    thead.appendChild(head);
    const body = el('tbody');
    tokens.forEach((t) => body.appendChild(tokenRow(t)));
    table.append(thead, body);
    const wrap = el('div', 'api-table-wrap');
    wrap.appendChild(table);
    box.append(wrap, el('p', 'muted small api-legend', '今天、30 天一栏里依次是：请求数 / 输入 token / 输出 token。点一行看每天的用量。'));
  }

  async function newToken() {
    const name = await memPrompt('新建令牌', { placeholder: '令牌名称，例如 Cherry Studio', maxLength: 40, okText: '创建' });
    if (!name) return;
    let r;
    try { r = await api('POST', '/api/openai/tokens', { name }); } catch (e) { toast(e.message, 'error'); return; }
    showSecret(r.token, r.item);
    load();
  }

  function showSecret(secret, item) {
    openModal((box, close) => {
      box.classList.add('api-secret-modal');
      box.appendChild(el('h2', '', `令牌「${item.name}」`));
      box.appendChild(el('p', 'modal-msg api-warn', '这个令牌只显示这一次：关掉以后就看不到了，丢了可以再建一个'));
      const row = el('div', 'api-secret-row');
      const input = el('input', 'mono api-secret');
      input.readOnly = true;
      input.value = secret;
      input.setAttribute('aria-label', '令牌');
      input.addEventListener('focus', () => input.select());
      row.append(input, copyBtn(() => secret));
      box.appendChild(row);
      const { cancel, ok } = modalButtons(box, '', '我已保存', 'primary');
      cancel.remove();
      box.addEventListener('submit', (e) => { e.preventDefault(); close(); });
      return input;
    }, () => {});
  }

  async function renameToken(t) {
    const name = await memPrompt('改名', { value: t.name, maxLength: 40 });
    if (!name || name === t.name) return;
    try { await api('PATCH', `/api/openai/tokens/${encodeURIComponent(t.id)}`, { name }); } catch (e) { toast(e.message, 'error'); return; }
    toast('已改名', 'success');
    load();
  }

  async function revokeToken(t) {
    if (!(await memConfirm('吊销后用这个令牌的程序马上不能再用。确定？', { okText: '吊销' }))) return;
    try { await api('POST', `/api/openai/tokens/${encodeURIComponent(t.id)}/revoke`); } catch (e) { toast(e.message, 'error'); return; }
    toast(`已吊销「${t.name}」`, 'success');
    load();
  }

  async function deleteToken(t) {
    if (!(await memConfirm(`删除令牌「${t.name}」的记录？它的用量也会一起删掉。`, { okText: '删除' }))) return;
    try { await api('DELETE', `/api/openai/tokens/${encodeURIComponent(t.id)}`); } catch (e) { toast(e.message, 'error'); return; }
    if (S.usageId === t.id) closeUsage();
    toast('已删除', 'success');
    load();
  }

  // ---------- per-day usage of one token ----------

  function closeUsage() {
    S.usageId = null;
    $id('api-usage').classList.add('hidden');
    document.querySelectorAll('#api-tokens .api-tok.open').forEach((r) => r.classList.remove('open'));
  }

  async function showUsage(t) {
    S.usageId = t.id;
    document.querySelectorAll('#api-tokens .api-tok').forEach((r) => r.classList.toggle('open', r.dataset.id === t.id));
    await drawUsage();
    const box = $id('api-usage');
    if (box.scrollIntoView && !S.noScroll) box.scrollIntoView({ block: 'nearest' });
  }

  async function drawUsage() {
    const id = S.usageId;
    if (!id) return;
    const t = ((S.data && S.data.tokens) || []).find((x) => x.id === id);
    const ask = ++S.usageSeq;
    let r;
    try { r = await api('GET', `/api/openai/tokens/${encodeURIComponent(id)}/usage?days=30`); } catch (e) {
      if (ask === S.usageSeq) toast(e.message, 'error');
      return;
    }
    if (ask !== S.usageSeq || S.usageId !== id) return;
    const box = $id('api-usage');
    box.textContent = '';
    const head = el('div', 'card-head api-usage-head');
    head.appendChild(el('h3', 'sub', `用量：${t ? t.name : id}（最近 30 天）`));
    head.appendChild(makeButton('关闭', 'small ghost api-usage-close', closeUsage));
    box.appendChild(head);
    const table = el('table', 'mon-table api-days');
    const tr = el('tr');
    ['日期', '请求', '失败', '输入 token', '输出 token'].forEach((h) => tr.appendChild(el('th', '', h)));
    const thead = el('thead');
    thead.appendChild(tr);
    const body = el('tbody');
    (r.days || []).forEach((d) => {
      const row = el('tr', d.requests ? '' : 'zero');
      [d.day, num(d.requests), num(d.errors), num(d.prompt_tokens), num(d.completion_tokens)].forEach((x) => row.appendChild(el('td', '', x)));
      body.appendChild(row);
    });
    table.append(thead, body);
    const wrap = el('div', 'mon-table-wrap api-days-wrap');
    wrap.appendChild(table);
    box.appendChild(wrap);
    box.classList.remove('hidden');
  }

  // ---------- how to use ----------

  function renderHowto() {
    const url = base();
    if (S.howtoBase === url) return;
    S.howtoBase = url;
    const box = $id('api-howto');
    const open = box.open;
    box.textContent = '';
    box.appendChild(el('summary', '', '怎么用（curl、Python、Claude Code、Codex）'));
    // Anthropic's clients add /v1/messages to the address themselves
    const host = url.replace(/\/v1$/, '');
    box.appendChild(el('p', 'muted', `三种格式都能用：OpenAI Chat Completions（${url}/chat/completions）、OpenAI Responses（${url}/responses）、Anthropic Messages（${url}/messages）。令牌放在 Authorization: Bearer 或 x-api-key 里都行。`));
    const snip = (title, text) => {
      box.appendChild(el('h3', 'sub', title));
      const s = el('div', 'snip');
      const pre = el('pre', 'output code', text);
      s.append(pre, copyBtn(() => text));
      box.appendChild(s);
    };
    snip('curl', `curl ${url}/chat/completions \\\n  -H "Authorization: Bearer cgk-你的令牌" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "模型名", "stream": true, "messages": [{"role": "user", "content": "你好"}]}'`);
    snip('Python（openai 库）', `from openai import OpenAI\n\nclient = OpenAI(base_url="${url}", api_key="cgk-你的令牌")\nstream = client.chat.completions.create(\n    model="模型名",\n    messages=[{"role": "user", "content": "你好"}],\n    stream=True,\n)\nfor chunk in stream:\n    if chunk.choices and chunk.choices[0].delta.content:\n        print(chunk.choices[0].delta.content, end="")`);
    snip('Claude Code（Anthropic 格式）', `export ANTHROPIC_BASE_URL="${host}"\nexport ANTHROPIC_AUTH_TOKEN="cgk-你的令牌"\nexport ANTHROPIC_MODEL="模型名"\nexport ANTHROPIC_DEFAULT_OPUS_MODEL="模型名"\nexport ANTHROPIC_DEFAULT_SONNET_MODEL="模型名"\nexport ANTHROPIC_DEFAULT_HAIKU_MODEL="模型名"\nclaude`);
    snip('Codex（Responses 格式，写进 ~/.codex/config.toml）', `model = "模型名"\nmodel_provider = "colab"\n\n[model_providers.colab]\nname = "Colab Grabber"\nbase_url = "${url}"\nenv_key = "COLAB_API_KEY"\nwire_api = "responses"`);
    box.appendChild(el('p', 'muted', 'Codex 从环境变量读令牌：启动前先 export COLAB_API_KEY="cgk-你的令牌"。'));
    box.appendChild(el('p', 'muted', `客户端里：API 地址填上面的接口地址（Anthropic 格式的客户端填 ${host}，不带 /v1），密钥填令牌，模型选上面列出的名字；只有一个模型在运行时，填什么名字都会用它。`));
    box.appendChild(el('p', 'muted', 'Claude Code 和 Codex 每次都带着很长的提示词和工具说明（常常上万 token），模型的上下文要设得够大；它们很依赖调用工具，小模型接得上，复杂任务的效果会差不少。'));
    box.appendChild(el('p', 'muted', '长回答请用流式（stream）。'));
    box.open = open;
  }

  // ---------- loading ----------

  async function load() {
    const ask = ++S.seq;
    S.last = Date.now();
    S.stale = false;
    let d;
    try { d = await api('GET', '/api/openai'); } catch (e) {
      if (ask === S.seq && visible()) toast(e.message, 'error');
      return;
    }
    if (ask !== S.seq) return;
    S.data = d;
    renderBase();
    renderModels();
    renderTokens();
    renderHowto();
    if (S.usageId) {
      if ((d.tokens || []).some((t) => t.id === S.usageId)) { S.noScroll = true; await drawUsage(); S.noScroll = false; } else closeUsage();
    }
  }

  window.apiOnTab = () => { load(); };

  /** An `openai` event: tokens or usage changed. Refresh at most once a second, and only while the tab shows. */
  window.apiOnEvent = () => {
    if (!visible()) { S.stale = true; return; }
    const wait = S.last + 1000 - Date.now();
    if (wait <= 0) { load(); return; }
    if (!S.timer) S.timer = setTimeout(() => { S.timer = null; if (visible()) load(); else S.stale = true; }, wait);
  };

  $id('api-new').addEventListener('click', newToken);
})();
