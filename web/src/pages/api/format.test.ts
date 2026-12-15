import { expect, test } from 'vitest';
import { apiBase, ctxText, howto, modelInstances, modelMeta, num, useText } from './format';

test('num: plain below 1000, then k and M with one decimal while it is short', () => {
  expect(num(0)).toBe('0');
  expect(num(999)).toBe('999');
  expect(num(1000)).toBe('1k');
  expect(num(1234)).toBe('1.2k');
  expect(num(9949)).toBe('9.9k');
  expect(num(12345)).toBe('12k');
  expect(num(999_999)).toBe('1000k');
  expect(num(1_000_000)).toBe('1M');
  expect(num(2_500_000)).toBe('2.5M');
  expect(num(undefined)).toBe('0');
  expect(num('7')).toBe('7');
});

test('useText: requests / in / out, with the failures; 0 without requests', () => {
  expect(useText(undefined)).toBe('0');
  expect(useText({ requests: 0, prompt_tokens: 5, completion_tokens: 5 })).toBe('0');
  expect(useText({ requests: 3, prompt_tokens: 1500, completion_tokens: 20 })).toBe('3 / 1.5k / 20');
  expect(useText({ requests: 3, errors: 1, prompt_tokens: 10, completion_tokens: 20 })).toBe('3 / 10 / 20（失败 1）');
});

test('apiBase: the origin and the path, /v1 when there is none', () => {
  expect(apiBase('http://x', '/v1')).toBe('http://x/v1');
  expect(apiBase('http://x', undefined)).toBe('http://x/v1');
  expect(apiBase('http://x', '/api/v2')).toBe('http://x/api/v2');
});

test('ctxText: k from 1024 tokens up, none for an unknown length', () => {
  expect(ctxText(undefined)).toBe('');
  expect(ctxText(0)).toBe('');
  expect(ctxText(512)).toBe('上下文 512');
  expect(ctxText(8192)).toBe('上下文 8k');
  expect(ctxText(32768)).toBe('上下文 32k');
});

test('a model: the grey line and the machines', () => {
  const m = {
    id: 'qwen3-8b', plugin: 'llama-chat', plugin_name: '对话模型', n_ctx: 8192, vision: true,
    instances: [{ session: 's1', label: 'G4 一号', inflight: 2 }, { session: 's2' }],
  };
  expect(modelMeta(m)).toBe('2 台机器 · 上下文 8k · 能看图');
  expect(modelInstances(m)).toBe('对话模型 · G4 一号（进行中 2） · s2');
  expect(modelMeta({ id: 'x' })).toBe('0 台机器');
  expect(modelInstances({ id: 'x', plugin: 'llama-chat' })).toBe('llama-chat');
});

test('howto: the examples point at the address, Claude Code and Codex differ as they must', () => {
  const h = howto('http://x/v1');
  expect(h.snippets.map((s) => s.title)).toEqual(['curl', 'Python（openai 库）', 'Claude Code（Anthropic 格式）', 'Codex（Responses 格式，写进 ~/.codex/config.toml）']);
  expect(h.intro).toContain('http://x/v1/chat/completions');
  expect(h.intro).toContain('http://x/v1/responses');
  expect(h.intro).toContain('http://x/v1/messages');
  expect(h.snippets[0]?.text.startsWith('curl http://x/v1/chat/completions \\\n  -H "Authorization: Bearer cgk-')).toBe(true);
  expect(h.snippets[1]?.text).toContain('base_url="http://x/v1"');
  expect(h.snippets[2]?.text.startsWith('export ANTHROPIC_BASE_URL="http://x"\n')).toBe(true);
  expect(h.snippets[2]?.text.endsWith('\nclaude')).toBe(true);
  expect(h.snippets[3]?.text).toContain('base_url = "http://x/v1"');
  expect(h.snippets[3]?.text).toContain('wire_api = "responses"');
  expect(h.notes).toHaveLength(4);
  expect(h.notes[1]).toContain('填 http://x，不带 /v1');
});
