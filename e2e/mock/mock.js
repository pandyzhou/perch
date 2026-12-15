// Mock backend (multi-account API, plugins, 素材库) for checking the frontend headless (e2e/README.md).
// It answers like src/web.rs by hand: an API change there needs the same change here.
// usage: node mock/mock.js <checkout>/static   (the port: MOCK_PORT, else 18080)
// MOCK_CHAT=1 (stage 3): the llama-chat plugin is listed and ready on the first machine (off by default: the stage 1/2 checks count plugins and deployments).
// env: MOCK_LIBRARY_MANY=n (n more pictures in the 素材库), MOCK_MACHINES=n (held machines of the default account, 1..4), MOCK_WORK_MACHINE=1 (the second
// account holds a T4), MOCK_NODIMS (library image paths the panel "could not read the size of"),
// MOCK_SLOW=ms (library files answer late), MOCK_EXTRA=1 (two more plugins: hello-comfy and broken-build).
// MOCK_SAMPLES_DIR=<folder> (README screenshots): the sample pictures are the files its samples.json lists, not the gradients (mock/samples.js).
// MOCK_SHOWCASE=1 (README screenshots): clean data, session names as the real panel makes them, a library of the sample pictures (mock/showcase.js).
// MOCK_NOW=<ms since 1970> (web/README.md): the moment the data's times are counted from, instead of the start of the mock (the same page photographed twice then shows the same times).
// MOCK_WEB_DIST=<folder> (web/README.md): the page (/, /index.html, /ui/*) is the React front end built there (web/dist), not static/; the rest still comes from static/.
const http = require('http');
const fs = require('fs');
const path = require('path');

const STATIC = path.resolve(process.argv[2]);
const REPO = path.resolve(STATIC, '..');
// the built React front end (web/), served in place of static/'s page when asked for
const WEB_DIST = process.env.MOCK_WEB_DIST ? path.resolve(process.env.MOCK_WEB_DIST) : null;
// /fonts/: MiSans as the image fetches it (e2e/fetch_fonts.sh puts it in e2e/.fonts, or MISANS_DIR), then the repository's fonts/
const FONT_DIRS = [process.env.MISANS_DIR || path.resolve(__dirname, '..', '.fonts'), path.join(REPO, 'fonts')];
const now = process.env.MOCK_NOW ? Number(process.env.MOCK_NOW) : Date.now(); // MOCK_NOW: a fixed clock for the data below
const min = 60 * 1000;
const SHOW = require('./showcase.js'); // MOCK_SHOWCASE=1 only: nothing in it is used without the flag

let accounts = [
  { id: 'default', name: '默认账号', auth_mode: 'oauth2', is_default: true },
  { id: 'awork1234', name: '工作号', auth_mode: 'adc', is_default: false },
];
const baseCfg = () => ({
  candidates: [
    { kind: 'gpu', model: 'A100', high_mem: true, enabled: true },
    { kind: 'gpu', model: 'L4', high_mem: false, enabled: true },
  ],
  interval_secs: 120, jitter_secs: 30, max_rounds: 0, attempt_timeout_secs: 300,
  cli_assign_retries: 0, auth_mode: 'oauth2',
  keepalive_enabled: true, keepalive_interval_secs: 300, regrab_on_lost: false,
});
const configs = { default: baseCfg(), awork1234: { ...baseCfg(), candidates: [{ kind: 'gpu', model: 'H100', high_mem: false, enabled: true }, { kind: 'tpu', model: 'v6e1', high_mem: false, enabled: true }], auth_mode: 'adc' } };
const statuses = {
  default: {
    phase: 'holding', grabbing: 0, round: 14, attempts: 27, started_at: now - 75 * min,
    next_attempt_at: null, current_try: null, last_error: null,
    machines: [
      { name: 'grab-1765341021', label: 'GPU A100（高内存）', url: 'https://colab.research.google.com/tun/m/gpu-a100-s-2x7k9q', since: now - 47 * min, last_keepalive: now - 3 * min, keepalive_failures: 0, keepalive_active: true, next_keepalive_at: now + 2 * min },
      { name: 'grab-1765344444', label: 'GPU G4', url: 'https://colab.research.google.com/tun/m/gpu-g4-s-usw4a0-9k2m', since: now - 12 * min, last_keepalive: now - 1 * min, keepalive_failures: 0, keepalive_active: true, next_keepalive_at: now + 4 * min },
      // test states: keep-alive stopped, no link, held since yesterday; then two failed keep-alives in a row
      { name: 'grab-1765350001', label: 'GPU L4', url: '', since: now - 21.5 * 60 * min, last_keepalive: now - 21 * 60 * min, keepalive_failures: 0, keepalive_active: false, next_keepalive_at: null },
      { name: 'grab-1765359999', label: 'TPU v6e1', url: 'https://colab.research.google.com/tun/m/tpu-v6e1-s-0a1b2c', since: now - 190 * min, last_keepalive: now - 14 * min, keepalive_failures: 2, keepalive_active: true, next_keepalive_at: now + 40 * 1000 },
    ].slice(0, Number(process.env.MOCK_MACHINES || 1)),
  },
  awork1234: {
    phase: 'grabbing', grabbing: 1, round: 6, attempts: 12, started_at: now - 20 * min,
    next_attempt_at: now + 95 * 1000, current_try: null, last_error: 'TPU v6e1：Failed to assign runtime (HTTP 503)',
    // MOCK_WORK_MACHINE=1: the second account holds a T4 too
    machines: process.env.MOCK_WORK_MACHINE ? [{ name: 'grab-1765362222', label: 'GPU T4（高内存）', url: 'https://colab.research.google.com/tun/m/gpu-t4-s-1a2b3c', since: now - 33 * min, last_keepalive: now - 2 * min, keepalive_failures: 0, keepalive_active: true, next_keepalive_at: now + 3 * min }] : [],
  },
};
const NAMES = SHOW.translator(SHOW.sessionPairs(statuses)); // showcase: mock session names <-> the names shown (out/inn); identity without the flag
let mcp = { enabled: false, has_token: false, allow_query: true, allow_control: true, allow_exec: true, allow_config: true };
const execs = {
  default: { 'grab-1765341021': {
    run_id: 1, lang: 'shell', code: ['nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv', 'pip install -q transformers accelerate && echo done'].join(String.fromCharCode(10)),
    source: 'mcp', session: 'grab-1765341021', started_at: now - 30000, timeout_secs: 300, running: false,
    output: ['name, memory.total [MiB], memory.used [MiB]', 'NVIDIA A100-SXM4-40GB, 40960 MiB, 0 MiB', 'done', ''].join(String.fromCharCode(10)),
    result: { ok: true, exit_code: 0, timed_out: false, cancelled: false, duration_ms: 18400 },
  } },
};
let usageInterval = 5;
let probeCfg = { auto_install: true, interval_secs: 15, public_url: 'https://panel.example.com' };
const GiB = 1073741824;
const probeSamples = [];
for (let i = 0; i < 120; i += 1) {
  const t = now - (119 - i) * 15000;
  const busy = i > 40 ? 1 : 0;
  const util = busy ? Math.max(0, Math.min(100, 78 + 14 * Math.sin(i / 4) + (i % 7) - 3)) : (i % 9 === 0 ? 6 : 0);
  probeSamples.push({
    session: 'grab-1765341021', ts: t,
    cpu: busy ? 38 + 10 * Math.sin(i / 6) : 4 + (i % 3), cores: 12, load1: busy ? 4.2 : 0.3,
    mem_used: (busy ? 31 + Math.min(14, (i - 40) * 0.2) : 6.5) * GiB, mem_total: 83.5 * GiB,
    disk_used: (48 + i * 0.05) * GiB, disk_total: 235.7 * GiB,
    gpus: [{ index: 0, name: 'NVIDIA A100-SXM4-40GB', util, mem_used: busy ? 26000 + Math.min(10500, (i - 40) * 140) : 400, mem_total: 40960, temp: busy ? 61 + (i % 4) : 34, power: busy ? 268 + (i % 5) * 4 : 52 }],
  });
}
const usage = {
  default: { ok: true, balance: 2114.18, rate: 12.35, active: 1, auth_required: false, error: null, updated_at: now - 2 * min },
  awork1234: { ok: false, balance: null, rate: null, active: null, auth_required: true, error: '未登录或凭证已失效', updated_at: now - 1 * min },
};
if (SHOW.on) usage.awork1234 = SHOW.workUsage(now, min);
let webhook = {
  enabled: true, url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxxxxxx', method: 'POST', headers: '',
  body_template: '{\n  "msgtype": "text",\n  "text": { "content": "{{message}}\\n{{url}}" }\n}',
  on_success: true, on_lost: true, on_auth_error: true,
};
const L = (m, level, msg, account) => ({ ts: now - m * min, level, msg, account });
const logs = [
  L(76, 'info', 'Colab Grabber 启动，数据目录 /data'),
  L(75, 'info', '开始抢机', 'default'),
  L(74.6, 'warn', 'GPU A100（高内存） 失败：Failed to assign runtime (HTTP 503)', 'default'),
  L(48, 'info', '第 14 轮：尝试 GPU A100（高内存）（会话名 grab-1765341021）', 'default'),
  L(47, 'success', '✅ 抢到 Colab 机器：GPU A100（高内存）（会话 grab-1765341021）', 'default'),
  L(47, 'info', '开始为会话 grab-1765341021 保活', 'default'),
  L(21, 'info', '开始抢机', 'awork1234'),
  L(20.5, 'warn', 'GPU H100 失败：Failed to assign runtime (HTTP 503)', 'awork1234'),
  L(20, 'warn', 'TPU v6e1 失败：Failed to assign runtime (HTTP 503)', 'awork1234'),
  L(17, 'info', '保活成功：grab-1765341021', 'default'),
  L(4, 'warn', 'GPU H100 失败：Failed to assign runtime (HTTP 503)', 'awork1234'),
  L(3.5, 'warn', 'TPU v6e1 失败：Failed to assign runtime (HTTP 503)', 'awork1234'),
  L(3.5, 'info', '本轮全部失败，128 秒后开始下一轮', 'awork1234'),
  L(2, 'info', '保活成功：grab-1765341021', 'default'),
].map((e, i) => ({ id: i + 1, ...e }));

const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(NAMES.out(JSON.stringify(obj))); };
const readRaw = (req) => new Promise((r) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => r(Buffer.concat(parts))); });
const readBody = async (req) => { const b = NAMES.inn((await readRaw(req)).toString('utf8')); return b ? JSON.parse(b) : {}; };
const rid = () => Math.random().toString(36).slice(2, 10);

// ---------- events (SSE) ----------
const clients = new Set();
// the 设置 tab (src/web.rs /api/settings): off here by default, so the checks of the verdict flow keep working;
// MOCK_AUTO_KEEP=1 starts with it on, /mock/settings?auto_keep=1|0 switches it
let mockSettings = { auto_keep: process.env.MOCK_AUTO_KEEP === '1', expand: { kind: 'openai', base_url: '', model: '', api_key: '', system: '' } };
// 扩写 (src/expand.rs): the default instruction is the repository's; a page sees the key as set or not only
const EXPAND_DEFAULT = (() => { try { return fs.readFileSync(path.join(REPO, 'src', 'expand_system.txt'), 'utf8'); } catch (_) { return 'You are a prompt engineer.'; } })();
const expandConfigured = (e) => !!(e.base_url.trim() && e.model.trim() && e.api_key.trim());
function settingsView() {
  const e = mockSettings.expand;
  const key = e.api_key.trim();
  return { auto_keep: mockSettings.auto_keep, expand: { kind: e.kind === 'anthropic' ? 'anthropic' : 'openai', base_url: e.base_url, model: e.model,
    key_set: !!key, key_tail: key.length > 8 ? key.slice(-4) : '', configured: expandConfigured(e), system: e.system, system_default: EXPAND_DEFAULT } };
}
const expandLog = [];
// 获取模型 (src/expand.rs model_list): {id}, with name where the service gives one; an address with "nolist"
// has no list (the panel says so), one with "empty" lists nothing; /mock/modelslog shows what each request used
const MOCK_OPENAI_MODELS = [
  { id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }, { id: 'qwen-plus', name: '通义千问 Plus' }, { id: 'qwen-max', name: '通义千问 Max' },
  ...Array.from({ length: 36 }, (_, i) => ({ id: `demo-model-${String(i + 1).padStart(2, '0')}` })),
  { id: 'vendor/a-very-long-model-name-that-has-to-wrap-inside-the-list-on-a-phone-2025-01-01' },
];
const MOCK_ANTHROPIC_MODELS = [
  { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }, { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' }, { id: 'claude-opus-4-1', name: 'Claude Opus 4.1' },
];
const modelsLog = [];

function push(event, data) {
  const msg = NAMES.out(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  clients.forEach((res) => res.write(msg));
}
setInterval(() => clients.forEach((res) => res.write(': ping\n\n')), 15000);

// ---------- plugins ----------
const AGENT_VERSION = 'a1b2c3d4e5f6';
const MOSS_FOLDERS = ['loras', 'checkpoints', 'diffusion_models', 'text_encoders', 'vae', 'upscale_models', 'controlnet', 'embeddings', 'clip_vision', 'style_models', 'unet', 'clip'];
const MOE = { id: 'abc12345', url: 'https://civitai.com/api/download/models/3431413', folder: 'loras', filename: 'style21-lokr-f8-step18500-comfy.safetensors', name: 'MoeMoeMoss | 20 Artist Styles + deepseek-tan | Anime Illustration LoRA for MOSS Image · v1.0 - step18500', size: 148746416, base_model: 'MOSS Image', page: 'https://civitai.com/models/1?modelVersionId=3431413', trained_words: ['deepseek-tan', '<|artist|>ciloranko<|/artist|>', '<|artist|>fuzichoco<|/artist|>', '<|artist|>hiten_(hitenkei)<|/artist|>', '<|artist|>mika_pikazo<|/artist|>', '<|artist|>torino_aqua<|/artist|>', '<|artist|>wlop<|/artist|>', '<|artist|>ogipote<|/artist|>', '<|artist|>rin_yuu<|/artist|>'] };
// stage 2: moss-image's plugin.yaml and build.js come from the repository, read on every request (edits show
// without a restart); GET /api/plugins gives its page spec in T1's shape (shots/page_shape.js).
// MOCK_MOSS_LEGACY=1: the installed copy is a stage-1 one (page: {legacy: moss-gen}) with a newer built-in.
const yaml = require('js-yaml');
const { pageShape } = require('./page_shape.js');
const MOSS_DIR = path.join(REPO, 'plugins', 'moss-image');
const mossLegacy = { on: !!process.env.MOCK_MOSS_LEGACY }; // also /mock/mosslegacy?on=1|0
const mossOverride = {}; // files saved through the editor (path -> text), in place of the repository's
const DEPLOYS = []; // the bodies of POST /api/plugins/deploy, at /mock/deploys
const mossBreak = { on: false }; // /mock/buildjs?break=1: build.js gets a syntax error on line 3
const mossRead = (name) => { try { return fs.readFileSync(path.join(MOSS_DIR, name), 'utf8'); } catch (_) { return null; } };
const mossText = (name) => {
  if (name in mossOverride) return mossOverride[name];
  let t = mossRead(name);
  if (name === 'build.js' && t != null && mossBreak.on) { const ls = t.split('\n'); ls.splice(2, 0, 'const broken = ;'); t = ls.join('\n'); }
  return t;
};
const MOSS_YAML = mossRead('plugin.yaml') || 'id: moss-image\nname: MOSS 生图\nversion: 1.0.0\nkind: image\n';
/** The manifest as parsed now; null when it does not parse. */
const mossManifest = () => { try { return yaml.load(mossText('plugin.yaml') || ''); } catch (_) { return null; } };
/** InstanceView.env (agent.rs): machine.env plus the deployed variant's env, without CG_* and tokens. */
const envOf = (pluginId, variant) => {
  if (pluginId === 'llama-chat') return llamaEnv();
  if (pluginId !== 'moss-image') return {};
  const m = mossManifest() || {};
  const v = (m.variants || []).find((x) => x.id === variant);
  const env = { ...((m.machine && m.machine.env) || {}), ...((v && v.env) || {}) };
  Object.keys(env).forEach((k) => { if (/^CG_/.test(k) || k === 'HF_TOKEN' || k === 'CIVITAI_TOKEN') delete env[k]; else env[k] = String(env[k] == null ? '' : env[k]); });
  return env;
};
// ---------- stage 3 (docs/chat-speech.md §1.2, §5.1): llama-chat's plugin.yaml and build.js from the repository, read on every request ----------
// When the repository's file is missing or does not parse, the built-in copy below is used (LLAMA_STATE.source says which).
// The built-in copy is §1.2's YAML with one fix: `pattern_message: …和 . _ - : /，…` has ": " inside a plain scalar, which is not valid YAML.
const LLAMA_DIR = path.join(REPO, 'plugins', 'llama-chat');
const LLAMA_FALLBACK_YAML = "# 对话模型（内置插件）\n# 在机器上用 llama.cpp 的 llama-server 运行一个 GGUF 格式的语言模型。\n# 「创作」里的「对话」页和面板的 OpenAI 兼容接口（/v1/chat/completions）都用它。\n# 先在「插件」页的设置里填「模型链接」，再部署。page 以外的部分改了要重新部署，page 和 build.js 改了刷新页面就用上。\n\nid: llama-chat\nname: 对话模型\nversion: 1.0.0\nkind: chat\ndescription: |\n  用 llama.cpp（llama-server）运行 GGUF 语言模型：流式回答、看图（要配 mmproj 文件）、显示思考过程。\n  每种显卡第一次部署时在机器上编译 llama.cpp，编好的程序留在面板上，以后同样显卡的机器直接用。\nauthor: \"\"\n\ngpu: required\nvram_gb: 8               # 只用于部署时的显存提醒：按 8B 模型 Q4 量化加上下文估计。换了更大的模型请改这里\ntokens: [huggingface]    # HuggingFace 上要登录才能下载的模型，用「插件」页设置的令牌\n\nsettings:\n  - id: model_url\n    type: text\n    label: 模型链接\n    help: GGUF 文件的链接：HuggingFace 的 …/resolve/main/xxx.gguf（…/blob/main/… 也行）或其他 https 链接。分成几个文件的（-00001-of-00003.gguf）填第一个\n    required: true                                   # 没填不能部署\n    pattern: '^https://\\S+\\.gguf(\\?\\S*)?$'\n    pattern_message: 要填 https 开头、.gguf 结尾的链接\n  - id: mmproj_url\n    type: text\n    label: 看图用的 mmproj 文件链接\n    help: 能看图的模型要配一个 mmproj-xxx.gguf（和模型放在同一个仓库里）；不看图就空着\n    pattern: '^https://\\S+\\.gguf(\\?\\S*)?$'\n    pattern_message: 要填 https 开头、.gguf 结尾的链接\n  - id: model_name\n    type: text\n    label: 模型名\n    help: 对话页和 OpenAI 接口里显示的名字（接口里的 model），例如 qwen3-8b；空着就用模型文件名\n    pattern: '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$'\n    pattern_message: '只能用字母、数字和 . _ - : /，最多 64 个字符'   # 值里有「: 」，必须加引号\n  - id: context\n    type: number\n    label: 上下文长度\n    help: 0 = 按显存自动定（llama.cpp 的 --fit）；填了就固定，例如 32768\n    default: 0\n    min: 0\n    max: 1048576\n    step: 1\n  - id: parallel\n    type: number\n    label: 同时回答几个请求\n    help: 0 = 自动；对话页和接口同时用的请求多时可以调大，每个请求分到的上下文会变少\n    default: 0\n    min: 0\n    max: 16\n    step: 1\n  - id: extra_args\n    type: text\n    label: llama-server 额外参数\n    help: 例如 -ctk q8_0 -ctv q8_0（省显存）或 --chat-template-file x.jinja；按空格分开\n    default: \"\"\n\nmachine:\n  setup: python3 setup.py            # 准备 llama-server（编译或用面板上编好的）并下载模型\n  start: python3 start.py            # 启动 llama-server，只监听 127.0.0.1:$CG_PORT\n  health: /health                    # 模型加载完以前返回 503，好了返回 200\n  ready_timeout: 1800\n  restart: true\n  stop_timeout: 20\n  env:\n    LLAMA_CPP_TAG: b13171            # 固定的 llama.cpp 版本。换成新的 bNNNN 后重新部署（每种显卡要重新编译一次）\n    LLAMA_CPP_REPO: https://github.com/ggml-org/llama.cpp\n\nsyncs:\n  - name: bin                        # 编好的 llama-server：按版本和显卡一个文件，面板留一份，同样显卡的机器直接用\n    path: bin-cache\n    mode: shared\n    restore: setup\n    max_file_mb: 1024\n    exclude: [\"*.tmp\"]\n\napi:                                 # 服务讲 OpenAI 的对话接口：「对话」页和面板的 /v1 接口都通过它回答\n  kind: openai-chat\n  path: /v1\n  caps: llamacpp                     # 从 llama-server 的 /props 读上下文长度、能不能看图、怎么开关思考\n  model_setting: model_name          # 接口里的 model 名来自这个设置\n  image_max_px: 1536                 # 发给模型的图片最长边（像素）\n\npage:\n  runner: openai-chat\n  layout: chat\n  title: 对话\n  build: build.js                    # 把「参数」变成请求字段；没有它时参数按 id 原样发\n  deploy_hint: 每种显卡第一次部署要在机器上编译 llama.cpp，大约 10～30 分钟；以后加上下载模型一般一两分钟\n  chat:\n    placeholder: 输入消息：Enter 发送，Shift+Enter 换行\n    max_images: 8\n  inputs:\n    - id: custom\n      type: toggle\n      label: 自己设定采样参数（不勾时用模型和 llama.cpp 的默认值）\n    - {id: temperature, type: number, label: 温度, when: {custom: true}, min: 0, max: 2, step: 0.05, default: 0.7,\n       display: slider, digits: 2, ends: [稳定, 多变]}\n    - {id: top_p, type: number, label: Top-p, when: {custom: true}, min: 0, max: 1, step: 0.01, default: 0.95, group: samp}\n    - {id: top_k, type: number, label: Top-k, when: {custom: true}, min: 0, max: 200, step: 1, default: 40, group: samp}\n    - {id: min_p, type: number, label: Min-p, when: {custom: true}, min: 0, max: 1, step: 0.01, default: 0.05, group: samp}\n    - {id: repeat_penalty, type: number, label: 重复惩罚, when: {custom: true}, min: 0.5, max: 2, step: 0.01, default: 1, group: samp}\n    - {id: presence_penalty, type: number, label: 话题新鲜度, when: {custom: true}, min: -2, max: 2, step: 0.1, default: 0, group: samp}\n    - {id: max_tokens, type: number, label: 最多生成多少 token, when: {custom: true}, min: 0, max: 262144, step: 1, default: 0,\n       help: 0 = 不限：到模型自己停下或上下文用完}\n  groups:\n    samp: {columns: 2}\n  reset:\n    label: 恢复默认参数\n  actions:\n    - {do: send, label: 拿去对话}     # 素材库里的图片：放进对话的输入框\n";
const LLAMA_FALLBACK_BUILD = "// 对话模型：把「参数」里的值变成发给 llama-server 的请求字段（/v1/chat/completions）。\n// 在面板的隔离环境里运行：不能联网，拿不到页面和登录状态。\nfunction build(form, ctx) {\n  const v = form.values;\n  if (!v.custom) return { options: {} };           // 不自己设定：用模型和 llama-server 的默认值\n  const o = {\n    temperature: v.temperature, top_p: v.top_p, top_k: v.top_k, min_p: v.min_p,\n    repeat_penalty: v.repeat_penalty, presence_penalty: v.presence_penalty,\n  };\n  if (v.max_tokens > 0) o.max_tokens = v.max_tokens;\n  return { options: o };\n}\n";
const LLAMA_STATE = { source: 'repo', error: null };
const llamaRead = (name) => { try { return fs.readFileSync(path.join(LLAMA_DIR, name), 'utf8'); } catch (_) { return null; } };
const llamaText = (name) => {
  if (name === 'plugin.yaml') {
    const t = llamaRead('plugin.yaml');
    if (t != null) {
      try { yaml.load(t); LLAMA_STATE.source = 'repo'; LLAMA_STATE.error = null; return t; } catch (e) { LLAMA_STATE.source = 'builtin copy'; LLAMA_STATE.error = `${e.reason || e.message} (line ${e.mark ? e.mark.line + 1 : '?'})`; }
    } else { LLAMA_STATE.source = 'builtin copy'; LLAMA_STATE.error = 'no plugins/llama-chat/plugin.yaml'; }
    return LLAMA_FALLBACK_YAML;
  }
  if (name === 'build.js') return llamaRead('build.js') || LLAMA_FALLBACK_BUILD;
  return null;
};
const llamaManifest = () => { try { return yaml.load(llamaText('plugin.yaml')); } catch (_) { return null; } };
const llamaEnv = () => {
  const m = llamaManifest() || {};
  const env = { ...((m.machine && m.machine.env) || {}) };
  Object.keys(env).forEach((k) => { env[k] = String(env[k] == null ? '' : env[k]); });
  return env;
};
/** plugin.yaml `settings` entries as GET /api/plugins gives them (settings_schema). */
const llamaSettingsSchema = () => ((llamaManifest() || {}).settings || []).map((s) => {
  const o = { id: s.id, type: s.type, label: s.label || s.id, help: s.help || '', required: !!s.required, applies: s.applies || 'deploy', default: s.default === undefined ? null : s.default };
  ['min', 'max', 'step', 'pattern', 'pattern_message', 'options'].forEach((k) => { if (s[k] !== undefined) o[k] = s[k]; });
  return o;
});
/** `api` with its defaults filled (src/plugins.rs Api). */
const apiShape = (a) => (a ? { kind: a.kind, path: a.path || '/v1', caps: a.caps || 'none', model_setting: a.model_setting || null, expose: a.expose !== false, vision: !!a.vision, image_max_px: a.image_max_px || 1536 } : null);
/** Fills the plugin JSON of llama-chat from its manifest (called by pluginView). */
function llamaView(p, out) {
  const yamlText = llamaText('plugin.yaml');
  const mf = llamaManifest();
  if (!mf) return;
  ['name', 'version', 'kind', 'description', 'author', 'gpu', 'vram_gb', 'tokens'].forEach((k) => { if (mf[k] !== undefined) out[k] = mf[k]; });
  out.author = mf.author || '';
  out.builtin = { version: mf.version };
  out.api = apiShape(mf.api);
  out.placeholder = mf.placeholder || null;
  out.settings_schema = llamaSettingsSchema();
  out.page = mf.page ? pageShape(mf.page) : null;
  out.package = `sig-llama-${require('crypto').createHash('sha1').update(yamlText + '\u0000' + llamaText('build.js')).digest('hex').slice(0, 12)}`;
}
const VOICE_YAML = [
  '# 语音实验：把文字读出来（占位插件）',
  'id: voice-lab',
  'name: 语音实验',
  'version: 0.2.0',
  'kind: speech',
  'description: 把文字读出来（试验用的占位插件）。',
  'author: demo',
  'gpu: optional',
  'variants:',
  '  - id: small',
  '    name: 小模型',
  '    vram_gb: 6',
  '    when: { max_vram_gb: 16 }',
  '  - id: large',
  '    name: 大模型',
  '    vram_gb: 18',
  'settings:',
  '  - id: model_url',
  '    type: text',
  '    label: 模型链接',
  '    required: true',
  'machine:',
  '  start: python3 serve.py',
  '',
].join('\n');
const BUILD_JS = "// turns the form into the service's request\nfunction build(form) {\n  return { text: form.text, voice: form.voice };\n}\n";

const pluginList = [
  {
    id: 'moss-image', name: 'MOSS 生图', version: '1.0.0', kind: 'image',
    description: '用 ComfyUI 运行 MOSS-Image 生图。安装 ComfyUI、MOSS-Image 模型和记下的自定义节点；\n工作流和设置在所有机器间共用，上传的图片和生成的图片进「素材库」。\n',
    author: '', enabled: true, builtin: { version: '1.0.1' }, gpu: 'required', vram_gb: 0,
    variants: [{ id: 'standard', name: '标准', vram_gb: 14, when: { gpu: 'T4' } }, { id: 'quality', name: '高画质', vram_gb: 20, when: null }],
    settings_schema: [{ id: 'extra_models', type: 'models', label: '额外模型', help: '从 Civitai 或 HuggingFace 粘贴链接添加，部署了这个插件的机器会自动下载', required: false, applies: 'live', folders: MOSS_FOLDERS.map((id) => ({ id, path: `\${COMFY_DIR}/models/${id}` })), default_folder: 'loras' }],
    settings: { extra_models: [MOE] },
    tokens: ['huggingface', 'civitai'],
    web_ui: { title: 'ComfyUI', path: '/', mirror: true, mirror_skip: ['/api/', '/internal/'] },
    page: null, api: {}, package: 'sig-moss-1', problems: [],
    // plugin.yaml and build.js: from the repository (mossText), unless saved in the editor
    files: { 'plugin.yaml': MOSS_YAML, 'build.js': '', 'README.md': '# MOSS 生图\n\n内置插件。\n', 'setup.py': 'import cg\ncg.step("安装 ComfyUI")\n', 'start.sh': '#!/bin/bash\nexec python main.py --port "$CG_PORT"\n', 'assets/icon.png': null },
  },
  {
    id: 'voice-lab', name: '语音实验', version: '0.2.0', kind: 'speech',
    description: '把文字读出来（试验用的占位插件）。', author: 'demo', enabled: true, builtin: null, gpu: 'optional', vram_gb: 0,
    variants: [{ id: 'small', name: '小模型', vram_gb: 6, when: { max_vram_gb: 16 } }, { id: 'large', name: '大模型', vram_gb: 18, when: null }],
    settings_schema: [
      { id: 'model_url', type: 'text', label: '模型链接', help: 'HuggingFace 上的模型文件链接', required: true, applies: 'deploy', default: null },
      { id: 'prompt', type: 'textarea', label: '提示模板', help: '{text} 换成要读的文字', required: false, applies: 'deploy', default: '请用自然的语气读：\n{text}' },
      { id: 'speed', type: 'number', label: '语速', help: '1 是正常速度', required: false, applies: 'live', default: 1, min: 0.5, max: 2, step: 0.1 },
      { id: 'fp16', type: 'bool', label: '半精度', help: '显存小的机器开着', required: false, applies: 'deploy', default: true },
      { id: 'voice', type: 'select', label: '音色', help: '', required: false, applies: 'live', default: 'alloy', options: [{ value: 'alloy', label: '清亮' }, { value: 'echo', label: '低沉' }, { value: 'nova', label: '温柔' }] },
      { id: 'api_key', type: 'secret', label: 'API 密钥', help: '留空不修改', required: false, applies: 'deploy' },
      { id: 'voices', type: 'models', label: '参考音色', help: '每台机器都会下载', required: false, applies: 'live', folders: [{ id: 'voices', path: '${CG_WORK}/voices' }, { id: 'checkpoints', path: '${CG_WORK}/ckpt' }], default_folder: 'voices' },
    ],
    settings: { model_url: null, prompt: '请用自然的语气读：\n{text}', speed: 1, fp16: true, voice: 'alloy', api_key: { set: true }, voices: [] },
    tokens: ['huggingface'], web_ui: null, page: null, api: null, package: 'sig-voice-1', problems: [],
    files: { 'plugin.yaml': VOICE_YAML, 'build.js': BUILD_JS, 'serve.py': 'print("serving")\n' },
  },
  {
    id: 'broken-demo', name: 'broken-demo', version: '', kind: 'other', description: '', author: '', enabled: false, builtin: null,
    gpu: 'none', vram_gb: 0, variants: [], settings_schema: [], settings: {}, tokens: [], web_ui: null, page: null, api: null, package: 'sig-broken',
    problems: [{ file: 'plugin.yaml', line: 3, column: 7, path: 'kind', message: '「kind」只能是 image、chat、speech、other 之一，不能是「picture」' }],
    files: { 'plugin.yaml': 'id: broken-demo\nname: 坏掉的插件\nkind: picture\nversion: 0.1.0\n' },
  },
];
// MOCK_EXTRA=1 (docs/page-generator.md §10.1): hello-comfy, a small second ComfyUI plugin with a page of one mode, and
// broken-build, whose build.js does not parse (line 2); both run on the first machine. Files in shots/extra/<id>/.
if (process.env.MOCK_EXTRA) {
  const ex = (id, name) => fs.readFileSync(path.join(__dirname, 'extra', id, name), 'utf8');
  [['hello-comfy', '你好 ComfyUI', 'sig-hello-comfy'], ['broken-build', '坏脚本', 'sig-broken-build']].forEach(([id, name, sig]) => {
    pluginList.push({
      id, name, version: '0.1.0', kind: 'image', description: '', author: 'demo', enabled: true, builtin: null, gpu: 'optional', vram_gb: 0,
      variants: [], settings_schema: [], settings: {}, tokens: [], web_ui: { title: 'ComfyUI', path: '/', mirror: false, mirror_skip: ['/api/'] }, page: null, api: null,
      package: sig, problems: [], files: { 'plugin.yaml': ex(id, 'plugin.yaml'), 'build.js': ex(id, 'build.js') },
    });
  });
}
// stage 3: the chat plugin (docs/chat-speech.md §1.2); its manifest, settings schema, api and page come from llamaView()
if (process.env.MOCK_CHAT) pluginList.push({
  id: 'llama-chat', name: '对话模型', version: '1.0.0', kind: 'chat', description: '', author: '', enabled: true, builtin: { version: '1.0.0' }, gpu: 'required', vram_gb: 8,
  variants: [], get settings_schema() { return llamaSettingsSchema(); },
  settings: { model_url: 'https://huggingface.co/Qwen/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf', mmproj_url: 'https://huggingface.co/Qwen/Qwen3-8B-GGUF/resolve/main/mmproj-F16.gguf', model_name: 'qwen3-8b', context: 0, parallel: 0, extra_args: '' },
  tokens: ['huggingface'], web_ui: null, page: null, api: null, placeholder: null, package: 'sig-llama', problems: [],
  files: { 'plugin.yaml': '', 'build.js': '' },
});
let dismissed = [{ id: 'llama-chat', name: '对话（llama.cpp）', version: '0.1.0' }];
if (SHOW.on) dismissed = [];
let tokens = { huggingface: 'hf_x', civitai: '' };
const tokensView = () => ({ huggingface: !!tokens.huggingface, civitai: !!tokens.civitai });
const pluginView = (p) => {
  const { files, ...v } = p;
  const out = JSON.parse(JSON.stringify(v));
  if (p.id === 'moss-image') {
    const yamlText = mossText('plugin.yaml') || '';
    const buildText = mossText('build.js') || '';
    out.package = `sig-moss-${require('crypto').createHash('sha1').update(yamlText + '\u0000' + buildText).digest('hex').slice(0, 12)}`;
    if (mossLegacy.on) {
      // the panel refuses `legacy` now (src/page.rs): the page reads, the plugin lists the problem
      out.page = pageShape({ legacy: 'moss-gen' });
      out.problems = [{ file: 'plugin.yaml', line: 14, column: 3, path: 'page.legacy', message: '旧版页面（legacy）已不再支持：请在「插件」页更新到内置版本，或改成新的 page 描述' }];
      out.version = '1.0.0';
      out.builtin = { version: '1.1.0' };
    } else {
      let m = null;
      try { m = yaml.load(yamlText); } catch (e) {
        out.problems = [{ file: 'plugin.yaml', line: (e.mark && e.mark.line + 1) || 1, column: (e.mark && e.mark.column + 1) || 1, path: '', message: `YAML 写得不对：${e.reason || e.message}` }];
      }
      out.page = m && m.page ? pageShape(m.page) : null;
    }
  } else if (p.files['plugin.yaml'] && /^page:/m.test(p.files['plugin.yaml'])) {
    try { out.page = pageShape(yaml.load(p.files['plugin.yaml']).page); } catch (_) { out.page = null; }
  }
  if (p.id === 'llama-chat') llamaView(p, out);
  if (p.id === 'tts') ttsView(p, out); // stage 4
  if (out.placeholder === undefined) out.placeholder = null;
  return out;
};
const pluginFile = (pl, fp) => (pl.id === 'llama-chat' ? llamaText(fp) : pl.id === 'tts' ? ttsText(fp) : pl.id === 'moss-image' && (fp === 'plugin.yaml' || fp === 'build.js') ? mossText(fp) : pl.files[fp]);
const pluginsView = () => ({ agent_version: AGENT_VERSION, plugins: pluginList.map(pluginView), dismissed, tokens: tokensView() });
const findPlugin = (id) => pluginList.find((p) => p.id === id);

const VRAM_TABLE = [['T4', 15], ['L4', 22.5], ['V100', 16], ['A100', 40], ['H100', 80]];
const vramOf = (label) => { const t = VRAM_TABLE.find(([m]) => label.includes(m)); return t ? [t[1], 'table'] : [null, null]; };
const autoVariant = (p, label, vram) => {
  const ok = (w) => !w || ((!w.gpu || new RegExp(w.gpu).test(label)) && (w.min_vram_gb == null || (vram != null && vram >= w.min_vram_gb)) && (w.max_vram_gb == null || (vram != null && vram <= w.max_vram_gb)));
  const v = p.variants.find((x) => ok(x.when)) || p.variants[0];
  return v ? v.id : null;
};

// machine "account/session" -> agent view; -> instances
const agents = {
  'default/grab-1765341021': { connected: true, installing: false, version: AGENT_VERSION, outdated: false },
  'awork1234/grab-1765362222': { connected: true, installing: false, version: '0011aabbccdd', outdated: true },
};
const inst = (account, session, pluginId, x) => {
  const p = findPlugin(pluginId);
  const v = p.variants.find((y) => y.id === x.variant);
  return {
    plugin: pluginId, name: p.name, variant: x.variant || '', variant_name: v ? v.name : '', vram_gb: v ? v.vram_gb : p.vram_gb,
    phase: 'deploying', step: '等待代理程序', progress: null, error: null, started_at: Date.now(), ready_at: null,
    connected: !!(agents[`${account}/${session}`] || {}).connected, changed: false, settings_changed: false,
    url: p.web_ui ? `/p/${account}/${session}/${pluginId}/` : null, log: [], env: envOf(pluginId, x.variant), ...x,
  };
};
const instances = {
  'default/grab-1765341021': [
    inst('default', 'grab-1765341021', 'moss-image', { variant: 'quality', phase: 'ready', step: '运行中', started_at: now - 10 * min, ready_at: now - 7 * min, changed: true,
      log: [[now - 10 * min, '开始部署「MOSS 生图」（高画质）'], [now - 9.5 * min, '▶ 下载模型（共 20.9 GB）'], [now - 7.4 * min, 'ComfyUI 已启动'], [now - 7 * min, '「MOSS 生图」已就绪']] }),
    inst('default', 'grab-1765341021', 'voice-lab', { variant: 'large', phase: 'failed', step: '部署失败', started_at: now - 6 * min,
      error: 'Traceback (most recent call last):\n  File "serve.py", line 12, in <module>\n    model = load(os.environ["CG_SET_MODEL_URL"])\nRuntimeError: CUDA out of memory. Tried to allocate 2.00 GiB',
      log: [[now - 6 * min, '开始部署「语音实验」（大模型）'], [now - 5.5 * min, '▶ 启动服务'], [now - 5 * min, '服务退出了：RuntimeError: CUDA out of memory']] }),
  ],
};
if (process.env.MOCK_EXTRA) {
  ['hello-comfy', 'broken-build'].forEach((id) => instances['default/grab-1765341021'].push(inst('default', 'grab-1765341021', id, { variant: '', phase: 'ready', step: '运行中', started_at: now - 5 * min, ready_at: now - 4 * min,
    log: [[now - 5 * min, `开始部署「${id}」`], [now - 4 * min, `「${id}」已就绪`]] })));
}
// stage 3: llama-chat is ready on the first machine (the second one has it undeployed); /mock/llm?deploy=account/session adds more
if (process.env.MOCK_CHAT) instances['default/grab-1765341021'].push(inst('default', 'grab-1765341021', 'llama-chat', { variant: '', phase: 'ready', step: '运行中', started_at: now - 20 * min, ready_at: now - 14 * min,
  log: [[now - 20 * min, '开始部署「对话模型」'], [now - 19 * min, '▶ 准备 llama-server（用面板上编好的）'], [now - 15 * min, '▶ 下载模型'], [now - 14 * min, '「对话模型」已就绪']] }));
if (process.env.MOCK_WORK_MACHINE) {
  instances['awork1234/grab-1765362222'] = [inst('awork1234', 'grab-1765362222', 'moss-image', { variant: 'standard', phase: 'deploying', step: '下载模型（共 16.4 GB）', progress: 62.4, started_at: now - 90000,
    log: [[now - 88000, '开始部署「MOSS 生图」（标准）'], [now - 80000, '▶ 安装 ComfyUI 依赖'], [now - 40000, '工作流和设置：共 6 个，新拉取 6 个'], [now - 30000, '▶ 下载模型（共 16.4 GB）']] })];
}
if (SHOW.on) { Object.keys(instances).forEach((k) => { instances[k] = instances[k].filter((i) => i.plugin !== 'voice-lab'); }); SHOW.dropPlugins(pluginList); instances['default/grab-1765341021'].forEach((i) => { i.changed = false; }); findPlugin('moss-image').version = '1.0.1'; Object.assign(agents['awork1234/grab-1765362222'] || {}, { version: AGENT_VERSION, outdated: false }); } // showcase: no test plugin (its deployment is made above, so after it), nothing edited or outdated
const machinesView = () => {
  const out = [];
  accounts.forEach((a) => ((statuses[a.id] || {}).machines || []).forEach((mc) => {
    const key = `${a.id}/${mc.name}`;
    const [vram, src] = vramOf(mc.label);
    const auto = {};
    pluginList.filter((p) => p.enabled && !p.problems.length && p.variants.length).forEach((p) => { auto[p.id] = autoVariant(p, mc.label, vram); });
    out.push({
      account: a.id, session: mc.name, label: mc.label, vram_gb: vram, vram_source: src,
      agent: agents[key] || { connected: false, installing: false, version: null, outdated: false },
      instances: (instances[key] || []).slice().sort((x, y) => (x.plugin < y.plugin ? -1 : 1)), auto_variants: auto,
    });
  }));
  return out;
};
const pushInstance = (account, session, plugin) => {
  const st = (instances[`${account}/${session}`] || []).find((i) => i.plugin === plugin) || null;
  push('instance', { account, session, plugin, state: st });
};
const runningAnywhere = (id) => Object.values(instances).some((list) => list.some((i) => i.plugin === id));
const emptyValue = (s, v) => (s.type === 'secret' ? !(v && v.set) : v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length));

// ---------- library ----------
const { SAMPLES, sampleBytes, sampleSize, sampleType, fromFolder } = require('./samples.js'); // generated pictures, no image files (or MOCK_SAMPLES_DIR's)
const showMap = new Map(); // showcase: library path (and its file name) -> sample name
const sampleOf = (p) => {
  if (SHOW.on) return showMap.get(p) || showMap.get((p || '').split('/').pop()) || SAMPLES[0]; // a picture the mock has not seen shows the first sample
  const q = (p || '').split('/').pop(); let h = 0; for (const ch of q) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return SAMPLES[h % SAMPLES.length];
};
const pixelsOf = (p) => sampleSize(sampleOf(p));
const NODIMS = new Set((process.env.MOCK_NODIMS || 'generated/moss-image/gen/t2i_00010_.png').split(',').filter(Boolean));
const SLOW = Number(process.env.MOCK_SLOW || 0);
const LIB_HITS = []; // every library file/thumb request, for the cache checks
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kindOf = (name) => {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image';
  if (['wav', 'mp3', 'flac', 'ogg', 'm4a', 'opus', 'aac', 'weba'].includes(ext)) return 'audio'; // aac and weba: stage 4 (§8.2)
  if (['mp4', 'webm', 'mov'].includes(ext)) return 'video';
  if (['txt', 'md', 'json'].includes(ext)) return 'text';
  return 'other';
};
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', wav: 'audio/wav', mp3: 'audio/mpeg', json: 'application/json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8' };
function makeWav(seconds, freq) {
  const rate = 8000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 8000), 44 + i * 2);
  return buf;
}
const MP = (mode, prompt, extra) => ({ v: 1, mode, prompt, negative: 'nsfw, worst quality, bad anatomy, watermark, jpeg artifact', steps: 25, cfg: 2.5, seed: 81273648123 + prompt.length, sampler: 'er_sde', scheduler: 'simple', unet: 'moss_image_sft_int8_convrot.safetensors', clip: 'qwen3.5_9b_w4a8_gptq.safetensors', vae: 'flux2-vae_small.safetensors', loras: [], slg: false, slgLayers: '22', slgEnd: 0.5, enhance: true, mp: 1, aspect: '1:1', width: 1024, height: 1024, ...extra });
const bytes = new Map(); // library path -> uploaded bytes
const t0 = Math.floor(now / 1000);
const libItem = (p, mtime, extra = {}) => {
  const section = p.startsWith('uploads/') ? 'uploads' : 'generated';
  const plugin = section === 'generated' ? p.split('/')[1] : null;
  const name = p.split('/').pop();
  const kind = kindOf(name);
  const it = { path: p, section, plugin, kind, name, size: 1315440, mtime, ...extra };
  if (kind === 'image' && !NODIMS.has(p) && !it.width) Object.assign(it, pixelsOf(p));
  return it;
};
const WAV = makeWav(2, 440);
let library = [
  libItem('generated/moss-image/gen/t2i_00012_.png', t0 - 400, { params: MP('t2i', '雨夜的东京街头，穿黄色雨衣的少女回头看，霓虹灯倒映在积水里，电影感', { aspect: '3:4', width: 880, height: 1184, loras: [{ name: 'style21-lokr-f8-step18500-comfy.safetensors', strength: 0.9 }] }) }),
  libItem('generated/voice-lab/tts_0001.wav', t0 - 600, { size: WAV.length }),
  libItem('generated/moss-image/gen/edit_00004_.png', t0 - 800, { params: MP('edit', '把她的外套换成黑色羊毛大衣，其他保持不变', { steps: 30, cfg: 4, sampler: 'euler', scheduler: 'normal', slg: true, slgEnd: 1, enhance: false, editStrength: 1, inputs: ['cg_mq1x2.png'] }) }),
  libItem('generated/moss-image/gen/control_00002_.png', t0 - 1200, { params: MP('control', '赛博朋克风格的夜晚街道，霓虹灯，电影感', { cfg: 3, slg: true, slgLayers: '24', slgEnd: 1, enhance: false, ctlStrength: 1, ctlEnd: 0.6, shift: 5, inputs: ['cg_ref01.png'] }) }),
  libItem('generated/voice-lab/tts_0001.json', t0 - 1300, { size: 312 }),
  libItem('generated/moss-image/gen/img2img_00003_.png', t0 - 1600, { params: MP('img2img', '水彩风格，柔和的晨光', { enhance: false, denoise: 0.55, inputs: ['cg_src9.png'] }) }),
  libItem('generated/moss-image/gen/t2i_00011_.png', t0 - 2000, { params: MP('t2i', 'deepseek-tan, <|artist|>ciloranko<|/artist|>, 樱花树下看书的女孩', { loras: [{ name: 'style21-lokr-f8-step18500-comfy.safetensors', strength: 1 }] }) }),
  libItem('generated/moss-image/gen/t2i_00010_.png', t0 - 2400, { params: MP('t2i', '一只橘猫趴在窗台上晒太阳，胶片摄影', { aspect: '16:9', width: 1360, height: 768 }) }),
  libItem('generated/moss-image/ComfyUI_00001_.png', t0 - 2800),
  libItem('generated/moss-image/gen/t2i_00009_.png', t0 - 3200, { params: MP('t2i', '极简主义海报：一个红色圆形和蓝色三角形，孟菲斯风格', { aspect: '2:3', width: 832, height: 1248 }) }),
  libItem('uploads/cg_mq1x2.png', t0 - 5000),
  libItem('uploads/cg_ref01.png', t0 - 5200),
  libItem('uploads/ref_voice.wav', t0 - 5400, { size: WAV.length }),
  libItem('uploads/notes.txt', t0 - 5600, { size: 23 }),
];
// MOCK_LIBRARY_MANY=n: n more (older) pictures, for 加载更多
for (let i = 0; i < Number(process.env.MOCK_LIBRARY_MANY || 0); i += 1) library.push(libItem(`generated/moss-image/old/pic_${String(i).padStart(4, '0')}.png`, t0 - 10000 - i * 60));
bytes.set('generated/voice-lab/tts_0001.json', Buffer.from(JSON.stringify({ text: '你好', voice: 'alloy' }, null, 2)));
bytes.set('uploads/notes.txt', Buffer.from('参考图：外套换成黑色。\n'));
// showcase: the library is the sample pictures only, newest first (mock/showcase.js)
if (SHOW.on) {
  bytes.delete('generated/voice-lab/tts_0001.json'); bytes.delete('uploads/notes.txt');
  library = SHOW.libraryRows(t0).map((r) => {
    showMap.set(r.path, r.sample); showMap.set(r.path.split('/').pop(), r.sample);
    return libItem(r.path, r.mtime, { size: r.size, width: r.width, height: r.height, params: MP('t2i', r.prompt, { aspect: r.aspect, width: r.width, height: r.height, negative: '', loras: [] }) });
  });
}
// images waiting for the user's verdict (kept in memory; /mock/pending?n= starts over)
let pendingItems = [];
const makePending = (n) => {
  const t1 = Math.floor(Date.now() / 1000);
  const src = [['t2i', '海边灯塔下，穿红色雨衣的小女孩牵着金毛犬散步，夕阳'], ['edit', '把雨衣改成黄色'], ['t2i', '雨夜的东京街头，穿黄色雨衣的少女回头看'], ['img2img', '厚涂油画风格']];
  return src.slice(0, n).map(([mode, prompt], i) => libItem(`generated/moss-image/gen/new/${mode}_20261211-10${10 + i}00-k${i}f_00001_.png`, t1 - (n - i) * 90, { size: 1500000 + i * 1000, params: MP(mode, prompt) }));
};
function sendBytes(req, res, buf, type) {
  const m = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, buf.length - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
    if (start >= buf.length) { res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` }); return res.end(); }
    res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': end - start + 1 });
    return res.end(buf.subarray(start, end + 1));
  }
  res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': buf.length });
  return res.end(buf);
}
const fileBytes = (p) => {
  if (bytes.has(p)) return bytes.get(p);
  if (typeof TTS_WAV !== 'undefined' && TTS_WAV.has(p.split('/').pop())) return TTS_WAV.get(p.split('/').pop()); // stage 4: a kept tts output
  const k = kindOf(p);
  if (k === 'image') return sampleBytes(sampleOf(p));
  if (k === 'audio') return WAV;
  return Buffer.from('mock file\n');
};

const early = `<script>(function(){var q=new URLSearchParams(location.search);var a=q.get('acc');if(a)localStorage.setItem('cg-account',a);
var t=q.get('tab')||'';
if(t.indexOf('gen')===0){
  var now=Date.now();
  var P=function(mode,prompt,x){return Object.assign({v:1,mode:mode,prompt:prompt,negative:'nsfw, worst quality, bad anatomy, watermark, jpeg artifact',steps:25,cfg:2.5,seed:123456789,sampler:'er_sde',scheduler:'simple',unet:'moss_image_sft_int8_convrot.safetensors',clip:'qwen3.5_9b_w4a8_gptq.safetensors',vae:'flux2-vae_small.safetensors',loras:[],slg:false,slgLayers:'22',slgEnd:0.5,enhance:true,mp:1,aspect:'1:1',width:1024,height:1024},x||{});};
  var M='default/grab-1765341021';
  var jobs=[
    {id:'p3',machine:M,number:3,params:P('t2i','雨夜的东京街头，穿黄色雨衣的少女回头看，霓虹灯倒映在积水里'),labels:{},status:'running',images:[],at:now,started:now-21000,stage:'采样',value:14,max:25},
    {id:'p4',machine:M,number:4,params:P('t2i','雨夜的东京街头，穿黄色雨衣的少女回头看，霓虹灯倒映在积水里'),labels:{},status:'queued',images:[],at:now},
    {id:'p2',machine:M,number:2,params:P('t2i','deepseek-tan, 樱花树下看书的女孩，柔和逆光'),labels:{},status:'done',images:[{filename:'t2i_00012_.png',subfolder:'gen',type:'output'}],text:'Anime-style digital illustration of a young woman with long silver hair sitting under a blooming cherry tree, reading a hardcover book. Soft backlight from the late afternoon sun filters through the pink petals, rim-lighting her hair...',at:now-90000,started:now-88000,ended:now-31000},
    {id:'p1',machine:M,number:1,params:P('edit','把外套换成黑色大衣',{inputs:['cg_a.png']}),labels:{},status:'error',images:[],error:'LoraLoaderModelOnly：Value not in list: lora_name',at:now-200000,ended:now-190000}
  ];
  var n=t==='genreview'?1:(t==='genreview3'||t==='genreviewlive')?3:0;
  var x=new XMLHttpRequest();x.open('GET','/mock/pending?n='+n,false);x.send();
  if(t==='genreviewjob')jobs=[{id:'p9',machine:M,number:9,params:P('t2i','海边灯塔下，穿红色雨衣的小女孩牵着金毛犬散步，夕阳'),labels:{},status:'done',images:[{filename:'t2i_20261211-111500-zzz_00001_.png',subfolder:'gen/new',type:'output'}],text:'Cinematic photograph of a little girl in a glossy red raincoat walking a golden retriever along a coastal path at sunset, a white lighthouse glowing behind them...',at:now-140000,started:now-130000,ended:now-3000}];
  if(t==='genwork'||t==='genlb'||t==='genreviewlive'||t==='genreviewjob')sessionStorage.setItem('cg-gen-jobs',JSON.stringify(jobs)); else sessionStorage.removeItem('cg-gen-jobs');
  if(t==='genedit')localStorage.setItem('cg-gen',JSON.stringify({mode:'edit',forms:{edit:{prompt:'把她的外套换成黑色羊毛大衣，其他保持不变'}},inputs:{edit:['cg_mq1x2.png','cg_coat.png']}}));
  else if(t==='genwork')localStorage.setItem('cg-gen',JSON.stringify({mode:'t2i',forms:{t2i:{prompt:'雨夜的东京街头，穿黄色雨衣的少女回头看，霓虹灯倒映在积水里',aspect:'3:4',count:2,loras:[{name:'style21-lokr-f8-step18500-comfy.safetensors',strength:0.9}]}}}));
  else localStorage.removeItem('cg-gen');
}})();</script>`;
const late = `<script>
window.addEventListener('load', () => setTimeout(() => {
  const tab = new URLSearchParams(location.search).get('tab');
  if (!tab) return;
  if (tab === 'login') { showLogin(); return; }
  if (tab === 'l4spec' || tab === 'g4spec') {
    document.querySelector('.tabs button[data-tab="config"]').click();
    setTimeout(() => {
      const sel = document.querySelector('#cand-list tr:first-child td:nth-child(3) select');
      sel.value = tab === 'l4spec' ? 'L4|' : 'G4|'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      setTimeout(() => document.querySelector('#cand-list tr:first-child .info-btn').click(), 200);
    }, 300);
    return;
  }
  if (tab === 'mcp-token') { document.querySelector('.tabs button[data-tab="mcp"]').click(); setTimeout(() => document.querySelector('#btn-mcp-token').click(), 200); return; }
  if (tab === 'add') { document.querySelector('#btn-add-account').click(); return; }
  if (tab.indexOf('gen') === 0) {
    activateTab('create/moss-image');
    // the generated page (static/pagegen.js, components.js): found by data-plugin and data-input
    const pg = '[data-plugin="moss-image"]';
    if (tab === 'genwork') setTimeout(() => { document.querySelector(pg + ' details.gen-adv').open = true; }, 600);
    if (tab === 'gencontrol') setTimeout(() => { document.querySelector(pg + ' .gen-modes button[data-mode="control"]').click(); }, 600);
    if (tab === 'gensubmit') setTimeout(() => {
      const ta = document.querySelector(pg + ' textarea[data-input="prompt"]');
      ta.value = '一只橘猫趴在窗台上晒太阳';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector(pg + ' .gen-submit button').click();
    }, 2500);
    return;
  }
  if (tab === 'machines') { setTimeout(() => document.querySelector('#mon-machines .mon-machine:nth-child(2)').click(), 300); return; }
  if (tab === 'trend') {
    document.querySelector('#btn-mon-trend').click();
    setTimeout(() => {
      document.querySelector('.trend-ranges button[data-range="24h"]').click();
      setTimeout(() => {
        const ch = document.querySelector('.trend-chart');
        const r = ch.getBoundingClientRect();
        ch.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width * 0.93, clientY: r.top + 40, bubbles: true }));
      }, 700);
    }, 500);
    return;
  }
  if (tab === 'delete') { document.querySelector('.tabs button[data-tab="credentials"]').click(); setTimeout(() => document.querySelector('#btn-acc-delete').click(), 200); return; }
  activateTab(tab);
}, 600));
</script>`;

// ---------- a ComfyUI behind /p/<account>/<session>/<plugin>/: queue, history, WebSocket progress ----------
// env: MOCK_COMFY_STEP=ms (per sampler step, default 150), MOCK_COMFY_SYNC=ms (until a finished picture is on the panel, default 1500).
// hooks: /mock/comfy?fail=1|text (the next submitted prompt fails), slow=ms (ms per step from now on), drop=1|clean (close every socket),
// restart=1 (forget queue, history and cache), nopanel=1|0 (pictures never reach the panel), cache=0|1, reset=1, state=1.
const crypto = require('crypto');
const zlib = require('zlib');
const COMFY_PLUGINS = new Set(['moss-image', 'hello-comfy']);
const COMFY_ENV_STEP = Number(process.env.MOCK_COMFY_STEP || 150);
const COMFY_SYNC = Number(process.env.MOCK_COMFY_SYNC || 1500);
const comfyHooks = { step: COMFY_ENV_STEP, nopanel: false, cache: true, fail: null, encoders: 1 };
const comfies = new Map();
const comfyOf = (account, session, plugin) => {
  const key = `${account}/${session}/${plugin}`;
  if (!comfies.has(key)) comfies.set(key, { key, plugin, number: 0, queue: [], running: null, history: new Map(), socks: new Map(), cache: new Map(), counters: new Map(), lastNode: null, dead: false });
  return comfies.get(key);
};
const COMFY_OUTPUTS = new Set(['SaveImage', 'PreviewImage', 'PreviewAny', 'SaveAudio', 'PreviewAudio']);
const COMFY_SAMPLERS = new Set(['KSampler', 'KSamplerAdvanced', 'SamplerCustom', 'SamplerCustomAdvanced']);
const COMFY_CAPTION = 'Anime-style digital illustration of a young woman with long silver hair under a blooming cherry tree, soft backlight from the late afternoon sun, delicate rim lighting, painterly textures, shallow depth of field, a calm and nostalgic mood.';
const idSort = (a, b) => (Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Number(a) - Number(b) : (a < b ? -1 : 1));

// WebSocket (RFC 6455), server side, no extensions
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function wsFrame(op, payload) {
  const n = payload.length;
  let h;
  if (n < 126) h = Buffer.from([0x80 | op, n]);
  else if (n < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(n, 2); } else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, payload]);
}
const wsText = (sock, obj) => { if (!sock.destroyed) sock.write(wsFrame(1, Buffer.from(JSON.stringify(obj)))); };
const wsBinary = (sock, buf) => { if (!sock.destroyed) sock.write(wsFrame(2, buf)); };
function wsReadFrames(sock, onFrame) {
  let buf = Buffer.alloc(0);
  sock.on('data', (c) => {
    buf = Buffer.concat([buf, c]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 15;
      const masked = !!(buf[1] & 128);
      let len = buf[1] & 127;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const mask = masked ? buf.subarray(off, off + 4) : null;
      if (masked) off += 4;
      if (buf.length < off + len) return;
      const data = Buffer.from(buf.subarray(off, off + len));
      if (mask) for (let i = 0; i < data.length; i += 1) data[i] ^= mask[i % 4];
      buf = buf.subarray(off + len);
      onFrame(op, data);
    }
  });
}
function comfyUpgrade(req, sock) {
  req.url = NAMES.inn(req.url);
  const url = new URL(req.url, 'http://x');
  const cm2 = url.pathname.match(/^\/p\/([^/]+)\/([^/]+)\/([^/]+)\/ws$/);
  const key = req.headers['sec-websocket-key'];
  if (!cm2 || !key || !COMFY_PLUGINS.has(decodeURIComponent(cm2[3]))) { sock.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sock.setNoDelay(true);
  const st = comfyOf(decodeURIComponent(cm2[1]), decodeURIComponent(cm2[2]), decodeURIComponent(cm2[3]));
  const sid = url.searchParams.get('clientId') || crypto.randomUUID().replace(/-/g, '');
  st.socks.set(sid, sock);
  COMFY_LOG.push(`ws open ${st.key} ${sid}`);
  wsText(sock, { type: 'status', data: { status: comfyQueueInfo(st), sid } });
  // like ComfyUI: a client that comes back while its prompt runs is told the node in work (no prompt id)
  if (st.running && st.running.client === sid && st.lastNode != null) wsText(sock, { type: 'executing', data: { node: st.lastNode } });
  wsReadFrames(sock, (op, data) => {
    if (op === 8) { try { sock.write(wsFrame(8, data.subarray(0, 2))); } catch (_) { /* gone */ } sock.end(); } else if (op === 9) sock.write(wsFrame(10, data));
  });
  const gone = () => { if (st.socks.get(sid) === sock) st.socks.delete(sid); };
  sock.on('close', gone);
  sock.on('error', gone);
}
const COMFY_LOG = [];
/** src/web.rs BUILDBOX_CSP, the same string (spike/REPORT.md). */
const BUILDBOX_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; child-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
const BOX_HITS = []; // requests of /buildbox.html
const FILE_GETS = []; // plugin files read through /api/plugins/<id>/file
const INPUT_FILES = new Map(); // ComfyUI input files uploaded through /api/upload/image: name -> bytes
const comfyQueueInfo = (st) => ({ exec_info: { queue_remaining: st.queue.length + (st.running ? 1 : 0) } });
const comfyBroadcast = (st, type, data) => st.socks.forEach((s) => wsText(s, { type, data }));
const comfyToClient = (st, client, type, data) => { const s = st.socks.get(client); if (s) wsText(s, { type, data }); };
const comfyStatusAll = (st) => comfyBroadcast(st, 'status', { status: comfyQueueInfo(st) });

// a small PNG made here: blocks of noise that settle into a gradient as the sampling goes on
const CRC_T = (() => { const t = []; for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t.push(c >>> 0); } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i += 1) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const pngChunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
function previewPng(seed, f) {
  const w = 96;
  const h = 96;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x += 1) {
      const bx = Math.floor(x / 8);
      const by = Math.floor(y / 8);
      const r = ((bx * 73856093) ^ (by * 19349663) ^ (seed * 83492791)) >>> 0;
      const noise = [(r & 255), ((r >> 8) & 255), ((r >> 16) & 255)];
      const grad = [60 + (x * 150) / w, 90 + (y * 120) / h, 200 - (x * 100) / w];
      const o = y * (w * 3 + 1) + 1 + x * 3;
      for (let k = 0; k < 3; k += 1) raw[o + k] = Math.round(noise[k] * (1 - f) + grad[k] * f);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

const COMFY_DEAD = new Error('dead');
const COMFY_INTR = new Error('interrupted');
async function comfyTick(st, job, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (job.dead || st.dead) throw COMFY_DEAD;
    if (job.interrupt) throw COMFY_INTR;
    const left = end - Date.now();
    if (left <= 0) return;
    await sleep(Math.min(left, 25));
  }
}
const comfyLinks = (node) => Object.values(node.inputs || {}).filter((v) => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string').map((v) => v[0]);
function comfySig(g, id, memo) {
  if (memo.has(id)) return memo.get(id);
  const n = g[id];
  const plain = {};
  Object.entries(n.inputs || {}).forEach(([k, v]) => { plain[k] = Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && g[v[0]] ? ['@', comfySig(g, v[0], memo), v[1]] : v; });
  const s = crypto.createHash('sha1').update(JSON.stringify([n.class_type, plain])).digest('hex');
  memo.set(id, s);
  return s;
}
function comfyStepsOf(g, id) {
  const n = g[id];
  const direct = Number((n.inputs || {}).steps);
  if (Number.isFinite(direct) && direct > 0) return direct;
  for (const l of comfyLinks(n)) { const s = Number((g[l] && g[l].inputs || {}).steps); if (Number.isFinite(s) && s > 0 && g[l].class_type === 'BasicScheduler') return s; }
  return 20;
}

async function comfyRun(st, job) {
  const g = job.prompt;
  const ids = Object.keys(g).sort(idSort);
  const memo = new Map();
  const sigs = {};
  ids.forEach((id) => { sigs[id] = comfySig(g, id, memo); });
  const isCached = (id) => comfyHooks.cache && st.cache.has(sigs[id]);
  const cachedIds = ids.filter(isCached);
  const need = new Set();
  const want = (id) => { if (need.has(id) || isCached(id)) return; need.add(id); comfyLinks(g[id]).forEach((l) => { if (g[l]) want(l); }); };
  ids.filter((id) => COMFY_OUTPUTS.has(g[id].class_type)).forEach(want);
  const wantPreview = (job.extra || {}).preview_method !== 'none';
  const meta = ((job.extra || {}).extra_pnginfo || {}).colab_grabber;
  const messages = [];
  const note = (type, data) => messages.push([type, data]);
  const outputs = {};
  const executed = [];
  const pid = job.id;
  const stamp = () => Date.now();
  st.running = job;
  st.lastNode = null;
  comfyStatusAll(st);
  comfyBroadcast(st, 'execution_start', { prompt_id: pid, timestamp: stamp() });
  note('execution_start', { prompt_id: pid, timestamp: stamp() });
  const cachedMsg = { nodes: cachedIds, prompt_id: pid, timestamp: stamp() };
  comfyBroadcast(st, 'execution_cached', cachedMsg);
  note('execution_cached', cachedMsg);
  const send = (type, data) => comfyToClient(st, job.client, type, data);
  const asFile = (im) => ({ filename: im.filename, subfolder: im.subfolder, type: im.type });
  try {
    // cached nodes with a result of their own show it again, like ComfyUI does
    if (comfyHooks.cache) {
      cachedIds.forEach((id) => {
        const ui = st.cache.get(sigs[id]);
        if (ui && Object.keys(ui).length && COMFY_OUTPUTS.has(g[id].class_type)) { outputs[id] = ui; send('executed', { node: id, display_node: id, output: ui, prompt_id: pid }); }
      });
    }
    for (const id of ids) {
      if (!need.has(id)) continue;
      const node = g[id];
      const cls = node.class_type;
      st.lastNode = id;
      send('executing', { node: id, display_node: id, prompt_id: pid });
      await comfyTick(st, job, cls === 'TextGenerateV2' ? comfyHooks.step * 4 : 40);
      if (COMFY_SAMPLERS.has(cls)) {
        const steps = comfyStepsOf(g, id);
        for (let i = 1; i <= steps; i += 1) {
          await comfyTick(st, job, comfyHooks.step);
          if (job.failMsg && i === Math.min(2, steps)) {
            const e = new Error(job.failMsg);
            e.node = id; e.cls = cls;
            throw e;
          }
          send('progress', { value: i, max: steps, prompt_id: pid, node: id });
          send('progress_state', { prompt_id: pid, nodes: { [id]: { value: i, max: steps, state: i < steps ? 'running' : 'finished', node_id: id, prompt_id: pid, display_node_id: id, parent_node_id: null, real_node_id: id } } });
          if (wantPreview && (i % 3 === 0 || i === 1)) {
            const sock = st.socks.get(job.client);
            if (sock) { const head = Buffer.alloc(8); head.writeUInt32BE(1, 0); head.writeUInt32BE(2, 4); wsBinary(sock, Buffer.concat([head, previewPng(job.number, i / steps)])); }
          }
        }
      }
      let ui = null;
      if (cls === 'SaveImage' || cls === 'PreviewImage') {
        const prefix = cls === 'SaveImage' ? String((node.inputs || {}).filename_prefix || 'ComfyUI') : `ComfyUI_temp_${rid().slice(0, 5)}`;
        const slash = prefix.lastIndexOf('/');
        const subfolder = slash >= 0 ? prefix.slice(0, slash) : '';
        const base = slash >= 0 ? prefix.slice(slash + 1) : prefix;
        const ck = `${subfolder}/${base}`;
        const num = (st.counters.get(ck) || 0) + 1;
        st.counters.set(ck, num);
        const im = { filename: `${base}_${String(num).padStart(5, '0')}_.png`, subfolder, type: cls === 'SaveImage' ? 'output' : 'temp' };
        ui = { images: [im] };
        job.files = (job.files || []).concat(im.type === 'output' ? [asFile(im)] : []);
      } else if (cls === 'PreviewAny') {
        ui = { text: [COMFY_CAPTION] };
      }
      executed.push(id);
      if (ui) { outputs[id] = ui; send('executed', { node: id, display_node: id, output: ui, prompt_id: pid }); }
      if (comfyHooks.cache) st.cache.set(sigs[id], ui || {});
    }
    st.lastNode = null;
    send('executing', { node: null, prompt_id: pid });
    comfyBroadcast(st, 'execution_success', { prompt_id: pid, timestamp: stamp() });
    note('execution_success', { prompt_id: pid, timestamp: stamp() });
    comfyFinish(st, job, outputs, messages, 'success', true);
    (job.files || []).forEach((im) => comfyDeliver(st, im, meta));
  } catch (e) {
    if (e === COMFY_DEAD) return;
    if (e === COMFY_INTR) {
      const d = { prompt_id: pid, node_id: st.lastNode, node_type: st.lastNode && g[st.lastNode] ? g[st.lastNode].class_type : '', executed, timestamp: stamp() };
      comfyBroadcast(st, 'execution_interrupted', d);
      note('execution_interrupted', d);
      comfyFinish(st, job, outputs, messages, 'error', false);
    } else {
      const d = { prompt_id: pid, node_id: e.node || st.lastNode, node_type: e.cls || '', executed, exception_message: e.message, exception_type: 'RuntimeError', traceback: ['Traceback (most recent call last):', `RuntimeError: ${e.message}`], current_inputs: {}, current_outputs: [], timestamp: stamp() };
      send('execution_error', d);
      note('execution_error', d);
      comfyFinish(st, job, outputs, messages, 'error', false);
    }
  }
}
function comfyFinish(st, job, outputs, messages, statusStr, completed) {
  st.history.set(job.id, { prompt: [job.number, job.id, job.prompt, job.extra || {}, []], outputs, status: { status_str: statusStr, completed, messages }, meta: {} });
  st.running = null;
  st.lastNode = null;
  comfyStatusAll(st);
  setTimeout(() => comfyPump(st), 20);
}
function comfyPump(st) {
  if (st.dead || st.running || !st.queue.length) return;
  const job = st.queue.shift();
  comfyRun(st, job).catch((e) => { console.log('COMFY RUN ' + (e && e.stack)); });
}
// the agent's sync puts a finished picture on the panel a moment after it is saved
function comfyDeliver(st, im, meta) {
  if (comfyHooks.nopanel || im.type !== 'output') return;
  setTimeout(() => {
    if (st.dead) return;
    const rel = im.subfolder ? `${im.subfolder}/${im.filename}` : im.filename;
    const it = libItem(`generated/${st.plugin}/${rel}`, Math.floor(Date.now() / 1000), { size: 1500000, ...(meta ? { params: meta } : {}) });
    if (im.subfolder === 'gen/new') pendingItems.push(it); else library.push(it);
    push('library', { section: 'generated', plugin: st.plugin });
  }, COMFY_SYNC);
}
function comfyQueueItem(j) { return [j.number, j.id, j.prompt, j.extra || {}, []]; }
async function comfyHttp(req, res, st, api, m, url) {
  if (api === '/queue' && m === 'GET') return send(res, 200, { queue_running: st.running ? [comfyQueueItem(st.running)] : [], queue_pending: st.queue.map(comfyQueueItem) });
  if (api === '/queue' && m === 'POST') {
    const b = await readBody(req);
    if (b.clear) st.queue = [];
    if (Array.isArray(b.delete)) st.queue = st.queue.filter((j) => !b.delete.includes(j.id));
    comfyStatusAll(st);
    res.writeHead(200); return res.end();
  }
  if (api === '/interrupt' && m === 'POST') {
    const b = await readBody(req).catch(() => ({}));
    if (st.running && (!b.prompt_id || b.prompt_id === st.running.id)) st.running.interrupt = true;
    res.writeHead(200); return res.end();
  }
  if (api === '/history' && m === 'GET') {
    const all = Array.from(st.history.entries());
    const max = Number(url.searchParams.get('max_items') || 0);
    const pick = max ? all.slice(-max) : all;
    return send(res, 200, Object.fromEntries(pick));
  }
  if (api === '/history' && m === 'POST') {
    const b = await readBody(req);
    if (b.clear) st.history.clear();
    (b.delete || []).forEach((id) => st.history.delete(id));
    res.writeHead(200); return res.end();
  }
  const hm = api.match(/^\/history\/([^/]+)$/);
  if (hm && m === 'GET') { const id = decodeURIComponent(hm[1]); return send(res, 200, st.history.has(id) ? { [id]: st.history.get(id) } : {}); }
  if (api === '/prompt' && m === 'POST') {
    const b = await readBody(req);
    console.log('PROMPT ' + JSON.stringify(b).slice(0, 4000));
    if (!b.prompt || typeof b.prompt !== 'object') return send(res, 400, { error: { type: 'no_prompt', message: 'No prompt provided', details: '', extra_info: {} }, node_errors: {} });
    const job = { id: b.prompt_id || crypto.randomUUID(), number: st.number, prompt: b.prompt, extra: b.extra_data || {}, client: (b.client_id || '') };
    st.number += 1;
    if (comfyHooks.fail) { job.failMsg = comfyHooks.fail; comfyHooks.fail = null; }
    st.queue.push(job);
    comfyPump(st); // with nothing in front, execution_start is on its way before the answer
    comfyStatusAll(st);
    return send(res, 200, { prompt_id: job.id, number: job.number, node_errors: {} });
  }
  return null;
}
function comfyHook(q) {
  if (q('reset')) { comfyHooks.step = COMFY_ENV_STEP; comfyHooks.nopanel = false; comfyHooks.cache = true; comfyHooks.fail = null; comfyHooks.encoders = 1; }
  // encoders=2: the machines have a second text encoder (the official int8 one) beside the plugin's
  if (q('encoders')) comfyHooks.encoders = Number(q('encoders')) || 1;
  if (q('fail')) comfyHooks.fail = q('fail') === '1' ? 'CUDA out of memory (mock)' : q('fail');
  if (q('slow')) comfyHooks.step = Number(q('slow'));
  if (q('nopanel') != null) comfyHooks.nopanel = q('nopanel') === '1';
  if (q('cache') != null) comfyHooks.cache = q('cache') !== '0';
  if (q('drop')) comfies.forEach((st) => st.socks.forEach((s) => { if (q('drop') === 'clean') { try { s.write(wsFrame(8, Buffer.from([3, 233]))); } catch (_) { /* gone */ } s.end(); } else s.destroy(); }));
  if (q('restart')) { comfies.forEach((st) => { st.dead = true; if (st.running) st.running.dead = true; st.socks.forEach((s) => s.destroy()); }); comfies.clear(); }
  return { hooks: comfyHooks, instances: Array.from(comfies.values()).map((st) => ({ key: st.key, running: st.running && st.running.id, queued: st.queue.map((j) => j.id), history: st.history.size, sockets: st.socks.size })), log: COMFY_LOG.slice(-20) };
}

// =====================================================================================================================
// Stage 3 (docs/chat-speech.md §2, §3, §10.1): a fake llama-server, the panel's chat engine, the OpenAI-compatible API.
// Everything in memory. Hooks: /mock/llm?..., /mock/llm/last, /mock/chatstate (see the report of the task / the header of each part).
// env: MOCK_LLM_MS = ms per streamed chunk (default 30).
// =====================================================================================================================
const jerr = (res, code, msg, extra) => send(res, code, { error: msg, ...(extra || {}) });
const readJson = async (req) => { const raw = NAMES.inn((await readRaw(req)).toString('utf8')); if (!raw) return {}; try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : null; } catch (_) { return null; } };
const rnd = (n) => { let s = ''; const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; while (s.length < n) s += a[crypto.randomInt(a.length)]; return s; };
const rndMixed = (n) => { let s = ''; const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; while (s.length < n) s += a[crypto.randomInt(a.length)]; return s; };
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const dayOf = (t) => new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10); // TZ_OFFSET_HOURS = +8

// ---------- the fake llama-server (§10.1 item 2) ----------
// hooks /mock/llm?: fail=1|start (the next request: 500 JSON) | mid (an error chunk after 10 deltas) | ctx (400 exceed_context_size_error) | 0;
// cut=1 (the next stream closes after 8 deltas, no [DONE]); slow=ms (ms per chunk from now on, 0 = back to MOCK_LLM_MS); ms=n (same, quicker name);
// long=1|0 (2000 content deltas); loading=1|0 (/health 503, requests 503); vision=1|0|unknown; levels=none,low,high (empty = no thinking);
// alias=name (/v1/models id); settings_changed=1 (llama-chat on the first ready machine gets changed + settings_changed);
// deploy=account/session (llama-chat ready there) | undeploy=account/session | phase=deploying (with deploy: a deploying one); reset=1.
const llm = { fail: null, cut: false, ms: Number(process.env.MOCK_LLM_MS || 30), long: false, loading: false, vision: true, levels: ['none', 'default'], alias: 'qwen3-0.6b', last: null, count: 0, bodies: [] };
const LLM_ANSWER = [
  '## 关于纸箱的几点想法\n\n猫喜欢纸箱，常见的原因有：\n\n',
  '- **安全感**：四面围住，背后没有空档\n- **保暖**：纸板隔热\n- *好奇心*：新东西先钻进去看看\n\n',
  '| 原因 | 说明 |\n| --- | --- |\n| 安全 | 躲藏 |\n| 温度 | 保暖 |\n\n',
  '```js\nconst cat = { box: true };\nconsole.log(cat.box);\n```\n\n',
  '更多见 [维基百科](https://zh.wikipedia.org/wiki/猫)。公式 $x^2$ 只是示例。\n\n',
  '<script>alert(1)</script>\n',
].join('');
const LLM_THINK = '嗯，用户问的是这个问题，我先想一想应该怎么回答才好。';
const piecesOf = (text, n) => { const out = []; for (let i = 0; i < text.length; i += n) out.push(text.slice(i, i + n)); return out; };
const llmThinkingOn = (b) => !(b.reasoning_effort === 'none' || (b.chat_template_kwargs && b.chat_template_kwargs.enable_thinking === false));
const llmText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : '');
const llmImages = (b) => {
  const urls = [];
  (b.messages || []).forEach((m) => { if (Array.isArray(m.content)) m.content.forEach((x) => { if (x && x.type === 'image_url' && x.image_url) urls.push(String(x.image_url.url || '')); }); });
  return urls;
};
const truncBody = (b) => JSON.parse(JSON.stringify(b, (k, v) => (k === 'url' && typeof v === 'string' && v.length > 80 ? `${v.slice(0, 40)}…(${v.length} chars)` : v)));
const llmProps = () => ({ default_generation_settings: { n_ctx: 32768 }, modalities: { vision: llm.vision === 'unknown' ? undefined : !!llm.vision }, reasoning_effort_levels: llm.levels });
/**
 * One completion. emit(chunkObject | '[DONE]') is called for every SSE data payload; ctl = {cancelled, fast}.
 * Returns {status, json} for an error answered before any chunk, else {end: 'done' | 'cancel' | 'cut' | 'error'}.
 */
async function llmRun(body, ctl, emit) {
  llm.count += 1;
  llm.last = body;
  llm.bodies.push(truncBody(body));
  if (llm.bodies.length > 30) llm.bodies.shift();
  if (llm.loading) return { status: 503, json: { error: { message: 'Loading model', type: 'unavailable_error', code: 503 } } };
  const fail = llm.fail;
  if (fail === 'start') { llm.fail = null; return { status: 500, json: { error: { message: 'mock: llama-server 出错了', type: 'server_error', code: 500 } } }; }
  if (fail === 'ctx') { llm.fail = null; return { status: 400, json: { error: { code: 400, type: 'exceed_context_size_error', message: 'the request exceeds the available context size, try increasing it', n_prompt_tokens: 40000, n_ctx: 32768 } } }; }
  const id = `chatcmpl-${rnd(16)}`;
  const created = Math.floor(Date.now() / 1000);
  const mk = (delta, finish, extra) => ({ id, object: 'chat.completion.chunk', created, model: llm.alias, choices: [{ index: 0, delta, finish_reason: finish || null }], ...(extra || {}) });
  const imgs = llmImages(body);
  const msgs = body.messages || [];
  const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
  const asked = llmText(lastUser && lastUser.content).replace(/\s+/g, ' ').slice(0, 40);
  let answer = LLM_ANSWER;
  if (asked) answer = `你问的是「${asked}」。\n\n${answer}`;
  if (imgs.length) answer = `我看到了 ${imgs.length} 张图片（data URL，${Math.round(imgs.reduce((n, u) => n + u.length, 0) / 1024)} KB）。\n\n${answer}`;
  const chunks = [];
  if (llmThinkingOn(body)) piecesOf(LLM_THINK.repeat(2), 3).slice(0, 20).forEach((t) => chunks.push({ r: t }));
  if (llm.long) for (let i = 0; i < 2000; i += 1) chunks.push({ c: `第${i}段 ` });
  else piecesOf(answer, 3).forEach((t) => chunks.push({ c: t }));
  let finish = 'stop';
  const maxTok = Number(body.max_tokens) > 0 ? Number(body.max_tokens) : 0;
  if (maxTok && chunks.length > maxTok) { chunks.length = maxTok; finish = 'length'; }
  const promptTokens = Math.max(1, Math.round(JSON.stringify(msgs.map((m) => llmText(m.content))).length / 2)) + imgs.length * 256;
  const wantUsage = !!(body.stream_options && body.stream_options.include_usage);
  const cutAt = llm.cut ? 8 : -1;
  const midAt = fail === 'mid' ? 10 : -1;
  if (cutAt >= 0) llm.cut = false;
  if (midAt >= 0) llm.fail = null;
  emit(mk({ role: 'assistant', content: null }));
  for (let i = 0; i < chunks.length; i += 1) {
    if (ctl.cancelled) return { end: 'cancel' };
    if (i === cutAt) return { end: 'cut' };
    if (i === midAt) { emit({ error: { message: 'mock: 模型服务出错了', type: 'server_error', code: 500 } }); return { end: 'error' }; }
    const ch = chunks[i];
    emit(mk(ch.r != null ? { reasoning_content: ch.r } : { content: ch.c }));
    if (!ctl.fast) await sleep(Math.max(0, llm.ms));
  }
  if (ctl.cancelled) return { end: 'cancel' };
  emit(mk({}, finish, { timings: { prompt_per_second: 1200.5, predicted_per_second: 45.2 } }));
  if (wantUsage) emit({ id, object: 'chat.completion.chunk', created, model: llm.alias, choices: [], usage: { prompt_tokens: promptTokens, completion_tokens: chunks.length, total_tokens: promptTokens + chunks.length } });
  emit('[DONE]');
  return { end: 'done' };
}
const llamaReady = (key) => (instances[key] || []).find((i) => i.plugin === 'llama-chat' && i.phase === 'ready') || null;
const llamaInstances = () => Object.keys(instances).filter((k) => llamaReady(k) && (agents[k] || {}).connected !== false);
const labelOf = (key) => { const [a, s] = key.split('/'); const mc = ((statuses[a] || {}).machines || []).find((x) => x.name === s); return mc ? mc.label : s; };
/** Collects a stream into one chat.completion (stream: false). */
async function llmComplete(body) {
  let content = ''; let reasoning = ''; let finish = null; let usage = null; let timings = null; let err = null;
  const r = await llmRun({ ...body, stream_options: { include_usage: true } }, { fast: true }, (d) => {
    if (d === '[DONE]') return;
    if (d.error) { err = d.error; return; }
    const c = d.choices && d.choices[0];
    if (c && c.delta) { if (c.delta.content) content += c.delta.content; if (c.delta.reasoning_content) reasoning += c.delta.reasoning_content; }
    if (c && c.finish_reason) finish = c.finish_reason;
    if (d.usage) usage = d.usage;
    if (d.timings) timings = d.timings;
  });
  if (r.status) return r;
  if (err) return { status: 500, json: { error: err } };
  if (r.end === 'cut') return { status: 502, json: { error: { message: 'mock: 连接断开', type: 'server_error', code: 502 } } };
  return { status: 200, json: { id: `chatcmpl-${rnd(16)}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: llm.alias, choices: [{ index: 0, message: { role: 'assistant', content, ...(reasoning ? { reasoning_content: reasoning } : {}) }, finish_reason: finish }], usage, timings } };
}
/** /p/<a>/<s>/llama-chat/…: what the plugin's service answers on the machine. */
async function llamaHttp(req, res, key, rest, url) {
  if (!llamaReady(key)) return jerr(res, 503, `这台机器上还没有部署「llama-chat」：在「创作」页的「插件」里部署`);
  const m = req.method;
  if (rest === '/health') return llm.loading ? send(res, 503, { error: { message: 'Loading model', type: 'unavailable_error', code: 503 } }) : send(res, 200, { status: 'ok' });
  if (rest === '/props') return send(res, 200, llmProps());
  if (rest === '/v1/models') return send(res, 200, { object: 'list', data: [{ id: llm.alias, object: 'model', created: Math.floor(now / 1000), owned_by: 'llamacpp' }] });
  if (rest === '/v1/chat/completions' && m === 'POST') {
    const body = await readJson(req);
    if (!body || !Array.isArray(body.messages)) return send(res, 400, { error: { message: 'messages is required', type: 'invalid_request_error', code: 400 } });
    if (body.stream) {
      let started = false;
      const ctl = { cancelled: false };
      res.on('close', () => { ctl.cancelled = true; });
      const head = () => { if (!started) { started = true; res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' }); } };
      const r = await llmRun(body, ctl, (d) => { head(); if (!res.destroyed) res.write(`data: ${d === '[DONE]' ? d : JSON.stringify(d)}\n\n`); });
      if (r.status) return send(res, r.status, r.json);
      if (r.end === 'cut') { res.destroy(); return undefined; }
      return res.end();
    }
    const r = await llmComplete(body);
    return send(res, r.status, r.json);
  }
  return send(res, 404, { error: { message: `mock: ${rest}`, type: 'not_found_error', code: 404 } });
}

// ---------- the chat engine (§2) ----------
const chat = { convs: new Map(), presets: [], files: new Map(), gens: new Map(), ev: new Map(), evLog: [], inflight: new Map() };
const inflightOf = (key) => chat.inflight.get(key) || 0;
const inflightAdd = (key, d) => chat.inflight.set(key, Math.max(0, inflightOf(key) + d));
const SAMPLE_PNG = () => sampleBytes('lora_with.png');
/** `chat` on /api/events: {id, deleted?}, at most one per conversation every 500 ms (the first at once, the rest after the gap). */
function chatEvent(id, deleted) {
  const t = Date.now();
  const st = chat.ev.get(id) || { last: 0, timer: null };
  chat.ev.set(id, st);
  const fire = () => { st.last = Date.now(); const d = deleted ? { id, deleted: true } : { id }; chat.evLog.push({ t: st.last, ...d }); if (chat.evLog.length > 200) chat.evLog.shift(); push('chat', d); };
  if (deleted) { clearTimeout(st.timer); st.timer = null; fire(); return; }
  if (st.timer) return;
  const wait = st.last + 500 - t;
  if (wait <= 0) fire(); else st.timer = setTimeout(() => { st.timer = null; fire(); }, wait);
}
const gensOfConv = (id) => Array.from(chat.gens.values()).filter((g) => g.conv.id === id && !g.ended);
const activeVariant = (m) => (m.variants || [])[m.active] || null;
const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);
function summary(c) {
  const last = c.messages[c.messages.length - 1];
  let preview = '';
  if (last) preview = last.role === 'user' ? (last.text || (last.images && last.images.length ? '[图片]' : '')) : ((activeVariant(last) || {}).content || '');
  const lastA = [...c.messages].reverse().find((m) => m.role === 'assistant' && activeVariant(m));
  const g = gensOfConv(c.id)[0];
  return { id: c.id, title: c.title, created: c.created, updated: c.updated, plugin: c.plugin, model: lastA ? activeVariant(lastA).model : null, count: c.messages.length, preview: clip(preview.replace(/\s+/g, ' '), 60), gen: g ? g.id : null };
}
/** §2.9, from the fake llama-server's /props and /v1/models and the plugin's model setting. */
function capsOf(key) {
  const pl = findPlugin('llama-chat');
  const model = (pl.settings.model_name || '').trim() || llm.alias;
  const levels = Array.isArray(llm.levels) ? llm.levels : [];
  const props = llmProps();
  const vision = props.modalities.vision === undefined ? null : props.modalities.vision;
  return { ok: true, model, n_ctx: props.default_generation_settings.n_ctx, vision, thinking: levels.length === 0 ? 'none' : levels.length > 2 ? 'levels' : 'switch', levels, plugin: 'llama-chat', machine: key };
}
const notReadyText = (key) => {
  const i = (instances[key] || []).find((x) => x.plugin === 'llama-chat');
  if (!i) return '「对话模型」还没有部署到这台机器：先在「创作 › 插件」里部署';
  if (i.phase === 'ready') return (agents[key] || {}).connected === false ? '这台机器的代理程序没有连上' : '';
  if (i.phase === 'failed') return `「对话模型」部署失败：${i.error || ''}`;
  return `「对话模型」正在部署：${i.step || ''}`;
};
/** Which machine answers: the request's, else the first ready one. Returns {key} or {error, code}. */
function targetOf(b) {
  const plugin = b.plugin || 'llama-chat';
  if (plugin !== 'llama-chat') return { code: 400, error: `这个插件不能用来对话` };
  let key = b.machine;
  if (!key) key = llamaInstances()[0];
  if (!key) return { code: 409, error: '没有机器在运行这个插件：先在「插件」页部署它' };
  const why = notReadyText(key);
  if (why) return { code: 409, error: why };
  return { key };
}
function sniffImage(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return { ext: 'png', mime: 'image/png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return { ext: 'jpg', mime: 'image/jpeg', w: 0, h: 0 };
  if (buf.toString('latin1', 0, 4) === 'GIF8') return { ext: 'gif', mime: 'image/gif', w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp', w: 0, h: 0 };
  return null;
}
/** One `images` entry of a Send ({lib} or an already stored {file}) -> the stored picture of a user message (§2.2, §2.4). Throws {code, msg}. */
function storeImage(img) {
  if (img && img.file) {
    const buf = chat.files.get(img.file);
    if (!buf) throw { code: 400, msg: '对话里没有这张图片' };
    const sn = sniffImage(buf);
    return { file: img.file, name: img.name || img.file, lib: img.lib || null, w: img.w || sn.w, h: img.h || sn.h, size: buf.length };
  }
  const lib = img && img.lib;
  const it = library.find((x) => x.path === lib);
  if (!lib || !it) throw { code: 404, msg: `素材库里没有「${lib || ''}」` };
  const buf = fileBytes(lib);
  const sn = it.kind === 'image' ? sniffImage(buf) : null;
  if (!sn) throw { code: 400, msg: '只能发 PNG、JPG、WebP、GIF 图片' };
  if (buf.length > 20 * 1024 * 1024) throw { code: 413, msg: '图片太大了（最多 20 MB）' };
  const file = `${sha256(buf).slice(0, 32)}.${sn.ext}`;
  chat.files.set(file, buf);
  return { file, name: it.name, lib, w: it.width || sn.w, h: it.height || sn.h, size: buf.length };
}
const dataUrl = (file) => { const buf = chat.files.get(file); const sn = sniffImage(buf) || { mime: 'image/png' }; return `data:${sn.mime};base64,${buf.toString('base64')}`; };
const stripThink = (t) => t.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '');
/** §2.7: the messages sent. */
function buildMessages(conv, ctxMsgs, caps) {
  const out = [];
  if (conv.system) out.push({ role: 'system', content: conv.system });
  const allowed = new Set();
  let budget = 16;
  for (let i = ctxMsgs.length - 1; i >= 0; i -= 1) {
    const m = ctxMsgs[i];
    if (m.role !== 'user' || !m.images) continue;
    for (let j = m.images.length - 1; j >= 0; j -= 1) { if (caps.vision !== false && budget > 0) { allowed.add(m.images[j]); budget -= 1; } }
  }
  const push2 = (role, text, images) => {
    const prev = out[out.length - 1];
    if (prev && prev.role === role && role !== 'system') { prev.texts.push(text); prev.images.push(...images); } else out.push({ role, texts: [text], images: [...images] });
  };
  ctxMsgs.forEach((m) => {
    if (m.role === 'user') {
      let text = m.text || '';
      const imgs = [];
      (m.images || []).forEach((im) => { if (allowed.has(im)) imgs.push(im); else text += `${text ? '\n' : ''}[图片：${im.name}]`; });
      push2('user', text, imgs);
    } else {
      const v = activeVariant(m);
      if (!v || v.status === 'error' || !v.content) return;
      push2('assistant', stripThink(v.content), []);
    }
  });
  return out.map((m) => {
    if (m.role === 'system') return m;
    const text = m.texts.filter((t) => t).join('\n\n');
    if (!m.images.length) return { role: m.role, content: text };
    return { role: m.role, content: [{ type: 'text', text }, ...m.images.map((im) => ({ type: 'image_url', image_url: { url: dataUrl(im.file) } }))] };
  });
}
/** §2.7: thinking fields, then options on top (objects merged key by key). */
function requestFields(thinking, options, caps) {
  const f = {};
  if (thinking === false) { f.reasoning_effort = 'none'; f.chat_template_kwargs = { enable_thinking: false }; } else if (typeof thinking === 'string' && thinking && (caps.levels || []).includes(thinking)) f.reasoning_effort = thinking;
  Object.entries(options || {}).forEach(([k, v]) => {
    if (k === 'chat_template_kwargs' && f[k] && v && typeof v === 'object') f[k] = { ...f[k], ...v }; else f[k] = v;
  });
  return f;
}
const subWrite = (res, ev, data) => { if (!res.destroyed && !res.writableEnded) res.write(NAMES.out(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)); };
function gen_broadcast(g, ev, data) { g.subs.forEach((r) => subWrite(r, ev, data)); }
function subscribe(g, req, res, first) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  first(res);
  if (g.ended) { subWrite(res, g.endEvent.ev, g.endEvent.data); return res.end(); }
  g.subs.add(res);
  const ka = setInterval(() => { if (!res.destroyed) res.write(': keep-alive\n\n'); }, 15000);
  res.on('close', () => { clearInterval(ka); g.subs.delete(res); });
  return undefined;
}
/** Starts the answer: g = a gen; the task runs on whatever the browser does. */
function startGen(conv, aMsg, vIdx, ctxMsgs, target, options, thinking) {
  const v = aMsg.variants[vIdx];
  const caps = capsOf(target.key);
  const fields = requestFields(thinking, options, caps);
  const body = { model: caps.model, messages: buildMessages(conv, ctxMsgs, caps), stream: true, stream_options: { include_usage: true }, ...fields };
  const g = { id: `g_${rnd(12)}`, conv, msg: aMsg, v, key: target.key, subs: new Set(), ctl: { cancelled: false }, ended: false, endedAt: 0, endEvent: null, body };
  v.gen = g.id;
  v.options = fields;
  chat.gens.set(g.id, g);
  inflightAdd(target.key, 1);
  g.done = runGen(g);
  return g;
}
async function runGen(g) {
  const { conv, msg, v } = g;
  const t0 = Date.now();
  let reasonAt = null; let contentAt = null; let err = null; let finish = null; let usage = null; let timings = null; let chunksN = 0;
  chatEvent(conv.id);
  await sleep(5); // the browser's `start` goes out first
  let r;
  try {
    r = await llmRun(g.body, g.ctl, (d) => {
      if (d === '[DONE]') return;
      if (d.error) { err = d.error.message || JSON.stringify(d.error); return; }
      const c = d.choices && d.choices[0];
      if (c && c.delta) {
        if (c.delta.reasoning_content) { v.reasoning += c.delta.reasoning_content; reasonAt = reasonAt || Date.now(); if (v.first_token_ms == null) v.first_token_ms = Date.now() - t0; chunksN += 1; gen_broadcast(g, 'delta', { gen: g.id, r: c.delta.reasoning_content }); }
        if (c.delta.content) { v.content += c.delta.content; contentAt = contentAt || Date.now(); if (v.first_token_ms == null) v.first_token_ms = Date.now() - t0; chunksN += 1; gen_broadcast(g, 'delta', { gen: g.id, c: c.delta.content }); }
      }
      if (c && c.finish_reason) finish = c.finish_reason;
      if (d.usage) usage = d.usage;
      if (d.timings) timings = d.timings;
    });
  } catch (e) { r = { end: 'error' }; err = String(e && e.message || e); }
  let status = 'done';
  if (r.status) {
    status = 'error';
    const e = (r.json && r.json.error) || {};
    if (e.type === 'exceed_context_size_error') err = `对话超出了模型的上下文长度（这次要 ${e.n_prompt_tokens}，模型最多 ${e.n_ctx}）：删掉前面的一些消息，或者新开一个对话`;
    else err = e.message || `HTTP ${r.status}`;
  } else if (r.end === 'cancel') status = 'stopped';
  else if (r.end === 'cut') { status = 'error'; err = '和机器的连接断开了，回答不完整'; } else if (r.end === 'error') status = 'error';
  const end = Date.now();
  v.status = status; v.gen = null; v.ended = end; v.error = status === 'error' ? err : null;
  v.finish = status === 'done' ? finish : null;
  if (reasonAt) v.reasoning_ms = (contentAt || end) - reasonAt;
  v.usage = usage ? { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens } : null;
  v.speed = timings ? { prompt: timings.prompt_per_second, predicted: timings.predicted_per_second } : null;
  conv.updated = end;
  inflightAdd(g.key, -1);
  g.ended = true; g.endedAt = end;
  g.endEvent = status === 'error' ? { ev: 'error', data: { gen: g.id, message: msg, error: v.error } } : { ev: 'done', data: { gen: g.id, message: msg } };
  gen_broadcast(g, g.endEvent.ev, g.endEvent.data);
  g.subs.forEach((s) => s.end());
  g.subs.clear();
  chatEvent(conv.id);
  setTimeout(() => chat.gens.delete(g.id), 60000).unref();
}
const newVariant = (target, caps, thinking, options) => ({ content: '', reasoning: '', status: 'streaming', gen: null, plugin: 'llama-chat', model: caps.model, machine: target.key, started: Date.now(), ended: null, first_token_ms: null, reasoning_ms: null, finish: null, usage: null, speed: null, options: options || {}, thinking, error: null });
const userMsgView = (m) => m;
const checkOptions = (o) => {
  if (o == null) return null;
  if (typeof o !== 'object' || Array.isArray(o)) return '参数要是一个对象';
  if (JSON.stringify(o).length > 16384) return '参数太大了：最多 16 KB';
  if (['model', 'messages', 'stream', 'stream_options'].some((k) => k in o)) return '参数里不能有 model、messages、stream';
  return null;
};
/** send / regenerate / edit: validation, storage, then the SSE answer. */
async function chatAnswer(req, res, kind) {
  const b = await readJson(req);
  if (!b) return jerr(res, 400, '请求体要是 JSON');
  const bad = checkOptions(b.options);
  if (bad) return jerr(res, 400, bad);
  let conv = null;
  if (b.conversation) { conv = chat.convs.get(b.conversation); if (!conv) return jerr(res, 404, '找不到这个对话'); }
  if (kind !== 'send' && !conv) return jerr(res, 400, '缺少对话');
  if (conv && gensOfConv(conv.id).length) return jerr(res, 409, '这个对话正在回答：先停止，或者等它答完');
  if (Array.from(chat.gens.values()).filter((g) => !g.ended).length >= 8) return jerr(res, 409, '同时进行的回答太多了');
  let text = '';
  let rawImages = [];
  let userIdx = -1;
  let aIdx = -1;
  if (kind === 'send' || kind === 'edit') {
    text = typeof b.text === 'string' ? b.text : '';
    rawImages = Array.isArray(b.images) ? b.images : [];
    if (!text.trim() && !rawImages.length) return jerr(res, 400, '先写点什么');
    if (text.length > 100000) return jerr(res, 400, '消息太长了：最多 100000 个字');
    if (rawImages.length > 8) return jerr(res, 400, '一条消息最多 8 张图片');
  }
  if (kind === 'regenerate') {
    aIdx = conv.messages.findIndex((m) => m.id === b.message);
    if (aIdx < 0) return jerr(res, 404, '找不到这条消息');
    if (conv.messages[aIdx].role !== 'assistant') return jerr(res, 400, '只能重新生成回答');
  }
  if (kind === 'edit') {
    userIdx = conv.messages.findIndex((m) => m.id === b.message);
    if (userIdx < 0) return jerr(res, 404, '找不到这条消息');
    if (conv.messages[userIdx].role !== 'user') return jerr(res, 400, '只能修改自己发的消息');
  }
  if (kind === 'send' && conv && conv.messages.length + 2 > 500) return jerr(res, 400, '这个对话太长了：新开一个对话吧');
  if (kind === 'send' && !conv && typeof b.system === 'string' && b.system.length > 20000) return jerr(res, 400, '系统提示词太长了：最多 20000 个字');
  const target = targetOf(b);
  if (target.error) return jerr(res, target.code, target.error);
  const caps = capsOf(target.key);
  let images = [];
  try { images = rawImages.map(storeImage); } catch (e) { return jerr(res, e.code || 400, e.msg || String(e)); }
  if (images.length && caps.vision === false) return jerr(res, 400, '这个模型不能看图：去掉图片再发；要看图，换一个能看图的模型（llama.cpp 还要配 mmproj 文件）后重新部署');
  // ---- nothing was refused: store ----
  const t = Date.now();
  let thinking = b.thinking === undefined ? (conv ? conv.thinking : true) : b.thinking;
  if (!conv) {
    const lastUsed = Array.from(chat.convs.values()).sort((x, y) => y.updated - x.updated)[0];
    conv = { v: 1, id: `c_${rnd(12)}`, title: '新对话', created: t, updated: t, plugin: 'llama-chat', system: typeof b.system === 'string' ? b.system : '', params: b.params && typeof b.params === 'object' ? b.params : (lastUsed ? lastUsed.params : {}), thinking: b.thinking === undefined ? (lastUsed ? lastUsed.thinking : true) : b.thinking, messages: [] };
    thinking = conv.thinking;
    chat.convs.set(conv.id, conv);
  }
  conv.plugin = 'llama-chat';
  let userMsg = null;
  let aMsg;
  let vIdx;
  let ctx;
  if (kind === 'regenerate') {
    conv.messages.length = aIdx + 1;
    aMsg = conv.messages[aIdx];
    aMsg.variants.push(newVariant(target, caps, thinking));
    if (aMsg.variants.length > 10) aMsg.variants.shift();
    vIdx = aMsg.variants.length - 1;
    aMsg.active = vIdx;
    aMsg.variants[vIdx].started = t;
    ctx = conv.messages.slice(0, aIdx);
  } else {
    if (kind === 'edit') {
      conv.messages.length = userIdx + 1;
      userMsg = conv.messages[userIdx];
      userMsg.text = text; userMsg.images = images; userMsg.edited = t;
    } else {
      userMsg = { id: `m_${rnd(10)}`, role: 'user', at: t, text, images, edited: null };
      conv.messages.push(userMsg);
      if (conv.messages.length === 1) conv.title = clip((text.split('\n')[0] || '').trim(), 30) || '新对话';
    }
    aMsg = { id: `m_${rnd(10)}`, role: 'assistant', at: t, active: 0, variants: [newVariant(target, caps, thinking)] };
    conv.messages.push(aMsg);
    vIdx = 0;
    ctx = conv.messages.slice(0, conv.messages.length - 1);
  }
  conv.updated = t;
  const g = startGen(conv, aMsg, vIdx, ctx, target, b.options, thinking);
  subscribe(g, req, res, (r) => subWrite(r, 'start', { conversation: summary(conv), user: userMsg ? userMsgView(userMsg) : null, message: aMsg, variant: vIdx, gen: g.id }));
  return undefined;
}
function exportMarkdown(c) {
  const fmt = (t) => new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const lastA = [...c.messages].reverse().find((m) => m.role === 'assistant' && activeVariant(m));
  const lines = [`# ${c.title}`, '', `- 导出时间：${fmt(Date.now())}`, `- 模型：${lastA ? activeVariant(lastA).model : '（还没有回答）'}（对话模型）`, ''];
  if (c.system) lines.push('## 系统提示词', '', ...c.system.split('\n').map((l) => `> ${l}`), '');
  let n = 0;
  c.messages.forEach((m) => {
    if (m.role === 'user') {
      lines.push(`## 我 · ${fmt(m.at)}`, '');
      if (m.text) lines.push(m.text, '');
      (m.images || []).forEach((im) => { n += 1; lines.push(`![${im.name}](images/${n}-${im.name})`, ''); });
    } else {
      const v = activeVariant(m);
      if (!v) return;
      lines.push(`## ${v.model} · ${fmt(m.at)}`, '');
      if (v.reasoning) lines.push(`<details><summary>思考过程（${Math.max(1, Math.round((v.reasoning_ms || 0) / 1000))} 秒）</summary>`, '', v.reasoning, '', '</details>', '');
      if (v.content) lines.push(v.content, '');
      if (v.status === 'stopped') lines.push('（回答被停止了）', '');
      if (v.status === 'error') lines.push(`（出错了：${v.error}）`, '');
    }
  });
  return `${lines.join('\n')}\n`;
}
const safeName = (s) => (clip(String(s || '').replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_'), 60) || '对话');
function presetErr(b, id) {
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name) return [400, '名字不能为空'];
    if (name.length > 40) return [400, '名字最多 40 个字'];
    if (chat.presets.some((p) => p.name === name && p.id !== id)) return [409, '已经有同名的预设了'];
  }
  if (b.system !== undefined && (typeof b.system !== 'string' || b.system.length > 20000)) return [400, '系统提示词太长了：最多 20000 个字'];
  return null;
}
async function chatRoutes(req, res, p, m, url, q) {
  let mt;
  if (p === '/api/chat/conversations' && m === 'GET') {
    const term = (q('q') || '').toLowerCase();
    const all = Array.from(chat.convs.values()).filter((c) => !term || c.title.toLowerCase().includes(term)).sort((x, y) => y.updated - x.updated);
    const off = Number(q('offset') || 0); const lim = Number(q('limit') || 100);
    return send(res, 200, { total: all.length, items: all.slice(off, off + lim).map(summary) });
  }
  if ((mt = p.match(/^\/api\/chat\/conversations\/([^/]+)(\/.*)?$/))) {
    const c = chat.convs.get(mt[1]);
    if (!c) return jerr(res, 404, '找不到这个对话');
    const sub = mt[2] || '';
    if (sub === '' && m === 'GET') return send(res, 200, c);
    if (sub === '' && m === 'PATCH') {
      const b = await readJson(req);
      if (!b) return jerr(res, 400, '请求体要是 JSON');
      if (b.title !== undefined) { const t = String(b.title).trim(); if (!t) return jerr(res, 400, '标题不能为空'); if (t.length > 80) return jerr(res, 400, '标题最多 80 个字'); c.title = t; }
      if (b.system !== undefined) { if (typeof b.system !== 'string' || b.system.length > 20000) return jerr(res, 400, '系统提示词太长了：最多 20000 个字'); c.system = b.system; }
      if (b.params !== undefined) { if (!b.params || typeof b.params !== 'object') return jerr(res, 400, '参数要是一个对象'); c.params = b.params; }
      if (b.thinking !== undefined) c.thinking = b.thinking;
      chatEvent(c.id);
      return send(res, 200, summary(c));
    }
    if (sub === '' && m === 'DELETE') {
      gensOfConv(c.id).forEach((g) => { g.ctl.cancelled = true; });
      chat.convs.delete(c.id);
      chatEvent(c.id, true);
      return send(res, 200, { ok: true });
    }
    if (sub === '/export' && m === 'GET') {
      const body = Buffer.from(exportMarkdown(c), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(safeName(c.title))}.md`, 'Content-Length': body.length });
      return res.end(body);
    }
    const mm = sub.match(/^\/messages\/([^/]+)$/);
    if (mm) {
      const idx = c.messages.findIndex((x) => x.id === mm[1]);
      if (idx < 0) return jerr(res, 404, '找不到这条消息');
      const msg = c.messages[idx];
      if (m === 'PATCH') {
        const b = await readJson(req);
        if (!b || msg.role !== 'assistant' || !Number.isInteger(b.active) || b.active < 0 || b.active >= msg.variants.length) return jerr(res, 400, '没有这个版本');
        msg.active = b.active; c.updated = Date.now();
        chatEvent(c.id);
        return send(res, 200, msg);
      }
      if (m === 'DELETE') {
        if (gensOfConv(c.id).length) return jerr(res, 409, '这个对话正在回答：先停止，或者等它答完');
        if (msg.role === 'user' && c.messages[idx + 1] && c.messages[idx + 1].role === 'assistant') c.messages.splice(idx, 2); else c.messages.splice(idx, 1);
        c.updated = Date.now();
        chatEvent(c.id);
        return send(res, 200, { ok: true });
      }
    }
    return jerr(res, 404, `mock: ${p}`);
  }
  if (p === '/api/chat/send' && m === 'POST') return chatAnswer(req, res, 'send');
  if (p === '/api/chat/regenerate' && m === 'POST') return chatAnswer(req, res, 'regenerate');
  if (p === '/api/chat/edit' && m === 'POST') return chatAnswer(req, res, 'edit');
  if ((mt = p.match(/^\/api\/chat\/gens\/([^/]+)(\/stop)?$/))) {
    const g = chat.gens.get(mt[1]);
    if (!g || (g.ended && Date.now() - g.endedAt > 60000)) return jerr(res, 404, '这个回答已经结束了');
    if (mt[2] && m === 'POST') { g.ctl.cancelled = true; await g.done; return send(res, 200, { message: g.msg }); }
    if (!mt[2] && m === 'GET') { subscribe(g, req, res, (r) => subWrite(r, 'sync', { gen: g.id, content: g.v.content, reasoning: g.v.reasoning })); return undefined; }
  }
  if (p === '/api/chat/caps' && m === 'GET') {
    if (q('plugin') && q('plugin') !== 'llama-chat') return jerr(res, 400, '这个插件不能用来对话');
    const target = targetOf({ machine: q('machine') });
    if (target.error) return jerr(res, target.code === 400 ? 409 : target.code, target.error);
    return send(res, 200, capsOf(target.key));
  }
  if (p === '/api/chat/presets' && m === 'GET') return send(res, 200, { items: chat.presets });
  if (p === '/api/chat/presets' && m === 'POST') {
    const b = await readJson(req);
    if (!b) return jerr(res, 400, '请求体要是 JSON');
    const e = presetErr({ name: b.name === undefined ? '' : b.name, system: b.system === undefined ? '' : b.system }, null);
    if (e) return jerr(res, e[0], e[1]);
    if (chat.presets.length >= 200) return jerr(res, 400, '预设太多了：最多 200 个');
    const item = { id: `p_${rnd(8)}`, name: String(b.name).trim(), system: b.system || '', created: Date.now() };
    chat.presets.push(item);
    return send(res, 200, item);
  }
  if ((mt = p.match(/^\/api\/chat\/presets\/([^/]+)$/))) {
    const item = chat.presets.find((x) => x.id === mt[1]);
    if (!item) return jerr(res, 404, '找不到这个预设');
    if (m === 'PATCH') {
      const b = await readJson(req);
      if (!b) return jerr(res, 400, '请求体要是 JSON');
      const e = presetErr(b, item.id);
      if (e) return jerr(res, e[0], e[1]);
      if (b.name !== undefined) item.name = String(b.name).trim();
      if (b.system !== undefined) item.system = b.system;
      return send(res, 200, item);
    }
    if (m === 'DELETE') { chat.presets = chat.presets.filter((x) => x !== item); return send(res, 200, { ok: true }); }
  }
  if ((mt = p.match(/^\/api\/chat\/files\/([^/]+)$/)) && m === 'GET') {
    const buf = chat.files.get(decodeURIComponent(mt[1]));
    if (!buf) return jerr(res, 404, '找不到这张图片');
    res.writeHead(200, { 'Content-Type': (sniffImage(buf) || { mime: 'application/octet-stream' }).mime, 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Length': buf.length });
    return res.end(buf);
  }
  return jerr(res, 404, `mock: ${p}`);
}

// ---------- the OpenAI-compatible API (§3): tokens, usage, /v1 ----------
const oa = { tokens: [], usage: {}, secrets: {}, ev: { last: 0, timer: null } };
/** `openai` on /api/events: at most one every 5 s (the first at once). */
function openaiEvent() {
  const st = oa.ev;
  if (st.timer) return;
  const wait = st.last + 5000 - Date.now();
  const fire = () => { st.last = Date.now(); chat.evLog.push({ t: st.last, openai: true }); push('openai', {}); };
  if (wait <= 0) fire(); else st.timer = setTimeout(() => { st.timer = null; fire(); }, wait);
}
const zeroUse = () => ({ requests: 0, errors: 0, prompt_tokens: 0, completion_tokens: 0 });
const usageOf = (id) => (oa.usage[id] || (oa.usage[id] = { ...zeroUse(), last_used: 0, days: {} }));
function tokenView(t) {
  const u = oa.usage[t.id] || { ...zeroUse(), last_used: 0, days: {} };
  const sum = (days) => days.reduce((a, d) => { const x = u.days[d] || zeroUse(); Object.keys(a).forEach((k) => { a[k] += x[k]; }); return a; }, zeroUse());
  const today = dayOf(Date.now());
  const last30 = Array.from({ length: 30 }, (_, i) => dayOf(Date.now() - i * 86400000));
  return { id: t.id, name: t.name, prefix: t.prefix, created: t.created, revoked_at: t.revoked_at, last_used: u.last_used, usage: { requests: u.requests, errors: u.errors, prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens, today: sum([today]), last30: sum(last30) } };
}
/** The models that run now (§3.4): one per model id, with the machines that run it. */
function modelViews() {
  const keys = llamaInstances();
  if (!keys.length) return [];
  const caps = capsOf(keys[0]);
  return [{ id: caps.model, plugin: 'llama-chat', plugin_name: (findPlugin('llama-chat') || {}).name || 'llama-chat', instances: keys.map((k) => { const [account, session] = k.split('/'); return { account, session, label: labelOf(k), inflight: inflightOf(k) }; }), n_ctx: caps.n_ctx, vision: caps.vision }];
}
function addUsage(tokenId, { error, prompt, completion }) {
  const u = usageOf(tokenId);
  const d = u.days[dayOf(Date.now())] || (u.days[dayOf(Date.now())] = zeroUse());
  [u, d].forEach((x) => { x.requests += 1; if (error) x.errors += 1; x.prompt_tokens += prompt || 0; x.completion_tokens += completion || 0; });
  u.last_used = Date.now();
  openaiEvent();
}
async function openaiAdmin(req, res, p, m, url, q) {
  let mt;
  if (p === '/api/openai' && m === 'GET') return send(res, 200, { base_path: '/v1', tokens: oa.tokens.map(tokenView), models: modelViews() });
  if (p === '/api/openai/tokens' && m === 'POST') {
    const b = await readJson(req);
    const name = b && typeof b.name === 'string' ? b.name.trim() : '';
    if (oa.tokens.length >= 50) return jerr(res, 409, '最多 50 个令牌：先删掉不用的');
    if (!name) return jerr(res, 400, '名称不能为空');
    if ([...name].length > 40) return jerr(res, 400, '名称最多 40 个字符');
    if (oa.tokens.some((t) => t.name === name)) return jerr(res, 400, '已经有叫这个名字的令牌了');
    const token = `cgk-${rndMixed(40)}`;
    const t = { id: `t_${rnd(8)}`, name, hash: sha256(token), prefix: token.slice(0, 12), created: Date.now(), revoked_at: null };
    oa.tokens.push(t); oa.secrets[t.id] = token;
    console.log(`TOKEN NEW ${name}`);
    openaiEvent();
    return send(res, 200, { token, item: tokenView(t) });
  }
  if ((mt = p.match(/^\/api\/openai\/tokens\/([^/]+)(\/revoke|\/usage)?$/))) {
    const t = oa.tokens.find((x) => x.id === mt[1]);
    if (!t) return jerr(res, 404, '没有这个令牌');
    if (!mt[2] && m === 'PATCH') {
      const b = await readJson(req);
      const name = b && typeof b.name === 'string' ? b.name.trim() : '';
      if (!name) return jerr(res, 400, '名称不能为空');
      if ([...name].length > 40) return jerr(res, 400, '名称最多 40 个字符');
      if (oa.tokens.some((x) => x.name === name && x !== t)) return jerr(res, 400, '已经有叫这个名字的令牌了');
      t.name = name; openaiEvent();
      return send(res, 200, tokenView(t));
    }
    if (mt[2] === '/revoke' && m === 'POST') { if (!t.revoked_at) t.revoked_at = Date.now(); openaiEvent(); return send(res, 200, tokenView(t)); }
    if (!mt[2] && m === 'DELETE') {
      if (!t.revoked_at) return jerr(res, 409, '先吊销这个令牌');
      oa.tokens = oa.tokens.filter((x) => x !== t); delete oa.usage[t.id]; delete oa.secrets[t.id]; openaiEvent();
      return send(res, 200, { ok: true });
    }
    if (mt[2] === '/usage' && m === 'GET') {
      const n = Math.min(90, Math.max(1, Number(q('days') || 30)));
      const u = oa.usage[t.id] || { days: {} };
      // every day of the range, zeros included, newest first (as the Rust)
      const days = Array.from({ length: n }, (_, i) => { const day = dayOf(Date.now() - i * 86400000); return { day, ...zeroUse(), ...(u.days[day] || {}) }; });
      return send(res, 200, { days });
    }
  }
  return jerr(res, 404, `mock: ${p}`);
}
const oaErr = (res, status, type, code, message, extra) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...(extra || {}) }); res.end(JSON.stringify({ error: { message, type, param: null, code } })); };
async function v1Routes(req, res, p, m) {
  if (m === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'authorization, content-type', 'Access-Control-Max-Age': '86400' });
    return res.end();
  }
  const auth = req.headers.authorization || '';
  const secret = /^Bearer\s+(\S+)/i.exec(auth);
  if (!secret) return oaErr(res, 401, 'invalid_request_error', 'invalid_api_key', '请求要带上 Authorization: Bearer <令牌>');
  const h = sha256(secret[1]);
  const tok = oa.tokens.find((t) => t.hash === h && !t.revoked_at);
  if (!tok) return oaErr(res, 401, 'invalid_request_error', 'invalid_api_key', 'API 令牌无效或已吊销');
  const J = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };
  const mv = modelViews()[0];
  const listed = () => (mv ? [{ id: mv.id, object: 'model', created: Math.floor(now / 1000), owned_by: 'colab-grabber', meta: { plugin: mv.plugin, instances: mv.instances.length, n_ctx: mv.n_ctx, vision: mv.vision } }] : []);
  if (p === '/v1/models' && m === 'GET') return J(200, { object: 'list', data: listed() });
  let mt;
  if ((mt = p.match(/^\/v1\/models\/(.+)$/)) && m === 'GET') {
    const it = listed().find((x) => x.id === decodeURIComponent(mt[1]));
    return it ? J(200, it) : oaErr(res, 404, 'invalid_request_error', 'model_not_found', `没有模型「${decodeURIComponent(mt[1])}」`);
  }
  if (p === '/v1/chat/completions' && m === 'POST') {
    const body = await readJson(req);
    if (!body || !Array.isArray(body.messages)) { addUsage(tok.id, { error: true }); return oaErr(res, 400, 'invalid_request_error', 'invalid_request', '请求体要是 JSON 对象，并带上 messages 列表'); }
    if (!mv) { addUsage(tok.id, { error: true }); return oaErr(res, 503, 'server_error', 'no_model_running', '现在没有机器在运行对话模型：先在面板「创作 › 插件」里部署'); }
    const key = llamaInstances().sort((a, b) => inflightOf(a) - inflightOf(b))[0];
    inflightAdd(key, 1);
    const wantUsage = !!(body.stream_options && body.stream_options.include_usage);
    try {
      if (body.stream) {
        let started = false; let usage = null; let err = false; let chunks = 0;
        const ctl = { cancelled: false };
        res.on('close', () => { ctl.cancelled = true; });
        const r = await llmRun({ ...body, stream_options: { ...(body.stream_options || {}), include_usage: true } }, ctl, (d) => {
          if (!started) { started = true; res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*' }); }
          if (d !== '[DONE]') {
            if (d.error) err = true;
            if (d.usage) usage = d.usage;
            if (d.model) d.model = mv.id;
            if (d.choices && d.choices.length === 0 && !wantUsage) return;
            const c = d.choices && d.choices[0];
            if (c && c.delta && (c.delta.content || c.delta.reasoning_content)) chunks += 1;
          }
          if (!res.destroyed) res.write(`data: ${d === '[DONE]' ? d : JSON.stringify(d)}\n\n`);
        });
        if (r.status) { addUsage(tok.id, { error: true }); return J(r.status, r.json); }
        addUsage(tok.id, { error: err || r.end === 'cut' || r.end === 'error', prompt: usage ? usage.prompt_tokens : 0, completion: usage ? usage.completion_tokens : chunks });
        if (r.end === 'cut') { res.destroy(); return undefined; }
        return res.end();
      }
      const r = await llmComplete(body);
      if (r.status === 200) { r.json.model = mv.id; if (r.json.usage) r.json.usage = { ...r.json.usage }; }
      addUsage(tok.id, { error: r.status >= 400, prompt: r.json.usage ? r.json.usage.prompt_tokens : 0, completion: r.json.usage ? r.json.usage.completion_tokens : 0 });
      return J(r.status, r.json);
    } finally { inflightAdd(key, -1); }
  }
  return oaErr(res, 404, 'invalid_request_error', 'unsupported_endpoint', '这个接口只提供对话：/v1/chat/completions 和 /v1/models');
}

// ---------- seed data ----------
const SEED_TOKEN = `cgk-${'MockSeedToken0123456789abcdefghijklmnOPQ'.slice(0, 40)}`;
function seedChat() {
  chat.convs.clear(); chat.presets = []; chat.files.clear(); chat.gens.clear();
  oa.tokens = []; oa.usage = {}; oa.secrets = {};
  const t = Date.now();
  chat.presets.push({ id: 'p_seed0001', name: '翻译成英文', system: '把用户发来的内容翻译成地道的英文，只输出译文。', created: t - 86400000 });
  chat.presets.push({ id: 'p_seed0002', name: '耐心的助手', system: '你是一个耐心的助手，回答用中文。', created: t - 86300000 });
  const png = SAMPLE_PNG();
  const file = `${sha256(png).slice(0, 32)}.png`;
  chat.files.set(file, png);
  const V = (content, reasoning, extra) => ({ content, reasoning, status: 'done', gen: null, plugin: 'llama-chat', model: 'qwen3-8b', machine: 'default/grab-1765341021', started: t - 3600000, ended: t - 3590000, first_token_ms: 820, reasoning_ms: reasoning ? 4200 : null, finish: 'stop', usage: { prompt_tokens: 1280, completion_tokens: 300 }, speed: { prompt: 1200.5, predicted: 45.2 }, options: {}, thinking: true, error: null, ...(extra || {}) });
  chat.convs.set('c_seed00000001', {
    v: 1, id: 'c_seed00000001', title: '猫为什么喜欢纸箱', created: t - 3700000, updated: t - 3590000, plugin: 'llama-chat', system: '你是一个耐心的助手，回答用中文。',
    params: { custom: false }, thinking: true,
    messages: [
      { id: 'm_seeduser01', role: 'user', at: t - 3700000, text: '这张图里是什么？', images: [{ file, name: 'cat.png', lib: 'uploads/cg_ref01.png', w: png.readUInt32BE(16), h: png.readUInt32BE(20), size: png.length }], edited: null },
      { id: 'm_seedasst01', role: 'assistant', at: t - 3699000, active: 1, variants: [V('图里是一只橘猫。', '用户发了一张图……'), V(`${LLM_ANSWER}`, '再想一想……')] },
      { id: 'm_seeduser02', role: 'user', at: t - 3600000, text: '那它为什么总钻纸箱？', images: [], edited: null },
      { id: 'm_seedasst02', role: 'assistant', at: t - 3599000, active: 0, variants: [V(LLM_ANSWER, '')] },
    ],
  });
  chat.convs.set('c_seed00000002', { v: 1, id: 'c_seed00000002', title: '写一首关于秋天的诗', created: t - 86400000, updated: t - 86300000, plugin: 'llama-chat', system: '', params: { custom: false }, thinking: false, messages: [
    { id: 'm_seeduser03', role: 'user', at: t - 86400000, text: '写一首关于秋天的诗', images: [], edited: null },
    { id: 'm_seedasst03', role: 'assistant', at: t - 86399000, active: 0, variants: [V('秋风吹落叶，\n一地金黄色。', '', { thinking: false })] },
  ] });
  const mkTok = (id, name, secret, revoked) => { oa.tokens.push({ id, name, hash: sha256(secret), prefix: secret.slice(0, 12), created: t - 5 * 86400000, revoked_at: revoked ? t - 86400000 : null }); oa.secrets[id] = secret; };
  mkTok('t_seed0001', 'Cherry Studio', SEED_TOKEN, false);
  mkTok('t_seed0002', '旧脚本', `cgk-${'MockSeedRevoked0123456789abcdefghijklmno'.slice(0, 40)}`, true);
  [['t_seed0001', [0, 1, 2, 4]], ['t_seed0002', [3, 4]]].forEach(([id, offs]) => offs.forEach((o, i) => {
    const u = usageOf(id);
    const x = { requests: 10 + i * 3, errors: i === 1 ? 1 : 0, prompt_tokens: 5120 + i * 500, completion_tokens: 3021 + i * 300 };
    u.days[dayOf(t - o * 86400000)] = x;
    Object.keys(x).forEach((k) => { u[k] += x[k]; });
    u.last_used = u.last_used ? Math.max(u.last_used, t - o * 86400000) : t - o * 86400000;
  }));
  // showcase: the three conversations of mock/showcase.js, newest first (the poem stays as seeded)
  if (SHOW.on) { const list = SHOW.conversations(t, V, chat.convs.get('c_seed00000002')); chat.convs.clear(); list.forEach((c) => chat.convs.set(c.id, c)); }
}
seedChat();

// ---------- dispatch: the hooks and the routes above ----------
function chatState() {
  return {
    conversations: Array.from(chat.convs.values()), presets: chat.presets,
    tokens: oa.tokens.map((x) => ({ ...x, secret: oa.secrets[x.id] || null })), usage: oa.usage, seed_token: SEED_TOKEN,
    gens: Array.from(chat.gens.values()).map((g) => ({ id: g.id, conv: g.conv.id, ended: g.ended, subs: g.subs.size })),
    events: chat.evLog.slice(-60), inflight: Object.fromEntries(chat.inflight), llm: { hooks: llmHooks(), count: llm.count, last: llm.last ? truncBody(llm.last) : null }, yaml: { ...LLAMA_STATE },
  };
}
const llmHooks = () => ({ fail: llm.fail, cut: llm.cut, ms: llm.ms, long: llm.long, loading: llm.loading, vision: llm.vision, levels: llm.levels, alias: llm.alias });
function llmHook(q) {
  if (q('reset')) { Object.assign(llm, { fail: null, cut: false, ms: Number(process.env.MOCK_LLM_MS || 30), long: false, loading: false, vision: true, levels: ['none', 'default'], alias: 'qwen3-0.6b', last: null, count: 0, bodies: [] }); }
  if (q('fail') != null) llm.fail = q('fail') === '0' ? null : (q('fail') === '1' ? 'start' : q('fail'));
  if (q('cut') != null) llm.cut = q('cut') === '1';
  if (q('slow') != null) llm.ms = Number(q('slow')) || Number(process.env.MOCK_LLM_MS || 30);
  if (q('ms') != null) llm.ms = Number(q('ms'));
  if (q('long') != null) llm.long = q('long') === '1';
  if (q('loading') != null) llm.loading = q('loading') === '1';
  if (q('vision') != null) llm.vision = q('vision') === 'unknown' ? 'unknown' : q('vision') !== '0';
  if (q('levels') != null) llm.levels = q('levels').split(',').map((x) => x.trim()).filter(Boolean);
  if (q('alias')) llm.alias = q('alias');
  if (q('settings_changed')) {
    const key = llamaInstances()[0];
    const i = key && llamaReady(key);
    if (i) { i.changed = q('settings_changed') === '1'; i.settings_changed = i.changed; const [a, s] = key.split('/'); pushInstance(a, s, 'llama-chat'); }
  }
  if (q('deploy')) {
    const key = q('deploy');
    const [a, s] = key.split('/');
    const list = instances[key] || (instances[key] = []);
    let i = list.find((x) => x.plugin === 'llama-chat');
    if (!i) { i = inst(a, s, 'llama-chat', { variant: '', phase: 'ready', step: '运行中', started_at: Date.now() - 60000, ready_at: Date.now() - 30000, log: [] }); list.push(i); }
    if (q('phase') === 'deploying') Object.assign(i, { phase: 'deploying', step: '编译 llama.cpp…', progress: 40, ready_at: null }); else Object.assign(i, { phase: 'ready', step: '运行中', progress: null, ready_at: Date.now() });
    if (!agents[key]) agents[key] = { connected: true, installing: false, version: AGENT_VERSION, outdated: false };
    pushInstance(a, s, 'llama-chat');
  }
  if (q('undeploy')) { const key = q('undeploy'); const [a, s] = key.split('/'); instances[key] = (instances[key] || []).filter((x) => x.plugin !== 'llama-chat'); pushInstance(a, s, 'llama-chat'); }
  return { hooks: llmHooks(), count: llm.count, ready: llamaInstances() };
}
/** Returns true when the request was answered here. */
async function chatDispatch(req, res, p, m, url, q) {
  if (p === '/mock/llm') { send(res, 200, llmHook(q)); return true; }
  if (p === '/mock/llm/last') { send(res, 200, { count: llm.count, last: llm.last ? truncBody(llm.last) : null, full: q('full') === '1' ? llm.last : undefined, bodies: llm.bodies }); return true; }
  if (p === '/mock/chatstate') { if (q('reset')) { seedChat(); if (q('seed') === '0') { chat.convs.clear(); chat.presets = []; oa.tokens = []; oa.usage = {}; oa.secrets = {}; } llmHook((k) => (k === 'reset' ? '1' : null)); } send(res, 200, chatState()); return true; }
  if (p.startsWith('/api/chat/')) { await chatRoutes(req, res, p, m, url, q); return true; }
  if (p === '/api/openai' || p.startsWith('/api/openai/')) { await openaiAdmin(req, res, p, m, url, q); return true; }
  if (p === '/v1' || p.startsWith('/v1/')) { await v1Routes(req, res, p, m); return true; }
  const cm3 = p.match(/^\/p\/([^/]+)\/([^/]+)\/llama-chat(\/.*)?$/);
  if (cm3) { await llamaHttp(req, res, `${decodeURIComponent(cm3[1])}/${decodeURIComponent(cm3[2])}`, cm3[3] || '/', url); return true; }
  return false;
}

// =====================================================================================================================
// stage 4 (docs/chat-speech.md §9, §10.2): the speech plugin `tts`, a fake speech service, audio in the 素材库, PUT /api/library/meta.
// MOCK_TTS=1: the plugin `tts` is listed, a placeholder (plugin.yaml of plugins/tts, else the built-in copy in shots/extra/tts-fallback/).
// Always on (harmless): PUT /api/library/meta, /mock/tts, /mock/ttsstate, /mock/tts/last.
// Hooks /mock/tts?...:
//   deployable=1 [&machine=account/session]  clears `placeholder`, plugin ready on that machine (default: the first one); deployable=0 undoes it
//   fail=1 (the next job fails half way: 「合成失败：…」) | submit (the next POST /jobs answers 500) | always (every job) | 0 (clear)
//   slow=ms        a job takes ms in all (default 3000; 0 = back to 3000)
//   sync=ms        from `done` until the WAV is in the panel's waiting list (default 1500; -1 = never)
//   restart=1      the service forgets its jobs (GET /jobs/:id answers 404, the page shows `lost`)
//   nocancel=1|0   POST /jobs/:id/cancel answers 404 and the job goes on
//   reset=1        hooks back to defaults, jobs and the last body forgotten, placeholder back, tts undeployed
// The fake service (§9.4) is under /p/<account>/<session>/tts/: GET /health, POST /jobs, GET /jobs/:id, POST /jobs/:id/cancel, GET /files/<path>,
// and for lists {get, pick}: GET /voices (array of {name, title, text}), GET /voices/names (array of strings), GET /emotions ({items: [{value, label}]}).
// =====================================================================================================================
const TTS_DIR = path.join(REPO, 'plugins', 'tts');
const TTS_FB = path.join(__dirname, 'extra', 'tts-fallback');
const TTS_ID = 'tts';
const TTS_MACHINE0 = 'default/grab-1765341021';
const TTS_DEFAULTS = () => ({ fail: null, slow: 0, sync: 1500, nocancel: false });
const TTS = { source: 'repo', error: null, deployable: false, hooks: TTS_DEFAULTS(), last: null, jobs: new Map(), seq: 0, hits: [] };
const TTS_WAV = new Map(); // file name (last path segment) -> WAV bytes, for the library and /files
const TTS_FILES = new Map(); // outputs-folder path (gen/new/x.wav) -> WAV bytes
Object.assign(TYPES, { flac: 'audio/flac', ogg: 'audio/ogg', m4a: 'audio/mp4', opus: 'audio/ogg', aac: 'audio/aac', weba: 'audio/webm' });
const ttsRead = (dir, name) => { try { return fs.readFileSync(path.join(dir, name), 'utf8'); } catch (_) { return null; } };
const ttsText = (name) => {
  if (name !== 'plugin.yaml' && name !== 'build.js') return null;
  const t = ttsRead(TTS_DIR, name);
  if (t != null) {
    if (name !== 'plugin.yaml') { TTS.source = TTS.source === 'builtin copy' ? 'repo (build.js) + builtin copy (plugin.yaml)' : 'repo'; return t; }
    try { yaml.load(t); TTS.source = 'repo'; TTS.error = null; return t; } catch (e) { TTS.source = 'builtin copy'; TTS.error = `${e.reason || e.message} (line ${e.mark ? e.mark.line + 1 : '?'})`; }
  } else if (name === 'plugin.yaml') { TTS.source = 'builtin copy'; TTS.error = 'no plugins/tts/plugin.yaml'; }
  return ttsRead(TTS_FB, name);
};
const ttsManifest = () => { try { return yaml.load(ttsText('plugin.yaml')); } catch (_) { return null; } };
const ttsPlaceholder = () => (TTS.deployable ? null : ((ttsManifest() || {}).placeholder || null));
if (process.env.MOCK_TTS) {
  pluginList.push({
    id: TTS_ID, name: '语音合成', version: '0.1.0', kind: 'speech', description: '', author: '', enabled: true, builtin: { version: '0.1.0' }, gpu: 'required', vram_gb: 8,
    variants: [], settings_schema: [], settings: {}, tokens: [], web_ui: null, page: null, api: null, package: 'sig-tts', problems: [],
    get placeholder() { return ttsPlaceholder(); },
    files: { 'plugin.yaml': '', 'build.js': '' },
  });
}
/** Fills the plugin JSON of tts from its manifest (called by pluginView). pageShape drops keys it does not know (http, record, max_seconds): they are put back. */
function ttsView(p, out) {
  const mf = ttsManifest();
  if (!mf) return;
  ['name', 'version', 'kind', 'description', 'author', 'gpu', 'vram_gb', 'tokens'].forEach((k) => { if (mf[k] !== undefined) out[k] = mf[k]; });
  out.author = mf.author || '';
  out.builtin = { version: mf.version };
  out.placeholder = ttsPlaceholder();
  out.api = mf.api ? apiShape(mf.api) : null;
  if (mf.page) {
    const raw = JSON.parse(JSON.stringify(mf.page));
    out.page = pageShape(raw);
  } else out.page = null;
  out.package = `sig-tts-${crypto.createHash('sha1').update(ttsText('plugin.yaml') + '\u0000' + ttsText('build.js')).digest('hex').slice(0, 12)}`;
}
const ttsReady = (key) => { const i = (instances[key] || []).find((x) => x.plugin === TTS_ID); return i && i.phase === 'ready' ? i : null; };
function ttsDeploy(key, on) {
  const [a, s] = key.split('/');
  const list = instances[key] || (instances[key] = []);
  const at = list.findIndex((x) => x.plugin === TTS_ID);
  if (on) {
    const t = Date.now();
    const i = inst(a, s, TTS_ID, { variant: '', phase: 'ready', step: '运行中', started_at: t - 60000, ready_at: t - 30000, log: [[t - 60000, '开始部署「语音合成」'], [t - 30000, '「语音合成」已就绪']] });
    if (at >= 0) list.splice(at, 1);
    list.push(i);
    if (!agents[key]) agents[key] = { connected: true, installing: false, version: AGENT_VERSION, outdated: false };
  } else if (at >= 0) list.splice(at, 1);
  pushInstance(a, s, TTS_ID);
}
// ---------- a sine-tone WAV: 16-bit PCM mono, 16 kHz, 10 ms fades ----------
function ttsWav(seconds, freq) {
  const rate = 16000;
  const n = Math.max(1, Math.round(rate * seconds));
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  const fade = rate * 0.01;
  for (let i = 0; i < n; i += 1) {
    const g = Math.min(1, i / fade, (n - 1 - i) / fade);
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 9000 * g), 44 + i * 2);
  }
  return buf;
}
// ---------- the library, for audio: two reference voices with sidecars, one finished voice with params ----------
const TTS_META = (prompt, extra) => ({ v: 1, plugin: TTS_ID, mode: 'speak', prompt, voice: '小明.wav', emotion: { mode: 'none' }, speed: 1, lang: 'zh', segment_tokens: 120, interval_ms: 200, random: false, ...extra });
if (process.env.MOCK_TTS) {
  const seed = (p, mtime, seconds, freq, extra) => { const b = ttsWav(seconds, freq); bytes.set(p, b); library.push(libItem(p, mtime, { size: b.length, ...extra })); };
  seed('uploads/小明.wav', t0 - 6000, 6, 262, { title: '小明（温柔）', text: '大家好，我是小明，今天想和大家聊聊天。' });
  seed('uploads/小红.wav', t0 - 6100, 8, 330, { title: '小红（清亮）', text: '今天天气真好，我们一起出去走走吧。' });
  const gb = ttsWav(3, 392);
  bytes.set('generated/tts/gen/speak_20261212-100000-abc.wav', gb);
  library.push(libItem('generated/tts/gen/speak_20261212-100000-abc.wav', t0 - 4000, { size: gb.length, params: TTS_META('大家好，我是小明。欢迎来到语音合成。', { voice: '小明.wav' }) }));
}
// ---------- PUT /api/library/meta (§8.2): {path, title?, text?}; '' clears, a key not sent stays ----------
const libFind = (pth) => library.find((x) => x.path === pth) || pendingItems.find((x) => x.path === pth);
async function ttsLibraryMeta(req, res) {
  const b = await readJson(req);
  if (!b || typeof b.path !== 'string') return jerr(res, 400, '没有指定文件');
  const it = libFind(b.path);
  if (!it) return jerr(res, 400, '文件不存在');
  const len = (s) => Array.from(s).length;
  if (b.title !== undefined) {
    if (typeof b.title !== 'string') return jerr(res, 400, '名字要是文字');
    if (/[\r\n]/.test(b.title)) return jerr(res, 400, '名字只能写一行');
    if (len(b.title.trim()) > 80) return jerr(res, 400, '名字最多 80 个字');
  }
  if (b.text !== undefined) {
    if (typeof b.text !== 'string') return jerr(res, 400, '参考文本要是文字');
    if (len(b.text) > 2000) return jerr(res, 400, '参考文本最多 2000 个字');
  }
  if (b.title !== undefined) { const t = b.title.trim(); if (t) it.title = t; else delete it.title; }
  if (b.text !== undefined) { if (b.text.trim()) it.text = b.text; else delete it.text; }
  console.log('LIB META ' + JSON.stringify({ path: b.path, title: it.title, text: it.text }));
  push('library', { section: it.section, plugin: it.plugin, path: it.path });
  return send(res, 200, it);
}
// ---------- the fake service ----------
const ttsSegments = (text) => Math.max(1, Math.ceil(Array.from(text).length / 50));
const ttsDur = () => (TTS.hooks.slow > 0 ? TTS.hooks.slow : 3000);
const ttsView1 = (j) => ({ job: j.id, status: j.status, position: j.status === 'queued' ? j.position : 0, progress: j.progress, stage: j.stage, files: j.files, seconds: j.seconds, error: j.error });
function ttsTick() {
  const t = Date.now();
  const all = Array.from(TTS.jobs.values());
  let run = all.find((j) => j.status === 'running');
  if (!run) {
    run = all.filter((j) => j.status === 'queued').sort((x, y) => x.seq - y.seq)[0];
    if (run) {
      Object.assign(run, { status: 'running', started: t, dur: ttsDur(), stage: '合成第 1/' + run.segs + ' 段', position: 0 });
      const missing = !library.some((x) => x.path === `uploads/${run.req.voice}`);
      if (missing) Object.assign(run, { failAt: t + 800, failMsg: '参考音频还没传到机器上：过一会儿再试' });
      else if (TTS.hooks.fail === '1' || TTS.hooks.fail === 'always') { run.failAt = t + run.dur / 2; run.failMsg = '合成失败：mock 让它失败了（/mock/tts?fail）'; if (TTS.hooks.fail === '1') TTS.hooks.fail = null; }
    }
  }
  all.filter((j) => j.status === 'queued').sort((x, y) => x.seq - y.seq).forEach((j, i) => { j.position = (run ? 1 : 0) + i; });
  if (!run || run.status !== 'running') return;
  const el = t - run.started;
  if (run.failAt && t >= run.failAt) { Object.assign(run, { status: 'error', error: run.failMsg }); return; }
  const seg = run.dur / run.segs;
  run.progress = Math.min(1, el / run.dur);
  run.stage = `合成第 ${Math.min(run.segs, Math.floor(el / seg) + 1)}/${run.segs} 段`;
  if (run.cancelAt && t >= run.cancelAt) { Object.assign(run, { status: 'cancelled' }); return; }
  if (el >= run.dur) ttsFinish(run);
}
function ttsFinish(j) {
  const chars = Array.from(j.req.text).length;
  const seconds = Math.max(0.2, Math.min(20, (chars * 0.1) / (Number(j.req.speed) || 1)));
  const wav = ttsWav(seconds, 440 + (chars % 7) * 40);
  const rel = `${j.out}.wav`;
  TTS_FILES.set(rel, wav);
  TTS_WAV.set(rel.split('/').pop(), wav);
  Object.assign(j, { status: 'done', progress: 1, stage: '完成', files: [rel], seconds: Math.round(seconds * 10) / 10 });
  if (TTS.hooks.sync < 0) return;
  setTimeout(() => {
    const name = rel.split('/').pop();
    const waiting = rel.startsWith('gen/new/');
    const lp = `generated/${TTS_ID}/${rel}`;
    const it = libItem(lp, Math.floor(Date.now() / 1000), { size: wav.length, params: j.req.meta || null });
    if (!it.params) delete it.params;
    bytes.set(lp, wav);
    if (waiting) { pendingItems.push(it); pendingItems.forEach((x) => { if (x.name === name) x.size = wav.length; }); } else library.push(it);
    push('library', { section: 'generated', plugin: TTS_ID });
  }, TTS.hooks.sync);
}
setInterval(ttsTick, 100).unref();
const ttsVoices = () => library.filter((x) => x.section === 'uploads' && x.kind === 'audio').map((x) => ({ name: x.path.slice('uploads/'.length), title: x.title || x.name, text: x.text || '' }));
async function ttsService(req, res, key, rest, m) {
  const t = Date.now();
  TTS.hits.push(`${m} ${rest}`);
  if (!ttsReady(key)) return jerr(res, 503, '语音合成服务还没有就绪');
  if (rest === '/health' && m === 'GET') return send(res, 200, { ok: true });
  if (rest === '/voices' && m === 'GET') return send(res, 200, ttsVoices());
  if (rest === '/voices/names' && m === 'GET') return send(res, 200, ttsVoices().map((v) => v.name));
  if (rest === '/emotions' && m === 'GET') return send(res, 200, { items: [{ value: 'none', label: '跟参考音色一样' }, { value: 'audio', label: '照一段录音的情绪' }, { value: 'vector', label: '手动调八种情绪' }, { value: 'text', label: '用一句话描述' }] });
  if (rest === '/jobs' && m === 'POST') {
    const b = await readJson(req);
    TTS.last = b;
    if (TTS.hooks.fail === 'submit') { TTS.hooks.fail = null; return jerr(res, 500, '语音服务出错了（mock：fail=submit）'); }
    if (!b || typeof b.text !== 'string' || !b.text.trim()) return jerr(res, 400, '没有要读的文字');
    if (typeof b.voice !== 'string' || !b.voice) return jerr(res, 400, '没有参考音色');
    if (b.voice_text != null && typeof b.voice_text !== 'string') return jerr(res, 400, 'voice_text 要是字符串'); // reftext: optional 参考文本
    if (typeof b.out !== 'string' || !/^gen\/[^.\\]+$/.test(b.out) || b.out.includes('..')) return jerr(res, 400, 'out 要在 gen/ 下，不能带扩展名或 ..');
    TTS.seq += 1;
    const id = `j_${TTS.seq}${rnd(4)}`;
    const j = { id, seq: TTS.seq, status: 'queued', position: 0, progress: 0, stage: '排队中', files: [], seconds: null, error: null, req: b, out: b.out, segs: ttsSegments(b.text), created: t };
    TTS.jobs.set(id, j);
    ttsTick();
    return send(res, 202, { job: id, status: 'queued', position: j.position });
  }
  const jm = rest.match(/^\/jobs\/([^/]+)(\/cancel)?$/);
  if (jm) {
    const j = TTS.jobs.get(decodeURIComponent(jm[1]));
    if (!j) return jerr(res, 404, '没有这个任务');
    if (jm[2] && m === 'POST') {
      if (TTS.hooks.nocancel) return jerr(res, 404, 'not found');
      if (j.status === 'queued') j.status = 'cancelled';
      else if (j.status === 'running' && !j.cancelAt) { const seg = j.dur / j.segs; j.cancelAt = j.started + Math.min(j.segs, Math.floor((t - j.started) / seg) + 1) * seg; }
      return send(res, 200, { ok: true });
    }
    if (!jm[2] && m === 'GET') return send(res, 200, ttsView1(j));
  }
  const fm = rest.match(/^\/files\/(.+)$/);
  if (fm && (m === 'GET' || m === 'HEAD')) {
    const rel = fm[1].split('/').map(decodeURIComponent).join('/');
    const buf = TTS_FILES.get(rel);
    if (!buf) return jerr(res, 404, '没有这个文件');
    return sendBytes(req, res, buf, 'audio/wav');
  }
  return jerr(res, 404, 'mock: ' + rest);
}
function ttsState() {
  const aud = (x) => ({ path: x.path, section: x.section, name: x.name, size: x.size, mtime: x.mtime, title: x.title, text: x.text, params: x.params });
  return {
    source: TTS.source, yaml_error: TTS.error, listed: !!findPlugin(TTS_ID), deployable: TTS.deployable, placeholder: ttsPlaceholder(), hooks: TTS.hooks,
    ready: Object.keys(instances).filter(ttsReady), jobs: Array.from(TTS.jobs.values()).map((j) => ({ ...ttsView1(j), out: j.out, segs: j.segs, text: j.req.text })),
    library: library.filter((x) => x.kind === 'audio').map(aud), pending: pendingItems.filter((x) => x.kind === 'audio').map(aud),
    sidecars: Object.fromEntries(library.concat(pendingItems).filter((x) => x.kind === 'audio' && (x.params || x.title || x.text)).map((x) => [`${x.path}.json`, { v: 1, params: x.params, title: x.title, text: x.text }])),
    last: TTS.last, hits: TTS.hits.slice(-30),
  };
}
function ttsHook(q) {
  if (q('reset')) {
    TTS.hooks = TTS_DEFAULTS(); TTS.jobs.clear(); TTS.last = null; TTS.hits.length = 0; TTS.deployable = false;
    Object.keys(instances).forEach((k) => { if (instances[k].some((x) => x.plugin === TTS_ID)) ttsDeploy(k, false); });
    push('plugins', {});
  }
  if (q('fail') != null) TTS.hooks.fail = q('fail') === '0' ? null : q('fail');
  if (q('slow') != null) TTS.hooks.slow = Number(q('slow')) || 0;
  if (q('sync') != null) TTS.hooks.sync = Number(q('sync'));
  if (q('nocancel') != null) TTS.hooks.nocancel = q('nocancel') === '1';
  if (q('restart')) TTS.jobs.clear();
  if (q('deployable') != null) {
    const on = q('deployable') === '1';
    TTS.deployable = on;
    if (on) ttsDeploy(q('machine') || TTS_MACHINE0, true);
    else Object.keys(instances).forEach((k) => { if (instances[k].some((x) => x.plugin === TTS_ID)) ttsDeploy(k, false); });
    push('plugins', {});
  }
  return { hooks: TTS.hooks, deployable: TTS.deployable, source: TTS.source, ready: Object.keys(instances).filter(ttsReady) };
}
/** Returns true when the request was answered here. */
async function ttsDispatch(req, res, p, m, url, q) {
  if (p === '/mock/tts') { send(res, 200, ttsHook(q)); return true; }
  if (p === '/mock/tts/last') { send(res, 200, { last: TTS.last }); return true; }
  if (p === '/mock/ttsstate') { send(res, 200, ttsState()); return true; }
  if (p === '/api/library/meta' && m === 'PUT') { await ttsLibraryMeta(req, res); return true; }
  const tm = findPlugin(TTS_ID) && p.match(/^\/p\/([^/]+)\/([^/]+)\/tts(\/.*)?$/);
  if (tm) { await ttsService(req, res, `${decodeURIComponent(tm[1])}/${decodeURIComponent(tm[2])}`, tm[3] || '/', m); return true; }
  return false;
}

const server = http.createServer(async (req, res) => {
  req.url = NAMES.inn(req.url);
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;
  const q = (k) => url.searchParams.get(k);
  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify({ version: 'x', boot: 'mockboot', settings: settingsView() })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  // test hooks: start the verdicts over; change a deployment; send any event
  if (p === '/mock/pending') { pendingItems = makePending(Number(q('n') || 0)); return send(res, 200, { ok: true }); }
  if (p === '/mock/instance') {
    const key = `${q('account')}/${q('session')}`;
    const list = instances[key] || (instances[key] = []);
    const i = list.find((x) => x.plugin === q('plugin'));
    if (i) {
      if (q('phase')) i.phase = q('phase');
      if (q('progress')) i.progress = Number(q('progress'));
      if (q('step')) i.step = q('step');
      if (i.phase === 'ready') { i.ready_at = Date.now(); i.step = '运行中'; i.progress = null; }
      // a deployment that is ready has its agent connected (the deploy hook starts it installing)
      if (i.phase === 'ready' && agents[key] && !agents[key].connected) {
        agents[key] = { connected: true, installing: false, version: AGENT_VERSION, outdated: false };
        i.connected = true;
        push('agent', { account: q('account'), session: q('session'), agent: agents[key] });
      }
      i.log.push([Date.now(), `mock: ${i.phase}`]);
      pushInstance(q('account'), q('session'), q('plugin'));
    }
    return send(res, 200, { ok: !!i });
  }
  if (p === '/mock/comfy') return send(res, 200, comfyHook(q));
  if (p === '/mock/mosslegacy') { mossLegacy.on = q('on') === '1'; push('plugins', {}); return send(res, 200, { legacy: mossLegacy.on }); }
  // moss-image's build.js served with a syntax error (break=1) or as it is (break=0); a plugins event follows
  if (p === '/mock/buildjs') {
    if (q('break') != null) { mossBreak.on = q('break') === '1'; push('plugins', {}); }
    return send(res, 200, { broken: mossBreak.on, gets: FILE_GETS.slice(-20), box: BOX_HITS.slice(-5), uploads: Array.from(INPUT_FILES.keys()) });
  }
  // a machine is grabbed while the page is open: /mock/grab?account=default&name=grab-1&label=GPU%20T4 (a status event follows)
  if (p === '/mock/grab') {
    const st = statuses[q('account') || 'default'];
    st.machines.push({ name: q('name'), label: q('label') || 'GPU T4（高内存）', url: 'https://colab.research.google.com/tun/m/new', since: Date.now(), last_keepalive: Date.now(), keepalive_failures: 0, keepalive_active: true, next_keepalive_at: Date.now() + 5 * min });
    st.phase = 'holding';
    push('status', { account: q('account') || 'default', status: st });
    return send(res, 200, { ok: true });
  }
  if (p === '/mock/deploys') return send(res, 200, { deploys: DEPLOYS });
  if (await chatDispatch(req, res, p, m, url, q)) return;
  if (await ttsDispatch(req, res, p, m, url, q)) return; // stage 4
  if (p === '/mock/expandlog') return send(res, 200, { log: expandLog });
  if (p === '/mock/modelslog') return send(res, 200, { log: modelsLog });
  if (p === '/mock/settings') {
    if (q('auto_keep') != null) mockSettings = { ...mockSettings, auto_keep: q('auto_keep') === '1' };
    push('settings', settingsView());
    return send(res, 200, settingsView());
  }
  if (p === '/mock/push') { push(q('event'), JSON.parse(q('data') || '{}')); return send(res, 200, { ok: true }); }
  if (p.startsWith('/fonts/')) {
    const fp = FONT_DIRS.map((d) => path.join(d, path.basename(p))).find((f) => fs.existsSync(f));
    if (!fp) { res.writeHead(404); return res.end(); }
    const type = fp.endsWith('.css') ? 'text/css' : fp.endsWith('.ttf') ? 'font/ttf' : fp.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'font/woff2';
    res.writeHead(200, { 'Content-Type': type });
    return res.end(fs.readFileSync(fp));
  }
  if (p.startsWith('/api/')) {
    if (p === '/api/__report') { console.log('REPORT ' + decodeURIComponent(url.search.slice(1))); return send(res, 200, {}); }
    if (p === '/api/me') return send(res, 200, { user: 'admin' });
    if (p === '/api/meta') return send(res, 200, { gpu_models: ['T4', 'L4', 'G4', 'H100', 'A100'], tpu_models: ['v5e1', 'v6e1'], cli_version: 'Version: 0.8.1' });
    if (p === '/api/status') return send(res, 200, { accounts: accounts.map((a) => ({ account: a.id, status: statuses[a.id] || { phase: 'idle', grabbing: 0, machines: [] } })), version: 'x' });
    if (p === '/api/logs') return send(res, 200, { logs });
    if (p === '/api/usage') return send(res, 200, { interval_mins: usageInterval, accounts: accounts.map((a) => ({ account: a.id, usage: usage[a.id] || null })) });
    if (p === '/api/usage/settings') { usageInterval = (await readBody(req)).interval_mins; return send(res, 200, { interval_mins: usageInterval }); }
    if (p === '/api/webhook') { if (m === 'PUT') webhook = await readBody(req); return send(res, 200, webhook); }
    if (p === '/api/config') {
      // the task settings have no auth_mode: that is an account's (kept in here for its /credentials)
      if (m === 'PUT') { configs.default = { ...(await readBody(req)), auth_mode: configs.default.auth_mode }; console.log('PUT shared config'); }
      const { auth_mode: _own, ...task } = configs.default;
      return send(res, 200, SHOW.on ? SHOW.taskConfig(task) : task);
    }
    if (p === '/api/probe/settings') { if (m === 'PUT') probeCfg = await readBody(req); return send(res, 200, probeCfg); }
    if (p === '/api/settings' && m === 'GET') return send(res, 200, settingsView());
    if (p === '/api/settings' && m === 'PUT') {
      const b = await readBody(req);
      if (typeof b.auto_keep === 'boolean') mockSettings = { ...mockSettings, auto_keep: b.auto_keep };
      if (b.expand && typeof b.expand === 'object') {
        const c = b.expand; const e = { ...mockSettings.expand };
        if (c.kind != null) { const k = String(c.kind).trim().toLowerCase(); if (k !== 'openai' && k !== 'anthropic') return send(res, 400, { error: '接口只能是 OpenAI 兼容（openai）或 Anthropic（anthropic）' }); e.kind = k; }
        if (c.base_url != null) { const u = String(c.base_url).trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//.test(u)) return send(res, 400, { error: '接口地址要以 http:// 或 https:// 开头' }); e.base_url = u; }
        if (c.model != null) e.model = String(c.model).trim();
        if (c.api_key != null) e.api_key = String(c.api_key).trim();
        if (c.system != null) e.system = String(c.system).trim() === EXPAND_DEFAULT.trim() ? '' : String(c.system);
        mockSettings = { ...mockSettings, expand: e };
      }
      push('settings', settingsView());
      return send(res, 200, settingsView());
    }
    if (p === '/api/expand' && m === 'POST') {
      const b = await readBody(req);
      const prompt = String((b && b.prompt) || '').trim();
      if (!prompt) return send(res, 400, { error: '先写提示词' });
      const e = mockSettings.expand;
      if (!expandConfigured(e)) return send(res, 400, { error: '还没有配置外部模型：到「设置」里填好接口地址、模型名和密钥' });
      expandLog.push({ prompt, kind: e.kind, model: e.model, system: e.system || EXPAND_DEFAULT });
      await new Promise((r) => setTimeout(r, 300));
      return send(res, 200, { text: `A detailed picture of: ${prompt} (by ${e.model})` });
    }
    // 获取模型: with the card's interface, address and key, not saved; a key left out is the saved one
    if (p === '/api/expand/models' && m === 'POST') {
      const b = await readBody(req);
      const e = { ...mockSettings.expand };
      if (b.kind != null) { const k = String(b.kind).trim().toLowerCase(); if (k !== 'openai' && k !== 'anthropic') return send(res, 400, { error: '接口只能是 OpenAI 兼容（openai）或 Anthropic（anthropic）' }); e.kind = k; }
      if (b.base_url != null) { const u = String(b.base_url).trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//.test(u)) return send(res, 400, { error: '接口地址要以 http:// 或 https:// 开头' }); e.base_url = u; }
      if (b.api_key != null && String(b.api_key).trim()) e.api_key = String(b.api_key).trim();
      if (!e.base_url) return send(res, 400, { error: '先填接口地址' });
      if (!e.api_key) return send(res, 400, { error: '先填密钥' });
      modelsLog.push({ kind: e.kind, base_url: e.base_url, key: e.api_key });
      await new Promise((r) => setTimeout(r, 200));
      if (/nolist/.test(e.base_url)) return send(res, 400, { error: `这个接口不提供模型列表（${e.base_url}/models 返回 HTTP 404），请直接手填模型名` });
      if (/empty/.test(e.base_url)) return send(res, 200, { models: [] });
      return send(res, 200, { models: e.kind === 'anthropic' ? MOCK_ANTHROPIC_MODELS : MOCK_OPENAI_MODELS });
    }
    if (p === '/api/mcp' && m === 'GET') return send(res, 200, mcp);
    if (p === '/api/mcp' && m === 'PUT') { mcp = { ...mcp, ...(await readBody(req)) }; return send(res, 200, mcp); }
    if (p === '/api/mcp/token') { mcp.has_token = true; mcp.enabled = true; return send(res, 200, { token: 'cgm_9fK2xQ7LmP4vT8sR1wZ6yB3nD5hJ0cA2eG8uI4oM', settings: mcp }); }

    // ---------- plugins ----------
    if (p === '/api/plugins' && m === 'GET') return send(res, 200, pluginsView());
    if (p === '/api/plugins/machines') return send(res, 200, { machines: machinesView() });
    if (p === '/api/tokens') {
      if (m === 'PUT') {
        const b = await readBody(req);
        ['huggingface', 'civitai'].forEach((k) => { if (typeof b[k] === 'string') tokens[k] = b[k].trim(); });
        console.log('TOKENS ' + JSON.stringify(tokensView()));
        push('plugins', {});
      }
      return send(res, 200, tokensView());
    }
    if (p === '/api/plugins/install') {
      const ct = req.headers['content-type'] || '';
      const raw = await readRaw(req);
      const src = ct.startsWith('application/json') ? (JSON.parse(raw.toString('utf8') || '{}').url || '') : raw.toString('latin1');
      const overwrite = q('overwrite') === '1';
      console.log(`INSTALL ${ct.startsWith('application/json') ? 'url ' + src : 'zip ' + raw.length + ' bytes'} overwrite=${overwrite}`);
      if (/bad|BAD/.test(src)) {
        const problems = [
          { file: 'plugin.yaml', line: 4, column: 7, path: 'kind', message: '「kind」只能是 image、chat、speech、other 之一' },
          { file: 'plugin.yaml', line: 9, column: 3, path: 'variants[0].id', message: '变体 id 只能用小写字母、数字、- 和 _' },
        ];
        return send(res, 400, { error: 'plugin.yaml 第 4 行第 7 列，kind：「kind」只能是 image、chat、speech、other 之一（另有 1 处错误）', problems });
      }
      if (/moss-image|moss/.test(src)) {
        const pl = findPlugin('moss-image');
        if (pl && !overwrite) return send(res, 409, { error: `已经装了插件「moss-image」${pl.version}，要用 1.0.2 覆盖吗？`, id: 'moss-image', installed_version: pl.version, new_version: '1.0.2' });
        if (pl) { pl.version = '1.0.2'; pl.package = 'sig-moss-' + rid(); }
        push('plugins', {});
        return send(res, 200, { ok: true, id: 'moss-image', name: 'MOSS 生图', version: '1.0.2', replaced: !!pl });
      }
      if (!findPlugin('hello-plugin')) {
        pluginList.push({ id: 'hello-plugin', name: '你好插件', version: '0.1.0', kind: 'other', description: '上传来的示例插件。', author: '', enabled: true, builtin: null, gpu: 'none', vram_gb: 0, variants: [], settings_schema: [], settings: {}, tokens: [], web_ui: null, page: null, api: null, package: 'sig-hello', problems: [], files: { 'plugin.yaml': 'id: hello-plugin\nname: 你好插件\nversion: 0.1.0\nkind: other\n' } });
      }
      push('plugins', {});
      return send(res, 200, { ok: true, id: 'hello-plugin', name: '你好插件', version: '0.1.0', replaced: false });
    }
    if (p === '/api/plugins/deploy') {
      const b = await readBody(req);
      const pl = findPlugin(b.plugin);
      const key = `${b.account}/${b.session}`;
      const held = ((statuses[b.account] || {}).machines || []).find((x) => x.name === b.session);
      if (!held) return send(res, 400, { error: `这个账号没有持有机器 ${b.session}` });
      if (!pl || !pl.enabled) return send(res, 400, { error: '这个插件没有安装' });
      if (pl.placeholder) return send(res, 400, { error: `「${pl.name}」还不能部署：${pl.placeholder}` }); // stage 4 (§9.1)
      const missing = pl.settings_schema.find((s) => s.required && emptyValue(s, pl.settings[s.id]));
      if (missing) return send(res, 400, { error: `请先在「插件」页填好「${pl.name}」的设置「${missing.label}」` });
      if (pl.gpu === 'required' && !held.label.startsWith('GPU')) return send(res, 400, { error: `「${pl.name}」需要 GPU，这台机器（${held.label}）没有` });
      const variant = b.variant || autoVariant(pl, held.label, vramOf(held.label)[0]) || '';
      const vname = (pl.variants.find((v) => v.id === variant) || {}).name;
      const list = instances[key] || (instances[key] = []);
      const old = list.findIndex((x) => x.plugin === pl.id);
      if (old >= 0) list.splice(old, 1);
      if (!agents[key]) agents[key] = { connected: false, installing: true, version: null, outdated: false };
      list.push(inst(b.account, b.session, pl.id, { variant, phase: 'deploying', step: '等待代理程序', log: [[Date.now(), `开始部署「${pl.name}」${vname ? `（${vname}）` : ''}`]] }));
      console.log('DEPLOY ' + JSON.stringify(b));
      DEPLOYS.push(b);
      push('agent', { account: b.account, session: b.session, agent: agents[key] });
      pushInstance(b.account, b.session, pl.id);
      return send(res, 200, { message: `已开始在 ${b.session} 上部署「${pl.name}」` });
    }
    if (p === '/api/plugins/stop') {
      const b = await readBody(req);
      const list = instances[`${b.account}/${b.session}`] || [];
      const i = list.findIndex((x) => x.plugin === b.plugin);
      if (i < 0) return send(res, 400, { error: '这台机器上没有部署这个插件' });
      const [gone] = list.splice(i, 1);
      console.log('STOP ' + JSON.stringify(b));
      pushInstance(b.account, b.session, b.plugin);
      return send(res, 200, { message: `已停止 ${b.session} 上的「${gone.name}」` });
    }
    if (p === '/api/plugins/agent/restart') {
      const b = await readBody(req);
      const key = `${b.account}/${b.session}`;
      agents[key] = { ...(agents[key] || {}), connected: false, installing: true };
      push('agent', { account: b.account, session: b.session, agent: agents[key] });
      setTimeout(() => {
        agents[key] = { connected: true, installing: false, version: AGENT_VERSION, outdated: false };
        push('agent', { account: b.account, session: b.session, agent: agents[key] });
      }, 800);
      return send(res, 200, { message: `正在重启 ${b.session} 上的代理程序` });
    }
    if (p === '/api/plugins/log') {
      const key = `${q('account')}/${q('session')}`;
      const i = (instances[key] || []).find((x) => x.plugin === q('plugin'));
      const ag = agents[key];
      return send(res, 200, {
        panel: i ? i.log : [],
        machine: ag && ag.connected ? { setup: '▶ 安装 ComfyUI\nRequirement already satisfied: torch\n安装完成', service: 'Starting server\nTo see the GUI go to: http://127.0.0.1:8188', background: '' } : null,
      });
    }
    let pm = p.match(/^\/api\/plugins\/builtin\/([^/]+)$/);
    if (pm) {
      const id = decodeURIComponent(pm[1]);
      const d = dismissed.find((x) => x.id === id);
      if (d) {
        dismissed = dismissed.filter((x) => x.id !== id);
        if (!findPlugin(id)) pluginList.push({ id, name: d.name, version: d.version, kind: 'chat', description: '用 llama.cpp 跑一个对话模型（占位）。', author: '', enabled: true, builtin: { version: d.version }, gpu: 'optional', vram_gb: 8, variants: [], settings_schema: [], settings: {}, tokens: [], web_ui: null, page: null, api: null, package: 'sig-llama', problems: [], files: { 'plugin.yaml': `id: ${id}\nname: ${d.name}\nversion: ${d.version}\nkind: chat\n` } });
        push('plugins', {});
        return send(res, 200, { ok: true, version: d.version });
      }
      const pl = findPlugin(id);
      if (!pl || !pl.builtin) return send(res, 400, { error: '没有这个内置插件' });
      pl.version = pl.builtin.version;
      push('plugins', {});
      return send(res, 200, { ok: true, version: pl.version });
    }
    pm = p.match(/^\/api\/plugins\/([^/]+)(\/.*)?$/);
    if (pm) {
      const id = decodeURIComponent(pm[1]);
      const sub = pm[2] || '';
      const pl = findPlugin(id);
      if (!pl) return send(res, 400, { error: '插件没有安装' });
      if (sub === '' && m === 'PATCH') {
        const b = await readBody(req);
        if (runningAnywhere(id)) return send(res, 409, { error: '先在机器上停止它' });
        pl.enabled = !!b.enabled;
        push('plugins', {});
        return send(res, 200, { ok: true });
      }
      if (sub === '' && m === 'DELETE') {
        if (runningAnywhere(id)) return send(res, 409, { error: '先在机器上停止它' });
        pluginList.splice(pluginList.indexOf(pl), 1);
        if (pl.builtin) dismissed.push({ id, name: pl.name, version: pl.builtin.version });
        push('plugins', {});
        return send(res, 200, { ok: true });
      }
      if (sub === '/export') {
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${id}-${pl.version}.zip"` });
        return res.end(Buffer.from('PK\x05\x06' + '\0'.repeat(18), 'latin1'));
      }
      if (sub === '/files') return send(res, 200, Object.keys(pl.files).sort().map((fp) => { const text = pluginFile(pl, fp); return { path: fp, size: text == null ? 4096 : Buffer.byteLength(text), text: text != null }; }));
      if (sub === '/file') {
        const fp = q('path');
        if (m === 'GET') {
          const text = pluginFile(pl, fp);
          if (text == null) return send(res, 400, { error: fp in pl.files ? '不是文本文件，不能在面板里编辑' : '文件不存在' });
          FILE_GETS.push(`${id}/${fp}`);
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end(text);
        }
        if (m === 'PUT') {
          const text = (await readRaw(req)).toString('utf8');
          if (fp === 'plugin.yaml') {
            const lines = text.split('\n');
            const problems = [];
            lines.forEach((l, i) => {
              const k = l.indexOf('bad_key:');
              if (k >= 0) problems.push({ file: 'plugin.yaml', line: i + 1, column: k + 1, path: 'bad_key', message: '不认识的键「bad_key」（键名写错了吗？）' });
            });
            if (problems.length) return send(res, 400, { error: `plugin.yaml 第 ${problems[0].line} 行第 ${problems[0].column} 列，bad_key：${problems[0].message}`, problems });
          }
          pl.files[fp] = text;
          if (pl.id === 'moss-image' && (fp === 'plugin.yaml' || fp === 'build.js')) mossOverride[fp] = text;
          pl.package = 'sig-' + rid();
          console.log(`SAVE ${id}/${fp} ${text.length} chars`);
          Object.entries(instances).forEach(([key, list]) => list.forEach((i) => {
            if (i.plugin === id) { i.changed = true; const [a, s] = key.split('/'); pushInstance(a, s, id); }
          }));
          push('plugins', {});
          return send(res, 200, { ok: true });
        }
        if (m === 'DELETE') {
          if (fp === 'plugin.yaml') return send(res, 400, { error: 'plugin.yaml 不能删除' });
          delete pl.files[fp];
          if (pl.id === 'moss-image' && fp === 'build.js') mossOverride[fp] = null;
          push('plugins', {});
          return send(res, 200, { ok: true });
        }
      }
      if (sub === '/settings' && m === 'PUT') {
        const { values } = await readBody(req);
        console.log(`SETTINGS ${id} ${JSON.stringify(values)}`);
        for (const [k, v] of Object.entries(values || {})) {
          const s = pl.settings_schema.find((x) => x.id === k);
          if (!s) return send(res, 400, { error: `没有设置项「${k}」` });
          if (s.type === 'models') continue;
          if (s.type === 'secret') { if (typeof v === 'string') pl.settings[k] = { set: !!v.trim() }; continue; }
          if (v === null) { pl.settings[k] = s.default === undefined ? null : s.default; continue; }
          if (s.type === 'text' && s.pattern && typeof v === 'string' && v && !new RegExp(s.pattern).test(v)) return send(res, 400, { error: s.pattern_message || `「${s.label}」的格式不对` });
          if (s.type === 'number' && (typeof v !== 'number' || (s.min != null && v < s.min) || (s.max != null && v > s.max))) return send(res, 400, { error: `「${s.label}」超出范围` });
          pl.settings[k] = v;
        }
        push('plugins', {});
        return send(res, 200, { plugin: pluginView(pl) });
      }
      if (sub === '/models' && m === 'POST') {
        const b = await readBody(req);
        const s = pl.settings_schema.find((x) => x.id === b.setting && x.type === 'models');
        if (!s) return send(res, 400, { error: `没有 models 类型的设置项「${b.setting}」` });
        if (!/^https:\/\//.test(b.url || '')) return send(res, 400, { error: '只支持 https 链接' });
        const model = { id: rid(), url: b.url, folder: b.folder || s.default_folder, filename: `mock_${rid()}.safetensors`, name: 'Mock LoRA · v2', size: 228000000, base_model: 'MOSS Image', page: 'https://civitai.com/models/2', trained_words: ['mock-word', '<|artist|>someone<|/artist|>'] };
        pl.settings[s.id] = (pl.settings[s.id] || []).concat(model);
        console.log('MODEL ADD ' + JSON.stringify(b));
        push('plugins', {});
        return send(res, 200, { model });
      }
      const mm2 = sub.match(/^\/models\/([^/]+)$/);
      if (mm2 && m === 'DELETE') {
        const s = q('setting');
        const before = (pl.settings[s] || []).length;
        pl.settings[s] = (pl.settings[s] || []).filter((x) => x.id !== decodeURIComponent(mm2[1]));
        console.log('MODEL DEL ' + mm2[1]);
        push('plugins', {});
        return send(res, 200, { removed: pl.settings[s].length !== before });
      }
      return send(res, 404, { error: 'mock: ' + p });
    }

    // ---------- 素材库 ----------
    if (p === '/api/library') {
      const section = q('section') || '';
      const kind = q('kind') || '';
      const plugin = q('plugin') || '';
      const mine = q('mine') === '1';
      let list = library.filter((it) => (!section || it.section === section) && (!kind || it.kind === kind)
        && (!plugin || it.plugin === plugin) && (!mine || (it.section === 'generated' && it.path.split('/').slice(2).join('/').startsWith('gen/'))));
      list = list.sort((a, b) => b.mtime - a.mtime || (a.path < b.path ? 1 : -1));
      const off = Number(q('offset') || 0);
      const lim = Number(q('limit') || 60);
      return send(res, 200, { total: list.length, items: list.slice(off, off + lim) });
    }
    if (p === '/api/_hits') return send(res, 200, LIB_HITS);
    if (p === '/api/library/file' || p === '/api/library/thumb') {
      const fp = q('path');
      if (fp === 'generated/moss-image/gen/broken_00001_.png') { res.writeHead(404); return res.end(); }
      // validators like the server's: ETag from size + mtime (+ size kind), Last-Modified, immutable for a matching v
      const isThumb = p.endsWith('/thumb');
      const li = library.find((x) => x.path === fp);
      const mtime = li ? li.mtime : 0;
      if (isThumb && kindOf(fp) !== 'image') return send(res, 400, { error: '不是图片' });
      const body = isThumb ? sampleBytes(sampleOf(fp)) : fileBytes(fp);
      const etag = `"${body.length.toString(16)}-${mtime.toString(16)}${isThumb ? (q('size') === 'view' ? '-v' : '-t') : ''}"`;
      const modified = new Date(mtime * 1000).toUTCString();
      const cc = String(mtime) === q('v') ? 'private, max-age=31536000, immutable' : (isThumb ? 'private, max-age=604800' : 'private, max-age=3600');
      const inm = req.headers['if-none-match'];
      const ims = req.headers['if-modified-since'];
      const hit = { kind: isThumb ? 'thumb' : 'file', path: fp, size: q('size') || '', v: q('v') || '', cond: !!(inm || ims), range: req.headers.range || '', status: 200 };
      LIB_HITS.push(hit);
      const base = { 'ETag': etag, 'Last-Modified': modified, 'Cache-Control': cc };
      if (inm ? inm.split(',').some((t) => t.trim() === etag) : (ims && Date.parse(ims) >= mtime * 1000)) {
        hit.status = 304;
        res.writeHead(304, base);
        return res.end();
      }
      if (isThumb) {
        res.writeHead(200, { 'Content-Type': sampleType(sampleOf(fp)), ...base });
        return res.end(body);
      }
      if (SLOW) await sleep(SLOW);
      const ext = (fp.split('.').pop() || '').toLowerCase();
      const ir = req.headers['if-range'];
      if (ir && ir !== etag && ir !== modified) delete req.headers.range;
      const wrote = res.writeHead.bind(res);
      res.writeHead = (code, h) => wrote(code, { ...h, ...base });
      return sendBytes(req, res, body, fromFolder && kindOf(fp) === 'image' && !bytes.has(fp) ? sampleType(sampleOf(fp)) : TYPES[ext] || 'application/octet-stream'); // a JPEG sample keeps its type under a .png name
    }
    if (p === '/api/library/delete') {
      const b = await readBody(req);
      if (!b.paths || !b.paths.length) return send(res, 400, { error: '没有选文件' });
      library = library.filter((it) => !b.paths.includes(it.path));
      console.log('LIB DELETE ' + JSON.stringify(b.paths));
      const secs = new Set(b.paths.map((x) => x.split('/')[0]));
      secs.forEach((s) => push('library', { section: s }));
      return send(res, 200, { ok: true });
    }
    if (p === '/api/library/upload') {
      const body = await readRaw(req);
      let name = (q('name') || '').split(/[\\/]/).pop();
      if (!name) return send(res, 400, { error: '文件名不对' });
      if (library.some((it) => it.path === `uploads/${name}`)) { const dot = name.lastIndexOf('.'); name = dot > 0 ? `${name.slice(0, dot)}-2${name.slice(dot)}` : `${name}-2`; }
      const it = libItem(`uploads/${name}`, Math.floor(Date.now() / 1000), { size: body.length });
      bytes.set(it.path, body);
      library.push(it);
      console.log(`LIB UPLOAD ${it.path} ${body.length} bytes`);
      push('library', { section: 'uploads', path: it.path });
      return send(res, 200, it);
    }
    if (p === '/api/library/pending') {
      if (m === 'POST') {
        const b = await readBody(req);
        console.log('VERDICT ' + JSON.stringify(b));
        const kept = {};
        let waiting = 0;
        let discarded = 0;
        b.names.forEach((name) => {
          const i = pendingItems.findIndex((x) => x.name === name);
          if (i < 0) { waiting += 1; return; }
          const [it] = pendingItems.splice(i, 1);
          if (b.keep) {
            const lp = `generated/${b.plugin || "moss-image"}/gen/${name}`;
            kept[name] = lp;
            library.push({ ...it, path: lp, mtime: Math.floor(Date.now() / 1000) });
          } else discarded += 1;
        });
        push('library', { section: 'generated', plugin: b.plugin });
        return send(res, 200, { kept, discarded, waiting });
      }
      return send(res, 200, { items: pendingItems, decided: [] });
    }

    if (p === '/api/accounts' && m === 'GET') return send(res, 200, accounts);
    if (p === '/api/accounts' && m === 'POST') {
      const { name } = await readBody(req);
      const id = 'a' + rid();
      accounts.push({ id, name, auth_mode: 'oauth2', is_default: false }); configs[id] = baseCfg(); statuses[id] = { phase: 'idle', grabbing: 0, machines: [] };
      return send(res, 200, { id, accounts });
    }
    const mm = p.match(/^\/api\/accounts\/([^/]+)(\/.*)?$/);
    if (mm) {
      const id = decodeURIComponent(mm[1]); const sub = mm[2] || '';
      if (!accounts.some((a) => a.id === id)) return send(res, 404, { error: '账号不存在' });
      if (sub === '' && m === 'PATCH') { const { name } = await readBody(req); accounts.find((a) => a.id === id).name = name; return send(res, 200, { accounts }); }
      if (sub === '' && m === 'DELETE') { accounts = accounts.filter((a) => a.id !== id); return send(res, 200, { accounts }); }
      if (sub === '/probe') {
        const shift = Date.now() - now;
        if (id === 'default') {
          const g4 = probeSamples.map((s, i) => ({
            ...s, session: 'my-g4', ts: s.ts + shift, cpu: 2.6, cores: 48, load1: 1.2,
            mem_used: 72 * GiB, mem_total: 176.9 * GiB, disk_used: 58.7 * GiB, disk_total: 235.7 * GiB,
            gpus: [{ index: 0, name: 'NVIDIA RTX PRO 6000 Blackwell Server Edition', util: Math.min(100, 90 + 8 * Math.sin(i / 3)), mem_used: 39700, mem_total: 97887, temp: 61, power: 338 }],
          }));
          return send(res, 200, { held: statuses.default.machines.map((x) => x.name), interval_secs: probeCfg.interval_secs, external_forget_secs: 300, machines: [
            { session: 'grab-1765341021', external: false, installed: true, installing: false, error: null, installed_at: now - 3600000, samples: probeSamples.map((s) => ({ ...s, ts: s.ts + shift })) },
            { session: 'my-g4', external: true, installed: true, installing: false, error: null, installed_at: now - 7200000, samples: g4 },
          ] });
        }
        return send(res, 200, { held: [], interval_secs: 15, external_forget_secs: 300, machines: [] });
      }
      if (sub.startsWith('/metrics')) {
        if (m === 'DELETE') return send(res, 200, { ok: true });
        const range = q('range') || '1h';
        const P = { '1h': [3600, 15], '6h': [21600, 60], '24h': [86400, 300], '3d': [259200, 900], '7d': [604800, 1800], '30d': [2592000, 7200] }[range];
        const end = Date.now(); const bms = P[1] * 1000; const start = Math.floor((end - P[0] * 1000) / bms) * bms;
        const points = [];
        for (let t = start; t <= end; t += bms) {
          const age = (end - t) / 3600e3;
          let session = null;
          if (age < 3) session = 'my-g4'; else if (age > 3.5 && age < 7) session = 'grab-1765341021';
          if (!session || id !== 'default') continue;
          const want = q('session') || 'my-g4';
          if (session !== want) continue;
          const k = t / 600e3;
          const gpu = session === 'my-g4' ? Math.min(100, 88 + 9 * Math.sin(k)) : Math.max(0, 55 + 30 * Math.sin(k / 2));
          points.push({ t, gpu: +gpu.toFixed(1), vram: session === 'my-g4' ? 40.6 + Math.sin(k / 3) : 70 + 10 * Math.sin(k / 4), cpu: +(3 + 2 * Math.sin(k * 2)).toFixed(1), mem: session === 'my-g4' ? 40.7 : 54 + 3 * Math.sin(k), disk: session === 'my-g4' ? 24.9 : 21.5, n: 4, session });
        }
        const sessions = id === 'default' ? [{ name: 'grab-1765341021', gpu: 'NVIDIA A100-SXM4-40GB', from: end - 7 * 3600e3, to: end - 3.5 * 3600e3 }, { name: 'my-g4', gpu: 'NVIDIA RTX PRO 6000 Blackwell Server Edition', from: end - 3 * 3600e3, to: end }].filter((s) => s.to >= start) : [];
        return send(res, 200, { series: { range, selected: id === 'default' ? (q('session') || 'my-g4') : null, start, end, bucket_ms: bms, points, sessions }, storage: id === 'default' ? { bytes: 3567000, oldest_day: '2026-12-10' } : { bytes: 0, oldest_day: null } });
      }
      if (sub === '/probe/install') return send(res, 200, { ok: true, message: '探针已安装' });
      if (sub === '/exec' && m === 'GET') return send(res, 200, { execs: Object.values(execs[id] || {}) });
      if (sub === '/held/keepalive') {
        const b = await readBody(req);
        const held = (statuses[id].machines || []).find((x) => x.name === b.name);
        if (held) { held.keepalive_active = !!b.on; held.next_keepalive_at = b.on ? Date.now() + 5 * min : null; }
        return send(res, 200, { ok: true });
      }
      if (sub === '/held/release') {
        const b = await readBody(req);
        statuses[id].machines = (statuses[id].machines || []).filter((x) => x.name !== b.name);
        if (!statuses[id].machines.length) statuses[id].phase = 'idle';
        delete instances[`${id}/${b.name}`];
        delete agents[`${id}/${b.name}`];
        push('status', { account: id, status: statuses[id] });
        return send(res, 200, { ok: true, message: '已释放机器 ' + b.name });
      }
      if (sub === '/exec' && m === 'POST') {
        const b = await readBody(req);
        const run_id = Date.now();
        execs[id] = execs[id] || {};
        execs[id][b.session] = { run_id, lang: b.lang, code: b.code, source: 'web', session: b.session, started_at: Date.now(), timeout_secs: b.timeout_secs, running: false, output: 'hello from colab' + String.fromCharCode(10), result: { ok: true, exit_code: 0, timed_out: false, cancelled: false, duration_ms: 1234 } };
        return send(res, 200, { run_id, exec: execs[id][b.session] });
      }
      if (sub === '/usage/refresh') { usage[id] = { ...(usage[id] || {}), updated_at: Date.now() }; return send(res, 200, { usage: usage[id] }); }
      if (sub === '/credentials') return send(res, 200, { auth_mode: configs[id] ? configs[id].auth_mode : 'oauth2', adc: id === 'awork1234' ? { type: 'authorized_user', account: '' } : null });
      if (sub === '/oauth') return send(res, 200, { flow: null });
      if (sub === '/sessions') return send(res, 200, { ok: true, output: id === 'default' ? 'NAME              ACCELERATOR  SHAPE     STATUS\ngrab-1765341021   A100         highmem   RUNNING' : '', summary: '' });
      if (sub === '/usage') return send(res, 200, { ok: true, output: 'Compute units balance: 243.17', summary: '' });
      // grabbing: the account's status changes and is pushed, as on the panel
      if (sub === '/task/start' && m === 'POST') {
        const st = statuses[id];
        if (st.grabbing > 0) return send(res, 409, { error: '这个账号已经在抢机了' });
        if ((st.machines || []).length && q('another') !== 'true') return send(res, 409, { error: '已经持有机器：要再抢一台请确认' });
        Object.assign(st, { phase: 'grabbing', grabbing: 1, round: 1, attempts: 0, current_try: null, next_attempt_at: Date.now() + 30000, started_at: Date.now(), last_error: null });
        push('status', { account: id, status: st });
        return send(res, 200, { ok: true });
      }
      if (sub === '/task/stop' && m === 'POST') {
        const st = statuses[id];
        Object.assign(st, { grabbing: 0, phase: (st.machines || []).length ? 'holding' : 'idle', current_try: null, next_attempt_at: null });
        push('status', { account: id, status: st });
        return send(res, 200, { ok: true });
      }
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  }
  // the plugins' own pages: the MOSS-Image plugin's ComfyUI answers like one
  const cm = p.match(/^\/p\/([^/]+)\/([^/]+)\/([^/]+)(\/.*)?$/);
  if (cm) {
    const rest = cm[4] || '/';
    if (!COMFY_PLUGINS.has(cm[3])) return send(res, 503, { error: `这台机器上还没有部署「${cm[3]}」：在「创作」页的「插件」里部署` });
    if (rest === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<!DOCTYPE html><title>ComfyUI</title><h1>fake ComfyUI</h1>'); }
    const api = rest.startsWith('/api/') ? rest.slice(4) : rest;
    if (api === '/models/loras') return send(res, 200, ['moss_image_edit_lora_rank_64_bf16.safetensors', 'moss_image_color_depth_control.safetensors', 'style21-lokr-f8-step18500-comfy.safetensors']);
    if (api === '/models/diffusion_models') return send(res, 200, ['moss_image_sft_bf16.safetensors', 'moss_image_sft_int8_convrot.safetensors']);
    if (api === '/models/text_encoders') return send(res, 200, ['Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors', ...(comfyHooks.encoders > 1 ? ['qwen3.5_9b_int8_convrot.safetensors'] : [])]);
    if (api === '/models/vae') return send(res, 200, ['flux2-vae.safetensors', 'flux2-vae_small.safetensors']);
    // the lists ComfyUI 0.48 on the L4 gave on 2026-12-12
    if (api === '/object_info/KSampler') return send(res, 200, { KSampler: { input: { required: { sampler_name: ['euler euler_cfg_pp euler_ancestral euler_ancestral_cfg_pp heun heunpp2 exp_heun_2_x0 exp_heun_2_x0_sde dpm_2 dpm_2_ancestral lms dpm_fast dpm_adaptive dpmpp_2s_ancestral dpmpp_2s_ancestral_cfg_pp dpmpp_sde dpmpp_sde_gpu dpmpp_2m dpmpp_2m_cfg_pp dpmpp_2m_sde dpmpp_2m_sde_gpu dpmpp_2m_sde_heun dpmpp_2m_sde_heun_gpu dpmpp_3m_sde dpmpp_3m_sde_gpu ddpm lcm ipndm ipndm_v deis cfgpp_ud10_ab res_multistep res_multistep_cfg_pp res_multistep_ancestral res_multistep_ancestral_cfg_pp gradient_estimation gradient_estimation_cfg_pp er_sde seeds_2 seeds_3 sa_solver sa_solver_pece ddim uni_pc uni_pc_bh2'.split(' ')], scheduler: ['simple sgm_uniform karras exponential ddim_uniform beta normal linear_quadratic kl_optimal'.split(' ')] } } } });
    if (api === '/object_info/LoadMoGeModel') return send(res, 200, { LoadMoGeModel: { input: { required: { model_name: [[]] } } } });
    if (/^\/(queue|interrupt|history|prompt)(\/|$)/.test(api)) {
      const handled = await comfyHttp(req, res, comfyOf(decodeURIComponent(cm[1]), decodeURIComponent(cm[2]), cm[3]), api, m, url);
      if (handled !== null) return handled;
    }
    if (api === '/upload/image') {
      // the multipart's file name and subfolder, like ComfyUI; the bytes are kept for /view?type=input
      const raw = await readRaw(req);
      const text = raw.toString('latin1');
      const fname = (/name="image"; filename="([^"]*)"/.exec(text) || [])[1] || 'cg_uploaded.png';
      const sub = (/name="subfolder"\r\n\r\n([^\r]*)\r\n/.exec(text) || [])[1] || '';
      const name = Buffer.from(fname, 'latin1').toString('utf8');
      const start = text.indexOf('\r\n\r\n', text.indexOf('filename="')) + 4;
      const end = text.indexOf('\r\n--', start);
      INPUT_FILES.set(sub ? `${sub}/${name}` : name, raw.subarray(start, end > start ? end : raw.length));
      console.log(`UPLOAD ${sub ? `${sub}/` : ''}${name} ${end - start} bytes`);
      return send(res, 200, { name, subfolder: sub, type: 'input' });
    }
    // an input uploaded here comes back with its bytes; any other name answers as before (a sample picture)
    const inKey = q('subfolder') ? `${q('subfolder')}/${q('filename')}` : q('filename');
    if (api.startsWith('/view') && q('type') === 'input' && INPUT_FILES.has(inKey)) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(m === 'HEAD' ? undefined : INPUT_FILES.get(inKey));
    }
    if (api.startsWith('/view')) {
      const vf = q('filename') || '';
      const sn = q('type') === 'output' && /^[a-z0-9]+_/i.test(vf) && vf.endsWith('_00001_.png') ? sampleOf(vf) : vf.includes('2') ? 'lora_with.png' : 'lora_without.png';
      res.writeHead(200, { 'Content-Type': sampleType(sn) }); return res.end(sampleBytes(sn));
    }
    return send(res, 404, { error: 'mock: ' + api });
  }
  // the build box's frame: its own headers, as src/web.rs sends them (BUILDBOX_CSP, byte for byte)
  if (p === '/buildbox.html') {
    const fpb = path.join(STATIC, 'buildbox.html');
    if (!fs.existsSync(fpb)) { res.writeHead(404); return res.end(); }
    BOX_HITS.push(req.url);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': BUILDBOX_CSP, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
    return res.end(fs.readFileSync(fpb));
  }
  const file = p === '/' ? 'index.html' : p.slice(1);
  // MOCK_WEB_DIST: its files first (its index.html always), static/ for what it does not have (vendor/, guide.html)
  const fromWeb = WEB_DIST && (file === 'index.html' || fs.existsSync(path.join(WEB_DIST, file)));
  const root = fromWeb ? WEB_DIST : STATIC;
  const fp = path.join(root, file);
  if (!fp.startsWith(root) || !fs.existsSync(fp)) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(fp, 'utf8');
  if (file === 'index.html') body = body.replace('<body>', '<body>' + early).replace('</body>', late + '</body>');
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' };
  res.writeHead(200, { 'Content-Type': types[path.extname(fp)] || 'text/plain' });
  res.end(body);
});
server.on('upgrade', comfyUpgrade);
const MOCK_PORT = Number(process.env.MOCK_PORT) || 18080;
server.listen(MOCK_PORT, "127.0.0.1", () => console.log("mock on " + MOCK_PORT));
