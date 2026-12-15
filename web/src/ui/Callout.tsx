import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * A strip of honey (coral for `error`) with a frame and a hard shadow (the old `.gen-note`): words on the left, what to do
 * about them on the right, wrapping on a narrow screen. It has no margin: give it the one it needs.
 */
export function Callout({ error, className, ...rest }: { error?: boolean } & ComponentProps<'div'>) {
  return (
    <div
      data-part="callout"
      className={cx(
        'gen-note flex items-center justify-between gap-3.5 flex-wrap px-3.5 py-2.5 border-3 border-ink shadow-hard-sm',
        error ? 'error bg-coral text-on-strong' : 'bg-honey text-on-accent',
        className,
      )}
      {...rest}
    />
  );
}
