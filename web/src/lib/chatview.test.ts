import { describe, expect, it } from 'vitest';
import type { AssistantMessage, ChatCaps, ChatVariant, Conversation, UserMessage } from '../api/types/chat';
import {
  activeOf, boxPlaceholder, canSend, convSig, dayDiff, factsLine, factsTitle, fmtK, groupOf, headFacts, hintText, lastUsage, rowTime,
  secsOf, splitThink, thinkTitle, thinkingView,
} from './chatview';
import type { MachineEntry } from './page';

const NOW = new Date(2026, 11, 15, 10, 0, 0).getTime();
const DAY = 86400000;

const variant = (over: Partial<ChatVariant> = {}): ChatVariant => ({
  content: '', reasoning: '', status: 'done', gen: null, plugin: 'p', model: 'm', machine: 'a/s1', started: 0, ended: null, first_token_ms: null,
  reasoning_ms: null, finish: 'stop', usage: null, speed: null, options: {}, thinking: true, error: null, ...over,
});
const asst = (id: string, vs: ChatVariant[], active = 0): AssistantMessage => ({ id, role: 'assistant', at: 0, active, variants: vs });
const user = (id: string, text: string): UserMessage => ({ id, role: 'user', at: 0, text, images: [], edited: null });
const conv = (messages: Conversation['messages']): Conversation => ({
  v: 1, id: 'c1', title: 't', created: 0, updated: 0, plugin: 'p', system: '', params: {}, thinking: true, messages,
});
const caps = (over: Partial<ChatCaps> = {}): ChatCaps => ({ ok: true, model: 'qwen', n_ctx: 32768, vision: true, thinking: 'switch', levels: [], plugin: 'p', machine: 'a/s1', ...over });

describe('fmtK', () => {
  it('writes thousands the short way', () => {
    expect(fmtK(0)).toBe('0');
    expect(fmtK(999.6)).toBe('1000');
    expect(fmtK(1580)).toBe('1.6k');
    expect(fmtK(2000)).toBe('2k');
    expect(fmtK(32768)).toBe('32k');
    expect(fmtK('x')).toBe('0');
    expect(fmtK(null)).toBe('0');
  });
});

describe('groupOf and rowTime', () => {
  it('groups by calendar day', () => {
    expect(groupOf(NOW - 3600000, NOW)).toBe('今天');
    expect(groupOf(NOW + 3600000, NOW)).toBe('今天');
    expect(groupOf(NOW - DAY, NOW)).toBe('昨天');
    expect(groupOf(NOW - 7 * DAY, NOW)).toBe('7 天内');
    expect(groupOf(NOW - 8 * DAY, NOW)).toBe('更早');
    expect(dayDiff(new Date(2026, 11, 14, 23, 59).getTime(), NOW)).toBe(1);
  });
  it('shows the clock for today and month/day for the rest', () => {
    expect(rowTime(new Date(2026, 11, 15, 7, 5).getTime(), NOW)).toBe('07:05');
    expect(rowTime(new Date(2026, 11, 3, 7, 5).getTime(), NOW)).toBe('12/3');
  });
});

describe('splitThink', () => {
  it('leaves a plain answer as it is', () => {
    expect(splitThink({ content: 'hi', reasoning: 'r' }, false)).toEqual({ content: 'hi', reasoning: 'r' });
    expect(splitThink({}, false)).toEqual({ content: '', reasoning: '' });
  });
  it('takes a <think> block out of the content', () => {
    expect(splitThink({ content: '<think>a\nb</think>\n\nanswer' }, false)).toEqual({ content: 'answer', reasoning: 'a\nb' });
    expect(splitThink({ content: ' <think>a</think>x', reasoning: 'r' }, false)).toEqual({ content: 'x', reasoning: 'r\na' });
  });
  it('an open block is all reasoning', () => {
    expect(splitThink({ content: '<think>still' }, true)).toEqual({ content: '', reasoning: 'still' });
    expect(splitThink({ content: '<think>still', reasoning: 'r' }, false)).toEqual({ content: '', reasoning: 'r\nstill' });
  });
  it('the start of a tag that is still arriving is not shown while streaming', () => {
    expect(splitThink({ content: '<thi' }, true).content).toBe('');
    expect(splitThink({ content: '<thi' }, false).content).toBe('<thi');
    expect(splitThink({ content: '<b>' }, true).content).toBe('<b>');
  });
});

describe('thinkTitle', () => {
  it('counts the seconds while it thinks, with the last line of the reasoning', () => {
    const r = thinkTitle(variant(), { content: '', reasoning: 'one\n\n two \n' }, true, { t0: NOW - 2400, t1: 0 }, NOW);
    expect(r).toEqual({ text: '正在思考…（2 秒）', thinking: true, last: 'two' });
  });
  it('at least one second, and from now when thinking has not started', () => {
    expect(thinkTitle(variant(), { content: ' ', reasoning: 'x' }, true, { t0: 0, t1: 0 }, NOW).text).toBe('正在思考…（1 秒）');
  });
  it('says how long it thought once the answer began or ended', () => {
    expect(thinkTitle(variant({ reasoning_ms: 4000 }), { content: 'a', reasoning: 'x' }, false, { t0: 0, t1: 0 }, NOW)).toEqual({ text: '思考了 4 秒', thinking: false, last: '' });
    expect(thinkTitle(variant(), { content: 'a', reasoning: 'x' }, false, { t0: 1000, t1: 7000 }, NOW).text).toBe('思考了 6 秒');
    expect(thinkTitle(variant(), { content: 'a', reasoning: 'x' }, true, { t0: NOW - 9000, t1: 0 }, NOW).text).toBe('思考了 9 秒');
  });
  it('says 思考过程 when nothing is known', () => {
    expect(thinkTitle(variant(), { content: 'a', reasoning: 'x' }, false, { t0: 0, t1: 0 }, NOW).text).toBe('思考过程');
    expect(secsOf(0)).toBe(1);
    expect(secsOf(1499)).toBe(1);
    expect(secsOf(1500)).toBe(2);
  });
});

describe('the facts of an answer', () => {
  const v = variant({
    model: 'qwen3-8b', machine: 'default/grab-1', speed: { prompt: 900.4, predicted: 44.6 }, usage: { prompt_tokens: 100, completion_tokens: 30 },
    finish: 'stop', started: NOW, ended: NOW + 9000,
  });
  it('the line: model, speed, length', () => {
    expect(factsLine(v, '一二三')).toBe('qwen3-8b · 45 tok/s · 3 字');
    expect(factsLine(variant({ model: '' }), '')).toBe('');
    expect(factsLine(variant({ model: 'm' }), '')).toBe('m');
  });
  it('the title: one line each, only what is known', () => {
    const t = factsTitle(v).split('\n');
    expect(t[0]).toBe('机器：grab-1');
    expect(t.slice(1, 5)).toEqual(['处理提示：900 tok/s', '生成：45 tok/s', '词元：提示 100 + 回答 30', '结束原因：stop']);
    expect(t[5]).toBe(`时间：${new Date(NOW).toLocaleString()}`);
    expect(t[6]).toBe('用时：9 秒');
    expect(factsTitle(variant({ machine: '', finish: null }))).toBe('');
  });
});

describe('what the header says', () => {
  const answered = conv([user('u1', 'q'), asst('a1', [variant({ model: 'old', usage: { prompt_tokens: 1000, completion_tokens: 580 } })])]);
  it('finds the last answer with a token count', () => {
    expect(lastUsage(null)).toBeNull();
    expect(lastUsage(conv([user('u', 'x')]))).toBeNull();
    expect(lastUsage(answered)?.model).toBe('old');
    const later = conv([...answered.messages, asst('a2', [variant({ usage: null })])]);
    expect(lastUsage(later)?.model).toBe('old');
  });
  it('the model of the caps wins; the context shows with both numbers', () => {
    expect(headFacts(answered, caps())).toEqual({ model: 'qwen', ctx: { text: '上下文 1.6k / 32k', hot: false } });
    expect(headFacts(answered, null)).toEqual({ model: 'old', ctx: null });
    expect(headFacts(null, null)).toEqual({ model: '', ctx: null });
    expect(headFacts(answered, caps({ n_ctx: 1800 })).ctx).toEqual({ text: '上下文 1.6k / 1.8k', hot: true });
    expect(headFacts(answered, caps({ n_ctx: 0 })).ctx).toBeNull();
  });
});

describe('thinkingView', () => {
  it('no control without caps or with none', () => {
    expect(thinkingView(null, true)).toEqual({ kind: 'none' });
    expect(thinkingView(caps({ thinking: 'none' }), true)).toEqual({ kind: 'none' });
  });
  it('a switch is on unless false or none', () => {
    expect(thinkingView(caps(), true)).toEqual({ kind: 'switch', on: true });
    expect(thinkingView(caps(), false)).toEqual({ kind: 'switch', on: false });
    expect(thinkingView(caps(), 'none')).toEqual({ kind: 'switch', on: false });
    expect(thinkingView(caps(), 'high')).toEqual({ kind: 'switch', on: true });
  });
  it('levels: the one set, else none for false, else default, else the last', () => {
    const c = caps({ thinking: 'levels', levels: ['none', 'low', 'high'] });
    expect(thinkingView(c, 'low')).toEqual({ kind: 'levels', levels: ['none', 'low', 'high'], value: 'low' });
    expect(thinkingView(c, false)).toMatchObject({ value: 'none' });
    expect(thinkingView(c, true)).toMatchObject({ value: 'high' });
    expect(thinkingView(c, 'other')).toMatchObject({ value: 'high' });
    const d = caps({ thinking: 'levels', levels: ['low', 'default', 'high'] });
    expect(thinkingView(d, true)).toMatchObject({ value: 'default' });
    expect(thinkingView(d, false)).toMatchObject({ value: 'low' });
  });
  it('levels without entries fall back to the switch', () => {
    expect(thinkingView(caps({ thinking: 'levels', levels: [] }), true)).toEqual({ kind: 'switch', on: true });
  });
});

describe('hintText', () => {
  const entry = (instance: MachineEntry['instance']): MachineEntry => ({ key: 'a/s1', session: 's1', label: 'GPU', accountTag: '', installing: false, instance });
  const i = (over: Partial<NonNullable<MachineEntry['instance']>>): MachineEntry['instance'] => ({
    phase: 'ready', connected: true, step: null, progress: null, error: null, url: null, variant: '', variant_name: '', log: null, changed: false,
    settings_changed: false, nonce: '', started_at: 0, ready_at: 0, deploy: '', ...over,
  });
  const ok = { state: 'ok' as const, error: '' };
  it('says nothing while the machines are not known or all is well', () => {
    expect(hintText(null, 'a/s1', '对话模型', ok)).toBe('');
    expect(hintText([entry(i({}))], 'a/s1', '对话模型', ok)).toBe('');
  });
  it('a plugin that does not run: old chats can be read', () => {
    const want = '「对话模型」没有运行：以前的对话照样能看，发不了新消息。';
    expect(hintText([entry(null)], 'a/s1', '对话模型', ok)).toBe(want);
    expect(hintText([entry(i({ phase: 'failed' }))], 'a/s1', '对话模型', ok)).toBe(want);
    expect(hintText([entry(i({ connected: false }))], 'a/s1', '对话模型', ok)).toBe(want);
    expect(hintText([entry(i({}))], 'other', '对话模型', ok)).toBe(want);
  });
  it('a deployment: the step and the percent', () => {
    expect(hintText([entry(i({ phase: 'deploying', step: '编译', progress: 39.6 }))], 'a/s1', 'X', ok)).toBe('「X」正在部署：编译（40%）');
    expect(hintText([entry(i({ phase: 'deploying' }))], 'a/s1', 'X', ok)).toBe('「X」正在部署：');
  });
  it('the model information being read, or not readable', () => {
    expect(hintText([entry(i({}))], 'a/s1', 'X', { state: 'loading', error: '' })).toBe('正在读取模型信息…');
    expect(hintText([entry(i({}))], 'a/s1', 'X', { state: 'error', error: 'boom' })).toBe('读不到模型信息：boom');
  });
});

describe('canSend', () => {
  const base = { ready: true, sending: false, streaming: false, uploading: false, pictures: 0, noVision: false, text: 'hi' };
  it('needs a machine that runs, text and nothing in the way', () => {
    expect(canSend(base)).toEqual({ ok: true });
    expect(canSend({ ...base, ready: false }).why).toBe('not ready');
    expect(canSend({ ...base, sending: true }).why).toBe('sending');
    expect(canSend({ ...base, streaming: true }).why).toBe('streaming');
    expect(canSend({ ...base, uploading: true }).why).toBe('uploading');
    expect(canSend({ ...base, pictures: 1, noVision: true }).why).toBe('no vision');
    expect(canSend({ ...base, text: '  \n' }).why).toBe('empty');
  });
  it('a picture alone is enough', () => {
    expect(canSend({ ...base, text: '', pictures: 2 }).ok).toBe(true);
  });
});

describe('convSig', () => {
  const a = conv([user('u1', 'abc'), asst('a1', [variant({ content: 'xy' })])]);
  it('is the same for the same thread and changes with a message, a text, a version or a status', () => {
    const sig = convSig(a);
    expect(sig).toBe('2|u1:3,a1:1:0:done:2');
    expect(convSig(conv([...a.messages]))).toBe(sig);
    expect(convSig(conv([user('u1', 'abcd'), a.messages[1] as AssistantMessage]))).not.toBe(sig);
    expect(convSig(conv([a.messages[0] as UserMessage]))).not.toBe(sig);
    expect(convSig(conv([a.messages[0] as UserMessage, asst('a1', [variant({ content: 'xy', status: 'stopped' })])]))).not.toBe(sig);
    expect(convSig(conv([a.messages[0] as UserMessage, asst('a1', [variant({ content: 'xy' }), variant()], 1)]))).not.toBe(sig);
  });
  it('an answer without versions does not break it', () => {
    expect(convSig(conv([asst('a1', [])]))).toBe('1|a1:0:0:undefined:0');
    expect(activeOf(asst('a1', []))).toBeNull();
    expect(activeOf(user('u', 'x'))).toBeNull();
  });
});

describe('boxPlaceholder', () => {
  it('the page\'s own words, the usual ones, or the touch screen\'s', () => {
    expect(boxPlaceholder({ chat: { placeholder: '说点什么' } }, false)).toBe('说点什么');
    expect(boxPlaceholder({}, false)).toBe('输入消息：Enter 发送，Shift+Enter 换行');
    expect(boxPlaceholder(null, false)).toBe('输入消息：Enter 发送，Shift+Enter 换行');
    expect(boxPlaceholder({ chat: { placeholder: '说点什么' } }, true)).toBe('输入消息，点「发送」发出');
  });
});
