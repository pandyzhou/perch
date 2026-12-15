// The chat runner of the React front end: the layer between the chat page and the panel's chat engine
// (`/api/chat/...`, docs/architecture.md). Ported from `openaiChat(page)` in static/runners.js
// (`PageRunners['openai-chat']`, from "the openai-chat runner" to the end of that function), section by section:
// the same requests, the same answers to each status, the same SSE rules, the same follow-up of a stream that ends
// without `done`, the same caps cache and options(). Nothing is improved on purpose. What the old code took from
// globals now comes from the page (`ChatRunnerPage`): `showLogin()` -> `page.onUnauthorized()`, `pluginById()` ->
// `page.pluginPackage()`, `PageGen.modeInputs` -> `page.modeInputs`, `PageParts.resolve` -> `page.resolve`;
// `BuildBox` -> `getBuildBox()`, `apiRaw` -> the one of api/client.ts.
import { apiRaw } from '../../api/client';
import { getBuildBox } from '../buildbox';
import { authError, chatHttpError, isObj } from './errors';
import { sseParser } from './sse';
import type {
  AssistantMessage,
  ChatCaps,
  ChatError,
  ChatHandlers,
  ChatMachine,
  ChatPreset,
  ChatPresets,
  ChatRequestBody,
  ChatRunner,
  ChatRunnerPage,
  ChatSpec,
  Conversation,
  ConversationList,
  ConversationSummary,
  ListQuery,
  OptionsContext,
  OptionsForm,
  OptionsResult,
  SpecInput,
} from './types';

const enc = encodeURIComponent;

/** `e.status` of whatever was thrown (the old code read it off the caught value). */
const statusOf = (e: unknown): unknown => (isObj(e) ? e['status'] : undefined);
const kindOf = (e: unknown): unknown => (isObj(e) ? e['kind'] : undefined);
const messageOf = (e: unknown): unknown => (isObj(e) ? e['message'] : undefined);

/** The messages of the old code, kept word for word. */
const BROKEN = '和面板的连接断开了，回答不完整';
const GONE = '这个回答已经结束了，正在重新读取对话';

export function createChatRunner(page: ChatRunnerPage): ChatRunner {
  const plugin = String(page.plugin || '');
  const spec = (): ChatSpec => (isObj(page.spec) ? (page.spec as ChatSpec) : {});
  const key = (): string => String((typeof page.machineKey === 'function' && page.machineKey()) || '');
  const pluginName = (): string => (typeof page.pluginName === 'function' && page.pluginName()) || plugin;
  const open = new Set<AbortController>(); // AbortControllers of the open streams
  let disposed = false;
  const unauthorized = (): ChatError => authError(page.onUnauthorized);

  function init(method: string, body?: unknown, signal?: AbortSignal): RequestInit {
    const headers: Record<string, string> = {};
    const o: RequestInit = { method, headers, credentials: 'same-origin' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      o.body = JSON.stringify(body);
    }
    if (signal) o.signal = signal;
    return o;
  }

  async function readJson(res: Response): Promise<unknown> {
    const text = await res.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }

  /** One request with a JSON answer; a refusal throws its text (the Error has .status). The panel's shape is trusted, as before. */
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`/api/chat${path}`, init(method, body));
    // a lapsed login: 401, or (a GET) the panel sends the browser back to its own page
    if (res.status === 401 || (res.redirected && new URL(res.url, location.href).pathname === '/')) throw unauthorized();
    const data = await readJson(res);
    if (!res.ok) throw chatHttpError(res.status, data);
    return data as T;
  }

  // ---------- caps ----------

  const capsCache = new Map<string, Promise<ChatCaps>>(); // "machine|deployment" -> Promise<Caps>
  /** Which deployment of the machine: the panel's nonce when the page's machines() carries it, else when it became ready. */
  function deployOf(machine: string): string {
    const ms = typeof page.machines === 'function' ? page.machines() : null;
    const m = Array.isArray(ms) ? (ms as (ChatMachine | null)[]).find((x) => x && x.key === machine) : null;
    const i = m && m.instance;
    return i ? String(i.nonce || i.deploy || i.ready_at || '') : '';
  }

  function caps(machineKey?: string | null): Promise<ChatCaps> {
    const machine = machineKey == null ? key() : String(machineKey);
    const ck = `${machine}|${deployOf(machine)}`;
    const hit = capsCache.get(ck);
    if (hit) return hit;
    // another deployment of this machine: the old answers are of no use
    Array.from(capsCache.keys()).forEach((k) => {
      if (k.startsWith(`${machine}|`)) capsCache.delete(k);
    });
    const p = call<ChatCaps>('GET', `/caps?plugin=${enc(plugin)}&machine=${enc(machine)}`);
    capsCache.set(ck, p);
    p.catch(() => {
      if (capsCache.get(ck) === p) capsCache.delete(ck);
    });
    return p;
  }

  // ---------- streams ----------

  async function openStream(method: string, path: string, body: unknown, signal: AbortSignal): Promise<Response> {
    const res = await fetch(`/api/chat${path}`, init(method, body, signal));
    if (res.status === 401) throw unauthorized();
    if (!res.ok) throw chatHttpError(res.status, await readJson(res));
    return res;
  }

  /** Reads one response to its end; true when its `done` or `error` came. A body that breaks counts as ended. */
  async function pump(res: Response, handlers: ChatHandlers | undefined, seen: { gen: string }): Promise<boolean> {
    let terminal = false;
    const parse = sseParser((name, data) => {
      let d: unknown;
      try {
        d = JSON.parse(data);
      } catch {
        return;
      }
      if (!isObj(d)) return;
      if (typeof d['gen'] === 'string' && d['gen']) seen.gen = d['gen'];
      if (name === 'done' || name === 'error') terminal = true;
      const fn = handlers && (handlers as Record<string, unknown>)[name];
      if (typeof fn === 'function') {
        try {
          fn(d);
        } catch (e) {
          console.error(e);
        }
      }
    });
    try {
      if (!res.body) throw new TypeError('the answer has no body');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        parse(dec.decode(value, { stream: true }));
      }
      parse(dec.decode());
    } catch {
      /* the network broke: the caller follows the gen */
    }
    return terminal;
  }

  const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          resolve();
        },
        { once: true },
      );
    });
  const FOLLOW_TRIES = 40;

  /**
   * An answer's stream. `first(signal)` opens it. A stream that ends without done or error is followed again
   * (GET /gens/:gen) after 1 s, doubling up to 15 s; a 404 there means the gen ended: handlers.error({gone: true}).
   */
  async function run(first: (signal: AbortSignal) => Promise<Response>, handlers: ChatHandlers | undefined, gen0?: string): Promise<void> {
    const ctl = new AbortController();
    open.add(ctl);
    const seen = { gen: gen0 || '' };
    const gone = (): void => {
      const fn = handlers && handlers.error;
      if (typeof fn === 'function') fn({ gen: seen.gen, gone: true, message: null, error: GONE });
    };
    try {
      let res: Response | null = null;
      try {
        res = await first(ctl.signal);
      } catch (e) {
        if (gen0 && statusOf(e) === 404) {
          gone();
          return;
        }
        throw e;
      }
      for (;;) {
        if (await pump(res, handlers, seen)) return;
        if (disposed) return;
        if (!seen.gen) throw new Error(BROKEN);
        let delay = 1000;
        for (let tries = 0; ; tries += 1) {
          await sleep(delay, ctl.signal);
          if (disposed) return;
          delay = Math.min(delay * 2, 15000);
          try {
            res = await openStream('GET', `/gens/${enc(seen.gen)}`, undefined, ctl.signal);
            break;
          } catch (e) {
            if (disposed) return;
            if (statusOf(e) === 404) {
              gone();
              return;
            }
            if (isObj(e) && e['auth']) throw e;
            if (tries >= FOLLOW_TRIES) throw new Error(BROKEN, { cause: e });
          }
        }
      }
    } finally {
      open.delete(ctl);
    }
  }

  /** The request body of send, regenerate and edit: this page's plugin and selected machine unless the caller says. */
  const withTarget = (body: ChatRequestBody): ChatRequestBody => ({ plugin, machine: key(), ...(isObj(body) ? body : {}) });
  const post =
    (path: string) =>
    (body: ChatRequestBody, handlers?: ChatHandlers): Promise<void> =>
      run((signal) => openStream('POST', path, withTarget(body), signal), handlers);

  // ---------- options (what `send` carries in `options`) ----------

  const built: { key: string; promise: Promise<string> | null } = { key: '', promise: null };

  function buildText(name: string, e: unknown): string {
    if (!e || typeof e !== 'object') return `「${name}」的 build.js 出错：${String(e)}`;
    const r = e as Record<string, unknown>;
    if (r['kind'] === 'unsupported') return String(r['message']);
    return `「${name}」的 build.js 出错${r['line'] ? `（第 ${String(r['line'])} 行）` : ''}：${String(r['message'])}`;
  }

  /** build.js of the installed package in the build box; resolves its key. */
  function ensureBuild(): Promise<string> {
    const name = pluginName();
    const pkg = typeof page.pluginPackage === 'function' ? page.pluginPackage() : '';
    const k = `${plugin}@${pkg || ''}`;
    if (built.key === k && built.promise) return built.promise;
    if (built.key && built.key !== k) getBuildBox().drop(built.key);
    const promise = (async (): Promise<string> => {
      let source: string;
      try {
        const r = await apiRaw('GET', `/api/plugins/${enc(plugin)}/file?path=${enc(String(spec().build))}`, { text: true });
        if (!r.ok) throw new Error(String((isObj(r.data) && r.data['error']) || `HTTP ${r.status}`));
        source = String(r.data == null ? '' : r.data);
      } catch (e) {
        throw new Error(`读不到「${name}」的 build.js（${String(spec().build)}）：${String(messageOf(e))}`, { cause: e });
      }
      const res = await getBuildBox().load(k, source);
      if (res.ok) return k;
      const e: { kind?: string; line?: number; message: string } = res.error || { message: '加载失败' };
      if (e.kind === 'unsupported') throw new Error(String(e.message));
      throw new Error(
        e.line
          ? `「${name}」的 build.js 第 ${e.line} 行有错误：${e.message}。在「插件」页「编辑」里改好后刷新。`
          : `「${name}」的 build.js 有错误：${e.message}。在「插件」页「编辑」里改好后刷新。`,
      );
    })();
    built.key = k;
    built.promise = promise;
    promise.catch(() => {
      if (built.promise === promise) {
        built.key = '';
        built.promise = null;
      }
    });
    return promise;
  }

  /**
   * form: {mode, values}; ctx: {plugin, page, machine, settings, chat: {thinking, vision, model}} (plugin and page
   * are filled in when missing). -> {options}: build.js's `options`, or (no build file) every input of the mode
   * except notes under its id, resolved. A user error of build.js rejects with an Error whose .kind is 'user'
   * (and .input), a bug of build.js with kind 'bug'; both messages are for the user.
   */
  async function options(form?: OptionsForm, ctx?: OptionsContext): Promise<OptionsResult> {
    const f: OptionsForm = isObj(form) ? form : {};
    const sp = spec();
    const mode: unknown = f.mode || (sp.modes && sp.modes[0] ? sp.modes[0].id : 'chat');
    const values: Record<string, unknown> = isObj(f.values) ? f.values : {};
    if (sp.build) {
      const c = { plugin, page: sp, settings: {}, ...(isObj(ctx) ? ctx : {}) };
      const call1 = async (): Promise<unknown> => getBuildBox().call(await ensureBuild(), 'build', [{ mode, values }, c]);
      let r: unknown;
      try {
        try {
          r = await call1();
        } catch (e) {
          // the build box lost the source (another part dropped it): load it again, once
          if (!(e && kindOf(e) === 'missing')) throw e;
          built.key = '';
          built.promise = null;
          r = await call1();
        }
      } catch (e) {
        if (e && kindOf(e) === 'user') {
          const m = messageOf(e);
          throw Object.assign(new Error(m === undefined ? undefined : String(m)), { kind: 'user', input: isObj(e) ? e['input'] : undefined });
        }
        if (e instanceof Error && !kindOf(e)) throw Object.assign(e, { kind: 'bug' });
        throw Object.assign(new Error(buildText(pluginName(), e)), { kind: 'bug' });
      }
      if (!isObj(r) || !isObj(r['options'])) {
        throw Object.assign(new Error(`「${pluginName()}」的 build.js 出错：build() 没有返回 {options: {…}}`), { kind: 'bug' });
      }
      return { options: r['options'] };
    }
    const inputs: SpecInput[] = page.modeInputs
      ? page.modeInputs(sp, mode)
      : (sp.inputs || []).filter((i): i is SpecInput => isObj(i) && !!i['id'] && i['type'] !== 'note');
    const out: Record<string, unknown> = {};
    inputs.forEach((i) => {
      const id = String(i.id);
      const v = values[id];
      if (typeof page.resolve !== 'function') throw new TypeError('page.resolve is not a function');
      out[id] = page.resolve(i, v === null ? undefined : v, page);
    });
    return { options: out };
  }

  // ---------- the rest of the routes ----------

  const cv = (id: string): string => `/conversations/${enc(id)}`;
  const presets: ChatPresets = {
    list: async (): Promise<ChatPreset[]> => {
      const r = await call<{ items?: ChatPreset[] } | null>('GET', '/presets');
      return isObj(r) && Array.isArray(r['items']) ? (r['items'] as ChatPreset[]) : [];
    },
    add: (name, system) => call<ChatPreset>('POST', '/presets', { name, system }),
    patch: (id, fields) => call<ChatPreset>('PATCH', `/presets/${enc(id)}`, fields),
    remove: async (id) => {
      await call('DELETE', `/presets/${enc(id)}`);
    },
  };

  function dispose(): void {
    disposed = true;
    open.forEach((c) => {
      try {
        c.abort();
      } catch {
        /* gone anyway */
      }
    });
    open.clear();
    capsCache.clear();
    if (built.key) getBuildBox().drop(built.key);
    built.key = '';
    built.promise = null;
  }

  return {
    kind: 'openai-chat',
    caps,
    list: ({ q, offset, limit }: ListQuery = {}) =>
      call<ConversationList>('GET', `/conversations?q=${enc(q || '')}&offset=${Number(offset) || 0}&limit=${Number(limit) || 50}`),
    load: (id) => call<Conversation>('GET', cv(id)),
    patch: (id, fields) => call<ConversationSummary>('PATCH', cv(id), fields),
    remove: async (id) => {
      await call('DELETE', cv(id));
    },
    send: post('/send'),
    regenerate: post('/regenerate'),
    edit: post('/edit'),
    follow: (gen, handlers) => run((signal) => openStream('GET', `/gens/${enc(gen)}`, undefined, signal), handlers, String(gen)),
    stop: async (gen) => {
      const r = await call<{ message?: AssistantMessage } | null>('POST', `/gens/${enc(gen)}/stop`);
      return isObj(r) ? (r['message'] as AssistantMessage) : null;
    },
    setActive: (id, mid, n) => call<AssistantMessage>('PATCH', `${cv(id)}/messages/${enc(mid)}`, { active: n }),
    removeMessage: async (id, mid) => {
      await call('DELETE', `${cv(id)}/messages/${enc(mid)}`);
    },
    presets,
    options,
    exportUrl: (id) => `/api/chat${cv(id)}/export`,
    fileUrl: (name, size) => `/api/chat/files/${enc(name)}${size ? `?size=${enc(size)}` : ''}`,
    dispose,
  };
}
