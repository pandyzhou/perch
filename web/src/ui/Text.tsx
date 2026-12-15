import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * A small heading inside a card (the old `h3.sub`): 14 px, heavy, 18 px above and 6 px below. Do not give it
 * another margin class: the two would fight.
 */
export function Sub({ className, ...rest }: ComponentProps<'h3'>) {
  return <h3 data-part="sub" className={cx('sub mt-[18px] mb-1.5 text-[14px] font-black', className)} {...rest} />;
}

/** The words of a dialog between its title and its buttons (the old `.modal-msg`). */
export function ModalMessage({ className, ...rest }: ComponentProps<'p'>) {
  return <p data-part="modal-msg" className={cx('modal-msg m-0 mb-2 text-[15px] leading-[1.6]', className)} {...rest} />;
}

/**
 * A paragraph in the secondary colour (the old `p.muted`, with the browser's 1 em above and below, which the
 * reset takes away). `small` is 12 px. `bare` leaves out the margin, for a paragraph that gives its own
 * (`my-0`, `mt-2`...).
 */
export function Note({ small, bare, className, ...rest }: ComponentProps<'p'> & { small?: boolean; bare?: boolean }) {
  return <p className={cx('muted text-muted font-bold', small && 'text-[12px]', !bare && 'my-[1em]', className)} {...rest} />;
}
