// What the chat page keeps in the browser (static/chat.js: `store`): the same keys as the old page, so that both front ends
// share one set (cg-chat:open in sessionStorage, cg-chat:last, cg-chat:draft:<id>, cg-chat:drafts in localStorage, and the
// machine picked per plugin, cg-page:<plugin>:machine). Storage that cannot be reached (a private window) is ignored.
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

/** The key of the open conversation of this browser tab, and the one of the last conversation opened in this browser. */
export const OPEN_KEY = 'cg-chat:open';
export const LAST_KEY = 'cg-chat:last';
export const machineKeyOf = (plugin: string): string => `cg-page:${plugin}:machine`;
export const draftKey = (cid: string): string => `cg-chat:draft:${cid || 'new'}`;

/** The list of the keys of the drafts kept (the oldest are dropped past DRAFT_MAX), so the browser does not fill up. */
export function touchDrafts(key: string, on: boolean): void {
  let idx: unknown;
  try { idx = JSON.parse(ls.get('cg-chat:drafts') || '[]'); } catch { idx = []; }
  let list: string[] = Array.isArray(idx) ? (idx as string[]) : [];
  list = list.filter((k) => k !== key);
  if (on) list.push(key);
  while (list.length > DRAFT_MAX) {
    const old = list.shift();
    if (old) ls.del(old);
  }
  ls.set('cg-chat:drafts', JSON.stringify(list));
}

/** Keep (or, empty, remove) the draft of a conversation ('' is the one that does not exist yet). */
export function saveDraftOf(cid: string, text: string): void {
  const key = draftKey(cid);
  if (text) {
    ls.set(key, text);
    touchDrafts(key, true);
  } else if (ls.get(key) !== null) {
    ls.del(key);
    touchDrafts(key, false);
  }
}

export function clearDraftOf(cid: string): void {
  const key = draftKey(cid);
  ls.del(key);
  touchDrafts(key, false);
}
