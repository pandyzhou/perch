// The logic of the 创作 › 插件 page (static/plugins.js and the plugin part of static/app.js): which plugins are
// there, why one cannot be deployed on a machine, the GPU memory figures, the words of a deployment's state, and
// the answer of an install sorted into what the page does.
import type { Instance, Plugin, PluginMachine, PluginProblem, PluginVariant, SettingSchema } from '../api/types';
import { sortPlugins } from '../router';
import { fmtDuration, fmtNear, fmtNum } from './format';

/** What the kinds of plugins are called. */
export const PLUGIN_KIND: Readonly<Record<string, string>> = { image: '生图', chat: '对话', speech: '语音', other: '其他' };
export const kindText = (kind: string): string => PLUGIN_KIND[kind] ?? kind;

/** The look and the word of a deployment's phase. */
const INSTANCE_PHASE: Readonly<Record<string, readonly [string, string]>> = {
  deploying: ['running', '部署中'],
  ready: ['ok', '运行中'],
  failed: ['err', '失败'],
};

export type StateKind = '' | 'ok' | 'running' | 'err';

/** A deployment's state in a word or two; a running one whose agent is away says so. */
export function instancePhaseText(i: Pick<Instance, 'phase' | 'connected'>): string {
  if (i.phase === 'ready' && !i.connected) return '连接中断';
  return INSTANCE_PHASE[i.phase]?.[1] ?? i.phase;
}

/** The colour of the state word of a deployment (a running one whose agent is away is coral). */
export function instanceKind(i: Pick<Instance, 'phase' | 'connected'>): StateKind {
  if (i.phase === 'ready' && !i.connected) return 'err';
  return (INSTANCE_PHASE[i.phase]?.[0] ?? '') as StateKind;
}

export const pluginById = (list: readonly Plugin[] | null | undefined, id: string): Plugin | null => list?.find((p) => p.id === id) ?? null;

/** The plugins with a 创作 sub-page: the enabled ones, by kind (image, chat, speech, other), then name. */
export const enabledPlugins = (list: readonly Plugin[] | null | undefined): Plugin[] => sortPlugins((list ?? []).filter((p) => p.enabled));

export const machineOf = (list: readonly PluginMachine[] | null | undefined, account: string, session: string): PluginMachine | null =>
  list?.find((m) => m.account === account && m.session === session) ?? null;

/** The deployment of a plugin on a machine. */
export const instanceOf = (m: PluginMachine | null | undefined, plugin: string): Instance | null =>
  m?.instances.find((i) => i.plugin === plugin) ?? null;

/** "plugin.yaml 第 3 行第 5 列，variants[1].id：…", as the panel words a problem. */
export function plugProblemText(pr: PluginProblem): string {
  return `${pr.file} 第 ${pr.line} 行第 ${pr.column} 列${pr.path ? `，${pr.path}` : ''}：${pr.message}`;
}

/** A value that does not count as filled in for a required setting. */
export function plugEmpty(s: Pick<SettingSchema, 'type'>, v: unknown): boolean {
  if (s.type === 'secret') return !(v && typeof v === 'object' && (v as { set?: unknown }).set);
  if (v == null) return true;
  if (typeof v === 'string') return !v.trim();
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

/** Why a plugin cannot be deployed on a machine, or '' (the panel refuses the same). */
export function plugBlocker(p: Plugin, m: Pick<PluginMachine, 'label'>): string {
  if (p.problems.length) return '插件文件有错误：先在「编辑」里改好';
  if (p.placeholder) return `「${p.name}」还不能部署：${p.placeholder}`;
  const missing = p.settings_schema.find((s) => s.required && plugEmpty(s, p.settings[s.id]));
  if (missing) return `先在设置里填写「${missing.label}」`;
  if (p.gpu === 'required' && !/^GPU/.test(m.label || '')) return '需要 GPU，这台机器没有';
  return '';
}

/** GPU memory as the page writes it: "14 GB", "2,114.2 GB". */
export const plugGb = (v: number): string => `${fmtNum(v, 1)} GB`;

/** The GPU memory a plugin declares with a variant (or its own when it has none). */
export function plugVram(p: Pick<Plugin, 'variants' | 'vram_gb'>, variant: string): number {
  const v = p.variants.find((x) => x.id === variant);
  return v ? v.vram_gb || 0 : p.vram_gb || 0;
}

/** The text of a variant in a dropdown: "标准（14 GB）". */
export const variantLabel = (v: PluginVariant): string => `${v.name}（${plugGb(v.vram_gb || 0)}）`;

/** The enabled plugins that could be deployed on a machine now (not there yet, nothing in the way): the notice after a grab uses them. */
export function fittingPlugins(enabled: readonly Plugin[], m: PluginMachine): Plugin[] {
  return enabled.filter((p) => !m.instances.some((i) => i.plugin === p.id) && !plugBlocker(p, m));
}

/** The plugin the deploy dialog opens with ticked after a grab: the only one that fits, else none. */
export const onlyFitting = (fits: readonly Plugin[]): string | undefined => (fits.length === 1 ? fits[0]?.id : undefined);

/** What a plugin says about itself in one line: author, id, GPU, memory, tokens. */
export function plugFacts(p: Plugin): string {
  const gpu = ({ required: '需要 GPU', optional: 'GPU 可选', none: '不用 GPU' } as Record<string, string>)[p.gpu] ?? '';
  const mems = (p.variants.length ? p.variants.map((v) => v.vram_gb || 0) : [p.vram_gb || 0]).filter((v) => v > 0);
  const lo = Math.min(...mems);
  const hi = Math.max(...mems);
  const mem = mems.length ? `显存 ${lo === hi ? plugGb(lo) : `${fmtNum(lo, 1)}–${plugGb(hi)}`}` : '';
  const variants = p.variants.length > 1 ? `${p.variants.length} 个规格（${p.variants.map((v) => v.name).join('、')}）` : '';
  const names: Record<string, string> = { huggingface: 'HuggingFace', civitai: 'Civitai' };
  const tokens = p.tokens.length ? `用下载令牌 ${p.tokens.map((t) => names[t] ?? t).join('、')}` : '';
  return [p.author ? `作者 ${p.author}` : '', `id ${p.id}`, gpu, mem, variants, tokens, p.web_ui ? `自带界面 ${p.web_ui.title}` : '']
    .filter(Boolean).join(' · ');
}

/** The model the OpenAI interface of a plugin goes by: the setting that names it, else the plugin's id. */
export function plugApiModel(p: Plugin): string {
  const v = p.api?.model_setting ? p.settings[p.api.model_setting] : null;
  return typeof v === 'string' && v.trim() ? v.trim() : p.id;
}

// ---------- a machine's block ----------

/** The state word of a machine's agent: its colour and its words. */
export function agentChip(m: Pick<PluginMachine, 'agent' | 'instances'>): { kind: StateKind; text: string } {
  const a = m.agent;
  if (a.installing) return { kind: 'running', text: '正在启动代理程序' };
  if (a.connected) return { kind: 'ok', text: '代理程序已连接' };
  return m.instances.length ? { kind: 'err', text: '代理程序未连接' } : { kind: '', text: '代理程序未启动' };
}

/** The line under a machine's head about its agent ('' for none). */
export function agentNote(m: Pick<PluginMachine, 'agent' | 'instances'>): string {
  const a = m.agent;
  if (a.outdated) return '代理程序有新版本：下次在这台机器上部署时自动更新，也可以点「更新代理程序」，运行中的插件不受影响。';
  if (!a.connected && !a.installing && m.instances.length) return '代理程序与面板的连接断开了，正在等它重新连上。';
  return '';
}

export type MeterLevel = '' | 'warn' | 'crit';

/** The GPU memory the deployed plugins declare, against what the machine has: the bar and the words. */
export function declaredVram(m: Pick<PluginMachine, 'vram_gb' | 'vram_source' | 'instances'>): {
  used: number; meter: boolean; level: MeterLevel; width: string; text: string; title: string;
} {
  const used = m.instances.reduce((s, i) => s + (i.vram_gb || 0), 0);
  if (m.vram_gb) {
    const ratio = used / m.vram_gb;
    const src = m.vram_source === 'probe' ? '探针测得' : '按型号估计';
    return {
      used,
      meter: true,
      level: ratio > 1 ? 'crit' : ratio > 0.85 ? 'warn' : '',
      width: `${Math.min(100, Math.round(ratio * 100))}%`,
      text: `${plugGb(used)} / 共 ${plugGb(m.vram_gb)}${ratio > 1 ? '，超出了' : ''}`,
      title: `已部署的插件各自声明要用的显存之和；这台机器的显存是${src}的`,
    };
  }
  return { used, meter: false, level: '', width: '0%', text: `显存未知${used ? ` · 插件声明 ${plugGb(used)}` : ''}`, title: '' };
}

/** The 实际占用 line: the GPU memory in use now (null: the probe says nothing), as a bar and words. */
export function liveVramLine(live: { used: number; total: number | null } | null): {
  meter: boolean; level: MeterLevel; width: string; text: string;
} {
  if (!live) return { meter: false, level: '', width: '0%', text: '没有探针数据（监控探针运行时显示）' };
  const ratio = live.total ? live.used / live.total : 0;
  return {
    meter: !!live.total,
    level: ratio > 0.97 ? 'crit' : ratio > 0.85 ? 'warn' : '',
    width: `${Math.min(100, Math.round(ratio * 100))}%`,
    text: `${plugGb(live.used)}${live.total ? ` / 共 ${plugGb(live.total)}` : ''}`,
  };
}

// ---------- a deployment's row ----------

/** The non-empty lines of a deployment's error, the last one is the one shown. */
export const errorLines = (error: string | null | undefined): string[] => (error || '').split('\n').map((l) => l.trim()).filter(Boolean);

/** "开始于 …", "就绪于 …", "用了 …" of a deployment, joined with " · ". */
export function instanceTimes(i: Pick<Instance, 'started_at' | 'ready_at'>, now = Date.now()): string {
  const times: string[] = [];
  if (i.started_at) times.push(`开始于 ${fmtNear(i.started_at, { seconds: true, today: true, now })}`);
  if (i.ready_at) times.push(`就绪于 ${fmtNear(i.ready_at, { seconds: true, today: true, now })}`);
  if (i.ready_at && i.started_at && i.ready_at >= i.started_at) times.push(`用了 ${fmtDuration((i.ready_at - i.started_at) / 1000)}`);
  return times.join(' · ');
}

/** The text of the 停止 confirmation. */
export const stopAsk = (session: string, name: string): string =>
  `停止 ${session} 上的「${name}」？它在机器上的文件会留着，下次部署更快；面板上保存的文件不受影响。`;

// ---------- the deploy dialog ----------

/** One plugin's row in the deploy dialog. */
export interface DeployRow {
  plugin: Plugin;
  /** Why it cannot be deployed here ('' = it can). */
  reason: string;
  checked: boolean;
  /** The variant chosen ('' for a plugin without variants). */
  variant: string;
}

/**
 * The rows of the deploy dialog: every candidate with its reason, ticked when it can be and it was asked for
 * (`preselect`) or is the only one; its variant is the one the machine would pick.
 */
export function deployRows(candidates: readonly Plugin[], m: Pick<PluginMachine, 'label' | 'auto_variants'>, preselect?: string): DeployRow[] {
  return candidates.map((plugin) => {
    const reason = plugBlocker(plugin, m);
    return {
      plugin,
      reason,
      checked: !reason && (preselect ? preselect === plugin.id : candidates.length === 1),
      variant: plugin.variants.length ? (m.auto_variants[plugin.id] || plugin.variants[0]?.id || '') : '',
    };
  });
}

/** The rows that would be deployed: ticked and not blocked. */
export const chosenRows = (rows: readonly DeployRow[]): DeployRow[] => rows.filter((r) => r.checked && !r.reason);

/** Declared memory of the chosen rows plus what is deployed already, against the machine's. */
export function deploySum(used: number, rows: readonly DeployRow[], vram: number | null): { total: number; over: boolean; text: string } {
  const total = used + chosenRows(rows).reduce((s, r) => s + plugVram(r.plugin, r.variant), 0);
  const over = vram != null && total > vram;
  const parts = `已部署 ${plugGb(used)} + 这次 ${plugGb(total - used)} = ${plugGb(total)}`;
  const text = vram != null
    ? `显存：${parts}，这台机器有 ${plugGb(vram)}${over ? '。超出了，可能会显存不足而部署失败，仍然可以部署。' : ''}`
    : `显存：${parts}；这台机器的显存未知，没法比较。`;
  return { total, over, text };
}

/** The question asked before a deployment that goes over the memory. */
export const overMemoryAsk = (total: number, vram: number): string =>
  `选中的插件和已部署的一共声明 ${plugGb(total)} 显存，超过这台机器的 ${plugGb(vram)}，可能会显存不足而部署失败。仍然部署吗？`;

/** The variant the redeploy dialog starts on: the one running, else the machine's pick, else the first. */
export function redeployVariant(p: Pick<Plugin, 'id' | 'variants'>, inst: Pick<Instance, 'variant'> | null, m: Pick<PluginMachine, 'auto_variants'> | null): string {
  return inst?.variant || m?.auto_variants[p.id] || p.variants[0]?.id || '';
}

// ---------- installing ----------

/** What an install request's answer means for the page. */
export type InstallOutcome =
  | { kind: 'done'; message: string }
  | { kind: 'conflict'; ask: string }
  | { kind: 'problems'; error: string; problems: PluginProblem[] }
  | { kind: 'error'; message: string };

interface InstallData {
  id?: string; name?: string; version?: string; replaced?: boolean; error?: string;
  installed_version?: string; new_version?: string; problems?: unknown;
}

/** Sort the answer of POST /api/plugins/install: done, "already installed, overwrite?" (only before overwriting), a list of problems, or an error. */
export function classifyInstall(status: number, ok: boolean, data: unknown, overwrite: boolean): InstallOutcome {
  const d: InstallData = data && typeof data === 'object' ? (data as InstallData) : {};
  if (ok) return { kind: 'done', message: `已${d.replaced ? '更新' : '安装'}插件「${d.name}」${d.version}` };
  if (status === 409 && !overwrite) {
    return {
      kind: 'conflict',
      ask: `已经装了插件「${d.id}」${d.installed_version}，要用 ${d.new_version} 覆盖吗？在面板里改过的地方会丢失，设置不受影响；运行中的机器重新部署后才会用上新的。`,
    };
  }
  if (status === 400 && Array.isArray(d.problems) && d.problems.length) {
    return { kind: 'problems', error: d.error ?? '', problems: d.problems as PluginProblem[] };
  }
  return { kind: 'error', message: d.error || `HTTP ${status}` };
}

/** The question before the built-in copy replaces an installed plugin. */
export const updateBuiltinAsk = (p: Pick<Plugin, 'name'>, version: string): string =>
  `用内置的 ${version} 替换「${p.name}」现在的文件？在面板里改过的地方会丢失，设置不受影响；运行中的机器重新部署后才会用上。`;

/** The question before a plugin is deleted. */
export const deleteAsk = (p: Pick<Plugin, 'name' | 'builtin'>): string =>
  `删除插件「${p.name}」？它的文件会从面板上删除，设置留着（重新安装后还在），素材库里的文件不受影响。${p.builtin ? '它是内置插件：删除后可以在下面「删掉的内置插件」里重新安装。' : ''}`;

// ---------- the dots on the 创作 sub-page buttons ----------

/** A dot for the deployments in `list`: mint when one runs, pulsing blue while one deploys and none runs, coral when the only ones failed. */
export function deployDot(list: readonly Pick<Instance, 'phase' | 'connected'>[]): { kind: '' | 'on' | 'busy' | 'err'; title: string } {
  const ready = list.filter((i) => i.phase === 'ready' && i.connected).length;
  const deploying = list.filter((i) => i.phase === 'deploying').length;
  const failed = list.filter((i) => i.phase === 'failed').length;
  if (ready) return { kind: 'on', title: `${ready} 台运行中` };
  if (deploying) return { kind: 'busy', title: `${deploying} 台部署中` };
  if (failed) return { kind: 'err', title: `${failed} 台部署失败` };
  return { kind: '', title: '' };
}
