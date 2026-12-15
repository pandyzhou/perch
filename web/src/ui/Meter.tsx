import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/**
 * A bar (the old `.meter`): 12 px high, a frame, a track that turns pale yellow or pale red at `warn` and `crit`
 * and a fill of the given `width` ("62%") that is the grape colour, honey at `warn`, coral at `crit`. `busy` is a
 * step without a figure: the fill is striped and moves. It takes no room of its own: give it a `flex` or a width.
 */
export function Meter({ width, level = '', busy, className, ...rest }: {
  width: string;
  level?: '' | 'warn' | 'crit';
  busy?: boolean;
} & ComponentProps<'div'>) {
  return (
    <div
      data-part="meter"
      data-level={level || undefined}
      data-busy={busy ? 'true' : undefined}
      className={cx(
        'meter h-3 border-2 border-ink overflow-hidden',
        level === 'warn' ? 'bg-(--meter-track-warn)' : level === 'crit' ? 'bg-(--meter-track-crit)' : 'bg-(--meter-track)',
        className,
      )}
      {...rest}
    >
      <div
        data-part="meter-fill"
        className={cx(
          'fill h-full transition-[width] duration-150',
          busy ? 'cg-busy' : level === 'warn' ? 'bg-honey' : level === 'crit' ? 'bg-coral' : 'bg-(--meter-fill)',
        )}
        style={{ width }}
      />
    </div>
  );
}
