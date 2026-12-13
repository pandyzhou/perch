'use strict';

/* ==========================================================================
   插件: the held machines and the plugins deployed on them (deploy several at
   once, redeploy, stop, logs, the agent), the installed plugins (install from a
   zip or a link, enable, update to the built-in copy, export, delete), their
   settings, the download tokens, and an editor for a plugin's files. app.js keeps
   the data (state.plugins, state.machines) in step with the panel's events; this
   file draws the 插件 page and acts on it.
   Uses the helpers of app.js ($, api, apiRaw, el, makeButton, toast, openModal, ...).
   ========================================================================== */

const plugEnc = encodeURIComponent;
const plugPath = (id, sub = '') => `/api/plugins/${plugEnc(id)}${sub}`;

function plugInstance(account, session, plugin) {
  const m = machineOf(account, session);
  return (m && m.instances.find((i) => i.plugin === plugin)) || null;
}

/** "plugin.yaml 第 3 行第 5 列，variants[1].id：…", as the panel words a problem. */
function plugProblemText(pr) {
  return `${pr.file} 第 ${pr.line} 行第 ${pr.column} 列${pr.path ? `，${pr.path}` : ''}：${pr.message}`;
}

/** A value that does not count as filled in for a required setting. */
function plugEmpty(s, v) {
  if (s.type === 'secret') return !(v && v.set);
  if (v == null) return true;
  if (typeof v === 'string') return !v.trim();
  if (Array.isArray(v)) return !v.length;
  return false;
}

/** Why a plugin cannot be deployed on a machine, or '' (the panel refuses the same). */
function plugBlocker(p, m) {
  if (p.problems && p.problems.length) return '插件文件有错误：先在「编辑」里改好';
  if (p.placeholder) return `「${p.name}」还不能部署：${p.placeholder}`;
  const missing = (p.settings_schema || []).find((s) => s.required && plugEmpty(s, p.settings[s.id]));
  if (missing) return `先在设置里填写「${missing.label}」`;
  if (p.gpu === 'required' && !/^GPU/.test(m.label || '')) return '需要 GPU，这台机器没有';
  return '';
}

const plugGb = (v) => `${fmtNum(v, 1)} GB`;

/** The GPU memory a plugin declares with a variant (or its own when it has none). */
function plugVram(p, variant) {
  const v = (p.variants || []).find((x) => x.id === variant);
  return v ? v.vram_gb || 0 : p.vram_gb || 0;
}

/** The problems dialog: an install or a save the panel refused, and where in the files. */
function plugProblemsDialog(title, error, problems) {
  openModal((box, close) => {
    box.classList.add('modal-wide');
    box.append(el('h2', '', title));
    if (error) box.appendChild(el('p', 'modal-msg', error));
    const ul = el('ul', 'pl-problems');
    problems.forEach((pr) => ul.appendChild(el('li', '', plugProblemText(pr))));
    box.appendChild(ul);
    const row = el('div', 'row end');
    const ok = el('button', 'primary', '知道了');
    ok.type = 'submit';
    row.appendChild(ok);
    box.appendChild(row);
    box.addEventListener('submit', (e) => { e.preventDefault(); close(); });
    return ok;
  }, () => {});
}

// ---------- the machines and what runs on them ----------

function renderPlugMachines() {
  const box = $('#pm-list');
  const list = state.machines;
  $('#pm-empty').hidden = !list || list.length > 0;
  const loading = box.querySelector('.pm-loading');
  if (!list) {
    if (!loading) box.appendChild(el('p', 'muted pm-loading', '加载中…'));
    return;
  }
  if (loading) loading.remove();
  const old = new Map(Array.from(box.children).map((x) => [x.dataset.key, x]));
  list.forEach((m, i) => {
    const key = machineKey(m.account, m.session);
    const block = old.get(key) || pmBlock(m.account, m.session);
    old.delete(key);
    if (box.children[i] !== block) box.insertBefore(block, box.children[i] || null);
    pmFill(block, m);
  });
  old.forEach((x) => x.remove());
}

/** A machine's block. It stays across updates, so a redraw never takes a click away. */
function pmBlock(account, session) {
  const block = el('div', 'pm-machine');
  block.dataset.key = machineKey(account, session);
  block.setAttribute('role', 'group');
  const head = el('div', 'pm-head');
  head.append(el('span', 'held-label'), el('span', 'held-name mono', session), el('span', 'held-acc'), el('span', 'mon-state pm-agent'));
  const update = makeButton('更新代理程序', 'small pm-update');
  update.addEventListener('click', () => withBusy(update, async () => {
    const r = await api('POST', '/api/plugins/agent/restart', { account, session });
    toast(r.message);
  }));
  const deploy = makeButton('部署插件', 'small primary pm-deploy');
  deploy.addEventListener('click', () => withBusy(deploy, () => plugDeployDialog(account, session)));
  const buttons = el('div', 'row pm-buttons');
  buttons.append(update, deploy);
  head.appendChild(buttons);
  const vram = el('div', 'pm-vram');
  const meter = el('div', 'meter');
  meter.appendChild(el('div', 'fill'));
  vram.append(el('span', 'pm-vram-k', '插件声明'), meter, el('span', 'pm-vram-text'));
  // what the GPU really holds, from the monitoring probe: apart from the plugins' declared figures
  const live = el('div', 'pm-vram pm-live');
  const lmeter = el('div', 'meter');
  lmeter.appendChild(el('div', 'fill'));
  live.append(el('span', 'pm-vram-k', '实际占用'), lmeter, el('span', 'pm-vram-text'));
  block.append(head, vram, live, el('p', 'pm-agent-note small'), el('div', 'pm-insts'),
    el('p', 'pm-none muted small', '还没有部署插件：点「部署插件」选择要部署的。'));
  return block;
}

function pmFill(block, m) {
  const tag = accountTag(m.account);
  block.setAttribute('aria-label', [m.label, m.session, tag].filter(Boolean).join(' '));
  block.querySelector('.held-label').textContent = m.label;
  block.querySelector('.held-acc').textContent = tag;
  const a = m.agent || {};
  const [kind, text] = a.installing ? ['running', '正在启动代理程序'] : a.connected ? ['ok', '代理程序已连接']
    : m.instances.length ? ['err', '代理程序未连接'] : ['', '代理程序未启动'];
  const chip = block.querySelector('.pm-agent');
  chip.className = `mon-state pm-agent ${kind}`;
  chip.textContent = text;
  const update = block.querySelector('.pm-update');
  update.hidden = !a.outdated;
  update.disabled = !!a.installing;
  const note = block.querySelector('.pm-agent-note');
  note.textContent = a.outdated ? '代理程序有新版本：下次在这台机器上部署时自动更新，也可以点「更新代理程序」，运行中的插件不受影响。'
    : !a.connected && !a.installing && m.instances.length ? '代理程序与面板的连接断开了，正在等它重新连上。' : '';
  note.hidden = !note.textContent;

  // GPU memory: what the deployed plugins declare, against what the machine has
  const used = m.instances.reduce((s, i) => s + (i.vram_gb || 0), 0);
  const meter = block.querySelector('.pm-vram .meter');
  const vtext = block.querySelector('.pm-vram-text');
  if (m.vram_gb) {
    const ratio = used / m.vram_gb;
    meter.hidden = false;
    meter.className = `meter ${ratio > 1 ? 'crit' : ratio > 0.85 ? 'warn' : ''}`;
    meter.querySelector('.fill').style.width = `${Math.min(100, Math.round(ratio * 100))}%`;
    const src = m.vram_source === 'probe' ? '探针测得' : '按型号估计';
    vtext.textContent = `${plugGb(used)} / 共 ${plugGb(m.vram_gb)}${ratio > 1 ? '，超出了' : ''}`;
    vtext.title = `已部署的插件各自声明要用的显存之和；这台机器的显存是${src}的`;
  } else {
    meter.hidden = true;
    vtext.textContent = `显存未知${used ? ` · 插件声明 ${plugGb(used)}` : ''}`;
    vtext.title = '';
  }
  pmLiveFill(block);

  const box = block.querySelector('.pm-insts');
  const old = new Map(Array.from(box.children).map((x) => [x.dataset.plugin, x]));
  m.instances.forEach((inst, i) => {
    const row = old.get(inst.plugin) || pmInstRow(m.account, m.session, inst.plugin);
    old.delete(inst.plugin);
    if (box.children[i] !== row) box.insertBefore(row, box.children[i] || null);
    pmInstFill(row, inst);
  });
  old.forEach((x) => x.remove());
  block.querySelector('.pm-none').hidden = m.instances.length > 0;
}

/** The 实际占用 line: the GPU memory in use now, as the monitoring probe measures it (liveVram, app.js). */
function pmLiveFill(block) {
  const [account, ...rest] = block.dataset.key.split('/');
  const live = liveVram(account, rest.join('/'));
  const row = block.querySelector('.pm-live');
  const meter = row.querySelector('.meter');
  const text = row.querySelector('.pm-vram-text');
  meter.hidden = !live || !live.total;
  text.classList.toggle('muted', !live);
  if (!live) {
    text.textContent = '没有探针数据（监控探针运行时显示）';
    return;
  }
  const ratio = live.total ? live.used / live.total : 0;
  meter.className = `meter ${ratio > 0.97 ? 'crit' : ratio > 0.85 ? 'warn' : ''}`;
  meter.querySelector('.fill').style.width = `${Math.min(100, Math.round(ratio * 100))}%`;
  const next = `${plugGb(live.used)}${live.total ? ` / 共 ${plugGb(live.total)}` : ''}`;
  if (text.textContent !== next) text.textContent = next;
}

/** One plugin deployed on a machine: its state, progress, error and buttons. */
function pmInstRow(account, session, plugin) {
  const row = el('div', 'pm-inst');
  row.dataset.plugin = plugin;
  const head = el('div', 'pm-inst-head');
  head.append(el('span', 'pm-inst-name'), el('span', 'gen-tag pm-variant'), el('span', 'mon-state pm-phase'));
  const open = makeButton('打开界面', 'small primary pm-open', () => {
    const i = plugInstance(account, session, plugin);
    if (i && i.url) window.open(i.url, '_blank', 'noopener');
  });
  const log = makeButton('日志', 'small pm-log', () => plugLogDialog(account, session, plugin));
  const redeploy = makeButton('重新部署', 'small pm-redeploy');
  redeploy.addEventListener('click', () => withBusy(redeploy, () => plugRedeploy(account, session, plugin)));
  const stop = makeButton('停止', 'small danger pm-stop');
  stop.addEventListener('click', () => withBusy(stop, async () => {
    const i = plugInstance(account, session, plugin);
    const name = i ? i.name : plugin;
    if (!(await memConfirm(`停止 ${session} 上的「${name}」？它在机器上的文件会留着，下次部署更快；面板上保存的文件不受影响。`, { okText: '停止' }))) return;
    const r = await api('POST', '/api/plugins/stop', { account, session, plugin });
    toast(r.message);
  }));
  const buttons = el('div', 'row pm-inst-buttons');
  buttons.append(open, log, redeploy, stop);
  head.appendChild(buttons);
  const step = el('div', 'pm-step');
  step.append(el('span', 'pm-step-text'), el('span', 'pm-pct muted small'));
  const meter = el('div', 'meter pm-meter');
  meter.appendChild(el('div', 'fill'));
  const err = el('div', 'pm-error');
  const full = el('pre', 'pm-error-full');
  full.hidden = true;
  const more = makeButton('展开', 'small ghost pm-error-more', () => {
    full.hidden = !full.hidden;
    more.textContent = full.hidden ? '展开' : '收起';
  });
  err.append(el('span', 'pm-error-line error-text'), more, full);
  row.append(head, el('p', 'pm-changed', '插件已修改，重新部署后生效'), el('p', 'pm-changed pm-settings-changed', '设置改过了，重新部署后生效'), step, meter, err, el('p', 'pm-times muted small'));
  return row;
}

function pmInstFill(row, i) {
  row.className = `pm-inst ${i.phase}`;
  row.querySelector('.pm-inst-name').textContent = i.name;
  const variant = row.querySelector('.pm-variant');
  variant.hidden = !i.variant;
  variant.textContent = i.variant_name || i.variant;
  const [kind] = INSTANCE_PHASE[i.phase] || [''];
  const phase = row.querySelector('.pm-phase');
  phase.className = `mon-state pm-phase ${i.phase === 'ready' && !i.connected ? 'err' : kind}`;
  phase.textContent = instancePhaseText(i);
  row.querySelector('.pm-changed:not(.pm-settings-changed)').hidden = !i.changed;
  row.querySelector('.pm-settings-changed').hidden = !i.settings_changed;
  const deploying = i.phase === 'deploying';
  row.querySelector('.pm-step').hidden = !deploying;
  row.querySelector('.pm-step-text').textContent = i.step || '-';
  row.querySelector('.pm-pct').textContent = i.progress != null ? `${Math.round(i.progress)}%` : '';
  const meter = row.querySelector('.pm-meter');
  meter.hidden = !deploying;
  meter.classList.toggle('busy', i.progress == null);
  meter.querySelector('.fill').style.width = `${i.progress != null ? i.progress : 100}%`;
  const lines = (i.error || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const err = row.querySelector('.pm-error');
  err.hidden = !(i.phase === 'failed' && lines.length);
  row.querySelector('.pm-error-line').textContent = lines.length ? lines[lines.length - 1] : '';
  row.querySelector('.pm-error-full').textContent = i.error || '';
  row.querySelector('.pm-error-more').hidden = lines.length < 2;
  const times = [];
  if (i.started_at) times.push(`开始于 ${fmtNear(i.started_at, { seconds: true, today: true })}`);
  if (i.ready_at) times.push(`就绪于 ${fmtNear(i.ready_at, { seconds: true, today: true })}`);
  if (i.ready_at && i.started_at && i.ready_at >= i.started_at) times.push(`用了 ${fmtDuration((i.ready_at - i.started_at) / 1000)}`);
  row.querySelector('.pm-times').textContent = times.join(' · ');
  const open = row.querySelector('.pm-open');
  open.hidden = !i.url;
  const p = pluginById(i.plugin);
  // the address, as the old ComfyUI card showed it
  open.title = i.url ? `${p && p.web_ui ? `打开 ${p.web_ui.title}：` : ''}${location.origin}${i.url}` : '';
}

/** Deploy the plugins chosen in a dialog on a machine, each on its own. */
async function plugDeployDialog(account, session, preselect) {
  // the machine's memory and the variants it would pick, as they are now: what the page has, unless
  // something can have changed them since (app.js machineCurrent)
  if (!machineCurrent(account, session)) await loadMachines({ again: true }).catch(() => {});
  const m = machineOf(account, session);
  if (!m) throw new Error(`${session} 已经不在面板上了`);
  const here = new Set(m.instances.map((i) => i.plugin));
  const candidates = enabledPlugins().filter((p) => !here.has(p.id));
  const used = m.instances.reduce((s, i) => s + (i.vram_gb || 0), 0);
  await new Promise((resolve) => {
    openModal((box, close) => {
      box.classList.add('modal-wide', 'modal-scroll', 'pd-modal');
      const tag = accountTag(account);
      box.append(el('h2', '', `在 ${session} 上部署插件`), el('p', 'modal-msg', `${m.label}${tag ? `（${tag}）` : ''}。可以选几个，各自部署；这台机器上已有的插件在它那一行「重新部署」。`));
      const rows = [];
      const list = el('div', 'pd-list');
      candidates.forEach((p) => {
        const reason = plugBlocker(p, m);
        const row = el('div', `pd-row${reason ? ' off' : ''}`);
        const pick = el('label', 'inline pd-pick');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.disabled = !!reason;
        cb.checked = !reason && (preselect ? preselect === p.id : candidates.length === 1);
        pick.append(cb, el('span', 'pd-name', p.name));
        row.append(pick, el('span', `gen-tag pl-kind ${p.kind}`, PLUGIN_KIND[p.kind] || p.kind));
        let sel = null;
        if (p.variants.length) {
          const label = el('label', 'inline-select pd-variant', '规格');
          sel = document.createElement('select');
          p.variants.forEach((v) => {
            const o = document.createElement('option');
            o.value = v.id;
            o.textContent = `${v.name}（${plugGb(v.vram_gb || 0)}）`;
            sel.appendChild(o);
          });
          sel.value = m.auto_variants[p.id] || p.variants[0].id;
          label.appendChild(sel);
          row.appendChild(label);
        }
        const need = el('span', 'pd-need muted small');
        row.appendChild(need);
        if (reason) row.appendChild(el('p', 'pd-why error-text small', reason));
        list.appendChild(row);
        rows.push({ p, cb, sel, need });
      });
      if (!candidates.length) {
        list.appendChild(el('p', 'muted', enabledPlugins().length
          ? '启用的插件都已经部署在这台机器上了。' : '还没有启用的插件：在下面「已安装的插件」里启用或安装一个。'));
      }
      const sum = el('p', 'pd-sum');
      box.append(list, sum);
      const { cancel, ok } = modalButtons(box, '取消', '部署', 'primary');
      rows.forEach((r) => { if (r.sel) enhanceSelect(r.sel); });
      const chosen = () => rows.filter((r) => r.cb.checked && !r.cb.disabled);
      const need = (r) => plugVram(r.p, r.sel ? r.sel.value : '');
      const total = () => used + chosen().reduce((s, r) => s + need(r), 0);
      const draw = () => {
        rows.forEach((r) => { r.need.textContent = need(r) ? `声明 ${plugGb(need(r))}` : ''; });
        const t = total();
        const over = m.vram_gb != null && t > m.vram_gb;
        const parts = `已部署 ${plugGb(used)} + 这次 ${plugGb(t - used)} = ${plugGb(t)}`;
        sum.textContent = m.vram_gb != null
          ? `显存：${parts}，这台机器有 ${plugGb(m.vram_gb)}${over ? '。超出了，可能会显存不足而部署失败，仍然可以部署。' : ''}`
          : `显存：${parts}；这台机器的显存未知，没法比较。`;
        sum.classList.toggle('over', over);
        ok.disabled = !chosen().length;
      };
      list.addEventListener('change', draw);
      draw();
      cancel.addEventListener('click', () => { close(); resolve(); });
      box.addEventListener('submit', async (e) => {
        e.preventDefault();
        const picked = chosen();
        if (!picked.length) return;
        const t = total();
        if (m.vram_gb != null && t > m.vram_gb
          && !(await memConfirm(`选中的插件和已部署的一共声明 ${plugGb(t)} 显存，超过这台机器的 ${plugGb(m.vram_gb)}，可能会显存不足而部署失败。仍然部署吗？`, { okText: '仍然部署' }))) return;
        ok.disabled = true;
        const done = [];
        const failed = [];
        for (const r of picked) {
          try {
            done.push((await api('POST', '/api/plugins/deploy', { account, session, plugin: r.p.id, variant: r.sel ? r.sel.value : undefined })).message);
          } catch (err) {
            failed.push(`「${r.p.name}」：${err.message}`);
          }
        }
        close();
        resolve();
        if (failed.length) toast(`部署失败 ${failed.join('；')}`, 'error');
        else toast(done.join('；'), 'success');
      });
      const usable = rows.find((r) => !r.cb.disabled);
      return usable ? usable.cb : cancel;
    }, () => resolve());
  });
}

/** Deploy a plugin again on its machine; the variant can change on the way. */
async function plugRedeploy(account, session, plugin) {
  const inst = plugInstance(account, session, plugin);
  const p = pluginById(plugin);
  if (!p) throw new Error('这个插件已经不在面板上了：只能停止它');
  const m = machineOf(account, session);
  const answer = await new Promise((resolve) => {
    openModal((box, close) => {
      box.append(el('h2', '', `重新部署「${p.name}」`), el('p', 'modal-msg',
        `在 ${session} 上重新部署：它会重新启动，正在进行的任务会中断。${inst && inst.changed ? '插件改过的文件这次会用上。' : ''}`));
      let sel = null;
      if (p.variants.length) {
        const label = el('label', '', '规格');
        sel = document.createElement('select');
        p.variants.forEach((v) => {
          const o = document.createElement('option');
          o.value = v.id;
          o.textContent = `${v.name}（${plugGb(v.vram_gb || 0)}）`;
          sel.appendChild(o);
        });
        sel.value = (inst && inst.variant) || (m && m.auto_variants[p.id]) || p.variants[0].id;
        label.appendChild(sel);
        box.appendChild(label);
        enhanceSelect(sel);
      }
      const { cancel, ok } = modalButtons(box, '取消', '重新部署', 'primary');
      cancel.addEventListener('click', () => { close(); resolve(null); });
      box.addEventListener('submit', (e) => {
        e.preventDefault();
        const variant = sel ? sel.value : undefined;
        close();
        resolve({ variant });
      });
      return ok;
    }, () => resolve(null));
  });
  if (!answer) return;
  const r = await api('POST', '/api/plugins/deploy', { account, session, plugin, variant: answer.variant });
  toast(r.message);
}

/** A deployment's log: what the panel kept, and the machine's own logs of it. */
async function plugLogDialog(account, session, plugin) {
  const inst = plugInstance(account, session, plugin);
  const tabs = [['panel', '面板记录'], ['setup', '安装'], ['service', '服务'], ['background', '后台']];
  let data = null;
  let shown = 'panel';
  openModal((box, close) => {
    box.classList.add('modal-wide', 'lg-modal');
    box.addEventListener('submit', (e) => e.preventDefault());
    const head = el('div', 'trend-head');
    head.append(el('h2', '', `${inst ? inst.name : plugin} 的日志`), makeButton('关闭', 'ghost small', close));
    const bar = el('div', 'trend-ranges lg-tabs');
    const pre = el('pre', 'output lg-text');
    const note = el('p', 'muted small lg-note', `${session} · 安装、服务和后台是机器上的日志文件的末尾，代理程序连着面板时才读得到。`);
    const draw = () => {
      bar.querySelectorAll('[data-log]').forEach((b) => {
        b.classList.toggle('active', b.dataset.log === shown);
        b.setAttribute('aria-pressed', String(b.dataset.log === shown));
      });
      if (!data) {
        pre.textContent = '读取中…';
        return;
      }
      if (shown === 'panel') {
        pre.textContent = data.panel.length
          ? data.panel.map(([ts, line]) => `${new Date(ts).toLocaleTimeString()}  ${line}`).join('\n') : '（没有记录）';
      } else if (!data.machine) {
        pre.textContent = '代理程序没有连着面板，读不到机器上的日志。';
      } else {
        pre.textContent = data.machine[shown] || '（空）';
      }
      pre.scrollTop = pre.scrollHeight;
    };
    const load = async () => {
      data = null;
      draw();
      try {
        data = await api('GET', `/api/plugins/log?account=${plugEnc(account)}&session=${plugEnc(session)}&plugin=${plugEnc(plugin)}`);
      } catch (e) {
        data = { panel: [[Date.now(), `读取失败：${e.message}`]], machine: null };
      }
      draw();
    };
    tabs.forEach(([key, label]) => {
      const b = makeButton(label, 'small', () => { shown = key; draw(); });
      b.dataset.log = key;
      bar.appendChild(b);
    });
    const refresh = makeButton('刷新', 'small ghost', load);
    bar.appendChild(refresh);
    box.append(head, bar, pre, note);
    load();
    return bar.querySelector('[data-log]');
  }, () => {});
}

// ---------- installed plugins ----------

function renderPlugins() {
  const box = $('#pl-list');
  if (!state.plugins) {
    let wait = box.querySelector('.pl-loading');
    if (!wait) {
      box.textContent = '';
      wait = box.appendChild(el('p', 'muted pl-loading'));
    }
    wait.textContent = state.pluginsError ? `读取插件失败：${state.pluginsError}（面板重新连上后会再读）` : '加载中…';
    wait.classList.toggle('error-text', !!state.pluginsError);
    renderTokens();
    return;
  }
  const loading = box.querySelector('.pl-loading');
  if (loading) loading.remove();
  const list = pluginList();
  const old = new Map(Array.from(box.querySelectorAll('.pl-item')).map((x) => [x.dataset.id, x]));
  list.forEach((p, i) => {
    const sig = JSON.stringify(p);
    let card = old.get(p.id);
    old.delete(p.id);
    if (!card || card.dataset.sig !== sig) {
      const fresh = plCard(p);
      fresh.dataset.sig = sig;
      if (card) card.replaceWith(fresh);
      card = fresh;
    }
    if (box.children[i] !== card) box.insertBefore(card, box.children[i] || null);
  });
  old.forEach((x) => x.remove());
  let empty = box.querySelector('.pl-empty');
  if (!list.length && !empty) box.appendChild(el('p', 'muted pl-empty', '还没有安装插件：上传一个 zip，或者从链接安装。'));
  else if (list.length && empty) empty.remove();

  const dismissed = state.plugins.dismissed || [];
  $('#pl-dismissed').hidden = !dismissed.length;
  const ul = $('#pl-dismissed-list');
  ul.textContent = '';
  dismissed.forEach((d) => {
    const li = el('li');
    const install = makeButton('安装', 'small');
    install.addEventListener('click', () => withBusy(install, async () => {
      const r = await api('POST', `/api/plugins/builtin/${plugEnc(d.id)}`);
      toast(`已安装「${d.name}」${r.version}`, 'success');
      loadPluginsSoon();
    }));
    li.append(el('span', 'pl-name', d.name), el('span', 'pl-version mono', d.version), install);
    ul.appendChild(li);
  });
  renderTokens();
}

/** What a plugin says about itself in one line: author, id, GPU, memory, tokens. */
function plFacts(p) {
  const gpu = { required: '需要 GPU', optional: 'GPU 可选', none: '不用 GPU' }[p.gpu] || '';
  const mems = (p.variants.length ? p.variants.map((v) => v.vram_gb || 0) : [p.vram_gb || 0]).filter((v) => v > 0);
  const lo = Math.min(...mems);
  const hi = Math.max(...mems);
  const mem = mems.length ? `显存 ${lo === hi ? plugGb(lo) : `${fmtNum(lo, 1)}–${plugGb(hi)}`}` : '';
  const variants = p.variants.length > 1 ? `${p.variants.length} 个规格（${p.variants.map((v) => v.name).join('、')}）` : '';
  const tokens = (p.tokens || []).length ? `用下载令牌 ${p.tokens.map((t) => (t === 'huggingface' ? 'HuggingFace' : t === 'civitai' ? 'Civitai' : t)).join('、')}` : '';
  return [p.author ? `作者 ${p.author}` : '', `id ${p.id}`, gpu, mem, variants, tokens, p.web_ui ? `自带界面 ${p.web_ui.title}` : '']
    .filter(Boolean).join(' · ');
}

function plCard(p) {
  const card = el('div', `pl-item${p.enabled ? '' : ' off'}`);
  card.dataset.id = p.id;
  const head = el('div', 'pl-head');
  head.append(el('span', 'pl-name', p.name), el('span', 'pl-version mono', p.version || '版本未知'),
    el('span', `gen-tag pl-kind ${p.kind}`, PLUGIN_KIND[p.kind] || p.kind));
  if (p.builtin) head.appendChild(el('span', 'held-acc', '内置'));
  if (p.placeholder) head.appendChild(el('span', 'gen-tag pl-placeholder', '占位'));
  const sw = el('label', 'inline pl-enable');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = p.enabled;
  sw.append(cb, el('span', '', p.enabled ? '已启用' : '已停用'));
  cb.addEventListener('change', async () => {
    cb.disabled = true;
    try {
      await api('PATCH', plugPath(p.id), { enabled: cb.checked });
      toast(cb.checked ? `已启用「${p.name}」` : `已停用「${p.name}」`, 'success');
      loadPluginsSoon();
    } catch (e) {
      cb.checked = !cb.checked;
      toast(`${cb.checked ? '停用' : '启用'}「${p.name}」失败：${e.message}`, 'error');
    } finally {
      cb.disabled = false;
    }
  });
  head.appendChild(sw);
  card.appendChild(head);
  if (p.description) card.appendChild(el('p', 'pl-desc', p.description.trim()));
  card.appendChild(el('p', 'pl-facts muted small', plFacts(p)));
  if (p.placeholder) card.appendChild(el('p', 'pl-placeholder-text small', p.placeholder));
  if (p.api && p.api.kind) {
    const v = p.api.model_setting ? p.settings[p.api.model_setting] : null;
    const model = typeof v === 'string' && v.trim() ? v.trim() : p.id;
    card.appendChild(el('p', 'pl-api muted small', `OpenAI 接口：${model}`));
  }
  if (p.problems && p.problems.length) {
    const ul = el('ul', 'pl-problems');
    p.problems.forEach((pr) => ul.appendChild(el('li', '', plugProblemText(pr))));
    card.appendChild(ul);
  }
  if (p.builtin && p.builtin.version !== p.version) {
    const up = el('div', 'gen-note pl-update');
    up.appendChild(el('span', '', `面板自带的版本是 ${p.builtin.version}，这里装的是 ${p.version || '改坏的一份'}。`));
    const b = makeButton(`更新到内置版本 ${p.builtin.version}`, 'small');
    b.addEventListener('click', () => withBusy(b, () => plugUpdateBuiltin(p)));
    up.appendChild(b);
    card.appendChild(up);
  }
  const buttons = el('div', 'row pl-buttons');
  if ((p.settings_schema || []).length) buttons.appendChild(makeButton('设置', 'small primary', () => plugSettingsDialog(p.id)));
  const edit = makeButton('编辑', 'small');
  edit.addEventListener('click', () => withBusy(edit, () => plugEditor(p.id)));
  const exp = el('a', 'btn-link', '导出');
  exp.href = plugPath(p.id, '/export');
  exp.download = `${p.id}.zip`;
  const del = makeButton('删除', 'small danger');
  del.addEventListener('click', () => withBusy(del, async () => {
    const extra = p.builtin ? '它是内置插件：删除后可以在下面「删掉的内置插件」里重新安装。' : '';
    if (!(await memConfirm(`删除插件「${p.name}」？它的文件会从面板上删除，设置留着（重新安装后还在），素材库里的文件不受影响。${extra}`, { okText: '删除' }))) return;
    await api('DELETE', plugPath(p.id));
    toast(`已删除「${p.name}」`);
    loadPluginsSoon();
  }));
  buttons.append(edit, exp, del);
  card.appendChild(buttons);
  return card;
}

/** Replace an installed built-in plugin's files with the panel's own copy, when the user agrees. */
async function plugUpdateBuiltin(p) {
  if (!(await memConfirm(`用内置的 ${p.builtin.version} 替换「${p.name}」现在的文件？在面板里改过的地方会丢失，设置不受影响；运行中的机器重新部署后才会用上。`, { okText: '更新', danger: false }))) return;
  const r = await api('POST', `/api/plugins/builtin/${plugEnc(p.id)}`);
  toast(`「${p.name}」已更新到 ${r.version}`, 'success');
  loadPluginsSoon();
}

/**
 * §7.5: an installed built-in that still has the stage-1 page (page: legacy), e.g. a copy edited
 * before stage 2: its 创作 sub-page offers the built-in version (and an export first). Fills `box`
 * (a .gen-note); false when the plugin is not such a copy.
 */
function plugUpdateNotice(p, box) {
  if (!p || !p.page || !p.page.legacy || !p.builtin || !p.builtin.version) return false;
  const v = p.builtin.version;
  box.appendChild(el('span', '', `这个插件还是第一阶段的页面描述，新页面要更新到内置版本 ${v}：更新会覆盖你对插件文件的修改，先「导出」可以留一份。`));
  const up = makeButton(`更新到内置版本 ${v}`, 'small');
  up.dataset.act = 'update-builtin';
  up.addEventListener('click', () => withBusy(up, () => plugUpdateBuiltin(p)));
  const exp = el('a', 'btn-link', '导出');
  exp.href = plugPath(p.id, '/export');
  exp.download = `${p.id}.zip`;
  const row = el('span', 'row');
  row.append(up, exp);
  box.appendChild(row);
  return true;
}

/** Install a plugin from a zip (a File) or a link; a plugin installed already is overwritten when the user agrees. */
async function plugInstall(source) {
  const isUrl = typeof source === 'string';
  let overwrite = false;
  for (;;) {
    const r = await apiRaw('POST', `/api/plugins/install${overwrite ? '?overwrite=1' : ''}`,
      isUrl ? { json: { url: source } } : { body: source, headers: { 'Content-Type': 'application/zip' } });
    const d = r.data && typeof r.data === 'object' ? r.data : {};
    if (r.ok) {
      toast(`已${d.replaced ? '更新' : '安装'}插件「${d.name}」${d.version}`, 'success');
      loadPluginsSoon();
      return;
    }
    if (r.status === 409 && !overwrite) {
      const ask = `已经装了插件「${d.id}」${d.installed_version}，要用 ${d.new_version} 覆盖吗？在面板里改过的地方会丢失，设置不受影响；运行中的机器重新部署后才会用上新的。`;
      if (!(await memConfirm(ask, { okText: '覆盖' }))) return;
      overwrite = true;
      continue;
    }
    if (r.status === 400 && Array.isArray(d.problems) && d.problems.length) {
      plugProblemsDialog('插件有错误，没有安装', d.error, d.problems);
      return;
    }
    throw new Error(d.error || `HTTP ${r.status}`);
  }
}

// ---------- download tokens ----------

const PLUG_TOKENS = ['huggingface', 'civitai'];

function renderTokens() {
  const t = (state.plugins && state.plugins.tokens) || {};
  PLUG_TOKENS.forEach((name) => {
    const set = !!t[name];
    const st = $(`#pt-${name}-state`);
    st.textContent = state.plugins ? (set ? '已设置' : '未设置') : '…';
    st.classList.toggle('set', set);
    $(`#pt-${name}`).placeholder = set ? '已设置（留空不修改）' : '未设置';
    $(`.pt-token[data-token="${name}"] .pt-clear`).hidden = !set;
  });
}

async function plugSaveTokens(body) {
  const view = await api('PUT', '/api/tokens', body);
  if (state.plugins) state.plugins.tokens = view;
  PLUG_TOKENS.forEach((name) => { $(`#pt-${name}`).value = ''; });
  renderTokens();
}

// ---------- settings ----------

/** A setting's control in the settings dialog; read() is what to send: undefined = unchanged, null = default. */
function psField(p, s) {
  const live = s.type === 'models' || s.applies === 'live';
  const wrap = el('div', `ps-field ps-${s.type}`);
  wrap.dataset.setting = s.id;
  const head = el('div', 'ps-head');
  const label = el('label', 'ps-label', s.label);
  const inputId = `ps-${p.id}-${s.id}`;
  label.htmlFor = inputId;
  head.appendChild(label);
  if (s.required) head.appendChild(el('span', 'ps-required', '必填'));
  head.appendChild(el('span', `ps-applies ${live ? 'live' : 'deploy'}`, live ? '立即生效' : '下次部署生效'));
  wrap.appendChild(head);
  const current = p.settings[s.id];
  let read = () => undefined;
  let focus = null;
  // back to the plugin's default: sent as null
  let reset = false;
  const resetButton = (show, apply) => {
    if (s.default == null) return;
    const b = makeButton(`恢复默认（${s.type === 'bool' ? (s.default ? '开' : '关') : String(s.default) || '空'}）`, 'small ghost ps-reset', () => {
      apply();
      reset = true;
      b.hidden = true;
    });
    b.hidden = !show;
    head.appendChild(b);
  };
  switch (s.type) {
    case 'text':
    case 'textarea': {
      const input = s.type === 'text' ? document.createElement('input') : document.createElement('textarea');
      if (s.type === 'textarea') input.rows = 4;
      input.id = inputId;
      input.autocomplete = 'off';
      input.spellcheck = false;
      const initial = current == null ? '' : String(current);
      input.value = initial;
      const bad = el('p', 'ps-error error-text small');
      bad.hidden = true;
      input.addEventListener('input', () => { reset = false; bad.hidden = true; });
      wrap.append(input, bad);
      resetButton(current !== s.default, () => { input.value = String(s.default); bad.hidden = true; });
      read = () => {
        if (reset) return null;
        if (input.value === initial) return undefined;
        // a text setting's pattern, checked before saving (the panel checks it too)
        if (s.type === 'text' && s.pattern && input.value) {
          let re = null;
          try { re = new RegExp(s.pattern); } catch (_) { /* a pattern the browser cannot read: the panel decides */ }
          if (re && !re.test(input.value)) {
            const msg = (s.pattern_message || '').trim() || `「${s.label}」的格式不对`;
            bad.textContent = msg;
            bad.hidden = false;
            input.focus();
            throw new Error(msg);
          }
        }
        return input.value;
      };
      focus = input;
      break;
    }
    case 'number': {
      const input = document.createElement('input');
      input.type = 'number';
      input.id = inputId;
      ['min', 'max', 'step'].forEach((k) => { if (s[k] != null) input[k] = String(s[k]); });
      if (s.step == null) input.step = 'any';
      const initial = current == null ? '' : String(current);
      input.value = initial;
      input.addEventListener('input', () => { reset = false; });
      wrap.appendChild(input);
      resetButton(current !== s.default, () => { input.value = String(s.default); });
      read = () => {
        if (reset) return null;
        if (input.value === initial) return undefined;
        if (input.value.trim() === '') return null;
        const n = Number(input.value);
        if (!Number.isFinite(n)) throw new Error(`「${s.label}」要填数字`);
        if ((s.min != null && n < s.min) || (s.max != null && n > s.max)) {
          throw new Error(`「${s.label}」要在 ${s.min != null ? s.min : '-∞'} 到 ${s.max != null ? s.max : '∞'} 之间`);
        }
        return n;
      };
      focus = input;
      break;
    }
    case 'bool': {
      const box = el('label', 'inline ps-bool');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = inputId;
      const initial = !!current;
      cb.checked = initial;
      cb.addEventListener('change', () => { reset = false; });
      box.append(cb, el('span', '', '开启'));
      wrap.appendChild(box);
      resetButton(current !== s.default, () => { cb.checked = !!s.default; });
      read = () => (reset ? null : cb.checked !== initial ? cb.checked : undefined);
      focus = cb;
      break;
    }
    case 'select': {
      const sel = document.createElement('select');
      sel.id = inputId;
      (s.options || []).forEach((o) => {
        const opt = document.createElement('option');
        opt.value = String(o.value);
        opt.textContent = o.label || String(o.value);
        sel.appendChild(opt);
      });
      const initial = current == null ? '' : String(current);
      sel.value = initial;
      if (sel.selectedIndex < 0 && sel.options.length) sel.selectedIndex = 0;
      // without a value the first option shows; it is sent only once the user picks something
      let picked = false;
      sel.addEventListener('change', () => {
        reset = false;
        picked = true;
      });
      wrap.appendChild(sel);
      enhanceSelect(sel);
      resetButton(current != null && String(current) !== String(s.default), () => { sel.value = String(s.default); sel._mem.refresh(); });
      read = () => (reset ? null : picked && sel.value !== initial ? sel.value : undefined);
      focus = sel.closest('.mem-select').querySelector('.mem-select-btn');
      break;
    }
    case 'secret': {
      const set = !!(current && current.set);
      const row = el('div', 'ps-secret-row');
      const input = document.createElement('input');
      input.type = 'password';
      input.id = inputId;
      input.autocomplete = 'new-password';
      input.placeholder = set ? '已设置（留空不修改）' : '未设置';
      const st = el('span', `pt-state${set ? ' set' : ''}`, set ? '已设置' : '未设置');
      let clear = false;
      const clearBtn = makeButton('清除', 'small ghost ps-clear', () => {
        clear = true;
        input.value = '';
        st.textContent = '保存后清除';
        st.classList.remove('set');
        clearBtn.hidden = true;
      });
      clearBtn.hidden = !set;
      input.addEventListener('input', () => { if (input.value) clear = false; });
      head.appendChild(st);
      row.append(input, clearBtn);
      wrap.appendChild(row);
      read = () => (input.value.trim() ? input.value.trim() : clear ? '' : undefined);
      focus = input;
      break;
    }
    case 'models':
      wrap.appendChild(psModels(p, s));
      focus = wrap.querySelector('input');
      break;
    default:
      wrap.appendChild(el('p', 'muted small', `面板不认识的设置类型 ${s.type}`));
  }
  if (s.help) wrap.appendChild(el('p', 'ps-help muted small', s.help));
  return { s, el: wrap, read, focus };
}

/** Trigger words as the image page shows them: artist tags in plain words. */
const plugWord = (w) => w.replace(/<\|artist\|>(.*?)<\|\/artist\|>/g, '画师 $1');

/** A `models` setting: the list of extra models, each added or removed at once (they are live). */
function psModels(p, s) {
  const box = el('div', 'ps-models');
  let list = Array.isArray(p.settings[s.id]) ? p.settings[s.id].slice() : [];
  const ul = el('ul', 'ps-model-list');
  const render = () => {
    ul.textContent = '';
    if (!list.length) {
      ul.appendChild(el('li', 'empty muted small', '还没有添加模型。'));
      return;
    }
    list.forEach((m) => {
      const li = el('li');
      const name = el('a', 'ps-model-name', m.name || m.filename);
      name.href = m.page || m.url;
      name.target = '_blank';
      name.rel = 'noopener noreferrer';
      const meta = el('span', 'ps-model-meta muted small', [`放到 ${m.folder}`, m.filename, m.size ? `约 ${fmtBytes(m.size)}` : '', m.base_model ? `基础模型 ${m.base_model}` : '']
        .filter(Boolean).join(' · '));
      const del = makeButton('删除', 'small ghost');
      del.addEventListener('click', () => withBusy(del, async () => {
        if (!(await memConfirm(`删除「${m.name || m.filename}」？已经下载到机器上的文件不会删，只是以后部署不再下载它。`, { okText: '删除' }))) return;
        await api('DELETE', `${plugPath(p.id, `/models/${plugEnc(m.id)}`)}?setting=${plugEnc(s.id)}`);
        list = list.filter((x) => x.id !== m.id);
        render();
        toast('已删除');
      }));
      const top = el('div', 'ps-model-top');
      top.append(name, del);
      li.append(top, meta);
      const words = m.trained_words || [];
      if (words.length) {
        const w = el('div', 'ps-model-words');
        w.appendChild(el('span', 'muted small', '触发词'));
        words.forEach((x) => {
          const chip = el('span', 'ps-word', plugWord(x));
          chip.title = x;
          w.appendChild(chip);
        });
        li.appendChild(w);
      }
      ul.appendChild(li);
    });
  };
  render();
  const add = el('div', 'ps-model-add');
  const url = document.createElement('input');
  url.type = 'url';
  url.id = `ps-${p.id}-${s.id}`;
  url.placeholder = '粘贴 Civitai 模型页面链接，或 HuggingFace 文件链接';
  url.autocomplete = 'off';
  const folderLabel = el('label', 'inline-select', '放到');
  const folder = document.createElement('select');
  [['', '自动'], ...(s.folders || []).map((f) => [f.id, f.id])].forEach(([v, text]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = text;
    folder.appendChild(o);
  });
  folderLabel.appendChild(folder);
  enhanceSelect(folder);
  const addBtn = makeButton('添加', 'small');
  addBtn.addEventListener('click', () => withBusy(addBtn, async () => {
    const link = url.value.trim();
    if (!link) {
      url.focus();
      throw new Error('先粘贴模型链接');
    }
    const r = await api('POST', plugPath(p.id, '/models'), { setting: s.id, url: link, folder: folder.value });
    list.push(r.model);
    render();
    url.value = '';
    toast(`已添加：${r.model.name}`, 'success');
  }));
  // Enter adds the link, instead of saving the dialog
  url.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addBtn.click();
    }
  });
  add.append(url, folderLabel, addBtn);
  box.append(ul, add);
  return box;
}

/** The settings of a plugin, from its schema. Models are added and removed at once; the rest on 保存. */
function plugSettingsDialog(id) {
  const p = pluginById(id);
  if (!p) return;
  const fields = [];
  openModal((box, close) => {
    box.classList.add('modal-wide', 'modal-scroll', 'ps-modal');
    // the fields are checked by read(), with the panel's words, instead of the browser's bubbles
    box.noValidate = true;
    box.append(el('h2', '', `「${p.name}」的设置`),
      el('p', 'modal-msg ps-intro', '所有机器共用这一份。标着「立即生效」的改了马上发给运行中的机器，「下次部署生效」的在下次部署时用上。'));
    p.settings_schema.forEach((s) => {
      const f = psField(p, s);
      fields.push(f);
      box.appendChild(f.el);
    });
    // models are added and removed at once: with nothing else, there is nothing to save
    const editable = fields.some((f) => f.s.type !== 'models');
    const { cancel, ok } = modalButtons(box, '取消', editable ? '保存' : '完成', 'primary');
    cancel.hidden = !editable;
    cancel.addEventListener('click', close);
    box.addEventListener('submit', async (e) => {
      e.preventDefault();
      const values = {};
      try {
        fields.forEach((f) => {
          const v = f.read();
          if (v !== undefined) values[f.s.id] = v;
        });
      } catch (err) {
        toast(err.message, 'error');
        return;
      }
      if (!Object.keys(values).length) {
        close();
        return;
      }
      ok.disabled = true;
      try {
        const r = await api('PUT', plugPath(id, '/settings'), { values });
        // the answer is the plugin as it is now
        const list = pluginList();
        const k = list.findIndex((x) => x.id === id);
        if (r.plugin && k >= 0) list[k] = r.plugin;
        pluginsChanged();
        close();
        toast('设置已保存', 'success');
      } catch (err) {
        ok.disabled = false;
        toast(err.message, 'error');
      }
    });
    const first = fields.find((f) => f.focus);
    return first ? first.focus : ok;
  }, () => {});
}

// ---------- the editor of a plugin's files ----------

let ED = null; // the editor that is open

/** U+2028 and U+2029 (LINE and PARAGRAPH SEPARATOR): JavaScript ends a line at them, a textarea does not show one. */
const ED_HIDDEN = String.fromCharCode(0x2028, 0x2029);
/** Every character JavaScript (V8) ends a line at; with \r\n as one line end. */
const ED_BREAKS = `\n\r${ED_HIDDEN}`;

/** Where each line starts, counted as JavaScript (V8) counts lines: \n, \r\n, \r, U+2028 and U+2029 end one. */
function edLineStarts(text) {
  const starts = [0];
  const re = new RegExp(`\r\n|[${ED_BREAKS}]`, 'g');
  let m;
  while ((m = re.exec(text))) starts.push(m.index + m[0].length);
  return starts;
}

/** The first U+2028 or U+2029: JavaScript ends a line there, the editor does not show one. {line, column} or null. */
function edHiddenBreak(text) {
  const i = text.search(new RegExp(`[${ED_HIDDEN}]`));
  if (i < 0) return null;
  const before = text.slice(0, i).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

/** The file a plugin's page runs as build.js (page.build), or null without a generated page. */
function edBuildFile(p) {
  return p && p.page && !p.page.legacy ? p.page.build || 'build.js' : null;
}

/**
 * A JavaScript file's error before it is saved: a problem, or null. In the build box (exact line and
 * column, nothing runs in the panel): the page's build.js is loaded the way the page loads it (its top
 * level runs, in the sandbox); another script is only compiled (wrapped in a function that is never
 * called). Without the build box, the page's own compile check.
 */
async function edCheckScript(text, file, whole) {
  if (typeof BuildBox === 'object') {
    const pre = 'void function () {';
    let r = null;
    try { r = await BuildBox.check(whole ? text : `${pre}${text}\n};`); } catch (_) { r = { unsupported: true }; }
    if (!r) return null;
    if (!r.unsupported) {
      const lines = edLineStarts(text).length;
      const line = Math.min(Math.max(1, r.line || 1), lines);
      let column = Math.max(1, r.column || 1);
      if (!whole && line === 1) column = Math.max(1, column - pre.length);
      const msg = String(r.message || '');
      const syntax = /^SyntaxError:\s*/.test(msg);
      return { file, line, column, path: '', message: syntax ? `语法错误：${msg.replace(/^SyntaxError:\s*/, '')}` : `加载时出错：${msg}` };
    }
  }
  return edCheckJs(text, file);
}

/** A syntax error in JavaScript text, found by compiling it in the page without running it: a problem, or null. */
function edCheckJs(text, file) {
  const parse = (src) => {
    try {
      new Function(src); // compiled, never called: only its syntax is checked
      return null;
    } catch (e) {
      return e;
    }
  };
  const err = parse(text);
  // an EvalError: the page may not compile code (its CSP), so there is nothing to check with
  if (!(err instanceof SyntaxError)) return null;
  const lines = text.split('\n');
  let lo = 1;
  let hi = lines.length;
  if (/end of input/i.test(err.message)) {
    lo = hi;
    while (lo > 1 && !lines[lo - 1].trim()) lo -= 1;
  } else {
    // the message does not say where: the first line whose text up to it fails the same way
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const e2 = parse(lines.slice(0, mid).join('\n'));
      if (e2 && e2.message === err.message) hi = mid;
      else lo = mid + 1;
    }
  }
  return { file, line: lo, column: 1, path: '', message: `语法错误：${err.message}` };
}

const edFileGet = (id, path) => apiRaw('GET', `${plugPath(id, '/file')}?path=${plugEnc(path)}`, { text: true });

/** The editor of a plugin's files; `at` {file, line, column} opens that file at that place (a build.js error). */
async function plugEditor(id, at) {
  const p = pluginById(id);
  if (!p) return;
  if (ED) ED.close(true);
  // every plugin has a plugin.yaml, the file shown first: asked for together with the list
  const yaml = edFileGet(id, 'plugin.yaml');
  yaml.catch(() => {});
  const files = await api('GET', plugPath(id, '/files'));
  const prevFocus = document.activeElement;
  const backdrop = el('div', 'modal-backdrop');
  const box = el('div', 'card modal ed-modal');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', `编辑「${p.name}」的文件`);
  const head = el('div', 'ed-head');
  const stateText = el('span', 'ed-state small');
  const save = makeButton('保存', 'small primary ed-save');
  const closeBtn = makeButton('关闭', 'small ghost ed-close');
  const headButtons = el('div', 'row ed-buttons');
  headButtons.append(stateText, save, closeBtn);
  head.append(el('h2', '', `编辑「${p.name}」`), headButtons);
  const sideBox = el('div', 'ed-side');
  const fileList = el('div', 'ed-files');
  const newFile = makeButton('新建文件', 'small');
  const delFile = makeButton('删除', 'small danger');
  const ops = el('div', 'row ed-file-ops');
  ops.append(newFile, delFile);
  sideBox.append(fileList, ops);
  const main = el('div', 'ed-main');
  const bar = el('div', 'ed-bar');
  const pathText = el('span', 'ed-path mono');
  // 「试运行」 for the page's build.js (§3.9); 「说明」 opens the authoring guide at the part about this file
  const runBtn = makeButton('试运行', 'small');
  runBtn.dataset.act = 'test-run';
  runBtn.hidden = true;
  const guide = el('a', 'btn-link', '说明');
  guide.href = '/guide.html';
  guide.target = '_blank';
  guide.rel = 'noopener';
  guide.dataset.act = 'guide';
  const tools = el('span', 'row ed-buttons');
  tools.append(runBtn, el('span', 'muted small ed-keys', 'Tab 缩进两格 · Ctrl+S 保存'), guide);
  bar.append(pathText, tools);
  const code = el('div', 'ed-code');
  const gutter = el('pre', 'ed-gutter');
  gutter.setAttribute('aria-hidden', 'true');
  const ta = el('textarea', 'ed-text');
  ta.spellcheck = false;
  ta.wrap = 'off';
  ta.setAttribute('autocapitalize', 'off');
  ta.setAttribute('aria-label', '文件内容');
  const mark = el('div', 'ed-mark');
  mark.hidden = true;
  code.append(gutter, ta, mark);
  const probs = el('div', 'ed-problems');
  main.append(bar, code, probs);
  const body = el('div', 'ed-body');
  body.append(sideBox, main);
  box.append(head, body);
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);

  const ed = {
    id, files, path: null, saved: '', marked: 0, problems: [], closed: false,
    dirty: () => ed.path != null && ta.value !== ed.saved,
  };
  ED = ed;
  const onTop = () => Array.from(document.querySelectorAll('.modal-backdrop')).pop() === backdrop;
  const lineHeight = () => parseFloat(getComputedStyle(ta).lineHeight) || 20;
  const padTop = () => parseFloat(getComputedStyle(ta).paddingTop) || 0;

  const drawState = () => {
    const dirty = ed.dirty();
    stateText.textContent = ed.path == null ? '' : dirty ? '有未保存的修改' : '已保存';
    stateText.classList.toggle('dirty', dirty);
    save.disabled = ed.path == null;
    delFile.disabled = ed.path == null || ed.path === 'plugin.yaml';
    const now = pluginById(id);
    const build = edBuildFile(now);
    runBtn.hidden = !(ed.path && ed.path === build && typeof PageGen === 'object' && typeof BuildBox === 'object');
    const anchor = ed.path === build ? 'build' : ed.path === 'plugin.yaml' ? (build ? 'page' : 'yaml')
      : /\.(py|sh)$/i.test(ed.path || '') ? 'scripts' : '';
    guide.href = `/guide.html${anchor ? `#${anchor}` : ''}`;
  };
  const drawGutter = () => {
    const n = ta.value.split('\n').length;
    if (Number(gutter.dataset.n) !== n) {
      gutter.dataset.n = String(n);
      gutter.textContent = Array.from({ length: n }, (_, i) => String(i + 1)).join('\n');
    }
    gutter.scrollTop = ta.scrollTop;
  };
  const drawMark = () => {
    mark.hidden = !ed.marked;
    if (!ed.marked) return;
    mark.style.top = `${padTop() + (ed.marked - 1) * lineHeight() - ta.scrollTop}px`;
    mark.style.height = `${lineHeight()}px`;
  };
  const drawFiles = () => {
    fileList.textContent = '';
    ed.files.forEach((f) => {
      const b = makeButton('', `ed-file${f.path === ed.path ? ' active' : ''}`);
      b.append(el('span', 'ed-file-name', f.path), el('small', 'muted', f.text ? fmtBytes(f.size) : '不能编辑'));
      b.disabled = !f.text;
      b.title = f.text ? f.path : `${f.path}：不是文本文件，或大于 2 MB，不能在面板里编辑`;
      b.setAttribute('aria-pressed', String(f.path === ed.path));
      b.addEventListener('click', () => withBusy(b, () => openFile(f.path)));
      fileList.appendChild(b);
    });
  };
  const drawProblems = (list, title) => {
    ed.problems = list || [];
    probs.textContent = '';
    probs.hidden = !ed.problems.length;
    if (!ed.problems.length) return;
    probs.appendChild(el('p', 'ed-problems-title small', title || `${ed.problems.length} 处问题：点一下跳到那一行`));
    ed.problems.forEach((pr) => {
      const b = makeButton(plugProblemText(pr), 'ed-problem');
      b.addEventListener('click', () => withBusy(b, async () => {
        probs.querySelectorAll('.ed-problem').forEach((x) => x.classList.toggle('active', x === b));
        if (pr.file !== ed.path && !(await openFile(pr.file))) return;
        jump(pr.line, pr.column);
      }));
      probs.appendChild(b);
    });
  };
  /**
   * Select a line, bring it into view and mark it. Lines are counted as JavaScript counts them (U+2028
   * and U+2029 end one too), so a line from the build box is the same line here; the mark goes on the
   * line the editor shows.
   */
  const jump = (line, column) => {
    const text = ta.value;
    const starts = edLineStarts(text);
    const n = Math.min(Math.max(1, line || 1), starts.length);
    const pos = starts[n - 1];
    const rest = text.slice(pos).search(new RegExp(`[${ED_BREAKS}]`));
    const len = rest < 0 ? text.length - pos : rest;
    ta.focus({ preventScroll: true });
    const col = Math.min(Math.max(0, (column || 1) - 1), len);
    ta.setSelectionRange(pos + col, pos + len);
    const shown = text.slice(0, pos).split('\n').length;
    ta.scrollTop = Math.max(0, (shown - 1) * lineHeight() - ta.clientHeight / 3);
    ed.marked = shown;
    drawGutter();
    drawMark();
  };
  /** Ask before unsaved changes are lost; true when there are none or the user lets them go. */
  const letGo = async () => !ed.dirty()
    || memConfirm(`「${ed.path}」有没保存的修改，放弃这些修改吗？`, { okText: '放弃修改' });
  /** `early`: the answer for this file, asked for before (plugin.yaml, with the list). */
  const openFile = async (path, early) => {
    if (path === ed.path) return true;
    if (!(await letGo())) return false;
    const f = ed.files.find((x) => x.path === path);
    if (!f || !f.text) throw new Error(`${path} 不能在面板里编辑`);
    const r = await (early || edFileGet(id, path));
    if (!r.ok) throw new Error((r.data && r.data.error) || `HTTP ${r.status}`);
    ed.path = path;
    ed.saved = r.data || '';
    ta.value = ed.saved;
    ta.scrollTop = 0;
    ta.scrollLeft = 0;
    ed.marked = 0;
    pathText.textContent = path;
    drawFiles();
    drawGutter();
    drawMark();
    drawState();
    return true;
  };
  const reloadFiles = async () => {
    ed.files = await api('GET', plugPath(id, '/files'));
    drawFiles();
  };
  const close = async (force) => {
    if (ed.closed) return;
    if (!force && !(await letGo())) return;
    ed.closed = true;
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    if (ED === ed) ED = null;
    if (prevFocus && prevFocus.focus && prevFocus.isConnected) prevFocus.focus();
  };
  ed.close = close;
  const doSave = async () => {
    if (ed.path == null) return;
    const path = ed.path;
    const text = ta.value;
    // classic scripts (an .mjs module is not one: its import/export would read as errors)
    if (/\.c?js$/i.test(path)) {
      // a line end the editor does not show would put every reported line after it off by one: not saved
      const hidden = edHiddenBreak(text);
      if (hidden) {
        const pr = { file: path, line: hidden.line, column: hidden.column, path: '', message: '这里有一个看不见的换行字符（U+2028 或 U+2029），JavaScript 会把它算作换行，行号就对不上了：删掉它再保存' };
        drawProblems([pr], '没有保存：');
        jump(pr.line, pr.column);
        throw new Error(`${path} 第 ${pr.line} 行有一个看不见的换行字符，删掉它再保存`);
      }
      const pr = await edCheckScript(text, path, path === edBuildFile(pluginById(id)));
      if (path !== ed.path) return;
      if (pr) {
        drawProblems([pr], '保存前的检查发现：');
        jump(pr.line, pr.column);
        if (!(await memConfirm(`${path} 第 ${pr.line} 行第 ${pr.column} 列：${pr.message}。仍然保存吗？`, { okText: '仍然保存', danger: false }))) return;
      }
    }
    const r = await apiRaw('PUT', `${plugPath(id, '/file')}?path=${plugEnc(path)}`, {
      body: text, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    const d = r.data && typeof r.data === 'object' ? r.data : {};
    if (!r.ok) {
      if (Array.isArray(d.problems) && d.problems.length) {
        drawProblems(d.problems, `没有保存：${d.problems.length} 处问题，点一下跳到那一行`);
        const first = d.problems.find((x) => x.file === path) || d.problems[0];
        if (first.file === path) jump(first.line, first.column);
      }
      throw new Error(d.error || `保存失败（HTTP ${r.status}）`);
    }
    if (path !== ed.path) return;
    ed.saved = text;
    drawState();
    toast(`已保存 ${path}`, 'success');
    // the list, and what is left wrong with the plugin's files, now: both at once
    await Promise.all([reloadFiles().catch(() => {}), loadPlugins({ again: true }).catch(() => {})]);
    const now = pluginById(id);
    drawProblems(now ? now.problems : [], now && now.problems.length ? `插件文件还有 ${now.problems.length} 处问题：` : '');
  };

  /**
   * §3.9 「试运行」: the editor's unsaved build.js in the build box, with the values the page would give
   * it for a mode (editable JSON) and the selected machine's facts and lists (none: empty lists).
   */
  let testN = 0;
  const KIND_TEXT = {
    user: '给用户的提示（cg.error）', error: '运行出错', timeout: '运行超时', missing: '没有这个函数', size: '结果不对',
    crash: '隔离环境出错', unsupported: '这个浏览器不支持', load: '加载出错', json: '输入不对', order: '还不能运行',
  };
  const testRun = () => {
    let input;
    try { input = PageGen.testInput(id, null); } catch (e) { throw new Error(`读不到页面描述：${e.message}`); }
    const spec = input.spec;
    if (!spec.modes.length) throw new Error('page: 里还没有生成方式（modes）');
    const key = `${id}@test-${++testN}`;
    let loaded = null;
    let lastMeta = null;
    openModal((box, close) => {
      box.classList.add('modal-wide', 'modal-scroll', 'ed-run');
      box.addEventListener('submit', (e) => e.preventDefault());
      const done = () => {
        BuildBox.drop(key);
        close();
      };
      const head = el('div', 'trend-head');
      head.append(el('h2', '', `试运行 ${ed.path}`), makeButton('关闭', 'ghost small', done));
      box.append(head, el('p', 'modal-msg muted small', '运行的是编辑器里还没保存的文字，在隔离环境里运行，不会提交到机器上。'));
      const modeLabel = el('label', 'inline-select', '方式');
      const modeSel = document.createElement('select');
      spec.modes.forEach((m) => {
        const o = document.createElement('option');
        o.value = m.id;
        o.textContent = `${m.label}（${m.id}）`;
        modeSel.appendChild(o);
      });
      modeSel.value = input.mode;
      modeLabel.appendChild(modeSel);
      const valuesLabel = el('label', '', '传给 build 的值（JSON，可以改）');
      const json = document.createElement('textarea');
      json.rows = 10;
      json.spellcheck = false;
      json.className = 'mono';
      json.dataset.part = 'values';
      valuesLabel.appendChild(json);
      const facts = el('p', 'muted small');
      const fill = () => {
        json.value = JSON.stringify(input.values, null, 2);
        const m = input.ctx.machine;
        facts.textContent = input.machine && m
          ? `机器：${m.label}${m.variant_name ? ` · ${m.variant_name}` : ''}；列表取自这台机器（还没读到的是 null）。`
          : '没有选机器：机器上的列表是空的，缺少的文件会被列出来。';
      };
      fill();
      modeSel.addEventListener('change', () => {
        input = PageGen.testInput(id, modeSel.value);
        fill();
      });
      const row = el('div', 'row');
      const bBuild = makeButton('运行 build', 'small primary');
      const bDesc = makeButton('运行 describe', 'small');
      const bFrom = makeButton('运行 fromParams', 'small');
      [[bBuild, 'build'], [bDesc, 'describe'], [bFrom, 'fromParams']].forEach(([b, fn]) => { b.dataset.act = `run-${fn}`; });
      row.append(bBuild, bDesc, bFrom);
      const out = el('div', 'ed-run-out');
      out.dataset.part = 'results';
      box.append(modeLabel, valuesLabel, facts, row, out);
      enhanceSelect(modeSel);

      const pre = (text) => { const p = el('pre', 'output code'); p.textContent = text; return p; };
      const section = (title, ...nodes) => { const s = el('div', 'ed-run-section'); s.append(el('h3', '', title), ...nodes); return s; };
      const fail = (err) => {
        out.textContent = '';
        const e = err || {};
        out.appendChild(el('p', 'error-text', `${KIND_TEXT[e.kind] || '出错'}：${e.message || String(err)}`));
        if (e.line) {
          const b = makeButton(`跳到第 ${e.line} 行`, 'small');
          b.dataset.act = 'jump';
          b.addEventListener('click', () => {
            done();
            jump(e.line, e.column);
          });
          out.appendChild(b);
        }
      };
      /** One call on the dialog's copy of the text (loaded once); null after showing a failure. */
      const run = async (fn, args) => {
        const t0 = performance.now();
        if (!loaded) loaded = await BuildBox.load(key, ta.value);
        if (!loaded.ok) {
          fail(loaded.error);
          return null;
        }
        try {
          const v = await BuildBox.call(key, fn, args);
          return { v, ms: Math.round(performance.now() - t0) };
        } catch (e) {
          fail(e);
          return null;
        }
      };
      const timing = (ms) => el('p', 'muted small', `用时 ${ms} 毫秒 · 隔离环境：${BuildBox.mode() === 'worker' ? 'Worker' : 'frame'}`);
      /** What the runner would store in the PNG (§3.3): plugin, mode and prompt added. */
      const metaOf = (built, mode, values) => {
        const pi = spec.inputs.find((i) => i.prompt === true && i.id);
        const prompt = pi && typeof values[pi.id] === 'string' ? values[pi.id].trim() : undefined;
        if (!built || built.meta == null) return { plugin: id, mode, prompt, form: values };
        const m = { ...built.meta };
        if (m.plugin === undefined) m.plugin = id;
        if (m.mode === undefined) m.mode = mode;
        if (m.prompt === undefined && prompt !== undefined) m.prompt = prompt;
        return m;
      };
      bBuild.addEventListener('click', () => withBusy(bBuild, async () => {
        let values;
        try { values = JSON.parse(json.value); } catch (e) {
          fail({ kind: 'json', message: `form.values 不是 JSON：${e.message}` });
          return;
        }
        const mode = modeSel.value;
        const r = await run('build', [{ mode, values }, input.ctx]);
        if (!r) return;
        const b = r.v || {};
        lastMeta = metaOf(b, mode, values);
        const prompt = b.prompt && typeof b.prompt === 'object' ? b.prompt : {};
        const ids = Object.keys(prompt).sort((x, y) => (Number(x) - Number(y)) || (x < y ? -1 : 1));
        const flow = el('div');
        ids.forEach((nid) => {
          const n = prompt[nid] || {};
          const d = el('details');
          d.append(el('summary', '', `${nid} · ${n.class_type || '?'}`), pre(JSON.stringify(n.inputs, null, 2)));
          flow.appendChild(d);
        });
        if (!ids.length) flow.appendChild(el('p', 'error-text', '没有返回 prompt（ComfyUI 的工作流）'));
        const stages = (spec.progress && spec.progress.stages) || {};
        const labels = ids.map((nid) => {
          const t = (prompt[nid] || {}).class_type;
          return `${nid}  ${t}：${(b.labels && b.labels[nid]) || stages[t] || t}`;
        }).join('\n');
        const missing = Array.isArray(b.missing) ? b.missing : [];
        out.textContent = '';
        out.append(timing(r.ms),
          section('工作流', flow),
          section('进度标签', pre(labels || '（没有）')),
          section('PNG 里记下的参数', pre(JSON.stringify(lastMeta, null, 2))),
          section('缺少的文件', pre(missing.length ? `${missing.join('\n')}${b.missing_note ? `\n\n${b.missing_note}` : ''}` : '没有')));
      }));
      bDesc.addEventListener('click', () => withBusy(bDesc, async () => {
        if (!lastMeta) {
          fail({ kind: 'order', message: '先运行 build：describe 用它记下的参数' });
          return;
        }
        const r = await run('describe', [lastMeta, input.ctx]);
        if (!r) return;
        const dl = el('dl', 'gen-lb-params');
        (Array.isArray(r.v) ? r.v : []).forEach((x) => { if (Array.isArray(x)) dl.append(el('dt', '', String(x[0])), el('dd', '', String(x[1] == null ? '' : x[1]))); });
        out.textContent = '';
        out.append(timing(r.ms), section('describe 的结果', Array.isArray(r.v) ? dl : pre(JSON.stringify(r.v, null, 2))));
      }));
      bFrom.addEventListener('click', () => withBusy(bFrom, async () => {
        if (!lastMeta) {
          fail({ kind: 'order', message: '先运行 build：fromParams 用它记下的参数' });
          return;
        }
        const r = await run('fromParams', [lastMeta, input.ctx]);
        if (!r) return;
        out.textContent = '';
        out.append(timing(r.ms), section('fromParams 的结果', pre(JSON.stringify(r.v, null, 2))));
      }));
      return bBuild;
    }, () => BuildBox.drop(key));
  };
  runBtn.addEventListener('click', () => withBusy(runBtn, async () => testRun()));

  ta.addEventListener('input', () => {
    if (ed.marked) {
      ed.marked = 0;
      drawMark();
    }
    drawGutter();
    drawState();
  });
  ta.addEventListener('scroll', () => {
    gutter.scrollTop = ta.scrollTop;
    drawMark();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      // through the browser's editing, so that undo takes it back
      if (!document.execCommand('insertText', false, '  ')) ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
    }
  });
  save.addEventListener('click', () => withBusy(save, doSave));
  closeBtn.addEventListener('click', () => close(false));
  newFile.addEventListener('click', () => withBusy(newFile, async () => {
    const path = await memPrompt('新建文件', {
      placeholder: '例如 scripts/run.sh', maxLength: 200, okText: '新建',
      message: '路径从插件文件夹算起，可以带子文件夹，例如 scripts/run.sh。',
    });
    if (!path) return;
    if (path.startsWith('/') || path.includes('\\') || path.split('/').some((x) => !x || x === '.' || x === '..')) {
      throw new Error('只能用相对路径，不能有 .. 和空的部分');
    }
    if (ed.files.some((f) => f.path === path)) {
      await openFile(path);
      return;
    }
    if (!(await letGo())) return;
    const r = await apiRaw('PUT', `${plugPath(id, '/file')}?path=${plugEnc(path)}`, { body: '', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (!r.ok) throw new Error((r.data && r.data.error) || `HTTP ${r.status}`);
    ed.saved = ta.value; // what was there is let go
    await reloadFiles();
    await openFile(path);
    ta.focus();
  }));
  delFile.addEventListener('click', () => withBusy(delFile, async () => {
    const path = ed.path;
    if (!path || path === 'plugin.yaml') return;
    if (!(await memConfirm(`删除 ${path}？`, { okText: '删除' }))) return;
    await api('DELETE', `${plugPath(id, '/file')}?path=${plugEnc(path)}`);
    ed.saved = ta.value;
    ed.path = null;
    await reloadFiles();
    await openFile('plugin.yaml');
    toast(`已删除 ${path}`);
  }));
  const onKey = (e) => {
    if (!onTop()) return; // a confirmation over the editor handles its keys
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!save.disabled) save.click();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close(false);
    } else if (e.key === 'Tab' && e.target !== ta) {
      // the focus stays in the editor
      const stops = Array.from(box.querySelectorAll('button:not(:disabled), textarea, a[href]')).filter((x) => x.offsetParent);
      const at = stops.indexOf(document.activeElement);
      e.preventDefault();
      if (stops.length) stops[(e.shiftKey ? Math.max(at, 0) - 1 + stops.length : at + 1) % stops.length].focus();
    }
  };
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(false); });

  drawFiles();
  drawProblems(p.problems, p.problems.length ? `插件文件现在有 ${p.problems.length} 处问题：点一下跳到那一行` : '');
  const wanted = at && at.file ? ed.files.find((f) => f.path === at.file && f.text) : null;
  const first = wanted || ed.files.find((f) => f.path === 'plugin.yaml' && f.text) || ed.files.find((f) => f.text);
  if (first) await openFile(first.path, first.path === 'plugin.yaml' ? yaml : null);
  else drawState();
  if (wanted && at.line) jump(at.line, at.column);
  else ta.focus({ preventScroll: true });
}

window.addEventListener('beforeunload', (e) => {
  if (ED && ED.dirty()) e.preventDefault();
});

// ---------- the page's controls ----------

function plugInit() {
  $('#btn-pl-upload').addEventListener('click', () => $('#pl-file').click());
  $('#pl-file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const btn = $('#btn-pl-upload');
    withBusy(btn, () => plugInstall(f));
  });
  $('#btn-pl-url').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    const url = await memPrompt('从链接安装插件', {
      placeholder: 'https://…/plugin.zip', maxLength: 2000, okText: '安装', type: 'url',
      message: 'zip 的根目录有 plugin.yaml，或者只有一个文件夹、里面有 plugin.yaml（GitHub 的「Download ZIP」链接就是这样）。',
    });
    if (url) await plugInstall(url);
  }));
  $('#btn-pt-save').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    const body = {};
    PLUG_TOKENS.forEach((name) => {
      const v = $(`#pt-${name}`).value.trim();
      if (v) body[name] = v;
    });
    if (!Object.keys(body).length) throw new Error('没有要保存的令牌：先填上新的令牌');
    await plugSaveTokens(body);
    toast('令牌已保存', 'success');
  }));
  $$('.pt-token .pt-clear').forEach((b) => b.addEventListener('click', () => withBusy(b, async () => {
    const name = b.closest('.pt-token').dataset.token;
    const label = name === 'huggingface' ? 'HuggingFace' : 'Civitai';
    if (!(await memConfirm(`清除 ${label} 令牌？之后需要它的下载会失败，直到再设置一个。`, { okText: '清除' }))) return;
    await plugSaveTokens({ [name]: '' });
    toast(`已清除 ${label} 令牌`);
  })));
  renderPlugins();
  renderPlugMachines();
}

plugInit();
