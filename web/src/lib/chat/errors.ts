// The errors of the chat runner. Ported from `chatHttpError` and `authError` in static/runners.js (the openai-chat
// runner). `authError` called the global `showLogin()`; here the page's `onUnauthorized` is called instead.
import type { ChatError } from './types';

/** `v` is a plain object (the old `isObj` of static/runners.js: not null, not an array). */
export function isObj(v: unknown): v is Record<string, unknown> {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

/** A failed answer of the panel: its `{error}` text, else the status. */
export function chatHttpError(status: number, data: unknown): ChatError {
  const text = isObj(data) && typeof data['error'] === 'string' && data['error'] ? data['error'] : `面板返回 HTTP ${status}`;
  return Object.assign(new Error(text), { status });
}

/** The login has lapsed: tell the page, and give the Error that rejects the call (`.auth`). */
export function authError(onUnauthorized: () => void): ChatError {
  onUnauthorized();
  return Object.assign(new Error('登录已过期，请重新登录'), { auth: true as const });
}
