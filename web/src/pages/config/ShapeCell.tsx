import { useEffect, useRef, useState } from 'react';
import type { Candidate } from '../../api/types';
import { shapeValue } from '../../lib/candidates';
import { cx } from '../../lib/cx';
import { Dropdown, type DropdownOption } from '../../ui';
import { openPop } from '../../ui/openLayers';
import { specFacts, specFor, specNote } from './specs';

/** The model dropdown of a row with a 「i」 button beside it, which pops up the reference specs of that shape. */
export function ShapeCell({ row, options, onPick }: {
  row: Candidate;
  options: readonly DropdownOption[];
  onPick: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const cell = useRef<HTMLDivElement>(null);
  const spec = specFor(row);

  // a press outside the cell closes it, and so does Escape
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (!cell.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false); };
    const release = openPop(() => { setOpen(false); });
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      release();
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={cell} data-part="shape-cell" data-open={open ? 'true' : 'false'} className="relative flex items-center gap-2.5">
      <Dropdown options={options} value={shapeValue(row)} onChange={onPick} className="flex-1 min-w-0" />
      <button
        type="button"
        data-part="info-btn"
        title="查看机器配置"
        aria-label="查看机器配置"
        aria-expanded={open}
        onClick={() => { setOpen((v) => !v); }}
        className={cx(
          'flex-none w-[34px] h-[34px] p-0 rounded-full border-3 border-ink cursor-pointer',
          "font-['Georgia','Times_New_Roman',serif] italic font-black text-[17px] leading-[1.2] tracking-[0]",
          'transition-[background-color,color,box-shadow,translate] duration-150',
          open
            ? 'bg-ink text-inverse-accent shadow-[3px_3px_0_var(--shadow-ink)] active:translate-x-[3px] active:translate-y-[3px] active:shadow-none'
            : 'bg-blue text-on-accent shadow-[3px_3px_0_var(--shadow-ink)] hover:bg-honey hover:shadow-[4px_4px_0_var(--shadow-ink)] active:translate-x-[3px] active:translate-y-[3px] active:shadow-none',
        )}
      >
        i
      </button>
      {open && (
        <div
          role="dialog"
          data-part="spec-pop"
          className={cx(
            'absolute -right-1.5 top-[calc(100%+12px)] z-[60] w-[320px] max-[640px]:w-[min(320px,calc(100vw-56px))]',
            'pt-4 px-[18px] pb-3.5 bg-card border-4 border-ink shadow-hard rotate-1 animate-[mem-in_.15s_ease-out_both]',
            "before:content-[''] before:absolute before:-top-3.5 before:right-3.5 before:box-content before:w-5 before:h-5 before:bg-card",
            'before:border-l-4 before:border-t-4 before:border-ink before:rotate-45',
          )}
        >
          <h3 className="m-0 mb-3 px-2.5 py-1 inline-block bg-honey text-on-accent border-3 border-ink text-[15px] font-black leading-[1.2]">
            {spec ? spec.name : '暂无资料'}
          </h3>
          {spec && (
            <dl className="grid grid-cols-[96px_1fr] gap-x-2.5 gap-y-1.5 m-0">
              {specFacts(spec).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-[12px] tracking-[.04em] text-muted pt-px">{k}</dt>
                  <dd className="m-0">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="m-0 mt-3 pt-2.5 border-t-2 border-dashed border-ink text-[11px] text-dim leading-[1.5]">{specNote(spec)}</p>
        </div>
      )}
    </div>
  );
}
