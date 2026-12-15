// The live log in the store (static/app.js: appendLog, loadLogs, the `log` event, 清屏, and the reset when the server
// restarts). Lines come twice (the request and the stream) and in any order between them: `mergeLogs` keeps them
// in order of their ids. A line of the stream that comes before the first request is answered waits (`logWait`), so
// that it cannot hide the older lines the answer brings.
import { api } from '../api/client';
import type { LogEntry, LogsView } from '../api/types';
import { mergeLogs } from '../lib/logs';
import { usePanel } from './panel';

function take(entries: readonly LogEntry[]): void {
  const s = usePanel.getState();
  const next = mergeLogs({ logs: s.logs, lastLogId: s.lastLogId }, entries);
  if (next.logs !== s.logs) usePanel.setState({ logs: next.logs, lastLogId: next.lastLogId });
}

/** One line of the stream's `log` event. */
export function onLogEvent(entry: LogEntry): void {
  if (usePanel.getState().logsLoaded) take([entry]);
  else usePanel.setState((s) => ({ logWait: [...s.logWait, entry] }));
}

/** GET /api/logs: the lines so far (again after a reconnection: what came meanwhile), then the ones that waited. */
export async function loadLogs(): Promise<void> {
  const data = await api<LogsView>('GET', '/api/logs');
  take(data.logs);
  if (!usePanel.getState().logsLoaded) {
    const wait = usePanel.getState().logWait;
    usePanel.setState({ logsLoaded: true, logWait: [] });
    take(wait);
  }
}

/** 清屏: the lines go, the id of the last one stays (a line that was shown is not shown again). */
export function clearLogs(): void {
  usePanel.setState({ logs: [] });
}

/** The server restarted (hello.boot changed): its line ids start over. */
export function resetLogs(): void {
  usePanel.setState({ logs: [], lastLogId: 0 });
}
