import { cx } from '../lib/cx';

/** One machine of the picker. */
export interface MachineChoice {
  /** What names it ("account/session"): the key of the button. */
  key: string;
  /** The model ("GPU T4"), shown first when there is one. */
  label?: string;
  /** The session name: the small print after the model, or the main text when there is no model. */
  name: string;
  /** A short tag after the name: the account's name, or 外部. */
  tag?: string;
  /** The one the page is about now. */
  active: boolean;
  /** The dot before the name: on is mint, off coral, idle grey. */
  dot?: 'on' | 'off' | 'idle';
  /** The hover text. */
  title?: string;
}

/**
 * The row of machine buttons (the old `.mon-machines`): a dot, the model, the session name in small print and a
 * tag. The 终端 tab uses it for the machine to run code on, the 状态 page's 机器监控 for the machine to look at.
 * `hidden` keeps the row in the page without showing it (the old one was hidden, not removed, below two machines).
 * The dot colours go to `data-dot`, the buttons carry `aria-pressed` and an `aria-label` that spaces the parts.
 */
export function MachinePicker({ items, onPick, hidden, id, label, className }: {
  items: readonly MachineChoice[];
  onPick: (key: string) => void;
  hidden?: boolean;
  id?: string;
  /** Makes the row a group with this name (the 状态 page's 监控的机器); without it the row is a plain box. */
  label?: string;
  className?: string;
}) {
  return (
    <div id={id} data-part="machines" role={label ? 'group' : undefined} aria-label={label} hidden={hidden} className={cx('flex flex-wrap gap-2.5 mt-0.5 mb-4', className)}>
      {items.map((m) => (
        <button
          key={m.key}
          type="button"
          data-part="machine"
          data-key={m.key}
          aria-pressed={m.active}
          aria-label={[m.label, m.name, m.tag].filter(Boolean).join(' ')}
          title={m.title ?? ''}
          onClick={() => { onPick(m.key); }}
          className={cx(
            // the first half is the 3 px stroke and the hard shadow of a button, the second the hover and the press as the
            // buttons have them; the session name's grey (--muted) turns dark where the ground turns honey
            'group/m inline-flex items-center gap-2 px-3 py-[5px] border-3 border-ink rounded-none cursor-pointer',
            'text-[13px] font-bold leading-[1.2] tracking-[0] transition-[background-color,color,box-shadow,translate] duration-150',
            'enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-hard-lg enabled:hover:[--muted:var(--on-accent-muted)]',
            'enabled:active:translate-x-1.5 enabled:active:translate-y-1.5 enabled:active:shadow-none',
            m.active
              ? 'bg-honey text-on-accent shadow-[4px_4px_0_var(--coral)] [--muted:var(--on-accent-muted)]'
              : 'bg-card text-ink shadow-[3px_3px_0_var(--shadow-ink)]',
          )}
        >
          <span
            data-part="machine-dot"
            data-dot={m.dot ?? 'idle'}
            className={cx(
              'w-2.5 h-2.5 rounded-full border-2 group-hover/m:border-on-accent',
              m.active ? 'border-on-accent' : 'border-ink',
              m.dot === 'on' ? 'bg-mint' : m.dot === 'off' ? 'bg-coral' : 'bg-dot-idle',
            )}
          />
          {m.label && <span>{m.label}</span>}
          <span data-part="machine-sid" className={cx(m.label && 'font-mono text-[11px] font-semibold text-[color:var(--muted)]')}>{m.name}</span>
          {m.tag && (
            <span data-part="machine-tag" className="px-[5px] text-[11px] leading-[15px] border-2 border-ink bg-card text-ink">{m.tag}</span>
          )}
        </button>
      ))}
    </div>
  );
}
