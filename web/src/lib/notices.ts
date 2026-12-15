// The notice after a grab (static/app.js: noticeNewMachines, showGrabNotice): a machine that turns up in the
// status while the page is open offers the deploy dialog. Nothing is deployed by itself.
import type { Held } from './machines';
import { machineKey } from './machines';

/** One notice: which machine, and the words it was made with (the account's tag as it was then). */
export interface GrabNotice {
  key: string;
  account: string;
  session: string;
  label: string;
  tag: string;
}

/**
 * What a status brings. `seen` is the keys of the machines the page has known (null until the first status is in: what
 * was held when the page opened is no news). A machine not seen yet gets a notice (once: it is seen from then on, whatever
 * happens to its notice); the notice of a machine that is no longer held goes. `tagOf` is the account's name next to a machine.
 */
export function nextNotices(
  seen: ReadonlySet<string> | null,
  notices: readonly GrabNotice[],
  held: readonly Held[],
  tagOf: (account: string) => string,
): { seen: Set<string>; notices: GrabNotice[] } {
  const keys = new Set(held.map((m) => machineKey(m.account, m.name)));
  if (!seen) return { seen: new Set(keys), notices: [...notices] };
  const known = new Set(seen);
  const made: GrabNotice[] = [];
  held.forEach((m) => {
    const key = machineKey(m.account, m.name);
    if (known.has(key)) return;
    known.add(key);
    made.push({ key, account: m.account, session: m.name, label: m.label, tag: tagOf(m.account) });
  });
  return { seen: known, notices: [...notices.filter((n) => keys.has(n.key)), ...made] };
}

/** The words of a notice: 「抢到 GPU T4」「（grab-1 · 账号名）」「：部署插件？」. */
export const noticeSession = (n: Pick<GrabNotice, 'session' | 'tag'>): string => `（${n.session}${n.tag ? ` · ${n.tag}` : ''}）`;
