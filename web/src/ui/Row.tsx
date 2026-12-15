import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * A line of controls (the old `.row`): they sit on one line, wrap on a narrow screen, with 12 px above. An
 * input directly inside takes the rest of the line. `end` puts them at the right (the buttons of a dialog).
 * A checkbox with its words (`InlineLabel`) has no space below inside a row.
 */
export function Row({ end, className, ...rest }: ComponentProps<'div'> & { end?: boolean }) {
  return (
    <div
      data-part="row"
      className={cx(
        'flex items-center gap-3.5 flex-wrap mt-3 [&>input]:w-auto [&>input]:flex-1 [&>input]:min-w-[160px] [&_label]:mb-0',
        end && 'justify-end',
        className,
      )}
      {...rest}
    />
  );
}
