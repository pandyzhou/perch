// The real panel owns the requests and generations; only the machines are simulated.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, login, sleep, startPanel } from './lib.mjs';
import { connectAgent, model, plugin, seedAgents } from './fake-agent.mjs';

const chat = '/v1/chat/completions';
const messages = [{ role: 'user', content: 'test' }];
const delta = (content) => ({ model, choices: [{ delta: { content } }] });
const usage = { prompt_tokens: 5, completion_tokens: 3 };
const inputs = { input_tokens: 2, cache_read_input_tokens: 1, cache_creation_input_tokens: 2 };
const response = { model, output: [{ content: [{ type: 'output_text', text: '好' }] }], usage: { input_tokens: 5, output_tokens: 3 } };

// Expected client answers. The fake service will use a different, private model name.
const protocols = [
  {
    path: chat, request: { messages },
    answer: { model, choices: [{ message: { role: 'assistant', content: '好' } }], usage },
    stream: [delta('好'), '[DONE]'],
  },
  {
    path: '/v1/responses', request: { input: 'test' }, answer: response,
    stream: [{ type: 'response.output_text.delta', delta: '好' }, { type: 'response.completed', response }],
  },
  {
    path: '/v1/messages', request: { messages, max_tokens: 10 },
    answer: { model, content: [{ type: 'text', text: '好' }], usage: { ...inputs, output_tokens: 3 } },
    stream: [
      { type: 'message_start', message: { model, usage: inputs } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: '好' } },
      { type: 'message_delta', usage: { output_tokens: 3 } }, { type: 'message_stop' },
    ],
  },
];

// Consume only complete events; returning early closes the browser's HTTP request.
async function* events(res) {
  assert.match(res.headers.get('content-type'), /^text\/event-stream/);
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of res.body) {
    const frames = (pending + decoder.decode(chunk, { stream: true })).split(/\r?\n\r?\n/);
    pending = frames.pop();
    for (const frame of frames) {
      const data = /^data: ?(.*)$/m.exec(frame)?.[1];
      if (data) yield [(/^event: ?(.*)$/m.exec(frame)?.[1] || ''), data === '[DONE]' ? data : JSON.parse(data)];
    }
  }
  assert.equal(pending, '');
}

async function next(stream, name) {
  const { value } = await stream.next();
  assert.equal(value?.[0], name);
  return value[1];
}

async function checkComfy(device, { attach, json, request, base, cookie, signal }) {
  const { session, instances } = device;
  const url = `/p/default/${session}/_comfy/`;
  const prompt = url + 'api/prompt';
  const view = async () => (await json('/api/plugins/machines')).machines.find((m) => m.session === session).instances;
  async function refused(path, status, method = 'GET', headers = { cookie }) {
    const res = await fetch(base + path, { method, headers, signal, redirect: 'manual' });
    await res.arrayBuffer();
    assert.equal(res.status, status, `${method} ${path}`);
    if (status === 303) assert.equal(res.headers.get('location'), '/');
  }

  // One restored instance was already ready, one was not. An old agent claims both
  // with the right nonces but must neither receive their plans nor make them usable.
  await attach(device).ready;
  const pending = instances.find((i) => !i.ready);
  await json('/api/agent/status', { plugin: pending.plugin, nonce: pending.nonce, phase: 'ready' }, { authorization: `Bearer ${device.token}` });
  const old = await view();
  assert.equal(old.length, 2);
  assert.ok(old.every((i) => i.connected === false));
  assert.equal(old.find((i) => i.plugin === pending.plugin).phase, 'deploying');
  await refused(url, 503);
  const agent = attach({ ...device, comfy_runtime: true });
  await agent.ready;
  const ready = await view();
  assert.equal(ready.length, 2);
  for (const { plugin, started_at, config } of instances) {
    const i = ready.find((i) => i.plugin === plugin);
    assert.equal(i.phase, 'ready');
    assert.equal(i.connected, true);
    assert.equal(i.url, url);
    assert.equal(i.comfy_workflow, config.workflow);
    assert.equal(i.started_at, started_at);
  }
  await refused(url, 303, 'GET', {});
  await refused(prompt, 401, 'POST', {});
  await refused(prompt, 403, 'POST', { cookie, origin: 'https://other.invalid' });
  check('shared ComfyUI requires a capable agent, panel login and same-origin writes', true);

  async function page() {
    const res = await request(url);
    const html = await res.text();
    assert.match(html, /<script type="module">[\s\S]*comfy_workflow/);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    return html.match(/<body>([^<]+)<\/body>/)[1];
  }
  async function stop(plugin) {
    const synced = agent.expectStop(plugin);
    await json('/api/plugins/stop', { account: 'default', session, plugin });
    await synced;
  }
  // Stop the deployment the tunnel actually addressed, not an assumed first choice.
  const first = await page();
  const other = instances.find((i) => i.plugin !== first).plugin;
  await stop(first);
  assert.deepEqual((await view()).map((i) => i.plugin), [other]);
  assert.equal(await page(), other);
  const body = { prompt: {} };
  assert.deepEqual(await json(prompt, body), { target: other, body });
  await stop(other);
  await refused(url, 503);
  check('two workflows share one ComfyUI URL; the UI and HTTP API survive stopping its selected plugin', true);
}

async function exercise(base, devices, sockets, signal, fail) {
  const { cookie } = await login(base);
  const request = async (path, body, headers = { cookie }) => {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET', signal, redirect: 'error',
      headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(res.status, 200, `${path}: HTTP ${res.status}`);
    return res;
  };
  const json = async (...args) => (await request(...args)).json();
  const { token } = await json('/api/openai/tokens', { name: 'smoke' });
  const api = (path, body) => request(path, { model: plugin, ...body }, { authorization: `Bearer ${token}` });
  const [a, b, comfy] = devices;
  const replies = [];
  function attach(device) {
    const agent = connectAgent(base, device, (req) => {
      const reply = replies.shift();
      assert.ok(reply, `unexpected request or retry: ${req.path} on ${req.session}`);
      reply(req);
    }, fail);
    sockets.push(agent);
    return agent;
  }
  const instance = async () => (await json('/api/plugins/machines')).machines.find((m) => m.session === a.session).instances[0];
  await attach(a).ready;
  const before = await instance();
  assert.equal(before.phase, 'ready');
  assert.ok(before.ready_at);
  await json('/api/agent/status', { plugin, nonce: 'stale', phase: 'failed', error: 'obsolete' }, { authorization: `Bearer ${a.token}` });
  assert.deepEqual(await instance(), before);
  await attach(a).ready; // replace the old socket without replacing its deployment
  assert.deepEqual(await instance(), before);
  const second = attach(b);
  await second.ready;
  check('a stale status is ignored; a new hello keeps the same deployment, nonce and ready time', true);

  // A spawned pump can release its guards just after the browser receives the last event.
  async function overview(loads, requests, { errors = 0, cut = 0, pending = 0 } = {}) {
    // The request is recorded on entry, its usage only when the pump exits.
    const completed = requests - cut - pending;
    const expected = [loads, requests, errors, 5 * completed, 3 * completed + cut];
    for (let i = 0; ; i++) {
      const { models, tokens } = await json('/api/openai');
      assert.equal(models.length, 1);
      assert.equal(models[0].id, model);
      assert.equal(models[0].n_ctx, 8192);
      const counts = Object.fromEntries(models[0].instances.map((m) => [m.session, m.inflight]));
      const u = tokens[0].usage;
      const actual = [[counts[a.session], counts[b.session]], u.requests, u.errors, u.prompt_tokens, u.completion_tokens];
      if (JSON.stringify(actual) === JSON.stringify(expected)) break;
      if (i === 50) assert.deepEqual(actual, expected, 'loads, requests, errors, prompt and completion tokens');
      await sleep(20);
    }
  }
  await overview([0, 0], 0);
  let requests = 0;
  for (const spec of protocols) {
    for (const stream of [false, true]) {
      const body = { ...spec.request, stream };
      const expected = { model: plugin, ...body };
      if (stream && spec.path === chat) expected.stream_options = { include_usage: true };
      let failed;
      if (!requests) replies.push((r) => { failed = r.session; assert.deepEqual(r.body, expected); r.error(); });
      replies.push((r) => {
        assert.equal(r.path, spec.path);
        assert.deepEqual(r.body, expected);
        if (failed) assert.notEqual(r.session, failed);
        if (!stream) return r.json({ ...spec.answer, model: 'private' });
        r.start();
        for (const event of spec.stream) {
          if (event === '[DONE]') r.event({ choices: [], usage }); // counted but hidden from this client
          const value = structuredClone(event);
          const item = value.response || value.message || value;
          if (item.model) item.model = 'private';
          r.event(value);
        }
        r.end();
      });
      const res = await api(spec.path, body);
      if (stream) assert.deepEqual(await Array.fromAsync(events(res)), spec.stream.map((v) => [v.type || '', v]));
      else assert.deepEqual(await res.json(), spec.answer);
      assert.equal(replies.length, 0);
      await overview([0, 0], ++requests);
    }
    check(`${spec.path}: JSON, fragmented SSE, model name, usage and released slots${spec.path === chat ? '; early failure switches machine once' : ''}`, true);
  }

  // Pin the page to A. While its browser is gone, /v1 must see that load and pick B.
  let upstream;
  const begin = async () => {
    replies.push((r) => {
      assert.equal(r.session, a.session);
      assert.equal(r.path, chat);
      assert.equal(r.body.model, model);
      upstream = r;
      r.start();
      r.event(delta('你'));
    });
    const page = events(await request('/api/chat/send', { plugin, machine: `default/${a.session}`, text: 'hello' }));
    const start = await next(page, 'start');
    assert.equal((await next(page, 'delta')).c, '你');
    await page.return();
    return start;
  };
  const start = await begin();
  await overview([1, 0], requests);
  // Two consecutive picks must both avoid A, even though ties would alternate. Token counts are free.
  const count = '/v1/messages/count_tokens';
  replies.push((r) => { assert.equal(r.session, b.session); assert.equal(r.path, count); r.json({ input_tokens: 7 }); });
  assert.deepEqual(await (await api(count, { messages })).json(), { input_tokens: 7 });
  await overview([1, 0], requests);
  replies.push((r) => { assert.equal(r.session, b.session); r.start(); r.event(delta('好')); });
  const partial = events(await api(chat, { messages, stream: true }));
  assert.deepEqual(await next(partial, ''), delta('好'));
  await overview([1, 1], ++requests, { pending: 1 });
  second.close(); // no R_END: a transport loss after visible output must not become EOF or a retry
  assert.equal((await next(partial, '')).error.code, 'upstream_error');
  assert.equal(await next(partial, ''), '[DONE]');
  assert.ok((await partial.next()).done);
  await attach(b).ready;
  await overview([1, 0], requests, { errors: 1, cut: 1 });
  check('chat and /v1 share load; disconnect after output reports one error and never retries', true);

  upstream.event(delta('好'));
  upstream.event('[DONE]');
  upstream.end();
  await overview([0, 0], requests, { errors: 1, cut: 1 }); // no browser attached until after the save
  const replay = events(await request(`/api/chat/gens/${start.gen}`));
  assert.equal((await next(replay, 'sync')).content, '你好');
  const done = await next(replay, 'done');
  assert.ok((await replay.next()).done);
  const saved = await json(`/api/chat/conversations/${start.conversation.id}`);
  assert.deepEqual(saved.messages.at(-1), done.message);
  assert.equal(done.message.variants[0].status, 'done');
  assert.equal(done.message.variants[0].content, '你好');
  check('chat finishes without a browser; reconnect replays the saved answer', true);

  const again = await begin();
  const stopped = await json(`/api/chat/gens/${again.gen}/stop`, {});
  await upstream.cancelled;
  assert.equal(stopped.message.variants[0].status, 'stopped');
  assert.equal(stopped.message.variants[0].content, '你');
  await overview([0, 0], requests, { errors: 1, cut: 1 });
  check('explicit chat stop cancels the tunnel, keeps partial text and releases the slot', true);

  await checkComfy(comfy, { attach, json, request, base, cookie, signal });
}

export async function checkInference() {
  const dir = mkdtempSync(join(tmpdir(), 'cg-smoke-inference-'));
  const sockets = [], ctl = new AbortController();
  let panel, timer;
  try {
    const devices = seedAgents(dir);
    panel = await startPanel(dir, 18196);
    const fault = Promise.withResolvers();
    timer = setTimeout(() => fault.reject(new Error('inference smoke timed out')), 15000);
    await Promise.race([exercise(panel.base, devices, sockets, ctl.signal, fault.reject), fault.promise]);
    check('inference panel stays up', panel.alive() && !/panicked at/.test(panel.log()));
  } catch (e) {
    check('inference smoke', false, e.stack);
  } finally {
    clearTimeout(timer);
    ctl.abort();
    for (const socket of sockets) socket.close();
    await panel?.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}
