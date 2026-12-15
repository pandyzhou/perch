// What sending a message and reading its answer do with the data, as plain functions (no DOM, no store, no requests): ported from the
// "answers: send, follow, stop" part of static/chat.js (applyStart, newConvFrom, variantOf, replaceMsg, the delta and sync handlers,
// attachRunning's search, doSend's body, values / sendExtras / optionsCtx) so that they can be tested on their own. The controller
// (pages/create/chat/controller.ts) calls them and holds the state.
import type {
  AssistantMessage,
  ChatCaps,
  ChatMessage,
  ChatVariant,
  Conversation,
  ConversationSummary,
} from '../api/types/chat';
import type { StartEvent } from './chat';
import { NEW_TITLE, activeOf, splitThink } from './chatview';
import type { SendInput } from './chatview';
import type { Rec } from './page';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Whether a message that the panel sent is an answer with versions (the old `isObj(msg) && Array.isArray(msg.variants)`). */
export const isAnswer = (m: unknown): m is AssistantMessage => isObj(m) && Array.isArray(m['variants']);

/**
 * A `start` event into the conversation: the user's message and the answer (a regenerate has no user message). A message that is
 * there already (a regenerate, an edit) is replaced and the ones after it are dropped. Returns the answer as the conversation holds it.
 */
export function applyStart(conv: Conversation, d: Pick<StartEvent, 'user' | 'message' | 'conversation'>): AssistantMessage {
  const ms = conv.messages;
  if (d.user) {
    const i = ms.findIndex((m) => m.id === d.user?.id);
    if (i >= 0) {
      ms.length = i + 1;
      ms[i] = d.user;
    } else ms.push(d.user);
  }
  const j = ms.findIndex((m) => m.id === d.message.id);
  if (j >= 0) {
    ms.length = j + 1;
    ms[j] = d.message;
  } else ms.push(d.message);
  const sm: unknown = d.conversation;
  if (isObj(sm)) {
    if (typeof sm['title'] === 'string' && sm['title']) conv.title = sm['title'];
    if (typeof sm['updated'] === 'number' && sm['updated']) conv.updated = sm['updated'];
  }
  return ms.find((m) => m.id === d.message.id) as AssistantMessage;
}

/** The conversation a `start` event makes when the message went to a new one (the settings are what the panel stores: see the controller). */
export function newConvFrom(sm: ConversationSummary, thinking: boolean | string, plugin: string): Conversation {
  return {
    v: 1, id: sm.id, title: sm.title || NEW_TITLE, created: sm.created, updated: sm.updated, plugin: sm.plugin || plugin,
    system: '', params: {}, thinking, messages: [],
  };
}

/** The version of an answer a stream writes: the one the `start` event named, else the shown one. */
export function variantOf(s: { msg: AssistantMessage; vi: number }): ChatVariant | null {
  return (s.msg.variants || [])[s.vi] || activeOf(s.msg);
}

/** `sync` (the first event of a follow): what the answer has so far replaces what the page holds. */
export function applySync(v: ChatVariant, d: { content?: unknown; reasoning?: unknown }): void {
  v.content = String(d.content || '');
  v.reasoning = String(d.reasoning || '');
}

/** `delta`: a piece of the answer, `c` content and / or `r` reasoning, appended. */
export function applyDelta(v: ChatVariant, d: { c?: unknown; r?: unknown }): void {
  if (typeof d.c === 'string') v.content = (v.content || '') + d.c;
  if (typeof d.r === 'string') v.reasoning = (v.reasoning || '') + d.r;
}

/** A stream that broke: the version that was still streaming becomes an error with the words; true when it was one. */
export function markFailed(v: ChatVariant | null, text: string): boolean {
  if (!v || v.status !== 'streaming') return false;
  v.status = 'error';
  v.error = text;
  v.gen = null;
  return true;
}

/** Put the final message of an answer in the conversation in the place of the one it replaces (by id); true when it was there. */
export function replaceMsg(conv: Conversation, msg: AssistantMessage): boolean {
  const i = conv.messages.findIndex((m) => m.id === msg.id);
  if (i < 0) return false;
  conv.messages[i] = msg;
  return true;
}

/** The newest answer of a conversation whose shown version is still being written with a generation to follow, else null. */
export function runningAnswer(conv: Conversation): AssistantMessage | null {
  for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
    const m: ChatMessage | undefined = conv.messages[i];
    const v = m && m.role === 'assistant' ? activeOf(m) : null;
    if (m && m.role === 'assistant' && v && v.status === 'streaming' && v.gen) return m;
  }
  return null;
}

/** An answer whose shown version thinks and has not begun to answer (the title counts its seconds). */
export function isThinking(msg: ChatMessage | null | undefined): boolean {
  const v = activeOf(msg);
  if (!v || v.status !== 'streaming') return false;
  const p = splitThink(v, true);
  return !!p.reasoning && !p.content.trim();
}

/** What 发送 asks (chatview's canSend) from the pieces the controller holds. */
export function sendInput(i: {
  ready: boolean;
  sending: boolean;
  streaming: boolean;
  text: string;
  attach: readonly { uploading: boolean }[];
  caps: ChatCaps | null;
}): SendInput {
  return {
    ready: i.ready,
    sending: i.sending,
    streaming: i.streaming,
    uploading: i.attach.some((a) => a.uploading),
    pictures: i.attach.length,
    noVision: !!i.caps && i.caps.vision === false,
    text: i.text,
  };
}

/** The extras of the first message of a conversation that does not exist yet: its system prompt and parameters. An existing one keeps what PATCH saved. */
export function sendExtras(conv: Conversation | null, newSystem: string, params: () => Rec): { system?: string; params?: Rec } {
  if (conv) return {};
  return { system: newSystem || '', params: params() };
}

/** The body of POST /api/chat/send. `pics` are the pictures of the composer that come from the 素材库 (`lib` is their path). */
export function sendBody(i: {
  conv: Conversation | null;
  text: string;
  pics: readonly { lib: string }[];
  plugin: string;
  machine: string;
  options: Rec;
  thinking: boolean | string;
  extras: { system?: string; params?: Rec };
}): Rec {
  return {
    conversation: i.conv ? i.conv.id : null,
    text: i.text,
    images: i.pics.map((a) => ({ lib: a.lib })),
    plugin: i.plugin,
    machine: i.machine,
    options: i.options,
    thinking: i.thinking,
    ...i.extras,
  };
}

/** The second argument of the runner's options(): the plugin's settings without the secret ones, the machine, and what the page knows of the model. */
export function optionsContext(i: {
  plugin: string;
  spec: unknown;
  machine: unknown;
  settings: Rec | undefined;
  schema: readonly { id?: string; type?: string }[] | undefined;
  caps: ChatCaps | null;
  thinking: boolean | string | undefined;
}): Rec {
  const settings: Rec = {};
  const all = i.settings || {};
  Object.keys(all).forEach((k) => {
    if (!(i.schema || []).some((x) => x.id === k && x.type === 'secret')) settings[k] = all[k];
  });
  return {
    plugin: i.plugin,
    page: i.spec,
    machine: i.machine,
    lists: {},
    settings,
    chat: { thinking: i.thinking, vision: i.caps ? i.caps.vision : null, model: i.caps ? i.caps.model : '' },
  };
}

/** Let go of the object URL a picture of the composer shows (the picture is sent or taken out). */
export function freePic(a: { url: string }): void {
  if (a.url) {
    URL.revokeObjectURL(a.url);
    a.url = '';
  }
}
