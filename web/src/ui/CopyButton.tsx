import type { ButtonProps } from './Button';
import { Button } from './Button';
import { copyText } from '../lib/clipboard';

/**
 * The small 「复制」 button: copies `text` (or what the function returns when it is pressed) and says 已复制
 * in a toast; without clipboard permission a hidden field does it (lib/clipboard.ts). Other props (`id`,
 * `data-copy`, `className`) go to the button.
 */
export function CopyButton({ text, ...rest }: { text: string | (() => string) } & Omit<ButtonProps, 'small' | 'onClick' | 'children'>) {
  return (
    <Button
      small
      data-part="copy"
      onClick={() => { void copyText(typeof text === 'function' ? text() : text); }}
      {...rest}
    >
      复制
    </Button>
  );
}
