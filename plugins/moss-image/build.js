// MOSS-Image: turns the page's form into a ComfyUI workflow (API format), after ComfyUI's official
// MOSS-Image templates. Runs in the panel's sandbox: no network, no page, no login.
// The page spec (plugin.yaml, page:) owns the inputs, their ranges and defaults: the values arrive
// here already resolved and clamped, so the ranges live in one place only.

/** The modes this file can build a workflow for (plugin.yaml page.modes). */
const MODES = ['t2i', 'edit', 'control', 'img2img'];

/**
 * The background files under the names plugin 1.0.0 downloaded them as: a machine deployed
 * with it has no MOSS_EDIT_LORA etc. in its env until it is redeployed.
 */
const STAGE1_FILES = {
  edit: 'moss_image_edit_lora_rank_64_bf16.safetensors',
  control: 'moss_image_color_depth_control.safetensors',
  moge: 'moge_3_vitg_fp16.safetensors',
};

/** Shown instead of the file list when only background downloads are missing: they arrive by themselves. */
const BACKGROUND_NOTE = '这个方式要用的模型还在机器上后台下载（改图和重画的模型一共约 3 GB，一般一两分钟），下载完就能生成。';

/** The background files of this machine (plugin.yaml machine.env, as deployed). */
function deployed(ctx) {
  const env = (ctx && ctx.machine && ctx.machine.env) || {};
  return {
    edit: env.MOSS_EDIT_LORA || STAGE1_FILES.edit,
    control: env.MOSS_CTL_LORA || STAGE1_FILES.control,
    moge: env.MOSS_MOGE || STAGE1_FILES.moge,
  };
}

/** Picture names on the service; also takes the form-state shape [{name}]. */
function pictureNames(list) {
  return (list || []).map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean);
}

/**
 * The params stored in the PNG (colab_grabber, v1 layout, keys in this order): 复用参数 and the
 * 素材库's params table read them back, also from pictures made by the old page.
 */
function params(form) {
  const v = form.values;
  const mode = form.mode;
  const size = v.size || {};
  const p = {
    v: 1,
    mode,
    prompt: String(v.prompt || '').trim(),
    negative: String(v.negative || '').trim(),
    steps: v.steps,
    cfg: v.cfg,
    seed: v.seed,
    sampler: v.sampler,
    scheduler: v.scheduler,
    unet: v.unet,
    clip: v.clip,
    vae: v.vae,
    loras: (v.loras || []).map((l) => ({ name: l.name, strength: l.strength })),
    slg: !!v.slg,
    slgLayers: v.slgLayers,
    slgEnd: v.slgEnd,
    mp: size.mp,
  };
  if (mode === 't2i') Object.assign(p, { aspect: size.aspect, width: size.width, height: size.height });
  else p.inputs = pictureNames(v.images);
  if (mode === 'edit') p.editStrength = v.editStrength;
  if (mode === 'control') Object.assign(p, { ctlStrength: v.ctlStrength, ctlEnd: v.ctlEnd, shift: v.shift });
  if (mode === 'img2img') p.denoise = v.denoise;
  return p;
}

/**
 * The API prompt of one picture. Follows the official templates: text to image, Image Edit and
 * Color/Depth Control; image to image is the text-to-image graph sampling from the encoded picture.
 */
function graph(p, ctx) {
  const files = deployed(ctx);
  const g = cg.graph();

  const clip = g.add('CLIPLoader', { clip_name: p.clip, type: 'moss_image', device: 'default' });
  const vae = g.add('VAELoader', { vae_name: p.vae });
  let model = g.out(g.add('UNETLoader', { unet_name: p.unet, weight_dtype: 'default' }));
  const lora = (name, strength) => {
    model = g.out(g.add('LoraLoaderModelOnly', { model, lora_name: name, strength_model: strength }));
  };
  if (p.mode === 'edit') lora(files.edit, p.editStrength);
  if (p.mode === 'control') lora(files.control, 1);
  p.loras.forEach((l) => lora(l.name, l.strength));
  if (p.mode === 'control') {
    model = g.out(g.add('TemporalScoreRescaling', { model, tsr_k: 0.95, tsr_sigma: 1 }));
    model = g.out(g.add('ModelSamplingAuraFlow', { model, shift: p.shift, sampling: 'flow' }));
  }
  if (p.slg) {
    model = g.out(g.add('SkipLayerGuidanceDiTSimple', {
      model, double_layers: '', single_layers: p.slgLayers, start_percent: 0, end_percent: p.slgEnd,
    }));
  }

  // pictures, scaled to the chosen size; the first one sets the output size
  const pictures = (p.inputs || []).map((name) => {
    const img = g.add('LoadImage', { image: name });
    return g.add('ImageScaleToTotalPixels', { image: g.out(img), upscale_method: 'lanczos', megapixels: p.mp, resolution_steps: 16 });
  });
  let width = p.width;
  let height = p.height;
  if (pictures.length) {
    const size = g.add('GetImageSize', { image: g.out(pictures[0]) });
    width = g.out(size, 0);
    height = g.out(size, 1);
  }

  let positive;
  let negative;
  if (p.mode === 'edit') {
    const encode = (text) => {
      const inputs = { clip: g.out(clip), prompt: text, edit_format: 'Moss-Image-Edit', image_strength: 1, vae: g.out(vae) };
      pictures.forEach((id, i) => { inputs[`images.image_${i}`] = g.out(id); });
      return g.out(g.add('TextEncodeMOSSImageEdit', inputs));
    };
    positive = encode(p.prompt);
    negative = encode(p.negative);
  } else {
    positive = g.out(g.add('CLIPTextEncode', { text: p.prompt, clip: g.out(clip) }));
    negative = g.out(g.add('CLIPTextEncode', { text: p.negative, clip: g.out(clip) }));
  }

  let samples;
  if (p.mode === 'control') {
    const moge = g.add('LoadMoGeModel', { model_name: files.moge });
    const geometry = g.add('MoGeInference', {
      moge_model: g.out(moge), image: g.out(pictures[0]), resolution_level: 9, fov_x_degrees: 0, batch_size: 4,
      force_projection: true, apply_mask: true, refine_steps: 3,
    });
    const depth = g.add('MoGeRender', { moge_geometry: g.out(geometry), output: 'depth' });
    const ctl = g.add('MOSSImageControl', {
      positive, negative, vae: g.out(vae), depth_map: g.out(depth), strength: p.ctlStrength, start_percent: 0, end_percent: p.ctlEnd,
    });
    const latent = g.add('EmptyLatentImage', { width, height, batch_size: 1 });
    // the template samples ER-SDE through its own node; other samplers by name
    const sampler = p.sampler === 'er_sde'
      ? g.add('SamplerER_SDE', { solver_type: 'ER-SDE', max_stage: 3, eta: 1, s_noise: 1.05 })
      : g.add('KSamplerSelect', { sampler_name: p.sampler });
    const sigmas = g.add('BasicScheduler', { model, scheduler: p.scheduler, steps: p.steps, denoise: 1 });
    samples = g.out(g.add('SamplerCustom', {
      model, add_noise: true, noise_seed: p.seed, cfg: p.cfg, positive: g.out(ctl, 0), negative: g.out(ctl, 1),
      sampler: g.out(sampler), sigmas: g.out(sigmas), latent_image: g.out(latent),
    }));
  } else {
    const latent = p.mode === 'img2img'
      ? g.add('VAEEncode', { pixels: g.out(pictures[0]), vae: g.out(vae) })
      : g.add('EmptyFlux2LatentImage', { width, height, batch_size: 1 });
    samples = g.out(g.add('KSampler', {
      model, seed: p.seed, steps: p.steps, cfg: p.cfg, sampler_name: p.sampler, scheduler: p.scheduler,
      positive, negative, latent_image: g.out(latent), denoise: p.mode === 'img2img' ? p.denoise : 1,
    }));
  }
  const image = g.add('VAEDecode', { samples, vae: g.out(vae) });
  // the panel's unique prefix under gen/new/: the user's verdict finds the file by that name
  const prefix = (ctx && ctx.job && ctx.job.prefix) || `gen/new/${p.mode}`;
  g.add('SaveImage', { images: g.out(image), filename_prefix: prefix });
  return { prompt: g.prompt };
}

/** Files the machine lacks (only lists it could read count), and the text when all are background downloads. */
function missing(p, ctx) {
  const lists = (ctx && ctx.lists) || {};
  const files = deployed(ctx);
  const list = [];
  const need = (have, file) => { if (cg.missing(have, file)) list.push(file); };
  need(lists.unets, p.unet);
  need(lists.clips, p.clip);
  need(lists.vaes, p.vae);
  p.loras.forEach((l) => need(lists.loras, l.name));
  if (p.mode === 'edit') need(lists.loras, files.edit);
  if (p.mode === 'control') {
    need(lists.loras, files.control);
    need(lists.moge, files.moge);
  }
  const background = [files.edit, files.control, files.moge];
  const note = list.length && list.every((f) => background.includes(f)) ? BACKGROUND_NOTE : '';
  return { list, note };
}

function build(form, ctx) {
  if (!MODES.includes(form.mode)) throw new Error(`build.js 里还没有「${form.mode}」这个方式的工作流`);
  const p = params(form);
  const g = graph(p, ctx);
  const m = missing(p, ctx);
  const result = {
    prompt: g.prompt,
    meta: p,
    preview: form.values.preview !== false,
    missing: m.list,
  };
  if (m.note) result.missing_note = m.note;
  return result;
}

/** A prompt of only spaces is not empty to a plain "required" check, but the old page refused it. */
/**
 * 扩写 with the machine's text model (the page's 扩写 button, 「机器上的模型」): a workflow that only
 * lets the text encoder write on the prompt and reports the text (the PreviewAny node `text`). The
 * instruction is the 设置 tab's (ctx.expandSystem). A random seed: a second 扩写 of the same prompt
 * should not be ComfyUI's cached answer.
 */
function expand(form, ctx) {
  const p = params(form);
  if (!p.prompt) throw cg.error('先写提示词', 'prompt');
  const g = cg.graph();
  const clip = g.add('CLIPLoader', { clip_name: p.clip, type: 'moss_image', device: 'default' });
  const tg = g.add('TextGenerateV2', {
    clip: g.out(clip), prompt: p.prompt, max_length: 4096, sampling_mode: 'on',
    'sampling_mode.temperature': 0.7, 'sampling_mode.top_k': 64, 'sampling_mode.top_p': 0.95, 'sampling_mode.min_p': 0.05,
    'sampling_mode.repetition_penalty': 1, 'sampling_mode.presence_penalty': 0, 'sampling_mode.seed': Math.floor(Math.random() * 2147483647),
    thinking: false, use_default_template: true, mtp: 'auto', system_prompt: String((ctx && ctx.expandSystem) || ''),
  });
  const text = g.add('PreviewAny', { source: g.out(tg) });
  return { prompt: g.prompt, text };
}

function validate(form, ctx) {
  const input = promptInput(ctx);
  if (String(form.values[input.id] || '').trim()) return [];
  const message = requiredText(ctx, form.mode, input);
  return message ? [{ input: input.id, message }] : [];
}

/** The keys 复用参数 copies from a picture's params as they are (the old page's list). */
const REUSED = ['prompt', 'negative', 'steps', 'cfg', 'sampler', 'scheduler', 'slg', 'slgLayers', 'slgEnd',
  'denoise', 'editStrength', 'ctlStrength', 'ctlEnd', 'shift'];

/**
 * A picture's params (v1, from this file or the old page) as form values. The page then applies
 * the generic rules: deployed or retired models follow the deployment, the seed is fixed, the
 * count is 1, the size is checked against the ratios, and the pictures are cut to the mode's max.
 */
function fromParams(p, ctx) {
  if (!p || typeof p !== 'object' || !MODES.includes(p.mode)) return null;
  if (ctx && ctx.page && !modeOf(ctx, p.mode)) return null;
  const values = {};
  REUSED.forEach((k) => { if (p[k] !== undefined) values[k] = p[k]; });
  if (p.aspect !== undefined) values.size = { aspect: p.aspect, mp: p.mp, width: p.width, height: p.height };
  else if (p.mp !== undefined) values.size = { mp: p.mp };
  ['unet', 'clip', 'vae'].forEach((k) => { values[k] = p[k] || ''; });
  values.loras = (p.loras || []).map((l) => ({ name: l.name, strength: l.strength }));
  values.seed = { value: p.seed, random: false };
  if (Array.isArray(p.inputs)) values.images = p.inputs.map((name) => ({ name }));
  return { mode: p.mode, values };
}

/** The params table of the enlarged view: the old page's rows, with the labels of the page spec. */
function describe(p, ctx) {
  const mode = modeOf(ctx, p.mode);
  const rows = [];
  rows.push(['方式', mode ? mode.label : p.mode]);
  rows.push([mode ? promptLabel(ctx, mode) : '提示词', String(p.prompt || '')]);
  if (p.negative) rows.push(['反向提示词', p.negative]);
  if (p.width) rows.push(['尺寸', `${p.width} × ${p.height}`]);
  else if (p.mp) rows.push(['清晰度', `${p.mp} MP（按原图比例）`]);
  rows.push(['步数 / CFG', `${p.steps} / ${p.cfg}`]);
  rows.push(['种子', String(p.seed)]);
  rows.push(['采样器', `${p.sampler} / ${p.scheduler}`]);
  rows.push(['模型', ['unet', 'clip', 'vae'].map((k) => fileLabel(ctx, k, p[k])).join(' · ')]);
  if (p.loras && p.loras.length) rows.push(['LoRA', p.loras.map((l) => `${loraLabel(ctx, l.name)}  ×${l.strength}`).join('\n')]);
  if (p.denoise != null) rows.push(['重绘幅度', String(p.denoise)]);
  if (p.ctlStrength != null) rows.push(['参考强度 / 作用到', `${p.ctlStrength} / ${p.ctlEnd}`]);
  if (p.editStrength != null && p.editStrength !== 1) rows.push(['改图 LoRA 强度', String(p.editStrength)]);
  rows.push(['SLG', p.slg ? `开（层 ${p.slgLayers}，作用到 ${p.slgEnd}）` : '关']);
  // pictures of the time when the generation itself expanded the prompt
  if (p.enhance) rows.push(['提示词增强', '开（生成时在机器上扩写过）']);
  return rows;
}

// ---------- reading the page spec (ctx.page) ----------

function modeOf(ctx, id) {
  const modes = (ctx && ctx.page && ctx.page.modes) || [];
  return modes.find((m) => m && m.id === id) || null;
}

function specInputs(ctx) {
  return ((ctx && ctx.page && ctx.page.inputs) || []).filter(Boolean);
}

function promptInput(ctx) {
  return specInputs(ctx).find((i) => i.prompt === true) || { id: 'prompt', label: '提示词', required: '先写提示词' };
}

/** A mode's override of an input (override: in plugin.yaml), {} when it has none. */
function overrideOf(mode, id) {
  return (mode && mode.override && mode.override[id]) || {};
}

function promptLabel(ctx, mode) {
  const input = promptInput(ctx);
  return overrideOf(mode, input.id).label || input.label || '提示词';
}

/** The message of a required input in a mode, '' when it is not required. */
function requiredText(ctx, modeId, input) {
  const o = overrideOf(modeOf(ctx, modeId), input.id);
  const req = o.required != null ? o.required : input.required;
  if (!req) return '';
  return req === true ? `请填写「${o.label || input.label || input.id}」` : String(req);
}

/** A model file's short name from the input's names (plugin.yaml), else the file name. */
function fileLabel(ctx, inputId, file) {
  return file ? (cg.label(ctx, inputId, file) || file) : '-';
}

/** 「short name · file」 from the extra model's name (up to " | " or " · "), else the file name. */
function loraLabel(ctx, name) {
  const input = specInputs(ctx).find((i) => i.type === 'loras');
  const setting = (input && input.info) || 'extra_models';
  const list = (ctx && ctx.settings && ctx.settings[setting]) || [];
  const info = Array.isArray(list)
    ? list.find((x) => x && (x.filename === name || String(name).endsWith(`/${x.filename}`)))
    : null;
  const short = info ? String(info.name || '').split(/\s[|·]\s/)[0].trim() : '';
  return short ? `${short} · ${name}` : name;
}
