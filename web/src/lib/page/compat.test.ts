import { describe, expect, it } from 'vitest';
import type { ChatRunnerPage } from '../chat';
import { defaultIn, loadForm, modeInputs, normalizePage, resolve } from './index';
import { CHAT_PAGE_RAW } from './fixtures.test-util';

// What the chat runner asks of its page (ChatRunnerPage in ../chat/types.ts): this module's functions are handed over
// as they are, so a change of their signatures that the runner cannot take is a type error here.
describe('the chat runner page', () => {
  it('takes modeInputs and resolve of this module, and defaultOf made from defaultIn', () => {
    const spec = normalizePage(CHAT_PAGE_RAW);
    const page: ChatRunnerPage = {
      plugin: 'llama-chat',
      spec,
      modeInputs,
      resolve,
      machine: () => null,
      list: () => null,
      setting: () => undefined,
      defaultOf: (id) => defaultIn(spec, 'chat', id),
      onUnauthorized: () => undefined,
    };
    expect(page.modeInputs?.(spec, 'chat').map((i) => i.id)).toEqual(['custom', 'temperature', 'top_p', 'top_k', 'min_p', 'repeat_penalty', 'presence_penalty', 'max_tokens']);
    expect(page.defaultOf?.('top_k')).toBe(40);
    const form = loadForm(spec, 'chat', { custom: true, top_k: '7' }, page);
    expect(form.top_k).toBe(7);
    const inputs = page.modeInputs?.(spec, 'chat') ?? [];
    expect(page.resolve?.(inputs[3] ?? {}, 150.4, page)).toBe(150);
  });
});
