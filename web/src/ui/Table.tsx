import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/** A table in the panel's frame: a 4 px stroke round it, collapsed borders. Its rows are the page's own. */
export function Table({ className, ...rest }: ComponentProps<'table'>) {
  return <table data-part="table" className={cx('w-full border-collapse border-4 border-ink', className)} {...rest} />;
}

/** A column head: small capitals, card-coloured words on the ink ground. */
export function Th({ className, ...rest }: ComponentProps<'th'>) {
  return <th className={cx('p-2.5 text-left text-[12px] tracking-[.06em] uppercase bg-ink text-card', className)} {...rest} />;
}
