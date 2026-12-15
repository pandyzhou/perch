// What a key does to the themed dropdown's button (static/app.js: enhanceSelect): the arrows open the list and move
// through it, Enter and Space open it or take the highlighted entry, Escape closes it, Tab closes it and moves on.
// Typing a letter does nothing (the old dropdown did not jump to an entry either).

export interface DropdownKeyResult {
  /** The browser's own action (scrolling, a click, moving the focus) is suppressed. */
  prevent: boolean;
  /** Open or close the list. */
  open?: boolean;
  /** Highlight this entry. */
  active?: number;
  /** Take this entry. */
  choose?: number;
}

/** `active` is the highlighted entry, `n` the number of entries; null when the key is none of the dropdown's. */
export function dropdownKey(key: string, open: boolean, active: number, n: number): DropdownKeyResult | null {
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    if (!open) return { prevent: true, open: true };
    if (n === 0) return { prevent: true };
    return { prevent: true, active: (active + (key === 'ArrowDown' ? 1 : -1) + n) % n };
  }
  if (key === 'Enter' || key === ' ') {
    if (open && active >= 0 && active < n) return { prevent: true, choose: active };
    return { prevent: true, open: true };
  }
  if (key === 'Escape' && open) return { prevent: true, open: false };
  if (key === 'Tab') return { prevent: false, open: false };
  return null;
}
