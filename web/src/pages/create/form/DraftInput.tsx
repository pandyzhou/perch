import { useEffect, useRef, useState, type ChangeEvent, type ComponentProps } from 'react';
import { cx } from '../../../lib/cx';

/** The box of a number field of a part (the old `input`): the label's field without its margin and without a width. */
export const boxBase = 'font-sans font-bold text-[14px] leading-normal text-ink bg-card border-4 border-ink rounded-none px-3 py-2 normal-case tracking-normal '
  + 'transition-[border-color,box-shadow] duration-150 focus:outline-none focus:border-blue focus:shadow-[4px_4px_0_var(--honey)] '
  + '[appearance:textfield] [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:appearance-none';

/**
 * A number field that keeps what was typed while it has the focus (the old field was never written to while typing) and shows
 * `value` otherwise. `onType` is every key (a text that is no number is the part's to ignore); `onSettle` is the browser's `change`
 * (the field was left or Enter pressed with another text) and may answer the text the field shows from then on.
 */
export function DraftInput({ value, onType, onSettle, className, ...rest }: {
  value: string;
  onType: (text: string) => void;
  onSettle?: (text: string) => string | undefined;
} & Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'onFocus' | 'onBlur' | 'ref'>) {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const settle = useRef(onSettle);
  settle.current = onSettle;
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const done = (): void => {
      const t = settle.current?.(el.value);
      if (t !== undefined) setText(t);
    };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  return (
    <input
      ref={ref}
      type="number"
      value={focused ? text : value}
      onChange={(e: ChangeEvent<HTMLInputElement>) => { setText(e.target.value); onType(e.target.value); }}
      onFocus={() => { setText(value); setFocused(true); }}
      onBlur={() => setFocused(false)}
      className={cx(boxBase, className)}
      {...rest}
    />
  );
}
