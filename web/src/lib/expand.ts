// The 设置 tab's logic without the page (static/app.js): the settings the other pages read, the 扩写 card's fields and what
// 保存 and 获取模型 send, the key state line, the models' filter and the keys of their list.
import type {
  ExpandChange,
  ExpandKind,
  ExpandModel,
  ExpandModelsRequest,
  ExpandSettings,
  PanelSettings,
} from '../api/types';

/** Whether new results of the pages go straight into the 素材库 (the default) instead of waiting for a verdict. */
export function autoKeepResults(settings: PanelSettings | null): boolean {
  return !settings || settings.auto_keep !== false;
}

/** The 扩写 of the plugin pages: whether an outside model is set up, its name, and the instruction in use. */
export function expandSettings(settings: PanelSettings | null): { configured: boolean; model: string; system: string } {
  const e = settings?.expand ?? {};
  return { configured: !!e.configured, model: e.model || '', system: e.system || e.system_default || '' };
}

/** The fields of the 扩写 card. */
export interface ExpandForm {
  kind: ExpandKind;
  base: string;
  model: string;
  key: string;
  system: string;
}

/** The fields as the settings show them: the key is never shown, an unsaved instruction is the default one. */
export function expandForm(e: ExpandSettings | undefined): ExpandForm {
  return {
    kind: e?.kind === 'anthropic' ? 'anthropic' : 'openai',
    base: e?.base_url || '',
    model: e?.model || '',
    key: '',
    system: e?.system || e?.system_default || '',
  };
}

/** The line under 密钥. */
export function keyStateText(e: ExpandSettings | undefined): string {
  if (!e?.key_set) return '还没有填密钥。';
  return `已保存密钥${e.key_tail ? `（…${e.key_tail}）` : ''}。要换就在上面填新的，留空保持不变。`;
}

/** The placeholders of 接口地址 and 模型名 for an interface. */
export function expandPlaceholders(kind: ExpandKind): { base: string; model: string } {
  return kind === 'anthropic'
    ? { base: '例如 https://api.anthropic.com', model: '例如 claude-sonnet-4-5' }
    : { base: '例如 https://api.deepseek.com/v1', model: '例如 deepseek-chat' };
}

/** What 保存 sends: the address and the model trimmed, the key only when one was typed. */
export function expandChange(f: ExpandForm): ExpandChange {
  const out: ExpandChange = { kind: f.kind, base_url: f.base.trim(), model: f.model.trim(), system: f.system };
  const key = f.key.trim();
  if (key) out.api_key = key;
  return out;
}

/** What 获取模型 sends: the interface, the address and a typed key; nothing is saved. */
export function modelsRequest(f: ExpandForm): ExpandModelsRequest {
  const c = expandChange(f);
  const body: ExpandModelsRequest = { kind: f.kind, base_url: f.base.trim() };
  if (c.api_key) body.api_key = c.api_key;
  return body;
}

/** The models of the answer that can be used: an object with an id. */
export function usableModels(answer: { models?: unknown } | null | undefined): ExpandModel[] {
  const list: unknown = answer?.models;
  if (!Array.isArray(list)) return [];
  const out: ExpandModel[] = [];
  for (const m of list as unknown[]) {
    if (!m || typeof m !== 'object') continue;
    const { id, name } = m as { id?: unknown; name?: unknown };
    if (typeof id !== 'string' || !id) continue;
    out.push(typeof name === 'string' && name ? { id, name } : { id });
  }
  return out;
}

/** The title over the list. */
export function modelsTitle(n: number): string {
  return `接口列出了 ${n} 个模型，点一个填进模型名，再点「保存」。`;
}

/** The models whose id or name holds the search (any case); an empty search shows them all. */
export function filterModels(list: readonly ExpandModel[], search: string): ExpandModel[] {
  const q = search.trim().toLowerCase();
  return list.filter((m) => !q || m.id.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q));
}

/** The marked entry when the list is drawn: the one in 模型名, else the first; -1 for an empty list. */
export function startActive(shown: readonly ExpandModel[], model: string): number {
  if (!shown.length) return -1;
  const at = shown.findIndex((m) => m.id === model.trim());
  return Math.max(0, at);
}

/** The entry an arrow key moves to (it wraps); from no entry ↓ takes the first and ↑ the last. */
export function nextActive(active: number, count: number, down: boolean): number {
  if (count <= 0) return -1;
  if (active < 0) return down ? 0 : count - 1;
  return (active + (down ? 1 : -1) + count) % count;
}

/** The test's question and what the output box says about an answer. */
export const EXPAND_TEST_PROMPT = '一只橘猫趴在窗台上晒太阳';
export const expandTestWaiting = `外部模型在扩写「${EXPAND_TEST_PROMPT}」…`;
export const expandTestFailed = (message: string): string => `没有成功：${message}`;
/** An empty answer shows 「(无输出)」, as every output box of the panel does. */
export const outputText = (text: string | undefined): string => text || '(无输出)';
