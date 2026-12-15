// What the messages' actions do with the data, as plain functions (no DOM, no store, no requests): ported from the F3b part of
// static/chat.js (busyNow's words, laterCount, variantSwitch, footActions, switchVariant's update, removeUserMsg's splice, startEdit's
// form and its save, downloadExport's address). The controller (pages/create/chat/controller.ts) calls them and holds the state.
import type { AssistantMessage, ChatImage, ChatMessage, ChatVariant, Conversation, UserMessage } from '../api/types/chat';
import { splitThink } from './chatview';
import type { Rec } from './page';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a button of a message says while an answer is running or being sent (it does nothing else: the old page did not disable them). */
export const BUSY_TEXT = '正在回答：先停止，或者等它答完';
/** What 保存并重新发送 says when there is neither text nor a picture. */
export const EMPTY_EDIT_TEXT = '先写点什么';
/** The toast after 删除 on a user message. */
export const REMOVED_TEXT = '已删除';
export const REMOVE_ASK = '删除这条消息和它的回答？删除后无法恢复。';

/** How many messages come after `mid` in the conversation (0 when it is not there). */
export function laterCount(conv: Conversation, mid: string): number {
  const i = conv.messages.findIndex((m) => m.id === mid);
  return i < 0 ? 0 : conv.messages.length - i - 1;
}

/** The question before a regenerate that deletes `n` messages (no question when n is 0). */
export const regenerateAsk = (n: number): string | null => (n > 0 ? `重新生成会删掉这条回答后面的 ${n} 条消息。继续吗？` : null);

/** 1 when the message after `mid` is its answer (an edit replaces that one anyway), else 0. */
export function ownAnswer(conv: Conversation, mid: string): number {
  const i = conv.messages.findIndex((m) => m.id === mid);
  const next = i < 0 ? undefined : conv.messages[i + 1];
  return next && next.role === 'assistant' ? 1 : 0;
}

/** The question before an edit is sent, or null when nothing more than its own answer goes. */
export function editAsk(conv: Conversation, mid: string): string | null {
  const n = laterCount(conv, mid);
  return n > ownAnswer(conv, mid) ? `编辑后会删掉这条后面的 ${n} 条消息，重新回答。继续吗？` : null;
}

/** The versions' switcher of an answer: the label ("2 / 3") and which arrows can be pressed; null when there is one version only. */
export function variantsView(msg: AssistantMessage): { label: string; prev: boolean; next: boolean } | null {
  const total = (msg.variants || []).length;
  if (total <= 1) return null;
  return { label: `${msg.active + 1} / ${total}`, prev: msg.active > 0, next: msg.active < total - 1 };
}

/** Whether version `n` of the answer can be switched to (it is there, and it is not the one shown). */
export const canSwitchTo = (msg: AssistantMessage | null | undefined, n: number): boolean =>
  !!msg && Array.isArray(msg.variants) && n >= 0 && n < msg.variants.length && n !== msg.active;

/** What the footer of an answer offers: the switcher, the text 复制 puts on the clipboard ('' = no 复制 button), 重新生成 always. */
export function footerView(msg: AssistantMessage, variant: ChatVariant): { switcher: ReturnType<typeof variantsView>; copy: string } {
  return { switcher: variantsView(msg), copy: splitThink(variant, false).content };
}

/** The panel's answer to PATCH active goes into the conversation: the message it sent, else the old one with the new `active`. Returns the index, -1 when gone. */
export function applySwitch(conv: Conversation, mid: string, n: number, answer: unknown): number {
  const i = conv.messages.findIndex((m) => m.id === mid);
  if (i < 0) return -1;
  if (isObj(answer) && Array.isArray(answer['variants']) && answer['id'] === mid) conv.messages[i] = answer as unknown as AssistantMessage;
  else (conv.messages[i] as AssistantMessage).active = n;
  return i;
}

/** The user message `mid` goes, and its answer with it when the next message is one. */
export function removeUserAt(conv: Conversation, mid: string): void {
  const i = conv.messages.findIndex((m) => m.id === mid);
  if (i < 0) return;
  const next: ChatMessage | undefined = conv.messages[i + 1];
  conv.messages.splice(i, next && next.role === 'assistant' ? 2 : 1);
}

/** The state of the form that edits a user message. */
export interface EditView {
  mid: string;
  text: string;
  /** The pictures that stay (each has its ×). */
  keep: ChatImage[];
  /** The question or the request is under way: the two buttons are off. */
  busy: boolean;
}

/** The form for `msg`: its text and a copy of its pictures. */
export const editOf = (msg: UserMessage): EditView => ({
  mid: msg.id, text: msg.text || '', keep: (Array.isArray(msg.images) ? msg.images : []).slice(), busy: false,
});

/** An edit with neither text nor a picture is not sent. */
export const editEmpty = (e: Pick<EditView, 'text' | 'keep'>): boolean => !e.text.trim() && !e.keep.length;

/** The body of POST /api/chat/regenerate (the runner adds the plugin and the machine). */
export function regenerateBody(i: { conv: Conversation; mid: string; options: Rec; thinking: boolean | string }): Rec {
  return { conversation: i.conv.id, message: i.mid, options: i.options, thinking: i.thinking };
}

/** The body of POST /api/chat/edit: the text as typed (not trimmed) and the pictures that stay, by file. */
export function editBody(i: { conv: Conversation; edit: Pick<EditView, 'mid' | 'text' | 'keep'>; options: Rec; thinking: boolean | string }): Rec {
  return {
    conversation: i.conv.id, message: i.edit.mid, text: i.edit.text, images: i.edit.keep.map((im) => ({ file: im.file })), options: i.options, thinking: i.thinking,
  };
}

/** How high the edit box grows: its content (and the 2 px of its frame), at most 40 % of the window. */
export const editBoxHeight = (scrollHeight: number, windowHeight: number): number => Math.min(scrollHeight + 2, Math.round(windowHeight * 0.4));
