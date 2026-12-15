import { expect, test } from 'vitest';
import { clampIndex, drawable, indexAt, lastDrawable, sparkRuns, sparkWidth, sparkX, sparkY, stepIndex, tipLeft } from './spark';

test('the width is the box, 80 at least, 200 before the box has one', () => {
  expect(sparkWidth(300)).toBe(300);
  expect(sparkWidth(50)).toBe(80);
  expect(sparkWidth(0)).toBe(200);
});

test('x runs from 5 px to 5 px short of the right edge; a lone value is at the right end', () => {
  expect(sparkX(0, 3, 100)).toBe(5);
  expect(sparkX(1, 3, 100)).toBe(50);
  expect(sparkX(2, 3, 100)).toBe(95);
  expect(sparkX(0, 1, 100)).toBe(95);
});

test('y: the scale goes up to max, values outside it are held to the edges, a max of 0 counts as 1', () => {
  expect(sparkY(0, 100)).toBe(39);
  expect(sparkY(100, 100)).toBe(5);
  expect(sparkY(50, 100)).toBe(22);
  expect(sparkY(500, 100)).toBe(5);
  expect(sparkY(-5, 100)).toBe(39);
  expect(sparkY(1, 0)).toBe(5);
});

test('the line is cut where a value is missing, and a run of one value is no line', () => {
  const w = 100;
  const runs = sparkRuns([0, 100, null, 50, undefined, NaN, 100, 0], 100, w);
  expect(runs).toHaveLength(2);
  expect(runs[0]).toBe(`${sparkX(0, 8, w).toFixed(1)},39.0 ${sparkX(1, 8, w).toFixed(1)},5.0`);
  expect(runs[1]).toBe(`${sparkX(6, 8, w).toFixed(1)},5.0 ${sparkX(7, 8, w).toFixed(1)},39.0`);
  expect(sparkRuns([1, null, 2], 10, 100)).toEqual([]);
  expect(sparkRuns([], 10, 100)).toEqual([]);
});

test('the last drawable value', () => {
  expect(lastDrawable([1, 2, null, NaN])).toBe(1);
  expect(lastDrawable([null])).toBe(-1);
  expect(drawable(0)).toBe(true);
  expect(drawable(Infinity)).toBe(false);
});

test('the value under the pointer is held inside the series', () => {
  expect(indexAt(5, 0, 105, 11)).toBe(0);
  expect(indexAt(55, 0, 105, 11)).toBe(5);
  expect(indexAt(-50, 0, 105, 11)).toBe(0);
  expect(indexAt(500, 0, 105, 11)).toBe(10);
  expect(indexAt(50, 0, 105, 1)).toBe(0);
  expect(indexAt(50, 0, 105, 0)).toBe(-1);
});

test('the arrow keys step from the last value, inside the series', () => {
  expect(stepIndex(null, 10, 'ArrowLeft')).toBe(8);
  expect(stepIndex(null, 10, 'ArrowRight')).toBe(9);
  expect(stepIndex(0, 10, 'ArrowLeft')).toBe(0);
  expect(stepIndex(4, 10, 'ArrowRight')).toBe(5);
});

test('a pick past a shorter series goes to its end; the tooltip keeps 40 px from the edges', () => {
  expect(clampIndex(12, 10)).toBe(9);
  expect(clampIndex(3, 10)).toBe(3);
  expect(clampIndex(null, 10)).toBeNull();
  expect(tipLeft(10, 200)).toBe(40);
  expect(tipLeft(190, 200)).toBe(160);
  expect(tipLeft(100, 200)).toBe(100);
});
