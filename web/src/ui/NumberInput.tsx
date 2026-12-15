import { useEffect, useRef, type ComponentProps } from 'react';
import { cx } from '../lib/cx';
import { Input } from './Field';

/**
 * A number field without the spin buttons (the old page hid them everywhere). `onChange` is every key, as
 * on an <input>; `onCommit` is the field being left or Enter pressed with another text (the `change` event
 * of the browser, which React's onChange is not).
 */
export function NumberInput({ className, onCommit, ...rest }: Omit<ComponentProps<'input'>, 'type'> & { onCommit?: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => {
    const el = ref.current;
    const onChange = (): void => { commit.current?.(); };
    el?.addEventListener('change', onChange);
    return () => { el?.removeEventListener('change', onChange); };
  }, []);
  return (
    <Input
      ref={ref}
      type="number"
      className={cx(
        '[appearance:textfield] [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none',
        '[&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:appearance-none',
        className,
      )}
      {...rest}
    />
  );
}
