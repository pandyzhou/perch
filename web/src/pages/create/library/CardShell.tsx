import type { ReactNode } from 'react';
import { cx } from '../../../lib/cx';
import type { LibItem } from '../../../lib/library';
import { libToggle } from '../../../store/library';

/**
 * The frame of every card: the old `.lib-item`. A picture is its thumbnail; the others are a framed block (a sound and a video take two
 * columns, the whole row on a phone). In the multiple choice a button over the card picks it.
 */
export function CardShell({ it, selecting, selected, playing, missing, children }: {
  it: LibItem;
  selecting: boolean;
  selected: boolean;
  playing?: boolean;
  missing?: boolean;
  children: ReactNode;
}) {
  const image = it.kind === 'image';
  const audio = it.kind === 'audio';
  return (
    <div
      data-part="lib-item"
      data-path={it.path}
      data-kind={it.kind}
      data-selected={selected ? 'true' : undefined}
      data-playing={playing ? 'true' : undefined}
      data-missing={missing ? 'true' : undefined}
      className={cx(
        'lib-item relative min-w-0',
        it.kind,
        (audio || it.kind === 'video') && 'col-span-2 max-[640px]:col-span-full',
        !image && 'flex flex-col px-3 pt-2.5 pb-3 border-3 border-ink shadow-[4px_4px_0_var(--shadow-ink)]',
        !image && (audio ? 'gap-2' : 'gap-1.5'),
        !image && (missing ? 'bg-tint-red' : 'bg-paper'),
        // the player's outline wins over the choice's (as in the old sheet, which wrote it later)
        playing ? 'outline-3 outline-solid outline-honey outline-offset-1' : selected && 'outline-4 outline-solid outline-coral outline-offset-2',
      )}
    >
      {children}
      {/* in the multiple choice, a click anywhere on the card picks it; a box in the corner says so */}
      <button
        type="button"
        data-part="lib-pick"
        aria-pressed={selected}
        aria-label={`选择 ${it.name}`}
        onClick={() => { libToggle(it.path); }}
        className={cx(
          'lib-pick p-0 border-0 shadow-none bg-transparent cursor-pointer',
          selecting
            ? [
              'block absolute inset-0 z-2 w-full h-full enabled:hover:bg-wash enabled:hover:shadow-none enabled:active:translate-0',
              "after:content-[''] after:box-content after:absolute after:right-2 after:top-2 after:w-[26px] after:h-[26px]",
              'after:border-3 after:border-ink after:shadow-[2px_2px_0_var(--shadow-ink)]',
              selected ? 'after:bg-mint' : 'after:bg-card',
              selected && "before:content-[''] before:box-content before:absolute before:z-1 before:right-[15px] before:top-[15px] before:w-[11px] before:h-1.5 before:border-l-3 before:border-b-3 before:border-on-accent before:-rotate-45",
            ].filter(Boolean).join(' ')
            : 'hidden',
        )}
      />
    </div>
  );
}
