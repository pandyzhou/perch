import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * A line of controls (the old `.row`): they sit on one line, wrap on a narrow screen, with 12 px above. An
 * input directly inside takes the rest of the line. `end` puts them at the right (the buttons of a dialog).
 * `bottom` lines them up at their lower edge (a field with a button beside it) and `flush` takes the 12 px
 * above away. A checkbox with its words (`InlineLabel`) has no space below inside a row.
 */
export function Row({ end, bottom, flush, className, ...rest }: ComponentProps<'div'> & { end?: boolean; bottom?: boolean; flush?: boolean }) {
  return (
    <div
      data-part="row"
      className={cx(
        'flex gap-3.5 flex-wrap [&>input]:w-auto [&>input]:flex-1 [&>input]:min-w-[160px] [&_label]:mb-0',
        bottom ? 'items-end' : 'items-center',
        flush ? 'mt-0' : 'mt-3',
        end && 'justify-end',
        className,
      )}
      {...rest}
    />
  );
}
