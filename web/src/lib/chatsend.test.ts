import { describe, expect, it } from 'vitest';
import type { AssistantMessage, ChatCaps, ChatVariant, Conversation, ConversationSummary, UserMessage } from '../api/types/chat';
import {
  applyDelta, applyStart, applySync, freePic, isAnswer, isThinking, markFailed, newConvFrom, optionsContext, replaceMsg, runningAnswer,
  sendBody, sendExtras, sendInput, variantOf,
} from './chatsend';
import { canSend } from './chatview';

const variant = (over: Partial<ChatVariant> = {}): ChatVariant => ({
  content: '', reasoning: '', status: 'done', gen: null, plugin: 'p', model: 'm', machine: 'a/s1', started: 0, ended: null, first_token_ms: null,
  reasoning_ms: null, finish: 'stop', usage: null, speed: null, options: {}, thinking: true, error: null, ...over,
});
const asst = (id: string, vs: ChatVariant[], active = 0): AssistantMessage => ({ id, role: 'assistant', at: 0, active, variants: vs });
const user = (id: string, text: string): UserMessage => ({ id, role: 'user', at: 0, text, images: [], edited: null });
const conv = (messages: Conversation['messages']): Conversation => ({
  v: 1, id: 'c1', title: 't', created: 0, updated: 0, plugin: 'p', system: '', params: {}, thinking: true, messages,
});
const summary = (over: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id: 'c1', title: '新标题', created: 1, updated: 2, plugin: 'p', model: null, count: 2, preview: '', gen: null, ...over,
});
const caps = (over: Partial<ChatCaps> = {}): ChatCaps => ({ ok: true, model: 'qwen', n_ctx: 32768, vision: true, thinking: 'switch', levels: [], plugin: 'p', machine: 'a/s1', ...over });

describe('applyStart', () => {
  it('appends the user message and the answer, and takes the title and the time of the conversation', () => {
    const c = conv([]);
    const a = asst('a1', [variant({ status: 'streaming', gen: 'g1' })]);
    const got = applyStart(c, { user: user('u1', 'hi'), message: a, conversation: summary({ title: '问候', updated: 99 }) });
    expect(c.messages.map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(got).toBe(a);
    expect(c.title).toBe('问候');
    expect(c.updated).toBe(99);
  });
  it('keeps the title when the summary has none', () => {
    const c = conv([]);
    applyStart(c, { user: null, message: asst('a1', [variant()]), conversation: summary({ title: '', updated: 0 }) });
    expect(c.title).toBe('t');
    expect(c.updated).toBe(0);
  });
  it('a regenerate has no user message: the answer that is there is replaced and the messages after it are dropped', () => {
    const c = conv([user('u1', 'x'), asst('a1', [variant({ content: 'old' })]), user('u2', 'y'), asst('a2', [variant()])]);
    const fresh = asst('a1', [variant({ content: 'old' }), variant({ status: 'streaming', gen: 'g2' })], 1);
    const got = applyStart(c, { user: null, message: fresh, conversation: summary() });
    expect(c.messages.map((m) => m.id)).toEqual(['u1', 'a1']);
    expect(c.messages[1]).toBe(fresh);
    expect(got).toBe(fresh);
  });
  it('an edit carries the user message that is there already: it is replaced, what follows is dropped, the answer is added', () => {
    const c = conv([user('u1', 'x'), asst('a1', [variant()]), user('u2', 'y'), asst('a2', [variant()])]);
    const edited = user('u2', 'y edited');
    const a3 = asst('a3', [variant({ status: 'streaming', gen: 'g3' })]);
    applyStart(c, { user: edited, message: a3, conversation: summary() });
    expect(c.messages.map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a3']);
    expect(c.messages[2]).toBe(edited);
  });
});

describe('newConvFrom', () => {
  it('makes the conversation a start event describes, empty, with the thinking it was asked with', () => {
    const c = newConvFrom(summary({ id: 'c9', title: '', created: 5, updated: 6, plugin: '' }), 'high', 'llama');
    expect(c).toEqual({ v: 1, id: 'c9', title: '新对话', created: 5, updated: 6, plugin: 'llama', system: '', params: {}, thinking: 'high', messages: [] });
    expect(newConvFrom(summary({ plugin: 'other' }), false, 'llama').plugin).toBe('other');
  });
});

describe('variantOf and the pieces of an answer', () => {
  it('writes the version the stream names, else the shown one', () => {
    const a = asst('a', [variant({ content: '0' }), variant({ content: '1' })], 0);
    expect(variantOf({ msg: a, vi: 1 })?.content).toBe('1');
    expect(variantOf({ msg: a, vi: 7 })?.content).toBe('0');
  });
  it('sync replaces, delta appends, a piece of the wrong type is left out', () => {
    const v = variant({ content: 'ab', reasoning: 'r' });
    applyDelta(v, { c: 'cd' });
    applyDelta(v, { r: 's' });
    applyDelta(v, { c: 5 });
    expect(v.content).toBe('abcd');
    expect(v.reasoning).toBe('rs');
    applySync(v, { content: 'x', reasoning: undefined });
    expect(v.content).toBe('x');
    expect(v.reasoning).toBe('');
    applySync(v, {});
    expect(v.content).toBe('');
  });
  it('markFailed only turns a streaming version into an error, and keeps what was written', () => {
    const v = variant({ status: 'streaming', gen: 'g', content: 'half' });
    expect(markFailed(v, '断了')).toBe(true);
    expect(v).toMatchObject({ status: 'error', error: '断了', gen: null, content: 'half' });
    const d = variant({ status: 'done' });
    expect(markFailed(d, 'x')).toBe(false);
    expect(d.status).toBe('done');
    expect(markFailed(null, 'x')).toBe(false);
  });
});

describe('replaceMsg and isAnswer', () => {
  it('puts the final message in the place of the one with its id', () => {
    const c = conv([user('u', 'q'), asst('a', [variant({ status: 'streaming' })])]);
    const fin = asst('a', [variant({ content: 'done' })]);
    expect(replaceMsg(c, fin)).toBe(true);
    expect(c.messages[1]).toBe(fin);
    expect(replaceMsg(c, asst('zzz', [variant()]))).toBe(false);
    expect(c.messages).toHaveLength(2);
  });
  it('an answer has versions', () => {
    expect(isAnswer(asst('a', []))).toBe(true);
    expect(isAnswer(null)).toBe(false);
    expect(isAnswer({ id: 'a' })).toBe(false);
    expect(isAnswer({ variants: 3 })).toBe(false);
  });
});

describe('runningAnswer', () => {
  it('is the newest answer whose shown version streams with a generation', () => {
    const run = asst('a2', [variant({ status: 'streaming', gen: 'g' })]);
    const c = conv([user('u1', 'x'), asst('a1', [variant({ status: 'streaming', gen: 'old' })]), user('u2', 'y'), run]);
    expect(runningAnswer(c)).toBe(run);
  });
  it('none: every answer is over, or one that streams has no generation (it cannot be followed)', () => {
    expect(runningAnswer(conv([user('u', 'x'), asst('a', [variant()])]))).toBeNull();
    expect(runningAnswer(conv([user('u', 'x'), asst('a', [variant({ status: 'streaming', gen: null })])]))).toBeNull();
    expect(runningAnswer(conv([]))).toBeNull();
  });
  it('looks at the shown version only', () => {
    const m = asst('a', [variant({ status: 'streaming', gen: 'g' }), variant()], 1);
    expect(runningAnswer(conv([user('u', 'x'), m]))).toBeNull();
  });
});

describe('isThinking', () => {
  it('an answer that streams and has reasoning but no text yet', () => {
    expect(isThinking(asst('a', [variant({ status: 'streaming', reasoning: 'hmm' })]))).toBe(true);
    expect(isThinking(asst('a', [variant({ status: 'streaming', reasoning: 'hmm', content: ' \n' })]))).toBe(true);
    expect(isThinking(asst('a', [variant({ status: 'streaming', reasoning: 'hmm', content: 'x' })]))).toBe(false);
    expect(isThinking(asst('a', [variant({ status: 'done', reasoning: 'hmm' })]))).toBe(false);
    expect(isThinking(asst('a', [variant({ status: 'streaming' })]))).toBe(false);
    expect(isThinking(user('u', 'x'))).toBe(false);
    expect(isThinking(null)).toBe(false);
  });
  it('a <think> block that is not closed counts as reasoning', () => {
    expect(isThinking(asst('a', [variant({ status: 'streaming', content: '<think>mm' })]))).toBe(true);
  });
});

describe('what 发送 asks', () => {
  const base = { ready: true, sending: false, streaming: false, text: 'hi', attach: [] as { uploading: boolean }[], caps: caps() };
  it('puts the pieces together', () => {
    expect(sendInput(base)).toEqual({ ready: true, sending: false, streaming: false, uploading: false, pictures: 0, noVision: false, text: 'hi' });
    expect(canSend(sendInput(base)).ok).toBe(true);
  });
  it('a picture that is still uploading blocks', () => {
    const i = sendInput({ ...base, attach: [{ uploading: false }, { uploading: true }] });
    expect(i.uploading).toBe(true);
    expect(i.pictures).toBe(2);
    expect(canSend(i)).toEqual({ ok: false, why: 'uploading' });
  });
  it('pictures and a model that cannot see block; no pictures and such a model do not', () => {
    const blind = caps({ vision: false });
    expect(canSend(sendInput({ ...base, attach: [{ uploading: false }], caps: blind }))).toEqual({ ok: false, why: 'no vision' });
    expect(canSend(sendInput({ ...base, caps: blind })).ok).toBe(true);
    expect(canSend(sendInput({ ...base, attach: [{ uploading: false }], caps: caps({ vision: null }) })).ok).toBe(true);
    expect(canSend(sendInput({ ...base, attach: [{ uploading: false }], caps: null })).ok).toBe(true);
  });
  it('a picture alone is a message; nothing at all is not', () => {
    expect(canSend(sendInput({ ...base, text: '  ', attach: [{ uploading: false }] })).ok).toBe(true);
    expect(canSend(sendInput({ ...base, text: '  ' }))).toEqual({ ok: false, why: 'empty' });
  });
  it('the order of the reasons: not ready, sending, streaming', () => {
    expect(canSend(sendInput({ ...base, ready: false, sending: true })).why).toBe('not ready');
    expect(canSend(sendInput({ ...base, sending: true, streaming: true })).why).toBe('sending');
    expect(canSend(sendInput({ ...base, streaming: true })).why).toBe('streaming');
  });
});

describe('the request', () => {
  it('a new conversation carries the system prompt and the parameters, an existing one nothing of them', () => {
    expect(sendExtras(null, '你是猫', () => ({ a: 1 }))).toEqual({ system: '你是猫', params: { a: 1 } });
    expect(sendExtras(null, '', () => ({}))).toEqual({ system: '', params: {} });
    let asked = false;
    expect(sendExtras(conv([]), 'x', () => { asked = true; return {}; })).toEqual({});
    expect(asked).toBe(false);
  });
  it('the body: conversation null for a new one, the text as typed, only the pictures from the 素材库', () => {
    const body = sendBody({
      conv: null, text: ' 你好\n', pics: [{ lib: 'a/b.png' }, { lib: 'c.png' }], plugin: 'llama-chat', machine: 'default/s1', options: { temperature: 0.5 }, thinking: 'high',
      extras: { system: 's', params: { x: 1 } },
    });
    expect(body).toEqual({
      conversation: null, text: ' 你好\n', images: [{ lib: 'a/b.png' }, { lib: 'c.png' }], plugin: 'llama-chat', machine: 'default/s1', options: { temperature: 0.5 },
      thinking: 'high', system: 's', params: { x: 1 },
    });
    const again = sendBody({ conv: conv([]), text: 'x', pics: [], plugin: 'p', machine: 'm', options: {}, thinking: false, extras: {} });
    expect(again).toEqual({ conversation: 'c1', text: 'x', images: [], plugin: 'p', machine: 'm', options: {}, thinking: false });
    expect('system' in again).toBe(false);
  });
  it('the options context leaves the secret settings out and says what the model can do', () => {
    const c = optionsContext({
      plugin: 'p', spec: { runner: 'openai-chat' }, machine: { key: 'a/s' }, settings: { url: 'http://x', token: 'sekrit', n: 3 },
      schema: [{ id: 'token', type: 'secret' }, { id: 'url', type: 'text' }], caps: caps({ vision: false, model: 'qwen' }), thinking: 'low',
    });
    expect(c).toEqual({
      plugin: 'p', page: { runner: 'openai-chat' }, machine: { key: 'a/s' }, lists: {}, settings: { url: 'http://x', n: 3 },
      chat: { thinking: 'low', vision: false, model: 'qwen' },
    });
    const none = optionsContext({ plugin: 'p', spec: null, machine: null, settings: undefined, schema: undefined, caps: null, thinking: undefined });
    expect(none).toMatchObject({ settings: {}, chat: { vision: null, model: '' } });
  });
});

describe('freePic', () => {
  it('lets go of the object URL once', () => {
    const revoked: string[] = [];
    const real = URL.revokeObjectURL;
    URL.revokeObjectURL = (u: string) => { revoked.push(u); };
    try {
      const pic = { url: 'blob:x' };
      freePic(pic);
      freePic(pic);
      expect(revoked).toEqual(['blob:x']);
      expect(pic.url).toBe('');
    } finally {
      URL.revokeObjectURL = real;
    }
  });
});
