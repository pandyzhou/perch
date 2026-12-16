import { toast } from '../store/panel';

// Shared ComfyUI is one workspace per machine. Never navigate a live one (even to the same URL):
// it may have unsaved graphs. Its socket id doubles as its name; never persist or assign one.
const shared = /^\/p\/[^/]+\/[^/]+\/_comfy\/$/;
const opened = new Map<string, Window>();
const names = new Map<string, string>();
const loading = new WeakSet<Document>();

function workspaceChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || !window.BroadcastChannel) return null;
  try {
    const channel = new BroadcastChannel('cg-comfy');
    channel.onmessage = ({ data }) => {
      if (typeof data?.url !== 'string' || !shared.test(data.url)) return;
      if (data.type === 'gone') names.delete(data.url);
      if (data.type === 'present') {
        if (typeof data.name === 'string' && data.name && !data.name.startsWith('_')) names.set(data.url, data.name);
        else names.delete(data.url);
      }
    };
    // A reload loses the handles; a page in the back/forward cache may have missed 'gone'.
    window.addEventListener('pageshow', ({ persisted }) => {
      if (!persisted) return;
      names.clear();
      channel.postMessage({ type: 'discover' });
    });
    channel.postMessage({ type: 'discover' });
    return channel;
  } catch { return null; } // storage disabled: the handle from this tab still works
}
const channel = workspaceChannel();

/** Forward only an invalidation, never a workflow path or code. The workspace reads its own authenticated snapshot. */
export function notifyWorkspace(url: string): void {
  if (shared.test(url)) channel?.postMessage({ type: 'refresh', url });
}

function focusWorkspace(tab: Window, url: string): boolean {
  try {
    if (tab.closed) return false;
    // A second click can precede the first navigation. Don't mistake a later about:blank for it.
    const starting = tab === opened.get(url) && loading.has(tab.document);
    if (!starting && tab.location.pathname.replace(/index\.html$/, '') !== url) return false;
    tab.focus();
    opened.set(url, tab);
    notifyWorkspace(url);
    return true;
  } catch { return false; } // the user navigated away to another origin
}

/** Called synchronously from the user's 打开 button; SSE handlers never open a window. */
export function openPluginUi(url: string): void {
  if (!shared.test(url)) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  const tab = opened.get(url);
  if (tab && focusWorkspace(tab, url)) return;
  opened.delete(url);

  // A background tab cannot reliably focus itself from a broadcast. Look it up during the
  // click with an EMPTY url so the browser brings it forward without reloading its graph.
  const name = names.get(url);
  names.delete(url);
  let blank: Window | null = null;
  if (name) {
    try {
      const target = window.open('', name);
      if (target && focusWorkspace(target, url)) return;
      // A stale name can create a new popup. Reuse that one user gesture, never an unrelated tab.
      if (target?.opener === window && target.location.href === 'about:blank') blank = target;
    } catch { /* an inaccessible target is not ours */ }
  }
  const workspace = blank ?? window.open(url, '_blank');
  if (!workspace) {
    toast('未能打开 ComfyUI，请允许此站点弹出窗口后重试', 'error');
    return;
  }
  workspace.opener = null;
  if (workspace.location.href === 'about:blank') loading.add(workspace.document);
  opened.set(url, workspace);
  if (blank) {
    blank.name = ''; // a newly created popup must not inherit a stale socket id
    blank.location.replace(url);
  }
}
