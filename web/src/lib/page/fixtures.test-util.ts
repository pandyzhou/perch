// Test data of the page tests: the `page:` of the bundled chat plugin (plugins/llama-chat/plugin.yaml) as GET /api/plugins
// gives it (keys the plugin does not set arrive as null). Plain made-up text only.
import type { Rec } from './types';

export const CHAT_PAGE_RAW: Rec = {
  runner: 'openai-chat',
  layout: 'chat',
  title: '对话',
  build: 'build.js',
  deploy_hint: '编译需要一些时间',
  web_ui_hint: null,
  lists: null,
  modes: null,
  groups: { samp: { columns: 2 } },
  reset: { label: '恢复默认参数', keep: null },
  outputs: null,
  progress: null,
  submit: null,
  advanced_label: null,
  actions: [{ do: 'send', label: '拿去对话' }],
  inputs: [
    { id: 'custom', type: 'toggle', label: '自己设定采样参数', when: null, min: null },
    { id: 'temperature', type: 'number', label: '温度', when: { custom: true }, min: 0, max: 2, step: 0.05, default: 0.7, display: 'slider', digits: 2, ends: ['稳定', '多变'] },
    { id: 'top_p', type: 'number', label: 'Top-p', when: { custom: true }, min: 0, max: 1, step: 0.01, default: 0.95, group: 'samp' },
    { id: 'top_k', type: 'number', label: 'Top-k', when: { custom: true }, min: 0, max: 200, step: 1, default: 40, group: 'samp' },
    { id: 'min_p', type: 'number', label: 'Min-p', when: { custom: true }, min: 0, max: 1, step: 0.01, default: 0.05, group: 'samp' },
    { id: 'repeat_penalty', type: 'number', label: '重复惩罚', when: { custom: true }, min: 0.5, max: 2, step: 0.01, default: 1, group: 'samp' },
    { id: 'presence_penalty', type: 'number', label: '话题新鲜度', when: { custom: true }, min: -2, max: 2, step: 0.1, default: 0, group: 'samp' },
    { id: 'max_tokens', type: 'number', label: '最多生成多少 token', when: { custom: true }, min: 0, max: 262144, step: 1, default: 0, help: '0 = 不限' },
  ],
};
