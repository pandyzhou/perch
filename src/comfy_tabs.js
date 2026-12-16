// Inlined as a module in the shared ComfyUI page only, whether mirrored or proxied.
// A notification is just a reason to read the panel: never accept a workflow from a message.
const url = location.pathname.replace(/index\.html$/, '');
const [, , acct, session] = url.split('/');
const matches = (m) => m?.account === decodeURIComponent(acct) && m.session === decodeURIComponent(session);
const storageKey = `cg-comfy:${url}`;
const deploymentOf = (i) => JSON.stringify([i.started_at, i.comfy_workflow]);
const seen = new Map();
try {
  for (const [id, deployment] of JSON.parse(sessionStorage.getItem(storageKey) || '[]')) seen.set(id, deployment);
} catch { /* memory only */ }

let app;
let workflow;
const warnings = new Set();
function warn(message) {
  if (warnings.has(message)) return;
  warnings.add(message);
  const toast = app?.extensionManager?.toast;
  const summary = `${message}。可从 ComfyUI 的工作流列表手动打开。`;
  if (typeof toast?.add === 'function') {
    toast.add({ severity: 'warn', summary, life: 12000 });
    return;
  }
  // Even a frontend without the extension API must tell the user what happened.
  const note = document.createElement('div');
  note.setAttribute('role', 'status');
  note.style.cssText = 'position:fixed;right:1rem;bottom:1rem;z-index:2147483647;max-width:min(28rem,90vw);padding:1rem;background:Canvas;color:CanvasText;border:1px solid;overflow-wrap:anywhere';
  note.textContent = summary;
  const close = document.createElement('button');
  close.textContent = '关闭';
  close.onclick = () => note.remove();
  note.append(' ', close);
  document.body.append(note);
}

// Only the panel's ready, connected deployments on this exact machine can add tabs. Never
// navigate the canvas. Pinia's background opening keeps its position and deduplicates by path.
let pending = false;
let busy = false;
async function reconcile() {
  const response = await fetch('/api/plugins/machines', { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok || response.redirected) throw new Error('snapshot');
  const machine = (await response.json()).machines.find(matches);
  const additions = [];
  for (const i of machine?.instances ?? []) {
    const file = i.comfy_workflow;
    if (i.phase !== 'ready' || !i.connected || i.url !== url || !file || !Number.isFinite(i.started_at)) continue;
    const deployment = deploymentOf(i);
    if (seen.get(i.plugin) === deployment) continue;
    additions.push({ plugin: i.plugin, deployment, path: `workflows/${file}` });
  }
  if (!additions.length || pending) return;
  await workflow.syncWorkflows();
  if (pending) return; // an instance changed during sync; the next snapshot wins
  const paths = new Set();
  const found = [];
  for (const item of additions) {
    const file = workflow.getWorkflowByPath(item.path);
    if (!file) {
      warn(`找不到 ${item.path}，请检查模板下载或文件是否已删除`);
      continue;
    }
    if (!workflow.isOpen?.(file)) paths.add(item.path);
    found.push(item);
  }
  if (paths.size) await workflow.openWorkflowsInBackground({ right: [...paths] });
  // Keep this across reloads. A tab the user closed stays closed until a new deployment.
  for (const { plugin, deployment } of found) seen.set(plugin, deployment);
  try { sessionStorage.setItem(storageKey, JSON.stringify([...seen])); } catch { /* memory only */ }
}

async function refresh() {
  pending = true;
  if (!workflow || busy) return;
  busy = true;
  try {
    while (pending) {
      pending = false;
      try { await reconcile(); } catch { warn('读取部署或同步工作流失败，请检查面板登录和机器连接'); }
    }
  } finally { busy = false; }
}

let channel;
try { channel = new BroadcastChannel('cg-comfy'); } catch { /* no storage access */ }
// ComfyUI chooses the window name (its socket id). Let a reloaded panel look up this
// window on a click, without assigning a name or navigating away from unsaved work.
let announcedName;
function announce(type) {
  if (!channel) return;
  const message = { type, url };
  if (type === 'present') {
    announcedName = window.name;
    if (announcedName && !announcedName.startsWith('_')) message.name = announcedName;
  }
  channel.postMessage(message);
}
function nameChanged() {
  if (window.name !== announcedName) announce('present');
}
if (channel) {
  channel.onmessage = ({ data }) => {
    if (data?.type === 'discover') announce('present');
    if (data?.url !== url) return;
    if (data.type === 'focus') {
      announce('present');
      window.focus();
    }
    if (data.type === 'focus' || data.type === 'refresh') refresh();
  };
  announce('present');
}

// The panel need not stay open for a deployment to finish. `hello` covers reconnects,
// including a panel restart. Filter before reading the snapshot; progress lines need no reads.
let events;
function listen() {
  if (!window.EventSource || events) return;
  events = new EventSource('/api/events');
  events.addEventListener('hello', refresh);
  for (const type of ['instance', 'agent']) events.addEventListener(type, ({ data }) => {
    const event = JSON.parse(data);
    if (!matches(event)) return;
    const state = event.state;
    if (type === 'agent' || !state) return refresh();
    if (!state.comfy_workflow || seen.get(state.plugin) === deploymentOf(state)) return;
    if (state.phase === 'ready' && state.connected) refresh();
    else if (busy) pending = true; // an in-flight snapshot may still show the old deployment
  });
}
window.addEventListener('pagehide', () => {
  announce('gone');
  events?.close();
  events = undefined;
});
window.addEventListener('pageshow', ({ persisted }) => {
  if (persisted) { announce('present'); listen(); refresh(); }
});

// v1.61: the app shim is published as comfyAPI.app.app, then window.app after setup.
// Extension setup PRECEDES native draft/tab restoration. Never await restoration inside
// setup: it would block the very startup step we need. Probe only during local bootstrap.
let registered = false;
let timer;
const deadline = Date.now() + 120000;
function attach() {
  clearTimeout(timer);
  if (workflow) return;
  app = window.comfyAPI?.app?.app ?? window.app;
  const store = app?.extensionManager?.workflow;
  if (store && !registered && !store.tabsRestored && typeof app.registerExtension === 'function') {
    registered = true;
    try {
      app.registerExtension({ name: 'ColabGrabber.WorkflowTabs', setup() { setTimeout(attach, 0); } });
    } catch { /* registration may have closed; the load hook and store probe work independently */ }
  }
  if (store && (store.tabsRestored ?? (window.app || document.readyState === 'complete'))) {
    if (['syncWorkflows', 'getWorkflowByPath', 'openWorkflowsInBackground'].every((k) => typeof store[k] === 'function')) {
      workflow = store;
      app.api?.addEventListener?.('reconnected', refresh);
      if (channel) {
        // The first status (and thus the name) may arrive before or after native setup.
        app.api?.addEventListener?.('status', nameChanged);
        nameChanged();
      }
      listen();
      refresh();
      return;
    }
    warn('这个 ComfyUI 前端不支持后台打开工作流');
    return;
  }
  if (Date.now() < deadline) timer = setTimeout(attach, 250);
  else warn('未能连接 ComfyUI 工作流管理器');
}
window.addEventListener('load', attach, { once: true });
attach();
