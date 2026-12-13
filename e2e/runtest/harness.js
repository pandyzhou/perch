// Browser side of the runner checks (run.mjs evaluates it in the panel page after loading /runners.js):
// a minimal `page` for PageRunners.comfyui, wired the way pagegen.js would, a fetch wrapper that logs
// requests and lets a check answer instead of the network, and the 素材库 events passed to the runners.
(() => {
  if (window.T) return;
  const T = { pages: [], reqs: [], hooks: [], libEvents: 0 };
  window.T = T;
  T.PROMPT = window.T_PROMPT;

  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opt = {}) => {
    const u = String(url);
    const rec = { url: u, method: String(opt.method || 'GET').toUpperCase(), at: Date.now() };
    if (opt.body instanceof FormData) {
      rec.form = Array.from(opt.body.entries()).map(([k, v]) => [k, typeof v === 'string' ? v : { name: v.name, size: v.size, type: v.type }]);
    } else if (typeof opt.body === 'string') {
      rec.body = opt.body;
    }
    T.reqs.push(rec);
    for (const h of T.hooks) {
      const r = await h(u, opt, rec);
      if (r) {
        rec.hooked = true;
        rec.status = r.status;
        return r;
      }
    }
    const res = await realFetch(url, opt);
    rec.status = res.status;
    return res;
  };

  // app.js hands every `library` event to pageOnLibrary (pageHook, since T6): the generator passes it on to its pages
  const origLib = window.pageOnLibrary;
  window.pageOnLibrary = (change) => {
    if (typeof origLib === 'function') origLib(change);
    T.libEvents += 1;
    T.pages.forEach((h) => h.r.libraryChanged(change));
  };

  T.spec = {
    runner: 'comfyui',
    lists: {
      loras: { models: 'loras' }, unets: { models: 'diffusion_models' }, clips: { models: 'text_encoders' }, vaes: { models: 'vae' },
      samplers: { enum: 'KSampler.sampler_name' }, schedulers: { enum: 'KSampler.scheduler' }, moge: { enum: 'LoadMoGeModel.model_name' },
      extra: { setting: 'extra_models', folder: 'loras' },
    },
    inputs: [{ id: 'images', type: 'images' }, { id: 'prompt', type: 'textarea', prompt: true }],
    outputs: [{ id: 'image', type: 'image', label: '图片', pending: true }, { id: 'enhanced', type: 'text', label: '增强后的提示词' }],
    progress: {
      stages: {
        KSampler: '采样', SamplerCustom: '采样', TextGenerateV2: '扩写提示词', UNETLoader: '加载模型', CLIPLoader: '加载文本编码器', VAELoader: '加载 VAE',
        CLIPTextEncode: '编码提示词', VAEDecode: '解码图片', SaveImage: '保存',
      },
    },
  };

  T.make = (over = {}) => {
    const log = [];
    const st = { machine: 'default/grab-1765341021', visible: true, preview: null, queue: null, sel: null, previews: 0, decoded: 0, stages: [], queues: [] };
    const inst = () => {
      const m = (state.machines || []).find((x) => `${x.account}/${x.session}` === st.machine);
      return m ? m.instances.find((i) => i.plugin === page.plugin) : null;
    };
    const page = {
      plugin: 'moss-image',
      spec: T.spec,
      pluginName: () => (pluginById(page.plugin) || {}).name || page.plugin,
      machineKey: () => st.machine,
      ready: () => { const i = inst(); return !!(i && i.phase === 'ready' && i.connected); },
      visible: () => st.visible,
      setting: (id) => ((pluginById(page.plugin) || {}).settings || {})[id],
      select: (p) => { st.sel = p; log.push(['select', p]); },
      selected: () => st.sel,
      jobChanged: (job, full) => {
        log.push(['changed', job ? job.id : null, !!full, job ? job.status : null]);
        if (job && job.stage && !st.stages.includes(job.stage)) st.stages.push(job.stage);
      },
      jobFinished: (job) => log.push(['finished', job.id, job.status, job.files.length]),
      preview(jobId, url) {
        if (!arguments.length) return st.preview;
        st.preview = url ? { url, job: jobId } : null;
        log.push(['preview', jobId, url ? 'url' : null]);
        if (url) {
          st.previews += 1;
          const im = new Image();
          im.onload = () => { if (im.naturalWidth > 0) st.decoded += 1; };
          im.src = url;
        }
      },
      queue(n) {
        if (!arguments.length) return st.queue;
        st.queue = n;
        st.queues.push(n);
        log.push(['queue', n]);
      },
      ...over,
    };
    const h = { page, log, st };
    h.r = PageRunners.comfyui(page);
    T.pages.push(h);
    return h;
  };

  /** A build result like MOSS's for a text-to-image job (the recorded prompt), with this job's text, seed and prefix. */
  T.built = (h, text, opts = {}) => {
    const jc = h.r.jobCtx('t2i', opts.index || 0, opts.count || 1);
    const p = JSON.parse(JSON.stringify(T.PROMPT.prompt));
    const seed = Math.floor(Math.random() * 2 ** 40);
    p['4'].inputs.prompt = text;
    p['9'].inputs.seed = seed;
    p['11'].inputs.filename_prefix = jc.prefix;
    const meta = { ...T.PROMPT.extra_data.extra_pnginfo.colab_grabber, prompt: text, seed };
    return { built: { prompt: p, meta, outputs: { enhanced: '5' }, preview: opts.preview !== false }, job: { ...jc, mode: 't2i', values: { prompt: text } } };
  };
  T.submit = async (h, text, opts) => {
    const { built, job } = T.built(h, text, opts);
    return (await h.r.submit(built, job)).id;
  };
  T.job = (h, id) => h.r.jobs.find((j) => j.id === id) || null;
  T.copy = (x) => JSON.parse(JSON.stringify(x));
})();
