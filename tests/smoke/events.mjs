// Unlike call(), keep the panel's event stream open across a write from another request.
import { isDeepStrictEqual } from 'node:util';
import { call, check } from './lib.mjs';

// A chunk can split a UTF-8 character or carry several events. Ignore keep-alive comments.
async function* events(body) {
  let pending = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const frames = (pending + chunk).split(/\r?\n\r?\n/);
    pending = frames.pop();
    for (const frame of frames) {
      let name = 'message';
      const data = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith('event:')) name = line.slice(6).replace(/^ /, '');
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) yield { name, data: data.join('\n') };
    }
  }
}

export async function checkEvents(base, cookie) {
  const [status, before, task] = await Promise.all([
    call(base, 'GET', '/api/status', { cookie }),
    call(base, 'GET', '/api/settings', { cookie }),
    call(base, 'GET', '/api/config', { cookie }),
  ]);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  const missing = new Set(['settings', 'log', 'config']);
  let expected;
  try {
    const res = await fetch(base + '/api/events', {
      headers: { cookie, accept: 'text/event-stream' }, redirect: 'manual', signal: ctl.signal,
    });
    const type = res.headers.get('content-type') || '';
    if (res.status !== 200 || !type.startsWith('text/event-stream') || res.headers.get('x-accel-buffering') !== 'no') {
      throw new Error(`GET /api/events: ${res.status} ${type}, x-accel-buffering: ${res.headers.get('x-accel-buffering')}`);
    }
    for await (const { name, data } of events(res.body)) {
      if (!expected) {
        if (name !== 'hello') throw new Error(`first event: ${name}`);
        const hello = JSON.parse(data);
        const ok = status.status === 200 && typeof hello?.version === 'string' && hello.version.length > 0 && hello.version === status.json?.version
          && typeof hello.boot === 'string' && hello.boot.length > 0 && before.status === 200 && isDeepStrictEqual(hello.settings, before.json)
          && typeof hello.settings?.auto_keep === 'boolean' && typeof hello.settings.expand?.key_set === 'boolean' && !('api_key' in hello.settings.expand);
        check('SSE starts with hello: the page version, boot id and public settings', ok);
        if (!ok) return;

        // Only write once hello proves we are subscribed. Either update may arrive before the PUT answers.
        expected = { ...before.json, auto_keep: !before.json.auto_keep };
        const saved = await call(base, 'PUT', '/api/settings', { cookie, body: { auto_keep: expected.auto_keep } });
        if (saved.status !== 200 || !isDeepStrictEqual(saved.json, expected)) throw new Error(`unexpected PUT /api/settings response (${saved.status})`);
        const update = await call(base, 'PUT', '/api/config', { cookie, body: { ...task.json, expected: task.json, candidates: [] } });
        if (update.status !== 200) throw new Error(`unexpected PUT /api/config response (${update.status})`);
        continue;
      }
      if (!missing.has(name)) continue;
      const value = JSON.parse(data);
      if (name === 'config') {
        check('SSE invalidates the shared grab configuration without including credentials', isDeepStrictEqual(value, {}));
      } else if (name === 'settings') {
        check('SSE settings carries the changed public settings', isDeepStrictEqual(value, expected));
      } else {
        if (typeof value?.msg !== 'string' || !value.msg.startsWith('设置：')) continue; // unrelated background log
        check('SSE log carries the panel-wide settings entry', Number.isSafeInteger(value.id) && value.id > 0
          && Number.isSafeInteger(value.ts) && value.ts > 0 && value.level === 'info' && !('account' in value));
      }
      missing.delete(name);
      if (!missing.size) return;
    }
    throw new Error('stream ended early');
  } catch (e) {
    check(`SSE waiting for ${expected ? [...missing].join(', ') : 'hello'}`, false, e);
  } finally {
    clearTimeout(timer);
    ctl.abort();
    if (expected) {
      const reset = await call(base, 'PUT', '/api/config', { cookie, body: task.json });
      check('SSE check restores the original task', reset.status === 200);
      const restored = await call(base, 'PUT', '/api/settings', { cookie, body: { auto_keep: before.json.auto_keep } });
      check('SSE check restores the original settings', restored.status === 200 && isDeepStrictEqual(restored.json, before.json));
    }
  }
}
