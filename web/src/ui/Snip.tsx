import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';
import { CopyButton } from './CopyButton';

/**
 * A block of text in a frame (the old `.output`): monospace, wraps long lines, scrolls past 360 px. `code`
 * is the black one with honey letters (a snippet to copy); `wrap={false}` keeps lines whole and scrolls
 * sideways (a command, a config file).
 */
export function Output({ code, wrap = true, className, ...rest }: ComponentProps<'pre'> & { code?: boolean; wrap?: boolean }) {
  return (
    <pre
      data-part={code ? 'output-code' : 'output'}
      className={cx(
        'max-h-[360px] overflow-auto px-3.5 py-3 border-4 border-ink font-mono text-[12px] font-semibold [word-break:break-word]',
        wrap ? 'whitespace-pre-wrap' : 'whitespace-pre',
        code ? 'mt-2 mb-3.5 bg-black text-honey shadow-[4px_4px_0_var(--blue)]' : 'mt-3.5 mb-0 bg-paper text-ink shadow-hard-sm',
        className,
      )}
      {...rest}
    />
  );
}

/**
 * A snippet with its 复制 button in the corner (the old `.snip`): a code `Output` that leaves room for the
 * button. `id` is the pre's, `copyTarget` the button's `data-copy` (a selector, for the old checks).
 * `tightOnPhone` moves the button closer to the corner on a narrow screen.
 */
export function Snip({ text, id, copyTarget, wrap = true, tightOnPhone, copyClass }: {
  text: string;
  id?: string;
  copyTarget?: string;
  wrap?: boolean;
  tightOnPhone?: boolean;
  /** More classes for the button (its minimum width, for instance). */
  copyClass?: string;
}) {
  return (
    <div data-part="snip" className="snip relative">
      <Output code wrap={wrap} id={id} className="pr-[76px]">{text}</Output>
      <CopyButton
        text={text}
        data-copy={copyTarget}
        className={cx('absolute top-[18px] right-3', tightOnPhone && 'max-[640px]:top-2.5 max-[640px]:right-2', copyClass)}
      />
    </div>
  );
}
