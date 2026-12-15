import { useEffect, useRef, useState } from 'react';
import { Button } from '../../../ui';
import { useBusy } from '../../../lib/busy';
import { cx } from '../../../lib/cx';
import type { ViewAction } from './types';

/** The old `.gen-btn-link`: a link that looks like a small honey button. */
const LINK =
  'gen-btn-link inline-block px-3 py-[5px] text-[12px] font-bold tracking-[.06em] leading-[1.2] text-on-accent no-underline bg-honey '
  + 'border-4 border-ink shadow-hard-sm transition-[background-color,color,box-shadow,translate] duration-150 '
  + 'hover:bg-honey hover:text-on-accent hover:shadow-hard active:translate-x-1 active:translate-y-1 active:shadow-none';

/**
 * One button or link of a view's panel (the old ctx.button / ctx.link made as DOM nodes). A button is off while its work runs and a
 * failure is an error toast; nothing is drawn once `alive` said the action does not apply. `role` is for the items of a menu.
 */
export function ViewActionButton({ action, className, role }: { action: ViewAction; className?: string | undefined; role?: string | undefined }) {
  const { busy, run } = useBusy();
  const [gone, setGone] = useState(false);
  const self = useRef<HTMLButtonElement>(null);
  // a button that has the focus when it is pressed has it back when its work is done (it is off meanwhile, which takes the focus away),
  // unless the focus went somewhere else
  const hadFocus = useRef(false);
  useEffect(() => {
    if (busy || !hadFocus.current) return;
    hadFocus.current = false;
    if (self.current && (document.activeElement === document.body || document.activeElement === null)) self.current.focus({ preventScroll: true });
  }, [busy]);
  useEffect(() => {
    let live = true;
    void action.alive?.then((ok) => { if (live && !ok) setGone(true); });
    return () => { live = false; };
  }, [action.alive]);
  if (gone) return null;
  if (action.kind === 'link') {
    return (
      <a className={cx(LINK, className)} href={action.href} download={action.download ?? ''} data-act={action.act} title={action.title} role={role}>
        {action.label}
      </a>
    );
  }
  const words = (action.cls ?? '').split(/\s+/).filter(Boolean);
  const variant = words.includes('primary') ? 'primary' : words.includes('danger') ? 'danger' : 'default';
  return (
    <Button
      small={words.includes('small')}
      ghost={words.includes('ghost')}
      variant={variant}
      ref={self}
      className={cx(...words, className)}
      data-act={action.act}
      title={action.title}
      role={role}
      disabled={busy}
      onClick={(e) => { hadFocus.current = document.activeElement === e.currentTarget; void run(async () => action.run?.()); }}
    >
      {action.label}
    </Button>
  );
}
