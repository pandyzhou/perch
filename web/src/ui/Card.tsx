import type { ComponentProps, ReactNode } from 'react';
import { cx } from '../lib/cx';

/** The classes of a card, for the one that has to be another element (the login form). */
// a card with an open dropdown or popover in it is raised over the cards below (the old `.card.raise`)
export const cardClass = 'cg-card group/card bg-card border-4 border-ink shadow-hard p-7 mb-7 has-[[data-open=true]]:z-15';

/**
 * A card: white, a 4 px stroke, a hard shadow, and the circle and triangle behind it that move when the
 * pointer is over it (their colours follow the card's place on the page: see `.cg-card` in app.css).
 * Cards that follow each other under a tab section, or in a `cg-grid`, get the old order of colours.
 */
export function Card({ className, ...rest }: ComponentProps<'div'>) {
  return (
    <div
      data-part="card"
      className={cx(cardClass, className)}
      {...rest}
    />
  );
}

/** The heading of a card: a coral square before the words, which turn to the link colour when the card is hovered. */
export function CardTitle({ children, flush, className }: { children: ReactNode; flush?: boolean; className?: string }) {
  return (
    <h2
      className={cx(
        'relative block w-fit text-[20px] font-black leading-none tracking-[-0.01em] transition-colors duration-150',
        'group-hover/card:text-link',
        "before:content-[''] before:box-content before:inline-block before:w-3 before:h-3 before:mr-2.5 before:align-[2px]",
        'before:bg-coral before:border-3 before:border-ink',
        flush ? 'm-0 flex-none' : 'mb-[18px]',
        className,
      )}
    >
      {children}
    </h2>
  );
}

/** The row of a card's title and its controls; the controls go under the title on a narrow screen. */
export function CardHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div data-part="card-head" className="flex flex-wrap items-center justify-between gap-3 mb-3.5">
      <CardTitle flush>{title}</CardTitle>
      {children}
    </div>
  );
}
