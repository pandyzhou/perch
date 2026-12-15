// The requests to the panel. Behaves as api() and apiRaw() of static/app.js: JSON in and out, the cookie
// of the login travels with it, a refusal's message is the answer's `error`, and a 401 sends the page
// back to the login form (through the handler the store sets, so that this file knows nothing of it).

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** What the user is told when the login ran out. */
export const SESSION_EXPIRED = '登录已过期，请重新登录';

let onUnauthorized: (() => void) | null = null;

/** The function called on a 401 (but not for the login request itself). */
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

/** A refused request: `status` is the HTTP status, the message is the panel's own (Chinese) text. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function errorOf(data: unknown, status: number): string {
  if (data && typeof data === 'object' && 'error' in data) {
    const e = (data as { error: unknown }).error;
    if (typeof e === 'string' && e) return e;
  }
  return `HTTP ${status}`;
}

/** Ask the panel; the answer is its JSON (null when the body is empty). Rejects with an ApiError. */
export async function api<T = unknown>(method: Method, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  let data: unknown = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (res.status === 401 && path !== '/api/login') {
    onUnauthorized?.();
    throw new ApiError(SESSION_EXPIRED, 401);
  }
  if (!res.ok) throw new ApiError(errorOf(data, res.status), res.status);
  return data as T;
}

export interface RawOptions {
  /** Sent as JSON. */
  json?: unknown;
  /** Sent as it is (a file, text). */
  body?: BodyInit;
  headers?: Record<string, string>;
  /** A good answer is the text as it came (a file that happens to be JSON stays text). */
  text?: boolean;
}

export interface RawAnswer {
  ok: boolean;
  status: number;
  /** The parsed JSON, else the text. */
  data: unknown;
}

/** A request whose answer the caller reads itself, refusals included. A 401 still means the login. */
export async function apiRaw(method: Method, path: string, opt: RawOptions = {}): Promise<RawAnswer> {
  const init: RequestInit = { method, headers: { ...opt.headers }, credentials: 'same-origin' };
  if (opt.json !== undefined) {
    init.headers = { ...opt.headers, 'Content-Type': 'application/json' };
    init.body = JSON.stringify(opt.json);
  } else if (opt.body !== undefined) {
    init.body = opt.body;
  }
  const res = await fetch(path, init);
  const text = await res.text();
  let data: unknown = text;
  if (!(opt.text && res.ok)) {
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON: the text */ }
  }
  if (res.status === 401) {
    onUnauthorized?.();
    throw new ApiError(SESSION_EXPIRED, 401);
  }
  return { ok: res.ok, status: res.status, data };
}
