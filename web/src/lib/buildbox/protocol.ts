// The wire format between the panel (parent) and the build box frame, and the pure checks on it. Ported from
// the comment and the message handling of the old `BuildBox` (static/runners.js, "the build box, parent side"),
// with the frame's side read from static/buildbox.html and static/buildbox-prelude.js (both kept as they are).
// Nothing here touches the DOM, so it is unit-tested (protocol.test.ts); the DOM part is in buildbox.ts.

/** Limits of the old file: `MAX_SOURCE`, `MAX_ARGS`. */
export const MAX_SOURCE = 512 * 1024;
export const MAX_ARGS = 4 * 1024 * 1024;
/** The message of kind 'unsupported' (the old `UNSUPPORTED`). */
export const UNSUPPORTED = '这个浏览器不能隔离运行插件脚本';

/**
 * The error of a failed load or call. `kind` is one of: user, error, timeout, missing, size, crash, unsupported
 * (calls and loads) and load (a load that failed inside the frame). Errors that come from the frame keep every
 * property the frame sent (`input` of a 'user' error, `stack` of an 'error'), hence the index signature.
 */
export interface BuildError {
  kind: string;
  message: string;
  line: number;
  column: number;
  [extra: string]: unknown;
}

/** What `load` resolves to. */
export type LoadResult = { ok: true; fns: string[] } | { ok: false; error: BuildError };

/** What `check` resolves to: null = no syntax error. */
export type CheckResult = null | { line: number; column: number; message: string; unsupported?: true };

/** 'worker' runs code; 'frame' = this browser cannot start a Worker in the frame (nothing runs). */
export type BuildMode = 'worker' | 'frame';

/** Parent to frame. The frame trusts only messages that come from its parent window. */
export type ToFrame =
  | { t: 'load'; key: string; prelude: string; source: string }
  | { t: 'call'; id: number; key: string; fn: string; args: unknown; ms: number }
  | { t: 'kill'; id: number; key: string; ms: number }
  | { t: 'drop'; key: string };

/** Frame to parent, as the parent accepts it after `parseFromFrame`. */
export type FromFrame =
  | { t: 'ready'; worker: boolean }
  | { t: 'loaded'; key: string; result: LoadResult }
  | { t: 'result'; id: number; ok: true; value: unknown }
  | { t: 'result'; id: number; ok: false; error: BuildError };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** The old `reject(kind, message, line, column)`: what a rejected `call` carries when the parent made the error. */
export function callError(kind: string, message: string, line?: number, column?: number): BuildError {
  return { kind, message, input: undefined, line: line || 0, column: column || 0 };
}

/** The old `loadFail(kind, message)`. */
export function loadFail(kind: string, message: string): LoadResult {
  return { ok: false, error: { kind, message, line: 0, column: 0 } };
}

/**
 * An error object as the frame sent it. The old code passed `m.error` on unchecked; here a value that is
 * not an object (which only a hostile Worker could make the frame forward) becomes a 'crash' error, and
 * kind, message, line and column get their types. Every other property is kept as it was.
 */
export function toBuildError(v: unknown): BuildError {
  if (!isRecord(v)) return callError('crash', '隔离环境返回了无法识别的错误');
  const { kind, message, line, column } = v;
  return {
    ...v,
    kind: typeof kind === 'string' ? kind : 'crash',
    message: typeof message === 'string' ? message : String(message ?? ''),
    line: typeof line === 'number' ? line : 0,
    column: typeof column === 'number' ? column : 0,
  };
}

/**
 * Check a message that arrived from the frame (the source window was already checked) and classify it.
 * Anything that is not an object, has an unknown `t` or lacks the fields it needs gives null: it is ignored,
 * as the old code ignored it. Truthiness of `ok` and `worker` is as in the old code.
 */
export function parseFromFrame(data: unknown): FromFrame | null {
  if (!isRecord(data)) return null;
  switch (data.t) {
    case 'ready':
      return { t: 'ready', worker: Boolean(data.worker) };
    case 'loaded': {
      if (typeof data.key !== 'string') return null;
      if (data.ok) {
        const fns = Array.isArray(data.fns) ? data.fns.filter((n): n is string => typeof n === 'string') : [];
        return { t: 'loaded', key: data.key, result: { ok: true, fns } };
      }
      return { t: 'loaded', key: data.key, result: { ok: false, error: toBuildError(data.error) } };
    }
    case 'result': {
      if (typeof data.id !== 'number') return null;
      if (data.ok) return { t: 'result', id: data.id, ok: true, value: data.value };
      return { t: 'result', id: data.id, ok: false, error: toBuildError(data.error) };
    }
    default:
      return null;
  }
}

/**
 * The size check on a call's arguments, before anything is sent: they must be JSON data and at most 4 MB of it.
 * Returns the error to reject with, or null when the call may go on. (The arguments themselves are posted to the
 * frame as they are, by structured clone; only their JSON text is measured, as before.)
 */
export function checkArgs(args: unknown): BuildError | null {
  let json: string | undefined;
  try {
    json = JSON.stringify(args);
  } catch {
    return callError('size', '参数不是 JSON 数据');
  }
  if (json && json.length > MAX_ARGS) return callError('size', '参数超过 4 MB');
  return null;
}

/** Whether a build.js text is too big to load (UTF-8 bytes, as the old `new Blob([source]).size`). */
export function sourceTooBig(source: string): boolean {
  return new TextEncoder().encode(source).length > MAX_SOURCE;
}

/**
 * How a failed `call` is reported when the load that came first failed (the old `kind` mapping): 'missing',
 * 'unsupported' and 'size' stay, everything else is a 'crash'; the message, line and column are the load's.
 */
export function callErrorFromLoad(error: BuildError): BuildError {
  const k = error.kind;
  return callError(k === 'missing' || k === 'unsupported' || k === 'size' ? k : 'crash', error.message, error.line, error.column);
}

/** The result of `check` for a finished load of the throwaway key. */
export function checkResult(r: LoadResult): CheckResult {
  if (r.ok) return null;
  const out: { line: number; column: number; message: string; unsupported?: true } = {
    line: r.error.line || 0,
    column: r.error.column || 0,
    message: r.error.message,
  };
  if (r.error.kind === 'unsupported') out.unsupported = true;
  return out;
}
