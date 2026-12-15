// The live log's list (static/app.js: appendLog): lines come in order of their ids, a line that is not newer than
// the last one is dropped (it came twice, by the request and by the stream), and the list keeps the last 1000.
import type { LogEntry } from '../api/types';

export const MAX_LOG_LINES = 1000;

export interface LogList {
  logs: LogEntry[];
  lastLogId: number;
}

/** The list after `entries` came in; the same object when none of them was new. */
export function mergeLogs(cur: LogList, entries: readonly LogEntry[]): LogList {
  let logs: LogEntry[] | null = null;
  let last = cur.lastLogId;
  for (const e of entries) {
    if (e.id <= last) continue;
    last = e.id;
    logs ??= [...cur.logs];
    logs.push(e);
  }
  if (!logs) return cur;
  return { logs: logs.length > MAX_LOG_LINES ? logs.slice(logs.length - MAX_LOG_LINES) : logs, lastLogId: last };
}
