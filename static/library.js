'use strict';

/* ==========================================================================
   素材库: the plugins' generated files and the user's uploads, kept on the panel
   (/api/library). Pictures get thumbnails and the enlarged view, audio and video
   a player, other files a card; anything can be downloaded or deleted, several at
   once too. Uploads are added here. A picture's settings and what can be done with it
   (复用参数, 拿去…) come from the generated plugin pages (static/pagegen.js: pageModeTag,
   pageModeLabel, pageItemActions (else pageImageActions), pageParamsView). Sounds have no enlarged view: their
   card has the player (▶, a progress bar), 改名, 参考文本 (PUT /api/library/meta) and the pages' actions. The enlarged view of pictures lives
   here as well: the plugin pages open it for their own.
   Uses the helpers of app.js ($, api, apiRaw, el, makeButton, toast, ...).
   ========================================================================== */

const LIB_PAGE = 60;
/** Paths one delete request takes (the panel's limit is 500). */
const LIB_DELETE_MAX = 200;
/** The panel takes uploads up to this size. */
const LIB_UPLOAD_MAX = 200 * 1024 * 1024;
const LIB_FILTERS_KEY = 'cg-library';
const LIB_KIND_NAMES = { image: '图片', audio: '音频', video: '视频', text: '文本', other: '其他' };

const LIB = {
  section: 'generated',
  kind: '',
  plugin: '',
  mine: false,
  // what the filters list; replaced when they change, so an answer to the old ones is dropped
  list: { items: [], total: 0, loading: false, again: false, dirty: true, loaded: false },
  shown: false,          // the 素材库 sub-page is the one shown
  selecting: false,
  selected: new Set(),   // library paths
  cards: new Map(),      // library path -> its element, kept so a player keeps playing across redraws
  timer: null,
  uploading: false,
  playing: null,         // the <audio> that plays: one sound at a time
  epoch: 0,              // bumped when the plugins change: sound cards ask the pages for their actions again
};

const libEnc = encodeURIComponent;
// `v` is the file's mtime: the server then lets the browser keep the answer for good
const libFile = (path, mtime) => `/api/library/file?path=${libEnc(path)}${mtime ? `&v=${mtime}` : ''}`;
const libThumb = (path, mtime) => `/api/library/thumb?path=${libEnc(path)}&v=${mtime || 0}`;
// the picture the enlarged view shows: at most 2048 px, far lighter than the original
const libView = (path, mtime) => `${libThumb(path, mtime)}&size=view`;

/** Delete library items, a request per so many; the machines keep their copies. */
async function libDelete(paths) {
  for (let i = 0; i < paths.length; i += LIB_DELETE_MAX) {
    await api('POST', '/api/library/delete', { paths: paths.slice(i, i + LIB_DELETE_MAX) });
  }
}

/** Paths whose delete request is on its way: a second click must not send another. */
const LIB_DELETING = new Set();

/**
 * Delete at once on the page, then tell the server: on a slow link the request may wait behind big
 * pictures, and the page must not look dead meanwhile. A failure puts the items back (reloads the list).
 * `after` runs right after the items left the list (the enlarged view drops its picture there).
 */
async function libDeleteNow(paths, after) {
  const fresh = paths.filter((p) => !LIB_DELETING.has(p));
  if (!fresh.length) return;
  fresh.forEach((p) => LIB_DELETING.add(p));
  toast('正在删除…');
  libForget(fresh);
  if (after) after();
  try {
    await libDelete(fresh);
    toast(fresh.length > 1 ? `已删除 ${fresh.length} 个文件` : '已删除');
  } catch (e) {
    toast(`删除失败：${e.message}，图片已放回`, 'error');
    libLoad(true);
  } finally {
    fresh.forEach((p) => LIB_DELETING.delete(p));
  }
}

// ---------- filters ----------

function libLoadFilters() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LIB_FILTERS_KEY) || '{}') || {}; } catch (_) { saved = {}; }
  if (saved.section === 'generated' || saved.section === 'uploads') LIB.section = saved.section;
  if (saved.kind === '' || LIB_KIND_NAMES[saved.kind]) LIB.kind = saved.kind;
  if (typeof saved.plugin === 'string') LIB.plugin = saved.plugin;
  LIB.mine = !!saved.mine;
}

function libSaveFilters() {
  try {
    localStorage.setItem(LIB_FILTERS_KEY, JSON.stringify({ section: LIB.section, kind: LIB.kind, plugin: LIB.plugin, mine: LIB.mine }));
  } catch (_) { /* for this visit only */ }
}

/** The filters changed: start over with them. */
function libSetFilters(patch) {
  Object.assign(LIB, patch);
  libSaveFilters();
  LIB.list = { items: [], total: 0, loading: false, again: false, dirty: true, loaded: false };
  LIB.selected.clear();
  libRenderFilters();
  libRender();
  if (LIB.shown) libLoad(true);
}

function libQuery(offset, limit) {
  const q = new URLSearchParams({ section: LIB.section, offset: String(offset), limit: String(limit) });
  if (LIB.kind) q.set('kind', LIB.kind);
  if (LIB.section === 'generated') {
    if (LIB.plugin) q.set('plugin', LIB.plugin);
    if (LIB.mine) q.set('mine', '1');
  }
  return q.toString();
}

function libRenderFilters() {
  $$('#lib-card .lib-sections [data-section]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.section === LIB.section)));
  $$('#lib-card .lib-kinds [data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === LIB.kind)));
  const generated = LIB.section === 'generated';
  $('#lib-plugin-label').hidden = !generated;
  $('#lib-mine-label').hidden = !generated;
  $('#lib-mine').checked = LIB.mine;
  $('#btn-lib-upload').hidden = generated;
  libRenderPluginFilter();
  $('#lib-note').textContent = generated
    ? '插件生成的文件传回面板后出现在这里，释放机器后也还在。插件页面上新生成的图片要先点「放入素材库」。'
    : '上传的文件所有插件共用：部署了插件的机器会在几秒内取到它（比如 ComfyUI 的 input 文件夹）。';
  $('#btn-lib-select').setAttribute('aria-pressed', String(LIB.selecting));
  $('#btn-lib-select').textContent = LIB.selecting ? '退出多选' : '多选';
}

/** The plugin filter lists the installed plugins (their files stay after a plugin is disabled). */
function libRenderPluginFilter() {
  const sel = $('#lib-plugin');
  const opts = [['', '全部插件']].concat(pluginList().map((p) => [p.id, p.name]));
  if (LIB.plugin && !opts.some(([v]) => v === LIB.plugin)) opts.push([LIB.plugin, LIB.plugin]);
  const sig = JSON.stringify(opts);
  if (sel.dataset.sig !== sig) {
    sel.textContent = '';
    opts.forEach(([v, text]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = text;
      sel.appendChild(o);
    });
    sel.dataset.sig = sig;
  }
  sel.value = LIB.plugin;
  if (sel._mem) sel._mem.refresh();
}

// ---------- loading; hooks called by app.js ----------

async function libLoad(reset) {
  const l = LIB.list;
  if (l.loading) {
    l.again = l.again || reset;
    return;
  }
  l.loading = true;
  if (!l.items.length) libRender();
  try {
    // the list follows the library's events: asked for once their stream is there (app.js)
    await whenLive();
    if (l !== LIB.list) return;
    const offset = reset ? 0 : l.items.length;
    // a reload keeps what was loaded already in view
    const limit = reset ? Math.min(200, Math.max(LIB_PAGE, l.items.length)) : LIB_PAGE;
    const r = await api('GET', `/api/library?${libQuery(offset, limit)}`);
    if (l !== LIB.list) return;
    l.items = reset ? r.items : l.items.concat(r.items);
    l.total = r.total;
    l.dirty = false;
    l.loaded = true;
  } catch (e) {
    if (l === LIB.list) toast(e.message, 'error');
  } finally {
    l.loading = false;
    if (l === LIB.list) {
      libRender();
      if (l.again) {
        l.again = false;
        libLoad(true);
      }
    }
  }
}

/** The 素材库 sub-page was shown or left. */
function libOnShown(shown) {
  LIB.shown = shown;
  if (shown && LIB.list.dirty) libLoad(true);
}

/** A `library` event: files arrived, were kept, deleted or uploaded. */
function libOnEvent(change) {
  if (change.section && change.section !== LIB.section) return;
  if (change.plugin && LIB.section === 'generated' && LIB.plugin && change.plugin !== LIB.plugin) return;
  LIB.list.dirty = true;
  if (!LIB.shown) return;
  clearTimeout(LIB.timer);
  LIB.timer = setTimeout(() => libLoad(true), 700);
}

/** The installed plugins changed: their names in the filter, and what their pages can do with a picture. */
function libOnPlugins() {
  LIB.epoch += 1;
  libRenderPluginFilter();
  libRender();
}

/** Items that left the panel: out of the list at once. */
function libForget(paths) {
  const gone = new Set(paths);
  const l = LIB.list;
  const before = l.items.length;
  l.items = l.items.filter((it) => !gone.has(it.path));
  l.total = Math.max(0, l.total - (before - l.items.length));
  paths.forEach((p) => LIB.selected.delete(p));
  libRender();
}

// ---------- the grid ----------

function libExt(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toUpperCase().slice(0, 5) : '文件';
}

/** What a card says about a file under its name: the plugin, the size, the day. */
function libFacts(it) {
  const p = it.plugin ? pluginById(it.plugin) : null;
  return [it.plugin ? (p ? p.name : it.plugin) : '', fmtBytes(it.size || 0), it.mtime ? fmtNear(it.mtime * 1000, { today: true }) : '']
    .filter(Boolean).join(' · ');
}

/** The tag of a picture made by a plugin page: how it was made, in that mode's colour. */
function libModeTag(it) {
  return it.params && typeof pageModeTag === 'function' ? pageModeTag(it) : null;
}

// ---------- sounds ----------

const LIB_TITLE_MAX = 80;
const LIB_TEXT_MAX = 2000;

/** 1:05 for a length in seconds ('' while unknown). */
function libClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '';
  const t = Math.round(sec);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** What a sound is called: its title, else the file name. */
const libSoundName = (it) => it.title || it.name;

/** The answer of the panel for an item replaces it in the list (title and text may have gone). */
function libReplace(item) {
  const i = LIB.list.items.findIndex((x) => x.path === item.path);
  if (i >= 0) LIB.list.items[i] = item;
  libRender();
}

/**
 * Change a sound's 名字 (title) or 参考文本 (text) in a dialog: PUT /api/library/meta. The limits are
 * checked here first, and what the panel says against a change stays in the dialog. An empty text clears.
 */
function libEditMeta(it, field) {
  const isTitle = field === 'title';
  const max = isTitle ? LIB_TITLE_MAX : LIB_TEXT_MAX;
  openModal((box, close) => {
    box.appendChild(el('h2', '', isTitle ? '改名' : '参考文本'));
    box.appendChild(el('p', 'modal-msg', isTitle
      ? `给「${it.name}」起个好认的名字，留空就用文件名。`
      : '这段声音里说的话。有的语音模型克隆音色时要用到'));
    const input = isTitle ? el('input') : el('textarea', 'lib-meta-text');
    if (isTitle) input.type = 'text';
    else input.rows = 5;
    input.value = (isTitle ? it.title : it.text) || '';
    input.placeholder = isTitle ? it.name : '例如：大家好，我是小明。';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', isTitle ? '名字' : '参考文本');
    const count = el('span', 'muted small lib-meta-count');
    const err = el('p', 'error-text small lib-meta-error');
    err.setAttribute('role', 'alert');
    err.hidden = true;
    const problem = () => {
      const v = input.value;
      const n = Array.from(isTitle ? v.trim() : v).length;
      if (isTitle && /[\r\n]/.test(v)) return '名字只能写一行';
      if (n > max) return isTitle ? `名字最多 ${max} 个字（现在 ${n} 个）` : `参考文本最多 ${max} 个字（现在 ${n} 个）`;
      return '';
    };
    const sync = () => {
      count.textContent = `${Array.from(input.value).length} / ${max}`;
      const p = problem();
      err.hidden = !p;
      err.textContent = p;
    };
    input.addEventListener('input', sync);
    sync();
    box.append(input, count, err);
    const row = el('div', 'row end');
    const cancel = makeButton('取消', '', () => close());
    const ok = el('button', 'primary', '保存');
    ok.type = 'submit';
    row.append(cancel, ok);
    box.appendChild(row);
    box.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p = problem();
      if (p) {
        err.hidden = false;
        err.textContent = p;
        input.focus();
        return;
      }
      ok.disabled = true;
      try {
        const body = { path: it.path, [field]: isTitle ? input.value.trim() : input.value };
        const item = await api('PUT', '/api/library/meta', body);
        close();
        if (item && item.path) libReplace(item);
        toast('已保存', 'success');
      } catch (x) {
        err.hidden = false;
        err.textContent = x.message;
        ok.disabled = false;
      }
    });
    return input;
  }, () => {});
}

/** One sound at a time: starting this one stops the one that plays. */
function libTrackPlaying(a) {
  a.addEventListener('play', () => {
    if (LIB.playing && LIB.playing !== a) LIB.playing.pause();
    LIB.playing = a;
  });
}

/** A library sound as the pages take an item (their `canSend` and `send` read src, path, kind, mtime, params…). */
function libPageItem(it) {
  return {
    src: libFile(it.path, it.mtime), name: it.name, path: it.path, mtime: it.mtime, size: it.size, params: it.params || null,
    plugin: it.plugin || null, section: it.section, kind: it.kind, title: it.title || '', text: it.text || '',
  };
}

/** The pages' buttons for a sound (复用参数, 复制文字, 用作参考音色…), as the enlarged view of a picture has them. */
function libPageActions(it) {
  const make = typeof pageItemActions === 'function' ? pageItemActions : typeof pageImageActions === 'function' ? pageImageActions : null;
  if (!make) return [];
  const ctx = {
    button: (label, cls, fn) => {
      const b = makeButton(label, cls);
      b.addEventListener('click', () => withBusy(b, fn));
      return b;
    },
    link: (label, href, name) => {
      const a = el('a', 'gen-btn-link', label);
      a.href = href;
      a.download = name || '';
      return a;
    },
    close: () => {},
    drop: () => {},
  };
  try { return make(libPageItem(it), ctx) || []; } catch (_) { return []; }
}

/**
 * The card of a sound: ▶ / ❚❚ with a progress bar, the title (else the file name), the length, the facts, the
 * 参考文本 in short, and the actions. No thumbnail and no enlarged view. `card._lib.update(it)` brings the
 * words in line with a newer item without making the card (and its player) again.
 */
function libSoundCard(card, it) {
  let cur = it;
  const a = el('audio', 'lib-audio');
  a.preload = 'metadata';
  a.hidden = true;
  a.src = libFile(it.path, it.mtime);
  libTrackPlaying(a);
  const play = makeButton('▶', 'gen-audio-play');
  const syncPlay = () => {
    play.textContent = a.paused ? '▶' : '❚❚';
    play.title = a.paused ? '播放' : '暂停';
    play.setAttribute('aria-label', `${play.title} ${libSoundName(cur)}`);
    play.classList.toggle('on', !a.paused);
    card.classList.toggle('playing', !a.paused);
  };
  play.addEventListener('click', (e) => {
    e.stopPropagation();
    if (a.paused) a.play().catch((x) => { if (!x || x.name !== 'AbortError') toast('这段声音放不出来', 'error'); });
    else a.pause();
  });
  ['play', 'pause', 'ended'].forEach((ev) => a.addEventListener(ev, syncPlay));
  const name = el('span', 'gen-audio-title lib-sound-title');
  const bar = el('div', 'gen-audio-bar lib-sound-bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', '播放进度');
  const fill = el('div', 'fill');
  bar.appendChild(fill);
  // a click on the bar jumps there
  bar.addEventListener('click', (e) => {
    if (!a.duration) return;
    const r = bar.getBoundingClientRect();
    a.currentTime = a.duration * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  });
  const main = el('div', 'gen-audio-main');
  main.append(name, bar);
  const dur = el('span', 'gen-audio-dur muted small');
  a.addEventListener('loadedmetadata', () => { dur.textContent = libClock(a.duration); card.classList.remove('missing'); });
  a.addEventListener('timeupdate', () => { fill.style.width = a.duration ? `${Math.min(100, (a.currentTime / a.duration) * 100)}%` : '0%'; });
  a.addEventListener('ended', () => { fill.style.width = '0%'; });
  a.addEventListener('error', () => { card.classList.add('missing'); dur.textContent = '找不到了'; });
  const row = el('div', 'lib-sound-row');
  row.append(a, play, main, dur);
  const tagSlot = el('span', 'lib-sound-tag');
  const facts = el('span', 'lib-facts muted small');
  const ref = el('p', 'lib-reftext small');
  const acts = el('div', 'lib-actions');
  const dl = el('a', 'btn-link', '下载');
  const rename = makeButton('改名', 'small ghost', () => libEditMeta(cur, 'title'));
  const refBtn = makeButton('', 'small ghost', () => libEditMeta(cur, 'text'));
  refBtn.dataset.act = 'text';
  const del = makeButton('删除', 'small ghost');
  del.addEventListener('click', () => withBusy(del, async () => {
    if (!(await memConfirm(`从面板上删除「${libSoundName(cur)}」？删除后无法恢复。`, { okText: '删除' }))) return;
    await libDeleteNow([cur.path]);
  }));
  const pages = el('span', 'lib-page-actions');
  acts.append(dl, rename, refBtn, del, pages);
  card.append(row, tagSlot, facts, ref, acts);

  const state = { epoch: -1 };
  card._lib = {
    update(next) {
      cur = next;
      const label = libSoundName(next);
      name.textContent = label;
      name.title = [label, next.name !== label ? next.name : '', libFacts(next), next.params && next.params.prompt ? next.params.prompt.slice(0, 120) : ''].filter(Boolean).join('\n');
      facts.textContent = libFacts(next);
      ref.hidden = !next.text;
      ref.textContent = next.text ? `参考文本：${next.text}` : '';
      ref.title = next.text || '';
      dl.href = libFile(next.path, next.mtime);
      dl.download = next.name;
      // 参考文本 is for uploads: a voice to clone from
      refBtn.hidden = next.section !== 'uploads';
      refBtn.textContent = next.text ? '改参考文本' : '参考文本';
      tagSlot.textContent = '';
      const tag = libModeTag(next);
      tagSlot.hidden = !tag;
      if (tag) tagSlot.appendChild(tag);
      syncPlay();
      // the pages' buttons: asked again when the plugins changed or the words did
      const key = `${LIB.epoch}|${next.title || ''}|${next.text || ''}|${next.params ? 1 : 0}`;
      if (state.key !== key) {
        state.key = key;
        pages.textContent = '';
        pages.append(...libPageActions(next));
      }
    },
  };
  card._lib.update(it);
}

function libCard(it) {
  const card = el('div', `lib-item ${it.kind}`);
  card.dataset.path = it.path;
  const title = `${it.name}\n${libFacts(it)}${it.params && it.params.prompt ? `\n${it.params.prompt.slice(0, 120)}` : ''}`;
  if (it.kind === 'image') {
    const b = makeButton('', 'gen-thumb lib-thumb', () => libOpenImage(it.path));
    const img = el('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = it.params && it.params.prompt ? it.params.prompt.slice(0, 80) : it.name;
    img.src = libThumb(it.path, it.mtime);
    b.appendChild(img);
    const tag = libModeTag(it);
    if (tag) b.appendChild(tag);
    b.title = title;
    card.appendChild(b);
  } else if (it.kind === 'audio') {
    libSoundCard(card, it);
  } else {
    if (it.kind === 'video') {
      const v = el('video', 'lib-video');
      v.controls = true;
      v.preload = 'metadata';
      v.src = libFile(it.path, it.mtime);
      card.appendChild(v);
    } else {
      card.appendChild(el('span', 'lib-ext', libExt(it.name)));
    }
    const name = el('span', 'lib-name', it.name);
    name.title = title;
    card.append(name, el('span', 'lib-facts muted small', libFacts(it)));
    const acts = el('div', 'lib-actions');
    const dl = el('a', 'btn-link', '下载');
    dl.href = libFile(it.path, it.mtime);
    dl.download = it.name;
    const del = makeButton('删除', 'small ghost');
    del.addEventListener('click', () => withBusy(del, async () => {
      if (!(await memConfirm(`从面板上删除「${it.name}」？删除后无法恢复。`, { okText: '删除' }))) return;
      await libDeleteNow([it.path]);
    }));
    acts.append(dl, del);
    card.appendChild(acts);
  }
  // in the multiple choice, a click anywhere on the card picks it
  const pick = makeButton('', 'lib-pick', () => libToggle(it.path));
  pick.setAttribute('aria-label', `选择 ${it.name}`);
  card.appendChild(pick);
  return card;
}

function libRender() {
  const l = LIB.list;
  const grid = $('#lib-grid');
  // the mode tag comes from the plugin pages, which appear with the plugins: a card is made again when it changes
  const tagOf = (it) => { const t = it.params ? libModeTag(it) : null; return t ? `${t.className}|${t.textContent}` : ''; };
  // a sound's words are put right in place (its player keeps playing): only the file itself makes a new card
  const sigOf = (it) => (it.kind === 'audio' ? `${it.mtime}:${it.size}` : `${it.mtime}:${it.size}:${it.params ? 1 : 0}:${tagOf(it)}`);
  const keep = new Set();
  l.items.forEach((it, i) => {
    let card = LIB.cards.get(it.path);
    if (!card || card.dataset.sig !== sigOf(it)) {
      if (card) card.remove();
      card = libCard(it);
      card.dataset.sig = sigOf(it);
      LIB.cards.set(it.path, card);
    }
    if (card._lib) card._lib.update(it);
    keep.add(it.path);
    if (grid.children[i] !== card) grid.insertBefore(card, grid.children[i] || null);
    const on = LIB.selected.has(it.path);
    card.classList.toggle('selected', on);
    card.querySelector('.lib-pick').setAttribute('aria-pressed', String(on));
  });
  LIB.cards.forEach((card, path) => {
    if (!keep.has(path)) {
      card.remove();
      LIB.cards.delete(path);
    }
  });
  let empty = grid.querySelector('.lib-empty');
  if (!l.items.length) {
    const kind = LIB.kind ? LIB_KIND_NAMES[LIB.kind] : '文件';
    const text = l.loading || !l.loaded ? '加载中…'
      : LIB.section === 'uploads' ? `还没有上传的${kind}：点「上传文件」，或把文件拖到这里。`
        : LIB.mine ? `还没有页面生成的${kind}。` : `还没有生成的${kind}。`;
    if (!empty) empty = grid.appendChild(el('p', 'muted small gen-empty lib-empty'));
    empty.textContent = text;
  } else if (empty) {
    empty.remove();
  }
  grid.classList.toggle('selecting', LIB.selecting);
  $('#lib-count').textContent = l.total ? `共 ${l.total} 个` : '';
  $('#btn-lib-more').hidden = l.items.length >= l.total;
  $('#lib-selbar').hidden = !LIB.selecting;
  $('#lib-sel-count').textContent = `已选 ${LIB.selected.size} 个`;
  $('#btn-lib-sel-delete').disabled = !LIB.selected.size;
}

// ---------- choosing several ----------

function libSetSelecting(on) {
  LIB.selecting = on;
  LIB.selected.clear();
  libRenderFilters();
  libRender();
}

function libToggle(path) {
  if (!LIB.selecting) return;
  if (LIB.selected.has(path)) LIB.selected.delete(path); else LIB.selected.add(path);
  libRender();
}

async function libDeleteSelected() {
  const paths = Array.from(LIB.selected);
  if (!paths.length) return;
  if (!(await memConfirm(`从面板上删除选中的 ${paths.length} 个文件？删除后无法恢复，机器上的不受影响。`, { okText: '删除' }))) return;
  await libDeleteNow(paths);
}

// ---------- uploads ----------

async function libUpload(files) {
  const list = Array.from(files || []);
  if (!list.length || LIB.uploading) return;
  if (LIB.section !== 'uploads') libSetFilters({ section: 'uploads' });
  LIB.uploading = true;
  const btn = $('#btn-lib-upload');
  btn.disabled = true;
  let done = 0;
  try {
    for (const f of list) {
      if (f.size > LIB_UPLOAD_MAX) {
        toast(`「${f.name}」太大了（上限 200 MB）`, 'error');
        continue;
      }
      toast(list.length > 1 ? `正在上传 ${done + 1}/${list.length}：${f.name}` : `正在上传 ${f.name}…`);
      const r = await apiRaw('POST', `/api/library/upload?name=${libEnc(f.name)}`, {
        body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' },
      });
      if (!r.ok) {
        toast(`「${f.name}」上传失败：${(r.data && r.data.error) || `HTTP ${r.status}`}`, 'error');
        continue;
      }
      done += 1;
    }
    if (done) toast(done > 1 ? `已上传 ${done} 个文件` : '已上传', 'success');
  } finally {
    LIB.uploading = false;
    btn.disabled = false;
    libLoad(true);
  }
}

// ---------- the enlarged view of a picture ----------

/** A picture of the 素材库 in the enlarged view, with the others loaded beside it. */
function libOpenImage(path) {
  if (LIB.selecting) return;
  const images = LIB.list.items.filter((it) => it.kind === 'image');
  const items = images.map(libViewItem);
  const i = images.findIndex((it) => it.path === path);
  if (i >= 0) libOpenLightbox(items, i);
}

/** A library picture as the enlarged view takes it, with what can be done to it. */
function libViewItem(it) {
  const item = {
    src: libFile(it.path, it.mtime), view: libView(it.path, it.mtime), thumb: libThumb(it.path, it.mtime), name: it.name, path: it.path,
    width: it.width, height: it.height, mtime: it.mtime, size: it.size, params: it.params || null,
    plugin: it.plugin || null, section: it.section, kind: it.kind,
    title: it.params && typeof pageModeLabel === 'function' ? pageModeLabel(it.plugin, it.params) : '',
    where: it.section === 'uploads' ? '上传的' : (pluginById(it.plugin) || { name: it.plugin }).name,
  };
  item.actions = (ctx) => {
    const out = [ctx.link('下载', item.src, it.name)];
    // what the plugin pages can do with a picture: its settings again, or the picture as their input
    if (typeof pageImageActions === 'function') out.push(...pageImageActions(item, ctx));
    out.push(ctx.button('删除', 'small danger', async () => {
      if (!(await memConfirm(`从面板上删除「${it.name}」？删除后无法恢复。`, { okText: '删除' }))) return;
      await libDeleteNow([it.path], ctx.drop);
    }));
    return out;
  };
  return item;
}

/** Pixel size of a picture the panel gave no size for, read from the picture itself; null if it does not load. */
function libImageSize(src) {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => resolve(im.naturalWidth && im.naturalHeight ? [im.naturalWidth, im.naturalHeight] : null);
    im.onerror = () => resolve(null);
    im.src = src;
  });
}

/**
 * The enlarged view. The dialog, its side panel and its buttons are ours; the picture is laid out by
 * PhotoSwipe (static/vendor), which lets it be zoomed with the wheel or two fingers, dragged, and
 * swiped on to the next one. PhotoSwipe's own buttons, counter, ways of closing and focus handling are off.
 *
 * An item: { src, view? (a lighter picture shown instead of src), thumb?, name, width?, height?, mtime?, size?, title?, where?, note?, params?,
 * paramsNote?, actions(ctx) }. `actions` gives the buttons and links of the side panel; ctx has
 * button(label, cls, fn), link(label, href, file name), close() and drop() (the item left the list).
 */
function libOpenLightbox(items, index) {
  if (typeof PhotoSwipe !== 'function') {
    toast('看图用的组件没有加载出来，刷新页面再试', 'error');
    return;
  }
  const prevFocus = document.activeElement;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const backdrop = el('div', 'modal-backdrop gen-lb-backdrop');
  const box = el('div', 'card modal gen-lightbox');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', '图片详情');
  box.tabIndex = -1;
  const media = el('div', 'gen-lb-media');
  const side = el('div', 'gen-lb-side');
  box.append(media, side);
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);

  let pswp = null; // shows the picture; a new one takes its place when an image leaves the list
  let shown = null; // the image the side panel describes
  let meta = null;
  let closed = false;
  let onKey = null;
  const onTop = () => Array.from(document.querySelectorAll('.modal-backdrop')).pop() === backdrop;
  const watch = new ResizeObserver(() => { if (pswp) pswp.updateSize(); });
  watch.observe(media);

  function unmount() {
    const old = pswp;
    if (!old) return;
    pswp = null;
    old.destroy();
    if (old.element) old.element.remove(); // PhotoSwipe takes it out by itself, but a moment later
  }
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    watch.disconnect();
    unmount();
    backdrop.remove();
    if (prevFocus && prevFocus.focus && prevFocus.isConnected) prevFocus.focus();
  };
  const go = (d) => {
    if (!pswp) return;
    pswp.mainScroll.moveIndexBy(d, !calm);
    sync();
  };
  // PhotoSwipe takes a pointer's place in its box to be its place on the page less `offset`, and sets
  // `offset` for a box that fills the window: put it right for this box, before every use
  const place = () => {
    if (!pswp || !pswp.element) return;
    const r = pswp.element.getBoundingClientRect();
    pswp.offset.x = r.left + window.pageXOffset;
    pswp.offset.y = r.top + window.pageYOffset;
  };
  ['pointerdown', 'touchstart', 'mousedown'].forEach((t) => media.addEventListener(t, place, { capture: true, passive: true }));

  const nav = (cls, text, label, d) => {
    const b = makeButton(text, `gen-lb-nav ${cls}`, () => go(d));
    b.setAttribute('aria-label', label);
    return b;
  };
  const prev = nav('prev', '‹', '上一张', -1);
  const next = nav('next', '›', '下一张', 1);
  const zoom = makeButton('', 'gen-lb-zoom', () => { if (pswp && pswp.currSlide) pswp.currSlide.toggleZoom(); });
  zoom.hidden = true;
  const loading = el('span', 'gen-lb-loading', '大图加载中…');
  loading.hidden = true;
  media.append(prev, next, zoom, loading);

  function drawZoom() {
    const s = pswp && pswp.currSlide;
    const can = !!s && s.isZoomable();
    zoom.hidden = !can;
    if (!can) return;
    const text = `${Math.round(s.currZoomLevel * 100)}%`;
    const fit = s.currZoomLevel === s.zoomLevels.initial;
    const hint = fit ? `放大到 ${Math.round(s.zoomLevels.secondary * 100)}%` : '缩回到适应大小';
    if (zoom.textContent === text && zoom.dataset.hint === hint) return;
    zoom.textContent = text;
    zoom.dataset.hint = hint;
    zoom.title = fit ? `点一下${hint}；滚轮或双指也能缩放` : `点一下${hint}；按住图片可以拖动`;
    zoom.setAttribute('aria-label', `缩放 ${text}，点一下${hint}`);
  }
  function drawLoading() {
    const s = pswp && pswp.currSlide;
    loading.hidden = !(s && s.content.isLoading());
  }
  function drawMeta() {
    const it = shown;
    if (!it || !meta) return;
    const bits = [];
    if (it.width && it.height) bits.push(`${it.width} × ${it.height}`);
    if (it.note) bits.push(it.note);
    if (it.mtime) bits.push(new Date(it.mtime * 1000).toLocaleString());
    if (it.size) bits.push(fmtBytes(it.size));
    if (items.length > 1) bits.push(`${items.indexOf(it) + 1} / ${items.length}`);
    meta.textContent = bits.join(' · ');
  }

  /** An image left the list (deleted, kept or discarded): on with the others, or close after the last one. */
  function drop(it) {
    const k = items.indexOf(it);
    if (closed || k < 0) return;
    items.splice(k, 1);
    if (!items.length) {
      close();
      return;
    }
    mount(shown && shown !== it ? items.indexOf(shown) : Math.min(k, items.length - 1));
  }

  function drawSide() {
    const it = shown;
    side.textContent = '';
    const head = el('div', 'gen-lb-head');
    head.append(el('h2', '', it.title || '图片'), makeButton('关闭', 'small ghost', close));
    side.appendChild(head);
    if (it.name || it.where) side.appendChild(el('p', 'gen-lb-name', [it.where, it.name].filter(Boolean).join(' · ')));
    meta = el('p', 'muted small gen-lb-meta');
    side.appendChild(meta);
    drawMeta();
    // the settings that made it (or why there are none), from the page it belongs to
    const params = typeof pageParamsView === 'function' ? pageParamsView(it) : [];
    if (params.length) side.append(...params);
    else if (it.paramsNote) side.appendChild(el('p', 'muted small', it.paramsNote));
    const ctx = {
      button: (label, cls, fn) => {
        const b = makeButton(label, cls);
        b.addEventListener('click', () => withBusy(b, fn));
        return b;
      },
      link: (label, href, name) => {
        const a = el('a', 'gen-btn-link', label);
        a.href = href;
        a.download = name || '';
        return a;
      },
      close,
      drop: () => drop(it),
    };
    const acts = el('div', 'gen-lb-actions');
    acts.append(...(it.actions ? it.actions(ctx) : [ctx.link('下载', it.src, it.name)]));
    side.appendChild(acts);
    side.scrollTop = 0;
    // the button that had the focus is gone with the old panel
    if (onTop() && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
  }

  /** Bring the buttons and the side panel in line with the picture PhotoSwipe shows or is moving to. */
  function sync() {
    if (!pswp) return;
    const k = pswp.potentialIndex;
    prev.hidden = items.length < 2;
    next.hidden = items.length < 2;
    [[prev, k <= 0], [next, k >= items.length - 1]].forEach(([b, off]) => {
      if (off && document.activeElement === b) box.focus({ preventScroll: true });
      b.disabled = off;
    });
    if (items[k] && items[k] !== shown) {
      shown = items[k];
      drawSide();
    }
    drawZoom();
    drawLoading();
  }

  const note = (text) => ({ html: `<p class="gen-lb-note">${text}</p>` });
  /** What PhotoSwipe is to show for an image: it lays a picture out by its pixel size, before the picture is there. */
  function slideData(it) {
    if (it.width && it.height) {
      return {
        src: it.view || it.src, width: it.width, height: it.height, msrc: it.thumb || undefined,
        alt: it.params && it.params.prompt ? it.params.prompt.slice(0, 120) : it.name,
      };
    }
    if (it.broken) return note('图片没能加载。');
    if (!it.sizing) {
      it.sizing = libImageSize(it.view || it.src).then((wh) => {
        if (wh) {
          it.width = wh[0];
          it.height = wh[1];
        } else {
          it.broken = true;
        }
        const k = items.indexOf(it);
        if (closed || !pswp || k < 0) return;
        pswp.refreshSlideContent(k);
        if (it === shown) drawMeta();
      });
    }
    return note('加载中…');
  }

  function mount(i) {
    unmount();
    const p = new PhotoSwipe({
      appendToEl: media,
      index: i,
      getViewportSizeFn: () => ({ x: media.clientWidth, y: media.clientHeight }),
      // what this view does without: PhotoSwipe's buttons and counter, its ways of closing, its focus handling
      arrowPrev: false, arrowNext: false, zoom: false, close: false, counter: false, preloader: false,
      escKey: false, closeOnVerticalDrag: false, pinchToClose: false, clickToCloseNonZoomable: false,
      bgClickAction: false, tapAction: false, trapFocus: false, returnFocus: false,
      showHideAnimationType: 'none',
      loop: false,
      preload: [1, 1], // one neighbour each side: a slow link must not queue megabytes before a click
      // what it is here for: a click or a double tap zooms between fitting the box and full size
      imageClickAction: 'zoom',
      doubleTapAction: 'zoom',
      secondaryZoomLevel: (z) => (z.fit <= 0.8 ? 1 : 2),
      maxZoomLevel: (z) => Math.max(1, Math.min(Math.max(2, z.fit * 4), 8192 / Math.max(z.elementSize.x, z.elementSize.y))),
      errorMsg: '图片没能加载。',
    });
    pswp = p;
    const on = (name, fn) => p.on(name, (e) => { if (p === pswp) fn(e); });
    p.addFilter('numItems', () => items.length);
    p.addFilter('itemData', (_data, k) => slideData(items[k]));
    // the small picture stands in until the full one has arrived, for every image
    p.addFilter('placeholderSrc', (src, content) => content.data.msrc || src);
    on('updateScrollOffset', place);
    on('wheel', (e) => {
      // PhotoSwipe's own wheel zooming takes the pointer's place in the window for its place in the box:
      // the same zooming, with the place in the box
      e.preventDefault();
      const ev = e.originalEvent;
      const s = p.currSlide;
      if (!s || !s.isZoomable()) return;
      const r = p.element.getBoundingClientRect();
      const turn = -ev.deltaY * (ev.deltaMode === 1 ? 0.05 : ev.deltaMode ? 1 : 0.002);
      s.zoomTo(s.currZoomLevel * 2 ** turn, { x: ev.clientX - r.left, y: ev.clientY - r.top });
    });
    on('keydown', (e) => {
      // of PhotoSwipe's keys this view keeps z (zoom) and, on an enlarged picture, up and down (move it);
      // the others are handled in onKey, and none while a dialog lies over this one
      const ev = e.originalEvent;
      const keep = ev.key === 'z' || ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && p.currSlide && p.currSlide.isPannable());
      if (!keep || ev.defaultPrevented || !onTop()) e.preventDefault();
    });
    on('change', sync);
    on('moveMainScroll', sync);
    on('zoomPanUpdate', drawZoom);
    on('loadComplete', drawLoading);
    on('close', close);
    p.init();
    p.element.setAttribute('role', 'group');
    p.element.setAttribute('aria-label', '图片');
    place();
    sync();
    drawMeta();
  }

  onKey = (e) => {
    if (!onTop()) return; // a confirm dialog on top handles its own keys
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      // the focus stays in the dialog
      const stops = Array.from(box.querySelectorAll('button:not(:disabled), a[href]')).filter((x) => x.offsetParent);
      const at = stops.indexOf(document.activeElement);
      e.preventDefault();
      if (stops.length) stops[(e.shiftKey ? Math.max(at, 0) - 1 + stops.length : at + 1) % stops.length].focus();
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
      && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
      e.preventDefault();
      go(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });

  mount(index);
  box.focus({ preventScroll: true });
}

// ---------- the page's controls ----------

function libInit() {
  libLoadFilters();
  $$('#lib-card .lib-sections [data-section]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.section !== LIB.section) libSetFilters({ section: b.dataset.section });
  }));
  $$('#lib-card .lib-kinds [data-kind]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.kind !== LIB.kind) libSetFilters({ kind: b.dataset.kind });
  }));
  $('#lib-plugin').addEventListener('change', (e) => libSetFilters({ plugin: e.target.value }));
  $('#lib-mine').addEventListener('change', (e) => libSetFilters({ mine: e.target.checked }));
  $('#btn-lib-refresh').addEventListener('click', () => libLoad(true));
  $('#btn-lib-more').addEventListener('click', () => libLoad(false));
  $('#btn-lib-select').addEventListener('click', () => libSetSelecting(!LIB.selecting));
  $('#btn-lib-sel-done').addEventListener('click', () => libSetSelecting(false));
  $('#btn-lib-sel-all').addEventListener('click', () => {
    LIB.list.items.forEach((it) => LIB.selected.add(it.path));
    libRender();
  });
  $('#btn-lib-sel-delete').addEventListener('click', (e) => withBusy(e.currentTarget, libDeleteSelected));
  $('#btn-lib-upload').addEventListener('click', () => $('#lib-file').click());
  $('#lib-file').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    libUpload(files);
  });
  // files dropped on the card are uploads
  const card = $('#lib-card');
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  card.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    card.classList.add('drag-over');
  });
  card.addEventListener('dragleave', (e) => {
    if (!card.contains(e.relatedTarget)) card.classList.remove('drag-over');
  });
  card.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    card.classList.remove('drag-over');
    libUpload(e.dataTransfer.files);
  });
  libRenderFilters();
  libRender();
}

libInit();
