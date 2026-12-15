// The classes the 素材库's own buttons and links share (the old `.lib-*` rules of static/style.css that no shared part says).

/** The download link of a card: the 小 link button with the card's tighter padding and 3 px shadow (the old `.lib-actions .btn-link`). */
export const DL_LINK = [
  'btn-link inline-block px-[9px] py-[3px] text-[12px] font-bold leading-[1.2] tracking-[.06em] text-ink no-underline [word-break:keep-all] bg-card',
  'border-4 border-ink shadow-[3px_3px_0_var(--shadow-ink)] transition-[background-color,color,box-shadow,translate] duration-150',
  'hover:bg-honey hover:text-on-accent hover:shadow-hard active:translate-x-1 active:translate-y-1 active:shadow-none',
].join(' ');

/** The link a plugin page puts among a sound's buttons (the old `.gen-btn-link` inside `.lib-page-actions`). */
export const PAGE_LINK = [
  'gen-btn-link inline-block px-[9px] py-[3px] text-[12px] font-bold leading-[1.2] tracking-[.06em] no-underline text-on-accent bg-honey',
  'border-4 border-ink shadow-hard-sm transition-[box-shadow,translate] duration-150',
  'hover:bg-honey hover:text-on-accent hover:shadow-hard active:translate-x-1 active:translate-y-1 active:shadow-none',
].join(' ');

/** The row of a card's buttons: the tighter padding and 3 px shadow of the old `.lib-actions .btn-link, .lib-actions button`. */
export const ACTIONS = [
  'flex flex-wrap gap-2 mt-auto pt-1',
  '[&_button]:px-[9px] [&_button]:py-[3px] [&_button]:shadow-[3px_3px_0_var(--shadow-ink)]',
].join(' ');

/** A sound card's row on a phone: a 6 px gap and 8 px of padding (the old `.lib-item.audio .lib-actions` rule in the phone block). */
export const ACTIONS_AUDIO = `${ACTIONS} max-[640px]:gap-1.5 max-[640px]:[&_button]:px-2 max-[640px]:[&_a]:px-2`;
