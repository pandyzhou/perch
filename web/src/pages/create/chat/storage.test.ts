import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DRAFT_MAX } from '../../../lib/chatview';
import { clearDraftOf, draftKey, ls, machineKeyOf, saveDraftOf, ss, touchDrafts } from './storage';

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

describe('the keys are the old page\'s', () => {
  it('the draft of a conversation, and of the one that does not exist yet', () => {
    expect(draftKey('c_1')).toBe('cg-chat:draft:c_1');
    expect(draftKey('')).toBe('cg-chat:draft:new');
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
    saveDraftOf('c_1', 'one');
    saveDraftOf('c_2', 'two');
    saveDraftOf('c_1', 'one again');
    expect(ls.get('cg-chat:draft:c_1')).toBe('one again');
    expect(index()).toEqual(['cg-chat:draft:c_2', 'cg-chat:draft:c_1']);
  });
  it('an empty text removes the draft and its entry; nothing to remove does nothing', () => {
    saveDraftOf('c_1', 'one');
    saveDraftOf('c_1', '');
    expect(ls.get('cg-chat:draft:c_1')).toBeNull();
    expect(index()).toEqual([]);
    saveDraftOf('c_9', '');
    expect(ls.get('cg-chat:drafts')).toBe('[]');
  });
  it('clearDraftOf removes it whatever it holds', () => {
    saveDraftOf('', 'new one');
    clearDraftOf('');
    expect(ls.get('cg-chat:draft:new')).toBeNull();
    expect(index()).toEqual([]);
  });
  it('only DRAFT_MAX are kept: the oldest go with their text', () => {
    for (let i = 0; i < DRAFT_MAX + 3; i += 1) saveDraftOf(`c_${i}`, `t${i}`);
    expect(index()).toHaveLength(DRAFT_MAX);
    expect(ls.get('cg-chat:draft:c_0')).toBeNull();
    expect(ls.get('cg-chat:draft:c_2')).toBeNull();
    expect(ls.get('cg-chat:draft:c_3')).toBe('t3');
    expect(ls.get(`cg-chat:draft:c_${DRAFT_MAX + 2}`)).toBe(`t${DRAFT_MAX + 2}`);
  });
  it('a broken index is started again', () => {
    ls.set('cg-chat:drafts', '{not json');
    touchDrafts('cg-chat:draft:c_1', true);
    expect(index()).toEqual(['cg-chat:draft:c_1']);
    ls.set('cg-chat:drafts', '"text"');
    touchDrafts('cg-chat:draft:c_2', true);
    expect(index()).toEqual(['cg-chat:draft:c_2']);
  });
});
