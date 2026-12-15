// The logic of the enlarged view of pictures (static/library.js: libOpenLightbox) that needs no browser: what the panel's lines say,
// the order of its buttons, where the 拿去… menu goes, the zoom levels and what the wheel and the keys make of them.
import { fmtBytes } from './pluginEditor';

/** Whether the view shows its panel: '0' once it was hidden, in this browser. */
export const SIDE_KEY = 'cg-view-side';

export function readSide(): boolean {
  try { return localStorage.getItem(SIDE_KEY) !== '0'; } catch { return true; }
}

export function writeSide(on: boolean): void {
  try { localStorage.setItem(SIDE_KEY, on ? '1' : '0'); } catch { /* for this visit only */ }
}

/** The line under the name: "W × H · note · date · size". */
export function metaLine(it: { width?: number; height?: number; note?: string; mtime?: number; size?: number }): string {
  const bits: string[] = [];
  if (it.width && it.height) bits.push(`${it.width} × ${it.height}`);
  if (it.note) bits.push(it.note);
  if (it.mtime) bits.push(new Date(it.mtime * 1000).toLocaleString());
  if (it.size) bits.push(fmtBytes(it.size));
  return bits.join(' · ');
}

/** 「where · name」, '' when there is neither. */
export function nameLine(it: { where?: string; name?: string }): string {
  return [it.where, it.name].filter(Boolean).join(' · ');
}

/** What a picture's alt text is: the first 120 characters of its prompt, else its name. */
export function altText(it: { params?: unknown; name?: string }): string | undefined {
  const p = it.params;
  if (p && typeof p === 'object' && 'prompt' in p && typeof p.prompt === 'string' && p.prompt) return p.prompt.slice(0, 120);
  return it.name;
}

export type ActionWeight = 0 | 1 | 2 | 3;

/** The weight of a button of the panel's row: 0 main (primary), 1 the others, 2 the 拿去…, 3 the danger one (apart, at the end). */
export function actionWeight(a: { cls?: string | undefined; send?: boolean | undefined }, isMore = false): ActionWeight {
  if (isMore || a.send) return 2;
  const words = (a.cls ?? '').split(/\s+/);
  if (words.includes('primary')) return 0;
  return words.includes('danger') ? 3 : 1;
}

export interface RowEntry<T> { node: T; weight: ActionWeight }

/**
 * The row of buttons by weight, as the old fillActions did: what is not a send keeps its order, the 拿去… (one menu for several,
 * a single one stays a button) comes after those, then the lot is sorted by weight, an equal weight keeping its order.
 */
export function orderActions<T extends { cls?: string | undefined; send?: boolean | undefined }>(acts: T[], more: T | null): RowEntry<T>[] {
  const sends = acts.filter((a) => a.send);
  const rest = acts.filter((a) => !a.send);
  const row = rest.concat(more ? [more] : sends);
  return row
    .map((node, k) => ({ node, k, weight: actionWeight(node, node === more) }))
    .sort((a, b) => a.weight - b.weight || a.k - b.k)
    .map(({ node, weight }) => ({ node, weight }));
}

/** Where the menu goes: over its button when there is room above it, else below, and always inside the window (8 px from its edges). */
export function menuPlace(anchor: { left: number; top: number; bottom: number }, w: number, h: number, winW: number, winH: number): { left: number; top: number } {
  const above = anchor.top - h - 8;
  return {
    left: Math.round(Math.max(8, Math.min(anchor.left, winW - w - 8))),
    top: Math.round(above >= 8 ? above : Math.max(8, Math.min(anchor.bottom + 8, winH - h - 8))),
  };
}

/** The level a double click or the button goes to from fit: full size, or twice that for a picture that fits at nearly full size. */
export const secondaryLevel = (fit: number): number => (fit <= 0.8 ? 1 : 2);

/** The most a picture is zoomed: four times its size, more for a small one, and no layer past 8192 pixels. */
export const maxLevel = (fit: number, size: { x: number; y: number }): number =>
  Math.max(1, Math.min(Math.max(4, fit * 4), 8192 / Math.max(size.x, size.y)));

/** The factor of one turn of the wheel (deltaMode: 0 pixels, 1 lines, 2 pages): 2 to the power of this. */
export const wheelTurn = (deltaY: number, deltaMode: number): number => -deltaY * (deltaMode === 1 ? 0.05 : deltaMode ? 1 : 0.002);

/** The level a key asks for from the current one: + and = a quarter more, - a fifth less, 0 back to fit; null for another key. */
export function keyLevel(key: string, current: number, initial: number): number | null {
  if (key === '0') return initial;
  if (key === '+' || key === '=') return current * 1.25;
  if (key === '-') return current * 0.8;
  return null;
}

/** The zoom button's words for a picture at `level` (fit: it is at the fit level); `secondary` is the level a click goes to. */
export function zoomWords(level: number, fit: boolean, secondary: number): { text: string; hint: string; title: string; label: string } {
  const text = `${Math.round(level * 100)}%`;
  const hint = fit ? `放大到 ${Math.round(secondary * 100)}%` : '缩回到适应大小';
  return {
    text,
    hint,
    title: fit ? `点一下${hint}；双击图片、滚轮或双指也能缩放` : `点一下${hint}；按住图片可以拖动`,
    label: `缩放 ${text}，点一下${hint}`,
  };
}

/** After the item at `k` left a list of `left` items: the index to show; `shown` is the index of the item the panel describes (-1: it is the one that left). */
export function indexAfterDrop(k: number, left: number, shown: number): number {
  return shown >= 0 ? shown : Math.min(k, left - 1);
}

/** The next stop of the Tab key in a list of `n` stops from `at` (-1: none has the focus). */
export function tabStop(at: number, n: number, back: boolean): number {
  return (back ? Math.max(at, 0) - 1 + n : at + 1) % n;
}

/** The next item of an arrow key in a menu of `n` items from `at` (-1: none has the focus). */
export function menuStop(at: number, n: number, down: boolean): number {
  return at < 0 ? (down ? 0 : n - 1) : (at + (down ? 1 : -1) + n) % n;
}
