import { describe, expect, it } from 'vitest';
import { CHAT_PAGE_RAW, IMAGE_PAGE_RAW } from './fixtures.test-util';
import { testInput } from './testInput';

describe('testInput (a plugin whose page is not open)', () => {
  const plugin = {
    id: 'img',
    page: IMAGE_PAGE_RAW,
    settings: { key: 'secret-value', url: 'http://x', extra_models: [{ filename: 'a', name: 'A' }] },
    settings_schema: [{ id: 'key', type: 'secret' }, { id: 'url', type: 'text' }],
  };
  it('the spec, the mode, the resolved defaults and the ctx without secrets', () => {
    const t = testInput('img', 'edit', plugin);
    expect(t.mode).toBe('edit');
    expect(t.machine).toBe(false);
    expect(t.spec.runner).toBe('comfyui');
    expect(t.values).toMatchObject({ prompt: '', steps: 20, count: 1, sampler: 'euler', seed: 0, loras: [], images: [] });
    expect(t.values.size).toEqual({ aspect: '1:1', mp: 1, width: 1024, height: 1024 });
    expect(t.ctx).toEqual({
      plugin: 'img', page: t.spec, machine: null, lists: { loras: [] }, settings: { url: 'http://x', extra_models: [{ filename: 'a', name: 'A' }] },
      job: { index: 0, count: 1, stamp: 'test', prefix: 'gen/new/edit_test' }, dry: false,
    });
    expect(t.ctx.settings).not.toBe(plugin.settings);
  });
  it('an unknown mode takes the first one', () => {
    expect(testInput('img', 'zz', plugin).mode).toBe('gen');
    expect(testInput('img', undefined, plugin).ctx.job.prefix).toBe('gen/new/gen_test');
  });
  it('a plugin that is not known, or has no page: the spec of nothing, a studio page without modes', () => {
    const t = testInput('nosuch', 'x', null);
    expect(t.mode).toBe('');
    expect(t.values).toEqual({});
    expect(t.ctx.lists).toEqual({});
    expect(t.ctx.settings).toEqual({});
    expect(t.ctx.job.prefix).toBe('gen/new/_test');
    expect(testInput('p', 'x', { id: 'p' }).spec.layout).toBe('studio');
  });
  it('the settings feed the inputs (a select that lists the settings\' models)', () => {
    const chat = { id: 'c', page: CHAT_PAGE_RAW, settings: { a: 1 } };
    const t = testInput('c', 'chat', chat);
    expect(t.mode).toBe('chat');
    expect(t.values).toMatchObject({ custom: false, temperature: 0.7, max_tokens: 0 });
    expect(t.ctx.settings).toEqual({ a: 1 });
  });
});
