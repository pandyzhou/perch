import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from '../lib/cx';
import { dropdownKey } from './dropdownKeys';
import { openSelect } from './openLayers';

export interface DropdownOption {
  value: string;
  label: string;
  /** A second, smaller line under the label in the list. */
  desc?: string;
}

/**
 * The themed dropdown that replaces a native select (the old `mem-select`): a button with the chosen entry and a
 * list under it. Keys: arrows open and move (and wrap), Enter or Space opens or takes the highlighted entry,
 * Escape closes, Tab closes and moves on. A press outside closes it, a pick or Escape gives the focus back to the
 * button. `onChange` is called only when another entry was taken. A value that is not among the options shows
 * no text. While it is open the card it is in rises over the cards below (see `cardClass`).
 */
export function Dropdown({ options, value, onChange, className, id, 'aria-label': ariaLabel, disabled, 'data-input': dataInput }: {
  options: readonly DropdownOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  id?: string;
  'aria-label'?: string;
  disabled?: boolean;
  /** Goes to the button: a page finds an input of its form by it. */
  'data-input'?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const selected = options.findIndex((o) => o.value === value);

  const show = (): void => {
    if (open) return;
    setOpen(true);
    setActive(Math.max(0, selected));
  };
  const choose = (i: number): void => {
    const o = options[i];
    setOpen(false);
    btn.current?.focus();
    if (o && o.value !== value) onChange(o.value);
  };

  // an open list is the one open list; a press outside closes it
  useEffect(() => {
    if (!open) return undefined;
    const release = openSelect(() => { setOpen(false); });
    const onDown = (e: MouseEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      release();
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  // the highlighted entry stays in view
  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    const r = dropdownKey(e.key, open, active, options.length);
    if (!r) return;
    if (r.prevent) e.preventDefault();
    if (r.choose !== undefined) choose(r.choose);
    else if (r.open === true) show();
    else if (r.open === false) setOpen(false);
    if (r.active !== undefined) setActive(r.active);
  };

  return (
    <div ref={wrap} data-part="select" data-open={open ? 'true' : 'false'} className={cx('relative w-full', className)}>
      <button
        ref={btn}
        id={id}
        data-input={dataInput}
        type="button"
        data-part="select-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => { if (open) setOpen(false); else show(); }}
        onKeyDown={onKeyDown}
        // leaving the button for something outside the dropdown closes the list
        onBlur={() => { setTimeout(() => { if (!wrap.current?.contains(document.activeElement)) setOpen(false); }, 0); }}
        className={cx(
          'w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left text-[14px] font-bold leading-[1.2] tracking-[0] text-ink bg-card',
          'border-4 rounded-none cursor-pointer transition-[background-color,color,box-shadow,border-color] duration-150',
          "after:content-[''] after:flex-none after:border-l-[6px] after:border-r-[6px] after:border-l-transparent after:border-r-transparent",
          'after:border-t-[8px] after:border-t-ink after:transition-transform after:duration-150',
          'disabled:cursor-not-allowed disabled:text-faint',
          open
            ? 'border-blue shadow-[4px_4px_0_var(--honey)] after:rotate-180'
            : 'border-ink shadow-none enabled:hover:shadow-[4px_4px_0_var(--shadow-ink)] enabled:active:shadow-none',
        )}
      >
        <span data-part="select-label" className="overflow-hidden text-ellipsis whitespace-nowrap">{options[selected]?.label ?? ''}</span>
      </button>
      {open && (
        <ul
          ref={list}
          role="listbox"
          data-part="select-list"
          className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 m-0 p-0 list-none max-h-[340px] overflow-y-auto bg-card border-4 border-ink shadow-hard"
        >
          {options.map((o, i) => {
            const isSel = i === selected;
            const isActive = i === active;
            return (
              <li
                key={o.value}
                role="option"
                aria-selected={isSel}
                data-active={isActive ? 'true' : undefined}
                onMouseDown={(e) => { e.preventDefault(); choose(i); }}
                onMouseMove={() => { if (active !== i) setActive(i); }}
                className={cx(
                  'px-3 py-[9px] cursor-pointer border-b-2 border-ink last:border-b-0',
                  o.desc && 'text-[14px]',
                  isSel && isActive ? 'bg-grape text-on-strong' : isSel ? 'bg-coral text-on-strong' : isActive ? 'bg-honey text-on-accent' : '',
                  isSel && "before:content-['✓_']",
                )}
              >
                {o.label}
                {o.desc && (
                  <small className={cx('block mt-0.5 text-[12px] leading-[1.45]', isSel ? 'text-inherit' : isActive ? 'text-on-accent-muted' : 'text-muted')}>{o.desc}</small>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
