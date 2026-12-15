import type { HTMLAttributes } from 'react';
import { cx } from '../lib/cx';

/** An account's phase: 抢机中 (blue, a pulsing dot), 已持有机器 (mint), anything else plain. */
export type BadgePhase = 'grabbing' | 'holding' | 'idle';

export function Badge({ phase = 'idle', className, ...rest }: { phase?: BadgePhase } & HTMLAttributes<HTMLSpanElement>) {
  const live = phase !== 'idle';
  return (
    <span
      data-part="badge"
      className={cx(
        'inline-flex items-center gap-2 px-3 py-1.5 text-[13px] tracking-[.04em] border-3 border-ink shadow-hard-sm rotate-2',
        phase === 'grabbing' ? 'bg-blue text-on-accent' : phase === 'holding' ? 'bg-mint text-on-accent' : 'bg-card',
        "before:content-[''] before:box-content before:w-2.5 before:h-2.5 before:rounded-full before:border-2",
        live ? 'before:border-on-accent' : 'before:border-ink',
        phase === 'grabbing' ? 'before:bg-coral before:animate-mem-pulse'
          : phase === 'holding' ? 'before:bg-on-strong' : 'before:bg-dot-off',
        className,
      )}
      {...rest}
    />
  );
}
