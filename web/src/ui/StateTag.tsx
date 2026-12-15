import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * A small state word in a frame (the old `.mon-state`): 使用中 (`ok`, mint), 部署中 (`running`, blue), 已吊销 (`err`, coral), else plain.
 * Other props (a `data-part` of the page's own, a `title`) go to the span.
 */
export function StateTag({ kind, className, children, ...rest }: { kind?: 'ok' | 'running' | 'err' | undefined } & ComponentProps<'span'>) {
  return (
    <span
      data-part="mon-state"
      className={cx(
        'mon-state px-[9px] py-[3px] text-[12px] border-2 border-ink',
        kind === 'ok' ? 'ok bg-mint text-on-accent'
          : kind === 'running' ? 'running bg-blue text-on-accent'
            : kind === 'err' ? 'err bg-coral text-on-strong' : 'bg-card',
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}
