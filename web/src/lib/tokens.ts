// The download tokens of the 插件 page (static/plugins.js: PLUG_TOKENS, renderTokens, the 保存令牌 button).
import type { TokensView } from '../api/types';

/** The tokens plugins can use, in the order of the page. */
export const TOKEN_NAMES = ['huggingface', 'civitai'] as const;
export type TokenName = (typeof TOKEN_NAMES)[number];

export const tokenLabel = (name: string): string => (name === 'huggingface' ? 'HuggingFace' : name === 'civitai' ? 'Civitai' : name);

/** What the form shows of a token: the state word (「…」 while the plugins are not known), whether it is set, the field's placeholder. */
export function tokenView(tokens: TokensView | undefined, known: boolean, name: string): { set: boolean; state: string; placeholder: string } {
  const set = !!tokens?.[name];
  return { set, state: known ? (set ? '已设置' : '未设置') : '…', placeholder: set ? '已设置（留空不修改）' : '未设置' };
}

/** What 保存令牌 sends: the tokens that were filled in, trimmed. Null when none was. */
export function tokenBody(values: Readonly<Record<string, string>>): Record<string, string> | null {
  const body: Record<string, string> = {};
  for (const name of TOKEN_NAMES) {
    const v = (values[name] ?? '').trim();
    if (v) body[name] = v;
  }
  return Object.keys(body).length ? body : null;
}

export const TOKEN_EMPTY = '没有要保存的令牌：先填上新的令牌';

/** The question before a token is cleared. */
export const tokenClearAsk = (name: string): string => `清除 ${tokenLabel(name)} 令牌？之后需要它的下载会失败，直到再设置一个。`;
