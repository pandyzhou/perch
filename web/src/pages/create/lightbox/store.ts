// Opening and closing the enlarged view (the old libOpenLightbox(items, index)). The view itself is LightboxHost.tsx.
import { create } from 'zustand';
import type { ViewItem } from './types';

export interface LightboxState {
  /** The pictures of the open view, null when it is closed. The view may take items out of this array (an item that was deleted). */
  items: ViewItem[] | null;
  index: number;
  /** Grows with every opening. */
  seq: number;
}

export const useLightbox = create<LightboxState>()(() => ({ items: null, index: 0, seq: 0 }));

/** Show `items[index]` in the enlarged view, with the others beside it. */
export function openLightbox(items: ViewItem[], index: number): void {
  if (!items.length || index < 0 || index >= items.length) return;
  useLightbox.setState((s) => ({ items, index, seq: s.seq + 1 }));
}

export function closeLightbox(): void {
  useLightbox.setState({ items: null });
}
