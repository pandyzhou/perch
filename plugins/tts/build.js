// 语音合成（占位）：把表单变成语音服务的请求（POST /jobs），再读服务的回复。
// 接模型时只要服务照 README 的接口实现，这个文件可以不改。
// 在面板的隔离环境里运行：不能联网，拿不到页面和登录状态。
const EMOTIONS = ['happy', 'angry', 'sad', 'afraid', 'disgusted', 'melancholic', 'surprised', 'calm'];
const EMO_LABELS = ['喜', '怒', '哀', '惧', '厌恶', '低落', '惊喜', '平静'];

const nameOf = (x) => (typeof x === 'string' ? x : (x && x.name) || '');
const textOf = (x) => (x && typeof x === 'object' && typeof x.text === 'string' ? x.text : '');

function validate(form) {
  const v = form.values;
  if (v.emotion === 'audio' && !(v.emo_audio && v.emo_audio.length && nameOf(v.emo_audio[0]))) return [{ input: 'emo_audio', message: '先选一段情感参考录音' }];
  if (v.emotion === 'vector' && EMOTIONS.every((k) => !v[k])) return [{ input: 'happy', message: '至少调一种情绪' }];
  if (v.emotion === 'text' && !String(v.emo_text || '').trim()) return [{ input: 'emo_text', message: '先写一句情绪描述' }];
  return [];
}

function emotionOf(v) {
  if (v.emotion === 'audio') return { mode: 'audio', audio: nameOf(v.emo_audio[0]), alpha: v.emo_alpha };
  if (v.emotion === 'vector') return { mode: 'vector', vector: EMOTIONS.map((k) => v[k]), alpha: v.emo_alpha };
  if (v.emotion === 'text') return { mode: 'text', text: String(v.emo_text).trim(), alpha: v.emo_alpha };
  return { mode: 'none' };
}

function build(form, ctx) {
  const v = form.values;
  const meta = {
    v: 1, plugin: ctx.plugin, mode: form.mode, prompt: String(v.text).trim(), voice: nameOf(v.voice && v.voice[0]),
    voice_text: textOf(v.voice && v.voice[0]),
    emotion: emotionOf(v), speed: v.speed, lang: v.lang, segment_tokens: v.segment_tokens, interval_ms: v.interval_ms,
    random: !!v.random,
  };
  const body = { text: meta.prompt, voice: meta.voice, voice_text: meta.voice_text, emotion: meta.emotion, speed: meta.speed, lang: meta.lang,
                 segment_tokens: meta.segment_tokens, interval_ms: meta.interval_ms, random: meta.random,
                 out: ctx.job.prefix, meta };
  return { request: { method: 'POST', path: '/jobs', json: body }, meta };
}

function parse(res, ctx) {
  const j = res.json || {};
  if (res.status >= 400) throw cg.error(j.error || `语音服务返回 HTTP ${res.status}`);
  if (j.status === 'done') return { done: true, files: (j.files || []).map((f) => ({ kind: 'audio', file: f })) };
  if (j.status === 'error') return { done: true, error: j.error || '合成失败' };
  if (j.status === 'cancelled') return { done: true, cancelled: true };
  const id = j.job || (ctx.poll && ctx.poll.state && ctx.poll.state.job);
  return {
    done: false,
    poll: { method: 'GET', path: `/jobs/${encodeURIComponent(id)}`, after_ms: 1000, state: { job: id } },
    cancel: { method: 'POST', path: `/jobs/${encodeURIComponent(id)}/cancel` },
    progress: { label: j.stage || (j.status === 'queued' ? '排队中' : '合成中'), value: Math.round((j.progress || 0) * 100), max: 100 },
    queue: j.position || 0,
  };
}

function fromParams(p) {
  if (!p || p.v !== 1 || p.mode !== 'speak') return null;
  const e = p.emotion || { mode: 'none' };
  const values = { text: p.prompt || '', voice: p.voice ? [{ name: p.voice, ...(p.voice_text ? { text: p.voice_text } : {}) }] : [], emotion: e.mode || 'none',
                   speed: p.speed, lang: p.lang, segment_tokens: p.segment_tokens, interval_ms: p.interval_ms, random: !!p.random };
  if (e.mode === 'audio') values.emo_audio = e.audio ? [{ name: e.audio }] : [];
  if (e.mode === 'vector') EMOTIONS.forEach((k, i) => { values[k] = (e.vector || [])[i] || 0; });
  if (e.mode === 'text') values.emo_text = e.text || '';
  if (e.alpha != null) values.emo_alpha = e.alpha;
  return { mode: 'speak', values };
}

function describe(p) {
  const e = p.emotion || { mode: 'none' };
  const emo = e.mode === 'vector'
    ? EMOTIONS.map((k, i) => ((e.vector || [])[i] ? `${EMO_LABELS[i]} ${e.vector[i]}` : '')).filter(Boolean).join('、')
    : { none: '跟参考音色一样', audio: `照「${e.audio}」的情绪`, text: `「${e.text}」` }[e.mode] || e.mode;
  return [['文字', p.prompt || ''], ['参考音色', p.voice || ''], ['情感', e.alpha != null && e.mode !== 'none' ? `${emo}（强度 ${e.alpha}）` : emo],
          ['语速', String(p.speed)], ['语言', p.lang || '']];
}
