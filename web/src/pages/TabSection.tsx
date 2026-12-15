import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import type { TabId } from '../router';

/**
 * The section of one tab. Every tab's section stays mounted and the inactive ones are hidden, as in
 * the old panel: what a page holds (a running job, a half-typed text) is kept when the tab changes.
 */
export function TabSection({ id, active, children }: { id: TabId; active: boolean; children: ReactNode }) {
  return (
    <section id={`tab-${id}`} data-part="tab" className={cx('tab', active ? 'animate-mem-in-tab' : 'hidden')}>
      {children}
    </section>
  );
}
