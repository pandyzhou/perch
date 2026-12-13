// The 「API」 tab (docs/chat-speech.md §3.9): the address of the panel's OpenAI-compatible chat API, the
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

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      // no clipboard permission: select a hidden field and copy the old way
      const t = document.createElement('textarea');
      t.value = text;
      t.style.cssText = 'position:fixed;left:-1000px;top:0';
      document.body.appendChild(t);
      t.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_e) { /* refused */ }
      t.remove();
      if (!ok) { toast('复制失败，请手动选中复制', 'error'); return; }
    }
    toast('已复制', 'success');
  }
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
    box.appendChild(el('summary', '', '怎么用（curl、Python、客户端设置）'));
    const snip = (title, text) => {
      box.appendChild(el('h3', 'sub', title));
      const s = el('div', 'snip');
      const pre = el('pre', 'output code', text);
      s.append(pre, copyBtn(() => text));
      box.appendChild(s);
    };
    snip('curl', `curl ${url}/chat/completions \\\n  -H "Authorization: Bearer cgk-你的令牌" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "模型名", "stream": true, "messages": [{"role": "user", "content": "你好"}]}'`);
    snip('Python（openai 库）', `from openai import OpenAI\n\nclient = OpenAI(base_url="${url}", api_key="cgk-你的令牌")\nstream = client.chat.completions.create(\n    model="模型名",\n    messages=[{"role": "user", "content": "你好"}],\n    stream=True,\n)\nfor chunk in stream:\n    if chunk.choices and chunk.choices[0].delta.content:\n        print(chunk.choices[0].delta.content, end="")`);
    box.appendChild(el('p', 'muted', '客户端里：API 地址填上面的接口地址，密钥填令牌，模型选上面列出的名字。'));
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
