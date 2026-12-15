// The classes the chat page's parts share (static/style.css: `.chat-plain`, `.chat-ibtn`, the way the page's own controls look).

/**
 * `.chat-plain`: the panel's heavy button toned down for a small control: no frame, no shadow, the honey ground on hover. A disabled one
 * is striped (the old `button[class]:disabled`). The size comes with `plainSize` or `ibtnSize`.
 */
export const plainCore = [
  'font-bold tracking-[0] text-ink rounded-none shadow-none cursor-pointer',
  'transition-[background-color,color,box-shadow] duration-150',
  'enabled:hover:bg-honey enabled:hover:text-on-accent',
  'disabled:cursor-not-allowed disabled:text-faint',
  'disabled:[background:repeating-linear-gradient(45deg,var(--stripe-a)_0_6px,var(--stripe-b)_6px_12px)]',
].join(' ');

/** The plain button with no ground and no frame (the ground and the frame are what a button of its own adds). */
export const plain = `${plainCore} bg-transparent border-0`;

/** The size of a plain button of words (a menu entry, a message action). */
export const plainSize = 'text-[13px] leading-[1.2] px-2 py-1';

/** `.chat-ibtn`: the small square button of a symbol (⋯ ✎ ‹ ›). */
export const ibtnSize = 'min-w-7 h-7 px-1.5 text-[16px] leading-none';
