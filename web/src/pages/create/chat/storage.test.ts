import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Plugin } from '../../../api/types';
import { DRAFT_MAX } from '../../../lib/chatview';
import { ensureChatController } from './controller';
import { chatStorage, ls, machineKeyOf, ss } from './storage';

vi.mock('../library/LibraryPicker', () => ({ openLibraryPicker: vi.fn() }));

/** A stand-in for the browser's storage (the tests run without a DOM). */
function fake(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  };
}

const g = globalThis as unknown as { localStorage: Storage | undefined; sessionStorage: Storage | undefined };
let savedLocal: Storage | undefined;
let savedSession: Storage | undefined;
beforeEach(() => {
  savedLocal = g.localStorage;
  savedSession = g.sessionStorage;
  g.localStorage = fake();
  g.sessionStorage = fake();
});
afterEach(() => {
  g.localStorage = savedLocal;
  g.sessionStorage = savedSession;
});

const index = (): string[] => JSON.parse(ls.get('cg-chat:drafts') || '[]') as string[];
const llama = chatStorage('llama-chat');
const basalt = chatStorage('basalt-chat');

describe('the keys are the old page\'s', () => {
  it('restores the open conversation and drafts from before there was a second chat plugin', () => {
    ss.set('cg-chat:open', 'c_1');
    ls.set('cg-chat:draft:c_1', 'existing');
    ls.set('cg-chat:draft:new', 'new');
    expect(llama.selected()).toBe('c_1');
    expect(llama.loadDraft('c_1')).toBe('existing');
    expect(llama.loadDraft('')).toBe('new');
    expect(basalt.selected()).toBe('');
    expect(basalt.loadDraft('c_1')).toBe('');
    expect(basalt.loadDraft('')).toBe('');
  });
  it('the machine picked, per plugin', () => {
    expect(machineKeyOf('llama-chat')).toBe('cg-page:llama-chat:machine');
  });
});

describe('the storage', () => {
  it('reads what was written, null for what was not, and forgets what was removed', () => {
    expect(ls.get('a')).toBeNull();
    ls.set('a', '1');
    ss.set('b', '2');
    expect(ls.get('a')).toBe('1');
    expect(ss.get('b')).toBe('2');
    expect(ls.get('b')).toBeNull();
    ls.del('a');
    expect(ls.get('a')).toBeNull();
  });
  it('without storage (a private window) nothing breaks', () => {
    g.localStorage = undefined;
    expect(() => ls.set('a', '1')).not.toThrow();
    expect(ls.get('a')).toBeNull();
    expect(() => ls.del('a')).not.toThrow();
  });
});

describe('drafts', () => {
  it('a draft is kept under its key and listed once, the newest last', () => {
    llama.saveDraft('c_1', 'one');
    llama.saveDraft('c_2', 'two');
    llama.saveDraft('c_1', 'one again');
    expect(ls.get('cg-chat:draft:c_1')).toBe('one again');
    expect(index()).toEqual(['cg-chat:draft:c_2', 'cg-chat:draft:c_1']);
  });
  it('an empty text removes the draft and its entry; nothing to remove does nothing', () => {
    llama.saveDraft('c_1', 'one');
    llama.saveDraft('c_1', '');
    expect(ls.get('cg-chat:draft:c_1')).toBeNull();
    expect(index()).toEqual([]);
    llama.saveDraft('c_9', '');
    expect(ls.get('cg-chat:drafts')).toBe('[]');
  });
  it('clearDraft removes it whatever it holds', () => {
    llama.saveDraft('', 'new one');
    llama.clearDraft('');
    expect(ls.get('cg-chat:draft:new')).toBeNull();
    expect(index()).toEqual([]);
  });
  it('only DRAFT_MAX are kept: the oldest go with their text', () => {
    for (let i = 0; i < DRAFT_MAX + 3; i += 1) llama.saveDraft(`c_${i}`, `t${i}`);
    expect(index()).toHaveLength(DRAFT_MAX);
    expect(ls.get('cg-chat:draft:c_0')).toBeNull();
    expect(ls.get('cg-chat:draft:c_2')).toBeNull();
    expect(ls.get('cg-chat:draft:c_3')).toBe('t3');
    expect(ls.get(`cg-chat:draft:c_${DRAFT_MAX + 2}`)).toBe(`t${DRAFT_MAX + 2}`);
  });
  it('a broken index is started again', () => {
    ls.set('cg-chat:drafts', '{not json');
    llama.saveDraft('c_1', 'one');
    expect(index()).toEqual(['cg-chat:draft:c_1']);
    ls.set('cg-chat:drafts', '"text"');
    llama.saveDraft('c_2', 'two');
    expect(index()).toEqual(['cg-chat:draft:c_2']);
  });
});

describe('chat plugins sharing history', () => {
  it('restores each selection per tab, then falls back to that plugin’s own last conversation', () => {
    llama.remember('c_1');
    basalt.remember('c_2');
    expect(ss.get('cg-chat:open')).toBe('c_1');
    expect(ls.get('cg-chat:last')).toBe('c_1');
    expect(basalt.selected()).toBe('c_2');
    basalt.remember('');
    expect(basalt.selected()).toBe('');
    expect(llama.selected()).toBe('c_1');
    g.sessionStorage?.clear();
    expect(chatStorage('basalt-chat').selected()).toBe('c_2');
    expect(chatStorage('llama-chat').selected()).toBe('c_1');
  });
  it('forgets a deleted conversation without changing a different selection or a second plugin', () => {
    basalt.remember('c_1');
    basalt.saveDraft('c_1', 'basalt');
    llama.remember('c_1');
    llama.saveDraft('c_1', 'llama');
    llama.saveDraft('', 'new');
    llama.forget('c_1');
    expect(ss.get('cg-chat:open')).toBe('');
    expect(ls.get('cg-chat:last')).toBeNull();
    expect(llama.loadDraft('c_1')).toBe('');
    expect(llama.loadDraft('')).toBe('new');
    expect(basalt.selected()).toBe('c_1');
    expect(basalt.loadDraft('c_1')).toBe('basalt');
    basalt.remember('c_2');
    basalt.forget('c_1');
    expect(basalt.selected()).toBe('c_2');
  });
  it.each(['', 'c_1'])('keeps separate drafts when both pages are on %j', (cid) => {
    llama.saveDraft(cid, 'llama');
    basalt.saveDraft(cid, 'basalt');
    expect(llama.loadDraft(cid)).toBe('llama');
    expect(chatStorage('basalt-chat').loadDraft(cid)).toBe('basalt');
    basalt.clearDraft(cid);
    expect(llama.loadDraft(cid)).toBe('llama');
    expect(basalt.loadDraft(cid)).toBe('');
    basalt.saveDraft(cid, 'again');
    llama.saveDraft(cid, '');
    expect(basalt.loadDraft(cid)).toBe('again');
    expect(index()).toEqual([]);
  });
  it('evicts old drafts only from the plugin that reached its limit', () => {
    llama.saveDraft('', 'still here');
    for (let i = 0; i <= DRAFT_MAX; i += 1) basalt.saveDraft(`c_${i}`, `t${i}`);
    expect(basalt.loadDraft('c_0')).toBe('');
    expect(basalt.loadDraft('c_1')).toBe('t1');
    expect(llama.loadDraft('')).toBe('still here');
    expect(index()).toEqual(['cg-chat:draft:new']);
  });
});

function controller(id: string, topK: number) {
  const plugin: Plugin = {
    id, name: id, version: '1', kind: 'chat', description: '', author: '', enabled: true, builtin: null, gpu: 'required',
    vram_gb: 0, variants: [], settings_schema: [], settings: {}, tokens: [], web_ui: null, api: null, problems: [],
    page: { runner: 'openai-chat', inputs: [{ id: 'top_k', type: 'number', min: 0, max: 200, default: topK }] },
  };
  const ctl = ensureChatController(plugin);
  vi.spyOn(ctl.runner, 'list').mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(ctl.runner, 'load').mockImplementation(async (cid) => ({
    v: 1, id: cid, title: cid, created: 0, updated: 0, plugin: 'llama-chat', system: '', params: {}, thinking: true, messages: [],
  }));
  return ctl;
}

it('switching chat pages flushes only edits and keeps the right parameters and drafts for shared history', async () => {
  llama.saveDraft('', 'not sent');
  llama.remember('c_1');
  const left = controller('llama-chat', 40);
  const right = controller('basalt-chat', 20);
  try {
    left.setShown(true);
    await vi.waitFor(() => expect(left.store.getState().convId).toBe('c_1'));
    expect(llama.loadDraft('')).toBe('not sent');
    left.setText('left');
    left.setShown(false);
    expect(llama.loadDraft('c_1')).toBe('left');
    right.setShown(true);
    await right.openConversation('c_1');
    expect(right.store.getState().text).toBe('');
    expect(right.values().top_k).toBe(20);
    expect(left.values().top_k).toBe(40);
    right.setText('right');
    right.saveNow();
    left.saveNow();
    expect(basalt.loadDraft('c_1')).toBe('right');
    left.setText('pending');
    left.chatChanged({ id: 'c_1', deleted: true });
    left.saveNow();
    expect(llama.loadDraft('c_1')).toBe('');
    expect(left.store.getState().text).toBe('not sent');
    expect(basalt.loadDraft('c_1')).toBe('right');
    expect(basalt.selected()).toBe('c_1');
  } finally {
    left.dispose();
    right.dispose();
  }
});
