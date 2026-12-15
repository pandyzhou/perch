import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { clean, type PageInput, type PageView } from '../../../lib/page';
import { numberView, outputText } from '../../../lib/chatextras';
import { cx } from '../../../lib/cx';
import { Checkbox } from '../../../ui';

/** `small.muted.gen-help`: the line of help under a part. */
export function HelpLine({ text }: { text: unknown }) {
  if (!text) return null;
  return <small className="muted gen-help block mt-1 text-[10px] font-semibold tracking-normal normal-case text-muted">{String(text)}</small>;
}

/** The label of a part (the old `label`): small capitals, 16 px below. */
export const fieldLabel = 'block text-[12px] tracking-[.06em] uppercase';
/** The box of a part inside its label (the old `input`, `label > input`). */
export const fieldInput = 'w-full font-sans font-bold text-[14px] leading-normal text-ink bg-card border-4 border-ink rounded-none px-3 py-2 mt-1.5 normal-case tracking-normal '
  + 'transition-[border-color,box-shadow] duration-150 focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]';

/**
 * The number input of a page's form (static/components.js: createNumber): a field, or with `display: slider` a slider with its value beside
 * the label and the words at its ends. What was typed stays as it is while the field has the focus (a value the field cannot read is
 * ignored, one outside the range is held in it when the field is left); the value outside shows what the form holds.
 */
export function NumberField({ spec, value, page, onChange, hidden, inGrid }: {
  spec: PageInput;
  value: unknown;
  page: PageView;
  onChange: (v: number) => void;
  hidden: boolean;
  /** The part sits in a grid: 14 px below instead of 16. */
  inGrid: boolean;
}) {
  const v = numberView(spec);
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef({ spec, page, onChange });
  latest.current = { spec, page, onChange };

  // the browser's `change`: the field was left (a number field) or the slider was let go; not a number: back to the default
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const done = (): void => {
      const { spec: s, page: p, onChange: up } = latest.current;
      const n = parseFloat(el.value);
      const cur = clean(s, Number.isFinite(n) ? n : undefined, p) as number;
      setText(String(cur));
      up(cur);
    };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);

  const typed = (e: ChangeEvent<HTMLInputElement>): void => {
    setText(e.target.value);
    const n = parseFloat(e.target.value);
    if (!Number.isFinite(n)) return; // ignored while typing
    onChange(clean(spec, n, page) as number);
  };
  const shown = focused ? text : String(value ?? '');
  const label = String(spec.label || spec.id);
  const input = (
    <input
      ref={ref}
      type={v.slider ? 'range' : 'number'}
      data-input={spec.id}
      min={v.min ?? undefined}
      max={v.max ?? undefined}
      step={v.step ?? undefined}
      value={shown}
      onChange={typed}
      onFocus={() => { setText(String(value ?? '')); setFocused(true); }}
      onBlur={() => setFocused(false)}
      className={v.slider
        ? 'cg-range'
        : cx(fieldInput, '[appearance:textfield] [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:appearance-none')}
    />
  );
  if (v.slider) {
    return (
      <label hidden={hidden} className={cx('gen-range', fieldLabel, inGrid ? 'mb-3.5' : 'mb-[18px]')}>
        {`${label} `}
        <output className="ml-1.5 px-1.5 font-mono bg-ink text-card">{outputText(value, v.digits)}</output>
        {input}
        <span className="gen-range-ends muted small flex justify-between mt-1 text-[12px] font-bold text-muted normal-case tracking-normal">
          {v.ends.map((t, i) => <span key={i}>{t}</span>)}
        </span>
        <HelpLine text={spec.help} />
      </label>
    );
  }
  return (
    <label hidden={hidden} className={cx(fieldLabel, inGrid ? 'mb-3.5' : 'mb-4')}>
      {label}
      {input}
      <HelpLine text={spec.help} />
    </label>
  );
}

/** The toggle of a page's form (components.js: P.toggle.create): a checkbox with its words. */
export function ToggleField({ spec, value, onChange, hidden, inGrid, inChecks }: {
  spec: PageInput;
  value: unknown;
  onChange: (v: boolean) => void;
  hidden: boolean;
  inGrid: boolean;
  /** In a checklist (a group of toggles only): no margin of its own. */
  inChecks: boolean;
}) {
  return (
    <label
      hidden={hidden}
      title={spec.help ? String(spec.help) : undefined}
      className={cx('inline-flex items-center text-[14px] normal-case tracking-normal', inChecks ? 'm-0' : inGrid ? 'mr-5 mb-3.5' : 'mr-5 mb-2.5')}
    >
      <Checkbox data-input={spec.id} checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      {String(spec.label || spec.id)}
    </label>
  );
}
