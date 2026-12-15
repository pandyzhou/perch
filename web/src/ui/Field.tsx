import type { ComponentProps, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cx } from '../lib/cx';

// The form controls: a 4 px stroke, square, the field that has focus turns blue with a honey shadow.
// Whatever a control sets for itself (size, padding, ground) is not in this list: the classes are not merged, so two
// that say the same thing would fight.
const control = [
  'w-full font-bold leading-normal text-ink border-4 border-ink rounded-none',
  'transition-[border-color,box-shadow] duration-150',
  'focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]',
];

/** A text field; `ref` works as on an <input> (React 19 passes it as a prop). */
export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return <input className={cx(...control, 'text-[14px] bg-card px-3 py-2', className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(...control, 'bg-card px-3 py-2 resize-y font-mono text-[12px] font-semibold', className)} {...rest} />;
}

/**
 * The file chooser: paper ground and a honey button for 选择文件. `ref` works as on an <input> (to empty it
 * after a file was taken: `ref.current.value = ''`).
 */
export function FileInput({ className, ...rest }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <input
      type="file"
      className={cx(
        ...control,
        'text-[14px] p-1.5 bg-paper',
        // the button of the browser's chooser: font shorthand of the old style.css (700 12px, line height normal)
        'file:mr-2.5 file:px-2.5 file:py-1 file:cursor-pointer file:border-3 file:border-ink file:rounded-none',
        'file:bg-honey file:text-on-accent file:font-sans file:text-[12px] file:font-bold file:leading-[normal]',
        className,
      )}
      {...rest}
    />
  );
}

/** A native select with the arrow of the theme (`Dropdown` is the themed list that replaces it where the page needs one). */
export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(...control, 'text-[14px] bg-card pl-3 py-2 cg-select appearance-none pr-9', className)} {...rest} />;
}

/**
 * A label above its control: small capitals; `children` is the control (an input, a file input or a textarea).
 * Inside, a control gets a gap above it and ordinary letters (not the label's capitals).
 */
export function Field({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label
      data-part="field"
      className={cx(
        'block mb-4 text-[12px] tracking-[.06em] uppercase',
        '[&>input]:mt-1.5 [&>input]:normal-case [&>input]:tracking-normal',
        '[&>textarea]:mt-1.5 [&>textarea]:normal-case [&>textarea]:tracking-normal',
        className,
      )}
    >
      {label}
      {children}
    </label>
  );
}

const box = [
  'appearance-none flex-none inline-grid place-content-center w-[22px] h-[22px] mr-2',
  'border-3 border-ink bg-card cursor-pointer shadow-[2px_2px_0_var(--shadow-ink)]',
  'focus:shadow-[2px_2px_0_var(--shadow-ink)]',
];

export function Checkbox({ className, ...rest }: Omit<ComponentProps<'input'>, 'type'>) {
  // a disabled one is striped and flat (the old `input[type=checkbox]:disabled`)
  return (
    <input
      type="checkbox"
      className={cx(
        ...box, 'cg-check checked:bg-mint',
        'disabled:cursor-not-allowed disabled:shadow-none disabled:[background:repeating-linear-gradient(45deg,var(--stripe-a)_0_4px,var(--stripe-b)_4px_8px)]',
        className,
      )}
      {...rest}
    />
  );
}

export function Radio({ className, ...rest }: Omit<ComponentProps<'input'>, 'type'>) {
  return <input type="radio" className={cx(...box, 'cg-radio rounded-full checked:bg-coral', className)} {...rest} />;
}

/** A checkbox or radio with its words on one line (the `label.inline` of the old style). */
export function InlineLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <label className={cx('inline-flex items-center mr-5 mb-2.5 text-[14px] normal-case tracking-normal', className)}>{children}</label>;
}
