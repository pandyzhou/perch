// The chat runner in Node with a fake `fetch` (and fake timers where it waits): the requests, the answers to each
// status, the SSE handling, the follow-up of a stream that ends without done, caps, dispose. The old and the new
// runner are compared against the mock panel in the browser by e2e/web/cdp_chatrunner.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatError, ChatHandlers, ChatRunnerPage } from './types';

const box = vi.hoisted(() => ({
  load: vi.fn(),
  call: vi.fn(),
  drop: vi.fn(),
}));
vi.mock('../buildbox', () => ({ getBuildBox: () => box }));

import { createChatRunner } from './runner';

// ---------- fakes ----------

const te = new TextEncoder();
interface Call {
  url: string;
  init: RequestInit;
  body: unknown;
}
let calls: Call[] = [];
type Reply = Response | Error | ((init: RequestInit) => Response | Promise<Response>);
let replies: Reply[] = [];

function fakeFetch(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const i = init ?? {};
  calls.push({ url: String(url), init: i, body: typeof i.body === 'string' ? (JSON.parse(i.body) as unknown) : undefined });
  const r = replies.shift();
  if (r === undefined) return Promise.reject(new Error(`no reply for ${String(url)}`));
  if (r instanceof Error) return Promise.reject(r);
  if (typeof r === 'function') return Promise.resolve(r(i));
  return Promise.resolve(r);
}

const json = (status: number, body: unknown): Response => new Response(body === undefined ? '' : JSON.stringify(body), { status });
const text = (status: number, body: string): Response => new Response(body, { status });
const ev = (name: string, data: unknown): string => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

/** An SSE answer; `breakAfter` makes the body fail after its chunks (a dropped connection). */
function sse(chunks: string[], breakAfter = false): Response {
  let i = 0;
  // pulled one chunk at a time: erroring a stream at once would throw its queued chunks away
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      const x = chunks[i];
      i += 1;
      if (x !== undefined) c.enqueue(te.encode(x));
      else if (breakAfter) c.error(new Error('connection lost'));
      else c.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

/** An SSE answer that goes on until the request is aborted. */
const hanging =
  (chunks: string[]) =>
  (init: RequestInit): Response => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        chunks.forEach((x) => c.enqueue(te.encode(x)));
        init.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')), { once: true });
      },
    });
    return new Response(stream, { status: 200 });
  };

const MSG = { id: 'm_a', role: 'assistant', at: 1, active: 0, variants: [] };
const start = (gen = 'g_1'): string => ev('start', { conversation: { id: 'c_1' }, user: null, message: MSG, variant: 0, gen });
const delta = (c: string, gen = 'g_1'): string => ev('delta', { gen, c });
const done = (gen = 'g_1'): string => ev('done', { gen, message: MSG });

interface Rec {
  names: string[];
  data: unknown[];
  h: ChatHandlers;
}
function rec(): Rec {
  const r: Rec = { names: [], data: [], h: {} };
  (['start', 'sync', 'delta', 'done', 'error'] as const).forEach((n) => {
    r.h[n] = ((d: unknown) => {
      r.names.push(n);
      r.data.push(d);
    }) as never;
  });
  return r;
}

let unauth = vi.fn();
function makePage(extra: Partial<ChatRunnerPage> = {}): ChatRunnerPage {
  return { plugin: 'llama-chat', machineKey: () => 'acc/s1', pluginName: () => '对话模型', onUnauthorized: unauth, ...extra };
}
const errOf = async (p: Promise<unknown>): Promise<ChatError> => {
  try {
    await p;
  } catch (e) {
    return e as ChatError;
  }
  throw new Error('did not reject');
};

beforeEach(() => {
  calls = [];
  replies = [];
  unauth = vi.fn();
  box.load.mockReset();
  box.call.mockReset();
  box.drop.mockReset();
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('location', { href: 'http://panel.test/#create' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------- plain routes ----------

describe('the plain routes', () => {
  it('ask the addresses the old runner asked, with the method and body', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(200, { total: 0, items: [] }), json(200, { id: 'c 1' }), json(200, { id: 'c 1', title: 'x' }), json(200, { ok: true }));
    await r.list({ q: '猫 &', offset: 3, limit: 7 });
    await r.load('c 1');
    await r.patch('c 1', { title: 'x' });
    expect(await r.remove('c 1')).toBeUndefined();
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['GET', '/api/chat/conversations?q=%E7%8C%AB%20%26&offset=3&limit=7'],
      ['GET', '/api/chat/conversations/c%201'],
      ['PATCH', '/api/chat/conversations/c%201'],
      ['DELETE', '/api/chat/conversations/c%201'],
    ]);
    expect(calls[2]?.body).toEqual({ title: 'x' });
    expect(calls[0]?.init.credentials).toBe('same-origin');
    expect(calls[0]?.init.headers).toEqual({});
    expect(calls[2]?.init.headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('list with nothing given asks for the first 50, and takes junk as the defaults', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(200, {}), json(200, {}));
    await r.list();
    await r.list({ offset: Number.NaN, limit: 0 });
    expect(calls.map((c) => c.url)).toEqual(['/api/chat/conversations?q=&offset=0&limit=50', '/api/chat/conversations?q=&offset=0&limit=50']);
  });

  it('setActive, removeMessage, stop', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(200, { id: 'm1', active: 2 }), json(200, { ok: true }), json(200, { message: { id: 'm1' } }), json(200, null), json(200, 'x'));
    expect(await r.setActive('c1', 'm1', 2)).toEqual({ id: 'm1', active: 2 });
    expect(await r.removeMessage('c1', 'm1')).toBeUndefined();
    expect(await r.stop('g 1')).toEqual({ id: 'm1' });
    expect(await r.stop('g2')).toBeNull();
    expect(await r.stop('g3')).toBeNull();
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['PATCH', '/api/chat/conversations/c1/messages/m1'],
      ['DELETE', '/api/chat/conversations/c1/messages/m1'],
      ['POST', '/api/chat/gens/g%201/stop'],
      ['POST', '/api/chat/gens/g2/stop'],
      ['POST', '/api/chat/gens/g3/stop'],
    ]);
    expect(calls[0]?.body).toEqual({ active: 2 });
    expect(calls[2]?.body).toBeUndefined();
  });

  it('presets: list gives the items array or [], the rest are plain calls', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(200, { items: [{ id: 'p1' }] }), json(200, { items: 5 }), json(200, null), json(200, { id: 'p1' }), json(200, { id: 'p1' }), json(200, { ok: true }));
    expect(await r.presets.list()).toEqual([{ id: 'p1' }]);
    expect(await r.presets.list()).toEqual([]);
    expect(await r.presets.list()).toEqual([]);
    await r.presets.add('n', 's');
    await r.presets.patch('p 1', { name: 'm' });
    expect(await r.presets.remove('p 1')).toBeUndefined();
    expect(calls.slice(3).map((c) => [c.init.method, c.url, c.body])).toEqual([
      ['POST', '/api/chat/presets', { name: 'n', system: 's' }],
      ['PATCH', '/api/chat/presets/p%201', { name: 'm' }],
      ['DELETE', '/api/chat/presets/p%201', undefined],
    ]);
  });

  it('exportUrl and fileUrl build addresses without asking', () => {
    const r = createChatRunner(makePage());
    expect(r.kind).toBe('openai-chat');
    expect(r.exportUrl('c 1')).toBe('/api/chat/conversations/c%201/export');
    expect(r.fileUrl('a b.png')).toBe('/api/chat/files/a%20b.png');
    expect(r.fileUrl('a.png', 'thumb')).toBe('/api/chat/files/a.png?size=thumb');
    expect(r.fileUrl('a.png', '')).toBe('/api/chat/files/a.png');
    expect(calls).toHaveLength(0);
  });
});

describe('what the panel refuses', () => {
  it('throws its text with the status', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(404, { error: '找不到这个对话' }), json(500, { error: '' }), json(502, { error: 5 }), text(413, 'too big'), json(400, null));
    const e1 = await errOf(r.load('x'));
    expect([e1.message, e1.status]).toEqual(['找不到这个对话', 404]);
    expect((await errOf(r.load('x'))).message).toBe('面板返回 HTTP 500');
    expect((await errOf(r.load('x'))).message).toBe('面板返回 HTTP 502');
    const e4 = await errOf(r.load('x'));
    expect([e4.message, e4.status]).toEqual(['面板返回 HTTP 413', 413]);
    expect((await errOf(r.load('x'))).message).toBe('面板返回 HTTP 400');
  });

  it('a 401 calls onUnauthorized once and throws the login message with .auth', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(401, { error: 'x' }));
    const e = await errOf(r.list());
    expect([e.message, e.auth, e.status]).toEqual(['登录已过期，请重新登录', true, undefined]);
    expect(unauth).toHaveBeenCalledTimes(1);
  });

  it('a redirect to the panel page counts as a lapsed login, any other redirect does not', async () => {
    const r = createChatRunner(makePage());
    const redirected = (url: string): Response => {
      const res = json(200, { total: 0, items: [] });
      Object.defineProperty(res, 'redirected', { value: true });
      Object.defineProperty(res, 'url', { value: url });
      return res;
    };
    replies.push(redirected('http://panel.test/'), redirected('http://panel.test/api/chat/other'));
    const e = await errOf(r.list());
    expect(e.auth).toBe(true);
    expect(unauth).toHaveBeenCalledTimes(1);
    await expect(r.list()).resolves.toEqual({ total: 0, items: [] });
  });

  it('an empty or broken JSON body is null', async () => {
    const r = createChatRunner(makePage());
    replies.push(text(200, ''), text(200, '{not json'));
    expect(await r.load('x')).toBeNull();
    expect(await r.load('x')).toBeNull();
  });
});

// ---------- caps ----------

describe('caps', () => {
  const capsBody = { ok: true, model: 'm' };
  it('asks for the plugin and the page machine, and keeps the promise', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(200, capsBody));
    const a = r.caps();
    const b = r.caps();
    expect(a).toBe(b);
    expect(await a).toEqual(capsBody);
    expect(r.caps(null)).toBe(a);
    expect(r.caps('acc/s1')).toBe(a);
    expect(calls.map((c) => c.url)).toEqual(['/api/chat/caps?plugin=llama-chat&machine=acc%2Fs1']);
  });

  it('is kept per machine, and a failure is forgotten', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(409, { error: '没部署' }), json(200, capsBody), json(200, capsBody));
    const e = await errOf(r.caps('acc/s2'));
    expect([e.message, e.status]).toEqual(['没部署', 409]);
    await Promise.resolve();
    expect(await r.caps('acc/s2')).toEqual(capsBody);
    expect(await r.caps('acc/s3')).toEqual(capsBody);
    expect(calls).toHaveLength(3);
  });

  it('asks again for another deployment of the machine (nonce, else deploy, else ready_at) and drops the old one', async () => {
    let inst: Record<string, unknown> | null = { nonce: 'n1' };
    const r = createChatRunner(makePage({ machines: () => [null, { key: 'other' }, { key: 'acc/s1', instance: inst }] }));
    replies.push(json(200, { v: 1 }), json(200, { v: 2 }), json(200, { v: 3 }), json(200, { v: 4 }), json(200, { v: 5 }));
    expect(await r.caps()).toEqual({ v: 1 });
    expect(await r.caps()).toEqual({ v: 1 });
    inst = { nonce: 'n2' };
    expect(await r.caps()).toEqual({ v: 2 });
    inst = { deploy: 'd1', ready_at: 5 };
    expect(await r.caps()).toEqual({ v: 3 });
    inst = { ready_at: 9 };
    expect(await r.caps()).toEqual({ v: 4 });
    inst = null;
    expect(await r.caps()).toEqual({ v: 5 });
    expect(calls).toHaveLength(5);
  });

  it('treats a machines() that is not a list as no deployment', async () => {
    const r = createChatRunner(makePage({ machines: () => 'x' }));
    replies.push(json(200, capsBody));
    await r.caps();
    await r.caps();
    expect(calls).toHaveLength(1);
  });

  it('dispose empties the cache', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(200, capsBody), json(200, capsBody));
    await r.caps();
    r.dispose();
    await r.caps();
    expect(calls).toHaveLength(2);
  });

  it('uses an empty machine when the page has no machineKey', async () => {
    const r = createChatRunner({ plugin: 'p', onUnauthorized: unauth });
    replies.push(json(200, capsBody));
    await r.caps();
    expect(calls[0]?.url).toBe('/api/chat/caps?plugin=p&machine=');
  });
});

// ---------- send and the stream ----------

describe('send', () => {
  it('posts the body with the page plugin and machine and hands the events to the handlers', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(sse([start(), delta('你'), delta('好'), done()]));
    await r.send({ conversation: null, text: 'hi', thinking: true }, h.h);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/chat/send');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.body).toEqual({ plugin: 'llama-chat', machine: 'acc/s1', conversation: null, text: 'hi', thinking: true });
    expect(h.names).toEqual(['start', 'delta', 'delta', 'done']);
    expect(h.data[1]).toEqual({ gen: 'g_1', c: '你' });
    expect(h.data[3]).toEqual({ gen: 'g_1', message: MSG });
  });

  it('lets the caller name plugin and machine, and uses the route of regenerate and edit', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse([start(), done()]), sse([start(), done()]), sse([start(), done()]));
    await r.send({ plugin: 'other', machine: 'x/y', text: 't' });
    await r.regenerate({ conversation: 'c', message: 'm' });
    await r.edit({ conversation: 'c', message: 'm', text: 't' });
    expect(calls.map((c) => c.url)).toEqual(['/api/chat/send', '/api/chat/regenerate', '/api/chat/edit']);
    expect(calls[0]?.body).toEqual({ plugin: 'other', machine: 'x/y', text: 't' });
    expect(calls[1]?.body).toEqual({ plugin: 'llama-chat', machine: 'acc/s1', conversation: 'c', message: 'm' });
  });

  it('a body of undefined keys: the caller wins even with undefined', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse([start(), done()]));
    await r.send({ machine: undefined, text: 't' });
    expect(calls[0]?.body).toEqual({ plugin: 'llama-chat', text: 't' });
  });

  it('works without handlers and ignores events it has no handler for', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse([start(), ev('sync', { gen: 'g_1' }), done()]), sse([start(), done()]));
    await r.send({ text: 'a' });
    const h = rec();
    delete h.h.start;
    await r.send({ text: 'b' }, h.h);
    expect(h.names).toEqual(['done']);
  });

  it('is refused before the stream: 409, 400, 413', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(json(409, { error: '这个对话正在回答' }), json(400, { error: '先写点什么' }), text(413, '<html>too large</html>'));
    const e1 = await errOf(r.send({ text: 'x' }, h.h));
    const e2 = await errOf(r.send({ text: '' }, h.h));
    const e3 = await errOf(r.send({ text: 'x' }, h.h));
    expect([e1.message, e1.status]).toEqual(['这个对话正在回答', 409]);
    expect([e2.message, e2.status]).toEqual(['先写点什么', 400]);
    expect([e3.message, e3.status]).toEqual(['面板返回 HTTP 413', 413]);
    expect(h.names).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it('a 401 before the stream: login, no retry', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(401, null));
    const e = await errOf(r.send({ text: 'x' }));
    expect(e.auth).toBe(true);
    expect(unauth).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
  });

  it('a 404 of send (no gen known) is a refusal, not a gone gen', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(json(404, { error: '找不到这个对话' }));
    const e = await errOf(r.send({ conversation: 'nope', text: 'x' }, h.h));
    expect(e.status).toBe(404);
    expect(h.names).toEqual([]);
  });

  it('an error event in the stream ends it: the handler gets it, the promise resolves, nothing is followed', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(sse([start(), delta('a'), ev('error', { gen: 'g_1', message: MSG, error: '出错了' })]));
    await r.send({ text: 'x' }, h.h);
    expect(h.names).toEqual(['start', 'delta', 'error']);
    expect(h.data[2]).toEqual({ gen: 'g_1', message: MSG, error: '出错了' });
    expect(calls).toHaveLength(1);
  });

  it('events split across chunks, CR LF and comments are read', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    const all = `: hello\r\n${start().replace(/\n/g, '\r\n')}${delta('x')}${done()}`;
    replies.push(sse(all.split('')));
    await r.send({ text: 'x' }, h.h);
    expect(h.names).toEqual(['start', 'delta', 'done']);
  });

  it('multi-byte characters cut between chunks are decoded whole', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    const bytes = te.encode(start() + delta('猫喜欢纸箱') + done());
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 5) c.enqueue(bytes.slice(i, i + 5));
        c.close();
      },
    });
    replies.push(new Response(stream, { status: 200 }));
    await r.send({ text: 'x' }, h.h);
    expect(h.data[1]).toEqual({ gen: 'g_1', c: '猫喜欢纸箱' });
  });

  it('skips data that is not a JSON object, and a handler that throws does not stop the stream', async () => {
    const r = createChatRunner(makePage());
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const h = rec();
    h.h.delta = () => {
      throw new Error('handler bug');
    };
    replies.push(sse(['event: delta\ndata: not json\n\n', 'event: delta\ndata: [1]\n\n', 'event: delta\ndata: "s"\n\n', 'event: delta\ndata: null\n\n', start(), delta('a'), done()]));
    await r.send({ text: 'x' }, h.h);
    expect(h.names).toEqual(['start', 'done']);
    expect(err).toHaveBeenCalledTimes(1);
  });

  it('an event with the name `message` goes to handlers.message if there is one', async () => {
    const r = createChatRunner(makePage());
    const seen: unknown[] = [];
    replies.push(sse(['data: {"gen":"g_9"}\n\n', done('g_9')]));
    await r.send({ text: 'x' }, { message: (d: unknown) => seen.push(d) } as ChatHandlers);
    expect(seen).toEqual([{ gen: 'g_9' }]);
  });
});

describe('a stream that ends without done', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('with no gen seen: rejects at once', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse(['event: delta\ndata: {"c":"a"}\n\n']));
    const e = await errOf(r.send({ text: 'x' }));
    expect(e.message).toBe('和面板的连接断开了，回答不完整');
    expect(calls).toHaveLength(1);
  });

  it('follows the gen after 1 s: sync, the rest, done', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(sse([start(), delta('a')], true), sse([ev('sync', { gen: 'g_1', content: 'a', reasoning: '' }), delta('b'), done()]));
    const p = r.send({ text: 'x' }, h.h);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([['POST', '/api/chat/send'], ['GET', '/api/chat/gens/g_1']]);
    expect(calls[1]?.init.body).toBeUndefined();
    expect(h.names).toEqual(['start', 'delta', 'sync', 'delta', 'done']);
  });

  it('a stream that closes cleanly without done is followed too', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(sse([start()]), sse([done()]));
    const p = r.send({ text: 'x' }, h.h);
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(h.names).toEqual(['start', 'done']);
  });

  it('waits 1 s, 2 s, 4 s, 8 s, then 15 s between tries, and goes on after a stream that breaks again', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(sse([start()], true), new Error('net'), new Error('net'), new Error('net'), new Error('net'), new Error('net'), sse([delta('z')], true), sse([done()]));
    const p = r.send({ text: 'x' }, h.h);
    const at: number[] = [];
    let t = 0;
    const settled = p.then(() => 'ok');
    for (let i = 0; i < 120 && calls.length < 8; i += 1) {
      const before = calls.length;
      await vi.advanceTimersByTimeAsync(500);
      t += 500;
      if (calls.length > before) at.push(t);
    }
    expect(await settled).toBe('ok');
    // the first request at 0; the tries wait 1, 2, 4, 8, 15, 15 s; the stream the sixth try opens breaks: 1 s later the next try
    expect(at).toEqual([1000, 3000, 7000, 15000, 30000, 45000, 46000]);
    expect(h.names).toEqual(['start', 'delta', 'done']);
  });

  it('gives up after 41 failed tries with the broken-connection message', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse([start()], true));
    for (let i = 0; i < 60; i += 1) replies.push(new Error('net'));
    const assertion = errOf(r.send({ text: 'x' }));
    await vi.runAllTimersAsync();
    const e = await assertion;
    expect(e.message).toBe('和面板的连接断开了，回答不完整');
    expect(calls).toHaveLength(1 + 41);
  });

  it('a 5xx while following is retried, a 404 means the gen is gone', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(sse([start(), delta('a')], true), json(503, { error: 'busy' }), json(404, { error: '这个回答已经结束了' }));
    const p = r.send({ text: 'x' }, h.h);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2000);
    await p;
    expect(calls).toHaveLength(3);
    expect(h.names).toEqual(['start', 'delta', 'error']);
    expect(h.data[2]).toEqual({ gen: 'g_1', gone: true, message: null, error: '这个回答已经结束了，正在重新读取对话' });
  });

  it('a lapsed login while following rejects at once', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse([start()], true), json(401, null));
    const assertion = errOf(r.send({ text: 'x' }));
    await vi.advanceTimersByTimeAsync(1000);
    const e = await assertion;
    expect(e.auth).toBe(true);
    expect(unauth).toHaveBeenCalledTimes(1);
  });

  it('a gen that comes with the first event of the follow is used for the next one', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse([ev('delta', { gen: 'g_a', c: '1' })]), sse([ev('delta', { gen: 'g_b', c: '2' })]), sse([done('g_b')]));
    const p = r.send({ text: 'x' });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(calls.map((c) => c.url)).toEqual(['/api/chat/send', '/api/chat/gens/g_a', '/api/chat/gens/g_b']);
  });
});

describe('follow', () => {
  it('reads a running gen: sync, delta, done', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(sse([ev('sync', { gen: 'g 1', content: 'a', reasoning: '' }), delta('b', 'g 1'), done('g 1')]));
    await r.follow('g 1', h.h);
    expect(calls[0]?.url).toBe('/api/chat/gens/g%201');
    expect(calls[0]?.init.method).toBe('GET');
    expect(h.names).toEqual(['sync', 'delta', 'done']);
  });

  it('a 404 straight away: handlers.error with gone, the promise resolves', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(json(404, { error: '这个回答已经结束了' }));
    await r.follow('g_nope', h.h);
    expect(h.names).toEqual(['error']);
    expect(h.data[0]).toEqual({ gen: 'g_nope', gone: true, message: null, error: '这个回答已经结束了，正在重新读取对话' });
  });

  it('a 404 without a handler is quiet; another refusal rejects', async () => {
    const r = createChatRunner(makePage());
    replies.push(json(404, null), json(500, { error: 'boom' }));
    await r.follow('g_x');
    const e = await errOf(r.follow('g_y'));
    expect([e.message, e.status]).toEqual(['boom', 500]);
  });

  it('a gen id that is a number is read as its text', async () => {
    const r = createChatRunner(makePage());
    replies.push(sse([done('7')]));
    await r.follow(7 as unknown as string);
    expect(calls[0]?.url).toBe('/api/chat/gens/7');
  });
});

describe('dispose', () => {
  it('aborts the open stream: the send resolves at once and does not follow', async () => {
    const r = createChatRunner(makePage());
    const h = rec();
    replies.push(hanging([start(), delta('a')]));
    const p = r.send({ text: 'x' }, h.h);
    await vi.waitFor(() => expect(h.names).toEqual(['start', 'delta']));
    r.dispose();
    await p;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.signal?.aborted).toBe(true);
  });

  it('wakes a wait before the next try', async () => {
    vi.useFakeTimers();
    const r = createChatRunner(makePage());
    replies.push(sse([start()], true));
    const p = r.send({ text: 'x' });
    await vi.advanceTimersByTimeAsync(10);
    r.dispose();
    await p;
    expect(calls).toHaveLength(1);
  });

  it('a stream opened after dispose runs to its end, and one that breaks is not followed', async () => {
    const r = createChatRunner(makePage());
    r.dispose();
    const h = rec();
    replies.push(sse([start(), delta('a')], true));
    await r.send({ text: 'x' }, h.h);
    expect(h.names).toEqual(['start', 'delta']);
    expect(calls).toHaveLength(1);
  });
});

// ---------- options ----------

describe('options without a build file', () => {
  const spec = {
    modes: [{ id: 'chat' }],
    inputs: [
      { id: 'temperature', type: 'number' },
      { id: 'n1', type: 'note' },
      { type: 'text' },
      { id: 'custom', type: 'toggle' },
      'junk',
      null,
    ],
  };
  const resolve = vi.fn((i: { id?: string }, v: unknown) => `${String(i.id)}=${JSON.stringify(v)}`);
  beforeEach(() => {
    resolve.mockClear();
  });

  it('resolves every input of the mode except notes and ones without an id, under its id', async () => {
    const r = createChatRunner(makePage({ spec, resolve }));
    const out = await r.options({ mode: 'chat', values: { temperature: 0.6, custom: null } });
    expect(out).toEqual({ options: { temperature: 'temperature=0.6', custom: 'custom=undefined' } });
    expect(resolve.mock.calls.map((c) => c[1])).toEqual([0.6, undefined]);
  });

  it('passes the page to resolve and takes inputs from page.modeInputs when there is one', async () => {
    const modeInputs = vi.fn(() => [{ id: 'a', type: 'text' }]);
    const page = makePage({ spec, resolve, modeInputs });
    const r = createChatRunner(page);
    await r.options({ mode: 'm2', values: {} });
    expect(modeInputs).toHaveBeenCalledWith(spec, 'm2');
    expect(resolve).toHaveBeenCalledWith({ id: 'a', type: 'text' }, undefined, page);
  });

  it('the mode is the first mode of the spec, else chat; a form that is no object is empty', async () => {
    const modeInputs = vi.fn<NonNullable<ChatRunnerPage['modeInputs']>>(() => []);
    await createChatRunner(makePage({ spec, resolve, modeInputs })).options();
    await createChatRunner(makePage({ spec: { modes: [{ id: 'x' }] }, resolve, modeInputs })).options({ values: {} });
    await createChatRunner(makePage({ spec: { modes: [] }, resolve, modeInputs })).options(null as never);
    await createChatRunner(makePage({ spec: 'no', resolve, modeInputs })).options({ mode: '' });
    expect(modeInputs.mock.calls.map((c) => c[1])).toEqual(['chat', 'x', 'chat', 'chat']);
  });

  it('throws when there is something to resolve and no resolve', async () => {
    const r = createChatRunner(makePage({ spec }));
    await expect(r.options({ mode: 'chat', values: {} })).rejects.toThrow(TypeError);
    await expect(createChatRunner(makePage({ spec: {} })).options()).resolves.toEqual({ options: {} });
  });
});

describe('options with a build file', () => {
  const spec = { build: 'build.js', modes: [{ id: 'chat' }] };
  const file = (): Response => text(200, 'function build() {}');

  it('loads build.js once into the build box and calls build with the form and the context', async () => {
    const r = createChatRunner(makePage({ spec, pluginPackage: () => 'pkg1' }));
    replies.push(file());
    box.load.mockResolvedValue({ ok: true, fns: ['build'] });
    box.call.mockResolvedValue({ options: { temperature: 0.5 } });
    const ctx = { chat: { thinking: true }, settings: { a: 1 } };
    expect(await r.options({ mode: 'chat', values: { custom: false } }, ctx)).toEqual({ options: { temperature: 0.5 } });
    await r.options({ values: {} });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/plugins/llama-chat/file?path=build.js');
    expect(box.load).toHaveBeenCalledTimes(1);
    expect(box.load).toHaveBeenCalledWith('llama-chat@pkg1', 'function build() {}');
    expect(box.call).toHaveBeenNthCalledWith(1, 'llama-chat@pkg1', 'build', [
      { mode: 'chat', values: { custom: false } },
      { plugin: 'llama-chat', page: spec, settings: { a: 1 }, chat: { thinking: true } },
    ]);
    expect(box.call).toHaveBeenNthCalledWith(2, 'llama-chat@pkg1', 'build', [{ mode: 'chat', values: {} }, { plugin: 'llama-chat', page: spec, settings: {} }]);
  });

  it('the key has an empty package when the page does not know it, and the context may name plugin and page', async () => {
    const r = createChatRunner(makePage({ spec }));
    replies.push(file());
    box.load.mockResolvedValue({ ok: true, fns: [] });
    box.call.mockResolvedValue({ options: {} });
    await r.options({}, { plugin: 'p2', page: 'pg' });
    expect(box.load.mock.calls[0]?.[0]).toBe('llama-chat@');
    expect(box.call.mock.calls[0]?.[2]).toEqual([{ mode: 'chat', values: {} }, { plugin: 'p2', page: 'pg', settings: {} }]);
  });

  it('a user error of build.js rejects with kind user and its input', async () => {
    const r = createChatRunner(makePage({ spec }));
    replies.push(file());
    box.load.mockResolvedValue({ ok: true, fns: [] });
    box.call.mockRejectedValue({ kind: 'user', message: '温度太高', input: 'temperature' });
    const e = await errOf(r.options({ mode: 'chat' }));
    expect([e.message, e.kind, e.input]).toEqual(['温度太高', 'user', 'temperature']);
  });

  it('other failures are bugs with the plugin named', async () => {
    const r = createChatRunner(makePage({ spec }));
    replies.push(file());
    box.load.mockResolvedValue({ ok: true, fns: [] });
    box.call.mockRejectedValueOnce({ kind: 'timeout', message: '超时', line: 3 });
    box.call.mockRejectedValueOnce({ kind: 'unsupported', message: '这个浏览器不能隔离运行插件脚本' });
    box.call.mockRejectedValueOnce({ kind: 'error', message: 'x is not defined' });
    box.call.mockRejectedValueOnce(new TypeError('plain'));
    box.call.mockRejectedValueOnce('str');
    const e1 = await errOf(r.options({}));
    const e2 = await errOf(r.options({}));
    const e3 = await errOf(r.options({}));
    const e4 = await errOf(r.options({}));
    const e5 = await errOf(r.options({}));
    expect([e1.message, e1.kind]).toEqual(['「对话模型」的 build.js 出错（第 3 行）：超时', 'bug']);
    expect([e2.message, e2.kind]).toEqual(['这个浏览器不能隔离运行插件脚本', 'bug']);
    expect([e3.message, e3.kind]).toEqual(['「对话模型」的 build.js 出错：x is not defined', 'bug']);
    expect([e4.message, e4.kind, e4 instanceof TypeError]).toEqual(['plain', 'bug', true]);
    expect([e5.message, e5.kind]).toEqual(['「对话模型」的 build.js 出错：str', 'bug']);
  });

  it('an answer without {options: {...}} is a bug', async () => {
    const r = createChatRunner(makePage({ spec }));
    replies.push(file());
    box.load.mockResolvedValue({ ok: true, fns: [] });
    box.call.mockResolvedValueOnce({}).mockResolvedValueOnce({ options: [] }).mockResolvedValueOnce(null);
    for (let i = 0; i < 3; i += 1) {
      const e = await errOf(r.options({}));
      expect([e.message, e.kind]).toEqual(['「对话模型」的 build.js 出错：build() 没有返回 {options: {…}}', 'bug']);
    }
  });

  it('loads the source again once when the build box lost it', async () => {
    const r = createChatRunner(makePage({ spec }));
    replies.push(file(), file());
    box.load.mockResolvedValue({ ok: true, fns: [] });
    box.call.mockRejectedValueOnce({ kind: 'missing', message: 'gone' }).mockResolvedValueOnce({ options: { a: 1 } });
    expect(await r.options({})).toEqual({ options: { a: 1 } });
    expect(box.load).toHaveBeenCalledTimes(2);
    box.call.mockRejectedValue({ kind: 'missing', message: 'gone' });
    replies.push(file(), file());
    const e = await errOf(r.options({}));
    expect(e.kind).toBe('bug');
  });

  it('a build.js that cannot be read, or does not load, fails with a message for the user and is tried again next time', async () => {
    const r = createChatRunner(makePage({ spec }));
    replies.push(json(404, { error: '没有这个文件' }), json(500, null), file(), file(), file());
    box.load.mockResolvedValueOnce({ ok: false, error: { kind: 'load', message: 'Unexpected token', line: 4, column: 1 } });
    box.load.mockResolvedValueOnce({ ok: false, error: { kind: 'load', message: 'bad', line: 0, column: 0 } });
    box.load.mockResolvedValueOnce({ ok: false, error: { kind: 'unsupported', message: '这个浏览器不能隔离运行插件脚本', line: 0, column: 0 } });
    const msgs: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const e = await errOf(r.options({}));
      msgs.push(`${e.kind}|${e.message}`);
    }
    expect(msgs).toEqual([
      'bug|读不到「对话模型」的 build.js（build.js）：没有这个文件',
      'bug|读不到「对话模型」的 build.js（build.js）：HTTP 500',
      'bug|「对话模型」的 build.js 第 4 行有错误：Unexpected token。在「插件」页「编辑」里改好后刷新。',
      'bug|「对话模型」的 build.js 有错误：bad。在「插件」页「编辑」里改好后刷新。',
      'bug|这个浏览器不能隔离运行插件脚本',
    ]);
  });

  it('dispose drops the loaded source; a changed package drops the old one', async () => {
    let pkg = 'a';
    const r = createChatRunner(makePage({ spec, pluginPackage: () => pkg }));
    replies.push(file(), file());
    box.load.mockResolvedValue({ ok: true, fns: [] });
    box.call.mockResolvedValue({ options: {} });
    await r.options({});
    pkg = 'b';
    await r.options({});
    expect(box.drop).toHaveBeenCalledWith('llama-chat@a');
    r.dispose();
    expect(box.drop).toHaveBeenLastCalledWith('llama-chat@b');
    expect(box.drop).toHaveBeenCalledTimes(2);
    createChatRunner(makePage({ spec })).dispose();
    expect(box.drop).toHaveBeenCalledTimes(2);
  });
});
