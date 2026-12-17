// The event stream (GET /api/events, server-sent events). One stream drives the whole panel: pages reload
// what an event names, nothing polls. Behaves as connectEvents() of static/app.js:
//  - `hello` comes first on every (re)connection, with the server's asset version, its boot id and the
//    settings. A different version means the server runs newer page code: this tab reloads (once a minute
//    at most, so a stale cache cannot make a loop). Otherwise the data is asked for again (session.ts).
//  - the browser retries by itself, unless the server answered with an error (502 from a proxy while the
//    container restarts): then we ask /api/me (a 401 there switches to the login form) and connect again,
//    after 2 s, then 1.5 times longer each time up to 30 s.
import { api } from '../api/client';
import type { HelloEvent, StreamEvents } from '../api/types';
import { STREAM_EVENTS, applyEvent, parseEvent } from './events';
import { toast, usePanel } from './panel';
import { resetLogs } from './logs';
import { refreshAll } from './session';
import { liveHello, liveLate, liveReset } from './live';

// what waits for the stream's first moment (the old whenLive()) is in live.ts; the pages that wait import it from there
export { whenLive } from './live';

/** Version of the page assets this tab runs (filled in by the server); "" or a placeholder when none. */
export const assetVersion = (): string => document.documentElement.dataset['version'] ?? '';

/** Whether the server's version differs from the tab's (a placeholder such as "__ASSET_VERSION__" never does). */
export function versionMismatch(mine: string, server: string | undefined): boolean {
  return !!mine && !mine.startsWith('__') && !!server && server !== mine;
}

export const RELOAD_KEY = 'cg-reload-for';
const RELOAD_GUARD_MS = 60_000;

/** A reload for `target` is refused when this tab reloaded for the same version less than a minute ago. */
export function reloadVerdict(last: { v?: string; t?: number } | null, target: string, now: number): 'reload' | 'stuck' {
  return last && last.v === target && typeof last.t === 'number' && now - last.t < RELOAD_GUARD_MS ? 'stuck' : 'reload';
}

/** The wait before the next try after a failed one. */
export const nextReconnectDelay = (delay: number): number => Math.min(delay * 1.5, 30_000);

const flushers = new Set<() => Promise<unknown> | void>();
/** A page with edits not saved yet registers its save here: it runs before the page reloads for a new version. */
export function registerFlush(fn: () => Promise<unknown> | void): () => void {
  flushers.add(fn);
  return () => { flushers.delete(fn); };
}

let reloading = false;

async function reloadForNewVersion(target: string): Promise<void> {
  if (reloading) return;
  let last: { v?: string; t?: number } | null = null;
  try { last = JSON.parse(sessionStorage.getItem(RELOAD_KEY) || 'null') as typeof last; } catch { /* ignore */ }
  if (reloadVerdict(last, target, Date.now()) === 'stuck') {
    toast('页面版本与服务器不一致，请按 Ctrl+F5 强制刷新', 'error');
    return;
  }
  try { sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ v: target, t: Date.now() })); } catch { /* ignore */ }
  reloading = true;
  toast('面板已更新，正在刷新页面…');
  await Promise.allSettled([...flushers].map((f) => f()));
  setTimeout(() => location.reload(), 600);
}

let es: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let firstDataTimer: ReturnType<typeof setTimeout> | undefined;

function onHello(info: HelloEvent): void {
  if (versionMismatch(assetVersion(), info.version)) {
    void reloadForNewVersion(info.version as string);
    // a reload that was refused: the page stays and works
    if (reloading) return;
  }
  const s = usePanel.getState();
  // the server restarted: what depended on its process (log ids) starts over
  if (s.boot !== null && info.boot !== s.boot) resetLogs();
  usePanel.setState({ boot: info.boot ?? s.boot, stream: 'open' });
  if (info.settings) applyEvent('settings', info.settings);
  liveHello();
  clearTimeout(firstDataTimer);
  void refreshAll();
}

function scheduleReconnect(delay = 2000): void {
  clearTimeout(reconnectTimer);
  usePanel.setState({ stream: 'reconnecting' });
  reconnectTimer = setTimeout(async () => {
    try {
      await api('GET', '/api/me'); // a 401 here switches to the login form
      connectEvents();
    } catch {
      if (usePanel.getState().auth === 'app') scheduleReconnect(nextReconnectDelay(delay));
    }
  }, delay);
}

/** Open the stream (closing an earlier one). The first data does not wait for a stream that is late. */
export function connectEvents(): void {
  clearTimeout(reconnectTimer);
  es?.close();
  usePanel.setState({ stream: 'connecting' });
  const source = new EventSource('/api/events');
  es = source;
  for (const name of STREAM_EVENTS) {
    if (name === 'hello') continue;
    source.addEventListener(name, (e) => {
      const data = parseEvent((e as MessageEvent<string>).data);
      if (data !== null) applyEvent(name, data as StreamEvents[typeof name]);
    });
  }
  source.addEventListener('hello', (e) => {
    const info = parseEvent((e as MessageEvent<string>).data);
    if (info && typeof info === 'object') onHello(info as HelloEvent);
  });
  source.addEventListener('error', () => {
    if (es !== source) return;
    // Mark automatic retries too, so the next hello refreshes data missed during the gap.
    if (source.readyState === EventSource.CLOSED) scheduleReconnect();
    else usePanel.setState({ stream: 'reconnecting' });
    // the first data does not wait for a stream that failed
    liveLate();
  });
  // a hello that does not come (a proxy holding it back) is not waited for long
  clearTimeout(firstDataTimer);
  firstDataTimer = setTimeout(() => { void refreshAll(); }, 1500);
}

/** Close the stream and stop trying (the login form is showing). */
export function disconnectEvents(): void {
  clearTimeout(reconnectTimer);
  clearTimeout(firstDataTimer);
  es?.close();
  es = null;
  liveReset();
  usePanel.setState({ stream: 'idle' });
}
