import { useStore } from 'zustand';
import { cx } from '../../../lib/cx';
import type { GenController } from './controller';

/** The colour of the mode that is on (static/style.css: .gen-modes button.active.c-*). */
const ON: Readonly<Record<string, string>> = {
  coral: 'bg-coral text-on-strong',
  honey: 'bg-honey text-on-accent',
  blue: 'bg-blue text-on-accent',
  pink: 'bg-pink text-on-accent',
  mint: 'bg-mint text-on-accent',
  grape: 'bg-grape text-on-strong',
};

/**
 * The ways to generate (static/components.js: PageParts.modes): a button per mode of the spec, the one on tilted and in the mode's colour.
 * Hidden with one mode: it needs no tabs.
 */
export function Modes({ ctl }: { ctl: GenController }) {
  const spec = useStore(ctl.store, (s) => s.spec);
  const mode = useStore(ctl.store, (s) => s.mode);
  return (
    <div
      role="tablist"
      aria-label="生成方式"
      data-part="modes"
      hidden={spec.modes.length < 2}
      className="gen-modes flex flex-wrap gap-3.5 mt-0.5 mb-[22px]"
    >
      {spec.modes.map((m) => {
        const on = m.id === mode;
        const color = String(m.color || 'honey');
        return (
          <button
            key={m.id}
            type="button"
            role="tab"
            data-mode={m.id}
            aria-selected={on}
            onClick={() => ctl.page.setMode(m.id)}
            className={cx(
              `c-${color}`,
              'inline-flex flex-col items-start gap-[3px] min-w-[150px] max-[640px]:min-w-0 max-[640px]:flex-[1_1_40%] px-4 py-2.5 text-left text-[14px] font-bold leading-[1.2] tracking-[.02em]',
              'border-4 border-ink rounded-none cursor-pointer transition-[background-color,color,box-shadow,translate,rotate] duration-150',
              'hover:[--muted:var(--on-accent-muted)]',
              on
                ? cx('active -rotate-[1.5deg] shadow-[5px_5px_0_var(--shadow-ink)] hover:shadow-[7px_7px_0_var(--shadow-ink)] [--muted:inherit]', ON[color] ?? ON['honey'])
                : 'bg-card text-ink shadow-hard-sm hover:bg-honey hover:text-on-accent hover:shadow-hard-lg active:translate-x-1.5 active:translate-y-1.5 active:shadow-none',
            )}
          >
            <span data-part="mode-name" className="gen-mode-name text-[16px] font-black">{String(m.label ?? '')}</span>
            <small data-part="mode-sub" className={cx('text-[11px] font-bold tracking-normal', on ? 'text-inherit' : 'text-muted')}>{String(m.sub || '')}</small>
          </button>
        );
      })}
    </div>
  );
}
