// What each event of the stream does to the store, and the bus the pages use for the rest.
//
// `status`, `usage`, `accounts`, `config`, `settings`, `log`, `exec_*`, `plugins`, `instance`, `agent`, `probe` and `probe_state` update
// the store here. The others (library, chat, openai) only go to the bus: a page that moves over subscribes with
// `onStreamEvent` (or keeps its own slice of the store) and does what static/app.js did for that event.
import type { StreamEventName, StreamEvents } from '../api/types';
import { refreshConfig } from './config';
import { dropGoneRuns, onExecDoneEvent, onExecOutputEvent, onExecStartEvent } from './exec';
import { onLogEvent } from './logs';
import { onAgentEvent, onInstanceEvent, onPluginsEvent } from './plugins';
import { onProbeEvent, onProbeStateEvent } from './probe';
import { setAccounts, usePanel } from './panel';

/** All the event names, the ones the stream registers a listener for. */
export const STREAM_EVENTS: readonly StreamEventName[] = [
  'hello', 'status', 'usage', 'accounts', 'config', 'settings', 'plugins', 'log', 'instance', 'agent', 'library', 'chat',
  'openai', 'probe', 'probe_state', 'exec_start', 'exec_output', 'exec_done',
];

type Listener<N extends StreamEventName> = (data: StreamEvents[N]) => void;
const listeners = new Map<StreamEventName, Set<(data: never) => void>>();

/** Hear an event after the store took it in; returns the function that stops listening. */
export function onStreamEvent<N extends StreamEventName>(name: N, fn: Listener<N>): () => void {
  let set = listeners.get(name);
  if (!set) {
    set = new Set();
    listeners.set(name, set);
  }
  set.add(fn);
  return () => { set.delete(fn); };
}

/** Parse an event's data; null for a broken one (which is ignored, as before). */
export function parseEvent(raw: string): unknown {
  try { return JSON.parse(raw) as unknown; } catch { return null; }
}

/**
 * Apply one event to the store, then tell the bus. `hello` is not here: it is the stream's own business
 * (version check, catching up), see stream.ts.
 */
export function applyEvent<N extends StreamEventName>(name: N, data: StreamEvents[N]): void {
  const set = usePanel.setState;
  const s = usePanel.getState();
  switch (name) {
    case 'status': {
      const e = data as StreamEvents['status'];
      set({ statuses: { ...s.statuses, [e.account]: e.status } });
      // what was run on a machine goes with the machine
      dropGoneRuns(e.account, e.status.machines || []);
      break;
    }
    case 'usage': {
      const e = data as StreamEvents['usage'];
      set({ usage: { ...s.usage, [e.account]: e.usage } });
      break;
    }
    case 'accounts':
      if (Array.isArray(data)) setAccounts(data as StreamEvents['accounts']);
      break;
    case 'config':
      refreshConfig();
      break;
    case 'log':
      if (data && typeof data === 'object') onLogEvent(data as unknown as StreamEvents['log']);
      break;
    case 'exec_start': {
      const e = data as StreamEvents['exec_start'];
      if (e && e.exec) onExecStartEvent(e.account, e.exec);
      break;
    }
    case 'exec_output': {
      const e = data as StreamEvents['exec_output'];
      if (e) onExecOutputEvent(e.account, e.run_id, e.text);
      break;
    }
    case 'exec_done': {
      const e = data as StreamEvents['exec_done'];
      if (e) onExecDoneEvent(e.account, e.run_id, e.result);
      break;
    }
    case 'settings': {
      const e = data as StreamEvents['settings'];
      if (e && typeof e === 'object') set({ settings: e });
      break;
    }
    case 'plugins':
      onPluginsEvent();
      break;
    case 'instance':
      {
        const e = data as StreamEvents['instance'];
        if (e) onInstanceEvent(e);
      }
      break;
    case 'agent':
      {
        const e = data as StreamEvents['agent'];
        if (e) onAgentEvent(e);
      }
      break;
    case 'probe':
      {
        const e = data as StreamEvents['probe'];
        if (e) onProbeEvent(e);
      }
      break;
    case 'probe_state':
      {
        const e = data as StreamEvents['probe_state'];
        if (e) onProbeStateEvent(e);
      }
      break;
    default:
      break;
  }
  listeners.get(name)?.forEach((fn) => (fn as Listener<N>)(data));
}
