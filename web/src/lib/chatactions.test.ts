import { describe, expect, it } from 'vitest';
import type { AssistantMessage, ChatImage, ChatVariant, Conversation, UserMessage } from '../api/types/chat';
import {
  applySwitch, canSwitchTo, editAsk, editBody, editBoxHeight, editEmpty, editOf, footerView, laterCount, ownAnswer, regenerateAsk, regenerateBody,
  removeUserAt, variantsView,
} from './chatactions';

const variant = (over: Partial<ChatVariant> = {}): ChatVariant => ({
  content: '', reasoning: '', status: 'done', gen: null, plugin: 'p', model: 'm', machine: 'a/s1', started: 0, ended: null, first_token_ms: null,
  reasoning_ms: null, finish: 'stop', usage: null, speed: null, options: {}, thinking: true, error: null, ...over,
});
const asst = (id: string, n = 1, active = 0): AssistantMessage => ({ id, role: 'assistant', at: 0, active, variants: Array.from({ length: n }, () => variant()) });
const img = (file: string): ChatImage => ({ file, name: file, lib: null, w: 1, h: 1, size: 1 });
const user = (id: string, text: string, images: ChatImage[] = []): UserMessage => ({ id, role: 'user', at: 0, text, images, edited: null });
const conv = (messages: Conversation['messages']): Conversation => ({
  v: 1, id: 'c1', title: 't', created: 0, updated: 0, plugin: 'p', system: '', params: {}, thinking: true, messages,
});

describe('laterCount, ownAnswer and the questions', () => {
  const c = conv([user('u1', 'a'), asst('a1'), user('u2', 'b'), asst('a2')]);
  it('counts the messages after one', () => {
    expect(laterCount(c, 'u1')).toBe(3);
    expect(laterCount(c, 'a1')).toBe(2);
    expect(laterCount(c, 'a2')).toBe(0);
    expect(laterCount(c, 'nope')).toBe(0);
  });
  it('a regenerate asks only when something goes', () => {
    expect(regenerateAsk(0)).toBeNull();
    expect(regenerateAsk(2)).toBe('重新生成会删掉这条回答后面的 2 条消息。继续吗？');
  });
  it('an edit does not count its own answer', () => {
    expect(ownAnswer(c, 'u1')).toBe(1);
    expect(ownAnswer(conv([user('u1', 'a')]), 'u1')).toBe(0);
    expect(ownAnswer(c, 'nope')).toBe(0);
    expect(editAsk(c, 'u1')).toBe('编辑后会删掉这条后面的 3 条消息，重新回答。继续吗？');
    expect(editAsk(c, 'u2')).toBeNull();
    expect(editAsk(conv([user('u1', 'a'), asst('a1')]), 'u1')).toBeNull();
    expect(editAsk(conv([user('u1', 'a'), user('u2', 'b')]), 'u1')).toBe('编辑后会删掉这条后面的 1 条消息，重新回答。继续吗？');
  });
});

describe('the versions of an answer', () => {
  it('no switcher with one version', () => {
    expect(variantsView(asst('a', 1))).toBeNull();
  });
  it('the label counts from 1 and the arrows stop at the ends', () => {
    expect(variantsView(asst('a', 3, 0))).toEqual({ label: '1 / 3', prev: false, next: true });
    expect(variantsView(asst('a', 3, 1))).toEqual({ label: '2 / 3', prev: true, next: true });
    expect(variantsView(asst('a', 3, 2))).toEqual({ label: '3 / 3', prev: true, next: false });
  });
  it('a version can be switched to when it is there and not the one shown', () => {
    const m = asst('a', 3, 1);
    expect(canSwitchTo(m, 0)).toBe(true);
    expect(canSwitchTo(m, 2)).toBe(true);
    expect(canSwitchTo(m, 1)).toBe(false);
    expect(canSwitchTo(m, -1)).toBe(false);
    expect(canSwitchTo(m, 3)).toBe(false);
    expect(canSwitchTo(null, 0)).toBe(false);
  });
  it('the footer copies the content without the thinking', () => {
    const m = asst('a', 2, 0);
    expect(footerView(m, variant({ content: '<think>想</think>\n\n答案' })).copy).toBe('答案');
    expect(footerView(m, variant({ content: '' })).copy).toBe('');
    expect(footerView(m, variant({ content: 'x' })).switcher?.label).toBe('1 / 2');
  });
  it('the answer of the panel replaces the message, else the index is set', () => {
    const c = conv([user('u1', 'a'), asst('a1', 3, 2)]);
    const fresh = asst('a1', 3, 0);
    expect(applySwitch(c, 'a1', 0, fresh)).toBe(1);
    expect(c.messages[1]).toBe(fresh);
    expect(applySwitch(c, 'a1', 1, { ok: true })).toBe(1);
    expect((c.messages[1] as AssistantMessage).active).toBe(1);
    expect(applySwitch(c, 'a1', 2, asst('other', 3, 0))).toBe(1);
    expect((c.messages[1] as AssistantMessage).active).toBe(2);
    expect(applySwitch(c, 'gone', 0, fresh)).toBe(-1);
  });
});

describe('removing a user message', () => {
  it('takes its answer with it', () => {
    const c = conv([user('u1', 'a'), asst('a1'), user('u2', 'b'), asst('a2')]);
    removeUserAt(c, 'u2');
    expect(c.messages.map((m) => m.id)).toEqual(['u1', 'a1']);
  });
  it('a message without an answer goes alone, an unknown one changes nothing', () => {
    const c = conv([user('u1', 'a'), user('u2', 'b')]);
    removeUserAt(c, 'u1');
    expect(c.messages.map((m) => m.id)).toEqual(['u2']);
    removeUserAt(c, 'nope');
    expect(c.messages).toHaveLength(1);
  });
});

describe('the edit', () => {
  it('starts from the text and a copy of the pictures', () => {
    const m = user('u1', '你好', [img('a.png')]);
    const e = editOf(m);
    expect(e).toEqual({ mid: 'u1', text: '你好', keep: [img('a.png')], busy: false });
    e.keep.pop();
    expect(m.images).toHaveLength(1);
  });
  it('is empty without text (blanks do not count) and without pictures', () => {
    expect(editEmpty({ text: '  \n', keep: [] })).toBe(true);
    expect(editEmpty({ text: '', keep: [img('a')] })).toBe(false);
    expect(editEmpty({ text: ' x ', keep: [] })).toBe(false);
  });
  it('sends the text as typed and the pictures by file', () => {
    const c = conv([user('u1', 'a')]);
    expect(editBody({ conv: c, edit: { mid: 'u1', text: ' 改过 ', keep: [img('a.png'), img('b.png')] }, options: { x: 1 }, thinking: 'low' })).toEqual({
      conversation: 'c1', message: 'u1', text: ' 改过 ', images: [{ file: 'a.png' }, { file: 'b.png' }], options: { x: 1 }, thinking: 'low',
    });
  });
  it('a regenerate sends the conversation, the message, the options and the thinking', () => {
    expect(regenerateBody({ conv: conv([]), mid: 'a1', options: {}, thinking: true })).toEqual({ conversation: 'c1', message: 'a1', options: {}, thinking: true });
  });
  it('the box grows to its content, at most 40 % of the window', () => {
    expect(editBoxHeight(56, 900)).toBe(58);
    expect(editBoxHeight(1000, 900)).toBe(360);
  });
});
