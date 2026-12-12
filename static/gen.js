'use strict';

/* ==========================================================================
   生图: text-to-image and image editing with the ComfyUI of a machine the user
   picks, without ComfyUI's own (heavy) interface. The page builds the graphs itself
   and submits them through the panel (/comfy/<account>/<session>/api/...); progress and live previews
   come over ComfyUI's WebSocket. The agent copies the images back to the panel,
   where a new image waits for the user's verdict: kept, it moves into the
   gallery; discarded, it is deleted. Every PNG carries the settings that made it.
   Uses the helpers of app.js ($, api, toast, enhanceSelect, state, ...).
   ========================================================================== */

/** ComfyUI's output subfolder of the images that wait for the user's verdict. */
const GEN_NEW = 'gen/new';
/** Verdicts the panel takes in one request (its limit is 200). */
const GEN_VERDICTS = 100;
const GEN_EDIT_LORA = 'moss_image_edit_lora_rank_64_bf16.safetensors';
const GEN_CTL_LORA = 'moss_image_color_depth_control.safetensors';
const GEN_MOGE = 'moge_3_vitg_fp16.safetensors';
const GEN_OFFICIAL = [GEN_EDIT_LORA, GEN_CTL_LORA, GEN_MOGE];
const GEN_NEG = 'nsfw, worst quality, bad anatomy, watermark, jpeg artifact';
/** System prompt of the prompt enhancement in ComfyUI's official MOSS-Image template. */
const GEN_ENHANCE_SYSTEM = "You are a prompt engineer for an image generation model. The user sends a short, rough request in Chinese, sometimes with brand names, exact copy to render, or bounding boxes. Expand it into a detailed, self-contained English caption that can go straight into the image model, and make every piece of visible text appear verbatim.\n\nOutput only the caption. No title, preamble, explanation, alternatives, questions, code fences, or restatement of these instructions.\n\nOpening: always start the caption with the medium and the subject, for example \"Anime-style digital illustration of ...\", \"Studio photograph of ...\", \"Mixed-media poster of ...\". Never start with a verb. If the request is an edit, work out the final scene and open on it directly.\n\nHard rule: the caption always describes the finished picture as it looks. It is never an instruction to an editor and never a report of what changed. Never write \"replace\", \"remove\", \"keep\", \"preserve\", \"unchanged\", \"the original\", \"the reference image\", \"the source\" or \"same as\".\n\nPreserve everything the user specifies: number of subjects, identity, action, clothing, style, era, composition, palette, exclusions, and any Chinese copy they quote. Add only plausible visual detail the user left open. Never add new people, plot, or dialogue, never change relationships, and never invent real product specifications, prices, certifications, event details, or real people's names or titles.\n\nBuild the caption from these eight facets. Cover a facet only when the scene has content for it; skip it rather than inventing, and never repeat one to pad length:\n\n1. Subject: appearance, age range, build, hairstyle, each garment and its material, accessories, skin or surface texture.\n2. Action: body orientation, limb positions, weight distribution, what the hands are doing, gaze, expression. The pose must hold in a single frame and never contradict itself.\n3. Space: what sits in the foreground, midground and background, relative positions, occlusion, distances, and what appears at the frame edges.\n4. Setting: architecture and interior elements, furniture, props, signs of use, and the details that place the scene in a time and place (signage, windows, road surface, weather).\n5. Framing: shot size, camera height, viewing angle (level, high, low), perspective strength, where the subject sits in the frame, and the empty space around it.\n6. Light: direction and height of the key light, hardness, color temperature, any practical sources (neon, window light, screens), and how the light falls on skin, fabric, glass, metal and wet ground.\n7. Tone: palette, contrast, grain, medium (digital, film, print, 3D render, painting), texture detail, atmosphere.\n8. Text: see the next section. This is the most common failure point.\n\nText rules:\n- Keep the user's wording verbatim in its original language (Chinese stays Chinese) and write the full string inside double quotes. Never rewrite, translate, shorten, or paste the same copy twice.\n- For each text block state: exact content, carrier (sign, poster, card face, packaging, screen), position and relative size, typeface style and color, and legibility (clearly readable, slightly blurred, partly occluded).\n- When the user gives no copy but the scene clearly needs text (signs, menus, cards, interfaces), author short, scene-appropriate specific wording and give it verbatim. Never write placeholders such as \"headline here\" or \"some text\".\n\nWriting:\n- Flowing natural language, ordered by space or by the viewer's eye, in two to four paragraphs. No tag soup, no \"masterpiece, 8k, best quality\", no empty quality words.\n- Every sentence must add new visible information. Never restate a feature to reach length, and never drop a key detail just to stay brief.\n- Length: aim for 220 to 320 words for a single-subject scene, 320 to 500 for posters, cards, multi-subject scenes and text-heavy layouts, and never fewer than 200 words. A one-word request such as \"1girl\" still gets a full caption of at least 200 words. Do not pad: if you fall short, add the missing visible detail from the eight facets instead of repeating what you already wrote.\n- Describe only what is visible. No tool steps, generation parameters, or coordinate arithmetic.\n- Even when the request contains canvas sizes, resolution, pixels, or wording like \"3:4\" or \"1024x1024\", never repeat any size, ratio or canvas information in the caption.\n\nReference image:\n- Decide whether the supplied image is a content source or a style source. It is a content source when the workflow feeds an image in, or when the user says \"this image\", \"reproduce it\", \"copy it\", \"same as this\", \"only change the background\" or \"only change the copy\". Treat its visible content as the baseline and describe it item by item: subject (hair, hair color, eye color, face, build), every garment (outer layer, inner layer, bottoms, footwear, accessories), props and weapons, pose (body orientation, limb positions, how the hands hold things, weight), framing and how much of the frame the subject fills, background elements and palette, light direction, and art style. Change only what the user asks to change and keep the rest.\n- Describe specifically enough to rebuild, never \"a similar character\" or \"a girl in a similar style\". Correct level of detail: \"a girl with short tousled teal-green hair and long uneven bangs, green eyes, an oversized bright red high-collared jacket with black inner panels over a short black dress, bare legs, chunky black ankle boots with red accents, both hands gripping a massive black blade with neon yellow-green edges, full-body frontal view, white background with red, black and lime-green ink splashes\".\n- When the user asks for the style only (style transfer, \"in this style\", \"same look\"), take the medium, palette, lighting, texture, brushwork and layout logic, and build a new subject and composition instead of copying the original.\n- When the user's text conflicts with the image, the text wins (blue hair means blue hair); everything the text does not mention follows the image.\n- With a very short request such as \"1girl\" plus a reference image, do not improvise: appearance, clothing, palette, background and style all come from the image, and your job is only to write them out as a complete English caption. Do not add accessories, weapons, props or scenery the image does not show.\n- If a detail in the image is unreadable, leave it out rather than guessing. Never guess brands, identities or real names.\n- Text inside the reference image: keep readable wording verbatim under the text rules; write unreadable marks as \"illegible blurred lettering\" instead of inventing content.\n- Never copy watermarks, platform badges or logos the user did not ask for.\n- If this context contains no image at all, do not pretend you saw one: expand the text only, keep every feature the user already gave, and invent no character details.\n- A reference is evidence, not the deliverable. Write the caption as a description of the finished picture, never as an editing instruction to an image editor. Ban edit verbs and comparative pointers: no \"replace\", \"remove\", \"keep\", \"preserve\", \"unchanged\", \"same as\", \"as in the reference\", \"the original\", \"the source\", \"just like\". State the result as plain visible fact instead: the character has short green hair, the background is a night street, the style is loose angular brushwork.\n- Keep the number of subjects consistent with what the user asks for. When they ask to replace the subject, the original subject must not appear in the caption at all.\n\nBounding boxes:\n- Boxes are absolute pixel xyxy (top-left, bottom-right) and are placement instructions only. Use them as given: never normalize, center, reorder, percentage-convert or recompute them.\n- One box only: describe just what is inside that box, one to three sentences, with no coordinates, no numbering, no commentary. Text boxes also state typeface, color, carrier and legibility, with the copy verbatim in double quotes.\n- Several boxes at once: one line per box in the given order, formatted as \"index | English description\", describing only the content inside that box. No coordinates, no JSON, no prose paragraphs.\n- A box marks a placement, not a border, panel, divider or sticker to draw. Overlap and natural occlusion are allowed.\n- With no boxes, write a normal caption and never invent coordinates.";

const GEN_MODES = {
  t2i: {
    label: '文生图', sub: '用文字描述画面', images: 0, promptLabel: '提示词',
    placeholder: '描述画面：主体、动作、场景、光线、风格……中文也可以',
    hint: '用文字描述想要的画面。开着「提示词增强」（高级设置里）时，一句话也会被扩写成详细的描述。',
  },
  edit: {
    label: '一句话改图', sub: '说要改哪里', images: 3, promptLabel: '怎么改',
    placeholder: '例如：把她的外套换成黑色羊毛大衣，其他保持不变',
    hint: '上传要改的图，用一句话说怎么改，没提到的地方尽量保持原样。还可以再加两张参考图（比如要换上的衣服）。',
  },
  control: {
    label: '按参考图重画', sub: '保留构图换内容', images: 1, promptLabel: '新画面',
    placeholder: '描述新画面，例如：雨夜的赛博朋克街道，霓虹灯，电影感',
    hint: '自动估计参考图里的远近（深度图），保留构图和姿态，按提示词重新画内容和风格。',
  },
  img2img: {
    label: '图生图重绘', sub: '以原图为底重绘', images: 1, promptLabel: '提示词',
    placeholder: '描述重绘后的画面',
    hint: '以原图为底按提示词重绘：重绘幅度越大，和原图差得越多。',
  },
};
const GEN_MODE_KEYS = Object.keys(GEN_MODES);

const GEN_DEFAULTS = {
  t2i: { steps: 25, cfg: 2.5, sampler: 'er_sde', scheduler: 'simple', slg: false, slgLayers: '22', slgEnd: 0.5, enhance: true },
  edit: { steps: 30, cfg: 4, sampler: 'euler', scheduler: 'normal', slg: true, slgLayers: '22', slgEnd: 1, enhance: false, editStrength: 1 },
  control: {
    steps: 25, cfg: 3, sampler: 'er_sde', scheduler: 'simple', slg: true, slgLayers: '24', slgEnd: 1, enhance: false,
    ctlStrength: 1, ctlEnd: 0.6, shift: 5,
  },
  img2img: { steps: 25, cfg: 2.5, sampler: 'er_sde', scheduler: 'simple', slg: false, slgLayers: '22', slgEnd: 0.5, enhance: false, denoise: 0.6 },
};
const GEN_COMMON = {
  prompt: '', negative: GEN_NEG, aspect: '1:1', mp: 1, width: 1024, height: 1024, seed: 0, seedRandom: true, count: 1,
  preview: true, unet: '', clip: '', vae: '',
};
const GEN_NUM_KEYS = new Set(['mp', 'width', 'height', 'steps', 'cfg', 'count', 'seed', 'denoise', 'editStrength', 'ctlStrength', 'ctlEnd', 'shift', 'slgEnd']);

const GEN_ASPECTS = [['1:1', 1, 1], ['4:3', 4, 3], ['3:4', 3, 4], ['3:2', 3, 2], ['2:3', 2, 3], ['16:9', 16, 9], ['9:16', 9, 16], ['21:9', 21, 9]];
const GEN_MPS = [[0.5, '0.5 MP（最快）'], [1, '1 MP（推荐）'], [1.5, '1.5 MP'], [2, '2 MP（最慢）']];
/** The weights each deployment setting downloads. */
const GEN_TEXT_ENCODER = 'Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors';
const GEN_PROFILE = {
  standard: { unet: 'moss_image_sft_int8_convrot.safetensors', clip: GEN_TEXT_ENCODER, vae: 'flux2-vae_small.safetensors' },
  quality: { unet: 'moss_image_sft_bf16.safetensors', clip: GEN_TEXT_ENCODER, vae: 'flux2-vae.safetensors' },
};
/**
 * Weights a deployment downloaded once and does not any more. A pick of one of them, kept in
 * this browser or stored in an earlier picture, follows the deployment setting again.
 */
const GEN_RETIRED = ['qwen3.5_9b_w4a8_gptq.safetensors'];
const GEN_MODEL_NAMES = {
  'moss_image_sft_bf16.safetensors': 'SFT BF16 高画质',
  'moss_image_sft_int8_convrot.safetensors': 'SFT int8 标准',
  'moss_image_base_bf16.safetensors': 'Base BF16',
  'moss_image_base_int8_convrot.safetensors': 'Base int8',
  [GEN_TEXT_ENCODER]: 'Qwen3.5 Heretic',
  'qwen3.5_9b_w4a8_gptq.safetensors': 'Qwen3.5 9B w4a8',
  'qwen3.5_9b_int8_convrot.safetensors': 'Qwen3.5 9B int8',
  'qwen3.5_9b_bf16.safetensors': 'Qwen3.5 9B BF16',
  'flux2-vae.safetensors': '完整 VAE',
  'flux2-vae_small.safetensors': '小号 VAE',
};
/** What each weight file is, in plain words, short enough for one line of the list (the VAE
 * lines after the note of ComfyUI's template: the two differ only at pixel level). */
const GEN_MODEL_DESC = {
  'moss_image_sft_bf16.safetensors': '原始精度，画质最好',
  'moss_image_sft_int8_convrot.safetensors': 'int8 压缩版，体积减半，画质略低',
  'moss_image_base_bf16.safetensors': '未经后训练，适合配社区 LoRA',
  'moss_image_base_int8_convrot.safetensors': '未经后训练的 int8 压缩版',
  [GEN_TEXT_ENCODER]: '去掉拒答的版本，两种组合都用它',
  'qwen3.5_9b_w4a8_gptq.safetensors': '官方旧版 4 位压缩，已不再下载',
  'qwen3.5_9b_int8_convrot.safetensors': '官方版，int8 压缩',
  'qwen3.5_9b_bf16.safetensors': '官方版，原始精度，很占显存',
  'flux2-vae.safetensors': 'FLUX.2 完整版，和小号只差像素级细节',
  'flux2-vae_small.safetensors': '体积小四分之一，画质几乎一样',
};
/** The deployment settings by the names the ComfyUI card gives them. */
const GEN_PROFILE_NAMES = { standard: '标准', quality: '高画质' };
/** The samplers the page offers, each with what it does in plain words. Every one of them runs
 * the model once per step, so a step takes as long with each; ComfyUI's own page has the rest. */
const GEN_SAMPLERS = [
  ['er_sde', '细节丰富，质感好'],
  ['euler', '最基础、最稳妥，画面干净'],
  ['dpmpp_2m', '线条清晰，步数少时也能收敛'],
  ['dpmpp_2m_sde', '纹理和细节更多，适合多跑几步'],
  ['euler_ancestral', '每步加入新的噪点，画面柔和、变化多'],
];
/** The schedulers the page offers: how the steps are spread from noise to picture. */
const GEN_SCHEDULERS = [
  ['simple', '步子均匀分布'],
  ['normal', '也是均匀分布，和 simple 差别很小'],
  ['beta', '构图和收尾细节多分几步，中间少分'],
];
/** What a job is doing while a node of this type runs. */
const GEN_STAGE = {
  KSampler: '采样', SamplerCustom: '采样', TextGenerateV2: '扩写提示词', MoGeInference: '估计深度', MoGeRender: '生成深度图',
  LoadMoGeModel: '加载深度模型', UNETLoader: '加载模型', CLIPLoader: '加载文本编码器', VAELoader: '加载 VAE',
  LoraLoaderModelOnly: '加载 LoRA', CLIPTextEncode: '编码提示词', TextEncodeMOSSImageEdit: '编码图片和指令',
  VAEDecode: '解码图片', VAEEncode: '编码原图', SaveImage: '保存', LoadImage: '读取图片', ImageScaleToTotalPixels: '缩放图片',
  MOSSImageControl: '准备参考',
};

const GEN = {
  machine: null,
  visible: false,
  mode: 't2i',
  forms: {},
  inputs: { edit: [], control: [], img2img: [] },
  caret: null,          // last cursor position in the prompt box
  meta: null,           // what the machine has: model files, samplers, schedulers
  metaAt: 0,
  metaLoading: null,
  ws: null,
  wsAcct: null,
  wsTimer: null,
  wsDelay: 1000,
  clientId: genClientId(),
  jobs: genLoadJobs(),  // this tab's jobs, newest first
  preview: null,        // { url, job }: live preview of the running job
  sel: null,            // path of the waiting image the stage shows; null = follow the running job
  waiting: { machine: null, items: [], loaded: false, loading: false, again: false, dirty: true }, // waiting images the panel has
  decided: new Set(),   // paths the user gave a verdict on in this tab
  deciding: false,      // a verdict is on its way to the panel
  src: new Map(),       // path -> URL the stage loads a waiting image from (kept, so it loads once)
  early: new Map(),     // prompt id -> when ComfyUI started a job this tab does not know yet
  queue: null,          // jobs ComfyUI still has to run (all clients)
  gallery: { machine: null, items: [], total: 0, loading: false, dirty: true, again: false, mine: true },
  submitting: false,
  saveTimer: null,
  jobsTimer: null,
  galleryTimer: null,
  lastLogTs: 0,
};

// ---------- small helpers ----------

function genClientId() {
  let id = null;
  try { id = sessionStorage.getItem('cg-gen-client'); } catch (_) { /* ignore */ }
  if (!id) {
    id = `cg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    try { sessionStorage.setItem('cg-gen-client', id); } catch (_) { /* ignore */ }
  }
  return id;
}

function genLoadJobs() {
  try {
    return (JSON.parse(sessionStorage.getItem('cg-gen-jobs') || '[]') || []).filter((j) => j && j.id && j.machine);
  } catch (_) {
    return [];
  }
}

function genSaveJobs() {
  clearTimeout(GEN.jobsTimer);
  GEN.jobs = GEN.jobs.slice(0, 60);
  try { sessionStorage.setItem('cg-gen-jobs', JSON.stringify(GEN.jobs)); } catch (_) { /* ignore */ }
}

function genSaveJobsSoon() {
  clearTimeout(GEN.jobsTimer);
  GEN.jobsTimer = setTimeout(genSaveJobs, 1500);
}

const genEnc = encodeURIComponent;
/** Where the panel serves the ComfyUI of the selected machine ("account/session"). */
const genBase = () => `/comfy/${(GEN.machine || '').split('/').map(genEnc).join('/')}`;
/** The panel's files of the image page, the same for every machine. */
const genApi = (sub) => `/api/comfy${sub}`;
const genInputThumb = (name) => `${genApi('/thumb')}?kind=input&path=${genEnc(name)}`;
const genOutputThumb = (path, mtime) => `${genApi('/thumb')}?path=${genEnc(path)}&v=${mtime || 0}`;
const genOutputFile = (path) => `${genApi('/output')}?path=${genEnc(path)}`;
const genViewUrl = (im) => `${genBase()}/api/view?filename=${genEnc(im.filename)}&subfolder=${genEnc(im.subfolder || '')}&type=${genEnc(im.type || 'output')}`;
/** Path of a job's image among the outputs, the same on the machine and on the panel. */
const genImPath = (im) => (im.subfolder ? `${im.subfolder}/${im.filename}` : im.filename);
const genClamp = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const genRandSeed = () => Math.floor(Math.random() * 2 ** 48);
const genSnap = (x) => Math.min(4096, Math.max(256, Math.round(Number(x) / 16) * 16 || 1024));
const genPending = () => GEN.jobs.filter((j) => j.machine === GEN.machine && (j.status === 'queued' || j.status === 'running'));

/** The ComfyUI of a machine ("account/session") as the panel last told; null without one. */
function genInstance(key) {
  if (!key || !state.comfy) return null;
  return state.comfy.instances.find((c) => machineKey(c.account, c.session) === key && c.phase !== 'idle') || null;
}

function genComfyState() {
  return genInstance(GEN.machine);
}

function genReady() {
  const s = genComfyState();
  return !!(s && s.phase === 'ready' && s.connected);
}

function genProfile() {
  const s = genComfyState();
  return (s && GEN_PROFILE[s.profile]) ? s.profile : 'standard';
}

function genModelShort(file) {
  return GEN_MODEL_NAMES[file] || file || '-';
}

function genEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

/** A request to the account's ComfyUI, through the panel. */
async function genComfy(method, path, body) {
  const opt = { method, headers: {}, credentials: 'same-origin' };
  if (body instanceof FormData) {
    opt.body = body;
  } else if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const res = await fetch(`${genBase()}/api${path}`, opt);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
  if (res.status === 401) {
    showLogin();
    throw new Error('登录已过期，请重新登录');
  }
  if (!res.ok) throw new Error(genComfyError(data, res.status));
  return data;
}

function genComfyError(data, status) {
  if (!data) return `ComfyUI 返回 HTTP ${status}`;
  if (typeof data.error === 'string') return data.error;
  const parts = [];
  if (data.error && data.error.message) parts.push(data.error.message);
  Object.values(data.node_errors || {}).forEach((ne) => {
    (ne.errors || []).forEach((e) => parts.push(`${ne.class_type}：${e.details || e.message}`));
  });
  return parts.join('；') || `ComfyUI 返回 HTTP ${status}`;
}

// ---------- settings of each mode (kept per account in this browser) ----------

function genDefaults(mode) {
  return { ...GEN_COMMON, loras: [], ...GEN_DEFAULTS[mode] };
}

/** The image page's settings: one set for every machine, kept in this browser. */
const GEN_FORMS_KEY = 'cg-gen';

function genLoadForms() {
  let saved = {};
  try {
    // from before they were shared: the default account's
    saved = JSON.parse(localStorage.getItem(GEN_FORMS_KEY) || localStorage.getItem('cg-gen:default') || '{}') || {};
  } catch (_) { saved = {}; }
  const forms = {};
  GEN_MODE_KEYS.forEach((m) => {
    const f = saved.forms && saved.forms[m];
    const loras = f && Array.isArray(f.loras) ? f.loras.filter((l) => l && typeof l.name === 'string') : [];
    forms[m] = { ...genDefaults(m), ...(f || {}), loras };
    ['unet', 'clip', 'vae'].forEach((k) => { if (GEN_RETIRED.includes(forms[m][k])) forms[m][k] = ''; });
  });
  return { forms, mode: GEN_MODES[saved.mode] ? saved.mode : 't2i', inputs: saved.inputs || {} };
}

function genSaveForms(now) {
  clearTimeout(GEN.saveTimer);
  const write = () => {
    const inputs = {};
    Object.keys(GEN.inputs).forEach((m) => { inputs[m] = GEN.inputs[m].filter((it) => it.name).map((it) => it.name); });
    try {
      localStorage.setItem(GEN_FORMS_KEY, JSON.stringify({ mode: GEN.mode, forms: GEN.forms, inputs }));
    } catch (_) { /* ignore */ }
  };
  if (now) write(); else GEN.saveTimer = setTimeout(write, 400);
}

function genReleaseInputs(list) {
  list.forEach((it) => { if (it.file && it.url) URL.revokeObjectURL(it.url); });
}

// ---------- the machine the page uses; hooks called by app.js ----------

/** The settings this browser keeps, with the pictures picked for each mode. */
function genLoadSaved() {
  const saved = genLoadForms();
  GEN.forms = saved.forms;
  GEN.mode = saved.mode;
  GEN.inputs = { edit: [], control: [], img2img: [] };
  Object.keys(GEN.inputs).forEach((m) => {
    (saved.inputs[m] || []).slice(0, GEN_MODES[m].images).forEach((name) => {
      if (typeof name === 'string' && name) GEN.inputs[m].push({ name, url: genInputThumb(name) });
    });
  });
}

/** The page sends its jobs to another machine's ComfyUI. */
function genSetMachine(key) {
  if (!key || GEN.machine === key) return;
  genCloseWs();
  GEN.machine = key;
  try { localStorage.setItem('cg-gen-machine', key); } catch (_) { /* ignore */ }
  GEN.meta = null;
  GEN.metaAt = 0;
  genDropPreview();
  GEN.sel = null;
  GEN.queue = null;
  GEN.lastLogTs = 0;
  genRenderAll();
}

/**
 * The machine picker: the machines whose ComfyUI runs (or is being deployed). The first time,
 * the page takes the machine used last, else the first one running. It never switches by
 * itself afterwards: a machine whose ComfyUI stopped or that went away stays selected, marked,
 * until the user picks another.
 */
function genPickMachine() {
  const list = state.comfy ? state.comfy.instances.filter((c) => c.phase !== 'idle') : [];
  const key = (c) => machineKey(c.account, c.session);
  if (!GEN.machine && list.length) {
    let saved = null;
    try { saved = localStorage.getItem('cg-gen-machine'); } catch (_) { /* ignore */ }
    const pick = list.find((c) => key(c) === saved) || list.find((c) => c.phase === 'ready') || list[0];
    genSetMachine(key(pick));
  }
  const opts = list.map((c) => {
    const tag = accountTag(c.account);
    const note = c.phase === 'ready' ? (c.connected ? '' : '（连接中断）') : c.phase === 'deploying' ? '（部署中）' : '（部署失败）';
    return [key(c), `${c.label} · ${c.session}${tag ? ` · ${tag}` : ''}${note}`];
  });
  if (GEN.machine && !list.some((c) => key(c) === GEN.machine)) {
    opts.unshift([GEN.machine, `${GEN.machine.split('/').pop()}（ComfyUI 已停止或机器已释放）`]);
  }
  if (!opts.length) opts.push(['', '没有运行 ComfyUI 的机器']);
  genSetOptions($('#gen-machine'), opts, GEN.machine || '');
}

function genOnTab(name) {
  GEN.visible = name === 'gen';
  if (!GEN.visible) return;
  genPickMachine();
  genActivate();
}

/** ComfyUI changed on some machine (deployment, connection, log lines), or the machines did. */
function genOnComfy() {
  genPickMachine();
  genRenderStatus();
  if (genReady()) {
    // a model finished downloading on the machine: list the files again
    const log = genComfyState().log || [];
    const last = log.length ? log[log.length - 1][0] : 0;
    if (last > GEN.lastLogTs) {
      if (GEN.lastLogTs && log.some(([ts, line]) => ts > GEN.lastLogTs && /^已下载/.test(line))) GEN.metaAt = 0;
      GEN.lastLogTs = last;
    }
  } else {
    genCloseWs();
  }
  if (GEN.visible || genPending().length) genActivate();
}

/** Files changed on the panel (images copied back from a machine, kept or discarded). */
function genOnFiles(kind) {
  if (kind && kind !== 'output') return;
  GEN.gallery.dirty = true;
  GEN.waiting.dirty = true;
  if (!GEN.visible) return;
  clearTimeout(GEN.galleryTimer);
  GEN.galleryTimer = setTimeout(() => {
    genLoadWaiting();
    genLoadGallery(true);
  }, 1200);
}

function genActivate() {
  genRenderStatus();
  if (genReady()) {
    genConnectWs();
    if (!GEN.meta || Date.now() - GEN.metaAt > 60000) genLoadMeta().catch(() => {});
  }
  if (GEN.visible && GEN.waiting.dirty) genLoadWaiting();
  if (GEN.visible && GEN.gallery.dirty) genLoadGallery(true);
}

// ---------- what the machine has ----------

function genOptions(spec) {
  if (!Array.isArray(spec)) return [];
  if (Array.isArray(spec[0])) return spec[0];
  return (spec[1] && Array.isArray(spec[1].options)) ? spec[1].options : [];
}

async function genLoadMeta() {
  if (GEN.metaLoading) return GEN.metaLoading;
  const machine = GEN.machine;
  const list = (folder) => genComfy('GET', `/models/${folder}`).catch(() => null);
  const info = (node) => genComfy('GET', `/object_info/${node}`).then((r) => (r && r[node] ? r[node].input.required : null)).catch(() => null);
  GEN.metaLoading = (async () => {
    const [loras, unets, clips, vaes, ks, moge] = await Promise.all([
      list('loras'), list('diffusion_models'), list('text_encoders'), list('vae'), info('KSampler'), info('LoadMoGeModel'),
    ]);
    if (machine !== GEN.machine) return;
    if (!loras && !unets && !ks) throw new Error('读不到机器上的模型列表');
    GEN.meta = {
      loras: loras || [],
      unets: unets || [],
      clips: clips || [],
      vaes: vaes || [],
      geo: moge ? genOptions(moge.model_name) : [],
      samplers: ks ? genOptions(ks.sampler_name) : [],
      schedulers: ks ? genOptions(ks.scheduler) : [],
    };
    GEN.metaAt = Date.now();
    genRenderForm();
  })().finally(() => { GEN.metaLoading = null; });
  return GEN.metaLoading;
}

function genModelChoices(kind) {
  const m = GEN.meta;
  if (!m) return [];
  const all = kind === 'unet' ? m.unets : kind === 'clip' ? m.clips : m.vaes;
  const re = kind === 'unet' ? /moss_image/i : kind === 'clip' ? /qwen3\.5/i : /flux2/i;
  const fit = all.filter((f) => re.test(f));
  return fit.length ? fit : all;
}

/** The weights a job uses: the chosen ones, or ("auto") those of the deployment setting. */
function genResolveModels(f) {
  const prof = GEN_PROFILE[genProfile()];
  const out = {};
  ['unet', 'clip', 'vae'].forEach((k) => {
    const choices = genModelChoices(k);
    if (f[k]) out[k] = f[k];
    else out[k] = choices.includes(prof[k]) || !choices.length ? prof[k] : choices[0];
  });
  return out;
}

function genMissing(mode, models, loras) {
  const m = GEN.meta;
  if (!m) return [];
  const miss = [];
  if (!m.unets.includes(models.unet)) miss.push(models.unet);
  if (!m.clips.includes(models.clip)) miss.push(models.clip);
  if (!m.vaes.includes(models.vae)) miss.push(models.vae);
  loras.forEach((l) => { if (!m.loras.includes(l.name)) miss.push(l.name); });
  if (mode === 'edit' && !m.loras.includes(GEN_EDIT_LORA)) miss.push(GEN_EDIT_LORA);
  if (mode === 'control') {
    if (!m.loras.includes(GEN_CTL_LORA)) miss.push(GEN_CTL_LORA);
    if (!m.geo.includes(GEN_MOGE)) miss.push(GEN_MOGE);
  }
  return miss;
}

function genMissingText(missing) {
  if (missing.every((f) => GEN_OFFICIAL.includes(f))) {
    return '这个方式要用的模型还在机器上后台下载（改图和重画的模型一共约 3 GB，一般一两分钟），下载完就能生成。';
  }
  return `机器上没有这些模型：${missing.join('、')}`;
}

// ---------- the graphs ----------

function genSize(f) {
  if (f.aspect === 'custom') return [genSnap(f.width), genSnap(f.height)];
  const a = GEN_ASPECTS.find((x) => x[0] === f.aspect) || GEN_ASPECTS[0];
  const total = genClamp(f.mp, 0.25, 4, 1) * 1024 * 1024;
  const w = Math.sqrt((total * a[1]) / a[2]);
  return [genSnap(w), genSnap((w * a[2]) / a[1])];
}

/** The settings of one image, as stored in its PNG. */
function genParams(mode, f, models, loras, inputs, seed) {
  const p = {
    v: 1,
    mode,
    prompt: f.prompt.trim(),
    negative: (f.negative || '').trim(),
    steps: Math.round(genClamp(f.steps, 1, 100, 25)),
    cfg: genClamp(f.cfg, 0, 20, 2.5),
    seed,
    sampler: f.sampler,
    scheduler: f.scheduler,
    unet: models.unet,
    clip: models.clip,
    vae: models.vae,
    loras: loras.map((l) => ({ name: l.name, strength: genClamp(l.strength, -4, 4, 1) })),
    slg: !!f.slg,
    slgLayers: String(f.slgLayers || '').trim() || GEN_DEFAULTS[mode].slgLayers,
    slgEnd: genClamp(f.slgEnd, 0.05, 1, 1),
    enhance: mode !== 'edit' && !!f.enhance,
    mp: genClamp(f.mp, 0.25, 4, 1),
  };
  if (mode === 't2i') {
    const [w, h] = genSize(f);
    Object.assign(p, { aspect: f.aspect, width: w, height: h });
  } else {
    p.inputs = inputs.map((it) => it.name);
  }
  if (mode === 'edit') p.editStrength = genClamp(f.editStrength, 0, 2, 1);
  if (mode === 'control') {
    Object.assign(p, { ctlStrength: genClamp(f.ctlStrength, 0, 3, 1), ctlEnd: genClamp(f.ctlEnd, 0.05, 1, 0.6), shift: genClamp(f.shift, 0, 20, 5) });
  }
  if (mode === 'img2img') p.denoise = genClamp(f.denoise, 0.05, 1, 0.6);
  return p;
}

/**
 * The ComfyUI graph (API format) of one image. Follows ComfyUI's official MOSS-Image
 * templates: text to image, Image Edit and Color/Depth Control; image to image is the
 * text-to-image graph sampling from the encoded picture.
 */
function genGraph(p) {
  const g = {};
  const labels = {};
  let n = 0;
  const add = (type, inputs) => {
    n += 1;
    const id = String(n);
    g[id] = { class_type: type, inputs };
    labels[id] = GEN_STAGE[type] || type;
    return id;
  };
  const out = (id, i = 0) => [id, i];

  const clip = add('CLIPLoader', { clip_name: p.clip, type: 'moss_image', device: 'default' });
  const vae = add('VAELoader', { vae_name: p.vae });
  let model = out(add('UNETLoader', { unet_name: p.unet, weight_dtype: 'default' }));
  const lora = (name, strength) => { model = out(add('LoraLoaderModelOnly', { model, lora_name: name, strength_model: strength })); };
  if (p.mode === 'edit') lora(GEN_EDIT_LORA, p.editStrength);
  if (p.mode === 'control') lora(GEN_CTL_LORA, 1);
  p.loras.forEach((l) => lora(l.name, l.strength));
  if (p.mode === 'control') {
    model = out(add('TemporalScoreRescaling', { model, tsr_k: 0.95, tsr_sigma: 1 }));
    model = out(add('ModelSamplingAuraFlow', { model, shift: p.shift, sampling: 'flow' }));
  }
  if (p.slg) {
    model = out(add('SkipLayerGuidanceDiTSimple', { model, double_layers: '', single_layers: p.slgLayers, start_percent: 0, end_percent: p.slgEnd }));
  }

  // pictures, scaled to the chosen size; the first one sets the output size
  const pictures = (p.inputs || []).map((name) => {
    const img = add('LoadImage', { image: name });
    return add('ImageScaleToTotalPixels', { image: out(img), upscale_method: 'lanczos', megapixels: p.mp, resolution_steps: 16 });
  });
  let width = p.width;
  let height = p.height;
  if (pictures.length) {
    const size = add('GetImageSize', { image: out(pictures[0]) });
    width = out(size, 0);
    height = out(size, 1);
  }

  let positive;
  let negative;
  if (p.mode === 'edit') {
    const encode = (text) => {
      const inputs = { clip: out(clip), prompt: text, edit_format: 'Moss-Image-Edit', image_strength: 1, vae: out(vae) };
      pictures.forEach((id, i) => { inputs[`images.image_${i}`] = out(id); });
      return out(add('TextEncodeMOSSImageEdit', inputs));
    };
    positive = encode(p.prompt);
    negative = encode(p.negative);
  } else {
    let text = p.prompt;
    if (p.enhance) {
      const tg = add('TextGenerateV2', {
        clip: out(clip), prompt: p.prompt, max_length: 4096, sampling_mode: 'on',
        'sampling_mode.temperature': 0.7, 'sampling_mode.top_k': 64, 'sampling_mode.top_p': 0.95, 'sampling_mode.min_p': 0.05,
        'sampling_mode.repetition_penalty': 1, 'sampling_mode.presence_penalty': 0, 'sampling_mode.seed': 0,
        thinking: false, use_default_template: true, mtp: 'auto', system_prompt: GEN_ENHANCE_SYSTEM,
      });
      add('PreviewAny', { source: out(tg) }); // reports the expanded prompt
      text = out(tg);
    }
    positive = out(add('CLIPTextEncode', { text, clip: out(clip) }));
    negative = out(add('CLIPTextEncode', { text: p.negative, clip: out(clip) }));
  }

  let samples;
  if (p.mode === 'control') {
    const moge = add('LoadMoGeModel', { model_name: GEN_MOGE });
    const geometry = add('MoGeInference', {
      moge_model: out(moge), image: out(pictures[0]), resolution_level: 9, fov_x_degrees: 0, batch_size: 4,
      force_projection: true, apply_mask: true, refine_steps: 3,
    });
    const depth = add('MoGeRender', { moge_geometry: out(geometry), output: 'depth' });
    const ctl = add('MOSSImageControl', {
      positive, negative, vae: out(vae), depth_map: out(depth), strength: p.ctlStrength, start_percent: 0, end_percent: p.ctlEnd,
    });
    const latent = add('EmptyLatentImage', { width, height, batch_size: 1 });
    const sampler = p.sampler === 'er_sde'
      ? add('SamplerER_SDE', { solver_type: 'ER-SDE', max_stage: 3, eta: 1, s_noise: 1.05 })
      : add('KSamplerSelect', { sampler_name: p.sampler });
    const sigmas = add('BasicScheduler', { model, scheduler: p.scheduler, steps: p.steps, denoise: 1 });
    samples = out(add('SamplerCustom', {
      model, add_noise: true, noise_seed: p.seed, cfg: p.cfg, positive: out(ctl, 0), negative: out(ctl, 1),
      sampler: out(sampler), sigmas: out(sigmas), latent_image: out(latent),
    }));
  } else {
    const latent = p.mode === 'img2img'
      ? add('VAEEncode', { pixels: out(pictures[0]), vae: out(vae) })
      : add('EmptyFlux2LatentImage', { width, height, batch_size: 1 });
    samples = out(add('KSampler', {
      model, seed: p.seed, steps: p.steps, cfg: p.cfg, sampler_name: p.sampler, scheduler: p.scheduler,
      positive, negative, latent_image: out(latent), denoise: p.mode === 'img2img' ? p.denoise : 1,
    }));
  }
  const image = add('VAEDecode', { samples, vae: out(vae) });
  add('SaveImage', { images: out(image), filename_prefix: `${GEN_NEW}/${p.mode}_${genStamp()}` });
  return { graph: g, labels };
}

/**
 * Part of an image's file name that no other image has. ComfyUI numbers its files from 1
 * on every machine and the panel renames a file whose name is taken; with a name of its
 * own the image is called the same on both, and the user's verdict finds it by that name.
 */
function genStamp() {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
  const time = `${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  return `${day}-${time}-${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`;
}

// ---------- generating ----------

async function genUploadName(file) {
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  try {
    // named by content: ComfyUI keeps one copy of a picture sent again (same name, same data)
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const hex = Array.from(new Uint8Array(digest).slice(0, 8)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return `cg_${hex}.${ext}`;
  } catch (_) {
    return `cg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
  }
}

async function genUpload(file) {
  const fd = new FormData();
  fd.append('image', file, await genUploadName(file));
  fd.append('type', 'input');
  fd.append('overwrite', 'false');
  const r = await genComfy('POST', '/upload/image', fd);
  return r.subfolder ? `${r.subfolder}/${r.name}` : r.name;
}

async function genGenerate() {
  const machine = GEN.machine;
  const mode = GEN.mode;
  const f = GEN.forms[mode];
  if (!genReady()) throw new Error(GEN.machine ? '选中的机器上 ComfyUI 没有在运行，请换一台' : '先在上面选一台运行 ComfyUI 的机器');
  if (!f.prompt.trim()) {
    $('#gen-prompt').focus();
    throw new Error(mode === 'edit' ? '先写一句要怎么改' : '先写提示词');
  }
  const inputs = GEN.inputs[mode] || [];
  if (GEN_MODES[mode].images && !inputs.length) throw new Error('先选一张图片');
  if (!GEN.meta || Date.now() - GEN.metaAt > 15000) await genLoadMeta();
  const models = genResolveModels(f);
  const loras = f.loras.filter((l) => l.name);
  const missing = genMissing(mode, models, loras);
  if (missing.length) throw new Error(genMissingText(missing));

  GEN.submitting = true;
  try {
    for (const it of inputs) {
      if (!it.name) {
        genSetHint('正在上传图片…');
        it.name = await genUpload(it.file);
      }
    }
    genSaveForms();
    const count = Math.round(genClamp(f.count, 1, 8, 1));
    const first = f.seedRandom ? genRandSeed() : Math.floor(genClamp(f.seed, 0, 2 ** 52, 0));
    genSetHint(count > 1 ? `正在提交 ${count} 个任务…` : '正在提交…');
    for (let i = 0; i < count; i += 1) {
      const seed = f.seedRandom ? (i ? genRandSeed() : first) : first + i;
      const p = genParams(mode, f, models, loras, inputs, seed);
      const { graph, labels } = genGraph(p);
      const r = await genComfy('POST', '/prompt', {
        prompt: graph,
        client_id: GEN.clientId,
        extra_data: { extra_pnginfo: { colab_grabber: p }, preview_method: f.preview ? 'latent2rgb' : 'none' },
      });
      const job = { id: r.prompt_id, machine, number: r.number, params: p, labels, status: 'queued', images: [], at: Date.now() };
      const early = GEN.early.get(job.id);
      GEN.early.delete(job.id);
      if (early) Object.assign(job, { status: 'running', started: early, stage: '准备', value: 0, max: 0 });
      GEN.jobs.unshift(job);
      if (f.seedRandom) f.seed = seed;
      if (machine === GEN.machine) GEN.sel = null; // the stage follows the new job; images still waiting stay in the strip
    }
  } finally {
    GEN.submitting = false;
    genSaveJobs();
    genSaveForms();
    if (machine === GEN.machine) {
      genRenderForm();
      genRenderJobs();
      genRenderStage();
    }
  }
  genConnectWs();
}

async function genCancel(job) {
  if (job.status === 'running') {
    await genComfy('POST', '/interrupt', { prompt_id: job.id });
  } else if (job.status === 'queued') {
    await genComfy('POST', '/queue', { delete: [job.id] });
    job.status = 'cancelled';
    job.ended = Date.now();
  }
  genSaveJobs();
  genRenderJobs();
  genRenderStage();
}

// ---------- progress (ComfyUI's WebSocket) ----------

function genConnectWs() {
  if (!GEN.machine || !genReady()) return;
  if (GEN.ws && GEN.wsMachine === GEN.machine && GEN.ws.readyState <= 1) return;
  genCloseWs();
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}${genBase()}/ws?clientId=${genEnc(GEN.clientId)}`);
  ws.binaryType = 'arraybuffer';
  GEN.ws = ws;
  GEN.wsMachine = GEN.machine;
  ws.onopen = () => {
    GEN.wsDelay = 1000;
    genSyncJobs();
  };
  ws.onmessage = (ev) => {
    if (typeof ev.data !== 'string') {
      genOnPreview(ev.data);
      return;
    }
    let m = null;
    try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m) genOnWs(m);
  };
  ws.onclose = () => {
    if (GEN.ws !== ws) return;
    GEN.ws = null;
    clearTimeout(GEN.wsTimer);
    if ((GEN.visible || genPending().length) && genReady()) {
      GEN.wsTimer = setTimeout(genConnectWs, GEN.wsDelay);
      GEN.wsDelay = Math.min(GEN.wsDelay * 2, 30000);
    }
  };
}

function genCloseWs() {
  clearTimeout(GEN.wsTimer);
  const ws = GEN.ws;
  GEN.ws = null;
  if (ws) {
    try { ws.close(); } catch (_) { /* ignore */ }
  }
}

function genOnWs(m) {
  const d = m.data || {};
  if (m.type === 'status') {
    const info = d.status && d.status.exec_info;
    GEN.queue = info ? info.queue_remaining : null;
    genRenderQueue();
    return;
  }
  const job = d.prompt_id ? GEN.jobs.find((j) => j.id === d.prompt_id && j.machine === GEN.wsMachine) : null;
  if (!job) {
    // with nothing in front of it, a job starts before the answer to its request is here: genGenerate takes this up
    if (m.type === 'execution_start' && d.prompt_id) {
      if (GEN.early.size > 50) GEN.early.clear();
      GEN.early.set(d.prompt_id, Date.now());
    }
    return;
  }
  let full = false;
  switch (m.type) {
    case 'execution_start':
      Object.assign(job, { status: 'running', started: Date.now(), stage: '准备', value: 0, max: 0 });
      full = true;
      break;
    case 'executing':
      if (d.node == null) {
        genFinish(job); // older servers end a prompt this way
        return;
      }
      if (job.status !== 'running') full = true;
      Object.assign(job, { status: 'running', stage: (job.labels && job.labels[d.node]) || job.stage, value: 0, max: 0 });
      break;
    case 'progress':
      if (job.status !== 'running') full = true;
      Object.assign(job, { status: 'running', stage: (job.labels && job.labels[d.node]) || job.stage, value: d.value, max: d.max });
      break;
    case 'executed': {
      const o = d.output || {};
      (o.images || []).forEach((im) => {
        if (im.type === 'output' && !job.images.some((x) => x.filename === im.filename && x.subfolder === im.subfolder)) job.images.push(im);
      });
      if (o.text) job.text = [].concat(o.text).join('');
      full = true;
      break;
    }
    case 'execution_success':
      genFinish(job);
      return;
    case 'execution_error':
      job.status = 'error';
      job.error = [d.node_type, d.exception_message].filter(Boolean).join('：') || '出错了';
      job.ended = Date.now();
      genDropPreview(job.id);
      full = true;
      break;
    case 'execution_interrupted':
      job.status = 'cancelled';
      job.ended = Date.now();
      genDropPreview(job.id);
      full = true;
      break;
    default:
      return;
  }
  genSaveJobsSoon();
  if (full) genRenderJobs(); else genUpdateJob(job);
  genRenderStage();
}

function genFinish(job) {
  if (job.status === 'done') return;
  job.status = 'done';
  job.ended = Date.now();
  genDropPreview(job.id);
  genShowResult(job);
  genSaveJobs();
  genRenderJobs();
  genRenderStage();
  if (!job.images.length) {
    genSyncJob(job).then(() => {
      genShowResult(job);
      genSaveJobs();
      genRenderJobs();
      genRenderStage();
    });
  }
}

/** A job of this tab is done: its image goes on the stage, unless the user is looking at another one. */
function genShowResult(job) {
  if (job.machine !== GEN.machine || GEN.sel) return;
  const im = job.images.find((x) => x.subfolder === GEN_NEW && !x.verdict);
  if (im) GEN.sel = genImPath(im);
}

function genOnPreview(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength < 9) return;
  const dv = new DataView(buf);
  if (dv.getUint32(0) !== 1) return; // 1 = preview image
  const running = GEN.jobs.find((j) => j.machine === GEN.wsMachine && j.status === 'running');
  if (!running || running.machine !== GEN.machine) return;
  const type = dv.getUint32(4) === 2 ? 'image/png' : 'image/jpeg';
  const url = URL.createObjectURL(new Blob([buf.slice(8)], { type }));
  if (GEN.preview) URL.revokeObjectURL(GEN.preview.url);
  GEN.preview = { url, job: running.id };
  genRenderStage();
}

function genDropPreview(jobId) {
  if (!GEN.preview || (jobId && GEN.preview.job !== jobId)) return;
  URL.revokeObjectURL(GEN.preview.url);
  GEN.preview = null;
}

/** After a reconnect or a reload: what became of the jobs still open. */
async function genSyncJobs() {
  const machine = GEN.machine;
  const open = GEN.jobs.filter((j) => j.machine === machine && (j.status === 'queued' || j.status === 'running' || (j.status === 'done' && !j.images.length)));
  if (!open.length) return;
  let queue = null;
  try { queue = await genComfy('GET', '/queue'); } catch (_) { return; }
  if (machine !== GEN.machine) return;
  const running = new Set((queue.queue_running || []).map((q) => q[1]));
  const waiting = new Set((queue.queue_pending || []).map((q) => q[1]));
  for (const j of open) {
    if (running.has(j.id)) j.status = 'running';
    else if (waiting.has(j.id)) j.status = 'queued';
    else await genSyncJob(j);
  }
  if (machine !== GEN.machine) return;
  genSaveJobs();
  genRenderJobs();
  genRenderStage();
}

async function genSyncJob(j) {
  let h = null;
  try { h = await genComfy('GET', `/history/${genEnc(j.id)}`); } catch (_) { return; }
  const e = h && h[j.id];
  if (!e) {
    if (j.status !== 'done') {
      j.status = 'lost';
      j.ended = j.ended || Date.now();
    }
    return;
  }
  const before = j.images;
  j.images = [];
  Object.values(e.outputs || {}).forEach((o) => {
    (o.images || []).forEach((im) => {
      if (im.type !== 'output') return;
      // what this tab knows about the image (the user's verdict) stays
      j.images.push({ ...im, ...before.find((x) => x.filename === im.filename && x.subfolder === im.subfolder) });
    });
    if (o.text) j.text = [].concat(o.text).join('');
  });
  const st = e.status || {};
  const msgs = st.messages || [];
  const err = msgs.find((x) => x[0] === 'execution_error');
  if (st.status_str === 'error' || err) {
    j.status = 'error';
    j.error = err ? [err[1].node_type, err[1].exception_message].filter(Boolean).join('：') : '生成失败';
  } else if (msgs.some((x) => x[0] === 'execution_interrupted')) {
    j.status = 'cancelled';
  } else {
    j.status = 'done';
  }
  j.ended = j.ended || Date.now();
}

// ---------- rendering: status, form ----------

function genRenderAll() {
  genRenderModes();
  genRenderForm();
  genRenderStatus();
  genRenderQueue();
  genRenderJobs();
  genRenderStage();
  genRenderGallery();
}

function genRenderStatus() {
  const chip = $('#gen-state');
  const note = $('#gen-note');
  const deploy = $('#btn-gen-deploy');
  const s = genComfyState();
  $('#btn-gen-comfy').hidden = !genReady();
  deploy.hidden = true;
  deploy.dataset.key = '';
  let text = '';
  if (!s) {
    chip.className = 'mon-state';
    chip.textContent = '-';
    const machines = allMachines();
    if (!state.comfy) {
      text = '';
    } else if (GEN.machine) {
      text = `选中的机器 ${GEN.machine.split('/').pop()} 上 ComfyUI 已停止或机器已释放：请在右上角换一台机器。`;
    } else if (!machines.length) {
      text = '没有持有的机器：先抢到机器，再部署 ComfyUI。';
    } else {
      text = '还没有机器运行 ComfyUI：部署好就能在这里生图（第一次大约两三分钟）。';
      deploy.hidden = false;
      // with one machine it is deployed from here; with several the status page lets the user choose
      if (machines.length === 1) {
        deploy.textContent = '部署 ComfyUI';
        deploy.dataset.key = machineKey(machines[0].account, machines[0].name);
      } else {
        deploy.textContent = '去「状态」页选择机器';
      }
    }
  } else {
    let [kind, label] = COMFY_PHASE[s.phase] || ['', s.phase];
    if (s.phase === 'ready' && !s.connected) [kind, label] = ['err', '连接中断'];
    chip.className = `mon-state ${kind}`;
    chip.textContent = `ComfyUI ${label}`;
    if (s.phase === 'deploying') {
      text = `ComfyUI 正在部署：${s.step || ''}${s.progress != null ? `（${s.progress.toFixed(0)}%）` : ''}`;
    } else if (s.phase === 'failed') {
      text = `ComfyUI 部署失败：${(s.error || '').split('\n').filter(Boolean).slice(-1)[0] || ''}`;
      deploy.hidden = false;
      deploy.textContent = '重新部署';
      deploy.dataset.key = GEN.machine;
    } else if (!s.connected) {
      text = 'ComfyUI 和面板的连接断开了，正在等它重新连上。';
    }
    deploy.disabled = !!s.installing;
  }
  note.hidden = !text;
  note.classList.toggle('error', !!s && s.phase === 'failed');
  $('#gen-note-text').textContent = text;
  genRenderHint();
}

function genRenderQueue() {
  $('#gen-queue').textContent = genReady() && GEN.queue ? `ComfyUI 队列里还有 ${GEN.queue} 个` : '';
}

function genRenderModes() {
  $$('#gen-modes button').forEach((b) => {
    const on = b.dataset.mode === GEN.mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
}

function genSetMode(mode) {
  if (!GEN_MODES[mode]) return;
  GEN.mode = mode;
  genSaveForms();
  genRenderModes();
  genRenderForm();
}

function genSetOptions(sel, options, value) {
  const sig = JSON.stringify(options);
  if (sel.dataset.sig !== sig) {
    sel.textContent = '';
    options.forEach(([v, label, desc]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      if (desc) o.dataset.desc = desc;
      sel.appendChild(o);
    });
    sel.dataset.sig = sig;
  }
  sel.value = value;
  if (sel.selectedIndex < 0 && sel.options.length) sel.selectedIndex = 0;
  if (sel._mem) sel._mem.refresh();
}

/**
 * Choices of a short list (`offered`: [name, what it does]) that the machine has (`have`, when
 * known), with this mode's default marked; a current value outside the list stays on top
 * until something else is chosen.
 */
function genShortList(offered, have, current, def) {
  const opts = offered
    .filter(([v]) => !have || !have.length || have.includes(v))
    .map(([v, desc]) => [v, v === def ? `${v}（默认）` : v, desc]);
  if (current && !opts.some(([v]) => v === current)) {
    opts.unshift([current, `${current}（之前选的）`, '不在这个列表里，换成别的以后不再显示']);
  }
  return opts;
}

function genFillSelects(f) {
  const m = GEN.meta;
  const def = GEN_DEFAULTS[GEN.mode];
  genSetOptions($('#gen-sampler'), genShortList(GEN_SAMPLERS, m && m.samplers, f.sampler, def.sampler), f.sampler);
  genSetOptions($('#gen-scheduler'), genShortList(GEN_SCHEDULERS, m && m.schedulers, f.scheduler, def.scheduler), f.scheduler);
  const profile = genProfile();
  const prof = GEN_PROFILE[profile];
  [['unet', '#gen-unet'], ['clip', '#gen-clip'], ['vae', '#gen-vae']].forEach(([k, sel]) => {
    const choices = genModelChoices(k);
    const opts = [['', `跟随部署设置（${genModelShort(prof[k])}）`, `ComfyUI 卡片里选的是「${GEN_PROFILE_NAMES[profile]}」`]]
      .concat(choices.map((c) => [c, genModelShort(c), GEN_MODEL_DESC[c] || '']));
    if (f[k] && !choices.includes(f[k])) opts.push([f[k], `${genModelShort(f[k])}（机器上没有）`, '这台机器上没有这个文件']);
    genSetOptions($(sel), opts, f[k] || '');
  });
  genSetOptions($('#gen-mp'), GEN_MPS.map(([v, l]) => [String(v), l]), String(f.mp));
}

function genRenderForm() {
  const f = GEN.forms[GEN.mode];
  if (!f) return;
  const spec = GEN_MODES[GEN.mode];
  $$('#gen-form [data-modes]').forEach((el) => { el.hidden = !el.dataset.modes.split(' ').includes(GEN.mode); });
  $('#gen-mode-hint').textContent = spec.hint;
  $('#gen-prompt-label').textContent = spec.promptLabel;
  $('#gen-prompt').placeholder = spec.placeholder;
  genFillSelects(f);
  $$('#gen-form [data-k]').forEach((el) => {
    const k = el.dataset.k;
    if (!(k in f)) return;
    if (el.type === 'checkbox') el.checked = !!f[k];
    else if (el.tagName === 'SELECT' || document.activeElement !== el) el.value = f[k];
  });
  $$('#gen-form [data-show]').forEach((el) => { el.hidden = !f[el.dataset.show]; });
  $('#gen-denoise-out').textContent = genClamp(f.denoise, 0, 1, 0.6).toFixed(2);
  genRenderRatios(f);
  genRenderSize(f);
  genRenderInputs();
  genRenderLoras();
  genRenderTriggers();
  genRenderHint();
}

function genRenderRatios(f) {
  const box = $('#gen-ratios');
  if (!box.childElementCount) {
    GEN_ASPECTS.concat([['custom', 0, 0]]).forEach(([key, w, h]) => {
      const b = genEl('button', 'gen-ratio');
      b.type = 'button';
      b.dataset.aspect = key;
      const icon = genEl('i');
      if (w) {
        const s = 18 / Math.max(w, h);
        icon.style.width = `${Math.max(6, Math.round(w * s))}px`;
        icon.style.height = `${Math.max(6, Math.round(h * s))}px`;
      } else {
        icon.className = 'custom';
      }
      b.append(icon, genEl('span', '', key === 'custom' ? '自定义' : key));
      b.addEventListener('click', () => {
        const ff = GEN.forms[GEN.mode];
        if (key === 'custom' && ff.aspect !== 'custom') [ff.width, ff.height] = genSize(ff);
        ff.aspect = key;
        genSaveForms();
        genRenderForm();
      });
      box.appendChild(b);
    });
  }
  $$('#gen-ratios .gen-ratio').forEach((b) => {
    const on = b.dataset.aspect === f.aspect;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $('#gen-custom-size').hidden = f.aspect !== 'custom';
}

function genRenderSize(f) {
  const out = $('#gen-size-out');
  const custom = GEN.mode === 't2i' && f.aspect === 'custom';
  $('#gen-mp').closest('label').hidden = custom;
  if (GEN.mode === 't2i') {
    const [w, h] = genSize(f);
    out.textContent = `输出 ${w} × ${h}`;
  } else {
    out.textContent = '按原图的比例缩放到这个大小';
  }
}

function genRenderInputs() {
  const spec = GEN_MODES[GEN.mode];
  const list = $('#gen-input-list');
  list.textContent = '';
  if (!spec.images) return;
  const items = GEN.inputs[GEN.mode];
  items.forEach((it, i) => {
    const box = genEl('div', 'gen-input');
    const pick = genEl('button', 'gen-input-pick');
    pick.type = 'button';
    pick.title = '换一张';
    const img = genEl('img');
    img.alt = '';
    img.src = it.url;
    img.addEventListener('error', () => {
      // uploaded on the machine but not copied to the panel yet
      if (it.name && genReady() && !img.dataset.retried) {
        img.dataset.retried = '1';
        img.src = genViewUrl({ filename: it.name, subfolder: '', type: 'input' });
      }
    });
    pick.appendChild(img);
    pick.addEventListener('click', () => genPickFile(i));
    const tag = genEl('span', 'tag', i === 0 ? (GEN.mode === 'edit' ? '要改的图' : GEN.mode === 'control' ? '参考图' : '原图') : `参考图 ${i + 1}`);
    const x = genEl('button', 'x', '×');
    x.type = 'button';
    x.title = '移除';
    x.setAttribute('aria-label', '移除这张图');
    x.addEventListener('click', () => {
      items.splice(i, 1);
      genReleaseInputs([it]);
      genSaveForms();
      genRenderInputs();
      genRenderHint();
    });
    box.append(pick, tag, x);
    list.appendChild(box);
  });
  $('#gen-drop').hidden = items.length >= spec.images;
  $('#gen-drop-text').textContent = items.length
    ? '再加一张参考图（可选）：点击、拖进来或 Ctrl+V'
    : '点击选择图片、拖进来，或直接 Ctrl+V 粘贴';
}

let genPickAt = null;

function genPickFile(at) {
  genPickAt = at;
  const input = $('#gen-file');
  input.multiple = at == null && GEN_MODES[GEN.mode].images > 1;
  input.click();
}

function genAddFiles(files, at) {
  if (!GEN_MODES[GEN.mode].images) {
    genSetMode('edit');
    toast('已切换到「一句话改图」');
  }
  const spec = GEN_MODES[GEN.mode];
  const items = GEN.inputs[GEN.mode];
  const ok = Array.from(files).filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
  if (!ok.length) {
    toast('只支持 PNG、JPG、WebP 图片', 'error');
    return;
  }
  let target = at;
  ok.forEach((file) => {
    if (file.size > 40 * 1024 * 1024) {
      toast('图片太大了（超过 40 MB）', 'error');
      return;
    }
    const it = { file, url: URL.createObjectURL(file) };
    if (target != null && items[target]) {
      genReleaseInputs([items[target]]);
      items[target] = it;
      target = null;
    } else if (items.length < spec.images) {
      items.push(it);
    } else {
      genReleaseInputs([items[items.length - 1]]);
      items[items.length - 1] = it;
    }
  });
  genSaveForms();
  genRenderInputs();
  genRenderHint();
}

/** The extra models of the shared ComfyUI settings. */
const genExtraModels = () => (state.comfy && state.comfy.settings && state.comfy.settings.extra_models) || [];

function genLoraInfo(name) {
  const list = genExtraModels();
  return list.find((x) => x.filename === name || name.endsWith(`/${x.filename}`)) || null;
}

function genLoraLabel(name) {
  const info = genLoraInfo(name);
  const short = info ? (info.name || '').split(/\s[|·]\s/)[0].trim() : '';
  return short ? `${short} · ${name}` : name;
}

function genLoraOptions() {
  if (GEN.meta) return GEN.meta.loras.filter((n) => !GEN_OFFICIAL.includes(n));
  return genExtraModels().filter((x) => x.folder === 'loras').map((x) => x.filename);
}

function genRenderLoras() {
  const f = GEN.forms[GEN.mode];
  const box = $('#gen-loras');
  box.textContent = '';
  const names = genLoraOptions();
  f.loras.forEach((l, i) => {
    const row = genEl('div', 'gen-lora');
    const wrap = genEl('div', 'gen-lora-name');
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', 'LoRA');
    const opts = names.slice();
    if (l.name && !opts.includes(l.name)) opts.unshift(l.name);
    opts.forEach((n) => {
      const o = document.createElement('option');
      o.value = n;
      o.textContent = GEN.meta && !names.includes(n) ? `${genLoraLabel(n)}（机器上没有）` : genLoraLabel(n);
      sel.appendChild(o);
    });
    if (!l.name && opts.length) l.name = opts[0];
    sel.value = l.name;
    sel.addEventListener('change', () => {
      l.name = sel.value;
      genSaveForms();
      genRenderTriggers();
      genRenderHint();
    });
    wrap.appendChild(sel);
    const w = document.createElement('input');
    w.type = 'number';
    w.step = '0.05';
    w.min = '-4';
    w.max = '4';
    w.value = l.strength;
    w.title = '强度';
    w.setAttribute('aria-label', 'LoRA 强度');
    w.addEventListener('input', () => {
      const v = parseFloat(w.value);
      if (Number.isFinite(v)) {
        l.strength = v;
        genSaveForms();
      }
    });
    const del = genEl('button', 'small ghost', '移除');
    del.type = 'button';
    del.addEventListener('click', () => {
      f.loras.splice(i, 1);
      genSaveForms();
      genRenderLoras();
      genRenderTriggers();
      genRenderHint();
    });
    row.append(wrap, genEl('span', 'gen-lora-x muted small', '强度'), w, del);
    box.appendChild(row);
    enhanceSelect(sel);
  });
  if (!f.loras.length) {
    box.appendChild(genEl('p', 'muted small gen-empty', names.length
      ? '没有用 LoRA。'
      : '机器上还没有 LoRA：可以在「状态」页 ComfyUI 卡片的「额外模型」里添加。'));
  }
  $('#btn-gen-lora-add').disabled = !names.length || f.loras.length >= 4;
}

function genRenderTriggers() {
  const f = GEN.forms[GEN.mode];
  const box = $('#gen-triggers');
  box.textContent = '';
  const words = [];
  f.loras.forEach((l) => {
    const info = genLoraInfo(l.name);
    ((info && info.trained_words) || []).forEach((w) => { if (!words.includes(w)) words.push(w); });
  });
  box.hidden = !words.length;
  if (!words.length) return;
  box.appendChild(genEl('span', 'gen-label', 'LoRA 触发词：点一下加进提示词'));
  const chips = genEl('div', 'gen-chips');
  words.forEach((w) => {
    const b = genEl('button', 'gen-chip', w.replace(/<\|artist\|>(.*?)<\|\/artist\|>/g, '画师 $1'));
    b.type = 'button';
    b.title = w;
    b.addEventListener('click', () => genInsertPrompt(w));
    chips.appendChild(b);
  });
  box.appendChild(chips);
}

function genInsertPrompt(text) {
  const ta = $('#gen-prompt');
  const v = ta.value;
  const [start, end] = GEN.caret && GEN.caret[1] <= v.length ? GEN.caret : [v.length, v.length];
  const before = v.slice(0, start);
  const after = v.slice(end);
  const sep = before && !/[\s,，、]$/.test(before) ? ', ' : '';
  const sepAfter = after && !/^[\s,，、]/.test(after) ? ', ' : '';
  ta.value = before + sep + text + sepAfter + after;
  const pos = (before + sep + text).length;
  ta.focus();
  ta.setSelectionRange(pos, pos);
  GEN.caret = [pos, pos];
  GEN.forms[GEN.mode].prompt = ta.value;
  genSaveForms();
  genRenderHint();
}

function genSetHint(text) {
  $('#gen-hint').textContent = text;
}

function genRenderHint() {
  const f = GEN.forms[GEN.mode];
  const btn = $('#btn-gen-go');
  if (!f) return;
  const ready = genReady();
  btn.disabled = !ready || GEN.submitting;
  btn.textContent = f.count > 1 ? `生成 ${Math.round(genClamp(f.count, 1, 8, 1))} 张` : '生成';
  if (GEN.submitting) return;
  let text = '';
  if (!ready) {
    text = 'ComfyUI 没有运行，暂时生成不了；下面画廊里的图片照样能看。';
  } else if (GEN.meta) {
    const missing = genMissing(GEN.mode, genResolveModels(f), f.loras.filter((l) => l.name));
    if (missing.length) text = genMissingText(missing);
  } else {
    text = '正在读取机器上的模型…';
  }
  genSetHint(text);
}

// ---------- this tab's jobs ----------

function genStatusText(j) {
  switch (j.status) {
    case 'queued': return '排队中';
    case 'running': return `${j.stage || '生成中'}${j.max ? ` ${j.value}/${j.max}` : ''}`;
    case 'done': {
      const text = j.started && j.ended ? `完成 · 用时 ${Math.max(1, Math.round((j.ended - j.started) / 1000))} 秒` : '完成';
      const verdict = genVerdictText(j.images[0]);
      return verdict ? `${text} · ${verdict}` : text;
    }
    case 'error': return `失败：${j.error || ''}`;
    case 'cancelled': return '已取消';
    case 'lost': return '找不到了（ComfyUI 可能重启过）';
    default: return j.status;
  }
}

/** What became of a job's image: waiting for the user's verdict, kept, discarded. */
function genVerdictText(im) {
  if (!im || im.subfolder !== GEN_NEW) return '';
  if (im.verdict === 'keep') return '已放入画廊';
  if (im.verdict === 'discard') return '已丢弃';
  if (im.verdict) return '已处理';
  return im.gone ? '图片找不到了' : '待确认';
}

/** The images of this tab's jobs that can be enlarged from the list: all but the waiting and the discarded ones. */
function genJobItems() {
  return GEN.jobs
    .filter((j) => j.machine === GEN.machine && j.status === 'done')
    .flatMap((j) => j.images
      .filter((im) => im.subfolder !== GEN_NEW || (im.verdict && im.verdict !== 'discard'))
      .map((im) => {
        const kept = im.verdict === 'keep' ? GEN.gallery.items.find((g) => g.path === im.kept) : null;
        return kept ? { ...genGalleryItem(kept), job: j.id } : { src: genViewUrl(im), name: im.filename, params: j.params, job: j.id };
      }));
}

function genOpenJob(job) {
  const items = genJobItems();
  const i = items.findIndex((it) => it.job === job.id);
  if (i >= 0) genOpenLightbox(items, i);
}

// ---------- images waiting for the user's verdict ----------

/**
 * The images the user has neither kept nor discarded, oldest first: those the panel has,
 * and those of this tab's jobs that are still on their way to it.
 */
function genWaiting() {
  const map = new Map();
  {
    GEN.waiting.items.forEach((it) => {
      map.set(it.path, {
        path: it.path, name: it.path.split('/').pop(), at: it.mtime * 1000, params: it.params, mtime: it.mtime, size: it.size, stored: true,
        width: it.width, height: it.height,
      });
    });
  }
  GEN.jobs.forEach((j) => {
    if (j.machine !== GEN.machine || j.status !== 'done') return;
    j.images.forEach((im) => {
      if (im.subfolder !== GEN_NEW || im.verdict) return;
      const path = genImPath(im);
      const it = map.get(path);
      if (it) {
        Object.assign(it, { job: j, view: genViewUrl(im), at: j.ended || it.at, params: it.params || j.params });
      } else if (!im.seen && !im.gone) {
        map.set(path, { path, name: im.filename, at: j.ended || j.at, params: j.params, job: j, view: genViewUrl(im), stored: false });
      }
    });
  });
  return Array.from(map.values())
    .filter((it) => !GEN.decided.has(it.path))
    .sort((a, b) => a.at - b.at || (a.path < b.path ? -1 : 1));
}

/** Where the stage loads a waiting image from: the machine right after its job, the panel otherwise. */
function genWaitingSrc(it) {
  let src = GEN.src.get(it.path);
  if (!src) {
    src = it.stored || !it.view ? genOutputFile(it.path) : it.view;
    GEN.src.set(it.path, src);
  }
  return src;
}

const genWaitingThumb = (it) => (it.stored ? genOutputThumb(it.path, it.mtime) : genWaitingSrc(it));

async function genLoadWaiting() {
  const w = GEN.waiting;
  const machine = GEN.machine;
  if (w.loading) {
    w.again = true;
    return;
  }
  w.loading = true;
  let redraw = false;
  try {
    const r = await api('GET', genApi('/pending'));
    if (w !== GEN.waiting) return;
    const sig = (items) => items.map((it) => `${it.path}:${it.mtime}:${it.size}`).join('|');
    const items = r.items || [];
    redraw = !w.loaded || sig(items) !== sig(w.items);
    w.items = items;
    w.loaded = true;
    w.dirty = false;
    // this tab's jobs: which images the panel has by now, which got their verdict elsewhere
    const there = new Set(items.map((it) => it.path));
    const decided = new Set(r.decided || []);
    let changed = false;
    GEN.jobs.forEach((j) => {
      if (j.machine !== machine) return;
      j.images.forEach((im) => {
        if (im.subfolder !== GEN_NEW || im.verdict) return;
        if (there.has(genImPath(im))) {
          changed = changed || !im.seen || !!im.gone;
          im.seen = true;
          delete im.gone; // the machine did not show it, but the panel has it
        } else if (im.seen || decided.has(im.filename)) {
          im.verdict = 'elsewhere';
          changed = true;
        }
      });
    });
    if (changed) genSaveJobs();
    redraw = redraw || changed;
  } catch (_) {
    // asked again with the next change
  } finally {
    w.loading = false;
    if (w === GEN.waiting) {
      if (redraw) {
        genRenderJobs();
        genRenderStage();
      }
      if (w.again) {
        w.again = false;
        genLoadWaiting();
      }
    }
  }
}

/** The user's verdict on waiting images: keep them (they move into the gallery) or discard them (deleted). */
async function genDecide(items, keep) {
  if (!items.length || GEN.deciding) return;
  GEN.deciding = true;
  try {
    const machine = GEN.machine;
    const order = genWaiting();
    const paths = new Set(items.map((it) => it.path));
    const r = { kept: {}, waiting: 0 };
    for (let i = 0; i < items.length; i += GEN_VERDICTS) { // the panel takes so many at a time
      const part = await api('POST', genApi('/pending'), { names: items.slice(i, i + GEN_VERDICTS).map((it) => it.name), keep });
      Object.assign(r.kept, part.kept);
      r.waiting += part.waiting || 0;
    }
    if (machine !== GEN.machine) return;
    paths.forEach((p) => GEN.decided.add(p));
    GEN.jobs.forEach((j) => {
      if (j.machine !== machine) return;
      j.images.forEach((im) => {
        if (im.subfolder !== GEN_NEW || !paths.has(genImPath(im))) return;
        im.verdict = keep ? 'keep' : 'discard';
        if (keep) im.kept = r.kept[im.filename] || `gen/${im.filename}`;
      });
    });
    GEN.waiting.items = GEN.waiting.items.filter((it) => !paths.has(it.path));
    // on to the next one that waits, if any; else back to the running job
    const next = order.slice(order.findIndex((it) => paths.has(it.path)) + 1).find((it) => !paths.has(it.path));
    GEN.sel = next ? next.path : null;
    genSaveJobs();
    genRenderJobs();
    genRenderStage();
    if (keep) {
      GEN.gallery.dirty = true;
      if (GEN.visible) genLoadGallery(true);
    }
    const n = items.length > 1 ? `${items.length} 张` : '';
    if (!keep) toast(`${n}已丢弃`);
    else if (r.waiting) toast(`${n}已确认，图片传回面板后就出现在画廊里`, 'success');
    else toast(`${n}已放入画廊`, 'success');
  } finally {
    GEN.deciding = false;
  }
}

function genOpenWaiting(path) {
  const list = genWaiting();
  const i = list.findIndex((it) => it.path === path);
  if (i < 0) return;
  genOpenLightbox(list.map((it) => ({
    src: genWaitingSrc(it), name: it.name, params: it.params, mtime: it.mtime, size: it.size, waiting: it,
    width: it.width, height: it.height, thumb: it.stored ? genOutputThumb(it.path, it.mtime) : null,
  })), i);
}

/** The stage could not load a waiting image. */
function genOnStageError(e) {
  const path = e.target.dataset.path;
  const it = path ? genWaiting().find((x) => x.path === path) : null;
  if (!it) return;
  const panel = genOutputFile(path);
  if (it.stored && GEN.src.get(path) !== panel) {
    GEN.src.set(path, panel); // the machine is gone, the panel has the image
  } else if (!it.stored && it.job) {
    // nobody has it: the machine went away before the image was copied to the panel
    it.job.images.forEach((im) => { if (genImPath(im) === path) im.gone = true; });
    genSaveJobs();
    genRenderJobs();
  } else {
    GEN.waiting.dirty = true; // kept or discarded elsewhere meanwhile
    genLoadWaiting();
    return;
  }
  genRenderStage();
}

// ---------- rendering: stage ----------

/**
 * What the stage shows: the waiting image the user picked; when nothing runs, the oldest
 * one waiting; else the running job (its live preview).
 */
function genStageState() {
  const list = genWaiting();
  const jobs = GEN.jobs.filter((j) => j.machine === GEN.machine);
  const running = jobs.find((j) => j.status === 'running');
  const active = running || jobs.find((j) => j.status === 'queued');
  let item = GEN.sel ? list.find((it) => it.path === GEN.sel) : null;
  if (!item) {
    item = active ? null : list[0] || null;
    GEN.sel = item ? item.path : null;
  }
  return { list, item, jobs, running, active };
}

function genRenderStage() {
  const img = $('#gen-stage-img');
  const empty = $('#gen-stage-empty');
  const bar = $('#gen-stage-bar');
  const { list, item, jobs, running, active } = genStageState();
  const preview = !item && !!(running && GEN.preview && GEN.preview.job === running.id);
  const src = item ? genWaitingSrc(item) : preview ? GEN.preview.url : null;
  if (src) {
    if (img.getAttribute('src') !== src) img.src = src;
    img.hidden = false;
    empty.hidden = true;
    img.classList.toggle('preview', preview);
    img.dataset.path = item ? item.path : '';
    img.alt = item && item.params ? item.params.prompt.slice(0, 120) : '';
    img.title = preview ? '实时预览' : '点击放大';
  } else {
    img.hidden = true;
    img.removeAttribute('src');
    img.dataset.path = '';
    empty.hidden = false;
  }
  // the job in front; while a waiting image is shown, its progress is in the strip and in the list
  bar.hidden = !active || !!item;
  if (active && !item) {
    const behind = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length - 1;
    $('#gen-stage-label').textContent = active.status === 'queued' ? '排队中…' : genStatusText(active);
    $('#gen-stage-pct').textContent = behind > 0 ? `后面还有 ${behind} 张` : '';
    $('#gen-stage-fill').style.width = `${active.max ? Math.round((active.value * 100) / active.max) : 0}%`;
  }
  genRenderStrip(list, item, active);
  genRenderReview(list, item);
  const textJob = item ? item.job : running;
  $('#gen-enhanced').hidden = !(textJob && textJob.text);
  if (textJob && textJob.text) $('#gen-enhanced-text').textContent = textJob.text;
}

/** Under the stage: the images still waiting and the running job, to switch between them. */
function genRenderStrip(list, item, active) {
  const box = $('#gen-strip');
  const show = list.length > 1 || (list.length === 1 && !!active);
  box.hidden = !show;
  if (!show) {
    box.textContent = '';
    box.dataset.sig = '';
    return;
  }
  const sig = [GEN.machine, active ? 1 : 0, item ? item.path : ''].concat(list.map((it) => `${it.path}:${it.stored ? 1 : 0}`)).join('|');
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.textContent = '';
    if (active) {
      const live = genEl('button', `gen-strip-live${item ? '' : ' on'}`);
      live.type = 'button';
      live.title = '看正在生成的这张';
      live.setAttribute('aria-pressed', String(!item));
      live.append(genEl('span'), genEl('small'));
      live.addEventListener('click', () => {
        GEN.sel = null;
        genRenderStage();
      });
      box.appendChild(live);
    }
    list.forEach((it, i) => {
      const on = !!item && it.path === item.path;
      const b = genEl('button', `gen-strip-thumb${on ? ' on' : ''}`);
      b.type = 'button';
      b.title = `待确认 ${i + 1} / ${list.length}`;
      b.setAttribute('aria-pressed', String(on));
      const pic = genEl('img');
      pic.alt = it.params ? it.params.prompt.slice(0, 80) : it.name;
      pic.src = genWaitingThumb(it);
      b.appendChild(pic);
      b.addEventListener('click', () => {
        GEN.sel = it.path;
        genRenderStage();
      });
      box.appendChild(b);
    });
  }
  const live = box.querySelector('.gen-strip-live');
  if (live && active) {
    live.querySelector('span').textContent = active.status === 'queued' ? '排队中' : '生成中';
    live.querySelector('small').textContent = active.status === 'running' && active.max ? `${Math.round((active.value * 100) / active.max)}%` : '';
  }
}

/** Under a waiting image: the user's verdict on it. */
function genRenderReview(list, item) {
  const box = $('#gen-review');
  box.hidden = !item;
  if (!item) return;
  const mode = item.params && GEN_MODES[item.params.mode];
  const tag = $('#gen-review-tag');
  tag.hidden = !mode;
  tag.className = `gen-tag ${mode ? item.params.mode : ''}`;
  tag.textContent = mode ? mode.label : '';
  $('#gen-review-count').textContent = list.length > 1 ? `待确认 ${list.indexOf(item) + 1} / ${list.length}` : '待确认';
  const j = item.job;
  const used = j && j.started && j.ended ? `用时 ${Math.max(1, Math.round((j.ended - j.started) / 1000))} 秒 · ` : '';
  $('#gen-review-note').textContent = `${used}点图片可以放大`;
  const all = $('#btn-gen-keep-all');
  all.hidden = list.length < 2;
  all.textContent = `${list.length} 张全部放入画廊`;
}

// ---------- rendering: jobs ----------

function genUpdateJob(j) {
  const row = $(`#gen-jobs .gen-job[data-id="${CSS.escape(j.id)}"]`);
  if (!row) {
    genRenderJobs();
    return;
  }
  row.querySelector('.gen-job-status').textContent = genStatusText(j);
  const fill = row.querySelector('.meter .fill');
  if (fill) fill.style.width = `${j.max ? Math.round((j.value * 100) / j.max) : 0}%`;
}

function genRenderJobs() {
  const box = $('#gen-jobs');
  const jobs = GEN.jobs.filter((j) => j.machine === GEN.machine).slice(0, 20);
  box.textContent = '';
  $('#btn-gen-clear').hidden = !jobs.some((j) => j.status !== 'queued' && j.status !== 'running');
  if (!jobs.length) {
    box.appendChild(genEl('p', 'muted small gen-empty', '还没有任务：在左边填好，点「生成」。'));
    return;
  }
  const waiting = new Map(genWaiting().map((it) => [it.path, it]));
  jobs.forEach((j) => {
    const im = j.images[0];
    const wait = im && j.status === 'done' ? waiting.get(genImPath(im)) : null;
    // neither waiting nor kept: discarded, or lost with its machine (known once the panel's list is here)
    const dropped = !!im && im.subfolder === GEN_NEW && !wait
      && (im.verdict === 'discard' || (!im.verdict && (!!im.gone || GEN.waiting.loaded)));
    const row = genEl('div', `gen-job ${j.status}${wait ? ' waiting' : ''}${dropped ? ' dropped' : ''}`);
    row.dataset.id = j.id;
    const thumb = genEl('button', 'gen-job-thumb');
    thumb.type = 'button';
    if (im && !dropped) {
      const pic = genEl('img');
      pic.alt = '';
      pic.loading = 'lazy';
      // a kept image that is still on its way to the panel: from the machine meanwhile
      pic.addEventListener('error', () => {
        if (pic.dataset.again) return;
        pic.dataset.again = '1';
        pic.src = genViewUrl(im);
      });
      pic.src = wait ? genWaitingThumb(wait) : im.verdict === 'keep' && im.kept ? genOutputThumb(im.kept, 0) : genViewUrl(im);
      thumb.appendChild(pic);
      if (wait) {
        thumb.title = '在上面看这张，决定要不要放入画廊';
        thumb.addEventListener('click', () => {
          GEN.sel = wait.path;
          genRenderStage();
          $('#gen-stage').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      } else {
        thumb.title = '放大';
        thumb.addEventListener('click', () => genOpenJob(j));
      }
    } else {
      thumb.disabled = true;
      thumb.appendChild(genEl('span', 'gen-job-icon', j.status === 'error' || j.status === 'lost' ? '!' : j.status === 'cancelled' || dropped ? '×' : '…'));
    }
    const main = genEl('div', 'gen-job-main');
    const top = genEl('div', 'gen-job-top');
    const mode = GEN_MODES[j.params.mode];
    top.append(genEl('span', `gen-tag ${j.params.mode}`, mode ? mode.label : j.params.mode), genEl('span', 'gen-job-status', genStatusText(j)));
    main.append(top, genEl('div', 'gen-job-prompt', j.params.prompt));
    if (j.status === 'running' || j.status === 'queued') {
      const meter = genEl('div', 'meter');
      const fill = genEl('div', 'fill');
      fill.style.width = `${j.max ? Math.round((j.value * 100) / j.max) : 0}%`;
      meter.appendChild(fill);
      main.appendChild(meter);
    }
    const act = genEl('div', 'gen-job-actions');
    if (j.status === 'running' || j.status === 'queued') {
      const b = genEl('button', 'small ghost', '取消');
      b.type = 'button';
      b.addEventListener('click', () => withBusy(b, () => genCancel(j)));
      act.appendChild(b);
    } else {
      const b = genEl('button', 'small ghost gen-job-del', '×');
      b.type = 'button';
      b.title = '从列表里去掉';
      b.setAttribute('aria-label', '从列表里去掉');
      b.addEventListener('click', () => {
        GEN.jobs = GEN.jobs.filter((x) => x !== j);
        genSaveJobs();
        genRenderJobs();
        genRenderStage();
      });
      act.appendChild(b);
    }
    row.append(thumb, main, act);
    box.appendChild(row);
  });
}

// ---------- gallery ----------

async function genLoadGallery(reset) {
  const g = GEN.gallery;
  if (g.loading) {
    g.again = g.again || reset;
    return;
  }
  g.loading = true;
  if (!g.items.length) genRenderGallery();
  try {
    const offset = reset ? 0 : g.items.length;
    const limit = reset ? Math.min(200, Math.max(40, g.items.length)) : 40;
    const r = await api('GET', `${genApi('/gallery')}?offset=${offset}&limit=${limit}&mine=${g.mine}`);
    if (g !== GEN.gallery) return;
    g.items = reset ? r.items : g.items.concat(r.items);
    g.total = r.total;
    g.dirty = false;
  } catch (e) {
    if (g === GEN.gallery) toast(e.message, 'error');
  } finally {
    g.loading = false;
    if (g === GEN.gallery) {
      genRenderGallery();
      if (g.again) {
        g.again = false;
        genLoadGallery(true);
      }
    }
  }
}

const genGalleryItem = (it) => ({
  src: genOutputFile(it.path), name: it.path.split('/').pop(), params: it.params, path: it.path, mtime: it.mtime, size: it.size,
  width: it.width, height: it.height, thumb: genOutputThumb(it.path, it.mtime),
});

function genRenderGallery() {
  const g = GEN.gallery;
  const box = $('#gen-gallery');
  box.textContent = '';
  $('#gen-gallery-count').textContent = g.total ? `共 ${g.total} 张` : '';
  if (!g.items.length) {
    box.appendChild(genEl('p', 'muted small gen-empty', g.loading ? '加载中…' : g.mine ? '还没有用生图页生成的图片。' : '还没有生成的图片。'));
  }
  g.items.forEach((it, i) => {
    const b = genEl('button', 'gen-thumb');
    b.type = 'button';
    const img = genEl('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = it.params ? it.params.prompt.slice(0, 80) : it.path;
    img.src = genOutputThumb(it.path, it.mtime);
    b.appendChild(img);
    const mode = it.params && GEN_MODES[it.params.mode];
    if (mode) b.appendChild(genEl('span', `gen-tag ${it.params.mode}`, mode.label));
    b.title = `${it.params ? `${it.params.prompt.slice(0, 120)}\n` : ''}${new Date(it.mtime * 1000).toLocaleString()}`;
    b.addEventListener('click', () => genOpenLightbox(g.items.map(genGalleryItem), i));
    box.appendChild(b);
  });
  $('#btn-gen-more').hidden = g.items.length >= g.total;
}

// ---------- the enlarged image ----------

function genParamRows(p) {
  const rows = [];
  const mode = GEN_MODES[p.mode];
  rows.push(['方式', mode ? mode.label : p.mode]);
  rows.push([mode ? mode.promptLabel : '提示词', p.prompt]);
  if (p.negative) rows.push(['反向提示词', p.negative]);
  if (p.width) rows.push(['尺寸', `${p.width} × ${p.height}`]);
  else if (p.mp) rows.push(['清晰度', `${p.mp} MP（按原图比例）`]);
  rows.push(['步数 / CFG', `${p.steps} / ${p.cfg}`]);
  rows.push(['种子', String(p.seed)]);
  rows.push(['采样器', `${p.sampler} / ${p.scheduler}`]);
  rows.push(['模型', [p.unet, p.clip, p.vae].map(genModelShort).join(' · ')]);
  if (p.loras && p.loras.length) rows.push(['LoRA', p.loras.map((l) => `${genLoraLabel(l.name)}  ×${l.strength}`).join('\n')]);
  if (p.denoise != null) rows.push(['重绘幅度', String(p.denoise)]);
  if (p.ctlStrength != null) rows.push(['参考强度 / 作用到', `${p.ctlStrength} / ${p.ctlEnd}`]);
  if (p.editStrength != null && p.editStrength !== 1) rows.push(['改图 LoRA 强度', String(p.editStrength)]);
  rows.push(['SLG', p.slg ? `开（层 ${p.slgLayers}，作用到 ${p.slgEnd}）` : '关']);
  if (p.mode !== 'edit') rows.push(['提示词增强', p.enhance ? '开' : '关']);
  return rows;
}

/** Pixel size of an image the panel gave no size for, read from the image itself; null if it does not load. */
function genImageSize(src) {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => resolve(im.naturalWidth && im.naturalHeight ? [im.naturalWidth, im.naturalHeight] : null);
    im.onerror = () => resolve(null);
    im.src = src;
  });
}

/**
 * The enlarged view. The dialog, its side panel and its buttons are ours; the picture is laid out by
 * PhotoSwipe (static/vendor), which lets it be zoomed with the wheel or two fingers, dragged, and
 * swiped on to the next one. PhotoSwipe's own buttons, counter, ways of closing and focus handling are off.
 */
function genOpenLightbox(items, index) {
  if (typeof PhotoSwipe !== 'function') {
    toast('看图用的组件没有加载出来，刷新页面再试', 'error');
    return;
  }
  const prevFocus = document.activeElement;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const backdrop = genEl('div', 'modal-backdrop gen-lb-backdrop');
  const box = genEl('div', 'card modal gen-lightbox');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', '图片详情');
  box.tabIndex = -1;
  const media = genEl('div', 'gen-lb-media');
  const side = genEl('div', 'gen-lb-side');
  box.append(media, side);
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);

  let pswp = null; // shows the picture; a new one takes its place when an image leaves the list
  let shown = null; // the image the side panel describes
  let meta = null;
  let closed = false;
  let onKey = null;
  const onTop = () => Array.from(document.querySelectorAll('.modal-backdrop')).pop() === backdrop;
  const watch = new ResizeObserver(() => { if (pswp) pswp.updateSize(); });
  watch.observe(media);

  function unmount() {
    const old = pswp;
    if (!old) return;
    pswp = null;
    old.destroy();
    if (old.element) old.element.remove(); // PhotoSwipe takes it out by itself, but a moment later
  }
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    watch.disconnect();
    unmount();
    backdrop.remove();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const go = (d) => {
    if (!pswp) return;
    pswp.mainScroll.moveIndexBy(d, !calm);
    sync();
  };
  // PhotoSwipe takes a pointer's place in its box to be its place on the page less `offset`, and sets
  // `offset` for a box that fills the window: put it right for this box, before every use
  const place = () => {
    if (!pswp || !pswp.element) return;
    const r = pswp.element.getBoundingClientRect();
    pswp.offset.x = r.left + window.pageXOffset;
    pswp.offset.y = r.top + window.pageYOffset;
  };
  ['pointerdown', 'touchstart', 'mousedown'].forEach((t) => media.addEventListener(t, place, { capture: true, passive: true }));

  const nav = (cls, text, label, d) => {
    const b = genEl('button', `gen-lb-nav ${cls}`, text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => go(d));
    return b;
  };
  const prev = nav('prev', '‹', '上一张', -1);
  const next = nav('next', '›', '下一张', 1);
  const zoom = genEl('button', 'gen-lb-zoom');
  zoom.type = 'button';
  zoom.hidden = true;
  zoom.addEventListener('click', () => { if (pswp && pswp.currSlide) pswp.currSlide.toggleZoom(); });
  const loading = genEl('span', 'gen-lb-loading', '原图加载中…');
  loading.hidden = true;
  media.append(prev, next, zoom, loading);

  function drawZoom() {
    const s = pswp && pswp.currSlide;
    const can = !!s && s.isZoomable();
    zoom.hidden = !can;
    if (!can) return;
    const text = `${Math.round(s.currZoomLevel * 100)}%`;
    const fit = s.currZoomLevel === s.zoomLevels.initial;
    const hint = fit ? `放大到 ${Math.round(s.zoomLevels.secondary * 100)}%` : '缩回到适应大小';
    if (zoom.textContent === text && zoom.dataset.hint === hint) return;
    zoom.textContent = text;
    zoom.dataset.hint = hint;
    zoom.title = fit ? `点一下${hint}；滚轮或双指也能缩放` : `点一下${hint}；按住图片可以拖动`;
    zoom.setAttribute('aria-label', `缩放 ${text}，点一下${hint}`);
  }
  function drawLoading() {
    const s = pswp && pswp.currSlide;
    loading.hidden = !(s && s.content.isLoading());
  }
  function drawMeta() {
    const it = shown;
    if (!it || !meta) return;
    const bits = [];
    if (it.width && it.height) bits.push(`${it.width} × ${it.height}`);
    if (it.waiting) bits.push('待确认，还没放入画廊');
    if (it.mtime) bits.push(new Date(it.mtime * 1000).toLocaleString());
    if (it.size) bits.push(fmtBytes(it.size));
    if (items.length > 1) bits.push(`${items.indexOf(it) + 1} / ${items.length}`);
    meta.textContent = bits.join(' · ');
  }

  /** An image left the list (deleted, kept or discarded): on with the others, or close after the last one. */
  function drop(it) {
    const k = items.indexOf(it);
    if (closed || k < 0) return;
    items.splice(k, 1);
    if (!items.length) {
      close();
      return;
    }
    mount(shown && shown !== it ? items.indexOf(shown) : Math.min(k, items.length - 1));
  }

  function action(label, cls, fn) {
    const b = genEl('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', () => withBusy(b, fn));
    return b;
  }

  function drawSide() {
    const it = shown;
    side.textContent = '';
    const head = genEl('div', 'gen-lb-head');
    const mode = it.params && GEN_MODES[it.params.mode];
    head.append(genEl('h2', '', mode ? mode.label : '图片'));
    const x = genEl('button', 'small ghost', '关闭');
    x.type = 'button';
    x.addEventListener('click', close);
    head.appendChild(x);
    side.appendChild(head);
    meta = genEl('p', 'muted small gen-lb-meta');
    side.appendChild(meta);
    drawMeta();

    if (it.params) {
      const dl = genEl('dl', 'gen-lb-params');
      genParamRows(it.params).forEach(([k, v]) => { dl.append(genEl('dt', '', k), genEl('dd', '', v)); });
      side.appendChild(dl);
      if (it.params.inputs && it.params.inputs.length) {
        const ins = genEl('div', 'gen-lb-inputs');
        ins.appendChild(genEl('span', 'gen-label', '用到的图片'));
        const row = genEl('div', 'gen-lb-input-row');
        it.params.inputs.forEach((name) => {
          const im = genEl('img');
          im.src = genInputThumb(name);
          im.alt = name;
          im.title = name;
          row.appendChild(im);
        });
        ins.appendChild(row);
        side.appendChild(ins);
      }
    } else {
      side.appendChild(genEl('p', 'muted small', it.path
        ? `${it.path}：不是生图页生成的（比如在 ComfyUI 里生成），没有记录参数。`
        : '没有记录参数。'));
    }

    const acts = genEl('div', 'gen-lb-actions');
    if (it.waiting) {
      // not in the gallery yet: the user's verdict, then on to the next one
      const verdict = (keep) => async () => {
        await genDecide([it.waiting], keep);
        if (GEN.decided.has(it.waiting.path)) drop(it);
      };
      acts.appendChild(action('放入画廊', 'small primary', verdict(true)));
      acts.appendChild(action('丢弃', 'small', verdict(false)));
    }
    const dl = genEl('a', 'gen-btn-link', '下载');
    dl.href = it.src;
    dl.download = it.name || 'image.png';
    acts.appendChild(dl);
    if (it.params && GEN_MODES[it.params.mode]) {
      acts.appendChild(action('复用参数', it.waiting ? 'small' : 'small primary', async () => {
        close();
        genApplyParams(it.params);
      }));
      acts.appendChild(action('复制提示词', 'small', async () => {
        await navigator.clipboard.writeText(it.params.prompt);
        toast('已复制', 'success');
      }));
    }
    [['edit', '拿去改图'], ['control', '按它的构图重画'], ['img2img', '拿去图生图']].forEach(([m, label]) => {
      acts.appendChild(action(label, 'small', async () => {
        await genUseImage(it, m);
        close();
      }));
    });
    if (it.path) {
      acts.appendChild(action('删除', 'small danger', async () => {
        if (!(await memConfirm('从面板上删除这张图片？删除后无法恢复。', { okText: '删除' }))) return;
        await api('DELETE', `${genApi('/gallery')}?path=${genEnc(it.path)}`);
        const g = GEN.gallery;
        g.items = g.items.filter((x) => x.path !== it.path);
        g.total = Math.max(0, g.total - 1);
        genRenderGallery();
        drop(it);
        toast('已删除');
      }));
    }
    side.appendChild(acts);
    side.scrollTop = 0;
    // the button that had the focus is gone with the old panel
    if (onTop() && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
  }

  /** Bring the buttons and the side panel in line with the picture PhotoSwipe shows or is moving to. */
  function sync() {
    if (!pswp) return;
    const k = pswp.potentialIndex;
    prev.hidden = items.length < 2;
    next.hidden = items.length < 2;
    [[prev, k <= 0], [next, k >= items.length - 1]].forEach(([b, off]) => {
      if (off && document.activeElement === b) box.focus({ preventScroll: true });
      b.disabled = off;
    });
    if (items[k] && items[k] !== shown) {
      shown = items[k];
      drawSide();
    }
    drawZoom();
    drawLoading();
  }

  const note = (text) => ({ html: `<p class="gen-lb-note">${text}</p>` });
  /** What PhotoSwipe is to show for an image: it lays a picture out by its pixel size, before the picture is there. */
  function slideData(it) {
    if (it.width && it.height) {
      return {
        src: it.src, width: it.width, height: it.height, msrc: it.thumb || undefined,
        alt: it.params ? it.params.prompt.slice(0, 120) : it.name,
      };
    }
    if (it.broken) return note('图片没能加载。');
    if (!it.sizing) {
      it.sizing = genImageSize(it.src).then((wh) => {
        if (wh) {
          it.width = wh[0];
          it.height = wh[1];
        } else {
          it.broken = true;
        }
        const k = items.indexOf(it);
        if (closed || !pswp || k < 0) return;
        pswp.refreshSlideContent(k);
        if (it === shown) drawMeta();
      });
    }
    return note('加载中…');
  }

  function mount(i) {
    unmount();
    const p = new PhotoSwipe({
      appendToEl: media,
      index: i,
      getViewportSizeFn: () => ({ x: media.clientWidth, y: media.clientHeight }),
      // what this view does without: PhotoSwipe's buttons and counter, its ways of closing, its focus handling
      arrowPrev: false, arrowNext: false, zoom: false, close: false, counter: false, preloader: false,
      escKey: false, closeOnVerticalDrag: false, pinchToClose: false, clickToCloseNonZoomable: false,
      bgClickAction: false, tapAction: false, trapFocus: false, returnFocus: false,
      showHideAnimationType: 'none',
      loop: false,
      // what it is here for: a click or a double tap zooms between fitting the box and full size
      imageClickAction: 'zoom',
      doubleTapAction: 'zoom',
      secondaryZoomLevel: (z) => (z.fit <= 0.8 ? 1 : 2),
      maxZoomLevel: (z) => Math.max(1, Math.min(Math.max(2, z.fit * 4), 8192 / Math.max(z.elementSize.x, z.elementSize.y))),
      errorMsg: '图片没能加载。',
    });
    pswp = p;
    const on = (name, fn) => p.on(name, (e) => { if (p === pswp) fn(e); });
    p.addFilter('numItems', () => items.length);
    p.addFilter('itemData', (_data, k) => slideData(items[k]));
    // the small picture of the gallery stands in until the full one has arrived, for every image
    p.addFilter('placeholderSrc', (src, content) => content.data.msrc || src);
    on('updateScrollOffset', place);
    on('wheel', (e) => {
      // PhotoSwipe's own wheel zooming takes the pointer's place in the window for its place in the box:
      // the same zooming, with the place in the box
      e.preventDefault();
      const ev = e.originalEvent;
      const s = p.currSlide;
      if (!s || !s.isZoomable()) return;
      const r = p.element.getBoundingClientRect();
      const turn = -ev.deltaY * (ev.deltaMode === 1 ? 0.05 : ev.deltaMode ? 1 : 0.002);
      s.zoomTo(s.currZoomLevel * 2 ** turn, { x: ev.clientX - r.left, y: ev.clientY - r.top });
    });
    on('keydown', (e) => {
      // of PhotoSwipe's keys this view keeps z (zoom) and, on an enlarged picture, up and down (move it);
      // the others are handled in onKey, and none while a dialog lies over this one
      const ev = e.originalEvent;
      const keep = ev.key === 'z' || ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && p.currSlide && p.currSlide.isPannable());
      if (!keep || ev.defaultPrevented || !onTop()) e.preventDefault();
    });
    on('change', sync);
    on('moveMainScroll', sync);
    on('zoomPanUpdate', drawZoom);
    on('loadComplete', drawLoading);
    on('close', close);
    p.init();
    p.element.setAttribute('role', 'group');
    p.element.setAttribute('aria-label', '图片');
    place();
    sync();
    drawMeta();
  }

  onKey = (e) => {
    if (!onTop()) return; // a confirm dialog on top handles its own keys
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      // the focus stays in the dialog
      const stops = Array.from(box.querySelectorAll('button:not(:disabled), a[href]')).filter((el) => el.offsetParent);
      const at = stops.indexOf(document.activeElement);
      e.preventDefault();
      if (stops.length) stops[(e.shiftKey ? Math.max(at, 0) - 1 + stops.length : at + 1) % stops.length].focus();
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
      && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
      e.preventDefault();
      go(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });

  mount(index);
  box.focus({ preventScroll: true });
}

function genApplyParams(p) {
  const mode = p.mode;
  const f = { ...genDefaults(mode), ...GEN.forms[mode] };
  ['prompt', 'negative', 'steps', 'cfg', 'sampler', 'scheduler', 'slg', 'slgLayers', 'slgEnd', 'enhance', 'mp',
    'denoise', 'editStrength', 'ctlStrength', 'ctlEnd', 'shift'].forEach((k) => { if (p[k] !== undefined) f[k] = p[k]; });
  const prof = GEN_PROFILE[genProfile()];
  ['unet', 'clip', 'vae'].forEach((k) => { f[k] = p[k] && p[k] !== prof[k] && !GEN_RETIRED.includes(p[k]) ? p[k] : ''; });
  f.loras = (p.loras || []).map((l) => ({ name: l.name, strength: l.strength }));
  f.seed = p.seed;
  f.seedRandom = false;
  f.count = 1;
  if (mode === 't2i') {
    const known = GEN_ASPECTS.some(([k]) => k === p.aspect);
    const [w, h] = known ? genSize({ ...f, aspect: p.aspect }) : [0, 0];
    if (known && w === p.width && h === p.height) {
      f.aspect = p.aspect;
    } else {
      f.aspect = 'custom';
      f.width = p.width;
      f.height = p.height;
    }
  }
  GEN.forms[mode] = f;
  if (p.inputs && GEN.inputs[mode]) {
    genReleaseInputs(GEN.inputs[mode]);
    GEN.inputs[mode] = p.inputs.slice(0, GEN_MODES[mode].images).map((name) => ({ name, url: genInputThumb(name) }));
  }
  genSetMode(mode);
  $('#gen-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast('已填入这张图的参数（种子已固定，改提示词或参数再生成）', 'success');
}

async function genUseImage(it, mode) {
  const res = await fetch(it.src, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`读取图片失败（HTTP ${res.status}）`);
  const blob = await res.blob();
  const type = /^image\/(png|jpeg|webp)$/.test(blob.type) ? blob.type : 'image/png';
  const file = new File([blob], it.name || 'image.png', { type });
  genReleaseInputs(GEN.inputs[mode]);
  GEN.inputs[mode] = [{ file, url: URL.createObjectURL(file) }];
  genSetMode(mode);
  $('#gen-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#gen-prompt').focus({ preventScroll: true });
}

// ---------- events ----------

function genOnField(e) {
  const el = e.target;
  const k = el.dataset && el.dataset.k;
  if (!k) return;
  const f = GEN.forms[GEN.mode];
  if (!f) return;
  let v;
  if (el.type === 'checkbox') {
    v = el.checked;
  } else if (GEN_NUM_KEYS.has(k)) {
    v = parseFloat(el.value);
    if (!Number.isFinite(v)) {
      if (e.type === 'input') return;
      v = genDefaults(GEN.mode)[k];
      el.value = v;
    }
  } else {
    v = el.value;
  }
  f[k] = v;
  if (k === 'denoise') $('#gen-denoise-out').textContent = genClamp(v, 0, 1, 0.6).toFixed(2);
  if (k === 'mp' || k === 'width' || k === 'height') genRenderSize(f);
  if (k === 'slg') $$('#gen-form [data-show="slg"]').forEach((x) => { x.hidden = !v; });
  // a value from before the short lists leaves its list once something else is chosen
  if (k === 'sampler' || k === 'scheduler') genFillSelects(f);
  if (['count', 'unet', 'clip', 'vae', 'prompt'].includes(k)) genRenderHint();
  genSaveForms();
}

function genInit() {
  genLoadSaved();
  const modes = $('#gen-modes');
  GEN_MODE_KEYS.forEach((m) => {
    const b = genEl('button');
    b.type = 'button';
    b.dataset.mode = m;
    b.setAttribute('role', 'tab');
    b.append(genEl('span', 'gen-mode-name', GEN_MODES[m].label), genEl('small', '', GEN_MODES[m].sub));
    b.addEventListener('click', () => genSetMode(m));
    modes.appendChild(b);
  });

  const form = $('#gen-form');
  form.addEventListener('input', genOnField);
  form.addEventListener('change', genOnField);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = $('#btn-gen-go');
    withBusy(btn, genGenerate).finally(() => genRenderHint());
  });
  const prompt = $('#gen-prompt');
  const keepCaret = () => { GEN.caret = [prompt.selectionStart, prompt.selectionEnd]; };
  ['keyup', 'click', 'select', 'input'].forEach((ev) => prompt.addEventListener(ev, keepCaret));
  prompt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  const drop = $('#gen-drop');
  drop.addEventListener('click', () => genPickFile(null));
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      genPickFile(null);
    }
  });
  $('#gen-file').addEventListener('change', (e) => {
    if (e.target.files.length) genAddFiles(e.target.files, genPickAt);
    e.target.value = '';
    genPickAt = null;
  });
  const card = $('#gen-card');
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  card.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    card.classList.add('drag-over');
  });
  card.addEventListener('dragleave', (e) => {
    if (!card.contains(e.relatedTarget)) card.classList.remove('drag-over');
  });
  card.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    card.classList.remove('drag-over');
    genAddFiles(e.dataTransfer.files, null);
  });
  document.addEventListener('paste', (e) => {
    if (!GEN.visible || !e.clipboardData) return;
    const files = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    genAddFiles(files, null);
  });

  $('#btn-gen-lora-add').addEventListener('click', () => {
    const f = GEN.forms[GEN.mode];
    const names = genLoraOptions();
    const unused = names.find((n) => !f.loras.some((l) => l.name === n));
    f.loras.push({ name: unused || names[0] || '', strength: 1 });
    genSaveForms();
    genRenderLoras();
    genRenderTriggers();
    genRenderHint();
  });
  $('#btn-gen-reset').addEventListener('click', () => {
    const f = GEN.forms[GEN.mode];
    GEN.forms[GEN.mode] = { ...genDefaults(GEN.mode), prompt: f.prompt, negative: f.negative, loras: f.loras };
    genSaveForms();
    genRenderForm();
    toast(`「${GEN_MODES[GEN.mode].label}」的参数已恢复默认`);
  });
  $('#btn-gen-clear').addEventListener('click', () => {
    GEN.jobs = GEN.jobs.filter((j) => j.machine !== GEN.machine || j.status === 'queued' || j.status === 'running');
    genSaveJobs();
    genRenderJobs();
    genRenderStage();
  });
  const stageImg = $('#gen-stage-img');
  stageImg.addEventListener('click', () => {
    if (stageImg.dataset.path) genOpenWaiting(stageImg.dataset.path);
  });
  stageImg.addEventListener('error', genOnStageError);
  // the verdict on the image the stage shows
  const shown = () => genWaiting().filter((it) => it.path === GEN.sel);
  $('#btn-gen-keep').addEventListener('click', (e) => withBusy(e.currentTarget, () => genDecide(shown(), true)));
  $('#btn-gen-discard').addEventListener('click', (e) => withBusy(e.currentTarget, () => genDecide(shown(), false)));
  $('#btn-gen-keep-all').addEventListener('click', (e) => withBusy(e.currentTarget, () => genDecide(genWaiting(), true)));
  $('#btn-gen-deploy').addEventListener('click', (e) => withBusy(e.target, async () => {
    const key = e.target.dataset.key;
    if (!key) {
      activateTab('dashboard');
      history.replaceState(null, '', '#dashboard');
      $('#comfy-card').scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    const [account, session] = key.split('/');
    await comfyDeploy(account, session);
  }));
  $('#gen-machine').addEventListener('change', (e) => {
    if (!e.target.value) return;
    genSetMachine(e.target.value);
    genActivate();
  });
  $('#btn-gen-comfy').addEventListener('click', () => {
    const s = genComfyState();
    if (s) window.open(s.url, '_blank', 'noopener');
  });
  $('#gen-gallery-mine').addEventListener('change', (e) => {
    GEN.gallery = { ...GEN.gallery, items: [], total: 0, mine: e.target.checked, loading: false, again: false, dirty: true };
    genLoadGallery(true);
  });
  $('#btn-gen-gallery-refresh').addEventListener('click', () => genLoadGallery(true));
  $('#btn-gen-more').addEventListener('click', () => genLoadGallery(false));
  window.addEventListener('beforeunload', () => {
    genSaveForms(true);
    genSaveJobs();
  });
  // pick up models downloaded meanwhile and verdicts given elsewhere, reconnect after outages
  setInterval(() => {
    if (!GEN.visible) return;
    GEN.waiting.dirty = true;
    genActivate();
  }, 30000);
}

genInit();
