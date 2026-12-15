import type { ComponentProps, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { cx } from '../lib/cx';

// The form controls: a 4 px stroke, square, the field that has focus turns blue with a honey shadow.
const control = [
  'w-full text-[14px] font-bold leading-normal text-ink bg-card border-4 border-ink rounded-none px-3 py-2',
  'transition-[border-color,box-shadow] duration-150',
  'focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)]',
];

/** A text field; `ref` works as on an <input> (React 19 passes it as a prop). */
export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return <input className={cx(...control, className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(...control, 'resize-y font-mono text-[12px] font-semibold', className)} {...rest} />;
}

/** A native select with the arrow of the theme (the dropdown that replaces it is for the pages that need one). */
export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(...control, 'cg-select appearance-none pr-9', className)} {...rest} />;
}

/**
 * A label above its control: small capitals; `children` is the control. Inside, a control gets a gap
 * above it and ordinary letters (not the label's capitals).
 */
export function Field({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label
      data-part="field"
      className={cx('block mb-4 text-[12px] tracking-[.06em] uppercase [&>input]:mt-1.5 [&>input]:normal-case [&>input]:tracking-normal', className)}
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

export function Checkbox({ className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <input type="checkbox" className={cx(...box, 'cg-check checked:bg-mint', className)} {...rest} />;
}

export function Radio({ className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <input type="radio" className={cx(...box, 'cg-radio rounded-full checked:bg-coral', className)} {...rest} />;
}

/** A checkbox or radio with its words on one line (the `label.inline` of the old style). */
export function InlineLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <label className={cx('inline-flex items-center mr-5 mb-2.5 text-[14px] normal-case tracking-normal', className)}>{children}</label>;
}
