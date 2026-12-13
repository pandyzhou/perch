// hello-comfy: the form of one mode into a small ComfyUI workflow.
function build(form, ctx) {
  const v = form.values;
  const side = v.big ? 768 : 512;
  const g = cg.graph();
  const text = g.add('CLIPTextEncode', { text: `${v.style === 'neon' ? 'neon, ' : ''}${String(v.prompt || '').trim()}` });
  const latent = g.add('EmptyLatentImage', { width: side, height: side, batch_size: 1 });
  const samples = g.add('KSampler', { seed: Math.floor(Math.random() * 1e9), steps: v.steps, cfg: 3, positive: g.out(text), latent_image: g.out(latent) });
  const image = g.add('VAEDecode', { samples: g.out(samples) });
  g.add('SaveImage', { images: g.out(image), filename_prefix: ctx.job.prefix });
  return { prompt: g.prompt, meta: { v: 1, mode: form.mode, prompt: String(v.prompt || '').trim(), steps: v.steps }, preview: true };
}
