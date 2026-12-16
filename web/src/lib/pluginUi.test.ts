import { afterEach, expect, test, vi } from 'vitest';

const url = '/p/default/a/_comfy/';

async function panel() {
  const post = vi.fn();
  let receive: (event: { data: unknown }) => void;
  class Channel {
    postMessage = post;
    set onmessage(fn: typeof receive) { receive = fn; }
  }
  const open = vi.fn();
  const page = Object.assign(new EventTarget(), { open, BroadcastChannel: Channel });
  vi.stubGlobal('window', page);
  vi.stubGlobal('BroadcastChannel', Channel);
  const { openPluginUi } = await import('./pluginUi');
  const present = (name?: string) => receive({ data: { type: 'present', url, name } });
  return { open, page, post, present, openPluginUi };
}

function tab(path: string) {
  return { document: {}, name: 'socket-id', opener: window, focus: vi.fn(), location: { href: path, pathname: path, replace: vi.fn() } };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

test('a stale window name creates a blank popup: use that same click, not another popup or the old socket id', async () => {
  const { open, present, openPluginUi } = await panel();
  const popup = tab('about:blank');
  present(popup.name);
  open.mockReturnValue(popup);
  openPluginUi(url);
  expect(open).toHaveBeenCalledWith('', 'socket-id');
  expect(popup.opener).toBeNull();
  expect(popup.name).toBe('');
  expect(popup.location.replace).toHaveBeenCalledWith(url);
  openPluginUi(url); // still the initial blank document
  expect(open).toHaveBeenCalledTimes(1);
  expect(popup.focus).toHaveBeenCalledOnce();
  popup.document = {}; // later, the user navigated back to a different blank document
  open.mockReturnValue(tab(url));
  openPluginUi(url);
  expect(open).toHaveBeenLastCalledWith(url, '_blank');
});

test('a name that now belongs to another machine must not focus or navigate that workspace', async () => {
  const { open, present, openPluginUi } = await panel();
  const other = tab('/p/default/b/_comfy/');
  const own = tab(url + 'index.html');
  present(other.name);
  open.mockReturnValueOnce(other).mockReturnValueOnce(own);
  openPluginUi(url);
  expect(open.mock.calls).toEqual([['', 'socket-id'], [url, '_blank']]);
  expect(other.focus).not.toHaveBeenCalled();
  expect(other.location.replace).not.toHaveBeenCalled();
  openPluginUi(url);
  expect(own.focus).toHaveBeenCalledOnce();
});

test.each([undefined, '', '_self', '_blank'])('an unusable name (%s) never swallows the click', async (name) => {
  const { open, present, openPluginUi } = await panel();
  present(name);
  open.mockReturnValue(tab(url));
  openPluginUi(url);
  expect(open.mock.calls).toEqual([[url, '_blank']]);
});

test('a blocked shared popup explains how to retry; a private UI still uses noopener', async () => {
  const { open, openPluginUi } = await panel();
  const { usePanel } = await import('../store/panel');
  vi.useFakeTimers();
  open.mockReturnValue(null);
  openPluginUi('/p/default/a/private/');
  expect(open).toHaveBeenCalledWith('/p/default/a/private/', '_blank', 'noopener');
  expect(usePanel.getState().toast).toBeNull();
  openPluginUi(url);
  expect(usePanel.getState().toast?.msg).toContain('允许此站点弹出窗口');
});

test('a restored panel discards stale names and rediscovers live workspaces without opening any', async () => {
  const { open, page, post, present, openPluginUi } = await panel();
  present('old-socket');
  page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  expect(post.mock.calls).toEqual([[{ type: 'discover' }], [{ type: 'discover' }]]);
  expect(open).not.toHaveBeenCalled();
  open.mockReturnValue(tab(url));
  openPluginUi(url);
  expect(open.mock.calls).toEqual([[url, '_blank']]);
});
