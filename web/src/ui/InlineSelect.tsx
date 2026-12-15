import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

// the old `.inline-select`: the word before a dropdown, which has a fixed width and a slim button; the list under it has ordinary
// letter spacing (the old `label > .mem-select` rule)
const SLIM = '[&_[data-part=select-btn]]:px-2.5 [&_[data-part=select-btn]]:py-1';

/** A word in front of a dropdown of a fixed width (`width` is a Tailwind class such as "w-[136px]"). `children` is the `<Dropdown/>`. */
export function InlineSelect({ text, width, className, children }: { text: string; width: string; className?: string; children: ReactNode }) {
  return (
    <label data-part="inline-select" className={cx('inline-flex items-center gap-2 m-0 text-[12px] tracking-[.04em] normal-case text-ink', className)}>
      {text}
      <span className={cx('block tracking-normal', width, SLIM)}>{children}</span>
    </label>
  );
}
