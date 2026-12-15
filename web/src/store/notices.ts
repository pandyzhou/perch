// The notice after a grab (static/app.js: noticeNewMachines, showGrabNotice): the store's side. A machine that turns up in
// the status while the page is open gets a notice that offers the deploy dialog; one that was held when the page opened gets none.
import { accountTag, allMachines } from '../lib/machines';
import { nextNotices } from '../lib/notices';
import { followHeldMachines } from './plugins';
import { usePanel } from './panel';

/** The keys of the machines the page has known; null until the first status is in. */
let seen: ReadonlySet<string> | null = null;

/** The status changed: the machines the panel's view must follow, and the notices for new ones. */
export function onHeldChange(): void {
  const s = usePanel.getState();
  // the machines are told by the accounts' statuses: nothing is known before both are in
  if (!s.statusLoaded || !s.accounts) return;
  followHeldMachines();
  const r = nextNotices(seen, s.grabNotices, allMachines(s.accounts, s.statuses), (id) => accountTag(s.accounts, id));
  seen = r.seen;
  if (r.notices.length !== s.grabNotices.length || r.notices.some((n, i) => n !== s.grabNotices[i])) usePanel.setState({ grabNotices: r.notices });
}

/** The × of a notice, or its button once the dialog opens. */
export function dismissNotice(key: string): void {
  usePanel.setState((s) => ({ grabNotices: s.grabNotices.filter((n) => n.key !== key) }));
}

/** The login form is showing: what the page knew of the machines is stale. */
export function forgetNotices(): void {
  seen = null;
  usePanel.setState({ grabNotices: [] });
}

// the status is what a grab changes: from the first answer on, and at every status event
usePanel.subscribe((s, prev) => {
  if (s.statuses !== prev.statuses || s.statusLoaded !== prev.statusLoaded || s.accounts !== prev.accounts) onHeldChange();
});
