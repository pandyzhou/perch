import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * A link that looks like a small button (the old `.btn-link`: downloads, exports, a document). Hover turns it honey, a
 * press moves it onto its shadow. Without an underline, and its words stay whole.
 */
export function LinkButton({ className, ...rest }: ComponentProps<'a'>) {
  return (
    <a
      data-part="link-button"
      className={cx(
        'btn-link inline-block px-3 py-[5px] text-[12px] font-bold leading-[1.2] tracking-[.06em] text-ink no-underline [word-break:keep-all] bg-card',
        'border-4 border-ink shadow-hard-sm transition-[background-color,color,box-shadow,translate] duration-150',
        'hover:bg-honey hover:text-on-accent hover:shadow-hard active:translate-x-1 active:translate-y-1 active:shadow-none',
        className,
      )}
      {...rest}
    />
  );
}
