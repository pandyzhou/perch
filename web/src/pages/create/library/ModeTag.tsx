import type { ModeTagView } from '../hooks';
import { cx } from '../../../lib/cx';

// the colours of the old `.gen-tag.c-<color>`
const TONE: Readonly<Record<string, string>> = {
  coral: 'bg-coral text-on-strong',
  honey: 'bg-honey text-on-accent',
  blue: 'bg-blue text-on-accent',
  pink: 'bg-pink text-on-accent',
  mint: 'bg-mint text-on-accent',
  grape: 'bg-grape text-on-strong',
};

/** The tag of a file a plugin page made: how it was made, in that mode's colour (the old `span.gen-tag.c-<color>`). */
export function ModeTag({ tag, className }: { tag: ModeTagView; className?: string }) {
  return (
    <span
      data-part="mode-tag"
      data-color={tag.color}
      className={cx(
        'gen-tag mode-tag inline-block flex-none px-1.5 text-[11px] leading-[17px] tracking-[0] border-2 border-ink whitespace-nowrap',
        TONE[tag.color] ?? 'bg-card text-ink',
        className,
      )}
    >
      {tag.label}
    </span>
  );
}
