import { useEffect, useLayoutEffect, useRef } from 'react';
import { menuPlace } from '../../../lib/lightbox';
import { ViewActionButton } from './ViewActionButton';
import type { ViewAction } from './types';

/** The 拿去… of the pages, in a list over their button: it closes on a press elsewhere (`away`), Escape and a resize are the view's. */
export function ActionMenu({ anchor, acts, away }: { anchor: HTMLElement; acts: ViewAction[]; away: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  // placed before it is seen: over its button, or below it, and inside the window
  useLayoutEffect(() => {
    const l = list.current;
    if (!l) return;
    const p = menuPlace(anchor.getBoundingClientRect(), l.offsetWidth, l.offsetHeight, window.innerWidth, window.innerHeight);
    l.style.left = `${p.left}px`;
    l.style.top = `${p.top}px`;
    l.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [anchor]);
  useEffect(() => {
    const onAway = (e: Event): void => {
      const t = e.target;
      if (t instanceof Node && !list.current?.contains(t) && !anchor.contains(t)) away();
    };
    document.addEventListener('mousedown', onAway, true);
    document.addEventListener('touchstart', onAway, true);
    return () => {
      document.removeEventListener('mousedown', onAway, true);
      document.removeEventListener('touchstart', onAway, true);
    };
  }, [anchor, away]);
  return (
    <div ref={list} data-part="lb-menu" className="gen-lb-menu" role="menu" aria-label="拿去别处用">
      {acts.map((a, i) => <ViewActionButton key={i} action={a} role="menuitem" />)}
    </div>
  );
}
