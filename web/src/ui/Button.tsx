import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

export interface ButtonProps extends ComponentProps<'button'> {
  /** The coral button (the main action), the grape one (a destructive one), or the plain white one. */
  variant?: 'default' | 'primary' | 'danger';
  /** Paper ground, as the quieter of two buttons (`ghost` in the old style.css). */
  ghost?: boolean;
  /** The small button of the card heads and rows. */
  small?: boolean;
  /** Smaller still (with `small`): the ↑ ↓ ✕ of a table row, a 3 px shadow at rest. */
  tiny?: boolean;
  /** The small button of a row in a card (with `small`): 10 px by 4 px, a 3 px shadow at rest (the old `.pm-inst-buttons button`). */
  compact?: boolean;
}

// Hover turns a button honey, press moves it onto its shadow; a disabled one is striped and flat.
// The hover rules apply to `enabled` buttons only, and are written after the variants' colours so that
// they win, as `button:hover:not(:disabled)` did in style.css.
const base = [
  'font-bold leading-[1.2] tracking-[.06em] text-ink bg-card',
  'border-4 border-ink rounded-none cursor-pointer',
  'transition-[background-color,color,box-shadow,translate,rotate] duration-150',
  'enabled:active:shadow-none',
  'disabled:cursor-not-allowed disabled:text-faint',
  'disabled:[background:repeating-linear-gradient(45deg,var(--stripe-a)_0_6px,var(--stripe-b)_6px_12px)]',
];

export function Button({ variant = 'default', ghost, small, tiny, compact, className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        ...base,
        small ? (tiny ? 'px-[9px] py-[3px] text-[12px] shadow-[3px_3px_0_var(--shadow-ink)]'
          : compact ? 'px-2.5 py-1 text-[12px] not-hover:shadow-[3px_3px_0_var(--shadow-ink)]' : 'px-3 py-[5px] text-[12px] shadow-hard-sm') : 'px-5 py-2.5 text-[14px] shadow-hard',
        small ? 'enabled:hover:shadow-hard enabled:active:translate-x-1 enabled:active:translate-y-1'
          : 'enabled:hover:shadow-hard-lg enabled:active:translate-x-1.5 enabled:active:translate-y-1.5',
        variant === 'primary' && 'bg-coral text-on-strong',
        variant === 'danger' && 'bg-grape text-on-strong',
        ghost && (tiny ? 'bg-paper' : 'bg-paper shadow-hard-sm'),
        // a disabled tiny button keeps its shadow (the old `.cand-table .ops button` rule came after the disabled one)
        tiny ? 'disabled:shadow-[3px_3px_0_var(--shadow-ink)]' : 'disabled:shadow-none',
        variant === 'danger'
          ? 'enabled:hover:bg-coral enabled:hover:text-on-strong'
          : 'enabled:hover:bg-honey enabled:hover:text-on-accent',
        className,
      )}
      {...rest}
    />
  );
}
