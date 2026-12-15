// The geometry of a tile's chart in the 机器监控 card (static/app.js: drawSpark, SPARK_H, SPARK_PAD). Pure: the card's component draws what
// these numbers say, as the old code did.

export const SPARK_H = 44;
export const SPARK_PAD = 5;

/** The width a chart is drawn at: its box's width, 80 at least (200 while the box has none yet). */
export const sparkWidth = (boxWidth: number): number => Math.max(80, boxWidth || 200);

/** A value that can be drawn (a gap in the line otherwise). */
export const drawable = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

/** The x of the i-th of n values in a chart of width w (a lone value sits at the right end). */
export const sparkX = (i: number, n: number, w: number): number => (n < 2 ? w - SPARK_PAD : SPARK_PAD + (i / (n - 1)) * (w - 2 * SPARK_PAD));

/** The y of a value in a chart of height h, the scale going up to `max` (a value outside it is held to the edge). */
export function sparkY(v: number, max: number, h: number = SPARK_H): number {
  const top = max > 0 ? max : 1;
  return h - SPARK_PAD - (Math.min(top, Math.max(0, v)) / top) * (h - 2 * SPARK_PAD);
}

/** The points of the line, one string per run of drawable values (a gap breaks the line; a run of one value is no line). */
export function sparkRuns(values: readonly (number | null | undefined)[], max: number, w: number, h: number = SPARK_H): string[] {
  const n = values.length;
  const runs: string[] = [];
  let seg: string[] = [];
  const flush = (): void => {
    if (seg.length > 1) runs.push(seg.join(' '));
    seg = [];
  };
  values.forEach((v, i) => {
    if (!drawable(v)) { flush(); return; }
    seg.push(`${sparkX(i, n, w).toFixed(1)},${sparkY(v, max, h).toFixed(1)}`);
  });
  flush();
  return runs;
}

/** The index of the last drawable value, or -1. */
export function lastDrawable(values: readonly (number | null | undefined)[]): number {
  let i = values.length - 1;
  while (i >= 0 && !drawable(values[i])) i -= 1;
  return i;
}

/** The value under the pointer: `clientX` against the box (left edge and width), n values. */
export function indexAt(clientX: number, left: number, width: number, n: number): number {
  if (n < 2) return n - 1;
  const t = (clientX - left - SPARK_PAD) / Math.max(1, width - 2 * SPARK_PAD);
  return Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))));
}

/** The value after an arrow key (from the last one when none is picked yet), held inside the series. */
export function stepIndex(cur: number | null, n: number, key: 'ArrowLeft' | 'ArrowRight'): number {
  const from = cur == null ? n - 1 : cur;
  return Math.min(n - 1, Math.max(0, from + (key === 'ArrowRight' ? 1 : -1)));
}

/** The picked value, held to the series (a series that got shorter). */
export const clampIndex = (i: number | null, n: number): number | null => (i != null && i >= n ? n - 1 : i);

/** The left of the tooltip: under the picked value, kept 40 px from both edges. */
export const tipLeft = (x: number, w: number): number => Math.min(w - 40, Math.max(40, x));
