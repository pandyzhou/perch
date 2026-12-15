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

/**
 * The shape of the bundled image plugin's `page:` (plugins/moss-image/plugin.yaml) with made-up words: modes with
 * defaults and overrides, a size, count, seed, images and loras input, an advanced select with `follow`. Every key is
 * there, absent ones null, as GET /api/plugins gives it.
 */
export const IMAGE_PAGE_RAW: Rec = {
  runner: 'comfyui',
  layout: 'studio',
  title: '画图',
  build: 'build.js',
  migrate: 'moss-gen',
  lists: { loras: 'loras' },
  modes: [
    { id: 'gen', label: '文生图', color: 'honey', defaults: { steps: 30 } },
    { id: 'edit', label: '改图', color: 'blue', override: { images: { max: 3 }, size: { aspects: false } }, defaults: { steps: 20 } },
    { id: 'img2img', label: '重绘', color: 'grape' },
  ],
  groups: { nums: { columns: 4 } },
  outputs: [{ id: 'image', type: 'image' }, { id: 'caption', type: 'text' }],
  inputs: [
    { id: 'images', type: 'images', label: '图片', modes: ['edit', 'img2img'], max: 1, required: '先选一张图片' },
    { id: 'prompt', type: 'textarea', label: '提示词', prompt: true, required: '先写提示词' },
    {
      id: 'size', type: 'size', label: '画面比例', aspects: ['1:1', '4:3', '16:9'], custom: { min: 256, max: 2048, step: 16 },
      megapixels: [{ value: 0.5, label: '0.5 MP' }, { value: 1 }, { value: 2, label: '2 MP' }], default: { aspect: '1:1', mp: 1, width: 1024, height: 1024 },
    },
    { id: 'steps', type: 'number', label: '步数', group: 'nums', min: 1, max: 100, step: 1 },
    { id: 'count', type: 'count', label: '数量', group: 'nums', max: 8 },
    { id: 'seed', type: 'seed', label: '种子', group: 'nums', default: { value: 0, random: true } },
    {
      id: 'loras', type: 'loras', label: 'LoRA', max: 2, strength: { min: -4, max: 4, step: 0.05, default: 1 },
      options: { list: 'loras', exclude: ['${EDIT_LORA}'], before_machine: { setting: 'extra_models', folder: 'loras' } }, info: 'extra_models',
    },
    { id: 'sampler', type: 'select', label: '采样器', section: 'advanced', options: ['euler', 'er_sde'], default: 'euler' },
  ],
};

/** The shape of the bundled speech plugin's page: a sound input, a number, a select. */
export const TTS_PAGE_RAW: Rec = {
  runner: 'http',
  layout: 'studio',
  modes: [{ id: 'speak', label: '配音' }],
  outputs: [{ id: 'audio', type: 'audio', pending: true }],
  inputs: [
    { id: 'text', type: 'textarea', label: '要读的文字', prompt: true, maxlength: 20000, required: '先写要读的文字' },
    { id: 'voice', type: 'audio', label: '参考音色', max: 1, required: '先选一个参考音色' },
    { id: 'speed', type: 'number', label: '语速', min: 0.5, max: 2, step: 0.05, default: 1 },
  ],
};
