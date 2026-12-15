// The words and numbers of the API tab (the same as the old app.js: 1.2k, "3 台机器 · 上下文 8k", the examples).
import type { OpenaiModel, OpenaiUsageSum } from '../../api/types';

/** 1234 -> 1.2k, 2500000 -> 2.5M, 12345 -> 12k; a number under 1000 as it is. */
export function num(n: unknown): string {
  const v = Number(n) || 0;
  if (v < 1000) return String(v);
  if (v < 1e6) return `${(v / 1000).toFixed(v < 1e4 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

/** "requests / in / out" of a usage sum, with the failures in brackets; "0" when there were no requests. */
export function useText(u: OpenaiUsageSum | null | undefined): string {
  if (!u || !u.requests) return '0';
  return `${num(u.requests)} / ${num(u.prompt_tokens)} / ${num(u.completion_tokens)}${u.errors ? `（失败 ${u.errors}）` : ''}`;
}

/** The address of the API: the panel's own address and the API's path (/v1 when the panel says none). */
export function apiBase(origin: string, basePath: string | undefined): string {
  return `${origin}${basePath || '/v1'}`;
}

/** "上下文 8k" (from 1024 tokens up, in k), "上下文 512" below that, nothing for an unknown length. */
export function ctxText(n: number | undefined): string {
  if (!n) return '';
  return n >= 1024 ? `上下文 ${Math.round(n / 1024)}k` : `上下文 ${n}`;
}

/** The grey line after a model's name: how many machines run it, its context, whether it sees pictures. */
export function modelMeta(m: OpenaiModel): string {
  const n = (m.instances ?? []).length;
  return [`${n} 台机器`, ctxText(m.n_ctx), m.vision ? '能看图' : ''].filter(Boolean).join(' · ');
}

/** The line under it: the plugin, then each machine (with the requests it is answering). */
export function modelInstances(m: OpenaiModel): string {
  const sub = [m.plugin_name || m.plugin].concat(
    (m.instances ?? []).map((i) => `${i.label || i.session}${i.inflight ? `（进行中 ${i.inflight}）` : ''}`),
  );
  return sub.join(' · ');
}

/** One example to copy: its heading and its text. */
export interface HowtoSnippet {
  title: string;
  text: string;
}

export interface Howto {
  /** The three addresses and the two ways to send the token. */
  intro: string;
  snippets: HowtoSnippet[];
  /** The paragraphs after the examples. */
  notes: string[];
}

/** 「怎么用」: the examples for the API at `url` (ending in /v1). Anthropic's clients take the address without /v1. */
export function howto(url: string): Howto {
  const host = url.replace(/\/v1$/, '');
  return {
    intro: `三种格式都能用：OpenAI Chat Completions（${url}/chat/completions）、OpenAI Responses（${url}/responses）、Anthropic Messages（${url}/messages）。令牌放在 Authorization: Bearer 或 x-api-key 里都行。`,
    snippets: [
      {
        title: 'curl',
        text: `curl ${url}/chat/completions \\\n  -H "Authorization: Bearer cgk-你的令牌" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "模型名", "stream": true, "messages": [{"role": "user", "content": "你好"}]}'`,
      },
      {
        title: 'Python（openai 库）',
        text: `from openai import OpenAI\n\nclient = OpenAI(base_url="${url}", api_key="cgk-你的令牌")\nstream = client.chat.completions.create(\n    model="模型名",\n    messages=[{"role": "user", "content": "你好"}],\n    stream=True,\n)\nfor chunk in stream:\n    if chunk.choices and chunk.choices[0].delta.content:\n        print(chunk.choices[0].delta.content, end="")`,
      },
      {
        title: 'Claude Code（Anthropic 格式）',
        text: `export ANTHROPIC_BASE_URL="${host}"\nexport ANTHROPIC_AUTH_TOKEN="cgk-你的令牌"\nexport ANTHROPIC_MODEL="模型名"\nexport ANTHROPIC_DEFAULT_OPUS_MODEL="模型名"\nexport ANTHROPIC_DEFAULT_SONNET_MODEL="模型名"\nexport ANTHROPIC_DEFAULT_HAIKU_MODEL="模型名"\nclaude`,
      },
      {
        title: 'Codex（Responses 格式，写进 ~/.codex/config.toml）',
        text: `model = "模型名"\nmodel_provider = "colab"\n\n[model_providers.colab]\nname = "Colab Grabber"\nbase_url = "${url}"\nenv_key = "COLAB_API_KEY"\nwire_api = "responses"`,
      },
    ],
    notes: [
      'Codex 从环境变量读令牌：启动前先 export COLAB_API_KEY="cgk-你的令牌"。',
      `客户端里：API 地址填上面的接口地址（Anthropic 格式的客户端填 ${host}，不带 /v1），密钥填令牌，模型选上面列出的名字；只有一个模型在运行时，填什么名字都会用它。`,
      'Claude Code 和 Codex 每次都带着很长的提示词和工具说明（常常上万 token），模型的上下文要设得够大；它们很依赖调用工具，小模型接得上，复杂任务的效果会差不少。',
      '长回答请用流式（stream）。',
    ],
  };
}
