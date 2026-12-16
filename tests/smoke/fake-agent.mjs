// Just the control and HTTP part of the agent tunnel, with in-process model and ComfyUI services.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const plugin = 'llama-chat';
export const model = 'smoke-model';

function deployment(plugin, config, started_at = Date.now()) {
  const nonce = randomBytes(12).toString('hex');
  return { plugin, nonce, started_at, config: { plugin, nonce, ...config } };
}

export function seedAgents(dir) {
  // A and B serve the same model, one named in settings, one by /v1/models.
  const devices = [
    { session: 'smoke-a', instances: [deployment(plugin, { settings: { model_name: model } })] },
    { session: 'smoke-b', instances: [deployment(plugin, { settings: {} })] },
    { session: 'smoke-comfy', instances: [
      { ...deployment('image-one', { runtime: 'comfyui', workflow: 'one.json' }, Date.now() - 1000), ready: true },
      deployment('image-two', { runtime: 'comfyui', workflow: 'folder/two.json' }),
    ] },
  ].map((d) => ({ ...d, token: randomBytes(32).toString('hex') }));
  const machines = devices.map(({ session }) => ({ name: session, label: 'GPU L4', since: Date.now(), keepalive_failures: 0 }));
  const agents = devices.map(({ session, token, instances }) => ({
    session, token_hash: createHash('sha256').update(token).digest('hex'), instances,
  }));
  writeFileSync(join(dir, 'runtime.json'), JSON.stringify({ default: { machines, agents } }));
  return devices;
}

export function connectAgent(base, { session, token, instances, comfy_runtime }, post, fail) {
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/agent/ws', { headers: { authorization: `Bearer ${token}` } });
  ws.binaryType = 'arraybuffer';
  const services = instances.map(({ plugin, nonce }) => ({ plugin, nonce, phase: 'ready' }));
  let expected = instances.filter((i) => i.config.runtime !== 'comfyui' || comfy_runtime);
  let synced = Promise.withResolvers();
  const streams = new Map();
  function send(kind, id, payload = '') {
    const frame = Buffer.alloc(5);
    frame[0] = kind;
    frame.writeUInt32BE(id, 1);
    ws.send(Buffer.concat([frame, Buffer.from(payload)]));
  }
  ws.onopen = () => send(0xb0, 0, JSON.stringify({ op: 'hello', agent_version: 'smoke', comfy_runtime, services }));
  ws.onerror = () => fail(new Error(`${session}: agent WebSocket failed`));
  ws.onmessage = ({ data }) => {
    try { receive(Buffer.from(data)); } catch (e) { fail(e); }
  };
  function receive(frame) {
    const kind = frame[0], id = frame.readUInt32BE(1), payload = frame.subarray(5);
    if (kind === 0x30) {
      const want = JSON.parse(payload);
      assert.equal(id, 0);
      assert.equal(want.op, 'want');
      assert.equal(want.instances.length, expected.length);
      for (const { plugin, nonce, config } of expected) {
        const item = want.instances.find((i) => i.plugin === plugin);
        assert.equal(item?.nonce, nonce, `${session}: missing or stale ${plugin}`);
        assert.equal(item.runtime, config.runtime);
        assert.equal(item.workflow, config.workflow);
      }
      synced.resolve();
      return;
    }
    if (kind === 0x01) {
      streams.set(id, { ...JSON.parse(payload), chunks: [], cancelled: Promise.withResolvers() });
      return;
    }
    const req = streams.get(id);
    if (kind === 0x20) {
      req?.cancelled.resolve();
      streams.delete(id);
      return;
    }
    if (kind === 0x02) return req.chunks.push(payload);
    assert.equal(kind, 0x03);
    const head = (type) => send(0x81, id, JSON.stringify({ s: 200, h: [['content-type', type]] }));
    const end = () => { send(0x83, id); streams.delete(id); };
    function json(value) {
      head('application/json');
      send(0x82, id, JSON.stringify(value));
      end();
    }
    // Even the shared URL must address a specific live deployment inside the tunnel.
    assert.ok(expected.some((i) => i.plugin === req.t), `${session}: unexpected tunnel target ${req.t}`);
    if (comfy_runtime) {
      const headers = Object.fromEntries(req.h);
      assert.equal(headers.cookie, undefined);
      if (req.m === 'GET' && req.p === '/') {
        assert.equal(headers['accept-encoding'], 'identity');
        head('text/html'); // no content-length: the panel still injects the workflow module
        send(0x82, id, `<html><head><title>ComfyUI</title></head><body>${req.t}</body></html>`);
        return end();
      }
      assert.equal(req.m, 'POST');
      assert.equal(req.p, '/api/prompt');
      return json({ target: req.t, body: JSON.parse(Buffer.concat(req.chunks)) });
    }
    if (req.m === 'GET' && req.p === '/props') return json({ n_ctx: 8192, modalities: { vision: false } });
    if (req.m === 'GET' && req.p === '/v1/models') return json({ data: [{ id: model }] });
    assert.equal(req.m, 'POST');
    post({
      session, path: req.p, body: JSON.parse(Buffer.concat(req.chunks)), cancelled: req.cancelled.promise,
      json, end, start: () => head('text/event-stream'),
      error() { send(0x84, id, JSON.stringify({ e: 'service unavailable' })); streams.delete(id); },
      event(value) {
        const name = value.type ? `event: ${value.type}\r\n` : '';
        const data = value === '[DONE]' ? value : JSON.stringify(value);
        // A field name, a multibyte code point and the terminating CRLF can all straddle frames.
        const bytes = Buffer.from(`${name}data: ${data}\r\n\r\n`);
        const split = bytes.findIndex((b) => b >= 128) + 1 || 4;
        send(0x82, id, bytes.subarray(0, 2));
        send(0x82, id, bytes.subarray(2, split));
        send(0x82, id, bytes.subarray(split, -1));
        send(0x82, id, bytes.subarray(-1));
      },
    });
  }
  return {
    ready: synced.promise,
    expectStop(plugin) {
      expected = expected.filter((i) => i.plugin !== plugin);
      synced = Promise.withResolvers();
      return synced.promise;
    },
    close() {
      // The panel may drop the socket without echoing our close frame (Node reports 1006).
      ws.onerror = null;
      ws.close();
    },
  };
}
