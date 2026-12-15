// The words and the computing behind the plugin editor's 「试运行」 dialog (the old `testRun` of static/plugins.js): the failure line, the
// facts line, the mode options, the values the PNG would carry, the timing line and what each of the three runs shows. No DOM.

type Rec = Record<string, unknown>;

/** What the failure line says for each kind of build box error. */
export const KIND_TEXT: Readonly<Record<string, string>> = {
  user: '给用户的提示（cg.error）', error: '运行出错', timeout: '运行超时', missing: '没有这个函数', size: '结果不对',
  crash: '隔离环境出错', unsupported: '这个浏览器不支持', load: '加载出错', json: '输入不对', order: '还不能运行',
};

/** The sentence of a failure: its kind in words, then its message (or the value as text). */
export function failureText(err: unknown): string {
  const e = (err && typeof err === 'object' ? err : {}) as Rec;
  const kind = typeof e['kind'] === 'string' ? e['kind'] : '';
  const message = e['message'];
  return `${KIND_TEXT[kind] || '出错'}：${message ? String(message) : String(err)}`;
}

/** The line (and column) a failure points at, for 跳到第 N 行; null when it names no line. */
export function failureLine(err: unknown): { line: number; column: number } | null {
  const e = (err && typeof err === 'object' ? err : {}) as Rec;
  if (!e['line']) return null;
  return { line: Number(e['line']), column: Number(e['column']) };
}

export const jumpText = (line: number): string => `跳到第 ${line} 行`;

/** The line under the values: the machine the lists come from, or why they are empty. */
export function factsText(hasMachine: boolean, machine: { label?: unknown; variant_name?: unknown } | null | undefined): string {
  return hasMachine && machine
    ? `机器：${String(machine.label)}${machine.variant_name ? ` · ${String(machine.variant_name)}` : ''}；列表取自这台机器（还没读到的是 null）。`
    : '没有选机器：机器上的列表是空的，缺少的文件会被列出来。';
}

/** The entries of the mode picker. */
export function modeOptions(modes: ReadonlyArray<{ id: string; label?: unknown }>): { value: string; label: string }[] {
  return modes.map((m) => ({ value: m.id, label: `${String(m.label)}（${m.id}）` }));
}

/** The text of the values box as JSON, or the failure the box says. */
export function parseValues(text: string): { ok: true; value: unknown } | { ok: false; message: string } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (e) {
    return { ok: false, message: `form.values 不是 JSON：${e instanceof Error ? e.message : String(e)}` };
  }
}

/** JSON as the dialog shows it (a value that has none, a function say, is an empty text). */
export const jsonText = (v: unknown): string => (JSON.stringify(v, null, 2) as string | undefined) ?? '';

export const timingText = (ms: number, mode: string | null): string => `用时 ${ms} 毫秒 · 隔离环境：${mode === 'worker' ? 'Worker' : 'frame'}`;

export const NOT_BUILT_TEXT = { describe: '先运行 build：describe 用它记下的参数', fromParams: '先运行 build：fromParams 用它记下的参数' } as const;

/** What the runner would store in the PNG: plugin, mode and prompt added. */
export function metaOf(spec: { inputs: ReadonlyArray<Rec> }, pluginId: string, built: Rec | null | undefined, mode: string, values: Rec): Rec {
  const pi = spec.inputs.find((i) => i['prompt'] === true && i['id']);
  const pv = pi ? values[String(pi['id'])] : undefined;
  const prompt = pi && typeof pv === 'string' ? pv.trim() : undefined;
  if (!built || built['meta'] == null) return { plugin: pluginId, mode, prompt, form: values };
  const m = { ...(built['meta'] as Rec) };
  if (m['plugin'] === undefined) m['plugin'] = pluginId;
  if (m['mode'] === undefined) m['mode'] = mode;
  if (m['prompt'] === undefined && prompt !== undefined) m['prompt'] = prompt;
  return m;
}

/** One node of the workflow, folded: its summary line and its inputs as JSON. */
export interface FlowNode { id: string; summary: string; inputs: string }

/** What 运行 build shows, section by section. */
export interface BuildView {
  /** 工作流 */
  flow: FlowNode[];
  /** 进度标签 */
  labels: string;
  /** PNG 里记下的参数 */
  params: string;
  /** 缺少的文件 */
  missing: string;
}

export const BUILD_TITLES = { flow: '工作流', labels: '进度标签', params: 'PNG 里记下的参数', missing: '缺少的文件' } as const;
export const NO_PROMPT_TEXT = '没有返回 prompt（ComfyUI 的工作流）';
export const DESCRIBE_TITLE = 'describe 的结果';
export const FROM_PARAMS_TITLE = 'fromParams 的结果';

/** What build returned, as the sections of 运行 build show it. `meta` is what `metaOf` made of it. */
export function buildView(spec: { progress?: { stages?: unknown } }, b: Rec, meta: Rec): BuildView {
  const prompt = b['prompt'] && typeof b['prompt'] === 'object' ? (b['prompt'] as Record<string, Rec | null | undefined>) : {};
  const ids = Object.keys(prompt).sort((x, y) => (Number(x) - Number(y)) || (x < y ? -1 : 1));
  const flow = ids.map((id) => ({ id, summary: `${id} · ${String(prompt[id]?.['class_type'] || '?')}`, inputs: jsonText(prompt[id]?.['inputs']) }));
  const stages = ((spec.progress && spec.progress.stages) || {}) as Rec;
  const names = (b['labels'] && typeof b['labels'] === 'object' ? b['labels'] : {}) as Rec;
  const labels = ids.map((id) => {
    const t = prompt[id]?.['class_type'];
    return `${id}  ${String(t)}：${String(names[id] || stages[String(t)] || t)}`;
  }).join('\n');
  const missing = Array.isArray(b['missing']) ? (b['missing'] as unknown[]) : [];
  return {
    flow,
    labels: labels || '（没有）',
    params: jsonText(meta),
    missing: missing.length ? `${missing.join('\n')}${b['missing_note'] ? `\n\n${String(b['missing_note'])}` : ''}` : '没有',
  };
}

/** What 运行 describe shows: rows (label and text) when it returned a list, else its JSON. */
export function describeView(v: unknown): { rows: [string, string][] } | { text: string } {
  if (!Array.isArray(v)) return { text: jsonText(v) };
  const rows: [string, string][] = [];
  (v as unknown[]).forEach((x) => { if (Array.isArray(x)) rows.push([String(x[0]), String(x[1] == null ? '' : x[1])]); });
  return { rows };
}

/** What the dialog starts from: what the page would give build.js (the page's `testInput`). */
export interface TestRunInput {
  spec: { modes: ReadonlyArray<{ id: string; label?: unknown }>; inputs: ReadonlyArray<Record<string, unknown>>; progress?: { stages?: unknown } };
  mode: unknown;
  values: Record<string, unknown>;
  machine: boolean;
  ctx: { machine: { label?: unknown; variant_name?: unknown } | null };
}
