// MOCK_SHOWCASE=1: the mock's data for the README screenshots (clean, presentable; no test states).
// Pure helpers and data only: mock.js calls them from a few guarded places, and without the flag nothing here is used.
const samples = require('./samples.js');

const on = !!process.env.MOCK_SHOWCASE;

// ---------- session names as the real panel makes them (src/grabber.rs session_name) ----------
/** `l4-1213-1911`: the model's ASCII letters and digits in lower case, then -MMDD-HHMM of the grab time at UTC+8. */
function shownName(label, since) {
  const model = ((String(label).replace(/^[A-Za-z]+\s+/, '').match(/^[A-Za-z0-9 ]+/) || [''])[0]).replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  const d = new Date(since + 8 * 3600 * 1000);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${model}-${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}-${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}`;
}
/** [mockName, shownName] for every machine of every account in `statuses`. */
const sessionPairs = (statuses) => (on ? Object.values(statuses).flatMap((s) => (s.machines || []).map((m) => [m.name, shownName(m.label, m.since)])) : []);
/** out(): text sent to the page, mock names -> shown names; inn(): text from the page, the other way. Both return their input untouched without the flag. */
function translator(pairs) {
  if (!on || !pairs.length) return { out: (s) => s, inn: (s) => s };
  const swap = (s, from, to) => pairs.reduce((r, p) => r.split(p[from]).join(p[to]), s);
  return { out: (s) => swap(s, 0, 1), inn: (s) => swap(s, 1, 0) };
}

// ---------- state of the second account ----------
/** Its compute units, as if it were logged in. */
const workUsage = (now, min) => ({ ok: true, balance: 412.6, rate: 1.76, active: 1, auth_required: false, error: null, updated_at: now - 1 * min });
/** Removes the test plugins from the plugin list (in place). */
function dropPlugins(list) {
  ['voice-lab', 'broken-demo'].forEach((id) => { const i = list.findIndex((p) => p.id === id); if (i >= 0) list.splice(i, 1); });
}

/** The shared task settings with the candidate rows of both accounts (each names its account), as the page's 抢机 tab reads them. */
const taskConfig = (task) => ({
  ...task,
  candidates: [
    { kind: 'gpu', model: 'A100', high_mem: true, enabled: true, account: 'default' },
    { kind: 'gpu', model: 'L4', high_mem: false, enabled: true, account: 'default' },
    { kind: 'gpu', model: 'H100', high_mem: false, enabled: true, account: 'awork1234' },
    { kind: 'tpu', model: 'v6e1', high_mem: false, enabled: true, account: 'awork1234' },
  ],
});

// ---------- library ----------
const PROMPTS = [
  '一只橘猫趴在窗台上晒太阳，胶片摄影',
  '极简主义海报：一个红色圆形和蓝色三角形，孟菲斯风格',
  '水彩风格，晨光里的山谷和一条小河',
  '雨后的石板路，远处亮着一盏路灯，电影感',
];
const CODES = ['k7q', 'm2x', 'p9d', 'w4h', 'z6r', 'c3v', 'f8n', 'j5t'];
const ASPECTS = [['1:1', 1], ['16:9', 16 / 9], ['9:16', 9 / 16], ['4:3', 4 / 3], ['3:4', 3 / 4], ['3:2', 3 / 2], ['2:3', 2 / 3]];
const aspectOf = (w, h) => ASPECTS.reduce((best, a) => (Math.abs(a[1] - w / h) < Math.abs(best[1] - w / h) ? a : best))[0];
/** t2i_YYYYMMDD-HHMMSS-xxx_00001_.png for a time in seconds, at UTC+8. */
function genName(mtime, i) {
  const iso = new Date(mtime * 1000 + 8 * 3600 * 1000).toISOString(); // 2026-12-15T10:20:30.000Z
  return `t2i_${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 19).replace(/:/g, '')}-${CODES[i % CODES.length]}_00001_.png`;
}
/**
 * The showcase library, newest first: every sample but the first, 15 minutes apart from 20 minutes before `t0` (seconds).
 * Rows: { path, sample, mtime, size, width, height, prompt, aspect }.
 */
function libraryRows(t0) {
  return samples.SAMPLES.slice(1).map((name, k) => {
    const note = samples.sampleNotes.find((n) => n.file === name) || {};
    const { width, height } = samples.sampleSize(name);
    const mtime = t0 - 20 * 60 - k * 15 * 60;
    return {
      path: `generated/moss-image/gen/${genName(mtime, k)}`, sample: name, mtime, size: samples.sampleBytes(name).length, width, height,
      prompt: note.prompt || PROMPTS[k % PROMPTS.length], aspect: note.aspect || aspectOf(width, height),
    };
  });
}

// ---------- conversations ----------
const VRAM_ANSWER = [
  '有两种常用的办法：调用 nvidia-smi，或者用 PyTorch 自己的统计，下面各给一段代码。',
  '',
  '## 1. 调用 nvidia-smi',
  '',
  '不依赖任何框架，看到的是整块显卡的占用：',
  '',
  '```python',
  'import subprocess, time',
  '',
  'while True:',
  '    out = subprocess.check_output(',
  '        ["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader"],',
  '        text=True,',
  '    )',
  '    print(out.strip())',
  '    time.sleep(5)',
  '```',
  '',
  '## 2. 用 PyTorch 自己的统计',
  '',
  '只统计当前进程：',
  '',
  '```python',
  'import torch',
  '',
  'used = torch.cuda.memory_allocated() / 1024**3',
  'reserved = torch.cuda.memory_reserved() / 1024**3',
  'print(f"已分配 {used:.1f} GB，已保留 {reserved:.1f} GB")',
  '```',
  '',
  '| 办法 | 看到的范围 | 需要 |',
  '| --- | --- | --- |',
  '| nvidia-smi | 整块显卡，所有进程 | 驱动自带 |',
  '| torch.cuda | 只有当前进程 | PyTorch |',
  '',
  '想知道「显卡还剩多少」用第一种；想知道「我的模型占了多少」用第二种。',
].join('\n');
/**
 * The showcase conversations, newest first. `t`: now in ms; `V`: seedChat's answer builder; `poem`: the conversation seedChat
 * made under 「写一首关于秋天的诗」, kept as it is.
 */
function conversations(t, V, poem) {
  const base = { v: 1, plugin: 'llama-chat', params: { custom: false } };
  return [
    {
      ...base, id: 'c_show00000001', title: '用 Python 看显存占用', created: t - 600000, updated: t - 540000, system: '你是一个耐心的助手，回答用中文。', thinking: true,
      messages: [
        { id: 'm_showuser01', role: 'user', at: t - 600000, text: '怎么在 Python 里看现在的显存占用？最好能每隔几秒打印一次。', images: [], edited: null },
        { id: 'm_showasst01', role: 'assistant', at: t - 599000, active: 0, variants: [V(VRAM_ANSWER, '用户想周期性地看显存。最简单的是调用 nvidia-smi；在用 PyTorch 的话可以直接问 torch.cuda。两种都给，再说清楚区别。', { started: t - 599000, ended: t - 540000, usage: { prompt_tokens: 96, completion_tokens: 410 }, reasoning_ms: 5100 })] },
      ],
    },
    {
      ...base, id: 'c_show00000002', title: '把这段话翻译成英文', created: t - 7200000, updated: t - 7190000, system: '', thinking: false,
      messages: [
        { id: 'm_showuser02', role: 'user', at: t - 7200000, text: '把这段话翻译成英文：机器释放以后，生成的图片还留在面板上。', images: [], edited: null },
        { id: 'm_showasst02', role: 'assistant', at: t - 7199000, active: 0, variants: [V('After the machine is released, the generated pictures stay on the panel.', '', { thinking: false, started: t - 7199000, ended: t - 7195000, usage: { prompt_tokens: 48, completion_tokens: 14 } })] },
      ],
    },
    poem,
  ];
}

module.exports = { on, shownName, sessionPairs, translator, workUsage, dropPlugins, taskConfig, libraryRows, conversations };
