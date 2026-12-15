import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../../lib/cx';
import { closeMenu, useChatMenu } from './menuState';
import { plain } from './styles';

/**
 * The menu that is open (a list row's ⋯, the header's ⋯), next to its button, over everything (static/chat.js: openMenu). It stays
 * under the button, or above it when there is no room below, and 8 px from the window's edges. A press outside, Escape, a resize
 * or a scroll closes it; so does taking an entry.
 */
export function ChatMenu({ owner }: { owner: string }) {
  const menu = useChatMenu((s) => s.menu);
  const box = useRef<HTMLDivElement>(null);
  const mine = menu && menu.owner === owner ? menu : null;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !mine) return;
    const r = mine.anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const hgt = el.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    if (top + hgt > window.innerHeight - 8) top = Math.max(8, r.top - hgt - 4);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [mine]);

  useEffect(() => {
    if (!mine) return undefined;
    const away = (e: Event): void => {
      const t = e.target as Node | null;
      if (t && !box.current?.contains(t) && !mine.anchor.contains(t)) closeMenu();
    };
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') closeMenu(); };
    const gone = (): void => closeMenu();
    document.addEventListener('mousedown', away, true);
    document.addEventListener('touchstart', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', gone);
    window.addEventListener('scroll', gone, true);
    return () => {
      document.removeEventListener('mousedown', away, true);
      document.removeEventListener('touchstart', away, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('scroll', gone, true);
    };
  }, [mine]);

  if (!mine) return null;
  return createPortal(
    <div ref={box} role="menu" data-part="menu" className="chat-menu fixed z-[150] min-w-[120px] flex flex-col bg-card border-3 border-ink shadow-hard-sm">
      {mine.items.map((it, i) => (
        <button
          key={`${it.act ?? ''}${i}`}
          type="button"
          role="menuitem"
          data-part="menu-item"
          data-act={it.act}
          onClick={(e) => { e.stopPropagation(); closeMenu(); it.run(); }}
          className={cx(
            'chat-mi', plain, 'text-[13px] leading-[1.2] text-left px-3.5 py-[9px] border-b-2 border-ink last:border-b-0',
            // the old page's `button.danger` gave this entry the grape ground by accident (its red text on it is what the page showed): kept
            it.danger && 'danger bg-grape! text-error-text! enabled:hover:bg-coral! enabled:hover:text-on-strong!',
          )}
        >
          {it.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
