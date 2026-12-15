import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/cx';
import { Card, CardTitle } from './Card';

const FOCUSABLE = 'input, select, textarea, button, a[href], [tabindex="0"]';

/**
 * A dialog over the page: a veil with diagonal hatching, a tilted card. Escape and a click on the veil
 * ask `onClose`; Tab stays inside; the focus goes back to what had it. `children` is the body, a form
 * when it has a submit button.
 */
export function Modal({ title, header, onClose, children, wide, xwide, upright, scroll, initialFocus, className, label }: {
  title: ReactNode;
  /** Instead of the title: a head of the dialog's own (the log dialog puts its 关闭 button beside the title). */
  header?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** 780 px wide instead of 440 (the old `.modal-wide`). */
  wide?: boolean;
  /** 960 px (the old `.lg-modal`). */
  xwide?: boolean;
  /** Not tilted (the old dialogs of `transform: none`). */
  upright?: boolean;
  /** Taller than the window: it scrolls inside (the old `.modal-scroll`, which is upright too). */
  scroll?: boolean;
  /** What takes the focus first: the first field, else the submit button. */
  initialFocus?: (box: HTMLElement) => HTMLElement | null | undefined;
  className?: string;
  /** The dialog's accessible name, when its title is not the whole of it (the file editor). */
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const focusFirst = useRef(initialFocus);
  focusFirst.current = initialFocus;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const node = box.current;
    const first = node && focusFirst.current ? focusFirst.current(node) : undefined;
    (first ?? node?.querySelector<HTMLElement>('input, textarea, select') ?? node?.querySelector<HTMLElement>('button[type=submit]'))?.focus();
    // a dialog opened over this one (a confirmation) handles the keys while it is open
    const onTop = (): boolean => Array.from(document.querySelectorAll('[data-part="modal-backdrop"]')).pop() === backdrop.current;
    const onKey = (e: KeyboardEvent): void => {
      if (!onTop()) return;
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      // a text box that takes the Tab key for itself (the file editor) says so with data-keep-tab
      if (e.key !== 'Tab' || !node || (e.target instanceof HTMLElement && e.target.dataset['keepTab'] !== undefined)) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((x) => !(x as HTMLButtonElement).disabled && x.tabIndex >= 0 && x.offsetParent !== null);
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      const next = i < 0 ? (e.shiftKey ? items.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next]?.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      ref={backdrop}
      data-part="modal-backdrop"
      className="modal-backdrop fixed inset-0 z-[200] flex items-center justify-center p-6 bg-veil animate-mem-in [background-image:repeating-linear-gradient(45deg,var(--hatch)_0_2px,transparent_2px_12px)]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) close.current(); }}
    >
      <Card
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cx(
          'cg-modal modal w-full mb-0! shadow-hard-lg',
          upright || scroll || xwide ? '' : '-rotate-1',
          xwide ? 'max-w-[960px]' : wide ? 'max-w-[780px]' : 'max-w-[440px]',
          scroll && 'max-h-[calc(100vh-48px)] supports-[height:100dvh]:max-h-[calc(100dvh-48px)] overflow-y-auto',
          className,
        )}
      >
        {header ?? <CardTitle>{title}</CardTitle>}
        {children}
      </Card>
    </div>,
    document.body,
  );
}
