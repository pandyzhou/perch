// What the chat page works out of its data, as plain functions (no DOM, no store): ported from the helpers of static/chat.js
// (fmtK, groupOf, rowTime, splitThink, secsOf, thinkTitle, factsTitle, renderFooter's facts, hintText, canSendNow, the
// signature reloadOpen compares, renderThinking's choice, lastUsage and the context line of renderHead).
import type { AssistantMessage, ChatCaps, ChatMessage, ChatVariant, Conversation } from '../api/types/chat';
import type { MachineEntry } from './page';

export const LIST_PAGE = 100;
export const DRAFT_MAX = 50;
export const NEW_TITLE = '新对话';
/** What the buttons of a part that has not moved over yet say. */
export const NOT_MOVED = '这一部分还没有迁移';
export const LEVEL_NAMES: Readonly<Record<string, string>> = { none: '关', minimal: '最少', low: '低', medium: '中', high: '高', default: '默认' };

/** 1580 -> "1.6k", 32768 -> "32k" */
export function fmtK(value: unknown): string {
  const n = Number(value) || 0;
  if (n < 1000) return String(Math.round(n));
  if (n < 10000) return `${(Math.round(n / 100) / 10).toString().replace(/\.0$/, '')}k`;
  return `${Math.floor(n / 1000)}k`;
}

const midnight = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
/** How many days ago a moment was (calendar days, today 0). */
export const dayDiff = (ms: number, now: number = Date.now()): number => Math.round((midnight(now) - midnight(ms)) / 86400000);

/** The heading a conversation of the list sits under. */
export function groupOf(ms: number, now: number = Date.now()): string {
  const d = dayDiff(ms, now);
  return d <= 0 ? '今天' : d === 1 ? '昨天' : d <= 7 ? '7 天内' : '更早';
}

const pad2 = (n: number): string => String(n).padStart(2, '0');
/** The time at the right of a list row: the clock today, else month/day. */
export function rowTime(ms: number, now: number = Date.now()): string {
  const d = new Date(ms);
  return dayDiff(ms, now) <= 0 ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${d.getMonth() + 1}/${d.getDate()}`;
}

/** The version of an answer that is shown; null for a user message or an answer without versions. */
export function activeOf(msg: ChatMessage | null | undefined): ChatVariant | null {
  return msg && msg.role === 'assistant' && Array.isArray(msg.variants) ? msg.variants[msg.active] || null : null;
}

export interface ThinkParts {
  content: string;
  reasoning: string;
}

/**
 * The parts of an answer: a model whose thinking llama-server did not split starts its content with <think>.
 * The stored text is not changed; this is what is shown.
 */
export function splitThink(v: { content?: unknown; reasoning?: unknown }, streaming: boolean): ThinkParts {
  let content = typeof v.content === 'string' ? v.content : '';
  let reasoning = typeof v.reasoning === 'string' ? v.reasoning : '';
  const m = /^\s*<think>/.exec(content);
  if (m) {
    const rest = content.slice(m[0].length);
    const end = rest.indexOf('</think>');
    if (end < 0) {
      reasoning = reasoning ? `${reasoning}\n${rest}` : rest;
      content = '';
    } else {
      const r = rest.slice(0, end);
      reasoning = reasoning ? `${reasoning}\n${r}` : r;
      content = rest.slice(end + 8).replace(/^\s+/, '');
    }
  } else if (streaming && content.trim() && '<think>'.startsWith(content.trim())) {
    content = ''; // the start of a tag that is still arriving
  }
  return { content, reasoning };
}

export const secsOf = (ms: number): number => Math.max(1, Math.round(ms / 1000));

/** When thinking started and ended in this page (set the first time an answer with reasoning is drawn while it streams). */
export interface Timing {
  t0: number;
  t1: number;
}

/** The words of an answer's 思考 summary: `thinking` while the answer is still thinking, `last` the last line of the reasoning then. */
export function thinkTitle(
  v: Pick<ChatVariant, 'reasoning_ms'>,
  parts: ThinkParts,
  streaming: boolean,
  tm: Timing,
  now: number = Date.now(),
): { text: string; thinking: boolean; last: string } {
  const thinking = streaming && !!parts.reasoning && !parts.content.trim();
  let text: string;
  if (thinking) {
    text = `正在思考…（${secsOf(now - (tm.t0 || now))} 秒）`;
  } else {
    let ms: number | null = typeof v.reasoning_ms === 'number' ? v.reasoning_ms : (tm.t0 && tm.t1 ? tm.t1 - tm.t0 : null);
    if (ms == null && streaming && tm.t0) ms = (tm.t1 || now) - tm.t0;
    text = ms != null ? `思考了 ${secsOf(ms)} 秒` : '思考过程';
  }
  let last = '';
  if (thinking) {
    const lines = parts.reasoning.split('\n').map((x) => x.trim()).filter(Boolean);
    last = lines.length ? (lines[lines.length - 1] ?? '') : '';
  }
  return { text, thinking, last };
}

/** The hover text of an answer's facts: machine, speeds, tokens, why it ended, when, how long. */
export function factsTitle(v: ChatVariant): string {
  const lines: string[] = [];
  if (v.machine) lines.push(`机器：${String(v.machine).split('/').pop()}`);
  if (v.speed && v.speed.prompt) lines.push(`处理提示：${Math.round(v.speed.prompt)} tok/s`);
  if (v.speed && v.speed.predicted) lines.push(`生成：${Math.round(v.speed.predicted)} tok/s`);
  if (v.usage) lines.push(`词元：提示 ${v.usage.prompt_tokens} + 回答 ${v.usage.completion_tokens}`);
  if (v.finish) lines.push(`结束原因：${v.finish}`);
  if (v.started) lines.push(`时间：${new Date(v.started).toLocaleString()}`);
  if (v.started && v.ended) lines.push(`用时：${secsOf(v.ended - v.started)} 秒`);
  return lines.join('\n');
}

/** The line of an answer's footer: model · speed · length. */
export function factsLine(v: ChatVariant, content: string): string {
  const bits = [v.model || ''];
  if (v.speed && v.speed.predicted) bits.push(`${Math.round(v.speed.predicted)} tok/s`);
  if (content) bits.push(`${content.length} 字`);
  return bits.filter(Boolean).join(' · ');
}

/** The newest answer of a conversation that carries a token count, null when none does. */
export function lastUsage(conv: Conversation | null): ChatVariant | null {
  if (!conv) return null;
  for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
    const v = activeOf(conv.messages[i]);
    if (v && v.usage) return v;
  }
  return null;
}

/** What the header's second line shows: the model and the share of the context the last round used. */
export function headFacts(conv: Conversation | null, caps: ChatCaps | null): { model: string; ctx: { text: string; hot: boolean } | null } {
  const lu = lastUsage(conv);
  const model = (caps && caps.model) || (lu && lu.model) || '';
  const used = lu && lu.usage ? (Number(lu.usage.prompt_tokens) || 0) + (Number(lu.usage.completion_tokens) || 0) : 0;
  const nctx = caps && Number(caps.n_ctx) > 0 ? Number(caps.n_ctx) : 0;
  const ctx = used > 0 && nctx > 0 ? { text: `上下文 ${fmtK(used)} / ${fmtK(nctx)}`, hot: used / nctx > 0.85 } : null;
  return { model, ctx };
}

/** What the model's abilities say of thinking: no control, a select of levels, or a switch. */
export type ThinkingView =
  | { kind: 'none' }
  | { kind: 'levels'; levels: string[]; value: string }
  | { kind: 'switch'; on: boolean };

/** `cur` is the conversation's setting (or the one of the next new conversation): true / false or a level. */
export function thinkingView(caps: ChatCaps | null, cur: boolean | string | undefined): ThinkingView {
  if (!caps || caps.thinking === 'none') return { kind: 'none' };
  if (caps.thinking === 'levels' && Array.isArray(caps.levels) && caps.levels.length) {
    const levels = caps.levels.map(String);
    let value: string;
    if (typeof cur === 'string' && levels.includes(cur)) value = cur;
    else if (cur === false) value = levels.includes('none') ? 'none' : (levels[0] ?? '');
    else value = levels.includes('default') ? 'default' : (levels[levels.length - 1] ?? '');
    return { kind: 'levels', levels, value };
  }
  return { kind: 'switch', on: cur !== false && cur !== 'none' };
}

export type CapsStateName = 'none' | 'loading' | 'ok' | 'error';

/** The hint line under the composer: why nothing can be sent, or what is still being read. */
export function hintText(
  ms: readonly MachineEntry[] | null,
  machine: string,
  name: string,
  caps: { state: CapsStateName; error: string },
): string {
  if (!ms) return '';
  const cur = ms.find((m) => m.key === machine);
  const i = cur && cur.instance;
  if (!i || i.phase === 'failed' || (i.phase === 'ready' && !i.connected)) return `「${name}」没有运行：以前的对话照样能看，发不了新消息。`;
  if (i.phase === 'deploying') return `「${name}」正在部署：${i.step || ''}${i.progress != null ? `（${Number(i.progress).toFixed(0)}%）` : ''}`;
  if (caps.state === 'loading') return '正在读取模型信息…';
  if (caps.state === 'error') return `读不到模型信息：${caps.error}`;
  return '';
}

export interface SendInput {
  ready: boolean;
  sending: boolean;
  /** An answer of the conversation shown is still being read. */
  streaming: boolean;
  /** A picture of the composer is still uploading (the pictures come with the part that moves them). */
  uploading: boolean;
  /** How many pictures wait in the composer. */
  pictures: number;
  noVision: boolean;
  text: string;
}

/** Whether 发送 can be pressed, and if not why (the words are the old ones, for the checks). */
export function canSend(i: SendInput): { ok: boolean; why?: string } {
  if (!i.ready) return { ok: false, why: 'not ready' };
  if (i.sending) return { ok: false, why: 'sending' };
  if (i.streaming) return { ok: false, why: 'streaming' };
  if (i.uploading) return { ok: false, why: 'uploading' };
  if (i.pictures && i.noVision) return { ok: false, why: 'no vision' };
  if (!i.text.trim() && !i.pictures) return { ok: false, why: 'empty' };
  return { ok: true };
}

/** What a reload of the open conversation compares to find out whether the thread must be drawn again. */
export function convSig(c: Conversation): string {
  const part = (m: ChatMessage): string => {
    if (m.role === 'user') return `${m.id}:${(m.text || '').length}`;
    const a = activeOf(m);
    const vs = (m as AssistantMessage).variants || [];
    return `${m.id}:${vs.length}:${(m as AssistantMessage).active}:${a ? a.status : undefined}:${a ? (a.content || '').length : 0}`;
  };
  return `${c.messages.length}|${c.messages.map(part).join(',')}`;
}

/** The text box's placeholder: the page's own, else the usual words; on a touch screen the button sends. */
export function boxPlaceholder(spec: unknown, coarse: boolean): string {
  const chat = spec && typeof spec === 'object' ? (spec as { chat?: { placeholder?: unknown } }).chat : undefined;
  const own = chat && typeof chat === 'object' && typeof chat.placeholder === 'string' ? chat.placeholder : '';
  return coarse ? '输入消息，点「发送」发出' : own || '输入消息：Enter 发送，Shift+Enter 换行';
}
