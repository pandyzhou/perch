'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  config: null,
  meta: { gpu_models: ['T4', 'L4', 'G4', 'H100', 'A100'], tpu_models: ['v5e1', 'v6e1'] },
  status: null,
  running: false,
  lastLogId: 0,
  es: null,
};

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

// ---------- themed components (replace native select / confirm) ----------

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
 * sel.value from code.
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

/** Themed replacement for the browser confirm dialog; resolves to true / false. */
function memConfirm(message, { okText = '确定', cancelText = '取消', danger = true } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const box = document.createElement('div');
    box.className = 'card modal';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    const title = document.createElement('h2');
    title.textContent = '请确认';
    const msg = document.createElement('p');
    msg.className = 'modal-msg';
    msg.textContent = message;
    const row = document.createElement('div');
    row.className = 'row end';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = cancelText;
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = danger ? 'danger' : 'primary';
    ok.textContent = okText;
    row.append(cancel, ok);
    box.append(title, msg, row);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);

    let onKey;
    const done = (v) => {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(v);
    };
    onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Tab') {
        e.preventDefault(); // keep focus inside the dialog
        (document.activeElement === ok ? cancel : ok).focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    cancel.addEventListener('click', () => done(false));
    ok.addEventListener('click', () => done(true));
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) done(false); });
    ok.focus();
  });
}

// ---------- login ----------

function showLogin() {
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  clearTimeout(state.reconnectTimer);
  if (state.es) { state.es.close(); state.es = null; }
}

async function showApp() {
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  activateTab(location.hash.slice(1));
  await Promise.all([loadConfig(), loadStatus(), loadLogs(), loadCredentials()]);
  connectEvents();
  loadMeta();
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

// ---------- tabs ----------

/** Show a tab by name; the name is kept in the URL hash so a reload stays on it. */
function activateTab(name) {
  if (!/^[a-z]+$/.test(name || '')) return false;
  const btn = $(`.tabs button[data-tab="${name}"]`);
  if (!btn) return false;
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
  $$('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== `tab-${name}`));
  return true;
}

$$('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    activateTab(btn.dataset.tab);
    history.replaceState(null, '', `#${btn.dataset.tab}`);
  });
});

// ---------- status ----------

const PHASE_TEXT = { idle: '空闲', grabbing: '抢机中', holding: '已持有机器' };

async function loadStatus() {
  const data = await api('GET', '/api/status');
  state.running = data.running;
  renderStatus(data.status);
}

function renderStatus(s) {
  state.status = s;
  state.running = s.phase === 'grabbing' || s.keepalive_active;

  const badge = $('#phase-badge');
  let text = PHASE_TEXT[s.phase] || s.phase;
  if (s.phase === 'holding') text += s.keepalive_active ? ' · 保活中' : ' · 保活未运行';
  badge.textContent = text;
  badge.className = `badge ${s.phase}`;

  $('#st-phase').textContent = text;
  $('#st-round').textContent = s.round;
  $('#st-attempts').textContent = s.attempts;
  $('#st-current').textContent = s.current_try || '-';
  $('#st-next-label').textContent = s.phase === 'holding' ? '下次保活' : '下次尝试';
  $('#st-started').textContent = fmtTime(s.started_at);
  $('#st-error').textContent = s.last_error || '-';

  const h = s.held;
  $('#held-empty').classList.toggle('hidden', !!h);
  $('#held-info').classList.toggle('hidden', !h);
  if (h) {
    $('#held-label').textContent = h.label;
    $('#held-name').textContent = h.name;
    const a = $('#held-url');
    if (h.url) { a.href = h.url; a.textContent = h.url; } else { a.removeAttribute('href'); a.textContent = '（未获取到）'; }
    $('#held-since').textContent = `${fmtTime(h.since)}（已持有 ${fmtDuration((Date.now() - h.since) / 1000)}）`;
    let ka = s.keepalive_active ? '运行中' : '未运行';
    if (h.last_keepalive) ka += `，上次成功 ${fmtTime(h.last_keepalive)}`;
    if (h.keepalive_failures) ka += `，连续失败 ${h.keepalive_failures} 次`;
    $('#held-keepalive').textContent = ka;
  }
  tickCountdown();
  refreshButtons();
}

function tickCountdown() {
  const s = state.status;
  if (!s) return;
  const el = $('#st-next');
  if (s.next_attempt_at && state.running) {
    el.textContent = `${fmtDuration((s.next_attempt_at - Date.now()) / 1000)} 后`;
  } else {
    el.textContent = '-';
  }
}
setInterval(tickCountdown, 1000);

function refreshButtons() {
  const s = state.status || {};
  const start = $('#btn-start');
  start.textContent = s.held && !s.keepalive_active ? '恢复保活' : '开始抢机';
  start.disabled = state.running;
  $('#btn-stop').disabled = !state.running;
}

$('#btn-start').addEventListener('click', (e) => withBusy(e.target, async () => {
  await api('POST', '/api/task/start');
  toast('任务已启动', 'success');
}));

$('#btn-stop').addEventListener('click', (e) => withBusy(e.target, async () => {
  const s = state.status || {};
  if (s.phase === 'grabbing' && s.current_try &&
      !(await memConfirm('当前有一个申请正在进行，停止会中断它（程序会检查是否已经分配到机器）。确定停止？'))) return;
  await api('POST', '/api/task/stop');
  toast('已停止');
}));

$('#btn-release').addEventListener('click', (e) => withBusy(e.target, async () => {
  if (!(await memConfirm('确定释放这台机器？释放后需要重新抢。'))) return;
  const r = await api('POST', '/api/held/release', { force: false });
  toast(r.message, 'success');
}));

$('#btn-forget').addEventListener('click', (e) => withBusy(e.target, async () => {
  if (!(await memConfirm('只从面板移除，不会调用 colab stop。如果机器还在运行，会继续消耗计算单元。确定？'))) return;
  const r = await api('POST', '/api/held/release', { force: true });
  toast(r.message);
}));

// ---------- logs & events ----------

function appendLog(entry) {
  if (entry.id <= state.lastLogId) return;
  state.lastLogId = entry.id;
  const box = $('#log-box');
  const line = document.createElement('div');
  line.className = `log-line ${entry.level}`;
  const t = document.createElement('span');
  t.className = 't';
  t.textContent = new Date(entry.ts).toLocaleTimeString();
  const m = document.createElement('span');
  m.className = 'm';
  m.textContent = entry.msg;
  line.append(t, m);
  box.appendChild(line);
  while (box.childElementCount > 1000) box.firstElementChild.remove();
  if ($('#log-autoscroll').checked) box.scrollTop = box.scrollHeight;
}

async function loadLogs() {
  const data = await api('GET', '/api/logs');
  data.logs.forEach(appendLog);
}

$('#btn-clear-log').addEventListener('click', () => { $('#log-box').textContent = ''; });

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
  try { await flushSave(); } catch (_) { /* invalid edits are dropped */ }
  setTimeout(() => location.reload(), 600);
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
  es.addEventListener('log', (e) => appendLog(JSON.parse(e.data)));
  es.addEventListener('status', (e) => renderStatus(JSON.parse(e.data)));
  // First message of every (re)connection: server code version + process boot id.
  es.addEventListener('hello', (e) => {
    let info;
    try { info = JSON.parse(e.data); } catch (_) { return; }
    if (ASSET_VERSION && !ASSET_VERSION.startsWith('__') && info.version && info.version !== ASSET_VERSION) {
      reloadForNewVersion(info.version);
      return;
    }
    if (state.boot && info.boot !== state.boot) {
      // the server restarted: log ids start over
      state.lastLogId = 0;
      $('#log-box').textContent = '';
    }
    state.boot = info.boot;
    // catch up on anything missed while disconnected
    loadLogs().catch(() => {});
    loadStatus().catch(() => {});
  });
  es.addEventListener('error', () => {
    // EventSource retries on its own unless the server answered with an error
    // (e.g. 502 from the proxy while the container restarts) - then we retry.
    if (es.readyState === EventSource.CLOSED) scheduleReconnect();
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

// ---------- config ----------

async function loadConfig() {
  state.config = await api('GET', '/api/config');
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
  const w = c.webhook;
  $('#wh-enabled').checked = w.enabled;
  $('#wh-method').value = w.method;
  $('#wh-method')._mem.refresh();
  $('#wh-url').value = w.url;
  $('#wh-headers').value = w.headers;
  $('#wh-body').value = w.body_template;
  $('#wh-on-success').checked = w.on_success;
  $('#wh-on-lost').checked = w.on_lost;
  $('#wh-on-auth').checked = w.on_auth_error;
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
  'gpu:L4': { name: 'NVIDIA L4', vram: '24 GB', ram: '约 53 GB', cpu: '约 12 vCPU', cu: '约 1.5–4.8', tier: '需要计算单元' },
  'gpu:G4': { name: 'NVIDIA RTX PRO 6000 Blackwell', vram: '96 GB', cu: '约 9', tier: '需要计算单元' },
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
      [['显存', spec.vram], ['系统内存', spec.ram], ['CPU', spec.cpu], ['计算单元/小时', spec.cu], ['账号要求', spec.tier]]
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
    note.textContent = 'Google 未公开完整配置，以上为社区实测参考值，以实际分配到的机器为准。';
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
    td.colSpan = 5;
    td.className = 'muted';
    td.textContent = '还没有候选机型，点右上角「添加」';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  list.forEach((c, i) => {
    const tr = document.createElement('tr');
    const cell = (child) => { const td = document.createElement('td'); if (child) td.append(child); tr.appendChild(td); return td; };

    cell(document.createTextNode(String(i + 1)));
    cell(makeSelect([['gpu', 'GPU'], ['tpu', 'TPU'], ['cpu', 'CPU']], c.kind, (v) => {
      c.kind = v;
      const models = modelsFor(v);
      c.model = models.length ? (models.includes(c.model) ? c.model : models[0]) : '';
      if (!shapeOptions(v).some(([val]) => val === shapeValue(c))) c.high_mem = false;
      renderCandidates();
      scheduleSave(0);
    }));
    cell(shapeCell(c, (v) => {
      const [model, hm] = v.split('|');
      c.model = model;
      c.high_mem = hm === 'hm';
      scheduleSave(0);
    }));
    const en = document.createElement('input');
    en.type = 'checkbox';
    en.checked = c.enabled;
    en.addEventListener('change', () => { c.enabled = en.checked; scheduleSave(0); });
    cell(en);

    const ops = cell();
    ops.className = 'ops';
    const mk = (txt, title, disabled, fn) => {
      const b = document.createElement('button');
      b.className = 'ghost small';
      b.textContent = txt;
      b.title = title;
      b.disabled = disabled;
      b.addEventListener('click', () => { fn(); renderCandidates(); scheduleSave(0); });
      ops.appendChild(b);
    };
    mk('↑', '上移', i === 0, () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; });
    mk('↓', '下移', i === list.length - 1, () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; });
    mk('✕', '删除', false, () => { list.splice(i, 1); });
    tbody.appendChild(tr);
  });
}

$('#btn-add-cand').addEventListener('click', () => {
  state.config.candidates.push({ kind: 'gpu', model: state.meta.gpu_models[0] || 'T4', high_mem: false, enabled: true });
  renderCandidates();
  scheduleSave(0);
});

function collectConfig() {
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
  c.webhook = {
    enabled: $('#wh-enabled').checked,
    method: $('#wh-method').value,
    url: $('#wh-url').value.trim(),
    headers: $('#wh-headers').value,
    body_template: $('#wh-body').value,
    on_success: $('#wh-on-success').checked,
    on_lost: $('#wh-on-lost').checked,
    on_auth_error: $('#wh-on-auth').checked,
  };
  return c;
}

// ---------- autosave ----------
// Every edit is saved automatically: toggles/dropdowns at once, text after a
// short pause, numbers when the field loses focus.

const save = { timer: null, inFlight: null, dirty: false };

function setSaveState(kind, text) {
  const el = $('#save-state');
  if (!el) return;
  el.className = `save-state ${kind}`;
  el.textContent = text;
  el.title = kind === 'error' ? text : '';
}

function scheduleSave(delay = 800) {
  save.dirty = true;
  setSaveState('pending', '有改动…');
  clearTimeout(save.timer);
  save.timer = setTimeout(() => { flushSave().catch(() => {}); }, delay);
}

/** Save now if there are pending edits; resolves when the server has them. */
async function flushSave() {
  clearTimeout(save.timer);
  save.timer = null;
  if (save.inFlight) await save.inFlight.catch(() => {});
  if (!save.dirty) return;
  save.dirty = false;
  let cfg;
  try {
    cfg = collectConfig();
  } catch (e) {
    save.dirty = true;
    setSaveState('error', `未保存：${e.message}`);
    throw e;
  }
  setSaveState('pending', '保存中…');
  save.inFlight = api('PUT', '/api/config', cfg);
  try {
    await save.inFlight;
    if (!save.dirty) setSaveState('ok', '已保存');
  } catch (e) {
    save.dirty = true;
    setSaveState('error', `未保存：${e.message}`);
    toast(`配置未保存：${e.message}`, 'error');
    throw e;
  } finally {
    save.inFlight = null;
  }
}

['#tab-config', '#tab-webhook'].forEach((sel) => {
  const root = $(sel);
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('input[type=text], input:not([type]), textarea')) scheduleSave(1000);
    else if (t.matches('input[type=number]')) { save.dirty = true; setSaveState('pending', '有改动…'); }
  });
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.closest('#cand-list')) return; // candidate rows schedule their own saves
    if (t.matches('input, select, textarea')) scheduleSave(t.matches('input[type=checkbox], input[type=radio], select') ? 0 : 200);
  });
});

window.addEventListener('beforeunload', (e) => {
  if (!save.dirty) return;
  try {
    fetch('/api/config', {
      method: 'PUT', keepalive: true, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(collectConfig()),
    });
  } catch (_) {
    e.preventDefault(); // invalid input: let the browser warn about leaving
  }
});

$('#btn-wh-test').addEventListener('click', (e) => withBusy(e.target, async () => {
  const out = $('#wh-output');
  try {
    await flushSave();
    const r = await api('POST', '/api/webhook/test');
    showOutput(out, `发送成功，HTTP ${r.http_status}`);
  } catch (err) {
    showOutput(out, `发送失败：${err.message}`);
  }
}));

// ---------- credentials ----------

async function loadCredentials() {
  const c = await api('GET', '/api/credentials');
  $$('input[name=auth-mode]').forEach((r) => { r.checked = r.value === c.auth_mode; });
  $('#adc-info').textContent = c.adc
    ? `已上传：${c.adc.type}${c.adc.account ? ` · ${c.adc.account}` : ''}`
    : '未上传';
}

$('#btn-save-mode').addEventListener('click', (e) => withBusy(e.target, async () => {
  const r = $$('input[name=auth-mode]').find((x) => x.checked);
  if (!r) throw new Error('请选择认证方式');
  await api('POST', '/api/credentials/mode', { mode: r.value });
  toast('已切换', 'success');
  await loadCredentials();
}));

$('#btn-cred-test').addEventListener('click', (e) => withBusy(e.target, async () => {
  const out = $('#cred-output');
  showOutput(out, '正在执行 colab usage …');
  const r = await api('POST', '/api/credentials/test');
  let head = r.ok ? '✅ 凭证可用' : '❌ 凭证不可用';
  if (r.auth_required) head += '（需要登录：请用 OAuth 登录或上传 ADC 文件）';
  showOutput(out, `${head}\n\n${r.output}`);
}));

$('#btn-cli-logout').addEventListener('click', (e) => withBusy(e.target, async () => {
  if (!(await memConfirm('确定清除保存的 OAuth 登录？'))) return;
  const r = await api('POST', '/api/credentials/logout');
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
  const { flow } = await api('POST', '/api/oauth/start');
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
  const { flow } = await api('POST', '/api/oauth/code', { code });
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
  await api('POST', '/api/oauth/cancel');
  renderFlow(null);
}));

$('#adc-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (f) $('#adc-text').value = await f.text();
});

$('#btn-adc-upload').addEventListener('click', (e) => withBusy(e.target, async () => {
  const content = $('#adc-text').value.trim();
  if (!content) throw new Error('请选择文件或粘贴 JSON');
  const r = await api('POST', '/api/credentials/adc', { content });
  toast(`已上传（${r.type}），认证方式已切换为 ADC`, 'success');
  $('#adc-text').value = '';
  $('#adc-file').value = '';
  await loadCredentials();
}));

$('#btn-adc-delete').addEventListener('click', (e) => withBusy(e.target, async () => {
  if (!(await memConfirm('确定删除已上传的 ADC 凭证？'))) return;
  await api('DELETE', '/api/credentials/adc');
  toast('已删除');
  await loadCredentials();
}));

// ---------- sessions ----------

$('#btn-sessions-refresh').addEventListener('click', (e) => withBusy(e.target, async () => {
  const out = $('#sessions-output');
  out.textContent = '查询中 …';
  const r = await api('GET', '/api/sessions');
  out.textContent = r.output || (r.ok ? '没有活动会话' : r.summary);
}));

$('#btn-session-stop').addEventListener('click', (e) => withBusy(e.target, async () => {
  const name = $('#stop-name').value.trim();
  if (!name) throw new Error('请输入会话名');
  if (!(await memConfirm(`确定停止会话 ${name}？`))) return;
  const r = await api('POST', '/api/sessions/stop', { name });
  toast(r.ok ? `已停止 ${name}` : `停止失败：${r.summary}`, r.ok ? 'success' : 'error');
  $('#btn-sessions-refresh').click();
}));

$('#btn-usage').addEventListener('click', (e) => withBusy(e.target, async () => {
  const out = $('#usage-output');
  out.textContent = '查询中 …';
  const r = await api('GET', '/api/usage');
  out.textContent = r.output || r.summary;
}));

// ---------- boot ----------

document.querySelectorAll('select').forEach((sel) => { if (!sel._mem) enhanceSelect(sel); });

(async () => {
  try {
    await api('GET', '/api/me');
    await showApp();
  } catch (_) {
    showLogin();
  }
})();
