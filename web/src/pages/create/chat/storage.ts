// Browser state belongs to a chat plugin, even when two plugins have the same conversation open.
// Share the old page's keys with llama-chat. Storage that cannot be reached (a private window) is ignored.
import { DRAFT_MAX } from '../../../lib/chatview';

function area(kind: 'local' | 'session'): Storage | null {
  try { return kind === 'session' ? sessionStorage : localStorage; } catch { return null; }
}

function make(kind: 'local' | 'session') {
  return {
    get(k: string): string | null {
      try { return area(kind)?.getItem(k) ?? null; } catch { return null; }
    },
    set(k: string, v: string): void {
      try { area(kind)?.setItem(k, v); } catch { /* for this visit only */ }
    },
    del(k: string): void {
      try { area(kind)?.removeItem(k); } catch { /* nothing to remove */ }
    },
  };
}

export const ls = make('local');
export const ss = make('session');

export const machineKeyOf = (plugin: string): string => `cg-page:${plugin}:machine`;

export function chatStorage(plugin: string) {
  const prefix = plugin === 'llama-chat' ? 'cg-chat' : `cg-chat:plugin:${plugin}`;
  const open = `${prefix}:open`;
  const last = `${prefix}:last`;
  const drafts = `${prefix}:drafts`;
  const draftPrefix = `${prefix}:draft:`;
  const draftKey = (cid: string): string => draftPrefix + (cid || 'new');

  // An explicit 新对话 in this tab wins over the last conversation opened in the browser.
  const selected = (): string => ss.get(open) ?? ls.get(last) ?? '';
  function remember(cid: string): void {
    ss.set(open, cid);
    if (cid) ls.set(last, cid);
  }

  // Bound each plugin's drafts independently. Never evict another plugin's text via a broken index.
  function touchDrafts(key: string, on: boolean): void {
    let idx: unknown;
    try { idx = JSON.parse(ls.get(drafts) || '[]'); } catch { idx = []; }
    const list: string[] = Array.isArray(idx) ? idx.filter((k: unknown) => typeof k === 'string' && k.startsWith(draftPrefix) && k !== key) : [];
    if (on) list.push(key);
    while (list.length > DRAFT_MAX) {
      const old = list.shift();
      if (old) ls.del(old);
    }
    ls.set(drafts, JSON.stringify(list));
  }

  const loadDraft = (cid: string): string => ls.get(draftKey(cid)) ?? '';
  function clearDraft(cid: string): void {
    const key = draftKey(cid);
    ls.del(key);
    touchDrafts(key, false);
  }
  function saveDraft(cid: string, text: string): void {
    const key = draftKey(cid);
    if (text) {
      ls.set(key, text);
      touchDrafts(key, true);
    } else if (ls.get(key) !== null) clearDraft(cid);
  }

  function forget(cid: string): void {
    if (selected() === cid) remember('');
    if (ls.get(last) === cid) ls.del(last);
    saveDraft(cid, '');
  }

  return { selected, remember, forget, loadDraft, saveDraft, clearDraft };
}
