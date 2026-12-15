// The pure rules of the http runner's requests and of what parse() returns, ported from `httpRunner` of static/runners.js:
// a request path stays on this origin and under the plugin's address, which headers pass, the body's limit, how the
// answer is shaped, the bounds of the poll delay and the retry backoff, and what a result of parse must look like. Each
// function that refuses takes `bug(detail)` (the Error of the plugin's build.js, kind 'bug') from the runner.
import { FILE_OUTPUTS, isObj, kindOf, splitPath } from './files';
import type { HttpJobFile, Obj, PollRequest } from './types';

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE'];
/** A request's body: 50 MB. */
export const HTTP_BODY_MAX = 50 * 1024 * 1024;
export const HTTP_JSON_MAX = 4 * 1024 * 1024;
export const HTTP_TEXT_MAX = 1024 * 1024;
export const POLL_MIN = 250;
export const POLL_MAX = 10000;
export const POLL_STATE_MAX = 4096;
export const RETRY_MAX = 30000;
export const LOST_TEXT = '任务找不到了（服务可能重启过）';

export type Bug = (detail: string) => Error;

/** A request path of build.js or parse: on `origin`, under `base` (/p/<account>/<session>/<plugin>); the path with its query. */
export function resolvePath(base: string, path: unknown, origin: string, bug: Bug): string {
  if (typeof path !== 'string' || !path.startsWith('/')) throw bug(`path「${String(path)}」要以 / 开头`);
  let u: URL;
  try {
    u = new URL(base + path, origin);
  } catch {
    throw bug(`path「${path}」不是有效的地址`);
  }
  if (u.origin !== origin || !u.pathname.startsWith(`${new URL(`${base}/`, origin).pathname}`)) {
    throw bug(`path「${path}」超出了插件自己的地址`);
  }
  return u.pathname + u.search;
}

export interface CheckedRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  json: unknown;
  form: unknown;
}

/** A request of build.js checked: the method, the path (`resolve` is `resolvePath` for this machine), Accept and X- headers, one kind of body. */
export function checkRequest(req: unknown, resolve: (path: unknown) => string, bug: Bug): CheckedRequest {
  if (!isObj(req)) throw bug('request 应该是 {method, path, json | form}');
  const method = String(req['method'] || 'POST').toUpperCase();
  if (!HTTP_METHODS.includes(method)) throw bug(`method 只能是 ${HTTP_METHODS.join('、')}`);
  const path = resolve(req['path']);
  const headers: Record<string, string> = {};
  if (req['headers'] != null) {
    const given = req['headers'];
    if (!isObj(given) || Object.keys(given).length > 10) throw bug('headers 最多 10 个，写成 {名字: 值}');
    Object.entries(given).forEach(([k, v]) => {
      if (!/^(accept|x-[a-z0-9-]+)$/i.test(k)) throw bug(`headers 里的「${k}」不能用：只能是 Accept 和以 X- 开头的名字`);
      headers[k] = String(v);
    });
  }
  if (req['json'] !== undefined && req['form'] !== undefined) throw bug('json 和 form 只能写一个');
  if ((req['json'] !== undefined || req['form'] !== undefined) && (method === 'GET' || method === 'DELETE')) throw bug(`${method} 不能带内容`);
  if (req['form'] !== undefined && !isObj(req['form'])) throw bug('form 应该是 {字段: 值}');
  return { method, path, headers, json: req['json'], form: req['form'] };
}

/** A poll or cancel request of parse: the path rule of request.path, a method, nothing else. */
export function pollOf(p: unknown, resolve: (path: unknown) => string, bug: Bug, what: string): PollRequest {
  if (!isObj(p)) throw bug(`${what} 应该是 {method, path}`);
  const method = String(p['method'] || 'GET').toUpperCase();
  if (!HTTP_METHODS.includes(method)) throw bug(`${what}.method 只能是 ${HTTP_METHODS.join('、')}`);
  resolve(p['path']);
  return { method, path: p['path'] as string };
}

/** The wait before the next poll: after_ms between 250 and 10000 ms, 1000 when it is not a number. */
export const pollDelay = (afterMs: unknown): number => Math.min(POLL_MAX, Math.max(POLL_MIN, Number.isFinite(Number(afterMs)) ? Number(afterMs) : 1000));

/** The wait before a poll is tried again after `fails` failures in a row: 1 s, doubling, up to 30 s. */
export const retryDelay = (fails: number): number => Math.min(1000 * 2 ** (fails - 1), RETRY_MAX);

/** What a request answers: the status, the headers (lower case) and the JSON, else the text (cut at 1 MB). */
export interface Answer {
  status: number;
  headers: Record<string, string>;
  json?: unknown;
  text?: string;
}

export function shapeAnswer(status: number, headers: Record<string, string>, text: string): Answer {
  const out: Answer = { status, headers };
  if (/json/i.test(headers['content-type'] || '') && text.length <= HTTP_JSON_MAX) {
    try {
      out.json = text ? JSON.parse(text) : null;
    } catch {
      out.text = text.slice(0, HTTP_TEXT_MAX);
    }
  } else {
    out.text = text.slice(0, HTTP_TEXT_MAX);
  }
  return out;
}

/** The poll, the cancel request, the queue and the progress of a `{done: false}` result. */
export interface Following {
  poll: PollRequest;
  cancel: PollRequest | null;
  queue: number;
}

/** Checks a `{done: false, poll, cancel?, queue?}` result of parse; throws a bug for one that is not right. */
export function readFollowing(r: Obj, resolve: (path: unknown) => string, bug: Bug): Following {
  const poll = pollOf(r['poll'], resolve, bug, 'poll');
  const given = r['poll'] as Obj;
  poll.after_ms = pollDelay(given['after_ms']);
  if (given['state'] !== undefined) {
    let size: number;
    try {
      size = JSON.stringify(given['state']).length;
    } catch (e) {
      throw bug(`poll.state 不能存成 JSON：${String((e as Error).message)}`);
    }
    if (size > POLL_STATE_MAX) throw bug('poll.state 超过了 4 KB');
    poll.state = given['state'];
  }
  const cancel = r['cancel'] == null ? null : pollOf(r['cancel'], resolve, bug, 'cancel');
  const queue = Number.isFinite(Number(r['queue'])) ? Number(r['queue']) : 0;
  return { poll, cancel, queue };
}

/** A file of a `{done: true, files}` result as a job file; throws a bug for one without a good path. */
export function fileEntry(f: unknown, bug: Bug): HttpJobFile {
  const raw = isObj(f) && typeof f['file'] === 'string' ? f['file'].replace(/^\/+/, '') : '';
  if (!raw || raw.split('/').includes('..')) throw bug('parse() 的 files 里每个要是 {kind, file}，file 是服务保存的路径');
  const { subfolder, filename } = splitPath(raw);
  const given = (f as Obj)['kind'];
  return { kind: typeof given === 'string' && FILE_OUTPUTS.includes(given) ? given : kindOf(filename, 'audio'), filename, subfolder, type: 'output' };
}
