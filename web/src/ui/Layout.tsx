import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * Cards side by side (the old `.grid.two`): as many columns of at least 360 px as fit, one column on a phone,
 * 28 px between. The second card gets the square and the honey triangle (`.cg-grid` in app.css).
 */
export function Grid({ className, ...rest }: ComponentProps<'div'>) {
  return (
    <div
      data-part="grid"
      className={cx('cg-grid grid gap-7 grid-cols-[repeat(auto-fit,minmax(360px,1fr))] max-[640px]:grid-cols-1', className)}
      {...rest}
    />
  );
}

/** A numbered list of steps (the old `ol.steps`): the numbers are coral and heavy. */
export function Steps({ items }: { items: readonly string[] }) {
  return (
    <ol data-part="steps" className="steps list-decimal m-0 mb-[18px] pl-[22px]">
      {items.map((t) => (
        <li key={t} className="mb-1 marker:text-coral marker:font-black">{t}</li>
      ))}
    </ol>
  );
}
